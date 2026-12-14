import { DEFAULT_CONFIG, validateConfig } from "./tiers.js";

export const FAST_USER_AGENT = "MachinedPensStockWatch/1.0 (+https://machinedpens.github.io/stock-watch/; stock-availability notifier)";

export const FAST_REGISTRY = {
  autmog: {
    maker: "autmog",
    feed: "https://www.autmog.com/collections/currently-available/products.json?limit=250",
    origin: "https://www.autmog.com",
    pageUrlBase: "https://www.autmog.com",
    exclude: ["pen tray", "pen clips"],
  },
};

export function parseFeed(text) {
  if (typeof text !== "string" || text.trim() === "") return null;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  if (!Array.isArray(data.products)) return null;
  const products = [];
  for (const p of data.products) {
    if (!p || typeof p !== "object" || Array.isArray(p)) return null;
    if (p.id === null || p.id === undefined || p.id === "") return null;
    if (!Array.isArray(p.variants)) return null;
    const variants = [];
    for (const v of p.variants) {
      if (!v || typeof v !== "object" || Array.isArray(v)) return null;
      if (v.id === null || v.id === undefined || v.id === "") return null;
      variants.push({
        id: v.id,
        title: typeof v.title === "string" ? v.title : "",
        available: v.available === true,
      });
    }
    products.push({
      id: p.id,
      handle: typeof p.handle === "string" ? p.handle : "",
      title: typeof p.title === "string" ? p.title : "",
      variants,
    });
  }
  return { products };
}

export function availableSet(products, exclude) {
  const ex = (Array.isArray(exclude) ? exclude : [])
    .map((s) => String(s).toLowerCase())
    .filter(Boolean);
  const out = [];
  const seen = new Set();
  if (!Array.isArray(products)) return out;
  for (const p of products) {
    if (!p || typeof p !== "object") continue;
    const title = String(p.title || "").toLowerCase();
    if (ex.some((x) => title.includes(x))) continue;
    const variants = Array.isArray(p.variants) ? p.variants : [];
    for (const v of variants) {
      if (!v || v.available !== true) continue;
      if (v.id === null || v.id === undefined || v.id === "") continue;
      const id = String(v.id);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  out.sort();
  return out;
}

export function diffRestocks(prevAvail, nowAvail) {
  const prev = new Set((Array.isArray(prevAvail) ? prevAvail : []).map((x) => String(x)));
  const out = [];
  const seen = new Set();
  for (const x of Array.isArray(nowAvail) ? nowAvail : []) {
    const id = String(x);
    if (prev.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function parseRobots(text, uaToken) {
  const groups = [];
  let current = null;
  let currentHasRules = false;
  const ensureGroup = () => {
    if (!current) {
      current = { agents: [], disallow: [], allow: [], crawlDelay: null };
      groups.push(current);
      currentHasRules = false;
    }
    return current;
  };
  const lines = typeof text === "string" ? text.split(/\r?\n/) : [];
  for (const rawLine of lines) {
    const line = rawLine.split("#")[0].trim();
    if (!line) continue;
    const m = /^([^:]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    const field = m[1].trim().toLowerCase();
    const value = m[2].trim();
    if (field === "user-agent") {
      if (!current || currentHasRules) {
        current = { agents: [], disallow: [], allow: [], crawlDelay: null };
        groups.push(current);
        currentHasRules = false;
      }
      if (value) current.agents.push(value.toLowerCase());
    } else if (field === "disallow" || field === "allow" || field === "crawl-delay") {
      ensureGroup();
      currentHasRules = true;
      if (field === "disallow") {
        if (value) current.disallow.push(value);
      } else if (field === "allow") {
        if (value) current.allow.push(value);
      } else {
        const n = Number(value);
        if (Number.isFinite(n) && current.crawlDelay === null) current.crawlDelay = n;
      }
    }
  }
  let token = "*";
  if (typeof uaToken === "string" && uaToken.trim() !== "") {
    token = uaToken.trim().toLowerCase();
    if (token !== "*") token = token.split(/[\s\/;]/)[0];
  }
  const pick = (wanted) => groups.filter((g) => g.agents.includes(wanted));
  let chosen = token === "*" ? pick("*") : pick(token);
  if (chosen.length === 0 && token !== "*") chosen = pick("*");
  const merged = { disallow: [], allow: [], crawlDelay: null };
  for (const g of chosen) {
    merged.disallow.push(...g.disallow);
    merged.allow.push(...g.allow);
    if (merged.crawlDelay === null && g.crawlDelay !== null) merged.crawlDelay = g.crawlDelay;
  }
  return merged;
}

export function robotsAllows(parsed, path) {
  if (!parsed || typeof parsed !== "object") return true;
  let p = typeof path === "string" ? path : String(path || "");
  if (p.includes("://")) {
    try {
      const u = new URL(p);
      p = u.pathname + u.search;
    } catch {}
  }
  if (!p) return true;
  const longest = (rules) => {
    let best = -1;
    if (!Array.isArray(rules)) return best;
    for (const rule of rules) {
      const r = String(rule || "");
      if (!r) continue;
      if (p.startsWith(r) && r.length > best) best = r.length;
    }
    return best;
  };
  const allowLen = longest(parsed.allow);
  const disallowLen = longest(parsed.disallow);
  if (allowLen >= 0 && allowLen >= disallowLen) return true;
  if (disallowLen >= 0) return false;
  return true;
}

export function backoffSeconds(n) {
  const count = Number.isFinite(Number(n)) ? Math.floor(Number(n)) : 1;
  const exp = Math.max(0, count - 1);
  return Math.min(21600, 900 * 2 ** exp);
}

export const etagMap = new Map();
export const FAST_ETAGS = etagMap;

export async function loadConfig(env) {
  try {
    const raw = await env?.SUBS?.get("cfg");
    if (!raw) return { config: DEFAULT_CONFIG, source: "default" };
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    const result = validateConfig(parsed);
    if (!result || result.error) return { config: DEFAULT_CONFIG, source: "default" };
    return { config: result.config, source: "kv" };
  } catch {
    return { config: DEFAULT_CONFIG, source: "default" };
  }
}

export async function sendFastAlert(env, watch, restockVariants, now, state, deps) {
  return { sent: 0, skipped: 0 };
}

function defaultFastState() {
  return {
    rev: 0,
    avail: [],
    lastOk: 0,
    lastHeartbeat: 0,
    pause: { until: 0, n: 0 },
    robots: { checked: 0, ok: true },
    disabled: false,
    alerted: {},
    events: [],
  };
}

function normalizeState(raw) {
  const state = defaultFastState();
  let obj = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return state;
    try {
      obj = JSON.parse(raw);
    } catch {
      return state;
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return state;
  for (const [k, v] of Object.entries(obj)) state[k] = v;
  state.rev = Number.isFinite(Number(obj.rev)) ? Math.floor(Number(obj.rev)) : 0;
  state.avail = Array.isArray(obj.avail) ? obj.avail.map((x) => String(x)) : [];
  state.lastOk = Number.isFinite(Number(obj.lastOk)) ? Number(obj.lastOk) : 0;
  state.lastHeartbeat = Number.isFinite(Number(obj.lastHeartbeat)) ? Number(obj.lastHeartbeat) : 0;
  const pause = obj.pause && typeof obj.pause === "object" ? obj.pause : {};
  state.pause = {
    until: Number.isFinite(Number(pause.until)) ? Number(pause.until) : 0,
    n: Number.isFinite(Number(pause.n)) ? Math.floor(Number(pause.n)) : 0,
  };
  const robots = obj.robots && typeof obj.robots === "object" ? obj.robots : {};
  state.robots = {
    checked: Number.isFinite(Number(robots.checked)) ? Number(robots.checked) : 0,
    ok: robots.ok !== false,
  };
  state.disabled = obj.disabled === true;
  state.alerted =
    obj.alerted && typeof obj.alerted === "object" && !Array.isArray(obj.alerted) ? obj.alerted : {};
  state.events = Array.isArray(obj.events)
    ? obj.events
        .filter((e) => e && typeof e === "object")
        .map((e) => ({
          t: Number.isFinite(Number(e.t)) ? Number(e.t) : 0,
          kind: String(e.kind || "error"),
        }))
        .slice(-10)
    : [];
  return state;
}

function addEvent(state, now, kind) {
  if (!Array.isArray(state.events)) state.events = [];
  state.events.push({ t: now, kind });
  if (state.events.length > 10) state.events = state.events.slice(-10);
}

async function writeState(env, id, state) {
  state.rev = (Number.isFinite(state.rev) ? state.rev : 0) + 1;
  state.events = Array.isArray(state.events) ? state.events.slice(-10) : [];
  await env.SUBS.put(`fast:${id}`, JSON.stringify(state));
}

function getHeader(resp, name) {
  const headers = resp && resp.headers;
  if (!headers) return null;
  if (typeof headers.get === "function") {
    try {
      return headers.get(name);
    } catch {
      return null;
    }
  }
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) return headers[key];
  }
  return null;
}

function parseRetryAfter(resp, now) {
  const raw = getHeader(resp, "retry-after");
  if (raw === null || raw === undefined || raw === "") return 0;
  const secs = Number(raw);
  if (Number.isFinite(secs)) return Math.max(0, Math.floor(secs));
  const when = Date.parse(String(raw));
  if (Number.isFinite(when)) return Math.max(0, Math.floor(when / 1000) - now);
  return 0;
}

function arraysEqual(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function lastTransientErrorAt(state) {
  const events = Array.isArray(state.events) ? state.events : [];
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].kind === "fetch_error" || events[i].kind === "transient_error") return events[i].t;
  }
  return null;
}

function timeoutSignal() {
  try {
    return AbortSignal.timeout(5000);
  } catch {
    return undefined;
  }
}

export async function fastTick(env, now, deps = {}) {
  const safeDeps = deps || {};
  const nowSec = Number.isFinite(Number(now)) ? Math.floor(Number(now)) : Math.floor(Date.now() / 1000);
  const fetchImpl = safeDeps.fetch || globalThis.fetch;
  let config;
  try {
    config = (await loadConfig(env)).config;
  } catch {
    config = DEFAULT_CONFIG;
  }
  if (!config || !config.fast || !config.fast.enabled) return { skipped: "disabled" };
  const watches = Array.isArray(config.fast.watches) ? config.fast.watches : [];
  const results = [];
  for (const id of watches) {
    const watch = FAST_REGISTRY[id];
    if (!watch) {
      results.push({ id, skipped: "unknown_watch" });
      continue;
    }
    let state = null;
    try {
      const raw = await env.SUBS.get(`fast:${id}`);
      state = normalizeState(raw);
      const prevRev = state.rev;
      const prevAvail = [...state.avail];
      if (state.disabled) {
        results.push({ id, skipped: "disabled" });
        continue;
      }
      if (nowSec < state.pause.until) {
        results.push({ id, skipped: "paused" });
        continue;
      }
      let dirty = false;
      if (nowSec - state.robots.checked >= 86400) {
        let robotsResp;
        try {
          robotsResp = await fetchImpl(`${watch.origin}/robots.txt`, {
            headers: { "User-Agent": FAST_USER_AGENT, Accept: "text/plain" },
            signal: timeoutSignal(),
          });
        } catch {
          addEvent(state, nowSec, "robots_error");
          await writeState(env, id, state);
          results.push({ id, skipped: "robots_error" });
          continue;
        }
        let robotsText = "";
        try {
          robotsText =
            robotsResp && typeof robotsResp.text === "function" ? await robotsResp.text() : "";
        } catch {
          robotsText = "";
        }
        const parsedRobots = parseRobots(robotsText, "MachinedPensStockWatch");
        let feedPath = "/collections/currently-available/products.json";
        try {
          const u = new URL(watch.feed);
          feedPath = u.pathname + u.search;
        } catch {}
        const disallowed = !robotsAllows(parsedRobots, feedPath);
        const crawlTooHigh = parsedRobots.crawlDelay !== null && parsedRobots.crawlDelay > 60;
        state.robots.checked = nowSec;
        state.robots.ok = !disallowed && !crawlTooHigh;
        dirty = true;
        if (disallowed || crawlTooHigh) {
          state.disabled = true;
          addEvent(state, nowSec, "robots_disabled");
          await writeState(env, id, state);
          results.push({ id, skipped: "robots_disabled", disabled: true });
          continue;
        }
      }
      let resp;
      try {
        const headers = { "User-Agent": FAST_USER_AGENT, Accept: "application/json" };
        const etag = etagMap.get(id);
        if (etag) headers["If-None-Match"] = etag;
        resp = await fetchImpl(watch.feed, { headers, signal: timeoutSignal() });
      } catch {
        state.pause.until = nowSec + 120;
        const lastErr = lastTransientErrorAt(state);
        const shouldWrite = dirty || lastErr === null || nowSec - lastErr >= 600;
        addEvent(state, nowSec, "fetch_error");
        if (shouldWrite) await writeState(env, id, state);
        results.push({ id, skipped: "fetch_error" });
        continue;
      }
      const status = resp && Number.isFinite(Number(resp.status)) ? Number(resp.status) : 0;
      const cfMitigated = getHeader(resp, "cf-mitigated") !== null;
      if (status === 304) {
        const etag304 = getHeader(resp, "etag");
        if (etag304) etagMap.set(id, etag304);
        const heartbeatDue = nowSec - state.lastHeartbeat >= 3600;
        const needsReset = state.pause.n !== 0;
        if (dirty || heartbeatDue || needsReset) {
          state.pause.n = 0;
          state.lastOk = nowSec;
          if (heartbeatDue) state.lastHeartbeat = nowSec;
          await writeState(env, id, state);
        }
        results.push({ id, status: 304, restocks: [] });
        continue;
      }
      let parsedFeed = null;
      if (status === 200) {
        let feedText = null;
        try {
          feedText = resp && typeof resp.text === "function" ? await resp.text() : null;
        } catch {
          feedText = null;
        }
        parsedFeed = feedText ? parseFeed(feedText) : null;
      }
      const isRefusal =
        status === 401 || status === 403 || status === 429 || cfMitigated || (status === 200 && !parsedFeed);
      if (isRefusal) {
        state.pause.n = (state.pause.n || 0) + 1;
        const backoff = backoffSeconds(state.pause.n);
        const retryAfter = parseRetryAfter(resp, nowSec);
        state.pause.until = nowSec + Math.max(retryAfter, backoff);
        if (state.pause.n >= 5) state.disabled = true;
        addEvent(state, nowSec, "refusal");
        await writeState(env, id, state);
        results.push({ id, status, refused: true, pauseUntil: state.pause.until, disabled: state.disabled });
        continue;
      }
      if (status !== 200) {
        state.pause.until = nowSec + 120;
        const lastErr = lastTransientErrorAt(state);
        const shouldWrite = dirty || lastErr === null || nowSec - lastErr >= 600;
        addEvent(state, nowSec, "transient_error");
        if (shouldWrite) await writeState(env, id, state);
        results.push({ id, status, skipped: "transient_error" });
        continue;
      }
      const etag = getHeader(resp, "etag");
      if (etag) etagMap.set(id, etag);
      const nowAvail = availableSet(parsedFeed.products, watch.exclude);
      const rawRestocks = diffRestocks(prevAvail, nowAvail);
      const isBaseline = prevRev === 0;
      const restocks = isBaseline ? [] : rawRestocks;
      const availChanged = !arraysEqual(prevAvail, nowAvail);
      const heartbeatDue = nowSec - state.lastHeartbeat >= 3600;
      const needsReset = state.pause.n !== 0;
      state.avail = nowAvail;
      state.lastOk = nowSec;
      state.pause.n = 0;
      if (restocks.length > 0) {
        try {
          const sender = safeDeps.sendFastAlert || sendFastAlert;
          await sender(env, watch, restocks, nowSec, state, safeDeps);
        } catch {
          addEvent(state, nowSec, "alert_error");
        }
        if (heartbeatDue) state.lastHeartbeat = nowSec;
        await writeState(env, id, state);
      } else if (availChanged || heartbeatDue || dirty || needsReset) {
        if (heartbeatDue) state.lastHeartbeat = nowSec;
        await writeState(env, id, state);
      }
      results.push({ id, status: 200, restocks, avail: nowAvail, baseline: isBaseline });
    } catch {
      try {
        if (state && env && env.SUBS && typeof env.SUBS.put === "function") {
          addEvent(state, nowSec, "error");
          await writeState(env, id, state);
        }
      } catch {}
      results.push({ id, error: true });
    }
  }
  return { results };
}
