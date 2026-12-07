// The site's own pages: their addresses, and the back link from a resort's or an area's to where the visitor came from.

// The resort's own page (scripts/resorts.mjs), e.g. resort/at/soelden, from the language's folder.

import { COUNTRY_SLUGS } from "./countries.js";
import { el } from "./dom.js";
import { LANG, t } from "./i18n.js";
/** @param {{ country: string, id: string }} r */
export const resortPage = (r) => `resort/${r.country}/${r.id}`;
// A group's own page (scripts/areas.mjs): a linked ski area or a pass and its members, e.g. area/sella-ronda.
/** @param {string} id the group's key in json/groups.json */
export const areaPage = (id) => `area/${id}`;
// The old addresses, resort?r=at/soelden and area?g=sella-ronda, go on working: they send the visitor to the page's
// own address (path: resortPage() or areaPage()), in the page's language, with the rest of the query (?tab=…) and the
// hash.
/** @param {string} path */
export function moveTo(path) {
  const params = new URLSearchParams(location.search);
  params.delete("r");
  params.delete("g");
  const rest = params.toString();
  location.replace(`${LANG === "en" ? "" : `/${LANG}`}/${path}${rest ? `?${rest}` : ""}${location.hash}`);
}
// A country's page in the page's language (countries.js), e.g. /austria or /de/oesterreich; the table filtered to
// the country for one without a page.
/** @param {string} code */
export function countryPagePath(code) {
  const slug = COUNTRY_SLUGS[code]?.[LANG];
  if (!slug) return `resorts.html?${new URLSearchParams({ country: code })}`;
  return `${LANG === "en" ? "" : `/${LANG}`}/${slug}`;
}
// The 3D page is the same HTML for every resort until its script runs: once it knows which, its canonical address is
// the resort's own page (path: resortPage()), in the page's language, so search engines take it as a view of that
// page rather than a page of its own; its language alternates (of the bare /3d) go.
/** @param {string} path */
export function canonicalTo(path) {
  for (const link of document.querySelectorAll('link[rel="alternate"][hreflang]')) link.remove();
  document.querySelector('link[rel="canonical"]')?.remove();
  const href = `https://liftradar.eu${LANG === "en" ? "" : `/${LANG}`}/${path}`;
  document.head.append(el("link", { rel: "canonical", href }));
}
// sessionStorage key of the resort list's last filters and order (its query string), set by table.js.
export const LIST_KEY = "resort-list";
// sessionStorage key of the page the back link returns to, { path, label, lang }, set by rememberBack().
const BACK_KEY = "back-to";
// Where the back link of the pages this one leads to returns (a resort's, an area's): this page, called `label`.
// The pages that list resorts call it (the table, the home page, Today, a country's, an area's, the map); it's
// kept as the visitor leaves the page, with the filters it has then, and on a click too, as a link opened in a
// new tab takes this tab's sessionStorage with it. `label` can be a function, for a name the page draws later.
/** @param {string | (() => string)} label */
export function rememberBack(label) {
  if (window.PRERENDER) return;
  const keep = () => {
    try {
      sessionStorage.setItem(
        BACK_KEY,
        JSON.stringify({
          path: location.pathname + location.search,
          label: typeof label === "function" ? label() : label,
          lang: LANG,
        }),
      );
    } catch {}
  };
  document.addEventListener("click", keep, true);
  document.addEventListener("auxclick", keep, true);
  addEventListener("pagehide", keep);
}

// Resorts side by side (compare.html), e.g. compare.html?r=at/soelden,ch/zermatt.
/** @param {string[]} keys "country/id" */
export const comparePage = (keys) => `compare.html?r=${keys.join(",")}`;

// The map zoomed in on the resort (map.html), e.g. map.html?r=at/soelden.
/** @param {{ country: string, id: string }} r */
export const resortOnMap = (r) => `map.html?r=${r.country}/${r.id}`;

// Back to the page the visitor came from in this tab (rememberBack()): the table, the home page, Today, a
// country's… in this language and not this page itself. Otherwise to the list of all resorts, with the filters and
// order it had in this tab.
export function backLink() {
  let list = "";
  /** @type {{ path?: unknown, label?: unknown, lang?: unknown } | null} */
  let back = null;
  try {
    list = sessionStorage.getItem(LIST_KEY) ?? "";
    back = JSON.parse(sessionStorage.getItem(BACK_KEY) ?? "null");
  } catch {}
  const usable =
    back &&
    back.lang === LANG &&
    typeof back.path === "string" &&
    typeof back.label === "string" &&
    back.path.startsWith("/") &&
    !back.path.startsWith("//") &&
    back.path.split("?")[0] !== location.pathname;
  const href = usable ? /** @type {string} */ (back?.path) : `resorts.html${list}`;
  const link = el("a", { class: "pill back", href });
  link.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"' +
    ' stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>';
  // As text: the label is a page's name, from the data or the storage.
  link.append(usable ? /** @type {string} */ (back?.label) : t("All resorts"));
  return link;
}
