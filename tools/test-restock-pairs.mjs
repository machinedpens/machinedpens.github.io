import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';

process.env.TZ = 'America/New_York';
const sw = createRequire(import.meta.url)('../restocks.js');

function ev(type, hhmm, extra = {}, variant = '100', watch = 'shop-one') {
  const t = '2026-12-30T' + hhmm + ':00.000Z';
  return Object.assign({
    id: (type === 'sold_out' ? 'soldout' : type) + '-' + watch + '-' + variant + '-20261230T' + hhmm.replace(':', '') + '00',
    type, watch_id: watch, maker_slug: watch, product: 'Pen ' + variant,
    product_name: 'Pen ' + variant, product_url: 'https://example.com/' + variant,
    detected_at: t, price: { amount: 100, currency: 'USD' }
  }, extra);
}

test('pairs repeated restocks and new items with their own sell-outs', () => {
  const a = ev('new', '13:00');
  const b = ev('sold_out', '13:30', { in_stock_since: a.detected_at, sold_out_in_ms: 1800000 });
  const c = ev('restock', '20:00');
  const d = ev('sold_out', '20:15');
  const input = [d, c, b, a];
  const before = JSON.stringify(input);
  const out = sw.pairRestockEvents(input);
  assert.equal(out.length, 2);
  assert.equal(out[0].id, c.id);
  assert.equal(out[0].paired_sold_out, d);
  assert.equal(out[1].id, a.id);
  assert.equal(out[1].paired_sold_out, b);
  assert.equal(JSON.stringify(input), before);
});

test('matches in_stock_since and keeps unrelated or unpaired sell-outs', () => {
  const a = ev('restock', '13:00');
  const later = ev('restock', '14:00');
  const exact = ev('sold_out', '14:30', { in_stock_since: a.detected_at });
  const otherVariant = ev('sold_out', '14:30', {}, '200');
  const otherWatch = ev('sold_out', '14:30', {}, '100', 'shop-two');
  const early = ev('sold_out', '12:00');
  const out = sw.pairRestockEvents([exact, otherVariant, otherWatch, later, a, early]);
  assert.equal(out.find(e => e.id === a.id).paired_sold_out, exact);
  assert.equal(out.find(e => e.id === later.id).paired_sold_out, undefined);
  for (const e of [otherVariant, otherWatch, early]) assert.ok(out.includes(e));

  const duplicate = ev('sold_out', '15:00');
  const again = sw.pairRestockEvents([duplicate, exact, a]);
  assert.equal(again.length, 2);
  assert.ok(again.includes(duplicate));
});

test('real Dec 30 Autmog data renders three restocks with their sell-outs merged', () => {
  const d = JSON.parse(fs.readFileSync(new URL('../data/restocks.json', import.meta.url), 'utf8'));
  const events = d.restocks.filter(e =>
    e.watch_id === 'autmog' && e.id.includes('-68865339392187-') &&
    new Date(e.detected_at).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) === '2026-12-30');
  const restocks = events.filter(e => e.type === 'restock');
  const paired = sw.pairRestockEvents(events);
  assert.equal(paired.length, restocks.length);
  assert.ok(paired.every(e => e.type === 'restock' && e.paired_sold_out));

  const subset = Object.assign({}, d, { restocks: events });
  sw._setState(subset, {});
  const g = sw.computeFeedGroups(subset, Date.parse('2026-12-31T04:00:00Z'));
  assert.equal(g.sold.length, 0);
  const cards = sw.groupSerialized(g.landed);
  assert.equal(cards.length, restocks.length);
  for (const c of cards) {
    assert.match(sw.cardRowHtml(c), /Restocked .*?<time[^>]*>(?:[A-Z][a-z]{2} \d{1,2}, )?\d{1,2}:\d{2} [AP]M<\/time> · sold out in \d+m/);
  }
});
