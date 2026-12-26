// Pure thumbnail URL extractors and public map-only image map builder for Stock Watch.
// Zero extra HTTP requests: every extractor reads image URLs already present in the
// response fetched by tools/check-restocks.mjs.

function decodeEntities(str) {
  return String(str || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

export function normalizeHttpsUrl(raw, baseUrl = null) {
  if (!raw || typeof raw !== 'string') return null;
  let s = decodeEntities(raw).trim();
  if (!s || /^data:/i.test(s) || /^javascript:/i.test(s)) return null;
  if (s.startsWith('//')) s = 'https:' + s;
  let u;
  try {
    u = baseUrl ? new URL(s, baseUrl) : new URL(s);
  } catch {
    return null;
  }
  if (u.protocol === 'http:') u.protocol = 'https:';
  if (u.protocol !== 'https:') return null;
  return u;
}

// 1. Shopify (collection products.json + product .js)
// Normalizes to https: and appends/sets width=400.
export function extractShopifyImage(product, variant = null) {
  const candidates = [
    variant && variant.featured_image && typeof variant.featured_image === 'object' ? variant.featured_image.src : variant && variant.featured_image,
    product && Array.isArray(product.images) && product.images[0] ? (typeof product.images[0] === 'string' ? product.images[0] : product.images[0].src) : null,
    product && product.image ? (typeof product.image === 'string' ? product.image : product.image.src) : null,
    product && product.featured_image ? (typeof product.featured_image === 'string' ? product.featured_image : product.featured_image.src) : null,
  ];
  for (const c of candidates) {
    const u = normalizeHttpsUrl(c);
    if (!u) continue;
    u.searchParams.set('width', '400');
    return u.toString();
  }
  return null;
}

// 2. Squarespace (?format=json)
// Uses top-level assetUrl only when it is an image (not application/octet-stream/non-image),
// otherwise falls back to the first image entry in item.items[], with ?format=500w.
function isSquarespaceImage(entry) {
  if (!entry || typeof entry.assetUrl !== 'string' || !entry.assetUrl.trim()) return false;
  if (/^image\//i.test(entry.contentType || '')) return true;
  if (/\.(jpe?g|png|webp|gif)(\?|$)/i.test(entry.assetUrl)) return true;
  return false;
}

export function extractSquarespaceImage(item) {
  if (!item || typeof item !== 'object') return null;
  let raw = null;
  if (isSquarespaceImage(item)) {
    raw = item.assetUrl;
  } else if (Array.isArray(item.items)) {
    const found = item.items.find(isSquarespaceImage);
    if (found) raw = found.assetUrl;
  }
  const u = normalizeHttpsUrl(raw);
  if (!u) return null;
  u.searchParams.set('format', '500w');
  return u.toString();
}

// 3. BigCommerce category HTML (Monkey Edge, PVK, EKnives, EDC Lifestyle)
// Prefers data-src over src, skips loading.svg / data: placeholders, and normalizes
// stencil sizes to ~400-500px when too small or oversized.
function isPlaceholderSrc(src) {
  if (!src) return true;
  const s = String(src).trim();
  if (!s || /^data:/i.test(s)) return true;
  if (/loading\.svg/i.test(s) || /placeholder\.(svg|png|gif)/i.test(s)) return true;
  return false;
}

export function extractBigCommerceImage(cardHtml, baseUrl) {
  if (!cardHtml) return null;
  const imgs = cardHtml.match(/<img\b[^>]*>/gi) || [];
  for (const tag of imgs) {
    const ds = tag.match(/\bdata-src="([^"]+)"/i);
    const s = tag.match(/\bsrc="([^"]+)"/i);
    let raw = null;
    if (ds && !isPlaceholderSrc(ds[1])) raw = ds[1];
    else if (s && !isPlaceholderSrc(s[1])) raw = s[1];
    if (!raw) continue;
    const u = normalizeHttpsUrl(raw, baseUrl);
    if (!u) continue;
    // Normalize BigCommerce stencil path sizes so thumbnails are crisp (~400-500px) without being huge.
    u.pathname = u.pathname.replace(/\/images\/stencil\/(\d+)w\//i, (_, w) => {
      const n = Number(w);
      return (n < 320 || n > 640) ? '/images/stencil/500w/' : `/images/stencil/${n}w/`;
    });
    u.pathname = u.pathname.replace(/\/images\/stencil\/(\d+)x(\d+)\//i, (_, w, h) => {
      const nw = Number(w), nh = Number(h);
      if (nw < 300 || nw > 640) return '/images/stencil/500x500/';
      return `/images/stencil/${nw}x${nh}/`;
    });
    return u.toString();
  }
  return null;
}

// 4. DLT Trading pens JSON feed
// Bumps BigCommerce .190.250.jpg thumbnails to .500.500.jpg (returns 500x333).
export function extractDltImage(product) {
  if (!product || typeof product.image !== 'string') return null;
  const u = normalizeHttpsUrl(product.image, 'https://www.dlttrading.com');
  if (!u) return null;
  u.pathname = u.pathname.replace(/\.\d+\.\d+\.(jpe?g|png|webp)$/i, '.500.500.$1');
  return u.toString();
}

// 5. Arizona Custom Knives search HTML
// Reads data-src on lazy <img> (medium 420x280), falling back to src.
export function extractAckImage(cardHtml, baseUrl = 'https://www.arizonacustomknives.com/') {
  if (!cardHtml) return null;
  const imgs = cardHtml.match(/<img\b[^>]*>/gi) || [];
  for (const tag of imgs) {
    const ds = tag.match(/\bdata-src="([^"]+)"/i);
    const s = tag.match(/\bsrc="([^"]+)"/i);
    const raw = (ds && !isPlaceholderSrc(ds[1])) ? ds[1] : ((s && !isPlaceholderSrc(s[1])) ? s[1] : null);
    if (!raw) continue;
    const u = normalizeHttpsUrl(raw, baseUrl);
    if (u) return u.toString();
  }
  return null;
}

// 6. Miva category HTML (African Sporting Creations)
// Resolves relative <img> src against the page's <base href=".../mm5/"> tag.
export function extractMivaBaseUrl(pageHtml, fallbackUrl) {
  const m = /<base\b[^>]*\bhref="([^"]+)"/i.exec(pageHtml || '');
  if (m) {
    try {
      return new URL(decodeEntities(m[1]), fallbackUrl).toString();
    } catch {
      // fall through
    }
  }
  return fallbackUrl;
}

export function extractMivaImage(tileHtml, pageHtml, catUrl) {
  if (!tileHtml) return null;
  const m = /<img\b[^>]*\bsrc="([^"]+)"/i.exec(tileHtml);
  if (!m || isPlaceholderSrc(m[1])) return null;
  const base = extractMivaBaseUrl(pageHtml, catUrl);
  const u = normalizeHttpsUrl(m[1], base);
  return u ? u.toString() : null;
}

export function extractMivaCategoryImages(pageHtml, catUrl) {
  const map = new Map();
  if (!pageHtml) return map;
  const base = new URL(catUrl);
  const re = /<a\b[^>]*data-mm-linktype="product-list-link"[^>]*>[\s\S]*?<\/a>/gi;
  let m;
  while ((m = re.exec(pageHtml)) !== null) {
    const whole = m[0];
    const hrefM = /\bhref="([^"]+)"/i.exec(whole);
    if (!hrefM) continue;
    let url;
    try { url = new URL(decodeEntities(hrefM[1]), base); } catch { continue; }
    if (url.host !== base.host) continue;
    url.hash = '';
    const img = extractMivaImage(whole, pageHtml, catUrl);
    if (img) map.set(url.toString(), img);
  }
  return map;
}

export function stripQueryAndHash(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const u = new URL(rawUrl);
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return rawUrl;
  }
}

// Collect all allowed public product URLs from ALREADY-GATED public restocks.json data.
export function collectAllowedPublicUrls(publicData) {
  const allowed = new Set();
  if (!publicData || typeof publicData !== 'object') return allowed;
  for (const snap of Object.values(publicData.stock_now || {})) {
    for (const it of (snap && snap.items) || []) {
      if (it && it.product_url) allowed.add(it.product_url);
      if (it && it.url) allowed.add(it.url);
    }
  }
  for (const ev of publicData.restocks || []) {
    if (ev && ev.product_url) allowed.add(ev.product_url);
  }
  return allowed;
}

// Build the public stock-images.json payload strictly from gated publicData:
// - Never includes any URL not present in gated publicData (map-only guarantee).
// - Preserves existing images for sold-out events still in publicData.restocks
//   or watches that temporarily failed on this run.
// - Prunes URLs no longer referenced in stock_now or restocks.
export function buildPublicStockImages(publicData, existingImages = {}, freshImages = new Map(), updated = '') {
  const allowed = collectAllowedPublicUrls(publicData);
  const getFresh = (url) => {
    if (freshImages instanceof Map) {
      return freshImages.get(url) || freshImages.get(stripQueryAndHash(url)) || null;
    }
    if (freshImages && typeof freshImages === 'object') {
      return freshImages[url] || freshImages[stripQueryAndHash(url)] || null;
    }
    return null;
  };
  const existing = (existingImages && typeof existingImages === 'object') ? existingImages : {};
  const entries = [];
  for (const url of allowed) {
    const img = getFresh(url) || existing[url] || existing[stripQueryAndHash(url)] || null;
    if (img && typeof img === 'string') {
      entries.push([url, img]);
    }
  }
  entries.sort((a, b) => a[0].localeCompare(b[0]));
  const images = {};
  for (const [k, v] of entries) images[k] = v;
  return { updated, images };
}
