// Chooses which two capabilities the vote page shows next. No DOM or storage access,
// so the tests can run it directly.

export const RECENT_PAIRS = 300; // a pair shown (voted or skipped) stays out for this many pairs
export const COOLDOWN_PAIRS = 3; // a capability sits out this many pairs after it appears
const NEIGHBOUR_MIN_VOTES = 300; // after this many votes, close contests use community rank instead of design tier
const NEIGHBOUR_SPAN = 8; // "near each other" = within this many community ranks
const ATTEMPTS = 60;

export function pairKey(x, y) {
  return x < y ? `${x}-${y}` : `${y}-${x}`;
}

/** Adds a shown pair to the recent list (oldest first), keeping the last RECENT_PAIRS. */
export function rememberPair(recent, pair) {
  return [...recent, pairKey(...pair)].slice(-RECENT_PAIRS);
}

/**
 * Picks the next pair. Favours capabilities with few comparisons so all capabilities get ranked.
 * Half the pairs are close contests, which settle the order fastest: neighbouring design
 * tiers while votes are scarce, then capabilities ranked near each other by the community.
 *
 * Never repeats a pair this browser voted on or saw among the last RECENT_PAIRS, and never
 * shows a capability from the last COOLDOWN_PAIRS pairs. When random tries can't satisfy
 * that (a visitor who has voted on most pairs), it searches every pair and relaxes the
 * rules in order: cooldown first, then recent pairs, then (only once every pair has a vote)
 * already-voted pairs.
 *
 * @param {object} input
 * @param {{id:number, tier:number}[]} input.features
 * @param {{totalVotes:number, features:{id:number, n:number}[]}|null} input.community ranked list, soonest first
 * @param {Record<string, number>} input.myVotes keyed by pairKey
 * @param {string[]} input.recent pair keys shown recently, oldest first
 * @param {() => number} [input.random]
 * @returns {[number, number]}
 */
export function choosePair({ features, community, myVotes, recent, random = Math.random }) {
  const ids = features.map((f) => f.id);
  const tierOf = new Map(features.map((f) => [f.id, f.tier]));
  const comparisons = new Map(community ? community.features.map((f) => [f.id, f.n]) : []);
  const order = community ? community.features.map((f) => f.id) : [];
  const useRank = Boolean(community) && community.totalVotes >= NEIGHBOUR_MIN_VOTES;
  const weight = (id) => 1 / Math.sqrt((comparisons.get(id) ?? 0) + 1);

  const seen = new Set(recent);
  const cooling = new Set(recent.slice(-COOLDOWN_PAIRS).flatMap((key) => key.split("-").map(Number)));
  const ready = ids.filter((id) => !cooling.has(id));
  const orient = (a, b) => (random() < 0.5 ? [a, b] : [b, a]);

  for (let attempt = 0; attempt < ATTEMPTS && ready.length >= 2; attempt++) {
    const first = weightedPick(ready, weight, random);
    let candidates = ready;
    if (random() < 0.5) {
      if (useRank) {
        const position = order.indexOf(first);
        const near = new Set(order.slice(Math.max(0, position - NEIGHBOUR_SPAN), position + NEIGHBOUR_SPAN + 1));
        candidates = ready.filter((id) => near.has(id));
      } else {
        candidates = ready.filter((id) => Math.abs(tierOf.get(id) - tierOf.get(first)) <= 1);
      }
    }
    const second = weightedPick(candidates, (id) => (id === first ? 0 : weight(id)), random);
    if (second === undefined || second === first) continue;
    const key = pairKey(first, second);
    if (key in myVotes || seen.has(key)) continue;
    return orient(first, second);
  }

  // Exhaustive fallback. Groups, best first:
  // 0 fresh · 1 capability cooling down · 2 seen recently · 3 voted · 4 voted and seen recently.
  // The pair shown last is never repeated.
  const groups = [[], [], [], [], []];
  const last = recent.at(-1);
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i];
      const b = ids[j];
      const key = pairKey(a, b);
      if (key === last) continue;
      const voted = key in myVotes;
      const recentlySeen = seen.has(key);
      const cool = cooling.has(a) || cooling.has(b);
      const group = voted ? (recentlySeen ? 4 : 3) : recentlySeen ? 2 : cool ? 1 : 0;
      groups[group].push([a, b]);
    }
  }
  const best = groups.find((group) => group.length) ?? [[ids[0], ids[1]]];
  const [a, b] = best[Math.floor(random() * best.length)];
  return orient(a, b);
}

export function weightedPick(items, weightOf, random = Math.random) {
  const weights = items.map(weightOf);
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (!(total > 0)) return undefined;
  let remaining = random() * total;
  for (let i = 0; i < items.length; i++) {
    remaining -= weights[i];
    if (remaining < 0) return items[i];
  }
  return items[items.length - 1];
}
