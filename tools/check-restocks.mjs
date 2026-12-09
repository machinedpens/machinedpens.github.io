#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..');
const DATA_DIR = resolve(REPO_ROOT, 'data');
const RESTOCKS_FILE = resolve(DATA_DIR, 'restocks.json');
const STATE_FILE = resolve(DATA_DIR, 'restock-state.json');

const DRY_RUN = process.argv.includes('--dry');
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const FETCH_TIMEOUT = 20000;

function todayISO() {
  return new Date().toISOString().split('T')[0];
}

function compactDateISO(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, '').split('.')[0];
}

async function readJSON(file, fallback) {
  try {
    const content = await readFile(file, 'utf8');
    return JSON.parse(content);
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
}

async function writeJSON(file, data) {
  if (DRY_RUN) return;
  await writeFile(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function extractPrice(variants) {
  let minPrice = null;
  for (const v of variants) {
    let priceMoney = v.priceMoney;
    if (v.onSale && v.salePriceMoney && Number(v.salePriceMoney.value) > 0) {
      priceMoney = v.salePriceMoney;
    }
    const value = Number(priceMoney?.value);
    if (value > 0) {
      if (minPrice === null || value < minPrice) {
        minPrice = value;
      }
    }
  }
  if (minPrice === null) return null;
  // Find the variant that had this min price to get currency
  for (const v of variants) {
    let priceMoney = v.priceMoney;
    if (v.onSale && v.salePriceMoney && Number(v.salePriceMoney.value) > 0) {
      priceMoney = v.salePriceMoney;
    }
    if (Number(priceMoney?.value) === minPrice) {
      return { amount: minPrice, currency: priceMoney.currency };
    }
  }
  return { amount: minPrice, currency: 'USD' };
}

async function fetchWithTimeout(url, options = {}) {
  const controller = AbortSignal.timeout(FETCH_TIMEOUT);
  const response = await fetch(url, {
    ...options,
    signal: controller,
    headers: {
      'User-Agent': USER_AGENT,
      'Accept': 'application/json',
      ...options.headers
    }
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`);
  }
  return response.json();
}

async function main() {
  const [restocksData, stateData] = await Promise.all([
    readJSON(RESTOCKS_FILE, { updated: todayISO(), watch: [], restocks: [] }),
    readJSON(STATE_FILE, { watches: {} })
  ]);

  const watches = restocksData.watch || [];
  const state = stateData.watches || {};
  const existingRestocks = restocksData.restocks || [];

  const errors = [];
  const baselined = [];
  const newRestocks = [];
  const inStockNow = {};
  let totalChecked = 0;

  for (const watch of watches) {
    const watchId = watch.id;
    const method = watch.check?.method;
    if (method !== 'squarespace-collection-json' && method !== 'shopify-product-js') {
      continue;
    }
    totalChecked++;

    let json;
    try {
      json = await fetchWithTimeout(watch.check.url);
    } catch (e) {
      errors.push({ watch: watchId, message: e.message });
      continue;
    }

    const items = method === 'shopify-product-js' ? json?.variants : json?.items;
    if (!Array.isArray(items) || items.length === 0) {
      errors.push({ watch: watchId, message: 'Empty or invalid items array' });
      continue;
    }

    const savedWatch = state[watchId];
    const isBaseline = !savedWatch;
    const now = new Date();
    const checkedAt = now.toISOString();
    const detectedAt = checkedAt;
    const detectedAtCompact = compactDateISO(now);

    const products = {};
    let inStockCount = 0;

    if (method === 'shopify-product-js') {
      // Shopify product .js: each variant is an item; prices are in cents.
      const base = watch.check.product_base || new URL(watch.check.url).origin;
      for (const v of items) {
        const productId = String(v.id);
        const title = v.public_title || v.title;
        const name = title && title !== 'Default Title' ? `${json.title} - ${title}` : json.title;
        const url = `${base}${json.url || ''}?variant=${productId}`;
        const available = v.available === true;
        const cents = Number(v.price);
        const price = cents > 0 ? { amount: cents / 100, currency: 'USD' } : null;
        products[productId] = { name, url, available, price };
        if (available) inStockCount++;
      }
    } else {
      for (const item of items) {
        if (item.workflowState !== undefined && item.workflowState !== 1) {
          continue;
        }
        const productId = String(item.id);
        const name = item.title;
        const url = watch.check.product_base + item.fullUrl;
        const variants = item.structuredContent?.variants || [];
        const available = variants.some(v => v.unlimited === true || Number(v.qtyInStock) > 0);
        const price = extractPrice(variants);

        products[productId] = { name, url, available, price };
        if (available) inStockCount++;
      }
    }

    inStockNow[watchId] = inStockCount;

    if (isBaseline) {
      state[watchId] = {
        baselined_at: checkedAt,
        checked_at: checkedAt,
        products
      };
      baselined.push(watchId);
      continue;
    }

    // Compare with saved state
    const savedProducts = savedWatch.products || {};
    const updatedProducts = { ...savedProducts };

    // Mark vanished products as unavailable
    for (const [pid, savedProduct] of Object.entries(savedProducts)) {
      if (!(pid in products)) {
        updatedProducts[pid] = { ...savedProduct, available: false };
      }
    }

    // Check for restocks and update products
    for (const [pid, product] of Object.entries(products)) {
      const savedProduct = savedProducts[pid];
      const wasAvailable = savedProduct?.available === true;
      const isAvailable = product.available === true;

      if (!wasAvailable && isAvailable) {
        // Restock event
        const eventId = `restock-${watchId}-${pid}-${detectedAtCompact}`;
        const event = {
          id: eventId,
          maker_slug: watch.maker_slug,
          watch_id: watchId,
          product_name: product.name,
          product_url: product.url,
          detected_at: detectedAt,
          price: product.price,
          source_url: watch.url
        };

        newRestocks.unshift(event); // newest first
      }
      updatedProducts[pid] = product;
    }

    const changed = JSON.stringify(updatedProducts) !== JSON.stringify(savedProducts);
    state[watchId] = {
      baselined_at: savedWatch.baselined_at,
      checked_at: changed ? checkedAt : savedWatch.checked_at,
      products: updatedProducts
    };
  }

  // Write state file unless nothing changed (keeps scheduled runs from committing every time)
  const stateOut = JSON.stringify({ watches: state }, null, 2) + '\n';
  const statePrev = await readFile(STATE_FILE, 'utf8').catch(() => null);
  if (stateOut !== statePrev) {
    await writeJSON(STATE_FILE, { watches: state });
  }

  // Write restocks.json only if new events
  if (newRestocks.length > 0) {
    const allRestocks = [...newRestocks, ...existingRestocks];
    await writeJSON(RESTOCKS_FILE, {
      updated: todayISO(),
      watch: restocksData.watch,
      restocks: allRestocks
    });
  }

  // Prepare output
  const output = {
    checked: totalChecked,
    baselined,
    new_restocks: newRestocks.map(e => ({
      maker_slug: e.maker_slug,
      product_name: e.product_name,
      product_url: e.product_url
    })),
    in_stock_now: inStockNow,
    errors
  };

  console.log(JSON.stringify(output));
  process.exit(0);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
