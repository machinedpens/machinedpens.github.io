
/**
 * Per-recipient keyword filtering for /notify batches and fast alerts.
 * Rebuilds the notification text with the same wording as tools/notify-push.mjs.
 */
import { penPasses } from "./keywords.js";

const MAX_URL_LEN = 500;

function formatPrice(price) {
  if (!price || typeof price.amount !== "number") return "";
  const currency = price.currency || "USD";
  if (currency !== "USD") return "";
  return price.amount % 1 === 0 ? "$" + price.amount : "$" + price.amount.toFixed(2).replace(/\.00$/, "");
}

function truncate(str, maxLen) {
  if (str.length <= maxLen) return str;
  return str.slice(0, maxLen - 1).trimEnd() + "…";
}

function safePushUrl(raw) {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_URL_LEN) return "/stock-watch/#landed";
  if (raw.startsWith("/") || raw.startsWith("https://")) return raw;
  return "/stock-watch/#landed";
}

// A batch carries usable per-pen names only when items is a non-empty array of {name}.
export function batchItems(batch) {
  if (!batch || !Array.isArray(batch.items) || batch.items.length === 0) return null;
  const items = batch.items.filter((it) => it && typeof it === "object" && typeof it.name === "string" && it.name.trim() !== "");
  if (items.length !== batch.items.length) return null; // incomplete names: treat as no per-pen names
  return items;
}

// Returns null when nothing matches (no push), the batch itself when unchanged,
// or a filtered copy with rebuilt title/body/url.
export function filterBatchForRule(batch, rule) {
  if (!rule) return batch;
  const items = batchItems(batch);
  if (!items) return batch; // no per-pen names: deliver in full
  const kept = items.filter((it) => penPasses(it.name, rule));
  if (kept.length === 0) return null;
  if (kept.length === items.length) return batch;
  return rebuildBatch(batch, kept);
}

export function rebuildBatch(batch, kept) {
  const makerName = typeof batch.maker_name === "string" && batch.maker_name ? batch.maker_name : batch.maker;
  const where = typeof batch.where === "string" ? batch.where : "";
  const n = kept.length;
  const newCount = kept.filter((it) => it.type === "new").length;
  const restockCount = n - newCount;
  const allPreorder = kept.every((it) => it.preorder === true);
  const stockWord = allPreorder ? "on preorder" : "in stock";
  const backWord = allPreorder ? "back on preorder" : "back in stock";
  let title;
  let body;
  if (n === 1) {
    title = newCount ? makerName + ": new pen " + stockWord : makerName + ": " + backWord;
    const priceStr = formatPrice(kept[0].price);
    body = priceStr ? kept[0].name + " · " + priceStr : kept[0].name;
  } else if (newCount === n) {
    title = makerName + ": " + n + " new pens " + stockWord;
  } else if (restockCount === n) {
    title = makerName + ": " + n + " pens " + backWord;
  } else {
    title = makerName + ": " + n + " pens " + stockWord;
  }
  title += where;
  if (n > 1) {
    body = kept.slice(0, 3).map((it) => it.name).join(", ");
    if (n > 3) body += " +" + (n - 3) + " more";
  }
  body = truncate((body || "").trim(), 200) || "In stock";

  let url;
  if (n === 1) {
    url = kept[0].url || "/stock-watch/#landed";
  } else if (batch.source === "direct") {
    const ids = [...new Set(kept.map((it) => it.watch_id).filter(Boolean))];
    url = ids.length === 1 ? "/stock-watch/#" + ids[0] : "/stock-watch/#landed";
  } else {
    const ids = [...new Set(kept.map((it) => it.watch_id).filter(Boolean))];
    url = ids.length === 1 ? "/stock-watch/#" + ids[0] + "/" + batch.maker : "/stock-watch/#landed";
  }
  url = safePushUrl(url);

  const out = { ...batch, title, body, url };
  if (Array.isArray(batch.variants)) {
    const vs = [...new Set(kept.map((it) => it.variant).filter((v) => typeof v === "string" && v))];
    if (vs.length) out.variants = vs; else delete out.variants;
  }
  out.items = kept;
  return out;
}

// Fast path: normalized variants -> subset whose name passes. Variants without a
// usable name can't be matched, so they pass (deliver rather than drop).
export function filterFastVariantsForRule(norm, rule, nameOf) {
  if (!rule) return norm;
  return norm.filter((v) => {
    const name = nameOf(v);
    if (!name || name === v.id) return true;
    return penPasses(name, rule);
  });
}
