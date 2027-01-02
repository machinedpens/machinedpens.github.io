// Builds the machinedpensHQ homepage (index.html) at build time from tools/homepage/template.html.
import { readFile, writeFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stockCount } from "./homepage-stock-count.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = async (p) => JSON.parse(await readFile(join(ROOT, p), "utf8"));
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const TZ = "America/New_York";
const timeFmt = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: TZ });
const weekdayFmt = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: TZ });
const monthDayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: TZ });
const clean = (s) => String(s).replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();

const CURRENCY_SYMBOL = { USD: "$", EUR: "€", GBP: "£", CAD: "CA$", AUD: "A$", JPY: "¥" };

function priceLabel(drop) {
  const p = Array.isArray(drop.prices) ? drop.prices[0] : null;
  if (!p || typeof p.amount !== "number" || !Number.isFinite(p.amount)) return "";
  const cur = p.currency ? (CURRENCY_SYMBOL[p.currency] || `${p.currency} `) : "";
  const n = Number.isInteger(p.amount)
    ? p.amount.toLocaleString("en-US")
    : p.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${cur}${n}`;
}

function startLabel(iso, now) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t);
  const day = (t - now) > 7 * 86400000 ? monthDayFmt.format(d) : weekdayFmt.format(d);
  return `${clean(day)} ${clean(timeFmt.format(d))} ET`;
}

function isLive(drop, now) {
  if (drop.lifecycle === "live") return true;
  const s = Date.parse(drop.starts_at);
  const e = drop.ends_at ? Date.parse(drop.ends_at) : NaN;
  return Number.isFinite(s) && s <= now && Number.isFinite(e) && e > now;
}

function pickDrops(drops, makersBySlug, shopIds, now) {
  const base = (drops || []).filter((d) => {
    if (!d || d.status !== "confirmed" || !d.approved_at) return false;
    if (d.private || d.restricted) return false;
    const maker = makersBySlug.get(d.maker_slug);
    if (!maker || maker.private || maker.restricted) return false;
    if (d.retailer_id && !shopIds.has(d.retailer_id)) return false;
    return true;
  });
  const live = base.filter((d) => isLive(d, now));
  const upcoming = base
    .filter((d) => d.lifecycle === "upcoming" && Date.parse(d.starts_at) > now)
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  return { live, upcoming };
}

// Returns the card's existing eyebrow span (with its clock svg) verbatim.
function eyebrowOf(inner) {
  const open = inner.indexOf('<span class="eyebrow"');
  if (open < 0) return "";
  const re = /<span\b|<\/span>/g;
  re.lastIndex = open;
  let depth = 0;
  for (let m = re.exec(inner); m; m = re.exec(inner)) {
    depth += m[0] === "</span>" ? -1 : 1;
    if (depth === 0) return inner.slice(open, m.index + m[0].length);
  }
  return "";
}

function dropsCardInner(eyebrow, { live, upcoming }, makerName, shopCount, now) {
  const lines = [];
  if (eyebrow) lines.push(eyebrow);

  if (upcoming.length === 0 && live.length === 0) {
    lines.push(`<span class="primary empty">Watching ${shopCount} shops</span>`);
    return `\n  ${lines.join("\n  ")}\n`;
  }

  const n = upcoming.length;
  lines.push(`<span class="primary stock"><b>${n}</b><span class="unit">upcoming ${n === 1 ? "drop" : "drops"}</span></span>`);

  let foot;
  if (live.length) {
    foot = `Live now · ${esc(makerName(live[0]))}`;
  } else {
    const d = upcoming[0];
    foot = [makerName(d), startLabel(d.starts_at, now), priceLabel(d)].filter(Boolean)  .map(esc).map((x) => `<span class="nw">${x}</span>`).join(" · ");
  }
  lines.push(`<span class="card-foot drops-foot">${foot}</span>`);
  return `\n  ${lines.join("\n  ")}\n`;
}

function applyDropsCard(html, buildInner) {
  const open = /<a\b[^>]*data-card="drops"[^>]*>/i.exec(html);
  if (!open) return html;
  const start = open.index + open[0].length;
  const end = html.indexOf("</a>", start);
  if (end < 0) return html;
  return html.slice(0, start) + buildInner(html.slice(start, end)) + html.slice(end);
}

// --- Substack latest post ---------------------------------------------------

const SUBSTACK_FEED = "https://machinedpens.substack.com/feed";
const SUBSTACK_CACHE = "data/homepage-substack.json";
const SUBSTACK_DEFAULT = { title: "Machined Pens on Substack", url: "https://machinedpens.substack.com" };

const NAMED_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  mdash: "—", ndash: "–", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  copy: "©", reg: "®", trade: "™", middot: "·", bull: "•", times: "×",
};

function decodeEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => {
      const n = parseInt(h, 16);
      try { return String.fromCodePoint(n); } catch { return m; }
    })
    .replace(/&#(\d+);/g, (m, d) => {
      const n = parseInt(d, 10);
      try { return String.fromCodePoint(n); } catch { return m; }
    })
    .replace(/&([a-z][a-z0-9]*);/gi, (m, name) => {
      const k = name.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, k) ? NAMED_ENTITIES[k] : m;
    });
}

// Returns the raw inner text of the first <tag>…</tag> (attributes allowed), "" if missing.
function tagRaw(xml, tag) {
  const plain = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, "i").exec(xml);
  if (plain) return plain[1];
  const withAttrs = new RegExp(`<${tag}\\s[^>]*[^/>]>([\\s\\S]*?)<\\/${tag}>`, "i").exec(xml);
  return withAttrs ? withAttrs[1] : "";
}

function stripCdata(raw) {
  const m = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(raw);
  return m ? m[1] : raw;
}

function parseFirstItem(xml) {
  const item = /<item\b[^>]*>([\s\S]*?)<\/item>/i.exec(xml);
  if (!item) return null;
  const inner = item[1];
  const title = clean(decodeEntities(stripCdata(tagRaw(inner, "title"))));
  const link = clean(decodeEntities(stripCdata(tagRaw(inner, "link"))));
  if (!title || !/^https?:\/\//i.test(link)) return null;
  return { title, url: link };
}

async function loadSubstack() {
  const offline = process.env.HOMEPAGE_OFFLINE === "1";

  if (!offline) {
    try {
      const res = await fetch(SUBSTACK_FEED, {
        signal: AbortSignal.timeout(8000),
        headers: {
          accept: "application/rss+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.7",
          "user-agent": "machinedpensHQ-homepage-build/1.0",
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const post = parseFirstItem(await res.text());
      if (!post) throw new Error("no usable <item> in feed");
      const json = { title: post.title, url: post.url, fetched_at: new Date().toISOString() };
      try {
        await writeFile(join(ROOT, SUBSTACK_CACHE), JSON.stringify(json, null, 2) + "\n");
      } catch (e) {
        console.warn(`build-homepage: could not write Substack cache (${e?.message || e})`);
      }
      return { post, source: "feed" };
    } catch (e) {
      console.warn(`build-homepage: Substack feed unavailable (${e?.message || e}); falling back to cache`);
    }
  }

  try {
    const cached = await readJson(SUBSTACK_CACHE);
    if (cached && cached.title && typeof cached.url === "string" && /^https?:\/\//i.test(cached.url)) {
      return { post: { title: clean(cached.title), url: cached.url.trim() }, source: offline ? "cache (offline)" : "cache" };
    }
  } catch { /* no cache or unreadable: use default */ }

  return { post: { ...SUBSTACK_DEFAULT }, source: "default" };
}

// Finds the inner bounds of the first element matching openRe (span, with nesting handled).
function spanContentBounds(html, openRe) {
  const open = openRe.exec(html);
  if (!open) return null;
  const start = open.index + open[0].length;
  const re = /<span\b|<\/span>/gi;
  re.lastIndex = start;
  let depth = 1;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[0] === "</span>") {
      depth -= 1;
      if (depth === 0) return { start, end: m.index };
    } else {
      depth += 1;
    }
  }
  return null;
}

function applySubstackCard(html, post) {
  const open = /<a\b[^>]*data-card="substack"[^>]*>/i.exec(html);
  if (!open) return html;

  let tag = open[0];
  if (/\shref\s*=/i.test(tag)) tag = tag.replace(/\shref\s*=\s*"[^"]*"/i, ` href="${esc(post.url)}"`);
  else tag = tag.replace(/^<a\b/i, `<a href="${esc(post.url)}"`);

  let out = html.slice(0, open.index) + tag + html.slice(open.index + open[0].length);

  const bounds = spanContentBounds(out, /<span\s+class="primary article"[^>]*>/i);
  if (bounds) out = out.slice(0, bounds.start) + esc(post.title) + out.slice(bounds.end);

  return out;
}

async function main() {
  let html = await readFile(join(ROOT, "tools/homepage/template.html"), "utf8");
  const makers = (await readJson("makers.json")).makers;
  const rest = await readJson("data/restocks.json");
  const dirs = new Set(await readdir(join(ROOT, "retailers")));
  const shops = (rest.watch || []).filter((w) => w.retailer && !w.private && !w.restricted && !String(w.id).startsWith("private-") && dirs.has(w.id));
  const stock = await stockCount();

  const drops = (await readJson("data/drops.json").catch(() => ({ drops: [] }))).drops || [];
  const makersBySlug = new Map(makers.map((m) => [m.slug ?? m.id, m]));
  const shopIds = new Set(shops.map((w) => w.id));
  const now = Date.now();
  const picked = pickDrops(drops, makersBySlug, shopIds, now);
  const makerName = (d) => {
    const m = makersBySlug.get(d.maker_slug);
    return m?.name || m?.slug || d.maker_slug || "";
  };

  const substack = await loadSubstack().catch(() => ({ post: { ...SUBSTACK_DEFAULT }, source: "default" }));

  html = html.replace("70 Makers · 20 Shops", `${makers.length} Makers · ${shops.length} Shops`);
  html = html.replace("<b>1,507</b>", `<b>${stock.toLocaleString("en-US")}</b>`);
  html = html.replace("20 retailers · live", `${shops.length} retailers · live`);
  html = applyDropsCard(html, (cardInner) =>
    dropsCardInner(eyebrowOf(cardInner), picked, makerName, shops.length, now)
  );
  html = applySubstackCard(html, substack.post);

  const out = join(ROOT, "index.html");
  const prev = existsSync(out) ? await readFile(out, "utf8") : null;
  if (prev !== html) await writeFile(out, html);
  console.log(`build-homepage: ${makers.length} makers, ${shops.length} shops, ${stock} in stock, ${picked.upcoming.length} upcoming drops, ${picked.live.length} live, substack: "${substack.post.title}" (${substack.source})`);
}

main().catch((e) => { console.error(e); process.exit(1); });
