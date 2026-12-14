// Tests for the Stock Watch feed logic in restocks.js. See specs/STOCK-WATCH-FIXES.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';

const sw = createRequire(import.meta.url)('../restocks.js');
const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/stock-watch-2026-12-14.json', import.meta.url), 'utf8'));
const NOW = Date.parse('2026-12-14T18:10:00Z');

function ev(type, url, variant, iso, extra) {
  const product = 'P ' + url;
  const event = {
    type: type,
    product: product,
    product_name: product + ' \u2013 ' + variant,
    product_url: url,
    maker_slug: 'mk',
    watch_id: 'mk',
    detected_at: iso,
    price: { amount: 100, currency: 'USD' }
  };
  if (extra) Object.assign(event, extra);
  return event;
}

function dataset(events, stockNow) {
  const sorted = events.slice().sort(function (a, b) {
    return Date.parse(b.detected_at) - Date.parse(a.detected_at);
  });
  return {
    restocks: sorted,
    stock_now: stockNow || {},
    watch: [{ id: 'mk', label: 'MK', maker_slug: 'mk' }]
  };
}

test('\u00a70: module loads', function () {
  assert.ok(sw);
  assert.equal(typeof sw.computeRecentGroups, 'function');
  assert.equal(typeof sw.escapeHtml, 'function');
  assert.equal(typeof sw.formatDuration, 'function');
  assert.equal(typeof sw.tagHtml, 'function');
  assert.equal(typeof sw.rowHtml, 'function');
  assert.equal(typeof sw.groupedListHtml, 'function');
  assert.equal(typeof sw.modelKey, 'function');
  assert.equal(typeof sw.modelDisplayTitle, 'function');
  assert.equal(typeof sw.groupSerialized, 'function');
});

test('\u00a70: escapeHtml escapes quotes', function () {
  assert.equal(sw.escapeHtml('a"<b>'), 'a&quot;&lt;b&gt;');
});

test('\u00a70: computeRecentGroups({}, NOW) returns empty lists', function () {
  assert.deepEqual(sw.computeRecentGroups({}, NOW), { landed: [], sold: [] });
});

test('Regression (fixture)', function () {
  const result = sw.computeRecentGroups(fixture, NOW);
  assert.ok(Array.isArray(result.landed));
  assert.ok(Array.isArray(result.sold));
  const kinds = { new: true, back: true, sold: true };
  function checkList(list) {
    list.forEach(function (entry) {
      assert.ok(kinds[entry.kind], 'unexpected kind: ' + entry.kind);
      assert.equal(typeof entry.title, 'string');
      assert.ok(!isNaN(Date.parse(entry.detected_at)), 'unparseable detected_at: ' + entry.detected_at);
    });
    for (let i = 1; i < list.length; i++) {
      assert.ok(Date.parse(list[i - 1].detected_at) >= Date.parse(list[i].detected_at), 'list not sorted newest first');
    }
  }
  checkList(result.landed);
  checkList(result.sold);
  const seen = new Set();
  result.landed.forEach(function (entry) {
    if (entry.url) {
      assert.ok(!seen.has(entry.url), 'duplicate url in landed: ' + entry.url);
      seen.add(entry.url);
    }
  });
});
