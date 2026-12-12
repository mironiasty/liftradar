// Values as the pages show them, and names as a search compares them. No page or language here: Node can run it too.

// Lowercase without accents, so "Sölden" sorts and matches like "solden".
// Letters of their own that NFD doesn't take apart into a letter and its mark: "Białka" is found as "bialka".
/** @type {Record<string, string>} */
const LETTERS = { ł: "l", ø: "o", đ: "d", ß: "ss", æ: "ae", œ: "oe", ı: "i", ħ: "h", þ: "th" };
export const fold = (text) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[łøđßæœıħþ]/g, (c) => LETTERS[c]);

// What a search looks in for a resort, folded: its name, the other names it's searched by (`aliases`: villages,
// sectors, former names) and the names of its groups (linked ski area, ski region; without `groups`, not those). The
// MCP server's search_resorts looks in the same (worker/mcp.js).
/** @param {IndexResort} r @param {Record<string, { name: string }>} [groups] */
export const resortSearchText = (r, groups = {}) =>
  fold(
    [r.name, ...(r.aliases ?? []), ...[r.linked_area, r.ski_region].map((id) => (id && groups[id]?.name) || "")].join(
      "\n",
    ),
  );

// The alias a search found the resort by, when its name doesn't match: shown with the result, so "planai" finding
// Schladming makes sense. `query` is folded.
/** @param {IndexResort} r @param {string} query */
export const matchedAlias = (r, query) =>
  query && !fold(r.name).includes(query) ? ((r.aliases ?? []).find((a) => fold(a).includes(query)) ?? null) : null;

/** @template T @param {T} v @returns {v is NonNullable<T>} */
export const present = (v) => v !== null && v !== undefined;
export const dash = (value, unit = "") => (value === null || value === undefined ? "–" : `${value}${unit}`);

// A number as the page's language writes it: "105,7" on a Polish page, "105.7" on an English one (at most one
// decimal, as the data has, and no thousands separator: "1234 m"). The page's language from its <html lang>, read
// when called, so that format.js still needs no page: elsewhere (Node) it's English.
/** @type {Map<string, Intl.NumberFormat>} */
const NUMBER_FORMATS = new Map();
/** @param {number} v */
export function number(v) {
  const lang = globalThis.document?.documentElement?.lang || "en";
  let format = NUMBER_FORMATS.get(lang);
  if (!format) {
    format = new Intl.NumberFormat(lang, { maximumFractionDigits: 1, useGrouping: false });
    NUMBER_FORMATS.set(lang, format);
  }
  return format.format(v);
}

export function pair(a, b, unit = "") {
  const missing = (v) => v === null || v === undefined;
  const shown = (v) => (missing(v) ? "–" : typeof v === "number" ? number(v) : String(v));
  return missing(a) && missing(b) ? "–" : `${shown(a)}/${shown(b)}${unit}`;
}

export const capitalized = (text) => text[0].toUpperCase() + text.slice(1);
