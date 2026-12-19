import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { passesIncludeTypes } from './check-restocks.mjs';
import { loadAliases, resolveMaker } from './brand-match.mjs';

const aliasesData = JSON.parse(
  readFileSync(new URL('../data/retailer-brand-aliases.json', import.meta.url), 'utf8')
);
const restocksData = JSON.parse(
  readFileSync(new URL('../data/restocks.json', import.meta.url), 'utf8')
);

const NEW_IDS = [
  'tripleaughtdesign',
  'northwestknives',
  'southernblades',
  'blackside-customs',
  'aerocrafted',
  'cwandt',
  'studio-neat',
  'everyman',
  'baronfig',
  'ajoto',
  'wingback',
  'gravitas',
  'namisu',
  'thorn-mill',
  'arno-bernard-pens',
];

const RETAILER_IDS = ['tripleaughtdesign', 'northwestknives', 'southernblades'];

test('add-retailers watch ids appear exactly once with unique shorts', () => {
  const watch = restocksData.watch;
  assert.ok(Array.isArray(watch));

  const ids = watch.map((w) => w.id);
  for (const id of NEW_IDS) {
    assert.equal(ids.filter((x) => x === id).length, 1, `watch id appears exactly once: ${id}`);
    const entry = watch.find((w) => w.id === id);
    assert.ok(entry.short, `${id} short`);
    const shortCount = watch.filter((w) => w.short === entry.short).length;
    assert.equal(shortCount, 1, `${id} short is not shared: ${entry.short}`);
  }

  const newShorts = NEW_IDS.map((id) => watch.find((w) => w.id === id).short);
  assert.equal(new Set(newShorts).size, NEW_IDS.length, 'new shorts are unique among themselves');
});

test('add-retailers watch entries have expected flags and check fields', () => {
  const watch = restocksData.watch;
  assert.ok(Array.isArray(watch));

  for (const id of NEW_IDS) {
    const entry = watch.find((w) => w.id === id);
    assert.ok(entry, `missing watch id: ${id}`);

    if (RETAILER_IDS.includes(id)) {
      assert.equal(entry.retailer, true, `${id} retailer`);
    } else {
      assert.equal(entry.retailer, undefined, `${id} has no retailer flag`);
      assert.equal(entry.maker_slug, id, `${id} maker_slug`);
    }

    assert.ok(entry.check, `${id} check`);
    assert.equal(entry.check.method, 'shopify-collection', `${id} check.method`);
    assert.ok(entry.check.url && String(entry.check.url).trim(), `${id} check.url`);
    assert.ok(entry.check.product_base && String(entry.check.product_base).trim(), `${id} check.product_base`);
    assert.ok(entry.how && String(entry.how).trim(), `${id} how`);
    assert.ok(entry.short && String(entry.short).trim(), `${id} short`);
    assert.ok(entry.short_label && String(entry.short_label).trim(), `${id} short_label`);
  }
});

test('passesIncludeTypes matches include types case-insensitively', () => {
  assert.equal(passesIncludeTypes(['pen'], 'Pen'), true);
  assert.equal(passesIncludeTypes(['pen'], 'PEN'), true);
  assert.equal(passesIncludeTypes(['pen'], 'Notebook'), false);
  assert.equal(passesIncludeTypes(['pen'], 'pens'), false);
  assert.equal(passesIncludeTypes(['pen'], null), true);
  assert.equal(passesIncludeTypes(undefined, 'Anything'), true);
  assert.equal(passesIncludeTypes([], 'Anything'), true);
});

test('resolveMaker resolves TAD titles and brand aliases', async () => {
  assert.ok(aliasesData.aliases, 'retailer-brand-aliases aliases');
  const aliases = await loadAliases(
    fileURLToPath(new URL('../data/retailer-brand-aliases.json', import.meta.url))
  );
  assert.equal(resolveMaker(aliases, '', 'NT Ti Clicker TB360 Topo TAD Edition').maker, 'nottingham-tactical');
  assert.equal(resolveMaker(aliases, '', 'TiBolt G2 Titanium Topo TAD Edition').maker, 'fellhoelter');
  assert.equal(resolveMaker(aliases, '', 'TiClicker Topo TAD Edition').maker, 'nottingham-tactical');
  assert.equal(resolveMaker(aliases, '', 'TiButton Pen RH SL Topo TAD Edition').maker, 'nottingham-tactical');
  assert.equal(resolveMaker(aliases, '', 'Fellhoelter TiBolt G2 DC TAD Edition').maker, 'fellhoelter');
  assert.equal(resolveMaker(aliases, 'Everyman Co', 'x').maker, 'everyman');
  assert.equal(resolveMaker(aliases, 'Gravitas Pens', 'x').maker, 'gravitas');
  assert.equal(resolveMaker(aliases, '', 'Fisher Space Pen 725 TAD Edition').maker, null);
  assert.equal(resolveMaker(aliases, '', 'Blackside Customs Click Tank Pen, Polished American Brass').maker, 'blackside-customs');
});
