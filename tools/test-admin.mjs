import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from './push-admin.mjs';

const ENV = {
  PUSH_ADMIN_URL: 'https://push.example.test',
  PUSH_ADMIN_SECRET: 'test-admin-secret-0123456789abcdef',
};
const NOW = 1735689600;

function makeIo(overrides = {}) {
  const lines = [];
  const errors = [];
  const io = {
    log: (...a) => lines.push(a.join(' ')),
    error: (...a) => errors.push(a.join(' ')),
    nowSec: () => NOW,
    now: () => NOW * 1000,
    ...overrides,
  };
  return { io, lines, errors, output: () => [...lines, ...errors].join('\n') };
}

function stubFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    calls.push({ url, method: opts.method || 'GET', headers: opts.headers || {}, body, rawBody: opts.body });
    const result = await handler(url, opts, body, calls.length);
    const status = result && result.status != null ? result.status : 200;
    const data = result && result.data !== undefined ? result.data : (result || {});
    return {
      status,
      ok: status >= 200 && status < 300,
      text: async () => JSON.stringify(data),
      json: async () => data,
    };
  };
  return { fetchImpl, calls };
}

function sampleConfig() {
  return {
    v: 2,
    tiers: {
      public: { maxMakers: 5 },
      friend: { maxMakers: 10 },
      admin: { maxMakers: 70 },
    },
    keyTtlDays: { public: 30, friend: 30, admin: 30 },
    fast: { enabled: false, watches: ['autmog'] },
  };
}

test('bearer header is sent', async () => {
  const { fetchImpl, calls } = stubFetch(() => ({
    status: 200,
    data: {
      ok: true,
      tiers: {
        public: { set: true, state: 'active', version: 1, source: 'env', setAt: NOW, expires: 0 },
        friend: { set: false, state: 'unset', version: null, source: null, setAt: null, expires: null },
        admin: { set: false, state: 'unset', version: null, source: null, setAt: null, expires: null },
      },
    },
  }));
  const { io } = makeIo();
  const code = await run(['keys'], ENV, fetchImpl, io);
  assert.equal(code, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.Authorization, 'Bearer test-admin-secret-0123456789abcdef');
  assert.match(calls[0].url, /\/admin\/keys$/);
  assert.equal(calls[0].method, 'GET');
});

test('keys shows days left, never and expired', async () => {
  const { fetchImpl } = stubFetch(() => ({
    status: 200,
    data: {
      ok: true,
      tiers: {
        public: { set: true, state: 'active', version: 1, source: 'env', setAt: NOW, expires: 0 },
        friend: { set: true, state: 'active', version: 2, source: 'kv', setAt: NOW, expires: NOW + 10 * 86400 },
        admin: { set: true, state: 'expired', version: 1, source: 'kv', setAt: NOW - 86400, expires: NOW - 3600 },
      },
    },
  }));
  const { io, output } = makeIo();
  const code = await run(['keys'], ENV, fetchImpl, io);
  assert.equal(code, 0);
  const out = output();
  assert.match(out, /public/);
  assert.match(out, /friend/);
  assert.match(out, /admin/);
  assert.match(out, /never/);
  assert.match(out, /expired/);
  assert.match(out, /10 days left/);
  assert.match(out, /version=2/);
  assert.match(out, /source=kv/);
});

test('key-rotate prints the key once with a warning', async () => {
  const key = 'abcde-fghjk-mnpqr-stuvw';
  const { fetchImpl, calls } = stubFetch(() => ({
    status: 200,
    data: { ok: true, tier: 'friend', key, version: 1, expires: NOW + 2592000 },
  }));
  const { io, output } = makeIo();
  const code = await run(['key-rotate', 'friend'], ENV, fetchImpl, io);
  assert.equal(code, 0);
  assert.deepEqual(calls[0].body, { tier: 'friend' });
  assert.equal(calls[0].method, 'POST');
  assert.match(calls[0].url, /\/admin\/keys\/rotate$/);
  const out = output();
  assert.equal(out.split(key).length - 1, 1);
  assert.match(out, /store this key safely/i);
});

test('key-rotate with days sends days', async () => {
  const { fetchImpl, calls } = stubFetch(() => ({
    status: 200,
    data: { ok: true, tier: 'friend', key: 'abcde-fghjk-mnpqr-stuvw', version: 3, expires: NOW + 7 * 86400 },
  }));
  const { io } = makeIo();
  const code = await run(['key-rotate', 'friend', '7'], ENV, fetchImpl, io);
  assert.equal(code, 0);
  assert.deepEqual(calls[0].body, { tier: 'friend', days: 7 });
});

test('key-set output does not contain the key (prompt)', async () => {
  const chosen = 'MyChosenKey99!';
  const { fetchImpl, calls } = stubFetch(() => ({
    status: 200,
    data: { ok: true, tier: 'admin', version: 1, expires: NOW + 2592000 },
  }));
  const { io, output } = makeIo({ promptKey: async () => chosen });
  const code = await run(['key-set', 'admin'], ENV, fetchImpl, io);
  assert.equal(code, 0);
  assert.deepEqual(calls[0].body, { tier: 'admin', key: chosen });
  assert.match(calls[0].url, /\/admin\/keys\/set$/);
  assert.ok(!output().includes(chosen));
  assert.match(output(), /version=1/);
});

test('key-set reads key from NEW_TIER_KEY env and does not print it', async () => {
  const chosen = 'EnvChosenKey99!';
  const { fetchImpl, calls } = stubFetch(() => ({
    status: 200,
    data: { ok: true, tier: 'friend', version: 2, expires: 0 },
  }));
  const { io, output } = makeIo();
  const env = { ...ENV, NEW_TIER_KEY: chosen };
  const code = await run(['key-set', 'friend', '0'], env, fetchImpl, io);
  assert.equal(code, 0);
  assert.deepEqual(calls[0].body, { tier: 'friend', key: chosen, days: 0 });
  assert.ok(!output().includes(chosen));
  assert.match(output(), /never/);
});

test('fast-on posts a config with enabled:true and other fields unchanged', async () => {
  const config = sampleConfig();
  const { fetchImpl, calls } = stubFetch((url, opts, body) => {
    if (opts.method === 'GET') return { status: 200, data: { ok: true, config, source: 'default' } };
    return { status: 200, data: { ok: true, config: body } };
  });
  const { io } = makeIo();
  const code = await run(['fast-on'], ENV, fetchImpl, io);
  assert.equal(code, 0);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, 'GET');
  assert.match(calls[0].url, /\/admin\/config$/);
  assert.equal(calls[1].method, 'POST');
  assert.equal(calls[1].body.fast.enabled, true);
  assert.deepEqual(calls[1].body.tiers, config.tiers);
  assert.deepEqual(calls[1].body.keyTtlDays, config.keyTtlDays);
  assert.equal(calls[1].body.v, 2);
  assert.deepEqual(calls[1].body.fast.watches, ['autmog']);
  assert.equal(config.fast.enabled, false);
});

test('fast-off posts a config with enabled:false', async () => {
  const config = sampleConfig();
  config.fast.enabled = true;
  const { fetchImpl, calls } = stubFetch((url, opts, body) => {
    if (opts.method === 'GET') return { status: 200, data: { ok: true, config, source: 'kv' } };
    return { status: 200, data: { ok: true, config: body } };
  });
  const { io } = makeIo();
  const code = await run(['fast-off'], ENV, fetchImpl, io);
  assert.equal(code, 0);
  assert.equal(calls[1].body.fast.enabled, false);
  assert.deepEqual(calls[1].body.tiers, config.tiers);
});

test('missing env var gives exit 2 and prints usage', async () => {
  const { fetchImpl, calls } = stubFetch(() => ({ status: 200, data: { ok: true } }));
  for (const env of [{}, { PUSH_ADMIN_URL: ENV.PUSH_ADMIN_URL }, { PUSH_ADMIN_SECRET: ENV.PUSH_ADMIN_SECRET }]) {
    const { io, output } = makeIo();
    const code = await run(['keys'], env, fetchImpl, io);
    assert.equal(code, 2);
    assert.match(output(), /PUSH_ADMIN_URL/);
    assert.match(output(), /usage/i);
  }
  assert.equal(calls.length, 0);
});

test('unknown command prints usage', async () => {
  const { fetchImpl, calls } = stubFetch(() => ({ status: 200, data: { ok: true } }));
  const { io, output } = makeIo();
  const code = await run(['bogus'], ENV, fetchImpl, io);
  assert.equal(code, 2);
  assert.match(output(), /usage/i);
  assert.match(output(), /key-rotate/);
  assert.equal(calls.length, 0);
});

test('API error gives exit 1 and prints status and error', async () => {
  const { fetchImpl } = stubFetch(() => ({ status: 401, data: { error: 'unauthorized' } }));
  const { io, output } = makeIo();
  const code = await run(['keys'], ENV, fetchImpl, io);
  assert.equal(code, 1);
  assert.match(output(), /401/);
  assert.match(output(), /unauthorized/);
});

test('config GET prints the config', async () => {
  const config = sampleConfig();
  const { fetchImpl, calls } = stubFetch(() => ({ status: 200, data: { ok: true, config, source: 'kv' } }));
  const { io, lines } = makeIo();
  const code = await run(['config'], ENV, fetchImpl, io);
  assert.equal(code, 0);
  assert.match(calls[0].url, /\/admin\/config$/);
  assert.deepEqual(JSON.parse(lines.join('\n')), config);
});

test('config-set posts the file config', async () => {
  const config = sampleConfig();
  const { fetchImpl, calls } = stubFetch((url, opts, body) => ({ status: 200, data: { ok: true, config: body } }));
  const { io } = makeIo({ readFileSync: () => JSON.stringify(config) });
  const code = await run(['config-set', 'cfg.json'], ENV, fetchImpl, io);
  assert.equal(code, 0);
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body, config);
});

test('stats follows next_cursor and prints totals', async () => {
  const { fetchImpl, calls } = stubFetch((url) => {
    if (url.includes('cursor=abc')) {
      return {
        status: 200,
        data: {
          ok: true,
          makers: [{ maker: 'kaweco', subscribers: 1, retailers: 0, byTier: { public: 1, friend: 0, admin: 0 } }],
          next_cursor: null,
          total_subscriptions: null,
        },
      };
    }
    return {
      status: 200,
      data: {
        ok: true,
        makers: [{ maker: 'autmog', subscribers: 2, retailers: 1, byTier: { public: 1, friend: 1, admin: 0 } }],
        next_cursor: 'abc',
        total_subscriptions: 3,
      },
    };
  });
  const { io, output } = makeIo();
  const code = await run(['stats'], ENV, fetchImpl, io);
  assert.equal(code, 0);
  assert.equal(calls.length, 2);
  assert.match(calls[1].url, /cursor=abc/);
  assert.match(output(), /autmog/);
  assert.match(output(), /kaweco/);
  assert.match(output(), /total_subscriptions: 3/);
});

test('test-push follows next_cursor and sends dryRun', async () => {
  const { fetchImpl, calls } = stubFetch((url, opts, body) => {
    if (body && body.cursor === 'x') {
      return { status: 200, data: { ok: true, sent: 1, failed: 0, skipped: 0, pruned: 0, remaining: 0, next_cursor: null, total: 2 } };
    }
    return { status: 200, data: { ok: true, sent: 1, failed: 0, skipped: 1, pruned: 0, remaining: 1, next_cursor: 'x', total: 2 } };
  });
  const { io, output } = makeIo();
  const code = await run(['test-push', 'autmog', '--dry'], ENV, fetchImpl, io);
  assert.equal(code, 0);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].body, { maker: 'autmog', dryRun: true });
  assert.deepEqual(calls[1].body, { maker: 'autmog', dryRun: true, cursor: 'x' });
  assert.match(output(), /sent=2/);
});

test('fast GET and fast-resume POST', async () => {
  const { fetchImpl, calls } = stubFetch((url, opts, body) => {
    if (url.includes('/admin/fast/resume')) return { status: 200, data: { ok: true, id: body.id } };
    return { status: 200, data: { ok: true, config: { enabled: true, watches: ['autmog'] }, sign: { enabled: true }, watches: [{ id: 'autmog', known: true, state: null }] } };
  });
  const a = makeIo();
  assert.equal(await run(['fast'], ENV, fetchImpl, a.io), 0);
  assert.match(a.output(), /autmog/);
  const b = makeIo();
  assert.equal(await run(['fast-resume', 'autmog'], ENV, fetchImpl, b.io), 0);
  assert.deepEqual(calls[calls.length - 1].body, { id: 'autmog' });
  assert.match(b.output(), /autmog/);
});
