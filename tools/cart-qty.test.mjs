import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCartLimit,
  probeShopifyCart,
  isCartEligible,
  isCartEligibleWithState,
  buildCartQueue,
  runCartPass,
  appendQtyHistory,
  historyLine,
  HEARTBEAT_MS,
  NEVER_CART
} from './cart-qty.mjs';

function createMockFetch(responses) {
  let callIndex = 0;
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const response = responses[callIndex] || responses[responses.length - 1];
    callIndex++;
    calls.push({ url, options, response });
    const headers = new Map();
    if (response.setCookie) headers.set('set-cookie', response.setCookie);
    return {
      status: response.status,
      ok: response.status >= 200 && response.status < 300,
      headers: {
        get: (name) => headers.get(name.toLowerCase()) || null
      },
      text: async () => response.text || '',
      json: async () => response.json || {}
    };
  };
  return { fetchImpl, calls, getCallCount: () => callIndex };
}

describe('parseCartLimit', () => {
  test('extracts from "You can only add 7 Foo to the cart."', () => {
    assert.equal(parseCartLimit('You can only add 7 Foo to the cart.'), 7);
  });
  test('extracts from "All 3 Bar are in your cart."', () => {
    assert.equal(parseCartLimit('All 3 Bar are in your cart.'), 3);
  });
  test('extracts from "only 12 left"', () => {
    assert.equal(parseCartLimit('only 12 left'), 12);
  });
  test('returns null for non-matching message', () => {
    assert.equal(parseCartLimit('Something else'), null);
  });
});

describe('probeShopifyCart', () => {
  test('422 with limit message returns ok with qty and calls clear', async () => {
    const { fetchImpl, calls } = createMockFetch([
      { status: 422, json: { description: 'You can only add 7 Foo to the cart.' } },
      { status: 200, json: {} } // clear
    ]);
    const result = await probeShopifyCart({ origin: 'https://shop.example', variantId: '123', fetchImpl, maxRequests: 6 });
    assert.equal(result.status, 'ok');
    assert.equal(result.qty, 7);
    assert.equal(calls.length, 2);
    assert.match(calls[1].url, /\/cart\/clear\.js$/);
  });

  test('all requests include User-Agent header', async () => {
    const { fetchImpl, calls } = createMockFetch([
      { status: 200, json: {} },
      { status: 200, json: { items: [{ quantity: 12 }] } },
      { status: 200, json: {} } // clear
    ]);
    await probeShopifyCart({ origin: 'https://shop.example', variantId: '123', fetchImpl, maxRequests: 6 });
    for (const call of calls) {
      assert.equal(call.options.headers['User-Agent'], 'MachinedPensStockWatch/1.0 (+https://machinedpens.github.io/stock-watch/; stock-availability notifier)');
    }
  });

  test('200 then cart.js quantity 12 returns ok 12', async () => {
    const { fetchImpl, calls } = createMockFetch([
      { status: 200, json: {} },
      { status: 200, json: { items: [{ quantity: 12 }] } },
      { status: 200, json: {} } // clear
    ]);
    const result = await probeShopifyCart({ origin: 'https://shop.example', variantId: '123', fetchImpl, maxRequests: 6 });
    assert.equal(result.status, 'ok');
    assert.equal(result.qty, 12);
    assert.equal(calls.length, 3);
  });

  test('200 then cart.js 5000 returns unbounded', async () => {
    const { fetchImpl, calls } = createMockFetch([
      { status: 200, json: {} },
      { status: 200, json: { items: [{ quantity: 5000 }] } },
      { status: 200, json: {} } // clear
    ]);
    const result = await probeShopifyCart({ origin: 'https://shop.example', variantId: '123', fetchImpl, maxRequests: 6 });
    assert.equal(result.status, 'unbounded');
    assert.equal(result.qty, undefined);
  });

  test('429 returns blocked', async () => {
    const { fetchImpl, calls } = createMockFetch([
      { status: 429, json: {} },
      { status: 200, json: {} } // clear
    ]);
    const result = await probeShopifyCart({ origin: 'https://shop.example', variantId: '123', fetchImpl, maxRequests: 6 });
    assert.equal(result.status, 'blocked');
  });

  test('422 with no number does binary search within maxRequests', async () => {
    // Simulate binary search: 5000->422, 2500->200, 3750->422, 3125->200, 3438->422, 3281->200 (6 requests)
    // Then clear (not counted)
    const responses = [
      { status: 422, json: { description: 'Cannot add that many.' } }, // 5000
      { status: 200, json: {} }, // 2500
      { status: 200, json: {} }, // clear after 2500
      { status: 422, json: { description: 'Cannot add that many.' } }, // 3750
      { status: 200, json: {} }, // 3125
      { status: 200, json: {} }, // clear after 3125
      { status: 422, json: { description: 'Cannot add that many.' } }, // 3438
      { status: 200, json: {} }, // 3281
      { status: 200, json: {} }, // clear after 3281
      { status: 200, json: {} }  // final clear
    ];
    const { fetchImpl, calls, getCallCount } = createMockFetch(responses);
    const result = await probeShopifyCart({ origin: 'https://shop.example', variantId: '123', fetchImpl, maxRequests: 6 });
    // Non-clear requests should be <= 6
    const nonClearCalls = calls.filter(c => !c.url.includes('/cart/clear.js'));
    assert.ok(nonClearCalls.length <= 6, `non-clear calls ${nonClearCalls.length} > 6`);
    assert.equal(result.status, 'ok');
    assert.ok(typeof result.qty === 'number');
  });

  test('422 with no number makes final clear.js call after binary search ends', async () => {
    // Binary search uses all 6 requests, then final clear should still be called
    const responses = [
      { status: 422, json: { description: 'Cannot add that many.' } }, // 5000 (initial add)
      { status: 422, json: { description: 'Cannot add that many.' } }, // 2500
      { status: 422, json: { description: 'Cannot add that many.' } }, // 1250
      { status: 422, json: { description: 'Cannot add that many.' } }, // 625
      { status: 422, json: { description: 'Cannot add that many.' } }, // 312
      { status: 422, json: { description: 'Cannot add that many.' } }, // 156
      { status: 422, json: { description: 'Cannot add that many.' } }, // 78
      { status: 200, json: {} }  // final clear
    ];
    const { fetchImpl, calls } = createMockFetch(responses);
    const result = await probeShopifyCart({ origin: 'https://shop.example', variantId: '123', fetchImpl, maxRequests: 6 });
    // Should have made final clear call
    const clearCalls = calls.filter(c => c.url.includes('/cart/clear.js'));
    assert.ok(clearCalls.length >= 1, 'final clear.js should be called');
    assert.equal(result.status, 'error'); // lo = 0, so error
  });

  test('clearCart does not count toward maxRequests - binary search uses all 6 for probes', async () => {
    // Initial add (1) + 5 probes = 6 counted requests, but clear calls in between don't count
    // So we can have: add(5000)->422, probe(2500)->200, clear, probe(3750)->422, clear, probe(3125)->200, clear, probe(3438)->422, clear, probe(3281)->200, clear, probe(3359)->422, final clear
    // That's 6 probes + 1 initial = 7 add/probe requests, but maxRequests=6 should limit to 6 total add/probe
    // Actually: initial add=1, then loop runs while requests < 6, so 5 more probes = 6 total add/probe
    const responses = [
      { status: 422, json: { description: 'Cannot add that many.' } }, // 5000 (initial add) - request 1
      { status: 200, json: {} }, // 2500 - request 2
      { status: 200, json: {} }, // clear after 2500 (not counted)
      { status: 422, json: { description: 'Cannot add that many.' } }, // 3750 - request 3
      { status: 200, json: {} }, // clear after 3750 (not counted)
      { status: 200, json: {} }, // 3125 - request 4
      { status: 200, json: {} }, // clear after 3125 (not counted)
      { status: 422, json: { description: 'Cannot add that many.' } }, // 3438 - request 5
      { status: 200, json: {} }, // clear after 3438 (not counted)
      { status: 200, json: {} }, // 3281 - request 6
      { status: 200, json: {} }, // clear after 3281 (not counted)
      { status: 200, json: {} }  // final clear (not counted)
    ];
    const { fetchImpl, calls } = createMockFetch(responses);
    const result = await probeShopifyCart({ origin: 'https://shop.example', variantId: '123', fetchImpl, maxRequests: 6 });
    // Non-clear requests should be exactly 6 (1 initial + 5 probes)
    const nonClearCalls = calls.filter(c => !c.url.includes('/cart/clear.js'));
    assert.equal(nonClearCalls.length, 6, `expected 6 non-clear calls, got ${nonClearCalls.length}`);
    // Should have multiple clear calls (intermediate + final)
    const clearCalls = calls.filter(c => c.url.includes('/cart/clear.js'));
    assert.ok(clearCalls.length >= 2, 'should have intermediate clears + final clear');
    assert.equal(result.status, 'ok');
    assert.ok(typeof result.qty === 'number');
  });

  test('dryRun makes zero fetch calls', async () => {
    const { fetchImpl, calls } = createMockFetch([]);
    const result = await probeShopifyCart({ origin: 'https://shop.example', variantId: '123', fetchImpl, dryRun: true });
    assert.equal(result.status, 'dryrun');
    assert.equal(calls.length, 0);
  });
});

describe('isCartEligible', () => {
  test('false for kyuseido even if enabled', () => {
    const watch = { id: 'kyuseido', cart_qty: { enabled: true, terms_checked: true }, check: { method: 'shopify-collection' } };
    assert.equal(isCartEligible(watch), false);
  });
  test('false when terms_checked missing', () => {
    const watch = { id: 'test-shop', cart_qty: { enabled: true }, check: { method: 'shopify-collection' } };
    assert.equal(isCartEligible(watch), false);
  });
  test('true for enabled shopify watch with terms_checked', () => {
    const watch = { id: 'test-shop', cart_qty: { enabled: true, terms_checked: true }, check: { method: 'shopify-collection' } };
    assert.equal(isCartEligible(watch), true);
  });
  test('false for disabled_reason', () => {
    const watch = { id: 'test-shop', cart_qty: { enabled: true, terms_checked: true, disabled_reason: 'blocked' }, check: { method: 'shopify-collection' } };
    assert.equal(isCartEligible(watch), false);
  });
  test('false for non-shopify method', () => {
    const watch = { id: 'test-shop', cart_qty: { enabled: true, terms_checked: true }, check: { method: 'html' } };
    assert.equal(isCartEligible(watch), false);
  });
});

describe('isCartEligibleWithState', () => {
  test('false when state has disabled_reason', () => {
    const watch = { id: 'test-shop', cart_qty: { enabled: true, terms_checked: true }, check: { method: 'shopify-collection' } };
    const state = { 'test-shop': { cart_meta: { disabled_reason: 'auto-disabled after 2 consecutive blocks' } } };
    assert.equal(isCartEligibleWithState(watch, state), false);
  });
  test('true when state has no disabled_reason', () => {
    const watch = { id: 'test-shop', cart_qty: { enabled: true, terms_checked: true }, check: { method: 'shopify-collection' } };
    const state = { 'test-shop': { cart_meta: {} } };
    assert.equal(isCartEligibleWithState(watch, state), true);
  });
  test('true when state is missing', () => {
    const watch = { id: 'test-shop', cart_qty: { enabled: true, terms_checked: true }, check: { method: 'shopify-collection' } };
    const state = {};
    assert.equal(isCartEligibleWithState(watch, state), true);
  });
});

describe('buildCartQueue', () => {
  const nowMs = Date.now();
  const watches = [
    { id: 'shop1', url: 'https://shop1.example', cart_qty: { enabled: true, terms_checked: true }, check: { method: 'shopify-collection' } },
    { id: 'shop2', url: 'https://shop2.example', cart_qty: { enabled: true, terms_checked: true }, check: { method: 'shopify-collection' } }
  ];
  const state = {
    shop1: { products: { '101': { available: true, product_url: 'https://shop1.example/p1' } }, cart_meta: {} },
    shop2: { products: { '102': { available: true, product_url: 'https://shop2.example/p2' } }, cart_meta: {} }
  };

  test('restock event queues first count', () => {
    const events = [{ type: 'restock', watch_id: 'shop1', product_url: 'https://shop1.example/p1' }];
    const { queue } = buildCartQueue({ watches, state, events, nowMs, cap: 5 });
    assert.equal(queue.length, 1);
    assert.equal(queue[0].kind, 'first');
    assert.equal(queue[0].watchId, 'shop1');
  });

  test('in-stock product with no qty_cart and no event is not queued', () => {
    const events = [];
    const { queue } = buildCartQueue({ watches, state, events, nowMs, cap: 5 });
    assert.equal(queue.length, 0);
  });

  test('repeat queued when qty_cart set', () => {
    state.shop1.products['101'].qty_cart = 5;
    const events = [];
    const { queue } = buildCartQueue({ watches, state, events, nowMs, cap: 5 });
    assert.equal(queue.length, 1);
    assert.equal(queue[0].kind, 'repeat');
  });

  test('cap 5 and 1 per host', () => {
    // Reset
    delete state.shop1.products['101'].qty_cart;
    const manyWatches = Array.from({ length: 10 }, (_, i) => ({
      id: `shop${i}`,
      url: `https://shop${i}.example`,
      cart_qty: { enabled: true, terms_checked: true },
      check: { method: 'shopify-collection' }
    }));
    const manyState = {};
    for (const w of manyWatches) {
      manyState[w.id] = { products: { '101': { available: true, product_url: w.url + '/p1' } }, cart_meta: {} };
    }
    const events = manyWatches.map(w => ({ type: 'restock', watch_id: w.id, product_url: w.url + '/p1' }));
    const { queue, overflow } = buildCartQueue({ watches: manyWatches, state: manyState, events, nowMs, cap: 5 });
    assert.equal(queue.length, 5);
    const hosts = new Set(queue.map(e => e.host));
    assert.equal(hosts.size, 5);
    assert.equal(overflow.length, 5);
  });

  test('6h dedupe for first count only', () => {
    delete state.shop1.products['101'].qty_cart;
    state.shop1.products['101'].qty_cart_at = new Date(nowMs - 3 * 3600 * 1000).toISOString(); // 3 hours ago
    const events = [{ type: 'restock', watch_id: 'shop1', product_url: 'https://shop1.example/p1' }];
    const { queue } = buildCartQueue({ watches, state, events, nowMs, cap: 5 });
    assert.equal(queue.length, 0); // deduped

    // But repeat should still queue (keep recent qty_cart_at)
    state.shop1.products['101'].qty_cart = 5;
    // qty_cart_at remains 3 hours ago
    const { queue: queue2 } = buildCartQueue({ watches, state, events, nowMs, cap: 5 });
    assert.equal(queue2.length, 1);
    assert.equal(queue2[0].kind, 'repeat');
  });
});

describe('runCartPass', () => {
  test('STOCK_CART_DISABLED=1 makes zero fetch calls', async () => {
    const { fetchImpl, calls } = createMockFetch([]);
    const result = await runCartPass({
      watches: [],
      state: {},
      events: [],
      env: { STOCK_CART_DISABLED: '1' },
      fetchImpl
    });
    assert.equal(result.skipped, 'disabled');
    assert.equal(calls.length, 0);
  });
});

describe('appendQtyHistory', () => {
  test('appends on change', () => {
    const history = {};
    const nowMs = Date.now();
    assert.equal(appendQtyHistory(history, 'w1', 'p1', 10, 'c', nowMs, HEARTBEAT_MS.c), true);
    assert.equal(history.w1.p1.length, 1);
    assert.equal(history.w1.p1[0][1], 10);
  });

  test('does not append on same qty', () => {
    const history = { w1: { p1: [[Math.floor(Date.now() / 60000), 10, 'c']] } };
    const nowMs = Date.now();
    assert.equal(appendQtyHistory(history, 'w1', 'p1', 10, 'c', nowMs, HEARTBEAT_MS.c), false);
    assert.equal(history.w1.p1.length, 1);
  });

  test('appends after heartbeat', () => {
    const oldMin = Math.floor((Date.now() - 25 * 3600 * 1000) / 60000);
    const history = { w1: { p1: [[oldMin, 10, 'c']] } };
    const nowMs = Date.now();
    assert.equal(appendQtyHistory(history, 'w1', 'p1', 10, 'c', nowMs, HEARTBEAT_MS.c), true);
    assert.equal(history.w1.p1.length, 2);
  });
});

describe('historyLine', () => {
  test('shows where the sell-down started on an earlier day', () => {
    const nowMs = new Date('2024-12-14T12:00:00-05:00').getTime(); // Dec 14 in NY
    const points = [
      [Math.floor(new Date('2024-12-10T12:00:00-05:00').getTime() / 60000), 40, 'c'],
      [Math.floor(new Date('2024-12-14T10:00:00-05:00').getTime() / 60000), 12, 'c'],
      [Math.floor(new Date('2024-12-14T12:00:00-05:00').getTime() / 60000), 3, 'c']
    ];
    const line = historyLine(points, nowMs);
    assert.equal(line, 'started at 40 on Dec 10 (4d ago)');
  });

  test('uses on <date> when the start day is not today', () => {
    const nowMs = new Date('2024-12-15T12:00:00-05:00').getTime(); // Dec 15 in NY
    const points = [
      [Math.floor(new Date('2024-12-10T12:00:00-05:00').getTime() / 60000), 40, 'c'],
      [Math.floor(new Date('2024-12-14T10:00:00-05:00').getTime() / 60000), 12, 'c'],
      [Math.floor(new Date('2024-12-14T12:00:00-05:00').getTime() / 60000), 3, 'c']
    ];
    const line = historyLine(points, nowMs);
    assert.equal(line, 'started at 40 on Dec 10 (5d ago)');
  });

  test('returns empty for fewer than 2 distinct points', () => {
    const nowMs = Date.now();
    const points = [[Math.floor(nowMs / 60000), 10, 'c']];
    assert.equal(historyLine(points, nowMs), '');
    const points2 = [
      [Math.floor(nowMs / 60000), 10, 'c'],
      [Math.floor(nowMs / 60000) + 1, 10, 'c']
    ];
    assert.equal(historyLine(points2, nowMs), '');
  });

  test('shows started at N today for a same-day sell-down', () => {
    const nowMs = new Date('2026-12-18T23:00:00-05:00').getTime();
    const points = [
      [Math.floor(new Date('2026-12-18T09:47:00-05:00').getTime() / 60000), 28, 'c'],
      [Math.floor(new Date('2026-12-18T13:32:00-05:00').getTime() / 60000), 14, 'c'],
      [Math.floor(new Date('2026-12-18T14:48:00-05:00').getTime() / 60000), 13, 'c'],
      [Math.floor(new Date('2026-12-18T16:02:00-05:00').getTime() / 60000), 12, 'c'],
      [Math.floor(new Date('2026-12-18T17:17:00-05:00').getTime() / 60000), 9, 'c'],
      [Math.floor(new Date('2026-12-18T19:47:00-05:00').getTime() / 60000), 7, 'c'],
      [Math.floor(new Date('2026-12-18T22:02:00-05:00').getTime() / 60000), 6, 'c']
    ];
    const line = historyLine(points, nowMs);
    assert.equal(line, 'started at 28 today (13h ago)');
  });

  test('shows restocked to N after a mid-history restock', () => {
    const nowMs = new Date('2026-12-18T23:00:00-05:00').getTime();
    const points = [
      [Math.floor(new Date('2026-12-17T18:32:00-05:00').getTime() / 60000), 11, 'c'],
      [Math.floor(new Date('2026-12-18T12:18:00-05:00').getTime() / 60000), 43, 'c'],
      [Math.floor(new Date('2026-12-18T18:33:00-05:00').getTime() / 60000), 42, 'c']
    ];
    const line = historyLine(points, nowMs);
    assert.equal(line, 'restocked to 43 today (10h ago)');
  });

  test('ignores +1 bumps when finding the run start', () => {
    const nowMs = new Date('2026-12-18T23:00:00-05:00').getTime();
    const points = [
      [Math.floor(new Date('2026-12-16T17:47:00-05:00').getTime() / 60000), 52, 'c'],
      [Math.floor(new Date('2026-12-18T02:17:00-05:00').getTime() / 60000), 51, 'c'],
      [Math.floor(new Date('2026-12-18T21:17:00-05:00').getTime() / 60000), 52, 'c'],
      [Math.floor(new Date('2026-12-18T23:47:00-05:00').getTime() / 60000), 51, 'c']
    ];
    const line = historyLine(points, nowMs);
    assert.equal(line, 'started at 52 on Dec 16 (2d ago)');
  });

  test('returns empty when the latest quantity is at or above the run start', () => {
    const nowMs = new Date('2026-12-18T23:00:00-05:00').getTime();
    const points = [
      [Math.floor(new Date('2026-12-16T00:00:00-05:00').getTime() / 60000), 13, 'c'],
      [Math.floor(new Date('2026-12-17T00:00:00-05:00').getTime() / 60000), 24, 'c'],
      [Math.floor(new Date('2026-12-17T00:00:00-05:00').getTime() / 60000), 30, 'c'],
      [Math.floor(new Date('2026-12-18T00:00:00-05:00').getTime() / 60000), 30, 'c']
    ];
    const line = historyLine(points, nowMs);
    assert.equal(line, '');
  });

  test('shows minutes ago when under an hour', () => {
    const nowMs = new Date('2026-12-18T23:00:00-05:00').getTime();
    const points = [
      [Math.floor(new Date('2026-12-18T22:15:00-05:00').getTime() / 60000), 28, 'c'],
      [Math.floor(new Date('2026-12-18T22:50:00-05:00').getTime() / 60000), 6, 'c']
    ];
    const line = historyLine(points, nowMs);
    assert.equal(line, 'started at 28 today (45m ago)');
  });

  test('omits the relative time when under a minute', () => {
    const nowMs = new Date('2026-12-18T22:15:30-05:00').getTime();
    const points = [
      [Math.floor(new Date('2026-12-18T22:15:00-05:00').getTime() / 60000), 28, 'c'],
      [Math.floor(new Date('2026-12-18T22:50:00-05:00').getTime() / 60000), 6, 'c']
    ];
    const line = historyLine(points, nowMs);
    assert.equal(line, 'started at 28 today');
  });
});

describe('buildCartQueue variant ids', () => {
  test('collapsed p:<id> records are never queued; origin comes from product url', () => {
    const nowMs = Date.now();
    const watches = [{ id: 's', url: 'https://s.example/collections/all', cart_qty: { enabled: true, terms_checked: true }, check: { method: 'shopify-collection' } }];
    const state = { s: { products: {
      'p:9': { available: true, url: 'https://www.s.example/products/a', product_url: 'https://www.s.example/products/a' },
      '123': { available: true, url: 'https://www.s.example/products/b', product_url: 'https://www.s.example/products/b' } } } };
    const events = [{ type: 'restock', watch_id: 's', product_url: 'https://www.s.example/products/a' }, { type: 'new', watch_id: 's', product_url: 'https://www.s.example/products/b' }];
    const { queue } = buildCartQueue({ watches, state, events, nowMs });
    assert.equal(queue.length, 1);
    assert.equal(queue[0].pid, '123');
    assert.equal(queue[0].origin, 'https://www.s.example');
  });
});
