// The home page (index.html, "/"): a search that stays at hand, what's new on the slopes today (from the build's
// day files, experimental/changes/, see DEVELOPMENT.md "Today page"), shortcuts to the map, the comparison, the
// stats and the API, and the countries at a glance (json/index.json, with json/stats.json for each one's season so
// far). The build draws what's the same for everyone (drawPage(), by scripts/home.mjs); the browser then only adds
// what's the visitor's own or needs the whole index: the favourites, the search's results and the small map.

// Set by the build (scripts/home.mjs), which draws the page with prerender().

import { changeText, notable } from "./changes.js";
import { COUNTRY_SLUGS } from "./countries.js";
import { loadGroups, loadIndex, resortKey } from "./data.js";
import { closeOnOutside, el } from "./dom.js";
import { favorites, onFavoritesChange } from "./favorites.js";
import { fold, matchedAlias, pair, present, resortSearchText } from "./format.js";
import { homePlace, homePlaceOff, onHomePlaceChange, PIN_ICON, placeName } from "./home-place.js";
import { countryName, DATE_LOCALE, dateFormat, LANG, t } from "./i18n.js";
import { areaPage, comparePage, countryPagePath, rememberBack, resortPage } from "./pages.js";
import { highest, openTotals, STATUS_COLORS, STATUS_LABELS, statusKey } from "./status.js";
import { meter, tile, updatedPill } from "./widgets.js";

/** @import { RecentChange } from "./changes.js" */
const PRERENDERING = Boolean(window.PRERENDER);

const CHANGES_URL = "/experimental/changes";
// Resorts the search shows; the rest are in the table.
const RESULTS = 8;
// Countries with a big card; the others are a row of links under them.
const BIG_COUNTRIES = 8;
// Days in the sparklines.
const SPARK_DAYS = 30;
// News rows shown.
const NEWS_ROWS = 8;
// Rows of one kind (openings, snow…) at most.
const NEWS_PER_KIND = 4;

const search = /** @type {HTMLInputElement} */ (document.getElementById("search"));
const results = /** @type {HTMLUListElement} */ (document.getElementById("results"));
const combo = /** @type {HTMLElement} */ (search.closest(".search"));
const finder = /** @type {HTMLElement} */ (document.getElementById("finder"));

/** @type {IndexResort[]} */
let resorts = [];
/** @type {Map<IndexResort, string>} */
const searchTexts = new Map();
/** @type {Map<string, IndexResort>} */
const byKey = new Map();

const flag = (/** @type {string} */ code) => el("span", { class: "flag", "data-country": code, "aria-hidden": "true" });
const dot = (/** @type {IndexResort} */ r) => el("span", { class: "dot", "data-status": statusKey(r) });
const number = (/** @type {number} */ n, digits = 0) =>
  n.toLocaleString(DATE_LOCALE, { maximumFractionDigits: digits });

// ---- Search: a list under the box, resorts and countries, by the keyboard too. ----

let active = -1;

/** @param {string} query folded */
function matches(query) {
  if (!query) return [];
  const score = (/** @type {IndexResort} */ r) => {
    const name = fold(r.name);
    // The name's start first, then a word's start in it, then anywhere (aliases, groups); open resorts first.
    const where = name.startsWith(query) ? 0 : name.includes(` ${query}`) ? 1 : name.includes(query) ? 2 : 3;
    return where * 10 + (statusKey(r) === "open" ? 0 : 1);
  };
  return resorts
    .filter((r) => searchTexts.get(r)?.includes(query))
    .map((r) => ({ r, s: score(r) }))
    .sort((a, b) => a.s - b.s || a.r.name.localeCompare(b.r.name, LANG))
    .map(({ r }) => r);
}

function showResults() {
  const raw = search.value.trim();
  const query = fold(raw);
  results.replaceChildren();
  active = -1;
  if (!query) {
    results.hidden = true;
    return;
  }
  const countries = Object.keys(COUNTRY_SLUGS).filter((c) => fold(countryName(c)).startsWith(query));
  const found = matches(query);
  for (const c of countries) {
    results.append(
      el(
        "li",
        { class: "opt" },
        el(
          "a",
          { href: countryPagePath(c) },
          flag(c),
          el("span", { class: "r-name" }, countryName(c)),
          el("span", { class: "r-meta" }, t("Country page")),
        ),
      ),
    );
  }
  for (const r of found.slice(0, RESULTS)) {
    const alias = matchedAlias(r, query);
    results.append(
      el(
        "li",
        { class: "opt" },
        el(
          "a",
          { href: resortPage(r) },
          dot(r),
          el("span", { class: "r-name" }, r.name, ...(alias ? [el("small", { class: "r-alias" }, alias)] : [])),
          el("span", { class: "r-meta" }, flag(r.country), r.region ?? countryName(r.country)),
          el("span", { class: "r-lifts" }, statusKey(r) === "open" ? pair(r.lifts?.open, r.lifts?.total) : ""),
        ),
      ),
    );
  }
  if (!countries.length && !found.length) results.append(el("li", { class: "r-empty" }, t("No resorts match.")));
  if (found.length) {
    results.append(
      el(
        "li",
        { class: "opt r-all" },
        el(
          "a",
          { href: everywhere(`resorts.html?${new URLSearchParams({ q: raw })}#results`) },
          found.length > RESULTS
            ? t("Show all {n} in the table →", { n: found.length })
            : t("In the table, with more filters →"),
        ),
      ),
    );
  }
  results.hidden = false;
}

/** @param {number} step */
function move(step) {
  const options = [...results.querySelectorAll("li.opt")];
  if (!options.length) return;
  options[active]?.classList.remove("active");
  active = (active + step + options.length) % options.length;
  options[active].classList.add("active");
  options[active].scrollIntoView({ block: "nearest" });
}

// The results need the whole index, read the first time they're asked for (loadData()).
const searchNow = () => loadData().then(showResults, () => {});
search.addEventListener("input", searchNow);
search.addEventListener("focus", searchNow);
search.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    move(event.key === "ArrowDown" ? 1 : -1);
  } else if (event.key === "Enter") {
    // The row chosen with the arrows; else the one result there is; else the table with the search.
    const options = /** @type {HTMLAnchorElement[]} */ ([...results.querySelectorAll("li.opt a")]);
    const found = options.filter((a) => !a.closest(".r-all"));
    const query = search.value.trim();
    if (active >= 0 && options[active]) location.href = options[active].href;
    else if (found.length === 1) location.href = found[0].href;
    else if (query) location.href = everywhere(`resorts.html?${new URLSearchParams({ q: query })}#results`);
  } else if (event.key === "Escape") {
    search.value = "";
    showResults();
    search.blur();
  }
});
document.addEventListener("click", (event) => {
  if (!combo.contains(/** @type {Node} */ (event.target))) {
    results.hidden = true;
  }
});
// "/" anywhere puts the cursor in the search, as on many sites.
document.addEventListener("keydown", (event) => {
  const target = /** @type {HTMLElement} */ (event.target);
  if (event.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) {
    event.preventDefault();
    search.focus();
  }
});
// The bar gets a background once it sticks to the top.
if (!PRERENDERING) {
  new IntersectionObserver(([entry]) => finder.classList.toggle("stuck", entry.intersectionRatio < 1), {
    threshold: [1],
    rootMargin: "-1px 0px 0px 0px",
  }).observe(finder);
}

// ---- Sparklines ----

/** @param {SVGSVGElement} svg @param {number[]} values */
function spark(svg, values) {
  if (values.length < 2) return;
  const w = 100;
  const h = 28;
  const max = Math.max(1, ...values);
  const points = values.map((v, i) => [(i / (values.length - 1)) * w, h - 2 - (v / max) * (h - 4)]);
  const line = points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.innerHTML = `<polygon points="0,${h} ${line} ${w},${h}" class="area"/><polyline points="${line}" class="line"/>`;
}

/** @param {any} stats json/stats.json @returns {Map<string, number[]>} open resorts by country, and "" for all */
function openByCountry(stats) {
  /** @type {Map<string, number[]>} */
  const sums = new Map();
  for (const region of stats.regions) {
    for (const key of [region.country, ""]) {
      const sum = sums.get(key) ?? new Array(stats.days.length).fill(0);
      region.open.forEach((/** @type {number} */ v, /** @type {number} */ i) => {
        sum[i] += v;
      });
      sums.set(key, sum);
    }
  }
  for (const [key, values] of sums) sums.set(key, values.slice(-SPARK_DAYS));
  return sums;
}

// ---- Today ----

const NEWS_ORDER = ["season", "reopen", "snow", "new", "change", "closed"];

/** @param {number} value @param {number} before @param {number} [digits] */
function delta(value, before, digits = 0) {
  const d = Math.round((value - before) * 10 ** digits) / 10 ** digits;
  if (!d) return el("span", { class: "delta" }, "±0");
  return el("span", { class: `delta ${d > 0 ? "up" : "down"}` }, `${d > 0 ? "+" : "−"}${number(Math.abs(d), digits)}`);
}

/** @param {any} day the day's file */
function showToday(day) {
  const sum = (/** @type {(r: any) => number} */ f) => day.regions.reduce((a, r) => a + f(r), 0);
  // The day before's figure, over the regions it had too: a region new today (a country just added) has no `prev`,
  // and its resorts aren't a change.
  const before = (/** @type {(r: any) => number} */ f) =>
    day.regions.reduce((a, r) => a + (r.prev ? f(r.prev) : f(r)), 0);
  const open = sum((r) => r.open);
  const tracked = sum((r) => r.tracked);
  const lifts = sum((r) => r.lifts);
  const km = sum((r) => r.km);
  /** @type {RecentChange[]} */
  const events = day.events;
  const openings = events.filter((e) => e.what === "season" || e.what === "reopen").length;
  const snow = events.filter((e) => e.what === "snow").sort((a, b) => (b.cm ?? 0) - (a.cm ?? 0))[0];
  const snowResort = snow && byKey.get(`${snow.c}/${snow.id}`);
  document.getElementById("today-day").textContent = dateFormat(LANG === "en" ? "en-GB" : DATE_LOCALE, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${day.day}T12:00:00Z`));
  document.getElementById("today-tiles").append(
    tile(
      t("Open resorts"),
      [
        number(open),
        delta(
          open,
          before((r) => r.open),
        ),
      ],
      t("of {n} we follow", { n: tracked }),
    ),
    tile(t("Open lifts"), [
      number(lifts),
      delta(
        lifts,
        before((r) => r.lifts),
      ),
    ]),
    tile(t("Open slopes"), [
      `${number(km)} km`,
      delta(
        km,
        before((r) => r.km),
      ),
    ]),
    tile(t("Opened today"), number(openings), t("for the season or again")),
    snow && snowResort
      ? tile(t("Most fresh snow"), `${snow.cm} cm`, el("a", { href: resortPage(snowResort) }, snowResort.name))
      : tile(t("Most fresh snow"), "–", t("No fresh snow reported")),
  );
  const notableEvents = events
    .filter((e) => notable(e) && byKey.has(`${e.c}/${e.id}`))
    .sort(
      (a, b) =>
        NEWS_ORDER.indexOf(a.what) - NEWS_ORDER.indexOf(b.what) ||
        Math.abs(b.change?.lifts ?? 0) - Math.abs(a.change?.lifts ?? 0),
    );
  // At most a few of a kind, so a day of many openings still shows the snow and the closings.
  /** @type {Record<string, number>} */
  const kinds = {};
  const shown = notableEvents
    .filter((e) => {
      kinds[e.what] = (kinds[e.what] ?? 0) + 1;
      return kinds[e.what] <= NEWS_PER_KIND;
    })
    .slice(0, NEWS_ROWS);
  const news = /** @type {HTMLElement} */ (document.getElementById("news"));
  news.append(
    ...shown.map((e) => {
      const r = /** @type {IndexResort} */ (byKey.get(`${e.c}/${e.id}`));
      return el(
        "li",
        { class: `news-${e.what}` },
        el("span", { class: "news-kind" }, kindIcon(e.what)),
        el(
          "span",
          { class: "news-text" },
          el("a", { href: resortPage(r) }, r.name),
          el("span", { class: "news-what" }, el("span", { class: "news-flag" }, flag(r.country)), changeText(e)),
        ),
        el("span", { class: "news-where" }, flag(r.country), r.region ?? ""),
        el(
          "span",
          { class: "news-lifts" },
          e.lifts && present(e.lifts[0]) ? `${pair(e.lifts[0], e.lifts[1])} ${t("lifts")}` : "",
        ),
      );
    }),
  );
  if (events.length > shown.length)
    news.append(
      el(
        "li",
        { class: "news-more" },
        el("a", { href: "today.html" }, t("{n} more changes today →", { n: events.length - shown.length })),
      ),
    );
  if (!notableEvents.length)
    news.append(el("li", { class: "news-empty muted" }, t("A quiet day: nothing opened or closed.")));
}

/** @param {string} what */
function kindIcon(what) {
  const span = el("span", { "aria-hidden": "true" });
  const paths = {
    season: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
    reopen: '<path d="M4 12a8 8 0 1 0 3-6.2M4 4v4h4"/>',
    snow: '<path d="M12 2v20M4.9 7l14.2 10M4.9 17 19.1 7"/>',
    new: '<path d="M12 5v14M5 12h14"/>',
    change: '<path d="M4 17 10 11l4 4 6-7"/>',
    closed: '<path d="M6 6l12 12M18 6 6 18"/>',
  };
  span.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${paths[what] ?? paths.change}</svg>`;
  return span;
}

// ---- Countries ----

/** @param {Map<string, number[]>} sparks */
function showCountries(sparks) {
  /** @type {Map<string, IndexResort[]>} */
  const groups = new Map();
  for (const r of resorts) groups.set(r.country, [...(groups.get(r.country) ?? []), r]);
  const ordered = [...groups].sort((a, b) => b[1].length - a[1].length);
  const cards = /** @type {HTMLElement} */ (document.getElementById("country-cards"));
  for (const [code, list] of ordered.slice(0, BIG_COUNTRIES)) {
    const totals = openTotals(list);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.classList.add("spark");
    svg.setAttribute("aria-hidden", "true");
    spark(svg, sparks.get(code) ?? []);
    cards.append(
      el(
        "a",
        { class: "country-card", href: countryPagePath(code) },
        el("span", { class: "cc-head" }, flag(code), el("b", {}, countryName(code))),
        el(
          "span",
          { class: "cc-open" },
          el("b", {}, String(totals.open)),
          el("span", { class: "slash" }, ` / ${list.length}`),
          el("span", { class: "muted" }, ` ${t("open|count")}`),
        ),
        meter(totals.open, list.length),
        el(
          "span",
          { class: "cc-numbers muted" },
          totals.kmOpen
            ? t("{lifts} lifts · {km} km of slopes", { lifts: number(totals.liftsOpen), km: number(totals.kmOpen) })
            : t("{lifts} lifts · {slopes} slopes", {
                lifts: number(totals.liftsOpen),
                slopes: number(totals.slopesOpen),
              }),
        ),
        svg,
      ),
    );
  }
  document
    .getElementById("country-chips")
    .append(
      ...ordered
        .slice(BIG_COUNTRIES)
        .map(([code, list]) =>
          el(
            "li",
            {},
            el(
              "a",
              { class: "pill", href: countryPagePath(code) },
              flag(code),
              countryName(code),
              el("span", { class: "muted" }, `${openTotals(list).open}/${list.length}`),
            ),
          ),
        ),
    );
}

// ---- The biggest resorts, the ski areas ----

// The resorts with the most km of slopes open, then, when fewer are open, the biggest of the others.
function showBiggest() {
  document.getElementById("biggest")?.append(...biggestFirst(resorts).slice(0, BIGGEST).map(rankRow));
}

// The open resorts with the most km of slopes open first, then the others by their size.
/** @param {IndexResort[]} list */
function biggestFirst(list) {
  const open = list
    .filter((r) => statusKey(r) === "open" && (r.slopes?.open_km ?? 0) > 0)
    .sort((a, b) => (b.slopes?.open_km ?? 0) - (a.slopes?.open_km ?? 0));
  const rest = list
    .filter((r) => !open.includes(r) && (r.slopes?.total_km ?? 0) > 0)
    .sort((a, b) => (b.slopes?.total_km ?? 0) - (a.slopes?.total_km ?? 0));
  return [...open, ...rest];
}

// A row of a ranking: the resort, where it is, and its km open and lifts (its status when it isn't open).
/** @param {IndexResort} r */
function rankRow(r) {
  const isOpen = statusKey(r) === "open";
  return el(
    "li",
    {},
    dot(r),
    el(
      "span",
      { class: "rk-name" },
      el("a", { href: resortPage(r) }, r.name),
      el("span", { class: "rk-where" }, flag(r.country), r.region ?? countryName(r.country)),
    ),
    el(
      "span",
      { class: "rk-numbers" },
      ...(isOpen
        ? [
            el("b", {}, `${number(Math.round(r.slopes?.open_km ?? 0))} km`),
            el("span", { class: "muted" }, `${pair(r.lifts?.open, r.lifts?.total)} ${t("lifts")}`),
          ]
        : [el("span", { class: "muted" }, STATUS_LABELS[statusKey(r)])]),
    ),
  );
}
// Rows in the biggest resorts' list.
const BIGGEST = 12;

// Every ski region (json/groups.json, kind "region": a shared pass), each to its page, with how many of its resorts are open;
// the most open first.
/** @param {Groups["groups"]} groups */
function showAreas(groups) {
  /** @param {"linked" | "region"} kind @param {string} id */
  const chips = (kind, id) => {
    const list = Object.entries(groups)
      .filter(([, g]) => g.kind === kind)
      .map(([key, g]) => {
        const members = g.members.map((m) => byKey.get(m)).filter((r) => r !== undefined);
        return { key, g, members, open: members.filter((r) => statusKey(r) === "open").length };
      })
      .filter(({ members }) => members.length)
      .sort((a, b) => b.open - a.open || b.members.length - a.members.length || a.g.name.localeCompare(b.g.name));
    const box = document.getElementById(id);
    box?.append(
      ...list.map(({ key, g, members, open }) =>
        el(
          "li",
          {},
          el(
            "a",
            { class: "pill", href: areaPage(key) },
            el("span", { class: `area-dot${open ? " open" : ""}` }),
            el("span", { class: "area-name" }, g.name),
            el("span", { class: "muted" }, `${open}/${members.length}`),
          ),
        ),
      ),
    );
  };
  chips("region", "areas-region");
}

// ---- The visitor's region (home-place.js, "My region") ----

// Rows in the region's list.
const REGION_ROWS = 6;

// The rest of the page is about all of Europe, so with a region its links to the table and Today say so
// (country=all, which no page takes as a place), and only the region's card leads to the pages with it.
/** @param {string} href */
function everywhere(href) {
  const [path, hash] = href.split("#");
  const [page, query = ""] = path.split("?");
  const params = new URLSearchParams(query);
  params.delete("country");
  if (homePlace() && !homePlaceOff()) params.set("country", "all");
  return `${page}${params.size ? `?${params}` : ""}${hash === undefined ? "" : `#${hash}`}`;
}
function linksEverywhere() {
  for (const link of document.querySelectorAll(".presets a, .today .more, .news-more a, .biggest .more, #all-table"))
    link.setAttribute("href", everywhere(/** @type {string} */ (link.getAttribute("href"))));
}

// The region's card at the top, from the index: its totals now, its biggest resorts open, and links to the table,
// Today and the map there. None while the region is off for this visit, or without resorts there.
function showRegion() {
  linksEverywhere();
  const box = /** @type {HTMLElement} */ (document.getElementById("my-region"));
  const place = homePlace();
  const here =
    place && !homePlaceOff()
      ? resorts.filter((r) => r.country === place.country && (!place.region || r.region === place.region))
      : [];
  box.hidden = !place || !here.length;
  if (!place || !here.length) return box.replaceChildren();
  const totals = openTotals(here);
  const snow = highest(here, (r) => r.snow.fresh_cm, true);
  const params = new URLSearchParams({ country: place.country });
  if (place.region) params.set("region", place.region);
  const onMap = place.region ? `region=${place.country}:${place.region}` : `country=${place.country}`;
  const title = el("h2", {}, t("Your region today"), " ", el("small", {}, placeName(place)));
  title.insertAdjacentHTML("afterbegin", PIN_ICON);
  box.replaceChildren(
    el(
      "section",
      { "aria-label": `${t("Your region today")}: ${placeName(place)}` },
      el(
        "div",
        { class: "section-head" },
        title,
        el("a", { class: "more", href: `today.html?${params}` }, t("All of today's changes →")),
      ),
      el(
        "div",
        { class: "tiles" },
        tile(t("Open resorts"), number(totals.open), t("of {n} we follow", { n: here.length })),
        tile(t("Open lifts"), number(totals.liftsOpen)),
        tile(t("Open slopes"), `${number(Math.round(totals.kmOpen))} km`),
        snow
          ? tile(t("Most fresh snow"), `${snow.v} cm`, el("a", { href: resortPage(snow.r) }, snow.r.name))
          : tile(t("Most fresh snow"), "–", t("No fresh snow reported")),
      ),
      el(
        "div",
        { class: "ranking-card" },
        el("ol", { class: "ranking" }, ...biggestFirst(here).slice(0, REGION_ROWS).map(rankRow)),
        el(
          "p",
          { class: "region-links" },
          el("a", { class: "more", href: `resorts.html?${params}#results` }, t("All in the table →")),
          el("a", { class: "more", href: `map.html?${onMap}` }, t("Show them on the map →")),
        ),
      ),
    ),
  );
}
onHomePlaceChange(() => {
  if (resorts.length) showRegion();
  else linksEverywhere();
});

// ---- Favourites and the comparison ----

function showFavorites() {
  const keys = favorites().filter((key) => byKey.has(key));
  const section = /** @type {HTMLElement} */ (document.getElementById("favorites"));
  section.hidden = !keys.length;
  document.getElementById("fav-row").replaceChildren(
    ...keys.map((key) => {
      const r = /** @type {IndexResort} */ (byKey.get(key));
      return el(
        "a",
        { class: "fav", href: resortPage(r) },
        dot(r),
        el("b", {}, r.name),
        el(
          "span",
          { class: "muted" },
          statusKey(r) === "open"
            ? `${pair(r.lifts?.open, r.lifts?.total)} ${t("lifts")}`
            : STATUS_LABELS[statusKey(r)],
        ),
      );
    }),
  );
  // The comparison starts with the favourites, else with the two biggest open ski areas.
  const pick =
    keys.length >= 2
      ? keys.slice(0, 4).map((k) => /** @type {IndexResort} */ (byKey.get(k)))
      : resorts
          .filter((r) => statusKey(r) === "open")
          .sort((a, b) => (b.slopes?.open_km ?? 0) - (a.slopes?.open_km ?? 0))
          .slice(0, 2);
  const card = /** @type {HTMLAnchorElement} */ (document.getElementById("compare-card"));
  if (pick.length >= 2) {
    card.href = comparePage(pick.map(resortKey));
    document
      .getElementById("compare-suggest")
      .replaceChildren(
        keys.length >= 2 ? t("Your favourites") : t("For example"),
        ": ",
        el("b", {}, pick.map((r) => r.name).join(" vs ")),
      );
  }
  showApiSample(keys.length ? byKey.get(keys[0]) : pick[0]);
}
onFavoritesChange(showFavorites);

// The API's card: a resort's file as the API gives it now, cut to its status and open lifts, for the first
// favourite, else the biggest open ski area. Its address on a line of its own, cut short when it's long.
/** @param {IndexResort | undefined} r */
function showApiSample(r) {
  const sample = /** @type {HTMLElement} */ (document.getElementById("api-sample"));
  if (!r) return;
  const key = (/** @type {string} */ name) => el("span", { class: "key" }, `"${name}"`);
  sample.replaceChildren(
    el("span", { class: "url" }, `/json/${r.country}/${r.id}.json`),
    el(
      "code",
      {},
      "{\n  ",
      key("status"),
      `: ${JSON.stringify(r.status)},\n  `,
      key("lifts"),
      ": {",
      key("open"),
      `: ${JSON.stringify(r.lifts?.open ?? null)}, …},\n  …\n}`,
    ),
  );
  sample.hidden = false;
}

// ---- Loading ----

async function loadJson(/** @type {string} */ url) {
  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

/** @type {Promise<Index> | undefined} */
let indexLoad;
// json/index.json, read once.
const theIndex = () => (indexLoad ??= loadIndex());

/** @param {Index} index */
function useIndex(index) {
  resorts = index.resorts;
  for (const r of resorts) byKey.set(resortKey(r), r);
}

// What's the same for everyone: the update time, the day's news, the countries, the sparklines, and the comparison and
// the API's sample for a visitor without favourites. Drawn at build time (prerender()), or here when the page wasn't.
async function drawPage() {
  const [index, groups] = await Promise.all([theIndex(), loadGroups().catch(() => ({}))]);
  useIndex(index);
  document.getElementById("title-row").append(updatedPill(index));
  showBiggest();
  showAreas(groups);
  document.getElementById("all-table").textContent = t("All {n} resorts in one table →", { n: number(resorts.length) });
  showFavorites();
  const stats = await loadJson("/json/stats.json").catch(() => null);
  const sparks = stats ? openByCountry(stats) : new Map();
  showCountries(sparks);
  spark(
    /** @type {SVGSVGElement} */ (/** @type {unknown} */ (document.getElementById("europe-spark"))),
    sparks.get("") ?? [],
  );
  const days = await loadJson(`${CHANGES_URL}/days.json`).catch(() => null);
  const latest = days?.days.at(-1);
  const day = latest ? await loadJson(`${CHANGES_URL}/${latest}.json`).catch(() => null) : null;
  const today = /** @type {HTMLElement} */ (document.querySelector(".today"));
  if (day) showToday(day);
  else today.hidden = true;
  if (!PRERENDERING) linksEverywhere();
  return day;
}

/** @type {Promise<void> | undefined} */
let dataLoad;
// In the browser: the whole index and the groups (the search's aliases), read once, then what's the visitor's own
// (the favourites, the comparison and the API's sample from them) and the small map.
function loadData() {
  dataLoad ??= Promise.all([theIndex(), loadGroups().catch(() => ({}))]).then(([index, groups]) => {
    useIndex(index);
    for (const r of resorts) searchTexts.set(r, resortSearchText(r, groups));
    showFavorites();
    showRegion();
    miniMap(resorts).catch(() => {});
  });
  return dataLoad;
}

// The page at build time (scripts/home.mjs): the inside of <main> as HTML, its title and description (today's
// numbers in a sentence, for search results).
export async function prerender() {
  const day = await drawPage();
  const open = resorts.filter((r) => statusKey(r) === "open");
  const km = open.reduce((sum, r) => sum + (r.slopes?.open_km ?? 0), 0);
  const lifts = open.reduce((sum, r) => sum + (r.lifts?.open ?? 0), 0);
  return {
    html: /** @type {HTMLElement} */ (document.querySelector("main")).innerHTML,
    title: document.title,
    description: t(
      "{open} of {n} ski resorts across Europe are open, with {lifts} lifts and {km} km of slopes: the day's news, fresh snow and every resort, from the resorts' own reports, updated three times a day.",
      { open: number(open.length), n: number(resorts.length), lifts: number(lifts), km: number(Math.round(km)) },
    ),
    day: day?.day ?? null,
  };
}

if (!PRERENDERING) {
  if (document.querySelector("main")?.dataset.built !== undefined) {
    // Drawn at build time: only its update time's popover to open and close here.
    const menu = document.querySelector(".updated-menu");
    if (menu) closeOnOutside(/** @type {HTMLDetailsElement} */ (menu));
  } else {
    drawPage().catch(() => {});
  }
  // The rest once the page is shown, or at once for a visitor with favourites or a region, which are near the top.
  linksEverywhere();
  if (favorites().length || homePlace()) loadData().catch(() => {});
  else (window.requestIdleCallback ?? setTimeout)(() => loadData().catch(() => {}));
}

// The resort pages' back link returns here.
rememberBack(t("Home"));

// The small map of every resort on the home page's map card: Europe's relief and country borders from
// assets/mini-europe.svg and its images (see scripts/mini_map.py) in #mini-map, and every resort as a dot in its
// status colour.
/** @param {IndexResort[]} resorts */
async function miniMap(resorts) {
  const response = await fetch("/assets/mini-europe.svg");
  if (!response.ok) return;
  const box = /** @type {HTMLElement} */ (document.getElementById("mini-map"));
  box.innerHTML = await response.text();
  const svg = /** @type {SVGSVGElement} */ (box.querySelector("svg"));
  svg.setAttribute("aria-hidden", "true");
  // The frame and projection scripts/mini_map.py drew the map in: Lambert azimuthal equal-area around lon0, lat0.
  const { lon0, lat0, x0, y1, scale } = Object.fromEntries(
    Object.entries(svg.dataset).map(([key, value]) => [key, Number(value)]),
  );
  const [, , width, height] = svg.getAttribute("viewBox")?.split(" ").map(Number) ?? [];
  const rad = Math.PI / 180;
  /** @param {number} lon @param {number} lat @returns {[number, number]} */
  const project = (lon, lat) => {
    const l = (lon - lon0) * rad,
      f = lat * rad,
      f0 = lat0 * rad;
    const k = Math.sqrt(2 / (1 + Math.sin(f0) * Math.sin(f) + Math.cos(f0) * Math.cos(f) * Math.cos(l)));
    const x = k * Math.cos(f) * Math.sin(l);
    const y = k * (Math.cos(f0) * Math.sin(f) - Math.sin(f0) * Math.cos(f) * Math.cos(l));
    return [(x - x0) * scale, (y1 - y) * scale];
  };
  // The relief under the borders, in the SVG so that it is cut as they are (below); the theme's one shows (home.css).
  for (const theme of ["light", "dark"]) {
    const image = document.createElementNS("http://www.w3.org/2000/svg", "image");
    image.setAttribute("href", `/assets/mini-europe-${theme}.webp`);
    image.setAttribute("width", String(width));
    image.setAttribute("height", String(height));
    image.setAttribute("preserveAspectRatio", "none");
    image.setAttribute("class", theme);
    svg.prepend(image);
  }
  const countries = new Set(resorts.map((r) => r.country));
  for (const path of svg.querySelectorAll("path"))
    path.classList.toggle("covered", countries.has(path.dataset.country));
  // A dot per resort, its area by the km of slopes, so the big areas stand out and the small ones, many and close
  // together in the Alps, don't run into one patch: each has a halo (home.css) that keeps it apart from those around
  // it. Open resorts last, so they are drawn on top, and in each status the big ones first, under the small ones.
  const order = { open: 2, closed: 1 };
  const km = (/** @type {IndexResort} */ r) => r.slopes?.total_km || 0;
  const located = resorts
    .filter((r) => r.location)
    .sort((a, b) => (order[a.status] ?? 0) - (order[b.status] ?? 0) || km(b) - km(a));
  for (const r of located) {
    const { lon, lat } = /** @type {NonNullable<IndexResort["location"]>} */ (r.location);
    const [x, y] = project(lon, lat);
    const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    dot.setAttribute("cx", x.toFixed(1));
    dot.setAttribute("cy", y.toFixed(1));
    dot.setAttribute("r", Math.min(3 + Math.sqrt(km(r)) * 0.45, 10).toFixed(1));
    dot.setAttribute("class", statusKey(r));
    dot.style.fill = STATUS_COLORS[statusKey(r)];
    svg.append(dot);
  }
  // The card is about as tall as the map on a computer, and shows all of it. A card of another shape, or one too
  // small for the dots to be seen (a phone's, under MIN_PIXELS a unit of the map), shows the part of the map around
  // the Alps, where most of the resorts are.
  const MIN_PIXELS = 0.35;
  const [alpsX, alpsY] = project(10, 46.5);
  const fit = () => {
    const ratio = box.clientWidth / box.clientHeight;
    if (!ratio) return;
    const w = Math.min(width, height * ratio, box.clientWidth / MIN_PIXELS),
      h = w / ratio;
    const x = Math.min(Math.max(alpsX - w / 2, 0), width - w);
    const y = Math.min(Math.max(alpsY - h / 2, 0), height - h);
    svg.setAttribute("viewBox", [x, y, w, h].map((n) => n.toFixed(1)).join(" "));
  };
  fit();
  new ResizeObserver(fit).observe(box);
}
