import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const aliasesData = JSON.parse(
  readFileSync(new URL('../data/retailer-brand-aliases.json', import.meta.url), 'utf8')
);
const restocksData = JSON.parse(
  readFileSync(new URL('../data/restocks.json', import.meta.url), 'utf8')
);

test('retailer-brand-aliases contains the 9 new keys from Step 1', () => {
  const aliases = aliasesData.aliases;
  const expected = {
    magnusx: 'magnus-pens',
    mig: 'mig-shed',
    'blank forces': 'blank-forces',
    'novel carry': 'novel-carry',
    tactile: 'tactile-turn',
    'mecarmy gear': null,
    'tactical geek': null,
    'enrique pena': null,
    'arno bernard': 'arno-bernard-pens',
  };
  for (const [key, value] of Object.entries(expected)) {
    assert.ok(Object.hasOwn(aliases, key), `missing alias: ${key}`);
    assert.equal(aliases[key], value, `alias ${key}`);
  }
});

test('restocks.json watch entries for new retailers', () => {
  const watch = restocksData.watch;
  assert.ok(Array.isArray(watch));

  const ids = watch.map((w) => w.id);
  assert.equal(new Set(ids).size, ids.length, 'watch ids are unique');

  for (const id of ['urbanedc', 'pvk', 'asc']) {
    const entry = watch.find((w) => w.id === id);
    assert.ok(entry, `missing watch id: ${id}`);
    assert.equal(entry.retailer, true, `${id} retailer`);
    assert.ok(entry.check && entry.check.method, `${id} check.method`);
    assert.ok(entry.short, `${id} short`);
    const shortCount = watch.filter((w) => w.short === entry.short).length;
    assert.equal(shortCount, 1, `${id} short is not shared: ${entry.short}`);
  }
});
