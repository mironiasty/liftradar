// The small parts of several pages: the time of the data, the country menu, the loader, a report's sources and credits,
// the key numbers' tiles, a group member's line, and the link to compare a resort.

import { resortKey } from "./data.js";
import { closeOnOutside, el } from "./dom.js";
import { capitalized, present } from "./format.js";
import { countryName, DATE_LOCALE, t } from "./i18n.js";
import { comparePage } from "./pages.js";
import { liftsAndSlopes, STATUS_LABELS, statusKey } from "./status.js";

/** @param {Index} index */
export function updatedText(index) {
  const time = new Date(index.generated_at);
  const formatted = time.toLocaleString(DATE_LOCALE, {
    timeZone: "Europe/Vienna",
    dateStyle: "medium",
    timeStyle: "short",
  });
  return t("Updated {time}", { time: formatted });
}

// When the data was read, as a pill (the same on every page but the map: beside the title where there is one, see
// .title-row in style.css): clicked, it says when we read the reports.
/** @param {Index} index */
export function updatedPill(index) {
  const clock = el("span", { class: "clock", "aria-hidden": "true" });
  clock.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"' +
    ' stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  const menu = el(
    "details",
    { class: "updated-menu" },
    el("summary", { class: "updated" }, clock, el("span", {}, updatedText(index))),
    el("div", {}, t("We read the reports three times a day, at about 08:20, 09:40 and 13:40 CET.")),
  );
  closeOnOutside(/** @type {HTMLDetailsElement} */ (menu));
  return menu;
}

// The country filter of the table and stats pages: a <details> like the language menu, as a <select> can't
// show flags (style.css, .flag). Choosing a country calls onChoose; the function returned shows one as chosen.
// The arrow keys go through the countries, and Escape or a click elsewhere closes it.
/**
 * @param {HTMLDetailsElement} menu
 * @param {string[]} countries
 * @param {(code: string) => void} onChoose
 * @returns {(code: string) => void}
 */
export function countryMenu(menu, countries, onChoose) {
  const summary = /** @type {HTMLElement} */ (menu.querySelector("summary"));
  /** @param {string} code */
  const flag = (code) => {
    const node = el("span", { class: "flag", "data-country": code, "aria-hidden": "true" });
    if (!code)
      node.innerHTML =
        '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">' +
        '<circle cx="8" cy="8" r="6.5"/><path d="M1.5 8h13M8 1.5c-2.2 2.4-2.2 10.6 0 13M8 1.5c2.2 2.4 2.2 10.6 0 13"/></svg>';
    return node;
  };
  /** @param {string} code */
  const label = (code) => (code ? countryName(code) : t("All countries"));
  const items = ["", ...countries].map((code) => {
    const item = el("button", { type: "button", "data-country": code }, flag(code), label(code));
    item.addEventListener("click", () => {
      menu.open = false;
      summary.focus();
      onChoose(code);
    });
    return item;
  });
  /** @type {HTMLElement} */ (menu.querySelector("div")).replaceChildren(...items);
  document.addEventListener("click", (event) => {
    if (!menu.contains(/** @type {Node} */ (event.target))) menu.open = false;
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.open) {
      menu.open = false;
      summary.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      menu.open = true;
      const at = items.indexOf(/** @type {HTMLButtonElement} */ (document.activeElement));
      const next =
        at < 0 ? items.findIndex((item) => item.ariaPressed === "true") : at + (event.key === "ArrowDown" ? 1 : -1);
      items[Math.max(0, Math.min(items.length - 1, next))].focus();
    }
  });
  return (code) => {
    summary.replaceChildren(flag(code), el("span", {}, label(code)));
    summary.setAttribute("aria-label", `${t("Country")}: ${label(code)}`);
    for (const item of items) item.setAttribute("aria-pressed", String(item.dataset.country === code));
  };
}

// The apps' loader (LiftRadar's LiftLoader): the logo's gondolas going up a cable, 3.6 s each, while data
// loads. The cabins move in style.css (.lift-loader), and stand still with reduced motion. `small` for
// a narrow place (half the size, the caption beside it); without `caption`, only screen readers say it.
const LIFT_LOADER_CABINS = (() => {
  // A rounded rectangle, for the cabin and its window (cut out of it).
  const box = (x, y, w, h, r) =>
    `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 -${r} ${r}` +
    `h-${w - 2 * r}a${r} ${r} 0 0 1 -${r} -${r}v-${h - 2 * r}a${r} ${r} 0 0 1 ${r} -${r}z`;
  // Each at its grip on the cable: the hanger, the grip, and the cabin (as the logo's).
  const cabin =
    '<path d="M0 0v9" stroke="var(--fg)" stroke-width="1.8"/><circle r="2.4" fill="var(--fg)"/>' +
    `<path fill="var(--accent)" fill-rule="evenodd" d="${box(-11, 9, 22, 21, 5)}${box(-7.6, 13, 15.2, 7.6, 1.8)}"/>`;
  return (
    '<svg viewBox="0 0 168 96" aria-hidden="true">' +
    '<path d="M6 66 162 8" stroke="var(--muted)" stroke-opacity=".7" stroke-width="1.6" stroke-linecap="round"/>' +
    '<circle cx="6" cy="66" r="3" fill="var(--muted)"/><circle cx="162" cy="8" r="3" fill="var(--muted)"/>' +
    `<g class="cabin">${cabin}</g>`.repeat(3) +
    "</svg>"
  );
})();

export function liftLoader({ caption = true, small = false } = {}) {
  const node = el("div", { class: small ? "lift-loader small" : "lift-loader", role: "status" });
  node.innerHTML = LIFT_LOADER_CABINS;
  if (caption) node.append(el("span", {}, t("Loading…")));
  else node.setAttribute("aria-label", t("Loading…"));
  return node;
}

/**
 * One page of a report's sources, with a note where its terms ask for a credit.
 * @param {SourceRef} ref
 * @param {string} [note] after the link, e.g. how many resorts use it
 */
export function sourceItem(ref, note = "") {
  const parts = [note, ref.attribution_required ? t("credit required") : ""].filter(Boolean);
  return el(
    "li",
    {},
    el("a", { href: ref.url, rel: "nofollow" }, ref.url),
    parts.length ? el("span", { class: "muted" }, ` (${parts.join(", ")})`) : "",
  );
}

// Fnugg's terms: a visible credit next to its data, linking to the resort's page there.
/** @param {IndexResort | Resort} r */
export function fnuggCredit(r) {
  const page = r.country === "no" && r.source_details.conditions.find(({ url }) => url.startsWith("https://fnugg.no/"));
  return page
    ? el("div", { class: "credit" }, t("Snow and lift data provided by "), el("a", { href: page.url }, "fnugg"))
    : "";
}

// The line under a group member's name, as the apps' lists have it: open, how many lifts and km of slopes are open,
// the snow on the mountain and the fresh snow; closed or without a report, that and how many it has.
/** @param {IndexResort} r */
export function memberSummary(r) {
  const status = statusKey(r);
  const open = status === "open";
  const { snow } = r;
  const parts = [...(open ? [] : [capitalized(STATUS_LABELS[status])]), ...liftsAndSlopes(r)];
  if (open && snow.mountain_cm !== null && snow.mountain_cm !== undefined) parts.push(`${snow.mountain_cm} cm`);
  // Not "summary": the page's key numbers have that class, a grid that would put the fresh snow on a line of its own.
  const line = el("div", { class: "meta numbers" }, parts.join(" · ") || capitalized(STATUS_LABELS[status]));
  if (snow.fresh_cm) line.append(" ", el("span", { class: "fresh" }, `+${snow.fresh_cm}`));
  return line;
}

// The key numbers' tiles on the resort, ski area and country pages: a label, the value, and notes under it.

/** @param {number | null | undefined} open @param {number | null | undefined} total */
export function meter(open, total) {
  // A span, so that it can go where only text may, as in a <summary>: a block by its style.
  if (!present(open) || !total) return el("span", { class: "meter", "aria-hidden": "true" });
  return el(
    "span",
    { class: "meter", "aria-hidden": "true" },
    el("span", { style: `width:${Math.min(100, (100 * open) / total)}%` }),
  );
}

/** @param {string} title @param {any} value @param {...(string | HTMLElement | null | undefined)} notes */
export function tile(title, value, ...notes) {
  return el(
    "div",
    { class: "tile" },
    el("div", { class: "label" }, title),
    el("div", { class: "value" }, ...[value].flat()),
    ...notes.filter(Boolean).map((note) => (typeof note === "string" ? el("div", { class: "note" }, note) : note)),
  );
}

// A link to compare the resort with others: the comparison starts with it, and suggests the rest.
/** @param {{ country: string, id: string }} r */
export function compareLink(r) {
  const link = el("a", { class: "pill compare-link", href: comparePage([resortKey(r)]) });
  // Two arrows meeting: one to the right above, one to the left below.
  link.innerHTML =
    '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" stroke="currentColor"' +
    ' stroke-width="1.5" stroke-linejoin="round"><path d="M2 5h7.5V2l5 5-5 5V9H2z"/>' +
    '<path d="M22 15h-7.5v-3l-5 5 5 5v-3H22z"/></svg>';
  link.append(t("Compare"));
  return link;
}
