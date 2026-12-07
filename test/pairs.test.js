import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COOLDOWN_PAIRS, RECENT_PAIRS, choosePair, pairKey, rememberPair } from "../docs/pairs.js";

const { features } = JSON.parse(readFileSync(new URL("../docs/features.json", import.meta.url), "utf8"));
const ids = features.map((f) => f.id);

// Small seeded PRNG (mulberry32) so failures are reproducible.
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Runs the vote page's loop: choose, remember, optionally vote. Returns the pairs shown. */
function simulate({ picks, vote, community = null, seed = 1, myVotes = {} }) {
  const random = seeded(seed);
  let recent = [];
  const shown = [];
  for (let i = 0; i < picks; i++) {
    const pair = choosePair({ features, community, myVotes, recent, random });
    shown.push(pair);
    recent = rememberPair(recent, pair);
    if (vote) myVotes[pairKey(...pair)] = pair[0];
  }
  return shown;
}

function assertSpacing(shown) {
  shown.forEach((pair, i) => {
    assert.notEqual(pair[0], pair[1], `pick ${i} pairs a capability with itself`);
    const key = pairKey(...pair);
    const window = shown.slice(Math.max(0, i - RECENT_PAIRS), i).map((p) => pairKey(...p));
    assert.ok(!window.includes(key), `pick ${i} repeats ${key} within ${RECENT_PAIRS} pairs`);
    const cooling = shown.slice(Math.max(0, i - COOLDOWN_PAIRS), i).flat();
    assert.ok(!cooling.includes(pair[0]) && !cooling.includes(pair[1]), `pick ${i} reuses a capability within ${COOLDOWN_PAIRS} pairs`);
  });
}

function fakeCommunity(seed) {
  const random = seeded(seed);
  const order = [...ids].sort(() => random() - 0.5);
  return { totalVotes: 1000, features: order.map((id) => ({ id, n: Math.floor(random() * 40) })) };
}

test("skipping: no pair comes back within the recent window and no capability within the cooldown", () => {
  for (const seed of [1, 2, 3]) assertSpacing(simulate({ picks: 1200, vote: false, seed }));
});

test("voting: a voted pair never comes back while unvoted pairs remain", () => {
  const shown = simulate({ picks: 3000, vote: true, seed: 7 });
  assert.equal(new Set(shown.map((p) => pairKey(...p))).size, shown.length);
  assertSpacing(shown);
});

test("with a community ranking, close contests pair capabilities ranked near each other", () => {
  const community = fakeCommunity(11);
  const shown = simulate({ picks: 800, vote: false, community, seed: 5 });
  assertSpacing(shown);
  const rank = new Map(community.features.map((f, i) => [f.id, i]));
  const near = shown.filter(([a, b]) => Math.abs(rank.get(a) - rank.get(b)) <= 8).length;
  assert.ok(near / shown.length > 0.3, `only ${near} of ${shown.length} pairs were close contests`);
});

test("finds the last few unvoted pairs when almost every pair has a vote", () => {
  const myVotes = {};
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) myVotes[pairKey(ids[i], ids[j])] = ids[i];
  const left = [pairKey(ids[3], ids[40]), pairKey(ids[10], ids[99]), pairKey(ids[55], ids[56])];
  for (const key of left) delete myVotes[key];
  const random = seeded(3);
  let recent = [];
  const got = [];
  for (let i = 0; i < 3; i++) {
    const pair = choosePair({ features, community: null, myVotes, recent, random });
    got.push(pairKey(...pair));
    recent = rememberPair(recent, pair);
  }
  assert.deepEqual([...got].sort(), [...left].sort());
});

test("once every pair has a vote it still offers one, never the pair just shown", () => {
  const myVotes = {};
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) myVotes[pairKey(ids[i], ids[j])] = ids[i];
  const recent = [pairKey(ids[0], ids[1])];
  const pair = choosePair({ features, community: null, myVotes, recent, random: seeded(9) });
  assert.notEqual(pairKey(...pair), recent[0]);
});

test("the recent list is capped", () => {
  let recent = [];
  for (let i = 0; i < RECENT_PAIRS + 50; i++) recent = rememberPair(recent, [ids[i % ids.length], ids[(i + 1) % ids.length]]);
  assert.equal(recent.length, RECENT_PAIRS);
});
