// resort.html?r=<country>/<id>: everything in one resort's JSON, its area on the
// map (with the resorts around it) and its history (key numbers of past runs), with resort-lists.js, resort-map.js,
// resort-weather.js and resort-timeline.js; this file shows the resort (show(), at the end).

import { chart } from "./chart.js";
import { historyPath, loadGroups, loadIndex, resortKey, resortPath } from "./data.js";
import { closeOnOutside, el } from "./dom.js";
import { favoriteButton } from "./favorites.js";
import { number, pair, present } from "./format.js";
import { countryName, DATE_LOCALE, dateFormat, LANG, t, viennaTime } from "./i18n.js";
import { areaPage, backLink, countryPagePath, moveTo, resortOnMap, resortPage } from "./pages.js";
import { breakdown, label, listsDrawn, stations } from "./resort-lists.js";
import { mapItemsReady, resortMap } from "./resort-map.js";
import { liftsCard, timelineCard } from "./resort-timeline.js";
import { weatherCard, weekSnow } from "./resort-weather.js";
import {
  dangerName,
  mainCountry,
  orderedMembers,
  reportTimes,
  STATUS_COLORS,
  STATUS_LABELS,
  statusKey,
} from "./status.js";
import { compareLink, fnuggCredit, liftLoader, memberSummary, meter, sourceItem, tile } from "./widgets.js";
// The header's pin ("My region"), on every page.
import "./home-place.js";

const DANGER_LEVELS = { low: 1, moderate: 2, considerable: 3, high: 4, very_high: 5 };
const PERIODS = { all_day: "", earlier: t("morning"), later: t("afternoon") };
// The EAWS problem names, as the bulletins publish them; unknown ones are shown as they are.
const PROBLEMS = {
  new_snow: t("new snow"),
  wind_slab: t("wind slab"),
  persistent_weak_layers: t("persistent weak layers"),
  wet_snow: t("wet snow"),
  gliding_snow: t("gliding snow"),
  favourable_situation: t("favourable situation"),
  no_distinct_avalanche_problem: t("no distinct avalanche problem"),
};
const HISTORY_DAYS = 30;

const page = document.getElementById("page");

function fail(message) {
  page.replaceChildren(el("p", {}, message, " ", el("a", { href: "./" }, t("See all resorts"))));
}

// The resort's own page, /resort/at/soelden (/pl/resort/at/soelden; built by scripts/resorts.mjs), or
// resort?r=at/soelden; anything else isn't a resort path.
function requested() {
  const own = location.pathname.match(/^\/(?:[a-z]{2}\/)?resort\/([a-z]{2})\/([a-z0-9][a-z0-9-]*)(?:\.html|\/)?$/);
  if (own) return { country: own[1], id: own[2] };
  const path = new URLSearchParams(location.search).get("r") ?? "";
  const match = path.match(/^([a-z]{2})\/([a-z0-9][a-z0-9-]*)$/);
  return match ? { country: match[1], id: match[2] } : null;
}

const cm = (v) => (present(v) ? [String(v), el("small", {}, " cm")] : "–");

// Where the mountain's and the valley's depths were measured: the fetcher takes them from the highest and the lowest
// station with a depth (summarize_stations in the fetcher's report.py); null when a station has no elevation.
/** @param {Resort["snow"]} snow */
function snowElevations(snow) {
  const measured = (snow.stations ?? []).filter((s) => present(s.depth_cm));
  if (!measured.length || !measured.every((s) => present(s.elevation_m))) return { top: null, bottom: null };
  const heights = measured.map((s) => /** @type {number} */ (s.elevation_m));
  return { top: Math.max(...heights), bottom: measured.length > 1 ? Math.min(...heights) : null };
}
/** @param {string} label @param {number | null} m */
const withElevation = (label, m) =>
  present(m) ? el("span", {}, label, el("span", { class: "elev" }, ` · ${m} m`)) : label;

// The lifts' and slopes' tiles lead to their counts by type and difficulty (the breakdown card, id="breakdown"): the
// whole tile is the link, this its text. By the page's own address: the page's <base> is its language's folder.
/** @param {Resort} r @param {string} text */
const toBreakdown = (r, text) =>
  el(
    "a",
    { class: "tile-link", href: `${resortPage(r)}#breakdown` },
    text,
    el("span", { "aria-hidden": "true" }, " ↓"),
  );

// Filled with the change since yesterday once the history is in (sinceYesterday()).
/** @param {"lifts" | "slopes"} key */
const deltaSlot = (key) => el("span", { class: "delta", "data-delta": key });

/** @param {Resort} r */
function tiles(r) {
  if (r.status === "closed") return closedSummary(r);
  const { snow, lifts, slopes, avalanche } = r;
  // Bars and shares only for open resorts: elsewhere open counts are 0 or not reported.
  const active = statusKey(r) === "open";
  const share = (open, total) =>
    active && present(open) && total ? t("{share}% open", { share: Math.round((100 * open) / total) }) : null;
  const elevations = snowElevations(snow);
  const lastSnowfall = snow.last_snowfall
    ? t("Last snowfall {date}", { date: viennaTime(snow.last_snowfall, { dateStyle: "medium" }) })
    : null;
  const danger = avalanche?.danger_level
    ? [
        el("span", { class: `badge lvl${avalanche.danger_level}` }, String(avalanche.danger_level)),
        // Sized by its length (resort.html), to stay on the badge's line in a narrow tile.
        el(
          "span",
          { class: "danger", style: `--chars:${dangerName(avalanche.danger).length}` },
          dangerName(avalanche.danger),
        ),
      ]
    : "–";
  // First what's open, the reason most people come; then the snow and the avalanche danger.
  return el(
    "div",
    { class: "summary" },
    el(
      "div",
      { class: "tiles key" },
      linked(
        tile(
          t("Lifts"),
          pair(lifts?.open, lifts?.total),
          active && lifts?.total ? meter(lifts.open, lifts.total) : null,
          noteWith(share(lifts?.open, lifts?.total), active ? deltaSlot("lifts") : null),
        ),
        r.lifts_by_type ? toBreakdown(r, t("By type")) : null,
      ),
      linked(
        tile(
          t("Slopes"),
          present(slopes?.open) || present(slopes?.total)
            ? pair(slopes?.open, slopes?.total)
            : pair(slopes?.open_km, slopes?.total_km, " km"),
          active && slopes?.total ? meter(slopes.open, slopes.total) : null,
          noteWith(
            present(slopes?.open) || present(slopes?.total)
              ? present(slopes?.total_km)
                ? pair(slopes?.open_km, slopes?.total_km, " km")
                : null
              : null,
            active ? deltaSlot("slopes") : null,
          ),
        ),
        r.slopes_by_difficulty ? toBreakdown(r, t("By difficulty")) : null,
      ),
    ),
    el(
      "div",
      { class: "tiles" },
      tile(withElevation(t("Mountain"), elevations.top), cm(snow.mountain_cm), snow.condition),
      tile(withElevation(t("Valley"), elevations.bottom), cm(snow.valley_cm)),
      tile(
        t("Fresh snow"),
        snow.fresh_cm ? el("span", { class: "fresh" }, `+${snow.fresh_cm}`, el("small", {}, " cm")) : cm(snow.fresh_cm),
        lastSnowfall,
      ),
      tile(t("Avalanche danger"), danger, avalanche?.region),
    ),
  );
}

// A tile's note with the change since yesterday after it (empty until the history is in).
/** @param {string | null} text @param {HTMLElement | null} slot */
function noteWith(text, slot) {
  if (!slot) return text;
  return el("div", { class: "note" }, text ?? "", slot);
}
/** @param {HTMLElement} tile @param {HTMLElement | null} link */
function linked(tile, link) {
  if (!link) return tile;
  tile.classList.add("linked");
  tile.prepend(link);
  return tile;
}

// A closed resort: rather than tiles of dashes and zeros (no depths are shown for it, its counts are 0), what's
// known: how large it is, when it opens if it said, the avalanche danger, and the new snow forecast for the week
// (filled once the forecast is in: data-part="closed-snow").
/** @param {Resort} r */
function closedSummary(r) {
  const { lifts, slopes, avalanche, season } = r;
  const size = [
    lifts?.total ? t("{n} lifts|size", { n: lifts.total }) : null,
    slopes?.total ? t("{n} slopes|size", { n: slopes.total }) : null,
    slopes?.total_km ? t("{km} km of slopes", { km: number(slopes.total_km) }) : null,
  ].filter((part) => part !== null);
  const today = new Date().toISOString().slice(0, 10);
  const opens = season?.opens && season.opens.date > today ? season.opens.date : null;
  return el(
    "section",
    { class: "card summary closed-now" },
    el("h2", {}, t("Closed now")),
    size.length ? el("p", { class: "size" }, size.join(" · ")) : "",
    opens
      ? el(
          "p",
          {},
          t("Opens {date}", { date: viennaTime(opens, { dateStyle: "medium" }) }),
          " ",
          el("span", { class: "meta" }, t("as the resort announced it")),
        )
      : "",
    avalanche?.danger_level
      ? el(
          "p",
          {},
          `${t("Avalanche danger")}: `,
          el("span", { class: `badge lvl${avalanche.danger_level}` }, String(avalanche.danger_level)),
          ` ${dangerName(avalanche.danger)}`,
        )
      : "",
    el("p", { "data-part": "closed-snow", hidden: "" }),
  );
}

// The change since the run a day before (the one nearest to 24 hours before the latest, within 6 hours): opened lifts
// and slopes, and km. Only while the resort is open and its counts were read this run; null without a change.
const DAY_MS = 864e5;
/** @param {Resort} r @param {ResortHistory["runs"]} runs */
function sinceYesterday(r, runs) {
  if (statusKey(r) !== "open" || r.status_from || !runs.time.length) return null;
  const target = Date.parse(r.fetched_at) - DAY_MS;
  let best = -1;
  for (const [i, time] of runs.time.entries()) {
    const off = Math.abs(Date.parse(time) - target);
    if (off <= DAY_MS / 4 && (best < 0 || off < Math.abs(Date.parse(runs.time[best]) - target))) best = i;
  }
  if (best < 0 || runs.status[best] === "no_report") return null;
  /** @param {number | null | undefined} now @param {number | null | undefined} then */
  const diff = (now, then) => (present(now) && present(then) ? Math.round((now - then) * 10) / 10 : null);
  const change = {
    lifts: diff(r.lifts?.open, runs.lifts_open[best]),
    slopes: diff(r.slopes?.open, runs.slopes_open[best]),
    km: diff(r.slopes?.open_km, runs.slopes_open_km?.[best]),
  };
  return change.lifts || change.slopes || change.km ? change : null;
}
/** @param {number} n */
const signed = (n) => (n > 0 ? `+${number(n)}` : `−${number(-n)}`);

// The change since yesterday: a line under the status sentence, and a note in the lifts' and slopes' tiles.
/** @param {Resort} r @param {ResortHistory["runs"]} runs */
function showChange(r, runs) {
  const change = sinceYesterday(r, runs);
  const line = /** @type {HTMLElement | null} */ (page.querySelector("[data-part='change']"));
  for (const slot of page.querySelectorAll("[data-delta]")) slot.replaceChildren();
  if (!change) {
    if (line) line.hidden = true;
    return;
  }
  for (const slot of page.querySelectorAll("[data-delta]")) {
    const n = change[/** @type {"lifts" | "slopes"} */ (slot.getAttribute("data-delta"))];
    if (n)
      slot.replaceChildren(
        " · ",
        el("b", { class: n > 0 ? "up" : "down" }, t("{change} since yesterday", { change: signed(n) })),
      );
  }
  if (!line) return;
  const parts = [
    change.lifts ? t("{change} lifts|change", { change: signed(change.lifts), n: Math.abs(change.lifts) }) : null,
    change.slopes ? t("{change} slopes|change", { change: signed(change.slopes), n: Math.abs(change.slopes) }) : null,
  ].filter((part) => part !== null);
  const km = change.km ? `${signed(change.km)} km` : null;
  const text = parts.length
    ? new Intl.ListFormat(LANG).format(parts) + (km ? ` (${km})` : "")
    : /** @type {string} */ (km);
  const up = (change.lifts ?? 0) + (change.slopes ?? 0) + (change.km ?? 0) > 0;
  line.className = `change ${up ? "up" : "down"}`;
  line.replaceChildren(
    el("span", { "aria-hidden": "true" }, up ? "▲ " : "▼ "),
    t("Since yesterday: {changes}", { changes: text }),
  );
  line.hidden = false;
}

// Why numbers are missing, from the README's "Status".
/** @param {Resort} r */
function statusNote(r) {
  // status_from: this run couldn't read the status, kept from that run's (for 2 days, then no report).
  const since = r.status_from && viennaTime(r.status_from);
  if (r.status_from && Date.parse(r.fetched_at) - Date.parse(r.status_from) > 2 * 864e5)
    return t(
      "No report: the resort's report couldn't be read since {since}; only the area's size (lifts, slopes, km) is kept.",
      { since },
    );
  const kept = since
    ? t("Status, lifts and slopes as read {since}: the latest report couldn't be read.", { since })
    : "";
  if (r.status === "closed")
    return [t("Closed: no snow depths are shown, since closed resorts' reports often still carry last season's."), kept]
      .join(" ")
      .trim();
  if (statusKey(r) === "no_report")
    return [
      t(
        "No report for 14 days: only the area's size (lifts, slopes, km) is kept; the 0 open lifts means not reported.",
      ),
      kept,
    ]
      .join(" ")
      .trim();
  return kept || null;
}

// The season's first and last day as the resort announced them (experimental `season`): announcements, not status.
/** @param {Resort} r */
function seasonCard(r) {
  const season = r.season;
  if (!season || !(season.opens || season.closes)) return null;
  const day = (/** @type {string} */ date) => viennaTime(date, { dateStyle: "medium" });
  const today = new Date().toISOString().slice(0, 10);
  const lines = [
    season.opens &&
      (season.opens.date <= today
        ? t("Opened {date}", { date: day(season.opens.date) })
        : t("Opens {date}", { date: day(season.opens.date) })),
    season.closes && t("Closes {date}", { date: day(season.closes.date) }),
  ].filter(Boolean);
  return el(
    "section",
    { class: "card", "data-part": "season" },
    el("h2", {}, t("Season")),
    el("p", {}, lines.join(" · ")),
    el("p", { class: "meta" }, t("As the resort announced it: it can open later or close earlier.")),
  );
}

// The resort's status in one sentence, with when it was read: what a reader (or an AI assistant quoting the page)
// takes away from the header, without the tiles. Drawn at build time too, so it's in the page's HTML.
/** @param {Resort} r @param {string} checked */
function summary(r, checked) {
  const status = statusKey(r);
  const number = new Intl.NumberFormat(LANG, { maximumFractionDigits: 1 });
  const { lifts, slopes, snow } = r;
  const facts =
    status === "open"
      ? [
          present(lifts?.open) && lifts?.total
            ? t("{open} of {total} lifts", { open: lifts.open, total: lifts.total })
            : null,
          present(slopes?.open_km) && slopes?.total_km
            ? t("{open} of {total} km of slopes", {
                open: number.format(slopes.open_km),
                total: number.format(slopes.total_km),
              })
            : present(slopes?.open) && slopes?.total
              ? t("{open} of {total} slopes", { open: slopes.open, total: slopes.total })
              : null,
          snow?.mountain_cm ? t("{cm} cm of snow on the mountain", { cm: snow.mountain_cm }) : null,
          snow?.fresh_cm ? t("{cm} cm of fresh snow", { cm: snow.fresh_cm }) : null,
        ].filter((f) => f !== null)
      : [];
  const values = { time: "\u0001", name: r.name, facts: new Intl.ListFormat(LANG).format(facts) };
  const text =
    status === "open"
      ? facts.length
        ? t("As of {time}, {name} is open: {facts}.", values)
        : t("As of {time}, {name} is open.", values)
      : status === "closed"
        ? t("As of {time}, {name} is closed.", values)
        : t("As of {time}, {name} has no current report.", values);
  // The time in words, in the page's language (English as in Britain), with its time zone.
  const time = el(
    "time",
    { datetime: checked },
    dateFormat(LANG === "en" ? "en-GB" : LANG, {
      timeZone: "Europe/Vienna",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(new Date(checked)),
  );
  const [before, after = ""] = text.split("\u0001");
  return el("p", { class: "lede" }, before, time, after);
}

/** @param {Resort} r */
function header(r) {
  const status = statusKey(r);
  // The region opens the list of all resorts filtered to it, the country its own page.
  const filterLink = (text, params) =>
    el("a", { class: "where", href: `resorts.html?${new URLSearchParams(params)}` }, text);
  const where = [
    r.region ? filterLink(r.region, { country: r.country, region: r.region }) : null,
    el("a", { class: "where", href: countryPagePath(r.country) }, countryName(r.country)),
  ]
    .filter((link) => link !== null)
    .flatMap((link, i) => (i ? [" · ", link] : [link]));
  const { checked, changed, days, stale } = reportTimes(r);
  // When the report was read: a chip at the end of the status row; clicked, it shows when the resort last changed
  // its report too. Wide screens say "Checked …" in full, narrow ones just the time.
  const clock = el("span", { class: "clock", "aria-hidden": "true" });
  clock.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"' +
    ' stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  const checkedText = t("Checked {time}", { time: viennaTime(checked) });
  const changedText = changed && t("resort's last change {time}", { time: viennaTime(changed) });
  const short = viennaTime(checked, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const when = el(
    "details",
    { class: stale ? "when stale" : "when" },
    el(
      "summary",
      { class: "checked" },
      clock,
      el("span", { class: "long" }, checkedText),
      el("span", { class: "short" }, short),
    ),
    el("div", {}, el("span", {}, checkedText), changedText ? el("span", { class: "changed" }, changedText) : ""),
  );
  closeOnOutside(when);
  const unchanged =
    stale && !r.status_from
      ? t("The resort hasn't changed its report for {n} days: check its own page.", { n: days })
      : "";
  const note = statusNote(r);
  return el(
    "header",
    { class: "resort-head" },
    backLink(),
    el(
      "div",
      { class: "head-row" },
      el(
        "div",
        { class: "head-main" },
        el(
          "div",
          { class: "title" },
          el("h1", {}, r.name),
          el(
            "div",
            { class: "actions" },
            r.website
              ? el(
                  "a",
                  { class: "pill website", href: r.website, rel: "noopener" },
                  t("Resort website"),
                  el("span", { "aria-hidden": "true" }, " ↗"),
                )
              : "",
            favoriteButton(r, true),
            compareLink(r),
          ),
        ),
        // The other names it's searched by: a search for "Planai" that found Schladming says why.
        r.aliases?.length
          ? el("p", { class: "aliases" }, t("Also known as {names}", { names: r.aliases.join(" · ") }))
          : "",
        el(
          "div",
          { class: "facts" },
          el(
            "span",
            { class: "status status-badge", "data-status": status },
            el("span", { class: "dot" }),
            STATUS_LABELS[status],
          ),
          el("span", {}, ...where),
          when,
        ),
        summary(r, checked),
        el("p", { class: "change", "data-part": "change", hidden: "" }),
        fnuggCredit(r),
      ),
    ),
    unchanged ? el("p", { class: "meta stale" }, unchanged) : "",
    note ? el("p", { class: "meta" }, note) : "",
  );
}

/** @param {DangerRating} rating */
function elevation(rating) {
  const { lower_bound: lower, upper_bound: upper } = rating;
  const bound = (b) => (b === "treeline" ? t("the treeline") : `${b} m`);
  if (present(lower) && present(upper)) return `${bound(lower)} – ${bound(upper)}`;
  if (lower === "treeline") return t("above the treeline");
  if (upper === "treeline") return t("below the treeline");
  if (present(lower)) return t("above {m} m", { m: lower });
  if (present(upper)) return t("below {m} m", { m: upper });
  return t("all elevations");
}

/** @param {Avalanche | null | undefined} bulletin */
function avalanche(bulletin) {
  if (!bulletin) return null;
  const ratings = bulletin.ratings.map((rating) => {
    const level = DANGER_LEVELS[rating.level];
    const period = PERIODS[rating.period] ? `, ${PERIODS[rating.period]}` : "";
    return el(
      "div",
      {},
      level ? el("span", { class: `badge lvl${level}` }, String(level)) : el("span", { class: "badge" }, "–"),
      `${dangerName(rating.level)}: ${elevation(rating)}${period}`,
    );
  });
  const problems = bulletin.problems.length
    ? el(
        "p",
        { class: "meta" },
        t("Problems: {list}", { list: bulletin.problems.map((p) => PROBLEMS[p] ?? label(p)).join(", ") }),
      )
    : "";
  return el(
    "section",
    { class: "card" },
    el("h2", {}, t("Avalanche bulletin")),
    el("div", {}, el("strong", {}, bulletin.region), el("span", { class: "meta" }, ` (${bulletin.region_id})`)),
    el("div", { class: "ratings" }, ...ratings),
    problems,
    el(
      "p",
      { class: "meta" },
      t("Valid {from} – {until}", { from: viennaTime(bulletin.valid_from), until: viennaTime(bulletin.valid_until) }),
    ),
  );
}

/** @param {Resort} r */
function data(r) {
  const url = new URL(resortPath(r), location.href).href;
  const input = el("input", { type: "text", readonly: "", value: url, "aria-label": t("JSON URL") });
  input.addEventListener("focus", () => input.select());
  const copy = el("button", { type: "button" }, t("Copy"));
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(url);
      copy.textContent = t("Copied");
    } catch {
      input.select();
      copy.textContent = t("Press ⌘C");
    }
    setTimeout(() => (copy.textContent = t("Copy")), 2000);
  });
  const section = el(
    "section",
    { class: "card data" },
    el("h2", {}, t("Data")),
    el(
      "div",
      { class: "meta" },
      t("This resort's JSON, e.g. for the "),
      el(
        "a",
        { class: "external", href: "https://trmnl.com/recipes/ski-resort-snow-report-219253", rel: "noopener" },
        t("TRMNL plugin"),
      ),
      t(": paste it as its Resort."),
    ),
    el("div", { class: "url" }, input, copy, el("a", { href: resortPath(r) }, t("Open|file"))),
  );
  return section;
}

/** @param {Resort} r */
function sources(r) {
  const { conditions, resort_info } = r.source_details;
  /** @type {[string, SourceRef[]][]} */
  const groups = [
    [t("Current conditions"), conditions],
    [t("Resort information"), resort_info],
  ];
  const parts = groups
    .filter(([, refs]) => refs.length)
    .flatMap(([title, refs], i) => [
      el("div", i ? { class: "meta", style: "margin-top:12px" } : { class: "meta" }, title),
      el("ul", { class: "sources" }, ...refs.map((ref) => sourceItem(ref))),
    ]);
  return parts.length ? el("section", { class: "card data" }, el("h2", {}, t("Sources")), ...parts) : null;
}

// The groups the resort is in, from its linked_area and ski_region: a card for each, under the map, with the
// group's name and the other members, by name, status and the line of numbers from the index, each to its own
// page, with its flag when it is in another country than most of the group; the open ones first.
// Resolves to how many cards it drew.
/** @param {Resort} r @param {HTMLElement} container @returns {Promise<number>} */
async function groupCards(r, container) {
  if (!r.linked_area && !r.ski_region) {
    container.remove();
    return 0;
  }
  const [groups, index] = await Promise.all([loadGroups(), loadIndex().catch(() => null)]);
  /** @type {Map<string, IndexResort>} */
  const resorts = new Map((index?.resorts ?? []).map((x) => [resortKey(x), x]));
  /** @type {[string | undefined, string, string][]} */
  const wanted = [
    [r.linked_area, t("Linked ski area"), t("Linked resorts")],
    [r.ski_region, t("Ski region"), t("Other resorts in the region")],
  ];
  const cards = wanted.flatMap(([id, title, membersTitle]) => {
    const group = id ? groups[id] : undefined;
    if (!group) return [];
    const main = mainCountry(group.members, r.country);
    const others = orderedMembers(
      group.members.filter((key) => key !== resortKey(r)),
      resorts,
    ).map((key) => {
      const [country, resortId] = key.split("/");
      const known = resorts.get(key);
      const dot = el("span", {
        class: "dot",
        style: `--c:${STATUS_COLORS[known ? statusKey(known) : "no_report"]}`,
        "aria-hidden": "true",
      });
      if (known) dot.title = STATUS_LABELS[statusKey(known)];
      const flag =
        country === main
          ? ""
          : el("span", { class: "flag", "data-country": country, title: countryName(country), role: "img" });
      if (flag) flag.setAttribute("aria-label", countryName(country));
      return el(
        "li",
        {},
        dot,
        // The status in words for screen readers and what reads the page as text: the colour alone doesn't say it.
        known ? el("span", { class: "sr-only" }, `${STATUS_LABELS[statusKey(known)]}: `) : "",
        el(
          "div",
          {},
          el(
            "div",
            { class: "name" },
            el("a", { href: resortPage({ country, id: resortId }) }, known?.name ?? resortId),
            flag,
          ),
          known ? memberSummary(known) : "",
        ),
      );
    });
    return [
      el(
        "section",
        { class: "card group" },
        el("h2", {}, title),
        el("a", { class: "group-name", href: areaPage(/** @type {string} */ (id)) }, group.name),
        others.length ? el("div", { class: "meta" }, membersTitle) : "",
        others.length ? el("ul", { class: "members" }, ...others) : "",
      ),
    ];
  });
  container.replaceWith(...cards);
  return cards.length;
}

// History: the latest HISTORY_DAYS of runs, from the resort's history file (one list per value, an entry per run),
// which also gives the "Change history" card (resort-timeline.js).
// `collected` says since when: the history starts with the resort's first run (it keeps a year).
/** @param {Resort} r @returns {Promise<ResortHistory["runs"]>} */
async function loadHistory(r) {
  const response = await fetch(historyPath(r), { cache: "no-cache" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return /** @type {ResortHistory} */ (await response.json()).runs;
}

// Experimental: when each lift opened and closed (history/<country>/<id>.lifts.json), where the source lists its
// lifts; null without one.
/** @param {Resort} r @returns {Promise<LiftHistory | null>} */
async function loadLiftHistory(r) {
  const response = await fetch(`/history/${r.country}/${r.id}.lifts.json`, { cache: "no-cache" });
  return response.ok ? response.json() : null;
}

/** @param {ResortHistory["runs"]} runs @param {HTMLElement} container @param {HTMLElement} collected */
function historyChart(runs, container, collected) {
  if (runs.time.length) {
    // A month's name, so English reads "24 October 2026" rather than the Austrian "24. Oktober 2026".
    const date = new Date(runs.time[0]).toLocaleDateString(LANG === "en" ? "en-GB" : DATE_LOCALE, {
      timeZone: "Europe/Vienna",
      dateStyle: "long",
    });
    collected.textContent = t("Collected since {date}.", { date });
    collected.hidden = false;
  }
  const since = Date.now() - HISTORY_DAYS * 864e5;
  const recent = runs.time.map((time, i) => ({ t: new Date(time), i })).filter((run) => run.t.getTime() >= since);
  const series = (key) => recent.map(({ t, i }) => ({ t, v: runs[key][i] }));
  container.replaceChildren(
    chart(t("Snow on the mountain"), "cm", "var(--accent)", series("mountain_cm")),
    chart(t("Fresh snow"), "cm", "var(--accent)", series("fresh_cm")),
    chart(t("Open lifts"), "", "var(--open)", series("lifts_open")),
    chart(t("Open slopes"), "", "var(--open)", series("slopes_open")),
  );
}

// Whether these scripts run at build time, in scripts/resorts.mjs, to write the resort's own page (DEVELOPMENT.md
// "Resort pages"): then there's no map and no charts, and render() is awaited for everything else.
const PRERENDERING = Boolean(window.PRERENDER);
// No map then: what waits for one (the lists' "on the map" buttons) is let go at once, not kept page after page.
if (PRERENDERING) mapItemsReady(null);

// What a page built by scripts/resorts.mjs was drawn from (the resort, its details and its forecast), so that the
// page is drawn again from them rather than read again; null on resort?r=….
/** @returns {{ resort: Resort, details: ResortDetails | null, weather: ResortWeather | null } | null} */
function builtWith() {
  const data = document.getElementById("resort-data");
  return data ? JSON.parse(data.textContent ?? "null") : null;
}

// The resorts closest to r, each to its page: only on the resort's own page, from the index at build time, and
// only when it's in no group (whose cards list the resorts around it already).
/** @param {Resort} r @param {HTMLElement} container */
async function nearbyCard(r, container) {
  const index = await loadIndex();
  const { location: here } = r;
  if (!here) return container.remove();
  const rad = Math.PI / 180;
  /** @param {{ lat: number, lon: number }} there */
  const km = (there) => {
    const x = (there.lon - here.lon) * Math.cos(((here.lat + there.lat) / 2) * rad);
    return Math.hypot(x, there.lat - here.lat) * rad * 6371;
  };
  const closest = index.resorts
    .filter((x) => x.location && resortKey(x) !== resortKey(r))
    .map((x) => ({ x, d: km(/** @type {{ lat: number, lon: number }} */ (x.location)) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, NEARBY);
  if (!closest.length) return container.remove();
  container.replaceChildren(
    el("h2", {}, t("Nearby resorts")),
    el(
      "ul",
      { class: "members" },
      ...closest.map(({ x }) =>
        el(
          "li",
          {},
          el("span", { class: "dot", style: `--c:${STATUS_COLORS[statusKey(x)]}` }),
          el("div", {}, el("div", { class: "name" }, el("a", { href: resortPage(x) }, x.name)), memberSummary(x)),
        ),
      ),
    ),
  );
  container.hidden = false;
}
const NEARBY = 8;

// The counts of a closed resort's lifts and slopes, behind their title: a <details> in the card.
/** @param {HTMLElement} card */
function foldCounts(card) {
  const fold = el("details", { class: "fold" }, el("summary", {}, t("Lifts and slopes")));
  const inner = el("div", { class: "breakdown" }, ...card.childNodes);
  fold.append(inner);
  card.className = "card counts-fold";
  card.replaceChildren(fold);
}

// A closed resort's card: the new snow the forecast gives for the week, at the top of the resort.
/** @param {ResortWeather | undefined} w */
function closedSnow(w) {
  const line = /** @type {HTMLElement | null} */ (page.querySelector("[data-part='closed-snow']"));
  if (!line || !w?.points.length) return;
  const top = [...w.points].sort((a, b) => b.elevation_m - a.elevation_m)[0];
  const cm = weekSnow(top);
  line.replaceChildren(
    cm ? t("Forecast: {cm} cm of new snow in 7 days", { cm }) : t("Forecast: no new snow in 7 days"),
  );
  line.hidden = false;
}

/**
 * Draws the resort into the page. details and weather: the files the page was built with, rather than read; built:
 * the page has been drawn already, at build time (resorts.mjs), and its cards that need more files than those (the
 * groups', the nearby resorts', the change history until the history is in) are kept. Resolves once everything
 * but the map and the charts is drawn.
 * @param {Resort} r
 * @param {{ details?: ResortDetails | null, weather?: ResortWeather | null, built?: boolean }} [from]
 */
async function render(r, { details = null, weather = null, built = false } = {}) {
  const kept = built
    ? {
        side: [...page.querySelectorAll(".side > .card.group, .side > [data-part='nearby']")],
        timeline: /** @type {HTMLElement | null} */ (page.querySelector("[data-part='timeline']")),
        lifts: /** @type {HTMLElement | null} */ (page.querySelector("[data-part='lift-season']")),
      }
    : null;
  const mapBox = el("div", { id: "map", role: "region", "aria-label": t("Map of {name}", { name: r.name }) });
  const historyBox = el("div", { class: "charts" }, liftLoader({ small: true }));
  const collected = el("p", { class: "meta", style: "margin:10px 0 0", hidden: "" });
  // Replaced by the cards of the resort's groups once json/groups.json is in; nothing without groups.
  const groupsBox = el("div", { hidden: "" });
  // Filled with the closest resorts, on the resort's own page.
  const nearbyBox = el("section", { class: "card group", "data-part": "nearby", hidden: "" });
  // Filled by weatherCard once the forecast is in.
  const weatherBox = el("section", { class: "card weather", hidden: "" });
  // Filled by timelineCard once the history is in.
  const timelineBox = kept?.timeline ?? el("section", { class: "card", "data-part": "timeline", hidden: "" });
  // Filled by liftsCard once the lift history is in, where there is one.
  const liftsBox = kept?.lifts ?? el("section", { class: "card", "data-part": "lift-season", hidden: "" });
  const [counts, ...lists] = breakdown(r, details);
  if (counts) {
    counts.id = "breakdown";
    // A closed resort's counts are all 0: what lifts and slopes it has, folded.
    if (r.status === "closed") foldCounts(counts);
  }
  const main = el(
    "div",
    { class: "stack" },
    tiles(r),
    weatherBox,
    ...(counts ? [counts, ...lists] : []),
    ...[stations(r.snow.stations), avalanche(r.avalanche)].filter(Boolean),
    el(
      "section",
      { class: "card", "data-part": "history" },
      el("h2", {}, t("Last {n} days", { n: HISTORY_DAYS })),
      historyBox,
      collected,
    ),
    timelineBox,
    liftsBox,
  );
  page.replaceChildren(
    header(r),
    el(
      "div",
      { class: "layout" },
      main,
      el(
        "aside",
        { class: "side" },
        el(
          "div",
          { class: "map-box" },
          mapBox,
          el("a", { class: "map-link", href: resortOnMap(r) }, t("Map of all resorts →")),
        ),
        ...(kept ? kept.side : [groupsBox, ...(PRERENDERING ? [nearbyBox] : [])]),
        ...[seasonCard(r)].filter((card) => card !== null),
        ...[sources(r)].filter((card) => card !== null),
        data(r),
      ),
    ),
  );
  if (!PRERENDERING) {
    resortMap(r, mapBox).catch(() => {
      mapItemsReady(null);
      mapBox.classList.remove("loading");
      mapBox.replaceChildren(el("p", { class: "empty" }, t("The map could not load.")));
    });
  }
  const tasks = [
    weatherCard(r, weatherBox, weather)
      .then((w) => closedSnow(w))
      .catch(() => weatherBox.remove()),
    Promise.all([loadHistory(r), loadLiftHistory(r).catch(() => null)])
      .then(([runs, lifts]) => {
        if (!PRERENDERING) historyChart(runs, historyBox, collected);
        timelineCard(runs, timelineBox, lifts);
        showChange(r, runs);
        // In the browser only: a cell per lift and day is too much for every page's HTML by the spring.
        if (!PRERENDERING) liftsCard(lifts, runs, liftsBox);
      })
      .catch((error) => {
        timelineBox.remove();
        liftsBox.remove();
        historyBox.replaceChildren(el("p", { class: "empty" }, t("No history ({message}).", error)));
      }),
    ...listsDrawn.splice(0),
  ];
  // The nearby resorts only without a group's card.
  if (!kept) {
    tasks.push(
      groupCards(r, groupsBox)
        .catch(() => {
          groupsBox.remove();
          return 0;
        })
        .then((cards) =>
          PRERENDERING && !cards ? nearbyCard(r, nearbyBox).catch(() => nearbyBox.remove()) : nearbyBox.remove(),
        ),
    );
  }
  await Promise.all(tasks);
}

// The resort's page at build time (scripts/resorts.mjs): the page's HTML, drawn from the resort's files.
/** @param {Resort} r @param {ResortDetails | null} details @param {ResortWeather | null} weather */
export async function prerender(r, details, weather) {
  await render(r, { details, weather });
  return page.innerHTML;
}

async function show() {
  // Drawn at build time: drawn again from the same files, the same, with what only works in a browser.
  const built = builtWith();
  if (built) return render(built.resort, { details: built.details, weather: built.weather, built: true });
  const wanted = requested();
  if (!wanted) return fail(t("No resort given."));
  page.replaceChildren(liftLoader());
  const response = await fetch(resortPath(wanted), { cache: "no-cache" });
  if (response.status === 404) return fail(t("There's no such resort."));
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  /** @type {Resort} */
  const r = await response.json();
  // resort?r=…: the resort's own page instead (its id from the file: a village merged into an area has the area's).
  if (!location.pathname.includes("/resort/")) return moveTo(resortPage(r));
  document.title = `${r.name} – LiftRadar`;
  return render(r);
}

if (!PRERENDERING) show().catch((error) => fail(t("Could not load the resort ({message}).", error)));
