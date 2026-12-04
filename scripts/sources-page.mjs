// The sources page's descriptions (DEVELOPMENT.md "Sources page"): liftradar-fetcher's data/sources_page.json, read
// from its checkout (it isn't published with the data). The build draws them into sources.html (lists.mjs); unbuilt
// (npm run dev), sources.js fetches them from SOURCES_PAGE, which serve.mjs serves from the same file.

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Where sources.js fetches them when the page wasn't built: only `npm run dev` answers it.
export const SOURCES_PAGE = "sources_page.json";
// The fetcher's file, in its checkout next to this repo (CLAUDE.md); --sources to read another.
export const FETCHER_SOURCES_PAGE = join(
  root,
  "..",
  "liftradar-fetcher",
  "src",
  "liftradar_fetcher",
  "data",
  SOURCES_PAGE,
);
