import { readFileSync, writeFileSync, existsSync } from 'fs';
import { resolve } from 'path';

const SHOPIFY_URL = 'https://www.autmog.com/collections/currently-available/products.json';
const LIMIT = 250;
const DATA_PATH = resolve('mogswipe/data.json');

// Keywords for trait categorization (checked in order)
const CATEGORIES = [
  { name: 'refill', keywords: ['refill', 'energel', 'zento', 'ohto', 'sarasa', 'sxr', 'parker', 'g2', 'needlepoint', 'gel', 'juice up', 'schmidt', 'acro', 'signo', 'rollerball'] },
  { name: 'nose', keywords: ['nose', 'bevel', 'conical', 'cone', 'round', 'tip', 'stepped'] },
  { name: 'mechanism', keywords: ['mechanism', 'button', 'click', 'twist', 'bolt', 'action'] },
  { name: 'material', keywords: ['titanium', '6al-4v', 'zirconium', 'zirc', 'damascus', 'copper', 'brass', 'bronze', 'aluminum', 'timascus', 'anodized', 'mokuti'] },
  { name: 'body', keywords: ['recessed', 'body', 'smooth', 'grip', 'groove', 'rings'] },
  { name: 'other', keywords: [] } // catch-all
];

function categorizeTrait(label) {
  const lower = label.toLowerCase();
  for (const cat of CATEGORIES) {
    if (cat.name === 'other') return 'other';
    for (const kw of cat.keywords) {
      if (lower.includes(kw)) return cat.name;
    }
  }
  return 'other';
}

function extractTraitsFromTitle(title) {
  const segments = title.split(' - ').map(s => s.trim()).filter(Boolean);
  if (segments.length === 0) return { name: '', traits: [] };

  // First segment = short name
  let name = segments[0];
  // Remove *PRE-ORDER* / Pre Order text
  name = name.replace(/\*?\s*PRE-?ORDER\s*\*?/gi, '').trim();

  const traits = [];

  // Style traits from name
  // Clipless or Clip (also "With Clip")
  if (/\bclipless\b/i.test(name)) {
    traits.push({ label: 'Clipless', category: 'style' });
  } else if (/\bclip\b/i.test(name) || /\bwith clip\b/i.test(name)) {
    traits.push({ label: 'Clip', category: 'style' });
  }
  // Click, Twist, Bolt
  if (/\bclick\b/i.test(name)) {
    traits.push({ label: 'Click', category: 'mechanism' });
  } else if (/\btwist\b/i.test(name)) {
    traits.push({ label: 'Twist', category: 'mechanism' });
  } else if (/\bbolt\b/i.test(name)) {
    traits.push({ label: 'Bolt', category: 'mechanism' });
  }
  // Leading number = Size
  const sizeMatch = name.match(/^(\d+)\b/);
  if (sizeMatch) {
    traits.push({ label: `Size ${sizeMatch[1]}`, category: 'size' });
  }

  // Remaining segments = traits
  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i];
    // Drop Pre Order segments
    if (/^[\s*]*pre[- ]?order[\s*]*$/i.test(seg)) continue;

    const label = seg.replace(/\s+/g, ' ').trim();
    if (!label) continue;

    // A later segment that is just "Clipless" is a mechanism/style trait
    if (/^clipless$/i.test(label)) { traits.push({ label: 'Clipless', category: 'style' }); continue; }
    // A later segment that is only about a clip ("Brass Clip") -> other
    if (/\bclip\b/i.test(label) && !/\bclipless\b/i.test(label)) { traits.push({ label, category: 'other' }); continue; }

    const category = categorizeTrait(label);
    traits.push({ label, category });
  }

  return { name, traits };
}

async function fetchAllProducts() {
  const allProducts = [];
  let page = 1;

  while (true) {
    const url = `${SHOPIFY_URL}?limit=${LIMIT}&page=${page}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to fetch page ${page}: ${res.status}`);
    const data = await res.json();
    const products = data.products || [];
    if (products.length === 0) break;
    allProducts.push(...products);
    page++;
  }

  return allProducts;
}

function processProduct(shopifyProduct) {
  const images = (shopifyProduct.images || [])
    .map(img => img.src)
    .filter(Boolean)
    .slice(0, 6);

  if (images.length === 0) return null;

  // Skip accessories
  const title = shopifyProduct.title || '';
  if (title.includes('Pen Tray') || title === 'Pen Clips') return null;

  const { name, traits } = extractTraitsFromTitle(title);

  // published_at from Shopify, fallback to created_at
  const published = shopifyProduct.published_at || shopifyProduct.created_at;

  return {
    id: shopifyProduct.id,
    name,
    url: `https://www.autmog.com/products/${shopifyProduct.handle}`,
    images,
    traits,
    published
  };
}

function productsEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const pa = a[i];
    const pb = b[i];
    if (pa.id !== pb.id) return false;
    if (pa.name !== pb.name) return false;
    if (pa.url !== pb.url) return false;
    if (pa.published !== pb.published) return false;
    if (pa.images.length !== pb.images.length) return false;
    for (let j = 0; j < pa.images.length; j++) {
      if (pa.images[j] !== pb.images[j]) return false;
    }
    if (pa.traits.length !== pb.traits.length) return false;
    for (let j = 0; j < pa.traits.length; j++) {
      if (pa.traits[j].label !== pb.traits[j].label) return false;
      if (pa.traits[j].category !== pb.traits[j].category) return false;
    }
  }
  return true;
}

async function main() {
  console.log('Fetching products from Shopify...');
  const shopifyProducts = await fetchAllProducts();
  console.log(`Fetched ${shopifyProducts.length} products`);

  const processed = shopifyProducts
    .map(processProduct)
    .filter(Boolean)
    .sort((a, b) => new Date(b.published) - new Date(a.published));

  // De-dupe relistings (keep newest). Same slug ignoring "pre-order"/trailing "-N", or same
  // name+traits where the group includes a pre-order or "-N" relisting.
  const slugOf = p => (p.url.split('/products/')[1] || p.url).split('?')[0];
  const norm = s => s.replace(/(^|-)pre-order(?=-|$)/g, '').replace(/^-+/, '').replace(/-\d+$/, '');
  const relist = s => /pre-order/.test(s) || /-\d+$/.test(s);
  const groups = new Map();
  for (const p of processed) {
    const k = p.name.trim().toLowerCase() + '|' + JSON.stringify(p.traits).toLowerCase();
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  const drop = new Set();
  for (const g of groups.values()) {
    if (g.length > 1 && g.some(p => relist(slugOf(p)))) g.slice(1).forEach(p => drop.add(p));
  }
  const seen = new Set();
  const deduped = processed.filter(p => {
    if (drop.has(p)) return false;
    const k = norm(slugOf(p));
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  console.log(`Removed ${processed.length - deduped.length} duplicate listings`);
  processed.length = 0; processed.push(...deduped);

  console.log(`Processed ${processed.length} valid products`);

  // Load existing data to compare
  let existingProducts = [];
  if (existsSync(DATA_PATH)) {
    try {
      const existing = JSON.parse(readFileSync(DATA_PATH, 'utf8'));
      existingProducts = existing.products || [];
    } catch (e) {
      console.warn('Could not parse existing data.json, will overwrite');
    }
  }

  if (productsEqual(processed, existingProducts)) {
    console.log('Product list unchanged, skipping write');
    return;
  }

  const output = {
    generated: new Date().toISOString(),
    products: processed
  };

  writeFileSync(DATA_PATH, JSON.stringify(output));
  console.log(`Wrote ${DATA_PATH} with ${processed.length} products`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
