#!/usr/bin/env node
// Builds each country's page from scripts/country.html, at its own address in each language (DEVELOPMENT.md "Country pages"):
// /austria, /de/oesterreich, /fr/autriche… (web/assets/countries.js). Each page comes with its title, description,
// language alternates and what search engines read without running scripts (the country's resorts, region by
// region), from json/index.json; web/assets/country.js then draws the page from the data.
//
//   node scripts/countries.mjs <site directory>            from <dir>/json/index.json, in the build (build.mjs)
//   node scripts/countries.mjs <directory> --sample        from made-up resorts, for npm run check (English in en/)
//
// The dev server (serve.mjs) builds a page as it's asked for, with countryPageFor.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { drawer, reader, sampleReader } from "./prerender.mjs";
import { countrySlugs, languages, translatePage } from "./translate.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "https://liftradar.eu";
const TEMPLATE = "scripts/country.html";

export const escaped = (text) =>
  String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
// A number kept on the line of what follows it ("293 km"), as country.js does.
export const glued = (text) => String(text).replace(/(\d) /g, "$1\u00a0");
export const prefix = (language) => (language === "en" ? "" : `/${language}`);

// As t() in web/assets/common.js: the translation, its plural form chosen by {n}, with its {names} filled in.
export function translator(language, strings, seen) {
  return (text, values = {}) => {
    seen?.used.add(text);
    if (language !== "en" && !(text in strings)) seen?.missing.add(text);
    const found = (language === "en" ? null : strings[text]) ?? text.split("|")[0];
    const chosen =
      typeof found === "string" ? found : (found[new Intl.PluralRules(language).select(values.n)] ?? found.other);
    return chosen.replace(/\{(\w+)\}/g, (_, name) => values[name]);
  };
}

// Every country page: its country, language and address (without .html), for the sitemap and the dev server.
export function countryPaths() {
  const all = ["en", ...languages().map((l) => l.language)];
  return Object.entries(countrySlugs()).flatMap(([code, slugs]) =>
    all.map((language) => ({ code, language, path: `${prefix(language)}/${slugs[language]}` })),
  );
}

/**
 * The page in the language for the country's resorts (those of the index in it), drawn by draw (a drawer() of the
 * template in the language, prerender.mjs); codes: the countries with a page, for the list of the others.
 * @param {string} code @param {string} language @param {Record<string, any>} strings @param {any[]} resorts
 * @param {{ draw: import("./prerender.mjs").Draw, seen?: any, codes?: string[] }} options
 */
export async function countryPage(code, language, strings, resorts, { draw, seen = null, codes = [] }) {
  const t = translator(language, strings, seen);
  const allSlugs = countrySlugs();
  const slugs = allSlugs[code];
  const all = ["en", ...languages().map((l) => l.language)];
  const url = (l) => `${SITE}${prefix(l)}/${slugs[l]}`;
  const names = new Intl.DisplayNames([language], { type: "region" });
  const country = names.of(code.toUpperCase());
  const open = resorts.filter((r) => r.status === "open").length;
  const title = `${t("{country}: ski resorts, open lifts and snow", { country })} – LiftRadar`;
  // The same sentence as under the page's heading (country.js).
  const intro = t(
    "{country}: {n} ski resorts, {open} of them open today. Open lifts and slopes, the records and every resort, region by region, updated three times a day.",
    { country, n: resorts.length, open },
  );
  // Where the page is, for search results: the site, then the country.
  const breadcrumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "LiftRadar", item: `${SITE}${prefix(language)}/` },
      { "@type": "ListItem", position: 2, name: country, item: url(language) },
    ],
  };
  const head = [
    `<title>${escaped(title)}</title>`,
    `<meta name="description" content="${escaped(intro)}">`,
    `<meta property="og:title" content="${escaped(title)}">`,
    `<meta property="og:description" content="${escaped(intro)}">`,
    `<meta property="og:url" content="${url(language)}">`,
    `<link rel="canonical" href="${url(language)}">`,
    // Before lang.js, which sends a visitor to their language's version by them.
    ...all.map((l) => `<link rel="alternate" hreflang="${l}" href="${url(l)}">`),
    `<link rel="alternate" hreflang="x-default" href="${url("en")}">`,
    // The country's changes day by day (changes.mjs), in English.
    `<link rel="alternate" type="application/atom+xml" title="${escaped(`LiftRadar: ${new Intl.DisplayNames(["en"], { type: "region" }).of(code.toUpperCase())}, day by day`)}" href="/changes/${code}.xml">`,
    `<script type="application/ld+json">${JSON.stringify(breadcrumbs).replaceAll("<", "\\u003c")}</script>`,
  ].join("\n");

  // The page as country.js draws it, but for the map and the charts, which it draws in the browser.
  const content = await draw(`${prefix(language)}/${slugs[language]}`, code);
  if (content === null) return null;

  // The other countries' pages, under the page: a flag and the name each, in this language.
  const others = codes
    .filter((c) => c !== code && allSlugs[c])
    .map((c) => ({ c, name: names.of(c.toUpperCase()) }))
    .sort((a, b) => a.name.localeCompare(b.name, language));
  const countries = others.length
    ? [
        `<nav class="countries" aria-label="${escaped(t("Countries"))}">`,
        `    <h2>${escaped(t("Ski resorts by country"))}</h2>`,
        "    <ul>",
        ...others.map(
          ({ c, name }) =>
            `      <li><a class="country" href="${prefix(language)}/${allSlugs[c][language]}"><span class="flag" data-country="${c}" aria-hidden="true"></span>${escaped(name)}</a></li>`,
        ),
        "    </ul>",
        "  </nav>",
      ].join("\n")
    : "";

  let html = template(language, strings, seen);
  // The language menu after the translation, which would send its English link to this language's page.
  for (const l of all) html = html.replace(`href="%${l}%"`, `href="${prefix(l)}/${slugs[l]}"`);
  return html
    .replaceAll("%CODE%", code)
    .replace("<main ", "<main data-built ")
    .replace("<!--HEAD-->", head)
    .replace("<!--PAGE-->", content)
    .replace("<!--COUNTRIES-->", countries);
}

// The template in the language, as the drawer and the pages start from it.
function template(language, strings, seen = null) {
  const html = readFileSync(join(root, TEMPLATE), "utf8").replace(/^<!--[^\n]*-->\n/, "");
  return language === "en" ? html : translatePage(TEMPLATE, language, strings, seen ?? undefined, html);
}

// The page at an address (/austria, /de/oesterreich, with or without .html) from the data in dir, or null.
/** @param {string} path @param {string} dir */
export async function countryPageFor(path, dir) {
  const found = countryPaths().find((p) => p.path === path.replace(/\.html$/, ""));
  if (!found) return null;
  const read = reader(dir);
  const index = read("json/index.json");
  const resorts = (index?.resorts ?? []).filter((r) => r.country === found.code);
  if (!resorts.length) return null;
  const strings = languages().find((l) => l.language === found.language)?.strings ?? {};
  const codes = [...new Set(index.resorts.map((r) => r.country))];
  const draw = drawer(template(found.language, strings), read);
  return countryPage(found.code, found.language, strings, resorts, { draw, codes });
}

// Every page, for the build or the check (from made-up resorts in every country); seen collects the strings used, by
// language, as translate.mjs does.
/** @param {string | null} out @param {string | null} dir */
export async function writeCountryPages(out, dir, { sample: made = false, seen = {} } = {}) {
  const codes = Object.keys(countrySlugs());
  const read = made ? sampleReader(codes) : reader(/** @type {string} */ (dir));
  const index = read("json/index.json");
  const shown = [...new Set((index?.resorts ?? []).map((r) => r.country))];
  for (const code of shown.filter((c) => !codes.includes(c))) {
    console.warn(`No page for ${code}: add its addresses to web/assets/countries.js`);
  }
  let written = 0;
  for (const { language, strings } of [{ language: "en", strings: {} }, ...languages()]) {
    const draw = drawer(template(language, strings, seen[language]), read);
    for (const code of codes) {
      const resorts = (index?.resorts ?? []).filter((r) => r.country === code);
      if (!resorts.length) continue;
      const html = await countryPage(code, language, strings, resorts, { draw, seen: seen[language], codes: shown });
      if (!out || html === null) continue;
      // The check validates pages one folder down: English goes in en/.
      const base = language === "en" ? (made ? join(out, "en") : out) : join(out, language);
      mkdirSync(base, { recursive: true });
      writeFileSync(join(base, `${countrySlugs()[code][language]}.html`), html);
      written++;
    }
  }
  return written;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  const made = process.argv[3] === "--sample";
  if (!out) {
    console.error("Usage: countries.mjs <site directory> [--sample]");
    process.exit(2);
  }
  console.log(`Country pages: ${await writeCountryPages(out, out, { sample: made })}`);
}
