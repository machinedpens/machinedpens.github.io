import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseMagentoCategory, parseMagentoToolbar, curlHtmlResult, assertCurlPageOk } from './check-restocks.mjs';
import { loadAliases, resolveMaker } from './brand-match.mjs';

const page1 = readFileSync(new URL('./fixtures/gpknives-pens-page1.html', import.meta.url), 'utf8');
const last = readFileSync(new URL('./fixtures/gpknives-pens-last.html', import.meta.url), 'utf8');
const base = 'https://www.gpknives.com/pens-pencils';

test('parseMagentoCategory reads in-stock cards with id, price and url', () => {
  const { items } = parseMagentoCategory(page1, base);
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], {
    id: '30368',
    name: 'Tactile Turn Short Side Click Pen Titanium',
    url: 'https://www.gpknives.com/tactile-turn-side-click-pen-short-titanium-ink-pen',
    category: '',
    price: { amount: 119, currency: 'USD' },
    available: true,
    brand: '',
  });
  assert.equal(items[1].id, '37521');
  assert.equal(items[1].name, 'Tuff Writer Analog Press Aluminum Slate Gray');
  assert.deepEqual(items[1].price, { amount: 99, currency: 'USD' });
  assert.equal(items[1].available, true);
});

test('parseMagentoCategory reads out-of-stock cards (no price shown)', () => {
  const { items } = parseMagentoCategory(last, base);
  assert.equal(items.length, 3);
  assert.equal(items[0].id, '40698');
  assert.equal(items[0].name, 'Maverick Customs Flipper Universal Pen Smooth Titanium Flame Frag Finish Flame Anodized Titanium Flipper EDC Pen');
  assert.equal(items[0].url, 'https://www.gpknives.com/maverick-customs-flipper-universal-flame-frag-titanium-flipper');
  for (const it of items) {
    assert.equal(it.available, false);
    assert.equal(it.price, null);
  }
  assert.equal(items[1].name, 'Tactile Turn Pencil 0.5mm Bronze Bolt Action Mechanical Pencil');
  assert.equal(items[2].name, 'Fisher Space Pen Medium Point Refill Blue SPR1');
});

test('parseMagentoToolbar reads the item range and detects the last page', () => {
  assert.deepEqual(parseMagentoToolbar(page1), { from: 1, to: 48, total: 325 });
  const t = parseMagentoToolbar(last);
  assert.deepEqual(t, { from: 289, to: 325, total: 325 });
  assert.ok(t.to >= t.total, 'last page');
  assert.ok(parseMagentoToolbar(page1).to < 325, 'not last page');
  assert.equal(parseMagentoToolbar('<p>nothing</p>'), null);
  assert.deepEqual(
    parseMagentoToolbar('<p class="toolbar-amount" id="toolbar-amount">Items <span class="toolbar-number">1</span>-<span class="toolbar-number">48</span> of <span class="toolbar-number">1,325</span></p>'),
    { from: 1, to: 48, total: 1325 },
  );
});

test('parseMagentoCategory throws on an unknown stock status', () => {
  const odd = page1.replace('stock-status in-stock', 'stock-status backorder');
  assert.throws(() => parseMagentoCategory(odd, base), /Unrecognized stock status for card 30368/);
  const missing = page1.replace(/<div class="product stock-status in-stock">\s*In Stock\s*<\/div>/, '');
  assert.throws(() => parseMagentoCategory(missing, base), /Unrecognized stock status/);
});

test('parseMagentoCategory decodes entities and drops off-site cards', () => {
  const ent = page1.replace('Tactile Turn Short Side Click Pen Titanium', 'Tactile Turn Bolt &amp; Clip &#x27;Pen&#x27;');
  assert.equal(parseMagentoCategory(ent, base).items[0].name, "Tactile Turn Bolt & Clip 'Pen'");
  const off = page1.replace('href="https://www.gpknives.com/tuff-writer-analog-press-aluminum-gray">\n                                Tuff', 'href="https://evil.example/x">\n                                Tuff');
  assert.equal(parseMagentoCategory(off, base).items.length, 1);
  const q = page1.replace('ink-pen">\n                                Tactile', 'ink-pen?utm=1#top">\n                                Tactile');
  assert.equal(parseMagentoCategory(q, base).items[0].url, 'https://www.gpknives.com/tactile-turn-side-click-pen-short-titanium-ink-pen');
});

test('GP Knives titles resolve to map makers by title prefix', async () => {
  const aliases = await loadAliases(fileURLToPath(new URL('../data/retailer-brand-aliases.json', import.meta.url)));
  const maker = (t) => resolveMaker(aliases, '', t).maker;
  assert.equal(maker('Tactile Turn Short Side Click Pen Titanium'), 'tactile-turn');
  assert.equal(maker('Tactile Turn Pencil 0.5mm Bronze Bolt Action Mechanical Pencil'), 'tactile-turn');
  assert.equal(maker('Tuff Writer Analog Press Aluminum Slate Gray'), 'tuff-writer');
  assert.equal(maker('Tuff-Writer Mini Click Copper Ink Pen Polished'), 'tuff-writer');
  assert.equal(maker('Maverick Customs Flipper Universal Pen Smooth Titanium Flame Frag Finish Flame Anodized Titanium Flipper EDC Pen'), 'maverick-customs');
  assert.equal(maker('Fisher Space Pen Medium Point Refill Blue SPR1'), null);
  assert.equal(maker('Heretic Thoth Titanium Ink Pen Copper Bolt Action H038-TI-CU'), null);
  assert.equal(maker("Olight O'Pen 3 Black Aluminum Penlight with Laser"), null);
});

test('gpknives watch is configured as a map-only Magento retailer', () => {
  const data = JSON.parse(readFileSync(new URL('../data/restocks.json', import.meta.url), 'utf8'));
  const w = data.watch.filter((x) => x.id === 'gpknives');
  assert.equal(w.length, 1);
  assert.equal(w[0].retailer, true);
  assert.equal(w[0].known_makers_only, true);
  assert.equal(w[0].brand_source, 'title');
  assert.equal(w[0].check.method, 'magento-category-html');
  assert.equal(w[0].check.url, 'https://www.gpknives.com/pens-pencils');
  assert.deepEqual(w[0].exclude, ['pencil', 'refill']);
  assert.equal(data.watch.filter((x) => x.short === 'GPK').length, 1);
});

test('curlHtmlResult splits the body from the trailing HTTP status', () => {
  assert.deepEqual(curlHtmlResult('<html>\n<p>ok</p>\n200'), { status: 200, body: '<html>\n<p>ok</p>' });
  assert.deepEqual(curlHtmlResult('blocked\n403'), { status: 403, body: 'blocked' });
  assert.throws(() => curlHtmlResult('<html>no status</html>'), /no HTTP status/);
});

test('assertCurlPageOk returns 200 pages and rejects errors and Cloudflare challenges', () => {
  assert.equal(assertCurlPageOk(200, '<html>pens</html>', 'U', 'HTTP/2 200\r\nserver: cloudflare\r\n'), '<html>pens</html>');
  assert.throws(() => assertCurlPageOk(404, 'missing', 'U'), /HTTP 404 for U/);
  assert.throws(() => assertCurlPageOk(503, 'down', 'U'), /HTTP 503 for U/);
  assert.throws(() => assertCurlPageOk(403, '<html><head><title>Just a moment...</title></head></html>', 'U'), /Cloudflare challenge page \(HTTP 403\) for U/);
  assert.throws(() => assertCurlPageOk(200, '<html><head><title>Just a moment...</title></head></html>', 'U'), /Cloudflare challenge/);
  assert.throws(() => assertCurlPageOk(403, 'blocked', 'U', 'HTTP/2 403\r\ncf-mitigated: challenge\r\n'), /Cloudflare challenge page \(HTTP 403\) for U/);
});

test('only the GP Knives watch opts in to curl', () => {
  const data = JSON.parse(readFileSync(new URL('../data/restocks.json', import.meta.url), 'utf8'));
  const curlWatches = data.watch.filter((w) => w.check && w.check.fetch_via === 'curl').map((w) => w.id);
  assert.deepEqual(curlWatches, ['gpknives']);
  assert.equal(data.watch.find((w) => w.id === 'gpknives').check.delay_ms, 750);
});
