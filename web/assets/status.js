// What the pages say of a resort's report, and of a group's members: its status and its colour, the avalanche danger,
// whether its report is stale, its lifts and slopes in words, the members' order and the resorts' totals. No elements
// here, only the translations' t().

// Black slopes' colour: black in both themes, as on the slope maps (resort.css edges the squares in dark mode).

import { capitalized, pair, present } from "./format.js";
import { t } from "./i18n.js";
export const SLOPE_BLACK = "#111";

export const STATUS_LABELS = { open: t("open"), closed: t("closed"), no_report: t("no report") };

// Danger levels and what a bulletin rates; unknown ones are shown as they are published.
const DANGER_NAMES = {
  low: t("low"),
  moderate: t("moderate"),
  considerable: t("considerable"),
  high: t("high"),
  very_high: t("very high"),
  no_snow: t("no snow"),
  no_rating: t("no rating"),
};
export const dangerName = (level) => DANGER_NAMES[level] ?? level.replaceAll("_", " ");

// The snow's condition in the reader's language, by the type of snow it names (`condition_type`); as the source
// wrote it (`condition`, in its language) without a type, or with one the site doesn't know yet.
/** @type {Record<string, string>} */
const SNOW_TYPES = {
  fresh: t("fresh snow|snow type"),
  powder: t("powder|snow type"),
  packed: t("packed snow|snow type"),
  hard: t("hard snow|snow type"),
  wet: t("wet snow|snow type"),
  spring: t("spring snow|snow type"),
  artificial: t("artificial snow|snow type"),
  variable: t("variable conditions|snow type"),
  crust: t("crust|snow type"),
  windblown: t("wind-blown snow|snow type"),
  no_snow: t("no snow"),
};
/** @param {{ condition: string | null, condition_type?: string | null }} snow @returns {string | null} */
export const snowCondition = (snow) => (snow.condition_type && SNOW_TYPES[snow.condition_type]) || snow.condition;

// Same as the table and the map.
export const STATUS_COLORS = { open: "var(--open)", closed: "var(--closed)", no_report: "var(--none)" };
// A status the site doesn't know (one the fetcher adds before the pages do) is shown as no report, rather than
// breaking the pages that look up its label and colour.
/** @param {IndexResort | Resort} r */
export const statusKey = (r) => (STATUS_LABELS[r.status] ? r.status : "no_report");

// When we last read the resort's report (status_from when the latest run couldn't) and when the
// resort last changed it. Stale: an open resort whose report the latest run couldn't read, or that
// hasn't changed for STALE_DAYS (slope maps keep their time while nothing opens or closes).
const STALE_DAYS = 7;
/** @param {Resort} r */
export function reportTimes(r) {
  const checked = r.status_from ?? r.fetched_at;
  const changed = r.lifts_updated_at;
  const days = changed ? Math.floor((Date.parse(r.fetched_at) - Date.parse(changed)) / 864e5) : 0;
  const stale = statusKey(r) === "open" && (Boolean(r.status_from) || days > STALE_DAYS);
  return { checked, changed, days, stale };
}

// A resort's lifts and slopes in words: how many are open of all while it's open, else how many it has.
/** @param {IndexResort} r @returns {string[]} */
export function liftsAndSlopes(r) {
  const open = statusKey(r) === "open";
  const { lifts, slopes } = r;
  const parts = [];
  if (lifts?.total) parts.push(t("{n} lifts", { n: open ? pair(lifts.open, lifts.total) : lifts.total }));
  if (slopes?.total_km) {
    parts.push(open ? pair(slopes.open_km, slopes.total_km, " km") : t("{km} km of slopes", { km: slopes.total_km }));
  } else if (slopes?.total) {
    parts.push(t("{n} slopes", { n: open ? pair(slopes.open, slopes.total) : slopes.total }));
  }
  return parts;
}

// A resort's status, then its lifts and slopes: the ski area and country pages' lines and tooltips.
/** @param {IndexResort} r */
export const statusLine = (r) => [capitalized(STATUS_LABELS[statusKey(r)]), ...liftsAndSlopes(r)].join(" · ");

// The country most of a group's members are in, the one a member from elsewhere is flagged against (Champéry and
// Morgins in Les Portes du Soleil). Where countries are level, `own`'s (the resort whose page it is) if it is one
// of them, else the first member's. The apps do the same (ResortGroup's mainCountry).
/** @param {string[]} members @param {string} own */
export function mainCountry(members, own) {
  const countries = members.map((key) => key.split("/")[0]);
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const c of countries) counts.set(c, (counts.get(c) ?? 0) + 1);
  const most = Math.max(0, ...counts.values());
  if (counts.get(own) === most) return own;
  return countries.find((c) => counts.get(c) === most) ?? own;
}

// A group's members (keys) in the order its card shows them, as the list starts: the open ones first, the most open
// slopes first (then open km, open lifts); then the closed ones and those without a report, the biggest first (km of
// slopes, then lifts); last the ones the index doesn't have. Level, as the group lists them. The apps do the same
// (ResortGroup's ordered).
/** @param {string[]} keys @param {Map<string, IndexResort>} resorts */
export function orderedMembers(keys, resorts) {
  /** @param {number | null | undefined} v */
  const n = (v) => -(v ?? -1);
  /** @param {string} key @returns {number[]} */
  const rank = (key) => {
    const r = resorts.get(key);
    if (!r) return [2];
    return statusKey(r) === "open"
      ? [0, n(r.slopes?.open), n(r.slopes?.open_km), n(r.lifts?.open)]
      : [1, n(r.slopes?.total_km), n(r.lifts?.total)];
  };
  const ranks = new Map(keys.map((key) => [key, rank(key)]));
  return [...keys].sort((a, b) => {
    const x = ranks.get(a) ?? [],
      y = ranks.get(b) ?? [];
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
    return x.length - y.length;
  });
}

/**
 * Resorts' totals: how many are open, and the open lifts, slopes and km of the open ones out of all the resorts'
 * (of those that give them: null when none does).
 * @param {IndexResort[]} resorts
 */
export function openTotals(resorts) {
  const sum = (/** @type {(r: IndexResort) => number | null | undefined} */ value, onlyOpen = false) => {
    const values = resorts
      .filter((r) => !onlyOpen || statusKey(r) === "open")
      .map(value)
      .filter(present);
    return values.length ? values.reduce((a, b) => a + b, 0) : null;
  };
  return {
    open: resorts.filter((r) => statusKey(r) === "open").length,
    liftsOpen: sum((r) => r.lifts?.open, true) ?? 0,
    lifts: sum((r) => r.lifts?.total),
    slopesOpen: sum((r) => r.slopes?.open, true) ?? 0,
    slopes: sum((r) => r.slopes?.total),
    kmOpen: sum((r) => r.slopes?.open_km, true) ?? 0,
    km: sum((r) => r.slopes?.total_km),
  };
}

// The resort with the highest value, and the value; only among the open ones when `onlyOpen` (a closed resort's
// snow is often last season's).
/**
 * @param {IndexResort[]} resorts
 * @param {(r: IndexResort) => number | null | undefined} value
 * @returns {{ v: number, r: IndexResort } | null}
 */
export function highest(resorts, value, onlyOpen = false) {
  let best = /** @type {{ v: number, r: IndexResort } | null} */ (null);
  for (const r of resorts) {
    const v = value(r);
    if ((!onlyOpen || statusKey(r) === "open") && present(v) && v > 0 && (!best || v > best.v)) best = { v, r };
  }
  return best;
}
