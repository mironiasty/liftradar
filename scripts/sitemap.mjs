#!/usr/bin/env node
// Writes <site>/sitemap.xml in the build (build.mjs), after the translated pages, from the site as it goes out:
//
//   node scripts/sitemap.mjs _site
//
// Every page in every language, at the address Cloudflare serves (without .html): the pages themselves,
// each resort's own page (/resort/at/soelden, resorts.mjs; not its 3D map, whose canonical address is that page),
// each ski area's own page (/area/sella-ronda, areas.mjs, for the groups of json/groups.json), each day's page of the
// Today page (/changes/2026-11-28, changes.mjs) and
// each country's page; the resort and area pages only where the build wrote them, a resort's with the day its status or
// numbers last changed (lastmod). A page version with noindex (a translation still partly in English) is left out. robots.txt points here.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { countryPaths } from "./countries.mjs";

const SITE = "https://liftradar.eu";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// index.html is the home page, "/", and resorts.html the table of every resort; the resort page is listed per
// resort, the area page per group, the country page per country.
const PAGES = ["index", "resorts", "today", "map", "stats", "compare", "finder", "about", "api", "sources", "privacy"];

const out = process.argv[2];
if (!out) {
  console.error("Usage: sitemap.mjs <site directory>");
  process.exit(2);
}
const readJson = (...path) => JSON.parse(readFileSync(join(out, ...path), "utf8"));
const languages = ["en", ...readdirSync(join(root, "i18n")).map((file) => file.replace(/\.json$/, ""))];
const prefix = (language) => (language === "en" ? "" : `/${language}`);

/** @type {Index} */
const index = readJson("json", "index.json");
const keys = index.resorts.map((r) => `${r.country}/${r.id}`);
const countries = [...new Set(index.resorts.map((r) => r.country))];
// Each linked ski area's and pass's page (area.html).
const groups = Object.keys(readJson("json", "groups.json").groups);
// When a resort's page last changed what it says: the time of the last run whose status or numbers differ from the run
// before (history/<country>/<id>.json), as a date. Not the time of every run, which would say every page changes three
// times a day and make lastmod worthless to search engines. Without a history, none.
const COMPARED = ["status", "lifts_open", "slopes_open", "slopes_open_km", "mountain_cm", "fresh_cm"];
/** @param {string} key @returns {string | null} */
function lastChange(key) {
  const file = join(out, "history", `${key}.json`);
  if (!existsSync(file)) return null;
  try {
    const runs = JSON.parse(readFileSync(file, "utf8")).runs;
    const times = runs?.time ?? [];
    let i = times.length - 1;
    while (i > 0 && COMPARED.every((name) => runs[name]?.[i] === runs[name]?.[i - 1])) i--;
    return times[i]?.slice(0, 10) ?? null;
  } catch {
    return null;
  }
}
const changed = new Map(keys.map((k) => [k, lastChange(k)]));
/** @type {{ url: string, lastmod?: string | null }[]} */
const urls = [];
for (const language of languages) {
  for (const page of PAGES) {
    const html = readFileSync(join(out, prefix(language), `${page}.html`), "utf8");
    if (html.includes('<meta name="robots" content="noindex">')) continue;
    urls.push({ url: `${SITE}${prefix(language)}/${page === "index" ? "" : page}` });
  }
  // As the page they're built from: not with noindex (its translation still partly in English).
  const indexed = Object.fromEntries(
    ["resort", "area"].map((page) => [
      page,
      !readFileSync(join(out, prefix(language), `${page}.html`), "utf8").includes(
        '<meta name="robots" content="noindex">',
      ),
    ]),
  );
  const built = (...path) => indexed[path[0]] && existsSync(join(out, prefix(language), ...path));
  for (const key of keys.filter((k) => built("resort", `${k}.html`)))
    urls.push({ url: `${SITE}${prefix(language)}/resort/${key}`, lastmod: changed.get(key) });
  for (const id of groups.filter((g) => built("area", `${g}.html`)))
    urls.push({ url: `${SITE}${prefix(language)}/area/${id}` });
  // Each day's page of the Today page (changes.mjs), as the Today page: not with noindex.
  const days = join(out, prefix(language), "changes");
  if (
    !readFileSync(join(out, prefix(language), "today.html"), "utf8").includes('<meta name="robots" content="noindex">')
  ) {
    for (const file of existsSync(days) ? readdirSync(days).sort() : []) {
      const day = file.match(/^(\d{4}-\d\d-\d\d)\.html$/)?.[1];
      if (day) urls.push({ url: `${SITE}${prefix(language)}/changes/${day}` });
    }
  }
}

// The country pages built (countries.mjs): those of the countries with resorts.
for (const { code, path } of countryPaths()) if (countries.includes(code)) urls.push({ url: `${SITE}${path}` });

const entries = urls
  .map(({ url, lastmod }) => `  <url><loc>${url}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ""}</url>`)
  .join("\n");
writeFileSync(
  join(out, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`,
);
console.log(`sitemap.xml: ${urls.length} addresses`);
