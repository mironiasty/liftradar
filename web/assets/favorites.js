// The visitor's favourite resorts, kept only in this browser (localStorage, shared by every language) as
// "country/id" keys, in the order they were added. Without storage (private windows, blocked site data) there
// are none, and the stars do nothing lasting.

import { resortKey } from "./data.js";
import { el } from "./dom.js";
import { t } from "./i18n.js";

const FAVORITES_KEY = "favorites";

/** @returns {string[]} */
export function favorites() {
  try {
    const saved = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((key) => typeof key === "string") : [];
  } catch {
    return [];
  }
}
/** @param {{ country: string, id: string }} r */
const isFavorite = (r) => favorites().includes(resortKey(r));
/** @param {{ country: string, id: string }} r */
function toggleFavorite(r) {
  const key = resortKey(r);
  const list = favorites();
  const next = list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
  } catch {}
  favoritesChanged();
}
/** @type {(() => void)[]} */
const favoriteListeners = [];
// Called when the favourites change, here or in another tab.
/** @param {() => void} listener */
export const onFavoritesChange = (listener) => favoriteListeners.push(listener);
function favoritesChanged() {
  const list = favorites();
  for (const button of document.querySelectorAll("button.fav"))
    setFavoriteButton(button, list.includes(button.dataset.key));
  for (const listener of favoriteListeners) listener();
}
addEventListener("storage", (event) => {
  if (event.key === FAVORITES_KEY || event.key === null) favoritesChanged();
});
/** @param {HTMLElement} button @param {boolean} on */
function setFavoriteButton(button, on) {
  const label = on ? t("Remove from favourites") : t("Add to favourites");
  button.setAttribute("aria-pressed", String(on));
  button.setAttribute("aria-label", label);
  button.title = label;
  const text = button.querySelector(".fav-label");
  if (text) text.textContent = on ? t("In favourites") : t("Add to favourites");
}
// A star that adds the resort to the favourites, or removes it; every star of the resort on the page follows.
// With `labelled`, a pill with the star and what it does, as the resort page's head has it beside compareLink().
/** @param {{ country: string, id: string }} r @param {boolean} [labelled] */
export function favoriteButton(r, labelled = false) {
  const button = el("button", { type: "button", class: labelled ? "fav pill" : "fav", "data-key": resortKey(r) });
  button.innerHTML =
    '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" stroke-width="1.8" stroke-linejoin="round">' +
    '<path d="M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/></svg>';
  if (labelled) button.append(el("span", { class: "fav-label" }));
  setFavoriteButton(button, isFavorite(r));
  button.addEventListener("click", () => toggleFavorite(r));
  return button;
}
