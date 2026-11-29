#!/usr/bin/env node
// Builds each resort's page at an address of its own in each language (DEVELOPMENT.md "Resort pages"):
// /resort/at/soelden, /de/resort/at/soelden… (files resort/at/soelden.html), from web/resort.html, translated as the
// other pages, and the resort's data: its title, description, canonical address, language alternates, JSON-LD and
// what search engines and link previews read without running scripts. web/assets/resort.js then draws the page, as
// at resort?r=at/soelden, which stays as it is.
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
import { countryPaths, escaped, glued, prefix, readElevations, translator } from "./countries.mjs";
import { languages, translatePage } from "./translate.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "https://liftradar.eu";
const PAGE = "resort.html";
// Whether search engines may index the pages: false until the site links to them (and the sitemap lists them).
const INDEXED = false;
// How many of the closest resorts the page links to.
const NEARBY = 8;

// The address of a resort's page in a language, without the site: /resort/at/soelden, /pl/resort/at/soelden.
/** @param {string} language @param {{ country: string, id: string }} r */
export const resortPagePath = (language, r) => `${prefix(language)}/resort/${r.country}/${r.id}`;
// Such an address, with or without .html or a / at the end, as [language, country, id], or null.
const ADDRESS = /^\/(?:([a-z]{2})\/)?resort\/([a-z]{2})\/([a-z0-9][a-z0-9-]*)(?:\.html|\/)?$/;

// Kilometres between two points, near enough for ordering neighbours.
function distance(a, b) {
  const rad = Math.PI / 180;
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return Math.hypot(x, y) * 6371;
}

/**
 * The page in the language for the resort r (its file, json/<country>/<id>.json). index: json/index.json's resorts,
 * for the resorts nearby; groups: json/groups.json's groups; elevations: the ski tiles' elevations.json resorts.
 * @param {any} r @param {string} language @param {Record<string, any>} strings
 * @param {{ seen?: any, index?: any[], groups?: Record<string, any>, elevations?: Record<string, any> }} [context]
 */
export function resortPage(r, language, strings, { seen = null, index = [], groups = {}, elevations = {} } = {}) {
  const t = translator(language, strings, seen);
  const all = ["en", ...languages().map((l) => l.language)];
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
  const { lifts, slopes, snow, avalanche } = r;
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
  const countryPath = countryPaths().find((p) => p.code === r.country && p.language === language)?.path;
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
    ...all.map((l) => `<link rel="alternate" hreflang="${l}" href="${url(l)}">`),
    `<link rel="alternate" hreflang="x-default" href="${url("en")}">`,
    `<script type="application/ld+json">${JSON.stringify(structured).replaceAll("<", "\\u003c")}</script>`,
  ].join("\n");

  // What the page shows before its script has drawn it, and what search engines read without running it.
  const link = (other) => `<a href="${resortPagePath(language, other)}">${escaped(other.name)}</a>`;
  const heights = elevations[`${r.country}/${r.id}`];
  const [bottom, top] = [heights?.bottom?.[2], heights?.top?.[2]];
  const danger = avalanche?.danger_level
    ? `${avalanche.danger_level}${avalanche.danger ? ` (${t(avalanche.danger.replaceAll("_", " "))})` : ""}`
    : null;
  const rows = [
    [t("Lifts"), lifts?.total ? (open ? `${lifts.open ?? "–"}/${lifts.total}` : String(lifts.total)) : null],
    [t("Slopes"), slopesText()],
    [t("Mountain"), open && present(snow?.mountain_cm) ? `${snow.mountain_cm} cm` : null],
    [t("Valley"), open && present(snow?.valley_cm) ? `${snow.valley_cm} cm` : null],
    [t("Fresh snow"), open && snow?.fresh_cm ? `+${snow.fresh_cm} cm` : null],
    [t("Avalanche danger"), danger],
    [
      t("Elevation"),
      bottom !== undefined && top !== undefined ? `${number.format(bottom)}–${number.format(top)} m` : null,
    ],
  ].filter(([, value]) => value);
  const memberOf = [r.linked_area, r.ski_region]
    .filter((id, i, ids) => id && groups[id] && ids.indexOf(id) === i)
    .map((id) => ({ id, ...groups[id] }));
  const nearby = r.location
    ? index
        .filter((o) => o.location && !(o.country === r.country && o.id === r.id))
        .map((o) => ({ o, d: distance(r.location, o.location) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, NEARBY)
        .map(({ o }) => o)
    : [];
  const content = [
    '<header class="resort-head">',
    `  <h1>${escaped(r.name)}</h1>`,
    `  <p class="intro">${escaped(glued(description))}</p>`,
    "</header>",
    ...(rows.length
      ? [
          '<section class="card records">',
          "  <ul>",
          ...rows.map(
            ([label, value]) =>
              `    <li><span class="label">${escaped(label)}</span> <span class="value">${escaped(glued(value))}</span></li>`,
          ),
          "  </ul>",
          "</section>",
        ]
      : []),
    '<section class="card">',
    "  <ul>",
    ...(countryPath ? [`    <li><a href="${countryPath}">${escaped(country)}</a></li>`] : []),
    ...memberOf.map(
      (g) =>
        `    <li>${escaped(g.kind === "linked" ? t("Linked ski area") : t("Ski region"))}: <a href="${prefix(language)}/area?g=${g.id}">${escaped(g.name)}</a></li>`,
    ),
    ...(r.website
      ? [
          `    <li>${escaped(t("Official website"))}: <a class="external" href="${escaped(r.website)}" rel="noopener">${escaped(r.website)}</a></li>`,
        ]
      : []),
    "  </ul>",
    "</section>",
    ...(nearby.length
      ? [
          '<section class="card regions">',
          `  <h2>${escaped(t("Nearby resorts"))}</h2>`,
          '  <ul class="members">',
          ...nearby.map((o) => `    <li>${link(o)}</li>`),
          "  </ul>",
          "</section>",
        ]
      : []),
  ].join("\n");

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
  for (const l of all) {
    html = html.replace(
      new RegExp(`href="${prefix(l)}/resort\\.html"( hreflang="${l}")`),
      `href="${resortPagePath(l, r)}"$1`,
    );
  }
  return html.replace(/<div id="page">[\s\S]*?<\/div>/, `<div id="page">${content}</div>`);
}

// As present() in common.js: a value that was reported.
const present = (v) => v !== null && v !== undefined;

// What a data folder holds for the pages (json/index.json, json/groups.json, the ski tiles' elevations).
function readContext(dir) {
  const read = (...path) => JSON.parse(readFileSync(join(dir, ...path), "utf8"));
  let groups = {};
  try {
    groups = read("json", "groups.json").groups;
  } catch {}
  return { index: read("json", "index.json").resorts, groups, elevations: readElevations(dir) };
}

// The page at an address (/resort/at/soelden, /pl/resort/at/soelden.html) from the data in dir, or null.
/** @param {string} path @param {string} dir */
export function resortPageFor(path, dir) {
  const match = path.match(ADDRESS);
  if (!match) return null;
  const [, language = "en", country, id] = match;
  if (match[1] === "en") return null;
  const strings = language === "en" ? {} : languages().find((l) => l.language === language)?.strings;
  if (!strings) return null;
  let r;
  try {
    r = JSON.parse(readFileSync(join(dir, "json", country, `${id}.json`), "utf8"));
  } catch {
    return null;
  }
  return resortPage(r, language, strings, readContext(dir));
}

// Made-up resorts, for npm run check: the pages' HTML and their strings, without the data.
const SAMPLE = [
  {
    country: "at",
    id: "sample",
    name: "Sample",
    region: "Region",
    location: { lat: 47, lon: 11 },
    website: "https://example.com",
    linked_area: "sample-area",
    ski_region: null,
    status: "open",
    fetched_at: "2026-11-29T08:40:00+01:00",
    snow: { mountain_cm: 80, valley_cm: 20, fresh_cm: 5 },
    lifts: { open: 10, total: 20 },
    slopes: { open: 10, total: 30, open_km: 40, total_km: 90 },
    avalanche: { danger_level: 2, danger: "moderate" },
  },
  {
    country: "at",
    id: "other",
    name: "Other",
    region: null,
    location: { lat: 47.1, lon: 11.1 },
    website: null,
    linked_area: null,
    ski_region: "sample-region",
    status: "closed",
    fetched_at: "2026-11-29T08:40:00+01:00",
    snow: { mountain_cm: null, valley_cm: null, fresh_cm: null },
    lifts: { open: 0, total: 5 },
    slopes: { open: 0, total: 8, open_km: null, total_km: 20 },
    avalanche: null,
  },
];
const SAMPLE_CONTEXT = {
  index: SAMPLE,
  groups: {
    "sample-area": { name: "Sample area", kind: "linked" },
    "sample-region": { name: "Sample region", kind: "region" },
  },
  elevations: { "at/sample": { bottom: [0, 0, 1000], top: [0, 0, 2100] } },
};

// Every page, for the build or the check; seen collects the strings used, by language, as translate.mjs does.
export function writeResortPages(out, dir, { sample: made = false, seen = {} } = {}) {
  const context = made ? SAMPLE_CONTEXT : readContext(dir);
  // A resort whose file can't be read (missing, broken) goes without a page, rather than stopping the deploy.
  const resorts = made
    ? SAMPLE
    : context.index.flatMap((r) => {
        try {
          return [JSON.parse(readFileSync(join(dir, "json", r.country, `${r.id}.json`), "utf8"))];
        } catch (error) {
          console.warn(`No page for ${r.country}/${r.id}: ${error.message}`);
          return [];
        }
      });
  let written = 0;
  for (const { language, strings } of [{ language: "en", strings: {} }, ...languages()]) {
    for (const r of resorts) {
      const html = resortPage(r, language, strings, { ...context, seen: seen[language] });
      if (!out) continue;
      // The check validates pages one folder down: English goes in en/.
      const base = language === "en" ? (made ? join(out, "en") : out) : join(out, language);
      const dir = join(base, "resort", r.country);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${r.id}.html`), html);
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
  console.log(`Resort pages: ${writeResortPages(out, out, { sample: made })}`);
}
