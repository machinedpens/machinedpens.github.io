// Playable Terminal command parser checks: node --test tools/terminal-play.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const T = createRequire(import.meta.url)(path.join(ROOT, 'terminal-play.js'));
const makers = T.onMapMakers(JSON.parse(readFileSync(path.join(ROOT, 'makers.json'), 'utf8')));

test('parse splits the command and keeps the argument, case-insensitively', () => {
  assert.deepEqual(T.parse('  LS   Canada '), { cmd: 'ls', arg: 'Canada', raw: 'LS   Canada' });
  assert.equal(T.parse('> open Autmog').cmd, 'open');
  assert.equal(T.parse('open Autmog').arg, 'Autmog');
  assert.equal(T.parse('   ').cmd, '');
});

test('ls <country> accepts common country forms', () => {
  for (const a of ['canada', 'CA', 'Canada']) assert.equal(T.findCountry(a, makers), 'CA', a);
  for (const a of ['us', 'USA', 'United States', 'america']) assert.equal(T.findCountry(a, makers), 'US', a);
  for (const a of ['uk', 'UK', 'Britain', 'england']) assert.equal(T.findCountry(a, makers), 'UK', a);
  assert.equal(T.findCountry('japan', makers), 'JP');
  assert.equal(T.findCountry('atlantis', makers), null);
  const ca = makers.filter(m => (m.country === 'GB' ? 'UK' : m.country) === 'CA');
  assert.equal(ca.length, 5);
});

test('ls lists every country with counts that add up to the makers', () => {
  const cs = T.countriesWithCounts(makers);
  assert.equal(cs.reduce((s, c) => s + c.n, 0), makers.length);
  assert.equal(cs.length, new Set(makers.map(m => m.country === 'GB' ? 'UK' : m.country)).size);
});

test('open finds makers by name, prefix and typo (Fuse.js)', () => {
  const Fuse = createRequire(import.meta.url)(path.join(ROOT, 'vendor', 'fuse.min.js'));
  assert.equal(T.findMakers('autmog', makers, Fuse)[0].slug, 'autmog');
  assert.equal(T.findMakers('schon', makers, Fuse)[0].name, 'Schon DSGN');
  assert.equal(T.findMakers('autmgo', makers, Fuse)[0].slug, 'autmog');
  assert.equal(T.findMakers('zzqqxx', makers, Fuse).length, 0);
});

test('unknown commands suggest the closest command', () => {
  assert.equal(T.closestCommand('hepl'), 'help');
  assert.equal(T.closestCommand('stok'), 'stock');
  assert.equal(T.closestCommand('xyzzy'), null);
});

test('entries with a private field are never listed', () => {
  const list = T.onMapMakers({ makers: [{ slug: 'a', name: 'A' }, { slug: 'b', name: 'B', private: true }] });
  assert.deepEqual(list.map(m => m.slug), ['a']);
});

test('in-stock pin pulse uses only map makers and their own shops', () => {
  const makers = T.onMapMakers(JSON.parse(readFileSync(path.join(ROOT, 'makers.json'), 'utf8')));
  const restocks = JSON.parse(readFileSync(path.join(ROOT, 'data', 'restocks.json'), 'utf8'));
  const have = T.ownShopInStock(restocks, makers);
  const slugs = new Set(makers.map(m => m.slug));
  assert.ok(Object.keys(have).length > 0);
  assert.ok(Object.keys(have).every(s => slugs.has(s)));
  const fake = { stock_now: {
    r: { retailer: true, maker_slug: 'autmog', in_stock: 5 },
    p: { maker_slug: 'billetspin', private: true, in_stock: 3 },
    o: { maker_slug: 'not-on-map', in_stock: 2 },
    z: { maker_slug: 'focusworks', in_stock: 0 },
    a: { maker_slug: 'autmog', in_stock: 1 },
  } };
  assert.deepEqual(Object.keys(T.ownShopInStock(fake, makers)), ['autmog']);
});
