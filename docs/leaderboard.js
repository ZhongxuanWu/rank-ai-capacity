// Leaderboard page: summary cards, the ranked table, the difficulty ladder.
import { bradleyTerry, rankItems } from "./ranking.js";
import { escapeHTML, formatNumber, formatPercent, initI18n, isRTL, t, tHTML, tierLabel, timeAgo } from "./i18n.js";
import { API_BASE, createVoteQueue, fetchRankings, initTheme, loadFeatures, loadMyVotes, pageLink } from "./shared.js";

const REFRESH_MS = 60_000;
const DEFAULT_ROW_LIMIT = "50";
const ROW_LIMITS = ["25", DEFAULT_ROW_LIMIT, "100", "all"];
const DEFAULT_SORT_DIRECTION = { rank: "asc", votes: "desc", tier: "asc" };
const requestedLimit = new URLSearchParams(location.search).get("limit");

const state = {
  data: null,
  community: null,
  communityError: false,
  myVotes: loadMyVotes(),
  view: new URLSearchParams(location.search).get("view") === "mine" ? "mine" : "community",
  sort: { key: "rank", direction: "asc" },
  limit: ROW_LIMITS.includes(requestedLimit) ? requestedLimit : DEFAULT_ROW_LIMIT,
};

const byId = (id) => document.getElementById(id);
const els = {
  tabs: [...document.querySelectorAll('.segmented [role="tab"]')],
  sortButtons: [...document.querySelectorAll("[data-sort]")],
  stats: byId("stats"),
  search: byId("search"),
  category: byId("category"),
  tier: byId("tier"),
  limit: byId("row-limit"),
  count: byId("board-count"),
  board: byId("board"),
  empty: byId("empty"),
  ladder: byId("ladder-list"),
  cardSoon: byId("card-soon"),
  cardLate: byId("card-late"),
  cardSurprise: byId("card-surprise"),
  cardVotes: byId("card-votes"),
  cardLive: byId("card-live"),
};

init();

async function init() {
  initTheme();
  await initI18n();
  for (const link of document.querySelectorAll("a[data-page]")) link.href = pageLink(link.getAttribute("href"));
  bindEvents();
  selectTab(state.view);

  try {
    state.data = await loadFeatures();
  } catch (err) {
    console.error(err);
    els.empty.textContent = t("board.loadError");
    els.empty.hidden = false;
    return;
  }

  for (const [key, label] of Object.entries(state.data.categories)) els.category.add(new Option(label, key));
  for (const [key, info] of Object.entries(state.data.tiers)) els.tier.add(new Option(tierLabel(key, info.name), key));
  for (const limit of ROW_LIMITS) {
    const label = limit === "all" ? `${t("board.all")} (${formatNumber(state.data.features.length)})` : formatNumber(Number(limit));
    els.limit.add(new Option(label, limit));
  }
  els.limit.value = state.limit;
  if (API_BASE) byId("api-link").href = `${API_BASE}/api/rankings`; // looked up late: translation re-creates the link

  renderAll();
  createVoteQueue().flush(); // send any votes still queued from the vote page
  await refresh();
  setInterval(() => {
    if (!document.hidden) refresh();
  }, REFRESH_MS);
  setInterval(() => {
    if (!document.hidden && state.community) renderStats();
  }, 15_000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.community && Date.now() - state.community.fetchedAt > REFRESH_MS) refresh();
  });
}

function bindEvents() {
  els.search.addEventListener("input", renderBoard);
  els.category.addEventListener("change", renderBoard);
  els.tier.addEventListener("change", renderBoard);
  els.limit.addEventListener("change", () => {
    state.limit = els.limit.value;
    const url = new URL(location.href);
    if (state.limit === DEFAULT_ROW_LIMIT) url.searchParams.delete("limit");
    else url.searchParams.set("limit", state.limit);
    history.replaceState(null, "", url);
    renderBoard();
  });
  for (const tab of els.tabs) {
    tab.addEventListener("click", () => {
      selectTab(tab.dataset.view);
      const url = new URL(location.href);
      if (state.view === "mine") url.searchParams.set("view", "mine");
      else url.searchParams.delete("view");
      history.replaceState(null, "", url);
      renderBoard();
    });
  }
  for (const button of els.sortButtons) {
    button.addEventListener("click", () => {
      const key = button.dataset.sort;
      const flip = state.sort.direction === "asc" ? "desc" : "asc";
      state.sort = { key, direction: state.sort.key === key ? flip : DEFAULT_SORT_DIRECTION[key] };
      renderBoard();
    });
  }
}

function selectTab(view) {
  state.view = view;
  for (const t of els.tabs) t.setAttribute("aria-selected", String(t.dataset.view === view));
}

async function refresh() {
  try {
    state.community = await fetchRankings();
    state.communityError = false;
  } catch (err) {
    console.warn(err);
    state.communityError = true;
  }
  renderAll();
}

function myRanking() {
  const pairs = Object.entries(state.myVotes).map(([key, winner]) => {
    const [a, b] = key.split("-").map(Number);
    return { a, b, aWins: winner === a ? 1 : 0, bWins: winner === b ? 1 : 0 };
  });
  const ids = state.data.features.map((f) => f.id);
  return rankItems(bradleyTerry(ids, pairs).filter((item) => item.n > 0));
}

/* ---------- Rendering ---------- */

function renderAll() {
  if (!state.data) return;
  renderCards();
  renderBoard();
  renderLadder();
}

function renderCards() {
  const c = state.community;
  const mine = Object.keys(state.myVotes).length;
  const voteLink = pageLink("index.html");
  if (!c) {
    const message = state.communityError ? t("card.error") : t("common.loading");
    for (const el of [els.cardSoon, els.cardLate, els.cardSurprise, els.cardVotes]) el.textContent = message;
    return;
  }

  const rows = c.features;
  if (c.totalVotes === 0) {
    els.cardSoon.textContent = t("card.soonestEmpty");
    els.cardLate.textContent = t("card.latestEmpty");
    els.cardSurprise.textContent = t("card.surpriseEmpty");
    els.cardVotes.innerHTML = tHTML("card.participationEmpty", {}, { link: voteLink });
  } else {
    els.cardSoon.innerHTML = topListHTML(rows.slice(0, 3));
    els.cardLate.innerHTML = topListHTML(rows.slice(-3).reverse());
    els.cardSurprise.innerHTML = surpriseHTML(c);
    const strong = { strong: true };
    const total = tHTML(
      "card.participationText",
      {
        count: c.totalVotes,
        votes: { html: tHTML("count.votes", { count: c.totalVotes }, strong) },
        people: { html: tHTML("count.people", { count: c.totalVoters }, strong) },
      },
      strong,
    );
    const yours = mine ? tHTML("card.youAdded", { count: mine }) : tHTML("card.addYours", {}, { link: voteLink });
    els.cardVotes.innerHTML = `${total} ${yours}`;
  }
  els.cardLive.hidden = state.communityError;
}

function topListHTML(rows) {
  return `<ol>${rows.map((row) => `<li><span>#${formatNumber(row.rank)}</span>${escapeHTML(state.data.byId.get(row.id).text)}</li>`).join("")}</ol>`;
}

// The capability whose community rank is furthest from its design tier.
function surpriseHTML(c) {
  // Keep the same evidence per capability as the catalog grows.
  const minVotes = state.data.features.length * 2;
  if (c.totalVotes < minVotes) {
    return escapeHTML(t("card.surpriseNeeds", { count: minVotes - c.totalVotes }));
  }
  const perTier = state.data.features.length / Object.keys(state.data.tiers).length;
  let best = null;
  for (const row of c.features) {
    if (row.n < 5) continue;
    const feature = state.data.byId.get(row.id);
    const delta = Math.ceil(row.rank / perTier) - feature.tier;
    if (!best || Math.abs(delta) > Math.abs(best.delta) || (Math.abs(delta) === Math.abs(best.delta) && row.n > best.row.n)) {
      best = { row, feature, delta };
    }
  }
  if (!best || Math.abs(best.delta) < 2) return escapeHTML(t("card.surpriseNone"));
  const tier = tierLabel(best.feature.tier, state.data.tiers[best.feature.tier].name);
  const note = t(best.delta < 0 ? "card.surpriseSooner" : "card.surpriseLater", { rank: best.row.rank, tier });
  return `<strong>${escapeHTML(best.feature.text)}</strong><span class="note">${escapeHTML(note)}</span>`;
}

function renderBoard() {
  if (!state.data) return;
  const rows = state.view === "community" ? state.community?.features ?? [] : myRanking();
  renderStats();

  const query = els.search.value.trim().toLowerCase();
  const category = els.category.value;
  const tier = els.tier.value;
  const visible = rows.filter((row) => {
    const f = state.data.byId.get(row.id);
    return (
      f &&
      (!category || f.category === category) &&
      (!tier || String(f.tier) === tier) &&
      (!query || f.text.toLowerCase().includes(query) || state.data.categories[f.category].toLowerCase().includes(query))
    );
  });

  const sorted = sortRows(visible);
  const shown = state.limit === "all" ? sorted : sorted.slice(0, Number(state.limit));
  els.board.innerHTML = shown.map(rowHTML).join("");
  els.count.textContent = t("board.showing", { shown: shown.length, total: visible.length });
  els.count.hidden = rows.length === 0;

  let empty = "";
  if (rows.length === 0) {
    if (state.view === "mine") empty = tHTML("board.mineEmpty", {}, { link: pageLink("index.html") });
    else empty = escapeHTML(state.communityError ? t("board.error") : t("board.loading"));
  } else if (visible.length === 0) {
    empty = escapeHTML(t("board.noMatch"));
  }
  els.empty.innerHTML = empty;
  els.empty.hidden = !empty;

  for (const button of els.sortButtons) {
    const th = button.closest("th");
    const active = button.dataset.sort === state.sort.key;
    th.classList.toggle("sorted", active);
    th.dataset.direction = active ? state.sort.direction : "";
    if (active) th.setAttribute("aria-sort", state.sort.direction === "asc" ? "ascending" : "descending");
    else th.removeAttribute("aria-sort");
  }
}

function sortRows(rows) {
  const { key, direction } = state.sort;
  const sign = direction === "asc" ? 1 : -1;
  const value = (row) => (key === "votes" ? row.n : key === "tier" ? state.data.byId.get(row.id).tier : row.rank);
  return [...rows].sort((x, y) => sign * (value(x) - value(y)) || x.rank - y.rank);
}

function renderStats() {
  if (state.view === "mine") {
    const count = Object.keys(state.myVotes).length;
    els.stats.textContent = count ? t("stats.mine", { count }) : t("stats.mineEmpty");
    return;
  }
  const c = state.community;
  if (!c) {
    els.stats.textContent = state.communityError ? t("stats.offline") : t("board.loading");
    return;
  }
  const stale = state.communityError ? ` ${t("stats.stale")}` : "";
  els.stats.textContent =
    c.totalVotes === 0
      ? t("stats.none")
      : t("stats.community", {
          count: c.totalVotes,
          total: c.features.length,
          votes: t("count.votes", { count: c.totalVotes }),
          time: timeAgo(c.updatedAt),
        }) + stale;
}

function rowHTML(row) {
  const f = state.data.byId.get(row.id);
  const percent = formatPercent(row.p);
  const thin = row.n < 3;
  const unranked = row.n === 0; // no data yet: its position is just list order
  const votes = t("count.votes", { count: row.n });
  const note = unranked ? ` · ${t("board.notRanked")}` : thin ? ` · ${t("board.fewVotes")}` : "";
  return `<tr${thin ? ' class="thin"' : ""}>
    <td class="c-rank">${unranked ? `<span aria-label="${escapeHTML(t("board.notRanked"))}">–</span>` : formatNumber(row.rank)}</td>
    <td class="c-cap"><span class="cap-wrap"><span class="cat-bar cat-${f.category}" aria-hidden="true"></span><span class="cap-body"><span class="cap-text">${escapeHTML(
      f.text,
    )}</span><span class="cap-meta">${escapeHTML(state.data.categories[f.category])}<span class="meta-votes"> · ${escapeHTML(votes)}</span>${escapeHTML(
      note,
    )}</span></span></span></td>
    <td class="c-chance"><span class="bar" title="${escapeHTML(t("board.barTitle", { percent }))}"><span class="bar-fill" style="width:${
      row.p * 100
    }%"></span></span><span class="pct">${percent}</span></td>
    <td class="c-votes">${formatNumber(row.n)}</td>
    <td class="c-tier"><span class="tier-tag"><b>${escapeHTML(t("tier.short", { n: f.tier }))}</b>${escapeHTML(state.data.tiers[f.tier].name)}</span></td>
  </tr>`;
}

// For each design tier, where the community places its capabilities: the span from
// its soonest to latest member, and the average rank.
function renderLadder() {
  const c = state.community;
  const ranks = new Map(c && c.totalVotes > 0 ? c.features.map((row) => [row.id, row.rank]) : []);
  const total = state.data.features.length;
  const position = (rank) => ((rank - 1) / (total - 1)) * 100;

  els.ladder.innerHTML = Object.entries(state.data.tiers)
    .map(([tier, info]) => {
      const memberRanks = state.data.features.filter((f) => String(f.tier) === tier).map((f) => ranks.get(f.id)).filter(Boolean);
      let track = `<span class="range-empty">${escapeHTML(t("ladder.noVotes"))}</span>`;
      let average = "—";
      if (memberRanks.length) {
        const mean = memberRanks.reduce((sum, r) => sum + r, 0) / memberRanks.length;
        const low = Math.min(...memberRanks);
        const high = Math.max(...memberRanks);
        average = formatNumber(Math.round(mean));
        const title = t("ladder.rangeTitle", { low, high, average: Math.round(mean) });
        // Right-to-left pages run the track from the right: soonest on the right.
        const side = isRTL ? "right" : "left";
        track = `<span class="range" title="${escapeHTML(title)}"><span class="range-span" style="${side}:${position(low)}%;width:${
          position(high) - position(low)
        }%"></span><span class="range-dot" style="${side}:${position(mean)}%"></span></span>`;
      }
      return `<li>
        <span class="tier-num">${escapeHTML(t("tier.short", { n: Number(tier) }))}</span>
        <span class="tier-info"><b>${escapeHTML(info.name)}</b><span>${escapeHTML(info.blurb)}</span></span>
        <span class="tier-track">${track}</span>
        <span class="tier-avg">${average}</span>
      </li>`;
    })
    .join("");
}
