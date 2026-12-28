// Local poll clock for restricted sources. Keys are short slug hashes, never
// slugs or URLs. The Worker can skip KV writes on unchanged polls because this
// file, not KV lastCheck, decides whether a source is due on the next minute.
import { readFileSync, writeFileSync } from "node:fs";

const PRIVATE_POLL_FILE = "private-poll.json";

export function privatePollKey(slug) {
  let h = 0;
  for (const c of String(slug)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return "p" + h.toString(36).slice(0, 5);
}

export function loadPrivatePollState(dir) {
  try {
    const raw = readFileSync(dir + "/" + PRIVATE_POLL_FILE, "utf8");
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export function savePrivatePollState(state, dir) {
  writeFileSync(dir + "/" + PRIVATE_POLL_FILE, JSON.stringify(state));
}

export function privateLocallyDue(src, local, now) {
  const rec = local && local[privatePollKey(src && src.slug)];
  if (!rec || !Number.isFinite(Number(rec.lastCheck)) || Number(rec.lastCheck) <= 0) return true;
  const interval = Math.max(120, Math.floor(Number(src && src.interval) || 120));
  return now - Number(rec.lastCheck) >= interval - 15;
}

export function withLocalCursor(src, local) {
  if (!src || (src.format !== "json-search" && src.format !== "json-api-search")) return src;
  const rec = local && local[privatePollKey(src.slug)];
  if (rec && Number.isInteger(rec.cursor) && rec.cursor >= 0) return { ...src, cursor: rec.cursor };
  return src;
}

export function rememberPrivatePoll(local, src, now, cursorNext) {
  const key = privatePollKey(src.slug);
  const prev = local[key] && typeof local[key] === "object" ? local[key] : {};
  const next = { lastCheck: now };
  if (Number.isInteger(cursorNext) && cursorNext >= 0) next.cursor = cursorNext;
  else if (Number.isInteger(prev.cursor) && prev.cursor >= 0) next.cursor = prev.cursor;
  local[key] = next;
  return local;
}
