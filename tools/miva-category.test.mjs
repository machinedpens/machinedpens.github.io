import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseMivaCategory, parseMivaProductPage, bcPageDelayMs } from './check-restocks.mjs';

const categoryHtml = readFileSync(new URL('./fixtures/asc-assegai-pens.html', import.meta.url), 'utf8');
const productHtml = readFileSync(new URL('./fixtures/asc-product-in-stock.html', import.meta.url), 'utf8');
const categoryUrl = 'https://www.africansportingcreations.com/assegai-pens.html';

test('parseMivaCategory parses category fixture', () => {
  const tiles = parseMivaCategory(categoryHtml, categoryUrl);
  assert.equal(tiles.length, 3);
  assert.deepEqual(tiles[0], {
    url: 'https://www.africansportingcreations.com/full-size-assegai-bolt-action-titanium-pen.html',
    title: 'Full-Size Assegai Bolt Action Titanium Pen',
    brand: 'Arno Bernard',
    price: 190,
  });
  assert.equal(tiles[1].title, 'Assegai Mini "J-Lock" Titanium Pen');
  assert.equal(tiles[2].brand, '');
  assert.equal(tiles[2].price, null);
});

test('parseMivaCategory drops off-site tiles', () => {
  const html = '<a data-mm-linktype="product-list-link" href="https://evil.example/x.html" title="X">X</a>';
  assert.deepEqual(parseMivaCategory(html, categoryUrl), []);
});

test('parseMivaProductPage reports in-stock fixture', () => {
  assert.deepEqual(parseMivaProductPage(productHtml), { id: 'ABKPEN-AG1', available: true });
});

test('parseMivaProductPage reports disabled button as unavailable', () => {
  const html = '<input type="submit" id="js-add-to-cart" disabled value="Add to Cart">';
  assert.equal(parseMivaProductPage(html).available, false);
});

test('parseMivaProductPage reports out-of-stock phrase without button', () => {
  const html = '<p>This item is Out of Stock</p>';
  assert.deepEqual(parseMivaProductPage(html), { id: null, available: false });
});

test('parseMivaProductPage throws on unrecognised page', () => {
  const html = '<html><body>hello</body></html>';
  assert.throws(() => parseMivaProductPage(html, 'U'), /Unrecognized product page state for U/);
});

test('parseMivaProductPage ignores phrases inside <script>', () => {
  const html = '<script>var s="sold out"</script>';
  assert.throws(() => parseMivaProductPage(html, 'U'), /Unrecognized product page state for U/);
});

test('bcPageDelayMs', () => {
  assert.equal(bcPageDelayMs({ check: {} }), 0);
  assert.equal(bcPageDelayMs({ check: { delay_ms: 1500 } }), 1500);
  assert.equal(bcPageDelayMs({ check: { delay_ms: -5 } }), 0);
  assert.equal(bcPageDelayMs({ check: { delay_ms: 'x' } }), 0);
  assert.equal(bcPageDelayMs({ check: { delay_ms: 99999 } }), 10000);
  assert.equal(bcPageDelayMs({}), 0);
});
