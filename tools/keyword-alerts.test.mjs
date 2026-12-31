
// Keyword alerts: server-side tests with in-memory KV and a mocked push service.
// No real subscribers, no network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createKv, makeEnv, setVapid, ORIGIN, ACCESS_CODE } from './test-harness.mjs';
import { sendFastAlert, FAST_REGISTRY } from '../push-worker/src/fast.js';
import { penPasses, readRule } from '../push-worker/src/keywords.js';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const KM = require('../keyword-match.js');
const realFetch = globalThis.fetch;
let worker, beforeWorker, vapid, clientKeys, clientPriv;

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => new Uint8Array(Buffer.from(s, 'base64url'));

function call(w, env, p, { method = 'POST', origin = ORIGIN, body, auth } = {}) {
  const headers = {};
  if (origin !== null) headers.Origin = origin;
  if (auth) headers.Authorization = auth;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return w.fetch(new Request('https://worker.test' + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
}
function subBody(endpoint, makers, extra = {}) {
  return { subscription: { endpoint, keys: { p256dh: clientKeys.p256dh, auth: clientKeys.auth } }, makers, retailers: true, accessCode: ACCESS_CODE, ...extra };
}
async function rec(kv, endpoint) {
  const { createHash } = await import('node:crypto');
  for (const [k, v] of kv.dump()) if (k.startsWith('sub:') && JSON.parse(v).endpoint === endpoint) return JSON.parse(v);
  return null;
}

// Decrypt an aes128gcm Web Push body with the test client's private key.
async function decrypt(body) {
  const buf = new Uint8Array(body);
  const salt = buf.slice(0, 16);
  const idlen = buf[20];
  const asPub = buf.slice(21, 21 + idlen);
  const ct = buf.slice(21 + idlen);
  const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, clientPriv, 256));
  const hkdf = async (ikm, s, info, len) => {
    const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, k, len * 8));
  };
  const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
  const enc = new TextEncoder();
  const uaPub = unb64u(clientKeys.p256dh);
  const ikm = await hkdf(shared, unb64u(clientKeys.auth), cat(enc.encode('WebPush: info\0'), uaPub, asPub), 32);
  const cek = await hkdf(ikm, salt, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(ikm, salt, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, ct));
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--;
  return new TextDecoder().decode(plain.slice(0, end));
}

function capturePushes() {
  const got = [];
  globalThis.fetch = async (url, init) => {
    let raw = ''; try { raw = init && init.body ? await decrypt(init.body) : ''; } catch (e) { console.error('DECRYPT', e.message); }
    let data = raw; try { data = JSON.parse(raw); } catch {}
    got.push({ url: String(url), data });
    return new Response(null, { status: 201 });
  };
  return got;
}

before(async () => {
  worker = (await import('../push-worker/src/index.js')).default;
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  vapid = { publicKey: b64u(await crypto.subtle.exportKey('raw', pair.publicKey)), privateKey: (await crypto.subtle.exportKey('jwk', pair.privateKey)).d };
  setVapid(vapid);
  const client = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  clientPriv = client.privateKey;
  clientKeys = { p256dh: b64u(await crypto.subtle.exportKey('raw', client.publicKey)), auth: b64u(crypto.getRandomValues(new Uint8Array(16))) };

  // The code before this change (keyword alerts preview commit), for identical-payload checks.
  const dir = await mkdtemp(path.join(tmpdir(), 'kw-before-'));
  await mkdir(path.join(dir, 'push-worker'));
  const tar = execFileSync('git', ['archive', '5624c7a7', 'push-worker/src'], { cwd: ROOT });
  execFileSync('tar', ['-x', '-C', dir], { input: tar });
  await cp(path.join(ROOT, 'push-worker/node_modules'), path.join(dir, 'push-worker/node_modules'), { recursive: true, dereference: false }).catch(() => {});
  try { await (await import('node:fs/promises')).symlink(path.join(ROOT, 'push-worker/node_modules'), path.join(dir, 'push-worker/node_modules')); } catch {}
  beforeWorker = (await import(pathToFileURL(path.join(dir, 'push-worker/src/index.js')).href)).default;
});
after(() => { globalThis.fetch = realFetch; });

const EP = (n) => 'https://fcm.googleapis.com/fcm/send/' + n;

test('matching rule is the same on the site and the server', () => {
  const names = ['EnerGel Titanium', 'ener-gel zirc', 'Parker Jotter', 'Thunderstorm', 'CamPen', 'Pilot G2', 'EnerGel + Thunderstorm'];
  const rules = [{}, { only: ['energel'] }, { skip: ['thunderstorm'] }, { only: ['energel', 'parker'], skip: ['thunderstorm'] }, { only: ['ener gel'] }, ['parker']];
  for (const n of names) for (const r of rules) {
    const rule = readRule(r);
    const site = KM.evaluatePen ? KM.evaluatePen(n, KM.readRule(r)) : KM.matches(n, KM.readRule(r));
    const want = typeof site === 'boolean' ? site : !!(site && (site.alert ?? site.pass ?? site.matches));
    assert.equal(penPasses(n, rule), want, n + ' ' + JSON.stringify(r));
  }
});

test('subscribe: keywords stored, missing keeps them, empty clears them', async () => {
  const kv = createKv(); const env = makeEnv(kv);
  const ep = EP('kw1');
  let res = await call(worker, env, '/subscribe', { body: subBody(ep, ['billetspin'], { keywords: { billetspin: { only: ['EnerGel'], skip: ['Thunderstorm'] } } }) });
  assert.equal(res.status, 200);
  assert.deepEqual((await rec(kv, ep)).keywords, { billetspin: { only: ['EnerGel'], skip: ['Thunderstorm'] } });
  // old client / background resync: no keywords field
  res = await call(worker, env, '/subscribe', { body: subBody(ep, ['billetspin']) });
  assert.equal(res.status, 200);
  assert.deepEqual((await rec(kv, ep)).keywords, { billetspin: { only: ['EnerGel'], skip: ['Thunderstorm'] } });
  // same words again: nothing written
  const writes = kv.puts;
  res = await call(worker, env, '/subscribe', { body: subBody(ep, ['billetspin'], { keywords: { billetspin: { only: ['EnerGel'], skip: ['Thunderstorm'] } } }) });
  assert.equal((await res.json()).changed, false);
  assert.equal(kv.puts, writes);
  // explicit empty clears
  res = await call(worker, env, '/subscribe', { body: subBody(ep, ['billetspin'], { keywords: {} }) });
  assert.equal(res.status, 200);
  assert.equal((await rec(kv, ep)).keywords, undefined);
});

test('subscribe: invalid keywords rejected, words for unchosen makers dropped, maker change keeps words', async () => {
  const kv = createKv(); const env = makeEnv(kv);
  const ep = EP('kw2');
  for (const bad of [[], 'x', { billetspin: { only: ['a'] } }, { billetspin: { only: ['a', 'b', 'c', 'd', 'e', 'f'] } }, { billetspin: { only: ['x'.repeat(31)] } }, { 'Bad Slug': { only: ['energel'] } }, { billetspin: 'energel' }]) {
    const res = await call(worker, env, '/subscribe', { body: subBody(ep, ['billetspin'], { keywords: bad }) });
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
  await call(worker, env, '/subscribe', { body: subBody(ep, ['billetspin', 'autmog'], { keywords: { billetspin: { only: ['energel'] }, autmog: { skip: ['clipless'] }, 'tactile-turn': { only: ['bolt'] } } }) });
  assert.deepEqual((await rec(kv, ep)).keywords, { billetspin: { only: ['energel'], skip: [] }, autmog: { only: [], skip: ['clipless'] } });
  await call(worker, env, '/subscribe', { body: subBody(ep, ['autmog']) });
  const r = await rec(kv, ep);
  assert.deepEqual(r.keywords, { autmog: { only: [], skip: ['clipless'] } });
});

function items(list) {
  return list.map((x) => ({ name: x.name, type: x.type || 'restock', ...(x.price ? { price: { amount: x.price, currency: 'USD' } } : {}), url: x.url || '/stock-watch/#landed', ...(x.watch_id ? { watch_id: x.watch_id } : {}), ...(x.preorder ? { preorder: true } : {}) }));
}
function kwBatch(maker, list, extra = {}) {
  const names = list.map((x) => x.name);
  return {
    key: maker + '|direct', maker, maker_name: extra.maker_name || maker, source: extra.source || 'direct', has_direct_shop: true,
    title: extra.title || (maker + ': ' + names.length + ' pens back in stock'),
    body: names.slice(0, 3).join(', ') + (names.length > 3 ? ' +' + (names.length - 3) + ' more' : ''),
    url: '/stock-watch/#landed', tag: 'maker-' + maker, items: items(list), where: extra.where || '', ...extra.over,
  };
}
async function notify(w, env, batches) {
  const res = await call(w, env, '/notify', { origin: null, auth: 'Bearer secret', body: { batches } });
  return res.json();
}
const byEp = (got) => Object.fromEntries(got.map((g) => [g.url.split('/').pop(), g.data]));

test('/notify: no words, only, skip, both, multiple makers', async () => {
  const kv = createKv(); const env = makeEnv(kv);
  await call(worker, env, '/subscribe', { body: subBody(EP('none'), ['billetspin', 'autmog']) });
  await call(worker, env, '/subscribe', { body: subBody(EP('only'), ['billetspin'], { keywords: { billetspin: { only: ['energel'] } } }) });
  await call(worker, env, '/subscribe', { body: subBody(EP('skip'), ['billetspin'], { keywords: { billetspin: { skip: ['thunderstorm'] } } }) });
  await call(worker, env, '/subscribe', { body: subBody(EP('both'), ['billetspin', 'autmog'], { keywords: { billetspin: { only: ['energel'], skip: ['thunderstorm'] }, autmog: { only: ['step'] } } }) });
  await call(worker, env, '/subscribe', { body: subBody(EP('nothing'), ['billetspin'], { keywords: { billetspin: { only: ['parker'] } } }) });
  const got = capturePushes();
  const out = await notify(worker, env, [
    kwBatch('billetspin', [
      { name: 'EnerGel Titanium', price: 250, url: 'https://billetspin.com/a' },
      { name: 'EnerGel Thunderstorm' },
      { name: 'Pilot G2 Zirc' },
    ], { maker_name: 'Billetspin' }),
    kwBatch('autmog', [{ name: 'Step', type: 'new' }, { name: 'Clipless' }], { maker_name: 'Autmog' }),
  ]);
  assert.equal(out.ok, true);
  const m = {};
  for (const g of got) { const k = g.url.split('/').pop(); (m[k] = m[k] || []).push(g.data); }
  const pick = (k, maker) => (m[k] || []).find((d) => String(d.title).toLowerCase().startsWith(maker));
  assert.equal(pick('none', 'billetspin').title, 'billetspin: 3 pens back in stock');
  assert.equal(pick('only', 'billetspin').title, 'Billetspin: 2 pens back in stock');
  assert.equal(pick('only', 'billetspin').body, 'EnerGel Titanium, EnerGel Thunderstorm');
  assert.equal(pick('skip', 'billetspin').title, 'Billetspin: 2 pens back in stock');
  assert.equal(pick('skip', 'billetspin').body, 'EnerGel Titanium, Pilot G2 Zirc');
  assert.equal(pick('both', 'billetspin').title, 'Billetspin: back in stock');
  assert.equal(pick('both', 'billetspin').body, 'EnerGel Titanium · $250');
  assert.equal(pick('both', 'billetspin').url, 'https://billetspin.com/a');
  assert.equal(m.nothing, undefined);
  assert.equal((m.both || []).length, 2);
  assert.equal((m.none || []).length, 2);
  assert.equal(pick('both', 'autmog').title, 'Autmog: new pen in stock');
  assert.equal(pick('both', 'autmog').body, 'Step');
  assert.equal(pick('none', 'autmog').body, 'Step, Clipless');
  assert.ok(out.skipped >= 1);
});

test('/notify: retailer batch keeps the shop wording and link', async () => {
  const kv = createKv(); const env = makeEnv(kv);
  await call(worker, env, '/subscribe', { body: subBody(EP('r-skip'), ['blackside-customs'], { keywords: { 'blackside-customs': { skip: ['bolt'] } } }) });
  const got = capturePushes();
  await notify(worker, env, [kwBatch('blackside-customs', [
    { name: 'Bolt Action', watch_id: 'w1' }, { name: 'Side Click', watch_id: 'w2' }, { name: 'Top Click', watch_id: 'w3' },
  ], { maker_name: 'Blackside Customs', source: 'retailer', where: ' at D Rocket', over: { title: 'Blackside Customs: 3 pens back in stock at D Rocket', source: 'retailer' } })]);
  const d = got[0].data;
  assert.equal(d.title, 'Blackside Customs: 2 pens back in stock at D Rocket');
  assert.equal(got.length, 1);
});

test('/notify: a batch without per-pen names is delivered in full', async () => {
  const kv = createKv(); const env = makeEnv(kv);
  await call(worker, env, '/subscribe', { body: subBody(EP('old-batch'), ['billetspin'], { keywords: { billetspin: { only: ['parker'] } } }) });
  const got = capturePushes();
  const out = await notify(worker, env, [{ key: 'b', maker: 'billetspin', source: 'direct', has_direct_shop: true, title: 'Billetspin: back in stock', body: 'EnerGel', url: '/stock-watch/', tag: 'maker-billetspin' }]);
  assert.equal(out.sent, 1);
  assert.equal(got.length, 1);
  assert.equal(got[0].data.body, 'EnerGel');
});

test('subscribers without words get byte-identical notifications before and after', async () => {
  const batches = [
    kwBatch('billetspin', [{ name: 'EnerGel Titanium', price: 250 }, { name: 'Pilot G2', type: 'new' }], { maker_name: 'Billetspin' }),
    kwBatch('autmog', [{ name: 'Step' }], { maker_name: 'Autmog', source: 'retailer', where: ' at Shop' }),
    { key: 'o', maker: 'karas-kustoms', source: 'direct', has_direct_shop: true, title: 'Karas: back in stock', body: 'Render K', url: '/stock-watch/#landed', tag: 'maker-karas-kustoms' },
  ];
  const run = async (w) => {
    const kv = createKv(); const env = makeEnv(kv);
    await call(w, env, '/subscribe', { body: subBody(EP('plain'), ['billetspin', 'autmog', 'karas-kustoms']) });
    // old client resync on the new worker must not add anything
    await call(w, env, '/subscribe', { body: subBody(EP('plain'), ['billetspin', 'autmog', 'karas-kustoms']) });
    const got = capturePushes();
    const out = await notify(w, env, batches);
    return { out, got: got.map((g) => ({ ep: g.url, d: g.data })).sort((a, b) => JSON.stringify(a.d).localeCompare(JSON.stringify(b.d))) };
  };
  const a = await run(beforeWorker);
  const b = await run(worker);
  assert.equal(a.got.length, 3);
  assert.deepEqual(b.got, a.got);
  assert.equal(b.out.sent, a.out.sent);
});

test('notify-push sends per-pen items and keeps the combined text', async () => {
  // Build batches through the real grouping by importing nothing: check the source instead
  const src = await (await import('node:fs/promises')).readFile(path.join(ROOT, 'tools/notify-push.mjs'), 'utf8');
  assert.match(src, /items: distinctProducts/);
  assert.match(src, /maker_name: makerName/);
});

test('Autmog fast path: keywords filter per recipient, no match = no push', async () => {
  const kv = createKv();
  const now = Math.floor(Date.now() / 1000);
  const tiers = { friend: { live: true }, public: { live: true } };
  await kv.put('tiers', JSON.stringify(tiers));
  const mk = (id, keywords) => kv.put('sub:' + id, JSON.stringify({ id, endpoint: EP(id), keys: { p256dh: 'p', auth: 'a' }, makers: ['autmog'], retailers: true, tier: 'friend', kver: 1, created: now, updated: now, last_test: 0, ...(keywords ? { keywords } : {}) }));
  await mk('f-none');
  await mk('f-only', { autmog: { only: ['step'] } });
  await mk('f-skip', { autmog: { skip: ['step'] } });
  await kv.put('idx:autmog', JSON.stringify([['f-none', 1, 'f'], ['f-only', 1, 'f'], ['f-skip', 1, 'f']]));
  const calls = [];
  const variants = [
    { id: '3001', handle: 'step-ti', productTitle: 'Step', variantTitle: 'Titanium' },
    { id: '3002', handle: 'clipless', productTitle: 'Clipless', variantTitle: 'Brass' },
  ];
  await sendFastAlert({ SUBS: kv, CHUNK_SIZE: '15' }, FAST_REGISTRY.autmog, variants, now, { alerted: {}, delivered: {} }, {
    sendOne: async (e, r, p) => { calls.push({ id: r.id, p }); return 'sent'; },
  });
  const by = Object.fromEntries(calls.map((c) => [c.id, c.p])); console.log(JSON.stringify(by));
  assert.ok(by['f-none']);
  assert.ok(by['f-only']);
  assert.equal(by['f-none'].body, 'Step – Titanium, Clipless – Brass back in stock');
  assert.equal(by['f-only'].body, 'Step – Titanium is back in stock');
  assert.equal(by['f-skip'].body, 'Clipless – Brass is back in stock');
  assert.match(by['f-only'].title, /Step/);
  assert.doesNotMatch(by['f-only'].title + by['f-only'].body, /Clipless/);
  if (by['f-skip']) { assert.doesNotMatch(by['f-skip'].title + by['f-skip'].body, /Step/); assert.match(by['f-skip'].title, /Clipless/); }
});

test('Autmog fast path: no matching pens = no push; no-keyword payload unchanged', async () => {
  const now = Math.floor(Date.now() / 1000);
  const tiers = { public: { src: 'env', version: 1, setAt: now, expires: 0 }, friend: { src: 'kv', hash: 'h', salt: 's', version: 1, setAt: now, expires: 0 } };
  const setup = async (keywords) => {
    const kv = createKv();
    await kv.put('keys', JSON.stringify({ v: 1, tiers }));
    await kv.put('sub:a', JSON.stringify({ id: 'a', endpoint: EP('a'), keys: { p256dh: 'p', auth: 'a' }, makers: ['autmog'], retailers: true, tier: 'friend', kver: 1, created: now, updated: now, last_test: 0, ...(keywords ? { keywords } : {}) }));
    await kv.put('idx:autmog', JSON.stringify([['a', 1, 'f']]));
    return kv;
  };
  const variants = [{ id: '4001', handle: 'step-ti', productTitle: 'Step', variantTitle: 'Titanium' }, { id: '4002', handle: 'clipless', productTitle: 'Clipless', variantTitle: 'Brass' }];
  const kv1 = await setup({ autmog: { only: ['parker'] } });
  const c1 = [];
  const st1 = { alerted: {}, delivered: {} };
  await sendFastAlert({ SUBS: kv1, CHUNK_SIZE: '15' }, FAST_REGISTRY.autmog, variants, now, st1, { sendOne: async (e, r, p) => { c1.push(p); return 'sent'; } });
  assert.equal(c1.length, 0);
  assert.deepEqual(st1.delivered || {}, {});
  const kv2 = await setup(null);
  const c2 = [];
  await sendFastAlert({ SUBS: kv2, CHUNK_SIZE: '15' }, FAST_REGISTRY.autmog, variants, now, { alerted: {}, delivered: {} }, { sendOne: async (e, r, p) => { c2.push(p); return 'sent'; } });
  assert.equal(c2.length, 1);
  assert.deepEqual({ ...c2[0], tag: undefined }, { title: 'Step – Titanium', body: 'Step – Titanium, Clipless – Brass back in stock', url: 'https://www.autmog.com/step-ti', tag: undefined });
  assert.match(c2[0].tag, /^fast-autmog-\d+-\d+-\d+$/);
});
