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
