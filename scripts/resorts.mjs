#!/usr/bin/env node
// Builds each resort's page at an address of its own in each language (DEVELOPMENT.md "Resort pages"):
// /resort/at/soelden, /de/resort/at/soelden… (files resort/at/soelden.html), from web/resort.html, translated as the
// other pages, and the resort's files: its title, description, canonical address, language alternates and JSON-LD,
// and the page itself, drawn by its own scripts (web/assets/resort*.js) run here on a DOM (linkedom), with what they
// read taken from the data's files. In the browser resort.js then draws it again from the files the page carries,
// the same, with the map, the charts and what needs a click. resort?r=at/soelden sends the visitor here (moveTo()).
//
//   node scripts/resorts.mjs <site directory>            from <dir>/json/, in the build (build.mjs)
//   node scripts/resorts.mjs <directory> --sample        from made-up resorts, for npm run check (English in en/)
//
// The dev server (serve.mjs) builds a page as it's asked for, with resortPageFor.
//
// The site links to these pages (resortPage() in pages.js), and the sitemap lists them.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { countryPaths, escaped, prefix, translator } from "./countries.mjs";
import { checkFailed, drawer, embedded, imagePath, reader, SITE, sampleReader, tolerant } from "./prerender.mjs";
import { languages, translatePage } from "./translate.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PAGE = "resort.html";
// Whether search engines may index the pages: they're the resorts' addresses, which the site links to and the
// sitemap lists.
const INDEXED = true;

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
 * image: the resort's own preview image (og.mjs), when the build drew it; else the site's.
 * @param {{ draw: import("./prerender.mjs").Draw, details?: any, weather?: any, seen?: any, image?: boolean }} options
 */
export async function resortPage(
  r,
  language,
  strings,
  { draw, details = null, weather = null, seen = null, image = false },
) {
  const t = translator(language, strings, seen);
  const url = (l) => `${SITE}${resortPagePath(l, r)}`;
  const country = new Intl.DisplayNames([language], { type: "region" }).of(r.country.toUpperCase());
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 0 });
  // As viennaTime() in i18n.js: English keeps the Austrian format the site shows.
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
  // When the report shown was read, as the page's "Checked" (reportTimes() in status.js).
  const checked = r.status_from ?? r.fetched_at;
  const structured = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SkiResort",
        "@id": `${url(language)}#resort`,
        name: r.name,
        // The other names it's searched by (villages, sectors, former names), so a search for one finds the page.
        ...(r.aliases?.length ? { alternateName: r.aliases } : {}),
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
      // The page itself: when its numbers were read (dateModified), for search engines and AI assistants that weigh
      // how fresh an answer is, and the resort it's about.
      {
        "@type": "WebPage",
        "@id": url(language),
        url: url(language),
        name: title,
        description,
        inLanguage: language,
        ...(checked ? { dateModified: checked } : {}),
        about: { "@id": `${url(language)}#resort` },
        isPartOf: { "@type": "WebSite", "@id": `${SITE}/#website`, name: "LiftRadar", url: `${SITE}/` },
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
    // The resort's data file, for agents and scripts that would rather read the numbers than the page.
    `<link rel="alternate" type="application/json" href="${SITE}/json/${r.country}/${r.id}.json">`,
    `<script type="application/ld+json">${JSON.stringify(structured).replaceAll("<", "\\u003c")}</script>`,
  ].join("\n");

  // The page as its scripts draw it, and the files they drew it from, for resort.js to draw it again from them.
  const drawn = await draw(resortPagePath(language, r), r, details, weather);
  const files = embedded({ resort: r, details, weather });

  let html = readFileSync(join(root, "web", PAGE), "utf8");
  if (language !== "en") html = translatePage(PAGE, language, strings, seen ?? undefined, html);
  // The page's own head instead of the one every resort shares (the title, the texts of the preview, the
  // alternates without the resort).
  html = html
    .replace(/<title>[^<]*<\/title>\n/, "")
    .replace(/<meta (?:name="description"|property="og:(?:title|description)") content="[^"]*">\n/g, "")
    .replace(/<link rel="alternate" hreflang="[^"]+" href="[^"]*">\n/g, "")
    .replace('<script src="/assets/lang.js">', `${head}\n<script src="/assets/lang.js">`);
  // Its own preview image in the language: the resort's name, place and size (og.mjs).
  if (image) {
    html = html
      .replace(/(<meta property="og:image" content=")[^"]*"/, `$1${SITE}${imagePath(r, language)}"`)
      .replace(/(<meta property="og:image:alt" content=")[^"]*"/, `$1${escaped(`${r.name} – LiftRadar`)}"`);
  }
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

// As present() in format.js: a value that was reported.
const present = (v) => v !== null && v !== undefined;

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

// Every page, for the build or the check; seen collects the strings used, by language, as translate.mjs does.
export async function writeResortPages(out, dir, { sample: made = false, seen = {} } = {}) {
  const read = made ? sampleReader() : reader(dir);
  const index = read("json/index.json")?.resorts ?? [];
  const all = [{ language: "en", strings: {} }, ...languages()].map(({ language, strings }) => ({
    language,
    strings,
    draw: drawer(template(language, strings, seen[language]), read),
  }));
  let written = 0;
  const count = { failed: 0 };
  for (const { country, id } of index) {
    // A resort whose file can't be read (missing, broken) goes without a page, rather than stopping the deploy.
    const files = filesOf(read, country, id);
    if (!files) {
      console.warn(`No page for ${country}/${id}: its file can't be read`);
      continue;
    }
    for (const { language, strings, draw } of all) {
      const image = Boolean(out) && existsSync(join(out, imagePath({ country, id }, language)));
      const options = { draw, details: files.details, weather: files.weather, seen: seen[language], image };
      const html = await tolerant(
        `${language}/${country}/${id}`,
        () => resortPage(files.r, language, strings, options),
        count,
      );
      if (!html || !out) continue;
      // The check validates pages one folder down: English goes in en/.
      const base = language === "en" ? (made ? join(out, "en") : out) : join(out, language);
      mkdirSync(join(base, "resort", country), { recursive: true });
      writeFileSync(join(base, "resort", country, `${id}.html`), html);
      written++;
    }
  }
  checkFailed("resort", count.failed, index.length * all.length);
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
