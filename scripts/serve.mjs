#!/usr/bin/env node
// Serves the site from the repo as it is, unbuilt, for working on it (DEVELOPMENT.md "Running locally"): `npm run dev`.
//
//   node scripts/serve.mjs [--data <dir>] [--sources <file>] [--port 8000]
//
// --data: where json/, history/, schema/ and ski/ are (the data branch); web/ when left out, where DEVELOPMENT.md
//         "Running locally" links them.
// --sources: liftradar-fetcher's data/sources_page.json, for the sources page; its checkout next to this repo when left
//         out (sources-page.mjs).
// Each request reads the files again, so an edit shows on reload. /cs/, /de/, /fr/, /it/ and /pl/ are translated as they're
// asked for, from i18n/, the Today page's day files and pages made (scripts/changes.mjs), the home page, the country pages and the resorts' own pages built (scripts/home.mjs, countries.mjs, resorts.mjs). As on Cloudflare, /about serves about.html, and a missing file 404.html. Only this computer
// can reach it. The 3D engine is unpacked first when it isn't here yet.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { areaPageFor } from "./areas.mjs";
import { CHANGES_DIR, changesFile, dayPage, dayPageAddress, feedFile } from "./changes.mjs";
import { countryPageFor, countryPaths } from "./countries.mjs";
import { homePage } from "./home.mjs";
import { reader } from "./prerender.mjs";
import { resortPageFor } from "./resorts.mjs";
import { FETCHER_SOURCES_PAGE, SOURCES_PAGE } from "./sources-page.mjs";
import { languages, PAGES, translatePage } from "./translate.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const web = join(root, "web");
const { values } = parseArgs({
  options: { data: { type: "string" }, sources: { type: "string" }, port: { type: "string", default: "8000" } },
});
const data = resolve(values.data ?? web);
const sourcesPage = resolve(values.sources ?? FETCHER_SOURCES_PAGE);
const DATA_PARTS = ["json", "history", "schema", "ski"];
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".geojson": "application/geo+json",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".pbf": "application/x-protobuf",
  ".bin": "application/octet-stream",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
};

for (const part of DATA_PARTS.slice(0, 3)) {
  if (!existsSync(join(data, part))) console.warn(`No ${part}/ in ${data}: the pages will find no data (see --data)`);
}
const { tag } = JSON.parse(readFileSync(join(root, "engine.json"), "utf8"));
if (!existsSync(join(web, "engine", tag))) {
  try {
    execFileSync(process.execPath, [join(root, "scripts", "engine.mjs")], { stdio: "inherit" });
  } catch {
    console.warn("No 3D engine: 3d.html shows the diorama it falls back to");
  }
}

// A file under base for the address's path, or null (missing, a folder, or outside base).
function file(base, path) {
  const full = normalize(join(base, path));
  if (full !== base && !full.startsWith(base + sep)) return null;
  return existsSync(full) && statSync(full).isFile() ? full : null;
}

// The body and type for an address, or null.
async function find(path) {
  const top = path.split("/")[1];
  // The Today page's day files, worked out from the data as the build does (changes.mjs).
  if (path.startsWith(`/${CHANGES_DIR}/`)) {
    const body = changesFile(path.slice(CHANGES_DIR.length + 2), data);
    return body && { body, type: TYPES[".json"] };
  }
  // A day's page (/changes/2026-11-26, /pl/changes/2026-11-26): today.html at the day's address.
  const feed = path.match(/^\/changes\/([a-z]{2})\.xml$/)?.[1];
  if (feed) {
    const body = feedFile(feed, data);
    return body && { body, type: "application/atom+xml; charset=utf-8" };
  }
  const day = dayPageAddress(path);
  if (day) {
    const [language, date] = day;
    const strings = languages().find((l) => l.language === language)?.strings;
    if (language !== "en" && !strings) return null;
    const html =
      language === "en"
        ? readFileSync(join(web, "today.html"), "utf8")
        : translatePage("today.html", language, strings);
    const all = ["en", ...languages().map((l) => l.language)];
    return { body: dayPage(html, language, date, all), type: TYPES[".html"] };
  }
  // The home page (/, /pl/), drawn from the data as the build does (home.mjs); as it is when that fails.
  const home = path.match(/^(?:\/([a-z]{2}))?\/(?:index(?:\.html)?)?$/);
  if (home) {
    const language = home[1] ?? "en";
    const strings = languages().find((l) => l.language === language)?.strings;
    if (language !== "en" && !strings) return null;
    const html =
      language === "en"
        ? readFileSync(join(web, "index.html"), "utf8")
        : translatePage("index.html", language, strings);
    const drawn = await homePage(html, language, reader(data)).catch((error) => {
      console.warn(`home: ${error instanceof Error ? error.message : error}`);
      return null;
    });
    return { body: drawn ?? html, type: TYPES[".html"] };
  }
  // The sources page's descriptions, from the fetcher's checkout (sources-page.mjs).
  if (path === `/${SOURCES_PAGE}`) {
    return existsSync(sourcesPage) ? { body: readFileSync(sourcesPage), type: TYPES[".json"] } : null;
  }
  if (DATA_PARTS.includes(top)) {
    const found = file(data, path);
    return found && { body: readFileSync(found), type: TYPES[extname(found)] };
  }
  // A country's page (/austria, /de/oesterreich), built from the data's index as the build does.
  if (countryPaths().some((p) => p.path === path.replace(/\.html$/, ""))) {
    const html = await countryPageFor(path, data);
    return html && { body: html, type: TYPES[".html"] };
  }
  // A resort's own page (/resort/at/soelden, /pl/resort/at/soelden), built from its data as the build does.
  if (/^\/([a-z]{2}\/)?resort\//.test(path)) {
    const html = await resortPageFor(path, data);
    return html && { body: html, type: TYPES[".html"] };
  }
  // A ski area's own page (/area/sella-ronda, /pl/area/sella-ronda), as the build does.
  if (/^\/([a-z]{2}\/)?area\/./.test(path)) {
    const html = await areaPageFor(path, data);
    return html && { body: html, type: TYPES[".html"] };
  }
  const language = languages().find((l) => l.language === top);
  const rest = language ? path.slice(top.length + 1) : path;
  let page = rest === "/" ? "index.html" : rest.slice(1);
  if (!page.includes("/") && !page.endsWith(".html") && PAGES.includes(`${page}.html`)) page += ".html";
  if (PAGES.includes(page)) {
    const html = language ? translatePage(page, language.language, language.strings) : readFileSync(join(web, page));
    return { body: html, type: TYPES[".html"] };
  }
  if (language) return null;
  const found = file(web, path);
  return found && { body: readFileSync(found), type: TYPES[extname(found)] ?? "application/octet-stream" };
}

createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
  let status = 200;
  let found;
  try {
    found = await find(path);
    if (!found) {
      status = 404;
      const language = path.split("/")[1];
      found = await find(languages().some((l) => l.language === language) ? `/${language}/404.html` : "/404.html");
    }
  } catch (error) {
    status = 500;
    found = { body: String(error.stack), type: TYPES[".txt"] };
  }
  response.writeHead(status, { "Content-Type": found.type, "Cache-Control": "no-store" });
  response.end(found.body);
  console.log(`${status} ${request.method} ${request.url}`);
}).listen(Number(values.port), "127.0.0.1", () => console.log(`http://localhost:${values.port}`));
