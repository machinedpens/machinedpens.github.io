import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  TIER_NAMES,
  validateConfig,
  buildAccess,
  canonKey,
  formatKey,
  generateKey,
  validateKeyInput,
  keyHash,
  generateSalt,
  isLive,
  tierLetter,
  letterTier,
  keyState,
} from '../push-worker/src/tiers.js';
import { createKv, makeEnv, ADMIN, useClock, setVapid, b64url } from './test-harness.mjs';
import worker from '../push-worker/src/index.js';

let clock = null;
after(() => { if (clock) clock.restore(); });

function cloneConfig() {
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
}

function assertInvalid(input) {
  assert.deepEqual(validateConfig(input), { error: 'invalid config' });
}

test('DEFAULT_CONFIG is accepted and has the spec shape', () => {
  assert.deepEqual(DEFAULT_CONFIG, {
    v: 2,
    tiers: { public: { maxMakers: 5 }, friend: { maxMakers: 10 }, admin: { maxMakers: 70 } },
    keyTtlDays: { public: 30, friend: 30, admin: 30 },
    fast: { enabled: false, watches: ['autmog'] },
  });
  assert.deepEqual(TIER_NAMES, ['public', 'friend', 'admin']);
  const result = validateConfig(DEFAULT_CONFIG);
  assert.deepEqual(result, { config: cloneConfig() });
});

test('validateConfig rejects bad maxMakers, tiers, and version', () => {
  for (const bad of [0, 71, 1.5]) {
    const cfg = cloneConfig();
    cfg.tiers.public.maxMakers = bad;
    assertInvalid(cfg);
  }
  const missing = cloneConfig();
  delete missing.tiers.friend;
  assertInvalid(missing);
  const extra = cloneConfig();
  extra.tiers.extra = { maxMakers: 5 };
  assertInvalid(extra);
  const v1 = cloneConfig();
  v1.v = 1;
  assertInvalid(v1);
});

test('validateConfig rejects bad keyTtlDays and fast fields', () => {
  for (const bad of [-1, 366]) {
    const cfg = cloneConfig();
    cfg.keyTtlDays.friend = bad;
    assertInvalid(cfg);
  }
  const missing = cloneConfig();
  delete missing.keyTtlDays.admin;
  assertInvalid(missing);
  const four = cloneConfig();
  four.fast.watches = ['a', 'b', 'c', 'd'];
  assertInvalid(four);
  const dup = cloneConfig();
  dup.fast.watches = ['autmog', 'autmog'];
  assertInvalid(dup);
  const slug = cloneConfig();
  slug.fast.watches = ['Bad Slug'];
  assertInvalid(slug);
  const enabled = cloneConfig();
  enabled.fast.enabled = 'yes';
  assertInvalid(enabled);
});

test('validateConfig returned config holds only spec fields', () => {
  const cfg = cloneConfig();
  cfg.extra = 1;
  cfg.tiers.public.extra = 2;
  const result = validateConfig(cfg);
  assert.equal(result.error, undefined);
  assert.deepEqual(Object.keys(result.config).sort(), ['fast', 'keyTtlDays', 'tiers', 'v']);
  assert.deepEqual(result.config.tiers.public, { maxMakers: 5 });
});

test('canonKey canonicalises generated keys and leaves chosen keys exact', () => {
  assert.equal(canonKey('ABCDE-fghjk mnpqr-stuvw'), 'abcdefghjkmnpqrstuvw');
  assert.equal(canonKey('  My Own Key 99  '), 'My Own Key 99');
});

test('formatKey and generateKey', () => {
  assert.equal(formatKey('abcdefghijklmnopqrst'), 'abcde-fghij-klmno-pqrst');
  const a = generateKey();
  const b = generateKey();
  assert.match(a, /^([a-km-np-z2-9]{5}-){3}[a-km-np-z2-9]{5}$/);
  assert.match(b, /^([a-km-np-z2-9]{5}-){3}[a-km-np-z2-9]{5}$/);
  assert.notEqual(a, b);
});

test('validateKeyInput', () => {
  assert.equal(validateKeyInput('abcdefgh'), true);
  assert.equal(validateKeyInput('abcdefg'), false);
  assert.equal(validateKeyInput('abcabcabc'), true);
  assert.equal(validateKeyInput('a'.repeat(65)), false);
  assert.equal(validateKeyInput('abcd efghijkl'), false);
  assert.equal(validateKeyInput('aaaaaaaaaaaa'), false);
  assert.equal(validateKeyInput('abcdefghijké'), false);
});

test('keyHash is stable and differs by tier and salt; generateSalt differs', async () => {
  const h1 = await keyHash('friend', 'salt123', 'canonvalue1234567890');
  const h2 = await keyHash('friend', 'salt123', 'canonvalue1234567890');
  const hTier = await keyHash('admin', 'salt123', 'canonvalue1234567890');
  const hSalt = await keyHash('friend', 'salt999', 'canonvalue1234567890');
  assert.equal(h1, h2);
  assert.notEqual(h1, hTier);
  assert.notEqual(h1, hSalt);
  const s1 = generateSalt();
  const s2 = generateSalt();
  assert.equal(typeof s1, 'string');
  assert.notEqual(s1, s2);
});

test('buildAccess returns exactly tier, maxMakers, expires', () => {
  const access = buildAccess(DEFAULT_CONFIG, 'friend', 1735689600);
  assert.deepEqual(access, { tier: 'friend', maxMakers: 10, expires: 1735689600 });
  assert.deepEqual(Object.keys(access).sort(), ['expires', 'maxMakers', 'tier']);
});

test('isLive', () => {
  assert.equal(isLive({ tier: 'friend', kver: 3 }, null, 1000), true);
  const keysV1 = { v: 1, tiers: { public: { src: 'env', version: 1, setAt: 0, expires: 0 }, friend: null, admin: null } };
  const keysV2 = { v: 1, tiers: { public: { src: 'env', version: 2, setAt: 0, expires: 0 }, friend: null, admin: null } };
  assert.equal(isLive({}, keysV1, 1000), true);
  assert.equal(isLive({}, keysV2, 1000), false);
  const expired = { v: 1, tiers: { public: { src: 'env', version: 1, setAt: 0, expires: 500 }, friend: null, admin: null } };
  assert.equal(isLive({}, expired, 1000), false);
  assert.equal(isLive({}, expired, 400), true);
  assert.equal(isLive({ tier: 'friend', kver: 1 }, keysV1, 1000), false);
});

test('tierLetter, letterTier, and keyState', () => {
  assert.equal(tierLetter('public'), 'p');
  assert.equal(tierLetter('friend'), 'f');
  assert.equal(tierLetter('admin'), 'a');
  assert.equal(letterTier('p'), 'public');
  assert.equal(letterTier('f'), 'friend');
  assert.equal(letterTier('a'), 'admin');
  assert.equal(letterTier(undefined), 'public');
  assert.equal(keyState(null, 1000), 'unset');
  assert.equal(keyState({ expires: 500 }, 1000), 'expired');
  assert.equal(keyState({ expires: 0 }, 1000), 'active');
  assert.equal(keyState({ expires: 2000 }, 1000), 'active');
});

test('harness createKv list and deletes, makeEnv ADMIN', async () => {
  const kv = createKv();
  await kv.put('idx:b', '[]');
  await kv.put('idx:a', '[]');
  await kv.put('sub:1', '{}');
  const all = await kv.list({ prefix: 'idx:' });
  assert.deepEqual(all.keys, [{ name: 'idx:a' }, { name: 'idx:b' }]);
  assert.equal(all.list_complete, true);
  const page1 = await kv.list({ prefix: 'idx:', limit: 1 });
  assert.deepEqual(page1.keys, [{ name: 'idx:a' }]);
  assert.equal(page1.list_complete, false);
  assert.equal(page1.cursor, '1');
  const page2 = await kv.list({ prefix: 'idx:', limit: 1, cursor: page1.cursor });
  assert.deepEqual(page2.keys, [{ name: 'idx:b' }]);
  assert.equal(page2.list_complete, true);
  await kv.delete('idx:a');
  assert.equal(kv.deletes, 1);
  assert.equal(await kv.get('idx:a'), null);
  const env = makeEnv(createKv());
  assert.equal(env.ADMIN_SECRET, 'test-admin-secret-0123456789abcdef');
  assert.equal(ADMIN, 'Bearer test-admin-secret-0123456789abcdef');
});

test('harness useClock replaces Date.now', () => {
  clock = useClock(1000);
  try {
    assert.equal(Date.now(), 1000000);
    clock.advance(60);
    assert.equal(Date.now(), 1060000);
    clock.set(2000);
    assert.equal(Date.now(), 2000000);
  } finally {
    clock.restore();
    clock = null;
  }
});

async function adminRequest(env, path, options = {}) {
  const headers = {};
  const auth = options.auth === undefined ? ADMIN : options.auth;
  if (auth !== null) headers.Authorization = auth;
  const init = { method: options.method || 'GET', headers };
  if (options.body !== undefined) {
    init.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  }
  return worker.fetch(new Request(`http://127.0.0.1${path}`, init), env, {});
}

test('admin auth: no auth, wrong bearer, and NOTIFY_SECRET bearer give 401', async () => {
  const kv = createKv();
  const env = makeEnv(kv);
  env.NOTIFY_SECRET = 'test-notify-secret-0123456789abcdef';
  const noAuth = await adminRequest(env, '/admin/config', { auth: null });
  assert.equal(noAuth.status, 401);
  assert.deepEqual(await noAuth.json(), { error: 'unauthorized' });
  const wrong = await adminRequest(env, '/admin/config', { auth: 'Bearer wrong-secret-wrong-secret-123456' });
  assert.equal(wrong.status, 401);
  assert.deepEqual(await wrong.json(), { error: 'unauthorized' });
  const notify = await adminRequest(env, '/admin/config', { auth: `Bearer ${env.NOTIFY_SECRET}` });
  assert.equal(notify.status, 401);
  assert.deepEqual(await notify.json(), { error: 'unauthorized' });
});

test('admin auth: unset or short ADMIN_SECRET gives 503', async () => {
  const envUnset = makeEnv(createKv());
  envUnset.ADMIN_SECRET = undefined;
  const unset = await adminRequest(envUnset, '/admin/config');
  assert.equal(unset.status, 503);
  assert.deepEqual(await unset.json(), { error: 'not configured' });
  const envShort = makeEnv(createKv());
  envShort.ADMIN_SECRET = 'short';
  const short = await adminRequest(envShort, '/admin/config');
  assert.equal(short.status, 503);
  assert.deepEqual(await short.json(), { error: 'not configured' });
});

test('admin unknown path gives 404 with auth and 401 without', async () => {
  const env = makeEnv(createKv());
  const withAuth = await adminRequest(env, '/admin/unknown');
  assert.equal(withAuth.status, 404);
  assert.deepEqual(await withAuth.json(), { error: 'not found' });
  const withoutAuth = await adminRequest(env, '/admin/unknown', { auth: null });
  assert.equal(withoutAuth.status, 401);
  assert.deepEqual(await withoutAuth.json(), { error: 'unauthorized' });
});

test('admin responses have no CORS origin header', async () => {
  const env = makeEnv(createKv());
  const ok = await adminRequest(env, '/admin/config');
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('access-control-allow-origin'), null);
  const unauth = await adminRequest(env, '/admin/config', { auth: null });
  assert.equal(unauth.status, 401);
  assert.equal(unauth.headers.get('access-control-allow-origin'), null);
});

test('GET /admin/config defaults, POST stores and GET returns kv with 1 put', async () => {
  const kv = createKv();
  const env = makeEnv(kv);
  const before = await adminRequest(env, '/admin/config');
  assert.equal(before.status, 200);
  assert.deepEqual(await before.json(), { ok: true, config: cloneConfig(), source: 'default' });
  const putsBefore = kv.puts;
  const post = await adminRequest(env, '/admin/config', { method: 'POST', body: cloneConfig() });
  assert.equal(post.status, 200);
  assert.deepEqual(await post.json(), { ok: true, config: cloneConfig() });
  assert.equal(kv.puts - putsBefore, 1);
  const after = await adminRequest(env, '/admin/config');
  assert.equal(after.status, 200);
  assert.deepEqual(await after.json(), { ok: true, config: cloneConfig(), source: 'kv' });
});

test('POST /admin/config invalid gives 400 with 0 puts', async () => {
  const kv = createKv();
  const env = makeEnv(kv);
  const bad = cloneConfig();
  bad.tiers.public.maxMakers = 0;
  const putsBefore = kv.puts;
  const res = await adminRequest(env, '/admin/config', { method: 'POST', body: bad });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'invalid config' });
  assert.equal(kv.puts - putsBefore, 0);
});

test('corrupt cfg falls back to defaults', async () => {
  const kv = createKv();
  const env = makeEnv(kv);
  await kv.put('cfg', 'not json{');
  const res = await adminRequest(env, '/admin/config');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, config: cloneConfig(), source: 'default' });
  await kv.put('cfg', JSON.stringify({ v: 1 }));
  const res2 = await adminRequest(env, '/admin/config');
  assert.equal(res2.status, 200);
  assert.deepEqual(await res2.json(), { ok: true, config: cloneConfig(), source: 'default' });
});

async function withClock(startSec, fn) {
  const c = useClock(startSec);
  clock = c;
  try {
    await fn(c);
  } finally {
    c.restore();
    if (clock === c) clock = null;
  }
}

test('GET /admin/keys bootstraps public env key once', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    const putsBefore = kv.puts;
    const res = await adminRequest(env, '/admin/keys');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(kv.puts - putsBefore, 1);
    assert.deepEqual(body.tiers.public, { set: true, state: 'active', version: 1, source: 'env', setAt: 1700000000, expires: 1700000000 + 2592000 });
    assert.deepEqual(body.tiers.friend, { set: false, state: 'unset', version: null, source: null, setAt: null, expires: null });
    assert.deepEqual(body.tiers.admin, { set: false, state: 'unset', version: null, source: null, setAt: null, expires: null });
    const text = JSON.stringify(body);
    if (env.ACCESS_CODE) assert.ok(!text.includes(env.ACCESS_CODE));
    assert.ok(!text.includes('hash'));
    assert.ok(!text.includes('salt'));
    const putsAfter = kv.puts;
    const res2 = await adminRequest(env, '/admin/keys');
    assert.equal(res2.status, 200);
    assert.equal(kv.puts, putsAfter);
  });
});

test('rotate friend returns formatted key once and stores only hash', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    await adminRequest(env, '/admin/keys');
    const putsBefore = kv.puts;
    const res = await adminRequest(env, '/admin/keys/rotate', { method: 'POST', body: { tier: 'friend' } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(kv.puts - putsBefore, 1);
    assert.match(body.key, /^([a-km-np-z2-9]{5}-){3}[a-km-np-z2-9]{5}$/);
    assert.equal(body.tier, 'friend');
    assert.equal(body.version, 1);
    assert.equal(body.expires, 1700000000 + 2592000);
    const stored = JSON.parse(await kv.get('keys'));
    assert.equal(stored.tiers.friend.src, 'kv');
    assert.equal(stored.tiers.friend.version, 1);
    assert.equal(stored.tiers.friend.expires, 1700000000 + 2592000);
    const dumpText = JSON.stringify(Array.from(kv.dump().entries()));
    assert.ok(!dumpText.includes(body.key));
    assert.ok(!dumpText.includes(canonKey(body.key)));
    const bodyText = JSON.stringify(body);
    assert.ok(!bodyText.includes(stored.tiers.friend.hash));
    assert.ok(!bodyText.includes(stored.tiers.friend.salt));
    const res2 = await adminRequest(env, '/admin/keys/rotate', { method: 'POST', body: { tier: 'friend' } });
    assert.equal(res2.status, 200);
    const body2 = await res2.json();
    assert.equal(body2.version, 2);
    assert.notEqual(body2.key, body.key);
  });
});

test('set admin stores hash, returns no key, rejects bad keys', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    await adminRequest(env, '/admin/keys');
    const res = await adminRequest(env, '/admin/keys/set', { method: 'POST', body: { tier: 'admin', key: 'AdminChosenKey99!' } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.key, undefined);
    assert.equal(body.tier, 'admin');
    assert.equal(body.version, 1);
    assert.equal(body.expires, 1700000000 + 2592000);
    const stored = JSON.parse(await kv.get('keys'));
    assert.equal(stored.tiers.admin.src, 'kv');
    const dumpText = JSON.stringify(Array.from(kv.dump().entries()));
    assert.ok(!dumpText.includes('AdminChosenKey99!'));
    for (const bad of ['abcdefg', 'abcd efghijkl', 'aaaaaaaaaaaa']) {
      const badRes = await adminRequest(env, '/admin/keys/set', { method: 'POST', body: { tier: 'admin', key: bad } });
      assert.equal(badRes.status, 400);
      assert.deepEqual(await badRes.json(), { error: 'invalid key' });
    }
  });
});

test('keys days handling and config ttl', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    await adminRequest(env, '/admin/keys');
    const zero = await (await adminRequest(env, '/admin/keys/rotate', { method: 'POST', body: { tier: 'friend', days: 0 } })).json();
    assert.equal(zero.expires, 0);
    const sevenRes = await adminRequest(env, '/admin/keys/rotate', { method: 'POST', body: { tier: 'friend', days: 7 } });
    assert.equal(sevenRes.status, 200);
    assert.equal((await sevenRes.json()).expires, 1700000000 + 604800);
    for (const badDays of [366, 1.5]) {
      const badRes = await adminRequest(env, '/admin/keys/rotate', { method: 'POST', body: { tier: 'friend', days: badDays } });
      assert.equal(badRes.status, 400);
      assert.deepEqual(await badRes.json(), { error: 'invalid days' });
    }
    const cfg = cloneConfig();
    cfg.keyTtlDays.friend = 0;
    await kv.put('cfg', JSON.stringify(cfg));
    const noDays = await (await adminRequest(env, '/admin/keys/rotate', { method: 'POST', body: { tier: 'friend' } })).json();
    assert.equal(noDays.expires, 0);
  });
});

test('rotate restarts clock and leaves other tiers byte-identical', async () => {
  await withClock(1700000000, async (c) => {
    const kv = createKv();
    const env = makeEnv(kv);
    await adminRequest(env, '/admin/keys');
    await adminRequest(env, '/admin/keys/set', { method: 'POST', body: { tier: 'admin', key: 'AdminChosenKey99!' } });
    const before = JSON.parse(await kv.get('keys'));
    c.advance(10 * 86400);
    const res = await adminRequest(env, '/admin/keys/rotate', { method: 'POST', body: { tier: 'friend' } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.expires, 1700000000 + 10 * 86400 + 2592000);
    const after = JSON.parse(await kv.get('keys'));
    assert.equal(JSON.stringify(after.tiers.public), JSON.stringify(before.tiers.public));
    assert.equal(JSON.stringify(after.tiers.admin), JSON.stringify(before.tiers.admin));
  });
});

test('set with key in use gives 409 with 0 puts', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    env.ACCESS_CODE = 'EnvAccessCode99!x';
    await adminRequest(env, '/admin/keys');
    await adminRequest(env, '/admin/keys/set', { method: 'POST', body: { tier: 'admin', key: 'AdminChosenKey99!' } });
    const putsBefore = kv.puts;
    const dup = await adminRequest(env, '/admin/keys/set', { method: 'POST', body: { tier: 'friend', key: 'AdminChosenKey99!' } });
    assert.equal(dup.status, 409);
    assert.deepEqual(await dup.json(), { error: 'key in use' });
    assert.equal(kv.puts, putsBefore);
    const dupEnv = await adminRequest(env, '/admin/keys/set', { method: 'POST', body: { tier: 'friend', key: 'EnvAccessCode99!x' } });
    assert.equal(dupEnv.status, 409);
    assert.deepEqual(await dupEnv.json(), { error: 'key in use' });
    assert.equal(kv.puts, putsBefore);
  });
});

test('rotating public converts env record to kv version 2', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    await adminRequest(env, '/admin/keys');
    const res = await adminRequest(env, '/admin/keys/rotate', { method: 'POST', body: { tier: 'public' } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.version, 2);
    const stored = JSON.parse(await kv.get('keys'));
    assert.equal(stored.tiers.public.src, 'kv');
    assert.equal(stored.tiers.public.version, 2);
    const getRes = await adminRequest(env, '/admin/keys');
    const getBody = await getRes.json();
    assert.equal(getBody.tiers.public.source, 'kv');
    assert.equal(getBody.tiers.public.version, 2);
    assert.equal(getBody.tiers.public.state, 'active');
  });
});

test('keys endpoints require auth, validate tier and days in order, and handle corrupt keys', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    const noAuthGet = await adminRequest(env, '/admin/keys', { auth: null });
    assert.equal(noAuthGet.status, 401);
    const noAuthRotate = await adminRequest(env, '/admin/keys/rotate', { method: 'POST', auth: null, body: { tier: 'friend' } });
    assert.equal(noAuthRotate.status, 401);
    const noAuthSet = await adminRequest(env, '/admin/keys/set', { method: 'POST', auth: null, body: { tier: 'friend', key: 'AdminChosenKey99!' } });
    assert.equal(noAuthSet.status, 401);
    await adminRequest(env, '/admin/keys');
    const badTier = await adminRequest(env, '/admin/keys/rotate', { method: 'POST', body: { tier: 'bogus' } });
    assert.equal(badTier.status, 400);
    assert.deepEqual(await badTier.json(), { error: 'invalid tier' });
    const orderTier = await adminRequest(env, '/admin/keys/set', { method: 'POST', body: { tier: 'bogus', days: 999, key: 'bad' } });
    assert.deepEqual(await orderTier.json(), { error: 'invalid tier' });
    const orderDays = await adminRequest(env, '/admin/keys/set', { method: 'POST', body: { tier: 'friend', days: 999, key: 'bad' } });
    assert.deepEqual(await orderDays.json(), { error: 'invalid days' });
    await kv.put('keys', 'not json{');
    const putsBefore = kv.puts;
    const corruptGet = await adminRequest(env, '/admin/keys');
    assert.equal(corruptGet.status, 500);
    assert.deepEqual(await corruptGet.json(), { error: 'keys corrupt' });
    assert.equal(kv.puts, putsBefore);
    assert.equal(await kv.get('keys'), 'not json{');
    const corruptRotate = await adminRequest(env, '/admin/keys/rotate', { method: 'POST', body: { tier: 'friend' } });
    assert.equal(corruptRotate.status, 500);
    assert.deepEqual(await corruptRotate.json(), { error: 'keys corrupt' });
    assert.equal(kv.puts, putsBefore);
    await kv.put('keys', JSON.stringify({ v: 1, tiers: { public: { src: 'bogus', version: 1, expires: 0 }, friend: null, admin: null } }));
    const corrupt2 = await adminRequest(env, '/admin/keys');
    assert.equal(corrupt2.status, 500);
    assert.deepEqual(await corrupt2.json(), { error: 'keys corrupt' });
  });
});

function makersList(n, prefix = 'maker') {
  return Array.from({ length: n }, (_, i) => `${prefix}-${i + 1}`);
}

function endpointFor(label) {
  return `https://fcm.googleapis.com/fcm/send/${label}`;
}

async function subscribeRequest(env, { endpoint, makers, retailers = false, accessCode }) {
  return worker.fetch(new Request('http://127.0.0.1/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      subscription: { endpoint, keys: { p256dh: 'test-p256dh-key', auth: 'test-auth-key' } },
      makers,
      retailers,
      accessCode,
    }),
  }), env, {});
}

async function rotateKey(env, tier, days) {
  const body = { tier };
  if (days !== undefined) body.days = days;
  const res = await adminRequest(env, '/admin/keys/rotate', { method: 'POST', body });
  assert.equal(res.status, 200);
  return res.json();
}

async function setKey(env, tier, key, days) {
  const body = { tier, key };
  if (days !== undefined) body.days = days;
  const res = await adminRequest(env, '/admin/keys/set', { method: 'POST', body });
  assert.equal(res.status, 200);
  return res.json();
}

async function subIdFor(endpoint) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 22);
}

function failKeys(kv) {
  return Array.from(kv.dump().keys()).filter((k) => k.startsWith('fail:'));
}

test('subscribe public env key gives access and stores tier/kver', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    const endpoint = endpointFor('public-1');
    const res = await subscribeRequest(env, { endpoint, makers: makersList(2), accessCode: env.ACCESS_CODE });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.changed, true);
    assert.deepEqual(body.access, { tier: 'public', maxMakers: 5, expires: 1700000000 + 2592000 });
    const rec = JSON.parse(await kv.get(`sub:${body.id}`));
    assert.equal(rec.tier, 'public');
    assert.equal(rec.kver, 1);
    assert.equal(rec.accessCode, undefined);
    assert.equal('accessCode' in rec, false);
  });
});

test('subscribe unchanged resave returns changed false with access and 0 puts', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    const endpoint = endpointFor('unchanged-1');
    const makers = makersList(2, 'umaker');
    const first = await subscribeRequest(env, { endpoint, makers, accessCode: env.ACCESS_CODE });
    assert.equal(first.status, 200);
    const putsBefore = kv.puts;
    const second = await subscribeRequest(env, { endpoint, makers, accessCode: env.ACCESS_CODE });
    assert.equal(second.status, 200);
    const body = await second.json();
    assert.equal(body.changed, false);
    assert.deepEqual(body.access, { tier: 'public', maxMakers: 5, expires: 1700000000 + 2592000 });
    assert.equal(kv.puts, putsBefore);
  });
});

test('subscribe public limit 5 ok, 6 gives too_many_makers with 0 puts and no fail key', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    const okRes = await subscribeRequest(env, { endpoint: endpointFor('limit-ok'), makers: makersList(5), accessCode: env.ACCESS_CODE });
    assert.equal(okRes.status, 200);
    const putsBefore = kv.puts;
    const res = await subscribeRequest(env, { endpoint: endpointFor('limit-bad'), makers: makersList(6), accessCode: env.ACCESS_CODE });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.error, 'too_many_makers');
    assert.deepEqual(body.access, { tier: 'public', maxMakers: 5, expires: 1700000000 + 2592000 });
    assert.equal(kv.puts, putsBefore);
    assert.deepEqual(failKeys(kv), []);
  });
});

test('subscribe friend and admin limits, friend key case/hyphen insensitive, set key exact', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    await adminRequest(env, '/admin/keys');
    const friend = await rotateKey(env, 'friend');
    const admin = await rotateKey(env, 'admin');
    const f10 = await subscribeRequest(env, { endpoint: endpointFor('friend-10'), makers: makersList(10, 'fmaker'), accessCode: friend.key });
    assert.equal(f10.status, 200);
    assert.deepEqual((await f10.json()).access, { tier: 'friend', maxMakers: 10, expires: 1700000000 + 2592000 });
    const f11 = await subscribeRequest(env, { endpoint: endpointFor('friend-11'), makers: makersList(11, 'fmaker'), accessCode: friend.key });
    assert.equal(f11.status, 403);
    assert.equal((await f11.json()).error, 'too_many_makers');
    const a11 = await subscribeRequest(env, { endpoint: endpointFor('admin-11'), makers: makersList(11, 'amaker'), accessCode: admin.key });
    assert.equal(a11.status, 200);
    const aBody = await a11.json();
    assert.equal(aBody.access.tier, 'admin');
    assert.equal(aBody.access.maxMakers, 70);
    const upper = friend.key.replace(/-/g, '').toUpperCase();
    const upperRes = await subscribeRequest(env, { endpoint: endpointFor('friend-upper'), makers: makersList(1, 'fmaker'), accessCode: upper });
    assert.equal(upperRes.status, 200);
    await setKey(env, 'friend', 'MyChosenKey99!x');
    const exactRes = await subscribeRequest(env, { endpoint: endpointFor('friend-exact'), makers: makersList(1, 'fmaker'), accessCode: 'MyChosenKey99!x' });
    assert.equal(exactRes.status, 200);
    const wrongCaseRes = await subscribeRequest(env, { endpoint: endpointFor('friend-wrongcase'), makers: makersList(1, 'fmaker'), accessCode: 'mychosenkey99!x' });
    assert.equal(wrongCaseRes.status, 403);
    assert.deepEqual(await wrongCaseRes.json(), { error: 'bad_access_code' });
  });
});

test('subscribe expired tier key gives bad_access_code and fail key, other tiers still work', async () => {
  await withClock(1700000000, async (c) => {
    const kv = createKv();
    const env = makeEnv(kv);
    await adminRequest(env, '/admin/keys');
    const friend = await rotateKey(env, 'friend', 1);
    assert.equal(friend.expires, 1700000000 + 86400);
    c.advance(2 * 86400);
    const res = await subscribeRequest(env, { endpoint: endpointFor('expired-friend'), makers: makersList(1), accessCode: friend.key });
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'bad_access_code' });
    assert.ok(failKeys(kv).length >= 1);
    const pubRes = await subscribeRequest(env, { endpoint: endpointFor('still-public'), makers: makersList(1), accessCode: env.ACCESS_CODE });
    assert.equal(pubRes.status, 200);
  });
});

test('subscribe rotation invalidates old friend key and stores new kver', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    await adminRequest(env, '/admin/keys');
    const first = await rotateKey(env, 'friend');
    const endpoint = endpointFor('rotate-friend');
    const okRes = await subscribeRequest(env, { endpoint, makers: makersList(2, 'rmaker'), accessCode: first.key });
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    let rec = JSON.parse(await kv.get(`sub:${okBody.id}`));
    assert.equal(rec.kver, 1);
    const second = await rotateKey(env, 'friend');
    assert.equal(second.version, 2);
    const oldRes = await subscribeRequest(env, { endpoint: endpointFor('rotate-old'), makers: makersList(1, 'rmaker'), accessCode: first.key });
    assert.equal(oldRes.status, 403);
    assert.deepEqual(await oldRes.json(), { error: 'bad_access_code' });
    const newRes = await subscribeRequest(env, { endpoint, makers: makersList(2, 'rmaker'), accessCode: second.key });
    assert.equal(newRes.status, 200);
    const newBody = await newRes.json();
    rec = JSON.parse(await kv.get(`sub:${newBody.id}`));
    assert.equal(rec.tier, 'friend');
    assert.equal(rec.kver, 2);
  });
});

test('subscribe after set public old ACCESS_CODE gives 403', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    const oldCode = env.ACCESS_CODE;
    await adminRequest(env, '/admin/keys');
    await setKey(env, 'public', 'PublicChosenKey99!');
    const res = await subscribeRequest(env, { endpoint: endpointFor('public-set-old'), makers: makersList(1), accessCode: oldCode });
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'bad_access_code' });
    const okRes = await subscribeRequest(env, { endpoint: endpointFor('public-set-new'), makers: makersList(1), accessCode: 'PublicChosenKey99!' });
    assert.equal(okRes.status, 200);
    assert.equal((await okRes.json()).access.tier, 'public');
  });
});

test('subscribe rotated-away, unknown and malformed keys give identical bad_access_code', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    await adminRequest(env, '/admin/keys');
    const first = await rotateKey(env, 'friend');
    await rotateKey(env, 'friend');
    const rotatedRes = await subscribeRequest(env, { endpoint: endpointFor('bad-rotated'), makers: makersList(1), accessCode: first.key });
    assert.equal(rotatedRes.status, 403);
    assert.deepEqual(await rotatedRes.json(), { error: 'bad_access_code' });
    const unknownRes = await subscribeRequest(env, { endpoint: endpointFor('bad-unknown'), makers: makersList(1), accessCode: 'abcdefghijkmnpqrstuv' });
    assert.equal(unknownRes.status, 403);
    assert.deepEqual(await unknownRes.json(), { error: 'bad_access_code' });
    const malformedRes = await subscribeRequest(env, { endpoint: endpointFor('bad-malformed'), makers: makersList(1), accessCode: 'x' });
    assert.equal(malformedRes.status, 403);
    assert.deepEqual(await malformedRes.json(), { error: 'bad_access_code' });
  });
});

test('subscribe ACCESS_CODE unset and fresh KV gives 503 with 0 puts', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    env.ACCESS_CODE = undefined;
    const putsBefore = kv.puts;
    const res = await subscribeRequest(env, { endpoint: endpointFor('no-code'), makers: makersList(1), accessCode: 'whatever123456' });
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: 'access_code_not_configured' });
    assert.equal(kv.puts, putsBefore);
  });
});

test('subscribe existing over-limit record can resave same or fewer but not add', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    await adminRequest(env, '/admin/keys');
    const endpoint = endpointFor('over-limit');
    const id = await subIdFor(endpoint);
    const seven = makersList(7, 'omaker');
    await kv.put(`sub:${id}`, JSON.stringify({
      id,
      endpoint,
      keys: { p256dh: 'test-p256dh-key', auth: 'test-auth-key' },
      makers: seven,
      retailers: false,
      tier: 'public',
      kver: 1,
      created: 1700000000,
      updated: 1700000000,
      last_test: 0,
    }));
    const sameRes = await subscribeRequest(env, { endpoint, makers: seven, accessCode: env.ACCESS_CODE });
    assert.equal(sameRes.status, 200);
    const addedRes = await subscribeRequest(env, { endpoint, makers: [...seven, 'omaker-8'], accessCode: env.ACCESS_CODE });
    assert.equal(addedRes.status, 403);
    const addedBody = await addedRes.json();
    assert.equal(addedBody.error, 'too_many_makers');
    assert.equal(addedBody.access.tier, 'public');
    const removedRes = await subscribeRequest(env, { endpoint, makers: seven.slice(0, 6), accessCode: env.ACCESS_CODE });
    assert.equal(removedRes.status, 200);
  });
});

test('subscribe tier change rewrites retained index entries, same-tier rekey writes only sub', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    await adminRequest(env, '/admin/keys');
    const endpoint = endpointFor('tier-change');
    const makers = makersList(2, 'tmaker');
    const pubRes = await subscribeRequest(env, { endpoint, makers, accessCode: env.ACCESS_CODE });
    assert.equal(pubRes.status, 200);
    const pubBody = await pubRes.json();
    const id = pubBody.id;
    let idx = JSON.parse(await kv.get('idx:tmaker-1'));
    assert.deepEqual(idx, [[id, 0, 'p']]);
    const friend = await rotateKey(env, 'friend');
    const putsBefore = kv.puts;
    const friendRes = await subscribeRequest(env, { endpoint, makers, accessCode: friend.key });
    assert.equal(friendRes.status, 200);
    assert.equal(kv.puts - putsBefore, 3);
    idx = JSON.parse(await kv.get('idx:tmaker-1'));
    assert.deepEqual(idx, [[id, 0, 'f']]);
    idx = JSON.parse(await kv.get('idx:tmaker-2'));
    assert.deepEqual(idx, [[id, 0, 'f']]);
    const friend2 = await rotateKey(env, 'friend');
    const putsBefore2 = kv.puts;
    const rekeyRes = await subscribeRequest(env, { endpoint, makers, accessCode: friend2.key });
    assert.equal(rekeyRes.status, 200);
    assert.equal(kv.puts - putsBefore2, 1);
    const rec = JSON.parse(await kv.get(`sub:${id}`));
    assert.equal(rec.kver, 2);
  });
});

test('subscribe legacy record without tier/kver writes only sub record', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    await adminRequest(env, '/admin/keys');
    const endpoint = endpointFor('legacy-1');
    const id = await subIdFor(endpoint);
    const makers = makersList(2, 'lmaker');
    await kv.put(`sub:${id}`, JSON.stringify({
      id,
      endpoint,
      keys: { p256dh: 'test-p256dh-key', auth: 'test-auth-key' },
      makers,
      retailers: false,
      created: 1700000000,
      updated: 1700000000,
      last_test: 0,
    }));
    for (const m of makers) {
      await kv.put(`idx:${m}`, JSON.stringify([[id, 0]]));
    }
    const putsBefore = kv.puts;
    const res = await subscribeRequest(env, { endpoint, makers, accessCode: env.ACCESS_CODE });
    assert.equal(res.status, 200);
    assert.equal(kv.puts - putsBefore, 1);
    const rec = JSON.parse(await kv.get(`sub:${id}`));
    assert.equal(rec.tier, 'public');
    assert.equal(rec.kver, 1);
    assert.deepEqual(JSON.parse(await kv.get('idx:lmaker-1')), [[id, 0]]);
  });
});

test('GET /admin/stats counts per tier, retailers, total, and leaks no ids/endpoints', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    await adminRequest(env, '/admin/keys');
    const friend = await rotateKey(env, 'friend');
    const admin = await rotateKey(env, 'admin');
    const pubEndpoint = endpointFor('stats-public');
    const friendEndpoint = endpointFor('stats-friend');
    const adminEndpoint = endpointFor('stats-admin');
    const pubRes = await subscribeRequest(env, { endpoint: pubEndpoint, makers: ['alpha-maker', 'beta-maker'], retailers: true, accessCode: env.ACCESS_CODE });
    assert.equal(pubRes.status, 200);
    const pubBody = await pubRes.json();
    const friendRes = await subscribeRequest(env, { endpoint: friendEndpoint, makers: ['alpha-maker'], retailers: false, accessCode: friend.key });
    assert.equal(friendRes.status, 200);
    const friendBody = await friendRes.json();
    const adminRes = await subscribeRequest(env, { endpoint: adminEndpoint, makers: ['alpha-maker', 'beta-maker'], retailers: false, accessCode: admin.key });
    assert.equal(adminRes.status, 200);
    const adminBody = await adminRes.json();
    const res = await adminRequest(env, '/admin/stats');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.next_cursor, null);
    assert.equal(body.total_subscriptions, 3);
    assert.deepEqual(body.makers, [
      { maker: 'alpha-maker', subscribers: 3, retailers: 1, byTier: { public: 1, friend: 1, admin: 1 } },
      { maker: 'beta-maker', subscribers: 2, retailers: 1, byTier: { public: 1, friend: 0, admin: 1 } },
    ]);
    const text = JSON.stringify(body);
    for (const secret of [pubBody.id, friendBody.id, adminBody.id, pubEndpoint, friendEndpoint, adminEndpoint]) {
      assert.ok(!text.includes(secret));
    }
    assert.ok(!text.includes('fcm.googleapis.com'));
  });
});

test('GET /admin/stats legacy entries count as public and route requires auth', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    const endpoint = endpointFor('stats-legacy');
    const id = await subIdFor(endpoint);
    await kv.put(`sub:${id}`, JSON.stringify({
      id,
      endpoint,
      keys: { p256dh: 'test-p256dh-key', auth: 'test-auth-key' },
      makers: ['legacy-maker'],
      retailers: true,
      created: 1700000000,
      updated: 1700000000,
      last_test: 0,
    }));
    await kv.put('idx:legacy-maker', JSON.stringify([[id, 1]]));
    const noAuth = await adminRequest(env, '/admin/stats', { auth: null });
    assert.equal(noAuth.status, 401);
    assert.deepEqual(await noAuth.json(), { error: 'unauthorized' });
    const res = await adminRequest(env, '/admin/stats');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.makers, [
      { maker: 'legacy-maker', subscribers: 1, retailers: 1, byTier: { public: 1, friend: 0, admin: 0 } },
    ]);
    assert.equal(body.total_subscriptions, 1);
    assert.equal(body.next_cursor, null);
    const text = JSON.stringify(body);
    assert.ok(!text.includes(id));
    assert.ok(!text.includes(endpoint));
  });
});

test('GET /admin/stats paginates at 40 and total_subscriptions only on first page', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    for (let i = 0; i < 45; i++) {
      const maker = `page-maker-${String(i).padStart(2, '0')}`;
      await kv.put(`idx:${maker}`, JSON.stringify([['someid' + i, 0, 'p']]));
    }
    const first = await adminRequest(env, '/admin/stats');
    assert.equal(first.status, 200);
    const firstBody = await first.json();
    assert.equal(firstBody.makers.length, 40);
    assert.equal(firstBody.makers[0].maker, 'page-maker-00');
    assert.equal(firstBody.makers[39].maker, 'page-maker-39');
    assert.ok(firstBody.next_cursor !== null && firstBody.next_cursor !== undefined);
    assert.equal(firstBody.total_subscriptions, 0);
    const second = await adminRequest(env, `/admin/stats?cursor=${encodeURIComponent(firstBody.next_cursor)}`);
    assert.equal(second.status, 200);
    const secondBody = await second.json();
    assert.equal(secondBody.makers.length, 5);
    assert.equal(secondBody.makers[0].maker, 'page-maker-40');
    assert.equal(secondBody.makers[4].maker, 'page-maker-44');
    assert.equal(secondBody.next_cursor, null);
    assert.equal(secondBody.total_subscriptions, null);
  });
});

let notifyCryptoReady = false;
let notifySubscriberKeys = null;

async function ensureNotifyCrypto() {
  if (notifyCryptoReady) return notifySubscriberKeys;
  const vapidPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const vapidSpki = new Uint8Array(await crypto.subtle.exportKey('spki', vapidPair.publicKey));
  const vapidPrivJwk = await crypto.subtle.exportKey('jwk', vapidPair.privateKey);
  setVapid({ publicKey: b64url(vapidSpki.slice(-65)), privateKey: vapidPrivJwk.d });
  const subPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const subSpki = new Uint8Array(await crypto.subtle.exportKey('spki', subPair.publicKey));
  notifySubscriberKeys = { p256dh: b64url(subSpki.slice(-65)), auth: b64url(crypto.getRandomValues(new Uint8Array(16))) };
  notifyCryptoReady = true;
  return notifySubscriberKeys;
}

async function seedNotifySub(kv, { label, tier, kver }) {
  const keys = await ensureNotifyCrypto();
  const endpoint = endpointFor(label);
  const id = await subIdFor(endpoint);
  const rec = {
    id,
    endpoint,
    keys,
    makers: ['test-maker'],
    retailers: false,
    created: 1700000000,
    updated: 1700000000,
    last_test: 0,
  };
  if (tier !== undefined) rec.tier = tier;
  if (kver !== undefined) rec.kver = kver;
  await kv.put(`sub:${id}`, JSON.stringify(rec));
  return { id, endpoint, rec };
}

async function notifyRequest(env) {
  return worker.fetch(new Request('http://127.0.0.1/notify', {
    method: 'POST',
    headers: { Authorization: 'Bearer secret', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      batches: [{
        key: 'notify-batch-1',
        maker: 'test-maker',
        source: 'direct',
        has_direct_shop: true,
        title: 'Test title',
        body: 'Test body',
        url: '/stock-watch/',
        tag: 'notify-test',
      }],
    }),
  }), env, {});
}

async function withPushStub(fn, status = 201) {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { calls.push(String(url)); return { status }; };
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('notify legacy subscription is sent when keys missing and when public v1 unexpired', async () => {
  await ensureNotifyCrypto();
  await withClock(1700000000, async () => {
    {
      const kv = createKv();
      const env = makeEnv(kv);
      const { id, endpoint } = await seedNotifySub(kv, { label: 'notify-legacy-missing' });
      await kv.put('idx:test-maker', JSON.stringify([[id, 0]]));
      await withPushStub(async (calls) => {
        const res = await notifyRequest(env);
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.sent, 1);
        assert.equal(body.skipped, 0);
        assert.deepEqual(calls, [endpoint]);
      });
      assert.ok(await kv.get(`sub:${id}`));
    }
    {
      const kv = createKv();
      const env = makeEnv(kv);
      const { id, endpoint } = await seedNotifySub(kv, { label: 'notify-legacy-v1' });
      await kv.put('idx:test-maker', JSON.stringify([[id, 0]]));
      await kv.put('keys', JSON.stringify({ v: 1, tiers: { public: { src: 'env', version: 1, setAt: 1700000000, expires: 1700000000 + 2592000 }, friend: null, admin: null } }));
      await withPushStub(async (calls) => {
        const res = await notifyRequest(env);
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.sent, 1);
        assert.equal(body.skipped, 0);
        assert.deepEqual(calls, [endpoint]);
      });
    }
  });
});

test('notify after public rotation skips legacy and old kver, sends kver 2', async () => {
  await ensureNotifyCrypto();
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    const legacy = await seedNotifySub(kv, { label: 'notify-rot-legacy' });
    const oldRec = await seedNotifySub(kv, { label: 'notify-rot-old', tier: 'public', kver: 1 });
    const newRec = await seedNotifySub(kv, { label: 'notify-rot-new', tier: 'public', kver: 2 });
    await kv.put('idx:test-maker', JSON.stringify([[legacy.id, 0], [oldRec.id, 0, 'p'], [newRec.id, 0, 'p']]));
    await kv.put('keys', JSON.stringify({ v: 1, tiers: { public: { src: 'kv', version: 2, setAt: 1700000000, expires: 1700000000 + 2592000 }, friend: null, admin: null } }));
    await withPushStub(async (calls) => {
      const res = await notifyRequest(env);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.sent, 1);
      assert.equal(body.skipped, 2);
      assert.equal(body.failed, 0);
      assert.equal(body.pruned, 0);
      assert.deepEqual(calls, [newRec.endpoint]);
    });
    assert.ok(await kv.get(`sub:${legacy.id}`));
    assert.ok(await kv.get(`sub:${oldRec.id}`));
    assert.ok(await kv.get(`sub:${newRec.id}`));
  });
});

test('notify expired friend tier skips friend but sends public', async () => {
  await ensureNotifyCrypto();
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    const friend = await seedNotifySub(kv, { label: 'notify-expired-friend', tier: 'friend', kver: 1 });
    const pub = await seedNotifySub(kv, { label: 'notify-expired-public', tier: 'public', kver: 1 });
    await kv.put('idx:test-maker', JSON.stringify([[friend.id, 0, 'f'], [pub.id, 0, 'p']]));
    await kv.put('keys', JSON.stringify({ v: 1, tiers: { public: { src: 'env', version: 1, setAt: 1700000000, expires: 1700000000 + 2592000 }, friend: { src: 'kv', version: 1, setAt: 1700000000, expires: 1699999999 }, admin: null } }));
    await withPushStub(async (calls) => {
      const res = await notifyRequest(env);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.sent, 1);
      assert.equal(body.skipped, 1);
      assert.deepEqual(calls, [pub.endpoint]);
    });
    assert.ok(await kv.get(`sub:${friend.id}`));
    assert.ok(await kv.get(`sub:${pub.id}`));
  });
});

test('notify with keys missing sends everything and skipped is 0', async () => {
  await ensureNotifyCrypto();
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    const a = await seedNotifySub(kv, { label: 'notify-missing-a', tier: 'public', kver: 1 });
    const b = await seedNotifySub(kv, { label: 'notify-missing-b', tier: 'friend', kver: 1 });
    await kv.put('idx:test-maker', JSON.stringify([[a.id, 0, 'p'], [b.id, 0, 'f']]));
    await withPushStub(async (calls) => {
      const res = await notifyRequest(env);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.sent, 2);
      assert.equal(body.skipped, 0);
      assert.equal(calls.length, 2);
      assert.deepEqual([...calls].sort(), [a.endpoint, b.endpoint].sort());
    });
  });
});

test('notify reads keys exactly once per request', async () => {
  await ensureNotifyCrypto();
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    const { id, endpoint } = await seedNotifySub(kv, { label: 'notify-one-keys-read' });
    await kv.put('idx:test-maker', JSON.stringify([[id, 0, 'p']]));
    await kv.put('keys', JSON.stringify({ v: 1, tiers: { public: { src: 'env', version: 1, setAt: 1700000000, expires: 1700000000 + 2592000 }, friend: null, admin: null } }));
    let keysGets = 0;
    const originalGet = kv.get.bind(kv);
    kv.get = async (key) => { if (key === 'keys') keysGets++; return originalGet(key); };
    await withPushStub(async (calls) => {
      const res = await notifyRequest(env);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.sent, 1);
      assert.equal(body.skipped, 0);
      assert.deepEqual(calls, [endpoint]);
    });
    assert.equal(keysGets, 1);
  });
});

test('notify skipped records remain in KV', async () => {
  await ensureNotifyCrypto();
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    const { id } = await seedNotifySub(kv, { label: 'notify-skipped-remains', tier: 'public', kver: 1 });
    await kv.put('idx:test-maker', JSON.stringify([[id, 0, 'p']]));
    await kv.put('keys', JSON.stringify({ v: 1, tiers: { public: { src: 'kv', version: 2, setAt: 1700000000, expires: 1700000000 + 2592000 }, friend: null, admin: null } }));
    await withPushStub(async (calls) => {
      const res = await notifyRequest(env);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.sent, 0);
      assert.equal(body.skipped, 1);
      assert.equal(body.pruned, 0);
      assert.deepEqual(calls, []);
    });
    assert.ok(await kv.get(`sub:${id}`));
    assert.deepEqual(JSON.parse(await kv.get('idx:test-maker')), [[id, 0, 'p']]);
  });
});

test('admin test-push requires auth and validates maker, message, dryRun, and cursor', async () => {
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    const noAuth = await adminRequest(env, '/admin/test-push', { method: 'POST', auth: null, body: { maker: 'test-maker', dryRun: true } });
    assert.equal(noAuth.status, 401);
    assert.deepEqual(await noAuth.json(), { error: 'unauthorized' });
    const badMaker = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { maker: 'Bad Slug', dryRun: true } });
    assert.equal(badMaker.status, 400);
    assert.deepEqual(await badMaker.json(), { error: 'invalid maker' });
    const missingMaker = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { dryRun: true } });
    assert.equal(missingMaker.status, 400);
    assert.deepEqual(await missingMaker.json(), { error: 'invalid maker' });
    const nullBody = await adminRequest(env, '/admin/test-push', { method: 'POST', body: 'null' });
    assert.equal(nullBody.status, 400);
    assert.deepEqual(await nullBody.json(), { error: 'invalid maker' });
    const longTitle = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { maker: 'test-maker', dryRun: true, title: 'x'.repeat(101) } });
    assert.equal(longTitle.status, 400);
    assert.deepEqual(await longTitle.json(), { error: 'invalid message' });
    const longBody = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { maker: 'test-maker', dryRun: true, body: 'x'.repeat(301) } });
    assert.equal(longBody.status, 400);
    assert.deepEqual(await longBody.json(), { error: 'invalid message' });
    const wrongTitle = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { maker: 'test-maker', dryRun: true, title: 5 } });
    assert.equal(wrongTitle.status, 400);
    assert.deepEqual(await wrongTitle.json(), { error: 'invalid message' });
    const badDryRun = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { maker: 'test-maker', dryRun: 'yes' } });
    assert.equal(badDryRun.status, 400);
    assert.deepEqual(await badDryRun.json(), { error: 'invalid dryRun' });
    for (const bad of ['', 'x'.repeat(65), 7]) {
      const badCursor = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { maker: 'test-maker', dryRun: true, cursor: bad } });
      assert.equal(badCursor.status, 400);
      assert.deepEqual(await badCursor.json(), { error: 'invalid cursor' });
    }
    const noDryRunFlag = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { maker: 'test-maker' } });
    assert.equal(noDryRunFlag.status, 200);
    const noDryRunFlagBody = await noDryRunFlag.json();
    assert.equal(noDryRunFlagBody.ok, true);
    assert.equal(noDryRunFlagBody.dryRun, false);
    assert.equal(noDryRunFlagBody.sent, 0);
    const dryRunFalse = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { maker: 'test-maker', dryRun: false } });
    assert.equal(dryRunFalse.status, 200);
    const dryRunFalseBody = await dryRunFalse.json();
    assert.equal(dryRunFalseBody.ok, true);
    assert.equal(dryRunFalseBody.dryRun, false);
    assert.equal(dryRunFalseBody.sent, 0);
    const empty = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { maker: 'no-such-maker', dryRun: true } });
    assert.equal(empty.status, 200);
    const emptyBody = await empty.json();
    assert.equal(emptyBody.ok, true);
    assert.equal(emptyBody.dryRun, true);
    assert.equal(emptyBody.recipients, 0);
    assert.equal(emptyBody.skipped, 0);
    assert.equal(emptyBody.remaining, 0);
    assert.equal(emptyBody.next_cursor, null);
    assert.equal(emptyBody.total, 0);
  });
});

test('admin test-push dryRun counts live recipients across tiers and skips non-live with 0 fetches', async () => {
  await ensureNotifyCrypto();
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    await kv.put('keys', JSON.stringify({
      v: 1,
      tiers: {
        public: { src: 'env', version: 1, setAt: 1700000000, expires: 1700000000 + 2592000 },
        friend: { src: 'kv', version: 1, setAt: 1700000000, expires: 1700000000 + 2592000 },
        admin: { src: 'kv', version: 1, setAt: 1700000000, expires: 1700000000 + 2592000 },
      },
    }));
    const pub = await seedNotifySub(kv, { label: 'tp-live-public', tier: 'public', kver: 1 });
    const friend = await seedNotifySub(kv, { label: 'tp-live-friend', tier: 'friend', kver: 1 });
    const adminSub = await seedNotifySub(kv, { label: 'tp-live-admin', tier: 'admin', kver: 1 });
    const dead = await seedNotifySub(kv, { label: 'tp-dead-friend', tier: 'friend', kver: 2 });
    const missingId = 'tp-missing-id-000000000000';
    const sorted = [pub.id, friend.id, adminSub.id, dead.id, missingId].sort();
    await kv.put('idx:test-maker', JSON.stringify([
      [pub.id, 0, 'p'],
      [friend.id, 0, 'f'],
      [adminSub.id, 0, 'a'],
      [dead.id, 0, 'f'],
      [missingId, 0, 'f'],
    ]));
    await withPushStub(async (calls) => {
      const res = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { maker: 'test-maker', dryRun: true } });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.equal(body.dryRun, true);
      assert.equal(body.recipients, 3);
      assert.equal(body.skipped, 1);
      assert.equal(body.remaining, 0);
      assert.equal(body.next_cursor, sorted[4]);
      assert.equal(body.total, 5);
      assert.deepEqual(calls, []);
    });
  });
});

test('admin test-push cursor and chunk paging with CHUNK_SIZE 2', async () => {
  await ensureNotifyCrypto();
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv, { CHUNK_SIZE: '2' });
    await kv.put('keys', JSON.stringify({
      v: 1,
      tiers: {
        public: { src: 'env', version: 1, setAt: 1700000000, expires: 1700000000 + 2592000 },
        friend: null,
        admin: null,
      },
    }));
    const subs = [];
    for (const label of ['tp-page-a', 'tp-page-b', 'tp-page-c']) {
      subs.push(await seedNotifySub(kv, { label, tier: 'public', kver: 1 }));
    }
    const sorted = subs.map((s) => s.id).sort();
    await kv.put('idx:test-maker', JSON.stringify(subs.map((s) => [s.id, 0, 'p'])));
    const first = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { maker: 'test-maker', dryRun: true } });
    assert.equal(first.status, 200);
    const firstBody = await first.json();
    assert.equal(firstBody.recipients, 2);
    assert.equal(firstBody.skipped, 0);
    assert.equal(firstBody.remaining, 1);
    assert.equal(firstBody.next_cursor, sorted[1]);
    assert.equal(firstBody.total, 3);
    const second = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { maker: 'test-maker', dryRun: true, cursor: firstBody.next_cursor } });
    assert.equal(second.status, 200);
    const secondBody = await second.json();
    assert.equal(secondBody.recipients, 1);
    assert.equal(secondBody.skipped, 0);
    assert.equal(secondBody.remaining, 0);
    assert.equal(secondBody.next_cursor, sorted[2]);
    assert.equal(secondBody.total, 3);
  });
});

test('admin test-push dryRun leaves skipped records in KV', async () => {
  await ensureNotifyCrypto();
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    await kv.put('keys', JSON.stringify({ v: 1, tiers: { public: { src: 'kv', version: 2, setAt: 1700000000, expires: 1700000000 + 2592000 }, friend: null, admin: null } }));
    const { id } = await seedNotifySub(kv, { label: 'tp-skipped-remains', tier: 'public', kver: 1 });
    await kv.put('idx:test-maker', JSON.stringify([[id, 0, 'p']]));
    await withPushStub(async (calls) => {
      const res = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { maker: 'test-maker', dryRun: true } });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.recipients, 0);
      assert.equal(body.skipped, 1);
      assert.equal(body.remaining, 0);
      assert.equal(body.total, 1);
      assert.deepEqual(calls, []);
    });
    assert.ok(await kv.get(`sub:${id}`));
    assert.deepEqual(JSON.parse(await kv.get('idx:test-maker')), [[id, 0, 'p']]);
  });
});

test('admin test-push sends to live recipients across tiers and skips non-live', async () => {
  await ensureNotifyCrypto();
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    await kv.put('keys', JSON.stringify({
      v: 1,
      tiers: {
        public: { src: 'env', version: 1, setAt: 1700000000, expires: 1700000000 + 2592000 },
        friend: { src: 'kv', version: 1, setAt: 1700000000, expires: 1700000000 + 2592000 },
        admin: { src: 'kv', version: 1, setAt: 1700000000, expires: 1700000000 + 2592000 },
      },
    }));
    const pub = await seedNotifySub(kv, { label: 'tp-send-public', tier: 'public', kver: 1 });
    const friend = await seedNotifySub(kv, { label: 'tp-send-friend', tier: 'friend', kver: 1 });
    const adminSub = await seedNotifySub(kv, { label: 'tp-send-admin', tier: 'admin', kver: 1 });
    const dead = await seedNotifySub(kv, { label: 'tp-send-dead', tier: 'friend', kver: 2 });
    await kv.put('idx:test-maker', JSON.stringify([
      [pub.id, 0, 'p'],
      [friend.id, 0, 'f'],
      [adminSub.id, 0, 'a'],
      [dead.id, 0, 'f'],
    ]));
    await withPushStub(async (calls) => {
      const dry = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { maker: 'test-maker', dryRun: true } });
      assert.equal(dry.status, 200);
      assert.equal((await dry.json()).recipients, 3);
      assert.equal(calls.length, 0);
      const res = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { maker: 'test-maker', dryRun: false } });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.equal(body.dryRun, false);
      assert.equal(body.sent, 3);
      assert.equal(body.skipped, 1);
      assert.equal(body.failed, 0);
      assert.equal(body.pruned, 0);
      assert.equal(calls.length, 3);
      assert.deepEqual([...calls].sort(), [pub.endpoint, friend.endpoint, adminSub.endpoint].sort());
    });
    assert.ok(await kv.get(`sub:${dead.id}`));
  });
});

test('admin test-push sends with custom title and body', async () => {
  await ensureNotifyCrypto();
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    await kv.put('keys', JSON.stringify({ v: 1, tiers: { public: { src: 'env', version: 1, setAt: 1700000000, expires: 1700000000 + 2592000 }, friend: null, admin: null } }));
    const sub = await seedNotifySub(kv, { label: 'tp-send-custom', tier: 'public', kver: 1 });
    await kv.put('idx:test-maker', JSON.stringify([[sub.id, 0, 'p']]));
    await withPushStub(async (calls) => {
      const res = await adminRequest(env, '/admin/test-push', {
        method: 'POST',
        body: { maker: 'test-maker', title: 'Custom title', body: 'Custom body' },
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.equal(body.sent, 1);
      assert.equal(body.skipped, 0);
      assert.equal(calls.length, 1);
      assert.deepEqual(calls, [sub.endpoint]);
    });
  });
});

test('admin test-push prunes a dead endpoint on 410', async () => {
  await ensureNotifyCrypto();
  await withClock(1700000000, async () => {
    const kv = createKv();
    const env = makeEnv(kv);
    await kv.put('keys', JSON.stringify({ v: 1, tiers: { public: { src: 'env', version: 1, setAt: 1700000000, expires: 1700000000 + 2592000 }, friend: null, admin: null } }));
    const { id, endpoint } = await seedNotifySub(kv, { label: 'tp-send-gone', tier: 'public', kver: 1 });
    await kv.put('idx:test-maker', JSON.stringify([[id, 0, 'p']]));
    await withPushStub(async (calls) => {
      const res = await adminRequest(env, '/admin/test-push', { method: 'POST', body: { maker: 'test-maker' } });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.sent, 0);
      assert.equal(body.skipped, 0);
      assert.equal(body.pruned, 1);
      assert.deepEqual(calls, [endpoint]);
    }, 410);
    assert.equal(await kv.get(`sub:${id}`), null);
  });
});
