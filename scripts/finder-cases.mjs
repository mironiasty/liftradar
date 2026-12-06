// The resort finder's test cases (DEVELOPMENT.md "Resort finder"): what web/assets/finder-core.js must rank, and how,
// for a few trips on a fixed day's data, so that the site and the apps, which run the same file, give the same
// results, and a change to the rules shows in the expected results' diff.
//
//   scripts/finder-cases/data.json      the data: 26 resorts of a day (index, groups, the ski tiles' elevations,
//                                       their forecasts cut to what the core reads, their season), from a data folder
//   scripts/finder-cases/cases.json     the trips: today's date (Vienna's), the visitor's answers, how many are shown
//   scripts/finder-cases/expected.json  the results: each case's ranking, scores rounded to 10 decimals, and whys
//
// node scripts/finder-cases.mjs                     writes expected.json from the other two (after a change to the
//                                                   rules: check its diff is what the change meant)
// node scripts/finder-cases.mjs --from <data dir>   writes data.json first, from a folder with json/ and ski/v1/ (a
//                                                   data branch's checkout with the ski tiles' elevations.json)
// scripts/finder-core.test.mjs (npm run check) checks expected.json; the apps' tests check it with their engines.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const CASES_DIR = join(root, "scripts", "finder-cases");

// The resorts: big and small, high and low, open and closed, linked areas (Les 3 Vallées, Matterhorn Ski Paradise),
// in six countries.
const RESORTS = [
  "at/axamer-lizum",
  "at/galtuer",
  "at/grossglockner-resort-kals-matrei",
  "at/hintertux",
  "at/hochkoenig",
  "at/ischgl-silvretta-arena",
  "at/joechelspitze-lechtal",
  "at/kappl",
  "at/katschberg-aineck",
  "at/kitzsteinhorn",
  "at/muttereralm",
  "at/obertauern",
  "at/serfaus-fiss-ladis",
  "at/ski-arlberg",
  "ch/zermatt",
  "cz/spindleruv-mlyn",
  "fr/courchevel",
  "fr/les-menuires",
  "fr/meribel",
  "fr/val-thorens",
  "it/breuil-cervinia",
  "it/livigno",
  "pl/kotelnica-bialczanska",
  "pl/szczyrk-mountain-resort",
  "pl/zieleniec",
  "sk/jasna",
];
// Made up, as the data has no season yet: one opening after the first weekend (left out of it), one half way through
// it (a day trip goes on its open days), one with its end.
const SEASONS = {
  "at/obertauern": { opens: { date: "2026-12-19" } },
  "at/kappl": { opens: { date: "2026-12-13" } },
  "it/livigno": { closes: { date: "2027-05-01" } },
};
// What the core reads of a forecast's day.
const DAY_FIELDS = ["date", "temperature_max_c", "snowfall_cm", "precipitation_mm", "wind_gusts_max_kmh", "sunshine_h"];

const readJson = (/** @type {string} */ path) => JSON.parse(readFileSync(path, "utf8"));

/** The data of RESORTS from a data folder. @param {string} dir */
function dataFrom(dir) {
  const index = readJson(join(dir, "json", "index.json"));
  const { groups } = readJson(join(dir, "json", "groups.json"));
  const elevations = readJson(join(dir, "ski", "v1", "elevations.json")).resorts;
  const keyOf = (/** @type {any} */ r) => `${r.country}/${r.id}`;
  const resorts = index.resorts.filter((/** @type {any} */ r) => RESORTS.includes(keyOf(r)));
  const missing = RESORTS.filter((key) => !resorts.some((/** @type {any} */ r) => keyOf(r) === key));
  if (missing.length) throw new Error(`not in ${dir}: ${missing.join(", ")}`);
  /** @type {Record<string, any>} */
  const weathers = {};
  /** @type {Record<string, any>} */
  const files = {};
  for (const key of RESORTS) {
    const weather = join(dir, "json", `${key}.weather.json`);
    weathers[key] = existsSync(weather)
      ? {
          points: readJson(weather).points.map((/** @type {any} */ p) => ({
            name: p.name,
            elevation_m: p.elevation_m,
            days: p.days.map((/** @type {any} */ d) => Object.fromEntries(DAY_FIELDS.map((f) => [f, d[f] ?? null]))),
          })),
        }
      : null;
    const file = readJson(join(dir, "json", `${key}.json`));
    files[key] = { season: SEASONS[/** @type {keyof typeof SEASONS} */ (key)] ?? file.season ?? null };
  }
  return {
    index: { generated_at: index.generated_at, resorts },
    groups: Object.fromEntries(
      Object.entries(groups).filter(([, g]) => g.members.some((/** @type {string} */ m) => RESORTS.includes(m))),
    ),
    elevations: Object.fromEntries(RESORTS.filter((key) => elevations[key]).map((key) => [key, elevations[key]])),
    weathers,
    files,
  };
}

/** finder-core.js run as the apps run it: the file alone, in an empty context, giving FinderCore. */
export function loadCore() {
  const code = readFileSync(join(root, "web", "assets", "finder-core.js"), "utf8");
  return vm.runInNewContext(`${code}\nFinderCore;`, {});
}

export const readCases = () => ({
  data: readJson(join(CASES_DIR, "data.json")),
  cases: readJson(join(CASES_DIR, "cases.json")),
});

const round = (/** @type {number | null} */ n) => (n === null ? null : Math.round(n * 1e10) / 1e10);

// A case run as the page runs it (finder.js, update()): the first ranking, the files toCheck() names, the ranking
// again. The apps do the same.
/** @param {any} core @param {any} data @param {any} c */
export function runCase(core, data, c) {
  const pool = core.candidates(data.index, data.elevations, data.groups);
  const trip = core.tripOf(c.answers, c.today);
  const list = core.shortlist(pool, trip);
  const { check, forecast } = core.toCheck(list, trip, c.shown);
  /** @type {Record<string, any>} */
  const weathers = {};
  /** @type {Record<string, any>} */
  const files = {};
  for (const x of check) {
    weathers[x.c.key] = forecast ? (data.weathers[x.c.key] ?? null) : null;
    files[x.c.key] = data.files[x.c.key] ?? null;
  }
  const again = core.rankAgain(list, trip, check, weathers, files);
  // As JSON, as the apps compare them (and the core's objects are of its own context).
  return JSON.parse(
    JSON.stringify({
      name: c.name,
      trip: { from: trip.from, days: trip.days },
      closed: again.closed,
      results: again.list.map((/** @type {any} */ x) => ({
        key: x.c.key,
        score: round(x.score),
        unknown: x.unknown,
        days: x.weather ? [x.weather.start, x.weather.end] : null,
        parts: Object.fromEntries(
          Object.entries(x.parts).map(([name, part]) => [name, { score: round(part.score), why: part.why ?? [] }]),
        ),
      })),
    }),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const from = process.argv.indexOf("--from");
  if (from > 0) {
    writeFileSync(join(CASES_DIR, "data.json"), `${JSON.stringify(dataFrom(process.argv[from + 1]))}\n`);
    console.log("wrote scripts/finder-cases/data.json");
  }
  const { data, cases } = readCases();
  const core = loadCore();
  const expected = cases.map((/** @type {any} */ c) => runCase(core, data, c));
  writeFileSync(join(CASES_DIR, "expected.json"), `${JSON.stringify(expected, null, 1)}\n`);
  console.log(`wrote scripts/finder-cases/expected.json: ${expected.length} cases`);
}
