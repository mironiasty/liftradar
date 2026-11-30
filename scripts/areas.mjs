#!/usr/bin/env node
// Builds each ski area's page (a group of json/groups.json) at an address of its own in each language
// (DEVELOPMENT.md "Area pages"): /area/sella-ronda, /de/area/sella-ronda… (files area/sella-ronda.html), from
// web/area.html, translated as the other pages: its title, description, canonical address, language alternates and
// JSON-LD, and the page drawn by area.js (prerender.mjs). In the browser area.js draws the map and the charts, from the
// group and its resorts the page carries. area?g=sella-ronda sends the visitor here (moveTo()).
//
//   node scripts/areas.mjs <site directory>            from <dir>/json/, in the build (build.mjs)
//   node scripts/areas.mjs <directory> --sample        from made-up resorts, for npm run check (English in en/)
//
// The dev server (serve.mjs) builds a page as it's asked for, with areaPageFor.
//
// The site links to these pages (areaPage() in common.js), and the sitemap lists them.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { escaped, prefix, translator } from "./countries.mjs";
import { checkFailed, drawer, embedded, reader, SITE, sampleReader, tolerant } from "./prerender.mjs";
import { languages, translatePage } from "./translate.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PAGE = "area.html";
// Whether search engines may index the pages: they're the resorts' addresses, which the site links to and the
// sitemap lists.
const INDEXED = true;

/** @type {string[] | undefined} */
let allLanguages;
const ALL = () => (allLanguages ??= ["en", ...languages().map((l) => l.language)]);

// The address of a group's page in a language, without the site: /area/sella-ronda, /pl/area/sella-ronda.
/** @param {string} language @param {string} id */
export const areaPagePath = (language, id) => `${prefix(language)}/area/${id}`;
// Such an address, with or without .html or a / at the end, as [language, id], or null.
const ADDRESS = /^\/(?:([a-z]{2})\/)?area\/([a-z0-9][a-z0-9-]*)(?:\.html|\/)?$/;

/**
 * The page in the language for the group id, drawn by draw (a drawer() of the page in the language), or null when
 * area.js can't draw it.
 * @param {string} id @param {string} language @param {Record<string, any>} strings
 * @param {{ draw: import("./prerender.mjs").Draw, seen?: any }} options
 */
export async function areaPage(id, language, strings, { draw, seen = null }) {
  const drawn = await draw(areaPagePath(language, id), id);
  if (!drawn) return null;
  const { group, members, generated_at } = drawn.data;
  const t = translator(language, strings, seen);
  const url = (l) => `${SITE}${areaPagePath(l, id)}`;
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 0 });
  // As viennaTime() in common.js: English keeps the Austrian format the site shows.
  const time = new Intl.DateTimeFormat(language === "en" ? "de-AT" : language, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Vienna",
  });
  const open = members.filter((r) => r.status === "open");
  const sum = (list, value) => list.reduce((n, r) => n + (value(r) ?? 0), 0);
  const lifts = sum(members, (r) => r.lifts?.total);
  const km = sum(members, (r) => r.slopes?.total_km);
  // What's open when any of it is, else its size.
  const facts = open.length
    ? [
        `${t("Resorts open")} ${open.length}/${members.length}`,
        lifts ? `${t("Lifts")} ${sum(open, (r) => r.lifts?.open)}/${lifts}` : null,
        km ? `${t("Slopes")} ${number.format(sum(open, (r) => r.slopes?.open_km))}/${number.format(km)} km` : null,
      ]
    : [
        lifts ? t("{n} lifts|count", { n: lifts }) : null,
        km ? t("{km} km of slopes", { km: number.format(km) }) : null,
      ];
  const kind = group.kind === "linked" ? t("Linked ski area") : t("Ski region");
  const listed = facts.filter(Boolean).join(", ");
  const description = [
    `${group.name} (${language === "de" ? kind : kind.toLocaleLowerCase(language)}): ${t("{n} resorts", { n: group.members.length })}.`,
    listed && `${listed}.`,
    `${t("Updated {time}", { time: time.format(new Date(generated_at)) })}.`,
  ]
    .filter(Boolean)
    .join(" ");
  const title = `${t("{name}: open lifts, slopes and snow", { name: group.name })} – LiftRadar`;
  const breadcrumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "LiftRadar", item: `${SITE}${prefix(language)}/` },
      { "@type": "ListItem", position: 2, name: group.name, item: url(language) },
    ],
  };
  const head = [
    // The page's relative links as from the language's folder.
    `<base href="${prefix(language)}/">`,
    ...(INDEXED ? [] : ['<meta name="robots" content="noindex">']),
    `<title>${escaped(title)}</title>`,
    `<meta name="description" content="${escaped(description)}">`,
    `<meta property="og:title" content="${escaped(title)}">`,
    `<meta property="og:description" content="${escaped(description)}">`,
    `<meta property="og:url" content="${url(language)}">`,
    `<link rel="canonical" href="${url(language)}">`,
    ...ALL().map((l) => `<link rel="alternate" hreflang="${l}" href="${url(l)}">`),
    `<link rel="alternate" hreflang="x-default" href="${url("en")}">`,
    `<script type="application/ld+json">${embedded(breadcrumbs)}</script>`,
  ].join("\n");

  let html = template(language, strings, seen);
  html = html
    .replace(/<title>[^<]*<\/title>\n/, "")
    .replace(/<meta (?:name="description"|property="og:(?:title|description)") content="[^"]*">\n/g, "")
    .replace(/<link rel="alternate" hreflang="[^"]+" href="[^"]*">\n/g, "")
    .replace('<script src="/assets/lang.js">', `${head}\n<script src="/assets/lang.js">`);
  // The language menu goes to this group's page in each language.
  for (const l of ALL()) {
    html = html.replace(
      new RegExp(`href="${prefix(l)}/area\\.html"( hreflang="${l}")`),
      `href="${areaPagePath(l, id)}"$1`,
    );
  }
  return html.replace(
    /<div id="page">[\s\S]*?<\/div>/,
    `<div id="page">${drawn.html}</div>\n  <script type="application/json" id="area-data">${embedded(drawn.data)}</script>`,
  );
}

// The page, translated, as the drawer and the pages start from it.
function template(language, strings, seen = null) {
  const html = readFileSync(join(root, "web", PAGE), "utf8");
  return language === "en" ? html : translatePage(PAGE, language, strings, seen ?? undefined, html);
}

// The page at an address (/area/sella-ronda, /pl/area/sella-ronda.html) from the data in dir, or null.
/** @param {string} path @param {string} dir */
export async function areaPageFor(path, dir) {
  const match = path.match(ADDRESS);
  if (!match || match[1] === "en") return null;
  const [, language = "en", id] = match;
  const strings = language === "en" ? {} : languages().find((l) => l.language === language)?.strings;
  if (!strings) return null;
  const read = reader(dir);
  if (!read("json/groups.json")?.groups?.[id]) return null;
  return areaPage(id, language, strings, { draw: drawer(template(language, strings), read) });
}

// Every page, for the build or the check; seen collects the strings used, by language, as translate.mjs does.
/** @param {string | null} out @param {string | null} dir */
export async function writeAreaPages(out, dir, { sample: made = false, seen = {} } = {}) {
  const read = made ? sampleReader() : reader(/** @type {string} */ (dir));
  const ids = Object.keys(read("json/groups.json")?.groups ?? {});
  let written = 0;
  const count = { failed: 0 };
  const all = [{ language: "en", strings: {} }, ...languages()];
  for (const { language, strings } of all) {
    const draw = drawer(template(language, strings, seen[language]), read);
    for (const id of ids) {
      const html = await tolerant(
        `${language}/area/${id}`,
        () => areaPage(id, language, strings, { draw, seen: seen[language] }),
        count,
      );
      if (!html) {
        console.warn(`No page for the area ${id}`);
        continue;
      }
      if (!out) continue;
      // The check validates pages one folder down: English goes in en/.
      const base = language === "en" ? (made ? join(out, "en") : out) : join(out, language);
      mkdirSync(join(base, "area"), { recursive: true });
      writeFileSync(join(base, "area", `${id}.html`), html);
      written++;
    }
  }
  checkFailed("area", count.failed, ids.length * all.length);
  return written;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  const made = process.argv[3] === "--sample";
  if (!out) {
    console.error("Usage: areas.mjs <site directory> [--sample]");
    process.exit(2);
  }
  console.log(`Area pages: ${await writeAreaPages(out, out, { sample: made })}`);
}
