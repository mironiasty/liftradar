// The webhooks (worker/webhooks.js) on a made-up day: what each subscriber is sent, once, and again when it fails or
// an event changes. npm run check runs it (node --test). The receivers' POSTs go to a stub of fetch.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import worker from "./mcp.js";
import { PER_HOST, PER_IP_HOUR } from "./subscribe.js";
import { dispatch, FAIL_DAYS, STATE_KEY, SUB_PREFIX, WHAT } from "./webhooks.js";

const DAY = "2026-12-04";
const event = (c, id, what, more = {}) => ({ c, id, what, lifts: [3, 20], slopes: [4, 30], km: 8, ...more });

/** @param {any[]} events */
function setup(events) {
  const files = {
    "/experimental/changes/days.json": { experimental: true, days: [DAY], latest: DAY },
    [`/experimental/changes/${DAY}.json`]: {
      experimental: true,
      day: DAY,
      prev: null,
      next: null,
      updated: `${DAY}T08:40:00+01:00`,
      runs: 1,
      regions: [],
      events,
    },
    "/json/index.json": {
      generated_at: `${DAY}T08:40:00+01:00`,
      resorts: [
        { country: "at", id: "soelden", name: "Sölden", region: "Tirol" },
        { country: "ch", id: "zermatt", name: "Zermatt", region: "Wallis" },
      ],
    },
  };
  const store = new Map();
  const env = {
    ASSETS: {
      fetch: async (/** @type {URL} */ url) => {
        const file = files[new URL(url).pathname];
        return file ? Response.json(file) : new Response("", { status: 404 });
      },
    },
    WEBHOOKS: kv(store),
    WEBHOOK_DISPATCH_TOKEN: "token",
  };
  return { files, store, env };
}

/** The stub's POSTs, answered with the status `answer` gives. */
function receiver(answer = () => 200) {
  const posts = [];
  globalThis.fetch = async (url, init) => {
    posts.push({ url, headers: init.headers, body: JSON.parse(init.body), raw: init.body });
    return new Response("ok", { status: answer(url) });
  };
  return posts;
}

let added = 0;
const sub = (id, more = {}) => ({
  id,
  url: `https://example.com/${id}`,
  secret: `secret-${id}`,
  by: "hand",
  added: new Date(Date.UTC(2026, 11, 1) + added++).toISOString(),
  ...more,
});

/** A Map as Workers KV. */
function kv(store) {
  return {
    get: async (key) => store.get(key) ?? null,
    put: async (key, value) => void store.set(key, value),
    delete: async (key) => void store.delete(key),
    list: async ({ prefix }) => ({
      keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    }),
  };
}

/** The subscribers in the store become these. */
function setSubs(store, subs) {
  for (const key of store.keys()) if (key.startsWith(SUB_PREFIX)) store.delete(key);
  for (const s of subs) store.set(SUB_PREFIX + s.id, JSON.stringify(s));
}

test("each subscriber gets the resorts that changed, once, with their files' addresses, signed", async () => {
  const { store, env } = setup([
    event("at", "soelden", "season"),
    event("at", "soelden", "lifts", { started: [["Gaislachkoglbahn", "gondola"]], stopped: [] }),
    event("ch", "zermatt", "snow", { cm: 20 }),
  ]);
  setSubs(store, [
    sub("all"),
    sub("swiss", { countries: ["ch"] }),
    sub("snow", { what: ["snow"], resorts: ["at/soelden"] }),
  ]);
  const posts = receiver();

  const report = await dispatch(env, "https://liftradar.eu", Date.parse(`${DAY}T08:45:00Z`));
  assert.deepEqual(report.results, [
    { id: "all", sent: 2 },
    { id: "swiss", sent: 1 },
    { id: "snow", sent: 0 },
  ]);
  assert.equal(posts.length, 2);
  const all = posts.find((p) => p.url.endsWith("/all"));
  assert.equal(all.body.type, "changes");
  assert.equal(all.body.day, DAY);
  assert.equal(all.body.updated, `${DAY}T08:40:00+01:00`);
  // Sölden's two events: the resort once. Nothing else about it.
  assert.deepEqual(all.body.resorts, [
    { country: "at", id: "soelden", json: "https://liftradar.eu/json/at/soelden.json" },
    { country: "ch", id: "zermatt", json: "https://liftradar.eu/json/ch/zermatt.json" },
  ]);
  assert.equal(all.body.events, undefined);
  assert.equal(all.body.delivery, all.headers["X-LiftRadar-Delivery"]);
  // As a receiver checks it (docs/webhooks.md).
  const [t, v1] = all.headers["X-LiftRadar-Signature"].split(",").map((p) => p.split("=")[1]);
  assert.equal(v1, createHmac("sha256", "secret-all").update(`${t}.${all.raw}`).digest("hex"));

  // Nothing new: nothing sent.
  posts.length = 0;
  await dispatch(env, "https://liftradar.eu");
  assert.equal(posts.length, 0);
});

test("a resort comes again when a later run changes its event or it has a new one", async () => {
  const { files, store, env } = setup([event("at", "soelden", "change", { change: { lifts: 2, slopes: 1 } })]);
  setSubs(store, [sub("all")]);
  const posts = receiver();
  await dispatch(env, "https://liftradar.eu");
  files[`/experimental/changes/${DAY}.json`].events = [
    event("at", "soelden", "change", { change: { lifts: 5, slopes: 3 } }),
    event("ch", "zermatt", "reopen", { since: "2026-12-01" }),
  ];
  posts.length = 0;
  await dispatch(env, "https://liftradar.eu");
  assert.deepEqual(
    posts[0].body.resorts.map((r) => r.id),
    ["soelden", "zermatt"],
  );
});

test("a failed POST is tried again at the next dispatch", async () => {
  const { store, env } = setup([event("at", "soelden", "season")]);
  setSubs(store, [sub("down"), sub("up")]);
  let down = true;
  const posts = receiver((url) => (url.endsWith("/down") && down ? 500 : 200));

  const first = await dispatch(env, "https://liftradar.eu");
  assert.deepEqual(first.results, [
    { id: "down", sent: 0, error: "HTTP 500" },
    { id: "up", sent: 1 },
  ]);
  assert.equal(JSON.parse(store.get(STATE_KEY)).down.failures, 1);

  down = false;
  posts.length = 0;
  const second = await dispatch(env, "https://liftradar.eu");
  assert.deepEqual(second.results, [
    { id: "down", sent: 1 },
    { id: "up", sent: 0 },
  ]);
  assert.equal(JSON.parse(store.get(STATE_KEY)).down.failures, 0);
});

test("a removed subscriber's state is dropped; no subscribers, nothing read", async () => {
  const { store, env } = setup([event("at", "soelden", "season")]);
  setSubs(store, [sub("a"), sub("b")]);
  receiver();
  await dispatch(env, "https://liftradar.eu");
  setSubs(store, [sub("a")]);
  await dispatch(env, "https://liftradar.eu");
  assert.deepEqual(Object.keys(JSON.parse(store.get(STATE_KEY))), ["a"]);

  setSubs(store, []);
  env.ASSETS.fetch = async () => assert.fail("read a file");
  assert.deepEqual(await dispatch(env, "https://liftradar.eu"), { day: null, results: [] });
});

test("/webhooks/dispatch needs the token", async () => {
  const { store, env } = setup([]);
  setSubs(store, []);
  const call = (headers, method = "POST") =>
    worker.fetch(new Request("https://liftradar.eu/webhooks/dispatch", { method, headers }), env);
  assert.equal((await call({})).status, 401);
  assert.equal((await call({ Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await call({}, "GET")).status, 405);
  const ok = await call({ Authorization: "Bearer token" });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { day: null, results: [] });
  assert.equal(
    (
      await worker.fetch(new Request("https://liftradar.eu/webhooks/dispatch", { method: "POST" }), {
        ...env,
        WEBHOOK_DISPATCH_TOKEN: undefined,
      })
    ).status,
    401,
  );
});

test(`a subscriber failing for ${FAIL_DAYS} days is removed`, async () => {
  const { store, env } = setup([event("at", "soelden", "season")]);
  setSubs(store, [sub("down")]);
  receiver(() => 500);
  const start = Date.parse(`${DAY}T08:45:00Z`);
  assert.deepEqual((await dispatch(env, "https://liftradar.eu", start)).results, [
    { id: "down", sent: 0, error: "HTTP 500" },
  ]);
  assert.ok(store.has(`${SUB_PREFIX}down`));
  const later = await dispatch(env, "https://liftradar.eu", start + FAIL_DAYS * 864e5);
  assert.equal(later.results[0].removed, true);
  assert.ok(!store.has(`${SUB_PREFIX}down`));
  assert.deepEqual(JSON.parse(store.get(STATE_KEY)), {});
});

// Subscribing oneself (worker/subscribe.js), at the address WEBHOOK_PATH gives.
const BASE = "https://liftradar.eu/webhooks/hidden-part/subscriptions";

function subscribeSetup(answer = (body) => Response.json({ challenge: body.challenge })) {
  const { store, env } = setup([]);
  env.WEBHOOK_PATH = "hidden-part";
  env.ASSETS.fetch = async () => new Response("404 page", { status: 404 });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    return answer(body, url);
  };
  const call = (path, init = {}) => worker.fetch(new Request(`${BASE}${path}`, init), env);
  const post = (body, ip = "1.2.3.4") =>
    call("", { method: "POST", body: JSON.stringify(body), headers: { "CF-Connecting-IP": ip } });
  return { store, env, calls, call, post };
}

test("subscribe: the url answers the challenge, and gets an id and a secret", async () => {
  const { store, calls, call, post } = subscribeSetup();
  const response = await post({ url: "https://hooks.example.com/liftradar", countries: ["at"], what: ["season"] });
  assert.equal(response.status, 201);
  const made = await response.json();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://hooks.example.com/liftradar");
  assert.equal(calls[0].body.type, "verify");
  assert.match(made.secret, /^[0-9a-f]{64}$/);
  assert.equal(made.subscription, `${BASE}/${made.id}`);
  assert.deepEqual(made.countries, ["at"]);
  assert.equal(JSON.parse(store.get(SUB_PREFIX + made.id)).by, "self");

  // Its own view, and unsubscribing: only with its secret.
  const auth = { Authorization: `Bearer ${made.secret}` };
  assert.equal((await call(`/${made.id}`)).status, 404);
  assert.equal((await call(`/${made.id}`, { headers: { Authorization: "Bearer wrong" } })).status, 404);
  const own = await (await call(`/${made.id}`, { headers: auth })).json();
  assert.equal(own.url, "https://hooks.example.com/liftradar");
  assert.equal(own.secret, undefined);
  assert.equal(own.deliveries, null);
  assert.equal((await call(`/${made.id}`, { method: "DELETE", headers: auth })).status, 204);
  assert.ok(!store.has(SUB_PREFIX + made.id));
});

test("subscribe: refused without the challenge, for bad addresses and over the limits", async () => {
  const wrong = subscribeSetup(() => new Response("ok"));
  const refused = await wrong.post({ url: "https://hooks.example.com/a" });
  assert.equal(refused.status, 422);
  assert.match((await refused.json()).error, /challenge/);
  assert.equal([...wrong.store.keys()].filter((k) => k.startsWith(SUB_PREFIX)).length, 0);

  const { calls, post } = subscribeSetup();
  for (const url of [
    "http://hooks.example.com/a",
    "https://10.0.0.1/a",
    "https://[::1]/a",
    "https://localhost/a",
    "https://printer.local/a",
    "https://liftradar.eu/a",
    "https://hooks.example.com:8443/a",
    "https://user:pw@hooks.example.com/a",
  ]) {
    assert.equal((await post({ url }, `5.5.5.${url.length}`)).status, 400, url);
  }
  assert.equal((await post({ url: "https://hooks.example.com/a", what: ["nope"] }, "6.6.6.6")).status, 400);
  assert.equal(calls.length, 0);

  // At most PER_HOST per domain, the same url once.
  for (let i = 0; i < PER_HOST; i++)
    assert.equal((await post({ url: `https://many.example.com/${i}` }, `7.0.0.${i}`)).status, 201);
  assert.equal((await post({ url: "https://many.example.com/0" }, "7.1.0.0")).status, 409);
  assert.equal((await post({ url: "https://many.example.com/x" }, "7.1.0.1")).status, 409);

  // A few attempts an hour from one address.
  for (let i = 0; i < PER_IP_HOUR - 2; i++) await post({ url: "http://x" }, "8.8.8.8");
  const statuses = [];
  for (let i = 0; i < 3; i++) statuses.push((await post({ url: "http://x" }, "8.8.8.8")).status);
  assert.deepEqual(statuses, [400, 400, 429]);
});

test("subscribe: another /webhooks/ address is the site's 404", async () => {
  const { env } = subscribeSetup();
  const other = await worker.fetch(
    new Request("https://liftradar.eu/webhooks/guess/subscriptions", { method: "POST", body: "{}" }),
    env,
  );
  assert.equal(other.status, 404);
  assert.equal(await other.text(), "404 page");
  delete env.WEBHOOK_PATH;
  const none = await worker.fetch(new Request(BASE, { method: "POST", body: "{}" }), env);
  assert.equal(await none.text(), "404 page");
});

test("subscribe: the address opened with GET gives the whole process, every kind described", async () => {
  const { call } = subscribeSetup();
  for (const response of [
    await call(""),
    await worker.fetch(new Request("https://liftradar.eu/webhooks/hidden-part"), subscribeSetup().env),
  ]) {
    assert.equal(response.status, 200);
    const info = await response.json();
    assert.equal(info.steps[1].request, "POST https://liftradar.eu/webhooks/hidden-part/subscriptions");
    assert.deepEqual(Object.keys(info.what), WHAT);
    assert.ok(
      Object.values(info.what).every((meaning, i) => meaning !== WHAT[i]),
      "every kind is described",
    );
  }
  assert.equal((await call("", { method: "PUT" })).status, 405);
});

test("a resort with two events of a kind (list: lifts and slopes) comes once, not again at the next dispatch", async () => {
  const { store, env } = setup([
    event("at", "soelden", "list", { list: { what: "lifts", from: 17, to: 34 } }),
    event("at", "soelden", "list", { list: { what: "slopes", from: 35, to: 76 } }),
  ]);
  setSubs(store, [sub("all")]);
  const posts = receiver();
  assert.deepEqual((await dispatch(env, "https://liftradar.eu")).results, [{ id: "all", sent: 1 }]);
  assert.deepEqual((await dispatch(env, "https://liftradar.eu")).results, [{ id: "all", sent: 0 }]);
  assert.equal(posts.length, 1);
});

test("subscribe: the same url twice is refused even before list sees the first", async () => {
  const { store, env, post, call } = subscribeSetup();
  // KV's list can lag behind a write by a minute: here it never sees any.
  env.WEBHOOKS.list = async () => ({ keys: [], list_complete: true });
  const first = await (await post({ url: "https://hooks.example.com/a" }, "9.0.0.1")).json();
  assert.equal((await post({ url: "https://hooks.example.com/a" }, "9.0.0.2")).status, 409);
  // Unsubscribing frees the url.
  await call(`/${first.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${first.secret}` } });
  assert.equal([...store.keys()].filter((k) => k.startsWith("url:")).length, 0);
  assert.equal((await post({ url: "https://hooks.example.com/a" }, "9.0.0.3")).status, 201);
});

test("subscribe: its status counts the resorts sent", async () => {
  const { store, env, post, call } = subscribeSetup();
  const made = await (await post({ url: "https://hooks.example.com/b" })).json();
  const day = JSON.parse(JSON.stringify(setup([]).files[`/experimental/changes/${DAY}.json`]));
  env.ASSETS.fetch = async (url) => {
    const path = new URL(url).pathname;
    if (path.endsWith("days.json")) return Response.json({ experimental: true, days: [DAY], latest: DAY });
    if (path.endsWith(`${DAY}.json`)) {
      return Response.json({
        ...day,
        events: [event("at", "soelden", "season"), event("at", "soelden", "lifts"), event("ch", "zermatt", "snow")],
      });
    }
    return new Response("", { status: 404 });
  };
  globalThis.fetch = async () => new Response("ok");
  await dispatch(env, "https://liftradar.eu");
  const own = await (await call(`/${made.id}`, { headers: { Authorization: `Bearer ${made.secret}` } })).json();
  assert.equal(own.deliveries.resorts_sent, 2);
  assert.ok(store.has(STATE_KEY));
});
