// compare.html?r=at/soelden,ch/zermatt: two to four resorts side by side, a column each and a row for each value,
// the best of a row marked where more is plainly better. Drawn in the browser only (the resorts are any of them):
// first from json/index.json, then again once each resort's file and history and the ski tiles' elevations are in.

import { historyPath, loadGroups, loadIndex, resortKey, resortPath, SKI_URL } from "./data.js";
import { el } from "./dom.js";
import { favoriteButton, favorites } from "./favorites.js";
import { capitalized, dash, fold, matchedAlias, pair, present, resortSearchText } from "./format.js";
import { countryName, DATE_LOCALE, dateFormat, t, viennaTime } from "./i18n.js";
import { areaPage, backLink, countryPagePath, resortPage } from "./pages.js";
import { dangerName, SLOPE_BLACK, STATUS_LABELS, statusKey } from "./status.js";
import { fnuggCredit, liftLoader, meter } from "./widgets.js";
// The header's pin ("My region"), on every page.
import "./home-place.js";

const MAX_RESORTS = 4;
const page = /** @type {HTMLElement} */ (document.getElementById("page"));

/**
 * The ski tiles' elevations of a resort's lifts or downhill runs (ski/v1/elevations.json, DEVELOPMENT.md "Ski tiles").
 * @typedef {{
 *   min: number[], max: number[], median: number, mean: number, km: number, km_by_band: Record<string, number>,
 *   km_by_aspect?: Record<string, number>,
 *   gradient?: { median: number, mean: number, p90: number, max: number, km_by_band: Record<string, number> },
 *   gradient_by_difficulty?: Record<string, { median: number, p90: number, km: number }>
 * }} Profile
 * @typedef {{ bottom?: number[], top?: number[], lifts?: Profile, runs?: Profile }} Elevations
 * @typedef {{ opened: string | null, days: number, mostLifts: number | null }} Season
 * @typedef {{
 *   key: string, r: IndexResort | undefined, report?: Resort | null, elevations?: Elevations | null,
 *   season?: Season | null, distance?: number | null
 * }} Column
 * @typedef {{
 *   label: string, cell: (c: Column) => any, value?: (c: Column) => number | null | undefined,
 *   better?: "more" | "less", title?: string
 * }} Row
 */

/** The resorts asked for, as "country/id" keys: at most MAX_RESORTS, each once. @returns {string[]} */
function requested() {
  const keys = (new URLSearchParams(location.search).get("r") ?? "")
    .split(",")
    .map((key) => key.trim())
    .filter((key) => /^[a-z]{2}\/[a-z0-9-]+$/.test(key));
  return [...new Set(keys)].slice(0, MAX_RESORTS);
}

/** @param {string[]} keys */
const compareHref = (keys) => (keys.length ? `compare.html?r=${keys.join(",")}` : "compare.html");

/** @param {string[]} keys */
function setKeys(keys) {
  history.replaceState(null, "", compareHref(keys));
  show().catch((error) => fail(t("Could not load the data ({message})", error)));
}

/** @param {string} message */
function fail(message) {
  page.replaceChildren(el("p", {}, message, " ", el("a", { href: "./" }, t("See all resorts"))));
}

// --- the data -----------------------------------------------------------------------------------------------------

/** @param {string} url */
async function json(url) {
  const response = await fetch(url, { cache: "no-cache" });
  return response.ok ? response.json() : null;
}

// The ski tiles' elevations, "<country>/<id>" to its entry; empty without the tiles.
/** @returns {Promise<Record<string, Elevations>>} */
async function loadElevations() {
  try {
    const meta = await json(`${SKI_URL}/meta.json`);
    const data = meta && (await (await fetch(`${SKI_URL}/${meta.elevations}?b=${meta.build}`)).json());
    return data?.resorts ?? {};
  } catch {
    return {};
  }
}

/** @type {Intl.DateTimeFormatOptions} */
const VIENNA_DAY = { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" };

// The season so far, from 1 September: the first day the resort was open (with a lift running, where the report
// gives lifts), how many days it has been open, and the most lifts it had open. A day counts by any of its runs.
/** @param {ResortHistory | null} h @param {string} until @returns {Season | null} */
function seasonOf(h, until) {
  if (!h) return null;
  const end = new Date(until);
  const year = end.getUTCMonth() >= 6 ? end.getUTCFullYear() : end.getUTCFullYear() - 1;
  const start = Date.UTC(year, 8, 1);
  const format = dateFormat("en-CA", VIENNA_DAY);
  /** @type {Set<string>} */
  const days = new Set();
  let opened = /** @type {string | null} */ (null);
  let mostLifts = /** @type {number | null} */ (null);
  const { time, status, lifts_open } = h.runs;
  for (let i = 0; i < time.length; i++) {
    if (Date.parse(time[i]) < start || status[i] !== "open" || lifts_open[i] === 0) continue;
    days.add(format.format(new Date(time[i])));
    opened ??= time[i];
    const lifts = lifts_open[i];
    if (present(lifts) && (mostLifts === null || lifts > mostLifts)) mostLifts = lifts;
  }
  return { opened, days: days.size, mostLifts };
}

// Kilometres between two points, along the earth's surface.
/** @param {{ lat: number, lon: number }} a @param {{ lat: number, lon: number }} b */
function kmBetween(a, b) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// --- the rows -----------------------------------------------------------------------------------------------------

const LIFT_TYPES = {
  gondola: t("Gondolas"),
  cable_car: t("Cable cars"),
  chairlift: t("Chairlifts"),
  drag_lift: t("Drag lifts"),
  carpet: t("Carpets"),
  funicular: t("Funiculars"),
  metro: t("Metros"),
  other: t("Other"),
};
const DIFFICULTIES = {
  easy: [t("Easy"), "#2a6fdb"],
  intermediate: [t("Intermediate"), "#d62828"],
  difficult: [t("Difficult"), SLOPE_BLACK],
  ski_route: [t("Ski routes"), "#f2b705"],
  other: [t("Other"), "var(--muted)"],
};
// OpenSkiData's difficulties (European convention) as the reports' three colours.
const MAP_DIFFICULTIES = {
  easy: ["novice", "easy"],
  intermediate: ["intermediate"],
  difficult: ["advanced", "expert"],
};
const ASPECTS = {
  n: t("north"),
  ne: t("north-east"),
  e: t("east"),
  se: t("south-east"),
  s: t("south"),
  sw: t("south-west"),
  w: t("west"),
  nw: t("north-west"),
};
const GRADIENT_BANDS = [
  ["0", t("Gentle (under 15%)")],
  ["15", t("Moderate (15–25%)")],
  ["25", t("Steep (25–40%)")],
  ["40", t("Very steep (40% and over)")],
];
const label = (/** @type {string} */ text) => text.replaceAll("_", " ");
const number = (/** @type {number} */ n, digits = 0) =>
  n.toLocaleString(DATE_LOCALE, { maximumFractionDigits: digits });
/** @param {number | null | undefined} v @param {string} unit */
const amount = (v, unit = "") => (present(v) ? `${number(v, 1)}${unit}` : "–");
/** @param {number | null | undefined} part @param {number | null | undefined} whole */
const share = (part, whole) => (present(part) && whole ? Math.round((100 * part) / whole) : null);
/** @param {string | null | undefined} iso */
const day = (iso) => (iso ? viennaTime(iso, { day: "numeric", month: "short" }) : "–");

/** @param {Column} c */
const isOpen = (c) => Boolean(c.r && statusKey(c.r) === "open");
/** @param {Column} c */
const runs = (c) => c.elevations?.runs;
/** @param {Column} c */
const lifts = (c) => c.elevations?.lifts;

// A resort's median gradient on its slopes of one of the reports' difficulties, from the map's: the most
// kilometres' of the difficulties it stands for.
/** @param {Column} c @param {keyof typeof MAP_DIFFICULTIES} difficulty */
function gradientOf(c, difficulty) {
  const found = MAP_DIFFICULTIES[difficulty]
    .map((d) => runs(c)?.gradient_by_difficulty?.[d])
    .filter(present)
    .sort((a, b) => b.km - a.km);
  return found[0]?.median ?? null;
}

// The sections of the table, each with its rows; a row no resort has a value for is left out.
/** @param {Column[]} columns @returns {[string, Row[]][]} */
function sections(columns) {
  const types = Object.keys(LIFT_TYPES).filter((type) => columns.some((c) => c.report?.lifts_by_type?.[type]));
  const difficulties = Object.keys(DIFFICULTIES).filter((d) =>
    columns.some((c) => c.report?.slopes_by_difficulty?.[d]?.total),
  );
  const bands = [...new Set(columns.flatMap((c) => Object.keys(runs(c)?.km_by_band ?? {}).map(Number)))].sort(
    (a, b) => b - a,
  );
  const first = columns[0];
  /** @param {Column} c */
  const aboveShare = (c) => {
    const profile = runs(c);
    if (!profile) return null;
    const above = Object.entries(profile.km_by_band)
      .filter(([band]) => Number(band) >= 2000)
      .reduce((sum, [, km]) => sum + km, 0);
    return share(above, profile.km);
  };
  /** @param {Column} c */
  const aspectTotal = (c) => Object.values(runs(c)?.km_by_aspect ?? {}).reduce((a, b) => a + b, 0);
  /** @param {Column} c */
  const northShare = (c) => {
    const a = runs(c)?.km_by_aspect;
    return a ? share((a.n ?? 0) + (a.ne ?? 0) + (a.nw ?? 0), aspectTotal(c)) : null;
  };
  /** @param {Column} c */
  const mainAspect = (c) => {
    const a = runs(c)?.km_by_aspect;
    if (!a) return "–";
    const [best] = Object.entries(a).sort((x, y) => y[1] - x[1]);
    return best ? (ASPECTS[best[0]] ?? best[0]) : "–";
  };
  /** @param {Column} c */
  const vertical = (c) => {
    const p = lifts(c);
    return p ? p.max[2] - p.min[2] : null;
  };
  /** @param {Column} c */
  const groupLinks = (c) => {
    const ids = [c.r?.linked_area, c.r?.ski_region].filter(present);
    if (!ids.length) return "–";
    return ids.flatMap((id, i) => [...(i ? [", "] : []), el("a", { href: areaPage(id) }, groupNames.get(id) ?? id)]);
  };
  return [
    [
      t("Today"),
      [
        {
          label: t("Status"),
          cell: (c) =>
            c.r
              ? el(
                  "span",
                  { class: "status status-badge", "data-status": statusKey(c.r) },
                  el("span", { class: "dot" }),
                  capitalized(STATUS_LABELS[statusKey(c.r)]),
                )
              : "–",
        },
        {
          label: t("Open lifts"),
          cell: (c) =>
            c.r?.lifts
              ? [
                  pair(isOpen(c) ? c.r.lifts.open : 0, c.r.lifts.total),
                  meter(isOpen(c) ? c.r.lifts.open : 0, c.r.lifts.total),
                ]
              : "–",
          value: (c) => (isOpen(c) ? c.r?.lifts?.open : 0),
          better: "more",
        },
        {
          label: t("Open slopes"),
          cell: (c) =>
            c.r?.slopes?.total
              ? [
                  pair(isOpen(c) ? c.r.slopes.open : 0, c.r.slopes.total),
                  meter(isOpen(c) ? c.r.slopes.open : 0, c.r.slopes.total),
                ]
              : "–",
          value: (c) => (isOpen(c) ? c.r?.slopes?.open : 0),
          better: "more",
        },
        {
          label: t("Open km"),
          cell: (c) =>
            c.r?.slopes?.total_km
              ? [
                  pair(isOpen(c) ? c.r.slopes.open_km : 0, c.r.slopes.total_km, " km"),
                  meter(isOpen(c) ? c.r.slopes.open_km : 0, c.r.slopes.total_km),
                ]
              : "–",
          value: (c) => (isOpen(c) ? c.r?.slopes?.open_km : 0),
          better: "more",
        },
        {
          label: t("Snow on the mountain"),
          cell: (c) => dash(c.r?.snow.mountain_cm, " cm"),
          value: (c) => c.r?.snow.mountain_cm,
          better: "more",
        },
        {
          label: t("Snow in the valley"),
          cell: (c) => dash(c.r?.snow.valley_cm, " cm"),
          value: (c) => c.r?.snow.valley_cm,
          better: "more",
        },
        {
          label: t("Fresh snow"),
          cell: (c) => dash(c.r?.snow.fresh_cm, " cm"),
          value: (c) => c.r?.snow.fresh_cm,
          better: "more",
        },
        {
          label: t("Last snowfall"),
          cell: (c) =>
            c.report?.snow.last_snowfall
              ? dateFormat(DATE_LOCALE, { day: "numeric", month: "short" }).format(
                  new Date(c.report.snow.last_snowfall),
                )
              : "–",
          value: (c) => (c.report?.snow.last_snowfall ? 1 : null),
        },
        {
          label: t("Avalanche danger"),
          cell: (c) =>
            c.r?.avalanche?.danger_level
              ? `${c.r.avalanche.danger_level} · ${dangerName(c.r.avalanche.danger ?? "")}`
              : "–",
          value: (c) => c.r?.avalanche?.danger_level,
        },
        {
          label: t("Checked"),
          cell: (c) =>
            c.r
              ? viennaTime(c.r.checked_at, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
              : "–",
        },
      ],
    ],
    [
      t("Size of the area"),
      [
        { label: t("Lifts"), cell: (c) => dash(c.r?.lifts?.total), value: (c) => c.r?.lifts?.total, better: "more" },
        { label: t("Slopes"), cell: (c) => dash(c.r?.slopes?.total), value: (c) => c.r?.slopes?.total, better: "more" },
        {
          label: t("Slope length (km)"),
          cell: (c) => dash(c.r?.slopes?.total_km, " km"),
          value: (c) => c.r?.slopes?.total_km,
          better: "more",
        },
        ...types.map(
          (type) =>
            /** @type {Row} */ ({
              label: LIFT_TYPES[type] ?? label(type),
              cell: (c) => dash(c.report?.lifts_by_type?.[type]?.total ?? (c.report?.lifts_by_type ? 0 : null)),
              value: (c) => c.report?.lifts_by_type?.[type]?.total ?? (c.report?.lifts_by_type ? 0 : null),
              better: "more",
              title: t("Lifts by type"),
            }),
        ),
        ...difficulties.map((d) => {
          const [name, colour] = DIFFICULTIES[d] ?? [label(d), "var(--muted)"];
          return /** @type {Row} */ ({
            label: el("span", {}, el("span", { class: "diff", style: `--c:${colour}` }), name),
            cell: (c) => {
              const counts = c.report?.slopes_by_difficulty?.[d];
              if (!counts) return c.report?.slopes_by_difficulty ? "0" : "–";
              return [
                dash(counts.total),
                counts.total_km ? el("span", { class: "muted" }, ` · ${counts.total_km} km`) : "",
              ];
            },
            value: (c) => c.report?.slopes_by_difficulty?.[d]?.total ?? (c.report?.slopes_by_difficulty ? 0 : null),
            title: t("Slopes by difficulty"),
          });
        }),
      ],
    ],
    [
      t("Elevation"),
      [
        {
          label: t("From the valley to the top"),
          cell: (c) => profileChart(c, columns),
          value: (c) => (lifts(c) || runs(c) ? 1 : null),
        },
        {
          label: t("Lowest lift station"),
          cell: (c) => amount(lifts(c)?.min[2], " m"),
          value: (c) => lifts(c)?.min[2],
        },
        {
          label: t("Highest lift station"),
          cell: (c) => amount(lifts(c)?.max[2], " m"),
          value: (c) => lifts(c)?.max[2],
          better: "more",
        },
        { label: t("Vertical"), cell: (c) => amount(vertical(c), " m"), value: vertical, better: "more" },
        { label: t("Lowest slope"), cell: (c) => amount(runs(c)?.min[2], " m"), value: (c) => runs(c)?.min[2] },
        {
          label: t("Highest slope"),
          cell: (c) => amount(runs(c)?.max[2], " m"),
          value: (c) => runs(c)?.max[2],
          better: "more",
        },
        {
          label: t("Slopes' median elevation"),
          cell: (c) => amount(runs(c)?.median, " m"),
          value: (c) => runs(c)?.median,
          better: "more",
          title: t("Half of the slopes' kilometres lie above it."),
        },
        {
          label: t("Slopes' mean elevation"),
          cell: (c) => amount(runs(c)?.mean, " m"),
          value: (c) => runs(c)?.mean,
        },
        {
          label: t("Slopes above 2000 m"),
          cell: (c) => amount(aboveShare(c), "%"),
          value: aboveShare,
          better: "more",
          title: t("Their share of the slopes' kilometres: higher slopes keep their snow longer."),
        },
        ...bands.map(
          (band) =>
            /** @type {Row} */ ({
              label: `${number(band)}–${number(band + 499)} m`,
              cell: (c) => (runs(c) ? `${number(runs(c)?.km_by_band[String(band)] ?? 0, 1)} km` : "–"),
              value: (c) => (runs(c) ? (runs(c)?.km_by_band[String(band)] ?? 0) : null),
              title: t("Kilometres of slopes at this elevation"),
            }),
        ),
        {
          label: t("North-facing slopes"),
          cell: (c) => amount(northShare(c), "%"),
          value: northShare,
          better: "more",
          title: t(
            "Their share of the slopes' kilometres: north-facing slopes get less sun and keep their snow longer.",
          ),
        },
        { label: t("Slopes face mostly"), cell: mainAspect, value: (c) => (runs(c)?.km_by_aspect ? 1 : null) },
      ],
    ],
    [
      t("Steepness"),
      [
        {
          label: t("Median gradient"),
          cell: (c) => amount(runs(c)?.gradient?.median, "%"),
          value: (c) => runs(c)?.gradient?.median,
          title: t("Over 100 m stretches; half of the slopes' kilometres are steeper."),
        },
        {
          label: t("Steepest tenth"),
          cell: (c) => amount(runs(c)?.gradient?.p90, "%"),
          value: (c) => runs(c)?.gradient?.p90,
          title: t("A tenth of the slopes' kilometres are steeper than this."),
        },
        {
          label: t("Steepest 100 m"),
          cell: (c) => amount(runs(c)?.gradient?.max, "%"),
          value: (c) => runs(c)?.gradient?.max,
          title: t("On the map, which can be off on a short stretch."),
        },
        ...GRADIENT_BANDS.map(
          ([band, name]) =>
            /** @type {Row} */ ({
              label: name,
              cell: (c) => {
                const g = runs(c)?.gradient;
                if (!g) return "–";
                const total = Object.values(g.km_by_band).reduce((a, b) => a + b, 0);
                return amount(share(g.km_by_band[band] ?? 0, total), "%");
              },
              value: (c) => (runs(c)?.gradient ? 1 : null),
              title: t("Share of the slopes' kilometres"),
            }),
        ),
        .../** @type {(keyof typeof MAP_DIFFICULTIES)[]} */ (["easy", "intermediate", "difficult"]).map((d) => {
          const [name, colour] = DIFFICULTIES[d];
          return /** @type {Row} */ ({
            label: el("span", {}, el("span", { class: "diff", style: `--c:${colour}` }), name),
            cell: (c) => amount(gradientOf(c, d), "%"),
            value: (c) => gradientOf(c, d),
            title: t("Median gradient of these slopes, by their colour on the map"),
          });
        }),
      ],
    ],
    [
      t("This season"),
      [
        { label: t("First day open"), cell: (c) => day(c.season?.opened), value: (c) => (c.season?.opened ? 1 : null) },
        {
          label: t("Days open"),
          cell: (c) => (c.season ? String(c.season.days) : "–"),
          value: (c) => c.season?.days,
          better: "more",
        },
        {
          label: t("Most lifts open"),
          cell: (c) => dash(c.season?.mostLifts),
          value: (c) => c.season?.mostLifts,
          better: "more",
        },
      ],
    ],
    [
      t("Where"),
      [
        {
          label: t("Country and region"),
          cell: (c) =>
            c.r
              ? [
                  el("a", { href: countryPagePath(c.r.country) }, countryName(c.r.country)),
                  c.r.region ? `, ${c.r.region}` : "",
                ]
              : "–",
        },
        {
          label: t("Ski area or pass"),
          cell: groupLinks,
          value: (c) => (c.r?.linked_area || c.r?.ski_region ? 1 : null),
        },
        ...(first?.r?.location && columns.length > 1
          ? [
              /** @type {Row} */ ({
                label: t("Distance from {name}", { name: first.r.name }),
                cell: (c) => (c === first ? "–" : present(c.distance) ? `${number(c.distance)} km` : "–"),
                value: (c) => (c === first ? null : c.distance),
                title: t("In a straight line"),
              }),
            ]
          : []),
        {
          label: t("Official website"),
          cell: (c) =>
            c.report?.website
              ? el(
                  "a",
                  { class: "external", href: c.report.website, rel: "noopener" },
                  new URL(c.report.website).hostname,
                )
              : "–",
          value: (c) => (c.report?.website ? 1 : null),
        },
        {
          label: t("Sources"),
          cell: (c) => (c.r ? sourceLinks(c.r) : "–"),
          title: t("Where the resort's data comes from; more on the Data sources page"),
        },
      ],
    ],
  ];
}

// A resort's sources, each site once by its name (current conditions first, then the resort's fixed information),
// with Fnugg's credit where its terms ask for one.
/** @param {IndexResort} r */
function sourceLinks(r) {
  /** @type {Map<string, SourceRef>} */
  const pages = new Map([...r.source_details.conditions, ...r.source_details.resort_info].map((ref) => [ref.url, ref]));
  const links = [...pages.values()].map((ref) =>
    el("a", { href: ref.url, rel: "nofollow" }, new URL(ref.url).hostname.replace(/^www\./, "")),
  );
  return el("div", { class: "sources" }, ...links.flatMap((link, i) => (i ? [", ", link] : [link])), fnuggCredit(r));
}

// The run and lift elevations of every resort on one scale: a bar from its lowest to its highest slope, a line at
// the slopes' median, and its lifts' bottom and top as a thin line beside it.
/** @param {Column} c @param {Column[]} columns */
function profileChart(c, columns) {
  const r = runs(c);
  const l = lifts(c);
  if (!r && !l) return "–";
  const all = columns
    .flatMap((x) => [runs(x)?.min[2], runs(x)?.max[2], lifts(x)?.min[2], lifts(x)?.max[2]])
    .filter(present);
  const low = Math.floor(Math.min(...all) / 500) * 500;
  const high = Math.ceil(Math.max(...all) / 500) * 500;
  const height = 150;
  const y = (/** @type {number} */ m) => 6 + ((high - m) / (high - low || 1)) * (height - 12);
  const parts = [];
  for (let m = low; m <= high; m += 500)
    parts.push(
      `<line x1="0" x2="76" y1="${y(m)}" y2="${y(m)}" class="grid"/>`,
      `<text x="78" y="${y(m) + 4}" class="tick">${number(m)}</text>`,
    );
  if (l) parts.push(`<line x1="16" x2="16" y1="${y(l.min[2])}" y2="${y(l.max[2])}" class="lifts"/>`);
  if (r) {
    parts.push(
      `<rect x="26" width="34" rx="4" y="${y(r.max[2])}" height="${Math.max(2, y(r.min[2]) - y(r.max[2]))}" class="runs"/>`,
      `<line x1="22" x2="64" y1="${y(r.median)}" y2="${y(r.median)}" class="median"/>`,
    );
  }
  const svg = el("span", {
    class: "profile",
    role: "img",
    "aria-label": [
      r ? t("Slopes {low}–{high} m, median {median} m", { low: r.min[2], high: r.max[2], median: r.median }) : "",
      l ? t("Lifts {low}–{high} m", { low: l.min[2], high: l.max[2] }) : "",
    ]
      .filter(Boolean)
      .join("; "),
  });
  svg.innerHTML = `<svg width="112" height="${height}" viewBox="0 0 112 ${height}" aria-hidden="true">${parts.join("")}</svg>`;
  return svg;
}

// --- the page -----------------------------------------------------------------------------------------------------

/** @type {Map<string, string>} */
const groupNames = new Map();

/** @param {Column[]} columns @param {string[]} keys */
function table(columns, keys) {
  // The roles a table has anyway, given outright: on a phone compare.css lays its rows out as grids, which can lose them.
  const head = el(
    "tr",
    { role: "row" },
    el("th", { scope: "col", class: "corner", role: "columnheader" }, ""),
    ...columns.map((c) => {
      const [country, id] = c.key.split("/");
      const remove = el(
        "button",
        {
          type: "button",
          class: "remove",
          "aria-label": t("Remove {name}", { name: c.r?.name ?? id }),
          title: t("Remove"),
        },
        "×",
      );
      remove.addEventListener("click", () => setKeys(keys.filter((key) => key !== c.key)));
      return el(
        "th",
        { scope: "col", role: "columnheader" },
        el(
          "div",
          { class: "resort" },
          el("span", { class: "flag", "data-country": country, role: "img", "aria-label": countryName(country) }),
          el("a", { href: resortPage({ country, id }) }, c.r?.name ?? id),
          ...(c.r ? [favoriteButton(c.r)] : []),
          remove,
        ),
      );
    }),
  );
  const body = [];
  for (const [title, rows] of sections(columns)) {
    const shown = rows.filter((row) => columns.some((c) => present(row.value ? row.value(c) : c.r)));
    if (!shown.length) continue;
    body.push(
      el(
        "tr",
        { class: "section", role: "row" },
        el("th", { scope: "rowgroup", role: "rowheader", colspan: String(columns.length + 1) }, title),
      ),
    );
    for (const [n, row] of shown.entries()) {
      const values = columns.map((c) => (row.value ? row.value(c) : null));
      const known = values.filter(present);
      const best =
        row.better && known.length > 1 && Math.min(...known) !== Math.max(...known)
          ? row.better === "more"
            ? Math.max(...known)
            : Math.min(...known)
          : null;
      body.push(
        el(
          "tr",
          // Every other row of a section a shade darker, to follow a line across.
          n % 2 ? { class: "alt", role: "row" } : { role: "row" },
          el("th", { scope: "row", role: "rowheader", ...(row.title ? { title: row.title } : {}) }, row.label),
          ...columns.map((c, i) =>
            el(
              "td",
              { role: "cell", ...(best !== null && values[i] === best ? { class: "best" } : {}) },
              ...[row.cell(c)].flat(),
            ),
          ),
        ),
      );
    }
  }
  const tableEl = el(
    "table",
    { class: "compare", role: "table", style: `--columns:${columns.length}` },
    el("thead", { role: "rowgroup" }, head),
    el("tbody", { role: "rowgroup" }, ...body),
  );
  const scroll = el("div", { class: "table-scroll" }, tableEl);
  // Where the columns don't fit beside the column of names (compare.css: 11rem and 9.5rem a resort), each row's name
  // goes on a line of its own above its values (.stacked). The resorts' names stay at the top while the page scrolls.
  // That needs the table to have no scroll box of its own, so one still too narrow for its columns (a phone, four
  // resorts) scrolls in a box as high as the window, its head stuck at that box's top.
  new ResizeObserver(() => {
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    scroll.classList.toggle("stacked", scroll.clientWidth < (11 + columns.length * 9.5) * rem);
    scroll.classList.toggle("scrolls", tableEl.offsetWidth > scroll.clientWidth + 1);
  }).observe(scroll);
  return scroll;
}

// Resorts to add: the favourites, the resorts of the first one's ski area and pass, and the nearest to it.
/** @param {IndexResort[]} resorts @param {string[]} keys @param {Groups["groups"]} groups */
function suggestions(resorts, keys, groups) {
  const byKey = new Map(resorts.map((r) => [resortKey(r), r]));
  const first = byKey.get(keys[0] ?? "");
  const groupMembers = first
    ? [first.linked_area, first.ski_region].filter(present).flatMap((id) => groups[id]?.members ?? [])
    : [];
  const location = first?.location;
  const nearest = location
    ? resorts
        .filter((r) => r.location && resortKey(r) !== resortKey(first))
        .map((r) => ({
          key: resortKey(r),
          km: kmBetween(location, /** @type {{lat: number, lon: number}} */ (r.location)),
        }))
        .sort((a, b) => a.km - b.km)
        .slice(0, 3)
        .map((x) => x.key)
    : [];
  return [...new Set([...favorites(), ...groupMembers, ...nearest])]
    .filter((key) => !keys.includes(key) && byKey.has(key))
    .slice(0, 8)
    .map((key) => /** @type {IndexResort} */ (byKey.get(key)));
}

// The search: resorts whose name, region or country matches, to add as a column.
/** @param {IndexResort[]} resorts @param {string[]} keys @param {Groups["groups"]} groups */
function picker(resorts, keys, groups) {
  const full = keys.length >= MAX_RESORTS;
  const input = el("input", {
    type: "search",
    placeholder: t("Add a resort"),
    "aria-label": t("Add a resort"),
    autocomplete: "off",
  });
  if (full) input.setAttribute("disabled", "");
  const list = el("ul", { class: "matches", hidden: "" });
  /** @param {IndexResort} r */
  const add = (r) => setKeys([...keys, resortKey(r)]);
  /** @param {IndexResort} r */
  const chip = (r) => {
    const button = el(
      "button",
      { type: "button", class: "pill add" },
      el("span", { class: "flag", "data-country": r.country, "aria-hidden": "true" }),
      `+ ${r.name}`,
    );
    button.addEventListener("click", () => add(r));
    return button;
  };
  input.addEventListener("input", () => {
    const query = fold(/** @type {HTMLInputElement} */ (input).value.trim());
    if (query.length < 2) {
      list.hidden = true;
      return;
    }
    const found = resorts
      .filter((r) => !keys.includes(resortKey(r)))
      .filter((r) =>
        `${resortSearchText(r, groups)}\n${fold(`${r.region ?? ""} ${countryName(r.country)}`)}`.includes(query),
      )
      .sort((a, b) => Number(!fold(a.name).startsWith(query)) - Number(!fold(b.name).startsWith(query)))
      .slice(0, 8);
    list.replaceChildren(
      ...(found.length
        ? found.map((r) => {
            const button = el(
              "button",
              { type: "button" },
              el("span", { class: "flag", "data-country": r.country, "aria-hidden": "true" }),
              r.name,
              el(
                "span",
                { class: "muted" },
                [matchedAlias(r, query), r.region, countryName(r.country)].filter(Boolean).join(", "),
              ),
            );
            button.addEventListener("click", () => add(r));
            return el("li", {}, button);
          })
        : [el("li", { class: "muted" }, t("No resort found"))]),
    );
    list.hidden = false;
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") list.querySelector("button")?.click();
    if (event.key === "Escape") list.hidden = true;
  });
  const ideas = full ? [] : suggestions(resorts, keys, groups);
  return el(
    "section",
    { class: "card picker" },
    el("div", { class: "search" }, input, list),
    full
      ? el("p", { class: "muted" }, t("Up to {n} resorts: remove one to add another.", { n: MAX_RESORTS }))
      : ideas.length
        ? el("div", { class: "ideas" }, ...ideas.map(chip))
        : "",
  );
}

let drawing = 0;

// The head's title: with resorts chosen, their names as the heading, "Sölden vs Zermatt", each with its status's dot
// and its flag and a link to its page, under a small "Compare resorts" with the compare icon; without, that alone.
/** @param {Column[]} columns @returns {HTMLElement[]} */
function headTitle(columns) {
  if (!columns.length) return [el("h1", {}, t("Compare resorts"))];
  const kicker = el("p", { class: "kicker" });
  kicker.innerHTML =
    '<span class="kicker-icon"><svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"' +
    ' stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M2 5h7.5V2l5 5-5 5V9H2z"/>' +
    '<path d="M22 15h-7.5v-3l-5 5 5 5v-3H22z"/></svg></span>';
  kicker.append(t("Compare resorts"));
  const title = el("h1", { class: "versus", "data-count": String(columns.length) });
  columns.forEach((c, i) => {
    if (i) title.append(el("span", { class: "vs", "aria-hidden": "true" }, t("vs|versus")), " ");
    const name = c.r?.name ?? c.key;
    title.append(
      el(
        "span",
        { class: "contender" },
        c.r
          ? el("span", {
              class: "dot",
              "data-status": statusKey(c.r),
              title: capitalized(STATUS_LABELS[statusKey(c.r)]),
            })
          : "",
        c.r ? el("a", { href: resortPage(c.r) }, name) : name,
        c.r ? el("span", { class: "flag", "data-country": c.r.country, title: countryName(c.r.country) }) : "",
      ),
      " ",
    );
  });
  // For screen readers, the names joined as a sentence instead of the "vs" between them.
  title.setAttribute("aria-label", `${t("Compare resorts")}: ${columns.map((c) => c.r?.name ?? c.key).join(", ")}`);
  return [kicker, title];
}

async function show() {
  const run = ++drawing;
  const keys = requested();
  page.replaceChildren(liftLoader());
  const [index, groups] = await Promise.all([loadIndex(), loadGroups()]);
  for (const [id, g] of Object.entries(groups)) groupNames.set(id, g.name);
  const byKey = new Map(index.resorts.map((r) => [resortKey(r), r]));
  /** @type {Column[]} */
  const columns = keys.map((key) => ({ key, r: byKey.get(key) }));
  const firstLocation = columns[0]?.r?.location;
  for (const c of columns) c.distance = firstLocation && c.r?.location ? kmBetween(firstLocation, c.r.location) : null;
  const names = columns.map((c) => c.r?.name ?? c.key);
  if (names.length) document.title = `${names.join(" · ")} – LiftRadar`;

  const tableBox = el("section", { class: "card compare-card" });
  const draw = () => {
    if (run !== drawing) return;
    tableBox.replaceChildren(
      ...(columns.length
        ? [
            table(columns, keys),
            el(
              "p",
              { class: "note muted" },
              t(
                "The elevations, aspects and steepness are measured on OpenSkiData's map (© OpenStreetMap contributors) and can differ from the resort's own figures. The best value of a row is in bold where more is plainly better.",
              ),
            ),
          ]
        : [el("p", { class: "muted" }, t("Pick two or more resorts to compare them side by side."))]),
    );
  };
  draw();
  page.replaceChildren(
    el(
      "header",
      { class: "resort-head compare-head" },
      backLink(),
      ...headTitle(columns),
      el(
        "p",
        { class: "meta" },
        t(
          "Up to {n} resorts side by side: today's numbers, the size of the area, its elevation and steepness, and the season so far.",
          { n: MAX_RESORTS },
        ),
      ),
    ),
    picker(index.resorts, keys, groups),
    tableBox,
  );
  if (!columns.length) return;

  // Then each resort's own file and history, and the ski tiles' elevations.
  const [elevations] = await Promise.all([
    loadElevations(),
    ...columns.map(async (c) => {
      const [country, id] = c.key.split("/");
      const [report, history] = await Promise.all([
        json(resortPath({ country, id })).catch(() => null),
        json(historyPath({ country, id })).catch(() => null),
      ]);
      c.report = report;
      c.season = seasonOf(history, index.generated_at);
    }),
  ]);
  for (const c of columns) c.elevations = elevations[c.key] ?? null;
  draw();
}

addEventListener("popstate", () => show().catch((error) => fail(t("Could not load the data ({message})", error))));
show().catch((error) => fail(t("Could not load the data ({message})", error)));
