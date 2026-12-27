// Machined Pens Stock Watch fast checker (runs on a small always-on VM).
// Once a minute: ask the push Worker whether a check is due, fetch the maker's
// public Shopify feed with an openly identified, Web Bot Auth signed request,
// and report the result to the Worker (POST /fast/ingest). The Worker keeps all
// alert, dedupe and backoff logic. No proxies, no disguise: if the site refuses
// (401/403/429/challenge) twice in a row, this checker stops until reset.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { loadSigner, signRequest } from "./wba.mjs";

const UA = "MachinedPensStockWatch/1.0 (+https://machinedpens.github.io/stock-watch/; stock-availability notifier)";
const WORKER = (process.env.WORKER_URL || "https://stock-watch-push.machinedpens.workers.dev").replace(/\/$/, "");
const WATCH = process.env.WATCH || "autmog";
const STATE_DIR = process.env.STATE_DIR || "/var/lib/mpfast";
const STOP_FILE = STATE_DIR + "/STOPPED";
const MAX_REFUSALS = Number(process.env.MAX_REFUSALS || 2);
const ONCE = process.argv.includes("--once");
const DRY = process.argv.includes("--dry"); // fetch the feed only; do not talk to the Worker
const FEED = process.env.FEED_URL || "https://www.autmog.com/collections/currently-available/products.json?limit=250";

const secret = DRY ? "" : readFileSync(process.env.INGEST_SECRET_FILE || "/etc/mpfast/ingest_secret", "utf8").trim();
const signer = await loadSigner(readFileSync(process.env.WBA_KEY_FILE || "/etc/mpfast/wba_key.json", "utf8"));
if (!signer) { console.log(JSON.stringify({ t: new Date().toISOString(), fatal: "signing key failed to load" })); process.exit(1); }

let etag = null;
let refusals = 0;

function log(obj) { console.log(JSON.stringify({ t: new Date().toISOString(), ...obj })); }

async function worker(body) {
  const r = await fetch(WORKER + "/fast/ingest", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + secret, "User-Agent": UA },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!r.ok) throw new Error("worker " + r.status);
  return data;
}

async function signedGet(url, accept, extra = {}) {
  const headers = { "User-Agent": UA, Accept: accept, ...extra, ...(await signRequest(signer, { method: "GET", url })) };
  return fetch(url, { headers, signal: AbortSignal.timeout(10000), redirect: "follow" });
}

function slim(data) {
  if (!data || !Array.isArray(data.products)) return null;
  return data.products.map((p) => ({
    id: p.id, handle: p.handle || "", title: p.title || "",
    variants: (Array.isArray(p.variants) ? p.variants : []).map((v) => ({ id: v.id, title: v.title || "", available: v.available === true })),
  }));
}

async function tick() {
  if (existsSync(STOP_FILE)) { log({ stopped: true, note: "remove " + STOP_FILE + " and restart to resume" }); return; }
  let probe = { fetch: true, robots: false, feed: FEED };
  if (!DRY) {
    const pr = await worker({ watch: WATCH, probe: true });
    probe = pr && pr.probe ? pr.probe : { fetch: false, reason: "bad_probe" };
    if (!probe.fetch) { log({ skip: probe.reason, until: probe.until }); return; }
  }
  const report = { watch: WATCH };
  if (probe.robots && probe.robotsUrl) {
    try {
      const rr = await signedGet(probe.robotsUrl, "text/plain");
      report.robots = rr.status === 200 ? await rr.text() : "";
    } catch { /* leave robots unset: Worker records robots_error and retries */ }
  }
  let status = 0, products = null, cfMitigated = false, retryAfter = null;
  try {
    const resp = await signedGet(probe.feed || FEED, "application/json", etag ? { "If-None-Match": etag } : {});
    status = resp.status;
    cfMitigated = resp.headers.get("cf-mitigated") !== null;
    retryAfter = resp.headers.get("retry-after");
    if (status === 200) {
      const text = await resp.text();
      try { products = slim(JSON.parse(text)); } catch { products = null; }
      if (products) etag = resp.headers.get("etag") || null;
    } else {
      await resp.arrayBuffer().catch(() => {});
    }
  } catch (e) {
    status = 0;
  }
  const refused = status === 401 || status === 403 || status === 429 || cfMitigated || (status === 200 && !products);
  if (refused) refusals++; else if (status === 200 || status === 304) refusals = 0;
  Object.assign(report, { status, cfMitigated, retryAfter, products });
  const summary = { status, products: products ? products.length : null, refused, refusals };
  if (DRY) {
    const avail = products ? products.reduce((n, p) => n + p.variants.filter((v) => v.available).length, 0) : null;
    log({ dry: true, ...summary, availableVariants: avail });
  } else if (status !== 0) {
    const res = await worker(report);
    log({ ...summary, worker: res && res.result });
  } else {
    log({ ...summary, note: "fetch failed (network/timeout); not reported" });
  }
  if (refusals >= MAX_REFUSALS) {
    writeFileSync(STOP_FILE, new Date().toISOString() + " stopped after " + refusals + " refusals (last status " + status + ")\n");
    log({ stopped: true, reason: "refused " + refusals + " times; not retrying" });
  }
}

// ---------- Key-scoped private sources ----------
// The list (URLs included) comes from the Worker at runtime and is never stored
// in this repo or written to logs; log lines carry only a short hash of the slug.
// The Worker decides what is due (its interval is at least 2 minutes), handles
// robots.txt, backoff on 429/403 and stops a source after repeated refusals.
function decodeEntities(t) {
  return String(t || "").replace(/&amp;/g, "&").replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
}

// Storefront item-grid HTML (items-grid_* markup; newest items first, first page only).
export function parseItemGrid(html, pageUrl) {
  if (typeof html !== "string" || !html.includes("items-grid_itemListLI")) return null;
  const items = [];
  const parts = html.split(/<li class="items-grid_itemListLI_[a-z0-9]+"/).slice(1);
  for (const chunk of parts) {
    const block = chunk.split("</li>")[0];
    const href = /href="([^"]*\/items\/(\d+))"/.exec(block);
    if (!href) continue;
    const title = /items-grid_itemTitleText_[a-z0-9]+">([^<]*)/.exec(block);
    const price = /items-grid_price_[a-z0-9]+">([^<]*)/.exec(block);
    const img = /<img[^>]+src="([^"]+)"/.exec(block);
    const labels = block.match(/items-grid_status_[a-z0-9]+[^"]*">[^<]*/g) || [];
    const unavailable = labels.some((l) => /soldOut|sold ?out|coming ?soon/i.test(l));
    let url;
    try { url = new URL(decodeEntities(href[1]), pageUrl).href; } catch { continue; }
    let image = "";
    try { image = img ? new URL(decodeEntities(img[1]), pageUrl).href : ""; } catch {}
    items.push({ id: href[2], title: decodeEntities(title && title[1]), price: decodeEntities(price && price[1]), url, image, available: !unavailable });
  }
  return items;
}

function shopifyItems(data, pageUrl) {
  if (!data || !Array.isArray(data.products)) return null;
  const out = [];
  for (const p of data.products) {
    const vs = Array.isArray(p.variants) ? p.variants : [];
    const price = vs[0] && vs[0].price ? String(vs[0].price) : "";
    const image = p.images && p.images[0] && p.images[0].src ? p.images[0].src : "";
    let url = "";
    try { url = new URL("/products/" + (p.handle || ""), pageUrl).href; } catch {}
    out.push({ id: String(p.id), title: p.title || "", price, url, image, available: vs.some((v) => v.available === true) });
  }
  return out;
}

function shortId(slug) {
  let h = 0;
  for (const c of String(slug)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return "p" + h.toString(36).slice(0, 5);
}


// Embedded-JSON search pages (format "json-search"). The due row carries a search URL
// template with "{query}", the search terms, and where the items live in the JSON.
function extractEmbeddedJson(html) {
  if (typeof html !== "string") return null;
  let m = /<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) m = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

function atPath(obj, path) {
  let cur = obj;
  for (const k of String(path || "").split(".").filter(Boolean)) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = cur[k];
  }
  return cur;
}

function formatPrice(v, currency) {
  if (v == null || v === "") return "";
  const n = typeof v === "number" ? v : (/^\d+(\.\d+)?$/.test(String(v).trim()) ? Number(v) : NaN);
  if (!Number.isFinite(n)) return decodeEntities(String(v));
  return String(currency || "") + n.toLocaleString("en-US");
}

export function parseJsonSearch(html, src, pageUrl) {
  const data = extractEmbeddedJson(html);
  if (!data) return null;
  const raw = atPath(data, src.itemsPath || "props.initialState.searchState.search.result.items");
  if (!Array.isArray(raw)) return null;
  const f = src.fields && typeof src.fields === "object" ? src.fields : {};
  const sold = new Set((Array.isArray(src.soldValues) ? src.soldValues : []).map(String));
  const avail = Array.isArray(src.availableValues) && src.availableValues.length ? new Set(src.availableValues.map(String)) : null;
  const out = [];
  for (const it of raw) {
    if (!it || typeof it !== "object") continue;
    let id = atPath(it, f.id || "id");
    if ((id == null || id === "") && src.idFrom && src.idFrom.field && src.idFrom.pattern) {
      try {
        const m = new RegExp(src.idFrom.pattern).exec(String(atPath(it, src.idFrom.field) || ""));
        if (m) id = m[1] || m[0];
      } catch {}
    }
    if (id == null || id === "") continue;
    id = String(id);
    const statusV = atPath(it, f.status || "itemStatus");
    const status = statusV == null ? atPath(it, "status") : statusV;
    const st = status == null ? "" : String(status);
    const available = sold.has(st) ? false : avail ? avail.has(st) : true;
    let url = "";
    const rawUrl = f.url ? atPath(it, f.url) : "";
    try {
      if (rawUrl) url = new URL(String(rawUrl), pageUrl).href;
      else if (src.itemUrlTemplate) url = String(src.itemUrlTemplate).replace("{id}", encodeURIComponent(id));
    } catch {}
    let image = "";
    const rawImg = f.image ? atPath(it, f.image) : "";
    try { if (rawImg) image = new URL(decodeEntities(String(rawImg)), pageUrl).href; } catch {}
    out.push({
      id,
      title: decodeEntities(String(atPath(it, f.title || "title") || "")),
      price: formatPrice(atPath(it, f.price || "price"), src.currency),
      url, image, available,
    });
  }
  return out;
}

async function jsonSearchReport(src, report) {
  const terms = Array.isArray(src.queries) ? src.queries.filter((q) => typeof q === "string" && q.trim()) : [];
  if (!terms.length || typeof src.queryTemplate !== "string" || !src.queryTemplate.includes("{query}")) {
    return { skip: true };
  }
  const batch = Math.min(20, Math.max(1, Number(src.batch) || 5));
  const delay = Math.min(15000, Math.max(1000, Number(src.delayMs) || 3000));
  let cursor = Number.isInteger(src.cursor) && src.cursor >= 0 ? src.cursor % terms.length : 0;
  const items = [];
  const seen = new Set();
  let pages = 0;
  let sweepDone = false;
  let status = 200;
  for (let i = 0; i < batch; i++) {
    const term = terms[cursor];
    const url = src.queryTemplate.replace("{query}", encodeURIComponent(term));
    let resp;
    try { resp = await signedGet(url, "text/html"); } catch { return { network: true }; }
    pages++;
    report.cfMitigated = report.cfMitigated || resp.headers.get("cf-mitigated") !== null;
    report.retryAfter = resp.headers.get("retry-after") || report.retryAfter || null;
    // Some search pages answer 404 for a query with no results. A 404 that is not a
    // challenge counts as a completed query with 0 (or its embedded) items, so the
    // batch keeps going. Refusals (401/403/429, challenges) and 5xx still abort.
    const emptyNotFound = resp.status === 404 && !report.cfMitigated;
    if ((resp.status !== 200 && !emptyNotFound) || report.cfMitigated) {
      status = resp.status === 200 ? 403 : resp.status;
      await resp.arrayBuffer().catch(() => {});
      break;
    }
    let parsed = parseJsonSearch(await resp.text(), src, url);
    if (emptyNotFound && !parsed) parsed = [];
    if (!parsed) { status = 200; report.items = null; report.status = 200; return { parsed: false, pages }; }
    for (const it of parsed) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      items.push(it);
    }
    cursor = (cursor + 1) % terms.length;
    if (cursor === 0) sweepDone = true;
    if (i < batch - 1) await new Promise((r) => setTimeout(r, delay));
  }
  report.status = status;
  if (status === 200) {
    report.items = items;
    report.cursorNext = cursor;
    report.sweepDone = sweepDone;
  }
  return { pages };
}

async function workerPost(path, body) {
  const r = await fetch(WORKER + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + secret, "User-Agent": UA },
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(25000),
  });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!r.ok && r.status !== 400) throw new Error("worker " + r.status);
  return data;
}

async function privateTick() {
  if (DRY || process.env.PRIVATE_SOURCES === "off") return;
  const due = await workerPost("/fast/private/due", {});
  const list = due && Array.isArray(due.sources) ? due.sources : [];
  for (const src of list) {
    const report = { slug: src.slug };
    if (src.robots && src.robotsUrl) {
      try {
        const rr = await signedGet(src.robotsUrl, "text/plain");
        report.robots = rr.status === 200 ? await rr.text() : "";
      } catch { /* retry next time */ }
      await new Promise((r) => setTimeout(r, 3000));
    }
    let status = 0;
    if (src.format === "json-search") {
      const r0 = await jsonSearchReport(src, report);
      if (r0.skip) { log({ private: shortId(src.slug), note: "no search terms; skipped" }); continue; }
      if (r0.network) { log({ private: shortId(src.slug), note: "fetch failed (network/timeout); not reported" }); continue; }
      const res0 = await workerPost("/fast/private/ingest", report);
      const rr0 = res0 && res0.result ? res0.result : {};
      log({ private: shortId(src.slug), status: report.status, pages: r0.pages, items: Array.isArray(report.items) ? report.items.length : null, worker: { status: rr0.status, available: rr0.available, restocks: rr0.restocks, sent: rr0.sent, refusals: rr0.refusals, disabled: rr0.disabled } });
      continue;
    }
    try {
      const html = src.format !== "shopify";
      const resp = await signedGet(src.feed, html ? "text/html" : "application/json");
      status = resp.status;
      report.cfMitigated = resp.headers.get("cf-mitigated") !== null;
      report.retryAfter = resp.headers.get("retry-after");
      if (status === 200) {
        const text = await resp.text();
        if (html) report.items = parseItemGrid(text, src.feed);
        else { try { report.items = shopifyItems(JSON.parse(text), src.feed); } catch { report.items = null; } }
      } else {
        await resp.arrayBuffer().catch(() => {});
      }
    } catch { status = 0; }
    report.status = status;
    if (status === 0) { log({ private: shortId(src.slug), note: "fetch failed (network/timeout); not reported" }); continue; }
    const res = await workerPost("/fast/private/ingest", report);
    const r = res && res.result ? res.result : {};
    log({ private: shortId(src.slug), status, items: Array.isArray(report.items) ? report.items.length : null, worker: { status: r.status, available: r.available, restocks: r.restocks, sent: r.sent, refusals: r.refusals, disabled: r.disabled } });
  }
}

async function safeTick() {
  try { await tick(); } catch (e) { log({ error: String(e && e.message || e) }); }
  try { await privateTick(); } catch (e) { log({ privateError: String(e && e.message || e).slice(0, 200) }); }
}

if (ONCE) { await safeTick(); process.exit(0); }
while (true) {
  const started = Date.now();
  await safeTick();
  await new Promise((r) => setTimeout(r, Math.max(5000, 60000 - (Date.now() - started))));
}
