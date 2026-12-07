// Vote page: show two capabilities, record which one the visitor expects sooner.
import {
  createVoteQueue,
  fetchRankings,
  formatNumber,
  initTheme,
  loadFeatures,
  loadMyVotes,
  pageLink,
  pairKey,
  plural,
  prefersReducedMotion,
  saveMyVotes,
} from "./shared.js";

const REFRESH_MS = 120_000;
const NEIGHBOUR_MIN_VOTES = 300; // after this many votes, close contests use community rank instead of design tier
const NEW_VISITOR_VOTES = 3; // show the how-to steps until a visitor has cast this many votes

const state = {
  data: null,
  community: null,
  myVotes: loadMyVotes(),
  pair: null,
  busy: false,
};

const byId = (id) => document.getElementById(id);
const els = {
  left: byId("opt-left"),
  right: byId("opt-right"),
  skip: byId("skip"),
  progress: byId("progress"),
  status: byId("vote-status"),
  srLive: byId("sr-live"),
  steps: byId("steps"),
  community: byId("community-count"),
};

const queue = createVoteQueue({ onStatus: (text) => (els.status.textContent = text) });

init();

async function init() {
  initTheme();
  for (const link of document.querySelectorAll("a[data-page]")) link.href = pageLink(link.getAttribute("href"));
  els.steps.hidden = Object.keys(state.myVotes).length >= NEW_VISITOR_VOTES;
  bindEvents();

  try {
    state.data = await loadFeatures();
  } catch (err) {
    console.error(err);
    els.left.querySelector(".opt-text").textContent = "Couldn't load the capability list.";
    els.right.querySelector(".opt-text").textContent = "Please reload the page.";
    return;
  }

  updateProgress();
  showNextPair();
  queue.flush();
  await refreshCommunity();
  setInterval(() => {
    if (!document.hidden) refreshCommunity();
  }, REFRESH_MS);
}

function bindEvents() {
  els.left.addEventListener("click", () => vote("left"));
  els.right.addEventListener("click", () => vote("right"));
  els.skip.addEventListener("click", skip);
  document.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.target.closest("input, select, textarea, a")) return;
    if (event.key === "ArrowLeft") vote("left");
    else if (event.key === "ArrowRight") vote("right");
    else if (event.key === "s" || event.key === "S") skip();
    else return;
    event.preventDefault();
  });
}

// Community data only steers which pairs are shown and fills in the vote count.
async function refreshCommunity() {
  try {
    state.community = await fetchRankings();
    const c = state.community;
    els.community.textContent =
      c.totalVotes === 0 ? "No votes yet. Yours will be the first." : `${plural(c.totalVotes, "vote", "votes")} so far from ${plural(c.totalVoters, "person", "people")}.`;
  } catch (err) {
    console.warn(err);
  }
}

function vote(side) {
  if (state.busy || !state.pair) return;
  state.busy = true;

  const [left, right] = state.pair;
  const sooner = side === "left" ? left : right;
  const later = side === "left" ? right : left;
  state.myVotes[pairKey(sooner, later)] = sooner;
  saveMyVotes(state.myVotes);
  queue.push({ sooner, later });

  (side === "left" ? els.left : els.right).classList.add("chosen");
  (side === "left" ? els.right : els.left).classList.add("passed");
  els.srLive.textContent = `Saved: "${state.data.byId.get(sooner).text}" comes sooner. Next pair.`;
  updateProgress();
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
    const feature = state.data.byId.get(id);
    el.querySelector(".opt-cat").textContent = state.data.categories[feature.category];
    el.querySelector(".dot").className = `dot cat-${feature.category}`;
    el.querySelector(".opt-text").textContent = feature.text;
    el.classList.remove("chosen", "passed", "fresh");
    void el.offsetWidth; // restart the entry animation
    el.classList.add("fresh");
  });
  state.busy = false;
}

function updateProgress() {
  const count = Object.keys(state.myVotes).length;
  if (count === 0) {
    els.progress.textContent = "You haven't voted yet.";
    return;
  }
  els.progress.innerHTML = `You've ranked <strong>${formatNumber(count)}</strong> ${count === 1 ? "pair" : "pairs"}. <a href="${pageLink(
    "leaderboard.html?view=mine",
  )}">See your ranking</a>`;
}

// Favour capabilities with few comparisons so all 100 get ranked. Half the pairs are
// close contests, which settle the order fastest: neighbouring design tiers while votes
// are scarce, then capabilities ranked near each other by the community. Pairs this
// browser has already voted on are skipped.
function choosePair() {
  const { features, byId: featureById } = state.data;
  const ids = features.map((f) => f.id);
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
        const tier = featureById.get(first).tier;
        candidates = ids.filter((id) => Math.abs(featureById.get(id).tier - tier) <= 1);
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
