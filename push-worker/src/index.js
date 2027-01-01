/**
 * Cloudflare Worker for Web Push notifications (Maker Map Stock Watch)
 *
 * KV DATA MODEL:
 * - "sub:<id>" -> JSON {endpoint, keys:{p256dh,auth}, makers:[slug...], retailers:boolean, retailerSources?:[slug...], created:number, updated:number, last_test:number}
 *   retailerSources = key-scoped private retailers (list in KV "psrc:list"); each is indexed under idx:<slug> like a maker.
 *   id = first 22 chars of base64url(SHA-256(endpoint))
 * - "idx:<maker>" -> JSON array of [id, r] where r=1 if subscriber wants retailer drops, else 0
 * - "fail:<hash>" -> JSON {count, exp} failed access-code attempts for one IP. TTL is the rest of that hour.
 *
 * ENDPOINTS:
 * GET  /vapid-public-key          -> {key}
 * POST /subscribe                 -> {ok,id,changed}  (JSON accessCode, constant-time vs ACCESS_CODE)
 * POST /unsubscribe               -> {ok:true}
 * POST /test                      -> {ok,status} or 410 {error}
 * POST /notify (server-to-server) -> {ok,sent,failed,pruned,remaining,next_cursor,total}
 * POST /fast/ingest (server-to-server, Bearer FAST_INGEST_SECRET) -> probe or feed report from the fast checker VM
 * POST /fast/private/due, /fast/private/ingest (Bearer FAST_INGEST_SECRET) -> key-scoped private sources (list lives in KV only)
 * POST /private/sources          -> {ok, sources:[...]} rows for sources the posted access key unlocks; empty otherwise
 *
 * ENV: SUBS (KV), VAPID_PUBLIC, VAPID_PRIVATE, VAPID_SUBJECT, NOTIFY_SECRET, ACCESS_CODE, ALLOWED_ORIGINS, CHUNK_SIZE
 */

import { buildPushPayload } from "@block65/webcrypto-web-push";
import { DEFAULT_CONFIG, TIER_NAMES, validateConfig, buildAccess, canonKey, generateKey, validateKeyInput, keyHash, generateSalt, keyState, tierLetter, isLive } from "./tiers.js";
import { fastTick, FAST_REGISTRY, fastProbe, remoteFetchFromReport } from "./fast.js";
import { loadSigner } from "./wba.mjs";
import { loadSources, sourcesForTier, validateSources, PSRC_LIST_KEY, dueSources, ingestPrivate, rowsForTier, adminStatus, resumeSource } from "./private.js";
import { handleDashboardData } from "./dashboard.js";
import { readStoredKeywords, validateKeywordsInput, ruleForRecord, penPasses } from "./keywords.js";
import { filterBatchForRule, filterFastVariantsForRule } from "./kwfilter.js";

const ALLOWED_PUSH_HOSTS = [
  "fcm.googleapis.com",
  "push.apple.com",
  "push.services.mozilla.com",
  "notify.windows.com"
];

const MAKER_SLUG_RE = /^[a-z0-9-]{1,60}$/;
const MAX_BODY_CHARS = 8192;
const MAX_NOTIFY_BODY_CHARS = 200000;
const MAX_ENDPOINT_LEN = 1000;
const MAX_KEY_LEN = 200;
const MAX_MAKERS = 70;
const MAX_FOLLOWED_RETAILERS = 3;
const MAX_URL_LEN = 500;
const MAX_TAG_LEN = 80;
const TEST_COOLDOWN_SEC = 30;
export const ACCESS_FAIL_MAX = 10;
const ACCESS_FAIL_WINDOW_SEC = 3600;
const DEFAULT_CHUNK_SIZE = 30;
const MAX_CHUNK_SIZE = 40;
const MIN_CHUNK_SIZE = 1;
const MAX_BATCHES = 100;
// Workers Free allows 50 subrequests per invocation. Each push is one fetch,
// and a 429/5xx is retried once, so a full chunk of retries must stay under 50.
const MAX_NOTIFY_FETCHES = 45;

function json(data, status = 200, extraHeaders = {}) {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    ...extraHeaders
  };
  return new Response(JSON.stringify(data), { status, headers });
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Vary": "Origin",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400"
    };
  }
  return {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400"
  };
}

async function sha256Base64Url(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

export async function sendOne(env, record, data, budget, fetchImpl) {
  let payload;
  try {
    payload = await buildPushPayload(
      { data: data, options: { ttl: 3600, urgency: "high" } },
      { endpoint: record.endpoint, expirationTime: null, keys: record.keys },
      { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC, privateKey: env.VAPID_PRIVATE }
    );
  } catch (e) {
    return "dead";
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    if (budget && budget.used >= budget.max) return "failed";
    if (budget) budget.used += 1;
    try {
      const resp = await (fetchImpl || fetch)(record.endpoint, payload);
      if (resp.status >= 200 && resp.status < 300) return "sent";
      if (resp.status === 404 || resp.status === 410) return "dead";
      if (resp.status !== 429 && resp.status < 500) return "failed";
    } catch (e) {
      // network error: retry once
    }
    if (attempt === 0) {
      if (budget && budget.used >= budget.max) return "failed";
      await sleep(500);
    }
  }
  return "failed";
}

async function constantTimeEquals(a, b) {
  const ha = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(a));
  const hb = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(b));
  const ua = new Uint8Array(ha);
  const ub = new Uint8Array(hb);
  if (ua.length !== ub.length) return false;
  let diff = 0;
  for (let i = 0; i < ua.length; i++) diff |= ua[i] ^ ub[i];
  return diff === 0;
}

function validEndpoint(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== "https:") return false;
    if (urlStr.length > MAX_ENDPOINT_LEN) return false;
    const host = u.hostname;
    for (const allowed of ALLOWED_PUSH_HOSTS) {
      if (host === allowed || host.endsWith("." + allowed)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function validateMakers(makers, allowEmpty) {
  if (!Array.isArray(makers) || (makers.length === 0 && !allowEmpty) || makers.length > MAX_MAKERS) return false;
  const seen = new Set();
  for (const m of makers) {
    if (typeof m !== "string" || !MAKER_SLUG_RE.test(m)) return false;
    if (seen.has(m)) return false;
    seen.add(m);
  }
  return true;
}

function validateKeys(keys) {
  if (!keys || typeof keys !== "object") return false;
  const { p256dh, auth } = keys;
  if (typeof p256dh !== "string" || p256dh.length === 0 || p256dh.length > MAX_KEY_LEN) return false;
  if (typeof auth !== "string" || auth.length === 0 || auth.length > MAX_KEY_LEN) return false;
  return true;
}

function validateSubscriptionBody(body) {
  if (!body || typeof body !== "object") return { error: "invalid body" };
  const { subscription, makers, retailers } = body;
  if (!subscription || typeof subscription !== "object") return { error: "missing subscription" };
  const { endpoint, keys } = subscription;
  if (typeof endpoint !== "string" || !validEndpoint(endpoint)) return { error: "invalid endpoint" };
  if (!validateKeys(keys)) return { error: "invalid keys" };
  const retailerSources = body.retailerSources === undefined ? [] : body.retailerSources;
  if (!validateMakers(retailerSources, true) || retailerSources.length > 20) return { error: "invalid makers" };
  if (!validateMakers(makers, retailerSources.length > 0 || (Array.isArray(body.followedRetailers) && body.followedRetailers.length > 0))) return { error: "invalid makers" };
  if (typeof retailers !== "boolean") return { error: "retailers must be boolean" };
  // followedRetailers (optional): public retailers this person wants alerts from.
  // Omitted (older pages, background resync) keeps the saved list.
  const followedRetailers = body.followedRetailers;
  if (followedRetailers !== undefined && (!validateMakers(followedRetailers, true) || followedRetailers.length > MAX_FOLLOWED_RETAILERS)) {
    return { error: "invalid retailers" };
  }
  return { endpoint, keys, makers, retailers, retailerSources, followedRetailers };

}

function accessCodeConfigured(env) {
  return typeof env.ACCESS_CODE === "string" && env.ACCESS_CODE.length > 0;
}

export async function loadConfig(env) {
  const raw = await env.SUBS.get("cfg");
  if (!raw) return { config: DEFAULT_CONFIG, source: "default" };
  try {
    const parsed = JSON.parse(raw);
    const result = validateConfig(parsed);
    if (result.error) return { config: DEFAULT_CONFIG, source: "default" };
    return { config: result.config, source: "kv" };
  } catch {
    return { config: DEFAULT_CONFIG, source: "default" };
  }
}

export async function readKeys(env) {
  const raw = await env.SUBS.get("keys");
  if (raw === null || raw === undefined) return { keys: null, raw: null };
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { keys: false, raw };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || parsed.v !== 1) {
    return { keys: false, raw };
  }
  if (!parsed.tiers || typeof parsed.tiers !== "object" || Array.isArray(parsed.tiers)) {
    return { keys: false, raw };
  }
  for (const tier of TIER_NAMES) {
    const t = parsed.tiers[tier];
    if (t === null) continue;
    if (!t || typeof t !== "object" || Array.isArray(t)) return { keys: false, raw };
    if (!Number.isInteger(t.version) || !Number.isInteger(t.expires)) return { keys: false, raw };
    if (t.src !== "env" && t.src !== "kv") return { keys: false, raw };
  }
  return { keys: parsed, raw };
}

export async function loadKeys(env) {
  const { keys } = await readKeys(env);
  return keys === false || keys === null ? null : keys;
}

export async function ensureKeys(env, config, now, preReadKeys) {
  const { keys } = preReadKeys !== undefined ? { keys: preReadKeys } : await readKeys(env);
  if (keys === false) return false;
  if (keys !== null) return keys;
  const ttl = config.keyTtlDays.public;
  const bootstrap = {
    v: 1,
    tiers: {
      public: { src: "env", version: 1, setAt: now, expires: ttl === 0 ? 0 : now + ttl * 86400 },
      friend: null,
      admin: null
    }
  };
  await env.SUBS.put("keys", JSON.stringify(bootstrap));
  return bootstrap;
}

function noKeyUsable(env, keys) {
  if (accessCodeConfigured(env)) return false;
  if (!keys || keys === false) return true;
  for (const tier of TIER_NAMES) {
    const t = keys.tiers ? keys.tiers[tier] : null;
    if (t && t.src === "kv") return false;
  }
  return true;
}

export async function resolveTier(env, keys, provided, now) {
  if (provided === "") return null;
  if (!keys || keys === false) return null;
  const c = canonKey(provided);
  let matchedTier = null;
  let matchedRecord = null;
  for (const tier of ["admin", "friend", "public"]) {
    const t = keys.tiers ? keys.tiers[tier] : null;
    if (!t) continue;
    let matched = false;
    if (t.src === "env") {
      matched = accessCodeConfigured(env) && await constantTimeEquals(provided, env.ACCESS_CODE);
    } else if (t.src === "kv") {
      if (typeof t.salt === "string" && typeof t.hash === "string") {
        matched = await constantTimeEquals(await keyHash(tier, t.salt, c), t.hash);
      }
    }
    if (matched && !matchedTier) {
      matchedTier = tier;
      matchedRecord = t;
    }
  }
  if (!matchedTier) return null;
  if (matchedRecord.expires > 0 && matchedRecord.expires <= now) return null;
  return { tier: matchedTier, version: matchedRecord.version, expires: matchedRecord.expires };
}

function keyInfo(t, now) {
  if (!t) return { set: false, state: "unset", version: null, source: null, setAt: null, expires: null };
  return {
    set: true,
    state: keyState(t, now),
    version: t.version,
    source: t.src,
    setAt: Number.isInteger(t.setAt) ? t.setAt : null,
    expires: t.expires
  };
}

async function keyInUse(env, keys, excludeTier, canon, rawKey) {
  let inUse = false;
  for (const other of TIER_NAMES) {
    if (other === excludeTier) continue;
    const t = keys.tiers[other];
    if (!t) continue;
    if (t.src === "kv") {
      if (typeof t.salt !== "string" || typeof t.hash !== "string") continue;
      const h = await keyHash(other, t.salt, canon);
      if (await constantTimeEquals(h, t.hash)) inUse = true;
    } else if (t.src === "env" && other === "public" && accessCodeConfigured(env)) {
      if (await constantTimeEquals(rawKey, env.ACCESS_CODE)) inUse = true;
      if (await constantTimeEquals(canon, env.ACCESS_CODE)) inUse = true;
      if (await constantTimeEquals(canon, canonKey(env.ACCESS_CODE))) inUse = true;
    }
  }
  return inUse;
}

function expiryFor(config, tier, days, now) {
  const d = days === undefined ? config.keyTtlDays[tier] : days;
  return d === 0 ? 0 : now + d * 86400;
}

async function requireAdmin(request, env) {
  if (typeof env.ADMIN_SECRET !== "string" || env.ADMIN_SECRET.length < 32) {
    return json({ error: "not configured" }, 503);
  }
  const authHeader = request.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return json({ error: "unauthorized" }, 401);
  }
  const provided = authHeader.slice(7);
  if (!(await constantTimeEquals(provided, env.ADMIN_SECRET))) {
    return json({ error: "unauthorized" }, 401);
  }
  return null;
}

export function clientIp(request) {
  const ip = request.headers.get("CF-Connecting-IP");
  if (typeof ip === "string") {
    const trimmed = ip.trim();
    if (trimmed.length > 0 && trimmed.length <= 80) return trimmed;
  }
  return "unknown";
}

async function accessFailKey(ip) {
  const digest = await sha256Base64Url("access-fail:" + ip);
  return "fail:" + digest.slice(0, 32);
}

export async function readAccessFailures(env, ip) {
  const key = await accessFailKey(ip);
  const now = Math.floor(Date.now() / 1000);
  const raw = await env.SUBS.get(key);
  if (!raw) return { key, count: 0, exp: 0, now };
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.count === "number" &&
      Number.isFinite(parsed.count) &&
      parsed.count >= 0 &&
      typeof parsed.exp === "number" &&
      parsed.exp > now
    ) {
      return { key, count: parsed.count, exp: parsed.exp, now };
    }
  } catch {
    // corrupt record: start a fresh window
  }
  return { key, count: 0, exp: 0, now };
}

export async function recordAccessFailure(env, state) {
  const exp = state.count === 0 ? state.now + ACCESS_FAIL_WINDOW_SEC : state.exp;
  const count = state.count + 1;
  const ttl = Math.max(60, exp - state.now);
  await env.SUBS.put(state.key, JSON.stringify({ count, exp }), { expirationTtl: ttl });
  return count;
}

function validateUnsubscribeBody(body) {
  if (!body || typeof body !== "object") return { error: "invalid body" };
  const { endpoint } = body;
  if (typeof endpoint !== "string" || !validEndpoint(endpoint)) return { error: "invalid endpoint" };
  return { endpoint };
}

function validateTestBody(body) {
  if (!body || typeof body !== "object") return { error: "invalid body" };
  const { endpoint } = body;
  if (typeof endpoint !== "string" || !validEndpoint(endpoint)) return { error: "invalid endpoint" };
  return { endpoint };
}

function validateNotifyBody(body) {
  if (!body || typeof body !== "object") return { error: "invalid body" };
  const { batches, cursor } = body;
  if (!Array.isArray(batches) || batches.length === 0 || batches.length > MAX_BATCHES) return { error: "invalid batches" };
  for (const batch of batches) {
    if (!batch || typeof batch !== "object") return { error: "invalid batch" };
    const { key, maker, source, has_direct_shop, title, body: bodyText, url, tag } = batch;
    if (typeof key !== "string" || key.length === 0) return { error: "batch missing key" };
    if (typeof maker !== "string" || !MAKER_SLUG_RE.test(maker)) return { error: "invalid maker" };
    if (source !== "direct" && source !== "retailer" && source !== "followed_retailer") return { error: "invalid source" };
    if (batch.events !== undefined) {
      if (!Array.isArray(batch.events) || batch.events.length > 200 || batch.events.some((e) => typeof e !== "string" || e.length > 200)) {
        return { error: "invalid events" };
      }
    }
    if (typeof has_direct_shop !== "boolean") return { error: "has_direct_shop must be boolean" };
    if (typeof title !== "string") return { error: "title must be string" };
    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0 || trimmedTitle.length > 400) return { error: "title must be 1..400 chars" };
    if (typeof bodyText !== "string") return { error: "body must be string" };
    const trimmedBody = bodyText.trim();
    if (trimmedBody.length === 0) return { error: "body must not be empty" };
    if (typeof url !== "string" || !(url.startsWith("/") || url.startsWith("https://")) || url.length > MAX_URL_LEN) return { error: "invalid url" };
    if (typeof tag !== "string" || tag.length > MAX_TAG_LEN) return { error: "invalid tag" };
    if (batch.variants !== undefined) {
      if (!Array.isArray(batch.variants) || batch.variants.length > 100) return { error: "invalid variants" };
      for (const variant of batch.variants) {
        if (typeof variant !== "string" || !/^\d{1,20}$/.test(variant)) return { error: "invalid variants" };
      }
    }
  }
  if (cursor !== null && cursor !== undefined && typeof cursor !== "string") return { error: "invalid cursor" };
  return { batches, cursor: cursor || "" };
}

function pendingVariantIdsFor(state) {
  const ids = [];
  const list = state && state.pending && Array.isArray(state.pending.variants) ? state.pending.variants : [];
  for (const item of list) {
    if (typeof item === "string" || typeof item === "number") ids.push(String(item));
    else if (item && typeof item === "object" && item.id !== undefined) ids.push(String(item.id));
  }
  return ids;
}

// A subscriber is skipped by /notify only when the fast path recorded a confirmed
// delivery to that subscriber for the variant. "alerted" timestamps and pending
// state say the fast path tried, not that this person received it.
function fastDeliveredTo(subscriberId, variantId, fastState) {
  const delivered = fastState && fastState.delivered;
  if (!delivered || typeof delivered !== "object" || Array.isArray(delivered)) return false;
  // A sold-out variant ends the episode, including legacy records kept from before.
  if (fastState && Array.isArray(fastState.avail) && !fastState.avail.map(String).includes(String(variantId))) return false;
  const rec = delivered[String(variantId)];
  return !!(rec && Array.isArray(rec.ids) && rec.ids.includes(String(subscriberId)));
}

export async function readSub(env, id) {
  const val = await env.SUBS.get(`sub:${id}`);
  return val ? JSON.parse(val) : null;
}

async function writeSub(env, id, record) {
  await env.SUBS.put(`sub:${id}`, JSON.stringify(record));
}

async function deleteSub(env, id) {
  await env.SUBS.delete(`sub:${id}`);
}

export async function readIndex(env, maker) {
  const val = await env.SUBS.get(`idx:${maker}`);
  return val ? JSON.parse(val) : [];
}

async function readRetailerIndex(env, retailer) {
  const val = await env.SUBS.get("ridx:" + retailer);
  return val ? JSON.parse(val) : [];
}

async function writeRetailerIndex(env, retailer, arr) {
  if (arr.length === 0) await env.SUBS.delete("ridx:" + retailer);
  else await env.SUBS.put("ridx:" + retailer, JSON.stringify(arr));
}

async function addToRetailerIndex(env, retailer, id) {
  const arr = await readRetailerIndex(env, retailer);
  if (arr.includes(id)) return;
  arr.push(id);
  await writeRetailerIndex(env, retailer, arr);
}

async function removeFromRetailerIndex(env, retailer, id) {
  const arr = await readRetailerIndex(env, retailer);
  const filtered = arr.filter((x) => x !== id);
  if (filtered.length !== arr.length) await writeRetailerIndex(env, retailer, filtered);
}

async function writeIndex(env, maker, arr) {
  if (arr.length === 0) {
    await env.SUBS.delete(`idx:${maker}`);
  } else {
    await env.SUBS.put(`idx:${maker}`, JSON.stringify(arr));
  }
}

export function parseIndexEntry(entry) {
  const [id, r, t] = entry;
  return { id, r: r === 1, t: t || "p" };
}

function makeIndexEntry(id, r, t) {
  return [id, r ? 1 : 0, t || "p"];
}

async function addToIndex(env, maker, id, r, t) {
  const arr = await readIndex(env, maker);
  const filtered = arr.filter(e => e[0] !== id);
  filtered.push(makeIndexEntry(id, r, t));
  await writeIndex(env, maker, filtered);
}

async function removeFromIndex(env, maker, id) {
  const arr = await readIndex(env, maker);
  const filtered = arr.filter(e => e[0] !== id);
  await writeIndex(env, maker, filtered);
}

async function removeFromAllIndexes(env, record) {
  for (const maker of [...(record.makers || []), ...(Array.isArray(record.retailerSources) ? record.retailerSources : [])]) {
    await removeFromIndex(env, maker, record.id);
  }
  for (const retailer of (Array.isArray(record.followedRetailers) ? record.followedRetailers : [])) {
    await removeFromRetailerIndex(env, retailer, record.id);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    // CORS preflight for browser endpoints
    const browserEndpoints = ["/vapid-public-key", "/subscribe", "/unsubscribe", "/test", "/private/sources", "/dashboard/data"];
    const isBrowserEndpoint = browserEndpoints.includes(path);
    const cors = corsHeaders(request, env);

    if (method === "OPTIONS" && isBrowserEndpoint) {
      return new Response(null, { status: 204, headers: cors });
    }

    // Origin check for mutating browser endpoints
    if (isBrowserEndpoint && method === "POST") {
      const origin = request.headers.get("Origin");
      const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
      if (origin && !allowed.includes(origin)) {
        return json({ error: "forbidden" }, 403, cors);
      }
    }

    // Route handling
    try {
      if (method === "GET" && path === "/vapid-public-key") {
        return json({ key: env.VAPID_PUBLIC }, 200, cors);
      }

      if (method === "POST" && path === "/subscribe") {
        const text = await request.text();
        if (text.length > MAX_BODY_CHARS) return json({ error: "body too large" }, 413, cors);
        let body;
        try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400, cors); }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return json({ error: "invalid body" }, 400, cors);
        }
        const now = Math.floor(Date.now() / 1000);
        const { keys: initialKeys } = await readKeys(env);
        if (initialKeys === false) {
          return json({ error: "keys_unavailable" }, 503, cors);
        }
        if (noKeyUsable(env, initialKeys)) {
          return json({ error: "access_code_not_configured" }, 503, cors);
        }
        const failures = await readAccessFailures(env, clientIp(request));
        if (failures.count >= ACCESS_FAIL_MAX) {
          return json({ error: "too_many_attempts" }, 429, cors);
        }
        const provided = typeof body.accessCode === "string" ? body.accessCode : "";
        const { config } = await loadConfig(env);
        const tierKeys = await ensureKeys(env, config, now, initialKeys);
        if (tierKeys === false) {
          return json({ error: "keys_unavailable" }, 503, cors);
        }
        const resolved = await resolveTier(env, tierKeys, provided, now);
        if (!resolved) {
          await recordAccessFailure(env, failures);
          return json({ error: "bad_access_code" }, 403, cors);
        }
        const { tier, version, expires } = resolved;
        const access = buildAccess(config, tier, expires);
        const validated = validateSubscriptionBody(body);
        if (validated.error) return json({ error: validated.error }, 400, cors);
        const { endpoint, keys, retailers } = validated;
        const privSources = await loadSources(env);
        const privAll = new Set(privSources.map((s) => s.slug));
        const privOk = new Set(sourcesForTier(privSources, tier).map((s) => s.slug));
        // Private sources are never counted as makers; ones this key can't see are dropped.
        const makers = validated.makers.filter((m) => !privAll.has(m));
        const retailerSources = validated.retailerSources.filter((m) => privOk.has(m));
        const id0 = (await sha256Base64Url(endpoint)).slice(0, 22);
        const existingEarly = await readSub(env, id0);
        const followedRetailers = validated.followedRetailers === undefined
          ? (Array.isArray(existingEarly?.followedRetailers) ? existingEarly.followedRetailers : [])
          : validated.followedRetailers;
        if (makers.length === 0 && retailerSources.length === 0 && followedRetailers.length === 0) return json({ error: "invalid makers" }, 400, cors);
        const countable = makers;

        const id = id0;
        const existing = existingEarly;

        if (countable.length > config.tiers[tier].maxMakers) {
          const canKeep = !!existing && Array.isArray(existing.makers) && countable.every((m) => existing.makers.includes(m));
          if (!canKeep) {
            return json({ error: "too_many_makers", access }, 403, cors);
          }
        }

        // Keyword rules. Missing "keywords" (older pages, daily resync) keeps the stored
        // ones; an explicit object replaces them ({} clears). Words for makers no longer
        // chosen are dropped.
        let keywords;
        if (body.keywords === undefined) {
          keywords = readStoredKeywords(existing?.keywords);
        } else {
          const kv = validateKeywordsInput(body.keywords);
          if (kv.error) return json({ error: kv.error }, 400, cors);
          keywords = kv.keywords;
        }
        const chosenSlugs = new Set([...makers, ...retailerSources]);
        for (const slug of Object.keys(keywords)) if (!chosenSlugs.has(slug)) delete keywords[slug];
        const hasKeywords = Object.keys(keywords).length > 0;

        const newRecord = {
          id,
          endpoint,
          keys,
          makers,
          retailers,
          ...(hasKeywords ? { keywords } : {}),
          ...(retailerSources.length ? { retailerSources } : {}),
          ...(followedRetailers.length ? { followedRetailers } : {}),
          tier,
          kver: version,
          created: existing?.created ?? now,
          updated: now,
          last_test: existing?.last_test ?? 0
        };

        if (existing &&
            existing.tier !== undefined &&
            existing.kver !== undefined &&
            (existing.tier || "public") === tier &&
            (existing.kver || 1) === version &&
            existing.endpoint === endpoint &&
            existing.keys?.p256dh === keys.p256dh &&
            existing.keys?.auth === keys.auth &&
            JSON.stringify(existing.makers) === JSON.stringify(makers) &&
            JSON.stringify(existing.retailerSources || []) === JSON.stringify(retailerSources) &&
            JSON.stringify(readStoredKeywords(existing.keywords)) === JSON.stringify(keywords) &&
            JSON.stringify(existing.followedRetailers || []) === JSON.stringify(followedRetailers) &&
            existing.retailers === retailers) {
          return json({ ok: true, id, changed: false, access }, 200, cors);
        }

        // Update indexes for maker changes
        const oldMakers = new Set([...(existing?.makers ?? []), ...(Array.isArray(existing?.retailerSources) ? existing.retailerSources : [])]);
        const newMakers = new Set([...makers, ...retailerSources]);
        const allMakers = new Set([...oldMakers, ...newMakers]);
        const oldTier = existing ? (existing.tier || "public") : null;
        const letter = tierLetter(tier);

        for (const maker of allMakers) {
          const wasInOld = oldMakers.has(maker);
          const isInNew = newMakers.has(maker);
          const oldR = existing?.retailers ?? false;
          const newR = retailers;

          if (!wasInOld && isInNew) {
            await addToIndex(env, maker, id, newR, letter);
          } else if (wasInOld && !isInNew) {
            await removeFromIndex(env, maker, id);
          } else if (wasInOld && isInNew && (oldR !== newR || oldTier !== tier)) {
            await addToIndex(env, maker, id, newR, letter);
          }
        }

        const oldFollowed = new Set(Array.isArray(existing?.followedRetailers) ? existing.followedRetailers : []);
        const newFollowed = new Set(followedRetailers);
        for (const retailer of newFollowed) if (!oldFollowed.has(retailer)) await addToRetailerIndex(env, retailer, id);
        for (const retailer of oldFollowed) if (!newFollowed.has(retailer)) await removeFromRetailerIndex(env, retailer, id);

        await writeSub(env, id, newRecord);
        return json({ ok: true, id, changed: true, access }, 200, cors);
      }

      if (method === "POST" && path === "/unsubscribe") {
        const text = await request.text();
        if (text.length > MAX_BODY_CHARS) return json({ error: "body too large" }, 413, cors);
        let body;
        try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400, cors); }
        const validated = validateUnsubscribeBody(body);
        if (validated.error) return json({ error: validated.error }, 400, cors);
        const { endpoint } = validated;

        const id = (await sha256Base64Url(endpoint)).slice(0, 22);
        const existing = await readSub(env, id);
        if (existing) {
          await removeFromAllIndexes(env, existing);
          await deleteSub(env, id);
        }
        return json({ ok: true }, 200, cors);
      }

      if (method === "POST" && path === "/test") {
        const text = await request.text();
        if (text.length > MAX_BODY_CHARS) return json({ error: "body too large" }, 413, cors);
        let body;
        try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400, cors); }
        const validated = validateTestBody(body);
        if (validated.error) return json({ error: validated.error }, 400, cors);
        const { endpoint } = validated;

        const id = (await sha256Base64Url(endpoint)).slice(0, 22);
        const record = await readSub(env, id);
        if (!record) return json({ error: "unknown subscription" }, 404, cors);

        const nowSec = Math.floor(Date.now() / 1000);
        if (nowSec - (record.last_test || 0) < TEST_COOLDOWN_SEC) {
          return json({ error: "rate limited" }, 429, cors);
        }

        record.last_test = nowSec;
        await writeSub(env, id, record);

        const result = await sendOne(env, record, {
          title: "Stock Watch test alert",
          body: "Alerts are working. You'll get a ping when your makers drop pens.",
          tag: "stock-watch-test",
          url: "/stock-watch/"
        });
        if (result === "dead") {
          await removeFromAllIndexes(env, record);
          await deleteSub(env, id);
          return json({ error: "subscription expired" }, 410, cors);
        }
        if (result === "failed") {
          return json({ error: "push service error" }, 502, cors);
        }
        return json({ ok: true }, 200, cors);
      }

      if (method === "POST" && path === "/private/sources") {
        const text = await request.text();
        if (text.length > MAX_BODY_CHARS) return json({ error: "body too large" }, 413, cors);
        let body;
        try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400, cors); }
        const provided = body && typeof body.accessCode === "string" ? body.accessCode.trim() : "";
        const empty = json({ ok: true, sources: [] }, 200, cors);
        if (!provided) return empty;
        const failures = await readAccessFailures(env, clientIp(request));
        if (failures.count >= ACCESS_FAIL_MAX) return empty;
        const now = nowSec();
        const { keys: initialKeys } = await readKeys(env);
        if (!initialKeys) return empty;
        const { config } = await loadConfig(env);
        const tierKeys = await ensureKeys(env, config, now, initialKeys);
        if (!tierKeys) return empty;
        const resolved = await resolveTier(env, tierKeys, provided, now);
        if (!resolved) return empty; // no failure recorded: devices call this on page load with their saved key
        return json({ ok: true, sources: await rowsForTier(env, resolved.tier) }, 200, cors);
      }

      if (method === "POST" && (path === "/fast/private/due" || path === "/fast/private/ingest")) {
        const authHeader = request.headers.get("Authorization");
        if (!env.FAST_INGEST_SECRET) return json({ error: "not configured" }, 503);
        if (!authHeader || !authHeader.startsWith("Bearer ")) return json({ error: "unauthorized" }, 401);
        if (!(await constantTimeEquals(authHeader.slice(7), env.FAST_INGEST_SECRET))) return json({ error: "unauthorized" }, 401);
        const now = nowSec();
        if (path === "/fast/private/due") return json({ ok: true, sources: await dueSources(env, now) });
        const text = await request.text();
        if (text.length > 1000000) return json({ error: "body too large" }, 413);
        let body;
        try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400); }
        if (!body || typeof body !== "object" || typeof body.slug !== "string") return json({ error: "invalid body" }, 400);
        const result = await ingestPrivate(env, body, now);
        return json({ ok: !result.error, result }, result.error ? 400 : 200);
      }

      if (method === "POST" && path === "/fast/ingest") {
        const authHeader = request.headers.get("Authorization");
        if (!env.FAST_INGEST_SECRET) return json({ error: "not configured" }, 503);
        if (!authHeader || !authHeader.startsWith("Bearer ")) return json({ error: "unauthorized" }, 401);
        if (!(await constantTimeEquals(authHeader.slice(7), env.FAST_INGEST_SECRET))) return json({ error: "unauthorized" }, 401);
        const text = await request.text();
        if (text.length > 2000000) return json({ error: "body too large" }, 413);
        let body;
        try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400); }
        if (!body || typeof body !== "object" || typeof body.watch !== "string") return json({ error: "invalid body" }, 400);
        const watch = FAST_REGISTRY[body.watch];
        if (!watch) return json({ error: "unknown watch" }, 400);
        const now = nowSec();
        if (body.probe === true) return json({ ok: true, probe: await fastProbe(env, body.watch, now) });
        let signer = null;
        try { signer = await loadSigner(env.WEB_BOT_AUTH_PRIVATE_KEY); } catch { signer = null; }
        const result = await fastTick(env, now, { fetch: remoteFetchFromReport(watch, body), signer, only: body.watch });
        const r = result && Array.isArray(result.results) ? result.results[0] || null : result;
        return json({ ok: true, result: r ? { status: r.status, skipped: r.skipped, refused: r.refused, disabled: r.disabled, pauseUntil: r.pauseUntil, baseline: r.baseline, restocks: Array.isArray(r.restocks) ? r.restocks.length : undefined, avail: Array.isArray(r.avail) ? r.avail.length : undefined, alertSent: r.alertSent, alertFailed: r.alertFailed, alertSkipped: r.alertSkipped, alertDead: r.alertDead, error: r.error } : null });
      }

      if (method === "GET" && path === "/fast/windows") {
        // Server-to-server: only completed stock windows, no alert or subscriber data.
        const authHeader = request.headers.get("Authorization");
        if (!env.NOTIFY_SECRET) return json({ error: "not configured" }, 503);
        if (!authHeader || !authHeader.startsWith("Bearer ")) return json({ error: "unauthorized" }, 401);
        if (!(await constantTimeEquals(authHeader.slice(7), env.NOTIFY_SECRET))) return json({ error: "unauthorized" }, 401);
        const windows = [];
        for (const id of Object.keys(FAST_REGISTRY)) {
          const raw = await env.SUBS.get("fast:" + id);
          let st = null;
          try { st = raw ? JSON.parse(raw) : null; } catch {}
          if (!st || !Array.isArray(st.windows)) continue;
          for (const w of st.windows) {
            if (!w || w.variant == null || typeof w.in_stock_since !== "string" || typeof w.sold_out_at !== "string") continue;
            const start = Date.parse(w.in_stock_since), end = Date.parse(w.sold_out_at);
            if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
            windows.push({
              watch_id: id,
              variant_id: String(w.variant),
              in_stock_since: new Date(start).toISOString(),
              sold_out_at: new Date(end).toISOString()
            });
          }
        }
        return json({ windows });
      }

      if (method === "POST" && path === "/notify") {
        // Server-to-server: no CORS headers
        const authHeader = request.headers.get("Authorization");
        if (!env.NOTIFY_SECRET) return json({ error: "not configured" }, 503);
        if (!authHeader || !authHeader.startsWith("Bearer ")) return json({ error: "unauthorized" }, 401);
        const provided = authHeader.slice(7);
        if (!(await constantTimeEquals(provided, env.NOTIFY_SECRET))) return json({ error: "unauthorized" }, 401);

        const text = await request.text();
        if (text.length > MAX_NOTIFY_BODY_CHARS) return json({ error: "body too large" }, 413);
        let body;
        try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400); }
        const validated = validateNotifyBody(body);
        if (validated.error) return json({ error: validated.error }, 400);
        const { batches, cursor } = validated;

        const chunkSize = Math.min(Math.max(parseInt(env.CHUNK_SIZE || String(DEFAULT_CHUNK_SIZE), 10), MIN_CHUNK_SIZE), MAX_CHUNK_SIZE);

        // Build delivery list
        const indexCache = new Map();
        const deliveries = []; // {batchIndex, id}

        for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
          const batch = batches[batchIndex];
          const { maker, source, has_direct_shop } = batch;
          let idx = indexCache.get(maker);
          if (!idx) {
            idx = await readIndex(env, maker);
            indexCache.set(maker, idx);
          }
          if (source === "followed_retailer") {
            const ridx = await readRetailerIndex(env, maker);
            for (const id of ridx) deliveries.push({ batchIndex, id, t: "p" });
            continue;
          }
          for (const entry of idx) {
            const { id, r, t } = parseIndexEntry(entry);
            const matches = source === "direct" || (source === "retailer" && (r || !has_direct_shop));
            if (matches) {
              deliveries.push({ batchIndex, id, t });
            }
          }
        }

        // A subscriber who matches a direct batch for a maker does not also get that maker's retailer batch.
        const directKeys = new Set();
        for (const d of deliveries) { if (batches[d.batchIndex].source === "direct") directKeys.add(batches[d.batchIndex].maker + "|" + d.id); }
        const deduped = deliveries.filter(function (d) { const b = batches[d.batchIndex]; return !(b.source === "retailer" && directKeys.has(b.maker + "|" + d.id)); });
        // Plain code-unit comparison, the same comparison the cursor check below uses.
        deduped.sort(function (a, b) { if (a.batchIndex !== b.batchIndex) return a.batchIndex - b.batchIndex; return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });

        // Followed-retailer alerts: skip a pen event this person already gets through a maker alert
        // in the same request. Events already covered are removed; if none remain, skip the delivery.
        if (batches.some(function (b) { return b.source === "followed_retailer"; })) {
          const covered = new Map();
          for (const d of deduped) {
            const b = batches[d.batchIndex];
            if (b.source === "followed_retailer" || !Array.isArray(b.events)) continue;
            if (!covered.has(d.id)) covered.set(d.id, new Set());
            for (const e of b.events) covered.get(d.id).add(e);
          }
          for (let i = deduped.length - 1; i >= 0; i--) {
            const d = deduped[i];
            const b = batches[d.batchIndex];
            if (b.source !== "followed_retailer" || !Array.isArray(b.events) || !covered.has(d.id)) continue;
            const left = b.events.filter(function (e) { return !covered.get(d.id).has(e); });
            if (left.length === 0) deduped.splice(i, 1);
            else d.events = left;
          }
        }

        // Apply cursor
        let startIdx = 0;
        if (cursor) {
          const sep = cursor.indexOf(":");
          const cursorBatchIdx = parseInt(cursor.slice(0, sep), 10);
          const cursorId = cursor.slice(sep + 1);
          if (sep > 0 && !isNaN(cursorBatchIdx)) {
            startIdx = deduped.length;
            for (let i = 0; i < deduped.length; i++) {
              const d = deduped[i];
              if (d.batchIndex > cursorBatchIdx || (d.batchIndex === cursorBatchIdx && d.id > cursorId)) { startIdx = i; break; }
            }
          }
        }

        const chunk = deduped.slice(startIdx, startIdx + chunkSize);
        const budget = { used: 0, max: MAX_NOTIFY_FETCHES };
        const keys = await loadKeys(env);
        const nowS = Math.floor(Date.now() / 1000);

        const fastCache = new Map();
        if (batches.some(function (b) { return Array.isArray(b.variants) && b.variants.length > 0; })) {
          const fastCfg = await loadConfig(env);
          for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
            const batch = batches[batchIndex];
            if (!Array.isArray(batch.variants) || batch.variants.length === 0) continue;
            if (batch.source !== "direct") continue;
            const maker = batch.maker;
            if (!fastCache.has(maker)) {
              let watchIds;
              if (fastCfg.source === "kv") {
                const fast = fastCfg.config && fastCfg.config.fast;
                watchIds = fast && fast.enabled && Array.isArray(fast.watches) && fast.watches.includes(maker) ? [maker] : [];
              } else {
                watchIds = [maker];
              }
              let fastState = null;
              for (const watchId of watchIds) {
                try {
                  const rawFast = await env.SUBS.get(`fast:${watchId}`);
                  if (rawFast) fastState = JSON.parse(rawFast);
                } catch {
                  fastState = null;
                }
                if (fastState) break;
              }
              fastCache.set(maker, fastState);
            }
          }
        }

        const results = await Promise.all(chunk.map(async function (delivery) {
          const record = await readSub(env, delivery.id);
          if (!record) return { id: delivery.id, result: "skipped" };
          if (!isLive(record, keys, nowS)) return { id: delivery.id, result: "skippedLive" };
          let batch = batches[delivery.batchIndex];
          // Keyword rules: keep only the pens that pass this subscriber's words for the maker.
          const kwRule = ruleForRecord(record, batch.maker);
          if (kwRule) {
            const kwBatch = filterBatchForRule(batch, kwRule);
            if (!kwBatch) return { id: delivery.id, result: 'skippedKeywords' };
            batch = kwBatch;
          }
          const batchVariants = Array.isArray(batch.variants) ? batch.variants : [];
          let skipFast = false;
          if (batchVariants.length > 0 && batch.source === "direct") {
            const fastState = fastCache.get(batch.maker);
            if (fastState) {
              skipFast = batchVariants.every(function (variantId) {
                return fastDeliveredTo(delivery.id, variantId, fastState);
              });
            }
          }
          if (skipFast) {
            return { id: delivery.id, result: "skippedFast" };
          }
          const result = await sendOne(env, record, {
            title: batch.title.slice(0, 120),
            body: batch.body.slice(0, 300),
            tag: batch.tag,
            url: batch.url
          }, budget);
          return { id: delivery.id, result: result };
        }));

        let sent = 0;
        let failed = 0;
        let skipped = 0;
        const prunedIds = new Set();
        for (const r of results) {
          if (r.result === "sent") sent++;
          else if (r.result === "failed") failed++;
          else if (r.result === "skippedLive" || r.result === "skippedFast" || r.result === "skippedKeywords") skipped++;
          else if (r.result === "dead") prunedIds.add(r.id);
        }

        // Prune dead subscriptions
        let pruned = 0;
        for (const pid of prunedIds) {
          const rec = await readSub(env, pid);
          if (rec) {
            await removeFromAllIndexes(env, rec);
            await deleteSub(env, pid);
            pruned++;
          }
        }

        const remaining = deduped.length - startIdx - chunk.length;
        const nextCursor = chunk.length > 0
          ? `${chunk[chunk.length - 1].batchIndex}:${chunk[chunk.length - 1].id}`
          : cursor;

        return json({
          ok: true,
          sent,
          failed,
          skipped,
          pruned,
          remaining,
          next_cursor: nextCursor,
          total: deduped.length
        });
      }

      if (method === "POST" && path === "/dashboard/data") {
        return await handleDashboardData(request, env, ctx);
      }

      if (path.startsWith("/admin/")) {
        const adminError = await requireAdmin(request, env);
        if (adminError) return adminError;
        if (method === "GET" && path === "/admin/config") {
          const { config, source } = await loadConfig(env);
          return json({ ok: true, config, source });
        }
        if (method === "POST" && path === "/admin/config") {
          const text = await request.text();
          if (text.length > MAX_BODY_CHARS) return json({ error: "body too large" }, 413);
          let body;
          try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400); }
          const result = validateConfig(body);
          if (result.error) return json({ error: "invalid config" }, 400);
          await env.SUBS.put("cfg", JSON.stringify(result.config));
          return json({ ok: true, config: result.config });
        }
        if (method === "GET" && path === "/admin/keys") {
          const now = Math.floor(Date.now() / 1000);
          const { config } = await loadConfig(env);
          const keys = await ensureKeys(env, config, now);
          if (keys === false) return json({ error: "keys corrupt" }, 500);
          return json({
            ok: true,
            tiers: {
              public: keyInfo(keys.tiers.public, now),
              friend: keyInfo(keys.tiers.friend, now),
              admin: keyInfo(keys.tiers.admin, now)
            }
          });
        }
        if (method === "POST" && path === "/admin/keys/rotate") {
          const text = await request.text();
          if (text.length > MAX_BODY_CHARS) return json({ error: "body too large" }, 413);
          let body;
          try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400); }
          if (!body || typeof body !== "object" || Array.isArray(body)) {
            return json({ error: "invalid tier" }, 400);
          }
          const tier = body.tier;
          if (!TIER_NAMES.includes(tier)) return json({ error: "invalid tier" }, 400);
          const days = body.days;
          if (days !== undefined && (!Number.isInteger(days) || days < 0 || days > 365)) {
            return json({ error: "invalid days" }, 400);
          }
          const now = Math.floor(Date.now() / 1000);
          const { config } = await loadConfig(env);
          const keys = await ensureKeys(env, config, now);
          if (keys === false) return json({ error: "keys corrupt" }, 500);
          let generated = null;
          let canon = null;
          for (let attempt = 0; attempt < 3; attempt++) {
            generated = generateKey();
            canon = canonKey(generated);
            if (!(await keyInUse(env, keys, tier, canon, generated))) break;
          }
          const salt = generateSalt();
          const hash = await keyHash(tier, salt, canon);
          const prev = keys.tiers[tier];
          const version = (prev && Number.isInteger(prev.version) ? prev.version : 0) + 1;
          const expires = expiryFor(config, tier, days, now);
          const next = JSON.parse(JSON.stringify(keys));
          next.tiers[tier] = { src: "kv", hash, salt, version, setAt: now, expires };
          await env.SUBS.put("keys", JSON.stringify(next));
          return json({ ok: true, tier, key: generated, version, expires });
        }
        if (method === "POST" && path === "/admin/keys/set") {
          const text = await request.text();
          if (text.length > MAX_BODY_CHARS) return json({ error: "body too large" }, 413);
          let body;
          try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400); }
          if (!body || typeof body !== "object" || Array.isArray(body)) {
            return json({ error: "invalid tier" }, 400);
          }
          const tier = body.tier;
          if (!TIER_NAMES.includes(tier)) return json({ error: "invalid tier" }, 400);
          const days = body.days;
          if (days !== undefined && (!Number.isInteger(days) || days < 0 || days > 365)) {
            return json({ error: "invalid days" }, 400);
          }
          const key = body.key;
          if (typeof key !== "string" || !validateKeyInput(key)) {
            return json({ error: "invalid key" }, 400);
          }
          const now = Math.floor(Date.now() / 1000);
          const { config } = await loadConfig(env);
          const keys = await ensureKeys(env, config, now);
          if (keys === false) return json({ error: "keys corrupt" }, 500);
          const canon = canonKey(key);
          if (await keyInUse(env, keys, tier, canon, key)) {
            return json({ error: "key in use" }, 409);
          }
          const salt = generateSalt();
          const hash = await keyHash(tier, salt, canon);
          const prev = keys.tiers[tier];
          const version = (prev && Number.isInteger(prev.version) ? prev.version : 0) + 1;
          const expires = expiryFor(config, tier, days, now);
          const next = JSON.parse(JSON.stringify(keys));
          next.tiers[tier] = { src: "kv", hash, salt, version, setAt: now, expires };
          await env.SUBS.put("keys", JSON.stringify(next));
          return json({ ok: true, tier, version, expires });
        }
        if (method === "POST" && path === "/admin/keys/extend") {
          // Moves only `expires`. version, src, hash and salt stay as they are, so
          // subscriptions saved under the current key keep receiving alerts.
          const text = await request.text();
          if (text.length > MAX_BODY_CHARS) return json({ error: "body too large" }, 413);
          let body;
          try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400); }
          if (!body || typeof body !== "object" || Array.isArray(body)) {
            return json({ error: "invalid tier" }, 400);
          }
          const tier = body.tier;
          if (!TIER_NAMES.includes(tier)) return json({ error: "invalid tier" }, 400);
          const days = body.days;
          if (!Number.isInteger(days) || days < 1 || days > 365) {
            return json({ error: "invalid days" }, 400);
          }
          const now = Math.floor(Date.now() / 1000);
          const { config } = await loadConfig(env);
          const keys = await ensureKeys(env, config, now);
          if (keys === false) return json({ error: "keys corrupt" }, 500);
          const prev = keys.tiers[tier];
          if (!prev) return json({ error: "tier not set" }, 404);
          const base = prev.expires > now ? prev.expires : now;
          const expires = base + days * 86400;
          const next = JSON.parse(JSON.stringify(keys));
          next.tiers[tier] = { ...prev, expires };
          await env.SUBS.put("keys", JSON.stringify(next));
          return json({ ok: true, tier, version: prev.version, source: prev.src, previousExpires: prev.expires, expires });
        }
        if (method === "GET" && path === "/admin/stats") {
          const cursorParam = url.searchParams.get("cursor");
          let totalSubscriptions = null;
          if (!cursorParam) {
            totalSubscriptions = 0;
            let subCursor;
            for (;;) {
              const subPage = await env.SUBS.list({ prefix: "sub:", limit: 1000, cursor: subCursor });
              totalSubscriptions += subPage.keys.length;
              if (subPage.list_complete) break;
              subCursor = subPage.cursor;
              if (!subCursor) break;
            }
          }
          const idxPage = await env.SUBS.list({ prefix: "idx:", limit: 40, cursor: cursorParam || undefined });
          const makers = [];
          for (const keyObj of idxPage.keys) {
            const maker = keyObj.name.slice(4);
            const arr = await readIndex(env, maker);
            const byTier = { public: 0, friend: 0, admin: 0 };
            let retailers = 0;
            for (const entry of arr) {
              const parsed = parseIndexEntry(entry);
              if (parsed.r) retailers++;
              if (parsed.t === "f") byTier.friend++;
              else if (parsed.t === "a") byTier.admin++;
              else byTier.public++;
            }
            makers.push({ maker, subscribers: arr.length, retailers, byTier });
          }
          return json({
            ok: true,
            makers,
            next_cursor: idxPage.list_complete ? null : idxPage.cursor,
            total_subscriptions: totalSubscriptions
          });
        }
        if (method === "POST" && path === "/admin/test-push") {
          const text = await request.text();
          if (text.length > MAX_BODY_CHARS) return json({ error: "body too large" }, 413);
          let body;
          try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400); }
          if (!body || typeof body !== "object" || Array.isArray(body)) {
            return json({ error: "invalid maker" }, 400);
          }
          const maker = body.maker;
          if (typeof maker !== "string" || !MAKER_SLUG_RE.test(maker)) {
            return json({ error: "invalid maker" }, 400);
          }
          if (body.title !== undefined && (typeof body.title !== "string" || body.title.length > 100)) {
            return json({ error: "invalid message" }, 400);
          }
          if (body.body !== undefined && (typeof body.body !== "string" || body.body.length > 300)) {
            return json({ error: "invalid message" }, 400);
          }
          if (body.dryRun !== undefined && typeof body.dryRun !== "boolean") {
            return json({ error: "invalid dryRun" }, 400);
          }
          let cursor = null;
          if (body.cursor !== undefined && body.cursor !== null) {
            if (typeof body.cursor !== "string" || body.cursor.length < 1 || body.cursor.length > 64) {
              return json({ error: "invalid cursor" }, 400);
            }
            cursor = body.cursor;
          }
          const chunkSize = Math.min(Math.max(parseInt(env.CHUNK_SIZE || String(DEFAULT_CHUNK_SIZE), 10), MIN_CHUNK_SIZE), MAX_CHUNK_SIZE);
          const entries = await readIndex(env, maker);
          const ids = entries.map(function (e) { return parseIndexEntry(e).id; });
          ids.sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; });
          let startIdx = 0;
          if (cursor) {
            startIdx = ids.length;
            for (let i = 0; i < ids.length; i++) {
              if (ids[i] > cursor) { startIdx = i; break; }
            }
          }
          const chunk = ids.slice(startIdx, startIdx + chunkSize);
          const keys = await loadKeys(env);
          const nowS = Math.floor(Date.now() / 1000);
          let recipients = 0;
          let skipped = 0;
          const liveRecords = [];
          for (const id of chunk) {
            const record = await readSub(env, id);
            if (!record) continue;
            if (!isLive(record, keys, nowS)) {
              skipped++;
              continue;
            }
            recipients++;
            liveRecords.push({ id: id, record: record });
          }
          const remaining = ids.length - startIdx - chunk.length;
          const nextCursor = chunk.length > 0 ? chunk[chunk.length - 1] : null;
          if (body.dryRun !== true) {
            const budget = { used: 0, max: MAX_NOTIFY_FETCHES };
            const title = body.title !== undefined ? body.title : "Stock Watch test";
            const msg = body.body !== undefined ? body.body : "Admin test push";
            const results = await Promise.all(liveRecords.map(function (entry) {
              return sendOne(env, entry.record, { title: title, body: msg, tag: "admin-test", url: "/" }, budget).then(function (result) {
                return { id: entry.id, record: entry.record, result: result };
              });
            }));
            let sent = 0;
            let failed = 0;
            let pruned = 0;
            for (const r of results) {
              if (r.result === "sent") sent++;
              else if (r.result === "failed") failed++;
              else if (r.result === "dead") {
                await removeFromAllIndexes(env, r.record);
                await deleteSub(env, r.id);
                pruned++;
              }
            }
            return json({
              ok: true,
              dryRun: false,
              sent,
              failed,
              pruned,
              skipped,
              remaining,
              next_cursor: nextCursor,
              total: ids.length
            });
          }
          return json({
            ok: true,
            dryRun: true,
            recipients,
            skipped,
            remaining,
            next_cursor: nextCursor,
            total: ids.length
          });
        }
        if (method === "GET" && path === "/admin/fast/state") {
          // Read-only view of one fast watch's alert bookkeeping. Subscriber ids only;
          // never endpoints or keys.
          const watch = url.searchParams.get("watch") || "";
          if (!/^[a-z0-9-]{1,40}$/.test(watch)) return json({ error: "invalid watch" }, 400);
          if (!Object.prototype.hasOwnProperty.call(FAST_REGISTRY, watch)) return json({ error: "unknown watch" }, 404);
          let parsed = null;
          const raw = await env.SUBS.get(`fast:${watch}`);
          if (raw) {
            try { parsed = JSON.parse(raw); } catch { parsed = null; }
          }
          const st = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
          const alerted = {};
          if (st.alerted && typeof st.alerted === "object" && !Array.isArray(st.alerted)) {
            for (const [k, v] of Object.entries(st.alerted)) alerted[k] = v;
          } else if (Array.isArray(st.alerted)) {
            for (const k of st.alerted) alerted[String(k)] = true;
          }
          const delivered = {};
          if (st.delivered && typeof st.delivered === "object" && !Array.isArray(st.delivered)) {
            for (const [k, v] of Object.entries(st.delivered)) {
              const ids = v && typeof v === "object" && Array.isArray(v.ids) ? v.ids.map(String) : [];
              delivered[k] = { t: v && typeof v === "object" && v.t !== undefined ? v.t : null, idsCount: ids.length, ids };
            }
          }
          let pending = null;
          if (st.pending && typeof st.pending === "object" && !Array.isArray(st.pending)) {
            const pv = st.pending;
            pending = {
              mode: pv.mode === "retry" ? "retry" : "chunk",
              variants: pendingVariantIdsFor({ pending: pv }),
              attempts: Number.isFinite(Number(pv.attempts)) ? Number(pv.attempts) : 0,
              cursor: typeof pv.cursor === "string" ? pv.cursor : null,
              retryIdsCount: Array.isArray(pv.retryIds) ? pv.retryIds.length : 0,
              failedIdsCount: Array.isArray(pv.failedIds) ? pv.failedIds.length : 0
            };
          }
          const alertHistory = Array.isArray(st.alertHistory) ? st.alertHistory.slice(-10).map(function (e) {
            if (!e || typeof e !== "object") return null;
            return {
              time: e.time,
              itemIds: Array.isArray(e.itemIds) ? e.itemIds.map(String) : [],
              sent: e.sent, failed: e.failed, skipped: e.skipped, dead: e.dead
            };
          }).filter(Boolean) : [];
          return json({
            ok: true,
            watch,
            found: !!parsed,
            lastOk: st.lastOk !== undefined ? st.lastOk : null,
            alerted,
            delivered,
            deliveredVariants: Object.keys(delivered).length,
            pending,
            alertHistory,
            recentEvents: Array.isArray(st.events) ? st.events.slice(-10) : []
          });
        }
        if (method === "GET" && path === "/admin/fast") {
          const { config } = await loadConfig(env);
          const watches = [];
          for (const id of config.fast.watches) {
            const known = Object.prototype.hasOwnProperty.call(FAST_REGISTRY, id);
            let state = null;
            if (known) {
              const raw = await env.SUBS.get(`fast:${id}`);
              if (raw) {
                try {
                  const parsed = JSON.parse(raw);
                  if (parsed && typeof parsed === "object") {
                    state = {
                      rev: parsed.rev,
                      availCount: Array.isArray(parsed.avail) ? parsed.avail.length : 0,
                      lastOk: parsed.lastOk,
                      pause: parsed.pause,
                      robots: parsed.robots,
                      disabled: parsed.disabled,
                      recentEvents: Array.isArray(parsed.events) ? parsed.events.slice(-10) : []
                    };
                  }
                } catch {
                  state = null;
                }
              }
            }
            watches.push({ id, known, state });
          }
          let signEnabled = false;
          try {
            signEnabled = (await loadSigner(env.WEB_BOT_AUTH_PRIVATE_KEY)) !== null;
          } catch {
            signEnabled = false;
          }
          return json({
            ok: true,
            config: { enabled: config.fast.enabled, watches: config.fast.watches },
            sign: { enabled: signEnabled },
            watches
          });
        }
        if (path === "/admin/private-sources") {
          if (method === "GET") return json({ ok: true, sources: await adminStatus(env) });
          if (method === "PUT" || method === "POST") {
            const text = await request.text();
            if (text.length > 50000) return json({ error: "body too large" }, 413);
            let body;
            try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400); }
            const v = validateSources(body);
            if (v.error) return json({ error: v.error }, 400);
            await env.SUBS.put(PSRC_LIST_KEY, JSON.stringify({ v: 1, sources: v.sources }));
            return json({ ok: true, sources: v.sources.length });
          }
        }
        if (method === "POST" && path === "/admin/private-sources/resume") {
          let body;
          try { body = JSON.parse(await request.text()); } catch { return json({ error: "invalid json" }, 400); }
          const slug = body && typeof body.slug === "string" ? body.slug : "";
          if (!(await loadSources(env)).some((s) => s.slug === slug)) return json({ error: "unknown source" }, 404);
          await resumeSource(env, slug);
          return json({ ok: true, slug });
        }
        if (method === "POST" && path === "/admin/fast/resume") {
          const text = await request.text();
          if (text.length > MAX_BODY_CHARS) return json({ error: "body too large" }, 413);
          let body;
          try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400); }
          if (!body || typeof body !== "object" || Array.isArray(body)) {
            return json({ error: "invalid id" }, 400);
          }
          const id = body.id;
          if (typeof id !== "string" || !/^[a-z0-9-]{1,40}$/.test(id)) {
            return json({ error: "invalid id" }, 400);
          }
          if (!Object.prototype.hasOwnProperty.call(FAST_REGISTRY, id)) {
            return json({ error: "unknown watch" }, 404);
          }
          const raw = await env.SUBS.get(`fast:${id}`);
          let state = null;
          if (raw) {
            try { state = JSON.parse(raw); } catch { state = null; }
          }
          if (!state || typeof state !== "object") {
            state = {
              rev: 0,
              avail: [],
              lastOk: 0,
              lastHeartbeat: 0,
              pause: { until: 0, n: 0 },
              robots: { checked: 0, ok: true },
              disabled: false,
              alerted: {},
              events: []
            };
          }
          state.disabled = false;
          state.pause = { until: 0, n: 0 };
          if (!state.robots || typeof state.robots !== "object") {
            state.robots = { checked: 0, ok: true };
          }
          state.robots.checked = 0;
          const events = Array.isArray(state.events) ? state.events.slice(-10) : [];
          events.push({ t: nowSec(), kind: "resume" });
          state.events = events.slice(-10);
          await env.SUBS.put(`fast:${id}`, JSON.stringify(state));
          return json({ ok: true, id });
        }
        return json({ error: "not found" }, 404);
      }

      return json({ error: "not found" }, 404, cors);
    } catch (e) {
      // Never leak secrets in error messages
      return json({ error: "internal error" }, 500, cors);
    }
  },

  async scheduled(event, env, ctx) {
    let signer = null;
    try {
      signer = await loadSigner(env.WEB_BOT_AUTH_PRIVATE_KEY);
    } catch {
      signer = null;
    }
    // When FAST_SOURCE is "remote", the VM checker fetches feeds and reports via /fast/ingest;
    // the Worker never fetches maker sites itself.
    if (env.FAST_SOURCE === "remote") return;
    ctx.waitUntil(fastTick(env, nowSec(), { fetch, signer }));
  }
};
