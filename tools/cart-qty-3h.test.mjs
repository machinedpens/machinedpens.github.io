import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseRobotsDisallowsCart,
  checkRobotsAllowsCart,
  classifyWatchFor3hCart,
  build3hCartQueue,
  run3hCartPass,
  syncStockNowAndHistory,
  PUBLISHED_QTY_WATCHES,
  TERMS_EXCLUDED_WATCHES,
  COLLAPSED_CART_WATCHES,
  NEVER_CART_3H
} from './cart-qty-3h.mjs';
import { NEVER_CART } from './cart-qty.mjs';

describe('parseRobotsDisallowsCart', () => {
  test('returns false for clean robots.txt', () => {
    const robots = `User-agent: *
Disallow: /admin
Disallow: /checkout`;
    assert.equal(parseRobotsDisallowsCart(robots), false);
  });

  test('returns false for Disallow: /cart (Shopify default ignored)', () => {
    const robots = `User-agent: *
Disallow: /cart`;
    assert.equal(parseRobotsDisallowsCart(robots), false);
  });

  test('returns false for Disallow: /cart/ (Shopify default ignored)', () => {
    const robots = `User-agent: *
Disallow: /cart/`;
    assert.equal(parseRobotsDisallowsCart(robots), false);
  });

  test('returns true for Disallow: /', () => {
    const robots = `User-agent: *
Disallow: /`;
    assert.equal(parseRobotsDisallowsCart(robots), true);
  });

  test('returns false for Disallow: /cart* (Shopify default ignored)', () => {
    const robots = `User-agent: *
Disallow: /cart*`;
    assert.equal(parseRobotsDisallowsCart(robots), false);
  });

  test('ignores Disallow under different User-agent', () => {
    const robots = `User-agent: Googlebot
Disallow: /cart
User-agent: *
Disallow: /admin`;
    assert.equal(parseRobotsDisallowsCart(robots), false);
  });

  test('returns false for our user agent with Disallow: /cart (Shopify default ignored)', () => {
    const robots = `User-agent: MachinedPensStockWatch
Disallow: /cart
User-agent: *
Disallow: /admin`;
    assert.equal(parseRobotsDisallowsCart(robots), false);
  });

  test('returns true for our user agent with Disallow: /', () => {
    const robots = `User-agent: MachinedPensStockWatch
Disallow: /`;
    assert.equal(parseRobotsDisallowsCart(robots), true);
  });

  test('ignores comments', () => {
    const robots = `# Comment
User-agent: *
# Disallow: /cart
Disallow: /admin`;
    assert.equal(parseRobotsDisallowsCart(robots), false);
  });

  test('case insensitive - /CART ignored', () => {
    const robots = `user-agent: *
disallow: /CART`;
    assert.equal(parseRobotsDisallowsCart(robots), false);
  });
});

describe('classifyWatchFor3hCart', () => {
  const nowMs = Date.now();
  const baseWatch = {
    id: 'test-watch',
    check: { method: 'shopify-collection' },
    url: 'https://example.com',
    cart_qty: { enabled: true, terms_checked: true }
  };
  const baseState = {
    'test-watch': {
      products: {
        '12345': { available: true, url: 'https://example.com/products/12345' },
        '67890': { available: true, url: 'https://example.com/products/67890' }
      }
    }
  };

  test('excludes non-shopify', () => {
    const watch = { ...baseWatch, check: { method: 'woocommerce' } };
    const result = classifyWatchFor3hCart(watch, baseState, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'non-shopify');
  });

  test('excludes NEVER_CART', () => {
    const watch = { ...baseWatch, id: NEVER_CART[0] };
    const result = classifyWatchFor3hCart(watch, baseState, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'never-cart');
  });

  test('excludes TERMS_EXCLUDED_WATCHES', () => {
    const watch = { ...baseWatch, id: TERMS_EXCLUDED_WATCHES[0] };
    const result = classifyWatchFor3hCart(watch, baseState, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'terms-excluded');
  });

  test('excludes PUBLISHED_QTY_WATCHES', () => {
    const watch = { ...baseWatch, id: PUBLISHED_QTY_WATCHES[0] };
    const result = classifyWatchFor3hCart(watch, baseState, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'published-qty');
  });

  test('excludes native qty via watch.shopify_qty', () => {
    const watch = { ...baseWatch, shopify_qty: true };
    const result = classifyWatchFor3hCart(watch, baseState, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'native-qty');
  });

  test('excludes native qty via watch.qty_source', () => {
    const watch = { ...baseWatch, qty_source: 'api' };
    const result = classifyWatchFor3hCart(watch, baseState, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'native-qty');
  });

  test('excludes native qty via product qty', () => {
    const state = {
      'test-watch': {
        products: {
          '12345': { available: true, qty: 5 }
        }
      }
    };
    const result = classifyWatchFor3hCart(baseWatch, state, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'native-qty');
  });

  test('excludes disabled via watch.cart_qty.disabled_reason', () => {
    const watch = { ...baseWatch, cart_qty: { enabled: true, terms_checked: true, disabled_reason: 'manual' } };
    const result = classifyWatchFor3hCart(watch, baseState, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'disabled');
  });

  test('excludes disabled via state.cart_meta.disabled_reason', () => {
    const state = {
      'test-watch': {
        products: baseState['test-watch'].products,
        cart_meta: { disabled_reason: 'auto-disabled' }
      }
    };
    const result = classifyWatchFor3hCart(baseWatch, state, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'disabled');
  });

  test('excludes backoff', () => {
    const state = {
      'test-watch': {
        products: baseState['test-watch'].products,
        cart_meta: { backoff_until: new Date(nowMs + 3600000).toISOString() }
      }
    };
    const result = classifyWatchFor3hCart(baseWatch, state, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'backoff');
  });

  test('excludes no in-stock products', () => {
    const state = {
      'test-watch': {
        products: {
          '12345': { available: false }
        }
      }
    };
    const result = classifyWatchFor3hCart(baseWatch, state, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'no-in-stock');
  });

  test('excludes collapse_variants', () => {
    const watch = { ...baseWatch, collapse_variants: true };
    const result = classifyWatchFor3hCart(watch, baseState, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'no-numeric-variant-id');
  });

  test('eligible for collapsed cart watch with p: records (tactile-turn)', () => {
    const watch = { ...baseWatch, id: 'tactile-turn', collapse_variants: true };
    const state = {
      'tactile-turn': {
        products: {
          'p:123': { available: true, url: 'https://tactile-turn.com/products/123' }
        }
      }
    };
    const result = classifyWatchFor3hCart(watch, state, nowMs);
    assert.equal(result.eligible, true);
    assert.equal(result.reason, null);
  });

  test('eligible for collapsed cart watch with p: records (nottingham-tactical)', () => {
    const watch = { ...baseWatch, id: 'nottingham-tactical', collapse_variants: true };
    const state = {
      'nottingham-tactical': {
        products: {
          'p:456': { available: true, url: 'https://nottingham-tactical.com/products/456' }
        }
      }
    };
    const result = classifyWatchFor3hCart(watch, state, nowMs);
    assert.equal(result.eligible, true);
    assert.equal(result.reason, null);
  });

  test('excludes gravitas via NEVER_CART_3H', () => {
    const watch = { ...baseWatch, id: 'gravitas', collapse_variants: true };
    const state = {
      'gravitas': {
        products: {
          'p:789': { available: true, url: 'https://gravitas.com/products/789' }
        }
      }
    };
    const result = classifyWatchFor3hCart(watch, state, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'never-cart');
  });

  test('excludes non-collapsed cart watch with collapse_variants true and p: records', () => {
    const watch = { ...baseWatch, id: 'blackside-customs', collapse_variants: true };
    const state = {
      'blackside-customs': {
        products: {
          'p:123': { available: true, url: 'https://blackside-customs.com/products/123' }
        }
      }
    };
    const result = classifyWatchFor3hCart(watch, state, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'no-numeric-variant-id');
  });

  test('excludes thorn-mill via NEVER_CART_3H', () => {
    const watch = { ...baseWatch, id: 'thorn-mill' };
    const state = {
      'thorn-mill': {
        products: {
          '12345': { available: true, url: 'https://thorn-mill.com/products/12345' }
        }
      }
    };
    const result = classifyWatchFor3hCart(watch, state, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'never-cart');
  });

  test('excludes q3d via NEVER_CART_3H', () => {
    const watch = { ...baseWatch, id: 'q3d' };
    const state = {
      'q3d': {
        products: {
          '12345': { available: true, url: 'https://www.shopq3d.com/products/12345' }
        }
      }
    };
    const result = classifyWatchFor3hCart(watch, state, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'never-cart');
  });

  test('excludes penchetta via NEVER_CART_3H', () => {
    const watch = { ...baseWatch, id: 'penchetta' };
    const state = {
      'penchetta': {
        products: {
          '12345': { available: true, url: 'https://www.penchetta.com/products/12345' }
        }
      }
    };
    const result = classifyWatchFor3hCart(watch, state, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'never-cart');
  });

  test('excludes machinewise via NEVER_CART_3H', () => {
    const watch = { ...baseWatch, id: 'machinewise' };
    const state = {
      'machinewise': {
        products: {
          '12345': { available: true, url: 'https://machinewise.com/products/12345' }
        }
      }
    };
    const result = classifyWatchFor3hCart(watch, state, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'never-cart');
  });

  test('excludes zero numeric variant ids', () => {
    const state = {
      'test-watch': {
        products: {
          'abc': { available: true },
          'def': { available: true }
        }
      }
    };
    const result = classifyWatchFor3hCart(baseWatch, state, nowMs);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'no-numeric-variant-id');
  });

  test('eligible with correct counts', () => {
    const result = classifyWatchFor3hCart(baseWatch, baseState, nowMs);
    assert.equal(result.eligible, true);
    assert.equal(result.reason, null);
    assert.equal(result.inStockCount, 2);
    assert.equal(result.numericInStockCount, 2);
  });

  test('eligible with mixed numeric and non-numeric', () => {
    const state = {
      'test-watch': {
        products: {
          '12345': { available: true },
          'abc': { available: true }
        }
      }
    };
    const result = classifyWatchFor3hCart(baseWatch, state, nowMs);
    assert.equal(result.eligible, true);
    assert.equal(result.inStockCount, 2);
    assert.equal(result.numericInStockCount, 1);
  });
});

describe('COLLAPSED_CART_WATCHES constant', () => {
  test('matches expected list', () => {
    assert.deepEqual(COLLAPSED_CART_WATCHES, ['tactile-turn', 'nottingham-tactical']);
  });
});

describe('NEVER_CART_3H constant', () => {
  test('matches expected list', () => {
    assert.deepEqual(NEVER_CART_3H, ['gravitas', 'thorn-mill', 'q3d', 'penchetta', 'machinewise']);
  });
});

describe('build3hCartQueue', () => {
  const nowMs = Date.now();
  const baseWatch = (id, overrides = {}) => ({
    id,
    check: { method: 'shopify-collection' },
    url: `https://${id}.com`,
    cart_qty: { enabled: true, terms_checked: true },
    ...overrides
  });

  const baseState = (watchId, products) => ({
    [watchId]: { products }
  });

  test('round-robin interleaving across hosts', () => {
    const watches = [
      baseWatch('watch1', { url: 'https://host1.com' }),
      baseWatch('watch2', { url: 'https://host2.com' }),
      baseWatch('watch3', { url: 'https://host3.com' })
    ];
    const state = {
      watch1: { products: { '1': { available: true, url: 'https://host1.com/p/1' } } },
      watch2: { products: { '2': { available: true, url: 'https://host2.com/p/2' } } },
      watch3: { products: { '3': { available: true, url: 'https://host3.com/p/3' } } }
    };
    const { queue } = build3hCartQueue({ watches, state, nowMs, maxPerHost: 10, maxTotal: 10 });
    assert.equal(queue.length, 3);
    assert.equal(queue[0].host, 'host1.com');
    assert.equal(queue[1].host, 'host2.com');
    assert.equal(queue[2].host, 'host3.com');
  });

  test('respects maxPerHost', () => {
    const watches = [baseWatch('watch1', { url: 'https://host1.com' })];
    const products = {};
    for (let i = 1; i <= 20; i++) {
      products[String(i)] = { available: true, url: `https://host1.com/p/${i}` };
    }
    const state = { watch1: { products } };
    const { queue } = build3hCartQueue({ watches, state, nowMs, maxPerHost: 5, maxTotal: 100 });
    assert.equal(queue.length, 5);
  });

  test('respects maxTotal', () => {
    const watches = [
      baseWatch('watch1', { url: 'https://host1.com' }),
      baseWatch('watch2', { url: 'https://host2.com' })
    ];
    const state = {
      watch1: { products: { '1': { available: true, url: 'https://host1.com/p/1' } } },
      watch2: { products: { '2': { available: true, url: 'https://host2.com/p/2' } } }
    };
    const { queue } = build3hCartQueue({ watches, state, nowMs, maxPerHost: 10, maxTotal: 1 });
    assert.equal(queue.length, 1);
  });

  test('oldest qty_cart_at first (never-counted first)', () => {
    const watches = [baseWatch('watch1', { url: 'https://host1.com' })];
    const state = {
      watch1: {
        products: {
          '1': { available: true, url: 'https://host1.com/p/1', qty_cart_at: '2024-01-02T00:00:00Z' },
          '2': { available: true, url: 'https://host1.com/p/2', qty_cart_at: '2024-01-01T00:00:00Z' },
          '3': { available: true, url: 'https://host1.com/p/3' } // never counted
        }
      }
    };
    const { queue } = build3hCartQueue({ watches, state, nowMs, maxPerHost: 10, maxTotal: 10 });
    assert.equal(queue[0].pid, '3'); // never counted first
    assert.equal(queue[1].pid, '2'); // older
    assert.equal(queue[2].pid, '1'); // newer
  });

  test('filters by robotsAllowedByOrigin', () => {
    const watches = [
      baseWatch('watch1', { url: 'https://allowed.com' }),
      baseWatch('watch2', { url: 'https://disallowed.com' })
    ];
    const state = {
      watch1: { products: { '1': { available: true, url: 'https://allowed.com/p/1' } } },
      watch2: { products: { '2': { available: true, url: 'https://disallowed.com/p/2' } } }
    };
    const robotsAllowedByOrigin = new Map([
      ['https://allowed.com', true],
      ['https://disallowed.com', false]
    ]);
    const { queue, excludedWatches } = build3hCartQueue({ watches, state, nowMs, maxPerHost: 10, maxTotal: 10, robotsAllowedByOrigin });
    assert.equal(queue.length, 1);
    assert.equal(queue[0].watchId, 'watch1');
    assert.deepEqual(excludedWatches.map(({ watchId, reason }) => ({ watchId, reason })), [{ watchId: 'watch2', reason: 'robots-disallow-cart' }]);
  });

  test('skips products with native qty', () => {
    const watches = [baseWatch('watch1', { url: 'https://host1.com' })];
    const state = {
      watch1: {
        products: {
          '1': { available: true, url: 'https://host1.com/p/1', qty: 5 },
          '2': { available: true, url: 'https://host1.com/p/2' }
        }
      }
    };
    const { queue } = build3hCartQueue({ watches, state, nowMs, maxPerHost: 10, maxTotal: 10 });
    assert.equal(queue.length, 1);
    assert.equal(queue[0].pid, '2');
  });

  test('skips non-numeric variant ids', () => {
    const watches = [baseWatch('watch1', { url: 'https://host1.com' })];
    const state = {
      watch1: {
        products: {
          'abc': { available: true, url: 'https://host1.com/p/abc' },
          '123': { available: true, url: 'https://host1.com/p/123' }
        }
      }
    };
    const { queue } = build3hCartQueue({ watches, state, nowMs, maxPerHost: 10, maxTotal: 10 });
    assert.equal(queue.length, 1);
    assert.equal(queue[0].pid, '123');
  });
});

describe('run3hCartPass', () => {
  const nowMs = Date.now();
  const baseWatch = (id, overrides = {}) => ({
    id,
    check: { method: 'shopify-collection' },
    url: `https://${id}.com`,
    cart_qty: { enabled: true, terms_checked: true, max_requests: 6 },
    ...overrides
  });

  const baseState = (watchId, products) => ({
    [watchId]: { products, cart_meta: {} }
  });

  let fetchMock;
  let sleepMock;
  let logMock;

  beforeEach(() => {
    fetchMock = mock.fn();
    sleepMock = mock.fn(async () => {});
    logMock = mock.fn();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  test('dryRun makes zero cart calls', async () => {
    const watches = [baseWatch('watch1')];
    const state = baseState('watch1', { '123': { available: true, url: 'https://watch1.com/p/123' } });
    const result = await run3hCartPass({
      watches,
      state,
      nowMs,
      fetchImpl: fetchMock,
      sleep: sleepMock,
      dryRun: true,
      checkRobots: false,
      log: logMock
    });
    assert.equal(result.dryRun, true);
    assert.equal(result.queued, 1);
    assert.equal(result.done, 0);
    assert.equal(fetchMock.mock.callCount(), 0);
  });

  test('normal mode calls probeShopifyCart and updates state', async () => {
    // Mock probeShopifyCart by mocking fetch to return successful cart add
    let callCount = 0;
    fetchMock.mock.mockImplementation(async (url, options) => {
      callCount++;
      if (url.includes('/cart/add.js')) {
        return {
          status: 200,
          ok: true,
          headers: new Map([['content-type', 'application/json']]),
          json: async () => ({ items: [{ id: 123, quantity: 5 }] })
        };
      }
      if (url.includes('/cart.js')) {
        return {
          status: 200,
          ok: true,
          headers: new Map([['content-type', 'application/json']]),
          json: async () => ({ items: [{ id: 123, quantity: 5 }] })
        };
      }
      if (url.includes('/cart/clear.js')) {
        return { status: 200, ok: true };
      }
      return { status: 404, ok: false };
    });

    const watches = [baseWatch('watch1')];
    const state = baseState('watch1', { '123': { available: true, url: 'https://watch1.com/p/123' } });
    const result = await run3hCartPass({
      watches,
      state,
      nowMs,
      fetchImpl: fetchMock,
      sleep: sleepMock,
      dryRun: false,
      log: logMock
    });
    assert.equal(result.dryRun, false);
    assert.equal(result.done, 1);
    assert.equal(result.results[0].status, 'ok');
    assert.equal(result.results[0].qty, 5);
    assert.equal(state['watch1'].products['123'].qty_cart, 5);
    assert.equal(state['watch1'].products['123'].qty_cart_status, 'ok');
    assert.equal(state['watch1'].cart_meta.blocks, 0);
  });

  test('handles blocked status and sets backoff', async () => {
    fetchMock.mock.mockImplementation(async (url) => {
      if (url.includes('/cart/add.js')) {
        return { status: 429, ok: false, headers: new Map() };
      }
      if (url.includes('/cart/clear.js')) {
        return { status: 200, ok: true };
      }
      return { status: 404, ok: false };
    });

    const watches = [baseWatch('watch1')];
    const state = baseState('watch1', { '123': { available: true, url: 'https://watch1.com/p/123' } });
    const result = await run3hCartPass({
      watches,
      state,
      nowMs,
      fetchImpl: fetchMock,
      sleep: sleepMock,
      dryRun: false,
      log: logMock
    });
    assert.equal(result.results[0].status, 'blocked');
    assert.equal(state['watch1'].products['123'].qty_cart_status, 'blocked');
    assert.ok(state['watch1'].cart_meta.backoff_until);
    assert.equal(state['watch1'].cart_meta.blocks, 1);
  });

  test('auto-disables after 2 consecutive blocks', async () => {
    fetchMock.mock.mockImplementation(async (url) => {
      if (url.includes('/cart/add.js')) {
        return { status: 429, ok: false, headers: new Map() };
      }
      if (url.includes('/cart/clear.js')) {
        return { status: 200, ok: true };
      }
      return { status: 404, ok: false };
    });

    const watches = [baseWatch('watch1')];
    const state = baseState('watch1', { '123': { available: true, url: 'https://watch1.com/p/123' } });
    state['watch1'].cart_meta.blocks = 1; // already one block

    await run3hCartPass({
      watches,
      state,
      nowMs,
      fetchImpl: fetchMock,
      sleep: sleepMock,
      dryRun: false,
      log: logMock
    });
    assert.equal(state['watch1'].cart_meta.blocks, 2);
    assert.equal(state['watch1'].cart_meta.disabled_reason, 'auto-disabled after 2 consecutive blocks');
  });

  test('skips remaining entries for blocked host', async () => {
    fetchMock.mock.mockImplementation(async (url) => {
      if (url.includes('/cart/add.js')) {
        return { status: 429, ok: false, headers: new Map() };
      }
      if (url.includes('/cart/clear.js')) {
        return { status: 200, ok: true };
      }
      return { status: 404, ok: false };
    });

    const watches = [
      baseWatch('watch1', { url: 'https://host1.com' }),
      baseWatch('watch2', { url: 'https://host1.com' })
    ];
    const state = {
      watch1: { products: { '1': { available: true, url: 'https://host1.com/p/1' } }, cart_meta: {} },
      watch2: { products: { '2': { available: true, url: 'https://host1.com/p/2' } }, cart_meta: {} }
    };
    const result = await run3hCartPass({
      watches,
      state,
      nowMs,
      fetchImpl: fetchMock,
      sleep: sleepMock,
      dryRun: false,
      maxPerHost: 10,
      maxTotal: 10,
      log: logMock
    });
    // First watch gets blocked, second should be skipped
    assert.equal(result.done, 1);
    assert.equal(result.results.length, 1);
  });

  test('respects budgetMs', async () => {
    let callCount = 0;
    fetchMock.mock.mockImplementation(async (url) => {
      callCount++;
      await new Promise(r => setTimeout(r, 10)); // simulate delay
      if (url.includes('/cart/add.js')) {
        return {
          status: 200,
          ok: true,
          headers: new Map([['content-type', 'application/json']]),
          json: async () => ({ items: [{ id: 123, quantity: 5 }] })
        };
      }
      if (url.includes('/cart.js')) {
        return {
          status: 200,
          ok: true,
          headers: new Map([['content-type', 'application/json']]),
          json: async () => ({ items: [{ id: 123, quantity: 5 }] })
        };
      }
      if (url.includes('/cart/clear.js')) {
        return { status: 200, ok: true };
      }
      return { status: 404, ok: false };
    });

    const watches = [
      baseWatch('watch1', { url: 'https://host1.com' }),
      baseWatch('watch2', { url: 'https://host2.com' })
    ];
    const state = {
      watch1: { products: { '1': { available: true, url: 'https://host1.com/p/1' } }, cart_meta: {} },
      watch2: { products: { '2': { available: true, url: 'https://host2.com/p/2' } }, cart_meta: {} }
    };
    const result = await run3hCartPass({
      watches,
      state,
      nowMs,
      fetchImpl: fetchMock,
      sleep: sleepMock,
      dryRun: false,
      budgetMs: 15, // very small budget
      log: logMock
    });
    // Should only process one due to budget
    assert.equal(result.done, 1);
  });
});

describe('run3hCartPass collapsed products', () => {
  const nowMs = Date.now();
  const baseWatch = (id, overrides = {}) => ({
    id,
    check: { method: 'shopify-collection' },
    url: `https://${id}.com`,
    cart_qty: { enabled: true, terms_checked: true, max_requests: 6 },
    collapse_variants: true,
    ...overrides
  });

  const baseState = (watchId, products) => ({
    [watchId]: { products, cart_meta: {} }
  });

  let fetchMock;
  let sleepMock;
  let logMock;

  beforeEach(() => {
    fetchMock = mock.fn();
    sleepMock = mock.fn(async () => {});
    logMock = mock.fn();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  test('partial unbounded: saves sum of bounded variants and records unbounded count', async () => {
    // Mock products.json for collapsed variants
    let lastAddedVariantId = null;
    fetchMock.mock.mockImplementation(async (url, options) => {
      if (url.includes('/products.json')) {
        return {
          status: 200,
          ok: true,
          headers: new Map([['content-type', 'application/json']]),
          json: async () => ({
            products: [{
              handle: 'test-product',
              variants: [
                { id: 111, available: true },
                { id: 222, available: true },
                { id: 333, available: true }
              ]
            }]
          })
        };
      }
      if (url.includes('/robots.txt')) {
        return {
          status: 200,
          ok: true,
          headers: new Map([['content-type', 'text/plain']]),
          text: async () => 'User-agent: *\nAllow: /'
        };
      }
      if (url.includes('/cart/add.js')) {
        const body = JSON.parse(options.body);
        lastAddedVariantId = body.items[0].id;
        return { status: 200, ok: true, headers: new Map([['content-type', 'application/json']]), json: async () => ({ items: [{ id: lastAddedVariantId, quantity: 1 }] }) };
      }
      if (url.includes('/cart.js')) {
        // Return quantity based on which variant was last added
        let qty = 0;
        if (lastAddedVariantId === 111) qty = 5000; // unbounded
        else if (lastAddedVariantId === 222) qty = 5; // bounded
        else if (lastAddedVariantId === 333) qty = 3; // bounded
        return {
          status: 200,
          ok: true,
          headers: new Map([['content-type', 'application/json']]),
          json: async () => ({ items: [{ id: lastAddedVariantId, quantity: qty }] })
        };
      }
      if (url.includes('/cart/clear.js')) {
        return { status: 200, ok: true };
      }
      return { status: 404, ok: false };
    });

    const watches = [baseWatch('tactile-turn', { url: 'https://tactile-turn.com' })];
    const state = baseState('tactile-turn', {
      'p:1': {
        available: true,
        url: 'https://tactile-turn.com/products/test-product',
        product_url: 'https://tactile-turn.com/products/test-product'
      }
    });

    const result = await run3hCartPass({
      watches,
      state,
      nowMs,
      fetchImpl: fetchMock,
      sleep: sleepMock,
      dryRun: false,
      checkRobots: true,
      log: logMock
    });

    assert.equal(result.done, 3); // 3 variants probed
    const rec = state['tactile-turn'].products['p:1'];
    // Sum of bounded variants: 5 + 3 = 8
    assert.equal(rec.qty_cart, 8);
    assert.equal(rec.qty_cart_status, 'ok');
    assert.equal(rec.qty_cart_unbounded, 1); // one unbounded variant
    assert.ok(rec.qty_cart_at);
    assert.equal(state['tactile-turn'].cart_meta.blocks, 0);
  });

  test('all unbounded: qty_cart absent and status unbounded', async () => {
    let lastAddedVariantId = null;
    fetchMock.mock.mockImplementation(async (url, options) => {
      if (url.includes('/products.json')) {
        return {
          status: 200,
          ok: true,
          headers: new Map([['content-type', 'application/json']]),
          json: async () => ({
            products: [{
              handle: 'test-product',
              variants: [
                { id: 111, available: true },
                { id: 222, available: true }
              ]
            }]
          })
        };
      }
      if (url.includes('/robots.txt')) {
        return {
          status: 200,
          ok: true,
          headers: new Map([['content-type', 'text/plain']]),
          text: async () => 'User-agent: *\nAllow: /'
        };
      }
      if (url.includes('/cart/add.js')) {
        const body = JSON.parse(options.body);
        lastAddedVariantId = body.items[0].id;
        return { status: 200, ok: true, headers: new Map([['content-type', 'application/json']]), json: async () => ({ items: [{ id: lastAddedVariantId, quantity: 1 }] }) };
      }
      if (url.includes('/cart.js')) {
        // Both variants unbounded - return 5000
        return {
          status: 200,
          ok: true,
          headers: new Map([['content-type', 'application/json']]),
          json: async () => ({ items: [{ id: lastAddedVariantId, quantity: 5000 }] })
        };
      }
      if (url.includes('/cart/clear.js')) {
        return { status: 200, ok: true };
      }
      return { status: 404, ok: false };
    });

    const watches = [baseWatch('tactile-turn', { url: 'https://tactile-turn.com' })];
    const state = baseState('tactile-turn', {
      'p:1': {
        available: true,
        url: 'https://tactile-turn.com/products/test-product',
        product_url: 'https://tactile-turn.com/products/test-product'
      }
    });

    const result = await run3hCartPass({
      watches,
      state,
      nowMs,
      fetchImpl: fetchMock,
      sleep: sleepMock,
      dryRun: false,
      checkRobots: true,
      log: logMock
    });

    assert.equal(result.done, 2); // 2 variants probed
    const rec = state['tactile-turn'].products['p:1'];
    assert.equal(rec.qty_cart, undefined);
    assert.equal(rec.qty_cart_unbounded, undefined);
    assert.equal(rec.qty_cart_status, 'unbounded');
  });
});

describe('syncStockNowAndHistory', () => {
  const nowMs = Date.now();
  const baseWatch = (id) => ({
    id,
    check: { method: 'shopify-collection' },
    url: `https://${id}.com`
  });

  test('writes qty_source cart to stock_now items', () => {
    const watches = [baseWatch('watch1')];
    const state = {
      watch1: {
        products: {
          '123': {
            available: true,
            url: 'https://watch1.com/p/123',
            qty_cart: 7,
            qty_cart_at: new Date(nowMs).toISOString()
          }
        }
      }
    };
    const restocksData = {
      stock_now: {
        watch1: {
          items: [
            { url: 'https://watch1.com/p/123', name: 'Product 1' }
          ]
        }
      }
    };
    const history = {};

    const result = syncStockNowAndHistory({
      watches,
      state,
      restocksData,
      history,
      touchedWatchIds: ['watch1'],
      nowMs
    });

    assert.equal(result.stockNowChanged, true);
    assert.equal(restocksData.stock_now.watch1.items[0].qty, 7);
    assert.equal(restocksData.stock_now.watch1.items[0].qty_source, 'cart');
    assert.equal(restocksData.stock_now.watch1.items[0].qty_variants, 1);
    assert.equal(restocksData.stock_now.watch1.items[0].qty_at, state.watch1.products['123'].qty_cart_at);
  });

  test('does not overwrite native qty', () => {
    const watches = [baseWatch('watch1')];
    const state = {
      watch1: {
        products: {
          '123': {
            available: true,
            url: 'https://watch1.com/p/123',
            qty: 10, // native qty
            qty_cart: 7
          }
        }
      }
    };
    const restocksData = {
      stock_now: {
        watch1: {
          items: [
            { url: 'https://watch1.com/p/123', name: 'Product 1' }
          ]
        }
      }
    };
    const history = {};

    const result = syncStockNowAndHistory({
      watches,
      state,
      restocksData,
      history,
      touchedWatchIds: ['watch1'],
      nowMs
    });

    assert.equal(result.stockNowChanged, false);
    // item should not have qty_source cart
    assert.equal(restocksData.stock_now.watch1.items[0].qty_source, undefined);
  });

  test('appends to history with source c', () => {
    const watches = [baseWatch('watch1')];
    const state = {
      watch1: {
        products: {
          '123': {
            available: true,
            product_url: 'https://watch1.com/products/123',
            qty_cart: 3,
            qty_cart_at: new Date(nowMs).toISOString()
          },
          '456': {
            available: true,
            product_url: 'https://watch1.com/products/123', // same product
            qty_cart: 2,
            qty_cart_at: new Date(nowMs).toISOString()
          }
        }
      }
    };
    const restocksData = { stock_now: {} };
    const history = {};

    const result = syncStockNowAndHistory({
      watches,
      state,
      restocksData,
      history,
      touchedWatchIds: ['watch1'],
      nowMs
    });

    assert.equal(result.historyChanged, true);
    const productKey = 'https://watch1.com/products/123';
    assert.ok(history.watch1[productKey]);
    // Should have one entry with total qty 5 (3+2)
    const points = history.watch1[productKey];
    assert.equal(points.length, 1);
    assert.equal(points[0][1], 5); // total qty
    assert.equal(points[0][2], 'c'); // source 'c'
  });

  test('does not append duplicate history points within heartbeat', () => {
    const watches = [baseWatch('watch1')];
    const unixMinutes = Math.floor(nowMs / 60000);
    const state = {
      watch1: {
        products: {
          '123': {
            available: true,
            product_url: 'https://watch1.com/products/123',
            qty_cart: 3,
            qty_cart_at: new Date(nowMs).toISOString()
          }
        }
      }
    };
    const restocksData = { stock_now: {} };
    const history = {
      watch1: {
        'https://watch1.com/products/123': [
          [unixMinutes, 3, 'c'] // same qty, same minute
        ]
      }
    };

    const result = syncStockNowAndHistory({
      watches,
      state,
      restocksData,
      history,
      touchedWatchIds: ['watch1'],
      nowMs
    });

    assert.equal(result.historyChanged, false);
    assert.equal(history.watch1['https://watch1.com/products/123'].length, 1);
  });
});
