import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { fetchEdcStyleItems } from './check-restocks.mjs';
import { loadAliases, resolveMaker } from './brand-match.mjs';

const require = createRequire(import.meta.url);
const { create } = require('../maker-filter.js');
const aeHtml = readFileSync(new URL('./fixtures/american-edge-pens.html', import.meta.url), 'utf8');
const teHtml = readFileSync(new URL('./fixtures/tactical-elements-pens-lights.html', import.meta.url), 'utf8');
const restocks = JSON.parse(readFileSync(new URL('../data/restocks.json', import.meta.url), 'utf8'));
const watch = (id) => restocks.watch.filter((w) => w.id === id);

async function withFixture(html, fn) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    const page = new URL(String(url)).searchParams.get('page');
    return new Response(page && page !== '1' ? '<ul class="productGrid"></ul>' : html, { status: 200 });
  };
  try { return await fn(calls); } finally { globalThis.fetch = real; }
}

test('American Edge cards: h3 titles, brand, price, stock and images', async () => {
  const items = await withFixture(aeHtml, () => fetchEdcStyleItems({ check: { card_style: 'edc', card_layout: 'h3', limit: 100, url: 'https://www.americanedgeknives.com/merch/pens/' } }));
  assert.equal(items.length, 6);
  const blackside = items.find((i) => /Blackside/.test(i.name));
  assert.equal(blackside.available, true, 'Choose Options after a <button> quick view is in stock');
  assert.equal(blackside.brand, 'Blackside Customs');
  assert.deepEqual(blackside.price, { amount: 275, currency: 'USD' });
  assert.match(blackside.url, /^https:\/\/www\.americanedgeknives\.com\//);
  assert.match(blackside.image, /^https:\/\/cdn11\.bigcommerce\.com\//);
  const mav = items.find((i) => i.brand === 'Maverick Customs');
  assert.equal(mav.available, false);
  const scribe = items.find((i) => /Scribe/.test(i.name));
  assert.equal(scribe.brand, 'Heretic Knives');
});

test('Tactical Elements cards: trailing-space li class, sold-out badge without button', async () => {
  const items = await withFixture(teHtml, () => fetchEdcStyleItems({ check: { card_style: 'edc', card_layout: 'h3', limit: 100, url: 'https://www.tacticalelements.com/pens-lights/' } }));
  assert.equal(items.length, 4);
  const tiny = items.find((i) => /TinyBolt/.test(i.name));
  assert.equal(tiny.available, false, 'sold-out card shows Out of stock badge and no cart button');
  const fell = items.find((i) => /Fellhoelter/.test(i.name) && !/TinyBolt|Spinner/.test(i.name));
  assert.equal(fell.available, true);
  assert.ok(items.some((i) => /CWF Custom Flashlights/.test(i.name)), 'fixture includes a flashlight card');
  for (const it of items) assert.equal(it.brand, '');
});

test('h3 layout throws on a card with no stock signal', async () => {
  const odd = teHtml.replace(/<span class="badge out-of-stock">Out of stock<\/span>/, '');
  await assert.rejects(() => withFixture(odd, () => fetchEdcStyleItems({ check: { card_layout: 'h3', url: 'https://www.tacticalelements.com/pens-lights/' } })), /Unrecognized card button/);
});

test('three new US retailers are configured map-only', () => {
  for (const id of ['american-edge', 'tactical-elements', 'lone-star-knife']) {
    const w = watch(id);
    assert.equal(w.length, 1, id);
    assert.equal(w[0].retailer, true);
    assert.equal(w[0].known_makers_only, true);
    assert.equal(w[0].keep_collabs, true);
    assert.equal(restocks.watch.filter((x) => x.short === w[0].short).length, 1, 'unique short ' + w[0].short);
  }
  assert.equal(watch('american-edge')[0].check.card_layout, 'h3');
  assert.equal(watch('american-edge')[0].check.url, 'https://www.americanedgeknives.com/merch/pens/');
  assert.equal(watch('american-edge')[0].brand_source, undefined, 'American Edge uses the card brand');
  assert.ok(watch('american-edge')[0].exclude.includes('pouch'));
  assert.equal(watch('tactical-elements')[0].brand_source, 'title');
  for (const x of ['flashlight', 'fap spinner', 'pencil']) assert.ok(watch('tactical-elements')[0].exclude.includes(x), x);
  const ls = watch('lone-star-knife')[0];
  assert.equal(ls.check.method, 'shopify-collection');
  assert.equal(ls.check.url, 'https://lonestarknife.com/products.json?limit=250');
  assert.deepEqual(ls.include_types, ['pen', 'edc pen']);
  assert.equal(ls.collapse_variants, true);
  assert.ok(!ls.exclude.includes('refill'), 'Hypercut Nackt titles say "Pilot G2 Refill"');
});

test('collaborations resolve to the on-map maker; off-map pens stay hidden', async () => {
  const policy = create(JSON.parse(readFileSync(new URL('../makers.json', import.meta.url), 'utf8')), JSON.parse(readFileSync(new URL('../data/retailer-brand-aliases.json', import.meta.url), 'utf8')));
  const r = (brand, name) => policy.resolve({ brand, name, product: name, maker: null }, { retailer: true });
  assert.equal(r('Heretic Knives', 'Heretic Knives Maverick Customs Scribe Flipper Pen Black Green Splatter').slug, 'maverick-customs');
  assert.equal(r('Heretic Knives', 'Heretic x Maverick Customs Scribe Flipper Pen, Green with Black Splatter').slug, 'maverick-customs');
  assert.equal(r('Borka Blades', 'Borka Blades x Ti2 Design TechLiner Grid Skulls Burnished Shorty Pen').slug, 'ti2-design');
  assert.equal(r('RMJ USA', 'RMJ USA Tuff Writer Precision Press Pen Slate Gray').slug, 'tuff-writer');
  assert.equal(r('Heretic Knives', 'Heretic Knives Thoth Modular Bolt Action Pen DLC Titanium Standard').status === 'on', false);
  assert.equal(r('Herman', 'Herman Epika Pen Hammered Purple/Blue Titanium').slug, 'herman-knives');
  const aliases = await loadAliases(fileURLToPath(new URL('../data/retailer-brand-aliases.json', import.meta.url)));
  assert.equal(resolveMaker(aliases, '', 'Ti2Design TechLiner Grid Titanium Blasted and Tumbled').maker, 'ti2-design');
  assert.equal(resolveMaker(aliases, '', 'Fellhoelter Knives G2 TiCkler Titanium Pen w/ Big Dragon Skin Engravings').maker, 'fellhoelter');
  assert.equal(resolveMaker(aliases, '', 'CWF Custom Flashlights Pathfinder Aluminum Tumbled').maker, null);
});
