#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gateRestocks } from './map-only.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const RESTOCKS_FILE = resolve(ROOT, 'data', ['restocks', 'json'].join('.'));
const MAKERS_FILE = resolve(ROOT, 'makers.json');
const STATE_FILE = resolve(ROOT, 'data', 'push-state.json');

const PUSH_NOTIFY_URL = (process.env.PUSH_NOTIFY_URL || '').trim();
const PUSH_NOTIFY_SECRET = process.env.PUSH_NOTIFY_SECRET || '';
const DRY_RUN = process.argv.includes('--dry') || process.env.PUSH_DRY_RUN === '1';
const PUSH_NOW = process.env.PUSH_NOW ? new Date(process.env.PUSH_NOW).getTime() : null;
const PUSH_MAX_AGE_MIN = parseInt(process.env.PUSH_MAX_AGE_MIN || '120', 10);
const MAKER_SLUG_RE = /^[a-z0-9-]{1,60}$/;
const MAX_PUSH_URL_LEN = 500;

// The script always posts to <base>/notify. A secret that already ends in
// /notify (the old README) is accepted and not doubled.
function notifyEndpoint(raw) {
  let url = String(raw || '').trim().replace(/\/+$/, '');
  if (url.endsWith('/notify')) url = url.slice(0, -'/notify'.length).replace(/\/+$/, '');
  return `${url}/notify`;
}

function safePushUrl(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_PUSH_URL_LEN) {
    return '/stock-watch/#landed';
  }
  if (raw.startsWith('/') || raw.startsWith('https://')) return raw;
  return '/stock-watch/#landed';
}

// Oldest first, so a later slice(-500) keeps the most recent ids.
function remember(announced, events) {
  const ordered = events.slice().sort((a, b) => {
    const da = Date.parse(a.detected_at);
    const db = Date.parse(b.detected_at);
    const aTime = Number.isNaN(da) ? 0 : da;
    const bTime = Number.isNaN(db) ? 0 : db;
    if (aTime !== bTime) return aTime - bTime;
    return String(a.id).localeCompare(String(b.id));
  });
  for (const event of ordered) announced.add(event.id);
}

function persistAnnounced(stateExists, state, announced) {
  const newState = { announced: Array.from(announced).slice(-500) };
  const prev = Array.isArray(state.announced) ? state.announced : [];
  if (stateExists && JSON.stringify(newState.announced) === JSON.stringify(prev)) return false;
  saveJson(STATE_FILE, newState);
  return true;
}

function loadJson(path) {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8'));
}

function saveJson(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function getMakerName(makers, slug) {
  const maker = makers.find(m => m.slug === slug);
  return maker?.name || slug;
}

function formatPrice(price) {
  if (!price || typeof price.amount !== 'number') return '';
  const { amount, currency = 'USD' } = price;
  if (currency !== 'USD') return '';
  return amount % 1 === 0 ? `$${amount}` : `$${amount.toFixed(2).replace(/\.00$/, '')}`;
}

function truncate(str, maxLen) {
  if (str.length <= maxLen) return str;
  return str.slice(0, maxLen - 1).trimEnd() + '…';
}

async function postWithTimeout(url, options, timeoutMs = 30000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timeout);
  }
}

async function main() {
  // 1. Inactive check - exit BEFORE touching any file
  if (!DRY_RUN && (!PUSH_NOTIFY_URL || !PUSH_NOTIFY_SECRET)) {
    console.log('Push alerts inactive (PUSH_NOTIFY_URL / PUSH_NOTIFY_SECRET not set).');
    process.exit(0);
  }

  let restocksData = loadJson(RESTOCKS_FILE) || { watch: [], restocks: [] };
  // Alerts use the same map-only publish gate as the public data. If the gate fails, send nothing.
  try {
    restocksData = await gateRestocks(restocksData);
  } catch (e) {
    console.error('Map-only gate failed, no alerts sent: ' + (e && e.message));
    return;
  }
  const makersData = loadJson(MAKERS_FILE) || [];
  const makers = Array.isArray(makersData) ? makersData : (makersData.makers || []);

  let state = { announced: [] };
  const stateExists = existsSync(STATE_FILE);
  if (stateExists) {
    state = loadJson(STATE_FILE) || state;
  }

  const announced = new Set(state.announced || []);
  const now = PUSH_NOW ?? Date.now();
  const maxAgeMs = PUSH_MAX_AGE_MIN * 60 * 1000;

  // 2. Build watch lookup and direct shop set
  const watches = restocksData.watch || [];
  const watchById = new Map(watches.map(w => [w.id, w]));
  const hasDirectShop = new Set(
    watches
      .filter(w => !w.retailer)
      .map(w => w.maker_slug)
      .filter(Boolean)
  );

  // 3. Baseline: first run - mark all existing new/restock events as announced
  if (!stateExists) {
    const baselineEvents = (restocksData.restocks || [])
      .filter(e => e.type === 'new' || e.type === 'restock');

    if (DRY_RUN) {
      console.log(`Baseline: would mark ${baselineEvents.length} existing events as announced; nothing sent.`);
      process.exit(0);
    }

    remember(announced, baselineEvents);
    persistAnnounced(false, state, announced);
    const kept = Math.min(baselineEvents.length, 500);
    console.log(`Baseline: marked ${kept} existing events as announced; nothing sent.`);
    process.exit(0);
  }

  // 4. Collect candidates
  const candidates = [];
  const silent = [];
  let skippedUnmapped = 0;
  let skippedStale = 0;

  for (const e of restocksData.restocks || []) {
    if (e.type !== 'new' && e.type !== 'restock') continue;
    if (announced.has(e.id)) continue;

    const maker = e.maker_slug || e.maker;
    if (!maker || !MAKER_SLUG_RE.test(maker)) {
      skippedUnmapped++;
      silent.push(e);
      continue;
    }

    const detectedAt = Date.parse(e.detected_at);
    if (isNaN(detectedAt) || now - detectedAt > maxAgeMs) {
      skippedStale++;
      silent.push(e);
      continue;
    }

    candidates.push(e);
  }

  // Unmapped and stale events are announced even when nothing is sent, so the
  // next run does not scan them again. A dry run still writes nothing.
  remember(announced, silent);

  if (candidates.length === 0) {
    if (DRY_RUN) {
      console.log('Nothing to post.');
      console.log(`Summary: candidates=0, batches=0, skipped unmapped=${skippedUnmapped}, stale=${skippedStale}`);
    } else if (silent.length) {
      persistAnnounced(stateExists, state, announced);
      console.log(`Push: nothing to send (skipped unmapped=${skippedUnmapped}, stale=${skippedStale}).`);
    }
    process.exit(0);
  }

  // 5. Group by (maker, source)
  const batchesMap = new Map();

  for (const e of candidates) {
    const maker = e.maker_slug || e.maker;
    const watch = watchById.get(e.watch_id);
    const source = (watch && watch.retailer) || !e.maker_slug ? 'retailer' : 'direct';
    const key = `${maker}|${source}`;

    if (!batchesMap.has(key)) {
      batchesMap.set(key, {
        maker,
        source,
        events: [],
        watchIds: new Set(),
        retailerLabels: new Set(),
        productNames: new Map(), // productName -> {type, price, product_url, source_url, watch_id}
      });
    }

    const batch = batchesMap.get(key);
    batch.events.push(e);
    if (e.watch_id) batch.watchIds.add(e.watch_id);
    if (watch && watch.label) batch.retailerLabels.add(watch.label);
    
    // Some shop feeds put the literal word "undefined" in front of a title; don't show it.
    const productName = String(e.product || e.product_name || '').replace(/^undefined\s+-\s+/i, '') || (e.product || e.product_name);
    if (productName && !batch.productNames.has(productName)) {
      batch.productNames.set(productName, {
        type: e.type,
        price: e.price,
        product_url: e.product_url,
        source_url: e.source_url,
        watch_id: e.watch_id,
        preorder: e.preorder === true || /\bpre[\s-]?orders?\b/i.test(String(e.product_name || '')),
        variant: (new RegExp('^(?:new|restock)-' + maker + '-(\\d{1,20})-').exec(String(e.id || '')) || [])[1] || ''
      });
    }
  }

  // 6. Build batch objects for sending
  const batches = [];
  for (const [key, batch] of batchesMap) {
    const { maker, source, events, watchIds, retailerLabels, productNames } = batch;
    const makerName = getMakerName(makers, maker);
    const hasDirect = hasDirectShop.has(maker);
    const distinctProducts = Array.from(productNames.entries());
    const n = distinctProducts.length;
    const newCount = distinctProducts.filter(([_, v]) => v.type === 'new').length;
    const restockCount = n - newCount;

    // Where text
    let where = '';
    if (source === 'retailer') {
      const labels = Array.from(retailerLabels);
      if (labels.length === 1) {
        where = ` at ${labels[0]}`;
      } else if (labels.length > 1) {
        where = ` at ${labels.length} shops`;
      }
    }

    // Preorder wording when every pen in the batch is an item-level preorder.
    const allPreorder = events.length > 0 && events.every(ev => ev.preorder === true || /\bpre[\s-]?orders?\b/i.test(String(ev.product_name || '')));
    const stockWord = allPreorder ? 'on preorder' : 'in stock';
    const backWord = allPreorder ? 'back on preorder' : 'back in stock';
    // Title
    let title;
    let body;
    if (n < 1) {
      title = `${makerName}: pens ${stockWord}`;
      body = 'In stock';
    } else if (n === 1) {
      title = newCount ? `${makerName}: new pen ${stockWord}` : `${makerName}: ${backWord}`;
      const [productName, data] = distinctProducts[0];
      const priceStr = formatPrice(data.price);
      body = priceStr ? `${productName} · ${priceStr}` : productName;
    } else if (newCount === n) {
      title = `${makerName}: ${n} new pens ${stockWord}`;
    } else if (restockCount === n) {
      title = `${makerName}: ${n} pens ${backWord}`;
    } else {
      title = `${makerName}: ${n} pens ${stockWord}`;
    }
    title += where;

    // Body (multi-item). An empty body would make the Worker reject every batch.
    if (n > 1) {
      const names = distinctProducts.slice(0, 3).map(([name]) => name);
      body = names.join(', ');
      if (n > 3) body += ` +${n - 3} more`;
    }
    body = truncate((body || '').trim(), 200) || 'In stock';

    // URL
    let url;
    if (n === 1) {
      const [_, data] = distinctProducts[0];
      url = data.product_url || data.source_url || '/stock-watch/#landed';
    } else if (source === 'direct') {
      if (watchIds.size === 1) {
        url = `/stock-watch/#${Array.from(watchIds)[0]}`;
      } else {
        url = '/stock-watch/#landed';
      }
    } else { // retailer
      if (watchIds.size === 1) {
        url = `/stock-watch/#${Array.from(watchIds)[0]}/${maker}`;
      } else {
        url = '/stock-watch/#landed';
      }
    }
    url = safePushUrl(url);

    const tag = `maker-${maker}`;
    const eventIds = events.map(e => e.id);
    const variantRe = new RegExp(`^(?:new|restock)-${maker}-(\\d{1,20})-`);
    const variants = [];
    const seenVariants = new Set();
    for (const e of events) {
      const match = variantRe.exec(String(e.id || ''));
      if (match && !seenVariants.has(match[1])) {
        seenVariants.add(match[1]);
        variants.push(match[1]);
      }
    }

    batches.push({
      key,
      maker,
      maker_name: makerName,
      source,
      has_direct_shop: hasDirect,
      title,
      body,
      url,
      tag,
      event_ids: eventIds,
      ...(variants.length ? { variants: variants.slice(0, 100) } : {}),
      // Per-pen details so the Worker can name only the pens that match a
      // subscriber's words. Older Workers ignore this field.
      // More than 50 pens: no per-pen list, so subscribers with words get the full alert.
      ...(distinctProducts.length && distinctProducts.length <= 50 ? {
        items: distinctProducts.slice(0, 50).map(([name, d]) => ({
          name: String(name).slice(0, 300),
          type: d.type === 'new' ? 'new' : 'restock',
          ...(d.price && typeof d.price.amount === 'number' ? { price: { amount: d.price.amount, currency: d.price.currency || 'USD' } } : {}),
          url: safePushUrl(d.product_url || d.source_url || '/stock-watch/#landed'),
          ...(d.watch_id ? { watch_id: String(d.watch_id).slice(0, 120) } : {}),
          ...(d.variant ? { variant: d.variant } : {}),
          ...(d.preorder ? { preorder: true } : {})
        })),
        where
      } : {})
    });
  }

  // Followed-retailer alerts: one batch per public retailer with new/restock pens in this run.
  // The Worker sends them to people who follow that retailer, skipping pen events they
  // already get through a maker alert (matched by event id).
  {
    const byRetailer = new Map();
    for (const e of candidates) {
      const watch = watchById.get(e.watch_id);
      if (!watch || !watch.retailer || watch.private) continue;
      if (!byRetailer.has(watch.id)) byRetailer.set(watch.id, { label: watch.label || watch.id, events: [], names: [] });
      const rb = byRetailer.get(watch.id);
      rb.events.push(e.id);
      const name = String(e.product || e.product_name || '').replace(/^undefined\s+-\s+/i, '');
      if (name && !rb.names.includes(name)) rb.names.push(name);
    }
    for (const [rid, rb] of byRetailer) {
      const n = rb.names.length;
      const title = n === 1 ? rb.label + ': new pen in stock' : rb.label + ': ' + n + ' pens in stock';
      let body = rb.names.slice(0, 3).join(', ');
      if (n > 3) body += ' +' + (n - 3) + ' more';
      batches.push({
        key: rid + '|followed_retailer',
        maker: rid,
        source: 'followed_retailer',
        has_direct_shop: false,
        title: title.slice(0, 120),
        body: truncate((body || '').trim(), 200) || 'In stock',
        url: safePushUrl('/retailers/' + rid + '/'),
        tag: 'retailer-' + rid,
        events: rb.events.slice(0, 200),
        event_ids: rb.events,
      });
    }
  }

  // Sort by maker then source
  batches.sort((a, b) => {
    if (a.maker !== b.maker) return a.maker.localeCompare(b.maker);
    return a.source.localeCompare(b.source);
  });

  // 7. Dry-run output
  if (DRY_RUN) {
    for (const b of batches) {
      console.log(`[${b.source}] ${b.title} — ${b.body} → ${b.url}`);
    }
    console.log(`Summary: candidates=${candidates.length}, batches=${batches.length}, skipped unmapped=${skippedUnmapped}, stale=${skippedStale}`);
    process.exit(0);
  }

  // 8. POST to worker
  const endpoint = notifyEndpoint(PUSH_NOTIFY_URL);
  const headers = {
    'Authorization': `Bearer ${PUSH_NOTIFY_SECRET}`,
    'Content-Type': 'application/json'
  };

  let cursor = null;
  let totalSent = 0;
  let totalFailed = 0;
  let totalPruned = 0;
  let success = true;
  let loops = 0;
  const maxLoops = 200;
  let remaining = 0;

  // Prepare batches without event_ids for sending
  // events (ids) go to the Worker so followed-retailer alerts can skip pens already sent as maker alerts.
  const sendBatches = batches.map(({ event_ids, ...b }) => ({ ...b, ...(b.events ? {} : { events: (event_ids || []).slice(0, 200) }) }));

  do {
    loops++;
    const body = JSON.stringify({ batches: sendBatches, cursor });
    
    try {
      const res = await postWithTimeout(endpoint, {
        method: 'POST',
        headers,
        body
      });

      let json;
      try {
        json = await res.json();
      } catch {
        json = {};
      }

      if (!res.ok || json.ok !== true) {
        const errBody = JSON.stringify(json).slice(0, 200);
        console.error(`Push POST failed: HTTP ${res.status} ${errBody}`);
        success = false;
        break;
      }

      totalSent += json.sent || 0;
      totalFailed += json.failed || 0;
      totalPruned += json.pruned || 0;
      cursor = json.next_cursor || null;
      remaining = Number(json.remaining) || 0;

    } catch (err) {
      console.error(`Push POST error: ${err.message}`);
      success = false;
      break;
    }
  } while (success && remaining > 0 && cursor && loops < maxLoops);

  if (success && remaining > 0 && loops >= maxLoops) {
    console.warn(`Push POST: reached maxLoops (${maxLoops}) with ${remaining} remaining; marking failure.`);
    success = false;
  }

  // 9. State update. Silent skips are already in `announced`. Candidates are
  // added only after the Worker accepts the whole run, so a failed POST retries.
  if (success) remember(announced, candidates);
  persistAnnounced(stateExists, state, announced);

  console.log(`Push: ${batches.length} batches, sent ${totalSent}, failed ${totalFailed}, pruned ${totalPruned}.`);
  process.exit(success ? 0 : 1);
}

main().catch(err => {
  console.error('Fatal error:', err.message);
  process.exit(1);
});
