/** Shared clamp/validate for Pattern Forge milling recipes. */

export const FAMILIES = ["voronoi", "wave", "guilloche", "cellular", "topo", "dragon", "circuit", "craters"];
export const FINISHES = ["raw", "bronze", "purple", "cobalt", "gold", "teal", "green"];
const FINISH_VOLTAGE = { raw: 0, bronze: 18, purple: 28, cobalt: 42, gold: 56, teal: 72, green: 92 };

export function clamp(n, lo, hi) {
  n = Number(n);
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, n));
}

export function sanitizeText(s, max) {
  s = String(s == null ? "" : s).replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim();
  if (s.length > max) s = s.slice(0, max).trim();
  return s;
}

export function finishFromVoltage(v) {
  v = clamp(v, 0, 110);
  if (v < 12) return "raw";
  if (v < 24) return "bronze";
  if (v < 34) return "purple";
  if (v < 50) return "cobalt";
  if (v < 64) return "gold";
  if (v < 80) return "teal";
  return "green";
}

export function voltageFromFinish(finish) {
  return FINISH_VOLTAGE[finish] != null ? FINISH_VOLTAGE[finish] : 0;
}

export function extractJson(text) {
  if (text && typeof text === "object") return text;
  const s = String(text || "");
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(s.slice(start, end + 1)); } catch { return null; }
}

export function validateRecipe(input, fallbackSeed) {
  const src = input && typeof input === "object" ? input : {};
  const seed = (src.seed >>> 0) || (fallbackSeed >>> 0) || 1;
  const family = FAMILIES.includes(src.family) ? src.family : FAMILIES[seed % FAMILIES.length];
  let voltage = src.voltage != null ? clamp(src.voltage, 0, 110) : voltageFromFinish(src.finish);
  let finish = FINISHES.includes(src.finish) ? src.finish : finishFromVoltage(voltage);
  if (src.finish && FINISHES.includes(src.finish) && src.voltage == null) voltage = voltageFromFinish(finish);
  const twoTone = src.twoTone === true || src.twoTone === "true" || src.twoTone === 1;
  const accent = src.accentVoltage != null ? clamp(src.accentVoltage, 0, 110) : (twoTone ? Math.max(0, voltage - 24) : voltage);
  return {
    family,
    depth: clamp(src.depth != null ? src.depth : 0.55, 0.12, 1),
    spacing: clamp(src.spacing != null ? src.spacing : 0.48, 0.18, 1),
    twist: clamp(src.twist != null ? src.twist : 0, -1, 1),
    scale: clamp(src.scale != null ? src.scale : 1, 0.45, 1.7),
    finish,
    voltage: Math.round(voltage),
    twoTone,
    accentVoltage: Math.round(accent),
    model: sanitizeText(src.model, 36) || "Shop Pen",
    note: sanitizeText(src.note, 160) || "Keep the step-over honest.",
    price: sanitizeText(src.price, 42) || "$377 + tariffs",
    drop: sanitizeText(src.drop, 56) || "1 of 1 · sold out in 0.4s",
    stamp: sanitizeText(src.stamp, 24) || "GRAIL CERTIFIED",
    seed
  };
}

export const SYSTEM_PROMPT = `You design playful CNC milling recipes for slim titanium pens with deep pocket cuts.
Return ONLY compact JSON with keys:
family (voronoi|wave|guilloche|cellular|topo|dragon|circuit|craters),
depth (0.12-1), spacing (0.18-1), twist (-1 to 1), scale (0.45-1.7),
finish (raw|bronze|purple|cobalt|gold|teal|green), voltage (0-110),
twoTone (boolean), accentVoltage (0-110),
model (pretentious boutique drop name),
note (witty maker roast or hype blurb under 140 chars),
price (fake tag like "$377 + tariffs"),
drop (fake scarcity line),
stamp (short stamp like "SOLD OUT IN 0.4s" or "GRAIL CERTIFIED").
Humor is encouraged. No markdown.`;
