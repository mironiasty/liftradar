#!/usr/bin/env node
// Draws the lists that follow the data into the built pages, in every language, so a change in liftradar-fetcher
// (a source, a country) needs no change to them. In the browser the pages' scripts leave them as they are, and draw
// them themselves when the page wasn't built (npm run dev):
// - sources.html: the sources described (json/sources.json), by sources.js's prerender() (prerender.mjs); DEVELOPMENT.md
//   "Sources page".
// - index.html: the countries' pages (assets/countries.js), a flag and the name each, as table.js draws them;
//   DEVELOPMENT.md "Country pages".
//
//   node scripts/lists.mjs <site directory>

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { prefix } from "./countries.mjs";
import { drawer, reader } from "./prerender.mjs";
import { countrySlugs, languages } from "./translate.mjs";

const out = process.argv[2];
if (!out) throw new Error("usage: node scripts/lists.mjs <site directory>");
const read = reader(out);
if (!read("json/sources.json")) throw new Error(`No json/sources.json in ${out}`);
const slugs = countrySlugs();

/** @param {string} path @param {string} empty @param {string} filled */
function fill(path, empty, filled) {
  const html = readFileSync(path, "utf8");
  if (!html.includes(empty)) throw new Error(`${path}: no ${empty} to draw into`);
  writeFileSync(path, html.replace(empty, filled));
}

/** @param {string} language */
function countryItems(language) {
  const names = new Intl.DisplayNames([language], { type: "region" });
  return Object.keys(slugs)
    .map((code) => ({ code, name: names.of(code.toUpperCase()) ?? code }))
    .sort((a, b) => a.name.localeCompare(b.name, language))
    .map(
      ({ code, name }) =>
        `<li><a class="country" href="${prefix(language)}/${slugs[code][language]}"><span class="flag" data-country="${code}" aria-hidden="true"></span>${name}</a></li>`,
    )
    .join("");
}

for (const language of ["en", ...languages().map((l) => l.language)]) {
  const dir = join(out, prefix(language));
  const sources = join(dir, "sources.html");
  const drawn = await drawer(readFileSync(sources, "utf8"), read)(`${prefix(language)}/sources`);
  fill(sources, '<div id="described"></div>', `<div id="described">${drawn}</div>`);
  fill(
    join(dir, "index.html"),
    '<ul id="country-pages"></ul>',
    `<ul id="country-pages">${countryItems(language)}</ul>`,
  );
}
console.log("lists.mjs: the sources described and the countries, drawn");
