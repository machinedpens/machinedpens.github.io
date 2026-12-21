(function () {
  "use strict";

  const API_BASE = "https://stock-watch-push.machinedpens.workers.dev";
  const ACCESS_CODE_KEY = "admin_access_code";

  const accessCodeInput = document.getElementById("access-code");
  const verifyBtn = document.getElementById("verify-btn");
  const authStatus = document.getElementById("auth-status");

  const saved = sessionStorage.getItem(ACCESS_CODE_KEY);
  if (saved) {
    accessCodeInput.value = saved;
    accessCodeInput.disabled = true;
    verifyBtn.disabled = true;
    verifyBtn.textContent = "Verified";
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
      accessCodeInput.disabled = true;
      verifyBtn.disabled = true;
      verifyBtn.textContent = "Verified";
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
        location.reload();
        return;
      }
      const data = await res.json();
      renderDashboard(data);
    } catch {
      sessionStorage.removeItem(ACCESS_CODE_KEY);
      location.reload();
    }
  }

  function renderDashboard(data) {
    const sections = data.sections || {};
    if (sections.health) renderHealth(sections.health);
    if (sections.subscribers) renderSubscribers(sections.subscribers);
    if (sections.analytics) renderAnalytics(sections.analytics);
    if (sections.sales_private) renderSalesPrivate(sections.sales_private);
    loadPublicSales();
  }

  function badgeHtml(status) {
    const cls = "badge-" + (status || "unknown");
    const label = (status || "unknown").charAt(0).toUpperCase() + (status || "unknown").slice(1);
    return `<span class="badge ${cls}">${label}</span>`;
  }

  function renderHealth(h) {
    const el = document.getElementById("health-content");
    const ga = h.github_actions || {};
    const fc = h.fast_checker || {};
    const rs = h.restricted_source || {};

    let html = `<h3>GitHub Actions</h3><table><tr><th>Workflow</th><th>Status</th><th>Detail</th></tr>`;
    for (const [key, val] of Object.entries(ga)) {
      html += `<tr><td>${key.replace(/_/g, " ")}</td><td>${badgeHtml(val.status)}</td><td>${val.detail || ""}</td></tr>`;
    }
    html += `</table>`;

    html += `<h3>Fast checker</h3>${badgeHtml(fc.status)} ${fc.detail || ""}<br>`;
    html += `<h3>Restricted source</h3>${badgeHtml(rs.status)} ${rs.detail || ""}<br>`;
    html += `<h3>Alert sending</h3>${h.alert_sending?.note || "not recorded"}<br>`;
    html += `<h3>Site deploy</h3>${h.site_deploy?.note || ""}<br>`;
    html += `<h3>Stock data freshness</h3><div id="stock-freshness">Loading...</div>`;
    html += `<h3>Per-watch changed_at</h3><div id="watch-table">Loading...</div>`;

    el.innerHTML = html;
  }

  function renderSubscribers(s) {
    const el = document.getElementById("subscribers-content");
    let html = `<p>Total: <strong>${s.total}</strong></p>`;
    html += `<p>By tier: public ${s.by_tier?.public ?? 0}, friend ${s.by_tier?.friend ?? 0}, admin ${s.by_tier?.admin ?? 0}</p>`;
    if (s.follows && s.follows.length) {
      html += `<table><tr><th>Maker/Shop</th><th>Followers</th></tr>`;
      for (const f of s.follows) {
        html += `<tr><td>${f.name}</td><td>${f.count}</td></tr>`;
      }
      html += `</table>`;
    }
    el.innerHTML = html;
  }

  function renderAnalytics(a) {
    const el = document.getElementById("analytics-content");
    if (!a.connected) {
      el.innerHTML = "<p>GoatCounter not connected.</p>";
      return;
    }
    let html = `<p>Total views: <strong>${a.total?.total ?? 0}</strong></p>`;
    html += `<p>Total events: <strong>${a.total?.total_events ?? 0}</strong></p>`;
    html += `<h3>Top pages</h3><table><tr><th>Path</th><th>Count</th></tr>`;
    for (const p of (a.top_pages || []).slice(0, 20)) {
      html += `<tr><td>${p.path}</td><td>${p.count}</td></tr>`;
    }
    html += `</table>`;
    el.innerHTML = html;
  }

  function renderSalesPrivate(s) {
    const el = document.getElementById("sales-content");
    const rs = s.restricted_source || {};
    let html = `<p><strong>Estimated sales (restricted source, 3-day window)</strong></p>`;
    html += `<p>Sold out: ${rs.sold_out ?? 0}, Restock: ${rs.restock ?? 0}, New: ${rs.new ?? 0}</p>`;
    if (rs.items && rs.items.length) {
      html += `<table><tr><th>Type</th><th>Time</th><th>Title</th><th>Price</th></tr>`;
      for (const it of rs.items.slice(0, 50)) {
        html += `<tr><td>${it.type}</td><td>${it.t}</td><td>${it.title}</td><td>${it.price}</td></tr>`;
      }
      html += `</table>`;
    }
    el.innerHTML = html;
  }

  async function loadPublicSales() {
    const freshEl = document.getElementById("stock-freshness");
    const tableEl = document.getElementById("watch-table");

    try {
      const [restocksRes, qtyRes] = await Promise.all([
        fetch("https://machinedpens.github.io/data/restocks.json"),
        fetch("https://machinedpens.github.io/data/qty-history.json")
      ]);
      const restocks = await restocksRes.json();

      const updated = restocks.updated ? new Date(restocks.updated).getTime() : 0;
      const now = Date.now();
      const hours = (now - updated) / 3600000;
      let status = "unknown";
      if (hours <= 2) status = "ok";
      else if (hours <= 6) status = "warning";
      else status = "problem";
      freshEl.innerHTML = `${badgeHtml(status)} Updated ${restocks.updated || "unknown"} (${Math.round(hours)}h ago)`;

      let rows = "";
      const watch = restocks.watch || [];
      for (const w of watch) {
        const sn = restocks.stock_now?.[w.id];
        const changed = sn ? sn.changed_at : "n/a";
        rows += `<tr><td>${w.label || w.id}</td><td>${changed}</td></tr>`;
      }
      tableEl.innerHTML = `<table><tr><th>Watch</th><th>Changed at (last stock change, not last check)</th></tr>${rows}</table>`;
    } catch (e) {
      freshEl.textContent = "Unable to load public stock data.";
      tableEl.textContent = "Unable to load watch data.";
    }
  }
})();
