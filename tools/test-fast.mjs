import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FAST_USER_AGENT,
  FAST_REGISTRY,
  parseFeed,
  availableSet,
  diffRestocks,
  parseRobots,
  robotsAllows,
  backoffSeconds,
  fastTick,
  etagMap,
  sendFastAlert,
} from "../push-worker/src/fast.js";
import worker from "../push-worker/src/index.js";
import { loadSigner } from "../push-worker/src/wba.mjs";
import { createKv } from "./test-harness.mjs";

test("FAST_USER_AGENT and FAST_REGISTRY", () => {
  assert.equal(
    FAST_USER_AGENT,
    "MachinedPensStockWatch/1.0 (+https://machinedpens.github.io/stock-watch/; stock-availability notifier)"
  );
  assert.deepEqual(FAST_REGISTRY, {
    autmog: {
      maker: "autmog",
      feed: "https://www.autmog.com/collections/currently-available/products.json?limit=250",
      origin: "https://www.autmog.com",
      pageUrlBase: "https://www.autmog.com",
      exclude: ["pen tray", "pen clips"],
    },
  });
});

test("parseFeed valid feed ignores unknown fields", () => {
  const text = JSON.stringify({
    products: [
      {
        id: 111,
        handle: "pen-a",
        title: "Pen A",
        vendor: "Autmog",
        body_html: "<p>ignored</p>",
        variants: [
          { id: 1001, title: "Default Title", available: true, price: "10.00" },
          { id: 1002, title: "Red", available: false, price: "10.00" },
        ],
        images: [{ id: 1 }],
      },
      {
        id: 222,
        handle: "pen-b",
        title: "Pen B",
        variants: [{ id: 2001, title: "Default Title", available: true }],
      },
    ],
  });
  assert.deepEqual(parseFeed(text), {
    products: [
      {
        id: 111,
        handle: "pen-a",
        title: "Pen A",
        variants: [
          { id: 1001, title: "Default Title", available: true },
          { id: 1002, title: "Red", available: false },
        ],
      },
      {
        id: 222,
        handle: "pen-b",
        title: "Pen B",
        variants: [{ id: 2001, title: "Default Title", available: true }],
      },
    ],
  });
});

test("parseFeed invalid and HTML inputs return null", () => {
  assert.equal(parseFeed("<html><head></head><body>challenge</body></html>"), null);
  assert.equal(parseFeed('<html><body><pre>{"products":[]}</pre></body></html>'), null);
  assert.equal(parseFeed(""), null);
  assert.equal(parseFeed("not json"), null);
  assert.equal(parseFeed("{}"), null);
  assert.equal(parseFeed('{"products":{}}'), null);
  assert.equal(parseFeed("[]"), null);
  assert.equal(parseFeed(null), null);
  assert.equal(parseFeed(undefined), null);
  assert.equal(parseFeed(123), null);
});

test("availableSet returns sorted string ids of available variants", () => {
  const products = [
    {
      title: "Pen A",
      variants: [
        { id: 1002, available: true },
        { id: 1001, available: true },
        { id: 1003, available: false },
      ],
    },
    {
      title: "Pen B",
      variants: [{ id: 2001, available: true }],
    },
  ];
  assert.deepEqual(availableSet(products, []), ["1001", "1002", "2001"]);
  assert.deepEqual(availableSet(products), ["1001", "1002", "2001"]);
  assert.deepEqual(availableSet(null, []), []);
});

test("availableSet exclusions are case-insensitive substrings of the title", () => {
  const products = [
    { title: "Copper Pen Tray", variants: [{ id: 3001, available: true }] },
    { title: "PEN CLIPS - Brass", variants: [{ id: 3002, available: true }] },
    { title: "My Pen", variants: [{ id: 3003, available: true }] },
  ];
  assert.deepEqual(availableSet(products, FAST_REGISTRY.autmog.exclude), ["3003"]);
  assert.deepEqual(availableSet(products, ["pen tray"]), ["3002", "3003"]);
});

test("diffRestocks returns ids in nowAvail not in prevAvail", () => {
  assert.deepEqual(diffRestocks(["1001", "1002"], ["1002", "1003", "1004"]), ["1003", "1004"]);
  assert.deepEqual(diffRestocks([], ["1001"]), ["1001"]);
  assert.deepEqual(diffRestocks(["1001"], []), []);
  assert.deepEqual(diffRestocks(["1001"], ["1001"]), []);
  assert.deepEqual(diffRestocks(null, ["1001"]), ["1001"]);
  assert.deepEqual(diffRestocks(["1001"], null), []);
});

test("parseRobots picks the token group, else the * group", () => {
  const text = [
    "User-agent: *",
    "Disallow: /admin",
    "Disallow: /cart/",
    "Allow: /cart/allowed",
    "Crawl-delay: 5",
    "",
    "User-agent: MachinedPensStockWatch",
    "Disallow: /collections/currently-available/products.json",
    "Crawl-delay: 120",
  ].join("\n");
  assert.deepEqual(parseRobots(text, "MachinedPensStockWatch"), {
    disallow: ["/collections/currently-available/products.json"],
    allow: [],
    crawlDelay: 120,
  });
  assert.deepEqual(parseRobots(text, "OtherBot"), {
    disallow: ["/admin", "/cart/"],
    allow: ["/cart/allowed"],
    crawlDelay: 5,
  });
  assert.deepEqual(parseRobots(text, "*"), {
    disallow: ["/admin", "/cart/"],
    allow: ["/cart/allowed"],
    crawlDelay: 5,
  });
});

test("parseRobots handles case, comments, multiple agents and missing groups", () => {
  const text = [
    "# comment",
    "user-agent: FooBot",
    "User-Agent: MachinedPensStockWatch",
    "DISALLOW: /tmp # trailing comment",
    "Crawl-Delay: 61",
  ].join("\n");
  assert.deepEqual(parseRobots(text, "machinedpensstockwatch"), {
    disallow: ["/tmp"],
    allow: [],
    crawlDelay: 61,
  });
  assert.deepEqual(parseRobots("", "MachinedPensStockWatch"), {
    disallow: [],
    allow: [],
    crawlDelay: null,
  });
  assert.deepEqual(parseRobots("User-agent: *\nDisallow: /x\n", "MachinedPensStockWatch"), {
    disallow: ["/x"],
    allow: [],
    crawlDelay: null,
  });
});

test("robotsAllows uses longest-prefix match, Allow beats Disallow on a tie", () => {
  const parsed = parseRobots(
    [
      "User-agent: *",
      "Disallow: /admin",
      "Allow: /admin/public",
      "Disallow: /collections/",
    ].join("\n"),
    "*"
  );
  assert.equal(robotsAllows(parsed, "/admin"), false);
  assert.equal(robotsAllows(parsed, "/admin/public/page"), true);
  assert.equal(robotsAllows(parsed, "/collections/currently-available/products.json?limit=250"), false);
  assert.equal(robotsAllows(parsed, "/products/foo"), true);
  assert.equal(robotsAllows({ disallow: ["/foo"], allow: ["/foo"], crawlDelay: null }, "/foo/bar"), true);
  assert.equal(robotsAllows({ disallow: ["/foo/bar"], allow: ["/foo"], crawlDelay: null }, "/foo/bar/baz"), false);
  assert.equal(robotsAllows({ disallow: ["/foo"], crawlDelay: null }, "/foo/bar"), false);
  assert.equal(robotsAllows(null, "/anything"), true);
});

test("backoffSeconds doubles from 900 capped at 21600", () => {
  assert.equal(backoffSeconds(1), 900);
  assert.equal(backoffSeconds(2), 1800);
  assert.equal(backoffSeconds(3), 3600);
  assert.equal(backoffSeconds(4), 7200);
  assert.equal(backoffSeconds(5), 14400);
  assert.equal(backoffSeconds(6), 21600);
  assert.equal(backoffSeconds(7), 21600);
});

const NOW = 1700000000;

function fastConfig(enabled = true) {
  return {
    v: 2,
    tiers: { public: { maxMakers: 5 }, friend: { maxMakers: 10 }, admin: { maxMakers: 70 } },
    keyTtlDays: { public: 30, friend: 30, admin: 30 },
    fast: { enabled, watches: ["autmog"] },
  };
}

function baseState(overrides = {}) {
  return {
    rev: 1,
    avail: [],
    lastOk: NOW,
    lastHeartbeat: NOW,
    pause: { until: 0, n: 0 },
    robots: { checked: NOW, ok: true },
    disabled: false,
    alerted: {},
    events: [],
    ...overrides,
  };
}

async function seedFast(kv, state) {
  await kv.put("fast:autmog", JSON.stringify(state));
}

async function seedConfig(kv, enabled = true) {
  await kv.put("cfg", JSON.stringify(fastConfig(enabled)));
}

function feedBody(variantIds) {
  return JSON.stringify({
    products: [
      {
        id: 111,
        handle: "pen-a",
        title: "Pen A",
        variants: variantIds.map((id) => ({ id, title: "Default Title", available: true })),
      },
    ],
  });
}

function stubFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    return handler(String(url), opts, calls.length);
  };
  return { fetchImpl, calls };
}

async function readState(kv) {
  return JSON.parse(await kv.get("fast:autmog"));
}

test("fastTick disabled config does 0 fetches", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, false);
  await seedFast(kv, baseState());
  const putsBefore = kv.puts;
  const { fetchImpl, calls } = stubFetch(() => new Response(feedBody([1001]), { status: 200 }));
  const res = await fastTick({ SUBS: kv }, NOW, { fetch: fetchImpl });
  assert.deepEqual(res, { skipped: "disabled" });
  assert.equal(calls.length, 0);
  assert.equal(kv.puts, putsBefore);
});

test("fastTick first run (rev 0) stores state and does not alert", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ rev: 0, avail: [], lastOk: 0, lastHeartbeat: NOW }));
  const alerts = [];
  const { fetchImpl, calls } = stubFetch(
    () => new Response(feedBody([1001]), { status: 200, headers: { ETag: '"e1"' } })
  );
  const res = await fastTick(
    { SUBS: kv },
    NOW,
    { fetch: fetchImpl, sendFastAlert: async (...args) => { alerts.push(args); } }
  );
  assert.equal(calls.length, 1);
  assert.equal(alerts.length, 0);
  assert.deepEqual(res.results[0].restocks, []);
  const state = await readState(kv);
  assert.deepEqual(state.avail, ["1001"]);
  assert.equal(state.rev, 1);
});

test("fastTick 304 does 0 writes", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ avail: ["1001"] }));
  const putsBefore = kv.puts;
  const { fetchImpl, calls } = stubFetch(() => new Response(null, { status: 304 }));
  const res = await fastTick({ SUBS: kv }, NOW, { fetch: fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(kv.puts, putsBefore);
  assert.deepEqual(res.results[0].restocks, []);
});

test("fastTick restock produces a diff and calls sendFastAlert", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ avail: ["1001"] }));
  const alerts = [];
  const { fetchImpl } = stubFetch(() => new Response(feedBody([1001, 1002]), { status: 200 }));
  const res = await fastTick(
    { SUBS: kv },
    NOW,
    { fetch: fetchImpl, sendFastAlert: async (env, watch, variants) => { alerts.push(variants); } }
  );
  assert.deepEqual(res.results[0].restocks, ["1002"]);
  assert.deepEqual(alerts, [["1002"]]);
  const state = await readState(kv);
  assert.deepEqual(state.avail, ["1001", "1002"]);
  assert.equal(state.rev, 2);
});

test("fastTick 403 sets backoff 900s and next tick within it does no fetch", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ avail: ["1001"] }));
  const { fetchImpl, calls } = stubFetch(() => new Response("forbidden", { status: 403 }));
  await fastTick({ SUBS: kv }, NOW, { fetch: fetchImpl });
  const state = await readState(kv);
  assert.equal(state.pause.n, 1);
  assert.equal(state.pause.until, NOW + 900);
  const putsBefore = kv.puts;
  const callsBefore = calls.length;
  const res = await fastTick({ SUBS: kv }, NOW + 60, { fetch: fetchImpl });
  assert.equal(calls.length, callsBefore);
  assert.equal(kv.puts, putsBefore);
  assert.equal(res.results[0].skipped, "paused");
});

test("fastTick 5th refusal sets disabled", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ avail: ["1001"], pause: { until: 0, n: 4 } }));
  const { fetchImpl } = stubFetch(() => new Response("forbidden", { status: 403 }));
  await fastTick({ SUBS: kv }, NOW, { fetch: fetchImpl });
  const state = await readState(kv);
  assert.equal(state.pause.n, 5);
  assert.equal(state.disabled, true);
});

test("fastTick robots disallow disables the watch", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ robots: { checked: 0, ok: true } }));
  const { fetchImpl, calls } = stubFetch((url) => {
    if (url.endsWith("/robots.txt")) {
      return new Response("User-agent: *\nDisallow: /collections/\n", { status: 200 });
    }
    return new Response(feedBody([1001]), { status: 200 });
  });
  const res = await fastTick({ SUBS: kv }, NOW, { fetch: fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://www.autmog.com/robots.txt");
  const state = await readState(kv);
  assert.equal(state.disabled, true);
  assert.equal(state.robots.checked, NOW);
  assert.equal(state.robots.ok, false);
  assert.equal(res.results[0].skipped, "robots_disabled");
});

test("fastTick makes at most 1 feed fetch per watch and sends fixed UA with no cookie", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ avail: ["1001"] }));
  const { fetchImpl, calls } = stubFetch(() => new Response(feedBody([1001]), { status: 200 }));
  await fastTick({ SUBS: kv }, NOW, { fetch: fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, FAST_REGISTRY.autmog.feed);
  const headers = calls[0].opts.headers || {};
  assert.equal(headers["User-Agent"], FAST_USER_AGENT);
  assert.equal(headers.Accept, "application/json");
  assert.equal(headers.cookie, undefined);
  assert.equal(headers.Cookie, undefined);
});

test("fastTick increments rev by 1 on each write", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ rev: 0, avail: [], lastOk: 0 }));
  let body = feedBody([1001]);
  const { fetchImpl } = stubFetch(() => new Response(body, { status: 200 }));
  await fastTick({ SUBS: kv }, NOW, { fetch: fetchImpl });
  assert.equal((await readState(kv)).rev, 1);
  body = feedBody([1001, 1002]);
  await fastTick({ SUBS: kv }, NOW + 60, { fetch: fetchImpl });
  assert.equal((await readState(kv)).rev, 2);
  await fastTick({ SUBS: kv }, NOW + 120, { fetch: fetchImpl });
  assert.equal((await readState(kv)).rev, 2);
});

function seedSub(kv, id, overrides = {}) {
  const record = {
    id,
    endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
    keys: { p256dh: "p", auth: "a" },
    makers: ["autmog"],
    retailers: true,
    tier: "friend",
    kver: 1,
    created: NOW,
    updated: NOW,
    last_test: 0,
    ...overrides,
  };
  return kv.put(`sub:${id}`, JSON.stringify(record));
}

function liveTiers(overrides = {}) {
  return {
    public: { src: "env", version: 1, setAt: NOW, expires: 0 },
    friend: { src: "kv", hash: "h", salt: "s", version: 1, setAt: NOW, expires: 0 },
    admin: { src: "kv", hash: "h", salt: "s", version: 1, setAt: NOW, expires: 0 },
    ...overrides,
  };
}

async function seedKeys(kv, tiers) {
  await kv.put("keys", JSON.stringify({ v: 1, tiers }));
}

async function seedIndex(kv, entries) {
  await kv.put("idx:autmog", JSON.stringify(entries));
}

function countOps(kv) {
  let ops = 0;
  for (const name of ["get", "put", "delete", "list"]) {
    if (typeof kv[name] !== "function") continue;
    const orig = kv[name].bind(kv);
    kv[name] = async (...a) => { ops++; return orig(...a); };
  }
  return () => ops;
}

test("sendFastAlert sends only to friend/admin, legacy index is public", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedKeys(kv, liveTiers());
  await seedIndex(kv, [["pub1", 1, "p"], ["friend1", 1, "f"], ["admin1", 0, "a"], ["legacy1", 1]]);
  await seedSub(kv, "pub1", { tier: "public", kver: 1 });
  await seedSub(kv, "friend1", { tier: "friend", kver: 1 });
  await seedSub(kv, "admin1", { tier: "admin", kver: 1 });
  await seedSub(kv, "legacy1", { tier: undefined, kver: undefined });
  const state = baseState({ avail: ["1001"] });
  const calls = [];
  const res = await sendFastAlert({ SUBS: kv, CHUNK_SIZE: "15" }, FAST_REGISTRY.autmog, ["1002"], NOW, state, {
    sendOne: async (e, record, payload) => { calls.push({ id: record.id, payload }); return "sent"; },
  });
  assert.equal(res.sent, 2);
  assert.deepEqual(calls.map((c) => c.id).sort(), ["admin1", "friend1"]);
  assert.equal(state.alerted["1002"], NOW);
  assert.equal(calls[0].payload.tag, "fast-autmog");
  assert.ok(await kv.get("sub:pub1"));
  assert.ok(await kv.get("sub:legacy1"));
});

test("sendFastAlert skips non-live friends", async () => {
  const kv = createKv();
  await seedKeys(kv, liveTiers({ friend: { src: "kv", hash: "h", salt: "s", version: 2, setAt: NOW, expires: 0 } }));
  await seedIndex(kv, [["friend1", 1, "f"], ["admin1", 1, "a"]]);
  await seedSub(kv, "friend1", { tier: "friend", kver: 1 });
  await seedSub(kv, "admin1", { tier: "admin", kver: 1 });
  const state = baseState();
  const calls = [];
  const res = await sendFastAlert({ SUBS: kv, CHUNK_SIZE: "15" }, FAST_REGISTRY.autmog, ["1002"], NOW, state, {
    sendOne: async (e, r) => { calls.push(r.id); return "sent"; },
  });
  assert.equal(res.sent, 1);
  assert.equal(res.skipped, 1);
  assert.deepEqual(calls, ["admin1"]);
});

test("sendFastAlert dedupes within 6h and prunes after 24h", async () => {
  const kv = createKv();
  await seedKeys(kv, liveTiers());
  await seedIndex(kv, [["friend1", 1, "f"]]);
  await seedSub(kv, "friend1", {});
  const state = baseState();
  let calls = 0;
  const sendOne = async () => { calls++; return "sent"; };
  const env = { SUBS: kv, CHUNK_SIZE: "15" };
  await sendFastAlert(env, FAST_REGISTRY.autmog, ["1002"], NOW, state, { sendOne });
  assert.equal(calls, 1);
  assert.equal(state.alerted["1002"], NOW);
  const res2 = await sendFastAlert(env, FAST_REGISTRY.autmog, ["1002"], NOW + 3600, state, { sendOne });
  assert.equal(calls, 1);
  assert.equal(res2.sent, 0);
  assert.equal(state.alerted["1002"], NOW);
  await sendFastAlert(env, FAST_REGISTRY.autmog, ["1002"], NOW + 90000, state, { sendOne });
  assert.equal(calls, 2);
  assert.equal(state.alerted["1002"], NOW + 90000);
});

test("sendFastAlert failed push does not mark alerted and dead does not prune", async () => {
  const kv = createKv();
  await seedKeys(kv, liveTiers());
  await seedIndex(kv, [["friend1", 1, "f"]]);
  await seedSub(kv, "friend1", {});
  const env = { SUBS: kv, CHUNK_SIZE: "15" };
  const state1 = baseState();
  const resF = await sendFastAlert(env, FAST_REGISTRY.autmog, ["1002"], NOW, state1, { sendOne: async () => "failed" });
  assert.equal(resF.failed, 1);
  assert.equal(state1.alerted["1002"], undefined);
  const state2 = baseState();
  const deletesBefore = kv.deletes || 0;
  const resD = await sendFastAlert(env, FAST_REGISTRY.autmog, ["1003"], NOW, state2, { sendOne: async () => "dead" });
  assert.equal(resD.dead, 1);
  assert.equal(state2.alerted["1003"], NOW);
  assert.equal(kv.deletes || 0, deletesBefore);
  assert.ok(await kv.get("sub:friend1"));
});

test("sendFastAlert payload uses pageUrlBase + handle and variant name", async () => {
  const kv = createKv();
  await seedKeys(kv, liveTiers());
  await seedIndex(kv, [["friend1", 1, "f"]]);
  await seedSub(kv, "friend1", {});
  const state = baseState();
  const calls = [];
  await sendFastAlert({ SUBS: kv, CHUNK_SIZE: "15" }, FAST_REGISTRY.autmog, [{ id: "2001", handle: "pen-b", productTitle: "Pen B", variantTitle: "Red" }], NOW, state, {
    sendOne: async (e, r, p) => { calls.push(p); return "sent"; },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://www.autmog.com/pen-b");
  assert.equal(calls[0].title, "Pen B – Red");
  assert.ok(calls[0].body.includes("Pen B"));
});

test("sendFastAlert pending continues next tick and marks alerted on completion", async () => {
  const kv = createKv();
  await seedKeys(kv, liveTiers());
  await seedIndex(kv, [["f1", 1, "f"], ["f2", 1, "f"], ["f3", 1, "f"]]);
  await seedSub(kv, "f1", {});
  await seedSub(kv, "f2", {});
  await seedSub(kv, "f3", {});
  const state = baseState();
  const calls = [];
  const sendOne = async (e, r) => { calls.push(r.id); return "sent"; };
  const env = { SUBS: kv, CHUNK_SIZE: "2" };
  const res1 = await sendFastAlert(env, FAST_REGISTRY.autmog, ["1002"], NOW, state, { sendOne });
  assert.equal(res1.sent, 2);
  assert.ok(state.pending);
  assert.equal(state.pending.cursor, "f2");
  assert.equal(state.alerted["1002"], undefined);
  const res2 = await sendFastAlert(env, FAST_REGISTRY.autmog, ["1002"], NOW + 60, state, { sendOne });
  assert.equal(res2.sent, 1);
  assert.deepEqual(calls, ["f1", "f2", "f3"]);
  assert.equal(state.pending, undefined);
  assert.equal(state.alerted["1002"], NOW + 60);
});

test("sendFastAlert pending dropped after 3 ticks is not marked alerted", async () => {
  const kv = createKv();
  await seedKeys(kv, liveTiers());
  await seedIndex(kv, [["f1", 1, "f"], ["f2", 1, "f"], ["f3", 1, "f"], ["f4", 1, "f"]]);
  for (const id of ["f1", "f2", "f3", "f4"]) await seedSub(kv, id, {});
  const state = baseState();
  const sendOne = async () => "sent";
  const env = { SUBS: kv, CHUNK_SIZE: "1" };
  await sendFastAlert(env, FAST_REGISTRY.autmog, ["1002"], NOW, state, { sendOne });
  assert.ok(state.pending);
  await sendFastAlert(env, FAST_REGISTRY.autmog, ["1002"], NOW + 60, state, { sendOne });
  assert.ok(state.pending);
  const res3 = await sendFastAlert(env, FAST_REGISTRY.autmog, ["1002"], NOW + 120, state, { sendOne });
  assert.equal(res3.dropped, true);
  assert.equal(state.pending, undefined);
  assert.equal(state.alerted["1002"], undefined);
});

test("fastTick with CHUNK_SIZE 15 stays within 45 subrequests and continues pending", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ avail: ["1001"] }));
  await seedKeys(kv, liveTiers());
  const entries = [];
  for (let i = 1; i <= 20; i++) {
    const id = `f${String(i).padStart(2, "0")}`;
    entries.push([id, 1, "f"]);
    await seedSub(kv, id, {});
  }
  await seedIndex(kv, entries);
  const env = { SUBS: kv, CHUNK_SIZE: "15" };
  const pushCalls = [];
  const sendOne = async (e, r, p) => { pushCalls.push({ id: r.id, payload: p }); return "sent"; };
  const { fetchImpl, calls } = stubFetch(() => new Response(feedBody([1001, 1002]), { status: 200 }));
  const getOps = countOps(kv);
  const res = await fastTick(env, NOW, { fetch: fetchImpl, sendOne });
  const ops = getOps() + calls.length + pushCalls.length;
  assert.ok(ops <= 45, `subrequests ${ops} > 45`);
  assert.equal(pushCalls.length, 15);
  assert.deepEqual(res.results[0].restocks, ["1002"]);
  let state = await readState(kv);
  assert.ok(state.pending);
  assert.equal(state.alerted["1002"], undefined);
  const opsBefore = getOps();
  const callsBefore = calls.length;
  await fastTick(env, NOW + 60, { fetch: fetchImpl, sendOne });
  assert.equal(pushCalls.length, 20);
  state = await readState(kv);
  assert.equal(state.pending, undefined);
  assert.equal(state.alerted["1002"], NOW + 60);
  assert.ok(getOps() - opsBefore + (calls.length - callsBefore) + 5 <= 45);
});

test("fastTick long gap and after-pause runs are silent baselines", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ avail: [], lastOk: NOW - 7200, lastHeartbeat: NOW }));
  await seedKeys(kv, liveTiers());
  await seedIndex(kv, [["friend1", 1, "f"]]);
  await seedSub(kv, "friend1", {});
  const pushCalls = [];
  const stub1 = stubFetch(() => new Response(feedBody([1001]), { status: 200 }));
  await fastTick({ SUBS: kv, CHUNK_SIZE: "15" }, NOW, { fetch: stub1.fetchImpl, sendOne: async () => { pushCalls.push(1); return "sent"; } });
  assert.equal(pushCalls.length, 0);
  assert.deepEqual((await readState(kv)).avail, ["1001"]);
  etagMap.clear();
  const kv2 = createKv();
  await seedConfig(kv2, true);
  await seedFast(kv2, baseState({ avail: ["1001"], lastOk: NOW - 100, lastHeartbeat: NOW, pause: { until: NOW - 10, n: 2 } }));
  await seedKeys(kv2, liveTiers());
  await seedIndex(kv2, [["friend1", 1, "f"]]);
  await seedSub(kv2, "friend1", {});
  const push2 = [];
  const stub2 = stubFetch(() => new Response(feedBody([1001, 1002]), { status: 200 }));
  await fastTick({ SUBS: kv2, CHUNK_SIZE: "15" }, NOW, { fetch: stub2.fetchImpl, sendOne: async () => { push2.push(1); return "sent"; } });
  assert.equal(push2.length, 0);
  assert.deepEqual((await readState(kv2)).avail, ["1001", "1002"]);
});

function b64url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

async function makeNotifyEnv(kv) {
  const vapid = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const vapidPub = b64url(await crypto.subtle.exportKey("raw", vapid.publicKey));
  const vapidPrivJwk = await crypto.subtle.exportKey("jwk", vapid.privateKey);
  const sub = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const subPub = b64url(await crypto.subtle.exportKey("raw", sub.publicKey));
  const auth = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const env = {
    SUBS: kv,
    VAPID_PUBLIC: vapidPub,
    VAPID_PRIVATE: vapidPrivJwk.d,
    VAPID_SUBJECT: "mailto:test@example.com",
    NOTIFY_SECRET: "test-notify-secret",
    ACCESS_CODE: "test-access-code",
    ADMIN_SECRET: "test-admin-secret-0123456789abcdef",
    CHUNK_SIZE: "30",
  };
  return { env, keys: { p256dh: subPub, auth } };
}

async function notifyRequest(env, body) {
  return worker.fetch(new Request("http://127.0.0.1/notify", {
    method: "POST",
    headers: { Authorization: "Bearer test-notify-secret", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }), env, {});
}

function notifyBatch(overrides = {}) {
  return {
    key: "autmog|direct",
    maker: "autmog",
    source: "direct",
    has_direct_shop: true,
    title: "Autmog: new pen in stock",
    body: "Pen A",
    url: "/stock-watch/#landed",
    tag: "maker-autmog",
    ...overrides,
  };
}

async function withFetchStub(fn) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url: String(url), opts });
    return new Response(null, { status: 201 });
  };
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = original;
  }
}

async function seedNotifySubs(kv, keys) {
  await seedIndex(kv, [["pub1", 1, "p"], ["friend1", 1, "f"], ["admin1", 1, "a"]]);
  await seedSub(kv, "pub1", { tier: "public", kver: 1, keys });
  await seedSub(kv, "friend1", { tier: "friend", kver: 1, keys });
  await seedSub(kv, "admin1", { tier: "admin", kver: 1, keys });
}

test("notify variants already alerted skips friend/admin but sends to public", async () => {
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ alerted: { "1002": Math.floor(Date.now() / 1000) } }));
  await seedKeys(kv, liveTiers());
  const { env, keys } = await makeNotifyEnv(kv);
  await seedNotifySubs(kv, keys);
  await withFetchStub(async (calls) => {
    const res = await notifyRequest(env, { batches: [notifyBatch({ variants: ["1002"] })], cursor: null });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.skipped, 2);
    assert.equal(json.sent + json.pruned, 1);
    assert.equal(calls.length, json.sent);
    if (json.sent === 1) assert.ok(calls[0].url.includes("pub1"));
  });
});

test("notify invalid variants gives 400 invalid variants", async () => {
  const kv = createKv();
  const { env } = await makeNotifyEnv(kv);
  await withFetchStub(async (calls) => {
    for (const variants of [["abc"], [123], "1002", Array.from({ length: 101 }, (_, i) => String(i + 1))]) {
      const res = await notifyRequest(env, { batches: [notifyBatch({ variants })], cursor: null });
      assert.equal(res.status, 400);
      assert.deepEqual(await res.json(), { error: "invalid variants" });
    }
    assert.equal(calls.length, 0);
  });
});

test("notify without variants behaves as before", async () => {
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ alerted: { "1002": Math.floor(Date.now() / 1000) } }));
  await seedKeys(kv, liveTiers());
  const { env, keys } = await makeNotifyEnv(kv);
  await seedNotifySubs(kv, keys);
  await withFetchStub(async (calls) => {
    const res = await notifyRequest(env, { batches: [notifyBatch()], cursor: null });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.skipped, 0);
    assert.equal(json.sent + json.pruned, 3);
    assert.equal(calls.length, json.sent);
  });
});

test("notify variants alerted more than 6h ago still sends to friend/admin", async () => {
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ alerted: { "1002": Math.floor(Date.now() / 1000) - 21601 } }));
  await seedKeys(kv, liveTiers());
  const { env, keys } = await makeNotifyEnv(kv);
  await seedNotifySubs(kv, keys);
  await withFetchStub(async (calls) => {
    const res = await notifyRequest(env, { batches: [notifyBatch({ variants: ["1002"] })], cursor: null });
    const json = await res.json();
    assert.equal(json.skipped, 0);
    assert.equal(json.sent + json.pruned, 3);
    assert.equal(calls.length, json.sent);
  });
});

test("notify pending variants count as alerted for friend/admin", async () => {
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ alerted: {}, pending: { variants: ["1002"], cursor: "friend1" } }));
  await seedKeys(kv, liveTiers());
  const { env, keys } = await makeNotifyEnv(kv);
  await seedNotifySubs(kv, keys);
  await withFetchStub(async (calls) => {
    const res = await notifyRequest(env, { batches: [notifyBatch({ variants: ["1002"] })], cursor: null });
    const json = await res.json();
    assert.equal(json.skipped, 2);
    assert.equal(json.sent + json.pruned, 1);
    assert.equal(calls.length, json.sent);
  });
});

test("notify retailer batch is unaffected by variant dedupe", async () => {
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ alerted: { "1002": Math.floor(Date.now() / 1000) } }));
  await seedKeys(kv, liveTiers());
  const { env, keys } = await makeNotifyEnv(kv);
  await seedNotifySubs(kv, keys);
  await withFetchStub(async (calls) => {
    const res = await notifyRequest(env, { batches: [notifyBatch({ source: "retailer", key: "autmog|retailer", variants: ["1002"] })], cursor: null });
    const json = await res.json();
    assert.equal(json.skipped, 0);
    assert.equal(json.sent + json.pruned, 3);
    assert.equal(calls.length, json.sent);
  });
});

test("notify partially alerted variants still sends to friend/admin", async () => {
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ alerted: { "1002": Math.floor(Date.now() / 1000) } }));
  await seedKeys(kv, liveTiers());
  const { env, keys } = await makeNotifyEnv(kv);
  await seedNotifySubs(kv, keys);
  await withFetchStub(async (calls) => {
    const res = await notifyRequest(env, { batches: [notifyBatch({ variants: ["1001", "1002"] })], cursor: null });
    const json = await res.json();
    assert.equal(json.skipped, 0);
    assert.equal(json.sent + json.pruned, 3);
    assert.equal(calls.length, json.sent);
  });
});

const ADMIN_SECRET = "test-admin-secret-0123456789abcdef";

function adminEnv(kv) {
  return { SUBS: kv, ADMIN_SECRET };
}

async function adminFetch(env, path, init = {}) {
  return worker.fetch(new Request(`http://127.0.0.1${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${ADMIN_SECRET}`, ...(init.headers || {}) },
  }), env, {});
}

test("scheduled runs the fast tick through waitUntil", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ avail: ["1001"], robots: { checked: Math.floor(Date.now() / 1000), ok: true } }));
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response(feedBody([1001, 1002]), { status: 200 });
  };
  try {
    const waited = [];
    await worker.scheduled({ cron: "* * * * *" }, { SUBS: kv }, { waitUntil: (p) => waited.push(p) });
    assert.equal(waited.length, 1);
    await waited[0];
    assert.deepEqual(calls, [FAST_REGISTRY.autmog.feed]);
    assert.deepEqual((await readState(kv)).avail, ["1001", "1002"]);
  } finally {
    globalThis.fetch = original;
  }
});

test("GET /admin/fast lists watches without endpoints, ids or alerted", async () => {
  const kv = createKv();
  await kv.put("cfg", JSON.stringify({ ...fastConfig(true), fast: { enabled: true, watches: ["autmog", "ghost"] } }));
  await seedFast(kv, baseState({
    avail: ["1001"],
    alerted: { "1002": NOW },
    disabled: true,
    pause: { until: NOW + 900, n: 2 },
  }));
  const unauth = await worker.fetch(new Request("http://127.0.0.1/admin/fast"), adminEnv(kv), {});
  assert.equal(unauth.status, 401);
  const res = await adminFetch(adminEnv(kv), "/admin/fast");
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.deepEqual(json.config, { enabled: true, watches: ["autmog", "ghost"] });
  assert.equal(typeof json.sign.enabled, "boolean");
  assert.equal(json.watches.length, 2);
  const known = json.watches.find((w) => w.id === "autmog");
  assert.equal(known.known, true);
  assert.deepEqual(
    Object.keys(known.state).sort(),
    ["availCount", "disabled", "lastOk", "pause", "recentEvents", "rev", "robots"]
  );
  assert.equal(known.state.availCount, 1);
  assert.equal(known.state.disabled, true);
  assert.equal(known.state.alerted, undefined);
  const ghost = json.watches.find((w) => w.id === "ghost");
  assert.equal(ghost.known, false);
  assert.equal(ghost.state, null);
  assert.equal(JSON.stringify(json).includes("alerted"), false);
});

test("POST /admin/fast/resume validates the id and resumes a known watch with 1 write", async () => {
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ disabled: true, pause: { until: NOW + 900, n: 4 }, robots: { checked: NOW, ok: false } }));
  const env = adminEnv(kv);
  const putsBefore = kv.puts;
  const malformed = await adminFetch(env, "/admin/fast/resume", { method: "POST", body: JSON.stringify({ id: "Not Valid" }) });
  assert.equal(malformed.status, 400);
  assert.deepEqual(await malformed.json(), { error: "invalid id" });
  const unknown = await adminFetch(env, "/admin/fast/resume", { method: "POST", body: JSON.stringify({ id: "nosuchwatch" }) });
  assert.equal(unknown.status, 404);
  assert.deepEqual(await unknown.json(), { error: "unknown watch" });
  assert.equal(kv.puts, putsBefore);
  const res = await adminFetch(env, "/admin/fast/resume", { method: "POST", body: JSON.stringify({ id: "autmog" }) });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, id: "autmog" });
  assert.equal(kv.puts, putsBefore + 1);
  const state = await readState(kv);
  assert.equal(state.disabled, false);
  assert.deepEqual(state.pause, { until: 0, n: 0 });
  assert.equal(state.robots.checked, 0);
  assert.ok(Array.isArray(state.events));
  assert.equal(state.events[state.events.length - 1].kind, "resume");
});

async function makeWbaSecret() {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const secretJson = JSON.stringify({ kty: jwk.kty, crv: jwk.crv, d: jwk.d, x: jwk.x });
  const publicKey = await crypto.subtle.importKey(
    "raw",
    await crypto.subtle.exportKey("raw", pair.publicKey),
    { name: "Ed25519" },
    true,
    ["verify"]
  );
  return { secretJson, publicKey, d: jwk.d };
}

function decodeB64(str) {
  const clean = String(str).replace(/-/g, "+").replace(/_/g, "/").replace(/\s/g, "");
  return new Uint8Array(Buffer.from(clean + "=".repeat((4 - (clean.length % 4)) % 4), "base64"));
}

async function verifyWbaSignature(headers, publicKey, url) {
  const sigInput = String(headers["Signature-Input"]);
  const params = sigInput.slice(sigInput.indexOf("=") + 1);
  const directoryUrl = String(headers["Signature-Agent"]).replace(/^sig1=/, "").replace(/^"|"$/g, "");
  const base = `"@authority": ${new URL(url).host}\n"signature-agent": "${directoryUrl}"\n"@signature-params": ${params}`;
  const sig = String(headers["Signature"]).replace(/^sig1=:/, "").replace(/:$/, "");
  return crypto.subtle.verify({ name: "Ed25519" }, publicKey, decodeB64(sig), new TextEncoder().encode(base));
}

test("fastTick with a signer signs robots and feed requests and the signature verifies", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ avail: ["1001"], robots: { checked: 0, ok: true } }));
  const { secretJson, publicKey } = await makeWbaSecret();
  const signer = await loadSigner(secretJson);
  assert.ok(signer);
  const { fetchImpl, calls } = stubFetch((url) => {
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n", { status: 200 });
    return new Response(feedBody([1001]), { status: 200 });
  });
  await fastTick({ SUBS: kv }, NOW, { fetch: fetchImpl, signer });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    const headers = call.opts.headers;
    assert.equal(headers["User-Agent"], FAST_USER_AGENT);
    assert.equal(typeof headers["Signature-Agent"], "string");
    assert.equal(typeof headers["Signature-Input"], "string");
    assert.equal(typeof headers["Signature"], "string");
  }
  assert.notEqual(calls[0].opts.headers["Signature-Input"], calls[1].opts.headers["Signature-Input"]);
  assert.equal(await verifyWbaSignature(calls[0].opts.headers, publicKey, calls[0].url), true);
  assert.equal(await verifyWbaSignature(calls[1].opts.headers, publicKey, calls[1].url), true);
});

test("fastTick without a signer sends no signature headers", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ avail: ["1001"], robots: { checked: 0, ok: true } }));
  const { fetchImpl, calls } = stubFetch((url) => {
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n", { status: 200 });
    return new Response(feedBody([1001]), { status: 200 });
  });
  await fastTick({ SUBS: kv }, NOW, { fetch: fetchImpl });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    const headers = call.opts.headers;
    assert.equal(headers["Signature-Agent"], undefined);
    assert.equal(headers["Signature-Input"], undefined);
    assert.equal(headers["Signature"], undefined);
  }
});

test("fastTick 403 with signing still backs off identically", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ avail: ["1001"] }));
  const { secretJson } = await makeWbaSecret();
  const signer = await loadSigner(secretJson);
  const { fetchImpl, calls } = stubFetch(() => new Response("forbidden", { status: 403 }));
  await fastTick({ SUBS: kv }, NOW, { fetch: fetchImpl, signer });
  assert.equal(typeof calls[0].opts.headers["Signature-Input"], "string");
  const state = await readState(kv);
  assert.equal(state.pause.n, 1);
  assert.equal(state.pause.until, NOW + 900);
  const putsBefore = kv.puts;
  const callsBefore = calls.length;
  const res = await fastTick({ SUBS: kv }, NOW + 60, { fetch: fetchImpl, signer });
  assert.equal(calls.length, callsBefore);
  assert.equal(kv.puts, putsBefore);
  assert.equal(res.results[0].skipped, "paused");
});

test("fastTick signing failure falls back to an unsigned request and records sign_error", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ avail: ["1001"] }));
  const badSigner = { keyid: "bad", sign: async () => { throw new Error("boom"); } };
  const { fetchImpl, calls } = stubFetch(() => new Response("forbidden", { status: 403 }));
  await fastTick({ SUBS: kv }, NOW, { fetch: fetchImpl, signer: badSigner });
  const headers = calls[0].opts.headers;
  assert.equal(headers["Signature-Agent"], undefined);
  assert.equal(headers["Signature-Input"], undefined);
  assert.equal(headers["Signature"], undefined);
  const state = await readState(kv);
  assert.ok(state.events.some((e) => e && e.kind === "sign_error"));
  assert.equal(state.pause.n, 1);
  assert.equal(state.pause.until, NOW + 900);
});

test("scheduled signs the feed request when WEB_BOT_AUTH_PRIVATE_KEY is set", async () => {
  etagMap.clear();
  const kv = createKv();
  await seedConfig(kv, true);
  await seedFast(kv, baseState({ avail: ["1001"], robots: { checked: Math.floor(Date.now() / 1000), ok: true } }));
  const { secretJson, publicKey } = await makeWbaSecret();
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url: String(url), opts });
    return new Response(feedBody([1001]), { status: 200 });
  };
  try {
    const waited = [];
    await worker.scheduled({ cron: "* * * * *" }, { SUBS: kv, WEB_BOT_AUTH_PRIVATE_KEY: secretJson }, { waitUntil: (p) => waited.push(p) });
    assert.equal(waited.length, 1);
    await waited[0];
    assert.equal(calls.length, 1);
    assert.equal(typeof calls[0].opts.headers["Signature-Input"], "string");
    assert.equal(await verifyWbaSignature(calls[0].opts.headers, publicKey, calls[0].url), true);
  } finally {
    globalThis.fetch = original;
  }
});

test("GET /admin/fast reports sign.enabled and never echoes the secret", async () => {
  const kv = createKv();
  await seedConfig(kv, true);
  const { secretJson, d } = await makeWbaSecret();
  await seedFast(kv, baseState({ events: [{ t: NOW, kind: "sign_error" }] }));
  const env = { ...adminEnv(kv), WEB_BOT_AUTH_PRIVATE_KEY: secretJson };
  const res = await adminFetch(env, "/admin/fast");
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.equal(text.includes(secretJson), false);
  assert.equal(text.includes(d), false);
  const json = JSON.parse(text);
  assert.equal(json.sign.enabled, true);
  const state = await readState(kv);
  assert.equal(JSON.stringify(state).includes(secretJson), false);
  const unset = await adminFetch(adminEnv(kv), "/admin/fast");
  assert.equal((await unset.json()).sign.enabled, false);
});
