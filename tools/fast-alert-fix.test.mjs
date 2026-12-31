import { test } from "node:test";
import assert from "node:assert/strict";
import { FAST_REGISTRY, sendFastAlert, fastTick, etagMap } from "../push-worker/src/fast.js";
import worker from "../push-worker/src/index.js";
import { createKv, makeEnv, ADMIN } from "./test-harness.mjs";

const NOW = 1700000000;

function b64url(bytes) { return Buffer.from(bytes).toString("base64url"); }

async function vapidEnv(kv) {
  const vapid = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const sub = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const keys = {
    p256dh: b64url(await crypto.subtle.exportKey("raw", sub.publicKey)),
    auth: b64url(crypto.getRandomValues(new Uint8Array(16))),
  };
  const env = makeEnv(kv, {
    VAPID_PUBLIC: b64url(await crypto.subtle.exportKey("raw", vapid.publicKey)),
    VAPID_PRIVATE: (await crypto.subtle.exportKey("jwk", vapid.privateKey)).d,
    VAPID_SUBJECT: "mailto:test@example.com",
    NOTIFY_SECRET: "test-notify-secret",
    CHUNK_SIZE: "30",
  });
  return { env, keys };
}

async function seedSubs(kv, keys) {
  await kv.put("keys", JSON.stringify({ v: 1, tiers: {
    public: { src: "env", version: 1, setAt: NOW, expires: 0 },
    friend: { src: "kv", hash: "h", salt: "s", version: 1, setAt: NOW, expires: 0 },
    admin: { src: "kv", hash: "h", salt: "s", version: 1, setAt: NOW, expires: 0 },
  } }));
  await kv.put("cfg", JSON.stringify({
    v: 2,
    tiers: { public: { maxMakers: 5 }, friend: { maxMakers: 10 }, admin: { maxMakers: 70 } },
    keyTtlDays: { public: 30, friend: 30, admin: 30 },
    fast: { enabled: true, watches: ["autmog"] },
  }));
  await kv.put("idx:autmog", JSON.stringify([["pub1", 1, "p"], ["friend1", 1, "f"], ["admin1", 1, "a"]]));
  for (const [id, tier] of [["pub1", "public"], ["friend1", "friend"], ["admin1", "admin"]]) {
    await kv.put("sub:" + id, JSON.stringify({ id, endpoint: "https://fcm.googleapis.com/fcm/send/" + id, keys, makers: ["autmog"], retailers: true, tier, kver: 1, created: NOW, updated: NOW, last_test: 0 }));
  }
}

async function notify(env, batch) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => { calls.push(String(url)); return new Response(null, { status: 201 }); };
  try {
    const res = await worker.fetch(new Request("http://127.0.0.1/notify", {
      method: "POST",
      headers: { Authorization: "Bearer test-notify-secret", "Content-Type": "application/json" },
      body: JSON.stringify({ batches: [batch], cursor: null }),
    }), env, {});
    return { status: res.status, json: await res.json(), calls };
  } finally {
    globalThis.fetch = original;
  }
}

const batch = { key: "autmog|direct", maker: "autmog", source: "direct", has_direct_shop: true, title: "Autmog: back in stock", body: "Pen A", url: "/stock-watch/", tag: "maker-autmog", variants: ["1002"] };

test("/notify: alerted + pending without confirmed delivery sends to everyone", async () => {
  const kv = createKv();
  const { env, keys } = await vapidEnv(kv);
  await seedSubs(kv, keys);
  const now = Math.floor(Date.now() / 1000);
  await kv.put("fast:autmog", JSON.stringify({ rev: 1, alerted: { "1002": now }, pending: { variants: ["1002"], cursor: "friend1" }, delivered: {} }));
  const r = await notify(env, batch);
  assert.equal(r.status, 200);
  assert.equal(r.json.sent, 3);
  assert.equal(r.json.skipped, 0);
});

test("/notify: legacy state with no delivered map and alerted sends to everyone", async () => {
  const kv = createKv();
  const { env, keys } = await vapidEnv(kv);
  await seedSubs(kv, keys);
  await kv.put("fast:autmog", JSON.stringify({ rev: 1, alerted: { "1002": Math.floor(Date.now() / 1000) } }));
  const r = await notify(env, batch);
  assert.equal(r.json.sent, 3);
  assert.equal(r.json.skipped, 0);
});

test("/notify: skips only subscribers the fast path confirmed delivered to", async () => {
  const kv = createKv();
  const { env, keys } = await vapidEnv(kv);
  await seedSubs(kv, keys);
  const now = Math.floor(Date.now() / 1000);
  await kv.put("fast:autmog", JSON.stringify({ rev: 1, alerted: { "1002": now }, delivered: { "1002": { ids: ["friend1"], t: now } } }));
  const r = await notify(env, batch);
  assert.equal(r.json.sent, 2);
  assert.equal(r.json.skipped, 1);
  assert.ok(!r.calls.some((u) => u.endsWith("/friend1")));
  assert.ok(r.calls.some((u) => u.endsWith("/pub1")));
  assert.ok(r.calls.some((u) => u.endsWith("/admin1")));
});

test("fast alert tags are unique per alert and include the variant id", async () => {
  const kv = createKv();
  const tags = [];
  const deps = { sendOne: async (e, r, p) => { tags.push(p.tag); return "sent"; } };
  await kv.put("idx:autmog", JSON.stringify([["friend1", 1, "f"]]));
  await kv.put("sub:friend1", JSON.stringify({ id: "friend1", endpoint: "https://fcm.googleapis.com/fcm/send/friend1", keys: { p256dh: "p", auth: "a" }, makers: ["autmog"], tier: "friend", kver: 1 }));
  await sendFastAlert({ SUBS: kv, CHUNK_SIZE: "15" }, FAST_REGISTRY.autmog, ["1002"], NOW, { alerted: {}, delivered: {} }, deps);
  await new Promise((r) => setTimeout(r, 3));
  await sendFastAlert({ SUBS: kv, CHUNK_SIZE: "15" }, FAST_REGISTRY.autmog, ["1002"], NOW + 90000, { alerted: {}, delivered: {} }, deps);
  assert.equal(tags.length, 2);
  for (const tag of tags) assert.match(tag, /^fast-autmog-1002-\d+$/);
  assert.notEqual(tags[0], tags[1]);
});

function adminGet(env, path, auth = ADMIN) {
  const headers = {};
  if (auth) headers.Authorization = auth;
  return worker.fetch(new Request("http://127.0.0.1" + path, { headers }), env, {});
}

test("GET /admin/fast/state requires admin and returns alert bookkeeping without endpoints", async () => {
  const kv = createKv();
  const env = makeEnv(kv);
  await kv.put("fast:autmog", JSON.stringify({
    rev: 3, lastOk: NOW,
    alerted: { "1002": NOW },
    delivered: { "1002": { ids: ["friend1"], t: NOW } },
    pending: { mode: "retry", variants: [{ id: 1003 }], retryIds: ["pub1"], failedIds: ["pub1"], attempts: 1 },
    alertHistory: [{ time: NOW, itemIds: ["1002"], sent: 1, failed: 1, skipped: 0, dead: 0 }],
    events: [],
  }));
  assert.equal((await adminGet(env, "/admin/fast/state?watch=autmog", null)).status, 401);
  assert.equal((await adminGet(env, "/admin/fast/state?watch=nope")).status, 404);
  const res = await adminGet(env, "/admin/fast/state?watch=autmog");
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.alerted, { "1002": NOW });
  assert.deepEqual(body.delivered, { "1002": { t: NOW, idsCount: 1, ids: ["friend1"] } });
  assert.deepEqual(body.pending, { mode: "retry", variants: ["1003"], attempts: 1, cursor: null, retryIdsCount: 1, failedIdsCount: 1 });
  assert.equal(body.alertHistory.length, 1);
  assert.ok(!JSON.stringify(body).includes("endpoint"));
  assert.equal(kv.puts, 1);
});

function adminPost(env, path, body) {
  return worker.fetch(new Request("http://127.0.0.1" + path, { method: "POST", headers: { Authorization: ADMIN, "Content-Type": "application/json" }, body: JSON.stringify(body) }), env, {});
}

test("POST /admin/keys/extend moves only expires for public src env, keeps version", async () => {
  const kv = createKv();
  const env = makeEnv(kv);
  const now = Math.floor(Date.now() / 1000);
  const expires = now + 14 * 86400;
  await kv.put("keys", JSON.stringify({ v: 1, tiers: { public: { src: "env", version: 1, setAt: now - 86400, expires }, friend: null, admin: null } }));
  const noAuth = await worker.fetch(new Request("http://127.0.0.1/admin/keys/extend", { method: "POST", body: "{}" }), env, {});
  assert.equal(noAuth.status, 401);
  assert.equal((await adminPost(env, "/admin/keys/extend", { tier: "public", days: 0 })).status, 400);
  assert.equal((await adminPost(env, "/admin/keys/extend", { tier: "friend", days: 30 })).status, 404);
  const res = await adminPost(env, "/admin/keys/extend", { tier: "public", days: 30 });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.version, 1);
  assert.equal(body.expires, expires + 30 * 86400);
  const stored = JSON.parse(await kv.get("keys"));
  assert.deepEqual(stored.tiers.public, { src: "env", version: 1, setAt: now - 86400, expires: expires + 30 * 86400 });

  // Expired key: extend from now.
  const past = now - 5 * 86400;
  stored.tiers.public.expires = past;
  await kv.put("keys", JSON.stringify(stored));
  const res2 = await adminPost(env, "/admin/keys/extend", { tier: "public", days: 10 });
  const body2 = await res2.json();
  assert.ok(body2.expires >= now + 10 * 86400 && body2.expires <= now + 10 * 86400 + 5);
  assert.equal(JSON.parse(await kv.get("keys")).tiers.public.version, 1);
});


async function episodeSetup() {
  etagMap.clear();
  const kv = createKv();
  const { env, keys } = await vapidEnv(kv);
  // Use current time for KV records so write-time pruning keeps them.
  await seedSubs(kv, keys);
  let now = Math.floor(Date.now() / 1000);
  await kv.put("fast:autmog", JSON.stringify({
    rev: 1, avail: [], lastOk: now, lastHeartbeat: now,
    pause: { until: 0, n: 0 }, robots: { checked: now, ok: true },
    disabled: false, alerted: {}, delivered: {}, events: [], alertHistory: [],
  }));
  const failing = new Set();
  const attempts = [];
  const delivered = [];
  async function tick(inStock) {
    now += 60;
    const body = { products: [{ id: 111, handle: "pen-a", title: "Pen A", variants: [{ id: 1002, title: "Default Title", available: inStock }] }] };
    return fastTick(env, now, {
      fetch: async () => new Response(JSON.stringify(body), { status: 200 }),
      sendOne: async (e, record) => {
        attempts.push(record.id);
        if (failing.has(record.id)) return "failed";
        delivered.push(record.id);
        return "sent";
      },
    });
  }
  const state = async () => JSON.parse(await kv.get("fast:autmog"));
  const reset = () => { attempts.length = 0; delivered.length = 0; };
  return { kv, env, failing, attempts, delivered, tick, state, reset };
}

const everyone = ["admin1", "friend1", "pub1"];

test("restock, sellout, restock again alerts everyone in each episode", async () => {
  const x = await episodeSetup();
  await x.tick(true);
  assert.deepEqual([...x.delivered].sort(), everyone);
  const same = await notify(x.env, batch);
  assert.equal(same.json.skipped, 3);
  assert.equal(same.json.sent, 0);

  x.reset();
  await x.tick(true);
  assert.deepEqual(x.attempts, []);

  await x.tick(false);
  let st = await x.state();
  assert.equal(st.delivered["1002"], undefined);
  assert.equal(st.alerted["1002"], undefined);

  // The regular run sees the second restock before the fast checker does.
  const beforeFast = await notify(x.env, batch);
  assert.equal(beforeFast.json.sent, 3);
  assert.equal(beforeFast.json.skipped, 0);

  await x.tick(true);
  assert.deepEqual([...x.delivered].sort(), everyone);
  const after = await notify(x.env, batch);
  assert.equal(after.json.skipped, 3);

  // Legacy state: sold out before this fix, old delivery record still stored.
  await x.tick(false);
  st = await x.state();
  st.delivered["1002"] = { ids: ["friend1", "pub1"], t: Math.floor(Date.now() / 1000) };
  await x.kv.put("fast:autmog", JSON.stringify(st));
  const legacy = await notify(x.env, batch);
  assert.equal(legacy.json.sent, 3);
  x.reset();
  await x.tick(true);
  assert.deepEqual([...x.delivered].sort(), everyone);
});

test("same-episode retry sends only to failed subscribers; a new episode starts fresh", async () => {
  const x = await episodeSetup();
  x.failing.add("admin1");
  await x.tick(true);
  assert.deepEqual([...x.delivered].sort(), ["friend1", "pub1"]);
  assert.equal((await x.state()).pending.mode, "retry");

  x.reset();
  await x.tick(true);
  assert.deepEqual(x.attempts, ["admin1"]);
  let n = await notify(x.env, batch);
  assert.equal(n.json.skipped, 2);
  assert.equal(n.json.sent, 1);

  // Sells out while the retry is still pending, then comes back.
  await x.tick(false);
  assert.equal((await x.state()).pending, undefined);
  x.failing.clear();
  x.reset();
  await x.tick(true);
  assert.deepEqual([...x.delivered].sort(), everyone);

  x.reset();
  await x.tick(true);
  assert.deepEqual(x.attempts, []);
});

test("same-episode retry that succeeds does not resend to earlier recipients", async () => {
  const x = await episodeSetup();
  x.failing.add("pub1");
  await x.tick(true);
  x.failing.clear();
  x.reset();
  await x.tick(true);
  assert.deepEqual(x.attempts, ["pub1"]);
  assert.deepEqual([...(await x.state()).delivered["1002"].ids].sort(), everyone);
  const n = await notify(x.env, batch);
  assert.equal(n.json.skipped, 3);
});
