#!/usr/bin/env node
// Store completed exact stock windows alongside existing public sold-out events.
// Original detection times remain unchanged because cards use them to pair events.
import { readFile, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { gateRestocks } from './map-only.mjs';

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = resolve(ROOT, 'data/restocks.json');
// Either checker can see a transition slightly before the other.
const TOLERANCE_MS = 3 * 60000;

function keyOf(e) {
  if (!e || !['new', 'restock', 'sold_out'].includes(e.type)) return null;
  const prefix = (e.type === 'sold_out' ? 'soldout' : e.type) + '-' + (e.watch_id || '') + '-';
  const id = String(e.id || '');
  let variant = e.variant_id != null ? String(e.variant_id) : null;
  if (variant == null && id.startsWith(prefix)) {
    const m = /^(.+)-\d{8}T\d{6}$/.exec(id.slice(prefix.length));
    if (m) variant = m[1];
  }
  return variant == null ? null : JSON.stringify([e.watch_id || '', variant]);
}

export function applyExactWindows(events, windows) {
  if (!Array.isArray(events) || !Array.isArray(windows)) return { events, changed: false };
  const byKey = new Map();
  windows.forEach((w, i) => {
    if (!w || w.variant_id == null) return;
    const start = Date.parse(w.in_stock_since), end = Date.parse(w.sold_out_at);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return;
    const key = JSON.stringify([w.watch_id || '', String(w.variant_id)]);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push({ start, end, id: key + '|' + start });
  });
  const output = events.slice();
  if (!byKey.size) return { events: output, changed: false };

  const { pairRestockEvents } = require('../restocks.js');
  const landForSold = new Map();
  const groups = new Map();
  const relevant = events.filter(e => byKey.has(keyOf(e)));
  for (const e of pairRestockEvents(relevant)) {
    if (e.paired_sold_out) landForSold.set(e.paired_sold_out, e);
  }
  events.forEach((e, index) => {
    const key = keyOf(e);
    if (!key || !byKey.has(key) || !Number.isFinite(Date.parse(e.detected_at))) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ e, index, t: Date.parse(e.detected_at) });
  });

  let changed = false;
  for (const [key, list] of groups) {
    list.sort((a, b) => a.t - b.t ||
      ((a.e.type === 'sold_out') === (b.e.type === 'sold_out') ? b.index - a.index : a.e.type === 'sold_out' ? 1 : -1));
    const used = new Set();
    for (const { e } of list) {
      if (e.type === 'sold_out' && e.exact === true && e.exact_window) {
        used.add(key + '|' + Date.parse(e.exact_window.in_stock_since));
      }
    }
    list.forEach((item, idx) => {
      const s = item.e;
      if (s.type !== 'sold_out' || (s.exact === true && s.exact_window)) return;
      let previousSold = -Infinity;
      for (let j = idx - 1; j >= 0; j--) {
        if (list[j].e.type === 'sold_out') { previousSold = list[j].t; break; }
      }
      const land = landForSold.get(s);
      const observed = land ? Date.parse(land.detected_at) : NaN;
      const since = Date.parse(s.in_stock_since || s.listed_at || '');
      const next = list[idx + 1];
      const candidates = byKey.get(key).filter(w => {
        if (used.has(w.id)) return false;
        if (w.end > item.t + TOLERANCE_MS) return false;
        if (w.end <= previousSold - TOLERANCE_MS) return false;
        if (next && w.end > next.t + TOLERANCE_MS) return false;
        if (land) {
          return w.start <= observed + TOLERANCE_MS && w.end >= observed - TOLERANCE_MS;
        }
        if (Number.isFinite(since) && !s.fast) {
          // The slow checker may know the start through its saved state after the restock event expired.
          return w.end >= since - TOLERANCE_MS && w.start <= since + 24 * 3600000;
        }
        if (s.fast && Number.isFinite(since)) {
          return w.start >= since - TOLERANCE_MS;
        }
        return true;
      });
      if (!candidates.length) return;
      candidates.sort((a, b) => {
        if (land) {
          const distance = w => observed < w.start ? w.start - observed : observed > w.end ? observed - w.end : 0;
          const diff = distance(a) - distance(b);
          if (diff) return diff;
          return Math.abs(a.start - observed) - Math.abs(b.start - observed);
        }
        return Math.abs(item.t - a.end) - Math.abs(item.t - b.end);
      });
      const w = candidates[0];
      used.add(w.id);
      output[item.index] = {
        ...s,
        exact: true,
        exact_window: {
          in_stock_since: new Date(w.start).toISOString(),
          sold_out_at: new Date(w.end).toISOString()
        }
      };
      changed = true;
    });
  }
  return { events: output, changed };
}

export async function syncExactTimes({ env = process.env, fetchImpl = fetch, file = FILE, gate = gateRestocks } = {}) {
  const base = String(env.PUSH_NOTIFY_URL || '').trim().replace(/\/+$/, '').replace(/\/notify$/, '');
  const secret = env.PUSH_NOTIFY_SECRET || '';
  if (!base || !secret) return false;
  try {
    const url = new URL(base + '/fast/windows');
    if (url.protocol !== 'https:') throw new Error('HTTPS required');
    const response = await fetchImpl(url.href, {
      headers: { Authorization: 'Bearer ' + secret },
      redirect: 'error',
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const body = await response.json();
    const data = JSON.parse(await readFile(file, 'utf8'));
    const result = applyExactWindows(data.restocks, body.windows);
    if (!result.changed) return false;
    const gated = await gate({ ...data, restocks: result.events });
    await writeFile(file, JSON.stringify(gated, null, 2) + '\n', 'utf8');
    return true;
  } catch (e) {
    console.error('Exact stock times unavailable; keeping existing times: ' + (e && e.message));
    return false;
  }
}

function isDirectRun() {
  try {
    return !!process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}
if (isDirectRun()) await syncExactTimes();
