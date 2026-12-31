// Validates the Q3D model catalog and checks it loads into the collection catalog.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const cat = JSON.parse(read('collection/q3d-catalog.json'));

assert.equal(cat.makerSlug, 'q3d');
assert.ok(Array.isArray(cat.items) && cat.items.length > 0, 'catalog has items');

const ids = new Set();
const titles = new Set();
const fields = ['id', 'title', 'model', 'variant', 'material', 'mechanism', 'size', 'price', 'currency', 'available', 'published', 'url', 'image', 'traits', 'source', 'source_url'];
for (const it of cat.items) {
  for (const f of fields) assert.ok(f in it, f + ' missing from ' + it.id);
  assert.ok(it.id && !ids.has(it.id), 'duplicate id ' + it.id);
  ids.add(it.id);
  const t = it.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  assert.ok(t && !titles.has(t), 'duplicate or empty title ' + it.title);
  titles.add(t);
  assert.ok(it.model, it.id + ': empty model');
  assert.ok(!('brand' in it), it.id + ': unexpected brand');
  assert.ok(it.price === null || (typeof it.price === 'number' && it.price > 0), it.id + ': bad price');
  if (it.price !== null) assert.equal(it.currency, 'USD', it.id + ': price without USD');
  if (it.published) assert.match(it.published, /^\d{4}-\d{2}-\d{2}$/, it.id + ': bad date');
  assert.ok([true, false, null].includes(it.available), it.id + ': bad availability');
  assert.ok(/^https:\/\/(?:www\.shopq3d\.com\/|web\.archive\.org\/web\/\d{14}\/https:\/\/www\.shopq3d\.com\/|www\.instagram\.com\/)/.test(it.source_url), it.id + ': unexpected source');
  if (it.image) assert.ok(/^https:\/\/cdn\.shopify\.com\/s\/files\/1\/1189\/9100\//.test(it.image) || (/^\/collection\/img\/q3d\/[a-z0-9-]+\.jpg$/.test(it.image) && fs.existsSync(path.join(root, it.image.slice(1)))), it.id + ': unexpected image');
  assert.ok(Array.isArray(it.traits), it.id + ': traits not array');
}

const ctx = {
  console,
  Promise,
  fetch: async (url) => {
    const full = path.join(root, url.replace(/^\//, ''));
    if (!fs.existsSync(full)) return { ok: false, status: 404, json: async () => null };
    return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(full, 'utf8')) };
  }
};
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ['collection/catalog.js', 'collection/catalog-autmog.js', 'collection/catalog-seeds.js']) {
  vm.runInContext(read(f), ctx, { filename: f });
}
await ctx.MPCatalog.load();
assert.ok(ctx.MPCatalog.search('Q3D', { limit: 50 }).some((r) => r.makerSlug === 'q3d'), 'Q3D seed items are searchable');
const archived = cat.items.find((it) => it.model === 'SwiftClick');
assert.ok(archived, 'archived SwiftClick is included');
const one = ctx.MPCatalog.get('seed:q3d:' + archived.id);
assert.ok(one && one.name === archived.title, 'seed item can be looked up by id');

const page = read('makers/q3d/index.html');
assert.ok(page.includes('data-maker-history="q3d"'), 'Q3D page has Model History section');
assert.ok(page.includes('/maker-history.js?v='), 'Q3D page loads history script');

console.log('q3d-catalog: ' + cat.items.length + ' items, ' + new Set(cat.items.map((i) => i.model)).size + ' models, ' + cat.items.filter((i) => i.image).length + ' with images; search ok');
