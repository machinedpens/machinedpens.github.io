// Keyword alerts helper checks: node --test tools/keyword-match.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const K = createRequire(import.meta.url)(path.join(ROOT, 'keyword-match.js'));
const archive = JSON.parse(readFileSync(path.join(ROOT, 'data', 'maker-history-archive.json'), 'utf8')).events;

test('capitals, spaces and hyphens are ignored', () => {
  assert.equal(K.normalize('Ener-Gel'), 'energel');
  assert.equal(K.normalize('Ener Gel'), 'energel');
  assert.equal(K.normalize('EnerGel'), 'energel');
  assert.equal(K.normalize('Oil\u2013Slicked'), 'oilslicked');
  const name = 'BilletSPIN Fusion - EnerGel Zirc/Titanium (Forward Balance Point)';
  for (const kw of ['energel', 'Ener-Gel', 'ener gel', 'ENERGEL']) assert.equal(K.matches(name, [kw]), true, kw);
  assert.equal(K.matches('BilletSPIN Fusion - Parker Style Titanium', ['energel']), false);
});

test('any keyword matches; no keywords means all pens', () => {
  const parker = 'BilletSPIN Fusion - Parker Style Titanium with Titanium Clip';
  assert.equal(K.matches(parker, ['energel', 'parker']), true);
  assert.equal(K.matches(parker, ['energel', 'zirc']), false);
  assert.equal(K.matches(parker, []), true);
  assert.equal(K.matches(parker, undefined), true);
});

test('adding trims, dedupes and enforces limits', () => {
  let r = K.addKeyword([], '  Ener-Gel  ');
  assert.deepEqual(r.keywords, ['Ener-Gel']);
  r = K.addKeyword(r.keywords, 'energel');
  assert.equal(r.error, 'duplicate');
  assert.deepEqual(r.keywords, ['Ener-Gel']);
  assert.equal(K.addKeyword([], 'a').error, 'short');
  assert.equal(K.addKeyword([], '   ').error, 'empty');
  assert.equal(K.addKeyword([], 'x'.repeat(31)).error, 'long');
  assert.equal(K.addKeyword(['a1', 'b2', 'c3', 'd4', 'e5'], 'f6').error, 'full');
  assert.deepEqual(K.cleanList([' zirc ', 'ZIRC', 5, null, 'q', 'titanium']), ['zirc', 'titanium']);
});

test('match line on real Billetspin history: 6 of the last 12 alerts match energel', () => {
  const st = K.matchStats(archive, 'billetspin', ['energel']);
  assert.equal(st.total, 12);
  assert.equal(st.matched, 6);
  const both = K.matchStats(archive, 'billetspin', ['energel', 'zirc']);
  assert.equal(both.matched, 9);
  assert.equal(K.matchStats(archive, 'billetspin', ['damascus']).matched, 0);
});

test('suggestions for Billetspin include Energel and real words only', () => {
  const names = new Set();
  for (const e of archive) if (e.maker_slug === 'billetspin') names.add(K.eventName(e));
  const recent = K.recentAlerts(archive, 'billetspin', 12).map(K.eventName);
  const s = K.suggestKeywords([...names], 'Billetspin', 'billetspin', [], 5, recent);
  assert.ok(s.includes('Energel'), s.join(','));
  assert.ok(!s.some(w => /billetspin/i.test(w)), s.join(','));
  const hay = [...names].map(K.normalize).join('|');
  for (const w of s) assert.ok(hay.includes(K.normalize(w)), w);
  const without = K.suggestKeywords([...names], 'Billetspin', 'billetspin', ['energel'], 5, recent);
  assert.ok(!without.includes('Energel'));
});

test('summary text', () => {
  assert.equal(K.summary(['Energel', 'zirc']), 'Energel, zirc');
  assert.equal(K.summary(['Energel', 'zirc', 'parker', 'soul']), 'Energel, zirc +2');
  assert.equal(K.summary([]), '');
});

test('preview never sends keywords to the server', () => {
  const ui = readFileSync(path.join(ROOT, 'push-ui.js'), 'utf8');
  assert.match(ui, /var KW_SEND_TO_SERVER = false;/);
});
