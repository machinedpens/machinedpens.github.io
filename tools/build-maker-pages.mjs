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
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DOMAIN = "https://machinedpens.github.io";
const VERSION = "20261203b";
const STILL_IMAGE = `${DOMAIN}/maker-map-still.png`;

// --- display helpers (mirror map.js wording) --------------------------------
const COUNTRY_NAMES = {
  US: "United States", CA: "Canada", EU: "Europe", UK: "United Kingdom",
  GB: "United Kingdom", JP: "Japan", ZA: "South Africa", AU: "Australia",
  NZ: "New Zealand", PH: "Philippines", AL: "Albania", AD: "Andorra",
  AT: "Austria", BY: "Belarus", BE: "Belgium", BA: "Bosnia and Herzegovina",
  BG: "Bulgaria", HR: "Croatia", CY: "Cyprus", CZ: "Czechia", DK: "Denmark",
  EE: "Estonia", FI: "Finland", FR: "France", DE: "Germany", GR: "Greece",
  HU: "Hungary", IS: "Iceland", IE: "Ireland", IT: "Italy", XK: "Kosovo",
  LV: "Latvia", LI: "Liechtenstein", LT: "Lithuania", LU: "Luxembourg",
  MT: "Malta", MD: "Moldova", MC: "Monaco", ME: "Montenegro", NL: "Netherlands",
  MK: "North Macedonia", NO: "Norway", PL: "Poland", PT: "Portugal",
  RO: "Romania", SM: "San Marino", RS: "Serbia", SK: "Slovakia", SI: "Slovenia",
  ES: "Spain", SE: "Sweden", CH: "Switzerland", UA: "Ukraine", VA: "Vatican City",
  unknown: "Location unknown",
};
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
const LIFECYCLE_LABELS = { upcoming: "Upcoming", past: "Past", cancelled: "Cancelled", postponed: "Postponed" };
const TYPE_DISPLAY = { release: "Release", restock: "Restock", preorder: "Pre-order", kickstarter: "Kickstarter" };

function dropBucket(d, now) {
  if (d.lifecycle === "cancelled") return "cancelled";
  if (d.lifecycle === "postponed") return "postponed";
  if (d.lifecycle === "past") return "past";
  // upcoming, but expired by ends_at -> past (time passing)
  if (d.ends_at && Date.parse(d.ends_at) < now) return "past";
  return "upcoming";
}

function fmtInstant(s) {
  if (!s) return null;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return s; // keep the stored string if unparseable
  try { return new Date(s).toISOString(); } catch { return s; }
}

function renderDrop(d) {
  const rows = [];
  rows.push(`<span class="d-type">${esc(TYPE_DISPLAY[d.drop_type] || d.drop_type)}</span>`);
  rows.push(`<span class="d-status">${esc(STATUS_LABELS[d.status] || d.status)}</span>`);
  rows.push(`<span class="d-lifecycle">${esc(LIFECYCLE_LABELS[d.lifecycle] || d.lifecycle)}</span>`);
  if (d.starts_at) rows.push(`<span class="d-field">Starts <time datetime="${esc(d.starts_at)}">${esc(d.starts_at)}</time></span>`);
  if (d.ends_at) rows.push(`<span class="d-field">Ends <time datetime="${esc(d.ends_at)}">${esc(d.ends_at)}</time></span>`);
  if (d.timezone) rows.push(`<span class="d-field">Zone ${esc(d.timezone)}</span>`);
  if (d.date_text) rows.push(`<span class="d-field">"${esc(d.date_text)}"</span>`);
  if (d.prices && d.prices.length) {
    for (const p of d.prices) {
      rows.push(`<span class="d-field">${esc(p.amount)} ${esc(p.currency)}${p.label ? ` (${esc(p.label)})` : ""}</span>`);
    }
  }
  if (d.price_note) rows.push(`<span class="d-field">${esc(d.price_note)}</span>`);
  if (d.official_url) rows.push(`<a class="d-link" href="${esc(d.official_url)}">Official page</a>`);
  if (d.source_url) rows.push(`<a class="d-link" href="${esc(d.source_url)}">Source</a>`);
  return `<li>${rows.join("")}</li>`;
}

function dropsSection(title, drops, now) {
  if (!drops.length) return "";
  const items = drops.map((d) => renderDrop(d)).join("\n");
  return `<section class="maker-section"><h2>${title}</h2><ul class="drop-list">\n${items}\n</ul></section>`;
}

function renderPage(m, drops, themeScript, favicon) {
  const now = Date.now();
  const byBucket = { upcoming: [], past: [], cancelled: [], postponed: [] };
  for (const d of drops) byBucket[dropBucket(d, now)].push(d);
  for (const k of Object.keys(byBucket)) {
    byBucket[k].sort((a, b) => (a.starts_at || "").localeCompare(b.starts_at || "") || (a.product_name || "").localeCompare(b.product_name || ""));
  }

  const loc = locationLine(m);
  const hasUpcoming = byBucket.upcoming.length > 0;
  const description = `${m.name} in ${loc || "an unknown location"} — a machined pen maker on the Maker Map.` +
    (hasUpcoming ? ` Upcoming drop: ${byBucket.upcoming[0].product_name}.` : "");

  const specs = [
    ["Mechanisms", (m.mechanisms || []).map(attrLabel).join(", ")],
    ["Materials", (m.materials || []).map(attrLabel).join(", ")],
    ["Pen types", (m.pen_types || []).map((t) => TYPE_LABELS[t] || t).join(", ")],
    ["Price", priceText(m)],
    ["Shop founded", foundedDisplay(m)],
  ].filter(([, v]) => v && v.length).map(([k, v]) => `<li><strong>${k}:</strong> ${esc(v)}</li>`).join("\n");

  const links = [];
  if (m.website) links.push(`<a class="maker-link" href="${esc(m.website)}">Website</a>`);
  if (m.in_maker_index && m.maker_index_url) links.push(`<a class="maker-link" href="${esc(m.maker_index_url)}">Read my Maker Index post</a>`);
  const linksHtml = links.length ? `<section class="maker-section"><h2>Links</h2><p>${links.join(" · ")}</p></section>` : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(m.name)} · Machined Pens Maker Map</title>
  <meta name="description" content="${esc(description)}">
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
  <style>
    body.maker-page { margin: 0; background: var(--paper); color: var(--ink); font: 16px/1.5 var(--font); }
    .maker-wrap { max-width: 760px; margin: 0 auto; padding: 2rem 1.25rem 4rem; }
    .maker-wrap h1 { font-size: 2rem; line-height: 1.15; margin: 0 0 .25rem; }
    .maker-loc { color: var(--ink-2); margin: 0 0 1.5rem; }
    .maker-section { margin: 1.75rem 0; padding-top: 1.25rem; border-top: 1px solid var(--line); }
    .maker-section h2 { font-size: 1.15rem; margin: 0 0 .75rem; }
    .maker-section ul { margin: .5rem 0; padding-left: 1.1rem; }
    .drop-list { list-style: none; padding-left: 0 !important; }
    .drop-list li { padding: .6rem 0; border-bottom: 1px solid var(--line); display: flex; flex-wrap: wrap; gap: .25rem .9rem; }
    .drop-list .d-type { font-weight: 600; }
    .d-status { color: var(--accent); }
    .d-field { color: var(--ink-2); }
    .d-link { color: var(--accent); }
    .maker-link { color: var(--accent); }
    .maker-back { display: inline-block; margin-top: 2rem; color: var(--accent); }
  </style>
</head>
<body class="maker-page">
  <main class="maker-wrap">
    <h1>${esc(m.name)}</h1>
    <p class="maker-loc">${esc(loc)}</p>

    ${dropsSection("Upcoming drops", byBucket.upcoming, now)}
    ${dropsSection("Past drops", byBucket.past, now)}
    ${dropsSection("Cancelled", byBucket.cancelled, now)}
    ${dropsSection("Postponed", byBucket.postponed, now)}

    <section class="maker-section"><h2>About</h2><ul>
${specs}
    </ul></section>

    ${linksHtml}

    <a class="maker-back" href="/?maker=${esc(m.slug)}">Back to the map</a>
  </main>
</body>
</html>
`;
}

function sitemapXml(slugs, lastmod) {
  const urls = [`<url><loc>${DOMAIN}/</loc><lastmod>${lastmod}</lastmod><changefreq>weekly</changefreq><priority>1.0</priority></url>`];
  for (const slug of slugs) {
    urls.push(`<url><loc>${DOMAIN}/makers/${esc(slug)}/</loc><lastmod>${lastmod}</lastmod><changefreq>weekly</changefreq><priority>0.7</priority></url>`);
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
  if (slugs.size !== makers.length) {
    console.error("build-maker-pages: duplicate slug in makers.json");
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

  // Reuse the theme head script and favicon from index.html (single source of truth).
  const idxHtml = await readFile(join(ROOT, "index.html"), "utf8");
  const themeScript = (idxHtml.match(/<script>\s*\/\* Themes\.[\s\S]*?<\/script>/) || [])[0];
  const favicon = (idxHtml.match(/<link rel="icon"[^>]*>/) || [])[0];
  if (!themeScript) { console.error("build-maker-pages: could not extract theme script from index.html"); process.exit(1); }

  const dropsBySlug = new Map();
  for (const d of drops) {
    if (!dropsBySlug.has(d.maker_slug)) dropsBySlug.set(d.maker_slug, []);
    dropsBySlug.get(d.maker_slug).push(d);
  }

  const makersDir = join(ROOT, "makers");
  await mkdir(makersDir, { recursive: true });
  for (const m of makers) {
    const dir = join(makersDir, m.slug);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "index.html"), renderPage(m, dropsBySlug.get(m.slug) || [], themeScript, favicon), "utf8");
  }

  // Delete generated pages for slugs that no longer exist.
  const onDisk = await readdir(makersDir).catch(() => []);
  for (const name of onDisk) {
    if (!slugs.has(name)) {
      await rm(join(makersDir, name), { recursive: true, force: true });
      console.log(`build-maker-pages: removed makers/${name}/`);
    }
  }

  const lastmod = makersData.updated || "2026-11-26";
  await writeFile(join(ROOT, "sitemap.xml"), sitemapXml([...slugs].sort(), lastmod), "utf8");

  console.log(`build-maker-pages: wrote ${makers.length} maker page(s) and sitemap.xml`);
}

main().catch((e) => { console.error("build-maker-pages:", e); process.exit(1); });
