(function () {
  "use strict";

  const API_BASE = "https://stock-watch-push.machinedpens.workers.dev";
  const ACCESS_CODE_KEY = "admin_access_code";

  const accessCodeInput = document.getElementById("access-code");
  const verifyBtn = document.getElementById("verify-btn");
  const lockBtn = document.getElementById("lock-btn");
  const authStatus = document.getElementById("auth-status");
  const panelHealth = document.getElementById("panel-health");
  const panelNotHealth = document.getElementById("panel-not-health");
  const panelOverview = document.getElementById("panel-overview");

  // ---- Theme (reuse site palette from /style.css) ----
  const THEME_KEY = "maker-map-theme";
  const MODE_KEY = "maker-map-mode";

  function safeGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
  function safeSet(key, val) { try { localStorage.setItem(key, val); } catch {} }

  function resolveTheme() {
    let theme = safeGet(THEME_KEY) || "default";
    let mode = safeGet(MODE_KEY);
    if (theme === "light" || theme === "dark") { mode = theme; theme = "default"; }
    if (!mode) {
      mode = (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light";
    }
    let urlMode = null;
    try { urlMode = new URLSearchParams(location.search).get("mode"); } catch {}
    if (urlMode) {
      const m = String(urlMode);
      if (m === "light" || m === "dark") { theme = "default"; mode = m; }
      else if (m.endsWith("-light")) { theme = m.slice(0, -6); mode = "light"; }
      else if (m.endsWith("-dark")) { theme = m.slice(0, -5); mode = "dark"; }
      else { theme = m; }
    }
    return { theme, mode };
  }

  function applyTheme() {
    const { theme, mode } = resolveTheme();
    const html = document.documentElement;
    html.setAttribute("data-mode", mode);
    html.setAttribute("data-family", theme);
    html.setAttribute("data-theme", theme === "default" ? mode : theme);
    if (theme === "default") html.removeAttribute("data-fun");
    else html.setAttribute("data-fun", "1");
    const btn = document.getElementById("theme-toggle");
    if (btn) btn.textContent = mode === "dark" ? "Light" : "Dark";
  }

  async function injectThemeVars() {
    try {
      const res = await fetch("/style.css", { cache: "force-cache" });
      if (!res.ok) return;
      let css = await res.text();
      css = css.replace(/\/\*[\s\S]*?\*\//g, "");
      const rules = [];
      const re = /([^{}]+)\{([^{}]*)\}/g;
      let m;
      while ((m = re.exec(css))) {
        const selector = m[1].trim();
        const body = m[2].trim();
        if (!body) continue;
        const parts = selector.split(",").map(s => s.trim()).filter(Boolean);
        if (!parts.length) continue;
        const ok = parts.every(p => p.startsWith(":root") && !/[\s>+~]/.test(p.slice(5)));
        if (ok) rules.push(selector + "{" + body + "}");
      }
      if (rules.length) {
        const style = document.createElement("style");
        style.id = "admin-theme-vars";
        style.textContent = rules.join("\n");
        document.head.appendChild(style);
      }
    } catch {}
  }

  applyTheme();
  injectThemeVars();

  const themeToggle = document.getElementById("theme-toggle");
  if (themeToggle) {
    themeToggle.addEventListener("click", () => {
      const { mode } = resolveTheme();
      safeSet(MODE_KEY, mode === "dark" ? "light" : "dark");
      try {
        const url = new URL(location.href);
        if (url.searchParams.has("mode")) {
          url.searchParams.delete("mode");
          history.replaceState(null, "", url.pathname + url.search + url.hash);
        }
      } catch {}
      applyTheme();
    });
  }
  window.addEventListener("storage", (e) => {
    if (e.key === THEME_KEY || e.key === MODE_KEY) applyTheme();
  });
  if (window.matchMedia) {
    try {
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
        if (!safeGet(MODE_KEY)) applyTheme();
      });
    } catch {}
  }

  // ---- Overview state ----
  let locked = false;
  let overviewRequestId = 0;
  let overviewLoading = false;
  let overviewError = "";
  const overviewState = { rangeDays: 7, analytics: null, subscribers: null, restocks: null, stockError: false };

  // ---- Name resolution (makers / retailers) ----
  let makerNames = {};
  let retailerNames = {};
  let namesLoaded = false;
  let namesRequestId = 0;

  function titleCaseSlug(slug) {
    return String(slug == null ? "" : slug)
      .replace(/[-_]+/g, " ")
      .replace(/\//g, " ")
      .split(" ")
      .filter(Boolean)
      .map(w => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
  }

  function resolveName(slug, kind) {
    if (slug == null || slug === "") return "";
    const s = String(slug);
    if (kind === "retailer") return retailerNames[s] || makerNames[s] || titleCaseSlug(s);
    if (kind === "maker") return makerNames[s] || retailerNames[s] || titleCaseSlug(s);
    return makerNames[s] || retailerNames[s] || titleCaseSlug(s);
  }

  async function loadNames() {
    if (namesLoaded) return;
    const reqId = ++namesRequestId;
    try {
      const res = await fetch("/makers.json");
      if (!res.ok) return;
      const data = await res.json();
      if (locked || reqId !== namesRequestId) return;
      const makers = {};
      for (const m of (data.makers || [])) {
        if (m && m.slug) makers[m.slug] = m.name || m.slug;
      }
      makerNames = makers;
      namesLoaded = true;
      renderOverview();
      if (overviewState.subscribers) renderSubscribers(overviewState.subscribers);
    } catch {}
  }

  function escapeHtml(text) {
    if (text == null) return "";
    const div = document.createElement("div");
    div.textContent = String(text);
    return div.innerHTML;
  }

  function showPanels(show) {
    if (show) {
      panelHealth.classList.remove("hidden");
      panelNotHealth.classList.remove("hidden");
      panelOverview.classList.remove("hidden");
      lockBtn.style.display = "inline-block";
      verifyBtn.style.display = "none";
      accessCodeInput.style.display = "none";
    } else {
      panelHealth.classList.add("hidden");
      panelNotHealth.classList.add("hidden");
      panelOverview.classList.add("hidden");
      lockBtn.style.display = "none";
      verifyBtn.style.display = "inline-block";
      accessCodeInput.style.display = "inline-block";
    }
  }

  lockBtn.addEventListener("click", () => {
    locked = true;
    sessionStorage.removeItem(ACCESS_CODE_KEY);
    showPanels(false);
    authStatus.textContent = "Locked.";
    resetOverviewState();
    document.getElementById("health-content").innerHTML = "";
    document.getElementById("analytics-content").innerHTML = "";
    document.getElementById("sales-content").innerHTML = "";
    document.getElementById("subscribers-content").innerHTML = "";
    document.getElementById("overview-content").innerHTML = "";
    const freshClear = document.getElementById("stock-freshness");
    const watchClear = document.getElementById("watch-table");
    if (freshClear) freshClear.innerHTML = "";
    if (watchClear) watchClear.innerHTML = "";
  });

  const saved = sessionStorage.getItem(ACCESS_CODE_KEY);
  if (saved) {
    accessCodeInput.value = saved;
    locked = false;
    showPanels(true);
    loadDashboard(saved);
  }

  verifyBtn.addEventListener("click", async () => {
    const code = accessCodeInput.value.trim();
    if (!code) {
      authStatus.textContent = "Enter an access code.";
      return;
    }
    authStatus.textContent = "Verifying...";
    try {
      const res = await fetch(`${API_BASE}/dashboard/data`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://machinedpens.github.io" },
        body: JSON.stringify({ accessCode: code })
      });
      if (res.status === 429) {
        authStatus.textContent = "Rate limited. Try again later.";
        return;
      }
      if (res.status === 401) {
        authStatus.textContent = "Access denied.";
        return;
      }
      if (!res.ok) {
        authStatus.textContent = "Error: " + res.status;
        return;
      }
      const data = await res.json();
      sessionStorage.setItem(ACCESS_CODE_KEY, code);
      locked = false;
      showPanels(true);
      authStatus.textContent = "";
      renderDashboard(data);
    } catch (e) {
      authStatus.textContent = "Network error.";
    }
  });

  async function loadDashboard(code) {
    try {
      const res = await fetch(`${API_BASE}/dashboard/data`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://machinedpens.github.io" },
        body: JSON.stringify({ accessCode: code })
      });
      if (!res.ok) {
        sessionStorage.removeItem(ACCESS_CODE_KEY);
        showPanels(false);
        return;
      }
      const data = await res.json();
      renderDashboard(data);
    } catch {
      sessionStorage.removeItem(ACCESS_CODE_KEY);
      showPanels(false);
    }
  }

  function renderDashboard(data) {
    if (locked) return;
    const sections = data.sections || {};
    if (sections.health) renderHealth(sections.health);
    if (sections.subscribers) { overviewState.subscribers = sections.subscribers; renderSubscribers(sections.subscribers); }
    if (sections.analytics) { overviewState.analytics = sections.analytics; renderAnalytics(sections.analytics); }
    if (sections.sales_private) renderSalesPrivate(sections.sales_private);
    loadNames();
    renderOverview();
    loadPublicSales();
  }

  function renderOverview() {
    const el = document.getElementById("overview-content");
    if (!el) return;
    if (locked) { el.innerHTML = ""; return; }
    if (overviewLoading) { el.innerHTML = "<p>Loading\u2026</p>"; return; }
    if (!window.AdminCharts) { el.innerHTML = "<p>Charts unavailable.</p>"; return; }
    el.innerHTML = "";
    if (overviewError) {
      const err = document.createElement("p");
      err.className = "ac-note";
      err.textContent = overviewError;
      el.appendChild(err);
    }
    const chartEl = document.createElement("div");
    el.appendChild(chartEl);
    window.AdminCharts.render(chartEl, {
      rangeDays: overviewState.rangeDays,
      analytics: overviewState.analytics,
      subscribers: overviewState.subscribers,
      restocks: overviewState.restocks,
      stockError: overviewState.stockError,
      names: { makers: makerNames, retailers: retailerNames }
    });
  }

  function setOverviewRangeButtons(rangeDays) {
    overviewRangeBtns.forEach(b => {
      const r = b.getAttribute("data-range") === "30d" ? 30 : 7;
      b.classList.toggle("active", r === rangeDays);
    });
  }

  function resetOverviewState() {
    overviewRequestId++;
    namesRequestId++;
    overviewLoading = false;
    overviewError = "";
    overviewState.rangeDays = 7;
    overviewState.analytics = null;
    overviewState.subscribers = null;
    overviewState.restocks = null;
    overviewState.stockError = false;
    setOverviewRangeButtons(7);
  }

  async function loadOverviewAnalytics(rangeDays) {
    const code = sessionStorage.getItem(ACCESS_CODE_KEY);
    if (!code || locked) return;
    const reqId = ++overviewRequestId;
    overviewLoading = true;
    overviewError = "";
    setOverviewRangeButtons(rangeDays);
    renderOverview();
    const end = new Date();
    end.setUTCHours(23, 59, 59, 999);
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - (rangeDays - 1));
    start.setUTCHours(0, 0, 0, 0);
    const body = { accessCode: code, sections: ["analytics"], start: start.toISOString(), end: end.toISOString() };
    try {
      const res = await fetch(`${API_BASE}/dashboard/data`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://machinedpens.github.io" },
        body: JSON.stringify(body)
      });
      if (locked || reqId !== overviewRequestId) return;
      if (!res.ok) throw new Error("request failed");
      const data = await res.json();
      if (locked || reqId !== overviewRequestId) return;
      if (!data.sections || !data.sections.analytics) throw new Error("no analytics");
      overviewState.analytics = data.sections.analytics;
      overviewState.rangeDays = rangeDays;
      overviewLoading = false;
      overviewError = "";
      setOverviewRangeButtons(rangeDays);
      renderOverview();
    } catch (e) {
      if (locked || reqId !== overviewRequestId) return;
      overviewLoading = false;
      overviewError = "Could not load the selected range. Showing the previous range.";
      setOverviewRangeButtons(overviewState.rangeDays);
      renderOverview();
    }
  }

  const overviewRangeBtns = document.querySelectorAll("#overview-controls .ac-range-btn");
  overviewRangeBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      const rangeDays = btn.getAttribute("data-range") === "30d" ? 30 : 7;
      if (rangeDays === overviewState.rangeDays) return;
      loadOverviewAnalytics(rangeDays);
    });
  });
  setOverviewRangeButtons(overviewState.rangeDays);

  function badgeHtml(status) {
    const cls = "badge-" + (status || "unknown");
    const label = (status || "unknown").charAt(0).toUpperCase() + (status || "unknown").slice(1);
    return `<span class="badge ${cls}">${escapeHtml(label)}</span>`;
  }

  function renderHealth(h) {
    const el = document.getElementById("health-content");
    const ga = h.github_actions || {};
    const fc = h.fast_checker || {};
    const rs = h.restricted_source || {};

    let html = `<h3>GitHub Actions</h3><table><tr><th>Workflow</th><th>Status</th><th>Detail</th></tr>`;
    for (const [key, val] of Object.entries(ga)) {
      html += `<tr><td>${escapeHtml(key.replace(/_/g, " "))}</td><td>${badgeHtml(val.status)}</td><td>${escapeHtml(val.detail || "")}</td></tr>`;
    }
    html += `</table>`;

    html += `<h3>Fast checker</h3>${badgeHtml(fc.status)} ${escapeHtml(fc.detail || "")}<br>`;
    const rsSources = Array.isArray(rs.sources) && rs.sources.length ? rs.sources : null;
    if (rsSources) {
      for (const src of rsSources) {
        html += `<h3>${escapeHtml(src.label || "Restricted source")}</h3>${badgeHtml(src.status)} ${escapeHtml(src.detail || "")}<br>`;
      }
    } else {
      html += `<h3>Restricted source</h3>${badgeHtml(rs.status)} ${escapeHtml(rs.detail || "")}<br>`;
    }
    html += `<h3>Alert sending</h3>${escapeHtml(h.alert_sending?.note || "not recorded")}<br>`;
    html += `<h3>Site deploy</h3>${escapeHtml(h.site_deploy?.note || "")}<br>`;
    html += `<h3>Stock data freshness</h3><div id="stock-freshness">Loading...</div>`;
    html += `<h3>Per-watch changed_at</h3><div id="watch-table">Loading...</div>`;

    el.innerHTML = html;
  }

  function renderSubscribers(s) {
    const el = document.getElementById("subscribers-content");
    let html = `<p>Total: <strong>${escapeHtml(String(s.total ?? 0))}</strong></p>`;
    html += `<p>By tier: public ${escapeHtml(String(s.by_tier?.public ?? 0))}, friend ${escapeHtml(String(s.by_tier?.friend ?? 0))}, admin ${escapeHtml(String(s.by_tier?.admin ?? 0))}</p>`;
    if (s.follows && s.follows.length) {
      const sorted = [...s.follows].sort((a, b) => b.count - a.count);
      html += `<table><tr><th onclick="sortFollows()">Maker/Shop</th><th>Followers</th></tr>`;
      for (const f of sorted) {
        html += `<tr><td>${escapeHtml(resolveName(f.name))}</td><td>${escapeHtml(String(f.count))}</td></tr>`;
      }
      html += `</table>`;
    }
    el.innerHTML = html;
  }

  window.sortFollows = function () {
    const el = document.getElementById("subscribers-content");
    const table = el.querySelector("table");
    if (!table) return;
    const rows = Array.from(table.rows).slice(1);
    rows.sort((a, b) => {
      const av = parseInt(a.cells[1].textContent, 10) || 0;
      const bv = parseInt(b.cells[1].textContent, 10) || 0;
      return bv - av;
    });
    rows.forEach(r => table.appendChild(r));
  };

  function renderAnalytics(a) {
    const el = document.getElementById("analytics-content");
    if (!a.connected) {
      el.innerHTML = "<p>GoatCounter not connected.</p>";
      return;
    }

    let html = `<div class="card"><span class="value">${escapeHtml(String(a.total?.total ?? 0))}</span><span class="label">Total views</span></div>`;
    html += `<div class="card"><span class="value">${escapeHtml(String(a.total?.total_events ?? 0))}</span><span class="label">Total events</span></div>`;

    html += `<h3>Views over time</h3>`;
    if (a.views_over_time && a.views_over_time.length) {
      html += `<table><tr><th>Date</th><th>Count</th></tr>`;
      for (const d of a.views_over_time) {
        html += `<tr><td>${escapeHtml(d.date)}</td><td>${escapeHtml(String(d.count))}</td></tr>`;
      }
      html += `</table>`;
    } else {
      html += `<p>No views-over-time data.</p>`;
    }

    html += `<h3>Top pages</h3><table><tr><th>Path</th><th>Count</th></tr>`;
    for (const p of (a.top_pages || []).slice(0, 50)) {
      html += `<tr><td>${escapeHtml(p.path)}</td><td>${escapeHtml(String(p.count))}</td></tr>`;
    }
    html += `</table>`;

    html += `<h3>Events</h3><table><tr><th>Event</th><th>Count</th></tr>`;
    for (const e of (a.events || []).slice(0, 50)) {
      html += `<tr><td>${escapeHtml(e.event)}</td><td>${escapeHtml(String(e.count))}</td></tr>`;
    }
    html += `</table>`;

    html += `<h3>Events by prefix</h3><table><tr><th>Prefix</th><th>Count</th></tr>`;
    const prefixes = a.events_by_prefix || {};
    for (const [k, v] of Object.entries(prefixes)) {
      html += `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(String(v))}</td></tr>`;
    }
    html += `</table>`;

    html += `<h3>Referrers</h3><table><tr><th>Referrer</th><th>Count</th></tr>`;
    for (const r of (a.referrers || []).slice(0, 30)) {
      html += `<tr><td>${escapeHtml(r.name)}</td><td>${escapeHtml(String(r.count))}</td></tr>`;
    }
    html += `</table>`;

    html += `<h3>Locations</h3><table><tr><th>Location</th><th>Count</th></tr>`;
    for (const r of (a.locations || []).slice(0, 30)) {
      html += `<tr><td>${escapeHtml(r.name)}</td><td>${escapeHtml(String(r.count))}</td></tr>`;
    }
    html += `</table>`;

    html += `<h3>Languages</h3><table><tr><th>Language</th><th>Count</th></tr>`;
    for (const r of (a.languages || []).slice(0, 30)) {
      html += `<tr><td>${escapeHtml(r.name)}</td><td>${escapeHtml(String(r.count))}</td></tr>`;
    }
    html += `</table>`;

    html += `<h3>Browsers</h3><table><tr><th>Browser</th><th>Count</th></tr>`;
    for (const r of (a.browsers || []).slice(0, 30)) {
      html += `<tr><td>${escapeHtml(r.name)}</td><td>${escapeHtml(String(r.count))}</td></tr>`;
    }
    html += `</table>`;

    html += `<h3>Systems</h3><table><tr><th>System</th><th>Count</th></tr>`;
    for (const r of (a.systems || []).slice(0, 30)) {
      html += `<tr><td>${escapeHtml(r.name)}</td><td>${escapeHtml(String(r.count))}</td></tr>`;
    }
    html += `</table>`;

    html += `<h3>Screen sizes</h3><table><tr><th>Size</th><th>Count</th></tr>`;
    for (const r of (a.sizes || []).slice(0, 30)) {
      html += `<tr><td>${escapeHtml(r.name)}</td><td>${escapeHtml(String(r.count))}</td></tr>`;
    }
    html += `</table>`;

    html += `<h3>Campaigns</h3><table><tr><th>Campaign</th><th>Count</th></tr>`;
    for (const r of (a.campaigns || []).slice(0, 30)) {
      html += `<tr><td>${escapeHtml(r.name)}</td><td>${escapeHtml(String(r.count))}</td></tr>`;
    }
    html += `</table>`;

    el.innerHTML = html;
  }

  function renderSalesPrivate(s) {
    const el = document.getElementById("sales-content");
    const rs = s.restricted_source || {};
    const rsSources = Array.isArray(rs.sources) && rs.sources.length ? rs.sources : null;
    let html = `<p class="estimate-note"><strong>Estimated sales (${rsSources ? escapeHtml(rsSources.map(src => src.label || "Restricted source").join(", ")) : "Restricted source"}, 3-day window)</strong> &mdash; stock changes are not confirmed orders.</p>`;
    if (rsSources) {
      for (const src of rsSources) {
        html += `<p><strong>${escapeHtml(src.label || "Restricted source")}</strong> &mdash; Sold out: ${escapeHtml(String(src.sold_out ?? 0))}, Restock: ${escapeHtml(String(src.restock ?? 0))}, New: ${escapeHtml(String(src.new ?? 0))}</p>`;
      }
    } else {
      html += `<p>Sold out: ${escapeHtml(String(rs.sold_out ?? 0))}, Restock: ${escapeHtml(String(rs.restock ?? 0))}, New: ${escapeHtml(String(rs.new ?? 0))}</p>`;
    }
    const allItems = [];
    if (rsSources) {
      for (const src of rsSources) {
        for (const it of (src.items || [])) allItems.push(it);
      }
    } else if (rs.items) {
      for (const it of rs.items) allItems.push(it);
    }
    allItems.sort((a, b) => (b.t || "").localeCompare(a.t || ""));
    if (allItems.length) {
      html += `<table><tr><th>Type</th><th>Time</th><th>Title</th><th>Price</th></tr>`;
      for (const it of allItems.slice(0, 50)) {
        const label = it.source_label ? `<br><small class="source-label">${escapeHtml(it.source_label)}</small>` : "";
        html += `<tr><td>${escapeHtml(it.type)}</td><td>${escapeHtml(it.t)}</td><td>${escapeHtml(it.title)}${label}</td><td>${escapeHtml(it.price)}</td></tr>`;
      }
      html += `</table>`;
    }
    el.innerHTML = html;
  }

  async function loadPublicSales() {
    const freshEl = document.getElementById("stock-freshness");
    const tableEl = document.getElementById("watch-table");
    const salesEl = document.getElementById("sales-content");

    try {
      const [restocksRes, qtyRes] = await Promise.all([
        fetch("https://machinedpens.github.io/data/restocks.json"),
        fetch("https://machinedpens.github.io/data/qty-history.json")
      ]);
      const restocks = await restocksRes.json();
      const qtyHistory = await qtyRes.json();

      const retailers = {};
      for (const w of (restocks.watch || [])) {
        if (w && w.retailer && w.id) retailers[w.id] = w.label || w.id;
      }
      retailerNames = retailers;
      if (!locked && overviewState.subscribers) renderSubscribers(overviewState.subscribers);

      overviewState.restocks = restocks;
      overviewState.stockError = false;
      renderOverview();

      // Stock data freshness: use newest detected_at among restocks events
      let newestDetected = 0;
      const events = restocks.restocks || [];
      for (const ev of events) {
        if (ev.detected_at) {
          const t = new Date(ev.detected_at).getTime();
          if (t > newestDetected) newestDetected = t;
        }
      }
      const now = Date.now();
      let status = "unknown";
      let hours = 0;
      if (newestDetected > 0) {
        hours = (now - newestDetected) / 3600000;
        if (hours <= 2) status = "ok";
        else if (hours <= 6) status = "warning";
        else status = "problem";
      }
      freshEl.innerHTML = `${badgeHtml(status)} Stock data newest detected_at ${newestDetected ? new Date(newestDetected).toISOString() : "unknown"} (${Math.round(hours)}h ago)`;

      // Per-watch changed_at table
      let rows = "";
      const watch = restocks.watch || [];
      for (const w of watch) {
        const sn = restocks.stock_now?.[w.id];
        const changed = sn ? sn.changed_at : "n/a";
        rows += `<tr><td>${escapeHtml(w.label || w.id)}</td><td>${escapeHtml(changed)}</td></tr>`;
      }
      tableEl.innerHTML = `<table><tr><th>Watch</th><th>Changed at (last stock change, not last check)</th></tr>${rows}</table>`;

      // Sales aggregation from public files
      const rangeBtns = document.querySelectorAll("#sales-controls .range-btn");
      let rangeDays = 7;
      rangeBtns.forEach(btn => {
        btn.addEventListener("click", () => {
          rangeBtns.forEach(b => b.classList.remove("active"));
          btn.classList.add("active");
          const r = btn.getAttribute("data-range");
          if (r === "today") rangeDays = 1;
          else if (r === "7d") rangeDays = 7;
          else if (r === "30d") rangeDays = 30;
          else rangeDays = Infinity;
          renderSalesAggregation(restocks, qtyHistory, rangeDays);
        });
      });

      renderSalesAggregation(restocks, qtyHistory, rangeDays);

    } catch (e) {
      freshEl.textContent = "Unable to load public stock data.";
      tableEl.textContent = "Unable to load watch data.";
      overviewState.stockError = true;
      renderOverview();
    }
  }

  function renderSalesAggregation(restocks, qtyHistory, rangeDays) {
    const salesEl = document.getElementById("sales-content");
    const existingPrivate = salesEl.querySelector(".estimate-note, table, p");
    // Find where to insert: after existing private content
    const now = Date.now();
    const rangeMs = rangeDays === Infinity ? Infinity : rangeDays * 24 * 3600000;
    const cutoff = rangeDays === Infinity ? 0 : now - rangeMs;

    let soldOutCount = 0;
    let usdValue = 0;
    let nonUsd = {};
    let unitsSold = 0;
    const byMaker = {};
    const byShop = {};

    const events = restocks.restocks || [];
    for (const ev of events) {
      if (ev.type !== "sold_out") continue;
      const t = ev.detected_at ? new Date(ev.detected_at).getTime() : 0;
      if (t < cutoff) continue;
      soldOutCount++;
      if (ev.price && ev.price.currency === "USD" && typeof ev.price.amount === "number") {
        usdValue += ev.price.amount;
      } else if (ev.price && ev.price.currency) {
        nonUsd[ev.price.currency] = (nonUsd[ev.price.currency] || 0) + (ev.price.amount || 0);
      }
      const maker = ev.maker || ev.maker_slug || "unknown";
      const shop = ev.watch_id || "unknown";
      byMaker[maker] = (byMaker[maker] || 0) + 1;
      byShop[shop] = (byShop[shop] || 0) + 1;
    }

    // Units sold estimate from qty-history
    for (const makerKey of Object.keys(qtyHistory)) {
      const products = qtyHistory[makerKey];
      if (typeof products !== "object") continue;
      for (const productName of Object.keys(products)) {
        const points = products[productName];
        if (!Array.isArray(points)) continue;
        const sorted = [...points].sort((a, b) => a[0] - b[0]);
        for (let i = 1; i < sorted.length; i++) {
          const prev = sorted[i - 1][1];
          const curr = sorted[i][1];
          const pointMs = Number(sorted[i][0]) * 60 * 1000;
          if (pointMs < cutoff) continue;
          if (curr < prev) unitsSold += prev - curr;
        }
      }
    }

    let html = `<div class="sales-aggregate"><h3>Public sales estimates (last ${rangeDays === Infinity ? "all time" : rangeDays + " days"})</h3>`;
    html += `<p class="estimate-note">All values are estimates from public stock data; not confirmed orders.</p>`;
    html += `<div class="card"><span class="value">${soldOutCount}</span><span class="label">Sold-out events</span></div>`;
    html += `<div class="card"><span class="value">$${usdValue.toLocaleString()}</span><span class="label">Estimated USD value (sold out)</span></div>`;
    if (Object.keys(nonUsd).length) {
      html += `<div class="card"><span class="value">${Object.entries(nonUsd).map(([c, v]) => v.toLocaleString() + " " + c).join(", ")}</span><span class="label">Non-USD value</span></div>`;
    }
    html += `<div class="card"><span class="value">${unitsSold.toLocaleString()}</span><span class="label">Estimated units sold (qty drops)</span></div>`;

    html += `<h4>By maker</h4><table><tr><th>Maker</th><th>Sold-out events</th></tr>`;
    const makerSorted = Object.entries(byMaker).sort((a, b) => b[1] - a[1]);
    for (const [m, c] of makerSorted) {
      html += `<tr><td>${escapeHtml(m)}</td><td>${c}</td></tr>`;
    }
    html += `</table>`;

    html += `<h4>By shop/watch</h4><table><tr><th>Shop/Watch</th><th>Sold-out events</th></tr>`;
    const shopSorted = Object.entries(byShop).sort((a, b) => b[1] - a[1]);
    for (const [s, c] of shopSorted) {
      html += `<tr><td>${escapeHtml(s)}</td><td>${c}</td></tr>`;
    }
    html += `</table></div>`;

    const previous = salesEl.querySelector(".sales-aggregate");
    if (previous) previous.remove();
    const container = document.createElement("div");
    container.innerHTML = html;
    salesEl.appendChild(container);
  }

  // Analytics range picker
  const analyticsRangeBtns = document.querySelectorAll("#analytics-controls .range-btn");
  const startInput = document.getElementById("analytics-start");
  const endInput = document.getElementById("analytics-end");
  const applyBtn = document.getElementById("analytics-apply");
  let analyticsRange = "7d";

  analyticsRangeBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      analyticsRangeBtns.forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      const r = btn.getAttribute("data-range");
      analyticsRange = r;
      startInput.style.display = r === "custom" ? "inline-block" : "none";
      endInput.style.display = r === "custom" ? "inline-block" : "none";
      applyBtn.style.display = r === "custom" ? "inline-block" : "none";
      if (r !== "custom") {
        loadAnalyticsRange(r);
      }
    });
  });

  applyBtn.addEventListener("click", () => {
    if (startInput.value && endInput.value) {
      loadAnalyticsRange("custom", startInput.value, endInput.value);
    }
  });

  async function loadAnalyticsRange(range, start, end) {
    const code = sessionStorage.getItem(ACCESS_CODE_KEY);
    if (!code) return;
    const body = { accessCode: code, sections: ["analytics"] };
    if (range === "today") {
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      const endToday = new Date(today);
      endToday.setUTCHours(23, 59, 59, 999);
      body.start = today.toISOString();
      body.end = endToday.toISOString();
    } else if (range === "7d") {
      const end = new Date();
      end.setUTCHours(23, 59, 59, 999);
      const start = new Date(end);
      start.setUTCDate(start.getUTCDate() - 6);
      start.setUTCHours(0, 0, 0, 0);
      body.start = start.toISOString();
      body.end = end.toISOString();
    } else if (range === "30d") {
      const end = new Date();
      end.setUTCHours(23, 59, 59, 999);
      const start = new Date(end);
      start.setUTCDate(start.getUTCDate() - 29);
      start.setUTCHours(0, 0, 0, 0);
      body.start = start.toISOString();
      body.end = end.toISOString();
    } else if (range === "all") {
      const end = new Date();
      end.setUTCHours(23, 59, 59, 999);
      body.start = "2020-01-01T00:00:00.000Z";
      body.end = end.toISOString();
    } else if (range === "custom" && start && end) {
      body.start = new Date(start + "T00:00:00Z").toISOString();
      body.end = new Date(end + "T23:59:59Z").toISOString();
    }
    try {
      const res = await fetch(`${API_BASE}/dashboard/data`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://machinedpens.github.io" },
        body: JSON.stringify(body)
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.sections && data.sections.analytics) {
        renderAnalytics(data.sections.analytics);
      }
    } catch (e) {}
  }

  // Simple table search filter
  const analyticsSearch = document.getElementById("analytics-search");
  const salesSearch = document.getElementById("sales-search");

  function filterTable(inputId, tableSelector) {
    const input = document.getElementById(inputId);
    if (!input) return;
    input.addEventListener("input", () => {
      const term = input.value.toLowerCase();
      const table = document.querySelector(tableSelector);
      if (!table) return;
      for (const row of table.rows) {
        const text = row.textContent.toLowerCase();
        row.style.display = text.includes(term) ? "" : "none";
      }
    });
  }

  filterTable("analytics-search", "#analytics-content table");
  filterTable("sales-search", "#sales-content table");
})();
