export const TIER_NAMES = ["public", "friend", "admin"];

export const DEFAULT_CONFIG = {
  v: 2,
  tiers: {
    public: { maxMakers: 5 },
    friend: { maxMakers: 10 },
    admin: { maxMakers: 70 },
  },
  keyTtlDays: { public: 30, friend: 30, admin: 30 },
  fast: { enabled: false, watches: ["autmog"] },
};

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactlyKeys(obj, keys) {
  const actual = Object.keys(obj);
  return actual.length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(obj, k));
}

export function validateConfig(input) {
  if (!isPlainObject(input)) return { error: "invalid config" };
  if (input.v !== 2) return { error: "invalid config" };
  if (!isPlainObject(input.tiers) || !hasExactlyKeys(input.tiers, TIER_NAMES)) return { error: "invalid config" };
  for (const tier of TIER_NAMES) {
    const t = input.tiers[tier];
    if (!isPlainObject(t)) return { error: "invalid config" };
    if (!Number.isInteger(t.maxMakers) || t.maxMakers < 1 || t.maxMakers > 70) return { error: "invalid config" };
  }
  if (!isPlainObject(input.keyTtlDays) || !hasExactlyKeys(input.keyTtlDays, TIER_NAMES)) return { error: "invalid config" };
  for (const tier of TIER_NAMES) {
    const days = input.keyTtlDays[tier];
    if (!Number.isInteger(days) || days < 0 || days > 365) return { error: "invalid config" };
  }
  if (!isPlainObject(input.fast)) return { error: "invalid config" };
  if (typeof input.fast.enabled !== "boolean") return { error: "invalid config" };
  if (!Array.isArray(input.fast.watches) || input.fast.watches.length > 3) return { error: "invalid config" };
  const seen = new Set();
  for (const watch of input.fast.watches) {
    if (typeof watch !== "string" || !/^[a-z0-9-]{1,40}$/.test(watch)) return { error: "invalid config" };
    if (seen.has(watch)) return { error: "invalid config" };
    seen.add(watch);
  }
  const config = {
    v: 2,
    tiers: {
      public: { maxMakers: input.tiers.public.maxMakers },
      friend: { maxMakers: input.tiers.friend.maxMakers },
      admin: { maxMakers: input.tiers.admin.maxMakers },
    },
    keyTtlDays: {
      public: input.keyTtlDays.public,
      friend: input.keyTtlDays.friend,
      admin: input.keyTtlDays.admin,
    },
    fast: { enabled: input.fast.enabled, watches: [...input.fast.watches] },
  };
  return { config };
}

export function buildAccess(config, tier, expires) {
  return { tier, maxMakers: config.tiers[tier].maxMakers, expires };
}

export function canonKey(str) {
  if (typeof str !== "string") return "";
  const t = str.trim();
  const lower = t.toLowerCase().replace(/[\s-]/g, "");
  if (/^[a-km-np-z2-9]{20}$/.test(lower)) return lower;
  return t;
}

export function formatKey(norm) {
  if (!norm) return "";
  const parts = [];
  for (let i = 0; i < norm.length; i += 5) parts.push(norm.slice(i, i + 5));
  return parts.join("-");
}

export function generateKey() {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  let norm = "";
  for (const b of bytes) norm += alphabet[b & 31];
  return formatKey(norm);
}

export function validateKeyInput(str) {
  if (typeof str !== "string") return false;
  if (!/^[\x21-\x7e]{12,64}$/.test(str)) return false;
  return new Set(str).size >= 6;
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function keyHash(tier, salt, canon) {
  const data = new TextEncoder().encode(`tierkey:${tier}:${salt}:${canon}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return bytesToBase64Url(new Uint8Array(digest));
}

export function generateSalt() {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16)));
}

export function isLive(rec, keys, now) {
  if (!keys) return true;
  if (!rec) return false;
  const tier = rec.tier || "public";
  const ver = rec.kver || 1;
  const t = keys.tiers ? keys.tiers[tier] : null;
  if (!t) return false;
  if (t.version !== ver) return false;
  if (t.expires > 0 && t.expires <= now) return false;
  return true;
}

export function tierLetter(tier) {
  if (tier === "friend") return "f";
  if (tier === "admin") return "a";
  return "p";
}

export function letterTier(letter) {
  if (letter === "f") return "friend";
  if (letter === "a") return "admin";
  return "public";
}

export function keyState(t, now) {
  if (!t) return "unset";
  if (t.expires > 0 && t.expires <= now) return "expired";
  return "active";
}
