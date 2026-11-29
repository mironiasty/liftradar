#!/usr/bin/env node
// Builds each resort's page at an address of its own in each language (DEVELOPMENT.md "Resort pages"):
// /resort/at/soelden, /de/resort/at/soelden… (files resort/at/soelden.html), from web/resort.html, translated as the
// other pages, and the resort's files: its title, description, canonical address, language alternates and JSON-LD,
// and the page itself, drawn by its own scripts (web/assets/resort*.js) run here on a DOM (linkedom), with what they
// read taken from the data's files. In the browser resort.js then draws it again from the files the page carries,
// the same, with the map, the charts and what needs a click; resort?r=at/soelden stays as it is.
//
//   node scripts/resorts.mjs <site directory>            from <dir>/json/, in the build (build.mjs)
//   node scripts/resorts.mjs <directory> --sample        from made-up resorts, for npm run check (English in en/)
//
// The dev server (serve.mjs) builds a page as it's asked for, with resortPageFor.
//
// A trial for now: nothing links to these pages, the sitemap leaves them out, and they say noindex (INDEXED), so
// they can be checked on a deploy before the site's links move to them.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import { parseHTML } from "linkedom";
import { countryPaths, escaped, prefix, translator } from "./countries.mjs";
import { languages, translatePage } from "./translate.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "https://liftradar.eu";
const PAGE = "resort.html";
// Whether search engines may index the pages: false until the site links to them (and the sitemap lists them).
const INDEXED = false;

// The site's languages and the country pages' addresses, read once (the i18n files, countries.js), not per page.
/** @type {string[] | undefined} */
let allLanguages;
const ALL = () => (allLanguages ??= ["en", ...languages().map((l) => l.language)]);
/** @type {ReturnType<typeof countryPaths> | undefined} */
let paths;
const COUNTRY_PATHS = () => (paths ??= countryPaths());

// The address of a resort's page in a language, without the site: /resort/at/soelden, /pl/resort/at/soelden.
/** @param {string} language @param {{ country: string, id: string }} r */
export const resortPagePath = (language, r) => `${prefix(language)}/resort/${r.country}/${r.id}`;
// Such an address, with or without .html or a / at the end, as [language, country, id], or null.
const ADDRESS = /^\/(?:([a-z]{2})\/)?resort\/([a-z]{2})\/([a-z0-9][a-z0-9-]*)(?:\.html|\/)?$/;

/**
 * The page in the language for the resort r (its file, json/<country>/<id>.json), with its details and forecast
 * files (or null), drawn by draw (drawer()).
 * @param {any} r @param {string} language @param {Record<string, any>} strings
 * @param {{ draw: Draw, details?: any, weather?: any, seen?: any }} options
 */
export async function resortPage(r, language, strings, { draw, details = null, weather = null, seen = null }) {
  const t = translator(language, strings, seen);
  const url = (l) => `${SITE}${resortPagePath(l, r)}`;
  const country = new Intl.DisplayNames([language], { type: "region" }).of(r.country.toUpperCase());
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 0 });
  // As viennaTime() in common.js: English keeps the Austrian format the site shows.
  const time = new Intl.DateTimeFormat(language === "en" ? "de-AT" : language, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Vienna",
  });
  const statusLabels = { open: t("open"), closed: t("closed"), no_report: t("no report") };
  const status = statusLabels[r.status] ?? statusLabels.no_report;
  const open = r.status === "open";
  const { lifts, slopes, snow } = r;
  const km = (v) => number.format(v);
  // The slopes as the resort reports them: open of all in km, else in slopes, when it's open; else their length.
  const slopesText = () => {
    if (open && present(slopes?.open_km) && slopes?.total_km) return `${km(slopes.open_km)}/${km(slopes.total_km)} km`;
    if (open && present(slopes?.open) && slopes?.total) return `${slopes.open}/${slopes.total}`;
    if (slopes?.total_km) return `${km(slopes.total_km)} km`;
    return slopes?.total ? String(slopes.total) : null;
  };

  // The numbers that matter today: what's open when it's open, otherwise the area's size.
  const facts = open
    ? [
        lifts?.total ? `${t("Lifts")} ${lifts.open ?? "–"}/${lifts.total}` : null,
        slopesText() && `${t("Slopes")} ${slopesText()}`,
        snow?.mountain_cm ? `${t("Mountain")} ${snow.mountain_cm} cm` : null,
        snow?.fresh_cm ? `${t("Fresh snow")} +${snow.fresh_cm} cm` : null,
      ]
    : [
        lifts?.total ? t("{n} lifts|count", { n: lifts.total }) : null,
        slopes?.total_km ? t("{km} km of slopes", { km: km(slopes.total_km) }) : null,
      ];
  const place = [r.region, country].filter(Boolean).join(", ");
  const asOf = r.fetched_at ? t("Updated {time}", { time: time.format(new Date(r.fetched_at)) }) : null;
  const listed = facts.filter(Boolean).join(", ");
  const description = [`${r.name}, ${place}: ${status}.`, listed && `${listed}.`, asOf && `${asOf}.`]
    .filter(Boolean)
    .join(" ");
  const title = `${t("{name}: open lifts, slopes and snow", { name: r.name })} – LiftRadar`;

  // The country's page in this language, when it has one.
  const countryPath = COUNTRY_PATHS().find((p) => p.code === r.country && p.language === language)?.path;
  const structured = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SkiResort",
        "@id": `${url(language)}#resort`,
        name: r.name,
        url: r.website ?? url(language),
        description,
        ...(r.location
          ? { geo: { "@type": "GeoCoordinates", latitude: r.location.lat, longitude: r.location.lon } }
          : {}),
        address: {
          "@type": "PostalAddress",
          addressCountry: r.country.toUpperCase(),
          ...(r.region ? { addressRegion: r.region } : {}),
        },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "LiftRadar", item: `${SITE}${prefix(language)}/` },
          ...(countryPath ? [{ "@type": "ListItem", position: 2, name: country, item: `${SITE}${countryPath}` }] : []),
          { "@type": "ListItem", position: countryPath ? 3 : 2, name: r.name, item: url(language) },
        ],
      },
    ],
  };
  const head = [
    // The page's relative links (the header's, the scripts' resort.html?r=…) as from the language's folder.
    `<base href="${prefix(language)}/">`,
    ...(INDEXED ? [] : ['<meta name="robots" content="noindex">']),
    `<title>${escaped(title)}</title>`,
    `<meta name="description" content="${escaped(description)}">`,
    `<meta property="og:title" content="${escaped(title)}">`,
    `<meta property="og:description" content="${escaped(description)}">`,
    `<meta property="og:url" content="${url(language)}">`,
    `<link rel="canonical" href="${url(language)}">`,
    // Before lang.js, which sends a visitor to their language's version by them.
    ...ALL().map((l) => `<link rel="alternate" hreflang="${l}" href="${url(l)}">`),
    `<link rel="alternate" hreflang="x-default" href="${url("en")}">`,
    `<script type="application/ld+json">${JSON.stringify(structured).replaceAll("<", "\\u003c")}</script>`,
  ].join("\n");

  // The page as its scripts draw it, and the files they drew it from, for resort.js to draw it again from them.
  const drawn = await draw(r, details, weather, resortPagePath(language, r));
  const files = JSON.stringify({ resort: r, details, weather }).replaceAll("<", "\\u003c");

  let html = readFileSync(join(root, "web", PAGE), "utf8");
  if (language !== "en") html = translatePage(PAGE, language, strings, seen ?? undefined, html);
  // The page's own head instead of the one every resort shares (the title, the texts of the preview, the
  // alternates without the resort).
  html = html
    .replace(/<title>[^<]*<\/title>\n/, "")
    .replace(/<meta (?:name="description"|property="og:(?:title|description)") content="[^"]*">\n/g, "")
    .replace(/<link rel="alternate" hreflang="[^"]+" href="[^"]*">\n/g, "")
    .replace('<script src="/assets/lang.js">', `${head}\n<script src="/assets/lang.js">`);
  // The language menu goes to this resort's page in each language.
  for (const l of ALL()) {
    html = html.replace(
      new RegExp(`href="${prefix(l)}/resort\\.html"( hreflang="${l}")`),
      `href="${resortPagePath(l, r)}"$1`,
    );
  }
  return html.replace(
    /<div id="page">[\s\S]*?<\/div>/,
    `<div id="page">${drawn}</div>\n  <script type="application/json" id="resort-data">${files}</script>`,
  );
}

// As present() in common.js: a value that was reported.
const present = (v) => v !== null && v !== undefined;

/** @typedef {(r: any, details: any, weather: any, path: string) => Promise<string>} Draw */

// The page's own scripts, in the page's order, but for lang.js (which sends visitors to their language) and those
// from a CDN (MapLibre: there's no map at build time).
const scripts = (html) => [...html.matchAll(/<script src="\/assets\/([a-z0-9-]+\.js)"/g)].map((m) => m[1]);

/**
 * Draws resort pages in a language: the page's scripts, run once on a DOM of its HTML (html, translated), each
 * page then drawn by resort.js's prerender(). read(path) gives a data file ("json/index.json") as parsed JSON, or
 * null when there's none, for what the scripts fetch: the index, the groups, the history.
 * @param {string} html @param {(path: string) => any} read @returns {Draw}
 */
function drawer(html, read) {
  const { document } = parseHTML(html);
  // Nothing is clicked here: listeners would only pile up, page after page (closeOnOutside's on the document).
  let target = Object.getPrototypeOf(document);
  while (target && !Object.hasOwn(target, "addEventListener")) target = Object.getPrototypeOf(target);
  if (target) target.addEventListener = () => {};
  const strings = html.match(/<script>window\.STRINGS = (.*);<\/script>/)?.[1];
  // Nothing kept in this browser: no favourites, no list filters to go back to.
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  const context = createContext({
    document,
    console,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    navigator: { languages: [document.documentElement.getAttribute("lang")], userAgent: "", maxTouchPoints: 0 },
    localStorage: storage,
    sessionStorage: storage,
    matchMedia: () => ({ matches: false }),
    // Nothing happens here after the page is drawn: no clicks, no other tabs.
    addEventListener() {},
    location: new URL(`${SITE}/`),
    PRERENDER: true,
    STRINGS: strings ? JSON.parse(strings) : {},
    fetch: async (/** @type {string} */ url) => {
      const value = read(new URL(url, SITE).pathname.slice(1));
      return { ok: value !== null, status: value === null ? 404 : 200, json: async () => value };
    },
  });
  context.window = context;
  for (const script of scripts(html).filter((name) => name !== "lang.js")) {
    runInContext(readFileSync(join(root, "web", "assets", script), "utf8"), context, { filename: script });
  }
  return async (r, details, weather, path) => {
    context.location = new URL(`${SITE}${path}`);
    return context.prerender(r, details, weather);
  };
}

// The data's files under dir as read(path) for drawer(): those every page reads (the index, the groups) parsed once.
function reader(dir) {
  /** @type {Map<string, any>} */
  const shared = new Map();
  return (/** @type {string} */ path) => {
    if (shared.has(path)) return shared.get(path);
    let value = null;
    try {
      value = JSON.parse(readFileSync(join(dir, path), "utf8"));
    } catch {}
    if (path === "json/index.json" || path === "json/groups.json") shared.set(path, value);
    return value;
  };
}

// The page, translated, as the drawer and the pages start from it.
function template(language, strings, seen) {
  const html = readFileSync(join(root, "web", PAGE), "utf8");
  return language === "en" ? html : translatePage(PAGE, language, strings, seen ?? undefined, html);
}

// A resort's files: its report, and its details and forecast when it has them.
function filesOf(read, country, id) {
  const r = read(`json/${country}/${id}.json`);
  if (!r) return null;
  return {
    r,
    details: r.details ? read(r.details) : null,
    weather: read(`json/${country}/${id}.weather.json`),
  };
}

// The page at an address (/resort/at/soelden, /pl/resort/at/soelden.html) from the data in dir, or null.
/** @param {string} path @param {string} dir */
export async function resortPageFor(path, dir) {
  const match = path.match(ADDRESS);
  if (!match || match[1] === "en") return null;
  const [, language = "en", country, id] = match;
  const strings = language === "en" ? {} : languages().find((l) => l.language === language)?.strings;
  if (!strings) return null;
  const read = reader(dir);
  const files = filesOf(read, country, id);
  if (!files) return null;
  const draw = drawer(template(language, strings), read);
  return resortPage(files.r, language, strings, { draw, details: files.details, weather: files.weather });
}

// Made-up resorts, for npm run check: the pages' HTML and their strings, without the data.
const sampleResort = (id, name, open) => ({
  $schema: "https://liftradar.eu/schema/resort.schema.json",
  id,
  country: "at",
  name,
  region: open ? "Region" : null,
  location: open ? { lat: 47, lon: 11 } : { lat: 47.1, lon: 11.1 },
  website: open ? "https://example.com" : null,
  linked_area: open ? "sample-area" : null,
  ski_region: open ? null : "sample-area",
  status: open ? "open" : "closed",
  fetched_at: "2026-11-29T08:40:00+01:00",
  status_from: null,
  snow: { mountain_cm: open ? 80 : null, valley_cm: null, fresh_cm: open ? 5 : null, stations: [] },
  lifts: { open: open ? 10 : 0, total: 20 },
  slopes: { open: open ? 10 : 0, total: 30, open_km: open ? 40 : null, total_km: 90 },
  lifts_by_type: { chairlift: { open: open ? 4 : 0, total: 8 } },
  slopes_by_difficulty: { easy: { open: open ? 3 : 0, total: 10, open_km: null, total_km: null } },
  avalanche: null,
  source_details: { conditions: [{ url: "https://example.com/", attribution_required: null }], resort_info: [] },
});
const SAMPLE = [sampleResort("sample", "Sample", true), sampleResort("other", "Other", false)];
const SAMPLE_FILES = {
  "json/index.json": { generated_at: "2026-11-29T08:40:00+01:00", resorts: SAMPLE },
  "json/groups.json": {
    groups: { "sample-area": { name: "Sample area", kind: "linked", members: ["at/sample", "at/other"] } },
  },
  ...Object.fromEntries(SAMPLE.map((r) => [`json/at/${r.id}.json`, r])),
};

// Every page, for the build or the check; seen collects the strings used, by language, as translate.mjs does.
export async function writeResortPages(out, dir, { sample: made = false, seen = {} } = {}) {
  const read = made ? (/** @type {string} */ path) => SAMPLE_FILES[path] ?? null : reader(dir);
  const index = read("json/index.json")?.resorts ?? [];
  const all = [{ language: "en", strings: {} }, ...languages()].map(({ language, strings }) => ({
    language,
    strings,
    draw: drawer(template(language, strings, seen[language]), read),
  }));
  let written = 0;
  for (const { country, id } of index) {
    // A resort whose file can't be read (missing, broken) goes without a page, rather than stopping the deploy.
    const files = filesOf(read, country, id);
    if (!files) {
      console.warn(`No page for ${country}/${id}: its file can't be read`);
      continue;
    }
    for (const { language, strings, draw } of all) {
      const options = { draw, details: files.details, weather: files.weather, seen: seen[language] };
      const html = await resortPage(files.r, language, strings, options);
      if (!out) continue;
      // The check validates pages one folder down: English goes in en/.
      const base = language === "en" ? (made ? join(out, "en") : out) : join(out, language);
      mkdirSync(join(base, "resort", country), { recursive: true });
      writeFileSync(join(base, "resort", country, `${id}.html`), html);
      written++;
    }
  }
  return written;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  const made = process.argv[3] === "--sample";
  if (!out) {
    console.error("Usage: resorts.mjs <site directory> [--sample]");
    process.exit(2);
  }
  console.log(`Resort pages: ${await writeResortPages(out, out, { sample: made })}`);
}
