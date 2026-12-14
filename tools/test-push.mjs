#!/usr/bin/env node
/**
 * Push alerts checks. Requires `npm install` in push-worker/ (the Worker
 * imports @block65/webcrypto-web-push). Does not touch data/restocks.json.
 *
 *   node --test tools/test-push.mjs
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, cp, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'tools', 'notify-push.mjs');
const ORIGIN = 'https://machinedpens.github.io';
const NOW = '2026-12-13T20:00:00.000Z';
const ACCESS_CODE = 'pen-club';

const realFetch = globalThis.fetch;
let worker;
let vapid;
let clientKeys;

function b64url(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function createKv() {
  const store = new Map();
  const kv = {
    puts: 0,
    putOpts: [],
    async get(key) { return store.has(key) ? store.get(key) : null; },
    async put(key, value, opts) {
      kv.puts += 1;
      store.set(key, String(value));
      kv.putOpts.push({ key, opts: opts || null });
    },
    async delete(key) { store.delete(key); },
    dump() { return store; },
  };
  return kv;
}

function makeEnv(kv, extra = {}) {
  return {
    SUBS: kv,
    VAPID_PUBLIC: vapid.publicKey,
    VAPID_PRIVATE: vapid.privateKey,
    VAPID_SUBJECT: 'mailto:test@example.com',
    NOTIFY_SECRET: 'secret',
    ACCESS_CODE,
    ALLOWED_ORIGINS: ORIGIN,
    CHUNK_SIZE: '30',
    ...extra,
  };
}

function call(env, pathName, { method = 'POST', origin = ORIGIN, body, auth, ip } = {}) {
  const headers = {};
  if (origin !== null) headers.Origin = origin;
  if (auth) headers.Authorization = auth;
  if (ip) headers['CF-Connecting-IP'] = ip;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return worker.fetch(new Request('https://worker.test' + pathName, {
    method,
    headers,
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  }), env);
}

function subBody(endpoint, makers, retailers = true, keys = clientKeys) {
  return {
    subscription: { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } },
    makers,
    retailers,
    accessCode: ACCESS_CODE,
  };
}

function batch(partial) {
  return {
    key: partial.key || partial.maker + '|' + partial.source,
    maker: partial.maker,
    source: partial.source,
    has_direct_shop: partial.has_direct_shop,
    title: partial.title || 'Billetspin: new pen in stock',
    body: partial.body || 'CamPen',
    url: partial.url || '/stock-watch/',
    tag: partial.tag || 'maker-' + partial.maker,
  };
}

before(async () => {
  worker = (await import('../push-worker/src/index.js')).default;
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  vapid = { publicKey: b64url(rawPub), privateKey: jwk.d };

  const client = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const rawClient = new Uint8Array(await crypto.subtle.exportKey('raw', client.publicKey));
  clientKeys = {
    p256dh: b64url(rawClient),
    auth: b64url(crypto.getRandomValues(new Uint8Array(16))),
  };
});

after(() => {
  globalThis.fetch = realFetch;
});

test('vapid key, CORS, and rejection of a foreign origin', async () => {
  const env = makeEnv(createKv());
  const keyRes = await call(env, '/vapid-public-key', { method: 'GET' });
  assert.equal(keyRes.status, 200);
  assert.equal(keyRes.headers.get('access-control-allow-origin'), ORIGIN);
  assert.deepEqual(await keyRes.json(), { key: vapid.publicKey });

  const pre = await call(env, '/subscribe', { method: 'OPTIONS' });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), ORIGIN);

  const forbidden = await call(env, '/subscribe', {
    origin: 'https://evil.example',
    body: subBody('https://fcm.googleapis.com/fcm/send/x', ['billetspin']),
  });
  assert.equal(forbidden.status, 403);
  assert.deepEqual(await forbidden.json(), { error: 'forbidden' });
  assert.equal(forbidden.headers.get('access-control-allow-origin'), null);
});

test('subscribe requires the access code and does not store it', async () => {
  const kv = createKv();
  const env = makeEnv(kv);
  const endpoint = 'https://fcm.googleapis.com/fcm/send/gated';
  const good = subBody(endpoint, ['billetspin']);

  const missing = await call(env, '/subscribe', {
    ip: '203.0.113.8',
    body: { ...good, accessCode: undefined },
  });
  assert.equal(missing.status, 403);
  assert.deepEqual(await missing.json(), { error: 'bad_access_code' });
  assert.equal(missing.headers.get('access-control-allow-origin'), ORIGIN);

  const wrong = await call(env, '/subscribe', {
    ip: '203.0.113.8',
    body: { ...good, accessCode: 'nope' },
  });
  assert.equal(wrong.status, 403);
  assert.deepEqual(await wrong.json(), { error: 'bad_access_code' });
  assert.equal([...kv.dump().keys()].some((k) => k.startsWith('sub:')), false);

  const numeric = await call(env, '/subscribe', {
    ip: '203.0.113.9',
    body: { ...good, accessCode: 1234 },
  });
  assert.equal(numeric.status, 403);
  assert.deepEqual(await numeric.json(), { error: 'bad_access_code' });

  const ok = await call(env, '/subscribe', { ip: '203.0.113.8', body: good });
  assert.equal(ok.status, 200);
  const stored = [...kv.dump().entries()].find(([k]) => k.startsWith('sub:'));
  assert.ok(stored);
  assert.equal(JSON.parse(stored[1]).accessCode, undefined);
  assert.equal([...kv.dump().keys()].some((k) => k.startsWith('fail:')), true);

  const bare = makeEnv(createKv(), { ACCESS_CODE: '' });
  const unset = await call(bare, '/subscribe', { ip: '203.0.113.8', body: good });
  assert.equal(unset.status, 503);
  assert.deepEqual(await unset.json(), { error: 'access_code_not_configured' });
  assert.equal(bare.SUBS.puts, 0);

  const missingSecret = makeEnv(createKv());
  delete missingSecret.ACCESS_CODE;
  const closed = await call(missingSecret, '/subscribe', { ip: '203.0.113.8', body: good });
  assert.equal(closed.status, 503);
  assert.equal(missingSecret.SUBS.puts, 0);
});

test('wrong access codes are limited per IP and do not affect other routes', async () => {
  const kv = createKv();
  const env = makeEnv(kv);
  const endpoint = 'https://fcm.googleapis.com/fcm/send/locked';
  const good = subBody(endpoint, ['billetspin']);
  const ip = '203.0.113.40';

  for (let i = 0; i < 10; i++) {
    const res = await call(env, '/subscribe', {
      ip,
      body: { ...good, accessCode: 'nope-' + i },
    });
    assert.equal(res.status, 403, 'failure ' + (i + 1));
    assert.deepEqual(await res.json(), { error: 'bad_access_code' });
  }

  const blocked = await call(env, '/subscribe', { ip, body: good });
  assert.equal(blocked.status, 429);
  assert.deepEqual(await blocked.json(), { error: 'too_many_attempts' });
  assert.equal([...kv.dump().keys()].some((k) => k.startsWith('sub:')), false);

  const failPuts = kv.putOpts.filter((p) => p.key.startsWith('fail:'));
  assert.equal(failPuts.length, 10);
  assert.ok(failPuts.every((p) => p.opts && p.opts.expirationTtl >= 60 && p.opts.expirationTtl <= 3600));
  const putsAfterLock = kv.puts;
  const again = await call(env, '/subscribe', { ip, body: { ...good, accessCode: 'still-wrong' } });
  assert.equal(again.status, 429);
  assert.equal(kv.puts, putsAfterLock);

  const other = await call(env, '/subscribe', {
    ip: '203.0.113.41',
    body: subBody('https://fcm.googleapis.com/fcm/send/other-ip', ['billetspin']),
  });
  assert.equal(other.status, 200);

  const failKey = [...kv.dump().keys()].find((k) => {
    const raw = kv.dump().get(k);
    return k.startsWith('fail:') && raw && raw.includes('"count":10');
  });
  assert.ok(failKey);
  kv.dump().set(failKey, JSON.stringify({ count: 10, exp: 1 }));
  const reset = await call(env, '/subscribe', { ip, body: { ...good, accessCode: 'nope' } });
  assert.equal(reset.status, 403);
  assert.deepEqual(await reset.json(), { error: 'bad_access_code' });

  const keyRes = await call(env, '/vapid-public-key', { method: 'GET' });
  assert.equal(keyRes.status, 200);
  const off = await call(env, '/unsubscribe', { body: { endpoint } });
  assert.equal(off.status, 200);
  const payload = { batches: [batch({ maker: 'billetspin', source: 'direct', has_direct_shop: true })] };
  globalThis.fetch = async () => new Response(null, { status: 201 });
  const notified = await call(env, '/notify', { origin: null, auth: 'Bearer secret', body: payload });
  assert.equal(notified.status, 200);
  assert.equal((await notified.json()).sent, 1);
  globalThis.fetch = realFetch;
});

test('subscribe validates the endpoint and the maker slug', async () => {
  const env = makeEnv(createKv());
  const badHost = await call(env, '/subscribe', {
    body: subBody('https://evil.example/push', ['billetspin']),
  });
  assert.equal(badHost.status, 400);

  const badSlug = await call(env, '/subscribe', {
    body: subBody('https://fcm.googleapis.com/fcm/send/ok', ['Not A Slug']),
  });
  assert.equal(badSlug.status, 400);

  const huge = await call(env, '/subscribe', { body: 'x'.repeat(9000) });
  assert.equal(huge.status, 413);
});

test('unchanged re-subscribe writes nothing', async () => {
  const kv = createKv();
  const env = makeEnv(kv);
  const endpoint = 'https://fcm.googleapis.com/fcm/send/same';
  const body = subBody(endpoint, ['billetspin'], true);
  const first = await call(env, '/subscribe', { body });
  assert.equal(first.status, 200);
  assert.equal((await first.json()).changed, true);
  const writes = kv.puts;
  const second = await call(env, '/subscribe', { body });
  assert.equal((await second.json()).changed, false);
  assert.equal(kv.puts, writes);
});

test('/notify requires the bearer secret', async () => {
  const env = makeEnv(createKv());
  const payload = { batches: [batch({ maker: 'billetspin', source: 'direct', has_direct_shop: true })] };
  assert.equal((await call(env, '/notify', { origin: null, body: payload })).status, 401);
  assert.equal((await call(env, '/notify', { origin: null, auth: 'Bearer nope', body: payload })).status, 401);
  const bare = makeEnv(createKv(), { NOTIFY_SECRET: '' });
  assert.equal((await call(bare, '/notify', { origin: null, auth: 'Bearer secret', body: payload })).status, 503);
});

test('direct, retailer, and no-shop matching, with same-maker de-dupe', async () => {
  const kv = createKv();
  const env = makeEnv(kv);
  const pushes = [];
  globalThis.fetch = async (url, init) => {
    pushes.push({ url: String(url), auth: init.headers.authorization || init.headers.Authorization });
    return new Response(null, { status: 201 });
  };

  await call(env, '/subscribe', { body: subBody('https://fcm.googleapis.com/fcm/send/retail-on', ['billetspin', 'blackside-customs'], true) });
  await call(env, '/subscribe', { body: subBody('https://updates.push.services.mozilla.com/wpush/v2/retail-off', ['billetspin', 'blackside-customs'], false) });

  const res = await call(env, '/notify', {
    origin: null,
    auth: 'Bearer secret',
    body: {
      batches: [
        batch({ maker: 'billetspin', source: 'direct', has_direct_shop: true, title: 'Direct' }),
        batch({ maker: 'billetspin', source: 'retailer', has_direct_shop: true, title: 'Retail' }),
        batch({ maker: 'blackside-customs', source: 'retailer', has_direct_shop: false, title: 'No shop' }),
      ],
    },
  });
  const json = await res.json();
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  // direct: both followers. retailer for a shopped maker: only retailers=true,
  // and that person already got the direct batch so the retailer one is dropped.
  // no-shop retailer: both followers, whatever the toggle says.
  assert.equal(json.sent, 4);
  assert.equal(json.remaining, 0);
  assert.equal(pushes.length, 4);
  assert.ok(pushes.every((p) => p.auth.startsWith('vapid t=')));
  const titles = pushes.map((p) => p.url);
  assert.equal(titles.filter((u) => u.endsWith('retail-off')).length, 2);
  assert.equal(titles.filter((u) => u.endsWith('retail-on')).length, 2);
});

test('/notify chunks and the cursor survives a pruned row', async () => {
  const kv = createKv();
  const env = makeEnv(kv, { CHUNK_SIZE: '2' });
  const seen = [];
  globalThis.fetch = async (url) => {
    seen.push(String(url));
    return new Response(null, { status: seen.length === 2 ? 410 : 201 });
  };
  for (let i = 0; i < 5; i++) {
    await call(env, '/subscribe', {
      body: subBody('https://fcm.googleapis.com/fcm/send/chunk-' + i, ['tactile-turn'], true),
    });
  }
  const first = await (await call(env, '/notify', {
    origin: null,
    auth: 'Bearer secret',
    body: { batches: [batch({ maker: 'tactile-turn', source: 'direct', has_direct_shop: true })] },
  })).json();
  assert.equal(first.sent + first.pruned, 2);
  assert.equal(first.remaining, 3);
  assert.ok(first.next_cursor);

  const second = await (await call(env, '/notify', {
    origin: null,
    auth: 'Bearer secret',
    body: {
      batches: [batch({ maker: 'tactile-turn', source: 'direct', has_direct_shop: true })],
      cursor: first.next_cursor,
    },
  })).json();
  assert.equal(second.remaining, 1);
  const third = await (await call(env, '/notify', {
    origin: null,
    auth: 'Bearer secret',
    body: {
      batches: [batch({ maker: 'tactile-turn', source: 'direct', has_direct_shop: true })],
      cursor: second.next_cursor,
    },
  })).json();
  assert.equal(third.remaining, 0);
  assert.equal(seen.length, 5);
});

test('a 410 drops the subscription, and unsubscribe is idempotent', async () => {
  const kv = createKv();
  const env = makeEnv(kv);
  globalThis.fetch = async () => new Response(null, { status: 410 });
  const endpoint = 'https://web.push.apple.com/dead';
  await call(env, '/subscribe', { body: subBody(endpoint, ['billetspin'], false) });
  const dead = await call(env, '/test', { body: { endpoint } });
  assert.equal(dead.status, 410);
  const keys = [...kv.dump().keys()];
  assert.equal(keys.some((k) => k.startsWith('sub:')), false);
  assert.equal(keys.some((k) => k.startsWith('idx:')), false);

  const gone = await call(env, '/unsubscribe', { body: { endpoint } });
  assert.equal(gone.status, 200);
  const again = await call(env, '/unsubscribe', { body: { endpoint } });
  assert.equal((await again.json()).ok, true);
});

test('/test enforces the 30s cooldown and a retry stays inside the fetch budget', async () => {
  const kv = createKv();
  const env = makeEnv(kv);
  let fetches = 0;
  globalThis.fetch = async () => {
    fetches += 1;
    return new Response(null, { status: 201 });
  };
  const endpoint = 'https://wns2-pn1p.notify.windows.com/w/?token=test';
  await call(env, '/subscribe', { body: subBody(endpoint, ['billetspin']) });
  assert.equal((await call(env, '/test', { body: { endpoint } })).status, 200);
  assert.equal((await call(env, '/test', { body: { endpoint } })).status, 429);

  const many = createKv();
  const manyEnv = makeEnv(many, { CHUNK_SIZE: '40' });
  fetches = 0;
  globalThis.fetch = async () => {
    fetches += 1;
    return new Response(null, { status: 500 });
  };
  for (let i = 0; i < 40; i++) {
    await call(manyEnv, '/subscribe', {
      body: subBody('https://fcm.googleapis.com/wp/budget-' + i, ['billetspin']),
    });
  }
  const notified = await (await call(manyEnv, '/notify', {
    origin: null,
    auth: 'Bearer secret',
    body: { batches: [batch({ maker: 'billetspin', source: 'direct', has_direct_shop: true })] },
  })).json();
  assert.equal(notified.failed, 40);
  assert.equal(fetches, 45);
});

function makersFile() {
  return JSON.stringify([
    { slug: 'billetspin', name: 'Billetspin' },
    { slug: 'tactile-turn', name: 'Tactile Turn' },
    { slug: 'blackside-customs', name: 'Blackside Customs' },
    { slug: 'focusworks', name: 'FocusWorks' },
  ]);
}

function watch() {
  return [
    { id: 'billetspin', maker_slug: 'billetspin', label: 'Billetspin' },
    { id: 'focusworks', maker_slug: 'focusworks', label: 'FocusWorks' },
    { id: 'dlttrading', retailer: true, label: 'DLT Trading' },
  ];
}

function event(partial) {
  return {
    id: partial.id,
    type: partial.type || 'new',
    maker_slug: Object.prototype.hasOwnProperty.call(partial, 'maker_slug') ? partial.maker_slug : 'billetspin',
    maker: partial.maker,
    watch_id: partial.watch_id || 'billetspin',
    product: Object.prototype.hasOwnProperty.call(partial, 'product') ? partial.product : 'CamPen',
    product_name: partial.product_name,
    product_url: partial.product_url,
    detected_at: partial.detected_at || NOW,
    price: partial.price || { amount: 180, currency: 'USD' },
  };
}

async function stage(restocks, state) {
  const dir = await mkdtemp(path.join(tmpdir(), 'push-nt-'));
  await mkdir(path.join(dir, 'tools'), { recursive: true });
  await mkdir(path.join(dir, 'data'), { recursive: true });
  await cp(SCRIPT, path.join(dir, 'tools', 'notify-push.mjs'));
  await writeFile(path.join(dir, 'makers.json'), makersFile());
  await writeFile(path.join(dir, 'data', 'restocks.json'), JSON.stringify({ watch: watch(), restocks }));
  if (state) await writeFile(path.join(dir, 'data', 'push-state.json'), JSON.stringify(state));
  return dir;
}

function run(dir, extra = {}, args = []) {
  const env = { ...process.env, ...extra };
  delete env.PUSH_DRY_RUN;
  if (!Object.prototype.hasOwnProperty.call(extra, 'PUSH_NOTIFY_URL')) delete env.PUSH_NOTIFY_URL;
  if (!Object.prototype.hasOwnProperty.call(extra, 'PUSH_NOTIFY_SECRET')) delete env.PUSH_NOTIFY_SECRET;
  if (!Object.prototype.hasOwnProperty.call(extra, 'PUSH_NOW')) delete env.PUSH_NOW;
  if (!Object.prototype.hasOwnProperty.call(extra, 'PUSH_MAX_AGE_MIN')) delete env.PUSH_MAX_AGE_MIN;
  if (extra.PUSH_DRY_RUN) env.PUSH_DRY_RUN = extra.PUSH_DRY_RUN;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join('tools', 'notify-push.mjs'), ...args], { cwd: dir, env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

async function readState(dir) {
  try {
    await access(path.join(dir, 'data', 'push-state.json'));
  } catch {
    return null;
  }
  return JSON.parse(await readFile(path.join(dir, 'data', 'push-state.json'), 'utf8'));
}

function serve(handler) {
  const server = createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

test('notify-push stays quiet without secrets and a dry-run baseline writes nothing', async () => {
  const events = [event({ id: 'new-1' })];
  const quiet = await stage(events);
  const inactive = await run(quiet);
  assert.equal(inactive.code, 0);
  assert.match(inactive.stdout, /Push alerts inactive/);
  assert.equal(await readState(quiet), null);

  const dry = await stage(events);
  const baseline = await run(dry, { PUSH_DRY_RUN: '1' });
  assert.equal(baseline.code, 0);
  assert.match(baseline.stdout, /would mark 1 existing events/);
  assert.equal(await readState(dry), null);
});

test('the first live run only writes the baseline', async () => {
  const dir = await stage([
    event({ id: 'new-keep' }),
    event({ id: 'sold-skip', type: 'sold_out' }),
  ]);
  let posts = 0;
  const srv = await serve((req, res) => {
    posts += 1;
    res.writeHead(500);
    res.end('nope');
  });
  const result = await run(dir, {
    PUSH_NOTIFY_URL: srv.url,
    PUSH_NOTIFY_SECRET: 'secret',
  });
  await srv.close();
  assert.equal(result.code, 0);
  assert.equal(posts, 0);
  assert.match(result.stdout, /marked 1 existing events as announced; nothing sent/);
  const state = await readState(dir);
  assert.deepEqual(state.announced, ['new-keep']);
});

test('grouping, silent skips, a chunked loop, and a failed post that can be retried', async () => {
  const fresh = [
    event({ id: 'b1', product: 'Alpha' }),
    event({ id: 'b2', product: 'Beta' }),
    event({
      id: 'r1',
      maker_slug: null,
      maker: 'tactile-turn',
      watch_id: 'dlttrading',
      product: 'Bolt',
      product_url: 'http://insecure.example/pen',
    }),
    event({ id: 'sold', type: 'sold_out' }),
    event({ id: 'unmap', maker_slug: null, maker: '' }),
    event({ id: 'bad-slug', maker_slug: 'Not A Slug' }),
    event({ id: 'old', detected_at: '2020-01-01T00:00:00.000Z' }),
    event({ id: 'blank', maker_slug: 'focusworks', watch_id: 'focusworks', product: '', product_name: '' }),
  ];
  const dir = await stage(fresh, { announced: [] });

  const dry = await run(dir, { PUSH_DRY_RUN: '1', PUSH_NOW: NOW });
  assert.equal(dry.code, 0);
  assert.match(dry.stdout, /\[direct\] Billetspin: 2 new pens in stock — Alpha, Beta → \/stock-watch\/#billetspin/);
  assert.match(dry.stdout, /\[direct\] FocusWorks: pens in stock — In stock → \/stock-watch\/#focusworks/);
  assert.match(dry.stdout, /\[retailer\] Tactile Turn: new pen in stock at DLT Trading — Bolt · \$180 → \/stock-watch\/#landed/);
  assert.deepEqual(await readState(dir), { announced: [] });

  const posts = [];
  const srv = await serve((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      posts.push({ url: req.url, body: JSON.parse(raw), auth: req.headers.authorization });
      const cursor = posts.length < 2 ? '' : 'done';
      const payload = posts.length < 2
        ? { ok: true, sent: 1, failed: 0, pruned: 0, remaining: 1, next_cursor: '0:a', total: 2 }
        : { ok: true, sent: 1, failed: 0, pruned: 0, remaining: 0, next_cursor: cursor, total: 2 };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
  });
  const live = await run(dir, {
    PUSH_NOTIFY_URL: srv.url + '/notify',
    PUSH_NOTIFY_SECRET: 'secret',
    PUSH_NOW: NOW,
  });
  assert.equal(live.code, 0);
  assert.equal(posts.length, 2);
  assert.equal(posts[0].url, '/notify');
  assert.equal(posts[0].auth, 'Bearer secret');
  assert.equal(posts[0].body.batches.length, 3);
  const state = await readState(dir);
  for (const id of ['b1', 'b2', 'r1', 'unmap', 'bad-slug', 'old', 'blank']) {
    assert.ok(state.announced.includes(id), id);
  }
  assert.equal(state.announced.includes('sold'), false);

  const before = posts.length;
  const again = await run(dir, {
    PUSH_NOTIFY_URL: srv.url,
    PUSH_NOTIFY_SECRET: 'secret',
    PUSH_NOW: NOW,
  });
  assert.equal(again.code, 0);
  assert.equal(posts.length, before);

  const retryDir = await stage([event({ id: 'retry-me', product: 'Retry' })], { announced: [] });
  const fail = await serve((req, res) => {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false }));
  });
  const failed = await run(retryDir, {
    PUSH_NOTIFY_URL: fail.url,
    PUSH_NOTIFY_SECRET: 'secret',
    PUSH_NOW: NOW,
  });
  await fail.close();
  await srv.close();
  assert.equal(failed.code, 1);
  const retryState = await readState(retryDir);
  assert.deepEqual(retryState.announced, []);
});

test('a run that only skips stale events still records them and does not post', async () => {
  const dir = await stage([
    event({ id: 'stale-only', detected_at: '2020-01-01T00:00:00.000Z' }),
  ], { announced: [] });
  let posts = 0;
  const srv = await serve((req, res) => {
    posts += 1;
    res.writeHead(500);
    res.end('no');
  });
  const result = await run(dir, {
    PUSH_NOTIFY_URL: srv.url,
    PUSH_NOTIFY_SECRET: 'secret',
    PUSH_NOW: NOW,
  });
  await srv.close();
  assert.equal(result.code, 0);
  assert.equal(posts, 0);
  assert.match(result.stdout, /nothing to send/);
  assert.deepEqual((await readState(dir)).announced, ['stale-only']);
});
