// index.html: one row per resort from json/index.json, with a search by name (or that of its ski area or region),
// country, region and status filters, and sortable columns. Rows start with the most open slopes first.

const tbody = document.querySelector("tbody");
const search = document.getElementById("search");
const searchClear = document.getElementById("search-clear");
closeOnOutside(/** @type {HTMLDetailsElement} */ (document.querySelector(".updated-menu")));
const countryMenuNode = /** @type {HTMLDetailsElement} */ (document.getElementById("country"));
const fnuggCreditLine = document.getElementById("fnugg-credit");
const regionSelect = document.getElementById("region");
const statusGroup = document.getElementById("status");
const count = document.getElementById("count");
// The chosen country's own page (country.html), linked beside the count.
const countryPage = document.getElementById("country-page");
const empty = document.getElementById("empty");
const favoritesSection = document.getElementById("favorites");
const favoriteCards = document.getElementById("fav-cards");
const compareFavorites = /** @type {HTMLAnchorElement} */ (document.getElementById("compare-favs"));
let rows = [];
const values = new Map();
// What the search looks in for each row (resortSearchText: the name, the aliases and the groups' names), so
// "planai", "3 Vallées" or "Dolomiti Superski" finds their resorts. Folded, as the query is.
/** @type {Map<HTMLElement, string>} */
const searchText = new Map();
// Each row's resort, and the line under its name that shows the alias a search found it by.
/** @type {Map<HTMLElement, IndexResort>} */
const resortOf = new Map();
/** @type {Map<HTMLElement, HTMLElement>} */
const aliasLines = new Map();
// The order rows start in, and leave out of the address: the most open slopes first.
const DEFAULT_KEY = "slopes_open",
  DEFAULT_ASCENDING = false;
let key = DEFAULT_KEY,
  ascending = DEFAULT_ASCENDING;
let country = "";
// Statuses chosen with the chips; none chosen shows every resort.
const shownStatuses = new Set();
// Each status chip's count element, by status.
const statusCounts = new Map();
// "More filters": a slider with two handles for each value, as the map's sizes (map.js) and the apps' filters. Kept in
// the address as the map keeps its sizes, by the same names for the same values (lifts and km are the whole area's):
// km=60-, lifts=-20, snow=50-100 (either end left out when open). A resort that doesn't give a value is left out while its
// filter is set. The highest point and vertical drop are the ski tiles' (elevations.json: its lowest and highest
// lift or slope, DEVELOPMENT.md "Ski tiles").
/**
 * @typedef {{ param: string, label: string, unit: string, steps: number[],
 *   get: (r: IndexResort) => number | null | undefined }} Advanced
 */
/** @type {Record<string, { bottom?: number[], top?: number[] }>} */
let elevations = {};
const elevation = (/** @type {IndexResort} */ r, /** @type {"top" | "bottom"} */ end) =>
  elevations[resortKey(r)]?.[end]?.[2] ?? null;
// The sliders go by these steps rather than evenly (most resorts are small, and most snow depths low), and their
// last place is "no upper limit".
/** @type {Advanced[]} */
const ADVANCED = [
  {
    param: "km",
    label: t("Ski area size"),
    unit: "km",
    steps: [0, 5, 10, 20, 40, 60, 100, 150, 200, 300],
    get: (r) => r.slopes?.total_km,
  },
  {
    param: "lifts",
    label: t("All lifts"),
    unit: "",
    steps: [0, 3, 5, 10, 15, 20, 30, 40, 60],
    get: (r) => r.lifts?.total,
  },
  {
    param: "lifts_open",
    label: t("Open lifts"),
    unit: "",
    steps: [0, 1, 3, 5, 10, 15, 20, 30, 40, 60],
    get: (r) => r.lifts?.open,
  },
  {
    param: "km_open",
    label: t("Open slopes"),
    unit: "km",
    steps: [0, 5, 10, 20, 40, 60, 100, 150, 200],
    get: (r) => r.slopes?.open_km,
  },
  {
    param: "snow",
    label: t("Snow on the mountain"),
    unit: "cm",
    steps: [0, 10, 20, 50, 80, 100, 150, 200, 300],
    get: (r) => r.snow.mountain_cm,
  },
  {
    param: "fresh",
    label: t("Fresh snow"),
    unit: "cm",
    steps: [0, 1, 5, 10, 20, 30, 50],
    get: (r) => r.snow.fresh_cm,
  },
  {
    param: "top",
    label: t("Highest point"),
    unit: "m",
    steps: [0, 1000, 1500, 2000, 2500, 3000, 3500],
    get: (r) => elevation(r, "top"),
  },
  {
    param: "drop",
    label: t("Vertical drop"),
    unit: "m",
    steps: [0, 300, 500, 800, 1000, 1500, 2000],
    get: (r) => {
      const top = elevation(r, "top");
      const bottom = elevation(r, "bottom");
      return top !== null && bottom !== null ? top - bottom : null;
    },
  },
];
// Each slider's places [from, to], by param; a filter not set has none.
/** @type {Map<string, [number, number]>} */
const chosenAdvanced = new Map();
const moreToggle = /** @type {HTMLButtonElement} */ (document.getElementById("more-toggle"));
const morePanel = /** @type {HTMLElement} */ (document.getElementById("more-filters"));
const filtersCount = /** @type {HTMLElement} */ (document.getElementById("filters-count"));
const showResults = /** @type {HTMLButtonElement} */ (document.getElementById("show-results"));
// Each filter's way to show its value again (after "Clear" or a chip's ×).
/** @type {(() => void)[]} */
const advancedUpdates = [];

/** @param {IndexResort} r */
function matchesAdvanced(r) {
  for (const f of ADVANCED) {
    const range = chosenAdvanced.get(f.param);
    if (!range) continue;
    const v = f.get(r);
    const [low, high] = range;
    if (!present(v) || v < f.steps[low] || (high < f.steps.length && v > f.steps[high])) return false;
  }
  return true;
}

// "any", "50+ cm", "≤ 100 cm" or "50–100 cm".
/** @param {Advanced} f @param {[number, number]} [range] */
function rangeText(f, [low, high] = [0, f.steps.length]) {
  const n = (/** @type {number} */ i) => f.steps[i].toLocaleString(DATE_LOCALE);
  const unit = f.unit ? ` ${f.unit}` : "";
  if (high === f.steps.length) return low ? `${n(low)}+${unit}` : t("any");
  return low ? `${n(low)}–${n(high)}${unit}` : `≤ ${n(high)}${unit}`;
}

// A range from the address: "50-", "-100", "50-100", or a bare "50" (from 50); null when it isn't on the steps.
/** @param {Advanced} f @param {string | null} text @returns {[number, number] | null} */
function readRange(f, text) {
  if (!text) return null;
  const [from, to] = text.includes("-") ? text.split("-") : [text, ""];
  const low = from ? f.steps.indexOf(Number(from)) : 0;
  const high = to ? f.steps.indexOf(Number(to)) : f.steps.length;
  return low >= 0 && high > low && (low > 0 || high < f.steps.length) ? [low, high] : null;
}

/** @param {Advanced} f @param {[number, number]} range */
const writeRange = (f, [low, high]) => `${low ? f.steps[low] : ""}-${high < f.steps.length ? f.steps[high] : ""}`;

/** @param {Advanced} f */
function slider(f) {
  const output = el("output", {});
  const range = el("div", { class: "range" });
  const handle = (/** @type {string} */ name) =>
    /** @type {HTMLInputElement} */ (
      el("input", { type: "range", min: "0", max: String(f.steps.length), step: "1", "aria-label": name })
    );
  const low = handle(t("{name}, from", { name: f.label }));
  const high = handle(t("{name}, up to", { name: f.label }));
  range.append(low, high);
  const show = () => {
    const [from, to] = chosenAdvanced.get(f.param) ?? [0, f.steps.length];
    low.value = String(from);
    high.value = String(to);
    output.textContent = rangeText(f, [from, to]);
    output.classList.toggle("on", chosenAdvanced.has(f.param));
    range.style.setProperty("--low", `${(100 * from) / f.steps.length}%`);
    range.style.setProperty("--high", `${(100 * to) / f.steps.length}%`);
    // At the right end, the lower handle on top, so the two can be told apart.
    low.style.zIndex = from >= f.steps.length - 1 ? "2" : "";
  };
  // The handles never cross: the one moved stops one step short of the other.
  const read = (/** @type {HTMLInputElement} */ moved) => {
    let [from, to] = [Number(low.value), Number(high.value)];
    if (from >= to && moved === high) to = from + 1;
    else if (from >= to) from = to - 1;
    from = Math.max(0, from);
    to = Math.min(f.steps.length, to);
    if (from === 0 && to === f.steps.length) chosenAdvanced.delete(f.param);
    else chosenAdvanced.set(f.param, [from, to]);
    show();
    filter();
  };
  low.addEventListener("input", () => read(low));
  high.addEventListener("input", () => read(high));
  advancedUpdates.push(show);
  show();
  return el(
    "div",
    { class: "size" },
    el("div", { class: "size-head" }, el("span", {}, f.label), output),
    range,
    el(
      "div",
      { class: "range-ends", "aria-hidden": "true" },
      el("span", {}, `${f.steps[0]}`),
      el("span", {}, `${f.steps.at(-1)?.toLocaleString(DATE_LOCALE)}+`),
    ),
  );
}

function fillAdvanced() {
  for (const f of ADVANCED) {
    const range = readRange(f, saved.get(f.param));
    if (range) chosenAdvanced.set(f.param, range);
  }
  const grid = /** @type {HTMLElement} */ (document.getElementById("filter-grid"));
  grid.append(...ADVANCED.map(slider));
  document.getElementById("clear-filters")?.addEventListener("click", clearAdvanced);
  const open = (/** @type {boolean} */ on) => {
    morePanel.hidden = !on;
    moreToggle.setAttribute("aria-expanded", String(on));
    moreToggle.setAttribute("aria-pressed", String(on));
  };
  moreToggle.addEventListener("click", () => open(morePanel.hidden === true));
  // "Show N resorts": closes the panel and goes to the results (a phone's screen is all panel while it's open).
  showResults.addEventListener("click", () => {
    open(false);
    document.querySelector(".tools")?.scrollIntoView({ block: "start" });
  });
  // Open when asked for (the home page's "Filters"); a quick search shows its filters as chips instead, and the
  // results right away. Either way the page starts at the toolbar, past the intro and the map.
  const fromHash = () => {
    if (location.hash === "#filters") open(true);
    if (location.hash !== "#filters" && location.hash !== "#results") return;
    // Not where the browser left this page last time: at the toolbar.
    history.scrollRestoration = "manual";
    document.querySelector(".tools")?.scrollIntoView({ block: "start" });
  };
  open(false);
  fromHash();
  addEventListener("hashchange", fromHash);
}

// The filters set, as chips over the table: each says what it keeps, and its × clears it.
function showActiveFilters() {
  const box = /** @type {HTMLElement} */ (document.getElementById("active-filters"));
  const chip = (/** @type {string} */ text, /** @type {() => void} */ clear) => {
    const node = el(
      "button",
      { type: "button", class: "chip active-filter", "aria-label": t("Remove filter: {name}", { name: text }) },
      text,
      el("span", { "aria-hidden": "true" }, "×"),
    );
    node.addEventListener("click", () => {
      clear();
      for (const update of advancedUpdates) update();
      filter();
    });
    return node;
  };
  const chips = ADVANCED.filter((f) => chosenAdvanced.has(f.param)).map((f) =>
    chip(`${f.label}: ${rangeText(f, chosenAdvanced.get(f.param))}`, () => chosenAdvanced.delete(f.param)),
  );
  box.replaceChildren(...chips);
  box.hidden = !chips.length;
}

function clearAdvanced() {
  chosenAdvanced.clear();
  for (const update of advancedUpdates) update();
  filter();
}

// The ski tiles' elevations, for the highest point and the vertical drop; none without the tiles.
async function loadElevations() {
  const meta = await (await fetch(`${SKI_URL}/meta.json`)).json();
  const data = await (await fetch(`${SKI_URL}/${meta.elevations}?b=${meta.build}`)).json();
  elevations = data.resorts ?? {};
}

// Every resort by its key ("at/soelden"), for the favourites' cards.
/** @type {Map<string, IndexResort>} */
const byKey = new Map();
// The filters and order are kept in the address (?q=&country=&region=&status=open,closed&sort=-lifts_open),
// so going back to the list keeps them; resort.js's "All resorts" link reuses the last one (LIST_KEY).
const saved = new URLSearchParams(location.search);

// Same colours as the map.
const STATUS = {
  open: { label: capitalized(STATUS_LABELS.open), color: "var(--open)" },
  closed: { label: capitalized(STATUS_LABELS.closed), color: "var(--closed)" },
  no_report: { label: capitalized(STATUS_LABELS.no_report), color: "var(--none)" },
};
const statusOf = statusKey;

/** @param {IndexResort} r */
function sortValues(r) {
  const { lifts, slopes, snow } = r;
  return {
    name: fold(r.name),
    // Sorts by country, then region; also what the filters compare.
    region: fold(`${countryName(r.country)} ${r.region ?? ""}`),
    country: r.country,
    regionName: r.region ?? null,
    status: statusOf(r),
    mountain: snow.mountain_cm,
    valley: snow.valley_cm,
    fresh: snow.fresh_cm,
    lifts_open: lifts?.open ?? null,
    lifts_total: lifts?.total ?? null,
    slopes_open: slopes?.open ?? null,
    slopes_total: slopes?.total ?? null,
    km_open: slopes?.open_km ?? null,
    km_total: slopes?.total_km ?? null,
  };
}

/** @param {IndexResort} r */
function nameCell(r) {
  const status = statusOf(r);
  const { label, color } = STATUS[status];
  // The phone layout shows the status as a pill after the name instead of the dot and the line below.
  const text = el(
    "div",
    {},
    el("a", { class: "name", href: resortPage(r) }, r.name),
    " ",
    el("span", { class: "status-pill status-badge", "data-status": status }, label),
  );
  if (status !== "open") text.append(el("div", { class: "sub-line status-line" }, label));
  // The alias a search found it by (filter()).
  text.append(el("div", { class: "sub-line alias-line", hidden: "" }));
  return el(
    "td",
    {},
    el(
      "div",
      { class: "resort" },
      el("span", { class: "dot", style: `--c:${color}`, title: label }),
      text,
      favoriteButton(r),
    ),
  );
}

// "open/total" with a bar for the open share, for open resorts: elsewhere open
// counts are 0 or not reported.
function openMeter(open, total, active) {
  const cell = el("div", {}, pair(open, total));
  if (active && open !== null && open !== undefined && total) {
    const bar = el("span", { style: `width:${Math.min(100, (100 * open) / total)}%` });
    cell.append(
      el("div", { class: "meter", title: t("{share}% open", { share: Math.round((100 * open) / total) }) }, bar),
    );
  }
  return cell;
}

/** @param {IndexResort["slopes"]} slopes @param {boolean} active */
function slopesCell(slopes, active) {
  const km = pair(slopes?.open_km, slopes?.total_km, " km");
  const counts = pair(slopes?.open, slopes?.total);
  const cell = value(t("Slopes"), counts === "–" ? km : counts, openMeter(slopes?.open, slopes?.total, active));
  if (km !== "–") cell.append(el("div", { class: "sub-line" }, km));
  return cell;
}

// A number cell; labelled for the phone layout, which also leaves out empty ones ("–").
function value(label, text, content = text) {
  return el("td", { class: `num c-value${text === "–" ? " nil" : ""}`, "data-label": label }, content);
}

/** @param {IndexResort} r */
function row(r) {
  const { mountain_cm: mountain, valley_cm: valley, fresh_cm: fresh } = r.snow;
  const active = statusOf(r) === "open";
  const tr = el(
    "tr",
    { class: active ? "" : "inactive", "data-key": resortKey(r) },
    nameCell(r),
    el(
      "td",
      { class: "c-region" },
      r.region ?? "–",
      el(
        "div",
        { class: "sub-line" },
        el("span", { class: "flag", "data-country": r.country, "aria-hidden": "true" }),
        countryName(r.country),
      ),
    ),
    value(t("Mountain"), dash(mountain, " cm"), el("span", { class: mountain ? "big" : "" }, dash(mountain, " cm"))),
    value(t("Valley"), dash(valley, " cm")),
    value(t("Fresh"), dash(fresh, " cm"), fresh ? el("span", { class: "fresh" }, `+${fresh} cm`) : dash(fresh, " cm")),
    value(t("Lifts"), pair(r.lifts?.open, r.lifts?.total), openMeter(r.lifts?.open, r.lifts?.total, active)),
    slopesCell(r.slopes, active),
  );
  // The whole row opens the resort's page; the name is the link for keyboards and new tabs. The star doesn't.
  tr.addEventListener("click", (event) => {
    if (!(/** @type {Element} */ (event.target).closest("a, button")) && !getSelection()?.toString())
      location.href = resortPage(r);
  });
  return tr;
}

function filter() {
  const query = fold(search.value.trim());
  const region = regionSelect.value;
  let shown = 0;
  // A chip counts the resorts the other filters leave, whichever statuses are chosen.
  const totals = {};
  for (const tr of rows) {
    const v = values.get(tr);
    const matches =
      (searchText.get(tr) ?? "").includes(query) &&
      (!country || v.country === country) &&
      (!region || v.regionName === region) &&
      matchesAdvanced(/** @type {IndexResort} */ (resortOf.get(tr)));
    if (matches) totals[v.status] = (totals[v.status] ?? 0) + 1;
    tr.hidden = !matches || (shownStatuses.size > 0 && !shownStatuses.has(v.status));
    if (!tr.hidden) shown++;
    const line = aliasLines.get(tr);
    const r = resortOf.get(tr);
    const alias = !tr.hidden && r ? matchedAlias(r, query) : null;
    if (line) {
      line.hidden = !alias;
      line.textContent = alias ? t("also known as {alias}", { alias }) : "";
    }
  }
  for (const [status, node] of statusCounts) node.textContent = String(totals[status] ?? 0);
  searchClear.hidden = !search.value;
  const advanced = chosenAdvanced.size;
  filtersCount.hidden = !advanced;
  showActiveFilters();
  filtersCount.textContent = String(advanced);
  const filtered = query || country || region || shownStatuses.size || advanced;
  const n = rows.length;
  count.textContent = filtered ? t("{shown} of {n} resorts", { shown, n }) : t("{n} resorts", { n });
  showResults.textContent = t("Show {n} resorts", { n: shown });
  empty.hidden = shown > 0;
  // fnugg's credit, with its data: all countries, or Norway.
  fnuggCreditLine.hidden = Boolean(country) && country !== "no";
  countryPage.hidden = !country;
  if (country) {
    countryPage.href = countryPagePath(country);
    countryPage.textContent = t("{country} at a glance →", { country: countryName(country) });
  }
  saveState();
}

function saveState() {
  const params = new URLSearchParams();
  if (search.value.trim()) params.set("q", search.value.trim());
  if (country) params.set("country", country);
  if (regionSelect.value) params.set("region", regionSelect.value);
  if (shownStatuses.size) params.set("status", [...shownStatuses].join(","));
  for (const f of ADVANCED) {
    const range = chosenAdvanced.get(f.param);
    if (range) params.set(f.param, writeRange(f, range));
  }
  if (key !== DEFAULT_KEY || ascending !== DEFAULT_ASCENDING) params.set("sort", (ascending ? "" : "-") + key);
  const query = params.toString() ? `?${params}` : "";
  history.replaceState(null, "", location.pathname + query + location.hash);
  try {
    sessionStorage.setItem(LIST_KEY, query);
  } catch {}
}

function option(value, label) {
  return el("option", { value }, label);
}

function button(className, text, onClick) {
  const node = el("button", { type: "button", class: className }, text);
  node.addEventListener("click", onClick);
  return node;
}

// The region list only offers regions of the chosen country, and is hidden until one is chosen.
/** @param {IndexResort[]} resorts */
function fillRegions(resorts, chosen = regionSelect.value) {
  const names = [...new Set(resorts.flatMap((r) => (r.region && r.country === country ? [r.region] : [])))].sort(
    (a, b) => a.localeCompare(b),
  );
  regionSelect.replaceChildren(option("", t("All regions")), ...names.map((name) => option(name, name)));
  regionSelect.value = names.includes(chosen) ? chosen : "";
  regionSelect.hidden = !country;
}

/** @param {IndexResort[]} resorts */
function fillFilters(resorts) {
  const countries = [...new Set(resorts.map((r) => r.country))].sort((a, b) =>
    countryName(a).localeCompare(countryName(b), LANG),
  );
  const showCountry = countryMenu(countryMenuNode, countries, (code) => chooseCountry(code));
  const chooseCountry = (code, region) => {
    country = code;
    showCountry(code);
    fillRegions(resorts, region);
    filter();
  };
  const savedStatuses = (saved.get("status") ?? "").split(",");
  regionSelect.addEventListener("change", filter);

  for (const [status, { label, color }] of Object.entries(STATUS)) {
    if (!resorts.some((r) => statusOf(r) === status)) continue;
    const chip = button("chip", "", () => {
      shownStatuses.has(status) ? shownStatuses.delete(status) : shownStatuses.add(status);
      chip.setAttribute("aria-pressed", shownStatuses.has(status));
      filter();
    });
    if (savedStatuses.includes(status)) shownStatuses.add(status);
    chip.setAttribute("aria-pressed", shownStatuses.has(status));
    const total = el("span", { class: "count" });
    statusCounts.set(status, total);
    chip.append(el("span", { class: "dot", style: `--c:${color}` }), label, total);
    statusGroup.append(chip);
  }

  document.getElementById("reset").addEventListener("click", () => {
    search.value = "";
    regionSelect.value = "";
    shownStatuses.clear();
    for (const chip of statusGroup.children) chip.setAttribute("aria-pressed", "false");
    clearAdvanced();
    chooseCountry("");
  });
  search.value = saved.get("q") ?? "";
  chooseCountry(countries.find((code) => code === saved.get("country")) ?? "", saved.get("region") ?? "");
}

// The phone layout has no column headers: a select offers the useful orders.
/** @type {[string, boolean, string][]} */
const SORTS = [
  ["name", true, t("Name A–Z")],
  ["lifts_open", false, t("Most open lifts")],
  ["slopes_open", false, t("Most open slopes")],
  ["km_open", false, t("Most open km")],
  ["mountain", false, t("Most snow")],
  ["fresh", false, t("Most fresh snow")],
  ["km_total", false, t("Biggest areas")],
];
const sortSelect = document.getElementById("sort");
sortSelect.append(...SORTS.map(([, , label], i) => option(String(i), label)));
sortSelect.addEventListener("change", () => {
  [key, ascending] = SORTS[sortSelect.value];
  sort();
});

function sort() {
  const byName = (a, b) => values.get(a).name.localeCompare(values.get(b).name);
  rows.sort((a, b) => {
    const x = values.get(a)[key],
      y = values.get(b)[key];
    if (x === y) return byName(a, b);
    if (x === null) return 1; // missing values last, whichever the direction
    if (y === null) return -1;
    const order = typeof x === "string" ? x.localeCompare(y) : x - y;
    return ascending ? order : -order;
  });
  tbody.append(...rows);
  for (const button of document.querySelectorAll("th button")) {
    button.classList.toggle("sorted", button.dataset.key === key);
    button.classList.toggle("asc", button.dataset.key === key && ascending);
  }
  const chosen = SORTS.findIndex(([k, asc]) => k === key && asc === ascending);
  if (chosen >= 0) sortSelect.value = String(chosen);
  saveState();
}

for (const button of document.querySelectorAll("th button")) {
  button.addEventListener("click", () => {
    // Same column flips the order; a new one starts A-Z for text, highest first for numbers.
    ascending = button.dataset.key === key ? !ascending : ["name", "region"].includes(button.dataset.key);
    key = button.dataset.key;
    sort();
  });
}
search.addEventListener("input", filter);
searchClear.addEventListener("click", () => {
  search.value = "";
  filter();
  search.focus();
});

// The favourites' cards, in the order they were added: status, where, and the key numbers the resort has.
// A favourite no longer in the index is left out.
function showFavorites() {
  const cards = favorites().flatMap((key) => {
    const r = byKey.get(key);
    return r ? [favoriteCard(r)] : [];
  });
  favoriteCards.replaceChildren(...cards);
  favoritesSection.hidden = cards.length === 0;
  // Two or more: a link to the first four side by side.
  const shown = favorites().filter((key) => byKey.has(key));
  compareFavorites.hidden = shown.length < 2;
  compareFavorites.setAttribute("href", comparePage(shown.slice(0, 4)));
}

/** @param {IndexResort} r */
function favoriteCard(r) {
  const status = statusOf(r);
  const { label, color } = STATUS[status];
  const { lifts, slopes, snow } = r;
  const slopeCount = pair(slopes?.open, slopes?.total);
  /** @type {[string, string][]} */
  const shown = [
    [t("Lifts"), pair(lifts?.open, lifts?.total)],
    [t("Slopes"), slopeCount === "–" ? pair(slopes?.open_km, slopes?.total_km, " km") : slopeCount],
    [t("Mountain"), dash(snow.mountain_cm, " cm")],
    [t("Fresh"), snow.fresh_cm ? `+${snow.fresh_cm} cm` : "–"],
  ];
  const where = [r.region, countryName(r.country)].filter(Boolean).join(", ");
  return el(
    "div",
    { class: "fav-card" },
    el("a", { href: resortPage(r) }, r.name),
    favoriteButton(r),
    el("div", { class: "where" }, el("span", { class: "dot", style: `--c:${color}` }), `${label} · ${where}`),
    el(
      "div",
      { class: "values" },
      ...shown
        .filter(([, text]) => text !== "–")
        .map(([name, text]) => el("span", {}, el("span", {}, `${name} `), text)),
    ),
  );
}

onFavoritesChange(() => {
  if (byKey.size) showFavorites();
});

// The gondolas under the table's head till the rows come.
const tableLoader = liftLoader();
document.querySelector("table")?.after(tableLoader);
// Without the groups, the search looks only in the names and aliases.
Promise.all([loadIndex(), loadGroups().catch(() => ({}))])
  .then(([index, groups]) => {
    document.getElementById("updated").textContent = updatedText(index);
    for (const r of index.resorts) byKey.set(resortKey(r), r);
    showFavorites();
    rows = index.resorts.map((r) => {
      const tr = row(r);
      values.set(tr, sortValues(r));
      searchText.set(tr, resortSearchText(r, groups));
      resortOf.set(tr, r);
      aliasLines.set(tr, /** @type {HTMLElement} */ (tr.querySelector(".alias-line")));
      return tr;
    });
    const savedSort = saved.get("sort") ?? "";
    if (rows.length && savedSort.replace(/^-/, "") in values.get(rows[0])) {
      key = savedSort.replace(/^-/, "");
      ascending = !savedSort.startsWith("-");
    }
    fillAdvanced();
    fillFilters(index.resorts);
    loadElevations()
      .then(filter)
      .catch(() => {});
    sort();
    filter();
    miniMap(index.resorts).catch(() => {});
  })
  .catch((error) => {
    const updated = /** @type {HTMLElement} */ (document.getElementById("updated"));
    updated.textContent = t("Could not load the data ({message})", error);
    updated.parentElement?.classList.add("failed");
  })
  .finally(() => tableLoader.remove());

// The countries' pages under the table, unless the build drew them (scripts/lists.mjs, the same list): every
// country in countries.js, by its name in the page's language.
const countryPages = /** @type {HTMLElement} */ (document.getElementById("country-pages"));
if (!countryPages.childElementCount) {
  countryPages.append(
    ...Object.keys(COUNTRY_SLUGS)
      .map((code) => ({ code, name: countryName(code) }))
      .sort((a, b) => a.name.localeCompare(b.name, LANG))
      .map(({ code, name }) =>
        el(
          "li",
          {},
          el(
            "a",
            { class: "country", href: countryPagePath(code) },
            el("span", { class: "flag", "data-country": code, "aria-hidden": "true" }),
            name,
          ),
        ),
      ),
  );
}

// The resort pages' back link returns here, with the list's filters and order.
rememberBack(t("All resorts"));
