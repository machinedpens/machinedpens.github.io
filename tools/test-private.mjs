// Restricted-source KV write checks. Uses generic example URLs only.
// Run: node --test tools/test-private.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PSRC_LIST_KEY,
  STATE_HEARTBEAT_SEC,
  dueSources,
  ingestPrivate,
  readState,
} from "../push-worker/src/private.js";
import { createKv } from "./test-harness.mjs";

const NOW = 1_700_000_000;
const SLUG = "src-a";
const SEARCH_SLUG = "src-b";

function item(id, available = true, extra = {}) {
  return {
    id,
    title: extra.title || "Maker One Pen",
    price: extra.price || "10",
    url: extra.url || "https://example.com/items/" + id,
    image: extra.image || "https://example.com/img/" + id + ".jpg",
    available,
  };
}

function standardSource(overrides = {}) {
  return {
    slug: SLUG,
    name: "Example Shop",
    url: "https://example.com/",
    feed: "https://example.com/feed",
    format: "shopify",
    tiers: ["friend"],
    interval: 300,
    enabled: true,
    ...overrides,
  };
}

function searchSource(overrides = {}) {
  return {
    slug: SEARCH_SLUG,
    name: "Example Search",
    url: "https://example.com/",
    feed: "https://example.com/search?q={query}",
    format: "json-search",
    queryTemplate: "https://example.com/search?q={query}",
    queries: ["alpha", "beta", "gamma"],
    batch: 1,
    delayMs: 1000,
    retainSec: 3 * 86400,
    tiers: ["friend"],
    interval: 300,
    enabled: true,
    ...overrides,
  };
}

async function seed(kv, sources) {
  await kv.put(PSRC_LIST_KEY, JSON.stringify({ v: 1, sources }));
}

function statePuts(kv, slug) {
  return kv.putOpts.filter((p) => p.key === "psrc:state:" + slug).length;
}

async function envFor(sources) {
  const kv = createKv();
  await seed(kv, sources);
  return { kv, env: { SUBS: kv } };
}

const alertDeps = {
  sendFastAlert: async () => ({ sent: 0, failed: 0, skipped: 0, dead: 0 }),
  readIndex: async () => [],
};

test("standard unchanged poll writes baseline then skips KV", async () => {
  const { kv, env } = await envFor([standardSource()]);
  const items = [item("1", true), item("2", false)];
  const first = await ingestPrivate(env, { slug: SLUG, status: 200, items }, NOW, alertDeps);
  assert.equal(first.status, "ok");
  assert.equal(first.baseline, true);
  const afterFirst = statePuts(kv, SLUG);
  assert.equal(afterFirst, 1);
  const second = await ingestPrivate(env, { slug: SLUG, status: 200, items }, NOW + 300, alertDeps);
  assert.equal(second.status, "ok");
  assert.equal(second.restocks, 0);
  assert.equal(statePuts(kv, SLUG), afterFirst);
  const st = await readState(env, SLUG);
  assert.equal(st.lastCheck, NOW);
  assert.equal(st.lastOk, NOW);
});

test("standard restock and sold-out still write KV", async () => {
  const { kv, env } = await envFor([standardSource()]);
  await ingestPrivate(env, { slug: SLUG, status: 200, items: [item("1", false)] }, NOW, alertDeps);
  const beforeRestock = statePuts(kv, SLUG);
  const restock = await ingestPrivate(env, { slug: SLUG, status: 200, items: [item("1", true)] }, NOW + 300, alertDeps);
  assert.equal(restock.restocks, 1);
  assert.equal(statePuts(kv, SLUG), beforeRestock + 1);
  const beforeSold = statePuts(kv, SLUG);
  const sold = await ingestPrivate(env, { slug: SLUG, status: 200, items: [item("1", false)] }, NOW + 600, alertDeps);
  assert.equal(sold.restocks, 0);
  assert.equal(statePuts(kv, SLUG), beforeSold + 1);
  const st = await readState(env, SLUG);
  assert.equal(st.known["1"], 0);
  assert.equal(st.recent.at(-1).type, "sold_out");
});

test("standard new item writes KV", async () => {
  const { kv, env } = await envFor([standardSource()]);
  await ingestPrivate(env, { slug: SLUG, status: 200, items: [item("1", true)] }, NOW, alertDeps);
  const before = statePuts(kv, SLUG);
  const added = await ingestPrivate(env, { slug: SLUG, status: 200, items: [item("1", true), item("2", true)] }, NOW + 300, alertDeps);
  assert.equal(added.restocks, 1);
  assert.equal(statePuts(kv, SLUG), before + 1);
});

test("search unchanged poll writes sweep baseline then skips lastSeen/cursor-only KV writes", async () => {
  const { kv, env } = await envFor([searchSource()]);
  const batch = [item("10", true)];
  await ingestPrivate(env, { slug: SEARCH_SLUG, status: 200, items: batch, cursorNext: 1, sweepDone: false }, NOW, alertDeps);
  await ingestPrivate(env, { slug: SEARCH_SLUG, status: 200, items: batch, cursorNext: 2, sweepDone: false }, NOW + 300, alertDeps);
  const baseline = await ingestPrivate(env, { slug: SEARCH_SLUG, status: 200, items: batch, cursorNext: 0, sweepDone: true }, NOW + 600, alertDeps);
  assert.equal(baseline.baseline, true);
  const afterBaseline = statePuts(kv, SEARCH_SLUG);
  const unchanged = await ingestPrivate(env, { slug: SEARCH_SLUG, status: 200, items: batch, cursorNext: 1, sweepDone: false }, NOW + 900, alertDeps);
  assert.equal(unchanged.status, "ok");
  assert.equal(unchanged.restocks, 0);
  assert.equal(statePuts(kv, SEARCH_SLUG), afterBaseline);
  const st = await readState(env, SEARCH_SLUG);
  assert.equal(st.cursor, 0);
  assert.equal(st.items[0].lastSeen, NOW + 600);
  assert.equal(st.lastCheck, NOW + 600);
});

test("json-api-search unchanged poll skips KV writes after baseline", async () => {
  const src = searchSource({
    format: "json-api-search",
    apiUrl: "https://example.com/api/search",
    bodyTemplate: { q: "{query}" },
    feed: "https://example.com/api/search",
  });
  delete src.queryTemplate;
  const { kv, env } = await envFor([src]);
  const batch = [item("10", true)];
  await ingestPrivate(env, { slug: SEARCH_SLUG, status: 200, items: batch, cursorNext: 0, sweepDone: true }, NOW, alertDeps);
  const after = statePuts(kv, SEARCH_SLUG);
  await ingestPrivate(env, { slug: SEARCH_SLUG, status: 200, items: batch, cursorNext: 1, sweepDone: false }, NOW + 300, alertDeps);
  assert.equal(statePuts(kv, SEARCH_SLUG), after);
});

test("search restock and new item still write KV", async () => {
  const { kv, env } = await envFor([searchSource()]);
  await ingestPrivate(env, { slug: SEARCH_SLUG, status: 200, items: [item("10", false)], cursorNext: 0, sweepDone: true }, NOW, alertDeps);
  const before = statePuts(kv, SEARCH_SLUG);
  const restock = await ingestPrivate(env, { slug: SEARCH_SLUG, status: 200, items: [item("10", true)], cursorNext: 1, sweepDone: false }, NOW + 300, alertDeps);
  assert.equal(restock.restocks, 1);
  assert.equal(statePuts(kv, SEARCH_SLUG), before + 1);
  const beforeNew = statePuts(kv, SEARCH_SLUG);
  const added = await ingestPrivate(env, { slug: SEARCH_SLUG, status: 200, items: [item("11", true)], cursorNext: 2, sweepDone: false }, NOW + 600, alertDeps);
  assert.equal(added.restocks, 1);
  assert.equal(statePuts(kv, SEARCH_SLUG), beforeNew + 1);
});

test("search retainSec keeps a still-listed item after skipped lastSeen writes", async () => {
  const retainSec = 3600;
  const { env } = await envFor([searchSource({ retainSec })]);
  const kept = item("10", true);
  const other = item("20", true);
  await ingestPrivate(env, { slug: SEARCH_SLUG, status: 200, items: [kept], cursorNext: 1, sweepDone: false }, NOW, alertDeps);
  await ingestPrivate(env, { slug: SEARCH_SLUG, status: 200, items: [other], cursorNext: 0, sweepDone: true }, NOW + 60, alertDeps);
  // Unchanged later batch does not persist lastSeen, but the item is still inside retain + slack.
  await ingestPrivate(env, { slug: SEARCH_SLUG, status: 200, items: [kept], cursorNext: 1, sweepDone: false }, NOW + 1800, alertDeps);
  const later = await ingestPrivate(env, { slug: SEARCH_SLUG, status: 200, items: [other], cursorNext: 0, sweepDone: false }, NOW + 3600, alertDeps);
  assert.equal(later.status, "ok");
  const st = await readState(env, SEARCH_SLUG);
  assert.equal(st.items.some((it) => it.id === "10"), true);
});

test("refusal, robots disallow, error, and heartbeat still write KV", async () => {
  const { kv, env } = await envFor([standardSource()]);
  await ingestPrivate(env, { slug: SLUG, status: 200, items: [item("1", true)] }, NOW, alertDeps);
  const beforeRefuse = statePuts(kv, SLUG);
  const refused = await ingestPrivate(env, { slug: SLUG, status: 403, items: null }, NOW + 300, alertDeps);
  assert.equal(refused.status, "refused");
  assert.equal(statePuts(kv, SLUG), beforeRefuse + 1);

  const { kv: kv2, env: env2 } = await envFor([standardSource()]);
  await ingestPrivate(env2, { slug: SLUG, status: 200, items: [item("1", true)] }, NOW, alertDeps);
  const beforeRobots = statePuts(kv2, SLUG);
  const robots = await ingestPrivate(env2, { slug: SLUG, status: 200, items: [item("1", true)], robots: "User-agent: *\nDisallow: /\n" }, NOW + 300, alertDeps);
  assert.equal(robots.status, "robots_disallow");
  assert.equal(statePuts(kv2, SLUG), beforeRobots + 1);

  const { kv: kv3, env: env3 } = await envFor([standardSource()]);
  await ingestPrivate(env3, { slug: SLUG, status: 200, items: [item("1", true)] }, NOW, alertDeps);
  const beforeErr = statePuts(kv3, SLUG);
  const err = await ingestPrivate(env3, { slug: SLUG, status: 500, items: null }, NOW + 300, alertDeps);
  assert.equal(err.status, "error");
  assert.equal(statePuts(kv3, SLUG), beforeErr + 1);
  const repeat = await ingestPrivate(env3, { slug: SLUG, status: 500, items: null }, NOW + 400, alertDeps);
  assert.equal(repeat.status, "error");
  assert.equal(statePuts(kv3, SLUG), beforeErr + 1);

  const { kv: kv4, env: env4 } = await envFor([standardSource()]);
  await ingestPrivate(env4, { slug: SLUG, status: 200, items: [item("1", true)] }, NOW, alertDeps);
  const beforeHb = statePuts(kv4, SLUG);
  await ingestPrivate(env4, { slug: SLUG, status: 200, items: [item("1", true)] }, NOW + STATE_HEARTBEAT_SEC, alertDeps);
  assert.equal(statePuts(kv4, SLUG), beforeHb + 1);
  const st = await readState(env4, SLUG);
  assert.equal(st.lastCheck, NOW + STATE_HEARTBEAT_SEC);
  assert.equal(st.lastHeartbeat, NOW + STATE_HEARTBEAT_SEC);
});

test("pending alert retry writes KV even when stock is unchanged", async () => {
  const { kv, env } = await envFor([standardSource()]);
  await ingestPrivate(env, { slug: SLUG, status: 200, items: [item("1", true)] }, NOW, alertDeps);
  const st = await readState(env, SLUG);
  st.pending = { mode: "retry", variants: [{ id: SLUG + ":1", name: "Maker One Pen" }], retryItems: [SLUG + ":1"], retryIds: ["missing"], cursor: null, attempts: 1, failedIds: [] };
  await kv.put("psrc:state:" + SLUG, JSON.stringify(st));
  const before = statePuts(kv, SLUG);
  await ingestPrivate(env, { slug: SLUG, status: 200, items: [item("1", true)] }, NOW + 300, alertDeps);
  assert.equal(statePuts(kv, SLUG) > before, true);
});

test("dueSources lists interval and treats a skipped lastCheck as due", async () => {
  const { env } = await envFor([standardSource(), searchSource()]);
  await ingestPrivate(env, { slug: SLUG, status: 200, items: [item("1", true)] }, NOW, alertDeps);
  await ingestPrivate(env, { slug: SEARCH_SLUG, status: 200, items: [item("10", true)], cursorNext: 0, sweepDone: true }, NOW, alertDeps);
  await ingestPrivate(env, { slug: SLUG, status: 200, items: [item("1", true)] }, NOW + 300, alertDeps);
  const due = await dueSources(env, NOW + 300);
  const row = due.find((s) => s.slug === SLUG);
  assert.equal(row.interval, 300);
  assert.equal(due.some((s) => s.slug === SLUG), true);
});

test("checker local poll clock and cursor survive a stale Worker due row", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mpfast-"));
  const {
    privatePollKey,
    loadPrivatePollState,
    savePrivatePollState,
    privateLocallyDue,
    withLocalCursor,
    rememberPrivatePoll,
  } = await import("../tools/fast-checker/private-poll.mjs");
  const src = { slug: SLUG, format: "shopify", interval: 300 };
  const search = { slug: SEARCH_SLUG, format: "json-search", interval: 300, cursor: 0 };
  assert.equal(privateLocallyDue(src, {}, NOW), true);
  const local = {};
  rememberPrivatePoll(local, src, NOW);
  rememberPrivatePoll(local, search, NOW, 4);
  savePrivatePollState(local, dir);
  const loaded = loadPrivatePollState(dir);
  const raw = readFileSync(join(dir, "private-poll.json"), "utf8");
  assert.equal(raw.includes(SLUG), false);
  assert.equal(raw.includes(SEARCH_SLUG), false);
  assert.equal(raw.includes("example.com"), false);
  assert.equal(loaded[privatePollKey(SLUG)].lastCheck, NOW);
  assert.equal(privateLocallyDue(src, loaded, NOW + 60), false);
  assert.equal(privateLocallyDue(src, loaded, NOW + 285), true);
  assert.equal(withLocalCursor(search, loaded).cursor, 4);
});
