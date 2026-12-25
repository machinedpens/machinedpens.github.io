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

const restocks = JSON.parse(readFileSync(path.join(ROOT, 'data', 'restocks.json'), 'utf8'));

test('new commands are known and suggested by closestCommand', () => {
  for (const c of ['cat', 'grep', 'stock', 'tail', 'color', 'fullscreen', 'reboot', 'whoami', 'neofetch', 'exit', 'sudo']) {
    assert.ok(T.commands.includes(c), c);
  }
  assert.equal(T.closestCommand('neofetc'), 'neofetch');
  assert.equal(T.closestCommand('grepp'), 'grep');
  assert.equal(T.closestCommand('colr'), 'color');
  assert.equal(T.closestCommand('fullscreeen'), 'fullscreen');
  assert.deepEqual(T.colors, ['green', 'amber', 'ice']);
});

test('parsing keeps multi-word arguments for the new commands', () => {
  assert.deepEqual(T.parse('tail stock'), { cmd: 'tail', arg: 'stock', raw: 'tail stock' });
  assert.equal(T.parse('sudo buy autmog').arg, 'buy autmog');
  assert.equal(T.parse('GREP Zirc').arg, 'Zirc');
  assert.equal(T.parse('fs').cmd, 'fs');
});

test('Tab completes command names', () => {
  assert.equal(T.completeInput('op', makers).value, 'open ');
  assert.equal(T.completeInput('fu', makers).value, 'fullscreen');
  assert.equal(T.completeInput('co', makers).value, 'color ');
  assert.equal(T.completeInput('neo', makers).value, 'neofetch');
  const multi = T.completeInput('s', makers);
  assert.ok(multi.matches.includes('stock') && multi.matches.includes('sudo'), JSON.stringify(multi));
  assert.equal(multi.value, 's');
  assert.equal(T.completeInput('zzz', makers).completed, false);
});

test('Tab completes arguments: makers, countries, colors, tail', () => {
  assert.equal(T.completeInput('cat autmo', makers).value, 'cat Autmog');
  assert.equal(T.completeInput('open autmo', makers).value, 'open Autmog');
  assert.equal(T.completeInput('stock autmo', makers).value, 'stock Autmog');
  assert.equal(T.completeInput('color a', makers).value, 'color amber');
  assert.equal(T.completeInput('tail s', makers).value, 'tail stock');
  const ls = T.completeInput('ls can', makers);
  assert.equal(ls.value, 'ls Canada');
  const c = T.completeInput('color ', makers);
  assert.deepEqual(c.matches.slice().sort(), ['amber', 'green', 'ice']);
  const shared = T.completeInput('cat s', makers);
  if (shared.matches.length > 1) assert.ok(shared.value.toLowerCase().startsWith('cat s'));
});

test('grep searches materials, mechanisms, city and country of map makers only', () => {
  const z = T.grepMakers('zirc', makers);
  assert.ok(z.length > 0);
  assert.ok(z.every(m => makers.includes(m)));
  assert.ok(T.grepMakers('titanium', makers).length > 0);
  assert.ok(T.grepMakers('bolt', makers).length > 0);
  assert.ok(T.grepMakers('canada', makers).some(m => m.slug === 'autmog'));
  assert.equal(T.grepMakers('', makers).length, 0);
  assert.equal(T.grepMakers('qqzzxx', makers).length, 0);
  const priv = T.onMapMakers({ makers: [{ slug: 'p', name: 'P', materials: ['zirconium'], private: true }] });
  assert.equal(T.grepMakers('zirc', priv).length, 0);
});

test('stock and tail use only on-map makers and skip retailer and private watches', () => {
  const items = T.stockItems(restocks, makers);
  const slugs = new Set(makers.map(m => m.slug));
  assert.ok(items.length > 0);
  assert.ok(items.every(i => slugs.has(i.slug)));
  const groups = T.stockByMaker(items);
  assert.equal(groups.reduce((s, g) => s + g.items.length, 0), items.length);
  const fake = { stock_now: {
    r: { retailer: true, maker_slug: 'autmog', items: [{ name: 'retailer pen' }] },
    p: { maker_slug: 'autmog', private: true, items: [{ name: 'private pen' }] },
    o: { maker_slug: 'not-on-map', items: [{ name: 'off map pen' }] },
    a: { maker_slug: 'autmog', items: [{ name: 'ok pen' }, { name: 'hidden', private: true }] },
  }, restocks: [
    { maker_slug: null, maker: 'autmog', detected_at: '2026-01-03' },
    { maker_slug: 'not-on-map', detected_at: '2026-01-02' },
    { maker_slug: 'autmog', detected_at: '2026-01-01', product: 'old' },
    { maker_slug: 'autmog', detected_at: '2026-01-04', product: 'new' },
  ] };
  assert.deepEqual(T.stockItems(fake, makers).map(i => i.name), ['ok pen']);
  assert.deepEqual(T.tailEvents(fake, makers, 5).map(e => e.name), ['new', 'old']);
  const tail = T.tailEvents(restocks, makers, 12);
  assert.ok(tail.every(e => slugs.has(e.slug)));
  for (let i = 1; i < tail.length; i++) assert.ok(String(tail[i - 1].at) >= String(tail[i].at));
});

test('priceText formats prices', () => {
  assert.equal(T.priceText({ amount: 250, currency: 'USD' }), '$250');
  assert.equal(T.priceText(null), '');
});
