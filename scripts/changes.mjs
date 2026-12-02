#!/usr/bin/env node
// The day's news for the Today page (today.html, DEVELOPMENT.md "Today page"): for each day of the season, what changed
// in every resort against the day before, from the resorts' history files, with the rules of the resort page's change
// history (assets/resort-timeline.js, run here in Node), so that both say the same. Experimental: only the page reads
// these files, and they may change; they aren't in api.html.
//
//   node scripts/changes.mjs <site directory>     writes <dir>/experimental/changes/<day>.json and days.json, from
//                                                 <dir>/history/ and <dir>/json/index.json, and each day's page,
//                                                 <dir>/changes/<day>.html in each language, from the translated
//                                                 today.html (the build, build.mjs, after translate.mjs)
//
// The dev server (serve.mjs) makes the same files as they're asked for, with changesFile and dayPage.
//
// A day is Vienna's calendar day, each resort's run with the most open (as in the change history): the 08:40 run writes
// the day and the 13:40 one writes it again, so a day's entries can change in the afternoon. An entry the morning's
// run didn't have yet has `pm`. Where a resort has its lift history (history/<c>/<id>.lifts.json), an entry with
// `what: "lifts"` lists the lifts that started and stopped that day.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const CHANGES_DIR = "experimental/changes";

/**
 * The rules of the change history, from resort-timeline.js: its words aren't used here, so t() gives the English.
 * @returns {{ timelineDays: (runs: any) => any[], timelineEvents: (days: any[]) => any[], VIENNA_DAY: Intl.DateTimeFormat,
 *   liftDays: (history: any, runTimes: string[]) => any[], liftEvents: (lifts: any[]) => any[] }}
 */
function timelineRules() {
  const source = readFileSync(join(root, "web", "assets", "resort-timeline.js"), "utf8");
  const context = { t: (/** @type {string} */ text) => text, LANG: "en", LIFT_ICONS: { gondola: "" } };
  return runInNewContext(`${source}; ({ timelineDays, timelineEvents, VIENNA_DAY, liftDays, liftEvents })`, context);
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
      const totals = region(file, r);
      totals.tracked++;
      const d = r.days[byDay.get(day) ?? -1];
      if (d?.status === "open") {
        totals.open++;
        totals.lifts += d.lifts_open ?? 0;
        totals.slopes += d.slopes_open ?? 0;
        totals.km += d.slopes_open_km ?? 0;
      }
    }

    // The events the day's first run alone gave, to mark those of the afternoon. Only for days with two runs and
    // an event.
    const morning = (/** @type {string} */ day) => {
      const firstRun = r.runDays.indexOf(day);
      const runs = Object.fromEntries(Object.entries(r.runs).map(([k, v]) => [k, v.slice(0, firstRun + 1)]));
      return new Set(
        timelineEvents(timelineDays(runs))
          .filter((e) => e.day === day)
          .map((e) => e.what),
      );
    };
    /** @type {Map<string, Set<string>>} */
    const mornings = new Map();
    const pm = (/** @type {any} */ e) => {
      if (r.runDays.filter((d) => d === e.day).length < 2) return false;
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
    // that wasn't open at the day's first run). A stop is always in the morning's run: open at any run is open.
    /** @type {Map<string, { started: any[], stopped: any[] }>} */
    const liftsByDay = new Map();
    for (const e of r.lifts) {
      if (!liftsByDay.has(e.day)) liftsByDay.set(e.day, { started: [], stopped: [] });
      const firstRun = r.runs.time[r.runDays.indexOf(e.day)];
      const late = e.what === "started" && e.opened && Date.parse(e.opened) > Date.parse(firstRun);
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

/** @param {string} out the site, with history/ and json/ */
export function writeChanges(out) {
  const { days, files } = changes(out);
  const dir = join(out, CHANGES_DIR);
  mkdirSync(dir, { recursive: true });
  for (const [day, file] of files) writeFileSync(join(dir, `${day}.json`), `${JSON.stringify(file)}\n`);
  writeFileSync(join(dir, "days.json"), `${JSON.stringify(daysFile(days))}\n`);
  return days;
}

// For the dev server: the days, worked out again when the data's index changes.
/** @type {{ dir: string, time: number, value: ReturnType<typeof changes> } | null} */
let cached = null;
/**
 * The file at a path under CHANGES_DIR (days.json, 2026-11-26.json) from the data in dir, as JSON text, or null.
 * @param {string} name @param {string} dir
 */
export function changesFile(name, dir) {
  const time = statSync(join(dir, "json", "index.json")).mtimeMs;
  if (cached?.dir !== dir || cached.time !== time) cached = { dir, time, value: changes(dir) };
  const { days, files } = cached.value;
  if (name === "days.json") return JSON.stringify(daysFile(days));
  const file = files.get(name.replace(/\.json$/, ""));
  return file ? JSON.stringify(file) : null;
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
  for (const language of languages) {
    const folder = language === "en" ? out : join(out, language);
    const html = readFileSync(join(folder, "today.html"), "utf8");
    mkdirSync(join(folder, "changes"), { recursive: true });
    for (const day of days)
      writeFileSync(join(folder, "changes", `${day}.html`), dayPage(html, language, day, languages));
  }
  console.log(`Changes: ${days.length} days, ${days[0]} to ${days.at(-1)}, pages in ${languages.length} languages`);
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
