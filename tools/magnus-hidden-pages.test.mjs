import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePagesSitemapUrls,
  parsePageUrls,
  extractProductHandles,
  supplementalHandlesFromPages,
  shopifyJsRecords,
  fetchSupplementalShopifyPages
} from './check-restocks.mjs';

const ORIGIN = 'https://magnuspens.com';

const INDEX = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>https://magnuspens.com/sitemap_products_1.xml?from=1&amp;to=2</loc></sitemap>
  <sitemap><loc>https://magnuspens.com/sitemap_pages_1.xml?from=133350424829&amp;to=169460171005</loc></sitemap>
  <sitemap><loc>/sitemap_collections_1.xml</loc></sitemap>
</sitemapindex>`;

const PAGES = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://magnuspens.com/pages/contact</loc></url>
  <url><loc>https://magnuspens.com/pages/new-pen-designs-2</loc></url>
  <url><loc>https://magnuspens.com/pages/mort-drop</loc></url>
  <url><loc>https://magnuspens.com/collections/all</loc></url>
</urlset>`;

const dart = 'pl-735-y-clickshift™-dart-segment';
const shard = 'pl-719-y-clickshift™-shard';
const gone = 'pl-old-drop';
const PAGES_SM = ORIGIN + '/sitemap_pages_1.xml?from=133350424829&to=169460171005';

const PAGE_HTML = {
  'https://magnuspens.com/pages/contact': '<a href="/products/titanium-pens">Shop</a>',
  'https://magnuspens.com/pages/new-pen-designs-2': `
    <a href="/products/stock-titanium-pens">Stock</a>
    <a href="/products/titanium-pens">All</a>
    <a href="/products/pl-735-y-clickshift%E2%84%A2-dart-segment?variant=1">Dart</a>
    <a href="/en/products/pl-719-y-clickshift%E2%84%A2-shard/">Shard</a>
    <a href="/products/listed-pen#top">Listed</a>`,
  'https://magnuspens.com/pages/mort-drop': "<a href='/products/pl-735-y-clickshift%E2%84%A2-dart-segment'></a>"
};

function jsProduct(handle, title, available, id, price = 37700) {
  return {
    handle, title, available, price,
    published_at: '2026-12-25T15:40:51+13:00',
    featured_image: '//cdn.shopify.com/s/files/1/x/files/a.jpg?v=1',
    variants: [{ id, title: 'Default Title', price, available }]
  };
}

// Fake network. overrides: url -> 'throw' | {status, json} | string body
function fakeNet(overrides = {}, log = []) {
  const fetchText = async (u) => {
    log.push(u);
    if (u in overrides) { if (overrides[u] === 'throw') throw new Error('boom'); return overrides[u]; }
    if (u === ORIGIN + '/sitemap.xml') return INDEX;
    if (u === PAGES_SM) return PAGES;
    if (u in PAGE_HTML) return PAGE_HTML[u];
    throw new Error('unexpected text ' + u);
  };
  const products = {
    [dart]: jsProduct(dart, 'PL-735-Y: Clickshift™ "Dart Segment"', true, 72523884626173),
    [shard]: jsProduct(shard, 'PL-719-Y: Clickshift™ "Shard"', false, 72523884626174),
    [gone]: jsProduct(gone, 'PL-OLD', true, 111)
  };
  const fetchProduct = async (u) => {
    log.push(u);
    if (u in overrides) { if (overrides[u] === 'throw') throw new Error('net'); return overrides[u]; }
    assert.ok(u.endsWith('.js'), 'must use .js');
    const h = decodeURIComponent(/\/products\/(.+)\.js$/.exec(u)[1]);
    if (products[h]) return { status: 200, json: products[h] };
    return { status: 404, json: null };
  };
  return { fetchText, fetchProduct };
}

test('sitemap index -> pages sitemap (query preserved) -> /pages/ URLs', () => {
  assert.deepEqual(parsePagesSitemapUrls(INDEX, ORIGIN), [PAGES_SM]);
  assert.deepEqual(parsePageUrls(PAGES, ORIGIN), [
    ORIGIN + '/pages/contact',
    ORIGIN + '/pages/new-pen-designs-2',
    ORIGIN + '/pages/mort-drop'
  ]);
  assert.deepEqual(parsePagesSitemapUrls('<loc>/sitemap_pages_2.xml?from=1&amp;to=9</loc>', ORIGIN), [ORIGIN + '/sitemap_pages_2.xml?from=1&to=9']);
});

test('extract handles from HTML, drop nav handles, dedupe against products.json', () => {
  const hs = extractProductHandles(PAGE_HTML['https://magnuspens.com/pages/new-pen-designs-2']);
  assert.deepEqual(hs, ['stock-titanium-pens', 'titanium-pens', dart, shard, 'listed-pen']);
  const out = supplementalHandlesFromPages(Object.values(PAGE_HTML), new Set(['listed-pen']));
  assert.deepEqual(out, [dart, shard]);
});

test('.js records: cents to dollars, availability, image, numeric variant id keys', () => {
  const pj = {
    handle: dart, title: 'PL-735-Y: Clickshift™ "Dart Segment"', published_at: '2026-12-25T15:40:51+13:00',
    featured_image: '//cdn.shopify.com/s/files/1/x/files/a.jpg?v=1',
    variants: [
      { id: 72523884626173, title: 'Default Title', price: 37700, available: true },
      { id: 72523884626174, title: 'Blue', price: 12050, available: false }
    ]
  };
  const pairs = shopifyJsRecords(pj, dart, ORIGIN, 'USD');
  assert.equal(pairs.length, 2);
  assert.deepEqual(pairs.map(p => p[0]), ['72523884626173', '72523884626174']);
  const rec = pairs[0][1];
  assert.equal(rec.name, 'PL-735-Y: Clickshift™ "Dart Segment"');
  assert.equal(rec.available, true);
  assert.deepEqual(rec.price, { amount: 377, currency: 'USD' });
  assert.equal(rec.url, ORIGIN + '/products/' + dart);
  assert.equal(rec.product_url, rec.url);
  assert.equal(rec.listed_at, '2026-12-25T15:40:51+13:00');
  assert.match(rec._img, /^https:\/\/cdn\.shopify\.com\/.*width=400/);
  assert.equal(pairs[1][1].name, 'PL-735-Y: Clickshift™ "Dart Segment" – Blue');
  assert.equal(pairs[1][1].available, false);
  assert.deepEqual(pairs[1][1].price, { amount: 120.5, currency: 'USD' });
});

test('discovers hidden pens, keeps sold-out ones, remembers handles', async () => {
  const log = [];
  const net = fakeNet({}, log);
  const r = await fetchSupplementalShopifyPages({ origin: ORIGIN, base: ORIGIN, currency: 'USD', listedHandles: new Set(['listed-pen']), savedWatch: { products: {} }, ...net });
  assert.equal(r.note, 'ok');
  assert.deepEqual([...r.handles].sort(), [dart, shard].sort());
  const recs = Object.values(r.records);
  assert.equal(recs.length, 2);
  assert.equal(recs.filter(x => x.available).length, 1);
  assert.ok(log.includes(PAGES_SM));
  assert.ok(!log.some(u => u.includes('listed-pen') || u.includes('titanium-pens.js')));
});

test('remembered handle survives a deleted landing page; 404 cleans it up', async () => {
  const savedRec = { name: 'PL-OLD', url: ORIGIN + '/products/' + gone, available: true, product_url: ORIGIN + '/products/' + gone };
  const savedWatch = { products: { '111': savedRec }, supplemental_handles: [gone], supplemental_variants: { [gone]: ['111'] } };
  // Landing pages no longer link to "gone", but its .js still answers 200.
  let r = await fetchSupplementalShopifyPages({ origin: ORIGIN, base: ORIGIN, listedHandles: new Set(['listed-pen']), savedWatch, ...fakeNet() });
  assert.ok(r.handles.includes(gone));
  assert.ok(gone in r.variants);
  assert.equal(Object.keys(r.records).length, 3);

  // .js now 404s: drop it.
  r = await fetchSupplementalShopifyPages({ origin: ORIGIN, base: ORIGIN, listedHandles: new Set(['listed-pen']), savedWatch, ...fakeNet({ [ORIGIN + '/products/' + gone + '.js']: { status: 404, json: null } }) });
  assert.ok(!r.handles.includes(gone));
  assert.ok(!(gone in r.variants));
  assert.equal(Object.keys(r.records).length, 2);
});

test('product .js 5xx/429/network error keeps previous records for that handle', async () => {
  const savedRec = { name: 'Dart', url: ORIGIN + '/products/' + dart, available: true, product_url: ORIGIN + '/products/' + dart };
  const savedWatch = { products: { '999': savedRec }, supplemental_handles: [dart], supplemental_variants: { [dart]: ['999'] } };
  for (const bad of ['throw', { status: 503, json: null }, { status: 429, json: null }]) {
    const net = fakeNet({ [ORIGIN + '/products/' + encodeURIComponent(dart) + '.js']: bad });
    const r = await fetchSupplementalShopifyPages({ origin: ORIGIN, base: ORIGIN, listedHandles: new Set(['listed-pen']), savedWatch, ...net });
    assert.ok(r.handles.includes(dart), String(bad));
    assert.deepEqual(r.records['999'], savedRec);
  }
});

test('sitemap or page failure preserves previous supplemental records and does not throw', async () => {
  const savedRec = { name: 'Old hidden', url: ORIGIN + '/products/hidden-x', available: true, product_url: ORIGIN + '/products/hidden-x' };
  const savedWatch = { products: { '555': savedRec }, supplemental_handles: ['hidden-x'], supplemental_variants: { 'hidden-x': ['555'] } };
  // sitemap fails; remembered handle still polled but errors too
  let net = fakeNet({ [ORIGIN + '/sitemap.xml']: 'throw', [ORIGIN + '/products/hidden-x.js']: 'throw' });
  let r = await fetchSupplementalShopifyPages({ origin: ORIGIN, base: ORIGIN, listedHandles: new Set(), savedWatch, ...net });
  assert.notEqual(r.note, 'ok');
  assert.deepEqual(r.handles, ['hidden-x']);
  assert.deepEqual(r.records['555'], savedRec);

  // one page fails: discovery incomplete, remembered handle whose .js fails is kept
  net = fakeNet({ [ORIGIN + '/pages/mort-drop']: 'throw', [ORIGIN + '/products/hidden-x.js']: { status: 500, json: null } });
  r = await fetchSupplementalShopifyPages({ origin: ORIGIN, base: ORIGIN, listedHandles: new Set(['listed-pen']), savedWatch, ...net });
  assert.notEqual(r.note, 'ok');
  assert.ok(r.handles.includes('hidden-x'));
  assert.deepEqual(r.records['555'], savedRec);
  assert.equal(Object.values(r.records).filter(x => /Dart|Shard/.test(x.name)).length, 2);

  // sitemap fails and remembered handle is confirmed gone (404): dropped
  net = fakeNet({ [ORIGIN + '/sitemap.xml']: 'throw' });
  r = await fetchSupplementalShopifyPages({ origin: ORIGIN, base: ORIGIN, listedHandles: new Set(), savedWatch, ...net });
  assert.ok(!r.handles.includes('hidden-x'));

  // fetchText missing entirely: never throws
  r = await fetchSupplementalShopifyPages({ origin: ORIGIN, base: ORIGIN, listedHandles: new Set(), savedWatch });
  assert.ok(r.handles.includes('hidden-x'));
  assert.deepEqual(r.records['555'], savedRec);
});
