// Subscribing to the webhooks oneself (DEVELOPMENT.md "Webhooks"; for the subscribers: docs/webhooks.md, a draft until it goes on api.html), at
// /webhooks/<WEBHOOK_PATH>/, an address we give out rather than publish: its part WEBHOOK_PATH is a Worker secret, so
// it isn't in this public repo either. Another /webhooks/<…>/ is the site's 404.
//
//   GET    …/subscriptions        what it is and how to subscribe
//   POST   …/subscriptions        {"url", "countries"?, "resorts"?, "what"?}: we POST {"type": "verify", "challenge"}
//                                 to the url, and add it only when it answers with the challenge; the answer has its
//                                 id and secret
//   GET    …/subscriptions/<id>   its settings and how the last deliveries went   } with Authorization: Bearer <secret>
//   DELETE …/subscriptions/<id>   unsubscribes                                     }
//
// Against misuse: only https addresses with a domain name (checkSubscription), at most PER_HOST subscriptions per
// domain and MAX_SUBSCRIBERS in all, a few attempts an hour from one address, and the challenge: an address that
// doesn't answer it is never sent anything else.

import {
  checkSubscription,
  hex,
  removeSubscriber,
  STATE_KEY,
  SUB_PREFIX,
  sameText,
  subscribers,
  urlKey,
} from "./webhooks.js";

/** @typedef {import("./webhooks.js").WebhookEnv} WebhookEnv */
/** @typedef {import("./webhooks.js").KV} KV */
/** @typedef {import("./webhooks.js").Subscriber} Subscriber */
/** @typedef {import("./webhooks.js").Delivery} Delivery */

export const MAX_SUBSCRIBERS = 200;
export const PER_HOST = 3;
/** Attempts to subscribe from one IP address in an hour. */
export const PER_IP_HOUR = 10;
const TIMEOUT_MS = 10_000;
const USER_AGENT = "LiftRadar-Webhooks/1 (+https://liftradar.eu)";

/**
 * A request to /webhooks/<part>/…: answered when part is WEBHOOK_PATH, otherwise null (the caller serves the 404).
 * @param {Request} request
 * @param {WebhookEnv} env
 * @param {string} part
 * @param {string[]} rest what follows it in the address
 */
export async function handleSubscriptions(request, env, part, rest) {
  if (!env.WEBHOOK_PATH || !env.WEBHOOKS || !(await sameText(part, env.WEBHOOK_PATH))) return null;
  const kv = env.WEBHOOKS;
  const base = `${new URL(request.url).origin}/webhooks/${part}/subscriptions`;
  // The address itself, opened: what it is and where it's described.
  if (
    (rest.length <= 1 && !rest[0]) ||
    (rest.length === 1 && rest[0] === "subscriptions" && request.method === "GET")
  ) {
    return Response.json({
      about: "LiftRadar's webhook: POST which resorts changed to your server after each update of the data.",
      subscribe: `POST ${base} with {"url": "https://…", "countries"?: [...], "resorts"?: [...], "what"?: [...]}`,
    });
  }
  if (rest[0] !== "subscriptions" || rest.length > 2) return error(404, "Not found");
  if (rest.length === 1) {
    if (request.method !== "POST") return error(405, "POST to subscribe", { Allow: "GET, POST" });
    return subscribe(request, kv, base);
  }
  const id = rest[1];
  const stored = /^[0-9a-f-]{36}$/.test(id) ? await kv.get(SUB_PREFIX + id) : null;
  /** @type {Subscriber | null} */
  const sub = stored ? JSON.parse(stored) : null;
  const secret = request.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
  // The same answer without the subscription as with a wrong secret.
  if (!sub || !(await sameText(secret, sub.secret))) return error(404, "No such subscription, or not its secret");
  if (request.method === "DELETE") {
    await removeSubscriber(kv, sub);
    return new Response(null, { status: 204 });
  }
  if (request.method !== "GET") return error(405, "GET or DELETE", { Allow: "GET, DELETE" });
  /** @type {Record<string, Delivery>} */
  const state = JSON.parse((await kv.get(STATE_KEY)) ?? "{}");
  const d = state[id];
  const { secret: _, by, note, ...shown } = sub;
  return Response.json({
    ...shown,
    deliveries: d
      ? {
          day: d.day,
          // Each resort once (the keys are <country>/<id>/<what>…), as the deliveries list them.
          resorts_sent: new Set(Object.keys(d.sent).map((key) => key.split("/").slice(0, 2).join("/"))).size,
          last_ok: d.last_ok ?? null,
          failures: d.failures,
          last_error: d.last_error ?? null,
        }
      : null,
  });
}

/**
 * @param {Request} request
 * @param {KV} kv
 * @param {string} base the subscriptions' address
 */
async function subscribe(request, kv, base) {
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const tries = Number((await kv.get(`ip:${ip}`)) ?? 0);
  if (tries >= PER_IP_HOUR) return error(429, "Too many attempts: try again in an hour", { "Retry-After": "3600" });
  await kv.put(`ip:${ip}`, String(tries + 1), { expirationTtl: 3600 });

  const text = await request.text();
  if (text.length > 8000) return error(413, "Too long");
  let input;
  try {
    input = JSON.parse(text);
  } catch {
    return error(400, 'A JSON body is needed: {"url": "https://…"}');
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) return error(400, "A JSON object is needed");
  const checked = checkSubscription(input);
  if ("error" in checked) return error(400, checked.error);

  const all = await subscribers(kv);
  const host = new URL(checked.url).hostname;
  const byUrl = await urlKey(checked.url);
  if ((await kv.get(byUrl)) || all.some((s) => s.url === checked.url)) {
    return error(409, "This url is already subscribed");
  }
  if (all.filter((s) => new URL(s.url).hostname === host).length >= PER_HOST) {
    return error(409, `At most ${PER_HOST} subscriptions per domain`);
  }
  if (all.length >= MAX_SUBSCRIBERS) return error(503, "No more subscriptions for now: write to us");

  const challenge = randomHex(16);
  const failed = await verify(checked.url, challenge);
  if (failed) return error(422, `The url didn't answer the challenge: ${failed}`);

  /** @type {Subscriber} */
  const sub = {
    id: crypto.randomUUID(),
    ...checked,
    secret: randomHex(32),
    by: "self",
    added: new Date().toISOString(),
  };
  await kv.put(SUB_PREFIX + sub.id, JSON.stringify(sub));
  await kv.put(byUrl, JSON.stringify(sub.id));
  const { by, ...shown } = sub;
  return Response.json(
    { ...shown, subscription: `${base}/${sub.id}` },
    { status: 201, headers: { Location: `${base}/${sub.id}` } },
  );
}

/**
 * POSTs the challenge to the url: null when it answered 2xx with it (as {"challenge": …} or the bare text), otherwise
 * what went wrong.
 * @param {string} url
 * @param {string} challenge
 */
export async function verify(url, challenge) {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": USER_AGENT },
      body: JSON.stringify({ type: "verify", version: 1, challenge }),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return `HTTP ${response.status}`;
    }
    const text = (await response.text()).slice(0, 1000).trim();
    if (text === challenge) return null;
    try {
      if (JSON.parse(text)?.challenge === challenge) return null;
    } catch {}
    return "the answer has no challenge";
  } catch (e) {
    return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
}

/** @param {number} bytes */
function randomHex(bytes) {
  return hex(crypto.getRandomValues(new Uint8Array(bytes)).buffer);
}

/**
 * @param {number} status
 * @param {string} message
 * @param {Record<string, string>} [headers]
 */
function error(status, message, headers = {}) {
  return Response.json({ error: message }, { status, headers });
}
