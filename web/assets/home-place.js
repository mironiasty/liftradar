// The visitor's region ("My region", DEVELOPMENT.md "My region"): one country, or one region of one, kept only in this
// browser like the favourites, as { country: "at", region: "Tirol" } (region "" for the whole country). The table,
// the map, Today and Stats open with it when their address names no place (addHomePlace()), and a pin in the header
// says so on every page (homePlaceMenu()). For one visit (sessionStorage) the visitor can see all of Europe instead:
// from the header's menu, or by choosing "All countries" on one of those pages.

import { closeOnOutside, el } from "./dom.js";
import { readPlaces } from "./filters.js";
import { countryName, t } from "./i18n.js";

const HOME_PLACE_KEY = "home-place";
const HOME_PLACE_OFF_KEY = "home-place-off";
/** @typedef {{ country: string, region: string }} Place */
/** @returns {Place | null} */
export function homePlace() {
  try {
    const saved = JSON.parse(localStorage.getItem(HOME_PLACE_KEY) ?? "null");
    if (saved && /^[a-z]{2}$/.test(saved.country) && typeof saved.region === "string")
      return { country: saved.country, region: saved.region };
  } catch {}
  return null;
}
export function homePlaceOff() {
  try {
    return sessionStorage.getItem(HOME_PLACE_OFF_KEY) === "1";
  } catch {
    return false;
  }
}
/** @param {boolean} off */
function setHomePlaceOff(off) {
  try {
    off ? sessionStorage.setItem(HOME_PLACE_OFF_KEY, "1") : sessionStorage.removeItem(HOME_PLACE_OFF_KEY);
  } catch {}
}
/** @param {Place | null} place */
function setHomePlace(place) {
  try {
    place ? localStorage.setItem(HOME_PLACE_KEY, JSON.stringify(place)) : localStorage.removeItem(HOME_PLACE_KEY);
  } catch {}
  setHomePlaceOff(false);
  homePlaceChanged();
}
/** @param {Place | null} a @param {Place | null} b */
const samePlace = (a, b) => Boolean(a && b && a.country === b.country && a.region === b.region);
// "Tirol, Austria", or "Austria".
/** @param {Place} place */
export const placeName = (place) => [place.region, countryName(place.country)].filter(Boolean).join(", ");
/** @type {(() => void)[]} */
const homePlaceListeners = [];
// Called when the visitor's region changes, or is turned off or on, here or in another tab.
/** @param {() => void} listener */
export const onHomePlaceChange = (listener) => homePlaceListeners.push(listener);
function homePlaceChanged() {
  for (const listener of homePlaceListeners) listener();
}
addEventListener("storage", (event) => {
  if (event.key === HOME_PLACE_KEY || event.key === null) homePlaceChanged();
});
// Whether this page opens with the visitor's region (addHomePlace() was called): the header's menu then reloads it.
let usesHomePlace = false;
// The visitor's region put in a page's params (?country=at&region=Tirol, which readPlaces() also reads) when they name
// no place, and the region isn't off for this visit. Not in a page the build draws.
/** @param {URLSearchParams} params */
export function addHomePlace(params) {
  usesHomePlace = true;
  const place = homePlace();
  if (!place || homePlaceOff() || window.PRERENDER || params.has("country") || params.has("region")) return;
  params.set("country", place.country);
  if (place.region) params.set("region", place.region);
}
// What the visitor chose on one of those pages: all countries turns their region off for this visit, their region
// itself back on. `place` null is all countries; another place, or several, changes nothing.
/** @param {Place | null} place */
export function chosePlace(place) {
  const home = homePlace();
  if (!home) return;
  if (!place) setHomePlaceOff(true);
  else if (samePlace(place, home)) setHomePlaceOff(false);
  else return;
  homePlaceChanged();
}
export const PIN_ICON =
  '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"' +
  ' stroke-width="2" stroke-linejoin="round"><path d="M12 21.5s-7-6-7-11.5a7 7 0 0 1 14 0c0 5.5-7 11.5-7 11.5z"/>' +
  '<circle cx="12" cy="10" r="2.4"/></svg>';
// The pin beside a page's place filter: "Set as my region" for the place chosen (`current()`, null for none or
// several), "My region" (pressed) once it is, which forgets it again.
/** @param {() => Place | null} current */
export function homePlaceButton(current) {
  const button = el("button", { type: "button", class: "pill pin-place" });
  button.innerHTML = PIN_ICON;
  const label = el("span");
  button.append(label);
  const update = () => {
    const place = current();
    const on = samePlace(place, homePlace());
    button.hidden = !place;
    button.setAttribute("aria-pressed", String(on));
    label.textContent = on ? t("My region") : t("Set as my region");
    button.title = on ? t("Forget my region") : t("Open the resorts, the map, Today and Stats here");
  };
  button.addEventListener("click", () => {
    const place = current();
    setHomePlace(samePlace(place, homePlace()) ? null : place);
  });
  homePlaceListeners.push(update);
  return { node: button, update };
}
// The pin in the header while the visitor has a region, with its name (beside the links; under them on phones); its menu turns it off for this visit (or on
// again) and forgets it. A page that uses the region opens again without the place in its address, so it shows the
// new choice.
function homePlaceMenu() {
  const nav = document.querySelector(".site-header nav");
  if (!nav || window.PRERENDER) return;
  /** @type {HTMLDetailsElement | null} */
  let menu = null;
  const reopen = (/** @type {boolean} */ always) => {
    if (!usesHomePlace) return;
    const params = new URLSearchParams(location.search);
    const home = homePlace();
    const places = readPlaces(params);
    const showsHome =
      home &&
      places.countries.size + places.regions.size === 1 &&
      (home.region ? places.regions.has(`${home.country}:${home.region}`) : places.countries.has(home.country));
    if (!always && !showsHome) return;
    params.delete("country");
    params.delete("region");
    const query = params.toString();
    location.assign(`${location.pathname}${query ? `?${query}` : ""}${location.hash}`);
  };
  const draw = () => {
    const home = homePlace();
    menu?.remove();
    menu = null;
    if (!home) return;
    const off = homePlaceOff();
    const summary = el("summary", { class: `pill home-place${off ? " off" : ""}` });
    summary.innerHTML = PIN_ICON;
    summary.append(el("span", {}, home.region || countryName(home.country)));
    summary.setAttribute(
      "aria-label",
      off
        ? t("My region: {place}, off for this visit", { place: placeName(home) })
        : t("My region: {place}", { place: placeName(home) }),
    );
    const action = (/** @type {string} */ text, /** @type {() => void} */ act) => {
      const node = el("button", { type: "button" }, text);
      node.addEventListener("click", act);
      return node;
    };
    menu = /** @type {HTMLDetailsElement} */ (
      el(
        "details",
        { class: "home-place-menu" },
        summary,
        el(
          "div",
          {},
          el(
            "p",
            {},
            off
              ? t("On this visit you see all of Europe. Your region: {place}.", { place: placeName(home) })
              : t("Your region: {place}. The resorts, the map, Today and Stats open with it.", {
                  place: placeName(home),
                }),
          ),
          off
            ? action(t("Use my region again"), () => {
                setHomePlaceOff(false);
                homePlaceChanged();
                reopen(true);
              })
            : action(t("See all of Europe on this visit"), () => {
                setHomePlaceOff(true);
                homePlaceChanged();
                reopen(true);
              }),
          action(t("Forget my region"), () => {
            reopen(false);
            setHomePlace(null);
          }),
          el("p", { class: "muted" }, t("To change it, choose another country or region there and set it as yours.")),
        ),
      )
    );
    closeOnOutside(menu);
    // The first of the links, so it wraps with them; on phones under them (style.css).
    nav.prepend(menu);
  };
  homePlaceListeners.push(draw);
  draw();
}

// The header's pin, once everything above is defined (countryName()).
homePlaceMenu();
