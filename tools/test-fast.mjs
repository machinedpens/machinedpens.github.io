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
} from "../push-worker/src/fast.js";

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
