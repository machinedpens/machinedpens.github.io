import { readFile, writeFile } from 'node:fs/promises';
import { gateRestocks } from './map-only.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  NEVER_CART,
  probeShopifyCart,
  appendQtyHistory,
  HEARTBEAT_MS
} from './cart-qty.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const RESTOCKS_FILE = join(ROOT, 'data', 'restocks.json');
const STATE_FILE = join(ROOT, 'data', 'restock-state.json');
const HISTORY_FILE = join(ROOT, 'data', 'qty-history.json');

export const PUBLISHED_QTY_WATCHES = [
  'spoke-design',
  'inventery',
  'cwandt',
  'baronfig',
  'wingback',
  'urbanedc',
  'everyman'
];

export const TERMS_EXCLUDED_WATCHES = [
  'ncblade',
  'recon1',
  'bladeandbeam'
];

export const NEVER_CART_3H = ['gravitas', 'thorn-mill', 'q3d', 'penchetta', 'machinewise'];

export const COLLAPSED_CART_WATCHES = ['tactile-turn', 'nottingham-tactical'];

const USER_AGENT = 'MachinedPensStockWatch/1.0 (+https://machinedpens.github.io/stock-watch/; stock-availability notifier)';

export function parseRobotsDisallowsCart(robotsTxt) {
  if (!robotsTxt) return false;
  const lines = robotsTxt.split(/\r?\n/);
  let currentAgent = null;
  for (const raw of lines) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === 'user-agent') {
      currentAgent = value.toLowerCase();
    } else if (key === 'disallow' && (currentAgent === '*' || currentAgent === 'machinedpensstockwatch')) {
      const disallowPath = value.toLowerCase();
      if (disallowPath === '/') {
        return true;
      }
    }
  }
  return false;
}

export async function checkRobotsAllowsCart(origin, fetchImpl = globalThis.fetch) {
  const url = `${origin}/robots.txt`;
  try {
    const res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT } });
    if (res.status === 404) {
      return { allowed: true, reason: null };
    }
    if (!res.ok) {
      return { allowed: false, reason: 'robots-fetch-error' };
    }
    const text = await res.text();
    if (parseRobotsDisallowsCart(text)) {
      return { allowed: false, reason: 'robots-disallow-cart' };
    }
    return { allowed: true, reason: null };
  } catch {
    return { allowed: false, reason: 'robots-fetch-error' };
  }
}

function unwrapWatchState(watch, watchStateOrState) {
  if (!watchStateOrState) return null;
  if ('products' in watchStateOrState || 'cart_meta' in watchStateOrState) return watchStateOrState;
  if (watch?.id && watchStateOrState[watch.id]) return watchStateOrState[watch.id];
  return null;
}

export function classifyWatchFor3hCart(watch, watchStateOrState, nowMs = Date.now()) {
  const watchState = unwrapWatchState(watch, watchStateOrState);
  let inStockCount = 0;
  let numericInStockCount = 0;
  let nativeQtyInStockCount = 0;
  if (watchState?.products) {
    for (const [pid, rec] of Object.entries(watchState.products)) {
      if (rec.available === true) {
        inStockCount++;
        if (/^\d+$/.test(pid)) numericInStockCount++;
        if (typeof rec.qty === 'number') nativeQtyInStockCount++;
      }
    }
  }
  const allInStockHaveNativeQty = inStockCount > 0 && nativeQtyInStockCount === inStockCount;

  // 1. Non-Shopify
  const method = watch?.check?.method;
  if (method !== 'shopify-collection' && method !== 'shopify-product-js') {
    return { eligible: false, reason: 'non-shopify', inStockCount, numericInStockCount };
  }

  // 2. NEVER_CART
  if (NEVER_CART.includes(watch.id) || NEVER_CART_3H.includes(watch.id)) {
    return { eligible: false, reason: 'never-cart', inStockCount, numericInStockCount };
  }

  // 3. TERMS_EXCLUDED_WATCHES
  if (TERMS_EXCLUDED_WATCHES.includes(watch.id)) {
    return { eligible: false, reason: 'terms-excluded', inStockCount, numericInStockCount };
  }

  // 4. PUBLISHED_QTY_WATCHES
  if (PUBLISHED_QTY_WATCHES.includes(watch.id)) {
    return { eligible: false, reason: 'published-qty', inStockCount, numericInStockCount };
  }

  // 5. Native qty (watch flag, extractor, or all/any in-stock products with native qty)
  if (watch.shopify_qty === true || Boolean(watch.qty_source) || allInStockHaveNativeQty) {
    return { eligible: false, reason: 'native-qty', inStockCount, numericInStockCount };
  }

  // 6. Disabled reason
  if (watch.cart_qty?.disabled_reason || watchState?.cart_meta?.disabled_reason) {
    return { eligible: false, reason: 'disabled', inStockCount, numericInStockCount };
  }

  // 7. Backoff
  if (watchState?.cart_meta?.backoff_until && new Date(watchState.cart_meta.backoff_until).getTime() > nowMs) {
    return { eligible: false, reason: 'backoff', inStockCount, numericInStockCount };
  }

  // 8. No in-stock products
  if (inStockCount === 0) {
    return { eligible: false, reason: 'no-in-stock', inStockCount, numericInStockCount };
  }

  // 9. Collapse variants or zero numeric variant ids
  const isCollapsedCartWatch = COLLAPSED_CART_WATCHES.includes(watch.id);
  const hasCollapsedProductRecords = watchState?.products && Object.keys(watchState.products).some(k => k.startsWith('p:') && watchState.products[k].available === true);
  if (!isCollapsedCartWatch && (watch.collapse_variants === true || numericInStockCount === 0)) {
    return { eligible: false, reason: 'no-numeric-variant-id', inStockCount, numericInStockCount };
  }
  if (isCollapsedCartWatch && !hasCollapsedProductRecords) {
    return { eligible: false, reason: 'no-numeric-variant-id', inStockCount, numericInStockCount };
  }

  return { eligible: true, reason: null, inStockCount, numericInStockCount };
}

function getWatchOrigin(watch, watchState) {
  if (watchState?.products) {
    for (const [, rec] of Object.entries(watchState.products)) {
      if (rec.available === true && (rec.url || rec.product_url)) {
        try { return new URL(rec.url || rec.product_url).origin; } catch {}
      }
    }
  }
  try { return new URL(watch.url).origin; } catch { return null; }
}

export function build3hCartQueue({
  watches,
  state,
  nowMs = Date.now(),
  maxPerHost = 15,
  maxTotal = 120,
  robotsAllowedByOrigin = null,
  collapsedVariantsByWatch = null
}) {
  const includedWatches = [];
  const excludedWatches = [];
  const hostItems = new Map();

  for (const watch of watches) {
    const watchState = state[watch.id];
    const classification = classifyWatchFor3hCart(watch, watchState, nowMs);
    if (!classification.eligible) {
      excludedWatches.push({
        watchId: watch.id,
        label: watch.label,
        reason: classification.reason,
        inStockCount: classification.inStockCount,
        numericInStockCount: classification.numericInStockCount
      });
      continue;
    }

    const origin = getWatchOrigin(watch, watchState);
    if (robotsAllowedByOrigin && origin && robotsAllowedByOrigin.get(origin) === false) {
      excludedWatches.push({
        watchId: watch.id,
        label: watch.label,
        reason: 'robots-disallow-cart',
        inStockCount: classification.inStockCount,
        numericInStockCount: classification.numericInStockCount
      });
      continue;
    }

    includedWatches.push({
      watchId: watch.id,
      label: watch.label,
      inStockCount: classification.inStockCount,
      numericInStockCount: classification.numericInStockCount
    });

    if (!watchState?.products) continue;

    const isCollapsedWatch = collapsedVariantsByWatch?.has(watch.id);
    const collapsedMap = isCollapsedWatch ? collapsedVariantsByWatch.get(watch.id) : null;

    if (isCollapsedWatch && collapsedMap) {
      for (const [pid, variantIds] of collapsedMap.entries()) {
        const rec = watchState.products[pid];
        if (!rec || rec.available !== true) continue;

        let itemOrigin = origin;
        let itemHost = null;
        try {
          const u = new URL(rec.url || rec.product_url || watch.url);
          itemOrigin = u.origin;
          itemHost = u.host;
        } catch {
          try { itemHost = new URL(watch.url).host; } catch {}
        }
        if (!itemOrigin || !itemHost) continue;

        const item = { watchId: watch.id, pid, variantIds, origin: itemOrigin, host: itemHost, rec, watch, collapsed: true };
        if (!hostItems.has(itemHost)) hostItems.set(itemHost, []);
        hostItems.get(itemHost).push(item);
      }
    } else {
      for (const [pid, rec] of Object.entries(watchState.products)) {
        if (rec.available !== true) continue;
        if (typeof rec.qty === 'number') continue;
        if (!/^\d+$/.test(pid)) continue;

        let itemOrigin = origin;
        let itemHost = null;
        try {
          const u = new URL(rec.url || rec.product_url || watch.url);
          itemOrigin = u.origin;
          itemHost = u.host;
        } catch {
          try { itemHost = new URL(watch.url).host; } catch {}
        }
        if (!itemOrigin || !itemHost) continue;

        const item = { watchId: watch.id, pid, variantId: pid, origin: itemOrigin, host: itemHost, rec, watch };
        if (!hostItems.has(itemHost)) hostItems.set(itemHost, []);
        hostItems.get(itemHost).push(item);
      }
    }
  }

  for (const items of hostItems.values()) {
    items.sort((a, b) => {
      const aTime = a.rec.qty_cart_at ? new Date(a.rec.qty_cart_at).getTime() : 0;
      const bTime = b.rec.qty_cart_at ? new Date(b.rec.qty_cart_at).getTime() : 0;
      return aTime - bTime;
    });
  }

  const hostQueues = new Map();
  for (const [host, items] of hostItems.entries()) {
    hostQueues.set(host, items.slice(0, maxPerHost));
  }

  const queue = [];
  const hosts = Array.from(hostQueues.keys());
  let round = 0;
  while (queue.length < maxTotal && hosts.length > 0) {
    let added = false;
    for (const host of hosts) {
      const items = hostQueues.get(host);
      if (items && items.length > 0) {
        queue.push(items.shift());
        added = true;
        if (queue.length >= maxTotal) break;
      }
    }
    if (!added) break;
    round++;
  }

  return { queue, includedWatches, excludedWatches };
}

export async function loadCollapsedVariants(watch, watchState, fetchImpl = globalThis.fetch) {
  const origin = new URL(watch.url).origin;
  const handleToVariants = new Map();
  let page = 1;
  const maxPages = 10;
  while (page <= maxPages) {
    const url = `${origin}/products.json?limit=250&page=${page}`;
    try {
      const res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT } });
      if (!res.ok) break;
      const data = await res.json();
      const products = data.products || [];
      for (const product of products) {
        const handle = product.handle;
        const variants = (product.variants || [])
          .filter(v => v.available === true)
          .map(v => String(v.id));
        if (variants.length > 0) {
          handleToVariants.set(handle, variants);
        }
      }
      if (products.length < 250) break;
      page++;
    } catch {
      break;
    }
  }

  const result = new Map();
  if (watchState?.products) {
    for (const [pid, rec] of Object.entries(watchState.products)) {
      if (!pid.startsWith('p:') || rec.available !== true) continue;
      let handle = null;
      try {
        const u = new URL(rec.product_url || rec.url || watch.url);
        const path = u.pathname;
        const match = path.match(/\/products\/([^/?#]+)/);
        if (match) handle = match[1];
      } catch {}
      if (handle && handleToVariants.has(handle)) {
        result.set(pid, handleToVariants.get(handle));
      }
    }
  }
  return result;
}

export async function run3hCartPass({
  watches,
  state,
  nowMs = Date.now(),
  fetchImpl = globalThis.fetch,
  sleep = (ms) => new Promise(r => setTimeout(r, ms)),
  dryRun = false,
  checkRobots = true,
  maxPerHost = 15,
  maxTotal = 120,
  hostDelayMs = 3000,
  budgetMs = 600000,
  log = () => {}
}) {
  let robotsAllowedByOrigin = null;
  const robotsChecked = {};
  if (checkRobots) {
    robotsAllowedByOrigin = new Map();
    const candidateOrigins = new Set();
    for (const watch of watches) {
      const cls = classifyWatchFor3hCart(watch, state[watch.id], nowMs);
      if (!cls.eligible) continue;
      const origin = getWatchOrigin(watch, state[watch.id]);
      if (origin) candidateOrigins.add(origin);
    }
    for (const origin of candidateOrigins) {
      const result = await checkRobotsAllowsCart(origin, fetchImpl);
      robotsAllowedByOrigin.set(origin, result.allowed);
      robotsChecked[origin] = result;
      if (!result.allowed) {
        log(`[robots] skipping ${origin}: ${result.reason}`);
      }
    }
  }

  const collapsedVariantsByWatch = new Map();
  for (const watch of watches) {
    if (!COLLAPSED_CART_WATCHES.includes(watch.id)) continue;
    const cls = classifyWatchFor3hCart(watch, state[watch.id], nowMs);
    if (!cls.eligible) continue;
    const variantsMap = await loadCollapsedVariants(watch, state[watch.id], fetchImpl);
    if (variantsMap.size > 0) {
      collapsedVariantsByWatch.set(watch.id, variantsMap);
    }
  }

  const { queue, includedWatches, excludedWatches } = build3hCartQueue({
    watches,
    state,
    nowMs,
    maxPerHost,
    maxTotal,
    robotsAllowedByOrigin,
    collapsedVariantsByWatch
  });

  if (dryRun) {
    const queuedByWatch = {};
    for (const item of queue) {
      if (!queuedByWatch[item.watchId]) {
        queuedByWatch[item.watchId] = { products: 0, probes: 0 };
      }
      queuedByWatch[item.watchId].products++;
      if (item.collapsed) {
        queuedByWatch[item.watchId].probes += item.variantIds.length;
      } else {
        queuedByWatch[item.watchId].probes += 1;
      }
    }
    log(`DRYRUN: ${includedWatches.length} watches, ${queue.length} cart probes queued (0 cart requests sent)`);
    return {
      dryRun: true,
      queued: queue.length,
      done: 0,
      cleanup_failures: 0,
      includedWatches,
      excludedWatches,
      robotsChecked,
      results: [],
      touchedWatchIds: [],
      queuedByWatch
    };
  }

  const results = [];
  let cleanup_failures = 0;
  const hostLastRequest = new Map();
  const startTime = Date.now();
  const blockedHosts = new Set();
  const touchedWatchIds = new Set();

  for (const entry of queue) {
    if (Date.now() - startTime > budgetMs) {
      log('Budget exceeded, stopping');
      break;
    }

    if (blockedHosts.has(entry.host)) {
      continue;
    }

    const lastReq = hostLastRequest.get(entry.host) || 0;
    const wait = Math.max(0, hostDelayMs - (Date.now() - lastReq));
    if (wait > 0) await sleep(wait);

    const watch = watches.find(w => w.id === entry.watchId);
    const maxRequests = watch?.cart_qty?.max_requests || 6;

    if (entry.collapsed) {
      const rec = state[entry.watchId]?.products?.[entry.pid];
      if (!rec) continue;
      touchedWatchIds.add(entry.watchId);

      let anyBlocked = false;
      let anyError = false;
      let sumQty = 0;
      let probedCount = 0;
      let unboundedCount = 0;

      for (const variantId of entry.variantIds) {
        if (Date.now() - startTime > budgetMs) {
          log('Budget exceeded, stopping');
          break;
        }
        if (blockedHosts.has(entry.host)) {
          break;
        }

        const variantLastReq = hostLastRequest.get(entry.host) || 0;
        const variantWait = Math.max(0, hostDelayMs - (Date.now() - variantLastReq));
        if (variantWait > 0) await sleep(variantWait);

        const probeResult = await probeShopifyCart({
          origin: entry.origin,
          variantId,
          fetchImpl,
          maxRequests,
          dryRun: false,
          log
        });

        hostLastRequest.set(entry.host, Date.now());

        results.push({ watchId: entry.watchId, pid: entry.pid, variantId, ...probeResult });

        if (probeResult.status === 'ok' && typeof probeResult.qty === 'number') {
          sumQty += probeResult.qty;
          probedCount++;
        } else if (probeResult.status === 'unbounded') {
          unboundedCount++;
        } else if (probeResult.status === 'blocked') {
          anyBlocked = true;
        } else if (probeResult.status === 'error') {
          anyError = true;
        }
        if (!probeResult.cleanup_ok) cleanup_failures++;

        if (anyBlocked) {
          const meta = state[entry.watchId].cart_meta || (state[entry.watchId].cart_meta = {});
          meta.backoff_until = new Date(nowMs + 24 * 3600 * 1000).toISOString();
          meta.blocks = (meta.blocks || 0) + 1;
          if (meta.blocks >= 2) {
            meta.disabled_reason = 'auto-disabled after 2 consecutive blocks';
          }
          blockedHosts.add(entry.host);
          break;
        }
      }

      if (anyBlocked) {
        rec.qty_cart_status = 'blocked';
      } else if (!anyError && probedCount + unboundedCount === entry.variantIds.length && probedCount > 0) {
        rec.qty_cart = sumQty;
        rec.qty_cart_at = new Date(nowMs).toISOString();
        rec.qty_cart_status = 'ok';
        delete rec.cart_pending;
        if (unboundedCount > 0) {
          rec.qty_cart_unbounded = unboundedCount;
        } else {
          delete rec.qty_cart_unbounded;
        }
        const meta = state[entry.watchId].cart_meta || (state[entry.watchId].cart_meta = {});
        meta.blocks = 0;
      } else if (!anyError && probedCount + unboundedCount === entry.variantIds.length && probedCount === 0 && unboundedCount > 0) {
        delete rec.qty_cart;
        delete rec.qty_cart_unbounded;
        rec.qty_cart_status = 'unbounded';
        delete rec.cart_pending;
      } else {
        if (typeof rec.qty_cart !== 'number') {
          rec.qty_cart_status = 'incomplete';
        }
      }
    } else {
      const lastReq = hostLastRequest.get(entry.host) || 0;
      const wait = Math.max(0, hostDelayMs - (Date.now() - lastReq));
      if (wait > 0) await sleep(wait);

      const probeResult = await probeShopifyCart({
        origin: entry.origin,
        variantId: entry.variantId,
        fetchImpl,
        maxRequests,
        dryRun: false,
        log
      });

      hostLastRequest.set(entry.host, Date.now());

      const rec = state[entry.watchId]?.products?.[entry.pid];
      if (!rec) continue;
      touchedWatchIds.add(entry.watchId);

      if (probeResult.status === 'ok') {
        rec.qty_cart = probeResult.qty;
        rec.qty_cart_at = new Date(nowMs).toISOString();
        rec.qty_cart_status = 'ok';
        delete rec.cart_pending;
        const meta = state[entry.watchId].cart_meta || (state[entry.watchId].cart_meta = {});
        meta.blocks = 0;
      } else if (probeResult.status === 'unbounded') {
        rec.qty_cart_status = 'unbounded';
        delete rec.qty_cart;
        delete rec.cart_pending;
      } else if (probeResult.status === 'blocked') {
        rec.qty_cart_status = 'blocked';
        const meta = state[entry.watchId].cart_meta || (state[entry.watchId].cart_meta = {});
        meta.backoff_until = new Date(nowMs + 24 * 3600 * 1000).toISOString();
        meta.blocks = (meta.blocks || 0) + 1;
        if (meta.blocks >= 2) {
          meta.disabled_reason = 'auto-disabled after 2 consecutive blocks';
        }
        blockedHosts.add(entry.host);
      } else if (probeResult.status === 'error') {
        rec.qty_cart_status = 'error';
      }
      if (!probeResult.cleanup_ok) cleanup_failures++;

      results.push({ watchId: entry.watchId, pid: entry.pid, ...probeResult });
    }
  }

  return {
    dryRun: false,
    queued: queue.length,
    done: results.length,
    cleanup_failures,
    includedWatches,
    excludedWatches,
    robotsChecked,
    results,
    touchedWatchIds: Array.from(touchedWatchIds)
  };
}

export function syncStockNowAndHistory({ watches, state, restocksData, history, touchedWatchIds, nowMs = Date.now() }) {
  let stockNowChanged = false;
  let historyChanged = false;

  for (const watchId of touchedWatchIds) {
    const watchState = state[watchId];
    if (!watchState?.products) continue;

    // Build lookup by url and name for matching stock_now items
    const byUrl = new Map();
    const byName = new Map();
    for (const [, rec] of Object.entries(watchState.products)) {
      if (rec.available !== true) continue;
      if (rec.url) byUrl.set(rec.url, rec);
      if (rec.name) byName.set(rec.name, rec);
    }

    if (restocksData?.stock_now?.[watchId]?.items) {
      for (const item of restocksData.stock_now[watchId].items) {
        const rec = (item.url && byUrl.get(item.url)) || (item.name && byName.get(item.name));
        if (!rec) continue;
        if (typeof rec.qty !== 'number' && typeof rec.qty_cart === 'number') {
          if (item.qty !== rec.qty_cart || item.qty_source !== 'cart' || item.qty_at !== rec.qty_cart_at || item.qty_variants !== 1) {
            item.qty = rec.qty_cart;
            item.qty_variants = 1;
            item.qty_source = 'cart';
            item.qty_at = rec.qty_cart_at;
            stockNowChanged = true;
          }
        }
      }
    }

    // Group in-stock variants by product key (matching check-restocks.mjs) and record cart counts with source 'c'
    const byProduct = new Map();
    for (const [pid, rec] of Object.entries(watchState.products)) {
      if (rec.available !== true) continue;
      const key = rec.product || rec.name || rec.product_url || rec.url || pid;
      const g = byProduct.get(key) || { qty: 0, missing: false, hasCart: false };
      if (typeof rec.qty === 'number' && rec.qty > 0) {
        g.qty += rec.qty;
      } else if (typeof rec.qty_cart === 'number' && rec.qty_cart > 0) {
        g.qty += rec.qty_cart;
        g.hasCart = true;
      } else {
        g.missing = true;
      }
      byProduct.set(key, g);
    }

    for (const [key, g] of byProduct) {
      if (g.missing || !g.hasCart) continue;
      if (appendQtyHistory(history, watchId, key, g.qty, 'c', nowMs, HEARTBEAT_MS.c)) {
        historyChanged = true;
      }
    }
  }

  return { stockNowChanged, historyChanged };
}

async function readJSON(filePath, fallback) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

async function main() {
  const args = process.argv.slice(2);
  let dryRun = false;
  let checkRobots = true;
  let maxPerHost = 15;
  let maxTotal = 120;

  for (const arg of args) {
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--no-robots') checkRobots = false;
    else if (arg.startsWith('--max-per-host=')) maxPerHost = parseInt(arg.split('=')[1], 10) || maxPerHost;
    else if (arg.startsWith('--max-total=')) maxTotal = parseInt(arg.split('=')[1], 10) || maxTotal;
  }

  const restocksData = await readJSON(RESTOCKS_FILE, { watch: [], stock_now: {} });
  const stateFile = await readJSON(STATE_FILE, { watches: {} });
  const history = await readJSON(HISTORY_FILE, {});
  const watches = restocksData.watch || [];
  const state = stateFile.watches || {};
  const nowMs = Date.now();

  const summary = await run3hCartPass({
    watches,
    state,
    nowMs,
    dryRun,
    checkRobots,
    maxPerHost,
    maxTotal,
    log: (m) => console.error(m)
  });

  let stateChanged = false;
  let stockNowChanged = false;
  let historyChanged = false;

  if (!dryRun && summary.touchedWatchIds.length > 0) {
    const sync = syncStockNowAndHistory({
      watches,
      state,
      restocksData,
      history,
      touchedWatchIds: summary.touchedWatchIds,
      nowMs
    });
    stockNowChanged = sync.stockNowChanged;
    historyChanged = sync.historyChanged;

    const stateOut = JSON.stringify({ watches: state }, null, 2) + '\n';
    const statePrev = await readFile(STATE_FILE, 'utf8').catch(() => null);
    if (stateOut !== statePrev) {
      await writeFile(STATE_FILE, stateOut);
      stateChanged = true;
    }
    if (stockNowChanged) {
      // Same publish gate as the restock check; fails closed (keeps the last good public file).
      let gated = null;
      try {
        gated = await gateRestocks(restocksData);
      } catch (e) {
        console.error('Map-only gate failed, public data/restocks.json not written: ' + (e && e.message));
        process.exitCode = 1;
      }
      if (gated) await writeFile(RESTOCKS_FILE, JSON.stringify(gated, null, 2) + '\n');
    }
    if (historyChanged) {
      await writeFile(HISTORY_FILE, JSON.stringify(history) + '\n');
    }
  }

  console.log(JSON.stringify({
    dryRun: summary.dryRun,
    checkRobots,
    maxPerHost,
    maxTotal,
    queued: summary.queued,
    done: summary.done,
    cleanup_failures: summary.cleanup_failures,
    includedWatches: summary.includedWatches,
    excludedWatches: summary.excludedWatches,
    robotsChecked: summary.robotsChecked,
    stateChanged,
    stockNowChanged,
    historyChanged,
    queuedByWatch: summary.queuedByWatch
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
