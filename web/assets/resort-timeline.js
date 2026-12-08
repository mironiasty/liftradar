// The resort page's "Change history": the season so far as events, worked out from the resort's history file
// (history/<country>/<id>.json, the key numbers of every run). Shown by resort.js.
//
// It compares each day with the day before, a row per day that changed. A day is its run with the most open (lifts,
// then slopes): the other run of the day is ignored, so a morning not yet updated doesn't count as a closing.
// The rows a reader cares about stand out:
// - opening, and closing (a closure of one day between open days is minor: weather, wind),
// - the most lifts or slopes open so far this season (against every earlier open day),
// - a change in how many lifts or slopes the resort lists,
// - fresh snow of TIMELINE_SNOW_CM or more, once (sources repeat the same value for days).
// The other changes of open lifts and slopes are minor, shown quieter.
// Days without a report (no_report, or no status) are skipped: they say nothing about the resort.

import { el } from "./dom.js";
import { DATE_LOCALE, dateFormat, LANG, t } from "./i18n.js";
import { LIFT_ICONS, liftIcon } from "./lifts.js";

const TIMELINE_SNOW_CM = 10;
// Rows shown before "Show all".
const TIMELINE_ROWS = 8;

/**
 * One day: its date in Vienna and its run with a report that has the most open.
 * @typedef {{ day: string, status: string, lifts_open: number|null, lifts_total: number|null,
 *   slopes_open: number|null, slopes_total: number|null, slopes_open_km: number|null, fresh: number }} TimelineDay
 */
/**
 * A row. `title` is the event in words: the summary's latest event, and the row's tooltip. The row shows it short:
 * `label` as text, or the `change` of open lifts and slopes, a `list` change or `snow` with icons; then the open
 * numbers of `state`, with what reached the season's most in `best` in bold. `what` is the event without words, for
 * the day's news (scripts/changes.mjs, which runs these rules at build time): `kind` is how much the row stands out.
 * @typedef {{ day: string, kind: "open"|"closed"|"high"|"snow"|"list"|"minor", what: TimelineWhat, title: string,
 *   label?: string,
 *   change?: TimelineChange, state?: TimelineDay, best?: { lifts: boolean, slopes: boolean },
 *   list?: { what: "lifts"|"slopes", from: number, to: number }, snow?: number }} TimelineEvent
 */
/** @typedef {{ lifts: number, slopes: number }} TimelineChange */
/**
 * tracked: open on its first day in the history; season: opened for the season; reopen: open again; closed: closed
 * after an open day; closed_day: closed for one day between open days; change: more or fewer open; list: the lift or
 * slope list changed; snow: fresh snow.
 * @typedef {"tracked"|"season"|"reopen"|"closed"|"closed_day"|"change"|"list"|"snow"} TimelineWhat
 */

// How open a run is, to pick a day's run: open before closed, then lifts, then slopes.
/** @param {TimelineDay} d */
const timelineOpenness = (d) =>
  (d.status === "open" ? 1e8 : 0) + ((d.lifts_open ?? -1) + 1) * 1e4 + ((d.slopes_open ?? -1) + 1);

// A time's day in Vienna, as YYYY-MM-DD (one formatter for every run: making one each time is slow).
export const VIENNA_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna" });

/** @param {ResortHistory["runs"]} runs @returns {TimelineDay[]} */
export function timelineDays(runs) {
  /** @type {Map<string, TimelineDay>} */
  const days = new Map();
  /** @type {Map<string, number>} */
  const fresh = new Map();
  runs.time.forEach((time, i) => {
    const day = VIENNA_DAY.format(new Date(time));
    fresh.set(day, Math.max(fresh.get(day) ?? 0, runs.fresh_cm[i] ?? 0));
    const status = runs.status[i];
    if (status !== "open" && status !== "closed") return;
    /** @type {TimelineDay} */
    const run = {
      day,
      // Open without a lift running (a source's slip, or a slope open for walkers) isn't an opening.
      status: status === "open" && runs.lifts_open[i] === 0 ? "closed" : status,
      lifts_open: runs.lifts_open[i],
      lifts_total: runs.lifts_total[i],
      slopes_open: runs.slopes_open[i],
      slopes_total: runs.slopes_total[i],
      slopes_open_km: runs.slopes_open_km[i],
      fresh: 0,
    };
    const kept = days.get(day);
    // The day's run with the most open; on a tie the later one, its lists the newer.
    if (!kept || timelineOpenness(run) >= timelineOpenness(kept)) days.set(day, run);
  });
  // Snow can fall on a day without a report; it's kept on the next day with one.
  let carried = 0;
  const list = [];
  for (const [day, cm] of [...fresh].sort(([a], [b]) => a.localeCompare(b))) {
    carried = Math.max(carried, cm);
    const d = days.get(day);
    if (d) {
      d.fresh = carried;
      carried = 0;
      list.push(d);
    }
  }
  return list;
}

// Counts in words. English has no dictionary, so one and many are separate strings; a translation of the
// "{n} …" ones can be an object of plural forms (Polish: 2 wyciągi, 5 wyciągów).
/** @param {number|string} n */
const liftCount = (n) => (n === 1 ? t("1 lift") : t("{n} lifts|count", { n }));
/** @param {number|string} n */
const slopeCount = (n) => (n === 1 ? t("1 slope") : t("{n} slopes|count", { n }));
// What was opened or closed ("Opened 1 slope"): a separate singular, as some languages say it differently there.
/** @param {number} n */
const slopesActed = (n) => (n === 1 ? t("1 slope|acted on") : t("{n} slopes|count", { n }));
/** @param {string[]} parts */
const both = (parts) => (parts.length === 2 ? t("{a} and {b}", { a: parts[0], b: parts[1] }) : parts[0]);

// "24 of 31 lifts", or "24 lifts" without a total; `open` may be a range ("23–24").
/** @param {number|string|null} open @param {number|null} total @param {"lifts"|"slopes"} what */
function openOf(open, total, what) {
  if (open === null) return null;
  if (total === null) return what === "lifts" ? liftCount(open) : slopeCount(open);
  return what === "lifts"
    ? t("{open} of {total} lifts", { open, total })
    : t("{open} of {total} slopes", { open, total });
}

// "24 of 31 lifts and 22 of 58 slopes open (94 km)", and which of them is the season's most with `best`.
/** @param {Pick<TimelineDay, "lifts_total"|"slopes_total"|"slopes_open_km">} d @param {number|string|null} lifts
 * @param {number|string|null} slopes @param {{ lifts: boolean, slopes: boolean }} [best] */
function openLine(d, lifts, slopes, best) {
  const parts = [openOf(lifts, d.lifts_total, "lifts"), openOf(slopes, d.slopes_total, "slopes")].filter(
    (p) => p !== null,
  );
  if (!parts.length) return "";
  const list =
    both(/** @type {string[]} */ (parts)) + (d.slopes_open_km ? ` (${d.slopes_open_km.toLocaleString(LANG)} km)` : "");
  if (best?.lifts && best.slopes) return t("{list} open, the most this season", { list });
  if (best?.lifts) return t("{list} open, the most lifts this season", { list });
  if (best?.slopes) return t("{list} open, the most slopes this season", { list });
  return t("{list} open", { list });
}

// How many more (or fewer) lifts and slopes are open than the day before. With `only`, just those that grew.
/** @param {TimelineDay} d @param {TimelineDay} prev @param {{ lifts: boolean, slopes: boolean }} [only]
 * @returns {TimelineChange} */
function timelineChange(d, prev, only) {
  const delta = (/** @type {"lifts"|"slopes"} */ what) => {
    const now = d[`${what}_open`];
    const before = prev[`${what}_open`];
    return now === null || before === null || (only && !only[what]) ? 0 : now - before;
  };
  return { lifts: delta("lifts"), slopes: delta("slopes") };
}

// "Opened 2 lifts and 1 slope", "Closed 1 lift", "Opened 3 slopes, closed 1 lift", or null without a change.
/** @param {TimelineChange} change */
export function changeTitle({ lifts, slopes }) {
  const phrase = (/** @type {(n: number) => boolean} */ keep) =>
    [keep(lifts) && liftCount(Math.abs(lifts)), keep(slopes) && slopesActed(Math.abs(slopes))].filter(
      (p) => typeof p === "string",
    );
  const opened = phrase((n) => n > 0);
  const closed = phrase((n) => n < 0);
  if (opened.length && closed.length)
    return t("Opened {opened}, closed {closed}", { opened: both(opened), closed: both(closed) });
  if (opened.length) return t("Opened {what}", { what: both(opened) });
  if (closed.length) return t("Closed {what}", { what: both(closed) });
  return null;
}

/** @param {TimelineDay[]} days @returns {TimelineEvent[]} oldest first */
export function timelineEvents(days) {
  /** @type {TimelineEvent[]} */
  const events = [];
  // Kept apart and merged by date at the end, so snow comes after the day's other events.
  /** @type {TimelineEvent[]} */
  const snow = [];
  const add = (/** @type {TimelineEvent} */ event) => events.push(event);
  // A change of open lifts and slopes; null without one.
  /** @param {TimelineEvent["kind"]} kind @param {TimelineDay} d @param {TimelineChange} change
   * @param {{ lifts: boolean, slopes: boolean }} [best] */
  const changed = (kind, d, change, best) => {
    const title = changeTitle(change);
    if (!title) return false;
    add({ day: d.day, kind, what: "change", title, change, state: d, best });
    return true;
  };
  // A row in words, with the open numbers when it's open.
  /** @param {TimelineEvent["kind"]} kind @param {TimelineWhat} what @param {TimelineDay} d @param {string} label */
  const said = (kind, what, d, label) =>
    add({ day: d.day, kind, what, title: label, label, state: d.status === "open" ? d : undefined });

  let maxLifts = -1;
  let maxSlopes = -1;
  let lastSnow = 0;
  days.forEach((d, i) => {
    const prev = days[i - 1];
    const next = days[i + 1];
    // The resort's lists.
    if (prev) {
      if (prev.lifts_total !== null && d.lifts_total !== null && prev.lifts_total !== d.lifts_total) {
        const values = { from: prev.lifts_total, to: d.lifts_total };
        const title =
          d.lifts_total > prev.lifts_total
            ? t("The lift list grew from {from} to {to}", values)
            : t("The lift list shrank from {from} to {to}", values);
        add({ day: d.day, kind: "list", what: "list", title, list: { what: "lifts", ...values } });
      }
      if (prev.slopes_total !== null && d.slopes_total !== null && prev.slopes_total !== d.slopes_total) {
        const values = { from: prev.slopes_total, to: d.slopes_total };
        const title =
          d.slopes_total > prev.slopes_total
            ? t("The slope list grew from {from} to {to}", values)
            : t("The slope list shrank from {from} to {to}", values);
        add({ day: d.day, kind: "list", what: "list", title, list: { what: "slopes", ...values } });
      }
    }
    if (d.status === "open") {
      const liftsHigh = maxLifts >= 0 && d.lifts_open !== null && d.lifts_open > maxLifts;
      const slopesHigh = maxSlopes >= 0 && d.slopes_open !== null && d.slopes_open > maxSlopes;
      const best = { lifts: liftsHigh, slopes: slopesHigh };
      if (!prev) {
        said("open", "tracked", d, t("Already open when we started tracking it"));
      } else if (prev.status !== "open") {
        // Reopening after one closed day is a small change, unless it's a new high.
        if (days[i - 2]?.status === "open" && !liftsHigh && !slopesHigh) said("minor", "reopen", d, t("Open again"));
        else if (maxLifts < 0) said(liftsHigh || slopesHigh ? "high" : "open", "season", d, t("Opened for the season"));
        else said(liftsHigh || slopesHigh ? "high" : "open", "reopen", d, t("Open again"));
      } else if (!(liftsHigh || slopesHigh) || !changed("high", d, timelineChange(d, prev), best)) {
        changed("minor", d, timelineChange(d, prev));
      }
      maxLifts = Math.max(maxLifts, d.lifts_open ?? 0);
      maxSlopes = Math.max(maxSlopes, d.slopes_open ?? 0);
    } else if (prev?.status === "open") {
      // One closed day between open days: minor. The last day can't tell yet, so it counts as closed.
      if (next?.status === "open") said("minor", "closed_day", d, t("Closed for a day"));
      else said("closed", "closed", d, t("Closed|resort"));
    }
    // Fresh snow, once per value: sources keep the last snowfall for days.
    if (d.fresh >= TIMELINE_SNOW_CM && d.fresh !== lastSnow) {
      snow.push({
        day: d.day,
        kind: "snow",
        what: "snow",
        title: t("{n} cm of fresh snow", { n: d.fresh }),
        snow: d.fresh,
      });
    }
    lastSnow = d.fresh;
  });
  // Stable: on the same day, snow comes after the day's other events (above them, newest first).
  return [...events, ...snow].sort((a, b) => a.day.localeCompare(b.day));
}

/**
 * A lift on one day: `open` when any run of the day had it open (as a resort's day), else its status after the day's
 * last run; `opened` the time of the day's first run that had it open.
 * @typedef {{ status: "open"|"closed"|"preparation", opened: string|null }} LiftDay
 * @typedef {{ lift: LiftHistoryLift, days: Map<string, LiftDay> }} LiftDays
 */

// Each lift's days, from the resort's lift history (history/<country>/<id>.lifts.json) and its runs' times (the
// history file's): a day for each day with a run, from the lift's first status to the run that last listed it. A
// status holds until it changes; a change is at the run that saw it, so a lift open the evening before and closed
// at the morning's run was closed all day. A change's time is its run's, or (filled in from the data branch's
// history) a few minutes after it: it counts at the last run before.
/** @param {LiftHistory} history @param {string[]} runTimes @returns {LiftDays[]} */
export function liftDays(history, runTimes) {
  /** @type {Map<string, string>} the day's first run */
  const firstRun = new Map();
  for (const time of runTimes) {
    const day = VIENNA_DAY.format(new Date(time));
    const kept = firstRun.get(day);
    if (!kept || Date.parse(time) < Date.parse(kept)) firstRun.set(day, time);
  }
  const days = [...firstRun.keys()].sort();
  const runs = runTimes.map((t) => [Date.parse(t), t]).sort((a, b) => Number(a[0]) - Number(b[0]));
  // The run a change was seen in: the last at or before it.
  const runOf = (/** @type {string} */ at) => {
    const ms = Date.parse(at);
    let found = at;
    for (const [time, text] of runs) {
      if (Number(time) > ms) break;
      found = String(text);
    }
    return found;
  };
  /** @type {Map<string, { time: string, day: string, status: LiftDay["status"] }[]>} */
  const changes = new Map(history.lifts.map((l) => [l.id, []]));
  const { time, lift, status } = history.changes;
  time.forEach((at, i) => {
    const run = runOf(at);
    changes.get(lift[i])?.push({ time: run, day: VIENNA_DAY.format(new Date(run)), status: status[i] });
  });
  return history.lifts.map((l) => {
    const list = changes.get(l.id) ?? [];
    const gone = l.last_seen ? VIENNA_DAY.format(new Date(l.last_seen)) : null;
    /** @type {Map<string, LiftDay>} */
    const out = new Map();
    /** @type {LiftDay["status"] | null} */
    let current = null;
    let k = 0;
    for (const day of days) {
      if (!list.length || day < list[0].day || (gone && day > gone)) continue;
      const run = /** @type {string} */ (firstRun.get(day));
      // Open since the day before, and no change before the day's first run.
      const first = list[k]?.day === day ? list[k] : null;
      /** @type {string|null} */
      let opened = current === "open" && (!first || Date.parse(first.time) > Date.parse(run)) ? run : null;
      for (; k < list.length && list[k].day <= day; k++) {
        current = list[k].status;
        if (current === "open") opened ??= list[k].time;
      }
      if (current) out.set(day, { status: opened ? "open" : current, opened });
    }
    return { lift: l, days: out };
  });
}

// The lifts that started and stopped each day: started when open and not the day before, stopped the other way. A
// lift's first day is how it was found, not a change.
/** @param {LiftDays[]} lifts
 * @returns {{ day: string, lift: LiftHistoryLift, what: "started"|"stopped", opened: string|null }[]} oldest first */
export function liftEvents(lifts) {
  /** @type {{ day: string, lift: LiftHistoryLift, what: "started"|"stopped", opened: string|null }[]} */
  const events = [];
  for (const { lift, days } of lifts) {
    /** @type {LiftDay | null} */
    let prev = null;
    for (const [day, d] of days) {
      const open = d.status === "open";
      if (prev && open !== (prev.status === "open"))
        events.push({ day, lift, what: open ? "started" : "stopped", opened: d.opened });
      prev = d;
    }
  }
  return events.sort((a, b) => a.day.localeCompare(b.day));
}

/** @param {string} day YYYY-MM-DD */
export const timelineDate = (day) =>
  dateFormat(LANG === "en" ? "en-GB" : DATE_LOCALE, { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${day}T12:00:00Z`),
  );

// Small icons in the text's colour: a gondola (as in "Lifts by type"), a slope with its flag, a snowflake.
const TIMELINE_ICONS = {
  lifts: LIFT_ICONS.gondola,
  slopes:
    '<path d="M2.5 20.5h19L2.5 7.5z" fill="currentColor" fill-opacity=".25"/><path d="M8 11.3V2.5l6.5 2.7L8 7.8"/>',
  snow: '<path d="M12 12L12 2.5M12 5.8L9.7 3.5M12 5.8L14.3 3.5M12 12L3.8 7.3M6.6 8.9L3.5 9.7M6.6 8.9L5.8 5.8M12 12L3.8 16.8M6.6 15.1L5.8 18.2M6.6 15.1L3.5 14.3M12 12L12 21.5M12 18.2L14.3 20.5M12 18.2L9.7 20.5M12 12L20.2 16.8M17.4 15.1L20.5 14.3M17.4 15.1L18.2 18.2M12 12L20.2 7.2M17.4 8.9L18.2 5.8M17.4 8.9L20.5 9.7"/>',
};
/** @param {keyof typeof TIMELINE_ICONS} name */
function timelineIcon(name) {
  const icon = el("span", { class: "tl-icon", "aria-hidden": "true" });
  icon.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"' +
    ` stroke-linecap="round" stroke-linejoin="round">${TIMELINE_ICONS[name]}</svg>`;
  return icon;
}

// "+2 [lift] −1 [slope]"
/** @param {TimelineChange} change */
function changeChips(change) {
  return /** @type {const} */ (["lifts", "slopes"])
    .filter((what) => change[what])
    .map((what) => {
      const n = change[what];
      return el(
        "span",
        { class: n > 0 ? "tl-chip tl-up" : "tl-chip tl-down" },
        `${n > 0 ? "+" : "−"}${Math.abs(n)}`,
        timelineIcon(what),
      );
    });
}

// "[lift] 12/23 · [slope] 8/33 · 9.3 km", what reached the season's most in bold.
/** @param {TimelineDay} d @param {{ lifts: boolean, slopes: boolean }} [best] */
function stateChips(d, best) {
  const parts = [];
  for (const what of /** @type {const} */ (["lifts", "slopes"])) {
    const open = d[`${what}_open`];
    if (open === null) continue;
    const total = d[`${what}_total`];
    const number = total === null ? `${open}` : `${open}/${total}`;
    parts.push(el("span", { class: "tl-chip" }, timelineIcon(what), best?.[what] ? el("b", {}, number) : number));
  }
  if (d.slopes_open_km) parts.push(el("span", { class: "tl-km" }, `${d.slopes_open_km.toLocaleString(LANG)} km`));
  return parts;
}

/** @param {TimelineEvent} e */
function timelineRow(e) {
  /** @type {(Node|string)[]} */
  let main = [];
  if (e.label) main = [el("span", { class: "tl-label" }, e.label)];
  else if (e.change) main = changeChips(e.change);
  else if (e.list)
    main = [el("span", { class: "tl-chip" }, timelineIcon(e.list.what), `${e.list.from} → ${e.list.to}`)];
  else if (e.snow) main = [el("span", { class: "tl-chip" }, timelineIcon("snow"), `${e.snow} cm`)];
  const state = e.state ? stateChips(e.state, e.best) : [];
  // The row in words: its tooltip, and what screen readers read (the chips are icons).
  const s = e.state;
  const numbers = s && openLine(s, s.lifts_open, s.slopes_open, e.best);
  const words = numbers ? `${e.title}: ${numbers}` : e.title;
  return el(
    "li",
    { class: `tl-${e.kind}`, title: words },
    el("time", { datetime: e.day }, timelineDate(e.day)),
    el("span", { class: "tl-main", "aria-hidden": "true" }, ...main),
    state.length ? el("span", { class: "tl-state", "aria-hidden": "true" }, ...state) : "",
    el("span", { class: "tl-words" }, words),
  );
}

// Lifts shown in "Lifts this season" before "Show all".
const LIFT_SEASON_ROWS = 12;
// Lift names shown in a day's lift row; the rest as "+3" (the row's tooltip, and the lifts card, have them all).
const TIMELINE_LIFTS = 5;
/** @typedef {ReturnType<typeof liftEvents>[number]} LiftEvent */

// A day's lifts that started and stopped: "+3 [lift] −1 [lift]  ▲ Giggijoch ▲ Gaislachkogl I ▼ Hainbachlift".
/** @param {string} day @param {LiftEvent[]} events */
function liftRow(day, events) {
  const started = events.filter((e) => e.what === "started");
  const stopped = events.filter((e) => e.what === "stopped");
  const main = [];
  if (started.length) main.push(el("span", { class: "tl-chip tl-up" }, `+${started.length}`, timelineIcon("lifts")));
  if (stopped.length) main.push(el("span", { class: "tl-chip tl-down" }, `−${stopped.length}`, timelineIcon("lifts")));
  const names = (/** @type {LiftEvent[]} */ list) => list.map((e) => e.lift.name).join(", ");
  const words = [
    started.length ? `${t("Started")}: ${names(started)}` : "",
    stopped.length ? `${t("Stopped")}: ${names(stopped)}` : "",
  ]
    .filter(Boolean)
    .join("; ");
  const items = [...started, ...stopped];
  const shown = items
    .slice(0, TIMELINE_LIFTS)
    .map((e) =>
      el(
        "span",
        { class: `tl-lift ${e.what === "started" ? "tl-up" : "tl-down"}` },
        el("span", { class: "tl-way" }, e.what === "started" ? "▲" : "▼"),
        e.lift.name,
      ),
    );
  if (items.length > TIMELINE_LIFTS) shown.push(el("span", { class: "tl-lift" }, `+${items.length - TIMELINE_LIFTS}`));
  return el(
    "li",
    { class: "tl-lifts", title: words },
    el("time", { datetime: day }, timelineDate(day)),
    el("span", { class: "tl-main", "aria-hidden": "true" }, ...main),
    el("span", { class: "tl-state tl-lift-names", "aria-hidden": "true" }, ...shown),
    el("span", { class: "tl-words" }, words),
  );
}

// Fills the card with the season's events, newest first, folded under its heading; hides it when there are none.
// With the resort's lift history, each day's lifts that started and stopped go under the day's other rows.
/** @param {ResortHistory["runs"]} runs @param {HTMLElement} card @param {LiftHistory | null} [lifts] */
export function timelineCard(runs, card, lifts = null) {
  const events = timelineEvents(timelineDays(runs)).reverse();
  /** @type {Map<string, LiftEvent[]>} */
  const liftsByDay = new Map();
  for (const e of lifts ? liftEvents(liftDays(lifts, runs.time)) : []) {
    liftsByDay.set(e.day, [...(liftsByDay.get(e.day) ?? []), e]);
  }
  if (!events.length && !liftsByDay.size) return card.remove();
  // The rows, newest day first: the day's events, then its lifts.
  /** @type {(() => HTMLElement)[]} */
  const rows = [];
  const days = [...new Set([...events.map((e) => e.day), ...liftsByDay.keys()])].sort().reverse();
  for (const day of days) {
    for (const e of events.filter((x) => x.day === day)) rows.push(() => timelineRow(e));
    const dayLifts = liftsByDay.get(day);
    if (dayLifts) rows.push(() => liftRow(day, dayLifts));
  }
  const list = el("ol", { class: "timeline" }, ...rows.slice(0, TIMELINE_ROWS).map((row) => row()));
  const rest = rows.slice(TIMELINE_ROWS);
  const more = rest.length
    ? el("button", { class: "tl-more", type: "button" }, t("Show all ({n})", { n: rows.length }))
    : "";
  if (more) {
    more.addEventListener("click", () => {
      list.append(...rest.map((row) => row()));
      more.remove();
    });
  }
  const latest = events[0] ?? null;
  // Closed by default: a heading to click, with the latest event beside it.
  const chevron = el("span", { class: "tl-chevron", "aria-hidden": "true" });
  chevron.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"' +
    ' stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
  card.replaceChildren(
    el(
      "details",
      { class: "tl-box" },
      el(
        "summary",
        {},
        el("h2", {}, t("Change history")),
        latest ? el("span", { class: "meta tl-latest" }, `${timelineDate(latest.day)}: ${latest.title}`) : "",
        chevron,
      ),
      list,
      more,
      el(
        "p",
        { class: "meta", style: "margin:10px 0 0" },
        t(
          "Each day against the day before, from our reads during the day: of the day's reads, the one with more open.",
        ),
      ),
    ),
  );
  card.hidden = false;
}

// "Lifts this season": a row per lift with a cell per day (open, closed, in preparation, not listed), how long
// it's been open or closed, and its days open; folded under its heading like the change history. Removed without a
// lift history.
/** @param {LiftHistory | null} history @param {ResortHistory["runs"]} runs @param {HTMLElement} card */
export function liftsCard(history, runs, card) {
  const lifts = history ? liftDays(history, runs.time).filter((l) => l.days.size) : [];
  if (!lifts.length) return card.remove();
  const days = [...new Set(lifts.flatMap((l) => [...l.days.keys()]))].sort();
  const last = /** @type {string} */ (days.at(-1));
  const words = { open: t("open"), closed: t("closed"), preparation: t("in preparation") };
  const rows = lifts.map(({ lift, days: byDay }) => {
    const now = byDay.get(last);
    const open = [...byDay.values()].filter((d) => d.status === "open").length;
    // Since when it's been as it is now (open, or not).
    let since = last;
    if (now) {
      for (const day of [...byDay.keys()].reverse()) {
        const d = /** @type {LiftDay} */ (byDay.get(day));
        if ((d.status === "open") !== (now.status === "open")) break;
        since = day;
      }
    }
    const note = !now
      ? t("no longer listed")
      : now.status === "open"
        ? t("open since {date}", { date: timelineDate(since) })
        : t("closed since {date}", { date: timelineDate(since) });
    const cells = days.map((day) => {
      const d = byDay.get(day);
      return el("span", {
        class: `ls-${d?.status ?? "none"}`,
        title: `${timelineDate(day)}: ${d ? words[d.status] : t("not listed")}`,
      });
    });
    return el(
      "li",
      { class: now?.status === "open" ? "ls-is-open" : "" },
      el("span", { class: "ls-name" }, liftIcon(lift.type), el("span", {}, lift.name)),
      el(
        "span",
        { class: "ls-strip", style: `grid-template-columns:repeat(${days.length},1fr)`, "aria-hidden": "true" },
        ...cells,
      ),
      el("span", { class: "ls-note" }, note, el("small", {}, t("Days open: {n}", { n: open }))),
    );
  });
  const season = el("ol", { class: "lift-season" }, ...rows.slice(0, LIFT_SEASON_ROWS));
  const more =
    rows.length > LIFT_SEASON_ROWS
      ? el("button", { class: "tl-more", type: "button" }, t("Show all ({n})", { n: rows.length }))
      : "";
  if (more) {
    more.addEventListener("click", () => {
      season.append(...rows.slice(LIFT_SEASON_ROWS));
      more.remove();
    });
  }
  const openNow = lifts.filter((l) => l.days.get(last)?.status === "open").length;
  const chevron = el("span", { class: "tl-chevron", "aria-hidden": "true" });
  chevron.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"' +
    ' stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
  card.replaceChildren(
    el(
      "details",
      { class: "tl-box" },
      el(
        "summary",
        {},
        el("h2", {}, t("Lifts this season")),
        el(
          "span",
          { class: "meta tl-latest" },
          t("{open} of {total} lifts open on {date}", { open: openNow, total: lifts.length, date: timelineDate(last) }),
        ),
        chevron,
      ),
      el("div", { class: "ls-days meta" }, el("span", {}, timelineDate(days[0])), el("span", {}, timelineDate(last))),
      season,
      more,
      el(
        "p",
        { class: "meta", style: "margin:10px 0 0" },
        t(
          "Lift by lift since {date}, from our reads during the day: a lift is open on a day when any read had it open.",
          {
            date: timelineDate(days[0]),
          },
        ),
      ),
    ),
  );
  card.hidden = false;
}
