#!/usr/bin/env node
import { readFile, writeFile, rm } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { loadAliases, resolveMaker } from './brand-match.mjs';
import { gateRestocks, MapOnlyError, loadPolicy } from './map-only.mjs';
import { keepRetailerListing } from './retailer-pen-filter.mjs';
import { extractShopifyImage, extractSquarespaceImage, extractBigCommerceImage, extractDltImage, extractAckImage, extractMivaCategoryImages, buildPublicStockImages } from './stock-images.mjs';
import { carryOverQty, runHtmlQtyPass } from './qty-extractors.mjs';
import { runCartPass, appendQtyHistory, HEARTBEAT_MS } from './cart-qty.mjs';
import { loadSigner, signRequest } from '../push-worker/src/wba.mjs';
import { updateSoldFastHistory } from './sold-fast-history.mjs';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile as readFileFs, rm as rmFs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Gift cards are never pens: one shared rule for every watch (maker-filter.js), also applied by the publish gate.
const { isGiftCard } = createRequire(import.meta.url)('../maker-filter.js');

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..');
const DATA_DIR = resolve(REPO_ROOT, 'data');
const RESTOCKS_FILE = resolve(DATA_DIR, 'restocks.json');
const STOCK_IMAGES_FILE = resolve(DATA_DIR, 'stock-images.json');
const STATE_FILE = resolve(DATA_DIR, 'restock-state.json');
const HISTORY_FILE = resolve(DATA_DIR, 'qty-history.json');
const ALIASES_FILE = resolve(DATA_DIR, 'retailer-brand-aliases.json');
const SOLD_FAST_HISTORY_FILE = resolve(DATA_DIR, 'sold-fast-history.json');

const DRY_RUN = process.argv.includes('--dry');
let retailerPenPolicy = null;

// Item-level preorder: reliable title wording ("PREORDER - ...", "Pre-order", "Pre Order").
export function titleIsPreorder(name) {
  return /\bpre[\s-]?orders?\b/i.test(String(name || ''));
}

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const FETCH_TIMEOUT = 20000;
const RETENTION_DAYS = 14;
const BC_USER_AGENT = 'Mozilla/5.0 (compatible; MachinedPensStockWatch/1.0)';

// Web Bot Auth (RFC 9421): sign requests to hosts whose agents.md ask for it.
// Signed requests carry an honest User-Agent; signing identifies the bot and
// never works around a block. Any failure to sign falls back to the unsigned
// request with the existing User-Agent.
const WBA_HOSTS = ['www.autmog.com', 'autmog.com', 'www.urbanedc.com', 'urbanedc.com'];
const WBA_USER_AGENT = 'MachinedPensStockWatch/1.0 (+https://machinedpens.github.io/stock-watch/; stock-availability notifier)';
let wbaSignerPromise = null;

function makerFields(aliases, product, stats, watch) {
  let result = resolveMaker(aliases, product.brand, product.name);
  // brand_source "tag:<prefix>": when the tag brand is unknown or reviewed-null, try the title prefix too.
  if (!result.maker && String(watch?.brand_source || '').startsWith('tag:')) {
    const byTitle = resolveMaker(aliases, '', product.name);
    if (byTitle.maker) result = { maker: byTitle.maker, brand: result.brand, reviewed: true };
  }
  if (result.maker) {
    if (stats) {
      stats.total++;
      stats.matched++;
      if (!result.reviewed && result.brand) {
        stats.unreviewed.set(result.brand, (stats.unreviewed.get(result.brand) || 0) + 1);
      }
    }
    return { maker: result.maker };
  }
  if (stats) {
    stats.total++;
    if (!result.reviewed && result.brand) {
      stats.unreviewed.set(result.brand, (stats.unreviewed.get(result.brand) || 0) + 1);
    }
  }
  return { maker: null, ...(result.brand ? { brand: result.brand } : {}) };
}

function retailerBrand(watch, vendor, tags) {
  // watch.brand_source: absent = Shopify vendor; "title" = ignore vendor (title-prefix match);
  // "tag:<prefix>" = first tag starting with <prefix>, prefix stripped ('' when untagged -> title-prefix match).
  const src = String(watch.brand_source || '');
  if (src === 'title') return '';
  if (src.startsWith('tag:')) {
    const prefix = src.slice(4);
    const list = Array.isArray(tags) ? tags : String(tags || '').split(',');
    const tag = list.map(t => String(t).trim()).find(t => t.startsWith(prefix));
    return tag ? tag.slice(prefix.length).trim() : '';
  }
  return String(vendor || '').trim();
}

export function collapseVariantRecords(products) {
  // products: object keyed by variant id -> record { name, url, available, price, product, product_url, listed_at, brand? , _pid? }
  // Groups records by record._pid (the Shopify product id). Returns a new object keyed by 'p:' + product id with one record per product:
  // name = product title, product = product title, url/product_url from the first record, available = true if any variant is available,
  // price = lowest price among available variants (or among all variants if none is available; null if no prices),
  // listed_at from the first record, variants_in_stock = number of available variants, variants_total = number of variants,
  // brand copied from the first record when present. The temporary _pid field is not kept in the output.
  const groups = new Map();
  for (const rec of Object.values(products || {})) {
    const pid = String(rec._pid ?? rec.product_url ?? rec.product);
    if (!groups.has(pid)) groups.set(pid, []);
    groups.get(pid).push(rec);
  }
  const out = {};
  for (const [pid, recs] of groups) {
    const first = recs[0];
    const avail = recs.filter(r => r.available === true);
    const pool = (avail.length ? avail : recs).map(r => r.price).filter(p => p && typeof p.amount === 'number' && p.amount > 0);
    let price = null;
    for (const p of pool) if (!price || p.amount < price.amount) price = p;
    const title = first.product || first.name;
    const rec = { name: title, url: first.url, available: avail.length > 0, price, product: title, product_url: first.product_url || first.url, listed_at: first.listed_at ?? null, variants_in_stock: avail.length, variants_total: recs.length };
    const qtyRecs = avail.filter(r => typeof r.qty === 'number' && Number.isFinite(r.qty));
    if (qtyRecs.length > 0) {
      rec.qty = qtyRecs.reduce((sum, r) => sum + r.qty, 0);
      rec.qty_variants = qtyRecs.length;
    }
    if (first.brand) rec.brand = first.brand;
    out['p:' + pid] = rec;
  }
  return out;
}

export function needsCollapseRebaseline(watch, savedWatch) {
  // A watch switched to collapse_variants whose saved state still uses per-variant keys (not 'p:' keys)
  // must be re-baselined silently, like a new watch, so the key change fires no restock/sold-out events.
  if (!watch || watch.collapse_variants !== true) return false;
  if (!savedWatch || !savedWatch.products) return false;
  return Object.keys(savedWatch.products).some(k => !String(k).startsWith('p:'));
}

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

function soldOutDuration(savedProduct, detectedAt) {
  if (!savedProduct || !savedProduct.in_stock_since) return null;
  const since = Date.parse(savedProduct.in_stock_since);
  const at = Date.parse(detectedAt);
  if (isNaN(since) || isNaN(at) || at - since < 0) return null;
  return { in_stock_since: savedProduct.in_stock_since, sold_out_in_ms: at - since };
}

// Headers for one request: the caller's headers unchanged, or signed with an
// honest bot User-Agent when the host asks for Web Bot Auth and a key is set.
async function wbaHeaders(url, options, baseHeaders) {
  const secret = process.env.WEB_BOT_AUTH_PRIVATE_KEY;
  if (!secret) return baseHeaders;
  let host;
  try {
    host = new URL(url).host;
  } catch {
    return baseHeaders;
  }
  if (!WBA_HOSTS.includes(host)) return baseHeaders;
  try {
    if (!wbaSignerPromise) wbaSignerPromise = loadSigner(secret).catch(() => null);
    const signer = await wbaSignerPromise;
    if (!signer) return baseHeaders;
    const signed = await signRequest(signer, { method: options?.method || 'GET', url });
    return { ...baseHeaders, ...signed, 'User-Agent': WBA_USER_AGENT };
  } catch {
    return baseHeaders;
  }
}

async function fetchWithTimeout(url, options = {}) {
  const headers = await wbaHeaders(url, options, {
    'User-Agent': USER_AGENT,
    'Accept': 'application/json',
    ...options.headers
  });
  const controller = AbortSignal.timeout(FETCH_TIMEOUT);
  const response = await fetch(url, {
    ...options,
    signal: controller,
    headers
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`);
  }
  return response.json();
}

async function fetchTextWithTimeout(url, options = {}) {
  const headers = await wbaHeaders(url, options, {
    'User-Agent': BC_USER_AGENT,
    'Accept': 'text/html,application/xhtml+xml',
    ...options.headers
  });
  const controller = AbortSignal.timeout(FETCH_TIMEOUT);
  const response = await fetch(url, {
    ...options,
    signal: controller,
    headers
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`);
  }
  return response.text();
}

function decodeEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x3D;/g, '=')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(dec))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// A feed that contains only a small fraction of the variants we already track
// is a bad read (another Shopify market, or a page that ended pagination early),
// not a sell-out. Variants stay in the feed when they sell; they disappear only
// when the response is a different or truncated catalog.
// Small shops are left alone: a 14-variant shop can genuinely empty out.
// Below a quarter of a catalog of at least 15 variants, with more than half
// of the saved ids missing, is the bad-read shape.
export function implausibleCatalogShrink(savedProducts, fetchedIds) {
  const savedIds = Object.keys(savedProducts || {});
  const fetched = fetchedIds instanceof Set ? fetchedIds : new Set(Object.keys(fetchedIds || {}));
  const savedCount = savedIds.length;
  if (savedCount < 15) return false;
  if (fetched.size * 4 >= savedCount) return false;
  let missing = 0;
  for (const id of savedIds) if (!fetched.has(id)) missing++;
  return missing / savedCount > 0.5;
}

// 'skip' keeps the saved catalog and remembers the miss. 'accept' is a second
// miss in a row, so the smaller catalog is applied instead of sticking forever.
// null means this poll is a normal catalog.
export function catalogShrinkAction(savedProducts, fetchedIds, alreadySuspect) {
  if (!implausibleCatalogShrink(savedProducts, fetchedIds)) return null;
  return alreadySuspect ? 'accept' : 'skip';
}

// Returns true when includeTypes is not a non-empty array, when productType
// is null/undefined, or when productType exactly matches (case-insensitive,
// trimmed) one of the includeTypes entries.
export function passesIncludeTypes(includeTypes, productType) {
  if (!Array.isArray(includeTypes) || includeTypes.length === 0) return true;
  if (productType === null || productType === undefined) return true;
  const needle = String(productType).toLowerCase().trim();
  return includeTypes.some((t) => String(t).toLowerCase().trim() === needle);
}

// BigCommerce "edc" card style (EDC Lifestyle): no data-entity-id/data-name/data-product-brand on <article>.
// id = data-product-id, name = h4.card-title a text, price = data-product-price-without-tax text,
// availability = card button text ("Add to Cart" etc. = in stock, "Out of stock" etc. = out).
// Supports watch.check.urls (array) or watch.check.url; dedupes by product id; any URL error fails the whole watch.
// Pauses 750 ms between HTML requests.
export async function fetchEdcStyleItems(watch) {
  const urls = Array.isArray(watch.check.urls) && watch.check.urls.length ? watch.check.urls : [watch.check.url];
  const limit = Number(watch.check.limit || 100);
  const items = [];
  const seen = new Set();
  let requests = 0;
  for (const rawUrl of urls) {
    const baseUrl = new URL(rawUrl);
    for (let page = 1; page <= 15; page++) {
      const pageUrl = new URL(baseUrl);
      pageUrl.searchParams.set('limit', String(limit));
      if (page > 1) pageUrl.searchParams.set('page', String(page));
      if (requests > 0) await sleep(750);
      requests++;
      const html = await fetchTextWithTimeout(pageUrl.toString());
      // card_layout "h3": American Edge / Tactical Elements cards. Tactical Elements writes
      // <li class="product "> (trailing space) and uses an h4 title; American Edge uses h3.
      const h3Layout = watch.check?.card_layout === 'h3';
      const cards = html.match(h3Layout ? /<li class="product[^"]*"[\s\S]*?<\/li>/g : /<li class="product"[\s\S]*?<\/li>/g) || [];
      const openingTagCount = (html.match(h3Layout ? /<li class="product[^"]*"/g : /<li class="product"/g) || []).length;
      if (cards.length !== openingTagCount) throw new Error('Card count mismatch on ' + pageUrl);
      if (cards.length === 0) {
        if (/data-product-id="/.test(html)) throw new Error('Product markup but 0 cards parsed on ' + pageUrl);
        break;
      }
      let newIds = 0;
      for (const card of cards) {
        const idMatch = card.match(/data-product-id="(\d+)"/);
        if (!idMatch) throw new Error('Card without data-product-id on ' + pageUrl);
        const id = idMatch[1];
        if (seen.has(id)) continue;
        seen.add(id);
        newIds++;
        const titleMatch = card.match(h3Layout ? /<h[34][^>]*class="[^"]*card-title[^"]*"[^>]*>\s*<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/i : /<h4[^>]*class="[^"]*card-title[^"]*"[^>]*>\s*<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/i);
        if (!titleMatch) throw new Error('Card without title link ' + id);
        const name = decodeEntities(titleMatch[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
        let url;
        try {
          const resolved = new URL(decodeEntities(titleMatch[1]), baseUrl);
          resolved.search = '';
          resolved.hash = '';
          url = resolved.toString();
        } catch {
          throw new Error('Bad product URL for card ' + id);
        }
        const priceMatch = card.match(/data-product-price-without-tax[^>]*>([^<]*)</i);
        const priceValue = priceMatch ? parseFloat(priceMatch[1].replace(/[^0-9.]/g, '')) : NaN;
        const price = priceValue > 0 ? { amount: priceValue, currency: 'USD' } : null;
        // h3 layout: quick view can be a <button> (American Edge) and compare is a <div> (Tactical Elements),
        // so stop each button at its own closing tag instead of the next </a>.
        const buttonRe = h3Layout ? /class="[^"]*card-figcaption-button[^"]*"[^>]*>([\s\S]*?)<\/(?:a|button|div)>/gi : /class="[^"]*card-figcaption-button[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
        const buttons = [...card.matchAll(buttonRe)]
          .map(m => decodeEntities(m[1].replace(/<[^>]+>/g, '').trim()))
          .filter(t => t && !/quick view/i.test(t));
        const buttonText = buttons.join(' ');
        let available;
        if (/add to cart|choose options|pre-?order/i.test(buttonText)) available = true;
        else if (/out of stock|sold out|unavailable|notify/i.test(buttonText)) available = false;
        else if (h3Layout && !buttonText) {
          // Tactical Elements sold-out cards show "Out of stock" text and no cart button.
          const cardText = card.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, ' ');
          if (/out of stock|sold out/i.test(cardText)) available = false;
          else throw new Error('Unrecognized card button "' + buttonText + '" for card ' + id);
        }
        else throw new Error('Unrecognized card button "' + buttonText + '" for card ' + id);
        const brandMatch = h3Layout ? card.match(/data-test-info-type="brandName"[^>]*>([^<]*)</) : null;
        const brand = brandMatch ? decodeEntities(brandMatch[1]).trim() : '';
        const image = extractBigCommerceImage(card, baseUrl);
        items.push({ id, name, url, category: '', price, available, brand, image });
      }
      if (newIds === 0 || cards.length < limit) break;
      if (page === 15) throw new Error('Pagination exceeded 15 pages on ' + rawUrl);
    }
  }
  return items;
}

// DLT Pens JSON feed: returns array of products with id, name, url, price, sale_price, in_stock, brand.
// Staleness guard: generated_at must be within 36 hours.
async function fetchDltPensItems(watch) {
  const json = await fetchWithTimeout(watch.check.url);
  if (!Array.isArray(json?.products)) throw new Error('Invalid DLT pens feed');
  if (json.generated_at) {
    const genTime = Date.parse(json.generated_at);
    const now = Date.now();
    if (!isNaN(genTime) && now - genTime > 36 * 3600 * 1000) {
      throw new Error('DLT pens feed is stale (generated_at ' + json.generated_at + ')');
    }
  }
  const items = [];
  const seen = new Set();
  const baseUrl = watch.check.product_base || 'https://www.dlttrading.com';
  for (const p of json.products) {
    const id = String(p.id);
    const name = String(p.name || '').trim();
    if (!id || !name) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    let url;
    try {
      const resolved = new URL(p.url, baseUrl);
      resolved.search = '';
      resolved.hash = '';
      url = resolved.toString();
    } catch {
      throw new Error('Bad product URL for product ' + id);
    }
    const priceVal = Number(p.price);
    const saleVal = Number(p.sale_price);
    const amount = saleVal > 0 && saleVal < priceVal ? saleVal : priceVal;
    const price = amount > 0 ? { amount, currency: 'USD' } : null;
    const available = p.in_stock === true;
    const brand = String(p.brand || '').trim();
    const image = extractDltImage(p);
    items.push({ id, name, url, category: '', price, available, brand, image });
  }
  return items;
}

// EKnives BigCommerce category markup (card style with data-test="card-<id>").
// Same pagination/dedupe structure as fetchEdcStyleItems.
async function fetchEknivesStyleItems(watch) {
  const urls = Array.isArray(watch.check.urls) && watch.check.urls.length ? watch.check.urls : [watch.check.url];
  const limit = Number(watch.check.limit || 100);
  const items = [];
  const seen = new Set();
  let requests = 0;
  for (const rawUrl of urls) {
    const baseUrl = new URL(rawUrl);
    for (let page = 1; page <= 15; page++) {
      const pageUrl = new URL(baseUrl);
      pageUrl.searchParams.set('limit', String(limit));
      if (page > 1) pageUrl.searchParams.set('page', String(page));
      if (requests > 0) await sleep(750);
      requests++;
      const html = await fetchTextWithTimeout(pageUrl.toString());
      const cards = html.match(/<li class="product"[\s\S]*?<\/li>/g) || [];
      const openingTagCount = (html.match(/<li class="product"/g) || []).length;
      if (cards.length !== openingTagCount) throw new Error('Card count mismatch on ' + pageUrl);
      if (cards.length === 0) {
        if (/data-test="card-/.test(html)) throw new Error('Product markup but 0 cards parsed on ' + pageUrl);
        break;
      }
      let newIds = 0;
      for (const card of cards) {
        const idMatch = card.match(/data-test="card-(\d+)"/);
        if (!idMatch) throw new Error('Card without data-test id on ' + pageUrl);
        const id = idMatch[1];
        if (seen.has(id)) continue;
        seen.add(id);
        newIds++;
        const titleMatch = card.match(/<h3[^>]*class="[^"]*card-title[^"]*"[^>]*>\s*<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/i);
        if (!titleMatch) throw new Error('Card without title link ' + id);
        const name = decodeEntities(titleMatch[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
        let url;
        try {
          const resolved = new URL(decodeEntities(titleMatch[1]), baseUrl);
          resolved.search = '';
          resolved.hash = '';
          url = resolved.toString();
        } catch {
          throw new Error('Bad product URL for card ' + id);
        }
        const brandMatch = card.match(/data-test-info-type="brandName"[^>]*>([^<]*)</);
        const brand = brandMatch ? decodeEntities(brandMatch[1]).trim() : '';
        const priceMatch = card.match(/data-product-price-without-tax[^>]*>([^<]*)</i);
        // Sold-out cards drop the price element but keep the price in the title link's aria-label ("..., $430.00").
        const ariaPrice = priceMatch ? null : card.match(/aria-label="[^"]*,\s*\$([0-9][0-9,]*(?:\.[0-9]+)?)/i);
        const priceValue = priceMatch ? parseFloat(priceMatch[1].replace(/[^0-9.]/g, '')) : (ariaPrice ? parseFloat(ariaPrice[1].replace(/,/g, '')) : NaN);
        const price = priceValue > 0 ? { amount: priceValue, currency: 'USD' } : null;
        const buttonMatch = card.match(/<a\b[^>]*class="[^"]*ek__cart__btn[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
        const buttonText = buttonMatch ? decodeEntities(buttonMatch[1].replace(/<[^>]+>/g, '').trim()) : '';
        let available;
        if (/add to cart|choose options|pre-?order/i.test(buttonText)) {
          available = true;
        } else {
          const cardText = card.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
          if (/out of stock|sold out|unavailable|notify me/i.test(cardText)) {
            available = false;
          } else {
            throw new Error('Unrecognized card button "' + buttonText + '" for card ' + id);
          }
        }
        const image = extractBigCommerceImage(card, baseUrl);
        items.push({ id, name, url, category: '', price, available, brand, image });
      }
      if (newIds === 0 || cards.length < limit) break;
      if (page === 15) throw new Error('Pagination exceeded 15 pages on ' + rawUrl);
    }
  }
  return items;
}

export function bcPageDelayMs(watch) {
  const n = Number(watch && watch.check && watch.check.delay_ms);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(n, 10000);
}

export function parseMivaCategory(html, baseUrl) {
  const base = new URL(baseUrl);
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*data-mm-linktype="product-list-link"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const whole = m[0];
    const inner = m[1];
    const hrefM = /\bhref="([^"]+)"/i.exec(whole);
    if (!hrefM) continue;
    let url;
    try { url = new URL(decodeEntities(hrefM[1]), base); } catch { continue; }
    if (url.host !== base.host) continue;      // never leave the site
    url.hash = '';
    const href = url.toString();
    if (seen.has(href)) continue;
    const titleM = /\btitle="([^"]*)"/i.exec(whole);
    let title = titleM ? decodeEntities(titleM[1]).trim() : '';
    if (!title) {
      const pM = /<p>([\s\S]*?)(?:<br\s*\/?>|<\/p>)/i.exec(inner);
      title = pM ? decodeEntities(pM[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim() : '';
    }
    if (!title) continue;
    const brandM = /<small>([\s\S]*?)<\/small>/i.exec(inner);
    const brand = brandM ? decodeEntities(brandM[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim() : '';
    const priceM = /<strong>\s*\$\s*([\d,]+(?:\.\d+)?)\s*<\/strong>/i.exec(inner);
    const price = priceM ? Number(priceM[1].replace(/,/g, '')) : null;
    seen.add(href);
    out.push({ url: href, title, brand, price });
  }
  return out;
}

export function parseMivaProductPage(html, url = '') {
  const idM = /<meta\s+itemprop="identifier"\s+content="([^"]*)"/i.exec(html);
  const id = idM ? decodeEntities(idM[1]).replace(/^\s*upc:/i, '').trim() || null : null;
  const inputM = /<input\b[^>]*\bid="js-add-to-cart"[^>]*>/i.exec(html);
  if (inputM) {
    return { id, available: !/\bdisabled\b/i.test(inputM[0]) };
  }
  const visible = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  if (/out of stock|sold out|currently unavailable|notify me/i.test(visible)) {
    return { id, available: false };
  }
  throw new Error('Unrecognized product page state for ' + url);
}

export async function fetchMivaCategoryItems(watch) {
  const catUrl = watch.check.url;
  const delay = Number.isFinite(Number(watch.check.delay_ms)) ? Number(watch.check.delay_ms) : 1000;
  const maxProducts = Number(watch.check.max_products) > 0 ? Number(watch.check.max_products) : 12;
  const ex = (watch.exclude || []).map((s) => String(s).toLowerCase());
  const html = await fetchTextWithTimeout(catUrl);
  const tileImages = extractMivaCategoryImages(html, catUrl);
  const tiles = parseMivaCategory(html, catUrl)
    .filter((t) => !isGiftCard(t.title) && !ex.some((s) => t.title.toLowerCase().includes(s)));
  if (tiles.length > maxProducts) {
    throw new Error('Miva category lists ' + tiles.length + ' products, over max_products ' + maxProducts);
  }
  const items = [];
  for (const tile of tiles) {
    await sleep(delay);
    const page = await fetchTextWithTimeout(tile.url);
    const state = parseMivaProductPage(page, tile.url);   // throws on unknown state
    const slug = new URL(tile.url).pathname.split('/').filter(Boolean).pop().replace(/\.html?$/i, '');
    items.push({
      id: state.id || slug,
      name: tile.title,
      url: tile.url,
      category: '',
      price: tile.price == null ? null : { amount: tile.price, currency: 'USD' },
      available: state.available,
      brand: tile.brand,
      image: tileImages.get(tile.url) || null,
    });
  }
  return items;
}

// Magento category markup (GP Knives): <li class="item product product-item product-item-info"> cards.
// Each card shows "In Stock" or "Out of Stock"; out-of-stock cards show no price.
const MAGENTO_CARD_RE = /<li class="item product product-item product-item-info"/g;

export function parseMagentoToolbar(html) {
  const m = /<p class="toolbar-amount"[^>]*>[\s\S]*?<span class="toolbar-number">([\d,]+)<\/span>\s*-\s*<span class="toolbar-number">([\d,]+)<\/span>\s*of\s*<span class="toolbar-number">([\d,]+)<\/span>/i.exec(html);
  if (!m) return null;
  const n = (s) => parseInt(s.replace(/,/g, ''), 10);
  return { from: n(m[1]), to: n(m[2]), total: n(m[3]) };
}

export function parseMagentoCategory(html, baseUrl) {
  const base = new URL(baseUrl);
  const starts = [];
  for (const m of html.matchAll(MAGENTO_CARD_RE)) starts.push(m.index);
  const items = [];
  for (let i = 0; i < starts.length; i++) {
    let card = html.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : undefined);
    const end = card.indexOf('</li>');
    if (end >= 0) card = card.slice(0, end);
    const idM = /product-image-container-(\d+)/.exec(card) || /data-product-id="(\d+)"/.exec(card);
    if (!idM) throw new Error('Magento card without product id on ' + baseUrl);
    const id = idM[1];
    const titleM = /<strong class="product name product-item-name">[\s\S]*?<a class="product-item-link"\s*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/i.exec(card);
    if (!titleM) throw new Error('Magento card without title link ' + id);
    const name = decodeEntities(titleM[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
    let url;
    try {
      const resolved = new URL(decodeEntities(titleM[1]), base);
      resolved.search = '';
      resolved.hash = '';
      url = resolved.toString();
      if (resolved.host !== base.host) continue;
    } catch {
      throw new Error('Bad product URL for Magento card ' + id);
    }
    const statusM = /class="product stock-status ([^"]*)"/i.exec(card);
    const status = statusM ? statusM[1].trim().toLowerCase() : '';
    let available;
    if (status === 'in-stock') available = true;
    else if (status === 'out-of-stock') available = false;
    else throw new Error('Unrecognized stock status for card ' + id);
    const priceM = /data-price-amount="([\d.,]+)"\s*data-price-type="finalPrice"/i.exec(card);
    const priceValue = priceM ? parseFloat(priceM[1].replace(/,/g, '')) : NaN;
    const price = priceValue > 0 ? { amount: priceValue, currency: 'USD' } : null;
    items.push({ id, name, url, category: '', price, available, brand: '' });
  }
  return { items, toolbar: parseMagentoToolbar(html) };
}

// Opt-in watch.check.fetch_via "curl": read HTML with the curl binary instead of fetch.
// GP Knives' Cloudflare returns a 403 challenge page to Node's fetch but serves curl normally.
// execFile passes the URL as one argument (no shell). Any failure throws, so the watch is
// reported as an error and its saved stock is left unchanged.
export function curlHtmlResult(stdout) {
  const text = String(stdout ?? '');
  const nl = text.lastIndexOf('\n');
  const status = nl >= 0 ? text.slice(nl + 1).trim() : '';
  if (!/^\d{3}$/.test(status)) throw new Error('curl returned no HTTP status');
  return { status: Number(status), body: text.slice(0, nl) };
}

export function assertCurlPageOk(status, body, url, headers = '') {
  if (/<title>\s*Just a moment\.\.\./i.test(body) || /^cf-mitigated:/im.test(headers)) {
    throw new Error('Cloudflare challenge page (HTTP ' + status + ') for ' + url);
  }
  if (status !== 200) throw new Error('HTTP ' + status + ' for ' + url);
  return body;
}

async function fetchTextWithCurl(url) {
  const target = String(url);
  if (!/^https?:\/\//i.test(target)) throw new Error('Refusing non-http URL for curl: ' + target);
  // Response headers go to a temp file so the cf-mitigated header can be checked.
  const dir = await mkdtemp(join(tmpdir(), 'sw-curl-'));
  const headerFile = join(dir, 'headers');
  const args = ['-sS', '-L', '--max-time', String(Math.ceil(FETCH_TIMEOUT / 1000)),
    '-A', BC_USER_AGENT, '-H', 'Accept: text/html,application/xhtml+xml',
    '-D', headerFile, '-w', '\n%{http_code}', '--', target];
  try {
    const stdout = await new Promise((resolvePromise, reject) => {
      execFile('curl', args, { maxBuffer: 32 * 1024 * 1024, timeout: FETCH_TIMEOUT + 5000, encoding: 'utf8' }, (err, out, stderr) => {
        if (err) reject(new Error('curl failed for ' + target + ': ' + (String(stderr || err.message).trim() || 'exit ' + err.code)));
        else resolvePromise(out);
      });
    });
    const headers = await readFileFs(headerFile, 'utf8').catch(() => '');
    const { status, body } = curlHtmlResult(stdout);
    return assertCurlPageOk(status, body, target, headers);
  } finally {
    await rmFs(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function fetchHtmlForWatch(watch, url) {
  return watch.check?.fetch_via === 'curl' ? fetchTextWithCurl(url) : fetchTextWithTimeout(url);
}

export async function fetchMagentoCategoryItems(watch) {
  const baseUrl = new URL(watch.check.url);
  const delay = bcPageDelayMs(watch) || 750;
  const items = [];
  const seen = new Set();
  let total = null;
  let firstPageCount = 0;
  for (let page = 1; page <= 20; page++) {
    const pageUrl = new URL(baseUrl);
    if (page > 1) pageUrl.searchParams.set('p', String(page));
    if (page > 1) await sleep(delay);
    const html = await fetchHtmlForWatch(watch, pageUrl.toString());
    const parsed = parseMagentoCategory(html, pageUrl.toString());
    if (parsed.toolbar && total === null) total = parsed.toolbar.total;
    if (page === 1) firstPageCount = parsed.items.length;
    if (parsed.items.length === 0) {
      if (page === 1) throw new Error('No Magento product cards on ' + pageUrl);
      break;
    }
    let newIds = 0;
    for (const item of parsed.items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      newIds++;
      items.push(item);
    }
    if (parsed.toolbar && parsed.toolbar.to >= parsed.toolbar.total) break;
    if (newIds === 0 || parsed.items.length < firstPageCount) break;
    if (page === 20) throw new Error('Pagination exceeded 20 pages on ' + baseUrl);
  }
  if (total !== null && items.length < total) {
    throw new Error('Incomplete listing: expected ' + total + ' items, got ' + items.length);
  }
  return items;
}


// --- Supplemental custom drop pages (opt-in via watch.supplemental_pages) ---
// Some shops (Magnus Pens) publish drop pens as unlisted Shopify products: they are
// missing from /products.json but linked from custom /pages/... landing pages, and
// /products/<handle>.js still returns them with live availability (prices in cents).

function sitemapLocs(xml, origin) {
  const out = [];
  const re = /<loc>\s*(?:<!\[CDATA\[)?\s*([\s\S]*?)\s*(?:\]\]>)?\s*<\/loc>/gi;
  let m;
  while ((m = re.exec(String(xml || '')))) {
    const raw = decodeEntities(m[1].trim());
    if (!raw) continue;
    try {
      out.push(new URL(raw, origin).href);
    } catch {}
  }
  return out;
}

// Sitemap index XML -> every pages sitemap URL (query strings like ?from=..&to=.. preserved).
export function parsePagesSitemapUrls(xml, origin) {
  return sitemapLocs(xml, origin).filter(u => {
    try { return new URL(u).pathname.includes('sitemap_pages_'); } catch { return false; }
  });
}

// Pages sitemap XML -> every /pages/... URL.
export function parsePageUrls(xml, origin) {
  return sitemapLocs(xml, origin).filter(u => {
    try { return new URL(u).pathname.startsWith('/pages/'); } catch { return false; }
  });
}

export const SUPPLEMENTAL_NAV_HANDLES = new Set(['stock-titanium-pens', 'titanium-pens']);

// Unique product handles linked from a page, in order of appearance.
export function extractProductHandles(html) {
  const out = [];
  const seen = new Set();
  const re = /\/products\/([^\/\s"'?#<>\\&]+)/g;
  let m;
  while ((m = re.exec(String(html || '')))) {
    let h = m[1];
    try { h = decodeURIComponent(h); } catch {}
    h = h.trim();
    if (!h || seen.has(h)) continue;
    seen.add(h);
    out.push(h);
  }
  return out;
}

// Handles from the fetched pages, minus nav handles and handles already in /products.json.
export function supplementalHandlesFromPages(htmlList, listedHandles) {
  const listed = listedHandles instanceof Set ? listedHandles : new Set(listedHandles || []);
  const out = [];
  const seen = new Set();
  for (const html of htmlList || []) {
    for (const h of extractProductHandles(html)) {
      if (seen.has(h) || SUPPLEMENTAL_NAV_HANDLES.has(h) || listed.has(h)) continue;
      seen.add(h);
      out.push(h);
    }
  }
  return out;
}

// Parsed /products/<handle>.js -> [variantId, record] pairs in the shopify-collection record shape.
// Each record carries a temporary _img (removed by the caller before storing).
export function shopifyJsRecords(pj, handle, base, currency = 'USD') {
  const out = [];
  if (!pj || typeof pj !== 'object' || !Array.isArray(pj.variants)) return out;
  const productTitle = pj.title;
  const url = base + '/products/' + (pj.handle || handle);
  const listedAt = pj.published_at || pj.created_at || null;
  for (const v of pj.variants) {
    if (!v || v.id === undefined || v.id === null) continue;
    const variantTitle = v.title;
    const name = variantTitle && variantTitle !== 'Default Title' ? productTitle + ' – ' + variantTitle : productTitle;
    const cents = Number(v.price);
    const record = {
      name,
      url,
      available: v.available === true,
      price: cents > 0 ? { amount: cents / 100, currency } : null,
      product: productTitle,
      product_url: url,
      listed_at: listedAt,
      ...(titleIsPreorder(name) ? { preorder: true } : {})
    };
    const img = extractShopifyImage(pj, v);
    if (img) record._img = img;
    out.push([String(v.id), record]);
  }
  return out;
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

const SUPPLEMENTAL_PAGE_CAP = 80;
const SUPPLEMENTAL_CONCURRENCY = 4;

function handleFromProductUrl(u) {
  const m = /\/products\/([^\/?#]+)/.exec(String(u || ''));
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}

// Discover unlisted products from custom pages and poll their .js endpoints.
// Never throws. Returns { records, handles, variants, note }.
export async function fetchSupplementalShopifyPages({ origin, base, currency = 'USD', listedHandles, savedWatch, fetchText, fetchProduct }) {
  const listed = listedHandles instanceof Set ? listedHandles : new Set(listedHandles || []);
  const savedProducts = (savedWatch && savedWatch.products) || {};
  const savedVariants = (savedWatch && savedWatch.supplemental_variants && typeof savedWatch.supplemental_variants === 'object') ? savedWatch.supplemental_variants : {};
  const remembered = Array.isArray(savedWatch && savedWatch.supplemental_handles) ? savedWatch.supplemental_handles.map(String) : [];
  const records = {};
  const variants = {};
  const handles = [];
  const keep = new Set();

  const previousIds = (handle) => {
    if (Array.isArray(savedVariants[handle])) return savedVariants[handle].map(String);
    return Object.entries(savedProducts)
      .filter(([, p]) => p && handleFromProductUrl(p.product_url || p.url) === handle)
      .map(([id]) => String(id));
  };
  const carryOver = (handle) => {
    const ids = previousIds(handle);
    const kept = [];
    for (const id of ids) {
      if (savedProducts[id]) {
        if (!(id in records)) records[id] = { ...savedProducts[id] };
        kept.push(id);
      }
    }
    if (!keep.has(handle)) { keep.add(handle); handles.push(handle); }
    variants[handle] = Array.isArray(savedVariants[handle]) ? ids : kept;
  };

  let discoveryFailed = false;
  let discovered = [];
  try {
    let pageUrls = [];
    try {
      const indexXml = await fetchText(origin + '/sitemap.xml');
      const pagesSitemaps = parsePagesSitemapUrls(indexXml, origin);
      if (pagesSitemaps.length === 0) discoveryFailed = true;
      for (const sm of pagesSitemaps) {
        try {
          const xml = await fetchText(sm);
          for (const u of parsePageUrls(xml, origin)) if (!pageUrls.includes(u)) pageUrls.push(u);
        } catch {
          discoveryFailed = true;
        }
      }
    } catch {
      discoveryFailed = true;
    }
    if (pageUrls.length > SUPPLEMENTAL_PAGE_CAP) pageUrls = pageUrls.slice(0, SUPPLEMENTAL_PAGE_CAP);
    const htmls = await mapLimit(pageUrls, SUPPLEMENTAL_CONCURRENCY, async (u) => {
      try { return await fetchText(u); } catch { discoveryFailed = true; return null; }
    });
    discovered = supplementalHandlesFromPages(htmls.filter(h => typeof h === 'string'), listed);
  } catch {
    discoveryFailed = true;
  }

  try {
    const candidates = [];
    const seen = new Set();
    for (const h of [...discovered, ...remembered]) {
      if (seen.has(h) || listed.has(h) || SUPPLEMENTAL_NAV_HANDLES.has(h)) continue;
      seen.add(h);
      candidates.push(h);
    }
    const dropped = new Set();
    const polled = new Set();
    await mapLimit(candidates, SUPPLEMENTAL_CONCURRENCY, async (handle) => {
      let res;
      try {
        res = await fetchProduct(base + '/products/' + encodeURIComponent(handle) + '.js');
      } catch {
        res = null;
      }
      const status = res && Number(res.status);
      if (status === 404 || status === 410) {
        dropped.add(handle);
        return;
      }
      const pj = res && res.json;
      if (status === 200 && pj && typeof pj === 'object' && Array.isArray(pj.variants)) {
        const pairs = shopifyJsRecords(pj, handle, base, currency);
        const ids = [];
        for (const [id, rec] of pairs) {
          records[id] = rec;
          ids.push(id);
        }
        polled.add(handle);
        keep.add(handle);
        handles.push(handle);
        variants[handle] = ids;
        return;
      }
      // Network error, 429, 5xx, or an unreadable body: keep what we had.
      carryOver(handle);
    });

    if (discoveryFailed) {
      for (const h of remembered) {
        if (dropped.has(h) || polled.has(h) || keep.has(h) || listed.has(h)) continue;
        carryOver(h);
      }
      // Carry over every previous supplemental record for handles still remembered.
      for (const h of handles) {
        if (polled.has(h)) continue;
        for (const id of previousIds(h)) {
          if (savedProducts[id] && !(id in records)) records[id] = { ...savedProducts[id] };
        }
      }
    }
  } catch {
    // Unexpected error: behave like a failed discovery and keep previous supplemental data.
    for (const h of remembered) {
      if (keep.has(h) || listed.has(h)) continue;
      carryOver(h);
    }
    discoveryFailed = true;
  }

  const note = discoveryFailed ? 'discovery incomplete, previous supplemental records kept' : 'ok';
  return { records, handles, variants, note };
}

async function main() {

  const [restocksData, stateData] = await Promise.all([
    readJSON(RESTOCKS_FILE, { updated: todayISO(), watch: [], restocks: [] }),
    readJSON(STATE_FILE, { watches: {} })
  ]);

  const aliases = await loadAliases(ALIASES_FILE);
  const matchStats = { total: 0, matched: 0, unreviewed: new Map() };

  // watch.baseline_new_sources: URL parts of newly added collections. Products from them that the saved
  // state has never seen are baselined silently on the first run after they are added (once per source).
  function silentNewSource(watch, savedWatch, product) {
    const sources = watch.baseline_new_sources || [];
    if (!sources.length || !savedWatch) return false;
    const done = savedWatch.baselined_sources || [];
    const url = String(product.url || product.product_url || '');
    return sources.some(src => !done.includes(src) && url.includes(src));
  }

  const watches = restocksData.watch || [];
  const state = stateData.watches || {};
  // watch.merged_from: old watch ids folded into this watch (e.g. OZ Long John + Little John).
  const watchAliases = {};
  for (const w of watches) for (const old of w.merged_from || []) watchAliases[old] = w.id;
  const watchByIdAll = {};
  for (const w of watches) watchByIdAll[w.id] = w;
  // Past events of listings a watch excludes (e.g. OG Brad items that are not pens for sale) are dropped too.
  function eventExcluded(e) {
    const w = watchByIdAll[e.watch_id];
    if (isGiftCard(e.product_name) || isGiftCard(e.product)) return true;
    if (!w) return false;
    const name = String(e.product_name || '').toLowerCase();
    return (w.exclude || []).some(x => String(x).toLowerCase() !== 'pencil' && name.includes(String(x).toLowerCase()));
  }
  // Fold saved state of merged watches into the merged watch, keeping product history.
  for (const w of watches) {
    const from = (w.merged_from || []).filter(id => state[id]);
    if (!from.length) continue;
    const target = state[w.id] || { baselined_at: null, checked_at: null, products: {} };
    for (const id of from) {
      const src = state[id];
      for (const [pid, p] of Object.entries(src.products || {})) if (!(pid in target.products)) target.products[pid] = p;
      if (src.baselined_at && (!target.baselined_at || src.baselined_at < target.baselined_at)) target.baselined_at = src.baselined_at;
      if (src.checked_at && (!target.checked_at || src.checked_at > target.checked_at)) target.checked_at = src.checked_at;
      delete state[id];
    }
    state[w.id] = target;
  }

  const existingRestocks = restocksData.restocks || [];

  const errors = [];
  const baselined = [];
  const newRestocks = [];
  const newSoldOuts = [];
  const inStockNow = {};
  let totalChecked = 0;
  const qtyJobs = [];
  const freshImages = new Map();

  for (const watch of watches) {
    const watchId = watch.id;
    const method = watch.check?.method;
    if (method !== 'squarespace-collection-json' && method !== 'shopify-product-js' && method !== 'shopify-collection' && method !== 'bigcommerce-category' && method !== 'dlt-pens-json' && method !== 'ack-search-html' && method !== 'miva-category-html' && method !== 'magento-category-html') {
      continue;
    }
    totalChecked++;

    let items;
    let json;
    if (method === 'shopify-collection') {
      // Pagination: fetch all pages (up to 10) when first page returns exactly `limit` products
      // Supports watch.check.urls (array) or watch.check.url: several collections of one shop as one watch.
      const shopifyUrls = Array.isArray(watch.check.urls) && watch.check.urls.length ? watch.check.urls : [watch.check.url];
      const baseUrl = new URL(shopifyUrls[0]);
      const limit = Number(baseUrl.searchParams.get('limit') || '250');
      const allProducts = [];
      const seenProductIds = new Set();
      let page = 1;
      let fetchError = null;
      let invalidShape = false;
      let lastPageCount = 0;

      const maxPages = Number(watch.check.max_pages) > 0 ? Number(watch.check.max_pages) : 10;
      shopifyUrlLoop: for (const shopifyUrl of shopifyUrls) {
      const baseUrl = new URL(shopifyUrl);
      const limit = Number(baseUrl.searchParams.get('limit') || '250');
      for (page = 1; page <= maxPages; page++) {
        const pageUrl = new URL(baseUrl);
        pageUrl.searchParams.set('page', String(page));
        // Pin a market when the shop's other markets hide the catalog. Shopify
        // otherwise picks the market from the runner's IP, and a near-empty
        // market looks like every variant sold out.
        if (watch.check.country) pageUrl.searchParams.set('country', String(watch.check.country));
        if (page > 1) await sleep(400);
        let pageJson;
        try {
          pageJson = await fetchWithTimeout(pageUrl.toString(), watch.check.user_agent
            ? { headers: { 'User-Agent': String(watch.check.user_agent), 'Accept': 'application/json' } }
            : {});
        } catch (e) {
          fetchError = e;
          break;
        }
        // allow_empty: treat missing/non-array products as invalid shape (error), not empty
        if (!Array.isArray(pageJson?.products)) {
          if (page === 1) invalidShape = true;
          break;
        }
        const pageProducts = pageJson.products;
        lastPageCount = pageProducts.length;
        if (pageProducts.length === 0) {
          break;
        }
        for (const p of pageProducts) {
          const pid = String(p.id);
          if (!seenProductIds.has(pid)) {
            seenProductIds.add(pid);
            allProducts.push(p);
          }
        }
        if (pageProducts.length < limit) {
          break;
        }
      }
      if (fetchError || invalidShape) break shopifyUrlLoop;
      }
      if (page > maxPages && lastPageCount >= limit) {
        errors.push({ watch: watchId, message: 'Shopify pagination exceeded max_pages' });
        continue;
      }

      if (fetchError) {
        errors.push({ watch: watchId, message: fetchError.message });
        continue;
      }
      // allow_empty: only error on invalid shape, or truly empty when allow_empty !== true
      if (invalidShape || (allProducts.length === 0 && watch.check?.allow_empty !== true)) {
        errors.push({ watch: watchId, message: 'Empty or invalid products array' });
        continue;
      }
      items = allProducts;
    } else if (method === 'ack-search-html') {
      // Arizona Custom Knives advanced-search HTML (server-rendered cards)
      let fetchError = null;
      items = [];
      const seen = new Set();
      let totalExpected = null;
      for (let page = 1; page <= 10; page++) {
        const pageUrl = new URL(watch.check.url);
        pageUrl.searchParams.set('page', String(page));
        if (page > 1) await sleep(1000);
        let html;
        try {
          html = await fetchTextWithTimeout(pageUrl.toString());
        } catch (e) {
          fetchError = e;
          break;
        }
        const cards = html.match(/<article class="item[\s\S]*?<\/article>/g) || [];
        if (page === 1) {
          const totalMatch = html.match(/OF ([\d,]+)/);
          if (totalMatch) {
            totalExpected = parseInt(totalMatch[1].replace(/,/g, ''), 10);
          }
        }
        if (cards.length === 0) {
          break;
        }
        for (const card of cards) {
          const idMatch = card.match(/data-product-id="(\d+)"/);
          if (!idMatch) continue;
          const id = idMatch[1];
          if (seen.has(id)) continue;
          seen.add(id);
          const nameMatch = card.match(/<h3[^>]*>\s*<a\b[^>]*>([\s\S]*?)<\/a>/i);
          const name = nameMatch ? decodeEntities(nameMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()) : '';
          const url = 'https://www.arizonacustomknives.com/products/' + id + '/';
          const brandMatch = card.match(/<p class="author">[\s\S]*?<a\b[^>]*>([\s\S]*?)<\/a>/i);
          const brand = brandMatch ? decodeEntities(brandMatch[1].replace(/<[^>]+>/g, '').trim()) : '';
          const priceMatch = card.match(/aria-label="Price: ([\d.,]+)"/);
          const priceValue = priceMatch ? parseFloat(priceMatch[1].replace(/,/g, '')) : NaN;
          const price = priceValue > 0 ? { amount: priceValue, currency: 'USD' } : null;
          const available = /Buy Now/i.test(card);
          const image = extractAckImage(card);
          items.push({ id, name, url, category: '', price, available, brand, image });
        }
        if (items.length >= (totalExpected || Infinity)) break;
      }
      if (fetchError) {
        errors.push({ watch: watchId, message: fetchError.message });
        continue;
      }
      if (items.length === 0 && watch.check?.allow_empty !== true) {
        errors.push({ watch: watchId, message: 'Empty or invalid products array' });
        continue;
      }
      if (totalExpected !== null && items.length < totalExpected) {
        errors.push({ watch: watchId, message: 'Incomplete listing: expected ' + totalExpected + ' items, got ' + items.length });
        continue;
      }
    } else if (method === 'bigcommerce-category' && watch.check?.card_style === 'edc') {
      try {
        items = await fetchEdcStyleItems(watch);
      } catch (e) {
        errors.push({ watch: watchId, message: e.message });
        continue;
      }
      if (items.length === 0 && watch.check?.allow_empty !== true) {
        errors.push({ watch: watchId, message: 'Empty or invalid products array' });
        continue;
      }
    } else if (method === 'bigcommerce-category' && watch.check?.card_style === 'eknives') {
      try {
        items = await fetchEknivesStyleItems(watch);
      } catch (e) {
        errors.push({ watch: watchId, message: e.message });
        continue;
      }
      if (items.length === 0 && watch.check?.allow_empty !== true) {
        errors.push({ watch: watchId, message: 'Empty or invalid products array' });
        continue;
      }
    } else if (method === 'dlt-pens-json') {
      try {
        items = await fetchDltPensItems(watch);
      } catch (e) {
        errors.push({ watch: watchId, message: e.message });
        continue;
      }
      if (items.length === 0 && watch.check?.allow_empty !== true) {
        errors.push({ watch: watchId, message: 'Empty or invalid products array' });
        continue;
      }
    } else if (method === 'miva-category-html') {
      try {
        items = await fetchMivaCategoryItems(watch);
      } catch (e) {
        errors.push({ watch: watchId, message: e.message });
        continue;
      }
      if (items.length === 0 && watch.check?.allow_empty !== true) {
        errors.push({ watch: watchId, message: 'Empty or invalid products array' });
        continue;
      }
    } else if (method === 'magento-category-html') {
      try {
        items = await fetchMagentoCategoryItems(watch);
      } catch (e) {
        errors.push({ watch: watchId, message: e.message });
        continue;
      }
      if (items.length === 0 && watch.check?.allow_empty !== true) {
        errors.push({ watch: watchId, message: 'Empty or invalid products array' });
        continue;
      }
    } else if (method === 'bigcommerce-category') {
      // BigCommerce category page HTML scraping
      const baseUrl = new URL(watch.check.url);
      const allProducts = [];
      const seenProductIds = new Set();
      let fetchError = null;
      let invalidShape = false;
      let prevPageHadNext = false;
      let bcRequests = 0;

      for (let page = 1; page <= 15; page++) {
        const pageUrl = new URL(baseUrl);
        if (page > 1) pageUrl.searchParams.set('page', String(page));
        let html;
        try {
          if (bcRequests > 0) { const d = bcPageDelayMs(watch); if (d > 0) await sleep(d); }
          bcRequests++;
          html = await fetchTextWithTimeout(pageUrl.toString());
        } catch (e) {
          fetchError = e;
          break;
        }
        // Split into product cards
        const cardRegex = /<li class="product"[\s\S]*?<\/li>/g;
        const cards = html.match(cardRegex) || [];
        // Strict pagination: card count must match opening tag count
        const openingTagCount = (html.match(/<li class="product"/g) || []).length;
        if (cards.length !== openingTagCount) {
          fetchError = new Error('Card count mismatch on page ' + page);
          break;
        }
        if (cards.length === 0) {
          if (page === 1) {
            invalidShape = true;
          } else if (prevPageHadNext) {
            fetchError = new Error('Unexpected empty page ' + page);
          }
          break;
        }
        let newIdsOnPage = 0;
        for (const card of cards) {
          // Extract id from data-entity-id on <article>
          const idMatch = card.match(/<article[^>]*data-entity-id="(\d+)"/i);
          const id = idMatch ? idMatch[1] : null;
          if (!id) continue;
          if (seenProductIds.has(id)) continue;
          seenProductIds.add(id);
          newIdsOnPage++;

          // Extract name from data-name on <article>
          const nameMatch = card.match(/<article[^>]*data-name="([^"]*)"/i);
          const name = nameMatch ? decodeEntities(nameMatch[1]) : '';

          // Extract url from <a ... card-figure__link ...> (href may come before class)
          let url = '';
          const aTagMatch = card.match(/<a\b[^>]*card-figure__link[^>]*>/i);
          if (aTagMatch) {
            const hrefMatch = aTagMatch[0].match(/href="([^"]*)"/i);
            if (hrefMatch) {
              url = decodeEntities(hrefMatch[1]);
            }
          }
          // Fallback: href from <h4 class="card-title"> <a>
          if (!url) {
            const h4Match = card.match(/<h4[^>]*class="[^"]*card-title[^"]*"[^>]*>[\s\S]*?<a\b[^>]*href="([^"]*)"/i);
            if (h4Match) {
              url = decodeEntities(h4Match[1]);
            }
          }
          if (url) {
            try {
              const resolved = new URL(url, baseUrl);
              resolved.search = '';
              resolved.hash = '';
              url = resolved.toString();
            } catch {
              url = '';
            }
          }
          if (!url) {
            fetchError = new Error('Monkey Edge card without URL ' + id);
            break;
          }

          // Extract category from data-product-category on <article>
          const catMatch = card.match(/<article[^>]*data-product-category="([^"]*)"/i);
          const category = catMatch ? decodeEntities(catMatch[1]) : '';

          // Extract price from data-product-price on <article>
          const priceMatch = card.match(/<article[^>]*data-product-price="([^"]*)"/i);
          const priceValue = priceMatch ? parseFloat(priceMatch[1].trim()) : NaN;
          const price = (priceValue > 0) ? { amount: priceValue, currency: 'USD' } : null;

          // Extract brand from data-product-brand on <article>
          const brandMatch = card.match(/<article[^>]*data-product-brand="([^"]*)"/i);
          const brand = brandMatch ? decodeEntities(brandMatch[1]).trim() : '';

          // Collect ALL card-figcaption-button elements (PVK has "Quick view" + "Add to Cart"),
          // drop "Quick view", and join the rest. A single-button card gives the same text as before.
          const buttonTexts = [...card.matchAll(/class="[^"]*card-figcaption-button[^"]*"[^>]*>([\s\S]*?)<\/[^>]+>/gi)]
            .map(m => decodeEntities(m[1].replace(/<[^>]+>/g, '').trim()))
            .filter(t => t && !/quick view/i.test(t));
          const buttonText = buttonTexts.join(' ');
          let available;
          if (/add to cart|choose options|pre-?order/i.test(buttonText)) {
            available = true;
          } else if (/sold out|out of stock|unavailable|notify/i.test(buttonText)) {
            available = false;
          } else {
            fetchError = new Error('Unrecognized card button on page ' + page);
            break;
          }

          const image = extractBigCommerceImage(card, baseUrl);
          allProducts.push({ id, name, url, category, price, available, brand, image });
        }
        if (fetchError) break;
        if (newIdsOnPage === 0) break;
        // Check for next pagination link
        const hasNext = /pagination-item--next/i.test(html);
        if (page === 15 && hasNext) {
          fetchError = new Error('Pagination exceeded 15 pages');
          break;
        }
        prevPageHadNext = hasNext;
        if (!hasNext) break;
      }

      if (fetchError) {
        errors.push({ watch: watchId, message: fetchError.message });
        continue;
      }
      if (invalidShape || (allProducts.length === 0 && watch.check?.allow_empty !== true)) {
        errors.push({ watch: watchId, message: 'Empty or invalid products array' });
        continue;
      }
      items = allProducts;
    } else {
      // Squarespace: supports watch.check.urls (array) or watch.check.url; merged and deduped by product id.
      const sqUrls = method === 'squarespace-collection-json' && Array.isArray(watch.check.urls) && watch.check.urls.length ? watch.check.urls : [watch.check.url];
      const sqItems = [];
      const sqSeen = new Set();
      let sqError = null;
      let productJsMeta = null; // shopify-product-js: product title/url/id live on the product, not on its variants
      for (const sqUrl of sqUrls) {
        try {
          json = await fetchWithTimeout(sqUrl);
        } catch (e) {
          sqError = e;
          break;
        }
        const part = method === 'shopify-product-js' ? json?.variants : json?.items;
        if (!Array.isArray(part)) { sqError = new Error('Empty or invalid items array'); break; }
        if (method === 'shopify-product-js' && !productJsMeta && json && typeof json === 'object') {
          productJsMeta = { title: json.title, url: json.url, id: json.id, product_type: json.product_type, published_at: json.published_at, created_at: json.created_at, vendor: json.vendor, tags: json.tags, featured_image: json.featured_image, images: json.images };
        }
        for (const it of part) {
          const k = String(it.id);
          if (!sqSeen.has(k)) { sqSeen.add(k); sqItems.push(it); }
        }
      }
      if (sqError) {
        errors.push({ watch: watchId, message: sqError.message });
        continue;
      }
      // Keep the product-level fields (title, url, id, ...): without them every variant was named "undefined - <variant>".
      json = { ...(productJsMeta || {}), items: sqItems, variants: sqItems };
      items = method === 'shopify-product-js' ? json?.variants : json?.items;
      if (!Array.isArray(items) || items.length === 0) {
        errors.push({ watch: watchId, message: 'Empty or invalid items array' });
        continue;
      }
    }

    const savedWatch = state[watchId];
    const isBaseline = !savedWatch;
    const now = new Date();
    const checkedAt = now.toISOString();
    const detectedAt = checkedAt;
    const detectedAtCompact = compactDateISO(now);

    const shopifyHandles = new Map();
    const products = {};
    let inStockCount = 0;
    let supplementalMemory = null;
    const excludedIds = new Set();

    // Optional watch.exclude: case-insensitive substrings of the title to skip.
    // Optional watch.exclude_types: list of Shopify product_type values (case-insensitive exact match) to skip.
    // Special rule for exclude entry "pencil": excludes only when text contains pencil/pencils AND does not contain pen/pens.
    const exclude = (watch.exclude || []).map(s => String(s).toLowerCase());
    const excludeTypes = (watch.exclude_types || []).map(s => String(s).toLowerCase());
    // Optional watch.include_types: list of Shopify product_type values (case-insensitive exact match) to keep; others are skipped.
    const includeTypes = (watch.include_types || []).map(s => String(s).toLowerCase().trim());
    // Optional watch.title_include: if set, a title must contain at least one of these (case-insensitive) or it is skipped.
    const titleInclude = (watch.title_include || []).map(s => String(s).toLowerCase());
    const failsInclude = (text) => titleInclude.length > 0 && !titleInclude.some(k => String(text || '').toLowerCase().includes(k));
    const pencilRegex = /\bpencils?\b/i;
    const penRegex = /\bpens?\b/i;

    function checkExclude(text, productType = null) {
      if (!passesIncludeTypes(includeTypes, productType)) return true;
      if (failsInclude(text)) return true;
      if (isGiftCard(text)) return true;
      if (!text) return false;
      const lowerText = String(text).toLowerCase();
      for (const x of exclude) {
        if (x === 'pencil') {
          if (pencilRegex.test(text) && !penRegex.test(text)) return true;
        } else {
          if (lowerText.includes(x)) return true;
        }
      }
      if (productType && excludeTypes.length > 0) {
        const lowerType = String(productType).toLowerCase();
        if (excludeTypes.includes(lowerType)) return true;
      }
      return false;
    }

    const isExcluded = (title) => isGiftCard(title) || failsInclude(title) || exclude.some(x => {
      if (x === 'pencil') return pencilRegex.test(title) && !penRegex.test(title);
      return String(title || '').toLowerCase().includes(x);
    });

    if (method === 'shopify-collection') {
      // Shopify collection: json.products array, each with variants
      const base = watch.check.product_base || new URL(watch.check.url).origin;
      for (const product of items) {
        const handle = product.handle;
        const productTitle = product.title;
        const productType = product.product_type || '';
        const listedAt = product.published_at || product.created_at || null;
        const brand = watch.retailer ? retailerBrand(watch, product.vendor, product.tags) : '';
        for (const variant of product.variants || []) {
          const productId = String(variant.id);
          const variantTitle = variant.title;
          const name = variantTitle && variantTitle !== 'Default Title'
            ? `${productTitle} – ${variantTitle}`
            : productTitle;
          // Exclude if product type matches, or product title matches, or full item name matches
          if (checkExclude(productTitle, productType) || checkExclude(name, productType)) {
            excludedIds.add(productId);
            continue;
          }
          const url = `${base}/products/${handle}`;
          const available = variant.available === true;
          const priceValue = Number(variant.price);
          const price = priceValue > 0 ? { amount: priceValue, currency: watch.currency || 'USD' } : null;
          const productRecord = { name, url, available, price, product: productTitle, product_url: url, listed_at: listedAt, ...(titleIsPreorder(name) ? { preorder: true } : {}) };
          if (watch.collapse_variants === true) productRecord._pid = String(product.id ?? handle);
          if (watch.retailer && brand) productRecord.brand = brand;
          const img = extractShopifyImage(product, variant);
          if (img && !freshImages.has(url)) freshImages.set(url, img);
          products[productId] = productRecord;
          if (watch.shopify_qty === true && handle) shopifyHandles.set(productId, handle);
          if (available) inStockCount++;
        }
      }
    } else if (method === 'shopify-product-js') {
      // Shopify product .js: each variant is an item; prices are in cents.
      const base = watch.check.product_base || new URL(watch.check.url).origin;
      const productTitle = json.title;
      const productType = json.product_type || '';
      const listedAt = json.published_at || json.created_at || null;
      const brand = watch.retailer ? retailerBrand(watch, json.vendor, json.tags) : '';
      for (const v of items) {
        const productId = String(v.id);
        const title = v.public_title || v.title;
        const name = title && title !== 'Default Title' ? `${json.title} - ${title}` : json.title;
        // Exclude if product type matches, or product title matches, or full item name matches
        if (checkExclude(productTitle, productType) || checkExclude(name, productType)) {
          excludedIds.add(productId);
          continue;
        }
        const url = `${base}${json.url || ''}?variant=${productId}`;
        const available = v.available === true;
        const cents = Number(v.price);
        const price = cents > 0 ? { amount: cents / 100, currency: watch.currency || 'USD' } : null;
        const productRecord = { name, url, available, price, product: json.title, product_url: `${base}${json.url || ''}`, listed_at: listedAt, ...(titleIsPreorder(name) ? { preorder: true } : {}) };
        if (watch.collapse_variants === true) productRecord._pid = String(json.id);
        if (watch.retailer && brand) productRecord.brand = brand;
        const img = extractShopifyImage(json, v);
        if (img) {
          if (!freshImages.has(url)) freshImages.set(url, img);
          if (!freshImages.has(productRecord.product_url)) freshImages.set(productRecord.product_url, img);
        }
        products[productId] = productRecord;
        if (available) inStockCount++;
      }
    } else if (method === 'bigcommerce-category' || method === 'dlt-pens-json' || method === 'ack-search-html' || method === 'miva-category-html' || method === 'magento-category-html') {
      // BigCommerce category: items are {id,name,url,category,price,available,brand}
      for (const item of items) {
        const productId = String(item.id);
        const name = item.name;
        const category = item.category || '';
        // Exclude if name matches, or require_category is set and category doesn't match
        if (checkExclude(name, null) || (watch.check?.require_category && !category.toLowerCase().includes(String(watch.check.require_category).toLowerCase()))) {
          excludedIds.add(productId);
          continue;
        }
        const url = item.url;
        const available = item.available === true;
        const price = item.price;
        const productRecord = { name, url, available, price, product: name, product_url: url, listed_at: null, ...(titleIsPreorder(name) ? { preorder: true } : {}) };
        if (watch.retailer && item.brand) productRecord.brand = item.brand;
        if (item.image && !freshImages.has(url)) freshImages.set(url, item.image);
        products[productId] = productRecord;
        if (available) inStockCount++;
      }
    } else {
      for (const item of items) {
        if (item.workflowState !== undefined && item.workflowState !== 1) {
          continue;
        }
        const productId = String(item.id);
        const name = item.title;
        // Exclude if item title matches (no product_type for squarespace)
        if (checkExclude(name, null)) {
          excludedIds.add(productId);
          continue;
        }
        const url = watch.check.product_base + item.fullUrl;
        const variants = item.structuredContent?.variants || [];
        const available = variants.some(v => v.unlimited === true || Number(v.qtyInStock) > 0);
        const price = extractPrice(variants);

        const productRecord = { name, url, available, price, product: name, product_url: url, ...(titleIsPreorder(name) ? { preorder: true } : {}) };
        // Squarespace: optional inventory quantity (only when available, no unlimited variants, and sum > 0)
        if (available && !variants.some(v => v.unlimited === true)) {
          let sum = 0, nvar = 0;
          for (const v of variants) {
            const q = Number(v.qtyInStock);
            if (Number.isFinite(q) && q > 0) { sum += q; nvar++; }
          }
          if (sum > 0) {
            productRecord.qty = sum;
            productRecord.qty_variants = nvar;
          }
        }
        const img = extractSquarespaceImage(item);
        if (img && !freshImages.has(url)) freshImages.set(url, img);
        products[productId] = productRecord;
        if (available) inStockCount++;
      }
    }

    // Supplemental custom drop pages (opt-in via watch.supplemental_pages): unlisted products linked from /pages/*.
    // Failures here never fail the watch; previous supplemental records are kept instead.
    if (method === 'shopify-collection' && watch.supplemental_pages === true) {
      const origin = new URL(watch.check.url).origin;
      const base = watch.check.product_base || origin;
      const listedHandles = new Set(items.map(p => p.handle).filter(Boolean));
      const result = await fetchSupplementalShopifyPages({
        origin,
        base,
        currency: watch.currency || 'USD',
        listedHandles,
        savedWatch,
        fetchText: (u) => fetchTextWithTimeout(u),
        fetchProduct: async (u) => {
          const res = await fetch(u, { signal: AbortSignal.timeout(FETCH_TIMEOUT), headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/json' } });
          let json = null;
          try { if (res.ok) json = await res.json(); } catch {}
          return { status: res.status, json };
        }
      });
      for (const [id, rec] of Object.entries(result.records)) {
        const img = rec._img;
        delete rec._img;
        if (products[id]) continue; // never overwrite /products.json data
        if (checkExclude(rec.product) || checkExclude(rec.name)) {
          excludedIds.add(id);
          continue;
        }
        products[id] = rec;
        if (img && !freshImages.has(rec.url)) freshImages.set(rec.url, img);
        if (rec.available) inStockCount++;
      }
      supplementalMemory = { supplemental_handles: result.handles, supplemental_variants: result.variants };
      console.error('supplemental pages ' + watchId + ': ' + result.handles.length + ' handles, ' + Object.keys(result.records).length + ' variants (' + result.note + ')');
    }

    // Shopify exact quantities (opt-in via watch.shopify_qty): one /products/<handle>.js per in-stock product.
    // Failures here never fail the watch and never change availability or events.
    if (method === 'shopify-collection' && watch.shopify_qty === true && shopifyHandles.size > 0) {
      const origin = new URL(watch.check.url).origin;
      const handles = [];
      const seenHandles = new Set();
      for (const [pid, h] of shopifyHandles) {
        if (products[pid]?.available === true && !seenHandles.has(h)) {
          seenHandles.add(h);
          handles.push(h);
        }
      }
      let consecutiveFailures = 0;
      for (let i = 0; i < handles.length; i++) {
        if (consecutiveFailures >= 3) break;
        if (i > 0) await sleep(250);
        const pj = await fetchShopifyQtyJson(origin, handles[i]);
        if (!pj) {
          consecutiveFailures++;
          continue;
        }
        consecutiveFailures = 0;
        for (const v of pj.variants) {
          const rec = products[String(v.id)];
          if (!rec || rec.available !== true) continue;
          if (shopifyHandles.get(String(v.id)) !== handles[i]) continue;
          const q = v.inventory_quantity;
          if (v.inventory_management && v.inventory_policy !== 'continue' && Number.isInteger(q) && q > 0) {
            rec.qty = q;
            rec.qty_variants = 1;
          }
        }
      }
    }

    if (watch.collapse_variants === true && (method === 'shopify-collection' || method === 'shopify-product-js')) {
      const collapsed = collapseVariantRecords(products);
      for (const k of Object.keys(products)) delete products[k];
      Object.assign(products, collapsed);
      inStockCount = Object.values(products).filter(p => p.available === true).length;
    } else {
      for (const p of Object.values(products)) delete p._pid;
    }

    inStockNow[watchId] = inStockCount;

    // known_makers_only: drop products that don't resolve to a mapped maker (retailer watches only)
    // keep_collabs: also keep collaborations the publish gate attributes to an on-map maker
    // (e.g. "Heretic Knives Maverick Customs Scribe ..." -> Maverick Customs, "Borka Blades x Ti2 Design ..." -> Ti2 Design).
    let collabPolicy = null;
    if (watch.retailer && watch.known_makers_only === true && watch.keep_collabs === true) {
      try { collabPolicy = await loadPolicy(); } catch { collabPolicy = null; }
    }
    if (watch.retailer && watch.known_makers_only === true) {
      for (const [pid, p] of Object.entries(products)) {
        const mf = makerFields(aliases, p, null, watch);
        if (!mf.maker && collabPolicy) {
          const r = collabPolicy.resolve({ ...p, maker: null }, watch);
          if (r && r.status === 'on' && r.collab) mf.maker = r.slug;
        }
        if (!mf.maker) {
          excludedIds.add(pid);
          if (p.available === true) inStockCount = Math.max(0, inStockCount - 1);
          delete products[pid];
        }
      }
      inStockNow[watchId] = inStockCount;
    }

    // Retailer listings: keep only pens whose maker is on the Maker Map, for every retailer watch.
    // Dropped ids go to excludedIds so saved copies are removed quietly (no sold-out event).
    if (watch.retailer) {
      let penPolicy = null;
      try { penPolicy = await loadPolicy(); } catch { penPolicy = null; }
      if (!penPolicy) throw new MapOnlyError('maker list unavailable for retailer filtering');
      for (const [pid, p] of Object.entries(products)) {
        if (!keepRetailerListing(penPolicy, p, watch)) {
          excludedIds.add(pid);
          if (p.available === true) inStockCount = Math.max(0, inStockCount - 1);
          delete products[pid];
        }
      }
      inStockNow[watchId] = inStockCount;
      retailerPenPolicy = penPolicy;
    }

    if (needsCollapseRebaseline(watch, savedWatch)) {
      for (const p of Object.values(products)) {
        p.first_seen = checkedAt;
        p.baseline = true;
      }
      state[watchId] = {
        baselined_at: checkedAt,
        checked_at: checkedAt,
        products,
        ...(supplementalMemory || {})
      };
      baselined.push(watchId);
      continue;
    }

    // Wrong market or a truncated page: do not mark the missing variants sold.
    // A second poll in a row with the same shrink is accepted, so a shop that
    // really unpublished most of its catalog is not stuck on the old snapshot.
    if (!isBaseline) {
      // Items excluded by config are not part of the catalog any more, so they don't count as a shrink.
      const savedCatalog = Object.fromEntries(Object.entries(savedWatch.products || {}).filter(([pid, sp]) => !(excludedIds.has(pid) || isExcluded(sp.name))));
      const shrink = catalogShrinkAction(savedCatalog, new Set(Object.keys(products)), savedWatch.catalog_suspect === true);
      if (shrink === 'skip') {
        const savedCount = Object.keys(savedWatch.products || {}).length;
        errors.push({
          watch: watchId,
          message: `Incomplete catalog: ${Object.keys(products).length} variants vs ${savedCount} saved. Skipping so in-stock items are not marked sold.`
        });
        inStockNow[watchId] = Object.values(savedWatch.products || {}).filter(p => p.available === true).length;
        state[watchId] = {
          ...savedWatch,
          catalog_suspect: true,
          checked_at: checkedAt
        };
        continue;
      }
    }

    // Cached HTML quantities (opt-in via watch.qty_source): carry the cached counts forward, a later pass refreshes a few pages per run.
    if (watch.qty_source) {
      carryOverQty(products, savedWatch?.products, Date.now());
      qtyJobs.push({ watchId, watch, products, savedProducts: savedWatch?.products || {}, meta: { ...(savedWatch?.qty_meta || {}) } });
    }

    // A) first_seen / baseline flags on every product record
    for (const [pid, p] of Object.entries(products)) {
      if (isBaseline) {
        p.first_seen = checkedAt;
        p.baseline = true;
      } else {
        const saved = savedWatch?.products?.[pid];
        if (saved) {
          p.first_seen = saved.first_seen || savedWatch.baselined_at;
          const isBaselineFlag = saved.baseline === true || !saved.first_seen;
          if (isBaselineFlag) p.baseline = true;
        } else {
          p.first_seen = checkedAt;
        }
      }
    }

    if (isBaseline) {
      state[watchId] = {
        baselined_at: checkedAt,
        checked_at: checkedAt,
        products,
        ...(supplementalMemory || {})
      };
      baselined.push(watchId);
      continue;
    }

    // Compare with saved state
    const savedProducts = { ...(savedWatch.products || {}) };
    // Drop excluded items from saved state quietly (no sold-out event).
    // Drop if id was excluded in current feed, or if saved name matches exclude substrings (without product type).
    for (const [pid, sp] of Object.entries(savedProducts)) {
      if (excludedIds.has(pid) || isExcluded(sp.name)) delete savedProducts[pid];
      else if (watch.retailer && retailerPenPolicy && !keepRetailerListing(retailerPenPolicy, sp, watch)) delete savedProducts[pid];
    }
    // Normalise old saved entries: ensure first_seen and baseline
    for (const sp of Object.values(savedProducts)) {
      if (!sp.first_seen) {
        sp.first_seen = savedWatch.baselined_at;
        sp.baseline = true;
      }
    }
    const updatedProducts = { ...savedProducts };

    // Mark vanished products as unavailable
    for (const [pid, savedProduct] of Object.entries(savedProducts)) {
      if (!(pid in products)) {
        const wasAvailable = savedProduct?.available === true;
        if (wasAvailable) {
          // Sold-out event for vanished product
          const eventId = `soldout-${watchId}-${pid}-${detectedAtCompact}`;
          const event = {
            id: eventId,
            type: 'sold_out',
            maker_slug: watch.maker_slug || null,
            ...(watch.retailer ? makerFields(aliases, savedProduct, null, watch) : {}),
            watch_id: watchId,
            product_name: savedProduct.name,
            ...(savedProduct.preorder === true || titleIsPreorder(savedProduct.name) ? { preorder: true } : {}),
            product_url: savedProduct.url,
            detected_at: detectedAt,
            price: savedProduct.price,
            source_url: watch.url,
            product: savedProduct.product
          };
          const dur = soldOutDuration(savedProduct, detectedAt);
          if (dur) Object.assign(event, dur);
          newSoldOuts.unshift(event); // newest first
        }
        updatedProducts[pid] = { ...savedProduct, available: false };
        delete updatedProducts[pid].in_stock_since;
        delete updatedProducts[pid].qty;
        delete updatedProducts[pid].qty_variants;
        delete updatedProducts[pid].qty_cart;
        delete updatedProducts[pid].qty_cart_status;
        delete updatedProducts[pid].cart_pending;
      }
    }

    // B) Build knownProductUrls set for 'new' vs 'restock' distinction
    const knownProductUrls = new Set();
    for (const sp of Object.values(savedProducts)) {
      if (sp.product_url) knownProductUrls.add(sp.product_url);
    }

    // Build fastEmittedUrls set from saved products that already emitted fast sold-out
    const fastEmittedUrls = new Set();
    for (const sp of Object.values(savedProducts)) {
      if (sp.fast_emitted && sp.product_url) fastEmittedUrls.add(sp.product_url);
    }

    // Check for restocks, sold-outs, and new products, and update products
    for (const [pid, product] of Object.entries(products)) {
      const savedProduct = savedProducts[pid];
      // Keep the last known price when a shop stops showing the price of a sold-out pen.
      if (savedProduct && !(product.price && product.price.amount != null) && savedProduct.price && savedProduct.price.amount != null) {
        product.price = savedProduct.price;
      }
      const wasAvailable = savedProduct?.available === true;
      const isAvailable = product.available === true;

      if (!savedProduct && silentNewSource(watch, savedWatch, product)) {
        // Newly watched source (watch.baseline_new_sources): first sight is a silent baseline, no new/restock event.
        if (isAvailable) product.in_stock_since = detectedAt;
        product.first_seen = detectedAt;
        product.baseline = true;
        updatedProducts[pid] = { ...product };
        continue;
      }
      if (!savedProduct) {
        // Variant never seen before
        if (isAvailable) {
          const isNewProduct = !knownProductUrls.has(product.product_url);
          const eventType = isNewProduct ? 'new' : 'restock';
          const eventId = `${eventType}-${watchId}-${pid}-${detectedAtCompact}`;
          const event = {
            id: eventId,
            type: eventType,
            maker_slug: watch.maker_slug || null,
            ...(watch.retailer ? makerFields(aliases, product, null, watch) : {}),
            watch_id: watchId,
            product_name: product.name,
            ...(product.preorder === true || titleIsPreorder(product.name) ? { preorder: true } : {}),
            product_url: product.url,
            detected_at: detectedAt,
            price: product.price,
            source_url: watch.url,
            product: product.product
          };
          newRestocks.unshift(event); // newest first
          product.in_stock_since = detectedAt;
          if (eventType === 'new' && product.listed_at && savedWatch.baselined_at) {
            const lt = Date.parse(product.listed_at);
            if (!isNaN(lt) && lt > Date.parse(savedWatch.baselined_at) && lt <= Date.parse(detectedAt)) {
              product.in_stock_since = new Date(lt).toISOString();
            }
          }
        } else {
          // Fast sold-out detection for newly seen unavailable variants
          const listedAt = product.listed_at;
          if (listedAt && savedWatch?.baselined_at) {
            const t = Date.parse(listedAt);
            const baselineTime = Date.parse(savedWatch.baselined_at);
            const nowTime = now.getTime();
            const windowStart = Math.max(baselineTime, nowTime - 48 * 3600 * 1000);
            if (!isNaN(t) && t <= nowTime && t > windowStart) {
              // Check if any variant of this product is available in current poll
              const productUrl = product.product_url;
              let anyAvailable = false;
              for (const p of Object.values(products)) {
                if (p.product_url === productUrl && p.available === true) {
                  anyAvailable = true;
                  break;
                }
              }
              if (!anyAvailable) {
                const price = product.price;
                const name = product.name || '';
                const productName = product.product || '';
                const excludeFast = /coming soon|preview|placeholder|draft/i;
                if (price && price.amount > 0 && !excludeFast.test(name) && !excludeFast.test(productName)) {
                  if (!fastEmittedUrls.has(productUrl)) {
                    const eventId = `soldout-${watchId}-${pid}-${detectedAtCompact}`;
                    const event = {
                      id: eventId,
                      type: 'sold_out',
                      maker_slug: watch.maker_slug || null,
                      ...(watch.retailer ? makerFields(aliases, product, null, watch) : {}),
                      watch_id: watchId,
                      product_name: product.name,
                      ...(product.preorder === true || titleIsPreorder(product.name) ? { preorder: true } : {}),
            ...(product.preorder === true || titleIsPreorder(product.name) ? { preorder: true } : {}),
                      product_url: product.url,
                      detected_at: detectedAt,
                      price: product.price,
                      source_url: watch.url,
                      product: product.product,
                      fast: true,
                      listed_at: new Date(t).toISOString()
                    };
                    newSoldOuts.unshift(event); // newest first
                    product.fast_emitted = true;
                    fastEmittedUrls.add(productUrl);
                  }
                }
              }
            }
          }
        }
      } else {
        // Existing variant: existing restock / sold_out logic
        if (!wasAvailable && isAvailable) {
          // Restock event
          const eventId = `restock-${watchId}-${pid}-${detectedAtCompact}`;
          const event = {
            id: eventId,
            type: 'restock',
            maker_slug: watch.maker_slug || null,
            ...(watch.retailer ? makerFields(aliases, product, null, watch) : {}),
            watch_id: watchId,
            product_name: product.name,
            ...(product.preorder === true || titleIsPreorder(product.name) ? { preorder: true } : {}),
            product_url: product.url,
            detected_at: detectedAt,
            price: product.price,
            source_url: watch.url,
            product: product.product
          };
          newRestocks.unshift(event); // newest first
          product.in_stock_since = detectedAt;
        } else if (wasAvailable && !isAvailable) {
          // Sold-out event
          const eventId = `soldout-${watchId}-${pid}-${detectedAtCompact}`;
          const event = {
            id: eventId,
            type: 'sold_out',
            maker_slug: watch.maker_slug || null,
            ...(watch.retailer ? makerFields(aliases, product, null, watch) : {}),
            watch_id: watchId,
            product_name: product.name,
            ...(product.preorder === true || titleIsPreorder(product.name) ? { preorder: true } : {}),
            product_url: product.url,
            detected_at: detectedAt,
            price: product.price,
            source_url: watch.url,
            product: product.product
          };
          const dur = soldOutDuration(savedProduct, detectedAt);
          if (dur) Object.assign(event, dur);
          newSoldOuts.unshift(event); // newest first
        } else if (wasAvailable && isAvailable) {
          // Stays in stock: preserve in_stock_since
          if (savedProduct.in_stock_since) product.in_stock_since = savedProduct.in_stock_since;
        }
      }
      if (savedProduct && savedProduct.qty_cart_at) product.qty_cart_at = savedProduct.qty_cart_at; // kept after sell-out for the 6h first-count dedupe
      if (savedProduct && wasAvailable && isAvailable) {
        for (const k of ['qty_cart', 'qty_cart_status', 'cart_pending']) if (savedProduct[k] !== undefined) product[k] = savedProduct[k];
      }
      // Preserve fast_emitted flag across polls
      if (savedProduct && savedProduct.fast_emitted) {
        product.fast_emitted = true;
      }
      updatedProducts[pid] = product;
    }

    const changed = JSON.stringify(updatedProducts) !== JSON.stringify(savedProducts);
    state[watchId] = {
      baselined_at: savedWatch.baselined_at,
      checked_at: changed ? checkedAt : savedWatch.checked_at,
      products: updatedProducts,
      ...(savedWatch.cart_meta ? { cart_meta: savedWatch.cart_meta } : {}),
      ...((watch.baseline_new_sources || []).length ? { baselined_sources: Array.from(new Set([...(savedWatch.baselined_sources || []), ...watch.baseline_new_sources])) } : (savedWatch.baselined_sources ? { baselined_sources: savedWatch.baselined_sources } : {})),
      ...(supplementalMemory || {})
    };
  }

  // Polite cached HTML quantity pass. It never throws, never touches availability or events, and mutates the same product records already stored in state.
  let qtyStats = null;
  if (qtyJobs.length > 0 && !DRY_RUN) {
    try {
      qtyStats = await runHtmlQtyPass(qtyJobs, { log: (m) => console.error(m) });
    } catch (e) {
      console.error('qty pass failed: ' + e.message);
    }
  }
  for (const job of qtyJobs) {
    if (!state[job.watchId]) continue;
    if (Object.keys(job.meta).length > 0) state[job.watchId].qty_meta = job.meta;
    else delete state[job.watchId].qty_meta;
  }

  // Cart-based stock counts (opt-in per shop via watch.cart_qty; every shop is disabled by default).
  // First count only on restock/new events, then a re-count every run while in stock. Never blocks alerts.
  let cartStats = null;
  if (!DRY_RUN) {
    try {
      cartStats = await runCartPass({ watches, state, events: newRestocks, log: (m) => console.error(m) });
    } catch (e) {
      console.error('cart pass failed: ' + e.message);
    }
  }

  // Write state file unless nothing changed (keeps scheduled runs from committing every time)
  const stateOut = JSON.stringify({ watches: state }, null, 2) + '\n';
  const statePrev = await readFile(STATE_FILE, 'utf8').catch(() => null);
  if (stateOut !== statePrev) {
    await writeJSON(STATE_FILE, { watches: state });
  }

  // Build stock_now snapshot for all watches
  const previousRestocksData = await readJSON(RESTOCKS_FILE, { updated: todayISO(), watch: [], restocks: [], stock_now: {} });
  const previousStockNow = previousRestocksData.stock_now || {};
  
  const stockNow = {};
  const nowISO = new Date().toISOString();
    
  for (const watch of watches) {
    const watchId = watch.id;
    const finalProducts = state[watchId]?.products || {};
    const inStockEntries = Object.entries(finalProducts).filter(([, p]) => p.available === true);
    let inStockItems = inStockEntries
      .map(([, p]) => ({ name: p.name, url: p.url, price: p.price, product: p.product || p.name, product_url: p.product_url || p.url, ...(watch.retailer ? makerFields(aliases, p, matchStats, watch) : {}), ...(typeof p.qty === 'number' ? { qty: p.qty } : {}), ...(typeof p.qty_variants === 'number' ? { qty_variants: p.qty_variants } : {}), ...(typeof p.variants_in_stock === 'number' ? { variants_in_stock: p.variants_in_stock } : {}), ...(typeof p.variants_total === 'number' ? { variants_total: p.variants_total } : {}), ...(typeof p.qty !== 'number' && typeof p.qty_cart === 'number' ? { qty: p.qty_cart, qty_variants: 1, qty_source: 'cart', qty_at: p.qty_cart_at } : {}), ...(p.preorder === true || titleIsPreorder(p.name) ? { preorder: true } : {}) }))
      .sort((a, b) => a.name.localeCompare(b.name));

    // Modern Fuel deduplication: same physical fountain pens listed under multiple product URLs.
    // Keep one row per pen, preferring the "/products/the-fountain-pen" product URL.
    if (watchId === 'modern-fuel') {
      const aluminumColors = ['Black', 'Orange', 'Purple', 'Red'];
      const metalNames = ['Studio Bronze', 'Titanium'];
      const kept = new Map(); // key -> item (the one we keep)
      const droppedUrls = new Set(); // product_urls of items we drop

      for (const item of inStockItems) {
        const url = item.product_url || item.url || '';
        const name = item.name || '';
        const product = item.product || name;

        // Detect aluminum color edition variants: variant title is just the color (e.g., "Black")
        // and product title contains "Aluminum Modern Fuel Fountain Pen Anodized Color Edition"
        const isAluminumColorEdition = /Aluminum Modern Fuel Fountain Pen Anodized Color Edition/i.test(product);
        // Detect "The Fountain Pen" aluminum variants: variant title like "Aluminum Black"
        const isTheFountainPenAluminum = /The Fountain Pen/i.test(product) && /Aluminum (Black|Orange|Purple|Red)/i.test(name);
        // Detect Studio Bronze / Titanium on "The Fountain Pen", "Fountain Pen", or "Modern Fuel Fountain Pen"
        const isMetalVariant = (/(The Fountain Pen|Fountain Pen|Modern Fuel Fountain Pen)/i.test(product) || /(The Fountain Pen|Fountain Pen|Modern Fuel Fountain Pen)/i.test(name))
          && (metalNames.some(m => new RegExp('\\b' + m.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&') + '\\b', 'i').test(name) || new RegExp('\\b' + m.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&') + '\\b', 'i').test(product)));

        let key = null;
        let isPreferred = false;

        if (isAluminumColorEdition) {
          // Match by color: variant title is the color
          const color = aluminumColors.find(c => new RegExp('\\b' + c + '\\b', 'i').test(name));
          if (color) key = 'aluminum-' + color.toLowerCase();
        } else if (isTheFountainPenAluminum) {
          // Match by color in "Aluminum Black" etc.
          const color = aluminumColors.find(c => new RegExp('Aluminum\\s+' + c, 'i').test(name));
          if (color) {
            key = 'aluminum-' + color.toLowerCase();
            isPreferred = /\/products\/the-fountain-pen/i.test(url);
          }
        } else if (isMetalVariant) {
          const metal = metalNames.find(m => new RegExp('\\b' + m.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&') + '\\b', 'i').test(name) || new RegExp('\\b' + m.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&') + '\\b', 'i').test(product));
          if (metal) {
            key = 'metal-' + metal.toLowerCase().replace(/\s+/g, '-');
            isPreferred = /\/products\/the-fountain-pen/i.test(url);
          }
        }

        if (key) {
          const existing = kept.get(key);
          if (!existing) {
            kept.set(key, item);
          } else if (isPreferred && !/\/products\/the-fountain-pen/i.test(existing.product_url || existing.url || '')) {
            // New item is preferred (has the-fountain-pen URL), drop the old one
            droppedUrls.add(existing.product_url || existing.url);
            kept.set(key, item);
          } else {
            // Keep existing, drop this one
            droppedUrls.add(url);
          }
        }
      }

      if (droppedUrls.size > 0) {
        inStockItems = inStockItems.filter(item => {
          const url = item.product_url || item.url || '';
          return !droppedUrls.has(url);
        });
      }
    }
      
    const prevSnapshot = previousStockNow[watchId];
    // Determine changed_at: keep previous if stock unchanged, else use current checked_at
    // We'll compare the new items (without changed_at) with previous items to detect stock changes
    const prevItems = prevSnapshot?.items || [];
    const stripQty = (arr) => (arr || []).map(({ qty, qty_variants, ...rest }) => rest);
    const itemsChanged = JSON.stringify(stripQty(inStockItems)) !== JSON.stringify(stripQty(prevItems));
    // Stock changed since the last saved snapshot -> stamp this check's time.
    const changedAt = !prevSnapshot || itemsChanged
      ? nowISO
      : (prevSnapshot.changed_at || nowISO);
      
    stockNow[watchId] = {
      label: watch.label,
      maker_slug: watch.maker_slug || null,
      retailer: !!watch.retailer,
      url: watch.url,
      baselined_at: state[watchId]?.baselined_at,
      ...(watch.stock_label ? { stock_label: watch.stock_label } : {}),
      ...(watch.short ? { short: watch.short } : {}),
      ...(watch.short_label ? { short_label: watch.short_label } : {}),
      ...(watch.hide_qty === true ? { hide_qty: true } : {}),
      changed_at: changedAt,
      in_stock: inStockItems.length,
      total: Object.keys(finalProducts).length,
      items: inStockItems
    };
  }
  
  // Also keep stock_now for watches that failed to fetch (not in state but in previous)
  for (const [watchId, prevSnapshot] of Object.entries(previousStockNow)) {
    // Watches removed from the watch list (e.g. merged into another watch) are not carried over.
    if (!(watchId in stockNow) && watches.some(w => w.id === watchId)) {
      stockNow[watchId] = prevSnapshot;
    }
  }
  
  // Append quantity points to data/qty-history.json on change or heartbeat (read-only sources and cart counts).
  if (!DRY_RUN) {
    try {
      const history = await readJSON(HISTORY_FILE, {});
      let historyChanged = false;
      // Quantity history of merged watches moves under the merged watch id.
      for (const [oldId, newId] of Object.entries(watchAliases)) {
        if (!history[oldId]) continue;
        history[newId] = Object.assign({}, history[oldId], history[newId] || {});
        delete history[oldId];
        historyChanged = true;
      }
      const nowMs = Date.now();
      for (const watch of watches) {
        if (!state[watch.id]) continue;
        const snap = stockNow[watch.id];
        if (!snap) continue;
        const byProduct = new Map();
        for (const item of snap.items) {
          const key = item.product || item.name;
          const g = byProduct.get(key) || { qty: 0, missing: false, cart: false };
          if (typeof item.qty === 'number' && item.qty > 0) g.qty += item.qty; else g.missing = true;
          if (item.qty_source === 'cart') g.cart = true;
          byProduct.set(key, g);
        }
        const method = watch.check?.method;
        for (const [key, g] of byProduct) {
          if (g.missing) continue;
          const src = g.cart ? 'c' : method === 'squarespace-collection-json' ? 'f' : watch.qty_source ? 'h' : 'j';
          if (appendQtyHistory(history, watch.id, key, g.qty, src, nowMs, HEARTBEAT_MS[src])) historyChanged = true;
        }
      }
      if (historyChanged) await writeFile(HISTORY_FILE, JSON.stringify(history) + '\n');
    } catch (e) {
      console.error('qty history failed: ' + e.message);
    }
  }
  
  // Check if stock_now content changed (comparing full objects including changed_at)
  const stockNowChanged = JSON.stringify(stockNow) !== JSON.stringify(previousStockNow);

  // C) Compute tracking_since (minimum baselined_at across all watches)
  let trackingSince = null;
  for (const w of Object.values(state)) {
    if (w.baselined_at) {
      if (!trackingSince || w.baselined_at < trackingSince) {
        trackingSince = w.baselined_at;
      }
    }
  }
  const trackingSinceChanged = trackingSince !== previousRestocksData.tracking_since;

  // Determine if we need to write restocks.json
  const hasNewEvents = newRestocks.length > 0 || newSoldOuts.length > 0;
  const shouldWriteRestocks = hasNewEvents || stockNowChanged || trackingSinceChanged;
  
  let publicData = null;
  if (shouldWriteRestocks) {
    // Prune events older than RETENTION_DAYS
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - RETENTION_DAYS);
    const cutoffISO = cutoff.toISOString();
    const allRestocks = [...newRestocks, ...newSoldOuts, ...existingRestocks]
      .filter(e => e.detected_at >= cutoffISO)
      .map(e => (watchAliases[e.watch_id] ? { ...e, watch_id: watchAliases[e.watch_id] } : e))
      .filter(e => !eventExcluded(e))
      .map(e => (e.preorder !== true && titleIsPreorder(e.product_name) ? { ...e, preorder: true } : e));
    const updatedDate = hasNewEvents ? todayISO() : restocksData.updated;
    // Public data: only pens whose maker is on the Maker Map (makers.json), via the single publish gate.
    // Fails closed: if the policy can't load, nothing is written, the state saved above is put back, and
    // the run exits with an error, so the next run detects the same restock events again.
    try {
      publicData = await gateRestocks({
        updated: updatedDate,
        tracking_since: trackingSince,
        watch: restocksData.watch,
        stock_now: stockNow,
        restocks: allRestocks
      }, { log: (m) => console.error(m) });
    } catch (e) {
      if (!DRY_RUN) {
        if (statePrev === null) await rm(STATE_FILE, { force: true });
        else await writeFile(STATE_FILE, statePrev, 'utf8');
      }
      console.error('Map-only gate failed, public data/restocks.json not written: ' + (e && e.message));
      process.exit(1);
    }
    if (!DRY_RUN) await writeJSON(RESTOCKS_FILE, publicData);
  }

  // Sold-fast history: persist sold-fast items derived from qty history and public restocks.
  if (!DRY_RUN) {
    try {
      const history = await readJSON(HISTORY_FILE, {});
      const restocksData = publicData || previousRestocksData;
      const previousSoldFast = await readJSON(SOLD_FAST_HISTORY_FILE, []);
      const nowMs = Date.now();
      const result = updateSoldFastHistory({ history, restocks: restocksData, previous: previousSoldFast, nowMs });
      if (result.updated) {
        await writeFile(SOLD_FAST_HISTORY_FILE, JSON.stringify(result.items) + '\n');
      }
    } catch (e) {
      console.error('sold fast history failed: ' + e.message);
    }
  }

  // Build and write public data/stock-images.json strictly from gated public data (map-only).
  try {
    const gatedForImages = publicData || await gateRestocks(previousRestocksData);
    const existingStockImages = await readJSON(STOCK_IMAGES_FILE, { updated: todayISO(), images: {} });
    const nextStockImages = buildPublicStockImages(gatedForImages, existingStockImages.images || {}, freshImages, todayISO());
    if (JSON.stringify(nextStockImages.images) !== JSON.stringify(existingStockImages.images || {})) {
      if (!DRY_RUN) await writeJSON(STOCK_IMAGES_FILE, nextStockImages);
    }
  } catch (e) {
    console.error('Stock images update skipped (map-only gate): ' + (e && e.message));
  }

  if (matchStats.total > 0) {
    console.log('Retailer brand match: ' + matchStats.matched + '/' + matchStats.total + ' items matched to Maker Map makers');
    if (matchStats.unreviewed.size > 0) {
      console.log('Unreviewed retailer brands (add to the alias JSON): ' + [...matchStats.unreviewed].map(([b,n]) => b + ' (' + n + ')').join(', '));
    }
  }

  // Prepare output
  const output = {
    checked: totalChecked,
    baselined,
    new_restocks: newRestocks.map(e => ({
      type: e.type,
      maker_slug: e.maker_slug,
      product_name: e.product_name,
      product_url: e.product_url
    })),
    new_sold_outs: newSoldOuts.map(e => ({
      maker_slug: e.maker_slug,
      product_name: e.product_name,
      product_url: e.product_url
    })),
    in_stock_now: inStockNow,
    errors,
    qty_pass: qtyStats,
    cart_pass: cartStats
  };

  console.log(JSON.stringify(output));
  process.exit(0);
}

// Shopify quantity JSON for one product: try /products/<handle>.js, and if that fails
// (non-OK such as 404, network error, invalid JSON) or has no variants array, fall back to
// /products/<handle>.json (which wraps the product as { product: { variants: [...] } }).
// Returns the product object with a variants array, or null if both fail.
export async function fetchShopifyQtyJson(origin, handle, fetchJson = fetchWithTimeout) {
  const h = encodeURIComponent(handle);
  try {
    const pj = await fetchJson(`${origin}/products/${h}.js`);
    if (Array.isArray(pj?.variants)) return pj;
  } catch {
    // fall through to .json
  }
  try {
    const pj = await fetchJson(`${origin}/products/${h}.json`);
    if (Array.isArray(pj?.product?.variants)) return pj.product;
  } catch {
    // both failed
  }
  return null;
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  main().catch(e => {
    console.error(e);
    process.exit(1);
  });
}
