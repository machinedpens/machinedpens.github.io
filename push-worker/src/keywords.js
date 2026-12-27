/**
 * Keyword rules for maker alerts (server side).
 *
 * Stored on the subscription record as
 *   keywords: { [makerSlug]: { only: string[], skip: string[] } }
 * Missing field / missing maker / both lists empty = all pens for that maker.
 * The older plain-list shape { [makerSlug]: string[] } is read as "only" words.
 *
 * Rules (same as keyword-match.js on the site):
 * - no "only" words: every pen counts; any "only" word matches
 * - a pen matching any "skip" word never alerts (skip wins)
 * - capitals, spaces and hyphens (and dash characters) are ignored
 */

export const KW_MAX_WORDS = 5;
export const KW_MIN_LEN = 2;
export const KW_MAX_LEN = 30;
const STRIP_RE = /[\s\-\u00AD\u2010-\u2015\u2212]/g;
const SLUG_RE = /^[a-z0-9-]{1,60}$/;

export function kwNormalize(s) {
  return String(s == null ? "" : s).toLowerCase().replace(STRIP_RE, "");
}

function cleanWord(s) {
  return String(s == null ? "" : s).replace(/\s+/g, " ").trim();
}

// Lenient clean for stored/received lists: drops bad entries, dedupes, caps at 5.
function cleanList(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const raw of list) {
    if (typeof raw !== "string") continue;
    const w = cleanWord(raw);
    const k = kwNormalize(w);
    if (k.length < KW_MIN_LEN || w.length > KW_MAX_LEN) continue;
    if (out.some((x) => kwNormalize(x) === k)) continue;
    out.push(w);
    if (out.length >= KW_MAX_WORDS) break;
  }
  return out;
}

export function readRule(value) {
  const rule = { only: [], skip: [] };
  if (Array.isArray(value)) {
    rule.only = cleanList(value);
  } else if (value && typeof value === "object") {
    rule.only = cleanList(value.only);
    rule.skip = cleanList(value.skip);
    rule.only = rule.only.filter((w) => !rule.skip.some((s) => kwNormalize(s) === kwNormalize(w)));
  }
  return rule;
}

export function ruleIsAll(rule) {
  const r = readRule(rule);
  return r.only.length === 0 && r.skip.length === 0;
}

function hit(name, words) {
  const n = kwNormalize(name);
  return words.some((w) => n.indexOf(kwNormalize(w)) !== -1);
}

export function penPasses(name, rule) {
  const r = readRule(rule);
  if (hit(name, r.skip)) return false;
  if (r.only.length && !hit(name, r.only)) return false;
  return true;
}

// Stored keywords -> normalized map (drops empty rules and bad slugs).
export function readStoredKeywords(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const slug of Object.keys(value)) {
    if (!SLUG_RE.test(slug)) continue;
    const r = readRule(value[slug]);
    if (!ruleIsAll(r)) out[slug] = r;
  }
  return out;
}

// Strict validation of a /subscribe "keywords" value.
// Returns { error } or { keywords } (normalized; {} = clear all).
export function validateKeywordsInput(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "invalid keywords" };
  const out = {};
  const slugs = Object.keys(value);
  if (slugs.length > 100) return { error: "invalid keywords" };
  for (const slug of slugs) {
    if (!SLUG_RE.test(slug)) return { error: "invalid keywords" };
    const v = value[slug];
    let only, skip;
    if (Array.isArray(v)) { only = v; skip = []; }
    else if (v && typeof v === "object") { only = v.only === undefined ? [] : v.only; skip = v.skip === undefined ? [] : v.skip; }
    else return { error: "invalid keywords" };
    for (const list of [only, skip]) {
      if (!Array.isArray(list) || list.length > KW_MAX_WORDS) return { error: "invalid keywords" };
      for (const w of list) {
        if (typeof w !== "string") return { error: "invalid keywords" };
        const c = cleanWord(w);
        if (kwNormalize(c).length < KW_MIN_LEN || c.length > KW_MAX_LEN) return { error: "invalid keywords" };
      }
    }
    const r = readRule({ only, skip });
    if (!ruleIsAll(r)) out[slug] = r;
  }
  return { keywords: out };
}

// Rule for a maker on a record, or null when the subscriber has no words for it.
export function ruleForRecord(record, maker) {
  if (!record || !record.keywords) return null;
  const all = readStoredKeywords(record.keywords);
  return all[maker] || null;
}
