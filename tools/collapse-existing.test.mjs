import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { needsCollapseRebaseline, collapseVariantRecords } from './check-restocks.mjs';
import { retailerModelKey, groupRetailerModelItems } from './build-maker-pages.mjs';

const restocksData = JSON.parse(
  readFileSync(new URL('../data/restocks.json', import.meta.url), 'utf8')
);

function watchById(id) {
  assert.ok(Array.isArray(restocksData.watch), 'restocks watch is an array');
  return restocksData.watch.find((w) => w.id === id);
}

function excludeIncludes(entry, needle) {
  if (!entry || entry.exclude == null) return false;
  if (Array.isArray(entry.exclude)) {
    return entry.exclude.some((e) => String(e).includes(needle));
  }
  return String(entry.exclude).includes(needle);
}

test('existing watches have collapse_variants === true', () => {
  for (const id of ['nottingham-tactical', 'schon-dsgn', 'tactile-turn', 'big-idea-design']) {
    const entry = watchById(id);
    assert.ok(entry, `missing watch id: ${id}`);
    assert.equal(entry.collapse_variants, true, `${id} collapse_variants`);
  }
});

test('big-idea-design exclude includes refill pack', () => {
  const entry = watchById('big-idea-design');
  assert.ok(entry, 'missing watch id: big-idea-design');
  assert.ok(
    excludeIncludes(entry, 'refill pack'),
    "big-idea-design exclude includes 'refill pack'"
  );
});

test('needsCollapseRebaseline returns true for per-variant saved keys', () => {
  assert.equal(
    needsCollapseRebaseline(
      { collapse_variants: true },
      { products: { '123': {}, '456': {} } }
    ),
    true
  );
});

test('needsCollapseRebaseline returns true for mixed saved keys', () => {
  assert.equal(
    needsCollapseRebaseline(
      { collapse_variants: true },
      { products: { 'p:1': {}, '123': {} } }
    ),
    true
  );
});

test('needsCollapseRebaseline returns false when collapse_variants is absent or false', () => {
  const savedWatch = { products: { '123': {} } };
  assert.equal(needsCollapseRebaseline({}, savedWatch), false);
  assert.equal(needsCollapseRebaseline({ collapse_variants: false }, savedWatch), false);
});

test('needsCollapseRebaseline returns false when all saved keys start with p:', () => {
  assert.equal(
    needsCollapseRebaseline(
      { collapse_variants: true },
      { products: { 'p:1': {}, 'p:2': {} } }
    ),
    false
  );
});

test('needsCollapseRebaseline returns false when savedWatch is undefined or has no products', () => {
  assert.equal(needsCollapseRebaseline({ collapse_variants: true }, undefined), false);
  assert.equal(needsCollapseRebaseline({ collapse_variants: true }, {}), false);
});

function variant(overrides) {
  return {
    _pid: '7',
    name: 'Pen A',
    product: 'Pen A',
    product_url: 'https://x/products/a',
    url: 'https://x/products/a',
    listed_at: 'L',
    available: true,
    price: { amount: 10, currency: 'USD' },
    ...overrides,
  };
}

test('collapseVariantRecords carries quantity from in-stock variants', () => {
  const out = collapseVariantRecords({
    v1: variant({ qty: 3 }),
    v2: variant({ qty: 2, price: { amount: 12, currency: 'USD' } }),
  });

  assert.deepEqual(Object.keys(out), ['p:7']);
  const record = out['p:7'];
  assert.equal(record.qty, 5);
  assert.equal(record.qty_variants, 2);
});

test('collapseVariantRecords does not count qty from out-of-stock variants', () => {
  const out = collapseVariantRecords({
    v1: variant({ qty: 3 }),
    v2: variant({ qty: 2 }),
    v3: variant({ available: false, qty: 9, price: { amount: 8, currency: 'USD' } }),
  });

  assert.deepEqual(Object.keys(out), ['p:7']);
  const record = out['p:7'];
  assert.equal(record.qty, 5);
  assert.equal(record.qty_variants, 2);
});

test('collapseVariantRecords omits qty when variants have no numeric qty', () => {
  const out = collapseVariantRecords({
    v1: variant({}),
    v2: variant({ price: { amount: 8, currency: 'USD' } }),
  });

  assert.deepEqual(Object.keys(out), ['p:7']);
  const record = out['p:7'];
  assert.equal(record.qty, undefined);
});

test('retailerModelKey groups Abstract Bolt Action variants', () => {
  const black = retailerModelKey('Tactile Turn Bolt Action Short - Abstract - Black');
  const blue = retailerModelKey('Tactile Turn Bolt Action Standard - Abstract - Blue');
  assert.equal(black, blue);
  assert.ok(black.includes('abstract'), `key contains 'abstract': ${black}`);
  assert.ok(black.includes('bolt action'), `key contains 'bolt action': ${black}`);
});

test('retailerModelKey groups Bolt Action Pen variants by size and material', () => {
  const a = retailerModelKey('Tactile Turn Bolt Action Pen, Black DLC Titanium, Short Size 5.1"');
  const b = retailerModelKey('Tactile Turn Bolt Action Pen, Stonewashed Titanium, Standard Size 5.6"');
  assert.equal(a, b);
});

test('retailerModelKey distinguishes Side Click from Bolt Action', () => {
  const boltAction = retailerModelKey('Tactile Turn Bolt Action Pen, Black DLC Titanium, Short Size 5.1"');
  const sideClick = retailerModelKey('Tactile Turn Side Click Pen Stonewash Titanium 5.8" G2');
  assert.notEqual(sideClick, boltAction);
});

test('retailerModelKey groups Big Idea Design Lil Sancho variants', () => {
  const a = retailerModelKey('Big Idea Design - Lil Sancho Bolt Action Pen - Brass');
  const b = retailerModelKey('Big Idea Design Lil Sancho Bolt Action Pen Raw Titanium 4.1" D1 Refill');
  assert.equal(a, b);
});

test('retailerModelKey distinguishes Roswell edition from plain Bolt Action', () => {
  const plain = retailerModelKey('Tactile Turn Bolt Action Pen, Black DLC Titanium, Short Size 5.1"');
  const roswell = retailerModelKey('Tactile Turn Bolt Action Short Pen - Roswell Seasonal Edition 2026 Release');
  assert.notEqual(roswell, plain);
});

test('retailerModelKey distinguishes X Ti2 Design Bolt Action from plain Bolt Action', () => {
  const plain = retailerModelKey('Tactile Turn Bolt Action Pen, Black DLC Titanium, Short Size 5.1"');
  const ti2 = retailerModelKey('Tactile Turn X Ti2 Design Bolt Action Pen, Blue Art Deco Milled Titanium, Standard Size 5.6"');
  assert.notEqual(ti2, plain);
});

function makeAbstractItems() {
  return [
    'Tactile Turn Bolt Action Short - Abstract - Black',
    'Tactile Turn Bolt Action Short - Abstract - Blue',
    'Tactile Turn Bolt Action Short - Abstract - Red',
  ].map((title, i) => ({
    name: title,
    product: title,
    product_url: `https://x/products/abstract-${i}`,
    url: `https://x/products/abstract-${i}`,
    price: { amount: 100, currency: 'USD' },
  }));
}

test('groupRetailerModelItems groups Abstract variants for tactile-turn', () => {
  const out = groupRetailerModelItems(makeAbstractItems(), 'tactile-turn');
  assert.equal(out.length, 1);
  assert.equal(out[0].listings, 3);
  assert.equal(out[0].grouped, true);
});

test('groupRetailerModelItems does not group for magnus-pens', () => {
  const out = groupRetailerModelItems(makeAbstractItems(), 'magnus-pens');
  assert.equal(out.length, 3);
});

test('retailerModelKey keeps Slim separate', () => {
  const slim = retailerModelKey('Tactile Turn Slim Bolt Action Pen, Machined Titanium, Short Size 5.1"', 'tactile-turn');
  const plain = retailerModelKey('Tactile Turn Bolt Action Pen, Stonewashed Titanium, Short Size 5.1"', 'tactile-turn');
  assert.notEqual(slim, plain);
});

test('retailerModelKey ignores refill type', () => {
  const easyFlow = retailerModelKey('Tactile Turn Abstract Titanium Pen Short 5.1" White/Black Splatter Blue Accents EasyFlow', 'tactile-turn');
  const g2 = retailerModelKey('Tactile Turn Abstract Titanium Pen Standard 5.6" White/Black Splatter Red Accents G2', 'tactile-turn');
  assert.equal(easyFlow, g2);
});

test('retailerModelKey keeps BID Mini models', () => {
  const mini = retailerModelKey('Big Idea Design Mini Click Pen Titanium 3.87" Black', 'big-idea-design');
  const clickEdc = retailerModelKey('Big Idea Design Click EDC Pen Titanium 5" Midnight Black', 'big-idea-design');
  assert.notEqual(mini, clickEdc);
});

test('groupRetailerModelItems merged name', () => {
  const items = [
    'Tactile Turn Clip Action Pen Short - DLC Titanium',
    'Tactile Turn Clip Action Pen Standard - Stonewash Titanium',
  ].map((title, i) => ({
    name: title,
    product: title,
    product_url: `https://x/products/clip-${i}`,
    url: `https://x/products/clip-${i}`,
    price: { amount: 100, currency: 'USD' },
  }));
  const out = groupRetailerModelItems(items, 'tactile-turn');
  assert.equal(out.length, 1);
  assert.equal(out[0].name, 'Clip Action Pen Short - DLC Titanium');
  assert.equal(out[0].listings, 2);
});
