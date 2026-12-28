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
const FORMATS = ["item-grid", "shopify", "json-search", "json-api-search"];
// Formats that poll one search per maker-map term and merge results across batches.
const isSearchFormat = (f) => f === "json-search" || f === "json-api-search";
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
    const row = { slug, name, url: url.href, feed: feed.href, format, tiers, interval, enabled: s.enabled !== false };
    const extra = optionalFields(s, format);
    if (extra.error) return { error: extra.error + " for " + slug };
    out.push({ ...row, ...extra.fields });
  }
  return { sources: out };
}

// Optional generic fields. Search sources (format "json-search") poll a search URL template
// once per maker-map term; JSON API search sources (format "json-api-search") POST a JSON body
// template to an API endpoint once per term instead. matchMakers keeps only listings whose title names an on-map maker.
const MAP_BASE = "https://machinedpens.github.io";
const DEFAULT_ITEMS_PATH = "props.initialState.searchState.search.result.items";

function httpsTemplate(v, token) {
  if (typeof v !== "string" || !v.includes(token) || v.length > 400) return null;
  try { const u = new URL(v.replace(token, "x")); return u.protocol === "https:" ? v : null; } catch { return null; }
}
function strList(v, max, len) {
  if (!Array.isArray(v)) return null;
  const out = [...new Set(v.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim().slice(0, len)))];
  return out.length ? out.slice(0, max) : null;
}
function dotPath(v) {
  return typeof v === "string" && /^[A-Za-z0-9_.-]{1,160}$/.test(v) ? v : null;
}
function clampInt(v, lo, hi, dflt) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
}

// Plain JSON value (objects, arrays, strings, numbers, booleans, null) within size limits.
function jsonValue(v, depth = 0) {
  if (depth > 8) return false;
  if (v === null || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (typeof v === "string") return v.length <= 400;
  if (Array.isArray(v)) return v.length <= 50 && v.every((x) => jsonValue(x, depth + 1));
  if (typeof v === "object") { const ks = Object.keys(v); return ks.length <= 80 && ks.every((k) => k.length <= 80 && jsonValue(v[k], depth + 1)); }
  return false;
}
function hasToken(v, token) {
  if (typeof v === "string") return v.includes(token);
  if (Array.isArray(v)) return v.some((x) => hasToken(x, token));
  if (v && typeof v === "object") return Object.values(v).some((x) => hasToken(x, token));
  return false;
}
const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,60}$/;
const BLOCKED_HEADERS = new Set(["host", "content-length", "connection", "cookie", "authorization", "dpop", "transfer-encoding"]);
function headerMap(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out = {};
  for (const [k, val] of Object.entries(v).slice(0, 20)) {
    if (!HEADER_NAME_RE.test(k) || BLOCKED_HEADERS.has(k.toLowerCase())) continue;
    if (typeof val !== "string" || val.length > 300 || /[\r\n]/.test(val)) continue;
    out[k] = val;
  }
  return Object.keys(out).length ? out : null;
}

function optionalFields(s, format) {
  const f = {};
  if (s.matchMakers === true) f.matchMakers = true;
  if (s.anywhere === false) f.anywhere = false;
  if (!isSearchFormat(format)) return { fields: f };
  if (format === "json-api-search") {
    let api = null;
    try { const u = new URL(String(s.apiUrl || "")); if (u.protocol === "https:" && u.href.length <= 400) api = u.href; } catch {}
    if (!api) return { error: "json-api-search needs an https apiUrl" };
    const bt = s.bodyTemplate;
    if (!bt || typeof bt !== "object" || Array.isArray(bt) || !jsonValue(bt) || JSON.stringify(bt).length > 8000) return { error: "json-api-search needs a plain JSON object bodyTemplate" };
    if (!hasToken(bt, "{query}")) return { error: "json-api-search bodyTemplate must contain {query}" };
    f.apiUrl = api;
    f.bodyTemplate = bt;
    const h = headerMap(s.headers);
    if (h) f.headers = h;
    if (s.dpop === true) f.dpop = true;
  } else {
    const qt = httpsTemplate(s.queryTemplate || s.feed, "{query}");
    if (!qt) return { error: "json-search needs an https queryTemplate containing {query}" };
    f.queryTemplate = qt;
  }
  const q = strList(s.queries, 150, 60);
  if (q) f.queries = q;
  f.batch = clampInt(s.batch, 1, 20, 5);
  f.delayMs = clampInt(s.delayMs, 1000, 15000, 3000);
  f.itemsPath = dotPath(s.itemsPath) || (format === "json-api-search" ? "items" : DEFAULT_ITEMS_PATH);
  if (s.fields && typeof s.fields === "object") {
    const fields = {};
    for (const k of ["id", "title", "price", "image", "status", "url"]) { const d = dotPath(s.fields[k]); if (d) fields[k] = d; }
    if (Object.keys(fields).length) f.fields = fields;
  }
  if (s.idFrom && typeof s.idFrom === "object" && dotPath(s.idFrom.field) && typeof s.idFrom.pattern === "string" && s.idFrom.pattern.length <= 120) {
    try { new RegExp(s.idFrom.pattern); f.idFrom = { field: s.idFrom.field, pattern: s.idFrom.pattern }; } catch {}
  }
  const sold = strList(s.soldValues, 20, 40);
  if (sold) f.soldValues = sold;
  const avail = strList(s.availableValues, 20, 40);
  if (avail) f.availableValues = avail;
  const iu = httpsTemplate(s.itemUrlTemplate, "{id}");
  if (iu) f.itemUrlTemplate = iu;
  if (typeof s.currency === "string" && s.currency.length <= 4) f.currency = s.currency;
  // Optional result filters (generic; the checker applies category/404 rules, the Worker also applies excludeWords).
  const cats = Array.isArray(s.allowCategoryIds) ? [...new Set(s.allowCategoryIds.map((x) => String(x).trim()).filter((x) => /^[A-Za-z0-9_-]{1,40}$/.test(x)))].slice(0, 50) : [];
  if (cats.length) f.allowCategoryIds = cats;
  const cid = dotPath(s.categoryIdPath);
  if (cid) f.categoryIdPath = cid;
  const cpath = dotPath(s.categoryPathPath);
  if (cpath) f.categoryPathPath = cpath;
  const ex = strList(s.excludeWords, 100, 60);
  if (ex) f.excludeWords = ex;
  if (s.dropNotFoundItems === true) f.dropNotFoundItems = true;
  f.retainSec = clampInt(s.retainSec, 3600, 14 * 86400, 3 * 86400);
  f.maxItems = clampInt(s.maxItems, 1, 400, MAX_ITEMS);
  return { fields: f };
}

// Maker map (public makers.json + alias list), cached for 6 hours per isolate.
let mapCache = { at: 0, data: null };
function normTitle(x) {
  if (!x) return "";
  return String(x).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
}
async function loadMakerMap(now) {
  if (mapCache.data && now - mapCache.at < 6 * 3600) return mapCache.data;
  try {
    const [mr, ar] = await Promise.all([
      fetch(MAP_BASE + "/makers.json", { signal: AbortSignal.timeout(10000) }),
      fetch(MAP_BASE + "/data/retailer-brand-aliases.json", { signal: AbortSignal.timeout(10000) }),
    ]);
    if (!mr.ok) throw new Error("makers " + mr.status);
    const makers = await mr.json();
    const aliasData = ar.ok ? await ar.json() : {};
    const list = Array.isArray(makers && makers.makers) ? makers.makers : [];
    const slugs = new Set(list.map((m) => m && m.slug).filter(Boolean));
    if (!slugs.size) throw new Error("empty maker map");
    const keys = new Set();
    const terms = [];
    for (const m of list) {
      if (!m || !m.slug) continue;
      if (m.name) terms.push(String(m.name));
      const a = normTitle(m.name); if (a) keys.add(a);
      const b = normTitle(m.slug); if (b) keys.add(b);
    }
    const al = (aliasData && aliasData.aliases) || {};
    const off = [];
    for (const [k, v] of Object.entries(al)) {
      if (k.startsWith("_")) continue;
      const nk = normTitle(k);
      if (!nk) continue;
      if (typeof v === "string" && slugs.has(v)) keys.add(nk);
      else if (!v) off.push(nk);
    }
    mapCache = { at: now, data: { keys: [...keys], off, terms } };
    return mapCache.data;
  } catch {
    return mapCache.data;
  }
}

// Same rule as maker-filter.js matchAnywhere: whole-word match anywhere in the title.
export function titleNamesMaker(title, map) {
  const t0 = normTitle(title);
  if (!t0 || !map) return false;
  const t = " " + t0 + " ";
  let best = null;
  for (const key of map.keys) {
    if (!key || key.replace(/ /g, "").length < 3) continue;
    let hit = t.includes(" " + key + " ");
    if (!hit && key.includes(" ") && key.replace(/ /g, "").length >= 8) {
      const re = new RegExp("(^|[^a-z0-9])" + key.split(" ").map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(" ?") + "($|[^a-z0-9])");
      hit = re.test(t0);
    }
    if (hit && (!best || key.length > best.length)) best = key;
  }
  if (!best) return false;
  for (const k of map.off) {
    if ((t0 === k || t0.startsWith(k + " ")) && !t.startsWith(" " + best + " ") && k.length >= best.length) return false;
  }
  return true;
}

function searchPaths(src) {
  const paths = [];
  try {
    const u = src.format === "json-api-search" ? new URL(String(src.apiUrl || "")) : new URL(String(src.queryTemplate || "").replace("{query}", "x"));
    paths.push(u.pathname + u.search);
  } catch {}
  return paths.length ? paths : [src.feed];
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

// Unchanged polls skip KV writes. Admin/UI still see a recent lastCheck/lastOk
// from this heartbeat, matching the public fast-watch hourly persist.
export const STATE_HEARTBEAT_SEC = 3600;
const ERROR_WRITE_SEC = 600;

function defaultState() {
  return { lastCheck: 0, lastOk: 0, lastHeartbeat: 0, lastStatus: null, refusals: 0, pauseUntil: 0, disabled: false, robots: { checked: 0, ok: true }, items: [], known: {}, recent: [], baseline: false, alerted: {}, events: [] };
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

function cloneState(st) {
  return JSON.parse(JSON.stringify(st));
}

function itemsCoreJson(items) {
  return JSON.stringify((Array.isArray(items) ? items : []).map((it) => {
    if (!it || typeof it !== "object") return it;
    const { lastSeen, ...rest } = it;
    return rest;
  }));
}

function heartbeatDue(st, now) {
  const last = Number(st.lastHeartbeat) || Number(st.lastOk) || Number(st.lastCheck) || 0;
  return !last || now - last >= STATE_HEARTBEAT_SEC;
}

function lastEventAt(st, kind) {
  const events = Array.isArray(st.events) ? st.events : [];
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i] && events[i].kind === kind) return Number(events[i].t) || 0;
  }
  return null;
}

function recentTailChanged(prev, st) {
  const a = Array.isArray(prev.recent) ? prev.recent : [];
  const b = Array.isArray(st.recent) ? st.recent : [];
  if (b.length > a.length) return true;
  if (!b.length) return false;
  if (!a.length) return true;
  return JSON.stringify(a[a.length - 1]) !== JSON.stringify(b[b.length - 1]);
}

function materialStateChanged(prev, st) {
  if (!!prev.disabled !== !!st.disabled) return true;
  if ((prev.refusals || 0) !== (st.refusals || 0)) return true;
  if ((prev.pauseUntil || 0) !== (st.pauseUntil || 0)) return true;
  if (!!prev.baseline !== !!st.baseline) return true;
  if (JSON.stringify(prev.robots || null) !== JSON.stringify(st.robots || null)) return true;
  if (itemsCoreJson(prev.items) !== itemsCoreJson(st.items)) return true;
  if (JSON.stringify(prev.known || {}) !== JSON.stringify(st.known || {})) return true;
  if (recentTailChanged(prev, st)) return true;
  if (JSON.stringify(prev.pending || null) !== JSON.stringify(st.pending || null)) return true;
  if (JSON.stringify(prev.alerted || {}) !== JSON.stringify(st.alerted || {})) return true;
  if (JSON.stringify(prev.delivered || {}) !== JSON.stringify(st.delivered || {})) return true;
  return false;
}

async function persistIfNeeded(env, slug, st, prev, now, { force = false } = {}) {
  if (!(force || materialStateChanged(prev, st) || heartbeatDue(prev, now))) return false;
  st.lastHeartbeat = now;
  await writeState(env, slug, st);
  return true;
}

// Which sources the VM should fetch now.
// lastCheck is persisted on material changes and on the hourly heartbeat, not on
// every unchanged poll. The checker also keeps per-source poll times locally so a
// stale KV lastCheck cannot make a source due on the next 1-minute tick.
export async function dueSources(env, now) {
  const out = [];
  for (const s of await loadSources(env)) {
    if (!s.enabled) continue;
    const st = await readState(env, s.slug);
    if (st.disabled || now < st.pauseUntil || now - st.lastCheck < s.interval - 15) continue;
    const row = { slug: s.slug, feed: s.feed, format: s.format, interval: s.interval, robotsUrl: new URL("/robots.txt", s.format === "json-api-search" && s.apiUrl ? s.apiUrl : s.feed).href, robots: now - st.robots.checked >= 86400 };
    if (isSearchFormat(s.format)) {
      let queries = Array.isArray(s.queries) ? s.queries : null;
      if (!queries) { const map = await loadMakerMap(now); queries = map ? map.terms : []; }
      Object.assign(row, {
        queries, cursor: Number.isInteger(st.cursor) ? st.cursor : 0,
        batch: s.batch, delayMs: s.delayMs, itemsPath: s.itemsPath, fields: s.fields || null, idFrom: s.idFrom || null,
        soldValues: s.soldValues || null, availableValues: s.availableValues || null, itemUrlTemplate: s.itemUrlTemplate || null, currency: s.currency || "",
        allowCategoryIds: s.allowCategoryIds || null, categoryIdPath: s.categoryIdPath || null, categoryPathPath: s.categoryPathPath || null,
        excludeWords: s.excludeWords || null, dropNotFoundItems: s.dropNotFoundItems === true,
      });
      if (s.format === "json-api-search") Object.assign(row, { apiUrl: s.apiUrl, bodyTemplate: s.bodyTemplate, headers: s.headers || null, dpop: s.dpop === true });
      else row.queryTemplate = s.queryTemplate;
    }
    out.push(row);
  }
  return out;
}

function cleanItems(items, limit = MAX_ITEMS) {
  const out = [];
  const seen = new Set();
  for (const it of Array.isArray(items) ? items.slice(0, limit) : []) {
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
  const prev = cloneState(st);
  st.lastCheck = now;
  let robotsUpdated = false;
  if (typeof body.robots === "string") {
    const parsed = parseRobots(body.robots, FAST_USER_AGENT);
    st.robots = { checked: now, ok: isSearchFormat(src.format) ? searchPaths(src).every((p) => robotsAllows(parsed, p)) : robotsAllows(parsed, src.feed) };
    robotsUpdated = true;
    if (!st.robots.ok) {
      st.disabled = true;
      st.events.push({ t: now, kind: "robots_disallow" });
      await persistIfNeeded(env, src.slug, st, prev, now, { force: true });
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
    await persistIfNeeded(env, src.slug, st, prev, now, { force: true });
    return { status: "refused", refusals: st.refusals, disabled: st.disabled, pauseUntil: st.pauseUntil };
  }
  if (status !== 200) {
    st.events.push({ t: now, kind: "error", status });
    const lastErr = lastEventAt(prev, "error");
    const force = robotsUpdated || lastErr === null || now - lastErr >= ERROR_WRITE_SEC || (prev.lastStatus !== status);
    await persistIfNeeded(env, src.slug, st, prev, now, { force });
    return { status: "error", code: status };
  }
  st.refusals = 0;
  st.lastOk = now;
  const search = isSearchFormat(src.format);
  let items = cleanItems(body.items, search ? 400 : MAX_ITEMS);
  if (src.matchMakers) {
    const map = await loadMakerMap(now);
    if (!map) {
      st.events.push({ t: now, kind: "maker_map_unavailable" });
      await persistIfNeeded(env, src.slug, st, prev, now, { force: true });
      return { status: "maker_map_unavailable" };
    }
    items = items.filter((it) => titleNamesMaker(it.title, map));
  }
  if (Array.isArray(src.excludeWords) && src.excludeWords.length) {
    const words = src.excludeWords.map((w) => String(w).normalize("NFKC").toLowerCase().trim()).filter(Boolean);
    items = items.filter((it) => { const t = String(it.title || "").normalize("NFKC").toLowerCase(); return !words.some((w) => t.includes(w)); });
  }
  if (search) {
    // Search pages cover only a batch of maker terms, so merge into the stored list.
    // lastSeen-only updates are not persisted on every poll. Expiry adds two heartbeat
    // intervals of slack so a still-listed item is not dropped just because lastSeen writes were skipped.
    const retain = (src.retainSec || 3 * 86400) + 2 * STATE_HEARTBEAT_SEC;
    const byId = new Map();
    for (const it of Array.isArray(st.items) ? st.items : []) if (it && it.id) byId.set(it.id, it);
    for (const it of items) byId.set(it.id, { ...it, lastSeen: now });
    const merged = [...byId.values()].filter((it) => !it.lastSeen || now - it.lastSeen < retain);
    merged.sort((a, b) => (Number(b.available) - Number(a.available)) || ((b.lastSeen || 0) - (a.lastSeen || 0)));
    st.items = merged.slice(0, src.maxItems || MAX_ITEMS);
    if (Number.isInteger(body.cursorNext) && body.cursorNext >= 0) st.cursor = body.cursorNext;
  } else {
    st.items = items;
  }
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
  if (search) {
    if (body.sweepDone === true && !st.baseline) st.baseline = true;
  } else {
    st.baseline = true;
  }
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
  const pendingNow = st.pending && Array.isArray(st.pending.variants) && st.pending.variants.length > 0;
  await persistIfNeeded(env, src.slug, st, prev, now, { force: robotsUpdated || restocks.length > 0 || hasPending || pendingNow || wasBaseline });
  return { status: "ok", items: items.length, available: items.filter((i) => i.available).length, baseline: wasBaseline, restocks: restocks.length, sent: alert ? alert.sent : 0 };
}

// Rows for the browser, only for a tier that the source allows.
export async function rowsForTier(env, tier) {
  const out = [];
  for (const s of sourcesForTier(await loadSources(env), tier)) {
    const st = await readState(env, s.slug);
    const now = Math.floor(Date.now() / 1000);
    const recent = (Array.isArray(st.recent) ? st.recent : []).filter((e) => e && now - e.t < RECENT_SEC);
    const row = { slug: s.slug, name: s.name, url: s.url, kind: "retailer", checkedAt: st.lastOk || null, items: (st.items || []).map(({ lastSeen, ...it }) => it), recent };
    if ((s.matchMakers || s.anywhere === true) && s.anywhere !== false) row.matchMakers = true;
    out.push(row);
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
