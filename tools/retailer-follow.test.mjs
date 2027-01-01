
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../push-worker/src/index.js';
import { createKv, makeEnv, setVapid, ORIGIN, ACCESS_CODE } from './test-harness.mjs';
import { keepRetailerListing, isNonPenListing } from './retailer-pen-filter.mjs';
import { loadPolicy } from './map-only.mjs';

let vapid, clientKeys;
const b64url = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
before(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  vapid = { publicKey: b64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))), privateKey: jwk.d };
  setVapid(vapid);
  const c = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  clientKeys = { p256dh: b64url(new Uint8Array(await crypto.subtle.exportKey('raw', c.publicKey))), auth: b64url(crypto.getRandomValues(new Uint8Array(16))) };
});
function call(env, path, body, auth) {
  const headers = { Origin: ORIGIN, 'Content-Type': 'application/json' };
  if (auth) headers.Authorization = auth;
  return worker.fetch(new Request('https://worker.test' + path, { method: 'POST', headers, body: JSON.stringify(body) }), env);
}
const sub = (n, extra) => ({ subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/' + n, keys: clientKeys }, accessCode: ACCESS_CODE, retailers: false, makers: [], ...extra });

test('retailer follows: retailer-only subscribe, omitted list keeps choices, index cleanup', async () => {
  const kv = createKv();
  const env = makeEnv(kv);
  let res = await call(env, '/subscribe', sub('a', { followedRetailers: ['urbanedc'] }));
  assert.equal(res.status, 200, await res.clone().text());
  const ridx = [...kv.dump().keys()].filter((k) => k.startsWith('ridx:'));
  assert.deepEqual(ridx, ['ridx:urbanedc']);
  // Older page re-subscribes without the field: followed list is kept.
  res = await call(env, '/subscribe', sub('a', { makers: ['autmog'] }));
  assert.equal(res.status, 200);
  const subKey = [...kv.dump().keys()].find((k) => k.startsWith('sub:'));
  assert.deepEqual(JSON.parse(kv.dump().get(subKey)).followedRetailers, ['urbanedc']);
  // Too many retailers rejected.
  res = await call(env, '/subscribe', sub('b', { followedRetailers: ['a1', 'b2', 'c3', 'd4'] }));
  assert.equal(res.status, 400);
  // Nothing selected at all rejected.
  res = await call(env, '/subscribe', sub('c', {}));
  assert.equal(res.status, 400);
  // Unsubscribe clears retailer index.
  const endpoint = 'https://fcm.googleapis.com/fcm/send/a';
  res = await call(env, '/unsubscribe', { endpoint });
  assert.equal(res.status, 200);
  assert.equal([...kv.dump().keys()].filter((k) => k.startsWith('ridx:')).length, 0);
});

test('retailer follows: notify reaches followers and skips pens already sent as maker alerts', async () => {
  const kv = createKv();
  const env = makeEnv(kv);
  await call(env, '/subscribe', sub('r', { followedRetailers: ['urbanedc'] }));
  await call(env, '/subscribe', sub('m', { makers: ['magnus-pens'], followedRetailers: ['urbanedc'] }));
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { sent.push(String(url)); return new Response('', { status: 201 }); };
  try {
    const secret = env.NOTIFY_SECRET;
    let res = await call(env, '/notify', { batches: [
      { key: 'magnus-pens|retailer', maker: 'magnus-pens', source: 'retailer', has_direct_shop: true, title: 'Magnus Pens: new pen in stock', body: 'Pen', url: '/stock-watch/', tag: 'maker-magnus-pens', events: ['e1'] },
      { key: 'urbanedc|followed_retailer', maker: 'urbanedc', source: 'followed_retailer', has_direct_shop: false, title: 'Urban EDC: 2 pens in stock', body: 'Pen', url: '/retailers/urbanedc/', tag: 'retailer-urbanedc', events: ['e1', 'e2'] },
    ], cursor: null }, 'Bearer ' + secret);
    assert.equal(res.status, 200, await res.clone().text());
    const out = await res.json();
    // r gets the retailer alert; m gets the maker alert only (e1 already covered, e2 remains -> still sent once).
    assert.equal(sent.length, 2, JSON.stringify(out));
  } finally { globalThis.fetch = realFetch; }
});

test('retailer filter rejects knives, parts, and compatibility mentions; keeps map-maker pens', async () => {
  const policy = await loadPolicy();
  const w = { id: 'penchetta', retailer: true };
  const keep = (title, brand) => keepRetailerListing(policy, { name: title, product: title, brand }, w);
  assert.equal(keep('MachineWise Sonora Button Lock Folding Knife', 'MachineWise'), false);
  assert.equal(keep('Tactile Turn Pocket Clip - Titanium', 'Tactile Turn'), false);
  assert.equal(keep('Schmidt EasyFlow 9000 Refill', 'Tactile Turn'), false);
  assert.equal(keep('Leather sleeve fits Tactile Turn pens', 'Tactile Turn'), false);
  assert.equal(keep('Titanium pen compatible with Tactile Turn', ''), false);
  assert.equal(keep('Microtech Siphon II Pen Stainless', 'Microtech Knives'), false);
  assert.equal(keep('Some Pen', 'Unknown Brand'), false);
  assert.equal(keep('Digital Gift Card', 'Tactile Turn'), false);
  assert.equal(keep('Tactile Turn Bolt Action Pen', 'Tactile Turn'), true);
  assert.equal(keep('URBAN x Magnus Titanium Bolt-Action Pen', 'MagnusX'), true);
  assert.equal(keep('Heretic Knives Maverick Customs Scribe Flipper Green Pen', 'Heretic Knives'), true);
  assert.equal(isNonPenListing('Nottingham TiButton Pen w/ Milled Clip'), false);
});

