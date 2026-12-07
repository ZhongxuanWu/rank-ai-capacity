import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bradleyTerry, rankItems } from "../docs/ranking.js";

const data = JSON.parse(readFileSync(new URL("../docs/features.json", import.meta.url)));

test("features.json has 100 unique ids with known categories and tiers", () => {
  const ids = data.features.map((f) => f.id);
  assert.equal(ids.length, 100);
  assert.equal(new Set(ids).size, 100);
  for (const f of data.features) {
    assert.ok(data.categories[f.category], `unknown category ${f.category} on #${f.id}`);
    assert.ok(data.tiers[f.tier], `unknown tier ${f.tier} on #${f.id}`);
    assert.ok(f.text.length > 5 && f.text.length < 120, `text length on #${f.id}`);
  }
  const texts = data.features.map((f) => f.text.toLowerCase());
  assert.equal(new Set(texts).size, 100, "duplicate capability text");
});

test("the difficulty ladder is a full 10 x 10 grid: every tier covers every category once", () => {
  const cells = new Set(data.features.map((f) => `${f.tier}:${f.category}`));
  assert.equal(cells.size, 100);
  for (const tier of Object.keys(data.tiers)) {
    assert.equal(data.features.filter((f) => String(f.tier) === tier).length, 10, `tier ${tier}`);
  }
  for (const category of Object.keys(data.categories)) {
    assert.equal(data.features.filter((f) => f.category === category).length, 10, `category ${category}`);
  }
});

test("the user's two example capabilities are on the list", () => {
  const texts = data.features.map((f) => f.text);
  assert.ok(texts.includes("Reconstruct lost historical texts and recover unrecorded events"));
  assert.ok(texts.includes("Break pseudo-random mechanisms and deduce cryptographic keys"));
});

test("no votes leaves every capability at p = 0.5", () => {
  const out = bradleyTerry([1, 2, 3], []);
  for (const item of out) assert.ok(Math.abs(item.p - 0.5) < 1e-9);
});

test("recovers a known order from simulated noisy votes", () => {
  const ids = Array.from({ length: 30 }, (_, i) => i + 1);
  const truth = new Map(ids.map((id) => [id, Math.exp(-0.15 * id)])); // id 1 is soonest
  let seed = 42;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
  const counts = new Map();
  for (let k = 0; k < 20000; k++) {
    const a = ids[Math.floor(rand() * ids.length)];
    const b = ids[Math.floor(rand() * ids.length)];
    if (a === b) continue;
    const [lo, hi] = a < b ? [a, b] : [b, a];
    const key = `${lo}-${hi}`;
    const entry = counts.get(key) ?? { a: lo, b: hi, aWins: 0, bWins: 0 };
    const pLo = truth.get(lo) / (truth.get(lo) + truth.get(hi));
    if (rand() < pLo) entry.aWins++;
    else entry.bWins++;
    counts.set(key, entry);
  }
  const ranked = rankItems(bradleyTerry(ids, [...counts.values()]));
  // Spearman correlation between true order and recovered order.
  const n = ids.length;
  const d2 = ranked.reduce((sum, item) => sum + (item.rank - item.id) ** 2, 0);
  const rho = 1 - (6 * d2) / (n * (n * n - 1));
  assert.ok(rho > 0.97, `spearman ${rho}`);
  assert.equal(ranked[0].id <= 3, true);
});

test("a capability that always wins ranks first even with few votes", () => {
  const pairs = [
    { a: 1, b: 2, aWins: 3, bWins: 0 },
    { a: 1, b: 3, aWins: 3, bWins: 0 },
    { a: 2, b: 3, aWins: 1, bWins: 1 },
  ];
  const ranked = rankItems(bradleyTerry([1, 2, 3], pairs));
  assert.equal(ranked[0].id, 1);
  assert.equal(ranked[0].wins, 6);
  assert.equal(ranked[0].n, 6);
  assert.ok(Number.isFinite(ranked[0].strength));
});
