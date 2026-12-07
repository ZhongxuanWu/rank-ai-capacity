# Rank AI Capacity

Which future AI capability arrives first? Visitors see two capabilities, for example *"Reconstruct lost historical texts and recover unrecorded events"* and *"Break pseudo-random mechanisms and deduce cryptographic keys"*, and pick the one they expect sooner. Everyone's votes combine into one public leaderboard of all 250 capabilities.

The 250 capabilities form a **difficulty ladder**: 10 tiers and 10 domains, with 25 capabilities per tier and 25 per domain, from *Imminent* (close to what frontier AI can already do) to *Impossible in principle* (ruled out by known physics or logic). It follows the shape of a chart of projected capability milestones: expert cybersecurity → Millennium Prize → Nobel-level research → fusion and aging → lost texts and pseudo-random keys → simulated minds → quantum gravity → Laplace's Demon. Tiers are the designer's guess. They're never shown on vote cards and play no part in the ranking. The leaderboard compares them with where voters actually put each tier.

- **Site:** https://zhongxuanwu.github.io/rank-ai-capacity/ (GitHub Pages, served from `docs/`)
- **API:** https://rank-ai-capacity.rank-ai-capacity.workers.dev (Cloudflare Worker + D1)

## How it fits together

```
Browser (GitHub Pages, plain HTML/CSS/JS)
   │  POST /api/vote      {voter, sooner, later}
   │  GET  /api/rankings  → ranked list of all 250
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

**Pair selection.** The browser favours capabilities with fewer comparisons. Half of the pairs are close contests, since those settle the order best: neighbouring difficulty tiers while votes are scarce, then capabilities ranked near each other once there are 300+ votes. It never repeats a pair the visitor already voted on, keeps any pair they've seen (voted or skipped) out for the next 300 pairs, and rests each capability for 3 pairs after it appears. The recent list is saved in `localStorage` (`rac:recent`), so a reload doesn't bring the last pairs back (`docs/pairs.js`). Changing language preserves the unanswered pair.

**Pages.** The site has two pages, linked from the top bar.

- **Vote** (`index.html`) is the landing page and does one thing: a question, two capabilities and a "This comes first" button on each. A three-step how-to shows until a visitor has cast 3 votes. Arrow keys pick and `S` skips. A link at the bottom leads to the leaderboard.
- **Leaderboard** (`leaderboard.html`) has summary cards (expected soonest, expected last, biggest surprise versus design tier, participation), the sortable and filterable rankings table, the difficulty ladder (where voters place each tier) and an FAQ. The table defaults to the top 50 results; visitors can show 25, 50, 100 or all capabilities. The limit applies after filtering and sorting, and stays in the URL across reloads and language changes. Summary cards and the ladder always use the full ranking. The surprise card waits for two votes per capability across the catalog (500 with the current list). The "Your votes" tab (`leaderboard.html?view=mine`) ranks only the visitor's own votes, computed in the browser from `localStorage`.

**Theme.** Light by default, with a dark mode button in the top bar. The choice is saved in `localStorage` (`rac:theme`) and applied by `docs/boot.js` in each page's `<head>` before the page paints, so it doesn't flash. The visual style follows the Artificial Analysis model leaderboard: light-gray page, white table band, serif headlines, violet accent.

**Languages.** The site is translated into the languages [Claude supports](https://platform.claude.com/docs/en/build-with-claude/multilingual-support), with Chinese in both scripts: English, Spanish, Brazilian Portuguese, Italian, French, Indonesian, German, Arabic, Simplified Chinese, Traditional Chinese, Korean, Japanese, Hindi, Bengali, Swahili and Yoruba (16 in all). A language picker sits in the top bar. The language comes from `?lang=` in the URL, then the visitor's last choice (`localStorage` key `rac:lang`), then the browser's languages, then English. Chinese browsers get Traditional for `zh-Hant`, Taiwan, Hong Kong and Macau, and Simplified otherwise. Arabic switches the layout to right-to-left. Arabic, Hindi, Bengali, Chinese, Japanese, Korean and Yoruba load matching Noto fonts. The Swahili, Yoruba and Bengali translations would benefit most from a native speaker's review.

**Privacy and abuse.** Each browser gets a random voter ID. The server stores a salted SHA-256 hash of the IP address (secret `IP_SALT`) only for rate limiting: 40 votes per minute and 600 per hour per IP. Browsers can only vote from origins listed in `ALLOWED_ORIGINS` (plus `localhost`).

## Repository layout

| Path | What it is |
|---|---|
| `docs/index.html`, `vote.js` | Vote page |
| `docs/pairs.js` | Picks the next pair to vote on |
| `docs/leaderboard.html`, `leaderboard.js` | Leaderboard page |
| `docs/shared.js` | Code both pages use: API calls, vote queue, local storage, theme switch |
| `docs/boot.js` | Runs in `<head>` before paint: picks the language and theme, loads script fonts |
| `docs/i18n.js` | Translation engine: loads strings, fills `data-i18n` elements, plurals, number formats, language picker |
| `docs/i18n/*.json` | One file per language: interface strings, plus translated categories, tiers and capabilities |
| `docs/styles.css` | Styles for both pages, light and dark |
| `docs/features.json` | The 250 capabilities, 10 categories and 10 difficulty tiers |
| `docs/ranking.js` | Bradley–Terry ranking (shared with the Worker) |
| `docs/config.js` | The Worker URL the site talks to |
| `worker/src/index.js` | The vote API |
| `worker/migrations/` | D1 schema |
| `wrangler.jsonc` | Worker + D1 configuration |
| `test/` | Unit tests for the ranking, pair selection, the capability list and the translations |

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

Then open http://localhost:8000/?api=http://127.0.0.1:8787 so the site talks to the local Worker instead of production. Add `&lang=ar` (or any other code) to view a language. Links between the two pages keep both settings.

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

Deploy the Worker before publishing an expanded site so it accepts the new capability IDs. Saved ranking snapshots are automatically rebuilt when their IDs differ from the current catalog, even if no new votes have arrived. Existing votes keep their original IDs.

- **Never renumber or reuse an `id`.** Stored votes refer to ids.
- Each entry has `id`, `tier` (1–10), `category` and `text`. `npm test` checks the 250 unique IDs, coverage of every domain at every tier, and 25 capabilities per tier and per domain. Update those expectations when expanding the catalog.
- Rewording a capability is fine as long as its meaning stays the same.
- To retire one, remove it from the list and redeploy. Its old votes stay in the database but drop out of the ranking.
- To add one, give it a new id (251, 252, …).
- Update the same id under `features` in every `docs/i18n/*.json` file (except `en.json`, which uses `features.json` directly). `npm test` fails if a translation is missing.

## Translations

English interface strings live in `docs/i18n/en.json` under `ui`. Each other language has a file with the same `ui` keys plus translated `categories`, `tiers` and `features`. Capability ids and category keys never change, so votes are the same in every language.

- **Placeholders** such as `{count}` or `{tier}` must appear in every translation. Text in `[[double brackets]]` becomes a link.
- **Plurals** are objects keyed by [plural category](https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html) (`one`, `few`, `other`, …). Every plural object needs `other`. Languages without plural forms can use a plain string.
- **In HTML**, `data-i18n="key"` sets text, `data-i18n-html="key"` fills `{name}` with the child marked `data-slot="name"`, and `data-i18n-attr="title:key;aria-label:key"` sets attributes.
- **To add a language**, add it to the list in `docs/boot.js`, with `dir: "rtl"` for right-to-left scripts and `fonts` if Inter Tight and Newsreader can't render it, then create `docs/i18n/<code>.json`. `npm test` checks that every file has every key, the same placeholders and links as English, and all 250 capabilities.

## Useful queries

```bash
npx wrangler d1 execute rank-ai-capacity --remote --command "SELECT * FROM counters"
```

```bash
npx wrangler d1 execute rank-ai-capacity --remote --command "SELECT a, b, a_sooner, b_sooner FROM pairs ORDER BY a_sooner + b_sooner DESC LIMIT 20"
```

## Free-tier limits

Cloudflare's free plan allows 100,000 Worker requests per day, and D1 allows 5 million rows read and 100,000 rows written per day. A vote writes about 8 rows, so the free tier handles roughly 10,000 votes per day. The ranking is cached and recomputed at most every 2 minutes, which keeps reads well under the limit.
