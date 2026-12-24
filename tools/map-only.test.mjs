// Tests for the "only makers on the Maker Map are public" rule: publish gate, fail-closed behaviour,
// unknown brands, new makers, collaborations, and the public-data check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const MF = require('../maker-filter.js');
const { gateRestocks, loadPolicy } = await import('./map-only.mjs');
const { checkPublic } = await import('./check-public-map-only.mjs');

async function fakeRoot({ makers = 'copy', aliases = true } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'map-only-'));
  await mkdir(join(dir, 'data'));
  await cp(join(ROOT, 'maker-filter.js'), join(dir, 'maker-filter.js'));
  if (makers === 'copy') await cp(join(ROOT, 'makers.json'), join(dir, 'makers.json'));
  else if (makers !== null) await writeFile(join(dir, 'makers.json'), makers);
  if (aliases) await cp(join(ROOT, 'data', 'retailer-brand-aliases.json'), join(dir, 'data', 'retailer-brand-aliases.json'));
  return dir;
}

const sample = {
  watch: [{ id: 'shop', maker_slug: 'tactile-turn' }, { id: 'ret', retailer: true }],
  stock_now: {
    shop: { items: [{ name: 'Tactile Turn Bolt' }] },
    ret: { items: [
      { name: 'Tactile Turn Bolt Action', brand: 'Tactile Turn', maker: 'tactile-turn' },
      { name: 'Bestechman Scribe', brand: 'Bestechman' },
      { name: 'Zorblax Mystery Pen' }
    ] }
  },
  restocks: [
    { id: 'a', watch_id: 'shop', maker_slug: 'tactile-turn', product_name: 'Tactile Turn Bolt', type: 'restock' },
    { id: 'b', watch_id: 'ret', maker_slug: null, product_name: 'Bestechman Scribe', brand: 'Bestechman', type: 'new' },
    { id: 'c', watch_id: 'ret', maker_slug: null, product_name: 'Zorblax Mystery Pen', type: 'new' }
  ]
};

test('gate keeps on-map items and hides off-map and unknown brands', async () => {
  const g = await gateRestocks(structuredClone(sample));
  assert.deepEqual(g.stock_now.ret.items.map((i) => i.name), ['Tactile Turn Bolt Action']);
  assert.deepEqual(g.restocks.map((e) => e.id), ['a']);
  assert.equal(g.stock_now.shop.items.length, 1);
});

test('an unknown brand is hidden even without any null alias', async () => {
  const dir = await fakeRoot({ aliases: false });
  const g = await gateRestocks(structuredClone(sample), { root: dir });
  assert.ok(!g.restocks.some((e) => /Zorblax|Bestechman/.test(e.product_name)));
  await rm(dir, { recursive: true, force: true });
});

for (const [label, makers] of [['missing', null], ['empty', '{"makers": []}'], ['corrupt', '{not json']]) {
  test('gate fails closed when makers.json is ' + label, async () => {
    const dir = await fakeRoot({ makers });
    await assert.rejects(() => gateRestocks(structuredClone(sample), { root: dir }), /makers\.json|maker/);
    await rm(dir, { recursive: true, force: true });
  });
}

test('gate fails closed when maker-filter.js cannot be loaded', async () => {
  const dir = await fakeRoot();
  await writeFile(join(dir, 'maker-filter.js'), 'this is not js {{{');
  await assert.rejects(() => loadPolicy(dir), /could not be loaded/);
  await rm(dir, { recursive: true, force: true });
});

test('a maker added to makers.json appears without code changes', async () => {
  const dir = await fakeRoot();
  const before = await gateRestocks(structuredClone(sample), { root: dir });
  assert.ok(!before.restocks.some((e) => /Zorblax/.test(e.product_name)));
  const m = JSON.parse(await readFile(join(dir, 'makers.json'), 'utf8'));
  m.makers.push({ slug: 'zorblax', name: 'Zorblax' });
  await writeFile(join(dir, 'makers.json'), JSON.stringify(m));
  const after = await gateRestocks(structuredClone(sample), { root: dir });
  assert.ok(after.restocks.some((e) => /Zorblax/.test(e.product_name)));
  assert.ok(after.stock_now.ret.items.some((i) => /Zorblax/.test(i.name)));
  await rm(dir, { recursive: true, force: true });
});

test('browser load rejects when makers.json fails, so pages fail closed', async () => {
  const bad = () => Promise.resolve({ ok: false, json: () => Promise.resolve(null) });
  await assert.rejects(() => MF.load(bad), /makers\.json/);
  const empty = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ makers: [] }) });
  await assert.rejects(() => MF.load(empty), /makers\.json/);
});

test('collaboration rule is tight: structure counts, mentions do not', async () => {
  const p = await loadPolicy();
  const w = { id: 'ret', retailer: true };
  const on = (x) => p.resolve(x, w).status === 'on';
  assert.ok(on({ brand: 'Chaves Knives', product: 'Big Idea Design x Chaves Fountain EDC Pen' }));
  assert.ok(on({ product: 'Chaves Big Idea Design Fountain Titanium Pen' }));
  assert.ok(on({ product: 'Heretic / Maverick Customs Scribe Flipper Pen' }));
  assert.ok(on({ brand: 'Heretic Knives', product: 'Heretic Knives Maverick Customs Scribe Flipper Pen' }));
  assert.ok(!on({ brand: 'Heretic Knives', product: 'Heretic Thoth compatible with Tactile Turn refill' }));
  assert.ok(!on({ brand: 'Demko Knives', product: 'Demko pen for Tactile Turn' }));
  assert.ok(!on({ brand: 'Other Co', product: 'Everyman Grafton Pen' }));
  assert.ok(!on({ brand: 'Other Co', product: 'Kasama pen with Maverick Customs clip style' }));
  assert.ok(!on({ product: 'Refill compatible with Big Idea Design pens' }));
});

test('public data and generated pages pass the map-only check', async () => {
  const { problems } = await checkPublic(ROOT);
  assert.deepEqual(problems, []);
});
