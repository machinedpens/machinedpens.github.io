import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { EXTRACTORS } from './qty-extractors.mjs';
import { fetchShopifyQtyJson } from './check-restocks.mjs';

const vctx = (...ids) => ({ variantIds: new Set(ids.map(String)), availableIds: new Set(ids.map(String)), exclude: [] });
const pctx = (pid, exclude = []) => ({ variantIds: new Set(['p:' + pid]), availableIds: new Set(['p:' + pid]), exclude });

describe('theme-inventories', () => {
  const html = `<script>
window.inventories = window.inventories || {};
window.inventories['100'][11] = { 'quantity': 28, 'policy': 'deny', 'incoming': 'false' };
window.inventories['100'][12] = { 'quantity': 7, 'policy': 'deny', 'incoming': 'false' };
window.inventories['100'][13] = { 'quantity': -3, 'policy': 'deny', 'incoming': 'false' };
window.inventories['100'][14] = { 'quantity': 9, 'policy': 'continue', 'incoming': 'false' };
</script>`;
  test('returns per-variant counts and skips negative and continue', () => {
    assert.deepEqual(EXTRACTORS['theme-inventories'](html, vctx(11, 12, 13, 14)), { '11': 28, '12': 7 });
  });
  test('only returns variants on the page', () => {
    assert.deepEqual(EXTRACTORS['theme-inventories'](html, vctx(12)), { '12': 7 });
  });
  test('collapsed product (Arno Bernard) sums only non-excluded variants', () => {
    const arno = `<script>var meta = {"product":{"variants":[{"id":"21","price":314900,"sku":"A","title":"Standard Pen with Flat Cap - R3 149"},{"id":"22","price":50900,"sku":"B","title":"+ R509 - Snakeskin CF Cap"}]}};</script>
<script>
window.inventories['200'][21] = { 'quantity': 15, 'policy': 'deny' };
window.inventories['200'][22] = { 'quantity': 10, 'policy': 'deny' };
</script>`;
    assert.deepEqual(EXTRACTORS['theme-inventories'](arno, pctx(200, ['+ r'])), { product: 15 });
    assert.deepEqual(EXTRACTORS['theme-inventories'](arno, pctx(200, [])), { product: 25 });
  });
  test('returns null when the marker is missing', () => {
    assert.equal(EXTRACTORS['theme-inventories']('<html></html>', vctx(1)), null);
  });
});

describe('globo-inventory', () => {
  test('GloboPreorderParams (NC Blade)', () => {
    const html = `<script>GloboPreorderParams.product = null;</script>
<script>GloboPreorderParams.product = {"id":900,"title":"Pen","variants":[{"id":31,"title":"Default Title","available":true}]};
// Shopify | json omits inventory_quantity / inventory_policy
window.GloboPreorderParams.product.variants[0].inventory_quantity = 5;
window.GloboPreorderParams.product.variants[0].inventory_policy = 'deny';</script>`;
    assert.deepEqual(EXTRACTORS['globo-inventory'](html, vctx(31)), { '31': 5 });
  });
  test('GloboSwatchConfig (AJOTO), collapsed product total skips sold-out and zero variants', () => {
    const html = `<script>var GloboSwatchConfig = { page: "product", shop: { name: "AJOTO" }, product: {"id":985,"title":"Pocket Pen","variants":[{"id":41,"title":"No / No","available":true},{"id":42,"title":"No / Yes","available":true},{"id":43,"title":"Yes / No","available":false},{"id":44,"title":"Yes / Yes","available":true}]}, settings: {} };
GloboSwatchConfig.product.variants[0].inventory_quantity = 19;
GloboSwatchConfig.product.variants[1].inventory_quantity = 20;
GloboSwatchConfig.product.variants[2].inventory_quantity = 0;
GloboSwatchConfig.product.variants[3].inventory_quantity = 18;</script>`;
    assert.deepEqual(EXTRACTORS['globo-inventory'](html, pctx(985)), { product: 57 });
  });
  test('GloboSwatchConfig per-variant on a non-collapsed watch', () => {
    const html = `<script>var GloboSwatchConfig = { product: {"id":985,"variants":[{"id":41,"available":true},{"id":42,"available":true}]} };
GloboSwatchConfig.product.variants[0].inventory_quantity = 19;
GloboSwatchConfig.product.variants[1].inventory_quantity = 20;</script>`;
    assert.deepEqual(EXTRACTORS['globo-inventory'](html, vctx(42)), { '42': 20 });
  });
  test('returns null without Globo markers', () => {
    assert.equal(EXTRACTORS['globo-inventory']('<html></html>', vctx(1)), null);
  });
});

describe('nwk-kit-variant', () => {
  const kit = (id, q, extra = '') => `<script type="application/json" data-kit-selected-variant>{"id":${id},"title":"Default Title","available":true,"inventory_quantity":${q},"inventory_management":"shopify","inventory_policy":"deny"${extra}}</script>`;
  test('reads the selected variant count', () => {
    assert.deepEqual(EXTRACTORS['nwk-kit-variant'](kit(51, 2), vctx(51)), { '51': 2 });
  });
  test('skips untracked and continue variants', () => {
    const untracked = `<script type="application/json" data-kit-selected-variant>{"id":52,"available":true,"inventory_quantity":4,"inventory_management":null,"inventory_policy":"deny"}</script>`;
    const cont = `<script type="application/json" data-kit-selected-variant>{"id":53,"available":true,"inventory_quantity":4,"inventory_management":"shopify","inventory_policy":"continue"}</script>`;
    assert.deepEqual(EXTRACTORS['nwk-kit-variant'](untracked, vctx(52)), {});
    assert.deepEqual(EXTRACTORS['nwk-kit-variant'](cont, vctx(53)), {});
  });
  test('returns null without the kit block', () => {
    assert.equal(EXTRACTORS['nwk-kit-variant']('<html></html>', vctx(1)), null);
  });
});

describe('spurit-inventory', () => {
  test('reads the Spurit variant count, ignoring earlier analytics variants', () => {
    const html = `<script>var meta = {"variants":[{"id":61,"price":11900,"sku":"X"}]};</script>
<script>Spurit.SplitPartialPayments2.snippet.product = {"id":7405,"price":11900,"available":true,"variants":[{"id":61,"price":11900,"available":true,"featured_image":null,"inventory_policy":"deny","inventory_quantity":2,"inventory_management":"shopify"}]};
    Spurit.SplitPartialPayments2.snippet.product.selected_variant = 61;</script>`;
    assert.deepEqual(EXTRACTORS['spurit-inventory'](html, vctx(61)), { '61': 2 });
  });
  test('skips untracked variants and returns null without Spurit', () => {
    const untracked = `<script>Spurit.SplitPartialPayments2.snippet.product = {"id":1,"variants":[{"id":62,"price":100,"available":true,"featured_image":null,"inventory_policy":"deny","inventory_quantity":-39,"inventory_management":null}]};\n    Spurit.SplitPartialPayments2.snippet.product.selected_variant = 62;</script>`;
    assert.deepEqual(EXTRACTORS['spurit-inventory'](untracked, vctx(62)), {});
    assert.equal(EXTRACTORS['spurit-inventory']('<html></html>', vctx(1)), null);
  });
});

describe('preorder-product', () => {
  const push = (id, title, q, avail = 'true') => `preOrderProduct.variants.push({ ...{"id":${id},"title":"${title}","available":${avail},"name":"x","inventory_management":"shopify","quantity_rule":{"min":1,"max":null,"increment":1}}, inventory_quantity: ${q} })`;
  test('reads each variant on a multi-variant page', () => {
    const html = `<script>if (preOrderProduct) { preOrderProduct.variants = [] ${push(71, 'Kiss', 3)} ${push(72, 'Spike', 5)} ${push(73, 'Gone', 4, 'false')} window.preOrderProduct = preOrderProduct }</script>`;
    assert.deepEqual(EXTRACTORS['preorder-product'](html, vctx(71, 72, 73)), { '71': 3, '72': 5 });
  });
  test('returns null without preOrderProduct', () => {
    assert.equal(EXTRACTORS['preorder-product']('<html></html>', vctx(1)), null);
  });
});

describe('fetchShopifyQtyJson (.js with .json fallback)', () => {
  const variants = [{ id: 81, inventory_quantity: 6, inventory_management: 'shopify', inventory_policy: 'deny' }];
  test('uses .js when it works', async () => {
    const calls = [];
    const f = async (url) => { calls.push(url); return { variants }; };
    const p = await fetchShopifyQtyJson('https://shop.example', 'pen', f);
    assert.deepEqual(p.variants, variants);
    assert.deepEqual(calls, ['https://shop.example/products/pen.js']);
  });
  test('falls back to .json on 404', async () => {
    const calls = [];
    const f = async (url) => { calls.push(url); if (url.endsWith('.js')) throw new Error('HTTP 404 Not Found'); return { product: { variants } }; };
    const p = await fetchShopifyQtyJson('https://shop.example', 'pen', f);
    assert.deepEqual(p.variants, variants);
    assert.deepEqual(calls, ['https://shop.example/products/pen.js', 'https://shop.example/products/pen.json']);
  });
  test('falls back to .json when .js is not a product', async () => {
    const f = async (url) => url.endsWith('.js') ? {} : { product: { variants } };
    const p = await fetchShopifyQtyJson('https://shop.example', 'pen', f);
    assert.deepEqual(p.variants, variants);
  });
  test('returns null when both fail', async () => {
    const f = async () => { throw new Error('HTTP 404'); };
    assert.equal(await fetchShopifyQtyJson('https://shop.example', 'pen', f), null);
  });
});
