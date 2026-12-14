// Tests for the Stock Watch feed logic in restocks.js. See specs/STOCK-WATCH-FIXES.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';

const sw = createRequire(import.meta.url)('../restocks.js');
const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/stock-watch-2026-12-14.json', import.meta.url), 'utf8'));
const NOW = Date.parse('2026-12-14T18:10:00Z');

function ev(type, url, variant, iso, extra) {
  const product = 'P ' + url;
  const event = {
    type: type,
    product: product,
    product_name: product + ' \u2013 ' + variant,
    product_url: url,
    maker_slug: 'mk',
    watch_id: 'mk',
    detected_at: iso,
    price: { amount: 100, currency: 'USD' }
  };
  if (extra) Object.assign(event, extra);
  return event;
}

function dataset(events, stockNow) {
  const sorted = events.slice().sort(function (a, b) {
    return Date.parse(b.detected_at) - Date.parse(a.detected_at);
  });
  return {
    restocks: sorted,
    stock_now: stockNow || {},
    watch: [{ id: 'mk', label: 'MK', maker_slug: 'mk' }]
  };
}

test('\u00a70: module loads', function () {
  assert.ok(sw);
  assert.equal(typeof sw.computeRecentGroups, 'function');
  assert.equal(typeof sw.escapeHtml, 'function');
  assert.equal(typeof sw.formatDuration, 'function');
  assert.equal(typeof sw.tagHtml, 'function');
  assert.equal(typeof sw.rowHtml, 'function');
  assert.equal(typeof sw.groupedListHtml, 'function');
  assert.equal(typeof sw.modelKey, 'function');
  assert.equal(typeof sw.modelDisplayTitle, 'function');
  assert.equal(typeof sw.groupSerialized, 'function');
});

test('\u00a70: escapeHtml escapes quotes', function () {
  assert.equal(sw.escapeHtml('a"<b>'), 'a&quot;&lt;b&gt;');
});

test('\u00a70: computeRecentGroups({}, NOW) returns empty lists', function () {
  assert.deepEqual(sw.computeRecentGroups({}, NOW), { landed: [], sold: [] });
});

test('Regression (fixture)', function () {
  const result = sw.computeRecentGroups(fixture, NOW);
  assert.ok(Array.isArray(result.landed));
  assert.ok(Array.isArray(result.sold));
  const kinds = { new: true, back: true, sold: true };
  function checkList(list) {
    list.forEach(function (entry) {
      assert.ok(kinds[entry.kind], 'unexpected kind: ' + entry.kind);
      assert.equal(typeof entry.title, 'string');
      assert.ok(!isNaN(Date.parse(entry.detected_at)), 'unparseable detected_at: ' + entry.detected_at);
    });
    for (let i = 1; i < list.length; i++) {
      assert.ok(Date.parse(list[i - 1].detected_at) >= Date.parse(list[i].detected_at), 'list not sorted newest first');
    }
  }
  checkList(result.landed);
  checkList(result.sold);
  const seen = new Set();
  result.landed.forEach(function (entry) {
    if (entry.url) {
      assert.ok(!seen.has(entry.url), 'duplicate url in landed: ' + entry.url);
      seen.add(entry.url);
    }
  });
});

test('Issue 2: sold_out + restock within 90 minutes is dropped', function () {
  const url = 'https://example.com/blip';
  const d = dataset([
    ev('sold_out', url, 'A', '2026-12-14T10:00:00Z'),
    ev('restock', url, 'A', '2026-12-14T10:30:00Z')
  ]);
  const result = sw.computeRecentGroups(d, NOW);
  assert.equal(result.landed.length, 0);
  assert.equal(result.sold.length, 0);
});

test('Issue 2: sold_out + restock 3h later is landed back', function () {
  const url = 'https://example.com/blip3h';
  const d = dataset([
    ev('sold_out', url, 'A', '2026-12-14T10:00:00Z'),
    ev('restock', url, 'A', '2026-12-14T13:00:00Z')
  ]);
  const result = sw.computeRecentGroups(d, NOW);
  assert.equal(result.landed.length, 1);
  assert.equal(result.landed[0].kind, 'back');
  assert.equal(result.sold.length, 0);
});

test('Issue 2: new in window plus later restock is kind new', function () {
  const url = 'https://example.com/newrestock';
  const d = dataset([
    ev('new', url, 'A', '2026-12-14T10:00:00Z'),
    ev('restock', url, 'A', '2026-12-14T12:00:00Z')
  ]);
  const result = sw.computeRecentGroups(d, NOW);
  assert.equal(result.landed.length, 1);
  assert.equal(result.landed[0].kind, 'new');
});

test('Issue 2 fixture: TiBolt is in neither list', function () {
  const result = sw.computeRecentGroups(fixture, NOW);
  const title = 'Fellhoelter TiBolt Pen - Brass Tumbled ISO';
  assert.ok(!result.landed.some(function (e) { return e.title === title; }));
  assert.ok(!result.sold.some(function (e) { return e.title === title; }));
});

test('Issue 2 fixture: no Click Tank landed back entry', function () {
  const result = sw.computeRecentGroups(fixture, NOW);
  assert.ok(!result.landed.some(function (e) {
    return e.title && e.title.indexOf('Click Tank') !== -1 && e.kind === 'back';
  }));
});

test('Issue 3 fixture: Sideswipe is not in sold', function () {
  const result = sw.computeRecentGroups(fixture, NOW);
  assert.ok(!result.sold.some(function (e) {
    return e.url === 'https://focusworksedc.com/products/sideswipe-slim-edc-pen-titanium';
  }));
});

test('Issue 3: partly sold-out product has partialSold and no sold entry', function () {
  const url = 'https://example.com/partial';
  const d = dataset([
    ev('restock', url, 'A', '2026-12-14T10:00:00Z'),
    ev('restock', url, 'B', '2026-12-14T11:00:00Z'),
    ev('sold_out', url, 'A', '2026-12-14T12:00:00Z')
  ], { mk: { items: [{ product_url: url }] } });
  const result = sw.computeRecentGroups(d, NOW);
  assert.equal(result.landed.length, 1);
  assert.equal(result.landed[0].partialSold, 1);
  assert.equal(result.landed[0].soldAfter, false);
  assert.equal(result.sold.length, 0);
  sw._setState(d, {});
  assert.ok(sw.rowHtml(result.landed[0]).indexOf('1 option sold out') !== -1);
});

test('Issue 3: distinct options when A restocked twice', function () {
  const url = 'https://example.com/partial2';
  const d = dataset([
    ev('restock', url, 'A', '2026-12-14T10:00:00Z'),
    ev('restock', url, 'A', '2026-12-14T11:00:00Z'),
    ev('restock', url, 'B', '2026-12-14T12:00:00Z'),
    ev('sold_out', url, 'A', '2026-12-14T13:00:00Z')
  ], { mk: { items: [{ product_url: url }] } });
  const result = sw.computeRecentGroups(d, NOW);
  assert.equal(result.landed.length, 1);
  assert.equal(result.landed[0].options, 2);
});

test('Issue 5: landed then sold out keeps landed with soldAfter and also in sold', function () {
  const url = 'https://example.com/landedgone';
  const d = dataset([
    ev('new', url, 'A', '2026-12-14T10:00:00Z'),
    ev('sold_out', url, 'A', '2026-12-14T13:00:00Z')
  ]);
  const result = sw.computeRecentGroups(d, NOW);
  assert.equal(result.landed.length, 1);
  assert.equal(result.landed[0].kind, 'new');
  assert.equal(result.landed[0].soldAfter, true);
  assert.equal(result.landed[0].sold_after_ms, 3 * 3600000);
  assert.equal(result.sold.length, 1);
  assert.equal(result.sold[0].url, url);
});

test('Issue 5 fixture: some magnus-pens landed entry has soldAfter', function () {
  const result = sw.computeRecentGroups(fixture, NOW);
  assert.ok(result.landed.some(function (e) {
    return e.maker_slug === 'magnus-pens' && e.soldAfter === true;
  }));
});

test('Issue 1: maker label above title for modern-fuel row', function () {
  sw._setState({ restocks: [], stock_now: {}, watch: [{ id: 'modern-fuel', label: 'Modern Fuel', maker_slug: 'modern-fuel' }] }, { 'modern-fuel': 'Modern Fuel' });
  const html = sw.rowHtml({
    kind: 'new',
    title: 'Titanium Wallet',
    url: 'https://example.com/wallet',
    maker_slug: 'modern-fuel',
    maker: null,
    watch_id: 'modern-fuel',
    detected_at: '2026-12-14T10:00:00Z',
    price: { amount: 100, currency: 'USD' },
    options: 1
  });
  assert.ok(html.indexOf('class="sw-maker-label"') !== -1);
  assert.ok(html.indexOf('Modern Fuel') !== -1);
  assert.ok(html.indexOf('sw-maker-label') < html.indexOf('class="sw-name"'));
  assert.equal(html.indexOf('class="sw-maker"'), -1);
});

test('Issue 1: hideMaker suppresses maker label', function () {
  sw._setState({ restocks: [], stock_now: {}, watch: [{ id: 'modern-fuel', label: 'Modern Fuel', maker_slug: 'modern-fuel' }] }, { 'modern-fuel': 'Modern Fuel' });
  const html = sw.rowHtml({
    kind: 'new',
    title: 'Titanium Wallet',
    url: 'https://example.com/wallet',
    maker_slug: 'modern-fuel',
    maker: null,
    watch_id: 'modern-fuel',
    detected_at: '2026-12-14T10:00:00Z',
    price: { amount: 100, currency: 'USD' },
    options: 1
  }, { hideMaker: true });
  assert.equal(html.indexOf('sw-maker-label'), -1);
});

test('Issue 1: retailer row with maker links label to maker and shows @ retailer', function () {
  sw._setState({ restocks: [], stock_now: {}, watch: [{ id: 'monkey-edge', label: 'Monkey Edge', retailer: true }] }, { fellhoelter: 'Fellhoelter' });
  const g = {
    kind: 'new',
    title: 'TiBolt',
    url: 'https://example.com/tibolt',
    maker_slug: null,
    maker: 'fellhoelter',
    watch_id: 'monkey-edge',
    detected_at: '2026-12-14T10:00:00Z',
    price: { amount: 100, currency: 'USD' },
    options: 1
  };
  const html = sw.rowHtml(g);
  assert.ok(html.indexOf('/makers/fellhoelter/') !== -1);
  assert.ok(html.indexOf('@ Monkey Edge') !== -1);
  const hidden = sw.rowHtml(g, { hideMaker: true });
  assert.equal(hidden.indexOf('sw-maker-label'), -1);
  assert.ok(hidden.indexOf('@ Monkey Edge') !== -1);
});

test('Issue 1: retailer row without maker links label to retailer and shows sw-retailer', function () {
  sw._setState({ restocks: [], stock_now: {}, watch: [{ id: 'monkey-edge', label: 'Monkey Edge', retailer: true }] }, {});
  const html = sw.rowHtml({
    kind: 'new',
    title: 'Some Pen',
    url: 'https://example.com/some-pen',
    maker_slug: null,
    maker: null,
    watch_id: 'monkey-edge',
    detected_at: '2026-12-14T10:00:00Z',
    price: { amount: 100, currency: 'USD' },
    options: 1
  });
  assert.ok(html.indexOf('class="sw-maker-label"') !== -1);
  assert.ok(html.indexOf('/retailers/monkey-edge/') !== -1);
  assert.ok(html.indexOf('sw-retailer') !== -1);
});

test('Issue 4: sold row contains sw-tag-sold', function () {
  sw._setState(dataset([]), {});
  const html = sw.rowHtml({
    kind: 'sold',
    title: 'P https://example.com/sold',
    url: 'https://example.com/sold',
    maker_slug: 'mk',
    watch_id: 'mk',
    detected_at: '2026-12-14T10:00:00Z',
    price: { amount: 100, currency: 'USD' },
    options: 1,
    fast: false
  });
  assert.ok(html.indexOf('sw-tag-sold') !== -1);
});

test('Issue 4: fast sold row contains sw-tag-fast', function () {
  sw._setState(dataset([]), {});
  const html = sw.rowHtml({
    kind: 'sold',
    title: 'P https://example.com/soldfast',
    url: 'https://example.com/soldfast',
    maker_slug: 'mk',
    watch_id: 'mk',
    detected_at: '2026-12-14T10:00:00Z',
    price: { amount: 100, currency: 'USD' },
    options: 1,
    fast: true
  });
  assert.ok(html.indexOf('sw-tag-fast') !== -1);
});

test('Issue 4: sold out in under 24h uses sw-sellfast', function () {
  sw._setState(dataset([]), {});
  const html = sw.rowHtml({
    kind: 'sold',
    title: 'P https://example.com/sold3h',
    url: 'https://example.com/sold3h',
    maker_slug: 'mk',
    watch_id: 'mk',
    detected_at: '2026-12-14T10:00:00Z',
    price: { amount: 100, currency: 'USD' },
    options: 1,
    fast: false,
    sold_out_in_ms: 3 * 3600000
  });
  assert.ok(html.indexOf('sw-sellfast') !== -1);
  assert.ok(html.indexOf('Sold out in ' + sw.formatDuration(3 * 3600000)) !== -1);
});

test('Issue 4: sold out in 2d is plain text without sw-sellfast', function () {
  sw._setState(dataset([]), {});
  const html = sw.rowHtml({
    kind: 'sold',
    title: 'P https://example.com/sold2d',
    url: 'https://example.com/sold2d',
    maker_slug: 'mk',
    watch_id: 'mk',
    detected_at: '2026-12-14T10:00:00Z',
    price: { amount: 100, currency: 'USD' },
    options: 1,
    fast: false,
    sold_out_in_ms: 2 * 86400000
  });
  assert.ok(html.indexOf('Sold out in 2d') !== -1);
  assert.equal(html.indexOf('sw-sellfast'), -1);
});

test('Issue 5: landed then sold rowHtml has sw-tag-dim, is-gone and Sold out in', function () {
  const url = 'https://example.com/landedgone-row';
  const d = dataset([
    ev('new', url, 'A', '2026-12-14T10:00:00Z'),
    ev('sold_out', url, 'A', '2026-12-14T13:00:00Z')
  ]);
  const result = sw.computeRecentGroups(d, NOW);
  assert.equal(result.landed.length, 1);
  sw._setState(d, {});
  const html = sw.rowHtml(result.landed[0]);
  assert.ok(html.indexOf('sw-tag-dim') !== -1);
  assert.ok(html.indexOf('is-gone') !== -1);
  assert.ok(html.indexOf('Sold out in ' + sw.formatDuration(3 * 3600000)) !== -1);
});
