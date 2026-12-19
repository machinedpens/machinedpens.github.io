import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogShrinkAction, implausibleCatalogShrink } from './check-restocks.mjs';

function ids(n, prefix = 'v') {
  const products = {};
  for (let i = 0; i < n; i++) products[prefix + i] = { available: true };
  return products;
}

test('a near-empty read of a large catalog is not a sell-out', () => {
  // Penchetta: 179 tracked variants, Canada market returned none of them.
  const saved = ids(179);
  assert.equal(implausibleCatalogShrink(saved, new Set()), true);
  assert.equal(catalogShrinkAction(saved, new Set(), false), 'skip');
});

test('the same variant ids are a normal read even if some are unavailable', () => {
  const saved = ids(179);
  const fetched = new Set(Object.keys(saved));
  assert.equal(implausibleCatalogShrink(saved, fetched), false);
  assert.equal(catalogShrinkAction(saved, fetched, false), null);
});

test('a small shop emptying out is left to the normal sold-out path', () => {
  assert.equal(implausibleCatalogShrink(ids(14), new Set()), false);
  assert.equal(catalogShrinkAction(ids(8), new Set(['only-one']), false), null);
});

test('losing a few variants from a large catalog is not a bad read', () => {
  const saved = ids(40);
  const fetched = new Set(Object.keys(saved).slice(0, 30));
  assert.equal(implausibleCatalogShrink(saved, fetched), false);
});

test('a second incomplete read in a row is accepted as a real catalog change', () => {
  const saved = ids(100);
  const fetched = new Set(Object.keys(saved).slice(0, 10));
  assert.equal(catalogShrinkAction(saved, fetched, false), 'skip');
  assert.equal(catalogShrinkAction(saved, fetched, true), 'accept');
});

test('fetched ids may be an object keyed by variant id', () => {
  const saved = ids(20);
  assert.equal(implausibleCatalogShrink(saved, { v0: { available: true } }), true);
});
