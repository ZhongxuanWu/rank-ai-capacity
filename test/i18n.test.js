// Every language in boot.js has a complete translation file whose variables and links
// match the English source, and the pages only use keys that exist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";

const docs = new URL("../docs/", import.meta.url);
const read = (path) => readFileSync(new URL(path, docs), "utf8");
const features = JSON.parse(read("features.json"));
const english = JSON.parse(read("i18n/en.json"));

// Run boot.js against a stub browser whose preferred languages are `preferred`.
function boot(preferred = ["en-US"]) {
  const html = { classList: { add() {}, remove() {} }, setAttribute() {} };
  const context = {
    window: {},
    document: { documentElement: html, head: { appendChild() {} }, createElement: () => ({}) },
    location: { search: "" },
    navigator: { languages: preferred },
    URLSearchParams,
    setTimeout() {},
  };
  context.window.localStorage = { getItem: () => null, setItem() {} };
  vm.runInNewContext(read("boot.js"), context);
  return JSON.parse(JSON.stringify(context.window.RAC_I18N)); // plain objects, not the sandbox's
}

const languages = boot().languages;
const forms = (entry) => (typeof entry === "string" ? [entry] : Object.values(entry));
const variables = (entry) => new Set(forms(entry).flatMap((text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1])));
const links = (entry) => forms(entry).map((text) => (text.match(/\[\[.+?\]\]/g) ?? []).length);

test("every language describes the current catalog size", () => {
  const total = features.features.length;
  const keys = ["meta.voteDescription", "meta.leaderboardDescription", "vote.lede", "vote.nextText", "lb.intro", "ladder.dek", "faq.a3", "faq.a4"];
  for (const { code } of languages) {
    const { ui } = JSON.parse(read(`i18n/${code}.json`));
    const localized = new Intl.NumberFormat(code, { useGrouping: false }).format(total);
    for (const key of keys) {
      assert.ok(ui[key].includes(String(total)) || ui[key].includes(localized), `${code}: ${key} has an outdated total`);
    }
  }
});

test("boot.js lists the languages Claude's documentation names, with Chinese in both scripts", () => {
  assert.deepEqual(
    languages.map((l) => l.code).sort(),
    ["ar", "bn", "de", "en", "es", "fr", "hi", "id", "it", "ja", "ko", "pt-BR", "sw", "yo", "zh-CN", "zh-TW"],
  );
  for (const language of languages) assert.ok(language.name && language.short, language.code);
});

test("browser languages map to the closest translation", () => {
  const cases = {
    "zh-CN": "zh-CN", zh: "zh-CN", "zh-SG": "zh-CN", "zh-Hans-CN": "zh-CN",
    "zh-TW": "zh-TW", "zh-HK": "zh-TW", "zh-MO": "zh-TW", "zh-Hant": "zh-TW", "zh-Hant-HK": "zh-TW",
    "pt-PT": "pt-BR", "en-GB": "en", "fr-CA": "fr", "nl-NL": "en",
  };
  for (const [preferred, expected] of Object.entries(cases)) assert.equal(boot([preferred]).lang, expected, preferred);
});

for (const { code } of languages.filter((l) => l.code !== "en")) {
  test(`${code} translation is complete and consistent with English`, () => {
    const file = new URL(`i18n/${code}.json`, docs);
    assert.ok(existsSync(file), `missing docs/i18n/${code}.json`);
    const dictionary = JSON.parse(readFileSync(file, "utf8"));

    assert.deepEqual(Object.keys(dictionary.ui).sort(), Object.keys(english.ui).sort(), "UI keys differ from en.json");
    for (const [key, source] of Object.entries(english.ui)) {
      const entry = dictionary.ui[key];
      if (typeof entry === "object") assert.ok(entry.other, `${key}: plural form needs "other"`);
      for (const text of forms(entry)) assert.ok(text.trim(), `${key}: empty`);
      assert.deepEqual([...variables(entry)].sort(), [...variables(source)].sort(), `${key}: variables differ`);
      const linkCounts = new Set(links(entry));
      assert.deepEqual([...linkCounts], [Math.max(...links(source))], `${key}: [[link]] count differs`);
    }

    assert.deepEqual(Object.keys(dictionary.categories).sort(), Object.keys(features.categories).sort(), "categories");
    assert.deepEqual(Object.keys(dictionary.tiers).sort(), Object.keys(features.tiers).sort(), "tiers");
    for (const [tier, info] of Object.entries(dictionary.tiers)) assert.ok(info.name && info.blurb, `tier ${tier}`);
    assert.deepEqual(
      Object.keys(dictionary.features).map(Number).sort((a, b) => a - b),
      features.features.map((f) => f.id),
      "feature ids",
    );
    for (const [id, text] of Object.entries(dictionary.features)) assert.ok(text.trim(), `feature ${id} empty`);
    assert.equal(new Set(Object.values(dictionary.features)).size, features.features.length, "feature texts must be unique");
  });
}

test("every translation key used by the pages and scripts exists in en.json", () => {
  const used = new Set();
  for (const page of ["index.html", "leaderboard.html"]) {
    const html = read(page);
    for (const m of html.matchAll(/data-i18n(?:-html)?="([^"]+)"/g)) used.add(m[1]);
    for (const m of html.matchAll(/data-i18n-attr="([^"]+)"/g)) for (const pair of m[1].split(";")) used.add(pair.split(":")[1].trim());
  }
  for (const script of ["vote.js", "leaderboard.js", "shared.js", "i18n.js"]) {
    for (const m of read(script).matchAll(/\bt(?:HTML)?\(\s*"([\w.]+)"/g)) used.add(m[1]);
    for (const m of read(script).matchAll(/"((?:card|board|stats|vote|ladder|status|time|count)\.[\w]+)"/g)) used.add(m[1]);
  }
  const missing = [...used].filter((key) => !(key in english.ui));
  assert.deepEqual(missing, [], `keys missing from en.json: ${missing.join(", ")}`);
});
