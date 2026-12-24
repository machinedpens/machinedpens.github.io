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

function serialEntry(title, iso, extra) {
  const entry = {
    kind: 'new',
    title: title,
    url: 'https://example.com/item',
    source_url: 'https://example.com/source',
    maker_slug: 'magnus-pens',
    maker: null,
    watch_id: 'magnus-pens',
    detected_at: iso,
    price: { amount: 100, currency: 'USD' },
    min_price: 100,
    options: 1,
    wasNew: true,
    fast: false,
    soldAfter: false,
    partialSold: 0,
    listed_at: null,
    sold_out_in_ms: null
  };
  if (extra) Object.assign(entry, extra);
  return entry;
}

test('Issue 6: modelKey merges Mort serials and BLEM', function () {
  assert.equal(
    sw.modelKey('magnus-pens', 'PL-742-X: Clickshift\u2122 "Mort"'),
    sw.modelKey('magnus-pens', 'PL-747-X: Clickshift\u2122 "Mort" *BLEM*')
  );
});

test('Issue 6: modelKey does not merge Mort with Shard or Double Hex with Small Frag', function () {
  assert.notEqual(
    sw.modelKey('magnus-pens', 'PL-742-X: Clickshift\u2122 "Mort"'),
    sw.modelKey('magnus-pens', 'PL-738-W : Clickshift\u2122 "Shard"')
  );
  assert.notEqual(
    sw.modelKey('magnus-pens', 'PL-743-W :  Clickshift\u2122 "Double Hex"'),
    sw.modelKey('magnus-pens', 'PL-755-V:  Clickshift\u2122 "Small Frag"')
  );
});

test('Issue 6: modelKey merges ROTA serials but not Pencil with Twist', function () {
  assert.equal(
    sw.modelKey('machinewise', 'ROTA 0484 - Pencil'),
    sw.modelKey('machinewise', 'ROTA 0505 - Pencil')
  );
  assert.notEqual(
    sw.modelKey('machinewise', 'ROTA 0484 - Pencil'),
    sw.modelKey('machinewise', 'ROTA 0502 - Twist')
  );
});

test('Issue 6: modelKey must not merge spoke-design variants', function () {
  assert.notEqual(
    sw.modelKey('spoke-design', 'LeadStream / Aluminum - 0.3mm'),
    sw.modelKey('spoke-design', 'LeadStream / Aluminum - 0.5mm')
  );
  assert.notEqual(
    sw.modelKey('spoke-design', 'Icon / Black (customize)'),
    sw.modelKey('spoke-design', 'Icon / Red (customize)')
  );
  assert.notEqual(
    sw.modelKey('spoke-design', 'Axle / Aluminum (select color)'),
    sw.modelKey('spoke-design', 'Axle S / Aluminum (select color)')
  );
});

test('Issue 6: modelKey must not merge 6061 with 7075 or same title under different makers', function () {
  assert.notEqual(
    sw.modelKey('some-maker', 'Widget - 6061 Aluminum'),
    sw.modelKey('some-maker', 'Widget - 7075 Aluminum')
  );
  assert.notEqual(
    sw.modelKey('maker-a', 'Widget - 6061 Aluminum'),
    sw.modelKey('maker-b', 'Widget - 6061 Aluminum')
  );
});

test('Issue 6: modelDisplayTitle examples', function () {
  assert.equal(sw.modelDisplayTitle('PL-742-X: Clickshift\u2122 "Mort"'), 'Clickshift "Mort"');
  assert.equal(sw.modelDisplayTitle('PL-747-X: Clickshift\u2122 "Mort" *BLEM*'), 'Clickshift "Mort"');
  assert.equal(sw.modelDisplayTitle('PL-713-W: "Clickshift\u2122 "Viking"'), 'Clickshift "Viking"');
  assert.equal(sw.modelDisplayTitle('ROTA 0484 - Pencil'), 'ROTA - Pencil');
});

test('Issue 6: groupSerialized groups 3 Mort entries and leaves Shard, input unchanged', function () {
  const input = [
    serialEntry('PL-742-X: Clickshift\u2122 "Mort"', '2026-12-14T12:00:00Z', { price: { amount: 100, currency: 'USD' }, min_price: 100 }),
    serialEntry('PL-743-X: Clickshift\u2122 "Mort"', '2026-12-14T11:00:00Z', { price: { amount: 120, currency: 'USD' }, min_price: 120 }),
    serialEntry('PL-738-W : Clickshift\u2122 "Shard"', '2026-12-14T10:30:00Z', { price: { amount: 90, currency: 'USD' }, min_price: 90 }),
    serialEntry('PL-747-X: Clickshift\u2122 "Mort" *BLEM*', '2026-12-14T10:00:00Z', { price: { amount: 80, currency: 'USD' }, min_price: 80 })
  ];
  const snapshot = JSON.stringify(input);
  const output = sw.groupSerialized(input);
  assert.equal(JSON.stringify(input), snapshot);
  assert.equal(input.length, 4);
  assert.notStrictEqual(output, input);
  assert.equal(output.length, 2);
  assert.equal(output[0].serialGroup, true);
  assert.equal(output[0].count, 3);
  assert.equal(output[0].title, 'Clickshift "Mort"');
  assert.equal(output[0].min_price, 80);
  assert.equal(output[0].max_price, 120);
  assert.equal(output[1].serialGroup, undefined);
  assert.ok(output[1].title.indexOf('Shard') !== -1);
});

test('Issue 6: groupSerialized is idempotent and batch entries pass through', function () {
  const batch = serialEntry('Some batch title', '2026-12-14T09:00:00Z', { kind: 'sold', batch: true, batchCount: 12 });
  const input = [
    serialEntry('PL-742-X: Clickshift\u2122 "Mort"', '2026-12-14T12:00:00Z'),
    serialEntry('PL-743-X: Clickshift\u2122 "Mort"', '2026-12-14T11:00:00Z'),
    batch
  ];
  const once = sw.groupSerialized(input);
  assert.equal(once.length, 2);
  assert.ok(once.indexOf(batch) !== -1);
  const twice = sw.groupSerialized(once);
  assert.equal(twice.length, once.length);
  assert.strictEqual(twice[0], once[0]);
  assert.strictEqual(twice[1], batch);
});

test('Issue 6: rowHtml of a serial group shows listings and member rows', function () {
  sw._setState({ restocks: [], stock_now: {}, watch: [{ id: 'magnus-pens', label: 'Magnus Pens', maker_slug: 'magnus-pens' }] }, { 'magnus-pens': 'Magnus Pens' });
  const input = [
    serialEntry('PL-742-X: Clickshift\u2122 "Mort"', '2026-12-14T12:00:00Z', { price: { amount: 100, currency: 'USD' }, min_price: 100 }),
    serialEntry('PL-743-X: Clickshift\u2122 "Mort"', '2026-12-14T11:00:00Z', { price: { amount: 120, currency: 'USD' }, min_price: 120 }),
    serialEntry('PL-747-X: Clickshift\u2122 "Mort" *BLEM*', '2026-12-14T10:00:00Z', { price: { amount: 80, currency: 'USD' }, min_price: 80 })
  ];
  const grouped = sw.groupSerialized(input);
  assert.equal(grouped.length, 1);
  const html = sw.rowHtml(grouped[0]);
  assert.ok(html.indexOf('sw-serial') !== -1);
  assert.ok(html.indexOf('All 3 listings') !== -1);
  assert.ok(html.indexOf('3 listings') !== -1);
  assert.ok(html.indexOf('from $80') !== -1);
  const detailsStart = html.indexOf('sw-serial');
  assert.ok(detailsStart !== -1);
  const inside = html.slice(detailsStart);
  assert.equal(inside.split('class="sw-row').length - 1, 3);
  assert.equal(inside.split('class="sw-name"').length - 1, 3);
});

test('Issue 6: rowHtml of a serial group with every member soldAfter shows All sold out', function () {
  sw._setState({ restocks: [], stock_now: {}, watch: [{ id: 'magnus-pens', label: 'Magnus Pens', maker_slug: 'magnus-pens' }] }, { 'magnus-pens': 'Magnus Pens' });
  const input = [
    serialEntry('PL-742-X: Clickshift\u2122 "Mort"', '2026-12-14T12:00:00Z', { soldAfter: true }),
    serialEntry('PL-743-X: Clickshift\u2122 "Mort"', '2026-12-14T11:00:00Z', { soldAfter: true }),
    serialEntry('PL-747-X: Clickshift\u2122 "Mort" *BLEM*', '2026-12-14T10:00:00Z', { soldAfter: true })
  ];
  const grouped = sw.groupSerialized(input);
  assert.equal(grouped[0].soldAfter, true);
  assert.equal(grouped[0].goneCount, 3);
  const html = sw.rowHtml(grouped[0]);
  assert.ok(html.indexOf('All sold out') !== -1);
  const groupPart = html.slice(0, html.indexOf('sw-serial'));
  assert.ok(groupPart.indexOf('sw-tag-dim') !== -1);
  assert.ok(groupPart.indexOf('All sold out') !== -1);
  assert.equal(groupPart.indexOf('Sold out in'), -1);
});

test('Issue 6: rowHtml of a serial group with some members soldAfter shows gone count', function () {
  sw._setState({ restocks: [], stock_now: {}, watch: [{ id: 'magnus-pens', label: 'Magnus Pens', maker_slug: 'magnus-pens' }] }, { 'magnus-pens': 'Magnus Pens' });
  const input = [
    serialEntry('PL-742-X: Clickshift\u2122 "Mort"', '2026-12-14T12:00:00Z', { soldAfter: true }),
    serialEntry('PL-743-X: Clickshift\u2122 "Mort"', '2026-12-14T11:00:00Z'),
    serialEntry('PL-747-X: Clickshift\u2122 "Mort" *BLEM*', '2026-12-14T10:00:00Z')
  ];
  const grouped = sw.groupSerialized(input);
  assert.equal(grouped[0].soldAfter, false);
  assert.equal(grouped[0].goneCount, 1);
  const html = sw.rowHtml(grouped[0]);
  const groupPart = html.slice(0, html.indexOf('sw-serial'));
  assert.ok(groupPart.indexOf('sw-partial') !== -1);
  assert.ok(groupPart.indexOf('1 sold out') !== -1);
  assert.equal(groupPart.indexOf('All sold out'), -1);
  assert.ok(groupPart.indexOf('$100 \u00b7 3 listings') !== -1);
});

test('Issue 6: rowHtml of a sold serial group shows sell-through', function () {
  sw._setState({ restocks: [], stock_now: {}, watch: [{ id: 'magnus-pens', label: 'Magnus Pens', maker_slug: 'magnus-pens' }] }, { 'magnus-pens': 'Magnus Pens' });
  const input = [
    serialEntry('PL-742-X: Clickshift\u2122 "Mort"', '2026-12-14T12:00:00Z', { kind: 'sold', fast: false, sold_out_in_ms: 3 * 3600000 }),
    serialEntry('PL-743-X: Clickshift\u2122 "Mort"', '2026-12-14T11:00:00Z', { kind: 'sold', fast: false, sold_out_in_ms: 5 * 3600000 })
  ];
  const grouped = sw.groupSerialized(input);
  assert.equal(grouped[0].kind, 'sold');
  assert.equal(grouped[0].sold_out_in_ms, 3 * 3600000);
  const html = sw.rowHtml(grouped[0]);
  const groupPart = html.slice(0, html.indexOf('sw-serial'));
  assert.ok(groupPart.indexOf('sw-sellfast') !== -1);
  assert.ok(groupPart.indexOf('Sold out in ' + sw.formatDuration(3 * 3600000)) !== -1);
});

test('Issue 6: rowHtml of a serial group shows @ retailer chip', function () {
  sw._setState({ restocks: [], stock_now: {}, watch: [{ id: 'monkey-edge', label: 'Monkey Edge', retailer: true }] }, { 'magnus-pens': 'Magnus Pens' });
  const input = [
    serialEntry('PL-742-X: Clickshift\u2122 "Mort"', '2026-12-14T12:00:00Z', { maker_slug: null, maker: 'magnus-pens', watch_id: 'monkey-edge' }),
    serialEntry('PL-743-X: Clickshift\u2122 "Mort"', '2026-12-14T11:00:00Z', { maker_slug: null, maker: 'magnus-pens', watch_id: 'monkey-edge' })
  ];
  const grouped = sw.groupSerialized(input);
  assert.equal(grouped.length, 1);
  const html = sw.rowHtml(grouped[0]);
  assert.ok(html.indexOf('@ Monkey Edge') !== -1);
});

test('Issue 6 fixture: model-key groups only involve magnus-pens and machinewise', function (t) {
  const result = sw.computeRecentGroups(fixture, NOW);
  const all = result.landed.concat(result.sold);
  const pairMap = {};
  all.forEach(function (g) {
    const maker = g.maker_slug || g.maker || g.watch_id || '';
    const title = g.title || '';
    const pairKey = maker + '|' + title;
    if (!pairMap[pairKey]) pairMap[pairKey] = { maker: maker, title: title };
  });
  const byKey = {};
  Object.keys(pairMap).forEach(function (pairKey) {
    const pair = pairMap[pairKey];
    const key = sw.modelKey(pair.maker, pair.title);
    if (!byKey[key]) byKey[key] = [];
    byKey[key].push(pair);
  });
  const makersInvolved = new Set();
  Object.keys(byKey).forEach(function (key) {
    const pairs = byKey[key];
    const titles = new Set(pairs.map(function (p) { return p.title; }));
    if (titles.size >= 2) {
      pairs.forEach(function (p) { makersInvolved.add(p.maker); });
      t.diagnostic('modelKey group ' + key + ': ' + pairs.map(function (p) { return p.maker + ' / ' + p.title; }).join(' | '));
    }
  });
  const allowed = new Set(['magnus-pens', 'machinewise']);
  makersInvolved.forEach(function (maker) {
    assert.ok(allowed.has(maker), 'unexpected maker in merged model-key group: ' + maker);
  });
  function checkDistinct(makerSlug, needle) {
    const titles = new Set();
    all.forEach(function (g) {
      const maker = g.maker_slug || g.maker || g.watch_id || '';
      if (maker === makerSlug && g.title && g.title.indexOf(needle) !== -1) titles.add(g.title);
    });
    if (titles.size) {
      t.diagnostic(makerSlug + ' ' + needle + ' titles: ' + Array.from(titles).join(' | '));
    }
    if (titles.size >= 2) {
      const keys = new Set(Array.from(titles).map(function (title) { return sw.modelKey(makerSlug, title); }));
      t.diagnostic(makerSlug + ' ' + needle + ' modelKeys: ' + Array.from(keys).join(' | '));
      assert.equal(keys.size, titles.size, needle + ' titles should not merge');
    }
  }
  checkDistinct('tactile-turn', 'Roswell');
  checkDistinct('nottingham-tactical', 'TiButton');
});

// Maker filter: hide pens whose maker is not on the Maker Map (shared maker-filter.js).
const MF = createRequire(import.meta.url)('../maker-filter.js');
const mfMakers = { makers: [{ slug: 'tactile-turn', name: 'Tactile Turn' }, { slug: 'big-idea-design', name: 'Big Idea Design' }] };
const mfAliases = { aliases: { 'marfione custom knives': null, tactile: 'tactile-turn' } };
test('Maker filter: retailer listings kept only for on-map makers; unknown maker hidden', function () {
  const f = MF.create(mfMakers, mfAliases);
  const d = {
    watch: [{ id: 'tactile-turn', maker_slug: 'tactile-turn' }, { id: 'dlt', retailer: true, maker_slug: null }],
    stock_now: {
      'tactile-turn': { maker_slug: 'tactile-turn', items: [{ name: 'Tactile Turn Bolt' }] },
      dlt: { retailer: true, maker_slug: null, items: [
        { name: 'Tactile Turn Side Click', maker: 'tactile-turn' },
        { name: 'Marfione Siphon', brand: 'Marfione Custom Knives' },
        { name: 'Marfione Custom Siphon II Titanium' },
        { name: 'Mystery Pen' }
      ] }
    },
    restocks: [
      { type: 'new', maker_slug: 'tactile-turn', watch_id: 'tactile-turn' },
      { type: 'sold_out', maker_slug: null, maker: 'tactile-turn', watch_id: 'dlt' },
      { type: 'new', maker_slug: null, maker: null, brand: 'Marfione Custom Knives', watch_id: 'dlt' }
    ]
  };
  const out = f.filterData(d);
  assert.equal(out.stock_now['tactile-turn'].items.length, 1);
  assert.deepEqual(out.stock_now.dlt.items.map(function (i) { return i.name; }), ['Tactile Turn Side Click']);
  assert.equal(out.restocks.length, 2);
  assert.equal(f.resolve({ name: 'Mystery Pen' }, d.watch[1]).status, 'unknown');
  assert.deepEqual(f.filterDrops([{ maker_slug: 'big-idea-design' }, { maker_slug: 'someone-else' }]), [{ maker_slug: 'big-idea-design' }]);
});

test('Maker filter: missing makers.json fails closed (throws instead of passing data through)', function () {
  const f = MF.create(null, null);
  const d = { watch: [], stock_now: {}, restocks: [{ maker_slug: 'x' }] };
  assert.throws(() => f.filterData(d), /not ready/);
  assert.throws(() => f.filterDrops([]), /not ready/);
});

test('Selling fast top card: maker, title, current qty and left of start qty', function () {
  const html = sw.sellingFastTopHtml([{ maker: 'Everyday Karas', title: 'Snow Flurry basik.000 Cerakote Limited Release', currQty: 5, startQty: 28, url: 'https://everydaykaras.com/products/snow-flurry' }]);
  assert.ok(html.indexOf('<a class="sw-fast sw-fast--live" href="https://everydaykaras.com/products/snow-flurry" rel="noopener">') === 0);
  assert.ok(html.indexOf('<span class="sw-fast-label">Selling fast \u00b7 Everyday Karas</span>') !== -1);
  assert.ok(html.indexOf('<span class="sw-fast-name">Snow Flurry basik.000 Cerakote Limited Release</span>') !== -1);
  assert.ok(html.indexOf('<span class="sw-fast-dur"><b>5</b><span>left of 28</span></span>') !== -1);
});

test('Selling fast top cards: no maker shows plain label, up to 3 cards, empty list renders nothing', function () {
  const one = sw.sellingFastTopHtml([{ maker: '', title: 'A & B', currQty: 3, startQty: 9, url: '' }]);
  assert.ok(one.indexOf('<span class="sw-fast-label">Selling fast</span>') !== -1);
  assert.ok(one.indexOf('href="/stock-watch/"') !== -1);
  assert.ok(one.indexOf('rel="noopener"') === -1);
  assert.ok(one.indexOf('A &amp; B') !== -1);
  const three = sw.sellingFastTopHtml([1, 2, 3].map(function (n) { return { maker: 'M' + n, title: 'T' + n, currQty: n, startQty: 10, url: 'https://x/' + n }; }));
  assert.equal(three.split('sw-fast--live').length - 1, 3);
  assert.equal(sw.sellingFastTopHtml([]), '');
});

test('Selling fast rule: Snow Flurry 28 -> 5 qualifies with startQty 28 and currQty 5', function () {
  const base = Math.floor(Date.parse('2026-12-18T09:47:00-05:00') / 60000);
  const pts = [[base, 28, 'h'], [base + 225, 14, 'h'], [base + 301, 13, 'h'], [base + 375, 12, 'h'], [base + 450, 9, 'h'], [base + 600, 7, 'h'], [base + 735, 6, 'h'], [base + 871, 5, 'h']];
  const info = sw.sellingFastInfo(pts, Date.parse('2026-12-19T00:30:00-05:00'));
  assert.ok(info);
  assert.equal(info.startQty, 28);
  assert.equal(info.currQty, 5);
  assert.equal(sw.sellingFastInfo([[base, 10, 'h'], [base + 60, 9, 'h']], Date.parse('2026-12-19T00:30:00-05:00')), null);
});

test('Stats page has the top Selling fast container above the Fastest today headline', function () {
  // Pens first: these cards moved from Stock Watch to the Stats page.
  const page = fs.readFileSync(new URL('../stock-watch/stats/index.html', import.meta.url), 'utf8');
  const top = page.indexOf('<div class="sw-fast-stack" id="sw-selling-fast-top" hidden></div>');
  const head = page.indexOf('id="sw-headline"');
  assert.ok(top !== -1 && head !== -1 && top < head);
});

// Map-only: off-map companies are dropped, on-map makers (including collaborations) are kept.
test('Map-only: off-map retailer brands are dropped and on-map makers kept', function () {
  const makers = { makers: [{ slug: 'big-idea-design', name: 'Big Idea Design' }, { slug: 'maverick-customs', name: 'Maverick Customs' }, { slug: 'tactile-turn', name: 'Tactile Turn' }] };
  const aliases = { aliases: { bestechman: null, 'chaves knives': null, chaves: null, 'heretic knives': null, 'big idea design': 'big-idea-design' } };
  const f = MF.create(makers, aliases);
  const retailer = { id: 'dlt', retailer: true, maker_slug: null };
  const d = {
    watch: [retailer, { id: 'tt', maker_slug: 'tactile-turn' }],
    stock_now: {
      dlt: { retailer: true, items: [
        { name: 'Bestechman Scribe', product: 'Bestechman Scribe', brand: 'Bestechman', maker: null },
        { name: 'Big Idea Design x Chaves Fountain', product: 'Big Idea Design x Chaves Fountain', brand: 'Chaves Knives', maker: null },
        { name: 'Chaves Knives Clicker Pen', product: 'Chaves Knives Clicker Pen', brand: 'Chaves Knives', maker: null },
        { name: 'Tactile Turn Bolt', product: 'Tactile Turn Bolt', maker: 'tactile-turn' }
      ] },
      tt: { maker_slug: 'tactile-turn', items: [{ name: 'Bolt', product: 'Bolt' }] }
    },
    restocks: [
      { id: '1', type: 'new', maker_slug: null, maker: null, brand: 'Bestechman', watch_id: 'dlt', product_name: 'Bestechman Scribe' },
      { id: '2', type: 'new', maker_slug: null, maker: null, brand: 'Heretic Knives', watch_id: 'dlt', product_name: 'Heretic Knives Maverick Customs Scribe' },
      { id: '3', type: 'new', maker_slug: 'tactile-turn', watch_id: 'tt', product_name: 'Bolt' }
    ]
  };
  const out = f.filterData(d);
  assert.deepEqual(out.stock_now.dlt.items.map(function (i) { return i.product; }), ['Big Idea Design x Chaves Fountain', 'Tactile Turn Bolt']);
  assert.equal(out.stock_now.dlt.items[0].maker, 'big-idea-design');
  assert.equal(out.stock_now.tt.items.length, 1);
  assert.deepEqual(out.restocks.map(function (e) { return e.id; }), ['2', '3']);
  assert.equal(out.restocks[0].maker, 'maverick-customs');
});
