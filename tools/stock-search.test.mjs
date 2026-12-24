// Tests for the Stock Watch fuzzy search matcher (stock-search.js), which uses the map's Fuse.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const S = require('../stock-search.js');
const Fuse = require('../vendor/fuse.min.js');

const makers = [
  ['billetspin', 'Billetspin'],
  ['karas-pen-co', 'Karas Pen Co'],
  ['tactile-turn', 'Tactile Turn'],
  ['focusworks', 'FocusWorks'],
  ['autmog', 'Autmog']
];
const makerName = Object.fromEntries(makers);
const pens = [
  ['billetspin', 'BilletSPIN Fusion - Energel Distressed Zirc - Bullet Nose', 300, 'USD'],
  ['billetspin', 'BilletSPIN Fusion - Parker Style Titanium with Titanium Clip', 170, 'USD'],
  ['billetspin', 'Cotton Candy Titanium Aether Soul Pen', 255, 'USD'],
  ['billetspin', 'Minimalist Titanium CamPen - Right and Left Hand', 127.5, 'USD'],
  ['karas-pen-co', 'Black Bolt Pen', 70, 'USD'],
  ['karas-pen-co', 'Tumbled Aluminum Bolt', 70, 'USD'],
  ['tactile-turn', 'Bronze Bolt Action Pen', 99, 'USD'],
  ['tactile-turn', 'Titanium Side Click Pen', 135, 'USD'],
  ['focusworks', 'Sideswipe Gen 2 EDC Pen Reverb- Titanium', 190, 'USD'],
  ['autmog', 'Autmog 36 Clipless Titanium', 150, 'USD'],
  ['namisu', 'Namisu Nova Titanium', 120, 'GBP']
];
const items = pens.map(([mk, title, amount, cur]) => ({
  mk, title, amount, cur,
  doc: Object.assign(S.prep(title + ' ' + makerName[mk] + ' ' + mk.replace(/-/g, ' ')), { price: { min: amount, max: amount } })
}));
S.setFuse(Fuse);
S.buildVocabulary(items.map(i => i.doc.text).concat(makers.map(([s, n]) => n + ' ' + s.replace(/-/g, ' '))));

function run(q) {
  const r = S.search(items, S.parseQuery(q));
  return { exact: r.exact.map(i => i.title), close: r.close.map(i => i.title), shown: r.shown.map(i => i.title), fuzzy: r.fuzzy };
}

test('uses Fuse.js, the same library as the Maker Map search', () => {
  assert.equal(Fuse.version, '6.6.2');
  assert.equal(S.isReady(), true);
  const src = fs.readFileSync(new URL('../stock-search.js', import.meta.url), 'utf8');
  assert.ok(!/editDistance|levenshtein/i.test(src), 'no hand-written edit distance');
  const html = fs.readFileSync(new URL('../stock-watch/index.html', import.meta.url), 'utf8');
  assert.ok(!/vendor\/fuse\.min\.js/.test(html), 'Fuse is not loaded with the page');
  const restocks = fs.readFileSync(new URL('../restocks.js', import.meta.url), 'utf8');
  assert.match(restocks, /\/vendor\/fuse\.min\.js/);
});

test('typos find close matches and are labelled as close', () => {
  for (const [q, mk] of [['bilet', 'billetspin'], ['karis', 'karas-pen-co'], ['tactle', 'tactile-turn'], ['focuswrk', 'focusworks']]) {
    const r = S.search(items, S.parseQuery(q));
    assert.equal(r.exact.length, 0, q + ' has no exact match');
    assert.ok(r.fuzzy, q + ' shows close matches');
    assert.ok(r.shown.length > 0 && r.shown.every(i => i.mk === mk), q + ' -> ' + mk + ' got ' + r.shown.map(i => i.mk));
  }
  const t = run('titanum');
  assert.equal(t.exact.length, 0);
  assert.ok(t.fuzzy && t.shown.length >= 6, 'titanum finds titanium pens');
  const e = run('enrgel');
  assert.ok(e.fuzzy && e.shown.length === 1 && /Energel/.test(e.shown[0]));
});

test('spaces and hyphens do not matter', () => {
  assert.equal(run('bilet spin').shown.length, run('bilet').shown.length);
  assert.equal(run('bilet-spin').shown.length, run('bilet').shown.length);
  assert.equal(run('biletspin').shown.length, 4);
  const eg = run('ener gel');
  assert.equal(eg.exact.length, 1);
  assert.equal(eg.fuzzy, false);
  assert.equal(run('energel').shown.length, 1);
});

test('every word must match (AND), even when words are joined', () => {
  assert.equal(run('billetspin energel').shown.length, 1);
  assert.equal(run('billetspin energl').shown.length, 1);
  assert.equal(run('billetspin copper').shown.length, 0);
});

test('short words (3 letters or fewer) stay exact', () => {
  assert.equal(run('kar').exact.length, 2);
  assert.equal(run('xyz').shown.length, 0);
  assert.equal(S.closeWords('xyz'), null);
  assert.equal(S.closeWords('blx'), null);
});

test('exact matches come first; close matches only when exact are none or few', () => {
  const t = run('titanium');
  assert.ok(t.exact.length > S.FEW);
  assert.equal(t.fuzzy, false);
  assert.equal(t.shown.length, t.exact.length);
  const b = run('billetspin');
  assert.equal(b.fuzzy, false);
  const k = run('karis');
  assert.deepEqual(k.shown, k.exact.concat(k.close));
});

test('material synonyms from the map', () => {
  assert.ok(run('ti').shown.length >= run('titanium').exact.length - 1);
  assert.ok(run('zirc').shown.some(t => /Zirc/.test(t)));
  assert.ok(run('zirconium').shown.some(t => /Zirc/.test(t)));
  assert.ok(run('alu').shown.some(t => /Aluminum/.test(t)));
});

test('price phrases filter on the listed price, in the listed currency', () => {
  const u = run('titanium under 200');
  assert.ok(u.shown.length > 0);
  u.shown.forEach(t => { const it = items.find(i => i.title === t); assert.ok(it.amount < 200, t); assert.match(t, /Ti/i); });
  const under = run('under 100');
  assert.deepEqual(under.shown.sort(), ['Black Bolt Pen', 'Bronze Bolt Action Pen', 'Tumbled Aluminum Bolt'].sort());
  const over = run('over 250');
  assert.deepEqual(over.shown.sort(), ['BilletSPIN Fusion - Energel Distressed Zirc - Bullet Nose', 'Cotton Candy Titanium Aether Soul Pen'].sort());
  const range = run('100-250');
  range.shown.forEach(t => { const it = items.find(i => i.title === t); assert.ok(it.amount >= 100 && it.amount <= 250, t); });
  assert.ok(range.shown.includes('Namisu Nova Titanium'), 'GBP price compared as listed');
  assert.equal(S.parseQuery('under 100').terms.length, 0);
  assert.equal(S.parseQuery('titanium under 200').price.label, 'under $200');
  // No price listed: never matches a price phrase.
  const noPrice = { doc: Object.assign(S.prep('Mystery Pen'), { price: null }) };
  assert.equal(S.matchDoc(noPrice.doc, S.parseQuery('under 100')), 0);
});

test('nonsense finds nothing', () => {
  const r = run('xqzv');
  assert.equal(r.shown.length, 0);
  assert.equal(r.fuzzy, false);
});

test('only makers on the map can be suggested', () => {
  const restocks = fs.readFileSync(new URL('../restocks.js', import.meta.url), 'utf8');
  // makersMap is built from makers.json (the map's makers); suggestions skip any maker not in it.
  assert.match(restocks, /function makerOnMap\(slug\) \{\s*if \(!slug\) return false;\s*return Object\.prototype\.hasOwnProperty\.call\(makersMap, slug\);/);
  const idx = restocks.slice(restocks.indexOf('function suggestIndex()'), restocks.indexOf('function buildSuggestions('));
  assert.equal((idx.match(/if \(!makerOnMap\(slug\)\) return;/g) || []).length, 2);
});
