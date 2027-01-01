// Maker page cards: "In stock now" as compact pen cards, a sold-out history back to the start of
// tracking (one card per pen/variant), and a stable link (#pen-<id>) plus a share/copy button for every pen.
// Card markup mirrors the shared pen card (pen-card.js) so the look matches Stock Watch.
import { eventProductId } from "./maker-history-archive.mjs";

// Line grouping, only for makers whose pen names say the line clearly.
const LINE_RULES = {
  billetspin: [
    ["Fusion", /fusion/i],
    ["Soul Pen", /soul/i],
    ["CamPen", /campen/i],
  ],
};
// Line prefixes that a line heading already says (dropped from in-stock card names inside that group).
const LINE_PREFIX = {
  billetspin: { Fusion: [/^billetspin\s+fusion\s*[\-\u2013:]\s*/i] },
};
// When a maker's extra lines started being tracked later than its own tracking start.
const LINE_TRACKING_NOTES = {
  billetspin: "Soul Pen and CamPen have been tracked since Dec 24, 2026.",
};
// Pens whose shop record and events have no product link (removed from the shop's saved list).
// Verified against the shop's own product page.
const KNOWN_MISSING_URLS = {
  "monkey-edge|58780": "https://monkeyedge.com/tuff-writer-precision-press-series-scrib-doon/",
};
// Sold-out events recorded without a price, where the shop still lists the pen's price.
// Keyed by watch id and product id; used only when neither the events nor the saved record has a price.
const KNOWN_LAST_PRICES = {
  "eknives|38196": { amount: 185, currency: "USD" },
  "eknives|37318": { amount: 1560, currency: "USD" },
  "eknives|38426": { amount: 1785, currency: "USD" },
  "eknives|38434": { amount: 1435, currency: "USD" },
  "eknives|38445": { amount: 1760, currency: "USD" },
  "eknives|38453": { amount: 1760, currency: "USD" },
  "eknives|38455": { amount: 1135, currency: "USD" },
  "eknives|39045": { amount: 180, currency: "USD" },
  "eknives|40046": { amount: 895, currency: "USD" },
  "eknives|40049": { amount: 895, currency: "USD" },
};
const GROUP_PREVIEW = 4;
const FLAT_PREVIEW = 6;
const RETAILER_PREVIEW = 4;
const HISTORY_PREVIEW = 8;

const esc = (s) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function urlSlug(url, name) {
  let path = "";
  try { const u = new URL(url); path = u.pathname + (u.search || ""); } catch { path = String(url || ""); }
  let id = path.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!id) id = String(name || "pen").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return id;
}
export const penId = urlSlug;

const NY = "America/New_York";
export function nyDate(iso, withYear = false) {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return d.toLocaleDateString("en-US", { timeZone: NY, month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}) });
}
function nyTime(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return d.toLocaleTimeString("en-US", { timeZone: NY, hour: "numeric", minute: "2-digit" });
}
function duration(ms) {
  if (ms < 60000) return "<1m";
  if (ms < 3600000) return Math.floor(ms / 60000) + "m";
  if (ms < 86400000) {
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    if (m === 0 || h >= 10) return h + "h";
    return h + "h " + m + "m";
  }
  return Math.floor(ms / 86400000) + "d";
}
function money(amount, currency) {
  if (amount == null || amount === "") return "";
  const n = Number(amount);
  if (!isFinite(n)) return "";
  const cur = currency || "USD";
  if (cur !== "USD") {
    try { return new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: n % 1 ? 2 : 0 }).format(n); } catch { return n + " " + cur; }
  }
  return "$" + n.toFixed(2).replace(/\.00$/, "");
}

// ---- display names -------------------------------------------------------
const escRe = (s) => String(s).replace(/[.*+?^\${}()|[\]\\]/g, "\\$&");
function makerPrefixRe(name) {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const pat = words.map(escRe).join("[\\s\\-]+");
  return new RegExp("^" + pat + "(?:\\s+pens?\\b)?\\s*[:\\-\\u2013]\\s*|^" + pat + "\\s+(?=\\S)", "i");
}
const GENERIC_REST = /^(pen|pens|pencil|pencils|the|original|new|limited|edition|set|kit)s?\.?$/i;
// Drop a leading maker name (display only) when what remains is still a clear pen name.
export function dropMakerPrefix(full, makerName) {
  const s = String(full || "");
  const re = makerPrefixRe(makerName);
  if (!re || !re.test(s)) return s;
  const rest = s.replace(re, "").replace(/^[\s:\-\u2013]+/, "").trim();
  if (/^pens?\b/i.test(rest) && !/^pens?\s*[:\-\u2013]/i.test(rest)) return s;
  // A collaboration name keeps both makers: "Tactile Turn x Carryology ..." stays whole.
  if (/^(x|×)\s/i.test(rest)) return s;
  if (rest.length < 4 || GENERIC_REST.test(rest) || !/[a-z]/i.test(rest)) return s;
  return rest;
}
function dropLinePrefix(full, slug, line) {
  const rules = (LINE_PREFIX[slug] || {})[line] || [];
  for (const re of rules) {
    if (!re.test(full)) continue;
    const rest = full.replace(re, "").trim();
    if (rest.length >= 4 && /[a-z]/i.test(rest)) return rest;
  }
  return null;
}

const LINK_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 1 0-5.66-5.66l-1 1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 1 0 5.66 5.66l1-1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

// Some shop feeds put the literal word "undefined" in front of a title; don't show it.
// Display only: card keys and link aliases keep using the stored name.
export function cleanPenTitle(t) {
  const s = String(t == null ? "" : t);
  return s.replace(/^undefined\s+-\s+/i, "") || s;
}

function shareButton(key, fullName) {
  return '<button type="button" class="mp-share" data-key="' + esc(key) + '" data-title="' + esc(fullName) + '" aria-label="Share link to ' + esc(fullName) + '" title="Share link">' + LINK_ICON + "</button>";
}

function cardHtml(c) {
  const price = c.priceHtml
    ? '<span class="pen-card-price">' + c.priceHtml + "</span>"
    : '<span class="pen-card-price pen-card-noprice" aria-label="No price">\u2014</span>';
  const meta = (c.metaParts || []).filter(Boolean);
  const titleAttr = c.display !== c.full ? ' title="' + esc(cleanPenTitle(c.full)) + '"' : "";
  return '<li class="pen-card pen-card--' + c.state + ' mp-card" data-key="' + esc(c.key) + '">' +
    '<div class="pen-card-main"><a class="pen-card-name" href="' + esc(c.url || "#") + '" rel="noopener"' + titleAttr + ">" + esc(cleanPenTitle(c.display)) + "</a>" +
    (meta.length ? '<div class="pen-card-meta">' + meta.join(" \u00b7 ") + "</div>" : "") +
    (c.extraHtml || "") +
    "</div>" +
    '<div class="pen-card-side">' + (c.pillHtml || "") + price + '<div class="pen-card-actions">' + shareButton(c.key, cleanPenTitle(c.full)) + '</div>' + "</div>" +
    "</li>";
}

function groupByProduct(items) {
  const seen = new Map();
  for (const item of items) {
    const product = item.product || item.name;
    const url = item.product_url || item.url;
    const price = item.price && item.price.amount != null ? Number(item.price.amount) : null;
    const qty = typeof item.qty === "number" && item.qty > 0 ? item.qty : null;
    if (!seen.has(product)) seen.set(product, { product, url, names: new Set(), count: 0, min: null, max: null, currency: null, qty: 0, allHaveQty: true, preorder: false });
    const g = seen.get(product);
    g.count++;
    if (item.name) g.names.add(item.name);
    if (!g.url && url) g.url = url;
    if (!g.currency && item.price && item.price.currency) g.currency = item.price.currency;
    if (price != null) { if (g.min === null || price < g.min) g.min = price; if (g.max === null || price > g.max) g.max = price; }
    if (qty != null) g.qty += qty; else g.allHaveQty = false;
    if (item.preorder === true || /\bpre[\s-]?orders?\b/i.test(String(item.name || ""))) g.preorder = true;
  }
  const out = [...seen.values()];
  for (const g of out) { if (!g.allHaveQty) g.qty = null; delete g.allHaveQty; }
  return out;
}

function priceText(g) {
  if (g.min === null) return "";
  const pre = g.count > 1 && g.min !== g.max ? "from " : "";
  if (g.min === g.max) return money(g.min, g.currency);
  return pre + money(g.min, g.currency) + "\u2013" + money(g.max, g.currency);
}

// Peak count recorded during the in-stock run that ended at soldAt. Only used when the run's start is known
// (in_stock_since), so a count from an earlier run is never borrowed. Returns null when unknown.
function piecesForRun(points, sinceIso, soldIso) {
  if (!Array.isArray(points) || !points.length || !sinceIso) return null;
  const a = Date.parse(sinceIso) / 60000, b = Date.parse(soldIso) / 60000;
  let peak = null;
  for (const p of points) {
    if (!Array.isArray(p) || typeof p[1] !== "number" || p[1] <= 0) continue;
    if (p[0] >= a - 1 && p[0] <= b) peak = peak == null ? p[1] : Math.max(peak, p[1]);
  }
  return peak;
}

// ---- link registry ---------------------------------------------------------
function createRegistry() {
  return { cards: [], alias: new Map() };
}
function addCard(reg, card) {
  reg.cards.push(card);
  return card;
}
function addAlias(reg, alias, key, priority) {
  if (!alias) return;
  const cur = reg.alias.get(alias);
  if (!cur || priority < cur.priority) reg.alias.set(alias, { key, priority });
}

// ---- history ---------------------------------------------------------------
export function buildHistory({ slug, ownWatchIds, retailerWatchIds, events, stateWatches, watchLabels }) {
  const own = new Set(ownWatchIds);
  const ret = new Set(retailerWatchIds || []);
  const byId = new Map();
  for (const e of events || []) {
    if (!e) continue;
    if (own.has(e.watch_id)) {
      if (e.maker_slug && e.maker_slug !== slug) continue;
    } else if (ret.has(e.watch_id)) {
      if (e.maker !== slug) continue;
    } else continue;
    byId.set(e.id || [e.type, e.product_url, e.detected_at].join("|"), e);
  }
  const evs = [...byId.values()].sort((a, b) => String(a.detected_at).localeCompare(String(b.detected_at)) || String(a.id).localeCompare(String(b.id)));
  const ident = (e) => e.watch_id + "|" + (eventProductId(e) || e.product_url || e.product_name);
  const groups = new Map();
  for (const e of evs) {
    const k = ident(e);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }
  const out = [];
  for (const [, list] of groups) {
    const solds = list.filter((e) => e.type === "sold_out");
    if (!solds.length) continue;
    const latest = solds[solds.length - 1];
    const pid = eventProductId(latest);
    const st = stateWatches && stateWatches[latest.watch_id];
    const sp = pid && st && st.products ? st.products[pid] : null;
    const backInStock = !!(sp && sp.available === true);
    const name = latest.product_name || latest.product || "";
    // Some older retailer events were recorded without a product link. Recover it from the
    // shop's saved product record, or from another event for the same pen that has one.
    let url = latest.product_url || "";
    if (!url && sp) url = sp.product_url || sp.url || "";
    if (!url) { const withUrl = list.find((e) => e.product_url); if (withUrl) url = withUrl.product_url; }
    if (!url && pid) url = KNOWN_MISSING_URLS[latest.watch_id + "|" + pid] || "";
    out.push({
      key: "v-" + (pid || urlSlug(url, name)),
      pid, watchId: latest.watch_id, retailer: ret.has(latest.watch_id),
      retailerLabel: ret.has(latest.watch_id) ? ((watchLabels && watchLabels.get(latest.watch_id)) || "") : "",
      url, name, product: latest.product || "", statePrice: sp && sp.price && sp.price.amount != null ? sp.price : null,
      latest, solds, events: list, backInStock,
    });
  }
  out.sort((a, b) => String(b.latest.detected_at).localeCompare(String(a.latest.detected_at)) || a.name.localeCompare(b.name));
  return out;
}

// ---- rendering -------------------------------------------------------------
export function renderCardsSection(opts) {
  const {
    slug, makerName, snapshots = [], retailerGroups = [], retailerSummaryHtml = "", drLink = "",
    history = [], qtyHistory = {}, trackingStart = null, trackingNote = "", ownShopWatched = true,
    retailerModelItems = null, stripBrand = null, stateWatches = {}, ownWatchIds = [],
  } = opts;
  const reg = createRegistry();
  const sections = [];
  if (retailerSummaryHtml) sections.push(retailerSummaryHtml);

  const variantIds = new Map();
  for (const wid of ownWatchIds) {
    const w = stateWatches[wid];
    if (!w || !w.products) continue;
    for (const [pid, p] of Object.entries(w.products)) {
      const u = p.product_url || p.url || "";
      variantIds.set(wid + "|" + u + "|" + (p.name || ""), pid);
    }
  }

  const blocks = [];
  let total = 0;
  for (const snap of snapshots) {
    const groups = groupByProduct(snap.items || []);
    const isPre = snap.stock_label === "preorder";
    if (!isPre) total += groups.length;
    blocks.push({ snap, groups, isPre });
  }
  const multiShop = snapshots.filter((s) => s.stock_label !== "preorder").length > 1;
  const rules = LINE_RULES[slug];

  const inStockCard = (g, snap, isPre, line) => {
    const full = String(g.product || "");
    const key = "p-" + urlSlug(g.url, full);
    let display = full;
    const lp = line ? dropLinePrefix(full, slug, line) : null;
    if (lp != null) display = lp;
    else display = dropMakerPrefix(full, makerName);
    const meta = [];
    if (g.count > 1) meta.push('<span class="sw-opts">' + g.count + " options</span>");
    if (!snap.hide_qty && typeof g.qty === "number" && g.qty > 0) {
      meta.push('<span class="' + (g.qty <= 2 ? "sw-qty sw-qty--low" : "sw-qty") + '">' + g.qty + " left</span>");
    }
    if (multiShop && snap.label && snap.label !== makerName) meta.push(esc(snap.label));
    const pre = isPre || g.preorder;
    const c = addCard(reg, { state: "in", key, full, url: g.url, inStock: true });
    for (const nm of g.names) {
      const pid = variantIds.get(snap.watch_id + "|" + g.url + "|" + nm);
      if (pid) addAlias(reg, "v-" + pid, c.key, 0);
    }
    addAlias(reg, urlSlug(g.url, full), c.key, 0);
    return cardHtml({
      state: "in", key, display, full, url: g.url,
      priceHtml: esc(priceText(g)),
      pillHtml: pre ? '<span class="sw-tag sw-tag-back">Preorder</span>' : "",
      metaParts: meta,
    });
  };

  const listWithMore = (cards, preview, moreWord, outStyle) => {
    const shown = cards.slice(0, preview);
    const rest = cards.slice(preview);
    let html = '      <ul class="pen-cards mp-cards">\n' + shown.join("\n") + "\n      </ul>";
    if (rest.length) {
      html += '\n      <details class="mp-more' + (outStyle ? " mp-more--out" : "") + '"><summary><span class="mp-more-show">Show ' + rest.length + " " + moreWord + '</span><span class="mp-more-hide">Show fewer</span></summary>' +
        '<ul class="pen-cards mp-cards">\n' + rest.join("\n") + "\n      </ul></details>";
    }
    return html;
  };

  const hasOwn = snapshots.length > 0;
  if (hasOwn || ownShopWatched) {
    if (hasOwn) {
      const anyInStock = blocks.some((b) => !b.isPre && b.groups.length);
      const preBlocks = blocks.filter((b) => b.isPre && b.groups.length);
      if (anyInStock || !preBlocks.length) sections.push('      <p class="maker-stock-label mp-label">In stock now (' + total + ")</p>");
      if (!anyInStock && !preBlocks.length) sections.push('      <p class="maker-empty">Nothing in stock right now.</p>');
      for (const b of blocks) {
        if (!b.groups.length) continue;
        if (b.isPre) sections.push('      <p class="maker-stock-label mp-label">On preorder (' + b.groups.length + ")</p>");
        if (rules && !b.isPre) {
          const buckets = rules.map(([label]) => [label, []]);
          const other = [];
          for (const g of b.groups) {
            const r = rules.find(([, re]) => re.test(g.product));
            if (r) buckets.find(([l]) => l === r[0])[1].push(g); else other.push(g);
          }
          if (other.length) buckets.push(["Other", other]);
          for (const [label, list] of buckets) {
            if (!list.length) continue;
            const head = '<li class="mp-group-h">' + esc(label) + ' <span class="mp-group-n">' + list.length + "</span></li>";
            const cards = list.map((g) => inStockCard(g, b.snap, b.isPre, label));
            const shown = cards.slice(0, GROUP_PREVIEW);
            const rest = cards.slice(GROUP_PREVIEW);
            let html = '      <ul class="pen-cards mp-cards">' + head + "\n" + shown.join("\n") + "\n      </ul>";
            if (rest.length) {
              html += '\n      <details class="mp-more"><summary><span class="mp-more-show">Show ' + rest.length + " more " + esc(label) + '</span><span class="mp-more-hide">Show fewer</span></summary>' +
                '<ul class="pen-cards mp-cards">\n' + rest.join("\n") + "\n      </ul></details>";
            }
            sections.push(html);
          }
        } else {
          sections.push(listWithMore(b.groups.map((g) => inStockCard(g, b.snap, b.isPre, null)), FLAT_PREVIEW, "more", false));
        }
      }
    } else {
      sections.push('      <p class="maker-empty">Watching this shop\'s stock. No stock data yet.</p>');
    }
  } else if (retailerGroups.length) {
    sections.push('      <p class="maker-empty">' + esc(/s$/i.test(makerName) ? makerName + "'" : makerName + "'s") + " own shop isn't watched; showing retailer stock only.</p>");
  }

  if (retailerGroups.length) {
    const totalRetailerItems = retailerGroups.reduce((sum, g) => sum + g.items.length, 0);
    sections.push('      <details class="maker-stock-details maker-retailer-stock mp-retailers"' + (hasOwn ? "" : " open") + ">\n        <summary>In stock now at retailers (" + totalRetailerItems + ")</summary>");
    for (const g of retailerGroups) {
      const items = retailerModelItems ? retailerModelItems([...g.items].sort((a, b) => (a.name || "").localeCompare(b.name || "")), slug) : g.items;
      let minPrice = null, maxPrice = null;
      for (const item of g.items) {
        const amt = item.price && item.price.amount != null ? Number(item.price.amount) : null;
        if (amt != null) { if (minPrice === null || amt < minPrice) minPrice = amt; if (maxPrice === null || amt > maxPrice) maxPrice = amt; }
      }
      const cur = (g.items.find((item) => item.price && item.price.currency) || {}).price?.currency;
      const range = minPrice == null ? "" : (minPrice === maxPrice ? money(minPrice, cur) : money(minPrice, cur) + "\u2013" + money(maxPrice, cur));
      sections.push('        <p class="maker-retailer-name mp-retailer-name"><a href="/retailers/' + esc(g.watch_id) + '/">' + esc(g.label) + "</a> \u00b7 " + g.items.length + (range ? " \u00b7 " + esc(range) : "") + "</p>");
      const cards = items.map((item) => {
        const full = String((item.grouped ? item.name : (stripBrand ? stripBrand(item.name || "") : item.name)) || "");
        const url = item.url || item.product_url || "#";
        const key = "p-" + urlSlug(url, full);
        addCard(reg, { state: "in", key, full, url, inStock: true });
        addAlias(reg, urlSlug(url, full), key, 0);
        const display = item.grouped ? full : dropMakerPrefix(full, makerName);
        const price = item.price && item.price.amount != null ? Number(item.price.amount) : null;
        const meta = [];
        if (item.listings > 1) meta.push(item.listings + " listings");
        const priceHtml = price != null ? esc((item.listings > 1 ? "from " : "") + money(price, item.price && item.price.currency)) : "";
        return cardHtml({ state: "in", key, display, full, url, priceHtml, metaParts: meta });
      });
      sections.push(listWithMore(cards, RETAILER_PREVIEW, "more from " + esc(g.label), false));
    }
    sections.push("      </details>");
  }

  const sinceText = trackingStart ? nyDate(trackingStart, true) : "";
  // No recorded sell-outs yet: leave the whole sold-out history section out; it appears after the first one.
  if (history.length) {
  sections.push('      <p class="maker-stock-label mp-label" id="sold-out-history">Sold-out history (' + history.length + (history.length === 1 ? " pen" : " pens") + ")</p>");
  const noteBits = [];
  if (sinceText) noteBits.push("Sold-outs seen since tracking began on " + sinceText + ".");
  if (trackingNote) noteBits.push(trackingNote);
  if (LINE_TRACKING_NOTES[slug]) noteBits.push(LINE_TRACKING_NOTES[slug]);
  if (noteBits.length) sections.push('      <p class="mp-note">' + esc(noteBits.join(" ")) + "</p>");
  {
    const cardsHtml = history.map((h) => {
      const e = h.latest;
      const full = h.name;
      const display = dropMakerPrefix(full, makerName);
      const key = h.key;
      addCard(reg, { state: h.backInStock ? "in" : "out", key, full, url: h.url, inStock: h.backInStock });
      if (h.pid) addAlias(reg, "v-" + h.pid, key, h.backInStock ? 0 : 1);
      if (h.url) addAlias(reg, urlSlug(h.url, full), key, h.backInStock ? 0 : 2);
      const meta = [];
      meta.push('<time datetime="' + esc(e.detected_at) + '">' + esc(nyDate(e.detected_at) + ", " + nyTime(e.detected_at)) + "</time>");
      if (typeof e.sold_out_in_ms === "number" && isFinite(e.sold_out_in_ms) && e.sold_out_in_ms >= 0) {
        meta.push('<span class="pen-card-dur">Sold out in ' + duration(e.sold_out_in_ms) + "</span>");
      }
      const wh = qtyHistory && qtyHistory[e.watch_id];
      let pts = null;
      if (wh) {
        if (wh[h.name]) pts = wh[h.name];
        else if (h.product && h.product === h.name && wh[h.product]) pts = wh[h.product];
      }
      const pieces = piecesForRun(pts, e.in_stock_since, e.detected_at);
      if (pieces != null) meta.push('<span class="sw-qty">0 of ' + pieces + " left</span>");
      if (h.retailer && h.retailerLabel) meta.push("at " + esc(h.retailerLabel));
      if (h.backInStock) meta.push('<span class="mp-back">Back in stock</span>');
      // Sold-out cards keep the last known price: this event, an earlier event for the same pen,
      // the shop's saved record, then a verified price for pens recorded without one.
      let priceObj = e.price && e.price.amount != null ? e.price : null;
      if (!priceObj) {
        const pe = h.events.slice().reverse().find((x) => x.price && x.price.amount != null);
        if (pe) priceObj = pe.price;
      }
      if (!priceObj && h.statePrice) priceObj = h.statePrice;
      if (!priceObj && h.pid) priceObj = KNOWN_LAST_PRICES[h.watchId + "|" + h.pid] || null;
      const price = priceObj ? esc(money(priceObj.amount, priceObj.currency)) : "";
      let extraHtml = "";
      const earlier = h.events.filter((x) => x !== e && String(x.detected_at) < String(e.detected_at));
      if (earlier.length) {
        const lines = earlier.slice().reverse().map((x) => {
          const verb = x.type === "sold_out" ? "Sold out" : x.type === "restock" ? "Back in stock" : "New";
          return "<li>" + verb + " <time datetime=\"" + esc(x.detected_at) + "\">" + esc(nyDate(x.detected_at) + ", " + nyTime(x.detected_at)) + "</time>" +
            (x.type === "sold_out" && typeof x.sold_out_in_ms === "number" && x.sold_out_in_ms >= 0 ? " \u00b7 sold out in " + duration(x.sold_out_in_ms) : "") + "</li>";
        });
        extraHtml = '<details class="mp-earlier"><summary>Earlier: ' + earlier.length + (earlier.length === 1 ? " change" : " changes") + '</summary><ul>' + lines.join("") + "</ul></details>";
      }
      return cardHtml({ state: h.backInStock ? "in" : "out", key, display, full, url: h.url, priceHtml: price, metaParts: meta, extraHtml });
    });
    sections.push(listWithMore(cardsHtml, HISTORY_PREVIEW, "earlier", true).replace('<ul class="pen-cards mp-cards">', '<ul class="pen-cards mp-cards mp-history">'));
  }
  }

  if (drLink) sections.push(drLink);

  const map = {};
  for (const c of reg.cards) map[c.key] = c.key;
  // Old shared links used ids made from the broken "undefined - ..." titles. Point them at the
  // card that shows that pen now, by its variant id (v-<id>), or at the card with the cleaned title.
  for (const wid of ownWatchIds) {
    const w = stateWatches[wid];
    if (!w || !w.products) continue;
    for (const [pid, p] of Object.entries(w.products)) {
      const nm = String(p.name || "");
      let broken = null;
      if (/^undefined\s+-\s+/i.test(nm)) broken = nm;
      else {
        const m = nm.match(/^Titanium bolt pens\s+-\s+(.+)$/i);
        if (m) broken = "undefined - " + m[1];
      }
      if (!broken) continue;
      const va = reg.alias.get("v-" + pid);
      const target = map["v-" + pid] || (va && va.key) || null;
      if (!target) continue;
      for (const a of ["p-" + urlSlug("", broken), urlSlug("", broken)]) if (!(a in map)) map[a] = target;
    }
  }
  for (const [a, v] of reg.alias) if (!(a in map)) map[a] = v.key;
  const json = JSON.stringify(map).replace(/</g, "\\u003c");

  return '<section class="maker-section maker-restocks mp-cards-page" aria-labelledby="restocks-h" data-maker-cards="' + esc(slug) + '">\n' +
    '      <h2 class="maker-kicker" id="restocks-h">Stock Watch</h2>\n' +
    '      <div class="mp-linkmsg" id="mp-linkmsg" role="status" hidden></div>\n' +
    sections.join("\n") + "\n" +
    '      <script type="application/json" id="mp-linkmap">' + json + "<\/script>\n    </section>";
}
