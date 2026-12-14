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
