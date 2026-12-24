// Tests for the Dec 24 data fixes: item-level preorder detection, OG Brad exclusions,
// merged OZ watch config, and one Billetspin watch with silent baseline sources.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { titleIsPreorder } from './check-restocks.mjs';

const read = (p) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf8'));
const data = read('data/restocks.json');
const watch = (id) => data.watch.find((w) => w.id === id);

test('titleIsPreorder matches preorder wording only', () => {
  for (const t of ['PREORDER - PIUMA Fountain Pen', 'Pre-order: Something', 'Pre order pen', 'Pen (Preorders)']) assert.equal(titleIsPreorder(t), true, t);
  for (const t of ['BOLT Retractable Nib Fountain Pen', 'Preowned pen', 'Order pen']) assert.equal(titleIsPreorder(t), false, t);
});

test('Ensso PREORDER items are marked preorder, others are not', () => {
  const items = data.stock_now.ensso.items;
  const pre = items.filter((i) => i.preorder);
  assert.ok(pre.length > 0);
  assert.ok(pre.every((i) => /preorder/i.test(i.name)));
  assert.ok(items.filter((i) => !i.preorder).every((i) => !/preorder/i.test(i.name)));
});

test('OG Brad: personal TK FLIP and non-pen listings are excluded, with past events removed', () => {
  const og = watch('og-brad');
  assert.ok(og.exclude.includes('my personal tk flip'));
  const items = (data.stock_now['og-brad'] || {}).items || [];
  assert.ok(!items.some((i) => /my personal tk flip/i.test(i.name)));
  assert.ok(!data.restocks.some((e) => e.watch_id === 'og-brad' && /garage sale|my personal tk flip/i.test(e.product_name)));
});

test('OZ Machine Company is one watch that keeps the old ids as aliases', () => {
  assert.ok(!watch('oz-long-john') && !watch('oz-little-john'));
  const oz = watch('oz-machine-company');
  assert.equal(oz.label, 'OZ Machine Company');
  assert.equal(oz.check.urls.length, 2);
  assert.deepEqual(oz.merged_from, ['oz-long-john', 'oz-little-john']);
  assert.ok(!data.stock_now['oz-long-john'] && !data.stock_now['oz-little-john']);
  assert.ok(!data.restocks.some((e) => /^oz-(long|little)-john$/.test(e.watch_id)));
});

test('Billetspin is one watch over Fusion, Soul and CamPen collections, parts excluded', () => {
  const bs = data.watch.filter((w) => w.maker_slug === 'billetspin');
  assert.equal(bs.length, 1);
  assert.equal(bs[0].check.urls.length, 3);
  const state = read('data/restock-state.json').watches['billetspin-fusion'].products;
  const names = Object.values(state).map((p) => p.name);
  assert.ok(names.some((n) => /soul pen/i.test(n)));
  assert.ok(names.some((n) => /campen/i.test(n)));
  assert.ok(!names.some((n) => /mechanism|pusher|nose cap for|nose cap v2|end cap|accessory kit|soul barrel/i.test(n)));
});

test('drops: ended drops are marked past', () => {
  const drops = read('data/drops.json').drops;
  const now = Date.now();
  for (const d of drops) if (d.starts_at && Date.parse(d.starts_at) <= now) assert.notEqual(d.lifecycle, 'upcoming', d.id);
});
