#!/usr/bin/env node
// Draws each resort's preview image, the og:image of its pages (DEVELOPMENT.md "Social preview"): og/<country>/<id>.png,
// 1200×630, in the site's look (scripts/og-image.svg): the resort's name, region and country, and its size (lifts, km of
// slopes, and the height of its lowest and highest lift from the ski tiles' elevations). Nothing of today: social
// networks and chats keep an image for days, so today's numbers go in the pages' og:description instead. One image
// for every language, in English. SVG to PNG with resvg, and the Inter font from npm (only in the build).
//
//   node scripts/og.mjs <site directory>            from <dir>/json/index.json, in the build (build.mjs)
//   node scripts/og.mjs <directory> --sample        from made-up resorts, for npm run check

import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { escaped } from "./countries.mjs";
import { imagePath, reader, sampleReader } from "./prerender.mjs";

const require = createRequire(import.meta.url);
const font = (file) => require.resolve(`@expo-google-fonts/inter/${file}`);
const FONTS = [
  "800ExtraBold/Inter_800ExtraBold.ttf",
  "600SemiBold/Inter_600SemiBold.ttf",
  "500Medium/Inter_500Medium.ttf",
];
const OPTIONS = { font: { fontFiles: FONTS.map(font), loadSystemFonts: false, defaultFontFamily: "Inter" } };

// How wide the text may be (from x 80, left of the cabin), and roughly how wide a text is at a size (Inter, bold).
const WIDTH = 760;
const width = (/** @type {string} */ text, /** @type {number} */ size) => text.length * size * 0.58;

// The name in one or two lines, as large as fits; what's in brackets ("Ski Arlberg (St. Anton, …)") on a smaller line.
/** @param {string} full */
function nameLines(full) {
  const bracket = full.match(/^(.*?) \((.*)\)$/);
  const name = bracket ? bracket[1] : full;
  let note = bracket ? `(${bracket[2]})` : null;
  if (note && width(note, 34) > WIDTH) note = `${note.slice(0, Math.floor(WIDTH / (34 * 0.58)) - 2)}…)`;
  for (const size of [96, 88, 80, 72, 64]) if (width(name, size) <= WIDTH) return { size, lines: [name], note };
  // Two lines: the split whose longer line is the shortest, as large as it fits.
  const words = name.split(" ");
  let best = { w: width(name, 1), lines: [name] };
  for (let i = 1; i < words.length; i++) {
    const lines = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    const w = Math.max(...lines.map((line) => width(line, 1)));
    if (w < best.w) best = { w, lines };
  }
  return { size: Math.max(36, Math.min(72, Math.floor(WIDTH / best.w / 4) * 4)), lines: best.lines, note };
}

/** The image's SVG. @param {string} name @param {string} place @param {string} facts */
export function imageSvg(name, place, facts) {
  const { size, lines, note } = nameLines(name);
  const top = (lines.length === 1 ? 262 : 205) - (note ? 30 : 0);
  const title = lines
    .map(
      (line, i) =>
        `<text x="80" y="${Math.round(top + i * size * 1.05)}" font-size="${size}" font-weight="800" letter-spacing="-1">${escaped(line)}</text>`,
    )
    .join("");
  const y = Math.round(top + (lines.length - 1) * size * 1.05 + (note ? 46 : 0));
  const noteText = note
    ? `<text x="84" y="${y}" font-size="34" font-weight="600" fill-opacity="0.85">${escaped(note)}</text>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<defs>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#08498c"/><stop offset="1" stop-color="#1470c8"/></linearGradient>
  <mask id="window"><rect width="1200" height="630" fill="#fff"/><rect x="926" y="206" width="148" height="74" rx="22" fill="#000"/></mask>
</defs>
<rect width="1200" height="630" fill="url(#sky)"/>
<path fill="#5f8fd1" d="M0 520 L230 450 L380 490 L520 420 L700 500 V630 H0z"/>
<path fill="#86aee3" d="M380 630 L760 370 L820 430 L900 390 L1200 530 V630z"/>
<path fill="#fff" d="M760 370 L700 420 L735 428 L760 410 L790 432 L820 430z"/>
<path fill="#eaf2fc" d="M0 630 L180 575 L330 610 L520 560 L720 630z"/>
<path d="M800 110 L1200 52" stroke="#fff" stroke-width="6" stroke-linecap="round"/>
<circle cx="1000" cy="81" r="12" fill="#fff"/><path d="M1000 81 V176" stroke="#fff" stroke-width="10"/>
<rect x="905" y="172" width="190" height="172" rx="38" fill="#fff" mask="url(#window)"/>
<g font-family="Inter" fill="#fff">
  <text x="82" y="96" font-size="34" font-weight="800" fill-opacity="0.85" letter-spacing="-0.5">LiftRadar</text>
  ${title}${noteText}
  <text x="84" y="${y + 62}" font-size="40" font-weight="600" fill-opacity="0.92">${escaped(place)}</text>
  <text x="84" y="${y + 114}" font-size="32" font-weight="500" fill-opacity="0.78">${escaped(facts)}</text>
</g>
<text x="84" y="596" font-family="Inter" font-size="30" font-weight="800" fill="#0b5cad">liftradar.eu</text>
</svg>`;
}

const COUNTRIES = new Intl.DisplayNames(["en"], { type: "region" });
const NUMBER = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });

/**
 * The resort's image as PNG. heights: its lowest and highest lift in metres, from the ski tiles, or null.
 * @param {any} r a resort of the index @param {[number, number] | null} heights
 */
export function resortImage(r, heights) {
  const place = [r.region, COUNTRIES.of(r.country.toUpperCase())].filter(Boolean).join(" · ");
  const facts = [
    r.lifts?.total ? `${r.lifts.total} ${r.lifts.total === 1 ? "lift" : "lifts"}` : null,
    r.slopes?.total_km ? `${NUMBER.format(r.slopes.total_km)} km of slopes` : null,
    heights ? `${NUMBER.format(heights[0])}–${NUMBER.format(heights[1])} m` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return new Resvg(imageSvg(r.name, place, facts), OPTIONS).render().asPng();
}

// The ski tiles' lowest and highest lift of each resort ("at/soelden" to [bottom, top]), or none without the tiles.
function elevations(read) {
  const meta = read("ski/v1/meta.json");
  const resorts = meta ? read(`ski/v1/${meta.elevations}`)?.resorts : null;
  // Entries without bottom and top (a lift's own, keyed by more than the resort) are left out.
  return new Map(
    Object.entries(resorts ?? {})
      .filter(([, { bottom, top }]) => bottom && top)
      .map(([key, { bottom, top }]) => [key, [bottom[2], top[2]]]),
  );
}

// Every resort's image, under out/og/; how many.
/** @param {string} out @param {{ sample?: boolean }} options */
export function writeResortImages(out, { sample = false } = {}) {
  const read = sample ? sampleReader() : reader(out);
  const heights = elevations(read);
  let written = 0;
  for (const r of read("json/index.json")?.resorts ?? []) {
    const file = join(out, imagePath(r));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, resortImage(r, heights.get(`${r.country}/${r.id}`) ?? null));
    written++;
  }
  return written;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out) {
    console.error("Usage: og.mjs <site directory> [--sample]");
    process.exit(2);
  }
  const started = Date.now();
  const written = writeResortImages(out, { sample: process.argv[3] === "--sample" });
  console.log(`Resort images: ${written} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
}
