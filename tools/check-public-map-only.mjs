// Fails (exit 1) if public data/restocks.json or any generated maker/retailer page shows an item or
// event whose maker is off the Maker Map or unknown. Run in the workflows before the data commit and as a test.
// Uses the same policy as the publish gate (tools/map-only.mjs). Collaborations admitted by the policy pass.
import { readFile, readdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPolicy } from './map-only.mjs';
import { collectAllowedPublicUrls } from './stock-images.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const decode = (s) => String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export async function checkPublic(root = ROOT) {
  const problems = [];
  const policy = await loadPolicy(root);
  const data = JSON.parse(await readFile(resolve(root, 'data', 'restocks.json'), 'utf8'));
  const watchById = {};
  (data.watch || []).forEach((w) => { watchById[w.id] = w; });
  // Retailer item URL -> the checker's maker slug (null if none), from gated stock and events.
  const makerByUrl = new Map();
  for (const snap of Object.values(data.stock_now || {})) for (const it of (snap && snap.items) || []) if (it.url) makerByUrl.set(it.url, it.maker || null);
  for (const e of data.restocks || []) if (e.product_url && !makerByUrl.has(e.product_url)) makerByUrl.set(e.product_url, e.maker || e.maker_slug || null);

  const onMapSlugs = new Set((JSON.parse(await readFile(resolve(root, 'makers.json'), 'utf8')).makers || []).map((m) => m.slug));

  for (const w of data.watch || []) {
    if (w.maker_slug && !policy.onMap(w.maker_slug)) problems.push('data: watch ' + w.id + ' is off-map maker ' + w.maker_slug);
  }
  for (const [id, snap] of Object.entries(data.stock_now || {})) {
    const w = watchById[id] || snap;
    if (w && w.maker_slug) { if (!policy.onMap(w.maker_slug)) problems.push('data: stock_now ' + id + ' belongs to off-map maker'); continue; }
    for (const it of (snap && snap.items) || []) {
      const r = policy.resolve(it, w);
      if (r.status !== 'on') problems.push('data: stock_now ' + id + ' item ' + r.status + ': ' + (it.product || it.name));
      else if (it.maker && !policy.onMap(it.maker)) problems.push('data: stock_now ' + id + ' item has off-map maker ' + it.maker);
    }
  }
  for (const e of data.restocks || []) {
    const r = policy.resolve(e, watchById[e.watch_id]);
    if (r.status !== 'on') problems.push('data: event ' + e.watch_id + ' ' + r.status + ': ' + e.product_name);
  }

  // Verify data/stock-images.json contains only URLs present in gated public restocks.json.
  try {
    const imgRaw = await readFile(resolve(root, 'data', 'stock-images.json'), 'utf8');
    const imgData = JSON.parse(imgRaw);
    const allowedUrls = collectAllowedPublicUrls(data);
    for (const url of Object.keys((imgData && imgData.images) || {})) {
      if (!allowedUrls.has(url)) problems.push('data: stock-images.json has non-public or stale URL: ' + url);
    }
  } catch (e) {
    if (e && e.code !== 'ENOENT') problems.push('data: stock-images.json invalid: ' + e.message);
  }

  // Generated pages: retailer pages list items under <details data-maker="slug">; every listed item must
  // resolve on-map for that retailer, and every group slug must be an on-map maker.
  let pages = 0;
  for (const dir of ['retailers', 'makers']) {
    let subs = [];
    try { subs = await readdir(resolve(root, dir)); } catch { continue; }
    for (const sub of subs) {
      let html;
      try { html = await readFile(resolve(root, dir, sub, 'index.html'), 'utf8'); } catch { continue; }
      pages++;
      if (dir === 'makers' && !onMapSlugs.has(sub)) { problems.push('page: makers/' + sub + ' is not an on-map maker'); continue; }
      for (const m of html.matchAll(/data-maker="([^"]+)"/g)) {
        if (!onMapSlugs.has(m[1])) problems.push('page: ' + dir + '/' + sub + ' groups items under off-map maker ' + m[1]);
      }
      if (dir !== 'retailers') continue;
      const watch = watchById[sub] || { id: sub, retailer: true };
      // Walk groups in order so each item is checked with its group maker.
      const re = /<details class="sw-maker-group" data-maker="([^"]+)"|<li class="restock-item(?: pen-card[^"]*)?"([^>]*)>([\s\S]*?)<\/li>/g;
      let group = null;
      for (const m of html.matchAll(re)) {
        if (m[1]) { group = m[1]; continue; }
        const li = m[3];
        // Retailer pen cards carry their maker slug directly (single-maker retailer pages have no group).
        const cardMaker = /data-maker-slug="([^"]+)"/.exec(m[2] || '');
        if (cardMaker && cardMaker[1] && !onMapSlugs.has(cardMaker[1])) problems.push('page: retailers/' + sub + ' card has off-map maker ' + cardMaker[1]);
        const t = /title="([^"]*)"/.exec(li);
        const title = decode(t ? t[1] : li.replace(/<[^>]+>/g, ' '));
        // The page shows the checker's maker as the item's group. A group that isn't an on-map maker fails
        // above. Titles that resolve to a known off-map brand fail unless the policy admits them (collaboration).
        const byTitle = policy.resolve({ product: title, name: title }, watch);
        const href = /href="([^"]*)"/.exec(li);
        const urlMaker = href ? makerByUrl.get(decode(href[1])) : null;
        const known = (group && onMapSlugs.has(group)) || (urlMaker && onMapSlugs.has(urlMaker)) || (cardMaker && onMapSlugs.has(cardMaker[1]));
        if (!known || byTitle.status === 'off') {
          problems.push('page: retailers/' + sub + ' item ' + (group ? byTitle.status : 'ungrouped') + ': ' + title);
        }
      }
    }
  }
  return { problems, pages };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { problems, pages } = await checkPublic();
    if (problems.length) {
      console.error('Map-only check FAILED: ' + problems.length + ' off-map or unknown item(s)/event(s) are public:');
      problems.slice(0, 50).forEach((p) => console.error('  ' + p));
      process.exit(1);
    }
    console.log('Map-only check passed: public data and ' + pages + ' generated pages show only Maker Map makers.');
  } catch (e) {
    console.error('Map-only check FAILED: ' + e.message);
    process.exit(1);
  }
}
