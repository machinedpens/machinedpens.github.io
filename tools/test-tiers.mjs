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
import { createKv, makeEnv, ADMIN, useClock } from './test-harness.mjs';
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
  assert.equal(validateKeyInput('abcdefghijkl'), true);
  assert.equal(validateKeyInput('abcdefghijk'), false);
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
    for (const bad of ['abcdefghijk', 'abcd efghijkl', 'aaaaaaaaaaaa']) {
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
