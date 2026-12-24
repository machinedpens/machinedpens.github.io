// Maker page cards mock-up (one-maker switch: only slugs in CARD_PAGE_MAKERS get the new layout).
// Renders "In stock now" as compact pen cards grouped by line, a sold-out history back to the start of
// tracking, and a stable link (#pen-<id>) plus a share/copy button for every pen.
// Card markup mirrors the shared pen card (pen-card.js) so the look matches Stock Watch.

export const CARD_PAGE_MAKERS = new Set(["billetspin"]);

// Line grouping for makers whose pen names say the line. Others fall back to "first few + Show N more".
const LINE_RULES = {
  billetspin: [
    ["Fusion", /fusion/i],
    ["Soul Pen", /soul/i],
    ["CamPen", /campen/i],
  ],
};
// When a maker's extra lines started being tracked later than tracking_since.
const LINE_TRACKING_NOTES = {
  billetspin: "Soul Pen and CamPen have been tracked since Dec 24, 2026.",
};
const GROUP_PREVIEW = 4;
const FLAT_PREVIEW = 6;
const HISTORY_PREVIEW = 8;

const esc = (s) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function penId(url, name) {
  let path = "";
  try { path = new URL(url).pathname; } catch { path = String(url || ""); }
  let id = path.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!id) id = String(name || "pen").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return id;
}

const NY = "America/New_York";
function nyDate(iso, withYear = false) {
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
  if (amount == null) return "";
  const cur = currency || "USD";
  if (cur !== "USD") {
    try { return new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: amount % 1 ? 2 : 0 }).format(amount); } catch { return amount + " " + cur; }
  }
  return "$" + Number(amount).toFixed(2).replace(/\.00$/, "");
}

const LINK_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 1 0-5.66-5.66l-1 1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 1 0 5.66 5.66l1-1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

function shareButton(id, name) {
  return '<button type="button" class="mp-share" data-pen="' + esc(id) + '" aria-label="Share link to ' + esc(name) + '" title="Share link">' + LINK_ICON + "</button>";
}

function card({ state, id, name, url, priceHtml, pillHtml, metaParts, withId }) {
  const price = priceHtml
    ? '<span class="pen-card-price">' + priceHtml + "</span>"
    : '<span class="pen-card-price pen-card-noprice" aria-label="No price">\u2014</span>';
  const meta = metaParts.filter(Boolean);
  return '<li class="pen-card pen-card--' + state + ' mp-card"' + (withId ? ' id="pen-' + esc(id) + '"' : "") + ' data-pen="' + esc(id) + '">' +
    '<div class="pen-card-main"><a class="pen-card-name" href="' + esc(url) + '" rel="noopener">' + esc(name) + "</a>" +
    (meta.length ? '<div class="pen-card-meta">' + meta.join(" \u00b7 ") + "</div>" : "") +
    "</div>" +
    '<div class="pen-card-side">' + (pillHtml || "") + price + shareButton(id, name) + "</div>" +
    "</li>";
}

function groupByProduct(items) {
  const seen = new Map();
  for (const item of items) {
    const product = item.product || item.name;
    const url = item.product_url || item.url;
    const price = item.price && item.price.amount != null ? Number(item.price.amount) : null;
    const qty = typeof item.qty === "number" && item.qty > 0 ? item.qty : null;
    if (!seen.has(product)) seen.set(product, { product, url, count: 0, min: null, max: null, currency: null, qty: 0, allHaveQty: true, preorder: false });
    const g = seen.get(product);
    g.count++;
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
  if (g.min === g.max) return money(g.min, g.currency);
  return money(g.min, g.currency) + "\u2013" + money(g.max, g.currency);
}

function inStockCard(g, hideQty, preorderBlock, ids) {
  const id = penId(g.url, g.product);
  const withId = !ids.has(id);
  ids.add(id);
  const meta = [];
  if (g.count > 1) meta.push('<span class="sw-opts">' + g.count + " options</span>");
  if (!hideQty && typeof g.qty === "number" && g.qty > 0) {
    meta.push('<span class="' + (g.qty <= 2 ? "sw-qty sw-qty--low" : "sw-qty") + '">' + g.qty + " left</span>");
  }
  const isPre = preorderBlock || g.preorder;
  return card({
    state: "in", id, name: g.product, url: g.url,
    priceHtml: esc(priceText(g)),
    pillHtml: isPre ? '<span class="sw-tag sw-tag-back">Preorder</span>' : "",
    metaParts: meta, withId,
  });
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

export function buildHistory(slug, watchIds, restocks, archiveEvents, stateWatches) {
  const ids = new Set(watchIds);
  const byId = new Map();
  for (const e of [...(archiveEvents || []), ...(restocks || [])]) {
    if (!e || !ids.has(e.watch_id)) continue;
    if (e.maker_slug && e.maker_slug !== slug) continue;
    byId.set(e.id || [e.type, e.product_url, e.detected_at].join("|"), e);
  }
  const evs = [...byId.values()].sort((a, b) => String(a.detected_at).localeCompare(String(b.detected_at)));
  // Current availability by product URL, from the saved per-shop state.
  const avail = new Map();
  for (const wid of watchIds) {
    const w = stateWatches && stateWatches[wid];
    if (!w || !w.products) continue;
    for (const p of Object.values(w.products)) {
      const u = p.product_url || p.url;
      if (u) avail.set(u, p.available === true);
    }
  }
  const sold = evs.filter((e) => e.type === "sold_out");
  return sold.map((e) => {
    const url = e.product_url;
    const later = evs.find((x) => x.product_url === url && x.detected_at > e.detected_at && (x.type === "restock" || x.type === "new"));
    const backInStock = !!later && avail.get(url) === true;
    return { e, url, name: e.product || e.product_name || "", backInStock, backAt: later ? later.detected_at : null };
  }).reverse();
}

export function renderCardsSection(opts) {
  const { slug, makerName, snapshots, retailerSummaryHtml, retailerDetailsHtml, drLink, history, qtyHistory, trackingSince, ids = new Set() } = opts;
  const sections = [];
  if (retailerSummaryHtml) sections.push(retailerSummaryHtml);

  // In stock now (and preorder blocks), as cards.
  let total = 0;
  const blocks = [];
  for (const snap of snapshots) {
    const groups = groupByProduct(snap.items || []);
    const isPre = snap.stock_label === "preorder";
    if (!isPre) total += groups.length;
    blocks.push({ snap, groups, isPre });
  }
  const inStockCards = [];
  const rules = LINE_RULES[slug];
  sections.push('      <p class="maker-stock-label mp-label">In stock now (' + total + ")</p>");
  if (!blocks.some((b) => b.groups.length)) {
    sections.push('      <p class="maker-empty">Nothing in stock right now.</p>');
  }
  for (const b of blocks) {
    if (!b.groups.length) continue;
    if (b.isPre) sections.push('      <p class="maker-stock-label mp-label">On preorder (' + b.groups.length + ")</p>");
    const mk = (g) => inStockCard(g, b.snap.hide_qty === true, b.isPre, ids);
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
        const shown = list.slice(0, GROUP_PREVIEW).map(mk);
        const rest = list.slice(GROUP_PREVIEW).map(mk);
        let html = '      <ul class="pen-cards mp-cards">' + head + "\n" + shown.join("\n") + "</ul>";
        if (rest.length) {
          html += '\n      <details class="mp-more"><summary><span class="mp-more-show">Show ' + rest.length + " more " + esc(label) + '</span><span class="mp-more-hide">Show fewer</span></summary>' +
            '<ul class="pen-cards mp-cards">\n' + rest.join("\n") + "\n</ul></details>";
        }
        sections.push(html);
      }
    } else {
      const shown = b.groups.slice(0, FLAT_PREVIEW).map(mk);
      const rest = b.groups.slice(FLAT_PREVIEW).map(mk);
      let html = '      <ul class="pen-cards mp-cards">\n' + shown.join("\n") + "\n</ul>";
      if (rest.length) {
        html += '\n      <details class="mp-more"><summary><span class="mp-more-show">Show ' + rest.length + ' more</span><span class="mp-more-hide">Show fewer</span></summary>' +
          '<ul class="pen-cards mp-cards">\n' + rest.join("\n") + "\n</ul></details>";
      }
      sections.push(html);
    }
  }

  if (retailerDetailsHtml) sections.push(retailerDetailsHtml);

  // Sold-out history.
  const sinceText = trackingSince ? nyDate(trackingSince, true) : "";
  sections.push('      <p class="maker-stock-label mp-label" id="sold-out-history">Sold-out history (' + history.length + ")</p>");
  const noteBits = [];
  if (sinceText) noteBits.push("Sold-outs seen since tracking began on " + sinceText + ".");
  if (LINE_TRACKING_NOTES[slug]) noteBits.push(LINE_TRACKING_NOTES[slug]);
  if (noteBits.length) sections.push('      <p class="mp-note">' + esc(noteBits.join(" ")) + "</p>");
  if (!history.length) {
    sections.push('      <p class="maker-empty">No sold-outs recorded yet.</p>');
  } else {
    const cardsHtml = history.map((h) => {
      const e = h.e;
      const id = penId(h.url, h.name);
      const withId = !ids.has(id);
      ids.add(id);
      const meta = [];
      meta.push('<time datetime="' + esc(e.detected_at) + '">' + esc(nyDate(e.detected_at) + ", " + nyTime(e.detected_at)) + "</time>");
      if (typeof e.sold_out_in_ms === "number" && isFinite(e.sold_out_in_ms) && e.sold_out_in_ms >= 0) {
        meta.push('<span class="pen-card-dur">Sold out in ' + duration(e.sold_out_in_ms) + "</span>");
      }
      const pts = qtyHistory && qtyHistory[e.watch_id] ? qtyHistory[e.watch_id][h.name] : null;
      const pieces = piecesForRun(pts, e.in_stock_since, e.detected_at);
      if (pieces != null) meta.push('<span class="sw-qty">0 of ' + pieces + " left</span>");
      if (h.backInStock) meta.push('<span class="mp-back">Back in stock</span>');
      else if (h.backAt) meta.push('<span class="mp-back mp-back--past">Came back ' + esc(nyDate(h.backAt)) + ", sold out again</span>");
      const price = e.price && e.price.amount != null ? esc(money(Number(e.price.amount), e.price.currency)) : "";
      return card({ state: "out", id, name: h.name, url: h.url, priceHtml: price, pillHtml: "", metaParts: meta, withId });
    });
    const shown = cardsHtml.slice(0, HISTORY_PREVIEW);
    const rest = cardsHtml.slice(HISTORY_PREVIEW);
    let html = '      <ul class="pen-cards mp-cards mp-history">\n' + shown.join("\n") + "\n</ul>";
    if (rest.length) {
      html += '\n      <details class="mp-more mp-more--out"><summary><span class="mp-more-show">Show ' + rest.length + ' earlier</span><span class="mp-more-hide">Show fewer</span></summary>' +
        '<ul class="pen-cards mp-cards">\n' + rest.join("\n") + "\n</ul></details>";
    }
    sections.push(html);
  }

  if (drLink) sections.push(drLink);

  return '<section class="maker-section maker-restocks mp-cards-page" aria-labelledby="restocks-h" data-maker-cards="' + esc(slug) + '">\n' +
    '      <h2 class="maker-kicker" id="restocks-h">Stock Watch</h2>\n' +
    '      <div class="mp-linkmsg" id="mp-linkmsg" role="status" hidden></div>\n' +
    sections.join("\n") + "\n    </section>";
}
