#!/usr/bin/env node

// Draws each resort's preview image, the og:image of its pages (DEVELOPMENT.md "Social preview"): og/<country>/<id>.png,
// 1200×630, in the site's look (scripts/og-image.svg): the resort's name, region and country, and its size (lifts, km of
// slopes, and the height of its lowest and highest lift from the ski tiles' elevations). Nothing of today: social
// networks and chats keep an image for days, so today's numbers go in the pages' og:description instead. One image
// in each language (the country's name and the facts' words, from i18n/). SVG to PNG with resvg, and the Inter font from npm (only in the build).
//
//   node scripts/og.mjs <site directory> [--cache <dir>]   from <dir>/json/index.json, in the build (build.mjs)
//   node scripts/og.mjs <directory> --sample        from made-up resorts, for npm run check

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { escaped, translator } from "./countries.mjs";
import { imagePath, reader, sampleReader } from "./prerender.mjs";
import { languages } from "./translate.mjs";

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

/**
 * The image's texts in the language: the place ("Tirol · Österreich") and the facts ("12 wyciągów · 45 km tras ·
 * 1350–3250 m"). heights: the resort's lowest and highest lift in metres, from the ski tiles, or null.
 * @param {any} r a resort of the index @param {[number, number] | null} heights @param {string} language
 * @param {(text: string, values?: Record<string, any>) => string} t translator() of countries.mjs, in the language
 */
export function imageTexts(r, heights, language, t) {
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 0 });
  const country = new Intl.DisplayNames([language], { type: "region" }).of(r.country.toUpperCase());
  const lifts = r.lifts?.total;
  const facts = [
    lifts ? (lifts === 1 ? t("1 lift") : t("{n} lifts|count", { n: lifts })) : null,
    r.slopes?.total_km ? t("{km} km of slopes", { km: number.format(r.slopes.total_km) }) : null,
    heights ? `${number.format(heights[0])}–${number.format(heights[1])} m` : null,
  ];
  return { place: [r.region, country].filter(Boolean).join(" · "), facts: facts.filter(Boolean).join(" · ") };
}

/** The resort's image as PNG, with imageTexts(). @param {string} name @param {{ place: string, facts: string }} texts */
export function resortImage(name, { place, facts }) {
  return new Resvg(imageSvg(name, place, facts), OPTIONS).render().asPng();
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

// The drawing itself: a change to this file or to the fonts draws every image again, with the cache.
const DRAWING = createHash("sha256")
  .update(readFileSync(fileURLToPath(import.meta.url)))
  .update(FONTS.map((file) => readFileSync(font(file))).join(""))
  .digest("hex");

// Every resort's image in every language (imagePath(): og/ for English, <language>/og/ for the others); how many drawn
// and how many taken from the cache. Without out, only the texts, for translate.mjs: seen collects the strings used, by
// language, as there. With cache, a folder of the images of the last run, each named by a hash of what it shows (the
// drawing, the name and the texts): only those not there are drawn, and those no resort shows any more are deleted.
// The build keeps it between deploys (pages.yml), where most images stay the same.
// resvg's pixels (3 MB an image) are freed only once its objects are collected, which takes a turn of the event loop:
// it gets one every few images, and a collection when node runs with --expose-gc (build.mjs), or 4,700 images take 15 GB.
/**
 * @param {string | null} out
 * @param {{ sample?: boolean, seen?: Record<string, any> | null, cache?: string | null }} options
 */
export async function writeResortImages(out, { sample = false, seen = null, cache = null } = {}) {
  const read = sample ? sampleReader() : reader(/** @type {string} */ (out));
  const heights = elevations(read);
  if (cache) mkdirSync(cache, { recursive: true });
  const used = new Set();
  let drawn = 0;
  let cached = 0;
  for (const { language, strings } of [{ language: "en", strings: {} }, ...languages()]) {
    const t = translator(language, strings, seen?.[language]);
    for (const r of read("json/index.json")?.resorts ?? []) {
      const texts = imageTexts(r, heights.get(`${r.country}/${r.id}`) ?? null, language, t);
      if (!out) continue;
      const file = join(out, imagePath(r, language));
      mkdirSync(dirname(file), { recursive: true });
      const kept =
        cache &&
        join(
          cache,
          `${createHash("sha256")
            .update(JSON.stringify([DRAWING, r.name, texts]))
            .digest("hex")
            .slice(0, 32)}.png`,
        );
      if (kept) used.add(kept);
      if (kept && existsSync(kept)) {
        copyFileSync(kept, file);
        cached++;
        continue;
      }
      writeFileSync(file, resortImage(r.name, texts));
      if (kept) copyFileSync(file, kept);
      if (++drawn % 10 === 0) {
        await new Promise((resolve) => setImmediate(resolve));
        globalThis.gc?.();
      }
    }
  }
  if (cache && out) {
    for (const name of readdirSync(cache)) if (!used.has(join(cache, name))) rmSync(join(cache, name), { force: true });
  }
  return { drawn, cached };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [out, ...rest] = process.argv.slice(2);
  if (!out) {
    console.error("Usage: og.mjs <site directory> [--sample] [--cache <dir>]");
    process.exit(2);
  }
  const at = rest.indexOf("--cache");
  const started = Date.now();
  const { drawn, cached } = await writeResortImages(out, {
    sample: rest.includes("--sample"),
    cache: at >= 0 ? rest[at + 1] : null,
  });
  const time = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`Resort images: ${drawn + cached}, ${drawn} drawn, ${cached} from the cache (${time} s)`);
}
