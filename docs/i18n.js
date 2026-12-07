// Translations. boot.js has already picked the language; this loads its file from
// i18n/, fills in the page text and wires up the language picker.
//
// Translation files hold UI strings under "ui" and, for every language but English, the
// capability list under "categories", "tiers" and "features" (English lives in features.json).
// A string may be a plural object ({ one, other, ... }) chosen with Intl.PluralRules by the
// `count` variable. {name} is a variable. In tHTML(), [[text]] becomes a link.
//
// Static HTML is marked up with:
//   data-i18n="key"                  text content
//   data-i18n-html="key"             HTML; child elements with data-slot="name" fill {name}
//   data-i18n-attr="attr:key;..."    attributes
//   data-i18n-num="12"               a number in the language's digits

const boot = window.RAC_I18N ?? { languages: [{ code: "en", name: "English", short: "EN" }], lang: "en" };

export const LANGUAGES = boot.languages;
export const lang = boot.lang;
export const isRTL = document.documentElement.dir === "rtl";

const pluralRules = new Intl.PluralRules(lang);
const numberFormat = new Intl.NumberFormat(lang);
const percentFormat = new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: 0 });

let strings = {};
let fallback = {};
let content = null; // translated capability list (non-English only)

export async function initI18n({ beforeLanguageChange } = {}) {
  const [own, english] = await Promise.all([
    loadDictionary(lang),
    lang === "en" ? Promise.resolve(null) : loadDictionary("en"),
  ]);
  strings = own?.ui ?? {};
  fallback = english?.ui ?? {};
  content = lang === "en" ? null : own;
  applyTranslations();
  initLanguagePicker(beforeLanguageChange);
  document.documentElement.classList.remove("i18n-pending");
}

async function loadDictionary(code) {
  try {
    // Revalidate so new interface labels do not use an older cached dictionary.
    const response = await fetch(`i18n/${code}.json`, { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (err) {
    console.warn(`Couldn't load the ${code} translation`, err);
    return null;
  }
}

/* ---------- Lookups ---------- */

function template(key, count) {
  let entry = strings[key] ?? fallback[key];
  if (entry === undefined) {
    console.warn("Missing translation:", key);
    return key;
  }
  if (typeof entry === "object") entry = entry[pluralRules.select(count ?? 0)] ?? entry.other;
  return entry;
}

/** Plain text. Number variables are formatted for the language. */
export function t(key, vars = {}) {
  return template(key, vars.count).replace(/\{(\w+)\}/g, (match, name) => {
    if (!(name in vars)) return match;
    const value = vars[name];
    return typeof value === "number" ? formatNumber(value) : String(value?.html ?? value);
  });
}

/**
 * HTML. Dictionary text and string variables are escaped; pass { html: "..." } to insert
 * markup. `strong` wraps number variables in <strong>. [[text]] becomes a link to `link`.
 */
export function tHTML(key, vars = {}, { link, strong = false } = {}) {
  return escapeHTML(template(key, vars.count))
    .replace(/\{(\w+)\}/g, (match, name) => {
      if (!(name in vars)) return match;
      const value = vars[name];
      if (typeof value === "number") return strong ? `<strong>${formatNumber(value)}</strong>` : formatNumber(value);
      return value?.html ?? escapeHTML(value);
    })
    .replace(/\[\[(.+?)\]\]/g, (match, label) => (link ? `<a href="${escapeHTML(link)}">${label}</a>` : label));
}

/** Swap in the translated capability list loaded from features.json. */
export function localizeContent(data) {
  if (!content) return data;
  const categories = {};
  for (const [key, label] of Object.entries(data.categories)) categories[key] = content.categories?.[key] ?? label;
  const tiers = {};
  for (const [key, info] of Object.entries(data.tiers)) {
    tiers[key] = { name: content.tiers?.[key]?.name ?? info.name, blurb: content.tiers?.[key]?.blurb ?? info.blurb };
  }
  const features = data.features.map((f) => ({ ...f, text: content.features?.[f.id] ?? f.text }));
  return { ...data, categories, tiers, features };
}

/** "T3 · Expert", in the current language. */
export function tierLabel(tier, name) {
  return `${t("tier.short", { n: Number(tier) })} · ${name}`;
}

/* ---------- Formatting ---------- */

export function formatNumber(value) {
  return numberFormat.format(value);
}

export function formatPercent(fraction) {
  return percentFormat.format(fraction);
}

export function timeAgo(timestamp) {
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 45) return t("time.justNow");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t("time.minutes", { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 48) return t("time.hours", { count: hours });
  return new Date(timestamp).toLocaleDateString(lang);
}

export function escapeHTML(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

/* ---------- Page ---------- */

export function applyTranslations(root = document) {
  for (const el of root.querySelectorAll("[data-i18n]")) {
    const translated = t(el.dataset.i18n);
    // Keep the readable HTML fallback when a translation is unavailable.
    if (translated !== el.dataset.i18n) el.textContent = translated;
  }
  for (const el of root.querySelectorAll("[data-i18n-html]")) {
    const slots = {};
    for (const slot of el.querySelectorAll("[data-slot]")) slots[slot.dataset.slot] = { html: slot.outerHTML };
    el.innerHTML = tHTML(el.dataset.i18nHtml, slots);
  }
  for (const el of root.querySelectorAll("[data-i18n-attr]")) {
    for (const pair of el.dataset.i18nAttr.split(";")) {
      const [attr, key] = pair.split(":").map((s) => s.trim());
      if (attr && key) el.setAttribute(attr, t(key));
    }
  }
  for (const el of root.querySelectorAll("[data-i18n-num]")) el.textContent = formatNumber(Number(el.dataset.i18nNum));
}

// A native <select> laid over a compact button: full language names in the menu,
// the current language's name (or code, on phones) on the button.
function initLanguagePicker(beforeLanguageChange) {
  const select = document.getElementById("lang-select");
  if (!select) return;
  const current = LANGUAGES.find((l) => l.code === lang) ?? LANGUAGES[0];
  for (const language of LANGUAGES) {
    const option = new Option(language.name, language.code, false, language.code === current.code);
    option.lang = language.code;
    select.add(option);
  }
  const name = document.querySelector(".lang-name");
  const code = document.querySelector(".lang-code");
  if (name) name.textContent = current.name;
  if (code) code.textContent = current.short;

  select.addEventListener("change", () => {
    try {
      localStorage.setItem("rac:lang", select.value);
    } catch {
      /* storage blocked: the URL parameter below still carries the choice */
    }
    const url = new URL(location.href);
    url.searchParams.set("lang", select.value);
    beforeLanguageChange?.(url);
    location.assign(url);
  });
}
