#!/usr/bin/env node
// The day's news for the Today page (today.html, DEVELOPMENT.md "Today page"): for each day of the season, what changed
// in every resort against the day before, from the resorts' history files, with the rules of the resort page's change
// history (assets/resort-timeline.js, run here in Node), so that both say the same. Experimental: they aren't in
// api.html. The site, the MCP server and the LiftRadar app read them: a day's file and days.json follow the JSON
// Schemas beside this script (changes-day.schema.json, changes-days.schema.json), published next to them as
// day.schema.json and days.schema.json, and a file that doesn't stops the build.
//
//   node scripts/changes.mjs <site directory>     writes <dir>/experimental/changes/<day>.json and days.json, from
//                                                 <dir>/history/ and <dir>/json/index.json, and each day's page,
//                                                 <dir>/changes/<day>.html in each language, from the translated
//                                                 today.html (the build, build.mjs, after translate.mjs)
//
// The dev server (serve.mjs) makes the same files as they're asked for, with changesFile and dayPage.
//
// A day is Vienna's calendar day, each resort's run with the most open (as in the change history): the morning's runs
// (08:20 and 09:40) write the day and the 13:40 one writes it again, so a day's entries can change in the afternoon.
// An entry the morning's runs (before noon) didn't have yet has `pm`. A resort has no run in the history where the
// fetcher left its report as it was (closed at 08:20, the same at 09:40), so a day can have one to three of them. Where a resort has its lift history (history/<c>/<id>.lifts.json), an entry with
// `what: "lifts"` lists the lifts that started and stopped that day.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { Validator } from "@cfworker/json-schema";
import { bundled } from "./bundle.mjs";
import { checkFailed, drawer, reader } from "./prerender.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const CHANGES_DIR = "experimental/changes";

// How many days the recent changes (country and area pages) and the feeds have.
const RECENT_DAYS = 7;
const FEED_DAYS = 14;
const SITE = "https://liftradar.eu";
// The afternoon's run: at noon or later, Vienna time.
const VIENNA_HOUR = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Vienna", hour: "numeric", hourCycle: "h23" });
const afternoon = (/** @type {string} */ time) => Number(VIENNA_HOUR.format(new Date(time))) >= 12;

/**
 * The rules of the change history, from resort-timeline.js, and the news in words (changes.js), in English.
 * @returns {{ timelineDays: (runs: any) => any[], timelineEvents: (days: any[]) => any[], VIENNA_DAY: Intl.DateTimeFormat,
 *   liftDays: (history: any, runTimes: string[]) => any[], liftEvents: (lifts: any[]) => any[],
 *   changeText: (e: any, shownLifts?: number) => string }}
 */
function timelineRules() {
  const source =
    'export { timelineDays, timelineEvents, VIENNA_DAY, liftDays, liftEvents } from "./resort-timeline.js";\n' +
    'export { changeText } from "./changes.js";';
  // An English page, as i18n.js reads it: t() gives the text before "|", its {names} filled in.
  const context = {
    document: { documentElement: { lang: "en" }, addEventListener() {} },
    window: {},
    location: { hostname: "" },
  };
  return runInNewContext(`${bundled({ source, name: "rules" })}; rules`, context);
}

/** @param {string} dir */
const readJson = (dir, ...path) => JSON.parse(readFileSync(join(dir, ...path), "utf8"));

// [open, total], or null when the source gives neither.
const pair = (open, total) => (open === null && total === null ? null : [open, total]);

/**
 * Every day's file, from the data in dir (the history files and the index): { days, files } with files by day.
 * @param {string} dir
 */
export function changes(dir) {
  const { timelineDays, timelineEvents, VIENNA_DAY, liftDays, liftEvents } = timelineRules();
  const dayOf = (/** @type {string} */ time) => VIENNA_DAY.format(new Date(time));
  /** @type {{ resorts: { country: string, id: string, region: string | null }[] }} */
  const index = readJson(dir, "json", "index.json");
  const listed = new Map(index.resorts.map((r) => [`${r.country}/${r.id}`, r]));

  // Each resort's history, with its days and events.
  const resorts = [];
  for (const country of readdirSync(join(dir, "history"))) {
    if (!statSync(join(dir, "history", country)).isDirectory()) continue;
    for (const file of readdirSync(join(dir, "history", country))) {
      if (!file.endsWith(".json") || file.endsWith(".lifts.json")) continue;
      const id = file.slice(0, -5);
      const r = listed.get(`${country}/${id}`);
      // A resort no longer listed (a village merged into its area) has no page to link to.
      if (!r) continue;
      let history;
      try {
        history = readJson(dir, "history", country, file);
      } catch {
        console.warn(`changes: history/${country}/${file} can't be read`);
        continue;
      }
      const runs = history.runs;
      if (!runs?.time?.length) continue;
      const runDays = runs.time.map(dayOf);
      const days = timelineDays(runs);
      // The lifts that started and stopped, where the source lists them (experimental, from 21 Nov 2026).
      let lifts = [];
      const liftFile = join(dir, "history", country, `${id}.lifts.json`);
      if (existsSync(liftFile)) {
        try {
          lifts = liftEvents(liftDays(JSON.parse(readFileSync(liftFile, "utf8")), runs.time));
        } catch {
          console.warn(`changes: history/${country}/${id}.lifts.json can't be read`);
        }
      }
      const events = timelineEvents(days);
      resorts.push({ c: country, id, region: r.region ?? null, runs, runDays, days, events, lifts });
    }
  }
  const allDays = [...new Set(resorts.flatMap((r) => r.runDays))].sort();
  const first = allDays[0];

  /** @type {Map<string, any>} */
  const files = new Map(allDays.map((day) => [day, { events: [], regions: new Map(), runs: 1, updated: "" }]));
  const region = (/** @type {any} */ file, /** @type {any} */ r) => {
    const key = `${r.c}/${r.region ?? ""}`;
    if (!file.regions.has(key))
      file.regions.set(key, { c: r.c, region: r.region, tracked: 0, open: 0, lifts: 0, slopes: 0, km: 0 });
    return file.regions.get(key);
  };

  for (const r of resorts) {
    const byDay = new Map(r.days.map((d, i) => [d.day, i]));
    // The runs of each day: how many, and the latest.
    r.runDays.forEach((day, i) => {
      const file = files.get(day);
      if (!file.updated || Date.parse(r.runs.time[i]) > Date.parse(file.updated)) file.updated = r.runs.time[i];
    });
    for (const day of new Set(r.runDays)) {
      const count = r.runDays.filter((d) => d === day).length;
      const file = files.get(day);
      file.runs = Math.max(file.runs, count);
    }
    // The day's totals: a day without a run of the resort (its report left as it was, as the morning runs leave a
    // closed one) counts it as its last day with one, from its first day on, as json/stats.json does.
    let lastRunDay = null;
    for (const day of allDays) {
      if (r.runDays.includes(day)) lastRunDay = day;
      if (lastRunDay === null) continue;
      const totals = region(files.get(day), r);
      totals.tracked++;
      const d = r.days[byDay.get(lastRunDay) ?? -1];
      if (d?.status === "open") {
        totals.open++;
        totals.lifts += d.lifts_open ?? 0;
        totals.slopes += d.slopes_open ?? 0;
        totals.km += d.slopes_open_km ?? 0;
      }
    }

    // The events the day's morning runs alone gave (before noon), to mark those of the afternoon. Only for days with
    // an afternoon run and an event. Without a morning run (left as it was), the day before's runs: nothing yet.
    const morning = (/** @type {string} */ day) => {
      const lastMorning = r.runDays.findLastIndex((d, i) => d <= day && !(d === day && afternoon(r.runs.time[i])));
      const runs = Object.fromEntries(Object.entries(r.runs).map(([k, v]) => [k, v.slice(0, lastMorning + 1)]));
      return new Set(
        timelineEvents(timelineDays(runs))
          .filter((e) => e.day === day)
          .map((e) => e.what),
      );
    };
    /** @type {Map<string, Set<string>>} */
    const mornings = new Map();
    const pm = (/** @type {any} */ e) => {
      if (!r.runDays.some((d, i) => d === e.day && afternoon(r.runs.time[i]))) return false;
      if (!mornings.has(e.day)) mornings.set(e.day, morning(e.day));
      return !mornings.get(e.day)?.has(e.what);
    };

    const base = (/** @type {any} */ d) => ({
      c: r.c,
      id: r.id,
      lifts: pair(d.lifts_open, d.lifts_total),
      slopes: pair(d.slopes_open, d.slopes_total),
      km: d.slopes_open_km,
    });
    // New in the data: its first day, but for the data's own first day, when every resort was.
    const start = r.runDays[0];
    if (start !== first) {
      const d = r.days[byDay.get(start) ?? -1];
      files
        .get(start)
        .events.push({ ...(d ? base(d) : { c: r.c, id: r.id }), what: "new", open: d?.status === "open" });
    }
    for (const e of r.events) {
      if (e.what === "tracked") continue;
      const i = byDay.get(e.day) ?? -1;
      const d = r.days[i];
      const prev = r.days[i - 1];
      /** @type {Record<string, any>} */
      const entry = { ...base(d), what: e.what };
      if (pm(e)) entry.pm = true;
      if (e.what === "change") {
        entry.change = e.change;
        if (e.best?.lifts || e.best?.slopes) entry.best = e.best;
      } else if (e.what === "list") entry.list = e.list;
      else if (e.what === "snow") entry.cm = e.snow;
      else if (e.what === "reopen") {
        // The last open day before: closed since the day after it.
        entry.since = r.days
          .slice(0, i)
          .reverse()
          .find((x) => x.status === "open")?.day;
      } else if (e.what === "closed" || e.what === "closed_day") {
        entry.before = {
          lifts: pair(prev.lifts_open, prev.lifts_total),
          slopes: pair(prev.slopes_open, prev.slopes_total),
        };
        // The first day of the open days that ended.
        let j = i - 1;
        while (j > 0 && r.days[j - 1].status === "open") j--;
        entry.since = r.days[j].day;
      }
      files.get(e.day).events.push(entry);
    }

    // The day's lifts, one entry per resort and day: [name, type] each, with the afternoon's starts marked (a lift
    // first open in the afternoon's run). A stop is always in the morning's runs: open at any run is open.
    /** @type {Map<string, { started: any[], stopped: any[] }>} */
    const liftsByDay = new Map();
    for (const e of r.lifts) {
      if (!liftsByDay.has(e.day)) liftsByDay.set(e.day, { started: [], stopped: [] });
      const late = e.what === "started" && e.opened && afternoon(e.opened);
      liftsByDay.get(e.day)?.[e.what].push(late ? [e.lift.name, e.lift.type, 1] : [e.lift.name, e.lift.type]);
    }
    for (const [day, lifts] of liftsByDay) {
      const i = byDay.get(day);
      const d = i === undefined ? null : r.days[i];
      const entry = { ...(d ? base(d) : { c: r.c, id: r.id }), what: "lifts", ...lifts };
      if (lifts.started.length && lifts.started.every((l) => l[2])) entry.pm = true;
      files.get(day)?.events.push(entry);
    }
  }

  const out = new Map();
  allDays.forEach((day, i) => {
    const file = files.get(day);
    const before = files.get(allDays[i - 1]);
    const regions = [...file.regions.values()].map((totals) => {
      const prev = before?.regions.get(`${totals.c}/${totals.region ?? ""}`);
      const round = (/** @type {number} */ km) => Math.round(km * 10) / 10;
      return {
        ...totals,
        km: round(totals.km),
        prev: prev ? { open: prev.open, lifts: prev.lifts, slopes: prev.slopes, km: round(prev.km) } : null,
      };
    });
    out.set(day, {
      experimental: true,
      day,
      prev: allDays[i - 1] ?? null,
      next: allDays[i + 1] ?? null,
      updated: file.updated,
      runs: file.runs,
      regions,
      events: file.events,
    });
  });
  return { days: allDays, files: out };
}

// days.json: the days there are, the latest last.
const daysFile = (/** @type {string[]} */ days) => ({ experimental: true, days, latest: days.at(-1) ?? null });

// The schemas of a day's file and days.json, by the name each is published at, next to them.
const SCHEMAS = { "day.schema.json": "changes-day.schema.json", "days.schema.json": "changes-days.schema.json" };
const schemaText = (/** @type {string} */ name) =>
  readFileSync(join(root, "scripts", SCHEMAS[/** @type {keyof typeof SCHEMAS} */ (name)]), "utf8");
/** @type {Map<string, Validator>} */
const validators = new Map();
/**
 * The file, after checking it against its schema: throws, naming the file and what doesn't fit, when it doesn't.
 * @template T @param {T} file @param {keyof typeof SCHEMAS} schema @param {string} name
 */
export function checked(file, schema, name) {
  if (!validators.has(schema)) validators.set(schema, new Validator(JSON.parse(schemaText(schema)), "2020-12", false));
  const result = /** @type {Validator} */ (validators.get(schema)).validate(file);
  if (!result.valid) {
    // The deepest errors say what doesn't fit; the others repeat it for each schema around it.
    const errors = result.errors.slice(-3).map((e) => `${e.instanceLocation}: ${e.error}`);
    throw new Error(`${CHANGES_DIR}/${name} doesn't match ${schema}: ${errors.join("; ")}`);
  }
  return file;
}

/** @param {string} out the site, with history/ and json/ */
export function writeChanges(out) {
  const { days, files } = changes(out);
  const dir = join(out, CHANGES_DIR);
  mkdirSync(join(dir, "recent"), { recursive: true });
  for (const [day, file] of files) {
    writeFileSync(join(dir, `${day}.json`), `${JSON.stringify(checked(file, "day.schema.json", `${day}.json`))}\n`);
  }
  writeFileSync(
    join(dir, "days.json"),
    `${JSON.stringify(checked(daysFile(days), "days.schema.json", "days.json"))}\n`,
  );
  for (const name of Object.keys(SCHEMAS)) writeFileSync(join(dir, name), schemaText(name));
  const index = readJson(out, "json", "index.json");
  for (const [country, file] of recent(days, files)) {
    writeFileSync(join(dir, "recent", `${country}.json`), `${JSON.stringify(file)}\n`);
  }
  // The feeds, next to the day pages: /changes/at.xml.
  mkdirSync(join(out, "changes"), { recursive: true });
  for (const [country, xml] of feeds(days, files, index)) writeFileSync(join(out, "changes", `${country}.xml`), xml);
  return days;
}

/**
 * Each country's changes of its last RECENT_DAYS days, newest first, for its page and its ski areas' (changes.js):
 * experimental/changes/recent/<country>.json.
 * @param {string[]} days @param {Map<string, any>} files
 */
export function recent(days, files) {
  const last = days.slice(-RECENT_DAYS).reverse();
  /** @type {Map<string, any>} */
  const out = new Map();
  for (const day of last) {
    for (const e of files.get(day).events) {
      if (!out.has(e.c)) out.set(e.c, { experimental: true, country: e.c, days: last, events: [] });
      out.get(e.c).events.push({ day, ...e });
    }
  }
  return out;
}

const xmlText = (/** @type {string} */ text) =>
  String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
// The order a day's entries are listed in the feed: the bigger news first.
const FEED_ORDER = ["season", "reopen", "closed", "closed_day", "snow", "new", "change", "lifts", "list"];

/**
 * Each country's Atom feed, in English (changes/<country>.xml): an entry per day of its last FEED_DAYS with changes,
 * listing them; the afternoon's run updates the day's entry.
 * @param {string[]} days @param {Map<string, any>} files @param {{ resorts: any[] }} index
 */
export function feeds(days, files, index) {
  const { changeText } = timelineRules();
  const names = new Map(index.resorts.map((r) => [`${r.country}/${r.id}`, r.name]));
  const countryName = new Intl.DisplayNames(["en"], { type: "region" });
  const longDay = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  // Every country with resorts has its feed, the page links to it: without changes lately, with no entry.
  /** @type {Map<string, string[]>} */
  const entries = new Map(index.resorts.map((r) => [r.country, []]));
  /** @type {Map<string, string>} */
  const updated = new Map();
  const lastUpdate = days.length ? files.get(days.at(-1)).updated : new Date().toISOString();
  for (const day of days.slice(-FEED_DAYS).reverse()) {
    const file = files.get(day);
    /** @type {Map<string, any[]>} */
    const byCountry = new Map();
    for (const e of file.events) byCountry.set(e.c, [...(byCountry.get(e.c) ?? []), e]);
    for (const [c, events] of byCountry) {
      const country = countryName.of(c.toUpperCase()) ?? c;
      const date = longDay.format(new Date(`${day}T12:00:00Z`));
      events.sort((a, b) => FEED_ORDER.indexOf(a.what) - FEED_ORDER.indexOf(b.what));
      const items = events
        .map((e) => {
          const name = names.get(`${e.c}/${e.id}`) ?? e.id;
          return `<li><a href="${SITE}/resort/${e.c}/${e.id}">${xmlText(name)}</a>: ${xmlText(changeText(e, 10))}</li>`;
        })
        .join("");
      const opened = events.filter((e) => e.what === "season" || e.what === "reopen").length;
      const closed = events.filter((e) => e.what === "closed" || e.what === "closed_day").length;
      const summary = [
        opened && `${opened} opened`,
        closed && `${closed} closed`,
        `${events.length} change${events.length === 1 ? "" : "s"}`,
      ]
        .filter(Boolean)
        .join(", ");
      const link = `${SITE}/changes/${day}?country=${c}`;
      if (!updated.has(c)) updated.set(c, file.updated);
      entries.set(c, [
        ...(entries.get(c) ?? []),
        [
          "  <entry>",
          `    <title>${xmlText(`${country}, ${date}: ${summary}`)}</title>`,
          `    <id>tag:liftradar.eu,2026:changes/${c}/${day}</id>`,
          `    <link rel="alternate" type="text/html" href="${xmlText(link)}"/>`,
          `    <updated>${new Date(file.updated).toISOString()}</updated>`,
          `    <content type="html">${xmlText(`<ul>${items}</ul>`)}</content>`,
          "  </entry>",
        ].join("\n"),
      ]);
    }
  }
  /** @type {Map<string, string>} */
  const out = new Map();
  for (const [c, list] of entries) {
    const country = countryName.of(c.toUpperCase()) ?? c;
    out.set(
      c,
      [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<feed xmlns="http://www.w3.org/2005/Atom">',
        `  <title>${xmlText(`LiftRadar: ${country}, day by day`)}</title>`,
        `  <subtitle>${xmlText(`What changed at the ski resorts of ${country}: openings, closings, more lifts, fresh snow.`)}</subtitle>`,
        `  <id>tag:liftradar.eu,2026:changes/${c}</id>`,
        `  <link rel="self" type="application/atom+xml" href="${SITE}/changes/${c}.xml"/>`,
        `  <link rel="alternate" type="text/html" href="${SITE}/today?country=${c}"/>`,
        `  <updated>${new Date(updated.get(c) ?? lastUpdate).toISOString()}</updated>`,
        "  <author><name>LiftRadar</name></author>",
        ...list,
        "</feed>",
        "",
      ].join("\n"),
    );
  }
  return out;
}

// For the dev server: the days, worked out again when the data's index changes.
/** @type {{ dir: string, time: number, value: ReturnType<typeof changes> } | null} */
let cached = null;
/**
 * A country's feed (changes/at.xml) from the data in dir, or null.
 * @param {string} country @param {string} dir
 */
export function feedFile(country, dir) {
  changesFile("days.json", dir);
  const { days, files } = /** @type {NonNullable<typeof cached>} */ (cached).value;
  return feeds(days, files, readJson(dir, "json", "index.json")).get(country) ?? null;
}

/**
 * The file at a path under CHANGES_DIR (days.json, 2026-11-26.json, day.schema.json) from the data in dir, as JSON
 * text, or null; checked against its schema as the build does.
 * @param {string} name @param {string} dir
 */
export function changesFile(name, dir) {
  if (name in SCHEMAS) return schemaText(name);
  const time = statSync(join(dir, "json", "index.json")).mtimeMs;
  if (cached?.dir !== dir || cached.time !== time) cached = { dir, time, value: changes(dir) };
  const { days, files } = cached.value;
  if (name === "days.json") return JSON.stringify(checked(daysFile(days), "days.schema.json", name));
  const country = name.match(/^recent\/([a-z]{2})\.json$/)?.[1];
  if (country) {
    const file = recent(days, files).get(country);
    return file ? JSON.stringify(file) : null;
  }
  const file = files.get(name.replace(/\.json$/, ""));
  return file ? JSON.stringify(checked(file, "day.schema.json", name)) : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out || !existsSync(join(out, "history")) || !existsSync(join(out, "today.html"))) {
    console.error("Usage: changes.mjs <site directory with history/, json/ and the translated today.html>");
    process.exit(2);
  }
  const days = writeChanges(out);
  // Each day's page in each language, from the site's today.html (translated already): /changes/<day>, the latest
  // too (today.js sends nobody away: /today is the latest day's page, /changes/<latest> the same day at its own
  // address).
  const languages = [
    "en",
    ...readdirSync(out).filter((f) => /^[a-z]{2}$/.test(f) && existsSync(join(out, f, "today.html"))),
  ];
  // Each drawn by today.js as in a browser (prerender.mjs), for search engines and a page that shows at once; a page
  // that fails to draw goes out as it is, drawn in the browser.
  const read = reader(out);
  let failed = 0;
  for (const language of languages) {
    const folder = language === "en" ? out : join(out, language);
    const html = readFileSync(join(folder, "today.html"), "utf8");
    const draw = drawer(html, read);
    const prefix = language === "en" ? "" : `/${language}`;
    /** @param {string} page @param {string} path @param {string} day */
    const drawn = async (page, path, day) => {
      try {
        const result = await draw(path, day);
        return result ? builtPage(page, result) : page;
      } catch (error) {
        failed++;
        console.warn(`changes: ${path} not drawn: ${error instanceof Error ? error.message : error}`);
        return page;
      }
    };
    mkdirSync(join(folder, "changes"), { recursive: true });
    for (const day of days) {
      const page = await drawn(dayPage(html, language, day, languages), `${prefix}/changes/${day}`, day);
      writeFileSync(join(folder, "changes", `${day}.html`), page);
    }
    const latest = days.at(-1);
    if (latest) writeFileSync(join(folder, "today.html"), await drawn(html, `${prefix}/today`, latest));
  }
  // Many failing is a bug in today.js: stop, as the other pages do (prerender.mjs).
  checkFailed("day", failed, days.length * languages.length);
  console.log(`Changes: ${days.length} days, ${days[0]} to ${days.at(-1)}, pages in ${languages.length} languages`);
}

// Hoisted, as the command above runs before the rest of the file is read.
/** @param {string} text */
function htmlText(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// A page with what today.js drew (its prerender()): the inside of <main>, marked data-built, its title and description.
/** @param {string} page @param {{ html: string, title: string, description: string }} drawn */
export function builtPage(page, { html, title, description }) {
  return page
    .replace(/<main([^>]*)>[\s\S]*<\/main>/, (_, attributes) => `<main${attributes} data-built>${html}</main>`)
    .replace(/<title[^>]*>[^<]*<\/title>/, `<title>${htmlText(title)}</title>`)
    .replace(/(<meta property="og:title" content=")[^"]*"/, `$1${htmlText(title)}"`)
    .replace(
      /(<meta (?:name="description"|property="og:description") content=")[^"]*"/g,
      `$1${htmlText(description)}"`,
    );
}

// A day's page in a language, from today.html (translated): the same page at /changes/<day> (/pl/changes/<day>), with
// its own canonical address and alternates, a <base> (its relative links as from the language's folder), and the
// language menu going to the day in each language. today.js reads the day from the address.
/** @param {string} html @param {string} language @param {string} day @param {string[]} languages all, "en" first */
export function dayPage(html, language, day, languages) {
  const prefix = (/** @type {string} */ l) => (l === "en" ? "" : `/${l}`);
  const url = (/** @type {string} */ l) => `https://liftradar.eu${prefix(l)}/changes/${day}`;
  let page = html
    .replace(/<link rel="alternate" hreflang="[^"]+" href="[^"]*">\n/g, "")
    .replace(/(<link rel="canonical" href=")[^"]*"/, `$1${url(language)}"`)
    .replace(/(<meta property="og:url" content=")[^"]*"/, `$1${url(language)}"`)
    .replace(
      '<script src="/assets/lang.js">',
      [
        `<base href="${prefix(language)}/">`,
        ...languages.map((l) => `<link rel="alternate" hreflang="${l}" href="${url(l)}">`),
        `<link rel="alternate" hreflang="x-default" href="${url("en")}">`,
        '<script src="/assets/lang.js">',
      ].join("\n"),
    );
  for (const l of languages) {
    page = page.replace(
      new RegExp(`href="${prefix(l)}/today(?:\\.html)?"( hreflang="${l}")`),
      `href="${prefix(l)}/changes/${day}"$1`,
    );
  }
  return page;
}

// A day page's address (/changes/2026-11-26, /pl/changes/2026-11-26.html) as [language, day], or null.
/** @param {string} path */
export function dayPageAddress(path) {
  const match = path.match(/^\/(?:([a-z]{2})\/)?changes\/(\d{4}-\d\d-\d\d)(?:\.html)?$/);
  return match ? [match[1] ?? "en", match[2]] : null;
}
