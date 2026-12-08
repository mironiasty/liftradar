// The data's files (liftradar-fetcher's json/ and history/, and the ski tiles), and loading them.
// The data is published by liftradar-fetcher (json/, history/, schema/; also archive/ and logs/, not served).

// Absolute: the translated pages are one level down, and share the assets and data.

/** @import { EndElevations } from "./filters.js" */
const INDEX_URL = "/json/index.json";

// The ski tiles (DEVELOPMENT.md "Ski tiles"): on a Worker of their own, or locally where npm run dev serves them with
// the data (npm run preview has none). liftradar.eu/ski/ sends older apps there.
export const SKI_URL = ["localhost", "127.0.0.1"].includes(location.hostname)
  ? "/ski/v1"
  : "https://tiles.liftradar.eu/ski/v1";

/** @returns {Promise<Index>} */
export async function loadIndex() {
  const response = await fetch(INDEX_URL, { cache: "no-cache" });
  if (!response.ok) throw new Error(`${INDEX_URL}: HTTP ${response.status}`);
  return response.json();
}

// The groups of resorts listed separately (linked ski areas, ski regions), by the id a member's linked_area and
// ski_region give.
const GROUPS_URL = "/json/groups.json";

/** @returns {Promise<Groups["groups"]>} */
export async function loadGroups() {
  const response = await fetch(GROUPS_URL, { cache: "no-cache" });
  if (!response.ok) throw new Error(`${GROUPS_URL}: HTTP ${response.status}`);
  return (await response.json()).groups;
}

// Same path layout as liftradar-fetcher's resort_path() and history_path() (core/paths.py).
/** @param {{ country: string, id: string }} r */
export const resortPath = (r) => `/json/${r.country}/${r.id}.json`;
/** @param {{ country: string, id: string }} r */
export const historyPath = (r) => `/history/${r.country}/${r.id}.json`;
// Experimental: Open-Meteo's forecast for the resort, a file of its own (no file: no forecast).
export const weatherPath = (r) => `/json/${r.country}/${r.id}.weather.json`;

/** @param {{ country: string, id: string }} r */
export const resortKey = (r) => `${r.country}/${r.id}`;

// The ski tiles' elevations, for the highest point and the vertical drop; none without the tiles.
/** @returns {Promise<EndElevations>} */
export async function loadElevations() {
  const meta = await (await fetch(`${SKI_URL}/meta.json`)).json();
  const data = await (await fetch(`${SKI_URL}/${meta.elevations}?b=${meta.build}`)).json();
  return data.resorts ?? {};
}
