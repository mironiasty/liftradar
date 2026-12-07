// The 404 page (404.html): the resorts the missing address may have meant, and a search of all of them, from
// json/index.json. The page is served at whatever address was asked for, so its links are absolute.

import { loadIndex } from "./data.js";
import { el } from "./dom.js";
import { capitalized, fold, resortSearchText } from "./format.js";
import { countryName, LANG, t } from "./i18n.js";
import { STATUS_LABELS, statusKey } from "./status.js";
// The header's pin ("My region"), on every page.
import "./home-place.js";

const prefix = LANG === "en" ? "" : `/${LANG}`;
/** @param {IndexResort} r */
const resortUrl = (r) => `${prefix}/resort/${r.country}/${r.id}`;

// The words of the address that could name a resort: /resort/at/soeldn, /at/soelden.json,
// resort.html?r=at/solden or /pl/obertauren all give a guess. Country codes and the site's own words are left out.
const SITE_WORDS = new Set(["resort", "resorts", "json", "history", "html", "area", "map", "index", "www"]);
/** @param {Location} where */
function addressWords(where) {
  const query = new URLSearchParams(where.search);
  const text = `${where.pathname} ${query.get("r") ?? ""} ${query.get("g") ?? ""}`;
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {}
  return fold(decoded)
    .replace(/\.(html?|json|php)\b/g, " ")
    .split(/[^a-z0-9-]+/)
    .filter((word) => word.length > 2 && !SITE_WORDS.has(word));
}

// How alike two words are, from 0 to 1: 1 less the edit distance over the longer one's length.
/** @param {string} a @param {string} b */
function likeness(a, b) {
  if (a === b) return 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return 1 - row[b.length] / Math.max(a.length, b.length);
}

// The resorts most like the address: each address word against the resort's id and its name, whole and word by
// word, with hyphens and spaces dropped ("st-anton" is "stanton", as "St. Anton" is).
/** @param {IndexResort[]} resorts @param {string[]} words */
function guesses(resorts, words) {
  if (!words.length) return [];
  const squash = (/** @type {string} */ text) => text.replace(/[^a-z0-9]/g, "");
  const scored = resorts.map((r) => {
    const name = fold(r.name);
    const keys = [r.id, name, ...name.split(/[^a-z0-9]+/).filter((word) => word.length > 3)].map(squash);
    const score = Math.max(...words.map((word) => Math.max(...keys.map((key) => likeness(squash(word), key)))));
    return { r, score };
  });
  return scored
    .filter((item) => item.score >= 0.6)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((item) => item.r);
}

/** @param {IndexResort} r */
function resortLink(r) {
  return el("a", { href: resortUrl(r) }, r.name);
}

/** @param {IndexResort} r */
function resultItem(r) {
  const where = [r.region, countryName(r.country)].filter(Boolean).join(", ");
  return el(
    "li",
    {},
    resortLink(r),
    el("span", { class: "muted" }, where),
    el(
      "span",
      { class: "status-pill status-badge", "data-status": statusKey(r) },
      capitalized(STATUS_LABELS[statusKey(r)]),
    ),
  );
}

async function showLost() {
  const index = await loadIndex();
  const resorts = index.resorts;

  const found = guesses(resorts, addressWords(location));
  const guess = /** @type {HTMLElement} */ (document.querySelector(".lost-guess"));
  const list = /** @type {HTMLElement} */ (document.querySelector(".lost-guesses"));
  found.forEach((r, i) => {
    if (i) list.append(", ");
    list.append(resortLink(r));
  });
  guess.hidden = !found.length;

  const input = /** @type {HTMLInputElement} */ (document.querySelector("#lost-query"));
  const results = /** @type {HTMLElement} */ (document.querySelector(".lost-results"));
  const searchable = resorts.map((r) => ({
    r,
    text: `${resortSearchText(r)}\n${fold(`${r.region ?? ""} ${countryName(r.country)}`)}`,
  }));
  /** @type {IndexResort[]} */
  let shown = [];
  input.addEventListener("input", () => {
    const words = fold(input.value).split(/\s+/).filter(Boolean);
    shown = words.length
      ? searchable
          .filter((item) => words.every((word) => item.text.includes(word)))
          .map((item) => item.r)
          .sort((a, b) => Number(fold(b.name).startsWith(words[0])) - Number(fold(a.name).startsWith(words[0])))
          .slice(0, 8)
      : [];
    results.replaceChildren(
      ...(words.length && !shown.length ? [el("li", { class: "muted" }, t("No resort found"))] : shown.map(resultItem)),
    );
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && shown.length) location.href = resortUrl(shown[0]);
  });
}

showLost().catch((error) => console.error(error));
