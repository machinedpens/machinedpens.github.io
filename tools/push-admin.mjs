import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const USAGE = [
  'Usage: node tools/push-admin.mjs <command> [args]',
  'Environment: PUSH_ADMIN_URL and PUSH_ADMIN_SECRET must be set (read from env only).',
  'Commands:',
  '  keys',
  '  key-rotate <tier> [days]',
  '  key-set <tier> [days]',
  '  config',
  '  config-set <file.json>',
  '  stats',
  '  test-push <maker> [--dry]',
  '  fast',
  '  fast-on',
  '  fast-off',
  '  fast-resume <id>',
].join('\n');

function normalizeArgs(argv) {
  if (!argv) return [];
  let args = [...argv];
  if (args.length >= 2 && typeof args[1] === 'string' && args[1].endsWith('push-admin.mjs')) {
    args = args.slice(2);
  } else if (args.length >= 1 && typeof args[0] === 'string' && args[0].endsWith('push-admin.mjs')) {
    args = args.slice(1);
  }
  return args;
}

function makeEmitters(io) {
  const safeIo = io || {};
  const logFn = typeof safeIo.log === 'function' ? safeIo.log
    : typeof safeIo.print === 'function' ? safeIo.print
    : typeof safeIo.stdout === 'function' ? safeIo.stdout
    : typeof safeIo.write === 'function' ? safeIo.write
    : null;
  const errFn = typeof safeIo.error === 'function' ? safeIo.error
    : typeof safeIo.stderr === 'function' ? safeIo.stderr
    : null;
  function emitLog(...args) {
    const line = args.map(String).join(' ');
    if (logFn) { logFn(...args); return; }
    if (Array.isArray(safeIo.out)) { safeIo.out.push(line); return; }
    if (Array.isArray(safeIo.stdout)) { safeIo.stdout.push(line); return; }
    if (Array.isArray(safeIo.lines)) { safeIo.lines.push(line); return; }
    if (Array.isArray(safeIo.log)) { safeIo.log.push(line); return; }
    console.log(...args);
  }
  function emitError(...args) {
    const line = args.map(String).join(' ');
    if (errFn) { errFn(...args); return; }
    if (Array.isArray(safeIo.err)) { safeIo.err.push(line); return; }
    if (Array.isArray(safeIo.errors)) { safeIo.errors.push(line); return; }
    if (Array.isArray(safeIo.stderr)) { safeIo.stderr.push(line); return; }
    if (logFn) { logFn(...args); return; }
    if (Array.isArray(safeIo.out)) { safeIo.out.push(line); return; }
    if (Array.isArray(safeIo.lines)) { safeIo.lines.push(line); return; }
    console.error(...args);
  }
  return { log: emitLog, error: emitError };
}

function nowSeconds(io) {
  if (io) {
    if (typeof io.nowSec === 'function') return Math.floor(Number(io.nowSec()));
    if (typeof io.nowSeconds === 'function') return Math.floor(Number(io.nowSeconds()));
    if (typeof io.now === 'function') {
      const v = Number(io.now());
      return v > 1e11 ? Math.floor(v / 1000) : Math.floor(v);
    }
    if (typeof io.now === 'number') {
      const v = io.now;
      return v > 1e11 ? Math.floor(v / 1000) : Math.floor(v);
    }
    if (typeof io.dateNow === 'function') {
      const v = Number(io.dateNow());
      return v > 1e11 ? Math.floor(v / 1000) : Math.floor(v);
    }
  }
  return Math.floor(Date.now() / 1000);
}

function formatExpires(expires, nowSec) {
  if (expires == null) return { date: '-', days: '-' };
  const exp = Number(expires);
  if (!Number.isFinite(exp)) return { date: String(expires), days: '-' };
  if (exp === 0) return { date: 'never', days: 'never' };
  const date = new Date(exp * 1000).toISOString().slice(0, 10);
  if (exp <= nowSec) return { date, days: 'expired' };
  const days = Math.floor((exp - nowSec) / 86400);
  return { date, days };
}

function formatExpiresValue(expires) {
  if (expires == null) return '-';
  const exp = Number(expires);
  if (exp === 0) return 'never';
  if (!Number.isFinite(exp)) return String(expires);
  return new Date(exp * 1000).toISOString().slice(0, 10);
}

async function parseResponse(res) {
  const status = res && res.status != null ? res.status : (res && res.ok === false ? 500 : 200);
  let data = null;
  if (res && typeof res.text === 'function') {
    try {
      const text = await res.text();
      if (typeof text === 'string' && text.length) {
        try { data = JSON.parse(text); } catch { data = { error: text }; }
      } else if (text == null || text === '') {
        data = {};
      }
    } catch {
      data = null;
    }
  }
  if (data == null && res && typeof res.json === 'function') {
    try { data = await res.json(); } catch { data = {}; }
  }
  if (data == null) {
    if (res && typeof res === 'object' && 'data' in res) data = res.data;
    else if (res && typeof res === 'object' && 'body' in res) data = res.body;
    else data = {};
  }
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { data = { error: data }; }
  }
  return { status, data: data || {} };
}

async function promptForKey(io) {
  if (!io) return readSecretFromStdin();
  const names = ['promptKey', 'readSecret', 'promptSecret', 'getKey', 'readKey', 'getSecret', 'prompt', 'readLine', 'readline', 'input'];
  for (const name of names) {
    const fn = io[name];
    if (typeof fn === 'function') {
      const v = await fn('Access key: ');
      if (v == null) return null;
      return String(v).trim();
    }
    if (typeof fn === 'string' && fn) return fn;
  }
  if (typeof io.stdin === 'string' && io.stdin) return io.stdin.split(/\r?\n/)[0].trim();
  return null;
}

async function readSecretFromStdin() {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    stdin.setEncoding('utf8');
    let buf = '';
    for await (const chunk of stdin) {
      buf += chunk;
      if (buf.includes('\n')) break;
    }
    return buf.split(/\r?\n/)[0].trim();
  }
  return new Promise((resolve) => {
    const stdout = process.stdout;
    stdout.write('Access key: ');
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let buf = '';
    const cleanup = () => {
      stdin.pause();
      try { stdin.setRawMode(false); } catch {}
      stdin.removeListener('data', onData);
    };
    const onData = (ch) => {
      if (ch === '\r' || ch === '\n') {
        cleanup();
        stdout.write('\n');
        resolve(buf.trim());
      } else if (ch === '\u0003') {
        cleanup();
        resolve(null);
      } else if (ch === '\u007f' || ch === '\b') {
        buf = buf.slice(0, -1);
      } else {
        buf += ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function readConfigFile(path, io) {
  if (io) {
    if (io.files && typeof io.files === 'object' && Object.prototype.hasOwnProperty.call(io.files, path)) {
      return io.files[path];
    }
    const names = ['readFileSync', 'readFile', 'readConfigFile', 'readConfig'];
    for (const name of names) {
      if (typeof io[name] === 'function') return await io[name](path, 'utf8');
    }
    if (io.fs && typeof io.fs.readFileSync === 'function') return await io.fs.readFileSync(path, 'utf8');
    if (io.fs && typeof io.fs.readFile === 'function') return await io.fs.readFile(path, 'utf8');
  }
  return readFileSync(path, 'utf8');
}

export async function run(argv, env, fetchImpl, io) {
  const emitters = makeEmitters(io);
  const args = normalizeArgs(argv);
  const command = args[0];
  if (command === 'help' || command === '--help' || command === '-h') {
    emitters.log(USAGE);
    return 0;
  }
  const effectiveEnv = env || {};
  const baseRaw = effectiveEnv.PUSH_ADMIN_URL;
  const secret = effectiveEnv.PUSH_ADMIN_SECRET;
  if (!baseRaw || !secret) {
    emitters.error('Error: PUSH_ADMIN_URL and PUSH_ADMIN_SECRET must be set');
    emitters.error(USAGE);
    return 2;
  }
  if (!command) {
    emitters.error(USAGE);
    return 2;
  }
  const base = String(baseRaw).replace(/\/+$/, '');
  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== 'function') {
    emitters.error('Error: fetch is not available');
    return 1;
  }

  async function api(method, path, body) {
    const url = base + path;
    const headers = { Authorization: `Bearer ${secret}`, Accept: 'application/json' };
    const opts = { method, headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await doFetch(url, opts);
    } catch (e) {
      const msg = e && e.message ? e.message : String(e);
      emitters.error(`Error: ${msg}`);
      return { error: true, status: 0, data: { error: msg } };
    }
    const parsed = await parseResponse(res);
    const status = parsed.status;
    const data = parsed.data || {};
    if (status < 200 || status >= 300) {
      const errMsg = data.error || data.message || (res && res.statusText) || 'request failed';
      emitters.error(`Error: ${status} ${errMsg}`);
      return { error: true, status, data };
    }
    return { error: false, status, data };
  }

  function usageError() {
    emitters.error(USAGE);
    return 2;
  }

  function parseDays(raw) {
    if (raw === undefined) return { days: undefined };
    if (!/^\d+$/.test(String(raw))) return { error: true };
    return { days: Number(raw) };
  }

  if (command === 'keys') {
    const res = await api('GET', '/admin/keys');
    if (res.error) return 1;
    const tiers = res.data.tiers || {};
    const now = nowSeconds(io);
    emitters.log('tier state version source expires days_left');
    for (const tier of ['public', 'friend', 'admin']) {
      const t = tiers[tier];
      if (!t) {
        emitters.log(`${tier} unset version=- source=- expires=- days_left=-`);
        continue;
      }
      const state = t.state || (t.set ? 'active' : 'unset');
      const version = t.version == null ? '-' : t.version;
      const source = t.source || '-';
      const info = formatExpires(t.expires, now);
      if (info.days === 'never') {
        emitters.log(`${tier} ${state} version=${version} source=${source} expires=never days_left=never (never)`);
      } else if (info.days === 'expired') {
        emitters.log(`${tier} ${state} version=${version} source=${source} expires=${info.date} days_left=expired (expired)`);
      } else if (info.days === '-') {
        emitters.log(`${tier} ${state} version=${version} source=${source} expires=${info.date} days_left=-`);
      } else {
        emitters.log(`${tier} ${state} version=${version} source=${source} expires=${info.date} days_left=${info.days} (${info.days} days left)`);
      }
    }
    for (const tier of Object.keys(tiers)) {
      if (['public', 'friend', 'admin'].includes(tier)) continue;
      const t = tiers[tier] || {};
      const info = formatExpires(t.expires, nowSeconds(io));
      emitters.log(`${tier} ${t.state || 'unset'} version=${t.version == null ? '-' : t.version} source=${t.source || '-'} expires=${info.date} days_left=${info.days}`);
    }
    return 0;
  }

  if (command === 'key-rotate') {
    const tier = args[1];
    if (!tier || args.length > 3) return usageError();
    const parsedDays = parseDays(args[2]);
    if (parsedDays.error) { emitters.error('Error: invalid days'); return 2; }
    const body = { tier };
    if (parsedDays.days !== undefined) body.days = parsedDays.days;
    const res = await api('POST', '/admin/keys/rotate', body);
    if (res.error) return 1;
    const outTier = res.data.tier || tier;
    emitters.log(`Rotated ${outTier} key version=${res.data.version} expires=${formatExpiresValue(res.data.expires)}`);
    if (res.data.key) emitters.log(String(res.data.key));
    emitters.log('Warning: store this key safely now; it will not be shown again.');
    return 0;
  }

  if (command === 'key-set') {
    const tier = args[1];
    if (!tier || args.length > 3) return usageError();
    const parsedDays = parseDays(args[2]);
    if (parsedDays.error) { emitters.error('Error: invalid days'); return 2; }
    let keyValue = null;
    if (effectiveEnv.NEW_TIER_KEY) {
      keyValue = String(effectiveEnv.NEW_TIER_KEY);
    } else {
      try { keyValue = await promptForKey(io); } catch (e) {
        emitters.error(`Error: ${e && e.message ? e.message : String(e)}`);
        return 1;
      }
    }
    if (!keyValue) {
      emitters.error('Error: no key provided');
      return usageError();
    }
    const body = { tier, key: String(keyValue) };
    if (parsedDays.days !== undefined) body.days = parsedDays.days;
    const res = await api('POST', '/admin/keys/set', body);
    if (res.error) return 1;
    const outTier = res.data.tier || tier;
    emitters.log(`Set ${outTier} key version=${res.data.version} expires=${formatExpiresValue(res.data.expires)}`);
    return 0;
  }

  if (command === 'key-extend') {
    const tier = args[1];
    if (!tier || args[2] === undefined || args.length > 3) return usageError();
    const parsedDays = parseDays(args[2]);
    if (parsedDays.error || !(parsedDays.days >= 1)) { emitters.error('Error: invalid days'); return 2; }
    const res = await api('POST', '/admin/keys/extend', { tier, days: parsedDays.days });
    if (res.error) return 1;
    const outTier = res.data.tier || tier;
    emitters.log(`Extended ${outTier} key version=${res.data.version} (unchanged) expires=${formatExpiresValue(res.data.expires)}`);
    return 0;
  }

  if (command === 'config') {
    const res = await api('GET', '/admin/config');
    if (res.error) return 1;
    const cfg = res.data.config !== undefined ? res.data.config : res.data;
    emitters.log(JSON.stringify(cfg, null, 2));
    return 0;
  }

  if (command === 'config-set') {
    const file = args[1];
    if (!file) return usageError();
    let content;
    try { content = await readConfigFile(file, io); } catch (e) {
      emitters.error(`Error: ${e && e.message ? e.message : String(e)}`);
      return 1;
    }
    let configObj;
    if (typeof content === 'string') {
      try { configObj = JSON.parse(content); } catch {
        emitters.error(`Error: invalid json in ${file}`);
        return 1;
      }
    } else {
      configObj = content;
    }
    const res = await api('POST', '/admin/config', configObj);
    if (res.error) return 1;
    const outCfg = res.data.config !== undefined ? res.data.config : configObj;
    emitters.log(JSON.stringify(outCfg, null, 2));
    return 0;
  }

  if (command === 'stats') {
    let cursor = null;
    let first = true;
    let totalSubscriptions = null;
    const byMaker = new Map();
    while (true) {
      const path = first ? '/admin/stats' : `/admin/stats?cursor=${encodeURIComponent(cursor)}`;
      const res = await api('GET', path);
      if (res.error) return 1;
      if (first && res.data.total_subscriptions != null) totalSubscriptions = res.data.total_subscriptions;
      const makers = Array.isArray(res.data.makers) ? res.data.makers : [];
      for (const m of makers) {
        const name = m.maker || m.id || 'unknown';
        const prev = byMaker.get(name) || { maker: name, subscribers: 0, retailers: 0, byTier: { public: 0, friend: 0, admin: 0 } };
        prev.subscribers += Number(m.subscribers || 0);
        prev.retailers += Number(m.retailers || 0);
        const bt = m.byTier || {};
        prev.byTier.public += Number(bt.public || 0);
        prev.byTier.friend += Number(bt.friend || 0);
        prev.byTier.admin += Number(bt.admin || 0);
        byMaker.set(name, prev);
      }
      cursor = res.data.next_cursor;
      first = false;
      if (!cursor) break;
    }
    for (const agg of byMaker.values()) {
      emitters.log(`${agg.maker} subscribers=${agg.subscribers} retailers=${agg.retailers} public=${agg.byTier.public} friend=${agg.byTier.friend} admin=${agg.byTier.admin}`);
    }
    const computedTotal = [...byMaker.values()].reduce((sum, a) => sum + a.subscribers, 0);
    emitters.log(`total_subscriptions: ${totalSubscriptions == null ? computedTotal : totalSubscriptions}`);
    emitters.log(`total makers: ${byMaker.size}`);
    return 0;
  }

  if (command === 'test-push') {
    const maker = args[1];
    if (!maker) return usageError();
    const dry = args.includes('--dry') || args.includes('--dry-run');
    let cursor = null;
    let first = true;
    const totals = { sent: 0, failed: 0, skipped: 0, pruned: 0, total: 0 };
    while (true) {
      const body = { maker };
      if (dry) body.dryRun = true;
      if (!first) body.cursor = cursor;
      const res = await api('POST', '/admin/test-push', body);
      if (res.error) return 1;
      totals.sent += Number(res.data.sent || 0);
      totals.failed += Number(res.data.failed || 0);
      totals.skipped += Number(res.data.skipped || 0);
      totals.pruned += Number(res.data.pruned || 0);
      if (first && res.data.total != null) totals.total = Number(res.data.total);
      cursor = res.data.next_cursor;
      first = false;
      if (!cursor) break;
    }
    emitters.log(`test-push ${maker} sent=${totals.sent} failed=${totals.failed} skipped=${totals.skipped} pruned=${totals.pruned} total=${totals.total}`);
    return 0;
  }

  if (command === 'fast') {
    const res = await api('GET', '/admin/fast');
    if (res.error) return 1;
    emitters.log(JSON.stringify(res.data, null, 2));
    return 0;
  }

  if (command === 'fast-on' || command === 'fast-off') {
    const enabled = command === 'fast-on';
    const getRes = await api('GET', '/admin/config');
    if (getRes.error) return 1;
    let cfg = getRes.data.config !== undefined ? getRes.data.config : getRes.data;
    cfg = JSON.parse(JSON.stringify(cfg));
    if (!cfg.fast || typeof cfg.fast !== 'object') cfg.fast = { enabled, watches: [] };
    else cfg.fast.enabled = enabled;
    const postRes = await api('POST', '/admin/config', cfg);
    if (postRes.error) return 1;
    const outCfg = postRes.data.config !== undefined ? postRes.data.config : cfg;
    emitters.log(JSON.stringify(outCfg, null, 2));
    return 0;
  }

  if (command === 'fast-resume') {
    const id = args[1];
    if (!id) return usageError();
    const res = await api('POST', '/admin/fast/resume', { id });
    if (res.error) return 1;
    emitters.log(`Resumed ${res.data.id || id}`);
    return 0;
  }

  emitters.error(USAGE);
  return 2;
}

export default run;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const code = await run(process.argv.slice(2), process.env, globalThis.fetch, undefined);
  process.exitCode = code;
}
