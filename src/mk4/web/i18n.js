/** @file Selects the UI language and translates messages and marked elements. */
import en from "./messages-en.js";
import de from "./messages-de.js";

const catalogs = { en, de };
const storageKey = "mk4.language";
const supported = (language) => Object.hasOwn(catalogs, language);

/** Use the saved language first, then browser preferences by base language, then English. */
function preferredLanguage() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (supported(saved)) return saved;
  } catch {
    // Browser storage may be unavailable.
  }
  return navigator.languages.map((tag) => tag.toLowerCase().split("-")[0])
    .find(supported) ?? "en";
}

export let language = preferredLanguage();
const numberFormats = new Map();

/** Apply a supported language, invalidate cached number formats, and persist the choice when possible. */
export function setLanguage(next) {
  if (!supported(next)) return;
  language = next;
  numberFormats.clear();
  try {
    localStorage.setItem(storageKey, language);
  } catch {
    // The selected language still applies to the current page.
  }
}

/** Resolve a message through the active catalog and English fallback, then substitute named placeholders. */
export function t(key, values = {}) {
  const message = catalogs[language][key] ?? en[key] ?? key;
  return message.replace(/\{(\w+)\}/g, (placeholder, name) =>
    Object.hasOwn(values, name) ? values[name] : placeholder);
}

/** Format a readout with a fixed number of fractional digits and no digit grouping. */
export function formatNumber(value, digits = 0) {
  if (!numberFormats.has(digits)) {
    numberFormats.set(digits, new Intl.NumberFormat(language, {
      useGrouping: false,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }));
  }
  return numberFormats.get(digits).format(value);
}

/** Translate marked descendants in a document or a single shadow root. */
export function translate(root) {
  for (const element of root.querySelectorAll("[data-i18n]")) {
    const message = t(element.dataset.i18n);
    if (element.textContent !== message) element.textContent = message;
  }
  for (const attribute of ["aria-label", "aria-description"]) {
    const marker = `data-i18n-${attribute}`;
    for (const element of root.querySelectorAll(`[${marker}]`)) {
      element.setAttribute(attribute, t(element.getAttribute(marker)));
    }
  }
}
