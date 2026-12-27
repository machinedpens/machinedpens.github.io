// Maker page cards: combined sold-out history, name shortening, link resolution, history archive.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildHistory, dropMakerPrefix, urlSlug, renderCardsSection } from "./maker-page-cards.mjs";
import { eventProductId, eventAllowed, updateArchive } from "./maker-history-archive.mjs";
import { mkdtemp, writeFile as wf, readFile as rf } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ev = (id, type, at, extra = {}) => ({ id, type, watch_id: "billetspin-fusion", maker_slug: "billetspin", detected_at: at, product_name: extra.name || "Pen A", product_url: extra.url || "https://x.test/a", ...extra });

test("event product id comes from the event id", () => {
  assert.equal(eventProductId({ id: "soldout-billetspin-fusion-6a7c718286596b540366fb22-20261224T180031", watch_id: "billetspin-fusion" }), "6a7c718286596b540366fb22");
  assert.equal(eventProductId({ id: "soldout-monkey-edge-58787-20261212T084533", watch_id: "monkey-edge" }), "58787");
  assert.equal(eventProductId({ id: "weird", watch_id: "x" }), null);
});

test("history: one card per pen/variant, newest sell-out first, earlier changes kept", () => {
  const events = [
    ev("soldout-billetspin-fusion-aaa-20261210T102127", "sold_out", "2026-12-10T10:21:27Z"),
    ev("restock-billetspin-fusion-aaa-20261218T151530", "restock", "2026-12-18T15:15:30Z"),
    ev("soldout-billetspin-fusion-aaa-20261222T215447", "sold_out", "2026-12-22T21:54:47Z"),
    ev("soldout-billetspin-fusion-bbb-20261217T164524", "sold_out", "2026-12-17T16:45:24Z", { name: "Pen A", url: "https://x.test/a-2" }),
    ev("restock-billetspin-fusion-ccc-20261218T151530", "restock", "2026-12-18T15:15:30Z", { name: "Pen C" }),
  ];
  const h = buildHistory({ slug: "billetspin", ownWatchIds: ["billetspin-fusion"], retailerWatchIds: [], events, stateWatches: {} });
  assert.equal(h.length, 2, "two pens sold out; Pen C never sold out");
  assert.equal(h[0].pid, "aaa");
  assert.equal(h[0].solds.length, 2);
  assert.equal(h[0].events.length, 3);
  assert.equal(h[1].pid, "bbb", "same name but different product id stays a separate pen");
});

test("history: back in stock only when that exact variant is available", () => {
  const events = [ev("soldout-billetspin-fusion-aaa-20261210T102127", "sold_out", "2026-12-10T10:21:27Z")];
  const state = { "billetspin-fusion": { products: { aaa: { available: true }, bbb: { available: false } } } };
  const h = buildHistory({ slug: "billetspin", ownWatchIds: ["billetspin-fusion"], retailerWatchIds: [], events, stateWatches: state });
  assert.equal(h[0].backInStock, true);
});

test("name shortening drops the maker only when a clear pen name remains", () => {
  assert.equal(dropMakerPrefix("BilletSPIN Fusion - Energel Titanium", "Billetspin"), "Fusion - Energel Titanium");
  assert.equal(dropMakerPrefix("Gravitas - Dinkey Aluminium Bronze", "Gravitas"), "Dinkey Aluminium Bronze");
  assert.equal(dropMakerPrefix("Nottingham Tactical Pen: G2 Full Size", "Nottingham Tactical"), "G2 Full Size");
  assert.equal(dropMakerPrefix("Machine Era Pen | Original Brass", "Machine Era"), "Machine Era Pen | Original Brass");
  assert.equal(dropMakerPrefix("Heretic / Maverick Customs Scribe", "Maverick Customs"), "Heretic / Maverick Customs Scribe");
  assert.equal(dropMakerPrefix("Fellhoelter Pen", "Fellhoelter"), "Fellhoelter Pen");
});

test("archive rule: gift cards, private and off-map events are not kept", () => {
  const policy = { onMap: (s) => ["billetspin", "inventery"].includes(s), resolve: (e) => ({ status: e.maker === "inventery" ? "on" : "off", slug: e.maker || null }) };
  const giftCard = (x) => /\bgift[\s-]?cards?\b/i.test(typeof x === "string" ? x : (x.product_name || ""));
  const watchById = { "billetspin-fusion": { maker_slug: "billetspin" }, inventery: { maker_slug: "inventery" }, dlttrading: { retailer: true } };
  const ok = (e) => eventAllowed(e, { policy, giftCard, watchById });
  assert.equal(ok({ id: "1", watch_id: "billetspin-fusion", detected_at: "x", product_name: "Fusion" }), true);
  assert.equal(ok({ id: "2", watch_id: "inventery", detected_at: "x", product_name: "Digital Gift Card – Brass" }), false);
  assert.equal(ok({ id: "3", watch_id: "billetspin-fusion", detected_at: "x", product_name: "Fusion", private: true }), false);
  assert.equal(ok({ id: "4", watch_id: "dlttrading", detected_at: "x", product_name: "Microtech Siphon", maker: null }), false);
  assert.equal(ok({ id: "5", watch_id: "gone-watch", detected_at: "x", product_name: "Fusion" }), false);
});

test("archive keeps earlier events after they leave data/restocks.json and adds new ones", async () => {
  const dir = await mkdtemp(join(tmpdir(), "arch-"));
  const path = join(dir, "a.json");
  const policy = { onMap: () => true, resolve: () => ({ status: "on", slug: null }) };
  const watch = [{ id: "billetspin-fusion", maker_slug: "billetspin" }];
  await wf(path, JSON.stringify({ events: [{ id: "old", type: "sold_out", watch_id: "billetspin-fusion", maker_slug: "billetspin", detected_at: "2026-12-09T00:00:00Z", product_name: "Old" }] }));
  const r = await updateArchive(path, { watch, restocks: [{ id: "new", type: "sold_out", watch_id: "billetspin-fusion", maker_slug: "billetspin", detected_at: "2026-12-24T00:00:00Z", product_name: "New" }] }, { policy, giftCard: null });
  assert.deepEqual(r.events.map((e) => e.id), ["old", "new"]);
  const again = await updateArchive(path, { watch, restocks: [] }, { policy, giftCard: null });
  assert.equal(again.changed, false);
  assert.equal(again.events.length, 2);
});

test("generated maker pages: cards, combined history and a link map", async () => {
  const s = await rf(join(ROOT, "makers", "billetspin", "index.html"), "utf8");
  assert.ok(s.includes("data-maker-cards"));
  const map = JSON.parse(s.match(/id="mp-linkmap">([\s\S]*?)<\/script>/)[1]);
  assert.equal(map["fusion-pen-p-parker-titanium"], "v-6a7c718286596b540366fb22", "old product-address link resolves to the combined card");
  const hist = s.slice(s.indexOf("Sold-out history"));
  const keys = [...hist.matchAll(/mp-card" data-key="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(keys).size, keys.length, "one history card per pen");
  const heading = Number(s.match(/Sold-out history \((\d+) pens?\)/)[1]);
  assert.equal(heading, keys.length);
  assert.ok(!s.includes("maker-stock-recent"), "recent list replaced by history");
  const plain = await rf(join(ROOT, "makers", "maxmadco", "index.html"), "utf8");
  assert.ok(!plain.includes("data-maker-cards"), "maker with no stock data keeps today's page");
});

test("name shortening keeps collaboration names whole", () => {
  assert.equal(dropMakerPrefix("Big Idea Design x Chaves Fountain EDC Pen", "Big Idea Design"), "Big Idea Design x Chaves Fountain EDC Pen");
  assert.equal(dropMakerPrefix("Tactile Turn x Carryology Essentials Slim Bolt Action Pen", "Tactile Turn"), "Tactile Turn x Carryology Essentials Slim Bolt Action Pen");
});

test("sold-out history section is left out when a maker has no recorded sell-outs", () => {
  const base = { slug: "ajoto", makerName: "Ajoto" };
  const empty = renderCardsSection({ ...base, history: [], trackingStart: "2026-12-09T00:00:00Z" });
  assert.ok(!empty.includes("sold-out-history"), "no heading anchor");
  assert.ok(!empty.includes("Sold-out history"), "no heading");
  assert.ok(!empty.includes("Sold-outs seen since"), "no note");
  assert.ok(!empty.includes("No sold-outs recorded yet"), "no empty message");
  assert.ok(empty.includes('id="mp-linkmap"'), "rest of the section still renders");
  const h = buildHistory({ slug: "billetspin", ownWatchIds: ["billetspin-fusion"], retailerWatchIds: [], events: [ev("soldout-billetspin-fusion-aaa-20261210T102127", "sold_out", "2026-12-10T10:21:27Z")], stateWatches: {} });
  const withOne = renderCardsSection({ ...base, slug: "billetspin", makerName: "Billetspin", history: h, trackingStart: "2026-12-09T00:00:00Z" });
  assert.ok(withOne.includes("Sold-out history (1 pen)"), "section appears once there is a sell-out");
  assert.ok(withOne.includes("Sold-outs seen since"));
});

test("generated maker pages never show an empty sold-out history", async () => {
  const { readdir } = await import("node:fs/promises");
  const slugs = await readdir(join(ROOT, "makers"));
  let pages = 0, withHistory = 0;
  for (const slug of slugs) {
    let s;
    try { s = await rf(join(ROOT, "makers", slug, "index.html"), "utf8"); } catch { continue; }
    if (!s.includes("data-maker-cards")) continue;
    pages++;
    assert.ok(!s.includes("Sold-out history (0 pens)") && !s.includes("No sold-outs recorded yet"), slug + " shows an empty sold-out history");
    if (s.includes('id="sold-out-history"')) withHistory++;
  }
  assert.ok(pages > 0 && withHistory > 0);
});
