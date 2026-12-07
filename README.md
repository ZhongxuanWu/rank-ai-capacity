# Rank AI Capacity

Which future AI capability arrives first? Visitors see two capabilities, for example *"Reconstruct lost historical texts and recover unrecorded events"* and *"Break pseudo-random mechanisms and deduce cryptographic keys"*, and pick the one they expect sooner. Everyone's votes combine into one public leaderboard of all 100 capabilities.

The 100 capabilities form a **difficulty ladder**: 10 tiers × 10 domains, from *Imminent* (close to what frontier AI can already do) to *Impossible in principle* (ruled out by known physics or logic). It follows the shape of a chart of projected capability milestones: expert cybersecurity → Millennium Prize → Nobel-level research → fusion and aging → lost texts and pseudo-random keys → simulated minds → quantum gravity → Laplace's Demon. Tiers are the designer's guess. They're never shown on vote cards and play no part in the ranking. The leaderboard compares them with where voters actually put each tier.

- **Site:** https://zhongxuanwu.github.io/rank-ai-capacity/ (GitHub Pages, served from `docs/`)
- **API:** https://rank-ai-capacity.rank-ai-capacity.workers.dev (Cloudflare Worker + D1)

## How it fits together

```
Browser (GitHub Pages, plain HTML/CSS/JS)
   │  POST /api/vote      {voter, sooner, later}
   │  GET  /api/rankings  → ranked list of all 100
   ▼
Cloudflare Worker (worker/src/index.js)
   │  validates, rate-limits per IP, upserts the vote
   ▼
Cloudflare D1 (SQLite)
   votes   one row per (voter, pair). A repeat vote changes the answer, it doesn't add one
   pairs   running totals per pair, maintained by triggers
   snapshot  the last computed ranking, recomputed at most every 2 minutes
```

The site has no runtime dependencies and no build step. `wrangler` is the only npm package, and it's a dev tool for deploying the Worker.

**Ranking.** Votes are fitted with a [Bradley–Terry model](https://en.wikipedia.org/wiki/Bradley%E2%80%93Terry_model) (`docs/ranking.js`, shared by the browser and the Worker). Each capability gets a strength. "Chance sooner" is the probability that it arrives before a typical capability (50% = middle of the pack). A weak prior keeps capabilities with few votes near 50% instead of jumping to the extremes.

**Pair selection.** The browser favours capabilities with fewer comparisons. Half of the pairs are close contests, since those settle the order best: neighbouring difficulty tiers while votes are scarce, then capabilities ranked near each other once there are 300+ votes. It avoids pairs the visitor already voted on.

**Pages.** The site has two pages, linked from the top bar.

- **Vote** (`index.html`) is the landing page and does one thing: a question, two capabilities and a "This comes first" button on each. A three-step how-to shows until a visitor has cast 3 votes. Arrow keys pick and `S` skips. A link at the bottom leads to the leaderboard.
- **Leaderboard** (`leaderboard.html`) has summary cards (expected soonest, expected last, biggest surprise versus design tier, participation), the sortable and filterable rankings table, the difficulty ladder (where voters place each tier) and an FAQ. The "Your votes" tab (`leaderboard.html?view=mine`) ranks only the visitor's own votes, computed in the browser from `localStorage`.

**Theme.** Light by default, with a dark mode button in the top bar. The choice is saved in `localStorage` (`rac:theme`) and applied by a small inline script in each page's `<head>` before the page paints, so it doesn't flash. The visual style follows the Artificial Analysis model leaderboard: light-gray page, white table band, serif headlines, violet accent.

**Privacy and abuse.** Each browser gets a random voter ID. The server stores a salted SHA-256 hash of the IP address (secret `IP_SALT`) only for rate limiting: 40 votes per minute and 600 per hour per IP. Browsers can only vote from origins listed in `ALLOWED_ORIGINS` (plus `localhost`).

## Repository layout

| Path | What it is |
|---|---|
| `docs/index.html`, `vote.js` | Vote page |
| `docs/leaderboard.html`, `leaderboard.js` | Leaderboard page |
| `docs/shared.js` | Code both pages use: API calls, vote queue, local storage, theme switch |
| `docs/styles.css` | Styles for both pages, light and dark |
| `docs/features.json` | The 100 capabilities, 10 categories and 10 difficulty tiers |
| `docs/ranking.js` | Bradley–Terry ranking (shared with the Worker) |
| `docs/config.js` | The Worker URL the site talks to |
| `worker/src/index.js` | The vote API |
| `worker/migrations/` | D1 schema |
| `wrangler.jsonc` | Worker + D1 configuration |
| `test/` | Unit tests for the ranking and the capability list |

## Local development

```bash
npm install
```

```bash
echo "IP_SALT=local-dev-salt" > .dev.vars
```

```bash
npm run db:migrate:local
```

```bash
npm run dev            # Worker on http://127.0.0.1:8787 with a local D1 database
```

In a second terminal:

```bash
npm run site           # static site on http://localhost:8000
```

Then open http://localhost:8000/?api=http://127.0.0.1:8787 so the site talks to the local Worker instead of production. Links between the two pages keep the `?api=` setting.

```bash
npm test
```

## Deploying

**Worker** (after changing `worker/`, `docs/ranking.js` or `docs/features.json`):

```bash
npm run deploy
```

**Schema changes:** add a new numbered file to `worker/migrations/`, then:

```bash
npm run db:migrate:remote
```

**Site:** push to `main`. GitHub Pages serves `docs/` (Settings → Pages → Deploy from a branch → `main` / `/docs`).

## Editing the capability list

`docs/features.json` is read by both the site and the Worker, so redeploy the Worker after editing it.

- **Never renumber or reuse an `id`.** Stored votes refer to ids.
- Each entry has `id`, `tier` (1–10), `category` and `text`. `npm test` checks that the list is still a full 10 × 10 grid. Relax that test if you add capabilities beyond 100.
- Rewording a capability is fine as long as its meaning stays the same.
- To retire one, remove it from the list and redeploy. Its old votes stay in the database but drop out of the ranking.
- To add one, give it a new id (101, 102, …).

## Useful queries

```bash
npx wrangler d1 execute rank-ai-capacity --remote --command "SELECT * FROM counters"
```

```bash
npx wrangler d1 execute rank-ai-capacity --remote --command "SELECT a, b, a_sooner, b_sooner FROM pairs ORDER BY a_sooner + b_sooner DESC LIMIT 20"
```

## Free-tier limits

Cloudflare's free plan allows 100,000 Worker requests per day, and D1 allows 5 million rows read and 100,000 rows written per day. A vote writes about 8 rows, so the free tier handles roughly 10,000 votes per day. The ranking is cached and recomputed at most every 2 minutes, which keeps reads well under the limit.
