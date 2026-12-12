// The resort page's lists (resort.html, with resort.js): lifts by type and slopes by difficulty, the stations,
// and every lift and slope from the experimental details file.

import { el } from "./dom.js";
import { dash, pair, present } from "./format.js";
import { t } from "./i18n.js";
import { LIFT_TYPE, liftIcon } from "./lifts.js";
import { mapItems } from "./resort-map.js";
import { SLOPE_BLACK, snowCondition } from "./status.js";
import { liftLoader, meter } from "./widgets.js";
/** @import { MapItems } from "./resort-map.js" */

// A value of the data as words: "chair_lift" as "chair lift".
export const label = (text) => text.replaceAll("_", " ");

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
// Piste colours as on slope maps; ski routes yellow.
const DIFFICULTIES = {
  easy: [t("Easy"), "#2a6fdb"],
  intermediate: [t("Intermediate"), "#d62828"],
  difficult: [t("Difficult"), SLOPE_BLACK],
  ski_route: [t("Ski routes"), "#f2b705"],
  other: [t("Other"), "var(--muted)"],
};
// A slope's own colour, where its source gives one (experimental `colour` in the details file): green for the very
// easy slopes of France, Spain and the Nordic countries, yellow and orange Swiss runs, two-colour slopes split.
const SLOPE_COLOURS = {
  green: [t("Green"), "#2e9e3f"],
  blue: [t("Blue"), "#2a6fdb"],
  red: [t("Red"), "#d62828"],
  black: [t("Black"), SLOPE_BLACK],
  yellow: [t("Yellow"), "#f2b705"],
  orange: [t("Orange"), "#f07c0c"],
};

/**
 * The slope's swatch and its title: its own colour when the source gives one, else its difficulty's.
 * @param {DetailsSlope} s
 */
function slopeSwatch(s) {
  const [difficulty, fallback] = DIFFICULTIES[s.difficulty] ?? [label(s.difficulty), "var(--muted)"];
  const parts = (s.colour ?? "").split("_").map((c) => SLOPE_COLOURS[c]);
  if (!s.colour || parts.some((p) => !p)) return { colour: fallback, title: difficulty };
  const names = parts.map(([name]) => name).join(" / ");
  const colour = parts.length === 1 ? parts[0][1] : `linear-gradient(135deg, ${parts[0][1]} 50%, ${parts[1][1]} 50%)`;
  return { colour, title: `${difficulty}: ${names}` };
}
// A lift's or slope's status, in that list: its name and colour, in the order they're listed.
const ITEM_STATUS = {
  open: [t("open"), "var(--open)"],
  preparation: [t("in preparation"), "var(--none)"],
  closed: [t("closed"), "var(--closed)"],
  unknown: [t("unknown"), "var(--none)"],
};

/** @param {Station[]} list */
export function stations(list) {
  if (!list.length) return null;
  const rows = list.map((s) =>
    el(
      "tr",
      {},
      el("td", {}, s.name),
      el("td", { class: "num" }, dash(s.elevation_m, " m")),
      el("td", { class: "num" }, dash(s.depth_cm, " cm")),
      el("td", { class: "num" }, dash(s.fresh_cm, " cm")),
      el("td", { class: "num" }, dash(s.temperature_c, " °C")),
      el("td", s.condition ? { title: s.condition } : {}, dash(snowCondition(s))),
    ),
  );
  return el(
    "section",
    { class: "card" },
    el("h2", {}, t("Measuring points")),
    el(
      "div",
      { class: "scroll" },
      el(
        "table",
        {},
        el(
          "thead",
          {},
          el(
            "tr",
            {},
            ...[t("Station"), t("Elevation"), t("Depth"), t("Fresh"), t("Temp."), t("Condition")].map((h, i) =>
              el("th", { class: i && i < 5 ? "num" : "" }, h),
            ),
          ),
        ),
        el("tbody", {}, ...rows),
      ),
    ),
  );
}

// Every lift or slope with its status, open ones first, from the experimental `details` file.
/** @param {string[]} heads @param {HTMLElement[]} rows @param {number} numbers how many of the last columns hold numbers */
function itemTable(heads, rows, numbers = 1) {
  return el(
    "div",
    { class: "scroll" },
    el(
      "table",
      {},
      el(
        "thead",
        {},
        el("tr", {}, ...heads.map((h, i) => el("th", { class: i >= heads.length - numbers ? "num" : "" }, h))),
      ),
      el("tbody", {}, ...rows),
    ),
  );
}

// The source's length, or else the one measured on the map (OpenStreetMap, by the weekly ski tiles), with "≈".
// The map's is only a fallback: the km come from the source's, and resorts' slopes run longer than their maps'.
const MAP_NOTE = () => t("≈ length on the OpenStreetMap map, where the resort gives none");
/** @param {{ length_m: number | null, map_length_m?: number | null }} item */
function itemLength(item) {
  if (item.length_m || !item.map_length_m) return el("td", { class: "num" }, dash(item.length_m, " m"));
  return el("td", { class: "num", title: MAP_NOTE() }, `≈ ${item.map_length_m} m`);
}

const BOTH_NOTE = () => t("≈ length and height difference on the OpenStreetMap map, where the resort gives none");
const HEIGHT_NOTE = () => t("≈ height difference on the OpenStreetMap map, where the resort gives none");
// The table, with a note under it when some of its lengths or heights are from the map.
/**
 * @param {{ length_m: number | null, map_length_m?: number | null }[]} items @param {HTMLElement} table
 * @param {boolean} heightsFromMap
 */
function withMapNote(items, table, heightsFromMap = false) {
  const lengthsFromMap = items.some((i) => !i.length_m && i.map_length_m);
  const note =
    lengthsFromMap && heightsFromMap ? BOTH_NOTE() : lengthsFromMap ? MAP_NOTE() : heightsFromMap ? HEIGHT_NOTE() : "";
  if (!note) return table;
  return el("div", {}, table, el("p", { class: "meta", style: "margin:8px 0 0" }, note));
}

/** @template {{ status: string }} T @param {T[]} list */
function byStatus(list) {
  const order = Object.keys(ITEM_STATUS);
  return list.toSorted((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
}

// The status as a dot alone, its name on hover, and as hidden text for screen readers and for what reads the page
// as text (an AI assistant gets "open", not a coloured dot); in preparation, a blinking green.
/** @param {string} status */
function itemState(status) {
  const [name, colour] = ITEM_STATUS[status] ?? ITEM_STATUS.unknown;
  return el(
    "td",
    { class: "state", title: name },
    el("span", {
      class: status === "preparation" ? "dot preparing" : "dot",
      style: `--c:${colour}`,
      "aria-hidden": "true",
    }),
    el("span", { class: "sr-only" }, name),
  );
}

// The number the resort's map gives a lift or slope ("7a", "C30"), before its name, unless the name starts with it
// ("35 - Rot").
/** @param {{ name: string, ref?: string | null }} item */
function itemRef(item) {
  const ref = item.ref?.trim();
  if (!ref) return [];
  const start = item.name
    .trim()
    .toLowerCase()
    .match(/^[a-z]{0,2}\d{1,3}[a-z]?\b/)?.[0];
  return start === ref.toLowerCase() ? [] : [el("span", { class: "ref" }, ref)];
}

// A lift's or slope's name, after what goes before it; once the resort map has drawn it, a button that shows
// it there.
/** @param {ResortDetails} d @param {{ id: string, name: string, ref?: string | null }} item @param {(HTMLElement | string)[]} before */
function itemName(d, item, ...before) {
  before = [...before, ...itemRef(item)];
  const cell = el("td", {}, ...before, item.name);
  const key = `${d.country}/${d.id}/${item.id}`;
  mapItems.then((onMap) => {
    if (!onMap?.items.has(key)) return;
    const button = el("button", { type: "button", class: "on-map", "aria-pressed": "false" }, item.name);
    button.addEventListener("click", () => onMap.show(key, button));
    cell.replaceChildren(...before, button);
  });
  return cell;
}

/** @param {import("../../types/resort-details").DetailsLift} l */
const hasHeights = (l) => Boolean(l.bottom_m && l.top_m);

// How far each lift climbs: by its stations' heights where the source gives them (few do), else ≈ by its line on
// the map, as the lengths. Shown at once with the source's; once the map has drawn (if ever), again with the map's
// for the lifts the source gives none.
/** @param {ResortDetails} d */
function liftList(d) {
  const lifts = d.lifts ?? []; // null only in files with just the bottom and top, which `details` doesn't point to
  const box = el("div", {}, liftTable(d, lifts, null));
  if (!lifts.every(hasHeights))
    mapItems.then((onMap) => {
      if (onMap && lifts.some((l) => !hasHeights(l) && onMap.rise(`${d.country}/${d.id}/${l.id}`) !== null))
        box.replaceChildren(liftTable(d, lifts, onMap));
    });
  return box;
}

/**
 * @param {ResortDetails} d @param {import("../../types/resort-details").DetailsLift[]} lifts
 * @param {MapItems} onMap
 */
function liftTable(d, lifts, onMap) {
  /** @param {import("../../types/resort-details").DetailsLift} l */
  const rise = (l) => {
    if (l.bottom_m && l.top_m) return { m: Math.abs(l.top_m - l.bottom_m), map: false };
    const m = onMap?.rise(`${d.country}/${d.id}/${l.id}`);
    return m === null || m === undefined ? null : { m, map: true };
  };
  const rises = new Map(lifts.map((l) => [l, rise(l)]));
  const shown = [...rises.values()].some(Boolean);
  const rows = byStatus(lifts).map((l) => {
    const r = rises.get(l);
    return el(
      "tr",
      {},
      itemState(l.status),
      el("td", {}, el("span", { class: "lift" }, liftIcon(l.type), LIFT_TYPE[l.type] ?? label(l.type))),
      itemName(d, l),
      ...(shown
        ? [
            r?.map
              ? el("td", { class: "num", title: HEIGHT_NOTE() }, `≈ ${r.m} m`)
              : el("td", { class: "num" }, r ? `${r.m} m` : "–"),
          ]
        : []),
      itemLength(l),
    );
  });
  const heads = [t("Status"), t("Type"), t("Name"), ...(shown ? [t("Vertical")] : []), t("Length")];
  const fromMap = [...rises.values()].some((r) => r?.map);
  return withMapNote(lifts, itemTable(heads, rows, shown ? 2 : 1), fromMap);
}

// Slopes open first (then in preparation, closed, unknown), and within each the easiest first: by difficulty,
// then by the slope's own colour (green before blue), then by name.
const DIFFICULTY_ORDER = Object.keys(DIFFICULTIES);
const COLOUR_ORDER = ["green", "blue", "yellow", "orange", "red", "black"];
/** @param {DetailsSlope} s */
const colourRank = (s) => {
  const i = COLOUR_ORDER.indexOf((s.colour ?? "").split("_")[0]);
  return i === -1 ? COLOUR_ORDER.length : i;
};
/** @param {DetailsSlope[]} slopes */
function sortedSlopes(slopes) {
  const status = Object.keys(ITEM_STATUS);
  /** @param {string} key @param {string[]} order */
  const rank = (key, order) => (order.includes(key) ? order.indexOf(key) : order.length);
  return slopes.toSorted(
    (a, b) =>
      rank(a.status, status) - rank(b.status, status) ||
      rank(a.difficulty, DIFFICULTY_ORDER) - rank(b.difficulty, DIFFICULTY_ORDER) ||
      colourRank(a) - colourRank(b) ||
      a.name.localeCompare(b.name, undefined, { numeric: true }),
  );
}

/** @param {ResortDetails} d */
function slopeList(d) {
  const slopes = d.slopes ?? [];
  const rows = sortedSlopes(slopes).map((s) => {
    const { colour, title } = slopeSwatch(s);
    return el(
      "tr",
      {},
      itemState(s.status),
      itemName(d, s, el("span", { class: "diff", style: `--c:${colour}`, title })),
      itemLength(s),
    );
  });
  return withMapNote(slopes, itemTable([t("Status"), t("Name"), t("Length")], rows));
}

// The counts of some slopes from the details file, as in the resort's slopes_by_difficulty; km only when every one
// of them has its length.
/** @param {DetailsSlope[]} slopes @returns {SlopeCounts} */
function colourCount(slopes) {
  const open = slopes.filter((s) => s.status === "open");
  /** @param {DetailsSlope[]} list */
  const km = (list) => Math.round(list.reduce((sum, s) => sum + (s.length_m ?? 0), 0) / 100) / 10;
  const lengths = slopes.every((s) => s.length_m);
  return {
    open: open.length,
    total: slopes.length,
    open_km: lengths ? km(open) : null,
    total_km: lengths ? Math.ceil(km(slopes)) : null,
  };
}

// What breakdown() draws once its details are in, given to it: resort.js's render() waits for it (the page built for the
// resort, scripts/resorts.mjs, has the lists).
/** @type {Promise<unknown>[]} */
export const listsDrawn = [];

// The lifts by type and slopes by difficulty, then, for a resort with a `details` file, a card for each list that
// its "Details" button opens. The file is read once for both, on the first click (or for the very easy slopes, below);
// without it, the counts stand, and a failed read is tried again on the next click. Given the file (the page built
// for the resort has it), the lists are drawn at once, still closed.
/** @param {Resort} r @param {ResortDetails | null} [given] @returns {HTMLElement[]} */
export function breakdown(r, given = null) {
  const parts = [];
  /** @type {HTMLElement[]} */
  const panels = [];
  /** @type {Promise<ResortDetails> | undefined} */
  let details = given ? Promise.resolve(given) : undefined;
  const load = () =>
    (details ??= fetch(`/${r.details}`, { cache: "no-cache" })
      .then((response) => {
        if (!response.ok) throw new Error(response.statusText);
        return response.json();
      })
      .catch((error) => {
        details = undefined;
        throw error;
      }));
  /** @type {HTMLElement[]} */
  const buttons = [];
  // A pill at the bottom of the card, under its column, that opens its list in a card of its own, closing the other.
  /**
   * @param {string} id @param {string} text @param {string} title
   * @param {(d: ResortDetails) => HTMLElement | Promise<HTMLElement>} list
   */
  const more = (id, text, title, list) => {
    if (!r.details) return [];
    const panel = el("section", { class: "card", id, hidden: "" }, el("h2", {}, title));
    const button = el("button", { type: "button", class: "pill more", "aria-expanded": "false", "aria-controls": id });
    button.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"' +
      ' stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
    button.append(text);
    panels.push(panel);
    buttons.push(button);
    let filled = false;
    if (given) {
      filled = true;
      listsDrawn.push(Promise.resolve(list(given)).then((node) => panel.append(node)));
    }
    button.addEventListener("click", () => {
      const open = panel.hidden;
      for (const [i, other] of panels.entries()) {
        other.hidden = !(open && other === panel);
        buttons[i].setAttribute("aria-expanded", String(open && other === panel));
      }
      if (!open || filled) return;
      filled = true;
      panel.querySelector(".failed")?.remove();
      const loader = liftLoader({ small: true });
      panel.append(loader);
      load()
        .then((d) => list(d))
        .then((node) => loader.replaceWith(node))
        .catch(() => {
          filled = false;
          loader.replaceWith(el("p", { class: "empty failed" }, t("The list could not load.")));
        });
    });
    return [];
  };
  if (r.lifts_by_type) {
    const rows = Object.entries(r.lifts_by_type).flatMap(([type, c]) => [
      el("span", { class: "lift" }, liftIcon(type), LIFT_TYPES[type] ?? label(type)),
      el("span", { class: "n" }, pair(c.open, c.total)),
      meter(c.open, c.total),
    ]);
    parts.push(
      el(
        "div",
        {},
        el("h2", {}, t("Lifts by type")),
        el("div", { class: "bars" }, ...rows),
        ...more("all-lifts", t("All lifts"), t("Lifts"), liftList),
      ),
    );
  }
  if (r.slopes_by_difficulty) {
    /** @param {string} name @param {string} colour @param {SlopeCounts} c */
    const slopeRow = (name, colour, c) => {
      const km =
        present(c.open_km) || present(c.total_km) ? el("div", { class: "km" }, pair(c.open_km, c.total_km, " km")) : "";
      return [
        el("span", {}, el("span", { class: "diff", style: `--c:${colour}` }), name, km),
        el("span", { class: "n" }, pair(c.open, c.total)),
        meter(c.open, c.total),
      ];
    };
    /** @type {Record<string, HTMLElement[]>} */
    const byDifficulty = {};
    const rows = Object.entries(r.slopes_by_difficulty).flatMap(([difficulty, c]) => {
      const [name, colour] = DIFFICULTIES[difficulty] ?? [label(difficulty), "var(--muted)"];
      byDifficulty[difficulty] = slopeRow(name, colour, c);
      return byDifficulty[difficulty];
    });
    // Where the source marks the very easy slopes green (France, Spain, Andorra, the Nordic countries), the easy
    // ones split into green and blue, counted from the details file: only when its counts match the resort's.
    const easy = r.slopes_by_difficulty.easy;
    if (easy && byDifficulty.easy && r.details) {
      const split = load()
        .then((d) => {
          const listed = (d.slopes ?? []).filter((s) => s.difficulty === "easy" && s.status !== "unknown");
          const green = listed.filter((s) => s.colour === "green");
          const blue = listed.filter((s) => s.colour !== "green");
          if (!green.length || listed.length !== easy.total) return;
          if (listed.filter((s) => s.status === "open").length !== easy.open) return;
          const [first, ...others] = byDifficulty.easy;
          first.replaceWith(
            ...slopeRow(t("Very easy"), SLOPE_COLOURS.green[1], colourCount(green)),
            ...slopeRow(DIFFICULTIES.easy[0], SLOPE_COLOURS.blue[1], colourCount(blue)),
          );
          for (const e of others) e.remove();
        })
        .catch(() => {});
      if (given) listsDrawn.push(split);
    }
    parts.push(
      el(
        "div",
        {},
        el("h2", {}, t("Slopes by difficulty")),
        el("div", { class: "bars" }, ...rows),
        ...more("all-slopes", t("All slopes"), t("Slopes"), slopeList),
      ),
    );
  }
  if (!parts.length) return [];
  const row = buttons.length ? [el("div", { class: "more-row", style: `--n:${parts.length}` }, ...buttons)] : [];
  return [el("section", { class: "card breakdown" }, ...parts, ...row), ...panels];
}
