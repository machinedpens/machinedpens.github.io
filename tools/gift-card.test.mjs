// Gift cards are never shown: shared rule in maker-filter.js, applied by the publish gate,
// the checker (catalog + saved state + past events) and the browser views.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gateRestocks } from './map-only.mjs';

const require = createRequire(import.meta.url);
const MF = require('../maker-filter.js');
const read = (p) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf8'));

test('gift card rule matches gift card wording only', () => {
  for (const t of ['Digital Gift Card – Brass', 'Gift Card', 'Gift Cards', 'E-Gift Card', 'eGift card', 'egift', 'Gift-Card $50'])
    assert.equal(MF.isGiftCard(t), true, t);
  for (const t of ['Pen Gift Set', 'Gifted Titanium Pen', 'Gift Box Pen', 'Card Holder Pen', 'G2 Pen', ''])
    assert.equal(MF.isGiftCard(t), false, t);
});

test('gift card rule catches no real pen in the saved catalogs', () => {
  const state = read('data/restock-state.json').watches;
  const hits = [];
  for (const [wid, w] of Object.entries(state))
    for (const p of Object.values(w.products || {})) if (MF.isGiftCard(p.name)) hits.push(wid + ': ' + p.name);
  assert.deepEqual(hits, []);
});

test('publish gate drops gift cards from stock, events, and fixes the in-stock count', async () => {
  const makers = read('makers.json');
  const policy = MF.create(makers, read('data/retailer-brand-aliases.json'));
  const slug = makers.makers[0].slug;
  const gated = await gateRestocks({
    watch: [{ id: 'w1', maker_slug: slug, label: 'W1' }],
    stock_now: { w1: { in_stock: 2, items: [{ name: 'Real Pen' }, { name: 'Digital Gift Card – Brass', product: 'Digital Gift Card' }] } },
    restocks: [
      { watch_id: 'w1', maker_slug: slug, type: 'new', product_name: 'Digital Gift Card – Copper', product: 'Digital Gift Card' },
      { watch_id: 'w1', maker_slug: slug, type: 'new', product_name: 'Real Pen' }
    ]
  }, { policy });
  assert.deepEqual(gated.stock_now.w1.items.map((i) => i.name), ['Real Pen']);
  assert.equal(gated.stock_now.w1.in_stock, 1);
  assert.deepEqual(gated.restocks.map((e) => e.product_name), ['Real Pen']);
});

test('published data has no gift cards in stock or in past events', () => {
  const d = read('data/restocks.json');
  for (const snap of Object.values(d.stock_now || {}))
    for (const it of snap.items || []) assert.equal(MF.isGiftCard(it), false, it.name);
  for (const e of d.restocks || []) assert.equal(MF.isGiftCard(e), false, e.product_name);
});
