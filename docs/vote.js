// Vote page: show two capabilities, record which one the visitor expects sooner.
import { escapeHTML, initI18n, isRTL, t, tHTML } from "./i18n.js";
import { choosePair, pairKey, rememberPair } from "./pairs.js";
import { createVoteQueue, fetchRankings, initTheme, KEYS, loadFeatures, loadMyVotes, pageLink, prefersReducedMotion, saveMyVotes, storage } from "./shared.js";

const REFRESH_MS = 120_000;
const NEW_VISITOR_VOTES = 3; // show the how-to steps until a visitor has cast this many votes

const state = {
  data: null,
  community: null,
  myVotes: loadMyVotes(),
  recent: loadRecent(), // pair keys shown on this device, oldest first; kept across reloads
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
  await initI18n({
    beforeLanguageChange(url) {
      // Carry the unanswered pair through the language reload, in the same order.
      if (state.pair && !state.busy) url.searchParams.set("pair", state.pair.join("-"));
    },
  });
  for (const link of document.querySelectorAll("a[data-page]")) link.href = pageLink(link.getAttribute("href"));
  els.steps.hidden = Object.keys(state.myVotes).length >= NEW_VISITOR_VOTES;
  // Right-to-left pages mirror the duel, so the first option sits on the right.
  if (isRTL) {
    els.left.querySelector("kbd").textContent = "→";
    els.right.querySelector("kbd").textContent = "←";
  }
  bindEvents();

  try {
    state.data = await loadFeatures();
  } catch (err) {
    console.error(err);
    els.left.querySelector(".opt-text").textContent = t("vote.loadError");
    els.right.querySelector(".opt-text").textContent = t("vote.reload");
    return;
  }

  updateProgress();
  state.pair = restorePair();
  if (state.pair) renderPair();
  else showNextPair();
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
    // Arrow keys pick the option on that side of the screen.
    if (event.key === "ArrowLeft") vote(isRTL ? "right" : "left");
    else if (event.key === "ArrowRight") vote(isRTL ? "left" : "right");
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
      c.totalVotes === 0
        ? t("vote.communityEmpty")
        : t("vote.community", {
            count: c.totalVotes,
            votes: t("count.votes", { count: c.totalVotes }),
            people: t("count.people", { count: c.totalVoters }),
          });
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
  els.srLive.textContent = t("vote.saved", { text: state.data.byId.get(sooner).text });
  updateProgress();
  setTimeout(showNextPair, prefersReducedMotion() ? 150 : 520);
}

function skip() {
  if (state.busy || !state.pair) return;
  showNextPair();
}

function restorePair() {
  const url = new URL(location.href);
  const value = url.searchParams.get("pair");
  if (value === null) return null;
  // Consume this once so an ordinary refresh still chooses a new question.
  url.searchParams.delete("pair");
  history.replaceState(history.state, "", url);
  if (!/^\d+-\d+$/.test(value)) return null;
  const pair = value.split("-").map(Number);
  return pair[0] !== pair[1] && pair.every((id) => state.data.byId.has(id)) ? pair : null;
}

function showNextPair() {
  state.pair = choosePair({
    features: state.data.features,
    community: state.community,
    myVotes: state.myVotes,
    recent: state.recent,
  });
  state.recent = rememberPair(state.recent, state.pair);
  storage.setJSON(KEYS.recent, state.recent);
  renderPair();
}

function renderPair() {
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
    els.progress.textContent = t("vote.none");
    return;
  }
  els.progress.innerHTML = `${tHTML("vote.progress", { count }, { strong: true })} <a href="${escapeHTML(
    pageLink("leaderboard.html?view=mine"),
  )}">${escapeHTML(t("vote.seeMine"))}</a>`;
}

function loadRecent() {
  const recent = storage.getJSON(KEYS.recent, []);
  return Array.isArray(recent) ? recent.filter((key) => typeof key === "string") : [];
}
