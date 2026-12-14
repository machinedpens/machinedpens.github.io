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
} from "../push-worker/src/fast.js";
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
