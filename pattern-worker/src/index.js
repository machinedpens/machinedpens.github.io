/**
 * Pattern Forge Worker: prompt -> milling recipe via Workers AI.
 * Isolated from push-worker. CORS + in-memory rate limit.
 */
import { extractJson, sanitizeText, validateRecipe, SYSTEM_PROMPT } from "./recipe.js";

const MODEL = "@cf/ibm-granite/granite-4.0-h-micro";
const MAX_PROMPT = 280;
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 8;
const hits = new Map();

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || "https://machinedpens.github.io")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = allowedOrigins(env);
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  if (origin && (allowed.includes(origin) || local)) {
    return {
      "Access-Control-Allow-Origin": origin,
      Vary: "Origin",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400"
    };
  }
  return { Vary: "Origin" };
}

function json(data, status, extra) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra }
  });
}

function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For") || "unknown";
}

function rateLimited(ip) {
  const now = Date.now();
  const row = hits.get(ip) || [];
  const recent = row.filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 2000) {
    for (const [k, v] of hits) {
      if (!v.length || now - v[v.length - 1] > WINDOW_MS) hits.delete(k);
    }
  }
  return false;
}

function readModelText(result) {
  if (!result) return "";
  if (typeof result === "string") return result;
  if (typeof result.response === "string") return result.response;
  if (result.result && typeof result.result.response === "string") return result.result.response;
  return JSON.stringify(result);
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const url = new URL(request.url);
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      return json({ ok: true, service: "pattern-forge" }, 200, cors);
    }

    if (request.method !== "POST" || url.pathname !== "/recipe") {
      return json({ error: "not_found" }, 404, cors);
    }

    const origin = request.headers.get("Origin");
    if (origin && !cors["Access-Control-Allow-Origin"]) {
      return json({ error: "origin_not_allowed" }, 403, cors);
    }

    if (rateLimited(clientIp(request))) {
      return json({ error: "rate_limited" }, 429, { ...cors, "Retry-After": "60" });
    }

    let body;
    try { body = await request.json(); } catch { return json({ error: "bad_json" }, 400, cors); }
    const prompt = sanitizeText(body && body.prompt, MAX_PROMPT);
    if (!prompt) return json({ error: "empty_prompt" }, 400, cors);

    if (!env.AI) return json({ error: "ai_unbound" }, 503, cors);

    try {
      const result = await env.AI.run(MODEL, {
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: prompt }
        ],
        max_tokens: 180,
        temperature: 0.6
      });
      const parsed = extractJson(readModelText(result));
      if (!parsed) return json({ error: "bad_model_json" }, 502, cors);
      const recipe = validateRecipe(parsed);
      return json({ ok: true, source: "workers", model: MODEL, recipe }, 200, cors);
    } catch (err) {
      const msg = String(err && err.message ? err.message : err);
      const quota = /429|quota|neuron|rate limit|capacity/i.test(msg);
      return json({ error: quota ? "quota" : "ai_error" }, quota ? 429 : 502, cors);
    }
  }
};
