#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const RESTOCKS_FILE = resolve(ROOT, 'data', ['restocks', 'json'].join('.'));
const MAKERS_FILE = resolve(ROOT, 'makers.json');
const STATE_FILE = resolve(ROOT, 'data', 'push-state.json');

const PUSH_NOTIFY_URL = (process.env.PUSH_NOTIFY_URL || '').replace(/\/+$/, '');
const PUSH_NOTIFY_SECRET = process.env.PUSH_NOTIFY_SECRET || '';
const DRY_RUN = process.argv.includes('--dry') || process.env.PUSH_DRY_RUN === '1';
const PUSH_NOW = process.env.PUSH_NOW ? new Date(process.env.PUSH_NOW).getTime() : null;
const PUSH_MAX_AGE_MIN = parseInt(process.env.PUSH_MAX_AGE_MIN || '120', 10);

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

  const restocksData = loadJson(RESTOCKS_FILE) || { watch: [], restocks: [] };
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
    const baselineIds = (restocksData.restocks || [])
      .filter(e => e.type === 'new' || e.type === 'restock')
      .map(e => e.id);
    
    if (DRY_RUN) {
      console.log(`Baseline: would mark ${baselineIds.length} existing events as announced; nothing sent.`);
      process.exit(0);
    }
    
    for (const id of baselineIds) announced.add(id);
    const newState = { announced: Array.from(announced).sort().slice(-500) };
    saveJson(STATE_FILE, newState);
    process.exit(0);
  }

  // 4. Collect candidates
  const candidates = [];
  let skippedUnmapped = 0;
  let skippedStale = 0;

  for (const e of restocksData.restocks || []) {
    if (e.type !== 'new' && e.type !== 'restock') continue;
    if (announced.has(e.id)) continue;

    const maker = e.maker_slug || e.maker;
    if (!maker) {
      skippedUnmapped++;
      announced.add(e.id);
      continue;
    }

    const detectedAt = Date.parse(e.detected_at);
    if (isNaN(detectedAt) || now - detectedAt > maxAgeMs) {
      skippedStale++;
      announced.add(e.id);
      continue;
    }

    candidates.push(e);
  }

  if (candidates.length === 0) {
    if (DRY_RUN) {
      console.log('Nothing to post.');
      console.log(`Summary: candidates=0, batches=0, skipped unmapped=${skippedUnmapped}, stale=${skippedStale}`);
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
    
    const productName = e.product || e.product_name;
    if (productName && !batch.productNames.has(productName)) {
      batch.productNames.set(productName, {
        type: e.type,
        price: e.price,
        product_url: e.product_url,
        source_url: e.source_url,
        watch_id: e.watch_id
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

    // Title
    let title;
    if (n === 1) {
      title = newCount ? `${makerName}: new pen in stock` : `${makerName}: back in stock`;
    } else if (newCount === n) {
      title = `${makerName}: ${n} new pens in stock`;
    } else if (restockCount === n) {
      title = `${makerName}: ${n} pens back in stock`;
    } else {
      title = `${makerName}: ${n} pens in stock`;
    }
    title += where;

    // Body
    let body;
    if (n === 1) {
      const [productName, data] = distinctProducts[0];
      const priceStr = formatPrice(data.price);
      body = priceStr ? `${productName} · ${priceStr}` : productName;
    } else {
      const names = distinctProducts.slice(0, 3).map(([name]) => name);
      body = names.join(', ');
      if (n > 3) body += ` +${n - 3} more`;
    }
    body = truncate(body, 200);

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

    const tag = `maker-${maker}`;
    const eventIds = events.map(e => e.id);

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
      event_ids: eventIds
    });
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
  const endpoint = `${PUSH_NOTIFY_URL}/notify`;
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
  const sendBatches = batches.map(({ event_ids, ...b }) => b);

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

  // 9. State update
  const allCandidateIds = candidates.map(e => e.id);
  const skippedIds = Array.from(announced).filter(id => !allCandidateIds.includes(id));
  // Actually, we need to track which IDs were skipped (unmapped + stale) vs candidates
  // The announced set already has skippedUnmapped and skippedStale added during candidate collection
  // We need to add all candidate IDs on success, or only the skipped ones on failure
  
  let newAnnounced;
  if (success) {
    newAnnounced = new Set([...announced, ...allCandidateIds]);
  } else {
    newAnnounced = new Set(announced); // only skipped/unmapped/stale already in announced
  }

  const newState = {
    announced: Array.from(newAnnounced).slice(-500)
  };

  const stateChanged = !stateExists || JSON.stringify(newState) !== JSON.stringify(state);
  if (stateChanged) {
    saveJson(STATE_FILE, newState);
  }

  console.log(`Push: ${batches.length} batches, sent ${totalSent}, failed ${totalFailed}, pruned ${totalPruned}.`);
  process.exit(success ? 0 : 1);
}

main().catch(err => {
  console.error('Fatal error:', err.message);
  process.exit(1);
});
