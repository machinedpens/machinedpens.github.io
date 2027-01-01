(function () {
  "use strict";

  let trafficMetric = "views";
  let nameMaps = { makers: {}, retailers: {} };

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
    const makers = nameMaps.makers || {};
    const retailers = nameMaps.retailers || {};
    if (kind === "retailer") return retailers[s] || makers[s] || titleCaseSlug(s);
    if (kind === "maker") return makers[s] || retailers[s] || titleCaseSlug(s);
    return makers[s] || retailers[s] || titleCaseSlug(s);
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function truncate(s, n) {
    s = String(s == null ? "" : s);
    return s.length > n ? s.slice(0, n - 1) + "\u2026" : s;
  }

  function lastNDates(n) {
    const out = [];
    const now = new Date();
    now.setUTCHours(0, 0, 0, 0);
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setUTCDate(d.getUTCDate() - i);
      out.push(d.toISOString().slice(0, 10));
    }
    return out;
  }

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  function shortDate(iso) {
    const d = new Date(iso + "T00:00:00Z");
    if (isNaN(d.getTime())) return String(iso);
    return MONTHS[d.getUTCMonth()] + " " + d.getUTCDate();
  }

  function axes(labels, max, geom) {
    const { padL, padT, iw, ih } = geom;
    const n = labels.length;
    let svg = "";
    svg += `<text x="${padL - 4}" y="${padT + ih}" text-anchor="end" class="ac-axis-label">0</text>`;
    svg += `<text x="${padL - 4}" y="${padT + 4}" text-anchor="end" class="ac-axis-label">${max}</text>`;
    const idxs = n === 1 ? [0] : [0, Math.floor((n - 1) / 2), n - 1];
    const seen = {};
    for (const i of idxs) {
      if (seen[i]) continue;
      seen[i] = true;
      const x = padL + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
      let anchor = "middle";
      if (n > 1 && i === 0) anchor = "start";
      if (n > 1 && i === n - 1) anchor = "end";
      svg += `<text x="${x.toFixed(1)}" y="${padT + ih + 14}" text-anchor="${anchor}" class="ac-axis-label">${esc(shortDate(labels[i]))}</text>`;
    }
    return svg;
  }

  function normalizeSeries(points, rangeDays) {
    const days = lastNDates(rangeDays);
    const map = {};
    for (const p of (points || [])) {
      if (p && p.date) map[p.date] = Number(p.count) || 0;
    }
    return days.map(d => ({ date: d, count: map[d] || 0 }));
  }

  function plot(inner) {
    return '<div class="ac-plot">' + inner + '<div class="ac-value" data-ac-out></div></div>';
  }

  function stackedArea(labels, series, aria) {
    const W = 320, H = 170, padL = 40, padR = 8, padT = 10, padB = 26;
    const iw = W - padL - padR, ih = H - padT - padB;
    const n = labels.length;
    if (!n) return '<p class="ac-empty">No data.</p>';
    const totals = labels.map((_, i) => series.reduce((s, ser) => s + (ser.values[i] || 0), 0));
    const max = Math.max(1, ...totals);
    const x = i => padL + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
    const y = v => padT + ih - (v / max) * ih;
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}" preserveAspectRatio="xMidYMid meet">`;
    svg += `<line x1="${padL}" y1="${padT + ih}" x2="${padL + iw}" y2="${padT + ih}" class="ac-axis-line" stroke-width="1"/>`;
    let base = labels.map(() => 0);
    for (const ser of series) {
      const top = labels.map((_, i) => base[i] + (ser.values[i] || 0));
      let d = "";
      for (let i = 0; i < n; i++) d += (i === 0 ? "M" : "L") + x(i).toFixed(1) + " " + y(top[i]).toFixed(1) + " ";
      for (let i = n - 1; i >= 0; i--) d += "L" + x(i).toFixed(1) + " " + y(base[i]).toFixed(1) + " ";
      d += "Z";
      svg += `<path d="${d}" style="fill:${ser.color}" fill-opacity="0.85"/>`;
      base = top;
    }
    const step = n === 1 ? iw : iw / (n - 1);
    labels.forEach((lab, i) => {
      const cx = x(i);
      const half = Math.max(1, step / 2);
      const x0 = Math.max(padL, cx - half);
      const x1 = Math.min(padL + iw, cx + half);
      const breakdown = series.map(s => `${s.name} ${s.values[i] || 0}`).join(", ");
      const val = `${lab}: ${totals[i]} (${breakdown})`;
      svg += `<rect x="${x0.toFixed(1)}" y="${padT}" width="${(x1 - x0).toFixed(1)}" height="${ih}" fill="transparent" data-ac-val="${esc(val)}" tabindex="0" role="button" aria-label="${esc(val)}"/>`;
    });
    svg += axes(labels, max, { padL, padT, iw, ih });
    svg += `</svg>`;
    return plot(svg);
  }

  function stackedBars(labels, series, aria, available) {
    const W = 320, H = 170, padL = 40, padR = 8, padT = 10, padB = 26;
    const iw = W - padL - padR, ih = H - padT - padB;
    const n = labels.length;
    if (!n) return '<p class="ac-empty">No data.</p>';
    const totals = labels.map((_, i) => series.reduce((s, ser) => s + (ser.values[i] || 0), 0));
    const max = Math.max(1, ...totals);
    const step = iw / n;
    const bw = Math.max(2, step * 0.7);
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}" preserveAspectRatio="xMidYMid meet">`;
    svg += `<line x1="${padL}" y1="${padT + ih}" x2="${padL + iw}" y2="${padT + ih}" class="ac-axis-line" stroke-width="1"/>`;
    let firstAvail = 0;
    if (available) {
      while (firstAvail < n && !available.has(labels[firstAvail])) firstAvail++;
      if (firstAvail > 0) {
        const w = step * firstAvail;
        svg += `<rect x="${padL}" y="${padT}" width="${w.toFixed(1)}" height="${ih}" style="fill:var(--chip)" fill-opacity="0.6"/>`;
        svg += `<text x="${(padL + w / 2).toFixed(1)}" y="${(padT + ih / 2).toFixed(1)}" text-anchor="middle" class="ac-axis-label">Unavailable</text>`;
      }
    }
    labels.forEach((lab, i) => {
      const cx = padL + step * i + step / 2;
      const isAvail = !available || available.has(lab);
      if (isAvail) {
        let base = 0;
        series.forEach(ser => {
          const v = ser.values[i] || 0;
          if (v <= 0) return;
          const h = (v / max) * ih;
          const y = padT + ih - ((base + v) / max) * ih;
          svg += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" style="fill:${ser.color}"/>`;
          base += v;
        });
      }
      const breakdown = series.map(s => `${s.name} ${s.values[i] || 0}`).join(", ");
      const val = isAvail ? `${lab}: ${totals[i]} (${breakdown})` : `${lab}: Unavailable`;
      svg += `<rect x="${(padL + step * i).toFixed(1)}" y="${padT}" width="${step.toFixed(1)}" height="${ih}" fill="transparent" data-ac-val="${esc(val)}" tabindex="0" role="button" aria-label="${esc(val)}"/>`;
    });
    svg += axes(labels, max, { padL, padT, iw, ih });
    svg += `</svg>`;
    return plot(svg);
  }

  function lineChart(points, aria) {
    const pts = (points || []).filter(p => p && p.date);
    if (!pts.length) return '<p class="ac-empty">No data.</p>';
    const W = 320, H = 160, padL = 40, padR = 8, padT = 10, padB = 26;
    const iw = W - padL - padR, ih = H - padT - padB;
    const n = pts.length;
    const max = Math.max(1, ...pts.map(p => Number(p.count) || 0));
    const x = i => padL + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
    const y = v => padT + ih - (v / max) * ih;
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}" preserveAspectRatio="xMidYMid meet">`;
    svg += `<line x1="${padL}" y1="${padT + ih}" x2="${padL + iw}" y2="${padT + ih}" class="ac-axis-line" stroke-width="1"/>`;
    let d = "";
    pts.forEach((p, i) => { d += (i === 0 ? "M" : "L") + x(i).toFixed(1) + " " + y(Number(p.count) || 0).toFixed(1) + " "; });
    svg += `<path d="${d}" fill="none" style="stroke:var(--accent)" stroke-width="2"/>`;
    pts.forEach((p, i) => {
      const v = Number(p.count) || 0;
      svg += `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3" style="fill:var(--accent)"/>`;
    });
    const step = n === 1 ? iw : iw / (n - 1);
    pts.forEach((p, i) => {
      const cx = x(i);
      const half = Math.max(1, step / 2);
      const x0 = Math.max(padL, cx - half);
      const x1 = Math.min(padL + iw, cx + half);
      const v = Number(p.count) || 0;
      const val = `${p.date}: ${v}`;
      svg += `<rect x="${x0.toFixed(1)}" y="${padT}" width="${(x1 - x0).toFixed(1)}" height="${ih}" fill="transparent" data-ac-val="${esc(val)}" tabindex="0" role="button" aria-label="${esc(val)}"/>`;
    });
    svg += axes(pts.map(p => p.date), max, { padL, padT, iw, ih });
    svg += `</svg>`;
    return plot(svg);
  }

  function topBars(title, items, emptyMsg) {
    const top = (items || []).filter(x => x && x.count > 0).sort((a, b) => b.count - a.count).slice(0, 5);
    let html = `<h4>${esc(title)}</h4>`;
    if (!top.length) return html + `<p class="ac-empty">${esc(emptyMsg)}</p>`;
    const max = Math.max(...top.map(t => t.count), 1);
    const W = 320, rowH = 40, padL = 4, padR = 4;
    const H = top.length * rowH + 4;
    const iw = W - padL - padR;
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}" preserveAspectRatio="xMidYMid meet">`;
    top.forEach((t, i) => {
      const y = i * rowH + 2;
      const w = Math.max(1, (t.count / max) * iw);
      svg += `<text x="${padL}" y="${y + 12}" class="ac-bar-label">${esc(truncate(t.name, 42))}</text>`;
      svg += `<text x="${W - padR}" y="${y + 12}" text-anchor="end" class="ac-bar-label">${t.count}</text>`;
      svg += `<rect x="${padL}" y="${y + 18}" width="${w.toFixed(1)}" height="${rowH - 24}" rx="2" style="fill:var(--accent)" data-ac-val="${esc(t.name)}: ${t.count}" tabindex="0" role="button" aria-label="${esc(t.name)}: ${t.count}"/>`;
    });
    svg += `</svg>`;
    return html + plot(svg);
  }

  function penLabel(slug) {
    const parts = String(slug).split("/");
    const shop = resolveName(parts[0], "maker");
    const rest = parts.slice(1).map(p => p.replace(/-/g, " ")).join(" \u2014 ");
    return rest ? shop + " \u2014 " + rest : shop;
  }

  function subscribersByTier(subs, rangeDays) {
    let html = '<h4>Subscribers by tier</h4>';
    const hist = Array.isArray(subs.signup_history) ? subs.signup_history : null;
    if (!hist) {
      html += '<p class="ac-empty">\u2014</p>';
      html += '<p class="ac-note">Signup history unavailable from this Worker version.</p>';
      return html;
    }
    const days = lastNDates(rangeDays);
    const sorted = hist.filter(h => h && h.date).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const cum = { public: 0, friend: 0, admin: 0 };
    const series = [
      { name: "Public", color: "var(--accent)", values: [] },
      { name: "Friend", color: "var(--drop-live)", values: [] },
      { name: "Admin", color: "var(--drop-soon)", values: [] }
    ];
    let hi = 0;
    for (const d of days) {
      while (hi < sorted.length && sorted[hi].date <= d) {
        cum.public += sorted[hi].public || 0;
        cum.friend += sorted[hi].friend || 0;
        cum.admin += sorted[hi].admin || 0;
        hi++;
      }
      series[0].values.push(cum.public);
      series[1].values.push(cum.friend);
      series[2].values.push(cum.admin);
    }
    html += stackedArea(days, series, "Cumulative subscribers by signup date, stacked by tier");
    html += '<div class="ac-legend">' + series.map(s => `<span><span class="ac-swatch" style="background:${s.color}"></span>${esc(s.name)}</span>`).join("") + '</div>';
    const bt = subs.by_tier || {};
    html += `<div class="ac-totals">Total ${subs.total ?? 0} \u00b7 Public ${bt.public ?? 0} \u00b7 Friend ${bt.friend ?? 0} \u00b7 Admin ${bt.admin ?? 0}</div>`;
    html += '<p class="ac-note">Cumulative current subscribers by signup date; unsubscribed people are not included.</p>';
    return html;
  }

  function trafficChart(analytics, rangeDays, metric) {
    let html = '<h4>Site traffic per day</h4>';
    if (!analytics || analytics.connected === false) {
      return html + '<p class="ac-empty">GoatCounter not connected.</p>';
    }
    const views = normalizeSeries(analytics.views_over_time, rangeDays);
    const hasOpens = Array.isArray(analytics.alert_opens_over_time);
    const opens = hasOpens ? normalizeSeries(analytics.alert_opens_over_time, rangeDays) : null;
    html += '<div class="ac-toggle" role="group" aria-label="Traffic metric">';
    html += `<button type="button" class="ac-range-btn${metric === "views" ? " active" : ""}" data-ac-metric="views">Visitors</button>`;
    html += `<button type="button" class="ac-range-btn${metric === "opens" ? " active" : ""}" data-ac-metric="opens">Alert opens</button>`;
    html += '</div>';
    html += `<div data-ac-traffic="views"${metric === "views" ? "" : ' class="hidden"'}>` + lineChart(views, "Site visitors per day") + '</div>';
    if (opens) {
      html += `<div data-ac-traffic="opens"${metric === "opens" ? "" : ' class="hidden"'}>` + lineChart(opens, "Alert opens per day") + '</div>';
    } else {
      html += `<div data-ac-traffic="opens"${metric === "opens" ? "" : ' class="hidden"'}><p class="ac-empty">\u2014</p><p class="ac-note">Alert opens unavailable from this Worker version.</p></div>`;
    }
    return html;
  }

  function topPens(analytics) {
    const events = Array.isArray(analytics.events) ? analytics.events : [];
    const map = {};
    for (const e of events) {
      const name = e && e.event ? String(e.event) : "";
      if (!name.startsWith("out/")) continue;
      if (name.endsWith("/website")) continue;
      const slug = name.slice(4);
      map[slug] = (map[slug] || 0) + (Number(e.count) || 0);
    }
    const items = Object.keys(map).map(slug => ({ name: penLabel(slug), count: map[slug] }));
    return topBars("Top clicked pens", items, "No pen clicks yet.");
  }

  function stockChart(restocks, stockError, rangeDays) {
    let html = '<h4>Stock changes per day</h4>';
    if (stockError || !restocks) return html + '<p class="ac-empty">Stock data unavailable.</p>';
    const events = Array.isArray(restocks.restocks) ? restocks.restocks : [];
    const days = lastNDates(rangeDays);
    const available = new Set(lastNDates(14));
    const map = {};
    for (const d of days) map[d] = { restock: 0, new: 0, sold_out: 0 };
    for (const ev of events) {
      if (!ev || !ev.detected_at) continue;
      const dt = new Date(ev.detected_at);
      if (isNaN(dt.getTime())) continue;
      const key = dt.toISOString().slice(0, 10);
      if (!map[key]) continue;
      if (map[key][ev.type] !== undefined) map[key][ev.type]++;
    }
    const series = [
      { name: "Restock", color: "var(--accent)", values: days.map(d => map[d].restock) },
      { name: "New", color: "var(--drop-live)", values: days.map(d => map[d].new) },
      { name: "Sold out", color: "var(--drop-soon)", values: days.map(d => map[d].sold_out) }
    ];
    html += stackedBars(days, series, "Stock changes per day", available);
    html += '<div class="ac-legend">' + series.map(s => `<span><span class="ac-swatch" style="background:${s.color}"></span>${esc(s.name)}</span>`).join("") + '</div>';
    html += '<p class="ac-note">Latest 14 UTC days available; earlier days shown as unavailable.</p>';
    return html;
  }

  function attachValues(root) {
    root.querySelectorAll("[data-ac-val]").forEach(node => {
      const show = () => {
        const p = node.closest(".ac-plot");
        const out = p ? p.querySelector("[data-ac-out]") : null;
        if (out) out.textContent = node.getAttribute("data-ac-val");
      };
      node.addEventListener("click", show);
      node.addEventListener("focus", show);
    });
  }

  function attachToggle(root) {
    root.querySelectorAll("[data-ac-metric]").forEach(btn => {
      btn.addEventListener("click", () => {
        const metric = btn.getAttribute("data-ac-metric");
        trafficMetric = metric;
        root.querySelectorAll("[data-ac-metric]").forEach(b => b.classList.toggle("active", b === btn));
        root.querySelectorAll("[data-ac-traffic]").forEach(d => {
          d.classList.toggle("hidden", d.getAttribute("data-ac-traffic") !== metric);
        });
      });
    });
  }

  function retailerFollows(subs) {
    if (!Array.isArray(subs.retailer_follows)) {
      return '<h4>Most followed retailers</h4><p class="ac-empty">\u2014</p>';
    }
    return topBars("Most followed retailers", subs.retailer_follows.map(f => ({ name: resolveName(f.name, "retailer"), count: f.count })), "No retailer follows yet.");
  }

  function render(el, data) {
    data = data || {};
    nameMaps = data.names || { makers: {}, retailers: {} };
    const subs = data.subscribers || {};
    const analytics = data.analytics || {};
    const rangeDays = data.rangeDays === 30 ? 30 : 7;

    let html = '<div class="ac-grid">';
    html += '<div class="ac-chart">' + subscribersByTier(subs, rangeDays) + '</div>';
    html += '<div class="ac-chart">' + topBars("Most followed makers / shops", (subs.follows || []).map(f => ({ name: resolveName(f.name), count: f.count })), "No follows yet.") + '</div>';
    html += '<div class="ac-chart">' + retailerFollows(subs) + '</div>';
    html += '<div class="ac-chart">' + trafficChart(analytics, rangeDays, trafficMetric) + '</div>';
    html += '<div class="ac-chart">' + topPens(analytics) + '</div>';
    html += '<div class="ac-chart">' + stockChart(data.restocks, data.stockError, rangeDays) + '</div>';
    html += '</div>';

    el.innerHTML = html;
    attachValues(el);
    attachToggle(el);
  }

  window.AdminCharts = { render: render };
})();
