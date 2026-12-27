import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { collapseVariantRecords } from './check-restocks.mjs';

const restocksData = JSON.parse(
  readFileSync(new URL('../data/restocks.json', import.meta.url), 'utf8')
);

const COLLAPSE_IDS = [
  'gravitas',
  'ajoto',
  'namisu',
  'everyman',
  'studio-neat',
  'cwandt',
  'baronfig',
  'wingback',
  'arno-bernard-pens',
  'blackside-customs',
  'tactile-turn',
  'big-idea-design',
  'nottingham-tactical',
  'schon-dsgn',
  'lone-star-knife',
];

const EXPECTED_CURRENCY = {
  wingback: 'GBP',
  ajoto: 'GBP',
  namisu: 'GBP',
  gravitas: 'EUR',
  'thorn-mill': 'TRY',
  'arno-bernard-pens': 'ZAR',
  autmog: 'CAD',
  'mig-shed': 'AUD',
  'confounded-machine': 'CAD',
};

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

test('collapse_variants flag is set only for expected watches', () => {
  for (const id of COLLAPSE_IDS) {
    const entry = watchById(id);
    assert.ok(entry, `missing watch id: ${id}`);
    assert.equal(entry.collapse_variants, true, `${id} collapse_variants`);
  }

  for (const entry of restocksData.watch) {
    if (!COLLAPSE_IDS.includes(entry.id)) {
      assert.notEqual(
        entry.collapse_variants,
        true,
        `${entry.id} should not have collapse_variants === true`
      );
    }
  }
});

test('currency is set only for expected watches', () => {
  for (const [id, currency] of Object.entries(EXPECTED_CURRENCY)) {
    const entry = watchById(id);
    assert.ok(entry, `missing watch id: ${id}`);
    assert.equal(entry.currency, currency, `${id} currency`);
  }

  for (const entry of restocksData.watch) {
    if (!(entry.id in EXPECTED_CURRENCY)) {
      assert.equal(entry.currency, undefined, `${entry.id} has no currency field`);
    }
  }
});

test('excludes include expected needles', () => {
  const arno = watchById('arno-bernard-pens');
  assert.ok(arno, 'missing watch id: arno-bernard-pens');
  assert.ok(excludeIncludes(arno, '+ r'), "arno-bernard-pens exclude includes '+ r'");

  const baronfig = watchById('baronfig');
  assert.ok(baronfig, 'missing watch id: baronfig');
  assert.ok(
    excludeIncludes(baronfig, 'bundle pack'),
    "baronfig exclude includes 'bundle pack'"
  );
});

test('collapseVariantRecords collapses variants of one product to the available variant', () => {
  const out = collapseVariantRecords({
    v1: {
      _pid: '11',
      name: 'Pen A',
      product: 'Pen A',
      product_url: 'https://x/products/a',
      url: 'https://x/products/a',
      listed_at: 'L',
      available: true,
      price: { amount: 10, currency: 'USD' },
    },
    v2: {
      _pid: '11',
      name: 'Pen A',
      product: 'Pen A',
      product_url: 'https://x/products/a',
      url: 'https://x/products/a',
      listed_at: 'L',
      available: false,
      price: { amount: 8, currency: 'USD' },
    },
  });

  assert.deepEqual(Object.keys(out), ['p:11']);
  const record = out['p:11'];
  assert.equal(record.name, 'Pen A');
  assert.equal(record.product, 'Pen A');
  assert.equal(record.available, true);
  assert.equal(record.price.amount, 10);
  assert.equal(record.variants_in_stock, 1);
  assert.equal(record.variants_total, 2);
  assert.equal(record.listed_at, 'L');
  assert.ok(!('_pid' in record), 'record has no _pid property');
});

test('collapseVariantRecords uses lowest price when no variant is available', () => {
  const out = collapseVariantRecords({
    v1: {
      _pid: '11',
      name: 'Pen A',
      product: 'Pen A',
      product_url: 'https://x/products/a',
      url: 'https://x/products/a',
      listed_at: 'L',
      available: false,
      price: { amount: 10, currency: 'USD' },
    },
    v2: {
      _pid: '11',
      name: 'Pen A',
      product: 'Pen A',
      product_url: 'https://x/products/a',
      url: 'https://x/products/a',
      listed_at: 'L',
      available: false,
      price: { amount: 8, currency: 'USD' },
    },
  });

  assert.deepEqual(Object.keys(out), ['p:11']);
  const record = out['p:11'];
  assert.equal(record.available, false);
  assert.equal(record.price.amount, 8);
});

test('collapseVariantRecords keeps different product ids separate', () => {
  const out = collapseVariantRecords({
    v1: {
      _pid: '11',
      name: 'Pen A',
      product: 'Pen A',
      product_url: 'https://x/products/a',
      url: 'https://x/products/a',
      listed_at: 'L',
      available: true,
      price: { amount: 10, currency: 'USD' },
    },
    v2: {
      _pid: '22',
      name: 'Pen B',
      product: 'Pen B',
      product_url: 'https://x/products/b',
      url: 'https://x/products/b',
      listed_at: 'L',
      available: true,
      price: { amount: 12, currency: 'USD' },
    },
  });

  assert.equal(Object.keys(out).length, 2);
  assert.deepEqual(Object.keys(out).sort(), ['p:11', 'p:22']);
});

test('collapseVariantRecords handles a single variant', () => {
  const out = collapseVariantRecords({
    v1: {
      _pid: '11',
      name: 'Pen A',
      product: 'Pen A',
      product_url: 'https://x/products/a',
      url: 'https://x/products/a',
      listed_at: 'L',
      available: true,
      price: { amount: 10, currency: 'USD' },
    },
  });

  assert.deepEqual(Object.keys(out), ['p:11']);
  const record = out['p:11'];
  assert.equal(record.variants_in_stock, 1);
  assert.equal(record.variants_total, 1);
});

test('GBP price formatting uses the pound sign and not $', () => {
  const formatted = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'GBP',
  }).format(195);
  assert.ok(formatted.includes('£'), `formatted GBP contains pound sign: ${formatted}`);
  assert.ok(!formatted.includes('$'), `formatted GBP does not contain $: ${formatted}`);
});
