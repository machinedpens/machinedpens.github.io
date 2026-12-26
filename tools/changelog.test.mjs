import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cl = require('../changelog.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, '..', 'data', 'changelog.json');

function loadChangelogData() {
  return JSON.parse(readFileSync(DATA_PATH, 'utf8'));
}

test('countEntries sums entries across days', function () {
  const changelog = { days: [{ entries: [1, 2, 3] }, { entries: [4] }] };
  assert.strictEqual(cl.countEntries(changelog), 4);
});

test('countEntries returns 0 for {} and for {days: []}', function () {
  assert.strictEqual(cl.countEntries({}), 0);
  assert.strictEqual(cl.countEntries({ days: [] }), 0);
});

test('countMakers returns makers.length', function () {
  assert.strictEqual(cl.countMakers({ makers: [1, 2, 3] }), 3);
});

test('countMakers returns 0 when missing', function () {
  assert.strictEqual(cl.countMakers({}), 0);
});

test('countShops counts only watch entries with retailer === true', function () {
  const restocks = { watch: [{ retailer: true }, { retailer: false }, {}, {}] };
  assert.strictEqual(cl.countShops(restocks), 1);
});

test('daysSinceLaunch: 26 days from 2026-11-18 to 2026-12-14', function () {
  assert.strictEqual(cl.daysSinceLaunch('2026-11-18', new Date(2026, 11, 14)), 26);
});

test('daysSinceLaunch: same day is 0', function () {
  assert.strictEqual(cl.daysSinceLaunch('2026-11-18', new Date(2026, 10, 18)), 0);
});

test('daysSinceLaunch: date before launch is 0', function () {
  assert.strictEqual(cl.daysSinceLaunch('2026-11-18', new Date(2026, 10, 17)), 0);
});

test('daysSinceLaunch: across a month boundary is 1', function () {
  assert.strictEqual(cl.daysSinceLaunch('2026-11-30', new Date(2026, 11, 1)), 1);
});

test('shippingStreak: six consecutive days ending at the latest is 6', function () {
  const days = [
    { date: '2026-12-14' },
    { date: '2026-12-13' },
    { date: '2026-12-12' },
    { date: '2026-12-11' },
    { date: '2026-12-10' },
    { date: '2026-12-09' }
  ];
  assert.strictEqual(cl.shippingStreak({ days: days }), 6);
});

test('shippingStreak: works when input days are shuffled', function () {
  const days = [
    { date: '2026-12-12' },
    { date: '2026-12-14' },
    { date: '2026-12-10' },
    { date: '2026-12-13' },
    { date: '2026-12-09' },
    { date: '2026-12-11' }
  ];
  assert.strictEqual(cl.shippingStreak({ days: days }), 6);
});

test('shippingStreak: a single day is 1', function () {
  assert.strictEqual(cl.shippingStreak({ days: [{ date: '2026-12-14' }] }), 1);
});

test('shippingStreak: a gap stops the streak (Dec 14, Dec 13, Dec 10 -> 2)', function () {
  const days = [
    { date: '2026-12-14' },
    { date: '2026-12-13' },
    { date: '2026-12-10' }
  ];
  assert.strictEqual(cl.shippingStreak({ days: days }), 2);
});

test('shippingStreak: empty is 0', function () {
  assert.strictEqual(cl.shippingStreak({}), 0);
  assert.strictEqual(cl.shippingStreak({ days: [] }), 0);
});

test('shippingStreak: duplicate dates do not extend it', function () {
  const days = [
    { date: '2026-12-14' },
    { date: '2026-12-14' },
    { date: '2026-12-13' }
  ];
  assert.strictEqual(cl.shippingStreak({ days: days }), 2);
});

test('data/changelog.json is valid', function () {
  const data = loadChangelogData();
  assert.ok(data, 'data parses');
  assert.ok(Array.isArray(data.days) && data.days.length > 0, 'days is a non-empty array');
  const dates = data.days.map(function (d) { return d.date; });
  for (let i = 0; i < dates.length; i++) {
    assert.match(dates[i], /^\d{4}-\d{2}-\d{2}$/, 'date format: ' + dates[i]);
    if (i > 0) {
      assert.ok(dates[i - 1] > dates[i], 'dates strictly descending at index ' + i);
    }
  }
  const MILESTONES = ['Map launched', 'World view', 'First drops', 'Stock Watch launched', 'First retailer', 'Alerts launched', 'Pen photos'];
  const TAGS = ['Stock Watch', 'Counts', 'Selling fast', 'Stats', 'Alerts', 'Map'];
  for (let j = 0; j < data.days.length; j++) {
    const day = data.days[j];
    assert.ok(Array.isArray(day.entries) && day.entries.length > 0, 'day ' + j + ' has non-empty entries');
    for (let k = 0; k < day.entries.length; k++) {
      const entry = day.entries[k];
      assert.ok(typeof entry.title === 'string' && entry.title.length > 0, 'entry title is a non-empty string');
      assert.ok(typeof entry.text === 'string', 'entry text is a string');
      if (entry.milestone !== undefined) {
        assert.ok(MILESTONES.indexOf(entry.milestone) !== -1, 'milestone is valid: ' + entry.milestone);
      }
      if (entry.tag !== undefined) {
        assert.ok(TAGS.indexOf(entry.tag) !== -1, 'tag is valid: ' + entry.tag);
      }
    }
  }
  assert.strictEqual(data.launch, '2026-11-18');
});

test('real data gives shippingStreak >= 1 and countEntries > 0', function () {
  const data = loadChangelogData();
  assert.ok(cl.shippingStreak(data) >= 1);
  assert.ok(cl.countEntries(data) > 0);
});
