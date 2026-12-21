// Key-scoped private sources.
// The list of sources lives only in KV ("psrc:list"), never in this repo. Each
// source names the tiers whose key unlocks it. The fast checker VM asks which
// sources are due (/fast/private/due), fetches them politely, and reports items
// to /fast/private/ingest. This module stores the latest rows, diffs stock,
// and sends alerts only to subscribers whose tier may see the source.
import { parseRobots, robotsAllows, backoffSeconds, sendFastAlert, FAST_USER_AGENT } from "./fast.js";
import { TIER_NAMES } from "./tiers.js";

export const PSRC_LIST_KEY = "psrc:list";
const SLUG_RE = /^[a-z0-9-]{1,60}$/;
const FORMATS = ["item-grid", "shopify"];
const MIN_INTERVAL = 120;
const MAX_REFUSALS = 3;
const MAX_ITEMS = 200;
const MAX_KNOWN = 2000;
const RECENT_SEC = 3 * 86400;
const MAX_RECENT = 150;

export function validateSources(input) {
  const arr = Array.isArray(input) ? input : input && Array.isArray(input.sources) ? input.sources : null;
  if (!arr) return { error: "sources must be an array" };
  if (arr.length > 20) return { error: "too many sources" };
  const out = [];
  const seen = new Set();
  for (const s of arr) {
    if (!s || typeof s !== "object") return { error: "invalid source" };
    const slug = String(s.slug || "");
    if (!SLUG_RE.test(slug) || seen.has(slug)) return { error: "invalid or duplicate slug" };
    seen.add(slug);
    let url, feed;
    try { url = new URL(String(s.url)); feed = new URL(String(s.feed || s.url)); } catch { return { error: "invalid url for " + slug }; }
    if (url.protocol !== "https:" || feed.protocol !== "https:") return { error: "https only" };
    const format = String(s.format || "");
    if (!FORMATS.includes(format)) return { error: "format must be one of " + FORMATS.join(", ") };
    const tiers = Array.isArray(s.tiers) ? [...new Set(s.tiers.map(String))] : [];
    if (tiers.length === 0 || tiers.some((t) => !TIER_NAMES.includes(t))) return { error: "tiers must be from " + TIER_NAMES.join(", ") };
    const interval = Math.max(MIN_INTERVAL, Math.floor(Number(s.interval) || 300));
    const name = String(s.name || slug).slice(0, 80);
    out.push({ slug, name, url: url.href, feed: feed.href, format, tiers, interval, enabled: s.enabled !== false });
  }
  return { sources: out };
}

export async function loadSources(env) {
  try {
    const raw = await env.SUBS.get(PSRC_LIST_KEY);
    if (!raw) return [];
    const v = validateSources(JSON.parse(raw));
    return v.error ? [] : v.sources;
  } catch {
    return [];
  }
}

export function sourcesForTier(sources, tier) {
  return sources.filter((s) => s.enabled && tier && s.tiers.includes(tier));
}

function stateKey(slug) { return "psrc:state:" + slug; }

function defaultState() {
  return { lastCheck: 0, lastOk: 0, lastStatus: null, refusals: 0, pauseUntil: 0, disabled: false, robots: { checked: 0, ok: true }, items: [], known: {}, recent: [], baseline: false, alerted: {}, events: [] };
}

export async function readState(env, slug) {
  try {
    const raw = await env.SUBS.get(stateKey(slug));
    if (!raw) return defaultState();
    return { ...defaultState(), ...JSON.parse(raw) };
  } catch {
    return defaultState();
  }
}

async function writeState(env, slug, st) {
  st.events = (Array.isArray(st.events) ? st.events : []).slice(-10);
  await env.SUBS.put(stateKey(slug), JSON.stringify(st));
}

// Which sources the VM should fetch now.
export async function dueSources(env, now) {
  const out = [];
  for (const s of await loadSources(env)) {
    if (!s.enabled) continue;
    const st = await readState(env, s.slug);
    if (st.disabled || now < st.pauseUntil || now - st.lastCheck < s.interval - 15) continue;
    out.push({ slug: s.slug, feed: s.feed, format: s.format, robotsUrl: new URL("/robots.txt", s.feed).href, robots: now - st.robots.checked >= 86400 });
  }
  return out;
}

function cleanItems(items) {
  const out = [];
  const seen = new Set();
  for (const it of Array.isArray(items) ? items.slice(0, MAX_ITEMS) : []) {
    if (!it || typeof it !== "object") continue;
    const id = String(it.id || "").slice(0, 80);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    let url = "";
    try { const u = new URL(String(it.url || "")); if (u.protocol === "https:") url = u.href; } catch {}
    let image = "";
    try { const u = new URL(String(it.image || "")); if (u.protocol === "https:") image = u.href; } catch {}
    out.push({ id, title: String(it.title || "").slice(0, 200), price: String(it.price || "").slice(0, 60), url, image, available: it.available === true });
  }
  return out;
}

// Report from the VM: {slug, status, retryAfter, cfMitigated, items, robots}
export async function ingestPrivate(env, body, now, deps = {}) {
  const sources = await loadSources(env);
  const src = sources.find((s) => s.slug === body.slug);
  if (!src) return { error: "unknown source" };
  const st = await readState(env, src.slug);
  st.lastCheck = now;
  if (typeof body.robots === "string") {
    const parsed = parseRobots(body.robots, FAST_USER_AGENT);
    st.robots = { checked: now, ok: robotsAllows(parsed, src.feed) };
    if (!st.robots.ok) {
      st.disabled = true;
      st.events.push({ t: now, kind: "robots_disallow" });
      await writeState(env, src.slug, st);
      return { status: "robots_disallow", disabled: true };
    }
  }
  const status = Number(body.status) || 0;
  st.lastStatus = status;
  const refused = status === 401 || status === 403 || status === 429 || body.cfMitigated === true || (status === 200 && !Array.isArray(body.items));
  if (refused) {
    st.refusals = (st.refusals || 0) + 1;
    const ra = Number(body.retryAfter);
    st.pauseUntil = now + Math.max(Number.isFinite(ra) ? ra : 0, backoffSeconds(st.refusals));
    st.events.push({ t: now, kind: "refused", status });
    if (st.refusals >= MAX_REFUSALS) st.disabled = true;
    await writeState(env, src.slug, st);
    return { status: "refused", refusals: st.refusals, disabled: st.disabled, pauseUntil: st.pauseUntil };
  }
  if (status !== 200) {
    st.events.push({ t: now, kind: "error", status });
    await writeState(env, src.slug, st);
    return { status: "error", code: status };
  }
  st.refusals = 0;
  st.lastOk = now;
  const items = cleanItems(body.items);
  st.items = items;
  // known: id -> 1 (available) / 0 (sold out). Items that drop off the list keep their last state.
  const known = st.known && typeof st.known === "object" ? st.known : {};
  const restocks = [];
  // recent: stock changes for the restricted "Just landed" / "Just sold out" views (kept 3 days).
  const recent = (Array.isArray(st.recent) ? st.recent : []).filter((e) => e && now - e.t < RECENT_SEC);
  for (const it of items) {
    const prev = known[it.id];
    if (st.baseline && it.available && prev !== 1) {
      restocks.push({ id: src.slug + ":" + it.id, name: it.title || "New item", url: it.url || src.url, tag: "private-alert", payloadTitle: src.name });
      recent.push({ type: prev === 0 ? "restock" : "new", t: now, id: it.id, title: it.title, price: it.price, url: it.url, image: it.image });
    } else if (st.baseline && !it.available && prev === 1) {
      recent.push({ type: "sold_out", t: now, id: it.id, title: it.title, price: it.price, url: it.url, image: it.image });
    }
    known[it.id] = it.available ? 1 : 0;
  }
  st.recent = recent.slice(-MAX_RECENT);
  const keys = Object.keys(known);
  if (keys.length > MAX_KNOWN) for (const k of keys.slice(0, keys.length - MAX_KNOWN)) delete known[k];
  st.known = known;
  const wasBaseline = !st.baseline;
  st.baseline = true;
  let alert = null;
  const hasPending = st.pending && Array.isArray(st.pending.variants) && st.pending.variants.length > 0;
  if (restocks.length > 0 || hasPending) {
    const allowed = new Set(src.tiers);
    const watch = { maker: src.slug, origin: src.url, pageUrlBase: src.url };
    if (hasPending) {
      alert = await sendFastAlert(env, watch, st.pending.variants, now, st, { ...deps, allowRecord: (rec) => allowed.has(rec.tier || "public") });
      if (restocks.length > 0 && st.pending && Array.isArray(st.pending.variants)) {
        const existingIds = new Set(st.pending.variants.map((v) => String(v && v.id ? v.id : v)));
        for (const v of restocks) {
          const vid = String(v && v.id ? v.id : v);
          if (!existingIds.has(vid)) {
            st.pending.variants.push(v);
            existingIds.add(vid);
          }
        }
      }
    } else {
      alert = await sendFastAlert(env, watch, restocks, now, st, { ...deps, allowRecord: (rec) => allowed.has(rec.tier || "public") });
    }
    st.events.push({ t: now, kind: "alert", n: restocks.length, sent: alert ? alert.sent : 0 });
  }
  await writeState(env, src.slug, st);
  return { status: "ok", items: items.length, available: items.filter((i) => i.available).length, baseline: wasBaseline, restocks: restocks.length, sent: alert ? alert.sent : 0 };
}

// Rows for the browser, only for a tier that the source allows.
export async function rowsForTier(env, tier) {
  const out = [];
  for (const s of sourcesForTier(await loadSources(env), tier)) {
    const st = await readState(env, s.slug);
    const now = Math.floor(Date.now() / 1000);
    const recent = (Array.isArray(st.recent) ? st.recent : []).filter((e) => e && now - e.t < RECENT_SEC);
    out.push({ slug: s.slug, name: s.name, url: s.url, kind: "retailer", checkedAt: st.lastOk || null, items: st.items || [], recent });
  }
  return out;
}

export async function adminStatus(env) {
  const out = [];
  for (const s of await loadSources(env)) {
    const st = await readState(env, s.slug);
    out.push({ ...s, state: { lastCheck: st.lastCheck, lastOk: st.lastOk, lastStatus: st.lastStatus, refusals: st.refusals, pauseUntil: st.pauseUntil, disabled: st.disabled, robots: st.robots, items: (st.items || []).length, available: (st.items || []).filter((i) => i.available).length, events: st.events } });
  }
  return out;
}

export async function resumeSource(env, slug) {
  const st = await readState(env, slug);
  st.disabled = false; st.refusals = 0; st.pauseUntil = 0; st.robots = { checked: 0, ok: true };
  st.events.push({ t: Math.floor(Date.now() / 1000), kind: "resume" });
  await writeState(env, slug, st);
}
