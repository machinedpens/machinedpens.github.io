// Sold-out history archive for maker pages (data/maker-history-archive.json).
//
// data/restocks.json keeps only recent events (14 days). This archive keeps every public stock event
// ever recorded, so a maker page's sold-out history can reach back to the start of tracking.
// The page builder calls updateArchive() on every build: it adds events from the current (already
// map-only gated) data/restocks.json and re-checks every stored event against the current policy, so the
// archive only ever grows with public events and drops anything that is no longer allowed.
// The archive was seeded once from the git history of data/restocks.json.
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";

export const ARCHIVE_FILE = "maker-history-archive.json";

// Fields kept per event (public event fields only).
const KEEP = ["id", "type", "maker_slug", "maker", "watch_id", "product_name", "product", "product_url", "detected_at", "price", "in_stock_since", "sold_out_in_ms", "preorder", "brand"];

// Retailer events recorded before the maker field existed get their on-map maker from the policy.
export function withMaker(e, policy, watchById) {
  if (e.maker || e.maker_slug) return e;
  const w = watchById[e.watch_id];
  if (!w || !w.retailer) return e;
  const r = policy.resolve(e, w);
  return r && r.status === "on" && r.slug ? { ...e, maker: r.slug } : e;
}

function clean(e) {
  const out = {};
  for (const k of KEEP) if (e[k] !== undefined) out[k] = e[k];
  return out;
}

function hasPrivate(obj) {
  if (!obj || typeof obj !== "object") return false;
  if (Array.isArray(obj)) return obj.some(hasPrivate);
  for (const [k, v] of Object.entries(obj)) {
    if (k === "private" || k === "restricted") return true;
    if (v && typeof v === "object" && hasPrivate(v)) return true;
  }
  return false;
}

// policy: from loadPolicy(); giftCard: the shared gift-card rule (maker-filter.js isGiftCard) or null.
export function eventAllowed(e, { policy, giftCard, watchById, publicWatchIds }) {
  if (!e || !e.id || !e.watch_id || !e.detected_at) return false;
  if (hasPrivate(e)) return false;
  const w = watchById[e.watch_id];
  if (!w) return false; // watch no longer public (removed or restricted)
  if (w.private || w.restricted) return false;
  if (publicWatchIds && !publicWatchIds.has(e.watch_id)) return false;
  if (giftCard && (giftCard(e) || giftCard(e.product_name || "") || giftCard(e.product || ""))) return false;
  if (w.maker_slug) {
    if (!policy.onMap(w.maker_slug)) return false;
  } else {
    const r = policy.resolve(e, w);
    if (r.status !== "on") return false;
  }
  const maker = e.maker || e.maker_slug;
  if (maker && !policy.onMap(maker)) return false;
  if (!maker && w.retailer) return policy.resolve(e, w).status === "on";
  return true;
}

export async function readArchive(path) {
  if (!existsSync(path)) return { events: [] };
  try {
    const j = JSON.parse(await readFile(path, "utf8"));
    return { events: Array.isArray(j.events) ? j.events : [] };
  } catch {
    return { events: [] };
  }
}

// Merges current public events into the archive. Returns { events, changed, text }.
export async function updateArchive(path, restocksData, opts) {
  const prev = await readArchive(path);
  const byId = new Map();
  for (const e of prev.events) if (e && e.id) byId.set(e.id, e);
  for (const e of restocksData.restocks || []) {
    if (!e || !e.id) continue;
    const old = byId.get(e.id);
    // Keep fields an older copy had (e.g. in_stock_since) and add any new ones.
    byId.set(e.id, old ? { ...old, ...clean(e) } : clean(e));
  }
  const watchById = {};
  for (const w of restocksData.watch || []) watchById[w.id] = w;
  const events = [...byId.values()]
    .map((e) => withMaker(e, opts.policy, watchById))
    .filter((e) => eventAllowed(e, { ...opts, watchById }))
    .map(clean)
    .sort((a, b) => String(a.detected_at).localeCompare(String(b.detected_at)) || String(a.id).localeCompare(String(b.id)));
  const text = JSON.stringify({
    note: "Public stock events kept for maker-page sold-out history, including events that data/restocks.json no longer lists.",
    events,
  }, null, 1) + "\n";
  const before = existsSync(path) ? await readFile(path, "utf8") : null;
  const changed = before !== text;
  if (changed) await writeFile(path, text, "utf8");
  return { events, changed, text };
}

// Product/variant identity of an event: the shop's own product id carried in the event id
// ("soldout-<watch>-<product id>-<time>"). Falls back to the product URL, then the name.
export function eventProductId(e) {
  const m = String(e.id || "").match(/^(?:soldout|restock|new)-(.+)-(\d{8}T\d{6})$/);
  if (m && e.watch_id && m[1].startsWith(e.watch_id + "-")) {
    const pid = m[1].slice(e.watch_id.length + 1);
    if (pid) return pid;
  }
  return null;
}
