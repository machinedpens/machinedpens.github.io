#!/usr/bin/env node
/* Generate static per-maker pages and the sitemap for the Maker Map.
 *
 *   node tools/build-maker-pages.mjs
 *
 * Reads makers.json and data/drops.json (a missing drops file means zero drops
 * and the pages are still written), then writes makers/<slug>/index.html for
 * every maker and sitemap.xml at the repo root. Generated pages for slugs that
 * are no longer in makers.json are deleted. No dependencies: Node 18+.
 *
 * See specs/upcoming-drops.md (Phase 2).
 */
import { readFile, writeFile, mkdir, readdir, rm } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadAliases, validateAliasSlugs } from "./brand-match.mjs";
const { gateRestocks } = await import("./map-only.mjs");
import { historyLine } from "./cart-qty.mjs";
import { buildHistory, renderCardsSection } from "./maker-page-cards.mjs";
import { updateArchive } from "./maker-history-archive.mjs";
import { createRequire as createRequireForCards } from "node:module";

// Quantity history (data/qty-history.json), loaded in main(). Shape: watchId -> productKey -> [[unixMinutes, qty, src], ...]
let QTY_HISTORY = {};
// Maker page cards mock-up: archived events and saved per-shop state, loaded in main().
let HISTORY_ARCHIVE = [];
let STATE_WATCHES = {};
let TRACKING_SINCE = null;
let allRestocksForCards = [];
let restocksData0 = { watch: [] };

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DOMAIN = "https://machinedpenshq.com";
const VERSION = "20270101logo";
const STILL_IMAGE = `${DOMAIN}/maker-map-still.png`;
const STOCK_ASSET_V = "20270101logo";

// --- display helpers (mirror map.js wording) --------------------------------
const COUNTRY_NAMES = {
  US: "United States", CA: "Canada", EU: "Europe", UK: "United Kingdom",
  GB: "United Kingdom", JP: "Japan", ZA: "South Africa", AU: "Australia",
  NZ: "New Zealand", PH: "Philippines", TR: "Turkey", AL: "Albania", AD: "Andorra",
  AT: "Austria", BY: "Belarus", BE: "Belgium", BA: "Bosnia and Herzegovina",
  BG: "Bulgaria", HR: "Croatia", CY: "Cyprus", CZ: "Czechia", DK: "Denmark",
  EE: "Estonia", FI: "Finland", FR: "France", DE: "Germany", GR: "Greece",
  HU: "Hungary", IS: "Iceland", IE: "Ireland", IT: "Italy", XK: "Kosovo",
  LV: "Latvia", LI: "Liechtenstein", LT: "Lithuania", LU: "Luxembourg",
  MT: "Malta", MD: "Moldova", MC: "Monaco", ME: "Montenegro", NL: "Netherlands",
  MK: "North Macedonia", NO: "Norway", PL: "Poland", PT: "Portugal",
  RO: "Romania", RU: "Russia", SM: "San Marino", RS: "Serbia", SK: "Slovakia", SI: "Slovenia",
  ES: "Spain", SE: "Sweden", CH: "Switzerland", UA: "Ukraine", VA: "Vatican City",
  CN: "China",
  unknown: "Location unknown",
};
function possessive(name) {
  return /s$/i.test(name) ? name + "'" : name + "'s";
}

const EUROPE_COUNTRIES = {
  AL:1, AD:1, AT:1, BY:1, BE:1, BA:1, BG:1, HR:1, CY:1, CZ:1, DK:1, EE:1, FI:1, FR:1,
  DE:1, GR:1, IS:1, IE:1, IT:1, XK:1, LV:1, LI:1, LT:1, LU:1, MT:1, MD:1, MC:1,
  ME:1, NL:1, MK:1, NO:1, PL:1, PT:1, RO:1, SM:1, RS:1, SK:1, SI:1, ES:1, SE:1, CH:1,
  UA:1, GB:1, UK:1, VA:1, FO:1, GI:1, GG:1, IM:1, JE:1, AX:1,
};
const REGION_ABBR = {
  AL:"AL",AK:"AK",AZ:"AZ",AR:"AR",CA:"CA",CO:"CO",CT:"CT",DE:"DE",FL:"FL",GA:"GA",
  HI:"HI",ID:"ID",IL:"IL",IN:"IN",IA:"IA",KS:"KS",KY:"KY",LA:"LA",ME:"ME",MD:"MD",
  MA:"MA",MI:"MI",MN:"MN",MS:"MS",MO:"MO",MT:"MT",NE:"NE",NV:"NV",NH:"NH",NJ:"NJ",
  NM:"NM",NY:"NY",NC:"NC",ND:"ND",OH:"OH",OK:"OK",OR:"OR",PA:"PA",RI:"RI",SC:"SC",
  SD:"SD",TN:"TN",TX:"TX",UT:"UT",VT:"VT",VA:"VA",WA:"WA",WV:"WV",WI:"WI",WY:"WY",
  DC:"DC",AB:"AB",BC:"BC",MB:"MB",NB:"NB",NL:"NL",NS:"NS",NT:"NT",NU:"NU",ON:"ON",
  PE:"PE",QC:"QC",SK:"SK",YT:"YT",
};
const MECH_LABELS = {
  "bolt-action": "Bolt action", "side-click": "Side click", "top-click": "Top click",
  "twist": "Twist", "capped": "Capped", "magnetic": "Magnetic", "unique": "Unique",
};
const MATERIAL_LABELS = {
  "heavy-metals": "Heavy metals", "peek": "PEEK", "stainless-steel": "Stainless Steel",
  "carbon-fiber": "Carbon Fiber",
};
const TYPE_LABELS = { "regular": "Regular", "fountain": "Fountain", "multi-pen": "Multi pen", "marker": "Marker" };

const isEuropeMaker = (m) => !!m && !!EUROPE_COUNTRIES[m.country];
const attrLabel = (id) =>
  MATERIAL_LABELS[id] || MECH_LABELS[id] ||
  String(id).split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

function locationLine(m) {
  if (m.city) {
    const place = isEuropeMaker(m) && COUNTRY_NAMES[m.country]
      ? COUNTRY_NAMES[m.country]
      : (REGION_ABBR[m.region] || m.region);
    let line = `${m.city}, ${place}`;
    if (m.city_unconfirmed) line += " (city unconfirmed)";
    return line;
  }
  if (isEuropeMaker(m) && COUNTRY_NAMES[m.country]) return COUNTRY_NAMES[m.country];
  return m.region_name || COUNTRY_NAMES[m.country] || "";
}

const foundedDisplay = (m) => m.shop_founded || (m.est_year ? String(m.est_year) : null);
const priceText = (m) => {
  if (m.priceLow == null || m.priceHigh == null) return null;
  const f = (n) => "$" + Number(n).toLocaleString("en-US");
  return m.priceLow === m.priceHigh ? f(m.priceLow) : f(m.priceLow) + "\u2013" + f(m.priceHigh).replace("$", "");
};

// --- HTML ---------------------------------------------------------------
const esc = (s) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const STATUS_LABELS = { confirmed: "Confirmed", unconfirmed: "Unconfirmed", tentative: "Tentative" };
const TYPE_DISPLAY = { release: "Release", restock: "Restock", preorder: "Pre-order", kickstarter: "Kickstarter" };

// Same zone names and formats as map.js, so the map and the page never disagree.
const ZONE_ABBR = {
  "America/New_York": "ET", "America/Detroit": "ET", "America/Toronto": "ET", "America/Montreal": "ET", "America/Indiana/Indianapolis": "ET",
  "America/Chicago": "CT", "America/Winnipeg": "CT", "America/Mexico_City": "CT",
  "America/Denver": "MT", "America/Edmonton": "MT", "America/Boise": "MT", "America/Phoenix": "MT",
  "America/Los_Angeles": "PT", "America/Vancouver": "PT",
  "America/Anchorage": "AKT", "Pacific/Honolulu": "HT", "America/Halifax": "AT",
};
function zoneAbbr(tz, date) {
  if (tz && ZONE_ABBR[tz]) return ZONE_ABBR[tz];
  try {
    const z = new Intl.DateTimeFormat("en-US", { timeZone: tz || "UTC", timeZoneName: "short" })
      .formatToParts(date).find((x) => x.type === "timeZoneName");
    return z ? z.value : "";
  } catch { return ""; }
}
// "Sun, Dec 6, 11:59 PM CT" in the drop's own zone (UTC when the drop has none).
function fmtDropTime(iso, tz, short = false) {
  const t = Date.parse(iso || "");
  if (Number.isNaN(t)) return "";
  const date = new Date(t);
  try {
    const opts = short
      ? { month: "short", day: "numeric", timeZone: tz || "UTC" }
      : { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz || "UTC" };
    const out = new Intl.DateTimeFormat("en-US", opts).format(date);
    return short ? out : `${out} ${zoneAbbr(tz, date)}`;
  } catch { return ""; }
}
function fmtMoney(p) {
  if (!p || p.amount == null) return "";
  if (!p.currency) return String(p.amount);
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: p.currency, maximumFractionDigits: p.amount % 1 ? 2 : 0 }).format(p.amount);
  } catch { return String(p.amount); }
}
const sourceLabel = (url) => /(^|\.)reddit\.com/i.test(new URL(url, DOMAIN).hostname) ? "Source on Reddit" : "Source";

function dropBucket(d, now) {
  if (d.lifecycle === "cancelled") return "past";
  if (d.lifecycle === "postponed") return "upcoming";
  if (d.lifecycle === "past") return "past";
  // upcoming, but expired by ends_at -> past (time passing)
  if (d.ends_at && Date.parse(d.ends_at) < now) return "past";
  // upcoming, but starts_at in the past -> past (only future starts count)
  if (!d.starts_at || Date.parse(d.starts_at) <= now) return "past";
  return "upcoming";
}
// The build-time state; a tiny script on the page re-checks it against the clock.
function dropState(d, now) {
  if (d.lifecycle === "cancelled") return "Cancelled";
  if (d.lifecycle === "postponed") return "Postponed";
  const s = Date.parse(d.starts_at || ""), e = Date.parse(d.ends_at || "");
  if (!Number.isNaN(e) && e < now) return "Closed";
  if (!Number.isNaN(s) && s <= now) return "Live";
  return "Upcoming";
}
function spanText(ms, prefix) {
  const hour = 3600000, day = 24 * hour;
  if (!(ms > 0)) return prefix ? "" : "Closed";
  let body;
  if (ms < hour) body = `${Math.max(1, Math.ceil(ms / 60000))} min`;
  else if (ms < day) {
    const hrs = Math.floor(ms / hour);
    body = `${hrs} ${hrs === 1 ? "hr" : "hrs"}`;
  } else if (ms <= 2 * day) body = "1 day";
  else body = `${Math.floor(ms / day)} days`;
  return prefix ? prefix + body : body + " left";
}
function timerText(endsAt, now) {
  const ms = Date.parse(endsAt || "") - now;
  if (!endsAt || Number.isNaN(Date.parse(endsAt || ""))) return "Closed";
  return spanText(ms, "");
}
function opensInText(startsAt, now) {
  const ms = Date.parse(startsAt || "") - now;
  if (!startsAt || Number.isNaN(Date.parse(startsAt || ""))) return "";
  return spanText(ms, "Opens in ");
}

function renderDrop(d, now) {
  const state = dropState(d, now);
  const head = [`<span class="drop-state">${esc(state)}</span>`, esc(TYPE_DISPLAY[d.drop_type] || d.drop_type || "Release")];
  if (d.status === "confirmed") head.push("Confirmed");
  else head.push(`<span class="drop-unsure">${esc((STATUS_LABELS[d.status] || d.status || "Unconfirmed").toLowerCase())}</span>`);

  const facts = [];
  const opens = fmtDropTime(d.starts_at, d.timezone), closes = fmtDropTime(d.ends_at, d.timezone);
  if (opens) facts.push(["Opens", `<time datetime="${esc(d.starts_at)}">${esc(opens)}</time>`]);
  if (closes) {
    const timer = (!Number.isNaN(Date.parse(d.starts_at || "")) && Date.parse(d.starts_at) <= now && Date.parse(d.ends_at) > now)
      ? ` <span class="drop-timer" data-ends="${esc(d.ends_at)}">${esc(timerText(d.ends_at, now))}</span>`
      : "";
    facts.push(["Closes", `<time datetime="${esc(d.ends_at)}">${esc(closes)}</time>${timer}`]);
  }
  if (!opens && !closes) facts.push(["When", d.date_text ? esc(d.date_text) : "No date yet"]);
  const opensIn = d.starts_at && Date.parse(d.starts_at) > now
    ? `<p class="drop-when drop-opens" data-starts="${esc(d.starts_at)}">${esc(opensInText(d.starts_at, now))}</p>`
    : "";
  const prices = (d.prices || []).filter((x) => x && x.amount != null);
  if (prices.length || d.price_note) {
    const labeled = (x) => esc(`${x.label ? x.label + " " : ""}${fmtMoney(x)}`);
    const main = prices.length ? labeled(prices[0]) : "";
    const more = prices.slice(1).map(labeled);
    if (d.price_note) more.push(esc(d.price_note));
    const tail = more.length ? ` <span class="mute">\u00b7 ${more.join(" \u00b7 ")}</span>` : "";
    facts.push(["Price", (main || "") + (main ? tail : `<span class="mute">${more.join(" \u00b7 ")}</span>`)]);
  }

  const actions = [];
  if (d.official_url) actions.push(`<a class="drop-btn" href="${esc(d.official_url)}" rel="noopener">${d.retailer_id === "urbanedc" ? "View at Urban EDC" : "Official page"}</a>`);
  if (d.source_url && d.source_url !== d.official_url) actions.push(`<a class="${d.official_url ? "drop-src" : "drop-btn"}" href="${esc(d.source_url)}" rel="noopener">${esc(sourceLabel(d.source_url))}</a>`);
  const imageHtml = typeof d.image === "string" && d.image.startsWith("https://")
    ? '<a href="' + esc(d.official_url || d.source_url || "#") + '" rel="noopener"><img class="drop-image" src="' + esc(d.image) + '" alt="' + esc(d.product_name || "Pen") + '" width="160" height="160" loading="lazy" referrerpolicy="no-referrer" style="display:block;width:160px;max-width:100%;height:auto;object-fit:contain;border-radius:8px;margin:0 0 12px"></a>'
    : "";
  const caveat = d.status === "confirmed" ? "" :
    `<p class="drop-caveat">Not confirmed by the maker yet. Dates and prices can change.</p>`;

  const upcoming = state === "Upcoming";
  return `<article class="drop-card${state === "Live" ? " is-open" : ""}${upcoming ? " is-upcoming" : ""}" data-starts="${esc(d.starts_at || "")}" data-ends="${esc(d.ends_at || "")}" data-lifecycle="${esc(d.lifecycle || "")}">
        ${imageHtml ? imageHtml + "\n        " : ""}<h3 class="drop-title">${esc(d.product_name || TYPE_DISPLAY[d.drop_type] || "Drop")}</h3>
        <p class="drop-line">${head.join(' <span class="drop-sep" aria-hidden="true">\u00b7</span> ')}</p>
        <dl class="drop-facts">
${facts.map(([k, v]) => `          <div><dt>${k}</dt><dd>${v}</dd></div>`).join("\n")}
        </dl>
        ${opensIn}
        ${d.date_text ? `<p class="drop-date-note">${esc(d.date_text)}</p>` : ""}
        ${actions.length ? `<p class="drop-actions">${actions.join("")}</p>` : ""}
        ${caveat}
      </article>`;
}

function renderPast(d) {
  const when = d.lifecycle === "cancelled" ? "Cancelled" :
    (d.ends_at ? `Closed ${fmtDropTime(d.ends_at, d.timezone, true)}` : "Closed");
  const price = (d.prices || []).length ? ` \u00b7 ${fmtMoney(d.prices[0])}` : "";
  return `<li><b>${esc(d.product_name || "Drop")}</b> <span class="mute">\u00b7 ${esc(when + price)}</span></li>`;
}

// Re-checks Open now / Upcoming / Closed in the visitor's browser, since the page is static.
const STATE_SCRIPT = `<script>
  (function () {
    var now = Date.now();
    Array.prototype.forEach.call(document.querySelectorAll(".drop-card[data-starts]"), function (c) {
      var l = c.getAttribute("data-lifecycle");
      if (l === "cancelled" || l === "postponed") return;
      var s = Date.parse(c.getAttribute("data-starts")), e = Date.parse(c.getAttribute("data-ends"));
      var t = !isNaN(e) && e < now ? "Closed" : (!isNaN(s) && s <= now ? "Live" : "Upcoming");
      var el = c.querySelector(".drop-state");
      if (el) el.textContent = t;
      c.classList.toggle("is-open", t === "Live");
      c.classList.toggle("is-upcoming", t === "Upcoming");
    });
    function spanText(ms, prefix) {
      var hour = 3600000, day = 24 * hour;
      if (!(ms > 0)) return prefix ? "" : "Closed";
      var body;
      if (ms < hour) body = Math.max(1, Math.ceil(ms / 60000)) + " min";
      else if (ms < day) { var hrs = Math.floor(ms / hour); body = hrs + (hrs === 1 ? " hr" : " hrs"); }
      else if (ms <= 2 * day) body = "1 day";
      else body = Math.floor(ms / day) + " days";
      return prefix ? prefix + body : body + " left";
    }
    function tick() {
      Array.prototype.forEach.call(document.querySelectorAll(".drop-timer[data-ends]"), function (el) {
        var ms = Date.parse(el.getAttribute("data-ends")) - Date.now();
        el.textContent = isNaN(ms) ? "Closed" : spanText(ms, "");
      });
      Array.prototype.forEach.call(document.querySelectorAll(".drop-opens[data-starts]"), function (el) {
        var ms = Date.parse(el.getAttribute("data-starts")) - Date.now();
        el.textContent = isNaN(ms) ? "" : spanText(ms, "Opens in ");
      });
    }
    tick();
    setInterval(tick, 30000);
  })();
  </script>`;

function groupStockByProduct(items) {
  const seen = new Map();
  for (const item of items) {
    const product = item.product || item.name;
    const url = item.product_url || item.url;
    const price = item.price && item.price.amount != null ? Number(item.price.amount) : null;
    const qty = typeof item.qty === 'number' && item.qty > 0 ? item.qty : null;
    const qtySource = item.qty_source;
    const qtyAt = item.qty_at;
    if (!seen.has(product)) {
      seen.set(product, { product, url, count: 0, min: null, max: null, currency: null, qty: 0, qtyCart: false, qtyAt: null, allHaveQty: true });
    }
    const g = seen.get(product);
    g.count++;
    if (!g.currency && item.price && item.price.currency) g.currency = item.price.currency;
    if (price != null) {
      if (g.min === null || price < g.min) g.min = price;
      if (g.max === null || price > g.max) g.max = price;
    }
    if (qty != null) {
      g.qty += qty;
    } else {
      g.allHaveQty = false;
    }
    if (qtySource === 'cart') {
      g.qtyCart = true;
      if (qtyAt && !g.qtyAt) g.qtyAt = qtyAt;
    }
  }
  const out = Array.from(seen.values());
  for (const g of out) {
    if (!g.allHaveQty) g.qty = null;
    delete g.allHaveQty;
  }
  return out;
}

function stripBrandPrefix(title, aliasList) {
  for (const alias of aliasList) {
    const words = alias.trim().split(/\s+/);
    if (words.length === 0) continue;
    const pattern = words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s\\-]+') + '\\b';
    const re = new RegExp('^' + pattern, 'i');
    if (re.test(title)) {
      let result = title.replace(re, '');
      result = result.replace(/^[\s:\u2013\u2014-]+/, '');
      result = result.replace(/^pen[:\s-]+/i, '');
      result = result.replace(/\s+/g, ' ').trim();
      if (result === '') return title;
      return result;
    }
  }
  return title;
}

function moneyText(amount, currency) {
  const cur = currency || "USD";
  if (cur !== "USD") {
    try {
      return new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: amount % 1 ? 2 : 0 }).format(amount);
    } catch (e) {
      return amount + " " + cur;
    }
  }
  return "$" + amount.toFixed(2).replace(/\.00$/, "");
}

const MODEL_GROUP_MAKERS = new Set(["tactile-turn", "big-idea-design"]);
const MODEL_STRIP_WORDS = new Set(["tactile","turn","big","idea","design","bigidea","bigidesign","pen","pens","size","w","with","the","mini","short","standard","titanium","black","dlc","stonewashed","stonewash","machined","raw","brass","copper","bronze","zirconium","stainless","steel","aluminum","aluminium","blue","red","yellow","green","orange","grey","gray","purple","white","silver","gold","polished","cerakote","cerakoted","anodized","splatter","accent","accents","tone","schmidt","easyflow","g2","9000","parker","d1","refill","top","back","piece","body","custom","handle","consignment"]);

// Model key for retailer listings: drops brand, size, finish, colour and material words; keeps mechanism and edition/collab words.
export function retailerModelKey(title, maker) {
  const raw = String(title || "").toLowerCase();
  const keepClip = raw.includes("clip action") || raw.includes("clip-action");
  let s = raw.replace(/\b\d+-[a-z0-9-]+\b/g, " ").replace(/\btt-[a-z0-9-]+\b/g, " ");
  s = s.replace(/\b\d+(?:\.\d+)?\s*(?:"|”|″|inch(?:es)?\b)/g, " ");
  s = s.replace(/[^a-z0-9\u00c0-\u024f]+/g, " ");
  return s.split(/\s+/).filter((w) => {
    if (!w) return false;
    if (/^20\d\d$/.test(w)) return false;
    if (/^\d+-[a-z0-9-]+$/.test(w) || /^tt-[a-z0-9-]+$/.test(w)) return false;
    if (w === "clip" && !keepClip) return false;
    if (maker === "big-idea-design" && w === "mini") return true;
    return !MODEL_STRIP_WORDS.has(w);
  }).join(" ");
}

function retailerDisplayTitle(title) {
  let s = String(title || "");
  for (let i = 0; i < 3; i++) {
    const before = s;
    s = s.replace(/^\s*\*?\s*(tactile turn|big idea design|big i design|big design)\s*/i, "");
    s = s.replace(/^\s*\*?\s*consignment\*?\s*/i, "");
    s = s.replace(/^[\s\-\u2013\/:,]+/, "");
    if (s === before) break;
  }
  s = s.replace(/[\s\-\u2013\/:,]+$/, "");
  return s;
}

// items: retailer stock items of ONE retailer for maker slug m.slug. For tactile-turn and big-idea-design maker pages, merges items
// that share the same model key into one entry { name, url, price (lowest), currency, listings }. Other makers: one entry per item, unchanged.
export function groupRetailerModelItems(items, makerSlug) {
  if (!MODEL_GROUP_MAKERS.has(makerSlug)) {
    return items.map((item) => ({ name: item.name || "", url: item.product_url || item.url || "#", price: item.price, listings: 1, grouped: false }));
  }
  const out = [];
  const index = new Map();
  for (const item of items) {
    const title = item.product || item.name || "";
    const key = retailerModelKey(title, makerSlug);
    const entry = { name: item.name || "", url: item.product_url || item.url || "#", price: item.price, listings: 1, grouped: false, key, displayTitle: retailerDisplayTitle(title) };
    if (!key) { out.push(entry); continue; }
    if (!index.has(key)) { index.set(key, out.length); out.push(entry); continue; }
    const t = out[index.get(key)];
    t.listings++;
    if (entry.displayTitle && (!t.displayTitle || entry.displayTitle.length < t.displayTitle.length)) t.displayTitle = entry.displayTitle;
    const a = item.price && item.price.amount != null ? Number(item.price.amount) : null;
    const b = t.price && t.price.amount != null ? Number(t.price.amount) : null;
    if (a != null && (b == null || a < b)) t.price = item.price;
    t.maxAmount = Math.max(t.maxAmount ?? (b ?? a ?? 0), a ?? 0) || t.maxAmount;
  }
  for (const t of out) {
    if (t.listings > 1) {
      t.grouped = true;
      t.name = t.displayTitle || t.name;
    }
    delete t.displayTitle;
  }
  return out;
}

function groupPrice(g) {
  if (g.min === null) return "";
  if (g.min === g.max) return moneyText(g.min, g.currency);
  return moneyText(g.min, g.currency) + "–" + moneyText(g.max, g.currency);
}

function titleCaseSlug(slug) {
  return String(slug || "").split("-").filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

// Display name for an item.maker slug: makers.json name, else title-cased slug.
function makerDisplayName(slug, makerNames) {
  return (makerNames && makerNames.get(slug)) || titleCaseSlug(slug);
}

// Strip the repeated maker name, an optional "Pen", and a following ":", "-" or en dash from a title (display only).
// Falls back to the full title if the result is shorter than 3 characters. The client (restocks.js) uses the identical rules.
function stripPrefix(title, name) {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return title;
  const pattern = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s\\-]+");
  const re = new RegExp("^" + pattern + "(?:\\s+Pen\\b)?\\s*[:\\-\\u2013]?\\s*", "i");
  if (!re.test(title)) return title;
  const out = title.replace(re, "").trim();
  return out.length < 3 ? title : out;
}

// Bucket snapshot items by item.maker, then group each bucket by product.
// Returns [{slug, name, groups, count}] sorted by count desc (ties: name A-Z); unmatched items go last as {slug:null, name:"Other brands"}.
// Each group also carries brand (the first item's free-text brand, or "").
function groupStockByMaker(items, makerNames) {
  const buckets = new Map();
  for (const item of items) {
    const key = item.maker || "";
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(item);
  }
  const out = [];
  for (const [key, list] of buckets) {
    const groups = groupStockByProduct(list);
    for (const g of groups) {
      const first = list.find((it) => (it.product || it.name) === g.product);
      g.brand = (first && first.brand) || "";
    }
    out.push({ slug: key || null, name: key ? makerDisplayName(key, makerNames) : "Other brands", groups, count: groups.length });
  }
  out.sort((a, b) => {
    if (!a.slug !== !b.slug) return a.slug ? -1 : 1;
    return b.count - a.count || a.name.localeCompare(b.name);
  });
  return out;
}

function renderStockRow(g, stripName, productHistory = []) {
  const shortTitle = stripName ? stripPrefix(g.product, stripName) : g.product;
  const priceStr = groupPrice(g);
  const priceHtml = priceStr ? '<span class="restock-price">' + esc(priceStr) + "</span>" : "";
  const optsHtml = g.count > 1 ? '<span class="sw-opts">' + g.count + " options</span>" : "";
  let qtyHtml = "";
  if (typeof g.qty === 'number' && g.qty > 0) {
    const cls = g.qty <= 2 ? "sw-qty sw-qty--low" : "sw-qty";
    const title = g.qtyCart ? ' title="Counted via cart"' : "";
    const text = `${g.qty} left`;
    qtyHtml = ` <span class="${cls}"${title}>${esc(text)}</span>`;
  }
  let histHtml = "";
  const hist = historyLine(productHistory, Date.now());
  if (hist) {
    histHtml = ` <span class="sw-hist">${esc(hist)}</span>`;
  }
  return '<li class="restock-item"><a class="restock-link" href="' + esc(g.url) + '" rel="noopener" title="' + esc(g.product) + '"><span class="sw-t">' + esc(shortTitle) + "</span></a>" + priceHtml + optsHtml + qtyHtml + histHtml + "</li>";
}

// Rows for one bucket. In the "Other brands" bucket rows are ordered by brand and each brand run gets a sw-brand-label line.
// Retailer page: stacked pen cards (no inline photos; the shared photo icon opens the preview).
function renderRetailerCards(bucket, watchHistory = {}, hideQty = false) {
  let html = "";
  for (const g of bucket.groups) {
    const priceStr = groupPrice(g);
    const productHistory = watchHistory[g.product] || [];
    const meta = [];
    if (g.count > 1) meta.push('<span class="sw-opts">' + g.count + " options</span>");
    if (!hideQty && typeof g.qty === 'number' && g.qty > 0) meta.push('<span class="' + (g.qty <= 2 ? "sw-qty sw-qty--low" : "sw-qty") + '">' + g.qty + " left</span>");
    const hist = historyLine(productHistory, Date.now());
    if (hist) meta.push('<span class="sw-hist">' + esc(hist) + "</span>");
    html += '<li class="restock-item pen-card pen-card--in" data-maker-slug="' + esc(bucket.slug || "") + '">' +
      '<div class="pen-card-main"><div class="pen-card-head"><span class="mk-makerwrap"><a class="pen-card-maker" href="' + (bucket.slug ? "/makers/" + esc(bucket.slug) + "/" : "#") + '">' + esc(bucket.slug ? bucket.name : "") + '</a></span>' +
      '<span class="pen-card-head-side">' + (priceStr ? '<span class="pen-card-price">' + esc(priceStr) + "</span>" : "") + "</span></div>" +
      '<a class="pen-card-name restock-link" href="' + esc(g.url) + '" rel="noopener" title="' + esc(g.product) + '">' + esc(g.product) + "</a>" +
      '<div class="pen-card-meta">' + (meta.length ? meta.join(" \u00b7 ") : "In stock") + "</div></div>" +
      '<div class="pen-card-actions"></div></li>';
  }
  return html;
}

function renderStockRows(bucket, watchHistory = {}, hideQty = false) {
  const isOther = !bucket.slug;
  const stripName = isOther ? "" : bucket.name;
  let groups = bucket.groups;
  const anyBrand = isOther && groups.some((g) => g.brand);
  if (anyBrand) {
    groups = groups.slice().sort((a, b) => (a.brand ? 0 : 1) - (b.brand ? 0 : 1) || a.brand.localeCompare(b.brand));
  }
  let html = "";
  let lastBrand = null;
  for (const g of groups) {
    if (anyBrand && g.brand !== lastBrand) {
      lastBrand = g.brand;
      html += '<li class="sw-brand-label">' + esc(g.brand || "Other") + "</li>";
    }
    const productHistory = watchHistory[g.product] || [];
    html += renderStockRow(hideQty ? { ...g, qty: null } : g, stripName, productHistory);
  }
  return html;
}

// Machining attribute from makers.json (`machining`: "in-house", "contract", "hybrid",
// "unconfirmed"). A maker with no field, or an unknown value, shows nothing.
const MACHINING_INFO = {
  "in-house": { pill: "In-house", row: "Machined in-house" },
  "contract": { pill: "Contract machined", row: "Contract machined" },
  "hybrid": { pill: "Hybrid", row: "Hybrid" },
  "unconfirmed": { pill: "Unconfirmed", row: "Unconfirmed" },
};
function machiningInfo(m) {
  const v = m && m.machining;
  return (typeof v === "string" && Object.prototype.hasOwnProperty.call(MACHINING_INFO, v)) ? MACHINING_INFO[v] : null;
}

function renderPage(m, drops, restocks, watchSet, themeScript, favicon, header, stockNowByMaker = new Map(), retailerGroups = [], aliasList = []) {
  const now = Date.now();
  const upcoming = [], past = [];
  for (const d of drops) (dropBucket(d, now) === "past" ? past : upcoming).push(d);
  const byStart = (a, b) => (a.starts_at || "9").localeCompare(b.starts_at || "9") || (a.product_name || "").localeCompare(b.product_name || "");
  upcoming.sort(byStart);
  past.sort((a, b) => byStart(b, a));

  const isWatched = watchSet.has(m.slug);
  const hasRetailer = retailerGroups.length > 0;

  // Get stock_now snapshots for this maker
  const stockSnapshots = stockNowByMaker.get(m.slug) || [];

  // Attach qtyHistory to each snapshot for the renderer
  for (const snap of stockSnapshots) {
    snap.qtyHistory = QTY_HISTORY[snap.watch_id] || {};
  }

  // Item-level preorder: split a shop's preorder items into their own "On preorder" block.
  const isPreorderItem = (it) => it && (it.preorder === true || /\bpre[\s-]?orders?\b/i.test(String(it.name || "")));
  for (let i = 0; i < stockSnapshots.length; i++) {
    const snap = stockSnapshots[i];
    if (snap.stock_label === "preorder" || !Array.isArray(snap.items)) continue;
    const pre = snap.items.filter(isPreorderItem);
    if (!pre.length) continue;
    snap.items = snap.items.filter((it) => !isPreorderItem(it));
    snap.in_stock = snap.items.length;
    stockSnapshots.splice(i + 1, 0, { ...snap, items: pre, in_stock: pre.length, stock_label: "preorder" });
    i++;
  }

  const loc = locationLine(m);
  const description = `${m.name} in ${loc || "an unknown location"} — a machined pen maker on the Maker Map.` +
    (upcoming.length ? ` Upcoming drop: ${upcoming[0].product_name}.` : "");

  const machining = machiningInfo(m);
  const about = [
    ["Mechanisms", (m.mechanisms || []).map(attrLabel).join(", ")],
    ["Materials", (m.materials || []).map(attrLabel).join(", ")],
    ["Pen types", (m.pen_types || []).map((t) => TYPE_LABELS[t] || t).join(", ")],
    ["Price", priceText(m)],
    ["Founded", foundedDisplay(m)],
    ["Machining", machining ? machining.row : ""],
  ].filter(([, v]) => v && v.length).map(([k, v]) => `        <dt>${k}</dt><dd>${esc(v)}</dd>`).join("\n");

  const links = [];
  if (m.website) links.push(`<a class="maker-link" href="${esc(m.website)}" rel="noopener">Website</a>`);
  if (m.in_maker_index && m.maker_index_url) links.push(`<a class="maker-link" href="${esc(m.maker_index_url)}" rel="noopener">Read my Maker Index post</a>`);
  const linksHtml = links.length ? `<section class="maker-section" aria-labelledby="links-h">
      <h2 class="maker-kicker" id="links-h">Links</h2>
      <p class="maker-links">${links.join('<span class="drop-sep" aria-hidden="true"> \u00b7 </span>')}</p>
    </section>` : "";

  const dropsHtml = upcoming.length
    ? `<section class="maker-section maker-drops" aria-labelledby="drops-h">
      <h2 class="maker-kicker" id="drops-h">Drops</h2>
      ${upcoming.map((d) => renderDrop(d, now)).join("\n      ")}
    </section>`
    : ``;
  // Past drops are no longer shown on maker pages
  const pastHtml = "";

  // Build Stock section
  let restocksHtml = "";
  if (stockSnapshots.length || isWatched || hasRetailer) {
    const sections = [];

    // Retailer stock summary line (only when hasRetailer)
    if (hasRetailer) {
      const parts = [];
      // Direct shop count (non-preorder)
      let directCount = 0;
      for (const snap of stockSnapshots) {
        if (snap.stock_label !== "preorder") {
          const groups = groupStockByProduct(snap.items || []);
          directCount += groups.length;
        }
      }
      if (isWatched || stockSnapshots.length) {
        parts.push(`${esc(m.name)} shop ${directCount}`);
      }
      // Retailer parts: top 3 retailers by in-stock count (groups arrive pre-sorted), then "+N more"
      const shownRetailers = retailerGroups.slice(0, 3);
      for (const g of shownRetailers) {
        parts.push(`<a href="/retailers/${esc(g.watch_id)}/">${esc(g.label)}</a> ${g.items.length}`);
      }
      if (retailerGroups.length > shownRetailers.length) {
        parts.push(`+${retailerGroups.length - shownRetailers.length} more`);
      }
      sections.push(`      <p class="maker-stock-summary">In stock: ${parts.join(' \u00b7 ')}</p>`);
    }

    // Recent changes placeholder (filled by client-side restocks.js)
    sections.push(`      <p class="maker-stock-label">Recent (3 days)</p>
      <div id="maker-stock-recent" data-maker="${esc(m.slug)}"><p class="restocks-empty">Checking recent changes\u2026</p></div>`);

    if (stockSnapshots.length) {
      for (const snap of stockSnapshots) {
        const inStock = snap.in_stock ?? 0;
        const total = snap.total;
        const labelPrefix = stockSnapshots.length > 1 && snap.label ? `${esc(snap.label)} · ` : "";
        const isPreorder = snap.stock_label === "preorder";
        const groups = groupStockByProduct(snap.items || []);
        const N = groups.length;
        const modelWord = N === 1 ? "model" : "models";
        let stockLabel;
        if (isPreorder) {
          stockLabel = `${labelPrefix}On preorder (${N} ${modelWord})`;
        } else {
          if (hasRetailer && stockSnapshots.length === 1) {
            stockLabel = `${labelPrefix}In stock now at ${esc(m.name)} (${N})`;
          } else {
            stockLabel = `${labelPrefix}In stock now (${N})`;
          }
        }
        let itemsHtml = "";
        if (groups.length) {
          itemsHtml = `      <ul class="maker-stock-list">\n${groups.map(g => {
            const priceStr = groupPrice(g);
            const countPart = g.count > 1 ? `${g.count} options · ` : "";
            const pricePart = priceStr ? `${countPart}${priceStr}` : "";
            const mute = pricePart ? ` <span class="mute">· ${esc(pricePart)}</span>` : "";
            let qtyHtml = "";
            if (!snap.hide_qty && typeof g.qty === 'number' && g.qty > 0) {
              const cls = g.qty <= 2 ? "sw-qty sw-qty--low" : "sw-qty";
              const title = g.qtyCart ? ' title="Counted via cart"' : "";
              const text = `${g.qty} left`;
              qtyHtml = ` <span class="${cls}"${title}>${esc(text)}</span>`;
            }
            let histHtml = "";
            const hist = snap.hide_qty ? "" : historyLine(snap.qtyHistory?.[g.product] || [], Date.now());
            if (hist) {
              histHtml = ` <span class="sw-hist">${esc(hist)}</span>`;
            }
            return `        <li><a href="${esc(g.url)}" rel="noopener">${esc(g.product)}</a>${mute}${qtyHtml}${histHtml}</li>`;
          }).join("\n")}\n      </ul>`;
        } else {
          if (isPreorder) {
            itemsHtml = `      <p class="maker-empty">Nothing on preorder right now.</p>`;
          } else if (hasRetailer) {
            // When there are retailers and this maker's shop has no stock, show a simple
            // paragraph instead of a collapsed details element.
            sections.push(`      <p class="maker-empty">Sold out at ${esc(possessive(m.name))} shop.</p>`);
            continue;
          } else {
            itemsHtml = `      <p class="maker-empty">Nothing in stock right now.</p>`;
          }
        }
        sections.push(`      <details class="maker-stock-details">
        <summary>${stockLabel}</summary>
${itemsHtml}
      </details>`);
      }
    } else if (isWatched) {
      sections.push(`      <p class="maker-empty">Watching this shop's stock. No stock data yet.</p>`);
    } else if (hasRetailer) {
      sections.push(`      <p class="maker-empty">${esc(possessive(m.name))} own shop isn't watched; showing retailer stock only.</p>`);
    }

    // Retailer stock details (collapsed)
    if (hasRetailer) {
      const totalRetailerItems = retailerGroups.reduce((sum, g) => sum + g.items.length, 0);
      let retailerHtml = `<details class="maker-stock-details maker-retailer-stock">
        <summary>In stock now at retailers (${totalRetailerItems})</summary>`;
      for (const g of retailerGroups) {
        // Compute price range for this retailer group
        let minPrice = null, maxPrice = null;
        for (const item of g.items) {
          const amt = item.price && item.price.amount != null ? Number(item.price.amount) : null;
          if (amt != null) {
            if (minPrice === null || amt < minPrice) minPrice = amt;
            if (maxPrice === null || amt > maxPrice) maxPrice = amt;
          }
        }
        const groupCurrency = (g.items.find((item) => item.price && item.price.currency) || {}).price?.currency;
        const priceRange = groupPrice({ min: minPrice, max: maxPrice, currency: groupCurrency });
        const pricePart = priceRange ? ` \u00b7 ${priceRange}` : '';
        retailerHtml += `\n        <h3 class="maker-retailer-name"><a href="/retailers/${esc(g.watch_id)}/">${esc(g.label)}</a> \u00b7 ${g.items.length}${pricePart}</h3>`;
        // Sort items by name
        const sortedItems = groupRetailerModelItems([...g.items].sort((a, b) => (a.name || '').localeCompare(b.name || '')), m.slug);
        retailerHtml += `\n        <ul class="maker-stock-list">`;
        for (const item of sortedItems) {
          const displayTitle = item.grouped ? item.name : stripBrandPrefix(item.name || '', aliasList);
          const url = item.url || '#';
          const priceStr = item.price && item.price.amount != null ? Number(item.price.amount) : null;
          const listPart = item.listings > 1 ? `${item.listings} listings` : '';
          const priceHtml = priceStr != null ? ` <span class="mute">\u00b7 ${listPart ? listPart + ' \u00b7 ' : ''}${item.listings > 1 ? 'from ' : ''}${moneyText(priceStr, item.price && item.price.currency)}</span>` : (listPart ? ` <span class="mute">\u00b7 ${listPart}</span>` : '');
          retailerHtml += `\n          <li><a href="${esc(url)}" rel="noopener">${esc(displayTitle)}</a>${priceHtml}</li>`;
        }
        retailerHtml += `\n        </ul>`;
      }
      retailerHtml += `\n      </details>`;
      sections.push(retailerHtml);
    }

    const firstWatchId = stockSnapshots[0]?.watch_id || (hasRetailer ? retailerGroups[0].watch_id : undefined);
    const drLink = firstWatchId
      ? `      <p class="maker-dr-link"><a href="/stock-watch/#${esc(firstWatchId)}">See all stock activity →</a></p>`
      : `      <p class="maker-dr-link"><a href="/stock-watch/">See all stock activity →</a></p>`;
    sections.push(drLink);

    restocksHtml = `<section class="maker-section maker-restocks" aria-labelledby="restocks-h">
      <h2 class="maker-kicker" id="restocks-h">Stock Watch</h2>
${sections.join("\n")}
    </section>`;
    // Maker page cards: every maker with a Stock Watch section (own shop or retailers).
    if (restocksHtml) {
      const ownWatchIds = (restocksData0.watch || []).filter((w) => w.maker_slug === m.slug && !w.retailer).map((w) => w.id);
      const retailerWatchIds = (restocksData0.watch || []).filter((w) => w.retailer).map((w) => w.id);
      const watchLabels = new Map((restocksData0.watch || []).map((w) => [w.id, w.label || w.id]));
      const retailerSummaryHtml = sections.find((x) => x.includes("maker-stock-summary")) || "";
      const drLinkCard = sections.find((x) => x.includes("maker-dr-link")) || drLink;
      // Tracking start for this maker: its own shop's baseline, else the earliest baseline of the
      // retailers that carry it (history can only start when one of those shops was first tracked).
      let trackingStart = null;
      const baseOf = (id) => (STATE_WATCHES[id] && STATE_WATCHES[id].baselined_at) || (restocksData0.stock_now?.[id]?.baselined_at) || null;
      for (const id of ownWatchIds) { const b = baseOf(id); if (b && (!trackingStart || b < trackingStart)) trackingStart = b; }
      if (!trackingStart) {
        const ids = new Set(retailerGroups.map((g) => g.watch_id));
        for (const e of HISTORY_ARCHIVE) if (retailerWatchIds.includes(e.watch_id) && e.maker === m.slug) ids.add(e.watch_id);
        for (const id of ids) { const b = baseOf(id); if (b && (!trackingStart || b < trackingStart)) trackingStart = b; }
      }
      const aliasListForCards = aliasList || [];
      restocksHtml = renderCardsSection({
        slug: m.slug, makerName: m.name, snapshots: stockSnapshots,
        retailerGroups, retailerSummaryHtml, drLink: drLinkCard,
        history: buildHistory({ slug: m.slug, ownWatchIds, retailerWatchIds, events: [...HISTORY_ARCHIVE, ...allRestocksForCards], stateWatches: STATE_WATCHES, watchLabels }),
        qtyHistory: QTY_HISTORY, trackingStart, ownShopWatched: isWatched,
        retailerModelItems: groupRetailerModelItems,
        stripBrand: (name) => stripBrandPrefix(name, aliasListForCards),
        stateWatches: STATE_WATCHES, ownWatchIds,
      });
    }
  }

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(m.name)} · Machined Pens Maker Map</title>
  <meta name="description" content="${esc(description)}">
  <meta name="theme-color" content="#f5ecdd">
  <meta property="og:title" content="${esc(m.name)} · Machined Pens Maker Map">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${DOMAIN}/makers/${esc(m.slug)}/">
  <meta property="og:image" content="${STILL_IMAGE}">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="Machined Pens Maker Map">
  <link rel="canonical" href="${DOMAIN}/makers/${esc(m.slug)}/">
  ${favicon}
  ${themeScript}
  <link rel="stylesheet" href="../../style.css?v=${VERSION}">
${restocksHtml ? `<link rel="stylesheet" href="/restocks.css?v=${STOCK_ASSET_V}">` : ""}
${cardsAssets(m, restocksHtml, "css")}${historyAssets(m, "css")}</head>
<body class="maker-page">
  <a class="skip" href="#main">Skip to content</a>
  ${header}

  <main class="maker-wrap" id="main">
    <a class="maker-back" href="/map/?maker=${esc(m.slug)}"><span aria-hidden="true">\u2190</span> Maker Map</a>
    <h1 class="maker-name">${esc(m.name)}</h1>
    ${loc ? `<p class="maker-loc">${esc(loc)}</p>` : ""}
${machining ? `    <p class="maker-machining"><span class="maker-machining-k">Machining</span> <span class="maker-machining-pill">${esc(machining.pill)}</span></p>
` : ""}
    ${dropsHtml}
    ${pastHtml}
    ${restocksHtml}
${historySection(m)}
    <section class="maker-section" aria-labelledby="about-h">
      <h2 class="maker-kicker" id="about-h">About</h2>
      <dl class="maker-about">
${about}
      </dl>
    </section>

    ${linksHtml}
  </main>

  <footer class="site-footer maker-foot">
    <p>From <a href="https://machinedpens.substack.com/p/the-maker-index-all-makers">The Maker Index</a> by Machined Pens. · <a href="/changelog/">What's new</a></p>
  </footer>
  ${upcoming.length ? STATE_SCRIPT : ""}
  ${restocksHtml ? `<script src="/restocks.js?v=20261231m" defer><\/script>` : ""}
  ${cardsAssets(m, restocksHtml, "js")}${historyAssets(m, "js")}<script src="/track.js?v=20270101m" defer><\/script>
  <script src="/xmas.js?v=20261224x" defer><\/script>
  <script>
    (function () {
      if (/[?&]still=1\\b/.test(location.search)) return;
      var s = document.createElement("script");
      s.setAttribute("data-goatcounter", "https://machinedpens.goatcounter.com/count");
      s.async = true;
      s.src = "https://gc.zgo.at/count.js";
      document.body.appendChild(s);
    })();
  <\/script>
</body>
</html>
`;
}

// Model History timeline: included on a maker page only when data/history/<slug>.json exists
// (SPP and Q3D use collection/<slug>-catalog.json).
// The section starts hidden; maker-history.js fills it after fetching that file.
const HISTORY_ASSET_V = "20261231q3d";
function hasModelHistory(m) {
  if (m.slug === "spp" || m.slug === "q3d") return existsSync(join(ROOT, "collection", m.slug + "-catalog.json"));
  return existsSync(join(ROOT, "data", "history", `${m.slug}.json`));
}
function historySection(m) {
  if (!hasModelHistory(m)) return "";
  return `    <section class="maker-section maker-history" aria-labelledby="model-history-h" data-maker-history="${esc(m.slug)}" hidden></section>
`;
}
function historyAssets(m, kind) {
  if (!hasModelHistory(m)) return "";
  return kind === "css"
    ? `<link rel="stylesheet" href="/maker-history.css?v=${HISTORY_ASSET_V}">
`
    : `<script src="/maker-history.js?v=${HISTORY_ASSET_V}" defer><\/script>
  `;
}

function cardsAssets(m, restocksHtml, kind) {
  if (!restocksHtml || !restocksHtml.includes("data-maker-cards")) return "";
  return kind === "css"
    ? `<link rel="stylesheet" href="/pen-card.css?v=20261218c">\n<link rel="stylesheet" href="/maker-cards.css?v=20261224f">\n<link rel="stylesheet" href="/pen-photo.css?v=20270101a">\n`
    : `<script src="/maker-cards.js?v=20261224f" defer><\/script>\n  <script src="/pen-photo.js?v=20270101d" defer><\/script>\n  `;
}

function renderRetailerPage(w, snapshot, themeScript, favicon, header, makerNames = new Map(), qtyHistory = {}, retailerDrops = []) {
  const now = Date.now();
  const label = w.label || w.id;
  const description = `${label} is a pen retailer tracked on Machined Pens Stock Watch.`;
  const canonicalUrl = `${DOMAIN}/retailers/${esc(w.id)}/`;

  // Build stock section from snapshot
  let stockHtml = "";
  if (snapshot) {
    const groups = groupStockByProduct(snapshot.items || []);
    const N = groups.length;
    const modelWord = N === 1 ? "model" : "models";
    const stockLabel = `In stock now (${N} ${modelWord})`;
    let itemsHtml = "";
    if (groups.length) {
      const buckets = groupStockByMaker(snapshot.items || [], makerNames);
      if (buckets.length > 1) {
        itemsHtml = buckets.map(b => {
          const openAttr = (N <= 40 || b.count <= 8) ? " open" : "";
          const dataMaker = b.slug ? esc(b.slug) : "other";
          return `      <details class="sw-maker-group" data-maker="${dataMaker}"${openAttr}>\n        <summary><span class="sw-mg-name">${esc(b.name)}</span><span class="sw-mg-n">${b.count}</span></summary>\n        <ul class="restock-items">\n${renderRetailerCards(b, snapshot.hide_qty ? {} : qtyHistory[w.id] || {}, snapshot.hide_qty === true)}\n        </ul>\n      </details>`;
        }).join("\n");
      } else {
        itemsHtml = '      <ul class="restock-items">\n' + renderRetailerCards(buckets[0], snapshot.hide_qty ? {} : qtyHistory[w.id] || {}, snapshot.hide_qty === true) + '\n      </ul>';
      }
    } else {
      itemsHtml = `      <p class="maker-empty">Nothing in stock right now.</p>`;
    }
    stockHtml = `<section class="maker-section maker-restocks" aria-labelledby="restocks-h">
      <h2 class="maker-kicker" id="restocks-h">Stock Watch</h2>
      <p class="maker-stock-label">Recent (3 days)</p>
      <div id="maker-stock-recent" data-watch="${esc(w.id)}"><p class="restocks-empty">Checking recent changes\u2026</p></div>
      <details class="maker-stock-details">
        <summary>${stockLabel}</summary>
${itemsHtml}
      </details>
      <p class="maker-dr-link"><a href="/stock-watch/#${esc(w.id)}">See all stock activity →</a></p>
    </section>`;
  } else {
    stockHtml = `<section class="maker-section maker-restocks" aria-labelledby="restocks-h">
      <h2 class="maker-kicker" id="restocks-h">Stock Watch</h2>
      <p class="maker-stock-label">Recent (3 days)</p>
      <div id="maker-stock-recent" data-watch="${esc(w.id)}"><p class="restocks-empty">Checking recent changes\u2026</p></div>
      <p class="maker-empty">Watching this shop's stock. No stock data yet.</p>
      <p class="maker-dr-link"><a href="/stock-watch/#${esc(w.id)}">See all stock activity →</a></p>
    </section>`;
  }

  const upcomingRetailerDrops = retailerDrops
    .filter((d) => d.retailer_id === w.id && makerNames.has(d.maker_slug) && dropBucket(d, now) === "upcoming")
    .sort((a, b) => (a.starts_at || "").localeCompare(b.starts_at || ""));
  const retailerDropsHtml = upcomingRetailerDrops.length
    ? '<section class="maker-section maker-drops" aria-labelledby="drops-h"><h2 class="maker-kicker" id="drops-h">Upcoming drops</h2>' + upcomingRetailerDrops.map((d) => renderDrop(d, now)).join("") + "</section>"
    : "";

  // Links section
  const linksHtml = `<section class="maker-section" aria-labelledby="links-h">
      <h2 class="maker-kicker" id="links-h">Links</h2>
      <p class="maker-links"><a class="maker-link" href="${esc(w.url)}" rel="noopener">Pen collection at ${esc(label)}</a></p>
    </section>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(label)} · Machined Pens Stock Watch</title>
  <meta name="description" content="${esc(description)}">
  <meta name="theme-color" content="#f5ecdd">
  <meta property="og:title" content="${esc(label)} · Machined Pens Stock Watch">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${canonicalUrl}">
  <meta property="og:image" content="${STILL_IMAGE}">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="Machined Pens Maker Map">
  <link rel="canonical" href="${canonicalUrl}">
  ${favicon}
  ${themeScript}
  <link rel="stylesheet" href="../../style.css?v=${VERSION}">
  <link rel="stylesheet" href="/restocks.css?v=${STOCK_ASSET_V}">
  <link rel="stylesheet" href="/pen-card.css?v=20261226d">
  <link rel="stylesheet" href="/pen-photo.css?v=20261226a">
</head>
<body class="maker-page retailer-page">
  <a class="skip" href="#main">Skip to content</a>
  ${header}

  <main class="maker-wrap" id="main">
    <a class="maker-back" href="/stock-watch/"><span aria-hidden="true">\u2190</span> Stock Watch</a>
    <h1 class="maker-name">${esc(label)}</h1>
    <p class="maker-loc">Retailer · Machined Pens Stock Watch</p>
    <button type="button" class="rt-alert-btn" data-retailer-alert="${esc(w.id)}">Alert me about this retailer</button>

${retailerDropsHtml ? retailerDropsHtml + "\n" : ""}    ${stockHtml}
    ${linksHtml}
  </main>

  <footer class="site-footer maker-foot">
    <p>From <a href="https://machinedpens.substack.com/p/the-maker-index-all-makers">The Maker Index</a> by Machined Pens. · <a href="/changelog/">What's new</a></p>
  </footer>${upcomingRetailerDrops.length ? "\n  " + STATE_SCRIPT : ""}
  <button type="button" id="alerts-toggle" hidden aria-label="Stock Watch alerts" aria-haspopup="dialog" aria-expanded="false"></button>
  <script src="/restocks.js?v=20261231m" defer><\/script>
  <script src="/pen-photo.js?v=20270101d" defer><\/script>
  <script src="/push-ui.js?v=20270101n" defer><\/script>
  <script src="/track.js?v=20270101m" defer><\/script>
  <script src="/xmas.js?v=20261224x" defer><\/script>
  <script>
    (function () {
      if (/[?&]still=1\\b/.test(location.search)) return;
      var s = document.createElement("script");
      s.setAttribute("data-goatcounter", "https://machinedpens.goatcounter.com/count");
      s.async = true;
      s.src = "https://gc.zgo.at/count.js";
      document.body.appendChild(s);
    })();
  <\/script>
</body>
</html>
`;
}

function sitemapXml(slugs, lastmod, retailerIds = []) {
  const urls = [`<url><loc>${DOMAIN}/</loc><lastmod>${lastmod}</lastmod><changefreq>weekly</changefreq><priority>1.0</priority></url>`];
  urls.push(`<url><loc>${DOMAIN}/map/</loc><lastmod>${lastmod}</lastmod><changefreq>weekly</changefreq><priority>0.9</priority></url>`);
  urls.push(`<url><loc>${DOMAIN}/changelog/</loc><changefreq>weekly</changefreq><priority>0.6</priority></url>`);
  urls.push(`<url><loc>${DOMAIN}/pattern-forge/</loc><changefreq>weekly</changefreq><priority>0.6</priority></url>`);
  for (const slug of slugs) {
    urls.push(`<url><loc>${DOMAIN}/makers/${esc(slug)}/</loc><lastmod>${lastmod}</lastmod><changefreq>weekly</changefreq><priority>0.7</priority></url>`);
  }
  for (const id of retailerIds) {
    urls.push(`<url><loc>${DOMAIN}/retailers/${esc(id)}/</loc><lastmod>${lastmod}</lastmod><changefreq>weekly</changefreq><priority>0.5</priority></url>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  ${urls.join("\n  ")}
</urlset>
`;
}

// --- main -----------------------------------------------------------------
async function main() {
  const makersData = JSON.parse(await readFile(join(ROOT, "makers.json"), "utf8"));
  const makers = makersData.makers;
  const slugs = new Set(makers.map((m) => m.slug));
  const makerNames = new Map(makers.map((m) => [m.slug, m.name]));
  if (slugs.size !== makers.length) {
    console.error("build-maker-pages: duplicate slug in makers.json");
    process.exit(1);
  }

  // Load retailer brand aliases
  let aliases = new Map();
  try {
    aliases = await loadAliases(join(ROOT, "data", "retailer-brand-aliases.json"));
  } catch (e) {
    // file missing or unreadable -> empty map
  }
  const unknown = validateAliasSlugs(aliases, slugs);
  if (unknown.length > 0) {
    console.error('build-maker-pages: retailer alias points at unknown slug(s): ' + unknown.join(', '));
    process.exit(1);
  }

  let drops = [];
  const dropsPath = join(ROOT, "data", "drops.json");
  if (existsSync(dropsPath)) {
    drops = JSON.parse(await readFile(dropsPath, "utf8")).drops || [];
  }
  for (const d of drops) {
    if (!slugs.has(d.maker_slug)) {
      console.error(`build-maker-pages: drop ${d.id} points at unknown slug "${d.maker_slug}"`);
      process.exit(1);
    }
  }

  // Read restocks.json (watch list + restocks array + stock_now)
  let restocksData = { watch: [], restocks: [], stock_now: {} };
  const restocksPath = join(ROOT, "data", "restocks.json");
  if (existsSync(restocksPath)) {
    try {
      restocksData = JSON.parse(await readFile(restocksPath, "utf8")) || { watch: [], restocks: [], stock_now: {} };
    } catch {
      // ignore malformed file
    }
  }

  // Read qty-history.json
  let qtyHistory = {};
  const qtyHistoryPath = join(ROOT, "data", "qty-history.json");
  if (existsSync(qtyHistoryPath)) {
    try {
      qtyHistory = JSON.parse(await readFile(qtyHistoryPath, "utf8")) || {};
    } catch {
      // ignore malformed file
    }
  }

  TRACKING_SINCE = restocksData.tracking_since || null;
  // Maker page cards mock-up inputs (optional files).
  // Extend the history archive with the current public events, then read it back.
  {
    const archivePath = join(ROOT, "data", "maker-history-archive.json");
    let policy = null;
    try { policy = await (await import("./map-only.mjs")).loadPolicy(ROOT); } catch { policy = null; }
    let giftCard = null;
    try { const MF = createRequireForCards(import.meta.url)("../maker-filter.js"); giftCard = typeof MF.isGiftCard === "function" ? MF.isGiftCard : null; } catch { giftCard = null; }
    if (!giftCard) { const GIFT = /\bgift[\s-]?cards?\b|\be[\s-]?gifts?\b/i; giftCard = (x) => typeof x === "string" ? GIFT.test(x) : GIFT.test(String(x.name || "")) || GIFT.test(String(x.product_name || "")) || GIFT.test(String(x.product || "")); }
    if (policy) {
      const res = await updateArchive(archivePath, restocksData, { policy, giftCard });
      HISTORY_ARCHIVE = res.events;
      if (res.changed) console.log("build-maker-pages: updated data/maker-history-archive.json (" + res.events.length + " events)");
    } else {
      try { HISTORY_ARCHIVE = JSON.parse(await readFile(archivePath, "utf8")).events || []; } catch { HISTORY_ARCHIVE = []; }
    }
  }
  try { STATE_WATCHES = JSON.parse(await readFile(join(ROOT, "data", "restock-state.json"), "utf8")).watches || {}; } catch { STATE_WATCHES = {}; }

  const watchSet = new Set((restocksData.watch || []).filter((w) => w.maker_slug).map((w) => w.maker_slug));
  const allRestocks = restocksData.restocks || [];
  allRestocksForCards = allRestocks;
  restocksData0 = restocksData;

  // Public pages: read only gated data (same publish gate as data/restocks.json). Fails closed.
  try {
    restocksData = await gateRestocks(restocksData, { log: (m) => console.error(m) });
  } catch (e) {
    console.error("build-maker-pages: map-only gate failed, pages not rebuilt: " + (e && e.message));
    process.exit(1);
  }

  // Build stockNowByMaker: maker_slug -> array of snapshots from stock_now
  const stockNowByMaker = new Map();
  for (const [watchId, snapshot] of Object.entries(restocksData.stock_now || {})) {
    const makerSlug = snapshot.maker_slug;
    if (!makerSlug) continue;
    if (!stockNowByMaker.has(makerSlug)) stockNowByMaker.set(makerSlug, []);
    stockNowByMaker.get(makerSlug).push(Object.assign({ watch_id: watchId }, snapshot));
  }

  // Build retailerStockByMaker: maker_slug -> array of { watch_id, label, items }
  const retailerStockByMaker = new Map();
  for (const [watchId, snapshot] of Object.entries(restocksData.stock_now || {})) {
    if (!snapshot.retailer) continue;
    const items = Array.isArray(snapshot.items) ? snapshot.items : [];
    const byMaker = new Map();
    for (const item of items) {
      const maker = item.maker;
      if (!maker || !slugs.has(maker)) continue;
      if (!byMaker.has(maker)) byMaker.set(maker, []);
      byMaker.get(maker).push(item);
    }
    for (const [makerSlug, makerItems] of byMaker.entries()) {
      if (!retailerStockByMaker.has(makerSlug)) retailerStockByMaker.set(makerSlug, []);
      retailerStockByMaker.get(makerSlug).push({ watch_id: watchId, label: snapshot.label, items: makerItems });
    }
  }

  // Sort each maker's retailer groups: most in-stock items first, then label A-Z.
  for (const groups of retailerStockByMaker.values()) {
    groups.sort((a, b) => (b.items.length - a.items.length) || String(a.label).localeCompare(String(b.label)));
  }

  // Build aliasesBySlug: slug -> array of raw alias strings (longest first)
  const aliasesBySlug = new Map();
  for (const [alias, slug] of aliases.entries()) {
    if (!slug) continue;
    if (!aliasesBySlug.has(slug)) aliasesBySlug.set(slug, []);
    aliasesBySlug.get(slug).push(alias);
  }
  for (const [slug, list] of aliasesBySlug.entries()) {
    list.sort((a, b) => b.length - a.length);
  }

  // Reuse the theme head script and favicon from index.html (single source of truth).
  const idxHtml = await readFile(join(ROOT, "map", "index.html"), "utf8");
  const themeScript = (idxHtml.match(/<script>\s*\/\* Themes\.[\s\S]*?<\/script>/) || [])[0];
  // Pages live two levels down, so the theme script's font preloads need root paths.
  const themeScriptAbs = themeScript && themeScript.replace(/(["'])vendor\//g, "$1/vendor/");
  const favicon = (idxHtml.match(/<link rel="(?:icon|apple-touch-icon)"[^>]*>/g) || []).join("\n  ");
  if (!themeScript) { console.error("build-maker-pages: could not extract theme script from index.html"); process.exit(1); }
  // The map's own header (title, Substack link, theme picker), with the site title as a
  // link home instead of the page's h1 (the maker name is the h1 here).
  const headerSrc = (idxHtml.match(/<header class="site-header">[\s\S]*?<\/header>/) || [])[0];
  if (!headerSrc) { console.error("build-maker-pages: could not extract the site header from index.html"); process.exit(1); }
  const header = headerSrc
    .replace('<header class="site-header">', '<header class="site-header maker-header">')
    .replace(/<h1 class="title">([\s\S]*?)<\/h1>/, (_, inner) => '<p class="title">' + (/class="title-link"/.test(inner) ? inner : '<a class="title-link" href="/">' + inner + '</a>') + '</p>');

  const dropsBySlug = new Map();
  for (const d of drops) {
    if (!dropsBySlug.has(d.maker_slug)) dropsBySlug.set(d.maker_slug, []);
    dropsBySlug.get(d.maker_slug).push(d);
  }

  const restocksBySlug = new Map();
  for (const r of allRestocks) {
    if (!restocksBySlug.has(r.maker_slug)) restocksBySlug.set(r.maker_slug, []);
    restocksBySlug.get(r.maker_slug).push(r);
  }

  // Make qtyHistory available to renderPage
  QTY_HISTORY = qtyHistory;
  const qtyHistoryByWatch = qtyHistory;

  const makersDir = join(ROOT, "makers");
  await mkdir(makersDir, { recursive: true });
  for (const m of makers) {
    const dir = join(makersDir, m.slug);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "index.html"), renderPage(m, dropsBySlug.get(m.slug) || [], restocksBySlug.get(m.slug) || [], watchSet, themeScriptAbs, favicon, header, stockNowByMaker, retailerStockByMaker.get(m.slug) || [], aliasesBySlug.get(m.slug) || []), "utf8");
  }

  // Delete generated pages for slugs that no longer exist.
  const onDisk = await readdir(makersDir).catch(() => []);
  for (const name of onDisk) {
    if (!slugs.has(name)) {
      await rm(join(makersDir, name), { recursive: true, force: true });
      console.log(`build-maker-pages: removed makers/${name}/`);
    }
  }

  // Retailer pages
  const retailers = (restocksData.watch || []).filter((w) => w.retailer);
  const retailerIds = retailers.map((w) => w.id);
  const retailersDir = join(ROOT, "retailers");
  await mkdir(retailersDir, { recursive: true });
  for (const w of retailers) {
    const dir = join(retailersDir, w.id);
    await mkdir(dir, { recursive: true });
    const snapshot = (restocksData.stock_now || {})[w.id] || { items: [] };
    await writeFile(join(dir, "index.html"), renderRetailerPage(w, snapshot, themeScriptAbs, favicon, header, makerNames, qtyHistoryByWatch, drops), "utf8");
  }
  // Clean up old retailer directories
  const onDiskRetailers = await readdir(retailersDir).catch(() => []);
  for (const name of onDiskRetailers) {
    if (!retailerIds.includes(name)) {
      await rm(join(retailersDir, name), { recursive: true, force: true });
      console.log(`build-maker-pages: removed retailers/${name}/`);
    }
  }

  const lastmod = makersData.updated || "2026-11-26";
  await writeFile(join(ROOT, "sitemap.xml"), sitemapXml([...slugs].sort(), lastmod, retailerIds), "utf8");

  console.log(`build-maker-pages: wrote ${makers.length} maker page(s), ${retailers.length} retailer page(s), and sitemap.xml`);
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  main().catch((e) => { console.error("build-maker-pages:", e); process.exit(1); });
}
