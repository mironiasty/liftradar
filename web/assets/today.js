// today.html: the day's news, what changed in every resort against the day before, from the day's file
// (experimental/changes/<day>.json, written by scripts/changes.mjs with the rules of the resort page's change history)
// and json/index.json for the resorts' names. At /today the latest day; at /changes/<day> (a copy of the page the
// build writes for each day, DEVELOPMENT.md "Today page") that day. Filtered by country, region and favourites.

import { loadIndex, resortKey } from "./data.js";
import { closeOnOutside, el } from "./dom.js";
import { favorites } from "./favorites.js";
import { capitalized } from "./format.js";
import { addHomePlace, chosePlace, homePlaceButton } from "./home-place.js";
import { countryName, DATE_LOCALE, dateFormat, LANG, t, viennaTime } from "./i18n.js";
import { LIFT_TYPE, liftIcon } from "./lifts.js";
import { rememberBack, resortPage } from "./pages.js";
import { countryMenu, liftLoader, tile } from "./widgets.js";

const CHANGES_URL = "/experimental/changes";
// Rows shown in a list before "Show all".
const NEWS_ROWS = 8;

// The day's file and days.json: ChangesDay, ChangesEvent, … (types/globals.d.ts, from scripts/changes-day.schema.json).

const countryNode = /** @type {HTMLDetailsElement} */ (document.getElementById("country"));
const regionSelect = /** @type {HTMLSelectElement} */ (document.getElementById("region"));
const favouritesButton = /** @type {HTMLButtonElement} */ (document.getElementById("favourites"));
const dayInput = /** @type {HTMLInputElement} */ (document.getElementById("day"));
const tilesNode = /** @type {HTMLElement} */ (document.getElementById("tiles"));
const newsNode = /** @type {HTMLElement} */ (document.getElementById("news"));
const updatedNode = /** @type {HTMLElement} */ (document.getElementById("updated"));
const updatedMenu = /** @type {HTMLDetailsElement} */ (document.querySelector(".updated-menu"));
closeOnOutside(updatedMenu);

const saved = new URLSearchParams(location.search);
// Without a place there, the visitor's region (home-place.js, "My region").
addHomePlace(saved);
// Set by the build (scripts/changes.mjs), which draws each day's page with prerender().
const PRERENDERING = Boolean(window.PRERENDER);
// The day in the address: /changes/2026-11-26 (or ?d=, as the dev server's page has it too); none at /today.
let askedDay = location.pathname.match(/\/changes\/(\d{4}-\d\d-\d\d)/)?.[1] ?? saved.get("d");
let country = "";
let onlyFavourites = saved.get("fav") === "1";
/** @type {Map<string, IndexResort>} */
let resorts = new Map();
/** @type {ChangesDay} */
let file;

// The page of a day, as from the language's folder (the copies at /changes/<day> have a <base> there).
/** @param {string} day */
const dayPage = (day) => `changes/${day}`;
/** @param {string} day YYYY-MM-DD @param {Intl.DateTimeFormatOptions} options */
const dayText = (day, options) =>
  dateFormat(LANG === "en" ? "en-GB" : DATE_LOCALE, { ...options, timeZone: "UTC" }).format(
    new Date(`${day}T12:00:00Z`),
  );
const shortDate = (/** @type {string} */ day) => dayText(day, { day: "numeric", month: "short" });
const longDate = (/** @type {string} */ day) => dayText(day, { weekday: "long", day: "numeric", month: "long" });
const viennaToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna" }).format(new Date());
const number = new Intl.NumberFormat(LANG, { maximumFractionDigits: 1 });
/** @param {number} n */
const signed = (n) => (n > 0 ? `+${number.format(n)}` : n < 0 ? `−${number.format(-n)}` : "±0");

/** @param {string} path @returns {Promise<any>} */
async function loadJson(path) {
  const response = await fetch(path, { cache: "no-cache" });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

// Whether a resort is in the chosen country, region and favourites.
/** @param {{ c: string, region?: string|null }} item @param {string} region */
function chosen(item, region) {
  if (country && item.c !== country) return false;
  return !region || item.region === region;
}

// Small icons in the text's colour, as in the resort page's change history: a gondola, a slope, a snowflake.
const ICONS = {
  lifts:
    '<path d="M2 8.5 22 4.5M12 6.5V10"/><circle cx="12" cy="6.5" r="1.4" fill="currentColor" stroke="none"/>' +
    '<rect x="6.5" y="10" width="11" height="10.5" rx="3"/><rect x="8.8" y="12.3" width="6.4" height="3.4" rx="1"/>',
  slopes:
    '<path d="M2.5 20.5h19L2.5 7.5z" fill="currentColor" fill-opacity=".25"/><path d="M8 11.3V2.5l6.5 2.7L8 7.8"/>',
  snow: '<path d="M12 12L12 2.5M12 12L3.8 7.3M12 12L3.8 16.8M12 12L12 21.5M12 12L20.2 16.8M12 12L20.2 7.2M9.7 3.5 12 5.8l2.3-2.3M9.7 20.5l2.3-2.3 2.3 2.3"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  down: '<path d="M12 5v14M5 12l7 7 7-7"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
  new: '<path d="M12 5v14M5 12h14"/>',
};
/** @param {keyof typeof ICONS} name @param {number} [size] */
function icon(name, size = 16) {
  const node = el("span", { class: "icon", "aria-hidden": "true" });
  node.innerHTML =
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"` +
    ` stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return node;
}

// "4/20" with a lift or slope icon, or nothing.
/** @param {OpenOf | undefined} pair @param {"lifts"|"slopes"} what @param {string} [extra] */
function openChip(pair, what, extra = "") {
  if (!pair || pair[0] === null) return "";
  const text = pair[1] === null ? `${pair[0]}` : `${pair[0]}/${pair[1]}`;
  const words =
    what === "lifts"
      ? t("{open} of {total} lifts", { open: pair[0], total: pair[1] ?? "–" })
      : t("{open} of {total} slopes", { open: pair[0], total: pair[1] ?? "–" });
  return el("span", { class: `chip ${extra}`.trim(), title: words }, icon(what, 14), text);
}

// "+2 [lift] −1 [slope]"
/** @param {{ lifts: number, slopes: number }} change */
function changeChips(change) {
  return /** @type {const} */ (["lifts", "slopes"])
    .filter((what) => change[what])
    .map((what) => {
      const n = change[what];
      const words = what === "lifts" ? t("Open lifts: {n}", { n: signed(n) }) : t("Open slopes: {n}", { n: signed(n) });
      return el("span", { class: n > 0 ? "chip up" : "chip down", title: words }, signed(n), icon(what, 14));
    });
}

// The mark of what the afternoon's read added.
const afternoon = () => el("span", { class: "pm", title: t("In the afternoon's read (about 13:40)") }, "13:40");

// A resort's row: its flag, name and place, a note, and chips at the end.
/** @param {ChangesEvent} e @param {string} note @param {(Node|string)[]} chips */
function row(e, note, chips) {
  const r = /** @type {IndexResort} */ (resorts.get(`${e.c}/${e.id}`));
  const place = [r.region, countryName(r.country)].filter(Boolean).join(", ");
  return el(
    "li",
    {},
    el("span", { class: "flag", "data-country": e.c, "aria-hidden": "true" }),
    el(
      "span",
      { class: "name" },
      el("a", { href: resortPage(r) }, r.name),
      el("small", {}, [place, note].filter(Boolean).join(" · ")),
    ),
    el("span", { class: "chips" }, ...(e.pm && file.runs > 1 ? [afternoon()] : []), ...chips),
  );
}

// A card with a title, a count and its rows, the first NEWS_ROWS shown; nothing without rows.
/** @param {string} title @param {keyof typeof ICONS | null} mark @param {HTMLElement[]} rows @param {string} [extra] */
function section(title, mark, rows, extra = "") {
  if (!rows.length) return null;
  const list = el("ul", { class: "rows" }, ...rows.slice(0, NEWS_ROWS));
  const rest = rows.slice(NEWS_ROWS);
  const more = rest.length
    ? el("button", { class: "more", type: "button" }, t("Show all ({n})", { n: rows.length }))
    : "";
  if (more) {
    more.addEventListener("click", () => {
      list.append(...rest);
      more.remove();
    });
  }
  return el(
    "section",
    { class: `card ${extra}`.trim() },
    el("h2", {}, ...(mark ? [icon(mark, 18)] : []), title, el("span", { class: "count" }, String(rows.length))),
    list,
    more,
  );
}

// The half-width cards in two columns, split so that the taller column is as short as can be (each column keeps the
// cards' order, the first card on the left). Heights are counted in rows, as the page is drawn at build time too,
// with no layout to measure: a card's title and padding are about 1.3 rows, its "Show all" button 0.9. On a narrow
// screen they're one column again, in their own order.
/** @param {HTMLElement[]} cards @returns {HTMLElement[]} */
function columns(cards) {
  if (cards.length < 2) return cards;
  const heights = cards.map(
    (card) => 1.3 + card.querySelectorAll(".rows > li").length + (card.querySelector(".more") ? 0.9 : 0),
  );
  let best = 0;
  let bestTaller = Infinity;
  // Each bit of mask puts a card on the right; the first card stays on the left.
  for (let mask = 0; mask < 1 << cards.length; mask += 2) {
    const right = heights.reduce((sum, h, i) => sum + (mask & (1 << i) ? h : 0), 0);
    const left = heights.reduce((sum, h) => sum + h, 0) - right;
    const taller = Math.max(left, right);
    if (taller < bestTaller - 1e-9) [best, bestTaller] = [mask, taller];
  }
  const sides = [el("div", { class: "column" }), el("div", { class: "column" })];
  cards.forEach((card, i) => {
    card.style.order = String(i);
    sides[best & (1 << i) ? 1 : 0].append(card);
  });
  return [el("div", { class: "columns" }, ...sides)];
}

// "closed since 24 Nov", "closed yesterday", "open since 21 Nov", "open yesterday only".
/** @param {ChangesEvent} e */
function sinceNote(e) {
  if (!e.since) return "";
  if (e.what === "reopen") {
    // since is the last open day: closed from the day after it.
    const closedFrom = new Date(Date.parse(`${e.since}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
    return closedFrom === file.prev ? t("closed yesterday") : t("closed since {date}", { date: shortDate(closedFrom) });
  }
  if (e.what === "closed_day") return t("closed for a day: open again the next day");
  return e.since === file.prev ? t("open yesterday only") : t("open since {date}", { date: shortDate(e.since) });
}

// A resort's lifts that started or stopped, each with its type's icon; the first LIFTS_SHOWN, then "+3".
const LIFTS_SHOWN = 6;
/** @param {ChangesEvent} e */
function liftLine(e) {
  const lifts = [
    ...(e.started ?? []).map((l) => /** @type {const} */ ([l, "up"])),
    ...(e.stopped ?? []).map((l) => /** @type {const} */ ([l, "down"])),
  ];
  const item = (/** @type {readonly [ChangesLift, "up"|"down"]} */ [[name, type, late], way]) =>
    el(
      "span",
      {
        class: `lift-item ${way}`,
        title: `${way === "up" ? t("Started") : t("Stopped")}: ${name} (${LIFT_TYPE[type] ?? type})${
          late ? `, ${t("In the afternoon's read (about 13:40)")}` : ""
        }`,
      },
      el("span", { class: "way", "aria-hidden": "true" }, way === "up" ? "▲" : "▼"),
      liftIcon(type),
      name,
    );
  const line = el("span", { class: "lift-items" }, ...lifts.slice(0, LIFTS_SHOWN).map(item));
  const rest = lifts.slice(LIFTS_SHOWN);
  if (rest.length) {
    const more = el("button", { class: "lift-more", type: "button" }, `+${rest.length}`);
    more.addEventListener("click", () => more.replaceWith(...rest.map(item)));
    line.append(more);
  }
  return line;
}

// The day's totals, in tiles: open resorts and lifts against the day before, openings and closings, the most snow.
/** @param {string} region @param {ChangesEvent[]} events */
function tiles(region, events) {
  const rows = file.regions.filter((r) => chosen(r, region));
  const sum = (/** @type {(r: ChangesRegion) => number} */ value) => rows.reduce((a, r) => a + value(r), 0);
  const tracked = sum((r) => r.tracked);
  const delta = (/** @type {"open"|"lifts"} */ key) => {
    if (!file.prev) return "";
    const d = sum((r) => r[key] - (r.prev?.[key] ?? 0));
    return el("span", { class: d > 0 ? "delta up" : d < 0 ? "delta down" : "delta" }, signed(d));
  };
  const opened = events.filter((e) => e.what === "season" || e.what === "reopen").length;
  const closed = events.filter((e) => e.what === "closed" || e.what === "closed_day").length;
  const snow = events.filter((e) => e.what === "snow").sort((a, b) => (b.cm ?? 0) - (a.cm ?? 0))[0];
  const snowAt = snow && resorts.get(`${snow.c}/${snow.id}`);
  const liftEntries = events.filter((e) => e.what === "lifts");
  const liftSum = (/** @type {"started"|"stopped"} */ key) =>
    liftEntries.reduce((a, e) => a + (e[key]?.length ?? 0), 0);
  const list = [
    // The favourites' totals aren't in the day's file, only their events.
    ...(onlyFavourites
      ? []
      : [
          tile(
            t("Open resorts"),
            [number.format(sum((r) => r.open)), delta("open")],
            t("of {n} tracked", { n: tracked }),
          ),
          tile(
            t("Open lifts"),
            [number.format(sum((r) => r.lifts)), delta("lifts")],
            t("{slopes} slopes · {km} km", {
              slopes: number.format(sum((r) => r.slopes)),
              km: number.format(sum((r) => r.km)),
            }),
          ),
        ]),
    tile(
      t("Opened / closed"),
      [
        el("span", { class: "up" }, String(opened)),
        el("span", { class: "slash" }, " / "),
        el("span", { class: "down" }, String(closed)),
      ],
      t("Season openings: {n}", { n: events.filter((e) => e.what === "season").length }),
    ),
    // Only where the source lists its lifts: not every resort.
    ...(liftEntries.length
      ? [
          tile(
            t("Lifts started / stopped"),
            [
              el("span", { class: "up" }, number.format(liftSum("started"))),
              el("span", { class: "slash" }, " / "),
              el("span", { class: "down" }, number.format(liftSum("stopped"))),
            ],
            t("in {n} resorts, lift by lift", { n: number.format(liftEntries.length) }),
          ),
        ]
      : []),
    tile(
      t("Most fresh snow"),
      snow ? `${snow.cm} cm` : "–",
      snowAt ? [snowAt.name, snowAt.region].filter(Boolean).join(", ") : t("Under 10 cm everywhere"),
    ),
  ];
  tilesNode.replaceChildren(...list);
}

function render() {
  const region = regionSelect.value;
  const favourite = new Set(favorites());
  const events = file.events.filter((e) => {
    const r = resorts.get(`${e.c}/${e.id}`);
    if (!r || !chosen({ c: e.c, region: r.region }, region)) return false;
    return !onlyFavourites || favourite.has(`${e.c}/${e.id}`);
  });
  const params = new URLSearchParams();
  if (!location.pathname.includes("/changes/") && askedDay) params.set("d", askedDay);
  if (country) params.set("country", country);
  if (region) params.set("region", region);
  if (onlyFavourites) params.set("fav", "1");
  if (!PRERENDERING) history.replaceState(null, "", location.pathname + (params.size ? `?${params}` : ""));
  // The day links keep the filters.
  const query = [...params].filter(([key]) => key !== "d");
  const suffix = query.length ? `?${new URLSearchParams(query)}` : "";
  for (const [id, day] of /** @type {const} */ ([
    ["prev", file.prev],
    ["next", file.next],
  ])) {
    const link = /** @type {HTMLAnchorElement} */ (document.getElementById(id));
    link.hidden = !day;
    if (day) link.href = `${day === latest ? "today.html" : dayPage(day)}${suffix}`;
  }

  tiles(region, events);
  const of = (/** @type {ChangesEvent["what"][]} */ ...whats) => events.filter((e) => whats.includes(e.what));
  const byLifts = (/** @type {ChangesEvent} */ e) => e.lifts?.[0] ?? 0;
  const season = section(
    t("Opened for the season"),
    "slopes",
    of("season")
      .sort((a, b) => byLifts(b) - byLifts(a))
      .map((e) => row(e, "", [openChip(e.lifts, "lifts", "up"), openChip(e.slopes, "slopes")])),
    "highlight",
  );
  const snow = of("snow")
    .sort((a, b) => (b.cm ?? 0) - (a.cm ?? 0))
    .map((e, _, all) =>
      row(e, "", [
        el(
          "span",
          { class: "bar", "aria-hidden": "true" },
          el("span", { style: `width:${(100 * (e.cm ?? 0)) / (all[0].cm || 1)}%` }),
        ),
        el("span", { class: "chip snow" }, `${e.cm} cm`),
      ]),
    );
  const changes = of("change").filter((e) => e.change);
  const size = (/** @type {ChangesEvent} */ e) => (e.change?.lifts ?? 0) * 100 + (e.change?.slopes ?? 0);
  const changeRow = (/** @type {ChangesEvent} */ e) =>
    row(e, e.best?.lifts || e.best?.slopes ? t("the most this season") : "", [
      ...changeChips(/** @type {{ lifts: number, slopes: number }} */ (e.change)),
      openChip(e.lifts, "lifts"),
    ]);
  const more = changes
    .filter((e) => size(e) > 0)
    .sort((a, b) => size(b) - size(a))
    .map(changeRow);
  const fewer = changes
    .filter((e) => size(e) < 0)
    .sort((a, b) => size(a) - size(b))
    .map(changeRow);
  const reopened = of("reopen")
    .sort((a, b) => byLifts(b) - byLifts(a))
    .map((e) => row(e, sinceNote(e), [openChip(e.lifts, "lifts", "up")]));
  const closed = of("closed", "closed_day")
    .sort((a, b) => (b.before?.lifts?.[0] ?? 0) - (a.before?.lifts?.[0] ?? 0))
    .map((e) =>
      row(e, sinceNote(e), [
        e.before?.lifts && e.before.lifts[0] !== null
          ? el("span", { class: "chip down" }, t("was {n}", { n: `${e.before.lifts[0]}/${e.before.lifts[1] ?? "–"}` }))
          : "",
      ]),
    );
  // Lift by lift: the resorts with the most lifts that started or stopped first.
  const liftsChanged = (/** @type {ChangesEvent} */ e) => (e.started?.length ?? 0) + (e.stopped?.length ?? 0);
  const lifts = of("lifts")
    .sort((a, b) => liftsChanged(b) - liftsChanged(a))
    .map((e) => {
      const chips = [];
      if (e.started?.length)
        chips.push(el("span", { class: "chip up", title: t("Started") }, `+${e.started.length}`, icon("lifts", 14)));
      if (e.stopped?.length)
        chips.push(el("span", { class: "chip down", title: t("Stopped") }, `−${e.stopped.length}`, icon("lifts", 14)));
      const item = row(e, "", chips);
      item.classList.add("lift-row");
      item.querySelector(".name")?.append(liftLine(e));
      return item;
    });
  const added = of("new").map((e) =>
    row(e, e.open ? t("open on its first day") : "", e.open ? [openChip(e.lifts, "lifts")] : []),
  );

  const half = [
    season,
    section(t("Fresh snow"), "snow", snow),
    section(t("Open again"), "up", reopened),
    section(t("Closed"), "down", closed),
    section(t("More open"), "up", more),
    section(t("Less open"), "down", fewer),
    section(t("New in LiftRadar"), "new", added),
  ].filter((card) => card !== null);
  const cards = [...columns(half), section(t("Lift by lift"), "lifts", lifts)].filter((card) => card !== null);
  newsNode.replaceChildren(
    ...(cards.length
      ? cards
      : [
          el(
            "section",
            { class: "card empty" },
            el(
              "p",
              {},
              onlyFavourites && !favourite.size
                ? t("You have no favourites yet: star resorts in the table or on their pages.")
                : t("Nothing changed here on this day."),
            ),
          ),
        ]),
  );
}

function fillRegions(chosenRegion = "") {
  const names = [
    ...new Set(file.regions.flatMap((r) => (r.region && r.c === country && r.tracked ? [r.region] : []))),
  ].sort((a, b) => a.localeCompare(b, LANG));
  regionSelect.replaceChildren(
    el("option", { value: "" }, t("All regions")),
    ...names.map((name) => el("option", { value: name }, name)),
  );
  regionSelect.value = names.includes(chosenRegion) ? chosenRegion : "";
  regionSelect.hidden = !country;
}

function fillFilters() {
  const countries = [...new Set(file.regions.filter((r) => r.tracked).map((r) => r.c))].sort((a, b) =>
    countryName(a).localeCompare(countryName(b), LANG),
  );
  const showCountry = countryMenu(countryNode, countries, (code) => {
    choose(code);
    chosePlace(code ? { country: code, region: "" } : null);
  });
  const choose = (/** @type {string} */ code, /** @type {string} */ region = "") => {
    country = code;
    showCountry(code);
    fillRegions(region);
    render();
    pin.update();
  };
  regionSelect.addEventListener("change", () => {
    render();
    chosePlace({ country, region: regionSelect.value });
  });
  // The pin that makes the place chosen the visitor's region.
  const pin = homePlaceButton(() => (country ? { country, region: regionSelect.value } : null));
  // Not in the days' pages the build draws (the visitor's own).
  if (!PRERENDERING) regionSelect.after(pin.node);
  regionSelect.addEventListener("change", pin.update);
  favouritesButton.setAttribute("aria-pressed", String(onlyFavourites));
  favouritesButton.addEventListener("click", () => {
    onlyFavourites = !onlyFavourites;
    favouritesButton.setAttribute("aria-pressed", String(onlyFavourites));
    render();
  });
  choose(countries.find((code) => code === saved.get("country")) ?? "", saved.get("region") ?? "");
}

// The heading, the line under it and the time of the read, for the day shown.
/** @param {boolean} isToday */
function describe(isToday) {
  const date = longDate(file.day);
  const title = isToday ? t("Today on the slopes") : t("Changes on {date}", { date });
  /** @type {HTMLElement} */ (document.getElementById("title")).textContent = title;
  document.title = isToday ? t("Today – LiftRadar") : `${title} – LiftRadar`;
  const tracked = file.regions.reduce((a, r) => a + r.tracked, 0);
  /** @type {HTMLElement} */ (document.getElementById("lede")).textContent = isToday
    ? t("{date}: what changed since yesterday, across {n} resorts", {
        date: capitalized(date),
        n: number.format(tracked),
      })
    : t("What changed since the day before, across {n} resorts", { n: number.format(tracked) });
  // The time alone: the title and the line under it already say the day.
  // Only today's page has the pill: an earlier day's data is done, and its title says which day.
  updatedMenu.hidden = !isToday;
  const time = viennaTime(file.updated, { hour: "2-digit", minute: "2-digit" });
  // Before the afternoon's run (13:40): the day's latest run is a morning's one.
  const morning = Number(viennaTime(file.updated, { hour: "numeric", hourCycle: "h23" })) < 12;
  updatedNode.textContent =
    isToday && morning
      ? t("Updated {time}: the morning's read; the afternoon's comes at about 13:40", { time })
      : t("Updated {time}", { time });
  for (const [id, day] of /** @type {const} */ ([
    ["prev", file.prev],
    ["next", file.next],
  ])) {
    const label = document.querySelector(`#${id} span:not(.icon)`);
    if (label) label.textContent = day ? shortDate(day) : "";
  }
}

/** @type {string | undefined} */
let latest;

// Draws the day asked for (askedDay), or the latest. Over a page the build drew already (main[data-built]), the same
// again, with what works only in a browser: the filters in the address, favourites, the day input.
function start() {
  if (document.querySelector("main")?.dataset.built === undefined)
    newsNode.replaceChildren(liftLoader({ small: true }));
  return Promise.all([loadIndex(), loadJson(`${CHANGES_URL}/days.json`)]).then(async ([index, list]) => {
    await show(index, list);
  });
}

/** @param {Index} index @param {ChangesDays} list */
async function show(index, list) {
  resorts = new Map(index.resorts.map((r) => [resortKey(r), r]));
  latest = list.latest ?? undefined;
  const day = askedDay ?? latest;
  if (!day || !list.days.includes(day)) {
    newsNode.replaceChildren(
      el(
        "section",
        { class: "card empty" },
        el("p", {}, t("We have no data for this day.")),
        el("a", { class: "pill", href: "today.html" }, t("Today")),
      ),
    );
    updatedMenu.hidden = true;
    return;
  }
  file = await loadJson(`${CHANGES_URL}/${day}.json`);
  // As attributes too: they're in the HTML the build writes.
  dayInput.setAttribute("min", list.days[0]);
  dayInput.setAttribute("max", list.days.at(-1) ?? "");
  dayInput.setAttribute("value", day);
  dayInput.value = day;
  dayInput.addEventListener("change", () => {
    const to = dayInput.value;
    if (!to || !list.days.includes(to) || to === day) return;
    location.href = `${to === latest ? "today.html" : dayPage(to)}${location.search.replace(/[?&]d=[^&]*/, "")}`;
  });
  describe(day === latest && day === viennaToday());
  fillFilters();
}

// The day's numbers in a sentence, for its page's description: "12 resorts opened, 3 closed, 2 with fresh snow".
function summary() {
  const count = (/** @type {ChangesEvent["what"][]} */ ...whats) =>
    file.events.filter((e) => whats.includes(e.what)).length;
  return t("{opened} resorts opened, {closed} closed, {snow} with fresh snow.", {
    opened: count("season", "reopen"),
    closed: count("closed", "closed_day"),
    snow: count("snow"),
  });
}

// The page of a day at build time (scripts/changes.mjs): the inside of <main> as HTML, its title and description;
// null without the day.
/** @param {string} day */
export async function prerender(day) {
  askedDay = day;
  file = /** @type {any} */ (null);
  await start();
  if (!file) return null;
  const lede = /** @type {HTMLElement} */ (document.getElementById("lede")).textContent;
  return {
    html: /** @type {HTMLElement} */ (document.querySelector("main")).innerHTML,
    title: document.title,
    description: `${lede}: ${summary()}`,
  };
}

// The resort pages' back link returns here, to this day.
rememberBack(t("Today"));
if (!PRERENDERING) {
  start().catch((error) => {
    newsNode.replaceChildren();
    updatedNode.textContent = t("Could not load the data ({message})", error);
    updatedNode.parentElement?.classList.add("failed");
    updatedMenu.hidden = false;
  });
}
