// The MCP server's tools (worker/mcp.js) on a few made-up resorts, as an MCP client calls them: npm run check
// runs it (node --test). The Worker reads the data through env.ASSETS; here that serves FILES below.

import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "./mcp.js";

const DAY = 864e5;
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();

const resort = (country, id, name, region, status, lat, lon, snow, lifts) => ({
  country,
  id,
  name,
  region,
  status,
  location: { lat, lon },
  checked_at: iso(now),
  snow: { mountain_cm: snow, valley_cm: null, fresh_cm: null },
  lifts: { open: lifts, total: 20 },
  slopes: { open: lifts, total: 30, open_km: lifts * 2, total_km: 60 },
  avalanche: null,
});

const FILES = {
  "/json/index.json": {
    generated_at: iso(now),
    resorts: [
      resort("at", "soelden", "Sölden", "Tirol", "open", 46.97, 11.0, 120, 12),
      {
        ...resort("at", "hintertux", "Hintertuxer Gletscher", "Tirol", "open", 47.06, 11.66, 65, 16),
        ski_region: "zillertal",
      },
      {
        ...resort("pl", "kotelnica", "Kotelnica Białczańska", "Małopolska", "closed", 49.4, 20.1, null, 0),
        aliases: ["Białka Tatrzańska"],
      },
      { ...resort("fr", "tignes", "Tignes", null, "no_report", 45.47, 6.9, null, null), linked_area: "espace-killy" },
    ],
  },
  "/json/groups.json": {
    groups: {
      "espace-killy": { name: "Espace Killy", kind: "linked", website: null, members: ["fr/tignes", "fr/val-d-isere"] },
      zillertal: {
        name: "Ski Zillertal 3000",
        kind: "region",
        website: null,
        members: ["at/hintertux", "at/mayrhofen"],
      },
    },
  },
  "/json/at/soelden.json": { id: "soelden", country: "at", name: "Sölden" },
  "/json/at/hintertux.json": { id: "hintertux", country: "at", name: "Hintertuxer Gletscher" },
  "/json/at/soelden.details.json": {
    id: "soelden",
    country: "at",
    fetched_at: iso(now),
    updated_at: null,
    source: "https://example.com/soelden",
    lifts: [
      {
        id: "l1",
        ref: null,
        name: "Gaislachkoglbahn",
        type: "gondola",
        status: "open",
        length_m: 4000,
        capacity_per_hour: 3600,
        bottom_m: 1360,
        top_m: 3040,
      },
      {
        id: "l2",
        ref: null,
        name: "Rettenbach",
        type: "chairlift",
        status: "closed",
        length_m: null,
        capacity_per_hour: null,
        bottom_m: null,
        top_m: null,
      },
    ],
    slopes: [
      {
        id: "s1",
        ref: "1",
        name: "Gaislachkogl",
        difficulty: "intermediate",
        colour: "blue",
        status: "open",
        length_m: null,
      },
      { id: "s2", ref: "2", name: "Rettenbach", difficulty: "difficult", status: "closed", length_m: null },
    ],
  },
  "/history/at/soelden.json": {
    name: "Sölden",
    runs: {
      time: [iso(now - 10 * DAY), iso(now - 2 * DAY), iso(now)],
      status: ["closed", "open", "open"],
      lifts_open: [0, 8, 12],
      lifts_total: [20, 20, 20],
      slopes_open: [0, 8, 12],
      slopes_total: [30, 30, 30],
      slopes_open_km: [0, 16, 24],
      mountain_cm: [null, 100, 120],
      valley_cm: [null, null, null],
      fresh_cm: [null, null, null],
    },
  },
  "/history/at/soelden.lifts.json": {
    id: "soelden",
    country: "at",
    lifts: [
      {
        id: "l1",
        ref: null,
        name: "Gaislachkoglbahn",
        type: "gondola",
        first_seen: iso(now - 10 * DAY),
        last_seen: null,
      },
    ],
    changes: { time: [iso(now - 10 * DAY), iso(now - 2 * DAY)], lift: ["l1", "l1"], status: ["closed", "open"] },
  },
  "/experimental/changes/days.json": { experimental: true, days: ["2026-11-19", "2026-11-20"], latest: "2026-11-20" },
  "/experimental/changes/2026-11-20.json": {
    experimental: true,
    day: "2026-11-20",
    prev: "2026-11-19",
    next: null,
    updated: "2026-11-20T13:40:00+01:00",
    runs: 2,
    regions: [
      {
        c: "at",
        region: "Tirol",
        tracked: 2,
        open: 2,
        lifts: 28,
        slopes: 28,
        km: 56,
        prev: { open: 2, lifts: 20, slopes: 20, km: 40 },
      },
      { c: "pl", region: "Małopolska", tracked: 1, open: 0, lifts: 0, slopes: 0, km: 0, prev: null },
    ],
    events: [
      {
        c: "at",
        id: "soelden",
        what: "change",
        lifts: [12, 20],
        slopes: [12, 30],
        km: 24,
        change: { lifts: 4, slopes: 4 },
      },
      { c: "at", id: "hintertux", what: "snow", lifts: [16, 20], slopes: [16, 30], km: 32, cm: 25, pm: true },
      {
        c: "at",
        id: "soelden",
        what: "lifts",
        lifts: [12, 20],
        slopes: [12, 30],
        km: 24,
        started: [["Gaislachkoglbahn", "gondola", 1]],
        stopped: [],
      },
      { c: "pl", id: "kotelnica", what: "closed", lifts: [0, 20], slopes: [0, 30], km: 0 },
    ],
  },
  "/json/stats.json": {
    generated_at: iso(now),
    days: ["2026-11-18", "2026-11-19", "2026-11-20"],
    regions: [
      {
        country: "at",
        region: "Tirol",
        tracked: [2, 2, 2],
        open: [1, 2, 2],
        lifts_open: [8, 20, 28],
        slopes_open: [8, 20, 28],
        slopes_open_km: [16, 40, 56],
      },
      {
        country: "pl",
        region: "Małopolska",
        tracked: [1, 1, 1],
        open: [0, 0, 0],
        lifts_open: [0, 0, 0],
        slopes_open: [0, 0, 0],
        slopes_open_km: [0, 0, 0],
      },
    ],
  },
};

const env = {
  ASSETS: {
    /** @param {Request | URL} url */
    fetch: async (url) => {
      const path = new URL(url instanceof Request ? url.url : url).pathname;
      return path in FILES ? Response.json(FILES[path]) : new Response("Not found", { status: 404 });
    },
  },
};

/** A tool's result, as a client gets it: its text parsed, and whether it's an error. */
async function call(name, args = {}) {
  const response = await worker.fetch(
    new Request("https://liftradar.eu/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
    env,
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
  const { result } = await response.json();
  const text = result.content[0].text;
  return { error: Boolean(result.isError), text, data: result.isError ? null : JSON.parse(text) };
}
const ids = ({ data }) => data.resorts.map((r) => r.id);

test("search_resorts: names without case or accents, and regions", async () => {
  assert.deepEqual(ids(await call("search_resorts", { name: "SOLDEN" })), ["soelden"]);
  assert.deepEqual(ids(await call("search_resorts", { name: "bialczanska" })), ["kotelnica"]);
  assert.deepEqual(ids(await call("search_resorts", { name: "tirol", sort: "name" })), ["hintertux", "soelden"]);
  assert.equal((await call("search_resorts", { name: "nowhere" })).data.matches, 0);
});

test("search_resorts: by another name it goes by (aliases), which it says", async () => {
  const { data } = await call("search_resorts", { name: "bialka" });
  assert.deepEqual(
    data.resorts.map((r) => [r.id, r.matched_alias]),
    [["kotelnica", "Białka Tatrzańska"]],
  );
  const byName = await call("search_resorts", { name: "kotelnica" });
  assert.equal(byName.data.resorts[0].matched_alias, undefined);
});

test("search_resorts: by the name of its linked ski area or ski region (json/groups.json)", async () => {
  assert.deepEqual(ids(await call("search_resorts", { name: "espace killy" })), ["tignes"]);
  assert.deepEqual(ids(await call("search_resorts", { name: "zillertal 3000" })), ["hintertux"]);
});

test("search_resorts: filters, the default order by snow (unknown last), and limit", async () => {
  const all = await call("search_resorts");
  assert.equal(all.data.matches, 4);
  assert.deepEqual(ids(all).slice(0, 2), ["soelden", "hintertux"]);
  assert.deepEqual(ids(await call("search_resorts", { status: "open", min_lifts_open: 13 })), ["hintertux"]);
  assert.deepEqual(ids(await call("search_resorts", { country: "pl" })), ["kotelnica"]);
  const one = await call("search_resorts", { limit: 1 });
  assert.equal(one.data.matches, 4);
  assert.equal(one.data.shown, 1);
});

test("search_resorts: near a point, closest first, within the radius", async () => {
  // Innsbruck: Hintertux about 30 km, Sölden about 45 km, Tignes and Kotelnica far.
  const { data } = await call("search_resorts", { near: { lat: 47.27, lon: 11.39, radius_km: 80 } });
  assert.deepEqual(
    data.resorts.map((r) => r.id),
    ["hintertux", "soelden"],
  );
  assert.ok(data.resorts[0].distance_km < data.resorts[1].distance_km);
  assert.ok(data.resorts.every((r) => r.distance_km <= 80));
});

test("get_resort: the report with its page, or an error naming the way to find one", async () => {
  const found = await call("get_resort", { country: "at", id: "soelden" });
  assert.equal(found.data.name, "Sölden");
  assert.equal(found.data.page, "https://liftradar.eu/resort/at/soelden");
  const missing = await call("get_resort", { country: "at", id: "nowhere" });
  assert.ok(missing.error);
  assert.match(missing.text, /search_resorts/);
});

test("get_resort_lifts: every lift and slope, by status; an error without a list or a resort", async () => {
  const all = await call("get_resort_lifts", { country: "at", id: "soelden" });
  assert.deepEqual(
    all.data.lifts.map((l) => [l.name, l.type, l.status]),
    [
      ["Gaislachkoglbahn", "gondola", "open"],
      ["Rettenbach", "chairlift", "closed"],
    ],
  );
  assert.deepEqual(
    [all.data.slopes[0].difficulty, all.data.slopes[0].colour, all.data.slopes[1].colour],
    ["intermediate", "blue", null],
  );
  assert.equal(all.data.lifts[0].id, undefined);
  const open = await call("get_resort_lifts", { country: "at", id: "soelden", status: "open" });
  assert.deepEqual([open.data.lifts.length, open.data.slopes.length], [1, 1]);
  const noList = await call("get_resort_lifts", { country: "at", id: "hintertux" });
  assert.ok(noList.error);
  assert.match(noList.text, /get_resort/);
  const missing = await call("get_resort_lifts", { country: "at", id: "nowhere" });
  assert.match(missing.text, /search_resorts/);
});

test("get_resort_history: only the runs of the last days", async () => {
  const { data } = await call("get_resort_history", { country: "at", id: "soelden", days: 3 });
  assert.deepEqual(
    data.runs.map((run) => run.lifts_open),
    [8, 12],
  );
  assert.ok((await call("get_resort_history", { country: "at", id: "nowhere" })).error);
});

test("get_resort_history: each lift's changes in those days, where there's a lift history", async () => {
  const { data } = await call("get_resort_history", { country: "at", id: "soelden", days: 3 });
  assert.deepEqual(
    data.lift_changes.map((c) => [c.lift, c.type, c.status]),
    [["Gaislachkoglbahn", "gondola", "open"]],
  );
  const none = await call("get_resort_history", { country: "at", id: "soelden", days: 30 });
  assert.equal(none.data.lift_changes.length, 2);
});

test("get_changes: the latest day, by country, region and kind, with names and pages", async () => {
  const all = await call("get_changes");
  assert.equal(all.data.day, "2026-11-20");
  assert.equal(all.data.events.length, 4);
  const tirol = await call("get_changes", { region: "TIROL", what: ["snow", "lifts"] });
  assert.deepEqual(
    tirol.data.events.map((e) => [e.id, e.what, e.name]),
    [
      ["hintertux", "snow", "Hintertuxer Gletscher"],
      ["soelden", "lifts", "Sölden"],
    ],
  );
  assert.equal(tirol.data.events[0].afternoon, true);
  assert.deepEqual(tirol.data.events[1].started, [{ name: "Gaislachkoglbahn", type: "gondola", afternoon: true }]);
  assert.deepEqual(
    tirol.data.regions.map((r) => r.region),
    ["Tirol"],
  );
  const pl = await call("get_changes", { country: "pl", day: "2026-11-20" });
  assert.deepEqual(
    pl.data.events.map((e) => e.what),
    ["closed"],
  );
  const missing = await call("get_changes", { day: "2026-10-01" });
  assert.ok(missing.error);
  assert.match(missing.text, /2026-11-19 to 2026-11-20/);
});

test("get_stats: the last days, by country and region (any case)", async () => {
  const { data } = await call("get_stats", { region: "TIROL", days: 2 });
  assert.deepEqual(data.days, ["2026-11-19", "2026-11-20"]);
  assert.deepEqual(
    data.regions.map((r) => [r.region, r.lifts_open]),
    [["Tirol", [20, 28]]],
  );
  assert.deepEqual(
    (await call("get_stats", { country: "pl" })).data.regions.map((r) => r.region),
    ["Małopolska"],
  );
});

test("bad input is refused, not read", async () => {
  assert.ok((await call("get_resort", { country: "../json", id: "index" })).error);
});

test("a browser opening /mcp gets the docs; other addresses are the files", async () => {
  const page = await worker.fetch(new Request("https://liftradar.eu/mcp", { headers: { Accept: "text/html" } }), env);
  assert.equal(page.status, 302);
  assert.equal(page.headers.get("Location"), "https://liftradar.eu/api#mcp");
  const file = await worker.fetch(new Request("https://liftradar.eu/json/index.json"), env);
  assert.equal((await file.json()).resorts.length, 4);
});
