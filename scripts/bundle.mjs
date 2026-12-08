// The site's scripts (web/assets/, ES modules) as one classic script, for Node to run on a DOM of a page at build
// time (prerender.mjs) or for the rules they hold (changes.mjs). MapLibre is left out: nothing is drawn on a map there.

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const assets = join(root, "web", "assets");
/** @type {Map<string, string>} */
const made = new Map();

/**
 * A script that sets `name` to what the module exports: the module web/assets/<entry>, or `source`, a module of its
 * own (its imports relative to web/assets/). Made once per entry, and kept.
 * @param {{ entry?: string, source?: string, name?: string }} what
 */
export function bundled({ entry, source, name = "exported" }) {
  const key = `${name} ${entry ?? source}`;
  const known = made.get(key);
  if (known !== undefined) return known;
  const result = buildSync({
    ...(entry ? { entryPoints: [join(assets, entry)] } : { stdin: { contents: source ?? "", resolveDir: assets } }),
    bundle: true,
    format: "iife",
    globalName: name,
    platform: "browser",
    target: "es2023",
    write: false,
    logLevel: "error",
    alias: { "maplibre-gl": join(root, "scripts", "no-maplibre.js") },
  });
  const code = result.outputFiles[0].text;
  made.set(key, code);
  return code;
}
