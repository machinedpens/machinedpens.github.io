export const NEVER_CART = [
  'billetspin-fusion',
  'kyuseido',
  'matthew-martin-makes',
  'confounded-machine',
  'focusworks-sideswipe',
  'og-brad'
];

const USER_AGENT = 'MachinedPensStockWatch/1.0 (+https://machinedpens.github.io/stock-watch/; stock-availability notifier)';

export function parseCartLimit(message) {
  if (!message || typeof message !== 'string') return null;
  const lower = message.toLowerCase();
  const patterns = [
    /only add\s+(\d+)/i,
    /\ball\s+(\d+)\b/i,
    /\bonly\s+(\d+)/i
  ];
  for (const re of patterns) {
    const m = lower.match(re);
    if (m) return parseInt(m[1], 10);
  }
  return null;
}

function parseCookies(setCookieHeader) {
  if (!setCookieHeader) return '';
  const cookies = setCookieHeader.split(',').map(c => c.trim());
  const pairs = [];
  for (const c of cookies) {
    const semi = c.indexOf(';');
    const pair = semi >= 0 ? c.slice(0, semi) : c;
    if (pair.includes('=')) pairs.push(pair);
  }
  return pairs.join('; ');
}

export async function probeShopifyCart({ origin, variantId, fetchImpl, maxRequests = 6, dryRun = false, log = () => {} }) {
  const cookieJar = { value: '' };
  let requests = 0;

  async function doFetch(url, options = {}) {
    requests++;
    const headers = { ...options.headers, 'User-Agent': USER_AGENT };
    if (cookieJar.value) headers.Cookie = cookieJar.value;
    const res = await fetchImpl(url, { ...options, headers });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookieJar.value = parseCookies(setCookie);
    return res;
  }

  async function clearCart() {
    try {
      const headers = { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': USER_AGENT };
      if (cookieJar.value) headers.Cookie = cookieJar.value;
      const res = await fetchImpl(`${origin}/cart/clear.js`, { method: 'POST', headers });
      return res.ok;
    } catch {
      return false;
    }
  }

  if (dryRun) {
    log(`DRYRUN would POST ${origin}/cart/add.js qty 5000 for variant ${variantId}`);
    log(`DRYRUN would POST ${origin}/cart/clear.js`);
    return { status: 'dryrun', requests: 0, cleanup_ok: true };
  }

  try {
    // Step 1: try to add 5000
    const addRes = await doFetch(`${origin}/cart/add.js`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ items: [{ id: Number(variantId), quantity: 5000 }] })
    });

    if (addRes.status === 429 || addRes.status === 403) {
      return { status: 'blocked', requests, cleanup_ok: await clearCart() };
    }

    const contentType = addRes.headers.get('content-type') || '';
    const isHtml = contentType.includes('text/html');
    let addBody = '';
    if (isHtml) {
      addBody = await addRes.text();
      if (/captcha|challenge/i.test(addBody)) {
        return { status: 'blocked', requests, cleanup_ok: await clearCart() };
      }
    }

    if (addRes.status === 200) {
      // Check actual cart quantity
      const cartRes = await doFetch(`${origin}/cart.js`, { headers: { Accept: 'application/json' } });
      if (!cartRes.ok) return { status: 'error', requests, cleanup_ok: await clearCart() };
      const cart = await cartRes.json();
      const qty = cart.items?.[0]?.quantity ?? 0;
      const status = qty < 5000 ? 'ok' : 'unbounded';
      return { status, qty: status === 'ok' ? qty : undefined, requests, cleanup_ok: await clearCart() };
    }

    if (addRes.status === 422) {
      let limit = null;
      try {
        const json = await addRes.json();
        const desc = json.description || json.message || '';
        limit = parseCartLimit(desc);
      } catch {
        // ignore parse errors
      }
      if (limit !== null) {
        return { status: 'ok', qty: limit, requests, cleanup_ok: await clearCart() };
      }

      // Binary search
      let lo = 0, hi = 5000;
      while (lo < hi) {
        if (requests >= maxRequests) break;
        const mid = Math.ceil((lo + hi) / 2);
        const probeRes = await doFetch(`${origin}/cart/add.js`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ items: [{ id: Number(variantId), quantity: mid }] })
        });

        if (probeRes.status === 200) {
          await clearCart();
          lo = mid;
        } else if (probeRes.status === 422) {
          hi = mid - 1;
        } else {
          return { status: 'error', requests, cleanup_ok: await clearCart() };
        }
      }
      const finalQty = lo > 0 ? lo : null;
      return { status: finalQty ? 'ok' : 'error', qty: finalQty || undefined, requests, cleanup_ok: await clearCart() };
    }

    return { status: 'error', requests, cleanup_ok: await clearCart() };
  } catch (e) {
    return { status: 'error', requests, cleanup_ok: await clearCart() };
  }
}

export function isCartEligible(watch) {
  if (!watch) return false;
  if (watch.cart_qty?.enabled !== true) return false;
  const method = watch.check?.method;
  if (method !== 'shopify-collection' && method !== 'shopify-product-js') return false;
  if (NEVER_CART.includes(watch.id)) return false;
  if (watch.cart_qty.terms_checked !== true) return false;
  if (watch.cart_qty.disabled_reason) return false;
  return true;
}

export function isCartEligibleWithState(watch, state) {
  if (!isCartEligible(watch)) return false;
  if (state[watch.id]?.cart_meta?.disabled_reason) return false;
  return true;
}

export function buildCartQueue({ watches, state, events, nowMs, cap = 5 }) {
  const eligibleWatches = new Set();
  for (const w of watches) {
    if (!isCartEligibleWithState(w, state)) continue;
    const meta = state[w.id]?.cart_meta;
    if (meta?.backoff_until && new Date(meta.backoff_until).getTime() > nowMs) continue;
    eligibleWatches.add(w.id);
  }

  const sixHours = 6 * 3600 * 1000;
  const firstCounts = [];
  const repeats = [];

  // First counts from events
  for (const ev of events) {
    if (ev.type !== 'restock' && ev.type !== 'new') continue;
    const watchId = ev.watch_id;
    if (!eligibleWatches.has(watchId)) continue;
    const watchState = state[watchId];
    if (!watchState?.products) continue;
    for (const [pid, rec] of Object.entries(watchState.products)) {
      if (rec.available !== true) continue;
      const recUrl = rec.product_url || rec.url;
      if (recUrl !== ev.product_url && rec.url !== ev.product_url) continue;
      if (rec.qty_cart_at) {
        const last = new Date(rec.qty_cart_at).getTime();
        if (nowMs - last < sixHours) continue;
      }
      const watch = watches.find(w => w.id === watchId);
      firstCounts.push({
        watchId,
        pid,
        variantId: pid,
        host: new URL(watch.url).host,
        origin: new URL(watch.url).origin,
        kind: 'first'
      });
    }
  }

  // Pending (treated as first counts)
  for (const watchId of eligibleWatches) {
    const watchState = state[watchId];
    if (!watchState?.products) continue;
    for (const [pid, rec] of Object.entries(watchState.products)) {
      if (rec.available !== true) continue;
      if (rec.cart_pending === true) {
        const watch = watches.find(w => w.id === watchId);
        firstCounts.push({
          watchId,
          pid,
          variantId: pid,
          host: new URL(watch.url).host,
          origin: new URL(watch.url).origin,
          kind: 'first'
        });
      }
    }
  }

  // Repeats
  for (const watchId of eligibleWatches) {
    const watchState = state[watchId];
    if (!watchState?.products) continue;
    for (const [pid, rec] of Object.entries(watchState.products)) {
      if (rec.available !== true) continue;
      if (typeof rec.qty_cart === 'number') {
        const watch = watches.find(w => w.id === watchId);
        repeats.push({
          watchId,
          pid,
          variantId: pid,
          host: new URL(watch.url).host,
          origin: new URL(watch.url).origin,
          kind: 'repeat'
        });
      }
    }
  }

  // Cart adds need a numeric Shopify variant id. Collapsed watches key records by 'p:<product id>', so they are skipped.
  // Use the product page's origin (product_base can differ from watch.url).
  for (const e of [...firstCounts, ...repeats]) {
    const rec = state[e.watchId].products[e.pid];
    try { const u = new URL(rec.url || rec.product_url); e.origin = u.origin; e.host = u.host; } catch {}
  }
  firstCounts.splice(0, firstCounts.length, ...firstCounts.filter(e => /^\d+$/.test(e.pid)));
  repeats.splice(0, repeats.length, ...repeats.filter(e => /^\d+$/.test(e.pid)));

  // Dedupe by watchId+pid
  const seen = new Set();
  const deduped = [];
  for (const entry of [...firstCounts, ...repeats]) {
    const key = `${entry.watchId}:${entry.pid}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(entry);
  }

  // Cap: at most cap total, at most 1 per host
  const hostSeen = new Set();
  const queue = [];
  const overflow = [];
  for (const entry of deduped) {
    if (queue.length >= cap) {
      if (entry.kind === 'first') overflow.push(entry);
      continue;
    }
    if (hostSeen.has(entry.host)) {
      if (entry.kind === 'first') overflow.push(entry);
      continue;
    }
    hostSeen.add(entry.host);
    queue.push(entry);
  }

  return { queue, overflow };
}

export const HEARTBEAT_MS = {
  c: 6 * 3600 * 1000,
  f: 24 * 3600 * 1000,
  j: 24 * 3600 * 1000,
  h: 24 * 3600 * 1000
};

export function appendQtyHistory(history, watchId, productKey, qty, src, nowMs, heartbeatMs) {
  if (!history[watchId]) history[watchId] = {};
  if (!history[watchId][productKey]) history[watchId][productKey] = [];
  const points = history[watchId][productKey];
  const unixMinutes = Math.floor(nowMs / 60000);
  const last = points[points.length - 1];
  if (!last || last[1] !== qty || (unixMinutes - last[0]) * 60000 > heartbeatMs) {
    points.push([unixMinutes, qty, src]);
    return true;
  }
  return false;
}

function formatDateNY(ts, nowMs) {
  const date = new Date(ts);
  const now = new Date(nowMs);
  const nyOpts = { timeZone: 'America/New_York', month: 'short', day: 'numeric' };
  const nyNowOpts = { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric' };
  const todayStr = now.toLocaleDateString('en-US', nyNowOpts);
  const pointStr = date.toLocaleDateString('en-US', nyNowOpts);
  if (pointStr === todayStr) return 'today';
  return date.toLocaleDateString('en-US', nyOpts);
}

export function historyLine(points, nowMs) {
  if (!points || points.length < 2) return '';
  // Collapse consecutive equal quantities
  const collapsed = [];
  for (const p of points) {
    if (collapsed.length === 0 || collapsed[collapsed.length - 1][1] !== p[1]) {
      collapsed.push(p);
    }
  }
  if (collapsed.length < 2) return '';
  // Find the start of the current sell-down run
  let runStart = 0;
  for (let k = 1; k < collapsed.length; k++) {
    const up = collapsed[k][1] - collapsed[k - 1][1];
    if (up >= 2 && (up >= 5 || up * 10 >= collapsed[k - 1][1])) {
      runStart = k;
    }
  }
  // Find the peak quantity from runStart to end
  let peak = runStart;
  for (let m = runStart + 1; m < collapsed.length; m++) {
    if (collapsed[m][1] > collapsed[peak][1]) {
      peak = m;
    }
  }
  const startQty = collapsed[peak][1];
  // If current quantity hasn't dropped below peak, no sell-down to report
  if (collapsed[collapsed.length - 1][1] >= startQty) return '';
  // Format the peak date in America/New_York
  const nyDay = { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric' };
  const peakDate = new Date(collapsed[peak][0] * 60000);
  const nowDate = new Date(nowMs);
  const when = peakDate.toLocaleDateString('en-US', nyDay) === nowDate.toLocaleDateString('en-US', nyDay)
    ? 'today'
    : 'on ' + peakDate.toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' });
  // Relative time parenthetical
  const diff = nowMs - peakDate.getTime();
  let ago = '';
  if (diff >= 60000) {
    const minutes = Math.floor(diff / 60000);
    if (minutes < 60) ago = `${minutes}m ago`;
    else {
      const hours = Math.floor(diff / 3600000);
      if (hours < 24) ago = `${hours}h ago`;
      else ago = `${Math.floor(diff / 86400000)}d ago`;
    }
  }
  return (runStart > 0 ? 'restocked to ' : 'started at ') + startQty + ' ' + when + (ago ? ` (${ago})` : '');
}

export async function runCartPass({ watches, state, events, nowMs = Date.now(), env = process.env, fetchImpl = globalThis.fetch, log = console.error, sleep = (ms) => new Promise(r => setTimeout(r, ms)), budgetMs = 60000 }) {
  if (env.STOCK_CART_DISABLED === '1') {
    return { skipped: 'disabled' };
  }
  const dryRun = env.STOCK_CART_DRYRUN === '1';
  const { queue, overflow } = buildCartQueue({ watches, events, state, nowMs, cap: 5 });

  // Mark overflow as pending
  for (const entry of overflow) {
    const rec = state[entry.watchId]?.products?.[entry.pid];
    if (rec) rec.cart_pending = true;
  }

  const results = [];
  let cleanup_failures = 0;
  const hostLastRequest = new Map();
  const startTime = Date.now();

  for (const entry of queue) {
    if (Date.now() - startTime > budgetMs) {
      if (entry.kind === 'first') {
        const rec = state[entry.watchId]?.products?.[entry.pid];
        if (rec) rec.cart_pending = true;
      }
      break;
    }

    // Rate limit per host: 3000ms
    const lastReq = hostLastRequest.get(entry.host) || 0;
    const wait = Math.max(0, 3000 - (Date.now() - lastReq));
    if (wait > 0) await sleep(wait);

    const watch = watches.find(w => w.id === entry.watchId);
    const maxRequests = watch?.cart_qty?.max_requests || 6;

    const probeResult = await probeShopifyCart({
      origin: entry.origin,
      variantId: entry.variantId,
      fetchImpl,
      maxRequests,
      dryRun,
      log
    });

    hostLastRequest.set(entry.host, Date.now());

    const rec = state[entry.watchId]?.products?.[entry.pid];
    if (!rec) continue;

    if (!dryRun) {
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
      } else if (probeResult.status === 'error') {
        rec.qty_cart_status = 'error';
        // keep existing qty_cart and qty_cart_at
      }
      if (!probeResult.cleanup_ok) cleanup_failures++;
    }

    results.push({ watchId: entry.watchId, pid: entry.pid, ...probeResult });
  }

  // Remaining entries in queue that weren't processed due to budget
  const processedCount = results.length;
  for (let i = processedCount; i < queue.length; i++) {
    const entry = queue[i];
    if (entry.kind === 'first') {
      const rec = state[entry.watchId]?.products?.[entry.pid];
      if (rec) rec.cart_pending = true;
    }
  }

  return { queued: queue.length, done: results.length, dryRun, cleanup_failures, results };
}
