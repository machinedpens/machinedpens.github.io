import { DEFAULT_CONFIG, validateConfig, isLive } from "./tiers.js";
import { signRequest } from "./wba.mjs";
import { ruleForRecord } from "./keywords.js";
import { filterFastVariantsForRule } from "./kwfilter.js";

export const FAST_USER_AGENT = "MachinedPensStockWatch/1.0 (+https://machinedpens.github.io/stock-watch/; stock-availability notifier)";

export const FAST_REGISTRY = {
  autmog: {
    maker: "autmog",
    feed: "https://www.autmog.com/collections/currently-available/products.json?limit=250",
    origin: "https://www.autmog.com",
    pageUrlBase: "https://www.autmog.com",
    exclude: ["pen tray", "pen clips"],
  },
};

export function parseFeed(text) {
  if (typeof text !== "string" || text.trim() === "") return null;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  if (!Array.isArray(data.products)) return null;
  const products = [];
  for (const p of data.products) {
    if (!p || typeof p !== "object" || Array.isArray(p)) return null;
    if (p.id === null || p.id === undefined || p.id === "") return null;
    if (!Array.isArray(p.variants)) return null;
    const variants = [];
    for (const v of p.variants) {
      if (!v || typeof v !== "object" || Array.isArray(v)) return null;
      if (v.id === null || v.id === undefined || v.id === "") return null;
      variants.push({
        id: v.id,
        title: typeof v.title === "string" ? v.title : "",
        available: v.available === true,
      });
    }
    products.push({
      id: p.id,
      handle: typeof p.handle === "string" ? p.handle : "",
      title: typeof p.title === "string" ? p.title : "",
      variants,
    });
  }
  return { products };
}

export function availableSet(products, exclude) {
  const ex = (Array.isArray(exclude) ? exclude : [])
    .map((s) => String(s).toLowerCase())
    .filter(Boolean);
  const out = [];
  const seen = new Set();
  if (!Array.isArray(products)) return out;
  for (const p of products) {
    if (!p || typeof p !== "object") continue;
    const title = String(p.title || "").toLowerCase();
    if (ex.some((x) => title.includes(x))) continue;
    const variants = Array.isArray(p.variants) ? p.variants : [];
    for (const v of variants) {
      if (!v || v.available !== true) continue;
      if (v.id === null || v.id === undefined || v.id === "") continue;
      const id = String(v.id);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  out.sort();
  return out;
}

export function diffRestocks(prevAvail, nowAvail) {
  const prev = new Set((Array.isArray(prevAvail) ? prevAvail : []).map((x) => String(x)));
  const out = [];
  const seen = new Set();
  for (const x of Array.isArray(nowAvail) ? nowAvail : []) {
    const id = String(x);
    if (prev.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function parseRobots(text, uaToken) {
  const groups = [];
  let current = null;
  let currentHasRules = false;
  const ensureGroup = () => {
    if (!current) {
      current = { agents: [], disallow: [], allow: [], crawlDelay: null };
      groups.push(current);
      currentHasRules = false;
    }
    return current;
  };
  const lines = typeof text === "string" ? text.split(/\r?\n/) : [];
  for (const rawLine of lines) {
    const line = rawLine.split("#")[0].trim();
    if (!line) continue;
    const m = /^([^:]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    const field = m[1].trim().toLowerCase();
    const value = m[2].trim();
    if (field === "user-agent") {
      if (!current || currentHasRules) {
        current = { agents: [], disallow: [], allow: [], crawlDelay: null };
        groups.push(current);
        currentHasRules = false;
      }
      if (value) current.agents.push(value.toLowerCase());
    } else if (field === "disallow" || field === "allow" || field === "crawl-delay") {
      ensureGroup();
      currentHasRules = true;
      if (field === "disallow") {
        if (value) current.disallow.push(value);
      } else if (field === "allow") {
        if (value) current.allow.push(value);
      } else {
        const n = Number(value);
        if (Number.isFinite(n) && current.crawlDelay === null) current.crawlDelay = n;
      }
    }
  }
  let token = "*";
  if (typeof uaToken === "string" && uaToken.trim() !== "") {
    token = uaToken.trim().toLowerCase();
    if (token !== "*") token = token.split(/[\s\/;]/)[0];
  }
  const pick = (wanted) => groups.filter((g) => g.agents.includes(wanted));
  let chosen = token === "*" ? pick("*") : pick(token);
  if (chosen.length === 0 && token !== "*") chosen = pick("*");
  const merged = { disallow: [], allow: [], crawlDelay: null };
  for (const g of chosen) {
    merged.disallow.push(...g.disallow);
    merged.allow.push(...g.allow);
    if (merged.crawlDelay === null && g.crawlDelay !== null) merged.crawlDelay = g.crawlDelay;
  }
  return merged;
}

export function robotsAllows(parsed, path) {
  if (!parsed || typeof parsed !== "object") return true;
  let p = typeof path === "string" ? path : String(path || "");
  if (p.includes("://")) {
    try {
      const u = new URL(p);
      p = u.pathname + u.search;
    } catch {}
  }
  if (!p) return true;
  const longest = (rules) => {
    let best = -1;
    if (!Array.isArray(rules)) return best;
    for (const rule of rules) {
      const r = String(rule || "");
      if (!r) continue;
      if (p.startsWith(r) && r.length > best) best = r.length;
    }
    return best;
  };
  const allowLen = longest(parsed.allow);
  const disallowLen = longest(parsed.disallow);
  if (allowLen >= 0 && allowLen >= disallowLen) return true;
  if (disallowLen >= 0) return false;
  return true;
}

export function backoffSeconds(n) {
  const count = Number.isFinite(Number(n)) ? Math.floor(Number(n)) : 1;
  const exp = Math.max(0, count - 1);
  return Math.min(21600, 900 * 2 ** exp);
}

export const etagMap = new Map();
export const FAST_ETAGS = etagMap;

export async function loadConfig(env) {
  try {
    const raw = await env?.SUBS?.get("cfg");
    if (!raw) return { config: DEFAULT_CONFIG, source: "default" };
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    const result = validateConfig(parsed);
    if (!result || result.error) return { config: DEFAULT_CONFIG, source: "default" };
    return { config: result.config, source: "kv" };
  } catch {
    return { config: DEFAULT_CONFIG, source: "default" };
  }
}

function pruneAlerted(state, now) {
  if (!state.alerted || typeof state.alerted !== "object" || Array.isArray(state.alerted)) state.alerted = {};
  for (const [k, t] of Object.entries(state.alerted)) {
    if (!Number.isFinite(Number(t)) || now - Number(t) > 86400) delete state.alerted[k];
  }
}

function pruneDelivered(state, now) {
  if (!state.delivered || typeof state.delivered !== "object" || Array.isArray(state.delivered)) state.delivered = {};
  for (const [k, v] of Object.entries(state.delivered)) {
    if (!v || typeof v !== "object" || !Number.isFinite(Number(v.t)) || now - Number(v.t) > 86400) delete state.delivered[k];
  }
}

function parseIndexEntryLocal(entry) {
  if (Array.isArray(entry)) return { id: entry[0], r: entry[1] === 1, t: entry[2] || "p" };
  if (entry && typeof entry === "object") return { id: entry.id, r: entry.r === 1 || entry.r === true, t: entry.t || "p" };
  return { id: null, r: false, t: "p" };
}

async function readIndexLocal(env, maker) {
  const val = await env.SUBS.get(`idx:${maker}`);
  if (!val) return [];
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function readSubLocal(env, id) {
  const val = await env.SUBS.get(`sub:${id}`);
  if (!val) return null;
  try {
    return JSON.parse(val);
  } catch {
    return null;
  }
}

async function loadKeysLocal(env) {
  try {
    const raw = await env.SUBS.get("keys");
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || parsed.v !== 1 || !parsed.tiers || typeof parsed.tiers !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

function normalizeVariants(input) {
  const arr = Array.isArray(input) ? input : input == null ? [] : [input];
  const out = [];
  for (const item of arr) {
    if (typeof item === "string" || typeof item === "number") {
      out.push({ id: String(item), handle: "", productTitle: "", variantTitle: "", title: "", name: "", raw: item });
    } else if (item && typeof item === "object") {
      const id = item.id ?? item.variantId ?? item.variant_id ?? item.variantID ?? "";
      if (id === "" || id === null || id === undefined) continue;
      out.push({
        id: String(id),
        handle: typeof item.handle === "string" ? item.handle : typeof item.productHandle === "string" ? item.productHandle : "",
        productTitle: typeof item.productTitle === "string" ? item.productTitle : typeof item.product_title === "string" ? item.product_title : "",
        variantTitle: typeof item.variantTitle === "string" ? item.variantTitle : typeof item.variant_title === "string" ? item.variant_title : "",
        title: typeof item.title === "string" ? item.title : "",
        name: typeof item.name === "string" ? item.name : "",
        raw: item,
      });
    }
  }
  return out;
}

// Keyword rules: the pens of this fast alert that pass the subscriber's words for the
// maker, and the payload built from just those pens. Same payload object when nothing
// is filtered, so subscribers without words get exactly what they get today.
function fastForRecipient(record, watch, variants, payload) {
  const maker = watch && watch.maker;
  const rule = maker ? ruleForRecord(record, maker) : null;
  if (!rule) return { variants, payload };
  const kept = filterFastVariantsForRule(variants, rule, variantName);
  if (kept.length === variants.length) return { variants, payload };
  if (kept.length === 0) return { variants: kept, payload: null };
  return { variants: kept, payload: buildFastPayload(watch || {}, kept) };
}

function variantName(v) {
  if (v.name) return v.name;
  if (v.productTitle && v.variantTitle) return `${v.productTitle} – ${v.variantTitle}`;
  if (v.productTitle) return v.productTitle;
  if (v.title) return v.title;
  return v.id;
}

function buildFastPayload(watch, norm) {
  const first = norm[0] || { id: "" };
  const rawFirst = first.raw && typeof first.raw === "object" ? first.raw : {};
  let title = variantName(first);
  if (typeof rawFirst.payloadTitle === "string") title = rawFirst.payloadTitle;
  let bodyText;
  if (typeof rawFirst.body === "string" && norm.length === 1) bodyText = rawFirst.body;
  else if (norm.length === 1) bodyText = `${variantName(first)} is back in stock`;
  else bodyText = `${norm.map(variantName).join(", ")} back in stock`;
  let url;
  if (typeof rawFirst.url === "string" && rawFirst.url) url = rawFirst.url;
  else if (first.handle) {
    const base = String((watch && (watch.pageUrlBase || watch.origin)) || "").replace(/\/$/, "");
    url = base ? `${base}/${String(first.handle).replace(/^\//, "")}` : `/${first.handle}`;
  } else url = String((watch && (watch.pageUrlBase || watch.origin)) || "/");
  // Unique per alert (maker + variants + time) so a phone shows each restock
  // instead of silently replacing the previous notification with the same tag.
  const tagIds = norm.map((v) => String(v && v.id !== undefined ? v.id : "")).filter(Boolean).join("-");
  const tag = typeof rawFirst.tag === "string" && rawFirst.tag ? rawFirst.tag : `fast-${(watch && watch.maker) || "stock"}-${tagIds}-${Date.now()}`;
  return {
    title: String(title || "Back in stock").slice(0, 120),
    body: String(bodyText).slice(0, 300),
    tag: String(tag).slice(0, 80),
    url: String(url).slice(0, 500),
  };
}

export async function sendFastAlert(env, watch, restockVariants, now, state, deps) {
  const safeDeps = deps || {};
  const nowSec = Number.isFinite(Number(now)) ? Math.floor(Number(now)) : Math.floor(Date.now() / 1000);
  const st = state && typeof state === "object" ? state : defaultFastState();
  if (!st.alerted || typeof st.alerted !== "object" || Array.isArray(st.alerted)) st.alerted = {};
  if (!st.delivered || typeof st.delivered !== "object" || Array.isArray(st.delivered)) st.delivered = {};
  if (!Array.isArray(st.alertHistory)) st.alertHistory = [];
  pruneAlerted(st, nowSec);
  pruneDelivered(st, nowSec);

  let isContinuation = false;
  let rawInput = restockVariants;
  let dropped = false;
  let lastProcessedId = null;
  let failedIds = [];

  // 1️⃣ Retry mode: pending has mode === "retry" with non-empty retryIds
  if (st.pending && st.pending.mode === "retry" && Array.isArray(st.pending.retryIds) && st.pending.retryIds.length > 0) {
    isContinuation = true;
    rawInput = st.pending.variants;
  }
  // 2️⃣ Chunk continuation: pending exists with variants (old format, no mode)
  else if (!isContinuation && st.pending && Array.isArray(st.pending.variants) && st.pending.variants.length > 0) {
    isContinuation = true;
    rawInput = st.pending.variants;
  }

  const normalizedAll = normalizeVariants(rawInput);
  const seen = new Set();
  const deduped = [];
  for (const v of normalizedAll) {
    if (seen.has(v.id)) continue;
    seen.add(v.id);
    deduped.push(v);
  }

  let toAlert;
  if (isContinuation && st.pending && st.pending.mode === "retry") {
    // Retry mode: do not filter against legacy alerted timestamps
    toAlert = deduped;
  } else {
    toAlert = [];
    for (const v of deduped) {
      const t = st.alerted[v.id];
      if (typeof t === "number" && nowSec >= t && nowSec - t < 21600) continue;
      toAlert.push(v);
    }
  }

  if (toAlert.length === 0) {
    if (isContinuation) delete st.pending;
    return { sent: 0, failed: 0, skipped: 0, dead: 0, pruned: 0, remaining: 0, pending: null, dropped: false, deduped: true, total: 0, variants: [] };
  }

  let indexEntries = [];
  try {
    indexEntries = typeof safeDeps.readIndex === "function"
      ? await safeDeps.readIndex(env, watch.maker)
      : await readIndexLocal(env, watch.maker);
  } catch { }
  if (!Array.isArray(indexEntries)) indexEntries = [];
  const parsed = indexEntries.map(e => parseIndexEntryLocal(e)).filter(e => e.id);
  const recipientIds = parsed.map(e => String(e.id)).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const uniqRecipients = [...new Set(recipientIds)];

  let keys = null;
  try {
    keys = typeof safeDeps.loadKeys === "function" ? await safeDeps.loadKeys(env) : await loadKeysLocal(env);
  } catch { keys = null; }

  let chunkSize = parseInt((env && env.CHUNK_SIZE) || "30", 10);
  if (!Number.isFinite(chunkSize)) chunkSize = 30;
  chunkSize = Math.min(Math.max(chunkSize, 1), 40);
  let limit = Math.min(chunkSize, 19);
  if (Number.isFinite(Number(safeDeps.chunkSize))) limit = Math.min(Math.max(Math.floor(Number(safeDeps.chunkSize)), 1), 19);
  if (Number.isFinite(Number(safeDeps.limit))) limit = Math.min(Math.max(Math.floor(Number(safeDeps.limit)), 1), 19);

  let startIdx = 0;
  let chunkIds = [];
  let remainingAfter = 0;

  if (st.pending && st.pending.mode === "retry") {
    chunkIds = [...st.pending.retryIds];
    remainingAfter = 0;
  } else {
    const cursor = st.pending && typeof st.pending.cursor === "string" ? st.pending.cursor : null;
    if (cursor) {
      startIdx = uniqRecipients.length;
      for (let i = 0; i < uniqRecipients.length; i++) {
        if (uniqRecipients[i] > cursor) { startIdx = i; break; }
      }
    }
    chunkIds = uniqRecipients.slice(startIdx, startIdx + limit);
    remainingAfter = uniqRecipients.length - startIdx - chunkIds.length;
  }

  let sender = safeDeps.sendOne || safeDeps.sendPush || safeDeps.sender || safeDeps.send || null;
  const fetchImpl = safeDeps.fetch || null;
  let senderIsImported = false;
  if (!sender) {
    try {
      const mod = await import("./index.js");
      if (mod && typeof mod.sendOne === "function") { sender = mod.sendOne; senderIsImported = true; }
    } catch {}
  }
  if (!sender) {
    sender = async (env2, record, payload, budget) => {
      if (budget && budget.used >= budget.max) return "failed";
      if (budget) budget.used += 1;
      const f = fetchImpl || globalThis.fetch;
      const resp = await f(record.endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      if (resp && resp.status >= 200 && resp.status < 300) return "sent";
      if (resp && (resp.status === 404 || resp.status === 410)) return "dead";
      return "failed";
    };
  }

  const payload = buildFastPayload(watch || {}, toAlert);
  const budget = { used: 0, max: Math.max(chunkIds.length, 45 - 6 - chunkIds.length) };
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  let dead = 0;
  const newDelivered = {};

  if (st.pending && st.pending.mode === "retry") {
    // Retry mode: send retry items only to retry ids, then new items to all eligible
    const retryIds = st.pending.retryIds;
    const retryItemIds = new Set(Array.isArray(st.pending.retryItems) && st.pending.retryItems.length > 0
      ? st.pending.retryItems.map(String)
      : toAlert.map((v) => v.id));
    const retryVariants = toAlert.filter((v) => retryItemIds.has(String(v.id)));
    const newVariants = toAlert.filter((v) => !retryItemIds.has(String(v.id)));

    const retryPayload = buildFastPayload(watch || {}, retryVariants);
    const newFailedIds = [];
    let retrySent = 0;
    let retryFailed = 0;
    let retrySkipped = 0;
    let retryDead = 0;
    const retryDelivered = {};

    for (const subId of retryIds) {
      lastProcessedId = subId;

      let alreadyDelivered = retryVariants.every((v) => {
        const d = st.delivered && st.delivered[v.id];
        return d && d.ids.includes(String(subId));
      });
      if (alreadyDelivered) { retrySkipped++; continue; }

      let record = null;
      try {
        record = typeof safeDeps.readSub === "function" ? await safeDeps.readSub(env, subId) : await readSubLocal(env, subId);
      } catch { record = null; }
      if (!record) { retrySkipped++; continue; }
      if (watch && watch.source === "retailer" && record.retailers !== true) { retrySkipped++; continue; }
      if (typeof safeDeps.allowRecord === "function" && !safeDeps.allowRecord(record)) { retrySkipped++; continue; }
      if (!isLive(record, keys, nowSec)) { retrySkipped++; continue; }
      const kwRetry = fastForRecipient(record, watch, retryVariants, retryPayload);
      if (!kwRetry.payload) { retrySkipped++; continue; }

      let result;
      try {
        result = await sender(env, record, kwRetry.payload, budget, fetchImpl);
      } catch { result = "failed"; }

      if (result === "sent") {
        retrySent++;
        for (const v of kwRetry.variants) {
          if (!retryDelivered[v.id]) retryDelivered[v.id] = { ids: [], t: nowSec };
          retryDelivered[v.id].ids.push(String(subId));
        }
      } else if (result === "dead") {
        retryDead++;
      } else {
        retryFailed++;
        newFailedIds.push(String(subId));
      }
    }

    for (const [vId, rec] of Object.entries(retryDelivered)) {
      if (!newDelivered[vId]) newDelivered[vId] = { ids: [], t: nowSec };
      newDelivered[vId].ids = [...new Set([...newDelivered[vId].ids, ...rec.ids])];
    }

    sent += retrySent;
    failed += retryFailed;
    skipped += retrySkipped;
    dead += retryDead;

    // Send queued new items to all eligible subscribers
    let newItemsFailedIds = [];
    if (newVariants.length > 0) {
      const newPayload = buildFastPayload(watch || {}, newVariants);
      const newBudget = { used: 0, max: Math.max(uniqRecipients.length, 45 - 6 - uniqRecipients.length) };
      let newSent = 0;
      let newFailed = 0;
      let newSkipped = 0;
      let newDead = 0;
      const newDeliveredMap = {};

      for (const subId of uniqRecipients) {
        lastProcessedId = subId;

        let alreadyDelivered = newVariants.every((v) => {
          const d = st.delivered && st.delivered[v.id];
          return d && d.ids.includes(String(subId));
        });
        if (alreadyDelivered) { newSkipped++; continue; }

        let record = null;
        try {
          record = typeof safeDeps.readSub === "function" ? await safeDeps.readSub(env, subId) : await readSubLocal(env, subId);
        } catch { record = null; }
        if (!record) { newSkipped++; continue; }
        if (watch && watch.source === "retailer" && record.retailers !== true) { newSkipped++; continue; }
        if (typeof safeDeps.allowRecord === "function" && !safeDeps.allowRecord(record)) { newSkipped++; continue; }
        if (!isLive(record, keys, nowSec)) { newSkipped++; continue; }
        const kwNew = fastForRecipient(record, watch, newVariants, newPayload);
        if (!kwNew.payload) { newSkipped++; continue; }

        let result;
        try {
          result = await sender(env, record, kwNew.payload, newBudget, fetchImpl);
        } catch { result = "failed"; }

        if (result === "sent") {
          newSent++;
          for (const v of kwNew.variants) {
            if (!newDeliveredMap[v.id]) newDeliveredMap[v.id] = { ids: [], t: nowSec };
            newDeliveredMap[v.id].ids.push(String(subId));
          }
        } else if (result === "dead") {
          newDead++;
        } else {
          newFailed++;
          newItemsFailedIds.push(String(subId));
        }
      }

      for (const [vId, rec] of Object.entries(newDeliveredMap)) {
        if (!newDelivered[vId]) newDelivered[vId] = { ids: [], t: nowSec };
        newDelivered[vId].ids = [...new Set([...newDelivered[vId].ids, ...rec.ids])];
      }

      sent += newSent;
      failed += newFailed;
      skipped += newSkipped;
      dead += newDead;
    }

    const newAttempts = (st.pending.attempts || 0) + 1;
    const remainingRetryIds = newFailedIds.filter(id => retryIds.includes(id));

    if (remainingRetryIds.length > 0 && newAttempts < 3) {
      const allFailedIds = [...new Set([...remainingRetryIds, ...newItemsFailedIds])];
      const allFailedItems = [...new Set([...Array.from(retryItemIds), ...newVariants.map(v => String(v.id))])];
      st.pending = {
        mode: "retry",
        retryIds: allFailedIds,
        retryItems: allFailedItems,
        variants: st.pending.variants,
        attempts: newAttempts,
        failedIds: [...new Set([...(st.pending.failedIds || []), ...newFailedIds, ...newItemsFailedIds])],
      };
    } else if (newItemsFailedIds.length > 0) {
      st.pending = {
        mode: "retry",
        retryIds: newItemsFailedIds,
        retryItems: newVariants.map(v => String(v.id)),
        attempts: 0,
        variants: newVariants.map(v => v.raw),
        failedIds: [...new Set(newItemsFailedIds)],
      };
    } else {
      const hasAnyFailures = remainingRetryIds.length > 0;
      if (!hasAnyFailures) {
        for (const v of toAlert) st.alerted[v.id] = nowSec;
      }
      delete st.pending;
    }
  } else {
    // Chunk mode
    for (const id of chunkIds) {
      lastProcessedId = id;

      let record = null;
      try {
        record = typeof safeDeps.readSub === "function" ? await safeDeps.readSub(env, id) : await readSubLocal(env, id);
      } catch { record = null; }
      if (!record) { skipped++; continue; }
      // Skip if already delivered for all items in toAlert
      let alreadyDelivered = false;
      if (toAlert.length > 0) {
        alreadyDelivered = toAlert.every((v) => {
          const d = st.delivered && st.delivered[v.id];
          return d && d.ids.includes(String(id));
        });
      }
      if (alreadyDelivered) { skipped++; continue; }
      if (watch && watch.source === "retailer" && record.retailers !== true) { skipped++; continue; }
      if (typeof safeDeps.allowRecord === "function" && !safeDeps.allowRecord(record)) { skipped++; continue; }
      if (!isLive(record, keys, nowSec)) { skipped++; continue; }
      const kwChunk = fastForRecipient(record, watch, toAlert, payload);
      if (!kwChunk.payload) { skipped++; continue; }

      let result;
      try {
        result = await sender(env, record, kwChunk.payload, budget, fetchImpl);
      } catch { result = "failed"; }

      if (result === "sent") {
        sent++;
        for (const v of kwChunk.variants) {
          if (!newDelivered[v.id]) newDelivered[v.id] = { ids: [], t: nowSec };
          newDelivered[v.id].ids.push(String(id));
        }
      } else if (result === "dead") {
        dead++;
      } else {
        failed++;
        failedIds.push(String(id));
      }
    }

    const attempts = (st.pending ? st.pending.attempts : 0) + 1;
    const accumulatedFailed = (st.pending && st.pending.failedIds)
      ? [...new Set([...st.pending.failedIds, ...failedIds])]
      : [...new Set(failedIds)];

    if (remainingAfter > 0) {
      if (attempts >= 3) {
        dropped = true;
        if (accumulatedFailed.length > 0) {
          st.pending = {
            mode: "retry",
            retryIds: accumulatedFailed,
            retryItems: toAlert.map(v => String(v.id)),
            attempts: 0,
            variants: toAlert.map(v => v.raw)
          };
        } else {
          delete st.pending;
        }
      } else {
        st.pending = {
          mode: "chunk",
          variants: toAlert.map(v => v.raw),
          cursor: lastProcessedId,
          attempts,
          failedIds: accumulatedFailed
        };
      }
    } else {
      if (accumulatedFailed.length > 0) {
        st.pending = {
          mode: "retry",
          retryIds: accumulatedFailed,
          retryItems: toAlert.map(v => String(v.id)),
          attempts: 0,
          variants: toAlert.map(v => v.raw)
        };
      } else {
        delete st.pending;
        for (const v of toAlert) st.alerted[v.id] = nowSec;
      }
    }
  }

  // Merge delivered records into st.delivered
  for (const [vId, rec] of Object.entries(newDelivered)) {
    if (!st.delivered) st.delivered = {};
    const existing = st.delivered[vId];
    if (existing) {
      const mergedIds = [...new Set([...existing.ids, ...rec.ids])];
      const mergedT = existing.t < rec.t ? existing.t : rec.t;
      st.delivered[vId] = { ids: mergedIds, t: mergedT };
    } else {
      st.delivered[vId] = { ids: rec.ids, t: rec.t };
    }
  }

  // Alert history entry
  const attempted = (sent + failed + skipped + dead > 0) || toAlert.length > 0;
  if (attempted) {
    const entry = {
      time: nowSec,
      itemIds: toAlert.map(v => v.id),
      sent,
      failed,
      skipped,
      dead
    };
    st.alertHistory = st.alertHistory.slice(-9).concat(entry);
  }

  pruneAlerted(st, nowSec);
  pruneDelivered(st, nowSec);

  return {
    sent, failed, skipped, dead,
    pending: st.pending,
    dropped,
    total: uniqRecipients.length,
    recipients: chunkIds.length,
    variants: toAlert.map(v => v.id),
    cursor: lastProcessedId
  };
}

function defaultFastState() {
  return {
    rev: 0,
    avail: [],
    lastOk: 0,
    lastHeartbeat: 0,
    pause: { until: 0, n: 0 },
    robots: { checked: 0, ok: true },
    disabled: false,
    alerted: {},
    delivered: {},
    events: [],
    alertHistory: [],
  };
}

function normalizeState(raw) {
  const state = defaultFastState();
  let obj = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return state;
    try {
      obj = JSON.parse(raw);
    } catch {
      return state;
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return state;
  for (const [k, v] of Object.entries(obj)) state[k] = v;
  state.rev = Number.isFinite(Number(obj.rev)) ? Math.floor(Number(obj.rev)) : 0;
  state.avail = Array.isArray(obj.avail) ? obj.avail.map((x) => String(x)) : [];
  state.lastOk = Number.isFinite(Number(obj.lastOk)) ? Number(obj.lastOk) : 0;
  state.lastHeartbeat = Number.isFinite(Number(obj.lastHeartbeat)) ? Number(obj.lastHeartbeat) : 0;
  const pause = obj.pause && typeof obj.pause === "object" ? obj.pause : {};
  state.pause = {
    until: Number.isFinite(Number(pause.until)) ? Number(pause.until) : 0,
    n: Number.isFinite(Number(pause.n)) ? Math.floor(Number(pause.n)) : 0,
  };
  const robots = obj.robots && typeof obj.robots === "object" ? obj.robots : {};
  state.robots = {
    checked: Number.isFinite(Number(robots.checked)) ? Number(robots.checked) : 0,
    ok: robots.ok !== false,
  };
  state.disabled = obj.disabled === true;
  state.alerted =
    obj.alerted && typeof obj.alerted === "object" && !Array.isArray(obj.alerted) ? obj.alerted : {};
  state.delivered =
    obj.delivered && typeof obj.delivered === "object" && !Array.isArray(obj.delivered) ? obj.delivered : {};
  state.events = Array.isArray(obj.events)
    ? obj.events
        .filter((e) => e && typeof e === "object")
        .map((e) => ({
          t: Number.isFinite(Number(e.t)) ? Number(e.t) : 0,
          kind: String(e.kind || "error"),
        }))
        .slice(-10)
    : [];
  state.alertHistory = Array.isArray(obj.alertHistory)
    ? obj.alertHistory
        .filter((e) => e && typeof e === "object" && typeof e.time === "number" && Array.isArray(e.itemIds))
        .slice(-10)
    : [];
  if (obj.pending && typeof obj.pending === "object" && !Array.isArray(obj.pending) && Array.isArray(obj.pending.variants)) {
    state.pending = {
      mode: obj.pending.mode === "retry" ? "retry" : "chunk",
      variants: obj.pending.variants,
      retryItems: Array.isArray(obj.pending.retryItems) ? obj.pending.retryItems.map(String) : [],
      cursor: typeof obj.pending.cursor === "string" ? obj.pending.cursor : null,
      attempts: Number.isFinite(Number(obj.pending.attempts)) ? Math.floor(Number(obj.pending.attempts)) : 0,
      failedIds: Array.isArray(obj.pending.failedIds) ? obj.pending.failedIds.map(String) : [],
      retryIds: Array.isArray(obj.pending.retryIds) ? obj.pending.retryIds.map(String) : [],
    };
  } else {
    delete state.pending;
  }
  return state;
}

function addEvent(state, now, kind) {
  if (!Array.isArray(state.events)) state.events = [];
  state.events.push({ t: now, kind });
  if (state.events.length > 10) state.events = state.events.slice(-10);
}

async function writeState(env, id, state, now) {
  state.rev = (Number.isFinite(state.rev) ? state.rev : 0) + 1;
  state.events = Array.isArray(state.events) ? state.events.slice(-10) : [];
  const pruneNow = Number.isFinite(Number(now)) ? Number(now) : Number.isFinite(Number(state.lastOk)) ? Number(state.lastOk) : 0;
  if (pruneNow) pruneAlerted(state, pruneNow);
  if (pruneNow) pruneDelivered(state, pruneNow);
  if (state.pending && !(Array.isArray(state.pending.variants) && state.pending.variants.length > 0)) delete state.pending;
  await env.SUBS.put(`fast:${id}`, JSON.stringify(state));
}

function getHeader(resp, name) {
  const headers = resp && resp.headers;
  if (!headers) return null;
  if (typeof headers.get === "function") {
    try {
      return headers.get(name);
    } catch {
      return null;
    }
  }
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) return headers[key];
  }
  return null;
}

function parseRetryAfter(resp, now) {
  const raw = getHeader(resp, "retry-after");
  if (raw === null || raw === undefined || raw === "") return 0;
  const secs = Number(raw);
  if (Number.isFinite(secs)) return Math.max(0, Math.floor(secs));
  const when = Date.parse(String(raw));
  if (Number.isFinite(when)) return Math.max(0, Math.floor(when / 1000) - now);
  return 0;
}

function arraysEqual(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function lastTransientErrorAt(state) {
  const events = Array.isArray(state.events) ? state.events : [];
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].kind === "fetch_error" || events[i].kind === "transient_error") return events[i].t;
  }
  return null;
}

function timeoutSignal() {
  try {
    return AbortSignal.timeout(5000);
  } catch {
    return undefined;
  }
}

async function signedRequestHeaders(signer, url, nowSec, state) {
  if (!signer) return null;
  let signed;
  try {
    signed = await signRequest(signer, { method: "GET", url, now: nowSec });
  } catch {
    addEvent(state, nowSec, "sign_error");
    return null;
  }
  if (!signed || typeof signed !== "object") return null;
  if (typeof signed.get === "function" && typeof signed.forEach === "function") {
    const out = {};
    signed.forEach((value, key) => { out[key] = value; });
    return out;
  }
  return { ...signed };
}

export async function fastTick(env, now, deps = {}) {
  const safeDeps = deps || {};
  const nowSec = Number.isFinite(Number(now)) ? Math.floor(Number(now)) : Math.floor(Date.now() / 1000);
  const fetchImpl = safeDeps.fetch || globalThis.fetch;
  const { fetch: _fastFetch, ...alertDeps } = safeDeps;
  let config;
  try {
    config = (await loadConfig(env)).config;
  } catch {
    config = DEFAULT_CONFIG;
  }
  if (!config || !config.fast || !config.fast.enabled) return { skipped: "disabled" };
  const watches = Array.isArray(config.fast.watches) ? config.fast.watches : [];
  const results = [];
  for (const id of watches) {
    if (safeDeps.only && id !== safeDeps.only) continue;
    const watch = FAST_REGISTRY[id];
    if (!watch) {
      results.push({ id, skipped: "unknown_watch" });
      continue;
    }
    let state = null;
    try {
      const raw = await env.SUBS.get(`fast:${id}`);
      state = normalizeState(raw);
      const prevRev = state.rev;
      const prevAvail = [...state.avail];
      const prevLastOk = state.lastOk;
      const prevPauseN = state.pause ? state.pause.n : 0;
      const prevPauseUntil = state.pause ? state.pause.until : 0;
      if (state.disabled) {
        results.push({ id, skipped: "disabled" });
        continue;
      }
      if (nowSec < state.pause.until) {
        results.push({ id, skipped: "paused" });
        continue;
      }
      let dirty = false;
      if (nowSec - state.robots.checked >= 86400) {
        let robotsResp;
        try {
          const robotsUrl = `${watch.origin}/robots.txt`;
          const robotsHeaders = { "User-Agent": FAST_USER_AGENT, Accept: "text/plain" };
          const robotsSign = await signedRequestHeaders(safeDeps.signer, robotsUrl, nowSec, state);
          if (robotsSign) Object.assign(robotsHeaders, robotsSign);
          robotsResp = await fetchImpl(robotsUrl, {
            headers: robotsHeaders,
            signal: timeoutSignal(),
          });
        } catch {
          addEvent(state, nowSec, "robots_error");
          await writeState(env, id, state);
          results.push({ id, skipped: "robots_error" });
          continue;
        }
        let robotsText = "";
        try {
          robotsText =
            robotsResp && typeof robotsResp.text === "function" ? await robotsResp.text() : "";
        } catch {
          robotsText = "";
        }
        const parsedRobots = parseRobots(robotsText, "MachinedPensStockWatch");
        let feedPath = "/collections/currently-available/products.json";
        try {
          const u = new URL(watch.feed);
          feedPath = u.pathname + u.search;
        } catch {}
        const disallowed = !robotsAllows(parsedRobots, feedPath);
        const crawlTooHigh = parsedRobots.crawlDelay !== null && parsedRobots.crawlDelay > 60;
        state.robots.checked = nowSec;
        state.robots.ok = !disallowed && !crawlTooHigh;
        dirty = true;
        if (disallowed || crawlTooHigh) {
          state.disabled = true;
          addEvent(state, nowSec, "robots_disabled");
          await writeState(env, id, state);
          results.push({ id, skipped: "robots_disabled", disabled: true });
          continue;
        }
      }
      let resp;
      try {
        const headers = { "User-Agent": FAST_USER_AGENT, Accept: "application/json" };
        const etag = etagMap.get(id);
        if (etag) headers["If-None-Match"] = etag;
        const feedSign = await signedRequestHeaders(safeDeps.signer, watch.feed, nowSec, state);
        if (feedSign) Object.assign(headers, feedSign);
        resp = await fetchImpl(watch.feed, { headers, signal: timeoutSignal() });
      } catch {
        state.pause.until = nowSec + 120;
        const lastErr = lastTransientErrorAt(state);
        const shouldWrite = dirty || lastErr === null || nowSec - lastErr >= 600;
        addEvent(state, nowSec, "fetch_error");
        if (shouldWrite) await writeState(env, id, state);
        results.push({ id, skipped: "fetch_error" });
        continue;
      }
      const status = resp && Number.isFinite(Number(resp.status)) ? Number(resp.status) : 0;
      const cfMitigated = getHeader(resp, "cf-mitigated") !== null;
      if (status === 304) {
        const etag304 = getHeader(resp, "etag");
        if (etag304) etagMap.set(id, etag304);
        const heartbeatDue = nowSec - state.lastHeartbeat >= 3600;
        const needsReset = state.pause.n !== 0;
        let alertCounts304 = { sent: 0, failed: 0, skipped: 0, dead: 0 };
        let alertAttempted304 = false;
        if (state.pending && Array.isArray(state.pending.variants) && state.pending.variants.length > 0) {
          try {
            const sender304 = safeDeps.sendFastAlert || sendFastAlert;
            const r304 = await sender304(env, watch, state.pending.variants, nowSec, state, alertDeps);
            if (r304) {
              alertCounts304 = { sent: r304.sent || 0, failed: r304.failed || 0, skipped: r304.skipped || 0, dead: r304.dead || 0 };
              alertAttempted304 = true;
            }
          } catch {
            addEvent(state, nowSec, "alert_error");
          }
          state.pause.n = 0;
          state.lastOk = nowSec;
          if (heartbeatDue) state.lastHeartbeat = nowSec;
          await writeState(env, id, state, nowSec);
        } else if (dirty || heartbeatDue || needsReset) {
          state.pause.n = 0;
          state.lastOk = nowSec;
          if (heartbeatDue) state.lastHeartbeat = nowSec;
          await writeState(env, id, state, nowSec);
        }
        const res304 = { id, status: 304, restocks: [] };
        if (alertAttempted304) {
          res304.alertSent = alertCounts304.sent;
          res304.alertFailed = alertCounts304.failed;
          res304.alertSkipped = alertCounts304.skipped;
          res304.alertDead = alertCounts304.dead;
        }
        results.push(res304);
        continue;
      }
      let parsedFeed = null;
      if (status === 200) {
        let feedText = null;
        try {
          feedText = resp && typeof resp.text === "function" ? await resp.text() : null;
        } catch {
          feedText = null;
        }
        parsedFeed = feedText ? parseFeed(feedText) : null;
      }
      const isRefusal =
        status === 401 || status === 403 || status === 429 || cfMitigated || (status === 200 && !parsedFeed);
      if (isRefusal) {
        state.pause.n = (state.pause.n || 0) + 1;
        const backoff = backoffSeconds(state.pause.n);
        const retryAfter = parseRetryAfter(resp, nowSec);
        state.pause.until = nowSec + Math.max(retryAfter, backoff);
        if (state.pause.n >= 5) state.disabled = true;
        addEvent(state, nowSec, "refusal");
        await writeState(env, id, state);
        results.push({ id, status, refused: true, pauseUntil: state.pause.until, disabled: state.disabled });
        continue;
      }
      if (status !== 200) {
        state.pause.until = nowSec + 120;
        const lastErr = lastTransientErrorAt(state);
        const shouldWrite = dirty || lastErr === null || nowSec - lastErr >= 600;
        addEvent(state, nowSec, "transient_error");
        if (shouldWrite) await writeState(env, id, state);
        results.push({ id, status, skipped: "transient_error" });
        continue;
      }
      const etag = getHeader(resp, "etag");
      if (etag) etagMap.set(id, etag);
      const nowAvail = availableSet(parsedFeed.products, watch.exclude);
      const rawRestocks = diffRestocks(prevAvail, nowAvail);
      const wasPaused = prevPauseN !== 0 || (prevPauseUntil > 0 && prevPauseUntil <= nowSec && prevPauseUntil > prevLastOk);
      const longGap = prevLastOk > 0 && nowSec - prevLastOk > 3600;
      const isBaseline = prevRev === 0 || longGap || wasPaused;
      const restocks = isBaseline ? [] : rawRestocks;
      const availChanged = !arraysEqual(prevAvail, nowAvail);
      const heartbeatDue = nowSec - state.lastHeartbeat >= 3600;
      const needsReset = state.pause.n !== 0;
      // A delivery record belongs to one restock episode. Sold-out variants end that
      // episode, and a variant that comes back starts a new one. Unchanged availability
      // keeps the records so retries and chunk continuations don't double-send.
      const currentAvail = new Set(nowAvail.map(String));
      const returning = new Set(rawRestocks.map(String));
      const staleEpisode = (vid) => !currentAvail.has(String(vid)) || returning.has(String(vid));
      for (const map of [state.delivered, state.alerted]) {
        for (const vid of Object.keys(map)) {
          if (staleEpisode(vid)) {
            delete map[vid];
            dirty = true;
          }
        }
      }
      if (state.pending && Array.isArray(state.pending.variants)) {
        const idOf = (v) => String(v && typeof v === "object" ? (v.id ?? v.variantId ?? v.variant_id ?? v.variantID ?? "") : v);
        const kept = state.pending.variants.filter((v) => !staleEpisode(idOf(v)));
        if (kept.length !== state.pending.variants.length) {
          dirty = true;
          if (kept.length === 0) {
            delete state.pending;
          } else {
            state.pending.variants = kept;
            if (state.pending.mode === "retry" && Array.isArray(state.pending.retryItems) && state.pending.retryItems.length > 0) {
              const retryLeft = state.pending.retryItems.filter((v) => !staleEpisode(v));
              if (retryLeft.length > 0) {
                state.pending.retryItems = retryLeft;
              } else {
                // Only queued new items remain; send those to everyone.
                state.pending = { mode: "chunk", variants: kept, retryItems: [], cursor: null, attempts: 0, failedIds: [], retryIds: [] };
              }
            }
          }
        }
      }
      if (availChanged) {
        const at = new Date(nowSec * 1000).toISOString();
        const before = new Set(prevAvail.map(String));
        let windows = Array.isArray(state.windows) ? state.windows.filter(w => w && typeof w === "object") : [];
        for (const vid of before) {
          if (currentAvail.has(vid)) continue;
          windows = windows.filter(w => {
            if (String(w.variant) !== vid || w.sold_out_at != null) return true;
            // Transitions observed after a gap or pause have uncertain times.
            if (isBaseline) return false;
            w.sold_out_at = at;
            return true;
          });
        }
        if (!isBaseline) {
          for (const vid of returning) {
            windows.push({ variant: vid, in_stock_since: at, sold_out_at: null });
          }
        }
        const retentionCutoff = nowSec * 1000 - 14 * 86400000;
        windows = windows.filter(w => w.sold_out_at == null || Date.parse(w.sold_out_at) >= retentionCutoff);
        state.windows = windows.slice(-300);
      }

      const prevPending = state.pending && Array.isArray(state.pending.variants) && state.pending.variants.length > 0 ? state.pending : null;
      state.avail = nowAvail;
      state.lastOk = nowSec;
      state.pause.n = 0;
      pruneAlerted(state, nowSec);
      const sender = safeDeps.sendFastAlert || sendFastAlert;
      let alertSent = 0;
      let alertFailed = 0;
      let alertSkipped = 0;
      let alertDead = 0;
      let alertAttempted = false;
      const alertVariantsFor = (ids) => {
        if (typeof safeDeps.sendFastAlert === "function") return ids;
        const byId = new Map();
        for (const prod of parsedFeed.products || []) {
          for (const v of prod.variants || []) {
            byId.set(String(v.id), {
              id: String(v.id),
              handle: prod.handle || "",
              productTitle: prod.title || "",
              variantTitle: prod.variants && prod.variants.length > 1 ? v.title || "" : "",
              title: prod.title || "",
            });
          }
        }
        return ids.map((vid) => byId.get(String(vid)) || String(vid));
      };
      if (prevPending) {
        let rPrev = null;
        try {
          rPrev = await sender(env, watch, prevPending.variants, nowSec, state, alertDeps);
        } catch {
          addEvent(state, nowSec, "alert_error");
        }
        if (rPrev) {
          alertSent += rPrev.sent || 0;
          alertFailed += rPrev.failed || 0;
          alertSkipped += rPrev.skipped || 0;
          alertDead += rPrev.dead || 0;
          alertAttempted = true;
        }
        if (restocks.length > 0) {
          const newVariants = alertVariantsFor(restocks);
          // If pending still exists after continuation, append new variants so they are not lost.
          // Otherwise send them as a fresh alert right away.
          if (state.pending && typeof state.pending === "object" && !Array.isArray(state.pending) && Array.isArray(state.pending.variants)) {
            const existingIds = new Set(state.pending.variants.map((v) => String(v && v.id ? v.id : v)));
            for (const v of newVariants) {
              const vid = String(v && v.id ? v.id : v);
              if (!existingIds.has(vid)) {
                state.pending.variants.push(v);
                existingIds.add(vid);
              }
            }
          } else {
            let rNew = null;
            try {
              rNew = await sender(env, watch, newVariants, nowSec, state, alertDeps);
            } catch {
              addEvent(state, nowSec, "alert_error");
            }
            if (rNew) {
              alertSent += rNew.sent || 0;
              alertFailed += rNew.failed || 0;
              alertSkipped += rNew.skipped || 0;
              alertDead += rNew.dead || 0;
              alertAttempted = true;
            }
          }
        }
        if (heartbeatDue) state.lastHeartbeat = nowSec;
        await writeState(env, id, state, nowSec);
      } else if (restocks.length > 0) {
        let rRestock = null;
        try {
          rRestock = await sender(env, watch, alertVariantsFor(restocks), nowSec, state, alertDeps);
        } catch {
          addEvent(state, nowSec, "alert_error");
        }
        if (rRestock) {
          alertSent += rRestock.sent || 0;
          alertFailed += rRestock.failed || 0;
          alertSkipped += rRestock.skipped || 0;
          alertDead += rRestock.dead || 0;
          alertAttempted = true;
        }
        if (heartbeatDue) state.lastHeartbeat = nowSec;
        await writeState(env, id, state, nowSec);
      } else if (availChanged || heartbeatDue || dirty || needsReset) {
        if (heartbeatDue) state.lastHeartbeat = nowSec;
        await writeState(env, id, state, nowSec);
      }
      const res200 = { id, status: 200, restocks, avail: nowAvail, baseline: isBaseline };
      if (alertAttempted) {
        res200.alertSent = alertSent;
        res200.alertFailed = alertFailed;
        res200.alertSkipped = alertSkipped;
        res200.alertDead = alertDead;
      }
      results.push(res200);
    } catch {
      try {
        if (state && env && env.SUBS && typeof env.SUBS.put === "function") {
          addEvent(state, nowSec, "error");
          await writeState(env, id, state);
        }
      } catch {}
      results.push({ id, error: true });
    }
  }
  return { results };
}

// Remote checker support: an outside checker (the Machined Pens VM) fetches the
// feed with the same identified, signed request and reports the outcome here.
// fastTick then runs unchanged against that report, so dedupe, backoff,
// refusal handling and alert sending all stay in one place.
export async function fastProbe(env, id, now) {
  const nowSec = Math.floor(Number(now) || Date.now() / 1000);
  const watch = FAST_REGISTRY[id];
  if (!watch) return { fetch: false, reason: "unknown_watch" };
  let config;
  try { config = (await loadConfig(env)).config; } catch { config = DEFAULT_CONFIG; }
  if (!config || !config.fast || !config.fast.enabled || !Array.isArray(config.fast.watches) || !config.fast.watches.includes(id)) {
    return { fetch: false, reason: "fast_off" };
  }
  const state = normalizeState(await env.SUBS.get("fast:" + id));
  if (state.disabled) return { fetch: false, reason: "state_disabled" };
  if (nowSec < state.pause.until) return { fetch: false, reason: "paused", until: state.pause.until };
  return { fetch: true, robots: nowSec - state.robots.checked >= 86400, feed: watch.feed, robotsUrl: watch.origin + "/robots.txt" };
}

export function remoteFetchFromReport(watch, report) {
  return async (url) => {
    if (url === watch.origin + "/robots.txt") {
      if (typeof report.robots !== "string") throw new Error("robots not supplied");
      return { status: 200, headers: {}, text: async () => report.robots };
    }
    if (url === watch.feed) {
      const headers = {};
      if (report.cfMitigated) headers["cf-mitigated"] = "challenge";
      if (report.retryAfter !== undefined && report.retryAfter !== null) headers["retry-after"] = String(report.retryAfter);
      const status = Number(report.status) || 0;
      if (status === 0) throw new Error("fetch failed on checker");
      const body = status === 200 && Array.isArray(report.products) ? JSON.stringify({ products: report.products }) : "";
      return { status, headers, text: async () => body };
    }
    throw new Error("unexpected url");
  };
}
