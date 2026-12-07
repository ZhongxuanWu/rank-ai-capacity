// Runs in <head> before the page paints. It applies the saved theme and picks the
// visitor's language, so the page never flashes the wrong theme or English text.
// Language order: ?lang= in the URL, then the saved choice, then the browser's languages.
(function () {
  // The languages Claude's documentation lists, with Chinese in both scripts. Each has a file in i18n/.
  // `fonts` loads Google Noto fonts for scripts that Inter Tight and Newsreader don't cover,
  // and for Yoruba, whose stacked tone marks they position badly.
  var LANGUAGES = [
    { code: "en", name: "English", short: "EN" },
    { code: "id", name: "Bahasa Indonesia", short: "ID" },
    { code: "de", name: "Deutsch", short: "DE" },
    { code: "es", name: "Español", short: "ES" },
    { code: "fr", name: "Français", short: "FR" },
    { code: "it", name: "Italiano", short: "IT" },
    { code: "sw", name: "Kiswahili", short: "SW" },
    { code: "pt-BR", name: "Português (Brasil)", short: "PT" },
    { code: "yo", name: "Yorùbá", short: "YO", fonts: "Noto+Sans:wght@400;500;600;700&family=Noto+Serif:wght@400;500" },
    { code: "ar", name: "العربية", short: "AR", dir: "rtl", fonts: "Noto+Sans+Arabic:wght@400;500;600;700&family=Noto+Naskh+Arabic:wght@400;500" },
    { code: "hi", name: "हिन्दी", short: "HI", fonts: "Noto+Sans+Devanagari:wght@400;500;600;700&family=Noto+Serif+Devanagari:wght@400;500" },
    { code: "bn", name: "বাংলা", short: "BN", fonts: "Noto+Sans+Bengali:wght@400;500;600;700&family=Noto+Serif+Bengali:wght@400;500" },
    { code: "ko", name: "한국어", short: "KO", fonts: "Noto+Sans+KR:wght@400;500;600;700&family=Noto+Serif+KR:wght@400;500" },
    { code: "ja", name: "日本語", short: "JA", fonts: "Noto+Sans+JP:wght@400;500;600;700&family=Noto+Serif+JP:wght@400;500" },
    { code: "zh-CN", name: "简体中文", short: "简中", fonts: "Noto+Sans+SC:wght@400;500;600;700&family=Noto+Serif+SC:wght@400;500" },
    { code: "zh-TW", name: "繁體中文", short: "繁中", fonts: "Noto+Sans+TC:wght@400;500;600;700&family=Noto+Serif+TC:wght@400;500" }
  ];

  var store = null;
  try { store = window.localStorage; } catch (e) { /* storage blocked */ }
  function get(key) { try { return store ? store.getItem(key) : null; } catch (e) { return null; } }
  function set(key, value) { try { if (store) store.setItem(key, value); } catch (e) { /* ignore */ } }

  // Exact match first ("pt-BR"), then by base language ("pt-PT" -> "pt-BR", "en-GB" -> "en").
  // Chinese goes by script: Traditional for zh-Hant, Taiwan, Hong Kong and Macau, else Simplified.
  function match(tag) {
    if (!tag) return null;
    var wanted = String(tag).toLowerCase(), i;
    for (i = 0; i < LANGUAGES.length; i++) if (LANGUAGES[i].code.toLowerCase() === wanted) return LANGUAGES[i];
    var base = wanted.split("-")[0];
    if (base === "zh") wanted = /-(hant|tw|hk|mo)(-|$)/.test(wanted) ? "zh-tw" : "zh-cn";
    for (i = 0; i < LANGUAGES.length; i++) if (LANGUAGES[i].code.toLowerCase() === wanted) return LANGUAGES[i];
    for (i = 0; i < LANGUAGES.length; i++) if (LANGUAGES[i].code.toLowerCase().split("-")[0] === base) return LANGUAGES[i];
    return null;
  }

  var fromUrl = null;
  try { fromUrl = match(new URLSearchParams(location.search).get("lang")); } catch (e) { /* old browser */ }
  if (fromUrl) set("rac:lang", fromUrl.code);
  var language = fromUrl || match(get("rac:lang"));
  if (!language) {
    var preferred = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
    for (var i = 0; i < preferred.length && !language; i++) language = match(preferred[i]);
  }
  language = language || LANGUAGES[0];

  var root = document.documentElement;
  root.lang = language.code;
  root.dir = language.dir || "ltr";
  if (get("rac:theme") === "dark") root.setAttribute("data-theme", "dark");

  if (language.code !== "en") {
    // Hide the English placeholder text until the translation is in (never longer than 3 s).
    root.classList.add("i18n-pending");
    setTimeout(function () { root.classList.remove("i18n-pending"); }, 3000);
  }
  if (language.fonts) {
    var link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "https://fonts.googleapis.com/css2?family=" + language.fonts + "&display=swap";
    document.head.appendChild(link);
  }

  window.RAC_I18N = { languages: LANGUAGES, lang: language.code };
})();
