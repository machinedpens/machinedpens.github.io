/**
 * Worker module for POST /dashboard/data
 * Private admin dashboard data endpoint.
 */

import { loadSources } from "./private.js";
import {
  ACCESS_FAIL_MAX,
  clientIp,
  ensureKeys,
  loadConfig,
  readAccessFailures,
  readKeys,
  recordAccessFailure,
  resolveTier
} from "./index.js";

const GITHUB_WORKFLOWS_BASE = "https://api.github.com/repos/machinedpens/machinedpens.github.io/actions/workflows";

const GITHUB_HEALTH_WORKFLOWS = [
  { key: "restocks_check", ref: "restocks.yml", fragment: "restocks" },
  { key: "cart_stock_counts", ref: "cart-qty-3h.yml", fragment: "cart" },
  { key: "drops_scan", ref: "drops-scan.yml", fragment: "drop" },
  { key: "build_maker_pages", ref: "build-maker-pages.yml", fragment: "maker" },
  { key: "pages_build_deployment", ref: "423143173", fragment: "pages" },
];

const GOATCOUNTER_BASE = "https://machinedpens.goatcounter.com/api/v0";

function json(data, status = 200, extraHeaders = {}) {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    ...extraHeaders
  };
  return new Response(JSON.stringify(data), { status, headers });
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Vary": "Origin",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400"
    };
  }
  return {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400"
  };
}

async function fetchWorkflowRuns(workflowRef, perPage = 5) {
  try {
    const resp = await fetch(`${GITHUB_WORKFLOWS_BASE}/${encodeURIComponent(workflowRef)}/runs?per_page=${perPage}`, {
      headers: { "User-Agent": "machinedpens-admin-dashboard" }
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

function githubStatus(runs, nameFragment) {
  if (!runs || !Array.isArray(runs.workflow_runs)) {
    return { status: "unknown", detail: "GitHub API unavailable" };
  }
  const run = runs.workflow_runs.find(r => r.status === "completed");
  if (!run) return { status: "unknown", detail: "No finished run found" };
  if (run.conclusion === "success") return { status: "ok", detail: "Last run succeeded" };
  if (run.conclusion === "failure" || run.conclusion === "cancelled") return { status: "problem", detail: `Last run ${run.conclusion}` };
  return { status: "unknown", detail: `Last run ${run.conclusion}` };
}

async function healthFastChecker(env) {
  try {
    const raw = await env.SUBS.get("fast:autmog");
    if (!raw) return { status: "unknown", detail: "No fast checker state" };
    const state = JSON.parse(raw);
    const now = Date.now();
    const hb = state.lastHeartbeat ? now - state.lastHeartbeat * 1000 : Infinity;
    if (state.disabled) return { status: "problem", detail: "Disabled" };
    if (state.pause && state.pause.until && now < state.pause.until * 1000) return { status: "warning", detail: "Paused" };
    const hbHours = hb / 3600000;
    if (hbHours <= 2) return { status: "ok", detail: `Heartbeat ${Math.round(hbHours)}h ago` };
    if (hbHours <= 6) return { status: "warning", detail: `Heartbeat ${Math.round(hbHours)}h ago` };
    return { status: "problem", detail: `Heartbeat ${Math.round(hbHours)}h ago` };
  } catch {
    return { status: "unknown", detail: "Error reading fast checker" };
  }
}

async function healthOneSource(env, src) {
  try {
    const raw = await env.SUBS.get(`psrc:state:${src.slug}`);
    if (!raw) return { status: "unknown", detail: "No state recorded" };
    const state = JSON.parse(raw);
    const now = Date.now();
    if (state.disabled) return { status: "problem", detail: "Disabled" };
    if (state.pauseUntil && now < state.pauseUntil * 1000) return { status: "warning", detail: "Paused" };
    const lastOk = state.lastOk ? now - state.lastOk * 1000 : Infinity;
    const threeHours = 3 * 3600000;
    if (lastOk <= threeHours) return { status: "ok", detail: `Last OK ${Math.round(lastOk / 3600000)}h ago` };
    return { status: "problem", detail: `Last OK ${Math.round(lastOk / 3600000)}h ago` };
  } catch {
    return { status: "unknown", detail: "Error reading restricted source" };
  }
}

async function healthRestrictedSource(env) {
  try {
    const sources = await loadSources(env);
    if (!sources || sources.length === 0) {
      return { status: "unknown", detail: "No restricted sources configured", sources: [] };
    }
    const rows = [];
    for (const src of sources) {
      const label = String(src.name || src.slug || "");
      const h = await healthOneSource(env, src);
      rows.push({ label, status: h.status, detail: h.detail });
    }
    const first = rows[0];
    return { label: first.label, status: first.status, detail: first.detail, sources: rows };
  } catch {
    return { status: "unknown", detail: "Error reading restricted source", sources: [] };
  }
}

async function subscribersSection(env) {
  let total = 0;
  const byTier = { public: 0, friend: 0, admin: 0 };
  const signupByDate = {};
  const retailerCounts = {};
  let subCursor;
  for (;;) {
    const page = await env.SUBS.list({ prefix: "sub:", limit: 1000, cursor: subCursor });
    for (const keyObj of page.keys) {
      total++;
      try {
        const raw = await env.SUBS.get(keyObj.name);
        const rec = raw ? JSON.parse(raw) : null;
        const tier = rec && rec.tier ? rec.tier : "public";
        const t = byTier[tier] !== undefined ? tier : "public";
        byTier[t]++;
        if (rec && rec.created) {
          const d = new Date(Number(rec.created) * 1000);
          if (!isNaN(d.getTime())) {
            const date = d.toISOString().slice(0, 10);
            if (!signupByDate[date]) signupByDate[date] = { public: 0, friend: 0, admin: 0 };
            signupByDate[date][t]++;
          }
        }
        if (rec && Array.isArray(rec.followedRetailers)) {
          for (const r of rec.followedRetailers) {
            if (r == null) continue;
            const name = String(r);
            retailerCounts[name] = (retailerCounts[name] || 0) + 1;
          }
        }
      } catch {
        byTier.public++;
      }
    }
    if (page.list_complete) break;
    subCursor = page.cursor;
    if (!subCursor) break;
  }

  const follows = [];
  let idxCursor;
  for (;;) {
    const page = await env.SUBS.list({ prefix: "idx:", limit: 1000, cursor: idxCursor });
    for (const keyObj of page.keys) {
      const maker = keyObj.name.slice(4);
      try {
        const raw = await env.SUBS.get(keyObj.name);
        const arr = raw ? JSON.parse(raw) : [];
        follows.push({ name: maker, count: Array.isArray(arr) ? arr.length : 0 });
      } catch {
        follows.push({ name: maker, count: 0 });
      }
    }
    if (page.list_complete) break;
    idxCursor = page.cursor;
    if (!idxCursor) break;
  }

  follows.sort((a, b) => b.count - a.count);

  const signup_history = Object.keys(signupByDate).sort().map(date => ({
    date,
    public: signupByDate[date].public,
    friend: signupByDate[date].friend,
    admin: signupByDate[date].admin
  }));

  const retailer_follows = Object.keys(retailerCounts)
    .map(name => ({ name, count: retailerCounts[name] }))
    .sort((a, b) => b.count - a.count);

  return {
    total,
    by_tier: byTier,
    follows,
    signup_history,
    retailer_follows,
    note: "Read-only. No subscriber ids, push endpoints, or push keys returned."
  };
}

async function goatCounterFetch(path, token) {
  try {
    const resp = await fetch(`${GOATCOUNTER_BASE}${path}`, {
      headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" }
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

function breakdown(arr) {
  if (!arr || !Array.isArray(arr)) return [];
  return arr.map(r => ({ name: r.name || r.path || "unknown", count: r.count || 0 }));
}

async function analyticsSection(env, start, end) {
  const token = env.GOATCOUNTER_API_KEY;
  if (!token) {
    return { connected: false };
  }

  const now = new Date();
  let rangeStart, rangeEnd;
  if (start && end) {
    rangeStart = new Date(start);
    rangeEnd = new Date(end);
  } else {
    rangeEnd = new Date(now);
    rangeEnd.setUTCHours(23, 59, 59, 999);
    rangeStart = new Date(rangeEnd);
    rangeStart.setUTCDate(rangeStart.getUTCDate() - 6);
    rangeStart.setUTCHours(0, 0, 0, 0);
  }
  rangeStart.setMinutes(0, 0, 0);
  rangeEnd.setMinutes(0, 0, 0);

  const startStr = rangeStart.toISOString();
  const endStr = rangeEnd.toISOString();

  const [totalRes, hitsRes, browsersRes, systemsRes, locationsRes, languagesRes, sizesRes, campaignsRes, toprefsRes] = await Promise.all([
    goatCounterFetch(`/stats/total?start=${startStr}&end=${endStr}`, token),
    goatCounterFetch(`/stats/hits?start=${startStr}&end=${endStr}&limit=100`, token),
    goatCounterFetch(`/stats/browsers?start=${startStr}&end=${endStr}`, token),
    goatCounterFetch(`/stats/systems?start=${startStr}&end=${endStr}`, token),
    goatCounterFetch(`/stats/locations?start=${startStr}&end=${endStr}`, token),
    goatCounterFetch(`/stats/languages?start=${startStr}&end=${endStr}`, token),
    goatCounterFetch(`/stats/sizes?start=${startStr}&end=${endStr}`, token),
    goatCounterFetch(`/stats/campaigns?start=${startStr}&end=${endStr}`, token),
    goatCounterFetch(`/stats/toprefs?start=${startStr}&end=${endStr}`, token)
  ]);

  const topPages = [];
  const events = [];
  const eventsByPrefix = {};
  const alertOpensByDate = {};

  const hits = hitsRes && Array.isArray(hitsRes.hits) ? [...hitsRes.hits] : [];
  let moreHits = !!(hitsRes && hitsRes.more);
  let hitPages = 0;
  while (moreHits && hits.length && hitPages < 20) {
    const seen = hits.map(h => h.path_id).filter(id => id != null);
    if (!seen.length) break;
    const next = await goatCounterFetch(`/stats/hits?start=${startStr}&end=${endStr}&limit=100&exclude_paths=${encodeURIComponent(seen.join(","))}`, token);
    hitPages++;
    if (!next || !Array.isArray(next.hits) || next.hits.length === 0) break;
    hits.push(...next.hits);
    moreHits = !!next.more;
  }
  if (hits && Array.isArray(hits)) {
    for (const hit of hits) {
      const isEvent = hit.event === true || hit.event === "true";
      if (!isEvent) {
        topPages.push({ path: hit.path || "/", count: hit.count || 0, path_id: hit.path_id });
      } else {
        const eventName = hit.path || hit.event_name || "unknown";
        const prefix = String(eventName).split("/")[0].replace(/-/g, "_");
        eventsByPrefix[prefix] = (eventsByPrefix[prefix] || 0) + (hit.count || 0);
        events.push({ event: eventName, count: hit.count || 0 });
        if (String(eventName).startsWith("push-open/") && Array.isArray(hit.stats)) {
          for (const s of hit.stats) {
            const date = s.day || s.date || "";
            if (!date) continue;
            const val = s.daily != null ? s.daily : (s.weekly != null ? s.weekly : (s.monthly != null ? s.monthly : 0));
            alertOpensByDate[date] = (alertOpensByDate[date] || 0) + (Number(val) || 0);
          }
        }
      }
    }
  }

  return {
    connected: true,
    range: { start: startStr, end: endStr },
    total: totalRes || { total: 0, total_events: 0, total_utc: new Date().toISOString().split("T")[0], stats: [] },
    views_over_time: totalRes && Array.isArray(totalRes.stats) ? totalRes.stats.map(d => ({ date: d.day || d.date || "", count: d.daily ?? d.count ?? 0 })) : [],
    alert_opens_over_time: Object.keys(alertOpensByDate).sort().map(date => ({ date, count: alertOpensByDate[date] })),
    top_pages: topPages,
    events: events,
    events_by_prefix: eventsByPrefix,
    referrers: breakdown(toprefsRes ? toprefsRes.stats : null),
    browsers: breakdown(browsersRes ? browsersRes.stats : null),
    systems: breakdown(systemsRes ? systemsRes.stats : null),
    locations: breakdown(locationsRes ? locationsRes.stats : null),
    languages: breakdown(languagesRes ? languagesRes.stats : null),
    sizes: breakdown(sizesRes ? sizesRes.stats : null),
    campaigns: breakdown(campaignsRes ? campaignsRes.stats : null)
  };
}

async function salesOneSource(env, src) {
  const label = String(src.name || src.slug || "");
  const empty = { sold_out: 0, restock: 0, new: 0, data_window_days: 3, items: [], label };
  try {
    const raw = await env.SUBS.get(`psrc:state:${src.slug}`);
    if (!raw) return empty;
    const state = JSON.parse(raw);
    const recent = Array.isArray(state.recent) ? state.recent : [];
    const counts = { sold_out: 0, restock: 0, new: 0 };
    const items = [];
    const now = Date.now();
    const threeDays = 3 * 24 * 3600000;

    for (const ev of recent) {
      const t = ev.t ? Number(ev.t) * 1000 : 0;
      if (now - t > threeDays) continue;
      const type = ev.type;
      if (type === "sold_out") counts.sold_out++;
      else if (type === "restock") counts.restock++;
      else if (type === "new") counts.new++;
      items.push({
        type: type || "unknown",
        t: ev.t ? new Date(Number(ev.t) * 1000).toISOString() : "",
        title: ev.title || "Restricted source item",
        price: ev.price == null || ev.price === "" ? "" : (String(ev.price).trim().startsWith("$") ? String(ev.price) : `$${ev.price}`),
        source_label: label
      });
    }

    items.sort((a, b) => (b.t || "").localeCompare(a.t || ""));

    return {
      sold_out: counts.sold_out,
      restock: counts.restock,
      new: counts.new,
      data_window_days: 3,
      items,
      label
    };
  } catch {
    return empty;
  }
}

async function salesPrivateSection(env) {
  try {
    const sources = await loadSources(env);
    if (!sources || sources.length === 0) {
      return { restricted_source: { sold_out: 0, restock: 0, new: 0, data_window_days: 3, items: [], sources: [] } };
    }
    const rows = [];
    for (const src of sources) {
      rows.push(await salesOneSource(env, src));
    }
    const first = rows[0];
    return {
      restricted_source: {
        label: first.label,
        sold_out: first.sold_out,
        restock: first.restock,
        new: first.new,
        data_window_days: first.data_window_days,
        items: first.items,
        sources: rows
      }
    };
  } catch {
    return { restricted_source: { sold_out: 0, restock: 0, new: 0, data_window_days: 3, items: [], sources: [] } };
  }
}

export async function handleDashboardData(request, env, ctx) {
  const cors = corsHeaders(request, env);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }

  if (request.method !== "POST") {
    return json({ error: "method not allowed" }, 405, cors);
  }

  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
  if (origin && !allowed.includes(origin)) {
    return json({ error: "forbidden" }, 403, cors);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid json" }, 400, cors);
  }

  const accessCode = typeof body.accessCode === "string" ? body.accessCode : "";
  const sections = Array.isArray(body.sections) && body.sections.length > 0
    ? body.sections
    : ["health", "subscribers", "analytics", "sales_private"];

  const failures = await readAccessFailures(env, clientIp(request));
  if (failures.count >= ACCESS_FAIL_MAX) {
    return json({ error: "rate_limited" }, 429, cors);
  }

  const now = Math.floor(Date.now() / 1000);
  const { keys: initialKeys } = await readKeys(env);
  if (!initialKeys || initialKeys === false) {
    return json({ error: "access_denied" }, 401, cors);
  }
  const { config } = await loadConfig(env);
  const tierKeys = await ensureKeys(env, config, now, initialKeys);
  if (!tierKeys) {
    return json({ error: "access_denied" }, 401, cors);
  }
  const resolved = await resolveTier(env, tierKeys, accessCode, now);
  if (!resolved || resolved.tier !== "admin") {
    await recordAccessFailure(env, failures);
    return json({ error: "access_denied" }, 401, cors);
  }

  const result = { ok: true, tier: "admin", sections: {} };

  if (sections.includes("health")) {
    const workflowResults = await Promise.all(
      GITHUB_HEALTH_WORKFLOWS.map(w =>
        fetchWorkflowRuns(w.ref, 5).then(runs => ({ key: w.key, runs, fragment: w.fragment }))
      )
    );
    const github_actions = {};
    for (const { key, runs, fragment } of workflowResults) {
      github_actions[key] = githubStatus(runs, fragment);
    }
    result.sections.health = {
      github_actions,
      fast_checker: await healthFastChecker(env),
      restricted_source: await healthRestrictedSource(env),
      alert_sending: {
        status: "not_recorded",
        note: "Normal /notify Web Push send results are computed per send but not stored anywhere."
      },
      site_deploy: {
        note: "Deploy freshness is read from public data files in the browser."
      }
    };
  }

  if (sections.includes("subscribers")) {
    result.sections.subscribers = await subscribersSection(env);
  }

  if (sections.includes("analytics")) {
    result.sections.analytics = await analyticsSection(env, body.start, body.end);
  }

  if (sections.includes("sales_private")) {
    result.sections.sales_private = await salesPrivateSection(env);
  }

  return json(result, 200, cors);
}

