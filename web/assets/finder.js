// finder.html: the resorts we follow ranked for a trip, by when and how long it is, who skis, where, and what matters
// most (DEVELOPMENT.md "Resort finder"). A draft, drawn in the browser only. The ranking is finder-core.js's
// (FinderCore), which the apps run too; this is the page: the data fetched, the questions, the panel and the cards,
// the whys in the visitor's language.

import { loadElevations, loadGroups, loadIndex, resortKey, resortPath, weatherPath } from "./data.js";
import { el } from "./dom.js";
import { fold } from "./format.js";
import { countryName, DATE_LOCALE, dateFormat, LANG, t } from "./i18n.js";
import { comparePage, resortPage } from "./pages.js";
// The header's pin ("My region"), on every page.
import "./home-place.js";

const page = /** @type {HTMLElement} */ (document.getElementById("page"));

const { WEIGHTS, DEFAULT_WEIGHTS, MAX_DAYS, addDays } = FinderCore;
// How many results are shown at first, and more at each "Show more".
const SHOWN = 20;

const CRITERIA = {
  level: t("Slopes for you"),
  snow: t("Sure snow"),
  size: t("Size"),
  sun: t("Sunshine"),
  powder: t("Fresh snow"),
  wind: t("Wind"),
  now: t("Open now"),
  season: t("Season"),
  high: t("Not too high"),
  mild: t("Weather for kids"),
};

// --- helpers ------------------------------------------------------------------------------------------------------

const number = (/** @type {number} */ n) => n.toLocaleString(DATE_LOCALE, { maximumFractionDigits: 0 });
// Today's date in Vienna (as the Today page and the apps): the core counts the trip's days from it.
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna" }).format(new Date());
const firstDay = () => FinderCore.firstDay(today());
const nextSaturday = () => FinderCore.nextSaturday(today());
/** A day as "Sat 12 Dec". @param {string} day */
const dayName = (day) =>
  dateFormat(DATE_LOCALE, { weekday: "short", day: "numeric", month: "short" }).format(new Date(`${day}T12:00:00`));

/** A trip's days: "Sat 12 Dec", or "Sat 12 Dec – Mon 14 Dec". @param {{ start: string, end: string }} w */
const daysName = (w) => (w.end > w.start ? `${dayName(w.start)} – ${dayName(w.end)}` : dayName(w.start));

// A why in the visitor's language: its numbers formatted, its days named, the whys in it translated.
/** @param {Why} why @returns {string} */
const say = (why) =>
  t(
    why.key,
    Object.fromEntries(
      Object.entries(why.params).map(([name, value]) => [
        name,
        typeof value === "number"
          ? number(value)
          : typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
            ? dayName(value)
            : typeof value === "object" && value
              ? say(value)
              : value,
      ]),
    ),
  );

// --- the data -----------------------------------------------------------------------------------------------------

/** @param {string} url */
async function json(url) {
  const response = await fetch(url);
  return response.ok ? response.json() : null;
}

/** @type {Map<string, Promise<Resort | null>>} */
const resorts = new Map();
// A resort's own file, for the season it announced (index.json doesn't have it).
/** @param {IndexResort} r */
function resortOf(r) {
  const key = resortKey(r);
  if (!resorts.has(key))
    resorts.set(
      key,
      json(resortPath(r)).catch(() => null),
    );
  return /** @type {Promise<Resort | null>} */ (resorts.get(key));
}

/** @type {Map<string, Promise<ResortWeather | null>>} */
const forecasts = new Map();
/** @param {IndexResort} r */
function forecastOf(r) {
  const key = resortKey(r);
  if (!forecasts.has(key))
    forecasts.set(
      key,
      json(weatherPath(r)).catch(() => null),
    );
  return /** @type {Promise<ResortWeather | null>} */ (forecasts.get(key));
}

// --- the filters --------------------------------------------------------------------------------------------------

// The trip's questions start unanswered (no days, no levels: 0 and empty), and no resort is ranked until they are.
// The filters as the map has them (map.js): the countries chosen whole, and some regions of others,
// "<country>:<region>"; and in the address by the same names, finder.html?country=at&region=fr:Savoie&status=open.
/**
 * @typedef {{
 *   soon: boolean, from: string, to: string, days: number, levels: Set<string>, countries: Set<string>,
 *   regions: Set<string>,
 *   weights: Record<string, number>, size: string, kids: boolean, open: boolean
 * }} TripFilter
 */

// The answers as the core takes them, the sets as lists.
/** @param {TripFilter} filter @returns {TripAnswers} */
const answersOf = (filter) => ({
  ...filter,
  levels: [...filter.levels],
  countries: [...filter.countries],
  regions: [...filter.regions],
});

const DAYS = /** @type {[number, string][]} */ ([
  [1, t("A day")],
  [3, t("A weekend")],
  [7, t("A week")],
]);
const LEVEL_LABELS = /** @type {Record<string, string>} */ ({
  beginner: t("Beginners"),
  intermediate: t("Intermediates"),
  advanced: t("Advanced"),
  expert: t("Experts"),
});
const SIZES = /** @type {[string, string, string][]} */ ([
  ["small", t("Cozy"), t("Up to about 40 km of slopes")],
  ["any", t("Enough"), t("As much as the trip's length wants")],
  ["big", t("Big"), t("The more km of slopes, the better")],
]);
// Who's going: a choice of the levels, the size and what matters, for a kind of trip; then each can be changed.
// One is pressed while the levels and the size are its own; "with kids" while the trip is with kids (kids=1), which
// also ranks glaciers low, and pressed again is no longer.
const GROUPS = FinderCore.GROUPS.map((group) => ({ ...group, label: say(group.label), about: say(group.about) }));
// The kind of trip the filter is: with kids while it's set, else the one whose levels and size it has.
/** @param {TripFilter} filter */
const groupOf = (filter) =>
  GROUPS.find((group) =>
    group.kids
      ? filter.kids
      : !filter.kids &&
        filter.size === group.size &&
        filter.levels.size === group.levels.length &&
        group.levels.every((l) => filter.levels.has(l)),
  );
/** @param {TripFilter} filter @param {(typeof GROUPS)[number]} group */
function chooseGroup(filter, group) {
  filter.levels = new Set(group.levels);
  filter.size = group.size;
  filter.kids = group.kids;
  Object.assign(filter.weights, group.weights);
}

// The priorities and size for levels picked one by one, as the kind of trip they're nearest: beginners without the
// advanced, as with kids (sunshine, a cozy resort); the advanced without beginners, as advanced friends (fresh snow,
// a big one); else as a mixed group.
/** @param {TripFilter} filter */
function levelDefaults(filter) {
  const group = FinderCore.nearestGroup([...filter.levels]);
  filter.size = group.size;
  Object.assign(filter.weights, group.weights);
}

const WEIGHT_CRITERIA = /** @type {Record<string, string>} */ ({
  snow: t("Sure snow"),
  powder: t("Fresh snow"),
  sun: t("Sunshine"),
});
// The choices of a priority, short enough for a row: doesn't matter, matters, very important.
const WEIGHT_CHOICES = [
  ["–", t("doesn't matter")],
  [t("matters"), t("matters")],
  [t("a lot"), t("very important")],
];

/** The filter in an address's parameters (the page's, by default). @returns {TripFilter} */
function readFilter(params = new URLSearchParams(location.search)) {
  const list = (/** @type {string} */ name) => (params.get(name) ?? "").split(",").filter(Boolean);
  const from = params.get("from") ?? "";
  /** @type {Record<string, number>} */
  const weights = {};
  for (const [key, fallback] of Object.entries(DEFAULT_WEIGHTS)) {
    const value = Number(params.get(key) ?? fallback);
    weights[key] = value >= 0 && value < WEIGHTS.length ? value : fallback;
  }
  const days = Number(params.get("days"));
  const levels = list("level").filter((level) => LEVEL_LABELS[level]);
  const isDay = (/** @type {string} */ day) => /^\d{4}-\d{2}-\d{2}$/.test(day);
  const start = isDay(from) ? from : nextSaturday();
  const to = params.get("to") ?? "";
  return {
    soon: !isDay(from),
    from: start,
    // A weekend at first; at most MAX_DAYS.
    to: isDay(to) && to >= start && to <= addDays(start, MAX_DAYS - 1) ? to : addDays(start, 1),
    days: DAYS.some(([n]) => n === days) ? days : 0,
    levels: new Set(levels),
    // Country codes only: anything else would stop the page in countryName().
    countries: new Set(list("country").filter((c) => /^[a-z]{2}$/.test(c))),
    regions: new Set(params.getAll("region")),
    weights,
    size: SIZES.some(([key]) => key === params.get("size")) ? /** @type {string} */ (params.get("size")) : "any",
    kids: params.get("kids") === "1",
    open: params.get("status") === "open",
  };
}

/** @param {TripFilter} filter */
function writeFilter(filter) {
  const params = new URLSearchParams();
  if (filter.soon) {
    if (filter.days) params.set("days", String(filter.days));
  } else {
    params.set("from", filter.from);
    params.set("to", filter.to);
  }
  if (filter.levels.size) params.set("level", [...filter.levels].join(","));
  if (filter.countries.size) params.set("country", [...filter.countries].join(","));
  for (const region of filter.regions) params.append("region", region);
  for (const key of Object.keys(DEFAULT_WEIGHTS)) params.set(key, String(filter.weights[key]));
  if (filter.size !== "any") params.set("size", filter.size);
  if (filter.kids) params.set("kids", "1");
  if (filter.open) params.set("status", "open");
  history.replaceState(history.state, "", `${location.pathname}?${params}`);
}

/** @param {string} className @param {any} text @param {() => void} onClick */
function button(className, text, onClick) {
  const node = el("button", { type: "button", class: className }, text);
  node.addEventListener("click", onClick);
  return node;
}

// A row of buttons, one pressed: the choices as [value, label, title?].
/** @param {HTMLElement} group @param {[any, string, string?][]} choices @param {() => any} current @param {(value: any) => void} choose */
function segment(group, choices, current, choose) {
  const buttons = choices.map(([value, label, title]) => {
    const node = button("", label, () => choose(value));
    if (title) node.title = title;
    group.append(node);
    return /** @type {[any, HTMLElement]} */ ([value, node]);
  });
  return () => {
    for (const [value, node] of buttons) node.setAttribute("aria-pressed", String(value === current()));
  };
}

// The panel, drawn once; each change calls apply, and what it returns redraws the panel's state.
/** @param {TripFilter} filter @param {Candidate[]} all @param {() => void} apply */
function filterPanel(filter, all, apply) {
  /** @type {(() => void)[]} */
  const updates = [];
  const byId = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

  // When: last minute, for so many days; or from one day to another. Each end keeps the other on its side: a start
  // after the end moves the end, and the other way round.
  const from = /** @type {HTMLInputElement} */ (byId("from"));
  const to = /** @type {HTMLInputElement} */ (byId("to"));
  from.addEventListener("change", () => {
    if (from.value) filter.from = from.value;
    if (filter.to < filter.from) filter.to = filter.from;
    apply();
  });
  to.addEventListener("change", () => {
    if (to.value) filter.to = to.value;
    if (filter.to < filter.from) filter.from = filter.to;
    apply();
  });
  updates.push(() => {
    from.value = filter.from;
    to.value = filter.to;
    from.min = firstDay();
    to.min = filter.from;
    byId("days-row").hidden = !filter.soon;
  });
  updates.push(
    segment(
      byId("when"),
      [
        [true, t("Last minute")],
        [false, t("Dates")],
      ],
      () => filter.soon,
      (soon) => {
        filter.soon = soon;
        apply();
      },
    ),
    () => {
      byId("date-row").hidden = filter.soon;
      byId("when-hint").hidden = !filter.soon;
    },
  );

  // How long.
  updates.push(
    segment(
      byId("days"),
      DAYS,
      () => filter.days,
      (days) => {
        filter.days = days;
        apply();
      },
    ),
  );

  // Who's going: a kind of trip sets the levels, the size and what matters.
  const groups = byId("groups");
  for (const group of GROUPS) {
    const pressed = () => (group.kids ? filter.kids : groupOf(filter) === group);
    const chip = button("chip", group.label, () => {
      if (group.kids && filter.kids) filter.kids = false;
      else chooseGroup(filter, group);
      apply();
    });
    groups.append(chip);
    updates.push(() => chip.setAttribute("aria-pressed", String(pressed())));
  }

  // Who's skiing: any of the levels (none is the question unanswered).
  const levels = byId("levels");
  for (const [level, label] of Object.entries(LEVEL_LABELS)) {
    const chip = button("chip", label, () => {
      if (filter.levels.has(level)) filter.levels.delete(level);
      else filter.levels.add(level);
      apply();
    });
    levels.append(chip);
    updates.push(() => chip.setAttribute("aria-pressed", String(filter.levels.has(level))));
  }

  // Countries, each with its regions under it, as on the map: a country chosen whole is in filter.countries; some
  // of its regions, in filter.regions (a country with all its regions chosen goes back to being chosen whole). The
  // counts are of the resorts the other filters leave.
  /** @type {Map<string, Candidate[]>} */
  const byCountry = new Map();
  for (const c of all) byCountry.set(c.r.country, [...(byCountry.get(c.r.country) ?? []), c]);
  const countries = [...byCountry.keys()].sort((a, b) => countryName(a).localeCompare(countryName(b), LANG));
  const counted = (/** @type {Candidate} */ c) => !filter.open || c.r.status === "open";
  const places = byId("places");
  const search = /** @type {HTMLInputElement} */ (byId("place-search"));
  /** @type {{ row: HTMLElement, text: string, regions: { row: HTMLElement, text: string }[], open: (on?: boolean) => void }[]} */
  const rows = [];
  for (const country of countries) {
    const members = byCountry.get(country) ?? [];
    const regions = [...new Set(members.map((c) => c.r.region ?? ""))].sort((a, b) => a.localeCompare(b, LANG));
    const regionKeys = regions.map((region) => `${country}:${region}`);
    const box = /** @type {HTMLInputElement} */ (el("input", { type: "checkbox" }));
    const count = el("span", { class: "count" });
    const expand = el("button", {
      type: "button",
      class: "expand",
      "aria-expanded": "false",
      "aria-label": t("Regions of {country}", { country: countryName(country) }),
    });
    const list = el("ul", { class: "regions" });
    list.hidden = true;
    /** @param {boolean} [on] */
    const open = (on = list.hidden) => {
      list.hidden = !on;
      expand.setAttribute("aria-expanded", String(on));
    };
    expand.addEventListener("click", () => {
      open();
      if (!list.hidden) places.scrollTo({ top: row.offsetTop - places.offsetTop, behavior: "smooth" });
    });
    box.addEventListener("change", () => {
      for (const key of regionKeys) filter.regions.delete(key);
      box.checked ? filter.countries.add(country) : filter.countries.delete(country);
      apply();
    });
    const regionRows = regions.map((region, i) => {
      const key = regionKeys[i];
      const regionBox = /** @type {HTMLInputElement} */ (el("input", { type: "checkbox" }));
      const regionCount = el("span", { class: "count" });
      regionBox.addEventListener("change", () => {
        if (filter.countries.delete(country)) for (const other of regionKeys) filter.regions.add(other);
        regionBox.checked ? filter.regions.add(key) : filter.regions.delete(key);
        if (regionKeys.every((k) => filter.regions.has(k))) {
          for (const k of regionKeys) filter.regions.delete(k);
          filter.countries.add(country);
        }
        apply();
      });
      const regionRow = el(
        "li",
        {},
        el("label", {}, regionBox, el("span", { class: "name" }, region || t("Other"))),
        regionCount,
      );
      list.append(regionRow);
      updates.push(() => {
        regionBox.checked = filter.countries.has(country) || filter.regions.has(key);
        regionCount.textContent = String(members.filter((c) => (c.r.region ?? "") === region && counted(c)).length);
      });
      return { row: regionRow, text: fold(region) };
    });
    const row = el(
      "li",
      {},
      el(
        "div",
        { class: "place" },
        el(
          "label",
          {},
          box,
          el("span", { class: "flag", "data-country": country, "aria-hidden": "true" }),
          el("span", { class: "name" }, countryName(country)),
        ),
        count,
        expand,
      ),
      list,
    );
    places.append(row);
    rows.push({ row, text: fold(countryName(country)), regions: regionRows, open });
    updates.push(() => {
      const some = regionKeys.some((k) => filter.regions.has(k));
      box.checked = filter.countries.has(country);
      box.indeterminate = !box.checked && some;
      count.textContent = String(members.filter(counted).length);
      if (some) open(true);
    });
  }
  // The search narrows the list: a country that matches with all its regions (closed), otherwise the regions that
  // match, under their country.
  search.addEventListener("input", () => {
    const wanted = fold(search.value.trim());
    for (const { row, text, regions, open } of rows) {
      const whole = !wanted || text.includes(wanted);
      let any = false;
      for (const region of regions) {
        const match = whole || region.text.includes(wanted);
        region.row.hidden = !match;
        any ||= match;
      }
      row.hidden = !any;
      open(Boolean(wanted) && !whole);
    }
    if (!wanted) for (const update of updates) update();
  });

  // The size of the resort.
  updates.push(
    segment(
      byId("size"),
      SIZES,
      () => filter.size,
      (value) => {
        filter.size = value;
        apply();
      },
    ),
  );

  // What matters: a row for each, with its three choices.
  const weights = byId("weights");
  for (const [key, label] of Object.entries(WEIGHT_CRITERIA)) {
    const group = el("div", { class: "seg", role: "group", "aria-label": label });
    weights.append(el("div", { class: "weight" }, el("span", {}, label), group));
    updates.push(
      segment(
        group,
        WEIGHT_CHOICES.map(([short, title], i) => /** @type {[number, string, string]} */ ([i, short, title])),
        () => filter.weights[key],
        (value) => {
          filter.weights[key] = value;
          apply();
        },
      ),
    );
  }

  // Status: only the resorts open now.
  const openChip = button("chip", "", () => {
    filter.open = !filter.open;
    apply();
  });
  openChip.append(el("span", { class: "dot", style: "--c: var(--open)" }), t("Open now"));
  byId("status").append(openChip);
  updates.push(() => openChip.setAttribute("aria-pressed", String(filter.open)));

  // The answers on the panel's button (a phone's): when, who, where.
  const summary = byId("trip-summary");
  updates.push(() => {
    const when = filter.soon
      ? (DAYS.find(([n]) => n === filter.days)?.[1] ?? "")
      : daysName({ start: filter.from, end: filter.to });
    const who = groupOf(filter)?.label ?? [...filter.levels].map((level) => LEVEL_LABELS[level]).join(", ");
    const places = [
      ...[...filter.countries].map((country) => countryName(country)),
      ...[...filter.regions].map((key) => key.slice(key.indexOf(":") + 1) || t("Other")),
    ];
    const where = places.length > 2 ? `${places[0]} +${places.length - 1}` : places.join(", ");
    summary.textContent = [when, who, where].filter(Boolean).join(" · ");
  });

  return () => {
    for (const update of updates) update();
  };
}

// --- the results --------------------------------------------------------------------------------------------------

/** @param {number} score */
const bar = (score) => {
  const node = el("span", { class: "bar" }, el("span"));
  /** @type {HTMLElement} */ (node.firstChild).style.width = `${Math.round(100 * score)}%`;
  return node;
};

// The score in a ring that fills as far as it goes.
/** @param {number} score */
function ring(score) {
  const points = Math.round(100 * score);
  const node = el("span", { class: "score", title: t("How well it suits the trip") }, el("b", {}, String(points)));
  node.style.setProperty("--p", `${points}%`);
  return node;
}

/** @param {Ranked} x @param {number} place @param {Trip} trip */
function card(x, place, trip) {
  const { r } = x.c;
  const where = [countryName(r.country), r.region].filter(Boolean).join(" · ");
  const rows = Object.entries(x.parts)
    .filter(
      ([key]) =>
        key === "level" ||
        key === "size" ||
        key === "high" ||
        key === "mild" ||
        key === "season" ||
        key === "now" ||
        key === "wind" ||
        trip.weights[key],
    )
    .map(([key, part]) =>
      el(
        "li",
        {},
        el("span", { class: "label" }, CRITERIA[/** @type {keyof typeof CRITERIA} */ (key)]),
        part.score === null ? el("span", { class: "bar none" }) : bar(part.score),
        el("span", { class: "why" }, part.score === null ? t("no data") : (part.why ?? []).map(say).join(", ")),
      ),
    );
  return el(
    "li",
    { class: "result card" },
    el(
      "div",
      { class: "result-head" },
      el("span", { class: "place" }, String(place)),
      el(
        "div",
        { class: "result-name" },
        el("a", { href: resortPage(r) }, r.name),
        el("small", {}, el("span", { class: "flag", "data-country": r.country, "aria-hidden": "true" }), where),
      ),
      trip.soon && x.weather ? el("span", { class: "best-day" }, daysName(x.weather)) : "",
      ring(x.score),
    ),
    x.c.linked
      ? el(
          "p",
          { class: "hint" },
          t("Part of {name}: {n} resorts on one pass", { name: x.c.linked.name, n: x.c.linked.members }),
        )
      : "",
    el("ul", { class: "parts" }, ...rows),
    x.unknown ? el("p", { class: "hint" }, t("Some of it isn't on the map: ranked a little lower for it.")) : "",
  );
}

/** @param {Ranked[]} list @param {Trip} trip @param {boolean} checking @param {() => void} more @param {number} [closed] */
function render(list, trip, checking, more, closed = 0) {
  const shown = list.slice(0, showing);
  const top = shown.slice(0, 3).map((x) => resortKey(x.c.r));
  const rest = Math.min(SHOWN, list.length - shown.length);
  page.replaceChildren(
    el(
      "div",
      { class: "results-head" },
      el(
        "p",
        { class: "muted" },
        t("{shown} of {n} resorts", { shown: shown.length, n: list.length }),
        checking ? ` · ${t("checking the forecast and the season…")}` : "",
        closed ? ` · ${t("{n} closed on those days left out", { n: closed })}` : "",
      ),
      top.length > 1
        ? el("a", { class: "pill", href: comparePage(top) }, t("Compare the top {n}", { n: top.length }))
        : "",
    ),
    shown.length
      ? el("ol", { class: "results" }, ...shown.map((x, i) => card(x, i + 1, trip)))
      : el("p", {}, t("No resort matches: try more countries or regions.")),
    rest > 0 ? button("pill more", t("Show {n} more", { n: rest }), more) : "",
  );
}

// The questions a trip needs answered before the resorts are ranked for it, each with whether it is.
/** @param {TripFilter} filter @returns {[string, boolean][]} */
const questions = (filter) => [
  [t("When, and for how long"), !filter.soon || filter.days > 0],
  [t("Who's skiing"), filter.levels.size > 0],
];
const answered = (/** @type {TripFilter} */ filter) => questions(filter).every(([, done]) => done);

// In the results' place until then: the questions, those answered ticked.
/** @param {TripFilter} filter */
function ask(filter) {
  page.replaceChildren(
    el(
      "div",
      { class: "ask" },
      el("h2", {}, t("A few questions first")),
      el("p", { class: "muted" }, t("Answer them in “Your trip”, and we rank the resorts for it.")),
      el(
        "ul",
        {},
        ...questions(filter).map(([question, done]) =>
          el("li", done ? { class: "done" } : {}, el("span", { class: "tick", "aria-hidden": "true" }), question),
        ),
      ),
    ),
  );
}

// --- the questions first ------------------------------------------------------------------------------------------

// A visitor without answers (no when, no levels in the address) gets the questions one at a time, in place of the
// panel and the results: when, who, where. Then done() shows the results, and the panel changes the answers.
/** @param {TripFilter} filter @param {Candidate[]} all @param {() => void} done */
function questionsFirst(filter, all, done) {
  const box = /** @type {HTMLElement} */ (document.getElementById("wizard"));
  const layout = /** @type {HTMLElement} */ (document.getElementById("finder-layout"));
  const STEPS = 4;
  let first = true;
  /** @param {number} n @param {(() => void) | null} back @param {string} title @param {...any} body */
  const show = (n, back, title, ...body) => {
    const heading = el("h2", { tabindex: "-1" }, title);
    box.replaceChildren(
      el("p", { class: "step" }, t("Question {n} of {total}", { n, total: STEPS })),
      heading,
      ...body,
      back ? button("back", t("← Back"), back) : "",
    );
    // After an answer the next question takes the focus, and comes into view on a phone.
    if (!first) {
      heading.focus({ preventScroll: true });
      if (box.getBoundingClientRect().top < 0) box.scrollIntoView({ block: "start" });
    }
    first = false;
  };
  /** @param {string} label @param {string} about @param {() => void} pick */
  const option = (label, about, pick) => {
    const node = button("option", "", pick);
    node.append(el("b", {}, label), about ? el("span", {}, about) : "");
    return node;
  };
  /** @param {string} label @param {() => void} next */
  const nextButton = (label, next) => button("next", label, next);

  const when = () =>
    show(
      1,
      null,
      t("When are you going?"),
      el(
        "div",
        { class: "options" },
        ...[
          [1, t("For a day"), t("The best day of the next two weeks, by the forecast")],
          [3, t("For the weekend"), daysName({ start: nextSaturday(), end: addDays(nextSaturday(), 1) })],
          [7, t("For a week"), t("The best days of the next two weeks, by the forecast")],
        ].map(([days, label, about]) =>
          option(/** @type {string} */ (label), /** @type {string} */ (about), () => {
            filter.soon = true;
            filter.days = /** @type {number} */ (days);
            who();
          }),
        ),
        option(t("I have dates"), t("Up to two weeks"), dates),
      ),
    );

  const dates = () => {
    const from = /** @type {HTMLInputElement} */ (el("input", { type: "date", value: filter.from, min: firstDay() }));
    const to = /** @type {HTMLInputElement} */ (el("input", { type: "date", value: filter.to, min: filter.from }));
    // Each end keeps the other on its side, and the trip within MAX_DAYS.
    from.addEventListener("change", () => {
      if (!from.value) return;
      to.min = from.value;
      if (to.value < from.value) to.value = from.value;
      if (to.value > addDays(from.value, MAX_DAYS - 1)) to.value = addDays(from.value, MAX_DAYS - 1);
    });
    to.addEventListener("change", () => {
      if (to.value && to.value < from.value) from.value = to.value;
    });
    show(
      1,
      when,
      t("When are you going?"),
      el(
        "div",
        { class: "dates" },
        el("label", {}, el("span", {}, t("From")), from),
        el("label", {}, el("span", {}, t("To")), to),
      ),
      nextButton(t("Next"), () => {
        if (!from.value || !to.value) return;
        filter.soon = false;
        filter.from = from.value;
        const last = addDays(from.value, MAX_DAYS - 1);
        filter.to = [to.value, last].sort()[0];
        who();
      }),
    );
  };

  const who = () =>
    show(
      2,
      when,
      t("Who's going?"),
      el(
        "div",
        { class: "options" },
        ...GROUPS.map((group) =>
          option(group.label, group.about, () => {
            chooseGroup(filter, group);
            matters();
          }),
        ),
        option(t("I'll pick the levels"), t("Who's skiing, from beginners to experts"), levels),
      ),
    );

  const levels = () => {
    filter.kids = false;
    const next = nextButton(t("Next"), () => {
      levelDefaults(filter);
      matters();
    });
    const chips = Object.entries(LEVEL_LABELS).map(([level, label]) => {
      const chip = button("chip", label, () => {
        if (filter.levels.has(level)) filter.levels.delete(level);
        else filter.levels.add(level);
        draw();
      });
      return /** @type {[string, HTMLElement]} */ ([level, chip]);
    });
    const draw = () => {
      for (const [level, chip] of chips) chip.setAttribute("aria-pressed", String(filter.levels.has(level)));
      /** @type {HTMLButtonElement} */ (next).disabled = !filter.levels.size;
    };
    show(
      2,
      who,
      t("Who's skiing?"),
      el("p", { class: "muted" }, t("Pick more than one for a mixed group: a resort then has to suit everyone.")),
      el("div", { class: "chips" }, ...chips.map(([, chip]) => chip)),
      next,
    );
    draw();
  };

  // What matters: the priorities, the resort's size and whether it's open now, as the panel has them, already set by
  // who's going (chooseGroup() or levelDefaults()).
  const matters = () => {
    /** @type {(() => void)[]} */
    const draws = [];
    /** @param {string} label @param {[any, string, string?][]} choices @param {() => any} current @param {(value: any) => void} choose */
    const row = (label, choices, current, choose) => {
      const group = el("div", { class: "seg", role: "group", "aria-label": label });
      draws.push(
        segment(group, choices, current, (value) => {
          choose(value);
          draw();
        }),
      );
      return el("div", { class: "weight" }, el("span", {}, label), group);
    };
    const sizeAbout = el("p", { class: "hint" });
    const openChip = button("chip", "", () => {
      filter.open = !filter.open;
      draw();
    });
    openChip.append(el("span", { class: "dot", style: "--c: var(--open)" }), t("Only the resorts open now"));
    const draw = () => {
      for (const update of draws) update();
      sizeAbout.textContent = SIZES.find(([key]) => key === filter.size)?.[2] ?? "";
      openChip.setAttribute("aria-pressed", String(filter.open));
    };
    show(
      3,
      who,
      t("What matters?"),
      el("p", { class: "muted" }, t("Set by who's going: change what you like.")),
      el(
        "div",
        { class: "weights" },
        ...Object.entries(WEIGHT_CRITERIA).map(([key, label]) =>
          row(
            label,
            WEIGHT_CHOICES.map(([, title], i) => /** @type {[number, string]} */ ([i, title])),
            () => filter.weights[key],
            (value) => {
              filter.weights[key] = value;
            },
          ),
        ),
        row(
          t("Resort size"),
          SIZES.map(([key, label]) => /** @type {[string, string]} */ ([key, label])),
          () => filter.size,
          (value) => {
            filter.size = value;
          },
        ),
      ),
      sizeAbout,
      el("div", { class: "chips" }, openChip),
      nextButton(t("Next"), where),
    );
    draw();
  };

  // Where: the countries, and under each one picked its regions, as the panel keeps them: a country whole in
  // filter.countries, some of its regions in filter.regions ("<country>:<region>"), all of them back to whole.
  const where = () => {
    /** @type {Map<string, Map<string, number>>} */
    const counts = new Map();
    for (const c of all) {
      const regions = counts.get(c.r.country) ?? new Map();
      regions.set(c.r.region ?? "", (regions.get(c.r.region ?? "") ?? 0) + 1);
      counts.set(c.r.country, regions);
    }
    const countries = [...counts.keys()].sort((a, b) => countryName(a).localeCompare(countryName(b), LANG));
    const go = nextButton("", () => {
      box.hidden = true;
      layout.hidden = false;
      done();
    });
    /** @param {string} country */
    const regionsOf = (country) => [...filter.regions].filter((key) => key.startsWith(`${country}:`));
    /** @param {string} country */
    const picked = (country) => filter.countries.has(country) || regionsOf(country).length > 0;
    /** @type {(() => void)[]} */
    const draws = [];
    const blocks = [];
    const chips = countries.map((country) => {
      const regions = /** @type {Map<string, number>} */ (counts.get(country));
      const chip = button("chip", "", () => {
        if (picked(country)) {
          filter.countries.delete(country);
          for (const key of regionsOf(country)) filter.regions.delete(key);
        } else filter.countries.add(country);
        draw();
      });
      chip.append(
        el("span", { class: "flag", "data-country": country, "aria-hidden": "true" }),
        countryName(country),
        el("span", { class: "count" }, String([...regions.values()].reduce((x, y) => x + y, 0))),
      );
      draws.push(() => chip.setAttribute("aria-pressed", String(picked(country))));
      // Its regions, once it's picked: the whole country, or the regions pressed.
      if (regions.size > 1) {
        const keys = [...regions.keys()].sort((x, y) => x.localeCompare(y, LANG));
        const whole = button("chip", t("The whole country"), () => {
          for (const key of regionsOf(country)) filter.regions.delete(key);
          filter.countries.add(country);
          draw();
        });
        const regionChips = keys.map((region) => {
          const key = `${country}:${region}`;
          const regionChip = button("chip", "", () => {
            if (filter.regions.has(key)) {
              filter.regions.delete(key);
              if (!regionsOf(country).length) filter.countries.add(country);
            } else {
              filter.countries.delete(country);
              filter.regions.add(key);
              if (regionsOf(country).length === keys.length) {
                for (const k of regionsOf(country)) filter.regions.delete(k);
                filter.countries.add(country);
              }
            }
            draw();
          });
          regionChip.append(region || t("Other"), el("span", { class: "count" }, String(regions.get(region))));
          draws.push(() => regionChip.setAttribute("aria-pressed", String(filter.regions.has(key))));
          return regionChip;
        });
        const block = el(
          "div",
          { class: "regions-of" },
          el(
            "p",
            {},
            el("span", { class: "flag", "data-country": country, "aria-hidden": "true" }),
            t("Regions of {country}", { country: countryName(country) }),
          ),
          el(
            "div",
            {
              class: "chips",
              role: "group",
              "aria-label": t("Regions of {country}", { country: countryName(country) }),
            },
            whole,
            ...regionChips,
          ),
        );
        draws.push(() => {
          block.hidden = !picked(country);
          whole.setAttribute("aria-pressed", String(filter.countries.has(country)));
        });
        blocks.push(block);
      }
      return chip;
    });
    const draw = () => {
      for (const update of draws) update();
      go.textContent =
        filter.countries.size || filter.regions.size ? t("Show the resorts") : t("Show the resorts of all of Europe");
    };
    show(
      4,
      matters,
      t("Where?"),
      el("p", { class: "muted" }, t("All of Europe, or only the countries you pick, and in them the regions.")),
      el("div", { class: "chips countries" }, ...chips),
      ...blocks,
      go,
    );
    draw();
  };

  layout.hidden = true;
  box.hidden = false;
  when();
}

/** @type {Candidate[]} */
let pool = [];
let run = 0;
// How many results are shown: SHOWN more at each "Show more", SHOWN again when a filter changes.
let showing = SHOWN;

/** @param {TripFilter} filter */
async function update(filter) {
  writeFilter(filter);
  const ready = answered(filter);
  /** @type {HTMLButtonElement} */ (document.getElementById("show-results")).disabled = !ready;
  if (!ready) {
    run++;
    ask(filter);
    return;
  }
  const trip = FinderCore.tripOf(answersOf(filter), today());
  const mine = ++run;
  const list = FinderCore.shortlist(pool, trip);
  const more = () => {
    showing += SHOWN;
    update(filter);
  };
  render(list, trip, true, more);
  // The forecast (within its days) and the season of the best few, and of all those shown, then those ranked again.
  const { check, forecast } = FinderCore.toCheck(list, trip, showing);
  const [weathers, files] = await Promise.all([
    Promise.all(check.map((x) => (forecast ? forecastOf(x.c.r) : null))),
    Promise.all(check.map((x) => resortOf(x.c.r))),
  ]);
  if (mine !== run) return;
  const again = FinderCore.rankAgain(
    list,
    trip,
    check,
    Object.fromEntries(check.map((x, i) => [x.c.key, weathers[i]])),
    Object.fromEntries(check.map((x, i) => [x.c.key, files[i]])),
  );
  render(again.list, trip, false, more, again.closed);
}

async function start() {
  const [index, elevations, groups] = await Promise.all([
    loadIndex(),
    /** @type {Promise<Record<string, Elevations>>} */ (loadElevations().catch(() => ({}))),
    loadGroups(),
  ]);
  pool = FinderCore.candidates(index, elevations, groups);
  const filter = readFilter();
  /** @type {() => void} */
  let redraw = () => {};
  const apply = () => {
    showing = SHOWN;
    redraw();
    update(filter);
  };
  redraw = filterPanel(filter, pool, apply);
  // On a phone the panel is closed over the results, as the map's, its button showing the answers; its last button
  // closes it and goes to the results.
  const panel = /** @type {HTMLDetailsElement} */ (document.getElementById("panel"));
  if (matchMedia("(max-width: 800px)").matches) panel.open = false;
  document.getElementById("show-results")?.addEventListener("click", () => {
    panel.open = false;
    panel.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  // The questions first, without answers in the address; "Start over" forgets the answers and asks again.
  const begin = () => questionsFirst(filter, pool, apply);
  document.getElementById("restart")?.addEventListener("click", () => {
    Object.assign(filter, readFilter(new URLSearchParams()));
    writeFilter(filter);
    begin();
    scrollTo({ top: 0 });
  });
  if (answered(filter)) apply();
  else begin();
}

start().catch((error) => page.replaceChildren(el("p", {}, t("Could not load the data ({message})", error))));
