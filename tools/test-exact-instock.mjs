import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TZ = 'America/New_York';
const { fastTick, etagMap } = await import('../push-worker/src/fast.js');
const { default: worker } = await import('../push-worker/src/index.js');
const { createKv, makeEnv } = await import('./test-harness.mjs');
const { applyExactWindows, syncExactTimes } = await import('./sync-exact-times.mjs');
const sw = createRequire(import.meta.url)('../restocks.js');

const sec = s => Date.parse(s) / 1000;
const V = '68865339392187';

async function setup() {
  etagMap.clear();
  const kv = createKv();
  await kv.put('cfg', JSON.stringify({
    v: 2,
    tiers: { public: { maxMakers: 5 }, friend: { maxMakers: 10 }, admin: { maxMakers: 70 } },
    keyTtlDays: { public: 30, friend: 30, admin: 30 },
    fast: { enabled: true, watches: ['autmog'] }
  }));
  const base = sec('2026-12-30T20:29:46Z');
  await kv.put('fast:autmog', JSON.stringify({
    rev: 1, avail: [], lastOk: base, lastHeartbeat: base,
    robots: { checked: base, ok: true }, pause: { until: 0, n: 0 }
  }));
  const env = makeEnv(kv);
  async function tick(time, ids, status = 200) {
    return fastTick(env, sec(time), {
      fetch: async () => new Response(JSON.stringify({
        products: [{ id: 1, title: 'Pen', handle: 'pen', variants: ids.map(id => ({ id, available: true })) }]
      }), { status }),
      sendFastAlert: async () => ({ sent: 0, failed: 0, skipped: 0, dead: 0 })
    });
  }
  async function get(auth) {
    return worker.fetch(new Request('https://worker.example/fast/windows', {
      headers: auth ? { Authorization: auth } : {}
    }), env, { waitUntil() {} });
  }
  return { kv, env, tick, get };
}

function ev(type, time, extra = {}, watch = 'autmog', variant = V) {
  const detected_at = new Date(time).toISOString();
  const compact = detected_at.replace(/[-:]/g, '').slice(0, 15);
  return {
    id: (type === 'sold_out' ? 'soldout' : type) + '-' + watch + '-' + variant + '-' + compact,
    type, watch_id: watch, maker_slug: watch,
    product: 'Pen ' + variant, product_name: 'Pen ' + variant,
    product_url: 'https://example.com/' + watch + '/' + variant,
    detected_at, ...extra
  };
}
function sold(start, end, extra = {}, watch = 'autmog', variant = V) {
  return ev('sold_out', end, {
    in_stock_since: start.detected_at,
    sold_out_in_ms: Date.parse(end) - Date.parse(start.detected_at),
    ...extra
  }, watch, variant);
}
function plain(html) { return html.replace(/<[^>]*>/g, ''); }

test('fast checker records separate windows and endpoint returns only timing data', async () => {
  const h = await setup();
  await h.tick('2026-12-30T20:30:46Z', [V]);
  const before = h.kv.puts;
  await h.tick('2026-12-30T20:31:46Z', [V]);
  assert.equal(h.kv.puts, before, 'unchanged stock does not add KV writes');
  await h.tick('2026-12-30T20:45:11Z', []);
  // Keep successful checks periodic so the fast checker does not treat the gap as a baseline.
  for (let t = sec('2026-12-30T21:00:00Z'); t < sec('2026-12-31T03:29:59Z'); t += 1800) {
    await h.tick(new Date(t * 1000).toISOString(), []);
  }
  await h.tick('2026-12-31T03:29:59Z', [V]);

  assert.equal((await h.get()).status, 401);
  assert.equal((await h.get('Bearer wrong')).status, 401);
  let state = JSON.parse(await h.kv.get('fast:autmog'));
  state.delivered = { private: { ids: ['private-subscriber'] } };
  state.windows[0].internal = 'private-extra';
  await h.kv.put('fast:autmog', JSON.stringify(state));

  let body = await (await h.get('Bearer secret')).json();
  assert.deepEqual(body, { windows: [{
    watch_id: 'autmog', variant_id: V,
    in_stock_since: '2026-12-30T20:30:46.000Z',
    sold_out_at: '2026-12-30T20:45:11.000Z'
  }] }, 'open windows are not published');

  await h.tick('2026-12-31T03:44:44Z', []);
  body = await (await h.get('Bearer secret')).json();
  assert.equal(body.windows.length, 2);
  assert.equal(body.windows[1].in_stock_since, '2026-12-31T03:29:59.000Z');
  assert.equal(body.windows[1].sold_out_at, '2026-12-31T03:44:44.000Z');
});

test('uncertain transitions after a pause fall back to rounded times', async () => {
  const h = await setup();
  await h.tick('2026-12-30T20:30:46Z', [V]);
  await h.tick('2026-12-30T20:40:46Z', [V], 500);
  await h.tick('2026-12-30T20:45:11Z', []);
  const body = await (await h.get('Bearer secret')).json();
  assert.deepEqual(body.windows, []);
});

test('repeated restocks keep their own windows and render one exact card each', () => {
  const r1 = ev('restock', '2026-12-30T20:30:48.362Z');
  const s1 = sold(r1, '2026-12-30T20:45:40.822Z');
  const r2 = ev('restock', '2026-12-31T03:30:55.714Z');
  const s2 = sold(r2, '2026-12-31T03:45:43.165Z');
  const r3 = ev('restock', '2026-12-30T20:30:48.362Z', {}, 'shop-one');
  const s3 = sold(r3, '2026-12-30T20:45:40.822Z', {}, 'shop-one');
  const events = [s2, r2, s3, s1, r3, r1];
  const windows = [
    { watch_id: 'autmog', variant_id: V, in_stock_since: '2026-12-30T20:30:46Z', sold_out_at: '2026-12-30T20:45:11Z' },
    { watch_id: 'autmog', variant_id: V, in_stock_since: '2026-12-31T03:29:59Z', sold_out_at: '2026-12-31T03:44:44Z' }
  ];
  const input = JSON.stringify(events);
  const result = applyExactWindows(events, windows);
  assert.equal(result.changed, true);
  assert.equal(JSON.stringify(events), input);
  const byId = new Map(result.events.map(e => [e.id, e]));
  assert.equal(byId.get(s1.id).exact_window.in_stock_since, '2026-12-30T20:30:46.000Z');
  assert.equal(byId.get(s2.id).exact_window.in_stock_since, '2026-12-31T03:29:59.000Z');
  assert.equal(byId.get(s1.id).in_stock_since, s1.in_stock_since);
  assert.deepEqual(byId.get(s3.id), s3);
  assert.equal(applyExactWindows(result.events, windows).changed, false);
  assert.deepEqual(applyExactWindows(result.events, []).events, result.events);

  const d = { watch: [], stock_now: {}, restocks: result.events };
  sw._setState(d, {});
  const now = Date.parse('2026-12-31T04:00:00Z');
  const feed = sw.computeFeedGroups(d, now);
  assert.equal(feed.landed.length, 3);
  assert.equal(feed.sold.length, 0);

  const RealDate = globalThis.Date;
  // Render on the same local day as the evening restock.
  class FixedDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  globalThis.Date = FixedDate;
  try {
    const cards = sw.groupSerialized(feed.landed);
    const evening = cards.find(c => c.detected_at === r2.detected_at);
    const afternoon = cards.find(c => c.watch_id === 'autmog' && c.detected_at === r1.detected_at);
    const other = cards.find(c => c.watch_id === 'shop-one');
    assert.match(plain(sw.cardRowHtml(evening)), /In stock 10:29:59 – 10:44:44 PM · 14m 45s/);
    assert.match(plain(sw.cardRowHtml(afternoon)), /In stock 3:30:46 – 3:45:11 PM · 14m 25s/);
    for (const render of [sw.cardRowHtml, sw.rowHtml]) {
      const html = plain(render(other));
      assert.match(html, /sold out in 14m/i);
      assert.doesNotMatch(html, /In stock \d/);
    }
  } finally {
    globalThis.Date = RealDate;
  }

  const unpaired = { ...d, restocks: [byId.get(s2.id)] };
  sw._setState(unpaired, {});
  const lone = sw.computeFeedGroups(unpaired, now).sold;
  assert.equal(lone.length, 1);
  assert.match(plain(sw.cardRowHtml(lone[0])), /In stock .*10:29:59 – 10:44:44 PM · 14m 45s/);
  assert.match(plain(sw.rowHtml(lone[0])), /In stock .*10:29:59 – 10:44:44 PM · 14m 45s/);
});

test('does not attach a different variant or an earlier cycle to a later sell-out', () => {
  const r = ev('restock', '2026-12-30T22:00:00Z');
  const s = sold(r, '2026-12-30T22:15:00Z');
  const windows = [
    { watch_id: 'autmog', variant_id: V, in_stock_since: '2026-12-30T20:30:46Z', sold_out_at: '2026-12-30T20:45:11Z' },
    { watch_id: 'autmog', variant_id: '999', in_stock_since: '2026-12-30T21:59:00Z', sold_out_at: '2026-12-30T22:14:00Z' }
  ];
  assert.equal(applyExactWindows([s, r], windows).changed, false);
});

test('sync writes public data and leaves it unchanged when the Worker fails', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exact-instock-'));
  const file = path.join(dir, 'restocks.json');
  try {
    const r = ev('restock', '2026-12-30T20:30:48Z');
    const s = sold(r, '2026-12-30T20:45:40Z');
    const original = JSON.stringify({ restocks: [s, r] }, null, 2) + '\n';
    fs.writeFileSync(file, original);
    const env = { PUSH_NOTIFY_URL: 'https://worker.example/notify', PUSH_NOTIFY_SECRET: 'secret' };
    const originalError = console.error;
    console.error = () => {};
    try {
      assert.equal(await syncExactTimes({ env, file, fetchImpl: async () => new Response('', { status: 404 }) }), false);
    } finally {
      console.error = originalError;
    }
    assert.equal(fs.readFileSync(file, 'utf8'), original);

    let gated = false;
    const ok = await syncExactTimes({
      env, file,
      fetchImpl: async (url, opts) => {
        assert.equal(url, 'https://worker.example/fast/windows');
        assert.equal(opts.headers.Authorization, 'Bearer secret');
        return Response.json({ windows: [{ watch_id: 'autmog', variant_id: V, in_stock_since: '2026-12-30T20:30:46Z', sold_out_at: '2026-12-30T20:45:11Z' }] });
      },
      gate: async data => { gated = true; return data; }
    });
    assert.equal(ok, true);
    assert.equal(gated, true);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).restocks[0].exact, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
