import { API_BASE as CONFIGURED_API_BASE } from "./config.js";
import { bradleyTerry, rankItems } from "./ranking.js";

const API_BASE = resolveApiBase();
const REFRESH_MS = 60_000;
const NEIGHBOUR_MIN_VOTES = 300; // after this many votes, close contests use community rank instead of design tier
const SURPRISE_MIN_VOTES = 200; // below this, rank-vs-tier gaps are mostly noise
const VOTER_PATTERN = /^[A-Za-z0-9-]{8,64}$/;
const KEYS = { voter: "rac:voter", votes: "rac:votes", pending: "rac:pending" };
const DEFAULT_SORT_DIRECTION = { rank: "asc", votes: "desc", tier: "asc" };

const storage = openStorage();
const state = {
  features: [],
  byId: new Map(),
  categories: {},
  tiers: {},
  community: null, // latest /api/rankings response
  communityError: false,
  myVotes: storage.getJSON(KEYS.votes, {}), // "lowId-highId" -> id voted sooner
  pending: storage.getJSON(KEYS.pending, []), // votes not yet accepted by the server
  voter: null,
  pair: null,
  busy: false,
  view: "community",
  sort: { key: "rank", direction: "asc" },
  votesSinceRefresh: 0,
};

const byId = (id) => document.getElementById(id);
const els = {
  left: byId("opt-left"),
  right: byId("opt-right"),
  skip: byId("skip"),
  myCount: byId("my-count"),
  status: byId("vote-status"),
  srLive: byId("sr-live"),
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
  state.voter = getVoterId();
  bindEvents();

  try {
    const response = await fetch("features.json");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    state.features = data.features;
    state.categories = data.categories;
    state.tiers = data.tiers;
    state.byId = new Map(data.features.map((f) => [f.id, f]));
  } catch (err) {
    console.error(err);
    els.left.querySelector(".opt-text").textContent = "Couldn't load the capability list.";
    els.right.querySelector(".opt-text").textContent = "Please reload the page.";
    return;
  }

  for (const [key, label] of Object.entries(state.categories)) els.category.add(new Option(label, key));
  for (const [key, info] of Object.entries(state.tiers)) els.tier.add(new Option(`T${key} · ${info.name}`, key));
  if (API_BASE) els.apiLink.href = `${API_BASE}/api/rankings`;

  updateMyCount();
  showNextPair();
  renderAll();

  await refreshCommunity();
  flushPending();
  setInterval(() => {
    if (!document.hidden) refreshCommunity();
  }, REFRESH_MS);
  setInterval(() => {
    if (!document.hidden && state.community) renderStats();
  }, 15_000);
}

function bindEvents() {
  els.left.addEventListener("click", () => vote("left"));
  els.right.addEventListener("click", () => vote("right"));
  els.skip.addEventListener("click", skip);
  els.search.addEventListener("input", renderBoard);
  els.category.addEventListener("change", renderBoard);
  els.tier.addEventListener("change", renderBoard);
  for (const tab of els.tabs) {
    tab.addEventListener("click", () => {
      state.view = tab.dataset.view;
      for (const t of els.tabs) t.setAttribute("aria-selected", String(t === tab));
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
  document.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.target.closest("input, select, textarea, [role='tablist'], summary")) return;
    if (event.key === "ArrowLeft") vote("left");
    else if (event.key === "ArrowRight") vote("right");
    else if (event.key === "s" || event.key === "S") skip();
    else return;
    event.preventDefault();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.community && Date.now() - state.community.fetchedAt > REFRESH_MS) refreshCommunity();
  });
  window.addEventListener("online", flushPending);
}

/* ---------- Voting ---------- */

function vote(side) {
  if (state.busy || !state.pair) return;
  state.busy = true;

  const [left, right] = state.pair;
  const sooner = side === "left" ? left : right;
  const later = side === "left" ? right : left;
  state.myVotes[pairKey(sooner, later)] = sooner;
  storage.setJSON(KEYS.votes, state.myVotes);
  state.pending.push({ sooner, later });
  storage.setJSON(KEYS.pending, state.pending);

  (side === "left" ? els.left : els.right).classList.add("chosen");
  (side === "left" ? els.right : els.left).classList.add("passed");
  els.srLive.textContent = `Voted: "${state.byId.get(sooner).text}" comes sooner. Next pair.`;

  updateMyCount();
  renderCards();
  if (state.view === "mine") renderBoard();
  flushPending();
  setTimeout(showNextPair, prefersReducedMotion() ? 150 : 520);
}

function skip() {
  if (state.busy || !state.pair) return;
  showNextPair();
}

function showNextPair() {
  state.pair = choosePair();
  state.pair.forEach((id, i) => {
    const el = i === 0 ? els.left : els.right;
    const feature = state.byId.get(id);
    el.querySelector(".opt-cat").textContent = state.categories[feature.category];
    el.querySelector(".dot").className = `dot cat-${feature.category}`;
    el.querySelector(".opt-text").textContent = feature.text;
    el.classList.remove("chosen", "passed", "fresh");
    void el.offsetWidth; // restart the entry animation
    el.classList.add("fresh");
  });
  state.busy = false;
}

// Favour capabilities with few comparisons so all 100 get ranked. Half the pairs are
// close contests, which settle the order fastest: neighbouring design tiers while votes
// are scarce, then capabilities ranked near each other by the community. Pairs this
// browser has already voted on are skipped.
function choosePair() {
  const ids = state.features.map((f) => f.id);
  const community = state.community;
  const comparisons = new Map(community ? community.features.map((f) => [f.id, f.n]) : []);
  const order = community ? community.features.map((f) => f.id) : [];
  const useRank = community && community.totalVotes >= NEIGHBOUR_MIN_VOTES;
  const weight = (id) => 1 / Math.sqrt((comparisons.get(id) ?? 0) + 1);
  const previous = state.pair ? pairKey(...state.pair) : null;

  let fallback = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    const first = weightedPick(ids, weight);
    let candidates = ids;
    if (Math.random() < 0.5) {
      if (useRank) {
        const position = order.indexOf(first);
        candidates = order.slice(Math.max(0, position - 8), position + 9);
      } else {
        const tier = state.byId.get(first).tier;
        candidates = ids.filter((id) => Math.abs(state.byId.get(id).tier - tier) <= 1);
      }
    }
    const second = weightedPick(candidates, (id) => (id === first ? 0 : weight(id)));
    if (second === undefined || second === first) continue;
    const key = pairKey(first, second);
    if (key === previous) continue;
    const pair = Math.random() < 0.5 ? [first, second] : [second, first];
    fallback ??= pair;
    if (!(key in state.myVotes)) return pair;
  }
  return fallback ?? [ids[0], ids[1]];
}

function weightedPick(items, weightOf) {
  const weights = items.map(weightOf);
  let remaining = Math.random() * weights.reduce((sum, w) => sum + w, 0);
  for (let i = 0; i < items.length; i++) {
    remaining -= weights[i];
    if (remaining < 0) return items[i];
  }
  return items[items.length - 1];
}

let flushing = false;
let retryTimer = null;

// Send queued votes one by one. Votes stay queued on this device until the server accepts them.
async function flushPending() {
  if (flushing || !API_BASE || state.pending.length === 0) return;
  flushing = true;
  let retryIn = 0;
  try {
    while (state.pending.length) {
      const next = state.pending[0];
      const response = await fetch(`${API_BASE}/api/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voter: state.voter, sooner: next.sooner, later: next.later }),
      });
      if (response.status === 429) {
        setStatus("You're voting faster than the server accepts. Your votes are saved and will be sent in a minute.");
        retryIn = 60_000;
        break;
      }
      if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
      if (!response.ok) console.warn("Vote rejected", response.status, await response.text());
      state.pending.shift();
      state.votesSinceRefresh++;
      setStatus("");
    }
  } catch (err) {
    console.warn(err);
    setStatus("Can't reach the vote server. Your votes are saved on this device and will be sent when it's back.");
    retryIn = 15_000;
  } finally {
    storage.setJSON(KEYS.pending, state.pending);
    flushing = false;
  }
  clearTimeout(retryTimer);
  if (retryIn) retryTimer = setTimeout(flushPending, retryIn);
  else if (state.votesSinceRefresh >= 10) refreshCommunity();
}

function updateMyCount() {
  const count = Object.keys(state.myVotes).length;
  els.myCount.textContent = count === 0 ? "You haven't voted yet" : `You've ranked ${formatNumber(count)} ${count === 1 ? "pair" : "pairs"}`;
}

function setStatus(text) {
  els.status.textContent = text;
}

/* ---------- Community data ---------- */

async function refreshCommunity() {
  if (!API_BASE) {
    state.communityError = true;
    renderAll();
    return;
  }
  try {
    const response = await fetch(`${API_BASE}/api/rankings`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.community = { ...(await response.json()), fetchedAt: Date.now() };
    state.communityError = false;
    state.votesSinceRefresh = 0;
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
  const ids = state.features.map((f) => f.id);
  return rankItems(bradleyTerry(ids, pairs).filter((item) => item.n > 0));
}

/* ---------- Rendering ---------- */

function renderAll() {
  if (!state.features.length) return;
  renderCards();
  renderBoard();
  renderLadder();
}

function renderCards() {
  const c = state.community;
  const mine = Object.keys(state.myVotes).length;
  const yours = mine ? `You've added ${formatNumber(mine)}.` : "Add yours below.";
  if (!c) {
    const message = state.communityError ? "Couldn't load the ranking. Trying again every minute." : "Loading…";
    els.cardSoon.textContent = message;
    els.cardLate.textContent = message;
    els.cardSurprise.textContent = message;
    els.cardVotes.textContent = mine ? `You've voted on ${formatNumber(mine)} pairs on this device.` : message;
    return;
  }

  const rows = c.features;
  if (c.totalVotes === 0) {
    els.cardSoon.textContent = "No votes yet. The first votes decide what tops the list.";
    els.cardLate.textContent = "No votes yet. Laplace's Demon is waiting somewhere down here.";
    els.cardSurprise.textContent = "Surprises appear once voters disagree with the difficulty tiers.";
  } else {
    els.cardSoon.innerHTML = topListHTML(rows.slice(0, 3));
    els.cardLate.innerHTML = topListHTML(rows.slice(-3).reverse());
    els.cardSurprise.innerHTML = surpriseHTML(c);
  }
  els.cardVotes.innerHTML =
    c.totalVotes === 0
      ? "No votes yet. Pick a card below to cast the first one."
      : `<strong>${formatNumber(c.totalVotes)}</strong> ${c.totalVotes === 1 ? "vote" : "votes"} from <strong>${formatNumber(c.totalVoters)}</strong> ${
          c.totalVoters === 1 ? "person" : "people"
        }. ${yours} The ranking refreshes about every two minutes.`;
  els.cardLive.hidden = state.communityError;
}

// The capability whose community rank is furthest from its design tier.
function surpriseHTML(c) {
  if (c.totalVotes < SURPRISE_MIN_VOTES) {
    return `Needs about ${formatNumber(SURPRISE_MIN_VOTES - c.totalVotes)} more votes before rank-versus-tier gaps mean much.`;
  }
  const perTier = c.features.length / Object.keys(state.tiers).length;
  let best = null;
  for (const row of c.features) {
    if (row.n < 5) continue;
    const feature = state.byId.get(row.id);
    const delta = Math.ceil(row.rank / perTier) - feature.tier;
    if (!best || Math.abs(delta) > Math.abs(best.delta) || (Math.abs(delta) === Math.abs(best.delta) && row.n > best.row.n)) {
      best = { row, feature, delta };
    }
  }
  if (!best || Math.abs(best.delta) < 2) return "No big surprises yet. Voters broadly agree with the difficulty tiers.";
  const direction = best.delta < 0 ? "far sooner" : "far later";
  const tier = state.tiers[best.feature.tier];
  return `${strong(best.feature.id)}<span class="note">Voters rank it #${best.row.rank}, ${direction} than its design tier, T${best.feature.tier} · ${escapeHTML(
    tier.name,
  )}.</span>`;
}

function topListHTML(rows) {
  return `<ol>${rows.map((row) => `<li><span>#${row.rank}</span>${escapeHTML(state.byId.get(row.id).text)}</li>`).join("")}</ol>`;
}

function renderBoard() {
  if (!state.features.length) return;
  const rows = state.view === "community" ? state.community?.features ?? [] : myRanking();
  renderStats();

  const query = els.search.value.trim().toLowerCase();
  const category = els.category.value;
  const tier = els.tier.value;
  const visible = rows.filter((row) => {
    const f = state.byId.get(row.id);
    return (
      f &&
      (!category || f.category === category) &&
      (!tier || String(f.tier) === tier) &&
      (!query || f.text.toLowerCase().includes(query) || state.categories[f.category].toLowerCase().includes(query))
    );
  });

  els.board.innerHTML = sortRows(visible).map(rowHTML).join("");

  let empty = "";
  if (rows.length === 0) {
    if (state.view === "mine") empty = "Vote on a few pairs above and your own ranking appears here.";
    else empty = state.communityError ? "Couldn't load the community ranking. Trying again every minute." : "Loading the ranking…";
  } else if (visible.length === 0) {
    empty = "No capabilities match these filters.";
  }
  els.empty.textContent = empty;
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
  const value = (row) => (key === "votes" ? row.n : key === "tier" ? state.byId.get(row.id).tier : row.rank);
  return [...rows].sort((x, y) => sign * (value(x) - value(y)) || x.rank - y.rank);
}

function renderStats() {
  if (state.view === "mine") {
    const count = Object.keys(state.myVotes).length;
    els.stats.textContent = count
      ? `Your own ranking from ${formatNumber(count)} ${count === 1 ? "vote" : "votes"} on this device. It lists only capabilities you've compared.`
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
      ? "No votes yet. Yours will be the first."
      : `Community ranking of all ${c.features.length} capabilities from ${formatNumber(c.totalVotes)} ${c.totalVotes === 1 ? "vote" : "votes"} · updated ${timeAgo(
          c.updatedAt,
        )}.${stale}`;
}

function rowHTML(row) {
  const f = state.byId.get(row.id);
  const percent = Math.round(row.p * 100);
  const thin = row.n < 3;
  const unranked = row.n === 0; // no data yet: its position is just list order
  const votes = `${formatNumber(row.n)} ${row.n === 1 ? "vote" : "votes"}`;
  const note = unranked ? " · not ranked yet" : thin ? " · few votes so far" : "";
  return `<tr${thin ? ' class="thin"' : ""}>
    <td class="c-rank">${unranked ? '<span aria-label="not ranked yet">–</span>' : row.rank}</td>
    <td class="c-cap"><span class="cap-wrap"><span class="cat-bar cat-${f.category}" aria-hidden="true"></span><span class="cap-body"><span class="cap-text">${escapeHTML(
      f.text,
    )}</span><span class="cap-meta">${escapeHTML(state.categories[f.category])}<span class="meta-votes"> · ${votes}</span>${note}</span></span></span></td>
    <td class="c-chance"><span class="bar" title="${percent}% chance it arrives before a typical capability"><span class="bar-fill" style="width:${
      row.p * 100
    }%"></span></span><span class="pct">${percent}%</span></td>
    <td class="c-votes">${formatNumber(row.n)}</td>
    <td class="c-tier"><span class="tier-tag"><b>T${f.tier}</b>${escapeHTML(state.tiers[f.tier].name)}</span></td>
  </tr>`;
}

// For each design tier, where the community places its 10 capabilities: the span from
// its soonest to latest member, and the average rank.
function renderLadder() {
  const c = state.community;
  const ranks = new Map(c && c.totalVotes > 0 ? c.features.map((row) => [row.id, row.rank]) : []);
  const total = state.features.length;
  const position = (rank) => ((rank - 1) / (total - 1)) * 100;

  els.ladder.innerHTML = Object.entries(state.tiers)
    .map(([tier, info]) => {
      const memberRanks = state.features.filter((f) => String(f.tier) === tier).map((f) => ranks.get(f.id)).filter(Boolean);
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

/* ---------- Helpers ---------- */

function strong(id) {
  return `<strong>${escapeHTML(state.byId.get(id).text)}</strong>`;
}

function pairKey(x, y) {
  return x < y ? `${x}-${y}` : `${y}-${x}`;
}

function resolveApiBase() {
  // ?api=http://localhost:8787 points the page at a local `wrangler dev` server.
  const override = new URLSearchParams(location.search).get("api");
  if (override && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(override)) return override;
  return (CONFIGURED_API_BASE || "").replace(/\/+$/, "");
}

function getVoterId() {
  let id = storage.get(KEYS.voter);
  if (!id || !VOTER_PATTERN.test(id)) {
    id = crypto.randomUUID
      ? crypto.randomUUID()
      : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    storage.set(KEYS.voter, id);
  }
  return id;
}

// localStorage when available; falls back to memory (private windows, blocked storage).
function openStorage() {
  const memory = new Map();
  let local = null;
  try {
    local = window.localStorage;
    local.setItem("rac:probe", "1");
    local.removeItem("rac:probe");
  } catch {
    local = null;
  }
  const get = (key) => {
    try {
      return local ? local.getItem(key) : memory.get(key) ?? null;
    } catch {
      return memory.get(key) ?? null;
    }
  };
  const set = (key, value) => {
    memory.set(key, value);
    try {
      local?.setItem(key, value);
    } catch {
      /* storage full or blocked: keep the in-memory copy */
    }
  };
  return {
    get,
    set,
    getJSON(key, fallback) {
      try {
        const value = get(key);
        return value ? JSON.parse(value) : fallback;
      } catch {
        return fallback;
      }
    },
    setJSON(key, value) {
      set(key, JSON.stringify(value));
    },
  };
}

function timeAgo(timestamp) {
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return new Date(timestamp).toLocaleDateString();
}

function formatNumber(value) {
  return Number(value).toLocaleString("en-US");
}

function escapeHTML(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

function prefersReducedMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}
