// Validates the SPP past-model catalog and checks it loads into the collection catalog.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const cat = JSON.parse(read('collection/spp-catalog.json'));

assert.equal(cat.makerSlug, 'spp');
assert.ok(Array.isArray(cat.items) && cat.items.length > 0, 'catalog has items');

const ids = new Set();
const titles = new Set();
const fields = ['id', 'title', 'model', 'variant', 'material', 'mechanism', 'size', 'price', 'currency', 'available', 'published', 'url', 'image', 'traits'];
for (const it of cat.items) {
  for (const f of fields) assert.ok(f in it, `${it.id}: missing ${f}`);
  assert.ok(it.id && !ids.has(it.id), `duplicate id ${it.id}`);
  ids.add(it.id);
  const t = it.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  assert.ok(!titles.has(t), `duplicate title ${it.title}`);
  titles.add(t);
  assert.ok(it.model, `${it.id}: empty model`);
  assert.ok(it.price === null || (typeof it.price === 'number' && it.price > 0), `${it.id}: bad price`);
  if (it.price !== null) assert.equal(it.currency, 'USD', `${it.id}: price without USD`);
  if (it.published) assert.match(it.published, /^\d{4}-\d{2}-\d{2}$/, `${it.id}: bad date`);
  assert.ok(['SPP', 'Urban Survival Gear'].includes(it.brand), `${it.id}: bad brand ${it.brand}`);
  assert.ok(/^https:\/\/web\.archive\.org\/web\/\d{14}\//.test(it.source_url) || (it.source === 'Instagram (@verrett_engineering)' && /^https:\/\/www\.instagram\.com\/(?:p|reel)\/[A-Za-z0-9_-]+\/$/.test(it.source_url)), `${it.id}: source is not an archived snapshot`);
  if (it.image) assert.ok(/^https:\/\/web\.archive\.org\/web\/\d{14}id_\//.test(it.image) || (it.id.startsWith('ks-') && /^https:\/\/i\.kickstarter\.com\/assets\//.test(it.image)) || (['copy-of-titanium-smooth-bolt-action-pen-2-1--v2-1', 'copy-of-copper-smooth-bolt-action-pen-2-1--v2-1'].includes(it.id) && /^https:\/\/cdn\.shopify\.com\/s\/files\/1\/2189\/4191\/products\//.test(it.image)) || (/^\/collection\/img\/spp\/[a-z0-9-]+\.jpg$/.test(it.image) && fs.existsSync(path.join(root, it.image.slice(1)))), `${it.id}: image is not an archived copy or an allowed maker product image`);
  assert.ok(Array.isArray(it.traits), `${it.id}: traits not array`);
}
const brands = new Set(cat.items.map((i) => i.brand));
assert.ok(brands.has('SPP') && brands.has('Urban Survival Gear'), 'both eras present');

// Load catalog.js + seed loaders in a fake browser and check SPP items are searchable.
const files = {
  '/collection/autmog-catalog.json': 'collection/autmog-catalog.json',
  '/collection/spp-catalog.json': 'collection/spp-catalog.json'
};
const ctx = {
  console,
  Promise,
  fetch: async (url) => {
    const p = files[url] || url.replace(/^\//, '');
    const full = path.join(root, p);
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
const spp = ctx.MPCatalog.search('SPP', { limit: 50 });
const sppCount = spp.filter((r) => r.makerSlug === 'spp').length;
assert.ok(sppCount > 0, 'SPP seed items are searchable');
const usg = ctx.MPCatalog.search('TiScribe', { limit: 50 });
assert.ok(usg.some((r) => r.makerSlug === 'spp'), 'USG-era TiScribe items are searchable');
const one = ctx.MPCatalog.get('seed:spp:' + cat.items[0].id);
assert.ok(one && one.name === cat.items[0].title, 'seed item can be looked up by id');
const autmog = ctx.MPCatalog.search('Autmog', { limit: 50 });
assert.ok(autmog.length > 0, 'Autmog catalog still loads');

const html = read('collection/index.html');
assert.ok(html.includes('/collection/catalog-seeds.js'), 'index.html loads catalog-seeds.js');

const withImage = cat.items.filter((i) => i.image).length;
console.log(`spp-catalog: ${cat.items.length} items, ${new Set(cat.items.map((i) => i.model)).size} models, ${withImage} with images; search ok`);
