#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gateRestocks } from './map-only.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const RESTOCKS_FILE = resolve(ROOT, 'data/restocks.json');
const DROPS_FILE = resolve(ROOT, 'data/drops.json');
const MAKERS_FILE = resolve(ROOT, 'makers.json');
const STATE_FILE = resolve(ROOT, 'data/discord-state.json');

const WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL || '';
const DRY_RUN = process.argv.includes('--dry');

function loadJson(path) {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8'));
}

function saveJson(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function formatPrice(price) {
  if (!price || typeof price.amount !== 'number') return '';
  const { amount, currency = 'USD' } = price;
  if (currency !== 'USD') {
    try {
      return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: amount % 1 ? 2 : 0 }).format(amount);
    } catch (e) {
      return amount + ' ' + currency;
    }
  }
  const formatted = amount % 1 === 0 ? '$' + amount : '$' + amount.toFixed(2);
  return formatted;
}

function getMakerName(makers, slug) {
  const maker = makers.find(m => m.slug === slug);
  return maker?.name || slug;
}

function makerPageLink(slug) {
  const makerDir = resolve(ROOT, 'makers', slug);
  if (existsSync(makerDir)) {
    return ` | Maker Map: https://machinedpens.github.io/makers/${slug}/`;
  }
  return '';
}

function formatLocalTime(isoString, timeZone) {
  const date = new Date(isoString);
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short'
  }).format(date);
}

function minutesUntil(isoString) {
  const now = Date.now();
  const target = new Date(isoString).getTime();
  const diff = target - now;
  if (diff <= 0) return 0;
  return Math.ceil(diff / 60000);
}

async function postToDiscord(content) {
  const res = await fetch(WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content })
  });
  return { ok: res.ok, status: res.status };
}

async function main() {
  // If no webhook and not dry run, exit silently
  if (!WEBHOOK_URL && !DRY_RUN) {
    process.exit(0);
  }

  let restocksData = loadJson(RESTOCKS_FILE) || { restocks: [] };
  // Alerts use the same map-only publish gate as the public data. If the gate fails, send nothing.
  try {
    restocksData = await gateRestocks(restocksData);
  } catch (e) {
    console.error('Map-only gate failed, no alerts sent: ' + (e && e.message));
    return;
  }
  const dropsData = loadJson(DROPS_FILE) || { drops: [] };
  const makersData = loadJson(MAKERS_FILE) || [];
  const makers = Array.isArray(makersData) ? makersData : (makersData.makers || []);

  let state = { announced_restocks: [], announced_drops: [] };
  const stateExists = existsSync(STATE_FILE);
  if (stateExists) {
    state = loadJson(STATE_FILE) || state;
  }

  const announcedRestocks = new Set(state.announced_restocks || []);
  const announcedDrops = new Set(state.announced_drops || []);

  const messages = [];

  // First run: mark all existing restocks as announced without posting
  if (!stateExists) {
    for (const r of restocksData.restocks || []) {
      if (r.type === 'sold_out') continue;
      announcedRestocks.add(r.id);
    }
  }

  // Process restocks
  for (const r of restocksData.restocks || []) {
    if (r.type === 'sold_out') continue;
    if (announcedRestocks.has(r.id)) continue;

    const makerName = getMakerName(makers, r.maker_slug);
    const priceStr = formatPrice(r.price);
    const pricePart = priceStr ? ` (${priceStr})` : '';
    const url = r.product_url || r.source_url || '';
    const makerLink = makerPageLink(r.maker_slug);
    const pre = r.preorder === true || /\bpre[\s-]?orders?\b/i.test(String(r.product_name || ''));
    const label = r.type === 'new' ? (pre ? '🆕 New preorder' : '🆕 New') : (pre ? '🔔 Back on preorder' : '🔔 Back in stock');
    const msg = `${label}: ${makerName} – ${String(r.product_name || '').replace(/^undefined\s+-\s+/i, '') || r.product_name}${pricePart} ${url}${makerLink}`;
    messages.push({ type: 'restock', id: r.id, content: msg });
  }

  // Process upcoming drops within 75 minutes
  const now = Date.now();
  const windowMs = 75 * 60 * 1000;

  for (const d of dropsData.drops || []) {
    if (d.lifecycle !== 'upcoming') continue;
    if (!d.starts_at) continue;

    const startTime = new Date(d.starts_at).getTime();
    if (startTime <= now) continue;
    if (startTime - now > windowMs) continue;
    if (announcedDrops.has(d.id)) continue;

    const makerName = getMakerName(makers, d.maker_slug);
    const mins = minutesUntil(d.starts_at);
    const localTime = formatLocalTime(d.starts_at, d.timezone || 'UTC');
    const url = d.official_url || d.source_url || '';
    const makerLink = makerPageLink(d.maker_slug);
    const msg = `⏰ Drop in ~${mins} min: ${makerName} – ${d.product_name} at ${localTime} ${url}${makerLink}`;
    messages.push({ type: 'drop', id: d.id, content: msg });
  }

  if (DRY_RUN) {
    if (messages.length === 0) {
      console.log('Nothing to post.');
    } else {
      for (const m of messages) {
        console.log(m.content);
      }
    }
    if (!WEBHOOK_URL) {
      console.log('Discord webhook not set; inactive.');
    }
    return;
  }

  // Post messages
  let stateChanged = false;
  for (const m of messages) {
    try {
      const result = await postToDiscord(m.content);
      if (result.ok) {
        if (m.type === 'restock') announcedRestocks.add(m.id);
        else announcedDrops.add(m.id);
        stateChanged = true;
      } else {
        console.error(`Failed to post ${m.type} ${m.id}: HTTP ${result.status}`);
      }
    } catch (err) {
      console.error(`Error posting ${m.type} ${m.id}:`, err.message);
    }
  }

  // Write state if changed or first run
  if (stateChanged || !stateExists) {
    const newState = {
      announced_restocks: Array.from(announcedRestocks).sort(),
      announced_drops: Array.from(announcedDrops).sort()
    };
    saveJson(STATE_FILE, newState);
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
