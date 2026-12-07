// Bradley–Terry ranking, shared by the browser (docs/leaderboard.js) and the Worker (worker/src/index.js).
//
// Every vote says "capability X arrives sooner than capability Y". The model gives each
// capability a strength s, and assumes P(X before Y) = s_X / (s_X + s_Y). We fit the
// strengths with the standard MM (minorize–maximize) iteration.
//
// A weak prior keeps the fit stable when data is thin: every capability gets `prior`
// virtual wins and `prior` virtual losses against a reference capability of strength 1.
// So a capability with no votes sits at strength 1, and `p = s / (s + 1)` reads as
// "chance it arrives before a typical capability".

/**
 * @param {number[]} ids  every capability id
 * @param {{a:number, b:number, aWins:number, bWins:number}[]} pairs
 *        aWins = number of votes saying a comes before b
 * @returns {{id:number, strength:number, p:number, wins:number, losses:number, n:number}[]}
 */
export function bradleyTerry(ids, pairs, { prior = 1, maxIterations = 1000, tolerance = 1e-7 } = {}) {
  const index = new Map(ids.map((id, i) => [id, i]));
  const count = ids.length;
  const wins = new Float64Array(count);
  const games = new Float64Array(count);
  const edges = [];

  for (const { a, b, aWins, bWins } of pairs) {
    const i = index.get(a);
    const j = index.get(b);
    const total = aWins + bWins;
    if (i === undefined || j === undefined || i === j || total <= 0) continue;
    wins[i] += aWins;
    wins[j] += bWins;
    games[i] += total;
    games[j] += total;
    edges.push([i, j, total]);
  }

  let strength = new Float64Array(count).fill(1);
  for (let iteration = 0; iteration < maxIterations; iteration++) {
    const denominator = new Float64Array(count);
    for (const [i, j, total] of edges) {
      const share = total / (strength[i] + strength[j]);
      denominator[i] += share;
      denominator[j] += share;
    }
    const next = new Float64Array(count);
    let largestChange = 0;
    for (let i = 0; i < count; i++) {
      next[i] = (wins[i] + prior) / (denominator[i] + (2 * prior) / (strength[i] + 1));
      largestChange = Math.max(largestChange, Math.abs(Math.log(next[i] / strength[i])));
    }
    strength = next;
    if (largestChange < tolerance) break;
  }

  return ids.map((id, i) => ({
    id,
    strength: strength[i],
    p: strength[i] / (strength[i] + 1),
    wins: wins[i],
    losses: games[i] - wins[i],
    n: games[i],
  }));
}

/** Sort strongest (soonest) first and number the result 1..N. */
export function rankItems(items) {
  return [...items]
    .sort((x, y) => y.strength - x.strength || y.n - x.n || x.id - y.id)
    .map((item, i) => ({ ...item, rank: i + 1 }));
}
