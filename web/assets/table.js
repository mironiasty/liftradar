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
      (!region || v.regionName === region);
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
  const filtered = query || country || region || shownStatuses.size;
  const n = rows.length;
  count.textContent = filtered ? t("{shown} of {n} resorts", { shown, n }) : t("{n} resorts", { n });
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

// The small map in the header: country borders from assets/mini-map.svg (see scripts/mini_map.py) and every
// resort as a dot in its status colour; the tile links to map.html.
/** @param {IndexResort[]} resorts */
async function miniMap(resorts) {
  const response = await fetch("/assets/mini-map.svg");
  if (!response.ok) return;
  const box = document.getElementById("mini-map");
  box.innerHTML = await response.text();
  const svg = box.querySelector("svg");
  svg.setAttribute("preserveAspectRatio", "xMidYMid slice");
  svg.setAttribute("aria-hidden", "true");
  const { west, north, k, scale } = Object.fromEntries(
    Object.entries(svg.dataset).map(([key, value]) => [key, Number(value)]),
  );
  const countries = new Set(resorts.map((r) => r.country));
  for (const path of svg.querySelectorAll("path"))
    path.classList.toggle("covered", countries.has(path.dataset.country));
  // Open resorts last, so they are drawn on top.
  const order = { open: 2, closed: 1 };
  const located = resorts.filter((r) => r.location).sort((a, b) => (order[a.status] ?? 0) - (order[b.status] ?? 0));
  for (const r of located) {
    const { lon, lat } = /** @type {NonNullable<IndexResort["location"]>} */ (r.location);
    const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    dot.setAttribute("cx", ((lon - west) * k * scale).toFixed(1));
    dot.setAttribute("cy", ((north - lat) * scale).toFixed(1));
    dot.setAttribute("r", "7");
    dot.style.fill = STATUS_COLORS[statusKey(r)];
    svg.append(dot);
  }
}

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
    fillFilters(index.resorts);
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
