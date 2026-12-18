/**
 * Qty Extractors - Pure HTML extractors for exact stock counts from product pages.
 *
 * Return contract for every extractor (html, ctx) -> result:
 *   ctx = { variantIds: Set<string>, availableIds: Set<string> }
 *   - null  = marker/data not found on page at all (or JSON failed to parse). Never throw.
 *   - {}    = marker found but no usable positive counts (skip quietly).
 *   - { key -> positive integer }  Keys are Shopify variant ids (strings) or 'product' for BigCommerce.
 *
 * Shared sanity rule: only keep counts where validQty(n) is true (1..10000 integer).
 * For Shopify extractors: also require key in ctx.variantIds AND ctx.availableIds.
 */

export function validQty(n) {
  return Number.isInteger(n) && n >= 1 && n <= 10000;
}

export function extractBalanced(text, startIdx) {
  if (startIdx < 0 || startIdx >= text.length) return null;
  const openChar = text[startIdx];
  if (openChar !== '{' && openChar !== '[') return null;

  const stack = [];
  let inString = false;
  let escape = false;

  for (let i = startIdx; i < text.length; i++) {
    const ch = text[i];

    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === '\\') {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{' || ch === '[') {
      stack.push(ch);
    } else if (ch === '}' || ch === ']') {
      if (stack.length === 0) return null;
      const open = stack.pop();
      if ((open === '{' && ch !== '}') || (open === '[' && ch !== ']')) {
        return null;
      }
      if (stack.length === 0) {
        return text.slice(startIdx, i + 1);
      }
    }
  }
  return null;
}

function extractBcStencil(html, ctx) {
  try {
    const marker = '"product_attributes":';
    const idx = html.indexOf(marker);
    if (idx === -1) return null;

    const braceIdx = html.indexOf('{', idx + marker.length);
    if (braceIdx === -1) return null;

    const balanced = extractBalanced(html, braceIdx);
    if (!balanced) return null;

    const pa = JSON.parse(balanced);

    if (html.includes('data-product-attribute="') || html.includes('name="attribute[')) {
      return {};
    }

    if (pa.instock !== true) return {};
    if (pa.purchasable === false) return {};
    if (pa.unlimited_backorder === true) return {};
    if (pa.available_for_backorder != null && pa.available_for_backorder !== 0) return {};

    let count = null;
    if (validQty(pa.available_to_sell)) {
      count = pa.available_to_sell;
    } else if (validQty(pa.stock)) {
      count = pa.stock;
    } else {
      return {};
    }

    return { product: count };
  } catch {
    return null;
  }
}

function extractMagnusEnterprise(html, ctx) {
  try {
    const qtyMarker = '"variantInventoryQuantity"';
    const qtyIdx = html.indexOf(qtyMarker);
    if (qtyIdx === -1) {
      if (html.includes('ShopifyAnalytics')) return {};
      return null;
    }

    const qtyArrayMatch = html.slice(qtyIdx).match(/"variantInventoryQuantity"\s*:\s*(\[[\s\S]*?\])/);
    if (!qtyArrayMatch) return {};
    const qtyArray = JSON.parse(qtyArrayMatch[1]);

    const policyMarker = '"variantInventoryPolicy"';
    const policyIdx = html.indexOf(policyMarker, qtyIdx);
    if (policyIdx === -1) return {};
    const policyArrayMatch = html.slice(policyIdx).match(/"variantInventoryPolicy"\s*:\s*(\[[\s\S]*?\])/);
    if (!policyArrayMatch) return {};
    const policyArray = JSON.parse(policyArrayMatch[1]);

    const variantsMarker = '"variants"';
    const variantsIdx = html.lastIndexOf(variantsMarker, qtyIdx);
    if (variantsIdx === -1) return {};
    const braceIdx = html.indexOf('[', variantsIdx + variantsMarker.length);
    if (braceIdx === -1) return {};
    const balanced = extractBalanced(html, braceIdx);
    if (!balanced) return {};
    const variants = JSON.parse(balanced);

    if (!Array.isArray(variants) || variants.length !== qtyArray.length) return {};

    const result = {};
    for (let i = 0; i < variants.length; i++) {
      const variant = variants[i];
      const qty = qtyArray[i];
      const policy = policyArray[i];

      if (!variant || typeof variant.id === 'undefined') continue;
      if (policy === 'continue') continue;
      if (!validQty(qty)) continue;

      const key = String(variant.id);
      if (ctx.variantIds.has(key) && ctx.availableIds.has(key)) {
        result[key] = qty;
      }
    }
    return result;
  } catch {
    return null;
  }
}

function extractShopifyProductJson(html, ctx) {
  try {
    const regex = /<script[^>]*id="ProductJson-[^"]*"[^>]*>([\s\S]*?)<\/script>/;
    const match = html.match(regex);
    if (!match) return null;

    const content = match[1].trim();
    if (!content) return null;

    const data = JSON.parse(content);
    if (!data || !Array.isArray(data.variants)) return {};

    const result = {};
    for (const v of data.variants) {
      if (!v.inventory_management) continue;
      if (v.inventory_policy === 'continue') continue;
      if (v.available !== true) continue;
      if (!validQty(v.inventory_quantity)) continue;

      const key = String(v.id);
      if (ctx.variantIds.has(key) && ctx.availableIds.has(key)) {
        result[key] = v.inventory_quantity;
      }
    }
    return result;
  } catch {
    return null;
  }
}

function extractRez(html, ctx) {
  try {
    const qtyRegex = /inventoryQuantityByVariantId:\s*\{([^}]*)\}/;
    const qtyMatch = html.match(qtyRegex);
    if (!qtyMatch) return null;

    const availRegex = /availableByVariantId:\s*\{([^}]*)\}/;
    const availMatch = html.match(availRegex);

    const qtyPairs = {};
    const qtyPairRegex = /"(\d+)"\s*:\s*(-?\d+|true|false)/g;
    let m;
    while ((m = qtyPairRegex.exec(qtyMatch[1])) !== null) {
      qtyPairs[m[1]] = Number(m[2]);
    }

    const availPairs = {};
    if (availMatch) {
      const availPairRegex = /"(\d+)"\s*:\s*(true|false)/g;
      while ((m = availPairRegex.exec(availMatch[1])) !== null) {
        availPairs[m[1]] = m[2] === 'true';
      }
    }

    const result = {};
    for (const [vid, qty] of Object.entries(qtyPairs)) {
      if (availMatch && availPairs[vid] !== true) continue;
      if (!validQty(qty)) continue;
      if (ctx.variantIds.has(vid) && ctx.availableIds.has(vid)) {
        result[vid] = qty;
      }
    }
    return result;
  } catch {
    return null;
  }
}

function extractBisConfig(html, ctx) {
  try {
    const marker = '_BISConfig.product = ';
    const idx = html.indexOf(marker);
    if (idx === -1) return null;

    const braceIdx = html.indexOf('{', idx + marker.length);
    if (braceIdx === -1) return null;

    const balanced = extractBalanced(html, braceIdx);
    if (!balanced) return null;

    const product = JSON.parse(balanced);
    if (!product || !Array.isArray(product.variants)) return {};

    const assignRegex = /_BISConfig\.product\.variants\[(\d+)\]\[['"]inventory_quantity['"]\]\s*=\s*(-?\d+)/g;
    const assignments = [];
    let m;
    while ((m = assignRegex.exec(html)) !== null) {
      assignments.push({ index: Number(m[1]), qty: Number(m[2]) });
    }

    if (assignments.length === 0) return {};

    const result = {};
    for (const { index, qty } of assignments) {
      const variant = product.variants[index];
      if (!variant || variant.available !== true) continue;
      if (!validQty(qty)) continue;

      const key = String(variant.id);
      if (ctx.variantIds.has(key) && ctx.availableIds.has(key)) {
        result[key] = qty;
      }
    }
    return result;
  } catch {
    return null;
  }
}

export const EXTRACTORS = {
  'bc-stencil': extractBcStencil,
  'magnus-enterprise': extractMagnusEnterprise,
  'shopify-productjson': extractShopifyProductJson,
  'rez': extractRez,
  'bis-config': extractBisConfig
};

// --- Polite cached HTML quantity engine ---

// Constants
const PAGE_CAP_TOTAL = 25;
const CAP_MAKER = 12;
const CAP_RETAILER = 8;
const PACE_MAKER_MS = 750;
const PACE_RETAILER_MS = 1000;
const FETCH_TIMEOUT_MS = 15000;
const MAX_BYTES = 2 * 1024 * 1024;
const PASS_BUDGET_MS = 4 * 60 * 1000;
const TTL_MAKER_MS = 1 * 60 * 60 * 1000;
const TTL_RETAILER_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = 48 * 60 * 60 * 1000;
const BACKOFF_MS = 6 * 60 * 60 * 1000;
const UA = 'Mozilla/5.0 (compatible; MachinedPensStockWatch/1.0; +https://machinedpens.github.io/)';

/**
 * Carry over cached qty fields from savedProducts to products for available items.
 * Only copies qty/qty_variants when the saved qty_ok_at is within KEEP_MS and qty is valid.
 * Never touches records that are not available.
 */
export function carryOverQty(products, savedProducts, nowMs) {
  for (const pid of Object.keys(products)) {
    const rec = products[pid];
    const saved = savedProducts?.[pid];
    if (!rec || rec.available !== true) continue;
    if (!saved || saved.available !== true) continue;

    // Always carry over timestamps when present
    if (saved.qty_checked_at) rec.qty_checked_at = saved.qty_checked_at;
    if (saved.qty_ok_at) rec.qty_ok_at = saved.qty_ok_at;

    // Carry over qty/qty_variants only if fresh enough and valid
    const okAt = saved.qty_ok_at ? Date.parse(saved.qty_ok_at) : NaN;
    if (Number.isFinite(okAt) && nowMs - okAt <= KEEP_MS && validQty(saved.qty)) {
      rec.qty = saved.qty;
      if (saved.qty_variants != null) rec.qty_variants = saved.qty_variants;
    }
  }
}

/**
 * Sleep helper using provided sleepImpl or setTimeout fallback.
 */
function sleep(ms, sleepImpl) {
  if (sleepImpl) return sleepImpl(ms);
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Fetch HTML with streaming byte limit, timeout, and polite headers.
 * Returns { html: string|null, blocked: boolean, error: string|null }.
 */
async function fetchHtml(url, fetchImpl, log) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: {
        'User-Agent': UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      },
      redirect: 'follow',
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (res.status === 429 || res.status === 403) {
      return { html: null, blocked: true, error: `HTTP ${res.status}` };
    }
    if (!res.ok) {
      return { html: null, blocked: false, error: `HTTP ${res.status}` };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let bytesRead = 0;
    let html = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytesRead += value.length;
      if (bytesRead > MAX_BYTES) {
        return { html: null, blocked: false, error: 'too large' };
      }
      html += decoder.decode(value, { stream: true });
    }
    html += decoder.decode();
    return { html, blocked: false, error: null };
  } catch (e) {
    clearTimeout(timeoutId);
    if (e.name === 'AbortError' || e.name === 'TimeoutError') {
      return { html: null, blocked: false, error: 'timeout' };
    }
    return { html: null, blocked: false, error: String(e) };
  }
}

/**
 * Build page queues for a shop.
 * Returns array of page objects: { url, pids, lastChecked, minQty, priority }.
 */
function buildPageQueue(watch, products, savedProducts, nowMs) {
  const isRetailer = watch.retailer === true;
  const method = watch.check?.method;
  const pagesMap = new Map(); // url -> { url, pids: Set, records: [] }

  // Group records into pages
  for (const [pid, rec] of Object.entries(products)) {
    if (rec.available !== true) continue;
    const pageUrl = (method === 'bigcommerce-category' || method === 'dlt-pens-json')
      ? rec.url
      : rec.product_url;
    if (!pageUrl) continue;

    let page = pagesMap.get(pageUrl);
    if (!page) {
      page = { url: pageUrl, pids: new Set(), records: [] };
      pagesMap.set(pageUrl, page);
    }
    page.pids.add(pid);
    page.records.push(rec);
  }

  const pages = [];
  for (const page of pagesMap.values()) {
    const pids = Array.from(page.pids);
    // lastChecked = max of qty_checked_at across pids
    let lastChecked = 0;
    for (const pid of pids) {
      const t = products[pid].qty_checked_at ? Date.parse(products[pid].qty_checked_at) : NaN;
      if (Number.isFinite(t) && t > lastChecked) lastChecked = t;
    }
    // minQty = min of qty across pids that have it
    let minQty = Infinity;
    for (const pid of pids) {
      const q = products[pid].qty;
      if (validQty(q) && q < minQty) minQty = q;
    }

    // Determine priority
    let priority = 3; // default: fresh
    // Priority 1: newly in stock or variants changed
    let newlyInStock = false;
    let variantsChanged = false;
    for (const pid of pids) {
      const saved = savedProducts?.[pid];
      if (saved?.available !== true) {
        newlyInStock = true;
        break;
      }
    }
    if (!newlyInStock) {
      // Compare available pid sets
      const savedPids = new Set();
      for (const [spid, srec] of Object.entries(savedProducts || {})) {
        if (srec.available === true && srec.product_url === page.url) {
          savedPids.add(spid);
        }
      }
      if (savedPids.size !== pids.length || ![...pids].every(p => savedPids.has(p))) {
        variantsChanged = true;
      }
    }
    if (newlyInStock || variantsChanged) {
      priority = 1;
    } else if (lastChecked === 0) {
      priority = 2;
    } else {
      const ttl = isRetailer ? TTL_RETAILER_MS : TTL_MAKER_MS;
      const effectiveTtl = (minQty !== Infinity && minQty <= 3) ? ttl / 2 : ttl;
      if (nowMs - lastChecked >= effectiveTtl) {
        priority = 3;
      } else {
        continue; // fresh, not scheduled
      }
    }

    pages.push({ url: page.url, pids, lastChecked, minQty, priority });
  }

  // Sort by priority asc, then minQty asc (Infinity last), then lastChecked asc (oldest first)
  pages.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    // Priority 1 (newly in stock/changed) already handled above
    // For priority 2 and 3: lowest minQty first, Infinity last
    const minQtyA = a.minQty === Infinity ? Number.MAX_SAFE_INTEGER : a.minQty;
    const minQtyB = b.minQty === Infinity ? Number.MAX_SAFE_INTEGER : b.minQty;
    if (minQtyA !== minQtyB) return minQtyA - minQtyB;
    return a.lastChecked - b.lastChecked;
  });
  return pages;
}

/**
 * Run extractor on HTML for a page's pids.
 * Returns { results: object pid->count|null, extractError: boolean }.
 */
function runExtractor(extractorName, html, pids) {
  const extractor = EXTRACTORS[extractorName];
  if (!extractor) return { results: null, extractError: true };

  const variantIds = new Set(pids.map(String));
  const availableIds = new Set(pids.map(String));
  const ctx = { variantIds, availableIds };

  try {
    const result = extractor(html, ctx);
    if (result === null) return { results: null, extractError: true };
    // Normalize: ensure keys are strings, values are validQty
    const normalized = {};
    for (const [k, v] of Object.entries(result)) {
      if (validQty(v)) normalized[String(k)] = v;
    }
    return { results: normalized, extractError: false };
  } catch {
    return { results: null, extractError: true };
  }
}

/**
 * Main entry: run HTML quantity pass across all jobs.
 */
export async function runHtmlQtyPass(jobs, opts = {}) {
  const now = opts.now ?? Date.now();
  const log = opts.log ?? (() => {});
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleepImpl = opts.sleepImpl;

  const stats = {
    fetched: 0,
    extracted: 0,
    empty: 0,
    extractFailures: 0,
    fetchFailures: 0,
    perShop: {},
    elapsedMs: 0
  };

  const startTime = Date.now();

  try {
    // Prepare per-shop queues and state
    const shopQueues = new Map(); // watchId -> { watch, pages, index, cap, paceMs, lastRequestAt, consecutiveFailures, stopped, stopReason, fetchedThisRun, nullsThisRun, blocksThisRun }
    const shopMeta = new Map(); // watchId -> meta (mutated)

    for (const job of jobs) {
      const { watchId, watch, products, savedProducts, meta } = job;
      shopMeta.set(watchId, meta);

      // Check backoff/degraded
      const backoffUntil = meta.qty_backoff_until ? Date.parse(meta.qty_backoff_until) : NaN;
      const degradedUntil = meta.qty_degraded_until ? Date.parse(meta.qty_degraded_until) : NaN;
      if (Number.isFinite(backoffUntil) && backoffUntil > now) {
        log(`[qty] ${watchId}: skipped (backoff until ${meta.qty_backoff_until})`);
        continue;
      }
      if (Number.isFinite(degradedUntil) && degradedUntil > now) {
        // Degraded: delete qty fields from all records
        for (const rec of Object.values(products)) {
          delete rec.qty;
          delete rec.qty_variants;
        }
        log(`[qty] ${watchId}: skipped (degraded until ${meta.qty_degraded_until})`);
        continue;
      }

      // Unknown extractor
      if (!EXTRACTORS[watch.qty_source]) {
        log(`[qty] ${watchId}: skipped (unknown extractor ${watch.qty_source})`);
        continue;
      }

      const pages = buildPageQueue(watch, products, savedProducts, now);
      if (pages.length === 0) continue;

      const isRetailer = watch.retailer === true;
      shopQueues.set(watchId, {
        watch,
        pages,
        index: 0,
        cap: isRetailer ? CAP_RETAILER : CAP_MAKER,
        paceMs: isRetailer ? PACE_RETAILER_MS : PACE_MAKER_MS,
        lastRequestAt: 0,
        consecutiveFailures: 0,
        stopped: false,
        stopReason: null,
        fetchedThisRun: 0,
        nullsThisRun: 0,
        blocksThisRun: 0,
        products: job.products
      });
      stats.perShop[watchId] = { fetched: 0, withCounts: 0, nulls: 0, errors: 0 };
    }

    // Round-robin scheduling
    const activeShops = Array.from(shopQueues.keys());
    let totalFetched = 0;
    let elapsed = 0;

    while (totalFetched < PAGE_CAP_TOTAL && activeShops.length > 0) {
      // Check budget
      elapsed = Date.now() - startTime;
      if (elapsed >= PASS_BUDGET_MS) break;

      // Sort shops by queue-head priority then oldest lastChecked
      activeShops.sort((a, b) => {
        const qa = shopQueues.get(a);
        const qb = shopQueues.get(b);
        const pa = qa.pages[qa.index];
        const pb = qb.pages[qb.index];
        if (!pa && !pb) return 0;
        if (!pa) return 1;
        if (!pb) return -1;
        if (pa.priority !== pb.priority) return pa.priority - pb.priority;
        return pa.lastChecked - pb.lastChecked;
      });

      let anyProgress = false;
      for (const watchId of activeShops) {
        if (totalFetched >= PAGE_CAP_TOTAL) break;
        elapsed = Date.now() - startTime;
        if (elapsed >= PASS_BUDGET_MS) break;

        const q = shopQueues.get(watchId);
        if (q.stopped || q.index >= q.pages.length || q.fetchedThisRun >= q.cap) continue;

        // Pace limiting
        const sinceLast = Date.now() - q.lastRequestAt;
        if (sinceLast < q.paceMs) {
          await sleep(q.paceMs - sinceLast, sleepImpl);
        }

        const page = q.pages[q.index];
        q.index++;
        q.lastRequestAt = Date.now();
        q.fetchedThisRun++;
        totalFetched++;
        stats.fetched++;
        stats.perShop[watchId].fetched++;
        anyProgress = true;

        // Fetch
        const { html, blocked, error } = await fetchHtml(page.url, fetchImpl, log);
        if (blocked) {
          q.stopped = true;
          q.stopReason = 'blocked';
          q.blocksThisRun++;
          stats.fetchFailures++;
          stats.perShop[watchId].errors++;
          log(`[qty] ${watchId}: blocked (${error})`);
          continue;
        }
        if (!html) {
          q.consecutiveFailures++;
          stats.fetchFailures++;
          stats.perShop[watchId].errors++;
          log(`[qty] ${watchId}: fetch failed (${error})`);
          if (q.consecutiveFailures >= 3) {
            q.stopped = true;
            q.stopReason = 'failures';
          }
          continue;
        }

        // Successful fetch
        q.consecutiveFailures = 0;

        // Extract
        const { results, extractError } = runExtractor(q.watch.qty_source, html, page.pids);
        const nowISO = new Date(now).toISOString();

        if (extractError) {
          stats.extractFailures++;
          stats.perShop[watchId].nulls++;
          q.nullsThisRun++;
          // Set qty_checked_at only
          for (const pid of page.pids) {
            q.products[pid].qty_checked_at = nowISO;
          }
          log(`[qty] ${watchId}: extract failed (null)`);
          continue;
        }

        // Result object (even empty)
        let anyCount = false;
        for (const pid of page.pids) {
          const rec = q.products[pid];
          rec.qty_checked_at = nowISO;
          rec.qty_ok_at = nowISO;
          const count = results[String(pid)] ?? (results.product && page.pids.length === 1 ? results.product : undefined);
          if (validQty(count)) {
            rec.qty = count;
            rec.qty_variants = 1;
            anyCount = true;
            stats.extracted++;
            stats.perShop[watchId].withCounts++;
          } else {
            delete rec.qty;
            delete rec.qty_variants;
            stats.empty++;
          }
        }
        log(`[qty] ${watchId}: ${page.url} -> ${anyCount ? 'ok' : 'empty'}`);
      }

      // Remove exhausted/stopped shops
      for (const watchId of [...activeShops]) {
        const q = shopQueues.get(watchId);
        if (q.stopped || q.index >= q.pages.length || q.fetchedThisRun >= q.cap) {
          const idx = activeShops.indexOf(watchId);
          if (idx >= 0) activeShops.splice(idx, 1);
        }
      }

      if (!anyProgress) break;
    }

    // Post-process per shop: backoff, degrade, cleanup meta
    for (const [watchId, q] of shopQueues.entries()) {
      const meta = shopMeta.get(watchId);
      const perShop = stats.perShop[watchId];

      // Stopped by block or 3 failures
      if (q.stopped && (q.stopReason === 'blocked' || q.stopReason === 'failures')) {
        meta.qty_stop_runs = (meta.qty_stop_runs || 0) + 1;
        if (meta.qty_stop_runs >= 2) {
          meta.qty_backoff_until = new Date(now + BACKOFF_MS).toISOString();
          meta.qty_stop_runs = 0;
        }
      } else if (q.fetchedThisRun > 0 && !q.stopped) {
        // At least one fetch succeeded and not stopped
        delete meta.qty_stop_runs;
      }

      // Degrade rule
      if (q.fetchedThisRun >= 4 && q.nullsThisRun / q.fetchedThisRun > 0.5) {
        meta.qty_degraded_until = new Date(now + BACKOFF_MS).toISOString();
        // Delete qty fields from all this shop's records
        for (const job of jobs) {
          if (job.watchId === watchId) {
            for (const rec of Object.values(job.products)) {
              delete rec.qty;
              delete rec.qty_variants;
            }
            break;
          }
        }
        log(`[qty] ${watchId}: degraded (nulls ${q.nullsThisRun}/${q.fetchedThisRun})`);
      }

      // Clean up expired backoff/degraded
      if (meta.qty_backoff_until && Date.parse(meta.qty_backoff_until) <= now) {
        delete meta.qty_backoff_until;
      }
      if (meta.qty_degraded_until && Date.parse(meta.qty_degraded_until) <= now) {
        delete meta.qty_degraded_until;
      }

      // Remove undefined keys
      for (const k of Object.keys(meta)) {
        if (meta[k] === undefined) delete meta[k];
      }
    }

    stats.elapsedMs = Date.now() - startTime;
    log(`[qty] pass done: fetched=${stats.fetched} extracted=${stats.extracted} empty=${stats.empty} extractFailures=${stats.extractFailures} fetchFailures=${stats.fetchFailures} elapsedMs=${stats.elapsedMs}`);
    return stats;
  } catch (e) {
    stats.elapsedMs = Date.now() - startTime;
    log(`[qty] pass error: ${e}`);
    return stats;
  }
}
