// Webhooks (DEVELOPMENT.md "Webhooks"; the format the receivers get: docs/webhooks.md): the Today page's changes
// (experimental/changes/<day>.json, scripts/changes.mjs) sent to subscribers as signed POSTs. The subscribers are in the
// KV namespace bound as WEBHOOKS, each under its own key (sub:<id>): they subscribe themselves at an address we don't
// publish (worker/subscribe.js), or we add them by hand (scripts/webhooks.mjs).
//
// pages.yml calls POST /webhooks/dispatch after each deploy (the free plan's five crons are the fetch trigger's), with
// the token in WEBHOOK_DISPATCH_TOKEN (a Worker secret, and the GitHub secret of the same name). Each subscriber gets,
// in one POST, the resorts with an event of the latest day it hasn't had yet (filtered by its countries, resorts and
// kinds), each with the address of its JSON file, and nothing more: an event is new the first time its resort has
// that `what` on the day, or when a later run of the day changes it. A failed POST is tried again at the next deploy;
// a day's changes not delivered by the end of the day are dropped with it. A subscriber whose
// POSTs have all failed for FAIL_DAYS is removed: it can subscribe again.

/** @typedef {import("../types/index").IndexResort} IndexResort */
/** @typedef {import("../types/changes-day").ChangesDay} ChangesDay */
/** @typedef {import("../types/changes-day").ChangesEvent} ChangesEvent */
/** @typedef {import("../types/changes-day").ChangesLift} ChangesLift */
/** @typedef {import("../types/changes-days").ChangesDays} ChangesDays */
/**
 * The part of Workers KV used here.
 * @typedef {{
 *   get: (key: string) => Promise<string | null>,
 *   put: (key: string, value: string, options?: { expirationTtl?: number }) => Promise<void>,
 *   delete: (key: string) => Promise<void>,
 *   list: (options: { prefix: string, cursor?: string }) =>
 *     Promise<{ keys: { name: string }[], list_complete: boolean, cursor?: string }>,
 * }} KV
 */
/**
 * The Worker's bindings: WEBHOOK_DISPATCH_TOKEN and WEBHOOK_PATH are secrets (DEVELOPMENT.md "Webhooks").
 * @typedef {{ ASSETS: { fetch: (request: Request | URL) => Promise<Response> }, WEBHOOKS?: KV,
 *   WEBHOOK_DISPATCH_TOKEN?: string, WEBHOOK_PATH?: string }} WebhookEnv
 */
/**
 * A subscriber. The filters are left out for everything: `countries` ("at"), `resorts` ("at/soelden", either the
 * resort or its country is enough) and `what` (the kinds of change). `by` says who added it: "self" (subscribe.js)
 * or "hand" (scripts/webhooks.mjs, with our `note`).
 * @typedef {{ id: string, url: string, secret: string, by: "self" | "hand", note?: string, added: string,
 *   countries?: string[], resorts?: string[], what?: string[] }} Subscriber
 */
/**
 * What was sent to a subscriber on `day`: a hash of each event by its key (`at/soelden/season`), and how the last
 * POSTs went (`failing_since`: the first of the failures in a row).
 * @typedef {{ day: string, sent: Record<string, string>, failures: number, failing_since?: string, last_ok?: string,
 *   last_error?: string }} Delivery
 */

export const SITE = "https://liftradar.eu";
export const SUB_PREFIX = "sub:";
/** url:<hash of the url> holds the id subscribed with it (JSON): read with get, which, unlike list, sees it at once. */
export const URL_PREFIX = "url:";
export const STATE_KEY = "state";
export const WHAT = ["new", "season", "reopen", "closed", "closed_day", "change", "list", "snow", "lifts"];
/** Days of failed POSTs in a row after which a subscriber is removed. */
export const FAIL_DAYS = 3;
export const SIGNATURE_HEADER = "X-LiftRadar-Signature";
const TIMEOUT_MS = 10_000;
const USER_AGENT = "LiftRadar-Webhooks/1 (+https://liftradar.eu)";

/**
 * A day's event as the webhooks and the MCP server's get_changes give it: with the resort's name, region and page.
 * @param {ChangesEvent} e
 * @param {IndexResort} r
 */
export function changeEntry(e, r) {
  const { c, id, pm, started, stopped, ...rest } = e;
  const lifts = (/** @type {ChangesLift[] | undefined} */ list) =>
    (list ?? []).map(([name, type, late]) => ({ name, type, ...(late && { afternoon: true }) }));
  return {
    country: c,
    id,
    name: r.name,
    region: r.region,
    ...rest,
    ...(started && { started: lifts(started), stopped: lifts(stopped) }),
    ...(pm && { afternoon: true }),
    page: `${SITE}/resort/${c}/${id}`,
  };
}

/**
 * The signature header of a body: `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>" with the secret>`.
 * @param {string} secret
 * @param {string} body
 * @param {number} t
 */
export async function signature(secret, body, t) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${body}`));
  return `t=${t},v1=${hex(mac)}`;
}

/**
 * POSTs a payload to a subscriber, signed. Returns null when it answered 2xx, otherwise what went wrong. Redirects
 * aren't followed: the address has to be the one that answers.
 * @param {Subscriber} sub
 * @param {Record<string, unknown>} payload
 * @param {number} now
 */
export async function deliver(sub, payload, now) {
  const delivery = crypto.randomUUID();
  const body = JSON.stringify({ ...payload, delivery });
  try {
    const response = await fetch(sub.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
        "X-LiftRadar-Delivery": delivery,
        [SIGNATURE_HEADER]: await signature(sub.secret, body, Math.floor(now / 1000)),
      },
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.ok ? null : `HTTP ${response.status}`;
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
}

/**
 * Every subscriber, in the order they were added.
 * @param {KV} kv
 */
export async function subscribers(kv) {
  /** @type {string[]} */
  const names = [];
  /** @type {string | undefined} */
  let cursor;
  do {
    const page = await kv.list({ prefix: SUB_PREFIX, cursor });
    names.push(...page.keys.map((k) => k.name));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  const all = await Promise.all(names.map(async (name) => JSON.parse((await kv.get(name)) ?? "null")));
  return /** @type {Subscriber[]} */ (all.filter(Boolean)).sort((a, b) => a.added.localeCompare(b.added));
}

/**
 * The key that says which subscriber has this url.
 * @param {string} url
 */
export async function urlKey(url) {
  return URL_PREFIX + (await hash(url));
}

/**
 * Removes a subscriber, with its url's key.
 * @param {KV} kv
 * @param {Subscriber} sub
 */
export async function removeSubscriber(kv, sub) {
  await kv.delete(SUB_PREFIX + sub.id);
  await kv.delete(await urlKey(sub.url));
}

/**
 * A subscription's address and filters checked, as given to subscribe.js or scripts/webhooks.mjs: the error, or
 * them as stored (filters left out when empty).
 * @param {{ url?: unknown, countries?: unknown, resorts?: unknown, what?: unknown }} input
 * @returns {{ error: string } | { url: string, countries?: string[], resorts?: string[], what?: string[] }}
 */
export function checkSubscription(input) {
  if (typeof input.url !== "string" || input.url.length > 500) return { error: "url: an https address is needed" };
  let url;
  try {
    url = new URL(input.url);
  } catch {
    return { error: "url: not an address" };
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:") return { error: "url: it has to be https" };
  if (url.username || url.password || url.port) return { error: "url: no user, password or port" };
  // A name, not an address: an IPv4 one, or IPv6 in brackets.
  if (/^[\d.]+$/.test(host) || host.startsWith("[") || !host.includes("."))
    return { error: "url: a domain name is needed" };
  if (/(^|\.)(localhost|local|internal|lan|home\.arpa|liftradar\.eu)$/.test(host))
    return { error: "url: not this domain" };
  /** @type {{ url: string, countries?: string[], resorts?: string[], what?: string[] }} */
  const out = { url: url.href };
  for (const [name, pattern, example] of /** @type {const} */ ([
    ["countries", /^[a-z]{2}$/, "at"],
    ["resorts", /^[a-z]{2}\/[a-z0-9-]{1,60}$/, "at/soelden"],
    ["what", new RegExp(`^(${WHAT.join("|")})$`), WHAT.join(", ")],
  ])) {
    const value = input[name];
    if (value === undefined || value === null) continue;
    if (!Array.isArray(value) || value.length > 200 || value.some((v) => typeof v !== "string" || !pattern.test(v))) {
      return { error: `${name}: a list of ${example}` };
    }
    if (value.length) out[name] = [...new Set(value)];
  }
  return out;
}

/**
 * Sends each subscriber the latest day's events it hasn't had. Returns what happened, per subscriber.
 * @param {WebhookEnv} env
 * @param {string} origin where the Worker reads its files
 * @param {number} [now]
 */
export async function dispatch(env, origin, now = Date.now()) {
  const kv = /** @type {KV} */ (env.WEBHOOKS);
  const subs = await subscribers(kv);
  if (!subs.length) return { day: null, results: [] };

  /** @param {string} path */
  const read = async (path) => {
    const response = await env.ASSETS.fetch(new URL(path, origin));
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return response.json();
  };
  const days = /** @type {ChangesDays | null} */ (await read("/experimental/changes/days.json"));
  const file = days?.latest
    ? /** @type {ChangesDay | null} */ (await read(`/experimental/changes/${days.latest}.json`))
    : null;
  if (!file) return { day: null, results: [] };

  /** @type {Record<string, Delivery>} */
  const state = JSON.parse((await kv.get(STATE_KEY)) ?? "{}");
  // Each event's key and hash, once for every subscriber. A resort can have two events of a kind (`list`: its lifts
  // and its slopes), so the key counts them: at/soelden/list, at/soelden/list/2.
  /** @type {Map<string, number>} */
  const seen = new Map();
  const events = await Promise.all(
    file.events.map(async (e) => {
      const kind = `${e.c}/${e.id}/${e.what}`;
      const n = (seen.get(kind) ?? 0) + 1;
      seen.set(kind, n);
      return { e, key: n > 1 ? `${kind}/${n}` : kind, hash: await hash(JSON.stringify(e)) };
    }),
  );

  const results = await Promise.all(
    subs.map(async (sub) => {
      const previous = state[sub.id];
      /** @type {Delivery} */
      const d =
        previous?.day === file.day
          ? previous
          : { day: file.day, sent: {}, failures: previous?.failures ?? 0, failing_since: previous?.failing_since };
      state[sub.id] = d;
      const due = events.filter(({ e, key, hash }) => wants(sub, e) && d.sent[key] !== hash);
      if (!due.length) return { id: sub.id, sent: 0 };
      // Only which resorts changed, each once, and where to read them: the events' own format is experimental.
      const changed = [...new Set(due.map(({ e }) => `${e.c}/${e.id}`))].map((key) => {
        const [country, id] = key.split("/");
        return { country, id, json: `${SITE}/json/${country}/${id}.json` };
      });
      const payload = { type: "changes", version: 1, day: file.day, updated: file.updated, resorts: changed };
      const error = await deliver(sub, payload, now);
      if (error) {
        d.failures += 1;
        d.failing_since ??= new Date(now).toISOString();
        d.last_error = `${new Date(now).toISOString()} ${error}`;
        if (now - Date.parse(d.failing_since) >= FAIL_DAYS * 864e5) {
          await removeSubscriber(kv, sub);
          delete state[sub.id];
          return { id: sub.id, sent: 0, error, removed: true };
        }
        return { id: sub.id, sent: 0, error };
      }
      for (const { key, hash } of due) d.sent[key] = hash;
      d.failures = 0;
      delete d.failing_since;
      d.last_ok = new Date(now).toISOString();
      return { id: sub.id, sent: changed.length };
    }),
  );
  // Subscribers removed since are forgotten.
  const ids = new Set(subs.map((s) => s.id));
  for (const id of Object.keys(state)) if (!ids.has(id)) delete state[id];
  await kv.put(STATE_KEY, JSON.stringify(state));
  return { day: file.day, results };
}

/**
 * POST /webhooks/dispatch, from pages.yml: only with the token.
 * @param {Request} request
 * @param {WebhookEnv} env
 */
export async function handleDispatch(request, env) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
  const token = env.WEBHOOK_DISPATCH_TOKEN;
  const given = request.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
  if (!token || !(await sameText(given, token))) return new Response("Unauthorized", { status: 401 });
  if (!env.WEBHOOKS) return new Response("No WEBHOOKS namespace", { status: 503 });
  const report = await dispatch(env, new URL(request.url).origin);
  return Response.json(report);
}

/**
 * @param {Subscriber} sub
 * @param {ChangesEvent} e
 */
function wants(sub, e) {
  if (sub.what?.length && !sub.what.includes(e.what)) return false;
  if (!sub.countries?.length && !sub.resorts?.length) return true;
  return Boolean(sub.countries?.includes(e.c) || sub.resorts?.includes(`${e.c}/${e.id}`));
}

/** @param {string} text */
async function hash(text) {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).slice(0, 16);
}

/** Compared by their hashes, so the time taken doesn't tell how much of the token was right. */
export async function sameText(/** @type {string} */ a, /** @type {string} */ b) {
  return (await hash(a)) === (await hash(b));
}

/** @param {ArrayBuffer} buffer */
export function hex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
