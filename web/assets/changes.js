// What changed lately, for the country and area pages (country.js, area.js): the day's news in words, and a "Latest
// changes" card, from the recent changes the build writes for each country (experimental/changes/recent/<country>.json,
// scripts/changes.mjs). The country's Atom feed (changes/<country>.xml, changes.mjs) says the same with changeText.
// Loaded after resort-timeline.js, whose words it uses.

const RECENT_URL = "/experimental/changes/recent";
// Rows shown before "Show all".
const RECENT_ROWS = 8;

/**
 * One entry of a day's file (scripts/changes.mjs) with its day: what happened to a resort.
 * @typedef {{ day: string, c: string, id: string,
 *   what: "new"|"season"|"reopen"|"closed"|"closed_day"|"change"|"list"|"snow"|"lifts",
 *   change?: { lifts: number, slopes: number }, best?: { lifts: boolean, slopes: boolean },
 *   list?: { what: "lifts"|"slopes", from: number, to: number }, cm?: number,
 *   started?: [string, string, 1?][], stopped?: [string, string, 1?][], lifts?: [number|null, number|null] | null }} RecentChange
 * @typedef {{ country: string, days: string[], events: RecentChange[] }} RecentChanges
 */

// "Show all" in a "Latest changes" card (recentCard), drawn here or at build time: shows its list's hidden rows. (No
// document when scripts/changes.mjs reads this file for its words.)
globalThis.document?.addEventListener("click", (event) => {
  const more = event.target instanceof Element && event.target.closest(".recent-more");
  if (!more) return;
  for (const row of more.parentElement?.querySelectorAll(".recent li[hidden]") ?? []) row.hidden = false;
  more.remove();
});

// Lift names, the first few: "Giggijoch, Gaislachkogl I and 3 more".
/** @param {[string, string, 1?][]} lifts @param {number} [shown] */
function liftNames(lifts, shown = 3) {
  const names = lifts.slice(0, shown).map(([name]) => name);
  const more = lifts.length - names.length;
  return more ? t("{names} and {n} more", { names: names.join(", "), n: more }) : names.join(", ");
}

// The entry in words: "Opened for the season", "Opened 2 lifts", "25 cm of fresh snow", "Started: Giggijoch".
/** @param {RecentChange} e @param {number} [shownLifts] */
function changeText(e, shownLifts = 3) {
  switch (e.what) {
    case "season":
      return t("Opened for the season");
    case "reopen":
      return t("Open again");
    case "closed":
      return t("Closed|resort");
    case "closed_day":
      return t("Closed for a day");
    case "new":
      return t("New in LiftRadar");
    case "snow":
      return t("{n} cm of fresh snow", { n: e.cm ?? 0 });
    case "change":
      return (e.change && changeTitle(e.change)) ?? "";
    case "list": {
      if (!e.list) return "";
      const values = { from: e.list.from, to: e.list.to };
      const grew = e.list.to > e.list.from;
      if (e.list.what === "lifts")
        return grew
          ? t("The lift list grew from {from} to {to}", values)
          : t("The lift list shrank from {from} to {to}", values);
      return grew
        ? t("The slope list grew from {from} to {to}", values)
        : t("The slope list shrank from {from} to {to}", values);
    }
    case "lifts":
      return [
        e.started?.length ? `${t("Started")}: ${liftNames(e.started, shownLifts)}` : "",
        e.stopped?.length ? `${t("Stopped")}: ${liftNames(e.stopped, shownLifts)}` : "",
      ]
        .filter(Boolean)
        .join("; ");
  }
  return "";
}

// What a country's card shows: openings, closings, snow, new resorts, and the bigger changes of open lifts (lift by
// lift and the smaller ones are on the Today page).
/** @param {RecentChange} e */
// biome-ignore lint/correctness/noUnusedVariables: country.js and area.js use it
const notable = (e) =>
  ["season", "reopen", "closed", "snow", "new"].includes(e.what) ||
  (e.what === "change" &&
    Boolean(
      e.best?.lifts || e.best?.slopes || Math.abs(e.change?.lifts ?? 0) >= 3 || Math.abs(e.change?.slopes ?? 0) >= 5,
    ));

// The recent changes of these countries' resorts, newest first; null when there are none to read.
/** @param {string[]} countries @returns {Promise<RecentChanges | null>} */
// biome-ignore lint/correctness/noUnusedVariables: country.js and area.js use it
async function loadRecent(countries) {
  const files = await Promise.all(
    countries.map(async (c) => {
      const response = await fetch(`${RECENT_URL}/${c}.json`, { cache: "no-cache" });
      return response.ok ? /** @type {RecentChanges} */ (await response.json()) : null;
    }),
  );
  const found = files.filter((f) => f !== null);
  if (!found.length) return null;
  const events = found.flatMap((f) => f.events).sort((a, b) => b.day.localeCompare(a.day));
  return { country: countries.join(","), days: found[0].days, events };
}

/**
 * The "Latest changes" card: a row per change, newest first, with links to the Today page (and the country's feed);
 * null without changes.
 * @param {RecentChange[]} events @param {Map<string, IndexResort>} resorts by country/id
 * @param {{ link: string, linkText: string, feed?: string, names?: boolean }} options names: whether rows start with
 *   the resort's name (they do unless told not to)
 */
// biome-ignore lint/correctness/noUnusedVariables: country.js and area.js use it
function recentCard(events, resorts, { link, linkText, feed, names = true }) {
  const rows = events
    .filter((e) => resorts.has(`${e.c}/${e.id}`))
    .map((e) => {
      const r = /** @type {IndexResort} */ (resorts.get(`${e.c}/${e.id}`));
      return el(
        "li",
        { class: `recent-${e.what}` },
        el("time", { datetime: e.day }, timelineDate(e.day)),
        el(
          "span",
          { class: "recent-text" },
          ...(names ? [el("a", { href: resortPage(r) }, r.name), " · "] : []),
          changeText(e),
        ),
      );
    });
  if (!rows.length) return null;
  // Every row in the page, those after RECENT_ROWS hidden: the card may be drawn at build time, so "Show all" works
  // from the page alone (the listener below), not from rows kept here.
  for (const row of rows.slice(RECENT_ROWS)) row.setAttribute("hidden", "");
  const list = el("ol", { class: "recent" }, ...rows);
  const more =
    rows.length > RECENT_ROWS
      ? el("button", { class: "recent-more", type: "button" }, t("Show all ({n})", { n: rows.length }))
      : "";
  return el(
    "section",
    { class: "card", "data-part": "recent" },
    el("h2", {}, t("Latest changes")),
    list,
    more,
    el(
      "p",
      { class: "meta recent-links" },
      el("a", { href: link }, linkText),
      ...(feed ? [el("a", { href: feed, type: "application/atom+xml" }, t("Atom feed"))] : []),
    ),
  );
}
