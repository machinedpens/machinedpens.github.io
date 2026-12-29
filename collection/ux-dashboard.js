(function () {
  'use strict';

  var nextGlanceMode = 'count';
  var DEFAULT_SECTIONS = ['stats', 'makers', 'time', 'value', 'usage'];
  var SECTION_TITLES = {
    stats: 'Stats',
    makers: 'Spent by maker',
    time: 'Spent over time',
    value: 'Collection value',
    usage: 'Usage'
  };
  var SPEND_TYPES = { 'Buy': 1, 'Upgrade/Part': 1, 'Trade In': 1, 'Refund': 1, 'Return': 1 };

  function esc(s) { return window.MPUXDashboard._esc ? window.MPUXDashboard._esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  function injectStyles() {
    if (document.getElementById('ux-dash-styles')) return;
    var css = '' +
      '.ux-dash{display:flex;flex-direction:column;gap:16px;margin-inline:auto;width:100%;max-width:1280px;padding-inline:12px;box-sizing:border-box;}' +
      '.ux-dash *{box-sizing:border-box;}' +
      '.ux-carry-wrap,.ux-recap-wrap{min-width:0;}' +
      '.ux-dash-customize{display:flex;justify-content:flex-end;}' +
      '.ux-dash-customize button{min-height:44px;padding:8px 14px;border-radius:10px;border:1px solid var(--line);background:var(--paper);color:var(--ink);font-size:14px;cursor:pointer;}' +
      '.ux-dash-grid{display:grid;grid-template-columns:1fr;gap:16px;align-items:start;}' +
      '.ux-dash-grid > *{min-width:0;}' +
      '@media (min-width:1000px){.ux-dash-grid{grid-template-columns:1fr 1fr;}}' +
      '.ux-card{background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:14px;color:var(--ink);}' +
      '.ux-card h3{margin:0 0 10px;font-size:15px;font-weight:600;display:flex;align-items:center;justify-content:space-between;gap:8px;}' +
      '.ux-tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;}' +
      '@media (min-width:1000px){.ux-tiles-fewer{grid-template-columns:repeat(2,minmax(0,1fr));}}' +
      '.ux-tile{background:var(--chip);border-radius:12px;padding:10px 12px;min-width:0;}' +
      '.ux-tile-label{font-size:12px;color:var(--ink-2);margin-bottom:2px;}' +
      '.ux-tile-value{font-size:20px;font-weight:700;line-height:1.2;word-break:break-word;}' +
      '.ux-tile-detail{font-size:12px;color:var(--ink-3);margin-top:2px;}' +
      '.ux-pos{color:green;}.ux-neg{color:red;}' +
      '.ux-linkbtn{background:none;border:none;padding:6px 0;min-height:44px;color:var(--accent);font-size:13px;font-weight:600;cursor:pointer;text-align:left;display:inline-flex;align-items:center;}' +
      '.ux-btn{min-height:44px;padding:8px 14px;border-radius:10px;border:1px solid var(--line);background:var(--paper);color:var(--ink);font-size:14px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;}' +
      '.ux-btn:active{background:var(--chip-hover);}' +
      '.ux-btn-primary{background:var(--accent);color:var(--paper);border-color:var(--accent);}' +
      '.ux-btn-sm{min-height:44px;padding:6px 12px;font-size:13px;}' +
      '.ux-seg{display:inline-flex;border:1px solid var(--line);border-radius:10px;overflow:hidden;}' +
      '.ux-seg button{min-height:44px;min-width:44px;padding:6px 12px;border:none;background:var(--paper);color:var(--ink);font-size:13px;cursor:pointer;}' +
      '.ux-seg button[aria-pressed="true"]{background:var(--active);color:var(--ink);font-weight:600;}' +
      '.ux-makers{display:flex;flex-direction:column;gap:6px;}' +
      '.ux-maker-row{display:flex;align-items:center;gap:8px;width:100%;min-height:44px;padding:6px 8px;border:1px solid transparent;border-radius:10px;background:transparent;color:var(--ink);cursor:pointer;text-align:left;font-size:13px;}' +
      '.ux-maker-row:hover,.ux-maker-row:active{background:var(--chip-hover);}' +
      '.ux-maker-name{flex:0 1 34%;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;}' +
      '.ux-maker-barwrap{flex:1 1 auto;height:12px;background:var(--chip);border-radius:6px;overflow:hidden;min-width:24px;}' +
      '.ux-maker-bar{height:100%;background:var(--accent);border-radius:6px;}' +
      '.ux-maker-amt{flex:0 0 auto;font-variant-numeric:tabular-nums;font-weight:600;}' +
      '.ux-chart{display:flex;align-items:flex-end;gap:2px;height:150px;padding-top:6px;overflow-x:auto;-webkit-overflow-scrolling:touch;}' +
      '.ux-period{flex:1 1 0;min-width:26px;min-height:44px;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;padding:0;border:none;background:transparent;cursor:pointer;color:var(--ink);}' +
      '.ux-period-barwrap{position:relative;width:100%;flex:1 1 auto;display:flex;align-items:flex-end;justify-content:center;}' +
      '.ux-period-bar{width:70%;max-width:26px;background:var(--accent);border-radius:3px 3px 0 0;min-height:2px;}' +
      '.ux-period-bar.ux-negbar{background:var(--ink-3);border:1px dashed var(--ink-2);}' +
      '.ux-period-zero{height:2px;background:var(--line);}' +
      '.ux-period-label{font-size:12px;line-height:1.1;color:var(--ink-2);white-space:nowrap;min-height:14px;padding-top:2px;}' +
      '.ux-period-label.ux-stagger{margin-top:12px;}' +
      '.ux-hint{font-size:12px;color:var(--ink-3);margin-top:8px;}' +
      '.ux-undated{margin-top:8px;}' +
      '.ux-value-chart{width:100%;height:auto;display:block;}' +
      '.ux-value-chart text{font-size:12px;fill:var(--ink-2);}' +
      '.ux-usage-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;}' +
      '.ux-bottom{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;}' +
      '.ux-bottom .ux-links{flex:1 1 auto;min-width:0;font-size:13px;}' +
      '.ux-empty{text-align:center;padding:20px;}' +
      '.ux-empty p{color:var(--ink-2);font-size:14px;margin:8px 0 14px;}' +
      '.ux-modal-form{display:flex;flex-direction:column;gap:8px;max-height:60vh;overflow:auto;}' +
      '.ux-modal-row{display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--line);flex-wrap:wrap;}' +
      '.ux-modal-row label{display:flex;align-items:center;gap:8px;flex:1 1 auto;min-height:44px;font-size:14px;cursor:pointer;}' +
      '.ux-modal-row input[type="checkbox"]{width:20px;height:20px;}' +
      '.ux-modal-row .ux-move{display:flex;gap:4px;}' +
      '.ux-modal-row .ux-move button{min-height:44px;min-width:44px;border-radius:8px;border:1px solid var(--line);background:var(--paper);color:var(--ink);font-size:13px;cursor:pointer;}' +
      '.ux-modal-row .ux-move button[disabled]{opacity:.4;}' +
      '.ux-modal-actions{display:flex;gap:8px;justify-content:flex-end;margin-top:14px;}' +
      '.ux-modal-actions button{min-height:44px;padding:8px 16px;border-radius:10px;border:1px solid var(--line);background:var(--paper);color:var(--ink);font-size:14px;cursor:pointer;}' +
      '.ux-modal-actions .ux-save{background:var(--accent);color:var(--paper);border-color:var(--accent);}' +
      '.ux-value-meta{font-size:13px;color:var(--ink-2);margin-bottom:8px;}' +
      '.ux-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;}' +
      '@media (prefers-reduced-motion:reduce){.ux-dash *{animation:none !important;transition:none !important;}}';
    var st = document.createElement('style');
    st.id = 'ux-dash-styles';
    st.textContent = css;
    document.head.appendChild(st);
  }

  function moneyOrZero(ctx, n) { return ctx.money(Number.isFinite(n) ? n : 0); }

  function renderStats(ctx) {
    var totals = ctx.model().totals || {};
    var spent = moneyOrZero(ctx, totals.totalSpent);
    var owned = String(totals.ownedNow != null ? totals.ownedNow : 0);
    var ever = String(totals.pensEver != null ? totals.pensEver : 0);
    var pl = Number(totals.realizedPL || 0);
    var plCls = pl > 0 ? 'ux-pos' : (pl < 0 ? 'ux-neg' : '');
    var estVal = totals.estimatedValue != null ? moneyOrZero(ctx, totals.estimatedValue) : '—';
    var unvalued = Number(totals.unvaluedOwned || 0);
    var h = '<section class="ux-card" data-ux-section="stats"><h3>Summary</h3><div class="ux-tiles">';
    h += '<div class="ux-tile"><div class="ux-tile-label">Total spent</div><div class="ux-tile-value">' + esc(spent) + '</div></div>';
    h += '<div class="ux-tile"><div class="ux-tile-label">Owned now</div><div class="ux-tile-value">' + esc(owned) + '</div><div class="ux-tile-detail">of ' + esc(ever) + ' ever owned</div></div>';
    h += '<div class="ux-tile"><div class="ux-tile-label">Profit from sales</div><div class="ux-tile-value ' + plCls + '">' + esc(moneyOrZero(ctx, pl)) + '</div></div>';
    h += '<div class="ux-tile"><div class="ux-tile-label">Est. value</div><div class="ux-tile-value">' + esc(estVal) + '</div>';
    if (unvalued > 0) {
      h += '<button type="button" class="ux-linkbtn" data-ux-add-values="1">Add values for ' + esc(unvalued) + ' pens</button>';
    }
    h += '</div></div></section>';
    return h;
  }

  function renderMakers(ctx) {
    var list = (ctx.model().spendByMaker || []).filter(function (r) { return r && Number(r.spend) > 0; });
    list = list.slice().sort(function (a, b) { return Number(b.spend) - Number(a.spend); }).slice(0, 8);
    var h = '<section class="ux-card" data-ux-section="makers"><h3>Spent by maker</h3>';
    if (!list.length) {
      h += '<div class="ux-hint">No spending by maker yet.</div></section>';
      return h;
    }
    var max = Number(list[0].spend) || 1;
    h += '<div class="ux-makers">';
    list.forEach(function (r) {
      var pct = Math.max(2, Math.round((Number(r.spend) / max) * 100));
      var name = r.maker || 'Unknown';
      var amt = moneyOrZero(ctx, Number(r.spend));
      h += '<button type="button" class="ux-maker-row" data-ux-maker="' + esc(r.maker == null ? '' : r.maker) + '" aria-label="' + esc(name + ': ' + amt + '. View log entries') + '">';
      h += '<span class="ux-maker-name">' + esc(name) + '</span>';
      h += '<span class="ux-maker-barwrap" aria-hidden="true"><span class="ux-maker-bar" style="width:' + pct + '%"></span></span>';
      h += '<span class="ux-maker-amt">' + esc(amt) + '</span>';
      h += '</button>';
    });
    h += '</div></section>';
    return h;
  }

  function monthKey(dateStr) { return (dateStr || '').slice(0, 7); }
  function yearOf(dateStr) { return (dateStr || '').slice(0, 4); }

  function addMonths(ym, delta) {
    var y = parseInt(ym.slice(0, 4), 10);
    var m = parseInt(ym.slice(5, 7), 10) - 1 + delta;
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return String(y) + '-' + String(m + 1).padStart(2, '0');
  }

  function monthLabel(ym) {
    var y = parseInt(ym.slice(0, 4), 10);
    var m = parseInt(ym.slice(5, 7), 10);
    var names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return names[m - 1] + ' ' + y;
  }

  function buildMonthly(byMonth, today) {
    var map = {};
    var keys = [];
    (byMonth || []).forEach(function (r) {
      if (r && r.month) {
        map[r.month] = (map[r.month] || 0) + Number(r.spend || 0);
        keys.push(r.month);
      }
    });
    keys.sort();
    var firstKey = keys.length ? keys[0] : null;
    var latestKey = keys.length ? keys[keys.length - 1] : null;
    var curMonth = monthKey(today || new Date().toISOString().slice(0, 10));
    var end = curMonth;
    if (latestKey && latestKey < addMonths(curMonth, -11)) end = latestKey;
    var start = addMonths(end, -11);
    if (firstKey && firstKey > start) start = firstKey;
    var out = [];
    var k = start;
    var guard = 0;
    while (k <= end && guard < 240) {
      out.push({ key: k, label: monthLabel(k), spend: map[k] || 0 });
      k = addMonths(k, 1);
      guard++;
    }
    return out;
  }

  function buildYearly(byYear, today) {
    var map = {};
    var keys = [];
    (byYear || []).forEach(function (r) {
      if (r && r.year) {
        map[String(r.year)] = (map[String(r.year)] || 0) + Number(r.spend || 0);
        keys.push(String(r.year));
      }
    });
    keys.sort();
    var firstKey = keys.length ? keys[0] : null;
    var latestKey = keys.length ? keys[keys.length - 1] : null;
    var curYear = String(new Date().getFullYear());
    if (today && /^\d{4}/.test(today)) curYear = today.slice(0, 4);
    var end = curYear;
    if (latestKey && Number(latestKey) < Number(curYear) - 9) end = latestKey;
    var startYear = Number(end) - 9;
    if (firstKey && Number(firstKey) > startYear) startYear = Number(firstKey);
    var out = [];
    var guard = 0;
    for (var y = startYear; y <= Number(end) && guard < 120; y++) {
      out.push({ key: String(y), label: String(y), spend: map[String(y)] || 0 });
      guard++;
    }
    return out;
  }

  function renderPeriods(ctx, periods, grain) {
    var max = 0;
    periods.forEach(function (p) { var a = Math.abs(Number(p.spend) || 0); if (a > max) max = a; });
    if (max <= 0) max = 1;
    var n = periods.length;
    var staggerEvery = n > 12 ? 3 : (n > 8 ? 2 : 1);
    var h = '<div class="ux-chart" role="group" aria-label="Spending chart">';
    periods.forEach(function (p, i) {
      var val = Number(p.spend) || 0;
      var abs = Math.abs(val);
      var hPx = abs === 0 ? 0 : Math.max(3, Math.round((abs / max) * 110));
      var neg = val < 0;
      var labelText = grain === 'month' ? shortMonthLabel(p.label) : p.label;
      var aria = p.label + ': ' + moneyOrZero(ctx, val) + '. View log entries';
      var barClass = 'ux-period-bar' + (neg ? ' ux-negbar' : '');
      var barStyle = hPx > 0 ? 'height:' + hPx + 'px' : '';
      var labelCls = 'ux-period-label' + ((staggerEvery > 1 && (i % staggerEvery) === 1) ? ' ux-stagger' : '');
      h += '<button type="button" class="ux-period" data-ux-period="' + esc(p.key) + '" data-ux-grain="' + esc(grain) + '" aria-label="' + esc(aria) + '">';
      h += '<span class="ux-period-barwrap" aria-hidden="true">';
      if (hPx > 0) h += '<span class="' + barClass + '" style="' + barStyle + '"></span>';
      else h += '<span class="ux-period-zero"></span>';
      h += '</span>';
      h += '<span class="' + labelCls + '" aria-hidden="true">' + esc(labelText) + '</span>';
      h += '</button>';
    });
    h += '</div>';
    return h;
  }

  function shortMonthLabel(label) {
    var parts = String(label).split(' ');
    if (parts.length === 2) return parts[0] + " '" + parts[1].slice(-2);
    return label;
  }

  function renderTime(ctx) {
    var model = ctx.model();
    var today = model.today || new Date().toISOString().slice(0, 10);
    var filters = (ctx.state && ctx.state.filters) || {};
    var grain = filters.spendGrain === 'year' ? 'year' : 'month';
    var periods = grain === 'year'
      ? buildYearly(model.spendByYear, today)
      : buildMonthly(model.spendByMonth, today);
    var h = '<section class="ux-card" data-ux-section="time"><h3>Spent over time';
    h += '<span class="ux-seg" role="group" aria-label="Chart grain">';
    h += '<button type="button" data-ux-grain-set="month" aria-pressed="' + (grain === 'month') + '">Month</button>';
    h += '<button type="button" data-ux-grain-set="year" aria-pressed="' + (grain === 'year') + '">Year</button>';
    h += '</span></h3>';
    if (!periods.length) {
      h += '<div class="ux-hint">No spending recorded yet.</div>';
    } else {
      h += renderPeriods(ctx, periods, grain);
      h += '<div class="ux-hint">Select a bar to see the pens behind it.</div>';
    }
    var undated = 0;
    (model.txns || []).forEach(function (t) {
      if (!t) return;
      if (SPEND_TYPES[t.type] && !t.date) undated++;
    });
    if (undated > 0) {
      h += '<div class="ux-undated"><button type="button" class="ux-btn ux-btn-sm" data-ux-undated="1">' + esc(undated) + ' transactions without a date</button></div>';
    }
    h += '</section>';
    return h;
  }

  function renderValue(ctx) {
    var snaps = (ctx.model().snapshots || []).filter(function (s) { return s && s.date; });
    snaps = snaps.slice().sort(function (a, b) { return String(a.date) < String(b.date) ? -1 : 1; });
    var h = '<section class="ux-card" data-ux-section="value"><h3>Collection value';
    h += '<button type="button" class="ux-btn ux-btn-sm" data-ux-snapshot="1">Save snapshot</button></h3>';
    if (snaps.length === 0) {
      h += '<div class="ux-hint">No snapshots saved yet. Save one to start tracking collection value.</div>';
    } else if (snaps.length === 1) {
      var s = snaps[0];
      h += '<div class="ux-value-meta">Latest: ' + esc(ctx.date(s.date)) + ' — ' + esc(moneyOrZero(ctx, Number(s.estimatedValue))) + '</div>';
      h += '<div class="ux-hint">Save another snapshot to see a trend line.</div>';
    } else {
      h += renderValueChart(ctx, snaps);
    }
    h += '</section>';
    return h;
  }

  function renderValueChart(ctx, snaps) {
    var W = 340, H = 190, padL = 48, padR = 14, padT = 18, padB = 34;
    var vals = snaps.map(function (s) { return Number(s.estimatedValue) || 0; });
    var min = Math.min.apply(null, vals);
    var max = Math.max.apply(null, vals);
    if (min === max) { min = min - 1; max = max + 1; }
    var range = max - min;
    var innerW = W - padL - padR;
    var innerH = H - padT - padB;
    function x(i) { return snaps.length === 1 ? padL + innerW / 2 : padL + (i / (snaps.length - 1)) * innerW; }
    function y(v) { return padT + innerH - ((v - min) / range) * innerH; }
    var pts = snaps.map(function (s, i) { return x(i).toFixed(1) + ',' + y(Number(s.estimatedValue) || 0).toFixed(1); }).join(' ');
    var svg = '<svg class="ux-value-chart" viewBox="0 0 340 190" role="img" aria-label="Collection value over time">';
    svg += '<line x1="' + padL + '" y1="' + (padT + innerH) + '" x2="' + (W - padR) + '" y2="' + (padT + innerH) + '" stroke="currentColor" stroke-opacity="0.2" />';
    var midVal = (min + max) / 2;
    svg += '<text x="4" y="' + (y(max) + 4).toFixed(1) + '">' + esc(ctx.money(max)) + '</text>';
    svg += '<text x="4" y="' + (y(midVal) + 4).toFixed(1) + '">' + esc(ctx.money(midVal)) + '</text>';
    svg += '<text x="4" y="' + (y(min) + 4).toFixed(1) + '">' + esc(ctx.money(min)) + '</text>';
    svg += '<polyline fill="none" stroke="var(--accent)" stroke-width="2" points="' + pts + '" />';
    snaps.forEach(function (s, i) {
      var cx = x(i), cy = y(Number(s.estimatedValue) || 0);
      svg += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="3" fill="var(--accent)" />';
    });
    var firstIdx = 0, lastIdx = snaps.length - 1;
    var midIdx = Math.floor((firstIdx + lastIdx) / 2);
    [firstIdx, midIdx, lastIdx].forEach(function (idx, k) {
      var s = snaps[idx];
      var anchor = k === 0 ? 'start' : (k === 2 ? 'end' : 'middle');
      var tx = k === 0 ? padL : (k === 2 ? W - padR : x(idx));
      svg += '<text x="' + tx.toFixed(1) + '" y="' + (H - 10) + '" text-anchor="' + anchor + '">' + esc(ctx.date(s.date)) + '</text>';
    });
    svg += '</svg>';
    return svg;
  }

  function renderUsage(ctx) {
    var totals = ctx.model().totals || {};
    var uses = totals.usesLast30Days != null ? totals.usesLast30Days : 0;
    var rotate = totals.pensToRotate != null ? totals.pensToRotate : 0;
    var h = '<section class="ux-card" data-ux-section="usage"><h3>Usage</h3>';
    h += '<div class="ux-tiles">';
    h += '<div class="ux-tile"><div class="ux-tile-label">Uses last 30 days</div><div class="ux-tile-value">' + esc(String(uses)) + '</div></div>';
    h += '<div class="ux-tile"><div class="ux-tile-label">Pens to rotate</div><div class="ux-tile-value">' + esc(String(rotate)) + '</div></div>';
    h += '</div>';
    h += '<div class="ux-usage-actions"><button type="button" class="ux-btn" data-ux-open-usage="1">Open usage</button></div>';
    h += '</section>';
    return h;
  }

  function renderSection(ctx, key) {
    if (key === 'stats') return renderStats(ctx);
    if (key === 'makers') return window.MPNextDash ? window.MPNextDash.makerSectionHtml(ctx, nextGlanceMode) : renderMakers(ctx);
    if (key === 'time') return renderTime(ctx);
    if (key === 'value') return renderValue(ctx);
    if (key === 'usage') return renderUsage(ctx);
    return '';
  }

  function normalizePref(prefVal) {
    if (!Array.isArray(prefVal)) return DEFAULT_SECTIONS.slice();
    return prefVal.filter(function (k) { return DEFAULT_SECTIONS.indexOf(k) !== -1; });
  }

  function readSections(ctx) {
    var p = ctx.pref('dashboardSections', null);
    if (p === null || p === undefined) return { isDefault: true, list: DEFAULT_SECTIONS.slice() };
    return { isDefault: false, list: normalizePref(p) };
  }

  function renderEmpty(ctx) {
    var h = '<div class="ux-dash"><section class="ux-card ux-empty">';
    h += '<h3>No pens yet.</h3>';
    h += '<p>Add your first pen to start seeing spending, value, and usage summaries here.</p>';
    h += '<button type="button" id="mc-first-pen" class="ux-btn ux-btn-primary">Add your first pen</button>';
    h += '</section></div>';
    return h;
  }

  function render(ctx) {
    var root = ctx.root();
    var model = ctx.model();
    var pens = (model.pens || []).filter(function (p) { return p; });
    if (!pens.length) {
      root.innerHTML = renderEmpty(ctx);
      bindEmpty(ctx);
      return;
    }
    var html = '<div class="ux-dash">';
    if (window.MPUXCarry && typeof window.MPUXCarry.dashboardHtml === 'function') {
      html += '<div class="ux-carry-wrap">' + window.MPUXCarry.dashboardHtml(ctx) + '</div>';
    }
    if (window.MPUXRecap && typeof window.MPUXRecap.extras === 'function') {
      html += '<div class="ux-recap-wrap">' + window.MPUXRecap.extras(ctx) + '</div>';
    }
    html += '<div class="ux-dash-customize"><button type="button" data-ux-customize="1">Customize dashboard</button></div>';
    var sec = readSections(ctx);
    if (!sec.list.length) {
      html += '<section class="ux-card"><div class="ux-hint">No sections selected. Use Customize dashboard to choose what to show.</div></section>';
    } else {
      html += '<div class="ux-dash-grid">';
      sec.list.forEach(function (k) { html += renderSection(ctx, k); });
      html += '</div>';
    }
    html += '<section class="ux-card ux-bottom">';
    html += '<button type="button" class="ux-btn" data-ux-wishlist="1">Wishlist</button>';
    html += '<div class="ux-links">' + (ctx.links() || '') + '</div>';
    html += '</section>';
    html += '</div>';
    root.innerHTML = html;
    if (window.MPUXCarry && typeof window.MPUXCarry.bindDashboard === 'function') {
      window.MPUXCarry.bindDashboard(ctx);
    }
    if (window.MPUXRecap && typeof window.MPUXRecap.bindExtras === 'function') {
      window.MPUXRecap.bindExtras(ctx);
    }
    bindDashboard(ctx, root);
  }

  function bindEmpty(ctx) {
    var btn = document.getElementById('mc-first-pen');
    if (btn) {
      btn.addEventListener('click', function () {
        if (typeof ctx.prepareAdd === 'function') ctx.prepareAdd();
        ctx.go('#add');
      });
    }
  }

  function bindDashboard(ctx, root) {
    var customize = root.querySelector('[data-ux-customize]');
    if (customize) customize.addEventListener('click', function () { openCustomize(ctx); });

    root.querySelectorAll('[data-ux-add-values]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var f = ctx.state.filters || (ctx.state.filters = {});
        f.status = 'Owned';
        f.maker = '';
        f.material = '';
        f.search = '';
        f.unvalued = true;
        if (typeof ctx.saveGallery === 'function') ctx.saveGallery();
        ctx.go('#pens');
      });
    });

    if (window.MPNextDash) {
      window.MPNextDash.bindMakerSection(root, ctx, {
        toggle: function () {
          nextGlanceMode = nextGlanceMode === 'spend' ? 'count' : 'spend';
          ctx.render();
        },
        set: function (mode) {
          nextGlanceMode = mode === 'spend' ? 'spend' : 'count';
          ctx.render();
        },
        maker: function (maker, mode) {
          var pens = window.MPNextDash.pensForMaker(ctx.model(), maker, mode);
          var spend = mode === 'spend';
          window.MPNextDash.showPens(ctx, maker, pens.map(function (p) {
            return spend ? { pen: p, amount: p._nextSpend != null ? p._nextSpend : 0 } : { pen: p };
          }), { subtitle: spend ? 'Spent by maker' : 'Pens by maker' });
        }
      });
    }
    root.querySelectorAll('[data-ux-maker]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var maker = btn.getAttribute('data-ux-maker') || '';
        ctx.openLog({ maker: maker });
      });
    });

    root.querySelectorAll('[data-ux-grain-set]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var g = btn.getAttribute('data-ux-grain-set');
        if (!ctx.state.filters) ctx.state.filters = {};
        ctx.state.filters.spendGrain = g;
        if (typeof ctx.saveGallery === 'function') ctx.saveGallery();
        ctx.render();
      });
    });

    root.querySelectorAll('[data-ux-period]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-ux-period') || '';
        var grain = btn.getAttribute('data-ux-grain') || 'month';
        if (window.MPNextDash) {
          var rows = window.MPNextDash.pensForPeriod(ctx.model(), grain, key);
          window.MPNextDash.showPens(ctx, key, rows);
          return;
        }
        if (grain === 'year') ctx.openLog({ year: key });
        else ctx.openLog({ period: key });
      });
    });

    root.querySelectorAll('[data-ux-undated]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (window.MPNextDash) {
          window.MPNextDash.showPens(ctx, 'Without a date', window.MPNextDash.pensUndated(ctx.model()));
          return;
        }
        ctx.openLog({ undated: true });
      });
    });

    root.querySelectorAll('[data-ux-snapshot]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        Promise.resolve(ctx.snapshot(btn)).catch(function () {});
      });
    });

    root.querySelectorAll('[data-ux-open-usage]').forEach(function (btn) {
      btn.addEventListener('click', function () { ctx.go('#usage'); });
    });

    root.querySelectorAll('[data-ux-wishlist]').forEach(function (btn) {
      btn.addEventListener('click', function () { ctx.go('#wishlist'); });
    });
  }

  function openCustomize(ctx) {
    var cur = readSections(ctx);
    var list = cur.list.length ? cur.list.slice() : [];
    var all = DEFAULT_SECTIONS.slice();
    var state = { order: all.filter(function (k) { return list.indexOf(k) !== -1; }), checked: {} };
    state.order.concat(all.filter(function (k) { return list.indexOf(k) === -1; })).forEach(function (k) {
      state.checked[k] = list.indexOf(k) !== -1;
    });

    function rowHtml(k) {
      var checked = state.checked[k] ? ' checked' : '';
      var idx = state.order.indexOf(k);
      var upDis = idx <= 0 ? ' disabled' : '';
      var downDis = (idx === -1 || idx >= state.order.length - 1) ? ' disabled' : '';
      return '<div class="ux-modal-row" data-ux-key="' + esc(k) + '">' +
        '<label><input type="checkbox" data-ux-check="' + esc(k) + '"' + checked + '>' + esc(SECTION_TITLES[k]) + '</label>' +
        '<span class="ux-move">' +
        '<button type="button" data-ux-up="' + esc(k) + '"' + upDis + ' aria-label="Move ' + esc(SECTION_TITLES[k]) + ' up">▲</button>' +
        '<button type="button" data-ux-down="' + esc(k) + '"' + downDis + ' aria-label="Move ' + esc(SECTION_TITLES[k]) + ' down">▼</button>' +
        '</span></div>';
    }

    function buildModalHtml() {
      var allSorted = state.order.concat(DEFAULT_SECTIONS.filter(function (k) { return state.order.indexOf(k) === -1; }));
      var rows = allSorted.map(rowHtml).join('');
      return '<div class="ux-modal-customize"><h3>Customize dashboard</h3>' +
        '<div class="ux-hint">Check sections to show. Use arrows to reorder.</div>' +
        '<div class="ux-modal-form">' + rows + '</div>' +
        '<div class="ux-modal-actions">' +
        '<button type="button" data-ux-cancel="1">Cancel</button>' +
        '<button type="button" class="ux-save" data-ux-save="1">Save</button>' +
        '</div></div>';
    }

    function rewire() {
      var modal = ctx.modal && ctx.modal();
      if (!modal) return;
      modal.querySelectorAll('[data-ux-check]').forEach(function (cb) {
        cb.addEventListener('change', function () {
          var k = cb.getAttribute('data-ux-check');
          state.checked[k] = cb.checked;
          if (cb.checked && state.order.indexOf(k) === -1) state.order.push(k);
          if (!cb.checked) {
            var idx = state.order.indexOf(k);
            if (idx !== -1) state.order.splice(idx, 1);
          }
          modal.innerHTML = buildModalHtml();
          rewire();
        });
      });
      modal.querySelectorAll('[data-ux-up]').forEach(function (b) {
        b.addEventListener('click', function () {
          var k = b.getAttribute('data-ux-up');
          var i = state.order.indexOf(k);
          if (i > 0) { var tmp = state.order[i - 1]; state.order[i - 1] = state.order[i]; state.order[i] = tmp; }
          modal.innerHTML = buildModalHtml();
          rewire();
        });
      });
      modal.querySelectorAll('[data-ux-down]').forEach(function (b) {
        b.addEventListener('click', function () {
          var k = b.getAttribute('data-ux-down');
          var i = state.order.indexOf(k);
          if (i !== -1 && i < state.order.length - 1) { var tmp = state.order[i + 1]; state.order[i + 1] = state.order[i]; state.order[i] = tmp; }
          modal.innerHTML = buildModalHtml();
          rewire();
        });
      });
      var cancel = modal.querySelector('[data-ux-cancel]');
      if (cancel) cancel.addEventListener('click', function () { ctx.closeModal(); });
      var save = modal.querySelector('[data-ux-save]');
      if (save) save.addEventListener('click', function () {
        var finalList = state.order.filter(function (k) { return state.checked[k]; });
        Promise.resolve(ctx.setPref('dashboardSections', finalList)).then(function () { ctx.closeModal(); ctx.render(); }).catch(function () {});
      });
    }

    ctx.openModal(buildModalHtml());
    rewire();
  }

  window.MPUXDashboard = {
    render: render,
    _esc: function (s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }
  };

  injectStyles();
})();
