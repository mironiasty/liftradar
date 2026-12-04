#!/usr/bin/env node
// The webhooks' subscribers (worker/webhooks.js, DEVELOPMENT.md "Webhooks"): those who subscribed themselves
// (worker/subscribe.js) and those added here by hand. They're kept in the Worker's KV namespace WEBHOOKS
// (wrangler.jsonc), each under sub:<id>, read and written here with wrangler, logged in as for a deploy.
//
//   node scripts/webhooks.mjs list                         every subscriber, with how its last deliveries went
//   node scripts/webhooks.mjs add <id> <https url> [--country at,ch] [--resort at/soelden,...] [--what season,reopen]
//                                 [--note "who it is"]     prints its secret, to hand to the subscriber
//   node scripts/webhooks.mjs remove <id>                  also one that subscribed itself (it can subscribe again)
//   node scripts/webhooks.mjs ping <id>                    sends it a signed {"type": "ping"} from here
//
// --local works on wrangler dev's local storage instead (npm run preview), to try it.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { checkSubscription, deliver, STATE_KEY, SUB_PREFIX, urlKey } from "../worker/webhooks.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    country: { type: "string" },
    resort: { type: "string" },
    what: { type: "string" },
    note: { type: "string" },
    local: { type: "boolean", default: false },
  },
});
const [command, id, url] = positionals;

/** @param {string[]} args */
const wrangler = (args) =>
  execFileSync(
    join(root, "node_modules/.bin/wrangler"),
    [...args, "--binding", "WEBHOOKS", values.local ? "--local" : "--remote"],
    {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

/** @param {string} key */
function get(key) {
  let out;
  try {
    out = wrangler(["kv", "key", "get", key, "--text"]).trim();
  } catch (error) {
    // A missing key: wrangler fails with a 404 on the remote namespace, prints "Value not found" on the local one.
    if (String(/** @type {any} */ (error).stderr ?? error).includes("404")) return null;
    throw error;
  }
  return out === "" || out === "Value not found" ? null : JSON.parse(out);
}

/**
 * @param {string} key
 * @param {unknown} value
 */
function put(key, value) {
  const dir = mkdtempSync(join(tmpdir(), "webhooks-"));
  try {
    const file = join(dir, "value.json");
    writeFileSync(file, JSON.stringify(value));
    wrangler(["kv", "key", "put", key, "--path", file]);
  } finally {
    rmSync(dir, { recursive: true });
  }
}

/** @param {string} key */
const remove = (key) => wrangler(["kv", "key", "delete", key]);

/** Every subscriber, oldest first. */
function subscribers() {
  /** @type {{ name: string }[]} */
  const keys = JSON.parse(wrangler(["kv", "key", "list", "--prefix", SUB_PREFIX]));
  /** @type {import("../worker/webhooks.js").Subscriber[]} */
  const all = keys.map((k) => get(k.name)).filter(Boolean);
  return all.sort((a, b) => a.added.localeCompare(b.added));
}

/** @param {string | undefined} text */
const list = (text) =>
  text
    ?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * @param {string} message
 * @returns {never}
 */
function fail(message) {
  console.error(message);
  process.exit(1);
}

const subs = subscribers();

if (command === "list") {
  /** @type {Record<string, import("../worker/webhooks.js").Delivery>} */
  const state = get(STATE_KEY) ?? {};
  if (!subs.length) console.log("No subscribers.");
  for (const s of subs) {
    const d = state[s.id];
    const filters = [
      s.countries && `countries ${s.countries}`,
      s.resorts && `resorts ${s.resorts}`,
      s.what && `what ${s.what}`,
    ];
    console.log(`${s.id}  ${s.url}${s.note ? `  (${s.note})` : ""}`);
    console.log(`  ${filters.filter(Boolean).join("; ") || "everything"}; added ${s.added} (${s.by})`);
    if (d) {
      console.log(
        `  ${d.day}: ${Object.keys(d.sent).length} events sent; last ok ${d.last_ok ?? "never"}` +
          (d.failures ? `; ${d.failures} failed in a row since ${d.failing_since}, last: ${d.last_error}` : ""),
      );
    }
  }
} else if (command === "add") {
  if (!id || !/^[a-z0-9-]+$/.test(id)) fail("add <id> <url>: the id in lower case letters, digits and -");
  if (subs.some((s) => s.id === id)) fail(`${id} is already a subscriber: remove it first`);
  const checked = checkSubscription({
    url,
    countries: list(values.country),
    resorts: list(values.resort),
    what: list(values.what),
  });
  if ("error" in checked) fail(checked.error.replace(/^(countries|resorts|what):/, "--country, --resort or --what:"));
  if (subs.some((s) => s.url === checked.url) || get(await urlKey(checked.url))) {
    fail(`${checked.url} is already subscribed`);
  }
  const secret = randomBytes(32).toString("hex");
  put(SUB_PREFIX + id, {
    id,
    ...checked,
    secret,
    by: "hand",
    ...(values.note && { note: values.note }),
    added: new Date().toISOString(),
  });
  put(await urlKey(checked.url), id);
  console.log(`Added ${id}. Its secret, to check the X-LiftRadar-Signature header (docs/webhooks.md):\n${secret}`);
  console.log("It gets the day's changes so far at the next deploy.");
} else if (command === "remove") {
  const sub = subs.find((s) => s.id === id);
  if (!sub) fail(`No subscriber ${id}.`);
  remove(SUB_PREFIX + id);
  remove(await urlKey(sub.url));
  console.log(`Removed ${id}.`);
} else if (command === "ping") {
  const sub = subs.find((s) => s.id === id);
  if (!sub) fail(`No subscriber ${id}.`);
  const error = await deliver(sub, { type: "ping", version: 1 }, Date.now());
  console.log(error ? `${sub.url}: ${error}` : `${sub.url} answered.`);
  if (error) process.exitCode = 1;
} else {
  fail(
    "node scripts/webhooks.mjs list | add <id> <url> [--country …] [--resort …] [--what …] [--note …] | remove <id> | ping <id>  [--local]",
  );
}
