// Code shared by the vote page (vote.js) and the leaderboard page (leaderboard.js).
import { API_BASE as CONFIGURED_API_BASE } from "./config.js";

export const API_BASE = resolveApiBase();
export const KEYS = { voter: "rac:voter", votes: "rac:votes", pending: "rac:pending", theme: "rac:theme" };
const VOTER_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

export const storage = openStorage();

/* ---------- Data ---------- */

export async function loadFeatures() {
  const response = await fetch("features.json");
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  return { ...data, byId: new Map(data.features.map((f) => [f.id, f])) };
}

export async function fetchRankings() {
  if (!API_BASE) throw new Error("No API configured");
  const response = await fetch(`${API_BASE}/api/rankings`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return { ...(await response.json()), fetchedAt: Date.now() };
}

/** This browser's own votes: { "lowId-highId": idVotedSooner }. */
export function loadMyVotes() {
  return storage.getJSON(KEYS.votes, {});
}

export function saveMyVotes(votes) {
  storage.setJSON(KEYS.votes, votes);
}

export function pairKey(x, y) {
  return x < y ? `${x}-${y}` : `${y}-${x}`;
}

/* ---------- Vote queue ---------- */

// Votes are queued on this device and sent one by one, so nothing is lost when the
// network drops or the visitor leaves mid-send. The server treats a repeat of the same
// (voter, pair) as an update, so re-sending is harmless.
export function createVoteQueue({ onStatus = () => {}, onSent = () => {} } = {}) {
  const voter = getVoterId();
  let pending = storage.getJSON(KEYS.pending, []);
  let flushing = false;
  let retryTimer = null;

  async function flush() {
    if (flushing || !API_BASE || pending.length === 0) return;
    flushing = true;
    let retryIn = 0;
    try {
      while (pending.length) {
        const next = pending[0];
        const response = await fetch(`${API_BASE}/api/vote`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ voter, sooner: next.sooner, later: next.later }),
        });
        if (response.status === 429) {
          onStatus("You're voting faster than the server accepts. Your votes are saved and will be sent in a minute.");
          retryIn = 60_000;
          break;
        }
        if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
        if (!response.ok) console.warn("Vote rejected", response.status, await response.text());
        pending.shift();
        onStatus("");
        onSent();
      }
    } catch (err) {
      console.warn(err);
      onStatus("Can't reach the vote server. Your votes are saved on this device and will be sent when it's back.");
      retryIn = 15_000;
    } finally {
      storage.setJSON(KEYS.pending, pending);
      flushing = false;
    }
    clearTimeout(retryTimer);
    if (retryIn) retryTimer = setTimeout(flush, retryIn);
  }

  window.addEventListener("online", flush);
  return {
    push(vote) {
      pending.push(vote);
      storage.setJSON(KEYS.pending, pending);
      flush();
    },
    flush,
  };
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

/* ---------- Theme ---------- */

// Light is the default. The inline script in each page's <head> applies a saved
// choice before first paint; this wires up the toggle button.
export function initTheme() {
  const button = document.getElementById("theme-toggle");
  if (!button) return;
  const apply = (theme) => {
    document.documentElement.dataset.theme = theme;
    button.setAttribute("aria-pressed", String(theme === "dark"));
  };
  apply(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  button.addEventListener("click", () => {
    const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    storage.set(KEYS.theme, theme);
    apply(theme);
  });
}

/* ---------- Helpers ---------- */

function resolveApiBase() {
  // ?api=http://localhost:8787 points the page at a local `wrangler dev` server.
  const override = new URLSearchParams(location.search).get("api");
  if (override && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(override)) return override;
  return (CONFIGURED_API_BASE || "").replace(/\/+$/, "");
}

/** Keep a local-API override when linking between the two pages during development. */
export function pageLink(path) {
  const override = new URLSearchParams(location.search).get("api");
  if (!override || override !== API_BASE) return path;
  const [base, query = ""] = path.split("?");
  const params = new URLSearchParams(query);
  params.set("api", override);
  return `${base}?${params}`;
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

export function timeAgo(timestamp) {
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return new Date(timestamp).toLocaleDateString();
}

export function formatNumber(value) {
  return Number(value).toLocaleString("en-US");
}

export function plural(count, one, many) {
  return `${formatNumber(count)} ${count === 1 ? one : many}`;
}

export function escapeHTML(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

export function prefersReducedMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}
