// The Today page's files (changes.mjs) from a few made-up resorts: they match their schemas (changes-day.schema.json,
// changes-days.schema.json), which go out next to them, with every kind of entry; and a file that doesn't match
// stops the build. npm run check runs it (node --test).

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CHANGES_DIR, changes, checked, writeChanges } from "./changes.mjs";

// One run a day at 08:40 in Vienna, from 18 November 2026.
const TIMES = ["2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21"].map((day) => `${day}T07:40:00Z`);

/** Runs of a resort, a value per day: [status, lifts open, lifts total, fresh cm] each. */
const runs = (/** @type {[string, number, number, number][]} */ days, offset = 0) => ({
  time: TIMES.slice(offset, offset + days.length),
  status: days.map((d) => d[0]),
  lifts_open: days.map((d) => d[1]),
  lifts_total: days.map((d) => d[2]),
  slopes_open: days.map((d) => d[1] * 2),
  slopes_total: days.map((d) => d[2] * 2),
  slopes_open_km: days.map((d) => d[1] * 3.5),
  mountain_cm: days.map(() => null),
  valley_cm: days.map(() => null),
  fresh_cm: days.map((d) => d[3]),
});

const FILES = {
  "json/index.json": {
    resorts: [
      { country: "at", id: "soelden", region: "Tirol" },
      { country: "at", id: "hintertux", region: "Tirol" },
      { country: "pl", id: "kotelnica", region: null },
      { country: "fr", id: "tignes", region: null },
    ],
  },
  // Opens for the season, opens more with fresh snow, closes.
  "history/at/soelden.json": {
    runs: runs([
      ["closed", 0, 10, 0],
      ["open", 5, 10, 0],
      ["open", 8, 10, 25],
      ["closed", 0, 10, 0],
    ]),
  },
  // Open, closed for a day, open again with a longer lift list, and its lifts one by one.
  "history/pl/kotelnica.json": {
    runs: runs([
      ["open", 3, 5, 0],
      ["closed", 0, 5, 0],
      ["open", 4, 6, 0],
      ["open", 2, 6, 0],
    ]),
  },
  "history/pl/kotelnica.lifts.json": {
    id: "kotelnica",
    country: "pl",
    lifts: [{ id: "l1", ref: null, name: "Kotelnica", type: "chairlift", first_seen: TIMES[0], last_seen: null }],
    changes: { time: [TIMES[0], TIMES[1], TIMES[2]], lift: ["l1", "l1", "l1"], status: ["open", "closed", "open"] },
  },
  // Open, then closed for good: open again after more than a day.
  "history/fr/tignes.json": {
    runs: runs([
      ["open", 10, 20, 0],
      ["closed", 0, 20, 0],
      ["closed", 0, 20, 0],
      ["open", 12, 20, 0],
    ]),
  },
  // New in the data on the third day.
  "history/at/hintertux.json": {
    runs: runs(
      [
        ["open", 16, 20, 0],
        ["open", 16, 20, 0],
      ],
      2,
    ),
  },
};

test("the day files and days.json match their schemas, which go out next to them", () => {
  const dir = mkdtempSync(join(tmpdir(), "changes-"));
  try {
    for (const [path, value] of Object.entries(FILES)) {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(join(dir, path), JSON.stringify(value));
    }
    const days = writeChanges(dir);
    assert.deepEqual(days, ["2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21"]);
    const read = (/** @type {string} */ name) => JSON.parse(readFileSync(join(dir, CHANGES_DIR, name), "utf8"));
    const kinds = new Set(days.flatMap((day) => read(`${day}.json`).events.map((/** @type {any} */ e) => e.what)));
    assert.deepEqual([...kinds].sort(), [
      "change",
      "closed",
      "closed_day",
      "lifts",
      "list",
      "new",
      "reopen",
      "season",
      "snow",
    ]);
    assert.equal(read("days.json").latest, "2026-11-21");
    assert.equal(read("day.schema.json").$id, "https://liftradar.eu/experimental/changes/day.schema.json");
    assert.equal(read("days.schema.json").$id, "https://liftradar.eu/experimental/changes/days.schema.json");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a resort without a run that day counts in the day's totals as its run before", () => {
  // The 08:20 run leaves a closed resort's report as it was: no run in its history. It still counts that day, so the
  // morning's totals aren't short of the closed resorts until the afternoon.
  const dir = mkdtempSync(join(tmpdir(), "changes-"));
  const files = {
    "json/index.json": {
      resorts: [
        { country: "at", id: "soelden", region: "Tirol" },
        { country: "at", id: "pitztal", region: "Tirol" },
      ],
    },
    "history/at/soelden.json": {
      runs: runs([
        ["open", 5, 10, 0],
        ["open", 6, 10, 0],
      ]),
    },
    "history/at/pitztal.json": { runs: runs([["closed", 0, 10, 0]]) },
  };
  try {
    for (const [path, value] of Object.entries(files)) {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(join(dir, path), JSON.stringify(value));
    }
    const day = changes(dir).files.get("2026-11-19");
    assert.deepEqual(
      day.regions.map((/** @type {any} */ r) => [r.tracked, r.open, r.prev.open]),
      [[2, 1, 1]],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a file that doesn't match its schema stops the build, saying where", () => {
  const day = { experimental: true, day: "2026-11-20", prev: null, next: null, updated: TIMES[2], runs: 1 };
  const event = { c: "at", id: "soelden", what: "snow", cm: 25 };
  assert.doesNotThrow(() => checked({ ...day, regions: [], events: [event] }, "day.schema.json", "2026-11-20.json"));
  assert.throws(
    () => checked({ ...day, regions: [], events: [{ ...event, cm: "25" }] }, "day.schema.json", "2026-11-20.json"),
    /experimental\/changes\/2026-11-20\.json doesn't match day\.schema\.json: .*\/events\/0\/cm/,
  );
});
