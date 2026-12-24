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
  const name = 'BilletSPIN Fusion - EnerGel Zirc/Titanium (Forward Balance Point)';
  for (const kw of ['energel', 'Ener-Gel', 'ener gel', 'ENERGEL']) assert.equal(K.matches(name, [kw]), true, kw);
});

test('adding trims, dedupes and enforces limits', () => {
  let r = K.addKeyword([], '  Ener-Gel  ');
  assert.deepEqual(r.keywords, ['Ener-Gel']);
  assert.equal(K.addKeyword(r.keywords, 'energel').error, 'duplicate');
  assert.equal(K.addKeyword([], 'a').error, 'short');
  assert.equal(K.addKeyword([], 'x'.repeat(31)).error, 'long');
  assert.equal(K.addKeyword(['a1', 'b2', 'c3', 'd4', 'e5'], 'f6').error, 'full');
});

test('skip wins over only words', () => {
  const rule = { only: ['titanium'], skip: ['parker'] };
  assert.equal(K.evaluatePen('BilletSPIN Fusion - Parker Style Titanium', rule).alert, false);
  assert.equal(K.evaluatePen('BilletSPIN Fusion - Parker Style Titanium', rule).reason, 'skip');
  assert.equal(K.evaluatePen('BilletSPIN Fusion - Energel Titanium', rule).alert, true);
  assert.equal(K.evaluatePen('BilletSPIN Fusion - Zirc Uniball', rule).reason, 'only');
});

test('skip can be used alone; no only words means every pen', () => {
  const rule = { only: [], skip: ['Parker'] };
  assert.equal(K.evaluatePen('BilletSPIN Fusion - Zirc Uniball', rule).alert, true);
  assert.equal(K.evaluatePen('BilletSPIN Fusion - Parker Zirc/Titanium', rule).alert, false);
  assert.equal(K.evaluatePen('anything', { only: [], skip: [] }).alert, true);
});

test('skip matching ignores capitals, spaces and hyphens', () => {
  assert.equal(K.evaluatePen('Pen Oil-Slicked Zirc', { skip: ['oil slicked'] }).alert, false);
  assert.equal(K.evaluatePen('BilletSPIN Fusion - EnerGel Zirc', { only: ['ENER-GEL'], skip: [] }).alert, true);
});

test('a word added to one row moves from the other row', () => {
  let r = K.addRuleWord({ only: ['Parker'], skip: [] }, 'skip', 'parker');
  assert.equal(r.moved, 'Parker');
  assert.deepEqual(r.rule, { only: [], skip: ['parker'] });
  r = K.addRuleWord(r.rule, 'only', 'PARKER');
  assert.equal(r.moved, 'parker');
  assert.deepEqual(r.rule, { only: ['PARKER'], skip: [] });
  assert.equal(K.addRuleWord(r.rule, 'only', 'parker').error, 'duplicate');
  assert.equal(K.addRuleWord({ only: ['a1', 'b2', 'c3', 'd4', 'e5'], skip: [] }, 'only', 'f6').error, 'full');
});

test('stored shapes: new object, old plain list, missing', () => {
  assert.deepEqual(K.readRule({ only: ['Energel'], skip: ['Parker'] }), { only: ['Energel'], skip: ['Parker'] });
  assert.deepEqual(K.readRule(['Energel', 'zirc']), { only: ['Energel', 'zirc'], skip: [] });
  assert.deepEqual(K.readRule(undefined), { only: [], skip: [] });
  assert.deepEqual(K.readRule({ only: ['Parker'], skip: ['parker'] }), { only: [], skip: ['parker'] });
  assert.equal(K.ruleIsAll(undefined), true);
  assert.equal(K.ruleEquals(['Energel'], { only: ['ener-gel'], skip: [] }), true);
});

test('list summaries', () => {
  assert.equal(K.ruleSummary({}), 'All pens');
  assert.equal(K.ruleSummary({ only: ['Energel'], skip: ['Parker'] }), 'Energel, not Parker');
  assert.equal(K.ruleSummary({ skip: ['Parker'] }), 'All pens, not Parker');
  assert.equal(K.ruleSummary({ only: ['Energel', 'zirc', 'soul'], skip: ['Parker'] }), 'Energel, zirc +1, not Parker');
});

test('real Billetspin history counts', () => {
  const rp = K.recentPens(archive, 'billetspin', [], 12);
  assert.equal(rp.source, 'alerts');
  assert.equal(rp.pens.length, 12);
  assert.equal(K.ruleStats(rp.pens, { only: ['energel'] }).matched, 6);
  assert.equal(K.ruleStats(rp.pens, { only: ['energel'], skip: ['thunderstorm'] }).matched, 4);
  assert.equal(K.ruleStats(rp.pens, { skip: ['parker'] }).matched, 9);
  assert.equal(K.ruleStats(rp.pens, {}).matched, 12);
});

test('makers without alert history fall back to in-stock names', () => {
  const rp = K.recentPens(archive, 'schon-dsgn', ['Pocket Six', 'Pocket Six', 'Full Sized'], 12);
  assert.equal(rp.source, 'stock');
  assert.equal(rp.pens.length, 2);
  assert.equal(K.recentPens(archive, 'nobody-here', [], 12).source, 'none');
});

test('the page sends keywords to the server', () => {
  const ui = readFileSync(path.join(ROOT, 'push-ui.js'), 'utf8');
  assert.match(ui, /var KW_SEND_TO_SERVER = true;/);
  // helper missing -> no keywords field, so the server keeps stored words
  assert.match(ui, /if \(kw\) body\.keywords = kw;/);
});
