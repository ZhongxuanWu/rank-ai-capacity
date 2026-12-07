// Leaderboard page: summary cards, the ranked table, the difficulty ladder.
import { bradleyTerry, rankItems } from "./ranking.js";
import {
  API_BASE,
  createVoteQueue,
  escapeHTML,
  fetchRankings,
  formatNumber,
  initTheme,
  loadFeatures,
  loadMyVotes,
  pageLink,
  plural,
  timeAgo,
} from "./shared.js";

const REFRESH_MS = 60_000;
const SURPRISE_MIN_VOTES = 200; // below this, rank-vs-tier gaps are mostly noise
const DEFAULT_SORT_DIRECTION = { rank: "asc", votes: "desc", tier: "asc" };

const state = {
  data: null,
  community: null,
  communityError: false,
  myVotes: loadMyVotes(),
  view: new URLSearchParams(location.search).get("view") === "mine" ? "mine" : "community",
  sort: { key: "rank", direction: "asc" },
};

const byId = (id) => document.getElementById(id);
const els = {
  tabs: [...document.querySelectorAll('.segmented [role="tab"]')],
  sortButtons: [...document.querySelectorAll("[data-sort]")],
  stats: byId("stats"),
  search: byId("search"),
  category: byId("category"),
  tier: byId("tier"),
  board: byId("board"),
  empty: byId("empty"),
  ladder: byId("ladder-list"),
  cardSoon: byId("card-soon"),
  cardLate: byId("card-late"),
  cardSurprise: byId("card-surprise"),
  cardVotes: byId("card-votes"),
  cardLive: byId("card-live"),
  apiLink: byId("api-link"),
};

init();

async function init() {
  initTheme();
  for (const link of document.querySelectorAll("a[data-page]")) link.href = pageLink(link.getAttribute("href"));
  bindEvents();
  selectTab(state.view);

  try {
    state.data = await loadFeatures();
  } catch (err) {
    console.error(err);
    els.empty.textContent = "Couldn't load the capability list. Please reload the page.";
    els.empty.hidden = false;
    return;
  }

  for (const [key, label] of Object.entries(state.data.categories)) els.category.add(new Option(label, key));
  for (const [key, info] of Object.entries(state.data.tiers)) els.tier.add(new Option(`T${key} · ${info.name}`, key));
  if (API_BASE) els.apiLink.href = `${API_BASE}/api/rankings`;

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
  if (!c) {
    const message = state.communityError ? "Couldn't load the ranking. Trying again every minute." : "Loading…";
    for (const el of [els.cardSoon, els.cardLate, els.cardSurprise, els.cardVotes]) el.textContent = message;
    return;
  }

  const rows = c.features;
  if (c.totalVotes === 0) {
    els.cardSoon.textContent = "No votes yet. The first votes decide what tops the list.";
    els.cardLate.textContent = "No votes yet. Laplace's Demon is waiting somewhere down here.";
    els.cardSurprise.textContent = "Surprises appear once voters disagree with the difficulty tiers.";
    els.cardVotes.innerHTML = `No votes yet. <a href="${pageLink("index.html")}">Cast the first one</a>.`;
  } else {
    els.cardSoon.innerHTML = topListHTML(rows.slice(0, 3));
    els.cardLate.innerHTML = topListHTML(rows.slice(-3).reverse());
    els.cardSurprise.innerHTML = surpriseHTML(c);
    const yours = mine ? `You've added ${formatNumber(mine)}.` : `<a href="${pageLink("index.html")}">Add yours</a>.`;
    els.cardVotes.innerHTML = `<strong>${formatNumber(c.totalVotes)}</strong> ${c.totalVotes === 1 ? "vote" : "votes"} from <strong>${formatNumber(
      c.totalVoters,
    )}</strong> ${c.totalVoters === 1 ? "person" : "people"}. ${yours}`;
  }
  els.cardLive.hidden = state.communityError;
}

function topListHTML(rows) {
  return `<ol>${rows.map((row) => `<li><span>#${row.rank}</span>${escapeHTML(state.data.byId.get(row.id).text)}</li>`).join("")}</ol>`;
}

// The capability whose community rank is furthest from its design tier.
function surpriseHTML(c) {
  if (c.totalVotes < SURPRISE_MIN_VOTES) {
    return `Needs about ${formatNumber(SURPRISE_MIN_VOTES - c.totalVotes)} more votes before rank-versus-tier gaps mean much.`;
  }
  const perTier = c.features.length / Object.keys(state.data.tiers).length;
  let best = null;
  for (const row of c.features) {
    if (row.n < 5) continue;
    const feature = state.data.byId.get(row.id);
    const delta = Math.ceil(row.rank / perTier) - feature.tier;
    if (!best || Math.abs(delta) > Math.abs(best.delta) || (Math.abs(delta) === Math.abs(best.delta) && row.n > best.row.n)) {
      best = { row, feature, delta };
    }
  }
  if (!best || Math.abs(best.delta) < 2) return "No big surprises yet. Voters broadly agree with the difficulty tiers.";
  const direction = best.delta < 0 ? "far sooner" : "far later";
  const tier = state.data.tiers[best.feature.tier];
  return `<strong>${escapeHTML(best.feature.text)}</strong><span class="note">Voters rank it #${best.row.rank}, ${direction} than its design tier, T${
    best.feature.tier
  } · ${escapeHTML(tier.name)}.</span>`;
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

  els.board.innerHTML = sortRows(visible).map(rowHTML).join("");

  let empty = "";
  if (rows.length === 0) {
    if (state.view === "mine") empty = `You haven't voted yet. <a href="${pageLink("index.html")}">Vote on a few pairs</a> and your own ranking appears here.`;
    else empty = state.communityError ? "Couldn't load the community ranking. Trying again every minute." : "Loading the ranking…";
  } else if (visible.length === 0) {
    empty = "No capabilities match these filters.";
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
    els.stats.textContent = count
      ? `Your own ranking from ${plural(count, "vote", "votes")} on this device. It lists only capabilities you've compared.`
      : "Your own ranking appears here once you vote.";
    return;
  }
  const c = state.community;
  if (!c) {
    els.stats.textContent = state.communityError ? "Couldn't reach the vote server." : "Loading the ranking…";
    return;
  }
  const stale = state.communityError ? " Couldn't refresh just now." : "";
  els.stats.textContent =
    c.totalVotes === 0
      ? "No votes yet."
      : `Everyone's ranking of all ${c.features.length} capabilities from ${plural(c.totalVotes, "vote", "votes")} · updated ${timeAgo(c.updatedAt)}.${stale}`;
}

function rowHTML(row) {
  const f = state.data.byId.get(row.id);
  const percent = Math.round(row.p * 100);
  const thin = row.n < 3;
  const unranked = row.n === 0; // no data yet: its position is just list order
  const votes = plural(row.n, "vote", "votes");
  const note = unranked ? " · not ranked yet" : thin ? " · few votes so far" : "";
  return `<tr${thin ? ' class="thin"' : ""}>
    <td class="c-rank">${unranked ? '<span aria-label="not ranked yet">–</span>' : row.rank}</td>
    <td class="c-cap"><span class="cap-wrap"><span class="cat-bar cat-${f.category}" aria-hidden="true"></span><span class="cap-body"><span class="cap-text">${escapeHTML(
      f.text,
    )}</span><span class="cap-meta">${escapeHTML(state.data.categories[f.category])}<span class="meta-votes"> · ${votes}</span>${note}</span></span></span></td>
    <td class="c-chance"><span class="bar" title="${percent}% chance it arrives before a typical capability"><span class="bar-fill" style="width:${
      row.p * 100
    }%"></span></span><span class="pct">${percent}%</span></td>
    <td class="c-votes">${formatNumber(row.n)}</td>
    <td class="c-tier"><span class="tier-tag"><b>T${f.tier}</b>${escapeHTML(state.data.tiers[f.tier].name)}</span></td>
  </tr>`;
}

// For each design tier, where the community places its 10 capabilities: the span from
// its soonest to latest member, and the average rank.
function renderLadder() {
  const c = state.community;
  const ranks = new Map(c && c.totalVotes > 0 ? c.features.map((row) => [row.id, row.rank]) : []);
  const total = state.data.features.length;
  const position = (rank) => ((rank - 1) / (total - 1)) * 100;

  els.ladder.innerHTML = Object.entries(state.data.tiers)
    .map(([tier, info]) => {
      const memberRanks = state.data.features.filter((f) => String(f.tier) === tier).map((f) => ranks.get(f.id)).filter(Boolean);
      let track = '<span class="range-empty">No votes yet</span>';
      let average = "—";
      if (memberRanks.length) {
        const mean = memberRanks.reduce((sum, r) => sum + r, 0) / memberRanks.length;
        const low = Math.min(...memberRanks);
        const high = Math.max(...memberRanks);
        average = String(Math.round(mean));
        track = `<span class="range" title="Ranks ${low} to ${high}, average ${average}"><span class="range-span" style="left:${position(low)}%;width:${
          position(high) - position(low)
        }%"></span><span class="range-dot" style="left:${position(mean)}%"></span></span>`;
      }
      return `<li>
        <span class="tier-num">T${tier}</span>
        <span class="tier-info"><b>${escapeHTML(info.name)}</b><span>${escapeHTML(info.blurb)}</span></span>
        <span class="tier-track">${track}</span>
        <span class="tier-avg">${average}</span>
      </li>`;
    })
    .join("");
}
