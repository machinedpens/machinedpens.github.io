#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';

export const SOLD_FAST_MAX = 15;

const DATA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const QTY_HISTORY_FILE = resolve(DATA_DIR, 'qty-history.json');
const RESTOCKS_FILE = resolve(DATA_DIR, 'restocks.json');
const SOLD_FAST_HISTORY_FILE = resolve(DATA_DIR, 'sold-fast-history.json');

// Copy of sellingFastInfo logic from restocks.js (read-only reference).
function sellingFastInfo(points, nowMs) {
  if (!points || points.length < 2) return null;
  const c = [];
  for (let i = 0; i < points.length; i++) {
    if (c.length === 0 || c[c.length - 1][1] !== points[i][1]) c.push(points[i]);
  }
  if (c.length < 2) return null;
  let runStart = 0;
  for (let k = 1; k < c.length; k++) {
    const up = c[k][1] - c[k - 1][1];
    if (up >= 2 && (up >= 5 || up * 10 >= c[k - 1][1])) runStart = k;
  }
  let peak = runStart;
  for (let m = runStart + 1; m < c.length; m++) {
    if (c[m][1] > c[peak][1]) peak = m;
  }
  const startQty = c[peak][1];
  const startMs = c[peak][0] * 60000;
  const currQty = c[c.length - 1][1];
  const sold = startQty - currQty;
  let downSteps = 0;
  for (let d = peak + 1; d < c.length; d++) {
    if (c[d][1] < c[d - 1][1]) downSteps++;
  }
  if (!(sold >= 3 && downSteps >= 2 && startQty >= 5)) return null;
  const hours = Math.max(0, nowMs - startMs) / 3600000;
  const pct = sold / startQty;
  const batch = (nowMs - startMs) <= 24 * 3600000 && pct >= 0.45;
  const wStart = nowMs - 2 * 3600000;
  let qAt = c[0][1];
  for (let w = 0; w < c.length; w++) {
    if (c[w][0] * 60000 <= wStart) qAt = c[w][1];
  }
  if (startMs > wStart && startQty > qAt) qAt = startQty;
  const drop2 = qAt - currQty;
  const spike = drop2 >= 3 && qAt > 0 && drop2 / qAt >= 0.30;
  if (!batch && !spike) return null;
  return true;
}

function isProductInStock(restocks, watchId, key) {
  const snap = restocks.stock_now?.[watchId];
  if (!snap) return false;
  if (snap.hide_qty === true) return false;
  const items = Array.isArray(snap.items) ? snap.items : [];
  // stock_now lists in-stock items; many sources have no quantity, so presence (unless qty 0) means in stock.
  return items.some(it => (it.product || it.name) === key && it.qty !== 0);
}

function findSoldEvent(restocks, watchId, key, lastPointTimeMs) {
  let best = null;
  for (const e of restocks.restocks || []) {
    if (e.type !== 'sold_out') continue;
    if (e.watch_id !== watchId) continue;
    if (e.product !== key && e.product_name !== key) continue;
    const t = Date.parse(e.detected_at);
    if (isNaN(t)) continue;
    if (t < lastPointTimeMs - 60000) continue;
    if (best === null || t > best.t) best = { t, event: e };
  }
  return best;
}

export function updateSoldFastHistory({ history, restocks, previous, nowMs }) {
  const watchList = restocks.watch || [];
  const watchById = {};
  for (const w of watchList) watchById[w.id] = w;
  const stockNow = restocks.stock_now || {};

  const candidates = [];
  for (const [watchId, byProduct] of Object.entries(history || {})) {
    if (!stockNow[watchId]) continue;
    if (!watchById[watchId]) continue;
    const snap = stockNow[watchId];
    if (snap.hide_qty === true) continue;

    for (const [key, points] of Object.entries(byProduct || {})) {
      if (!Array.isArray(points) || points.length < 2) continue;
      if (isProductInStock(restocks, watchId, key)) continue;

      const lastPoint = points[points.length - 1];
      const lastPointTimeMs = lastPoint[0] * 60000;

      let soldAtMs = lastPointTimeMs;
      const soldEvent = findSoldEvent(restocks, watchId, key, lastPointTimeMs);
      if (soldEvent) soldAtMs = soldEvent.t;
      if (soldAtMs < lastPointTimeMs - 60000) continue;

      let qualifies = false;
      for (let i = 2; i <= points.length; i++) {
        const prefix = points.slice(0, i);
        const prefixNowMs = prefix[prefix.length - 1][0] * 60000;
        if (sellingFastInfo(prefix, prefixNowMs)) { qualifies = true; break; }
      }
      if (!qualifies) continue;

      const c = [];
      for (let i = 0; i < points.length; i++) {
        if (c.length === 0 || c[c.length - 1][1] !== points[i][1]) c.push(points[i]);
      }
      let runStart = 0;
      for (let k = 1; k < c.length; k++) {
        const up = c[k][1] - c[k - 1][1];
        if (up >= 2 && (up >= 5 || up * 10 >= c[k - 1][1])) runStart = k;
      }
      let peak = runStart;
      for (let m = runStart + 1; m < c.length; m++) {
        if (c[m][1] > c[peak][1]) peak = m;
      }
      const startQty = c[peak][1];
      const peakTimeMs = c[peak][0] * 60000;
      const soldQty = startQty;
      const soldDurationMs = Math.max(0, soldAtMs - peakTimeMs);

      const soldEventObj = soldEvent ? soldEvent.event : null;
      const watchRow = watchById[watchId];
      const isRetailer = !!(watchRow.retailer || !watchRow.maker_slug);
      let maker = null;
      if (soldEventObj) {
        maker = soldEventObj.maker_slug || soldEventObj.maker || (isRetailer ? null : watchRow.maker_slug) || null;
      } else {
        maker = isRetailer ? null : watchRow.maker_slug;
      }
      const title = key;
      const url = soldEventObj ? (soldEventObj.product_url || '') : '';

      candidates.push({
        watch_id: watchId,
        product: key,
        maker,
        title,
        url,
        startQty,
        soldQty,
        soldDurationMs,
        soldAtMs
      });
    }
  }

  const prevMap = new Map();
  for (const item of previous || []) {
    prevMap.set(item.watch_id + '\n' + item.product, item);
  }

  const merged = new Map();
  for (const item of candidates) {
    merged.set(item.watch_id + '\n' + item.product, item);
  }
  for (const [key, prevItem] of prevMap) {
    const [watchId, product] = key.split('\n');
    if (!watchById[watchId]) continue;
    if (stockNow[watchId] && stockNow[watchId].hide_qty === true) continue;
    if (isProductInStock(restocks, watchId, product)) continue;
    const existing = merged.get(key);
    if (existing) {
      if (prevItem.soldAtMs > existing.soldAtMs) merged.set(key, prevItem);
    } else {
      merged.set(key, prevItem);
    }
  }

  const items = Array.from(merged.values()).sort((a, b) => b.soldAtMs - a.soldAtMs).slice(0, SOLD_FAST_MAX);

  const prevItems = (previous || []).slice().sort((a, b) => b.soldAtMs - a.soldAtMs);
  let updated = false;
  if (items.length !== prevItems.length) updated = true;
  else {
    for (let i = 0; i < items.length; i++) {
      if (JSON.stringify(items[i]) !== JSON.stringify(prevItems[i])) { updated = true; break; }
    }
  }

  return { updated, items };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  (async () => {
    let history = {};
    try { history = JSON.parse(await readFile(QTY_HISTORY_FILE, 'utf8')); } catch {}
    let restocks = { watch: [], restocks: [], stock_now: {} };
    try { restocks = JSON.parse(await readFile(RESTOCKS_FILE, 'utf8')); } catch {}
    let previous = [];
    try { previous = JSON.parse(await readFile(SOLD_FAST_HISTORY_FILE, 'utf8')); } catch {}
    const nowMs = Date.now();
    const result = updateSoldFastHistory({ history, restocks, previous, nowMs });
    if (dryRun) {
      console.log(JSON.stringify(result.items, null, 2));
    } else {
      const prevContent = previous ? JSON.stringify(previous) : '';
      const newContent = JSON.stringify(result.items);
      if (prevContent !== newContent) {
        await writeFile(SOLD_FAST_HISTORY_FILE, newContent + '\n');
      }
    }
  })();
}
