// sources.html: the sources described (liftradar-fetcher's data/sources_page.json, which isn't published), drawn into
// #described at build time (scripts/build.mjs, by prerender()) or here when the page wasn't built (npm run dev, which
// serves it at SOURCES_URL: scripts/sources-page.mjs); and every source the current data was built from (each report's `source_details`, which names each source by
// its website), grouped by what it gives, with how many resorts use it.

import { loadIndex } from "./data.js";
import { el } from "./dom.js";
import { t } from "./i18n.js";
import { sourceItem, updatedText } from "./widgets.js";
// The header's pin ("My region"), on every page.
import "./home-place.js";

const SOURCES_URL = "/sources_page.json";
const PRERENDERING = Boolean(window.PRERENDER);

const siteOf = (/** @type {string} */ url) => new URL(url).hostname.replace(/^www\./, "");

/**
 * The sources of one kind, by website. A website listed by several pages (the resorts' pages at Fnugg, which its
 * terms ask to link) is one source, linked by its home page.
 * @param {Index} index
 * @param {"conditions" | "resort_info"} kind
 * @returns {{ ref: SourceRef, names: Set<string> }[]} most used first
 */
function sourcesOf(index, kind) {
  /** @type {Map<string, { ref: SourceRef, names: Set<string> }>} */
  const sites = new Map();
  for (const r of index.resorts) {
    for (const ref of r.source_details[kind]) {
      const site = siteOf(ref.url);
      const found = sites.get(site);
      if (!found) sites.set(site, { ref, names: new Set([r.name]) });
      else {
        if (found.ref.url !== ref.url) found.ref = { ...found.ref, url: `${new URL(ref.url).origin}/` };
        found.names.add(r.name);
      }
    }
  }
  return [...sites.values()].sort((a, b) => b.names.size - a.names.size || a.ref.url.localeCompare(b.ref.url));
}

// A description's text: plain text with Markdown links, [text](https://...), as links.
const LINK = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
/** @param {string} text @returns {(string | HTMLElement)[]} */
function withLinks(text) {
  /** @type {(string | HTMLElement)[]} */
  const parts = [];
  let last = 0;
  for (const m of text.matchAll(LINK)) {
    parts.push(text.slice(last, m.index), el("a", { href: m[2] }, m[1]));
    last = (m.index ?? 0) + m[0].length;
  }
  parts.push(text.slice(last));
  return parts.filter((part) => part !== "");
}

/** @param {DescribedSources} data @returns {HTMLElement[]} each section's heading and list */
function describedSections(data) {
  return data.sections.flatMap((section) => [
    el("h2", { id: section.id }, section.title),
    el(
      "dl",
      {},
      ...section.sources.flatMap((source) => [
        el(
          "dt",
          {},
          source.name,
          ...source.links.flatMap((url) => [" ", el("a", { class: "site", href: url }, siteOf(url))]),
        ),
        el(
          "dd",
          {},
          ...withLinks(source.description),
          ...(source.caveat ? [" ", el("span", { class: "caveat" }, ...withLinks(source.caveat))] : []),
        ),
      ]),
    ),
  ]);
}

// The sources described, unless the build drew them already.
async function drawDescribed() {
  const box = document.getElementById("described");
  if (box.childElementCount) return;
  const response = await fetch(SOURCES_URL, { cache: "no-cache" });
  if (!response.ok) throw new Error(`${SOURCES_URL}: HTTP ${response.status}`);
  /** @type {DescribedSources} */
  const data = await response.json();
  box.replaceChildren(...describedSections(data));
}

// At build time (scripts/build.mjs): #described drawn, as HTML.
export async function prerender() {
  await drawDescribed();
  return document.getElementById("described").innerHTML;
}

/** @param {Index} index */
function show(index) {
  const container = document.getElementById("urls");
  const sites = new Set();
  /** @type {[string, "conditions" | "resort_info"][]} */
  const groups = [
    [t("Current conditions"), "conditions"],
    [t("Resort information"), "resort_info"],
  ];
  for (const [title, kind] of groups) {
    const found = sourcesOf(index, kind);
    if (!found.length) continue;
    container.append(
      el("h3", {}, title),
      el(
        "ul",
        { class: "urls" },
        ...found.map(({ ref, names }) =>
          sourceItem(ref, names.size === 1 ? [...names][0] : t("{n} resorts", { n: names.size })),
        ),
      ),
    );
    for (const { ref } of found) sites.add(siteOf(ref.url));
  }
  document.getElementById("status").textContent =
    `${t("{n} websites", { n: sites.size })} · ${t("{n} resorts", { n: index.resorts.length })} · ${updatedText(index)}.`;
}

if (!PRERENDERING) {
  drawDescribed().catch((error) => {
    document.getElementById("described").textContent = t("Could not load the data ({message})", error);
  });
  loadIndex()
    .then(show)
    .catch((error) => {
      document.getElementById("status").textContent = t("Could not load the data ({message})", error);
    });
}
