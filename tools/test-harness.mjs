import { createServer } from 'node:http';

export const ORIGIN = 'https://machinedpens.github.io';
export const ACCESS_CODE = 'pen-club';
export const ADMIN = 'Bearer test-admin-secret-0123456789abcdef';

let vapid = null;

export function setVapid(value) {
  vapid = value;
}

export function getVapid() {
  return vapid;
}

export function b64url(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function createKv() {
  const store = new Map();
  const kv = {
    puts: 0,
    deletes: 0,
    putOpts: [],
    async get(key) { return store.has(key) ? store.get(key) : null; },
    async put(key, value, opts) {
      kv.puts += 1;
      store.set(key, String(value));
      kv.putOpts.push({ key, opts: opts || null });
    },
    async delete(key) {
      kv.deletes += 1;
      store.delete(key);
    },
    async list({ prefix = '', limit = 1000, cursor } = {}) {
      const sorted = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
      const offset = cursor ? parseInt(cursor, 10) || 0 : 0;
      const lim = limit == null ? 1000 : limit;
      const slice = sorted.slice(offset, offset + lim);
      const nextOffset = offset + lim;
      const list_complete = nextOffset >= sorted.length;
      return {
        keys: slice.map((name) => ({ name })),
        list_complete,
        cursor: list_complete ? '' : String(nextOffset),
      };
    },
    dump() { return store; },
  };
  return kv;
}

export function makeEnv(kv, extra = {}) {
  return {
    SUBS: kv,
    VAPID_PUBLIC: vapid ? vapid.publicKey : 'test-vapid-public',
    VAPID_PRIVATE: vapid ? vapid.privateKey : 'test-vapid-private',
    VAPID_SUBJECT: 'mailto:test@example.com',
    NOTIFY_SECRET: 'secret',
    ACCESS_CODE,
    ADMIN_SECRET: 'test-admin-secret-0123456789abcdef',
    ALLOWED_ORIGINS: ORIGIN,
    CHUNK_SIZE: '30',
    ...extra,
  };
}

export function serve(handler) {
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

export function useClock(startSec) {
  const original = Date.now;
  let nowMs = startSec == null ? original() : Math.round(startSec * 1000);
  Date.now = () => nowMs;
  return {
    set(sec) { nowMs = Math.round(sec * 1000); },
    advance(sec) { nowMs += Math.round(sec * 1000); },
    restore() { Date.now = original; },
  };
}
