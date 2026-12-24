// The single publish gate for "only makers on the Maker Map are public".
// Every script that writes public data/restocks.json, and the page builder, goes through gateRestocks().
// Policy comes from maker-filter.js with makers.json as the only list of allowed makers.
// Fails closed: if makers.json is missing, corrupt or empty, or the policy can't be loaded, it throws
// MapOnlyError and the caller must not write public data (the last good public file stays as it is).
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export class MapOnlyError extends Error {}

export async function loadPolicy(root = ROOT) {
  let MF;
  try { MF = require(resolve(root, 'maker-filter.js')); } catch (e) { throw new MapOnlyError('maker-filter.js could not be loaded: ' + e.message); }
  let makers;
  try { makers = JSON.parse(await readFile(resolve(root, 'makers.json'), 'utf8')); }
  catch (e) { throw new MapOnlyError('makers.json could not be read: ' + e.message); }
  if (!makers || !Array.isArray(makers.makers) || makers.makers.length === 0) throw new MapOnlyError('makers.json has no makers');
  let aliases = null;
  try { aliases = JSON.parse(await readFile(resolve(root, 'data', 'retailer-brand-aliases.json'), 'utf8')); }
  catch { aliases = null; } // aliases only map spellings; without them unresolved brands are hidden
  const policy = MF.create(makers, aliases);
  if (!policy.ready) throw new MapOnlyError('maker policy is not ready');
  return policy;
}

// Hidden brands (off-map or unknown), for the workflow log only.
export function hiddenBrands(data, policy) {
  const watchById = {};
  (data.watch || []).forEach((w) => { watchById[w.id] = w; });
  const out = { off: {}, unknown: {} };
  const note = (x, w) => {
    const r = policy.resolve(x, w);
    if (r.status === 'on') return;
    const label = policy.hiddenLabel(x) || '(unnamed)';
    out[r.status][label] = (out[r.status][label] || 0) + 1;
  };
  for (const [id, snap] of Object.entries(data.stock_now || {})) {
    const w = watchById[id] || snap;
    if (w && w.maker_slug) continue;
    for (const it of (snap && snap.items) || []) note(it, w);
  }
  for (const e of data.restocks || []) {
    const w = watchById[e.watch_id];
    if ((e.maker_slug) || (w && w.maker_slug)) continue;
    note(e, w);
  }
  return out;
}

// Returns a filtered copy of restocks data. Throws MapOnlyError instead of returning unfiltered data.
export async function gateRestocks(data, opts = {}) {
  let policy;
  try { policy = opts.policy || await loadPolicy(opts.root || ROOT); }
  catch (e) { throw e instanceof MapOnlyError ? e : new MapOnlyError(e.message); }
  let gated;
  try { gated = policy.filterData(data); }
  catch (e) { throw new MapOnlyError('filtering failed: ' + e.message); }
  if (opts.log) {
    const h = hiddenBrands(data || {}, policy);
    const fmt = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + ' (' + v + ')').join(', ') || 'none';
    opts.log('Map-only gate: hidden off-map brands: ' + fmt(h.off));
    opts.log('Map-only gate: hidden unknown brands (check for a misspelled on-map maker): ' + fmt(h.unknown));
  }
  return gated;
}
