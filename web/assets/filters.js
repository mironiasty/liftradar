// The filters the table (table.js) and the map (map.js) share, as the apps': the same values, kept in the address by
// the same names (DEVELOPMENT.md "Filters"), so either page's address opens the other with the same filters:
//   status=open,closed      the statuses shown
//   country=at,ch           whole countries
//   region=it:Lombardia     a region, with its country; once for each (a country with some of its regions chosen is
//                           only in region=)
//   km=100-&lifts=-30       a slider's range, from-to on its steps, either end left out when open (RANGE_FILTERS)
// The table's older region=Tirol beside a single country=at reads as region=at:Tirol.

import { present } from "./format.js";
import { DATE_LOCALE, t } from "./i18n.js";
export const FILTER_PARAMS = ["status", "country", "region"];
// A slider with two handles for each value. They go by these steps rather than evenly (most resorts are small, and
// most snow depths low), and their last place is "no upper limit". A resort that doesn't give a value is left out while
// its filter is set. km, lifts and slopes are the whole area's; the highest point and the vertical drop are the ski
// tiles' (loadElevations()). `size`: the area's own, rather than today's.
/**
 * @typedef {{ param: string, label: string, unit: string, steps: number[], size: boolean,
 *   get: (r: IndexResort, elevations: EndElevations) => number | null | undefined }} RangeFilter
 * @typedef {Record<string, { bottom?: number[], top?: number[] }>} EndElevations
 */
const elevationOf = (/** @type {IndexResort} */ r, /** @type {EndElevations} */ elevations, end = "top") =>
  elevations[`${r.country}/${r.id}`]?.[/** @type {"top" | "bottom"} */ (end)]?.[2] ?? null;
/** @type {RangeFilter[]} */
export const RANGE_FILTERS = [
  {
    param: "km",
    label: t("Ski area size"),
    unit: "km",
    steps: [0, 5, 10, 20, 40, 60, 100, 150, 200, 300],
    size: true,
    get: (r) => r.slopes?.total_km,
  },
  {
    param: "lifts",
    label: t("All lifts"),
    unit: "",
    steps: [0, 3, 5, 10, 15, 20, 30, 40, 60],
    size: true,
    get: (r) => r.lifts?.total,
  },
  {
    param: "slopes",
    label: t("All slopes"),
    unit: "",
    steps: [0, 5, 10, 15, 20, 30, 50, 80, 120],
    size: true,
    get: (r) => r.slopes?.total,
  },
  {
    param: "lifts_open",
    label: t("Open lifts"),
    unit: "",
    steps: [0, 1, 3, 5, 10, 15, 20, 30, 40, 60],
    size: false,
    get: (r) => r.lifts?.open,
  },
  {
    param: "km_open",
    label: t("Open slopes"),
    unit: "km",
    steps: [0, 5, 10, 20, 40, 60, 100, 150, 200],
    size: false,
    get: (r) => r.slopes?.open_km,
  },
  {
    param: "snow",
    label: t("Snow on the mountain"),
    unit: "cm",
    steps: [0, 10, 20, 50, 80, 100, 150, 200, 300],
    size: false,
    get: (r) => r.snow.mountain_cm,
  },
  {
    param: "fresh",
    label: t("Fresh snow"),
    unit: "cm",
    steps: [0, 1, 5, 10, 20, 30, 50],
    size: false,
    get: (r) => r.snow.fresh_cm,
  },
  {
    param: "top",
    label: t("Highest point"),
    unit: "m",
    steps: [0, 1000, 1500, 2000, 2500, 3000, 3500],
    size: true,
    get: (r, elevations) => elevationOf(r, elevations),
  },
  {
    param: "drop",
    label: t("Vertical drop"),
    unit: "m",
    steps: [0, 300, 500, 800, 1000, 1500, 2000],
    size: true,
    get: (r, elevations) => {
      const top = elevationOf(r, elevations);
      const bottom = elevationOf(r, elevations, "bottom");
      return top !== null && bottom !== null ? top - bottom : null;
    },
  },
];

// "any", "50+ cm", "≤ 100 cm" or "50–100 cm".
/** @param {RangeFilter} f @param {[number, number]} [range] */
export function rangeText(f, [low, high] = [0, f.steps.length]) {
  const n = (/** @type {number} */ i) => f.steps[i].toLocaleString(DATE_LOCALE);
  const unit = f.unit ? ` ${f.unit}` : "";
  if (high === f.steps.length) return low ? `${n(low)}+${unit}` : t("any");
  return low ? `${n(low)}–${n(high)}${unit}` : `≤ ${n(high)}${unit}`;
}

// A range from the address: "50-", "-100", "50-100", or a bare "50" (from 50); null when it isn't on the steps or
// leaves everything.
/** @param {RangeFilter} f @param {string | null} text @returns {[number, number] | null} */
export function readRange(f, text) {
  if (!text) return null;
  const [from, to] = text.includes("-") ? text.split("-") : [text, ""];
  const low = from ? f.steps.indexOf(Number(from)) : 0;
  const high = to ? f.steps.indexOf(Number(to)) : f.steps.length;
  return low >= 0 && high > low && (low > 0 || high < f.steps.length) ? [low, high] : null;
}

/** @param {RangeFilter} f @param {[number, number]} range */
const writeRange = (f, [low, high]) => `${low ? f.steps[low] : ""}-${high < f.steps.length ? f.steps[high] : ""}`;

// Whether a resort's value is in a slider's range; a resort without the value isn't.
/** @param {RangeFilter} f @param {[number, number]} range @param {IndexResort} r @param {EndElevations} elevations */
export function inRange(f, [low, high], r, elevations) {
  const v = f.get(r, elevations);
  return present(v) && v >= f.steps[low] && (high === f.steps.length || v <= f.steps[high]);
}

// The places from the address: country codes, and regions as "it:Lombardia" ("at:" for a resort without one).
/** @param {URLSearchParams} params */
export function readPlaces(params) {
  // Country codes only: anything else (?country=aut) would stop the page in countryName().
  const countries = (params.get("country") ?? "").split(",").filter((c) => /^[a-z]{2}$/.test(c));
  const regions = [];
  for (const region of params.getAll("region")) {
    if (/^[a-z]{2}:/.test(region)) regions.push(region);
    // The table's older form, ?country=at&region=Tirol: Tirol only.
    else if (region && countries.length === 1) regions.push(`${countries.pop()}:${region}`);
  }
  return { countries: new Set(countries), regions: new Set(regions) };
}

// The filters both pages have, in params; set() writes the ones given.
/**
 * @param {URLSearchParams} params
 * @param {{ status: Iterable<string>, countries: Iterable<string>, regions: Iterable<string>,
 *   ranges: Map<string, [number, number]> }} filters
 */
export function writeFilters(params, { status, countries, regions, ranges }) {
  const set = (/** @type {string} */ name, /** @type {string[]} */ values) =>
    values.length ? params.set(name, values.join(",")) : params.delete(name);
  set("status", [...status]);
  set("country", [...countries]);
  params.delete("region");
  for (const region of regions) params.append("region", region);
  for (const f of RANGE_FILTERS) {
    const range = ranges.get(f.param);
    set(f.param, range ? [writeRange(f, range)] : []);
  }
}

// A query string with the filters' ":" and "," as they are, easier to read than %3A and %2C (both are allowed there).
/** @param {URLSearchParams} params */
export const filterQuery = (params) => params.toString().replace(/%3A/gi, ":").replace(/%2C/gi, ",");

// The other page (map.html, or the table, resorts.html) with the filters this one has in its address.
/** @param {string} page */
export function withFilters(page) {
  const here = new URLSearchParams(location.search);
  const params = new URLSearchParams();
  for (const name of [...FILTER_PARAMS, ...RANGE_FILTERS.map((f) => f.param)])
    for (const value of here.getAll(name)) params.append(name, value);
  const query = filterQuery(params);
  return query ? `${page}?${query}` : page;
}
