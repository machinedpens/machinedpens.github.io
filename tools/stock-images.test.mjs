import assert from 'node:assert/strict';
import {
  extractShopifyImage,
  extractSquarespaceImage,
  extractBigCommerceImage,
  extractDltImage,
  extractAckImage,
  extractMivaImage,
  buildPublicStockImages,
} from './stock-images.mjs';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('  ok:', name);
}

console.log('stock-images.test.mjs');

test('Shopify collection: normalizes https and sets width=400', () => {
  const img = extractShopifyImage({
    images: [{ src: 'http://cdn.shopify.com/s/files/1/0001/files/pen.jpg?v=12345' }],
  });
  assert.equal(img, 'https://cdn.shopify.com/s/files/1/0001/files/pen.jpg?v=12345&width=400');
});

test('Shopify product .js: handles protocol-relative featured_image and variant image', () => {
  const img1 = extractShopifyImage({
    featured_image: '//therightchoicepaintingcompany.com/cdn/shop/products/ti.jpg?v=99',
  });
  assert.equal(img1, 'https://therightchoicepaintingcompany.com/cdn/shop/products/ti.jpg?v=99&width=400');

  const img2 = extractShopifyImage(
    { images: [{ src: 'https://shop.example/a.jpg' }] },
    { featured_image: { src: '//shop.example/variant.jpg' } }
  );
  assert.equal(img2, 'https://shop.example/variant.jpg?width=400');
});

test('Squarespace: uses top-level image assetUrl with format=500w', () => {
  const img = extractSquarespaceImage({
    contentType: 'image/jpeg',
    assetUrl: 'https://images.squarespace-cdn.com/content/v1/abc/pen.jpg',
    items: [],
  });
  assert.equal(img, 'https://images.squarespace-cdn.com/content/v1/abc/pen.jpg?format=500w');
});

test('Squarespace: skips non-image octet-stream assetUrl and falls back to items[]', () => {
  const img = extractSquarespaceImage({
    contentType: 'application/octet-stream',
    assetUrl: 'https://static1.squarespace.com/static/5ece/63ce/6b06/1795567786788/',
    items: [
      { contentType: 'application/octet-stream', assetUrl: 'https://static1.squarespace.com/static/bad/' },
      { contentType: 'image/jpeg', assetUrl: 'https://images.squarespace-cdn.com/content/v1/5ece/413U.jpg' },
    ],
  });
  assert.equal(img, 'https://images.squarespace-cdn.com/content/v1/5ece/413U.jpg?format=500w');
});

test('BigCommerce HTML: prefers data-src and skips loading.svg placeholder', () => {
  const edcCard = `<li class="product"><img class="card-image lazyload" src="https://cdn11.bigcommerce.com/s-dff/stencil/abc/img/loading.svg" data-src="https://cdn11.bigcommerce.com/s-dff/images/stencil/300x300/products/1/2/pen.jpg?c=2" alt="Pen"></li>`;
  assert.equal(
    extractBigCommerceImage(edcCard, 'https://www.edclifestyle.com/'),
    'https://cdn11.bigcommerce.com/s-dff/images/stencil/300x300/products/1/2/pen.jpg?c=2'
  );
});

test('BigCommerce HTML: uses src when no data-src and normalizes tiny stencil widths', () => {
  const meCard = `<li class="product"><img src="https://cdn11.bigcommerce.com/s-adm/images/stencil/500x659/products/50/61/pen.jpg?c=1" alt="Pen"></li>`;
  assert.equal(
    extractBigCommerceImage(meCard, 'https://monkeyedge.com/'),
    'https://cdn11.bigcommerce.com/s-adm/images/stencil/500x659/products/50/61/pen.jpg?c=1'
  );
  const tinyCard = `<li class="product"><img src="https://cdn11.bigcommerce.com/s-adm/images/stencil/80w/products/50/61/pen.jpg?c=1" alt="Pen"></li>`;
  assert.equal(
    extractBigCommerceImage(tinyCard, 'https://monkeyedge.com/'),
    'https://cdn11.bigcommerce.com/s-adm/images/stencil/500w/products/50/61/pen.jpg?c=1'
  );
});

test('DLT JSON: bumps .190.250.jpg thumbnail to .500.500.jpg', () => {
  const img = extractDltImage({
    image: 'https://cdn11.bigcommerce.com/s-t7tzgd0/products/178862/images/675920/7R504224__00974.1783365403.190.250.jpg?c=2',
  });
  assert.equal(
    img,
    'https://cdn11.bigcommerce.com/s-t7tzgd0/products/178862/images/675920/7R504224__00974.1783365403.500.500.jpg?c=2'
  );
});

test('ACK HTML: reads data-src from lazy img', () => {
  const ackCard = `<article class="item"><img class="lazy" data-src="https://cdn.arizonacustomknives.com/images/products/medium/1794847402-1162.jpg" alt="Pen" /></article>`;
  assert.equal(
    extractAckImage(ackCard),
    'https://cdn.arizonacustomknives.com/images/products/medium/1794847402-1162.jpg'
  );
});

test('Miva HTML: resolves relative img src against <base href=".../mm5/">', () => {
  const pageHtml = `<html><head><base href="https://www.africansportingcreations.com/mm5/" /></head><body>
    <a data-mm-linktype="product-list-link" href="https://www.africansportingcreations.com/assegai-mini.html" title="Assegai Mini">
      <img src="graphics/00000001/8/assegai-mini_255x149.jpg" alt="Assegai Mini" />
      <p>Assegai Mini<br><small>Arno Bernard</small><strong>$190</strong></p>
    </a></body></html>`;
  const img = extractMivaImage(pageHtml, pageHtml, 'https://www.africansportingcreations.com/assegai-pens.html');
  assert.equal(img, 'https://www.africansportingcreations.com/mm5/graphics/00000001/8/assegai-mini_255x149.jpg');

});

test('buildPublicStockImages: enforces map-only public URLs, preserves sold-out, prunes stale', () => {
  const gatedPublicData = {
    stock_now: {
      'tactile-turn': {
        items: [{ url: 'https://tactileturn.com/products/bolt', product_url: 'https://tactileturn.com/products/bolt' }],
      },
    },
    restocks: [
      { type: 'sold_out', product_url: 'https://tactileturn.com/products/sold-pen' },
    ],
  };
  const existing = {
    'https://tactileturn.com/products/sold-pen': 'https://cdn.shopify.com/sold.jpg?width=400',
    'https://tactileturn.com/products/old-pruned-pen': 'https://cdn.shopify.com/old.jpg?width=400',
    'https://private-shop.example/products/secret': 'https://cdn.example/secret.jpg',
  };
  const fresh = new Map([
    ['https://tactileturn.com/products/bolt', 'https://cdn.shopify.com/bolt.jpg?width=400'],
    ['https://off-map-maker.example/products/nope', 'https://cdn.example/nope.jpg'],
  ]);
  const out = buildPublicStockImages(gatedPublicData, existing, fresh, '2026-12-26');
  assert.deepEqual(out, {
    updated: '2026-12-26',
    images: {
      'https://tactileturn.com/products/bolt': 'https://cdn.shopify.com/bolt.jpg?width=400',
      'https://tactileturn.com/products/sold-pen': 'https://cdn.shopify.com/sold.jpg?width=400',
    },
  });
});

console.log(`All ${passed} stock-images tests passed.`);
