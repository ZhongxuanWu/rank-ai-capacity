// Vote API for Rank AI Capacity.
//
//   POST /api/vote      { voter, sooner, later }  -> { ok: true }
//   GET  /api/rankings                              -> community ranking of all capabilities
//   GET  /api/health                                -> { ok: true }
//
// The capability list and the ranking math are shared with the static site in docs/.

import data from "../../docs/features.json";
import { bradleyTerry, rankItems } from "../../docs/ranking.js";
import { snapshotMatchesCatalog } from "./snapshot.js";

const FEATURE_IDS = data.features.map((f) => f.id);
const VALID_IDS = new Set(FEATURE_IDS);

// Recompute the ranking at most this often while votes keep arriving. Keeps D1 reads low.
const SNAPSHOT_TTL_MS = 120_000;
// Serve the same ranking from this isolate's memory for a few seconds between D1 reads.
const MEMORY_TTL_MS = 10_000;
const RATE_LIMITS = [
  { tag: "m", windowMs: 60_000, max: 40 },
  { tag: "h", windowMs: 3_600_000, max: 600 },
];
const VOTER_PATTERN = /^[A-Za-z0-9-]{8,64}$/;
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

let memo = null; // { at, body }

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const cors = corsHeaders(origin, env);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    try {
      if (url.pathname === "/api/rankings" && request.method === "GET") {
        return await getRankings(env, cors);
      }
      if (url.pathname === "/api/vote" && request.method === "POST") {
        if (origin && !isAllowedOrigin(origin, env)) return json({ error: "Origin not allowed" }, 403, cors);
        return await postVote(request, env, cors);
      }
      if (url.pathname === "/" || url.pathname === "/api/health") {
        return json({ ok: true, service: "rank-ai-capacity", capabilities: FEATURE_IDS.length }, 200, cors);
      }
      return json({ error: "Not found" }, 404, cors);
    } catch (err) {
      console.error(err);
      return json({ error: "Server error" }, 500, cors);
    }
  },

  // Daily cleanup of expired rate-limit rows (see "triggers" in wrangler.jsonc).
  async scheduled(_event, env) {
    await env.DB.prepare("DELETE FROM rate_limits WHERE expires_at < ?").bind(Date.now()).run();
  },
};

async function postVote(request, env, cors) {
  const raw = await request.text();
  if (raw.length > 1024) return json({ error: "Request too large" }, 413, cors);

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Invalid JSON" }, 400, cors);
  }
  const { voter, sooner, later } = body ?? {};
  if (typeof voter !== "string" || !VOTER_PATTERN.test(voter)) return json({ error: "Invalid voter id" }, 400, cors);
  if (!VALID_IDS.has(sooner) || !VALID_IDS.has(later) || sooner === later) {
    return json({ error: "Invalid capability ids" }, 400, cors);
  }

  const now = Date.now();
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const ipHash = await sha256Hex(`${env.IP_SALT ?? "rank-ai-capacity"}:${ip}`);

  const limitResults = await env.DB.batch(
    RATE_LIMITS.map(({ tag, windowMs }) => {
      const bucket = Math.floor(now / windowMs);
      return env.DB.prepare(
        `INSERT INTO rate_limits (key, count, expires_at) VALUES (?, 1, ?)
         ON CONFLICT (key) DO UPDATE SET count = count + 1
         RETURNING count`,
      ).bind(`${tag}:${bucket}:${ipHash.slice(0, 32)}`, (bucket + 1) * windowMs);
    }),
  );
  const limited = RATE_LIMITS.some((limit, i) => limitResults[i].results[0].count > limit.max);
  if (limited) return json({ error: "Too many votes. Please slow down." }, 429, { ...cors, "Retry-After": "60" });

  const a = Math.min(sooner, later);
  const b = Math.max(sooner, later);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO voters (voter, first_seen) VALUES (?, ?) ON CONFLICT (voter) DO NOTHING").bind(voter, now),
    env.DB.prepare(
      `INSERT INTO votes (voter, a, b, winner, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (voter, a, b) DO UPDATE SET winner = excluded.winner, updated_at = excluded.updated_at`,
    ).bind(voter, a, b, sooner, now, now),
  ]);

  return json({ ok: true }, 200, cors);
}

async function getRankings(env, cors) {
  const now = Date.now();
  if (memo && now - memo.at < MEMORY_TTL_MS) return rankingResponse(memo.body, cors);

  const [snapshotResult, versionResult] = await env.DB.batch([
    env.DB.prepare("SELECT computed_at, version, body FROM snapshot WHERE id = 1"),
    env.DB.prepare("SELECT value FROM counters WHERE name = 'version'"),
  ]);
  const snapshot = snapshotResult.results[0];
  const version = versionResult.results[0]?.value ?? 0;

  const fresh =
    snapshot &&
    snapshotMatchesCatalog(snapshot.body, VALID_IDS) &&
    (snapshot.version === version || now - snapshot.computed_at < SNAPSHOT_TTL_MS);
  const body = fresh ? snapshot.body : await recompute(env, version, now);
  memo = { at: now, body };
  return rankingResponse(body, cors);
}

async function recompute(env, version, now) {
  const [pairsResult, countersResult] = await env.DB.batch([
    env.DB.prepare("SELECT a, b, a_sooner, b_sooner FROM pairs"),
    env.DB.prepare("SELECT name, value FROM counters"),
  ]);
  const counters = Object.fromEntries(countersResult.results.map((row) => [row.name, row.value]));
  const pairs = pairsResult.results.map((row) => ({ a: row.a, b: row.b, aWins: row.a_sooner, bWins: row.b_sooner }));
  const ranked = rankItems(bradleyTerry(FEATURE_IDS, pairs));

  const body = JSON.stringify({
    updatedAt: now,
    totalVotes: counters.votes ?? 0,
    totalVoters: counters.voters ?? 0,
    features: ranked.map((item) => ({
      id: item.id,
      rank: item.rank,
      p: Math.round(item.p * 10000) / 10000,
      wins: item.wins,
      losses: item.losses,
      n: item.n,
    })),
  });

  await env.DB.prepare(
    `INSERT INTO snapshot (id, computed_at, version, body) VALUES (1, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET computed_at = excluded.computed_at, version = excluded.version, body = excluded.body`,
  ).bind(now, version, body).run();
  return body;
}

function rankingResponse(body, cors) {
  return new Response(body, {
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=10" },
  });
}

function json(value, status, headers) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { ...headers, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function isAllowedOrigin(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return allowed.includes(origin) || LOCAL_ORIGIN.test(origin);
}

function corsHeaders(origin, env) {
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (origin && isAllowedOrigin(origin, env)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
