(function () {
  'use strict';
  var uxLocal = {recapMonth:'', recapSpend:false, timelineAll:null};
  if (window.MPUXRecap) return;

  var css = '' +
    '.ux-recap{max-width:960px;margin:0 auto;padding:0 0 32px}' +
    '.ux-recap h1{font-size:1.5rem;margin:.2rem 0 .1rem}' +
    '.ux-r-back{display:inline-flex;align-items:center;min-height:44px;min-width:44px;color:var(--ink-2);text-decoration:none;font-weight:600}' +
    '.ux-r-private{font-size:.78rem;color:var(--ink-3);margin-top:-.3rem}' +
    '.ux-r-mnav{display:flex;align-items:center;gap:8px;margin:14px 0}' +
    '.ux-r-mnav button{min-width:44px;min-height:44px;border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:12px;font-size:1.1rem;cursor:pointer}' +
    '.ux-r-mnav select{flex:1;min-height:44px;border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:12px;padding:0 10px;font-size:1rem}' +
    '.ux-r-cards{display:grid;gap:12px}' +
    '.ux-r-card{background:var(--paper);border:1px solid var(--line);border-radius:16px;padding:16px}' +
    '.ux-r-card h2{font-size:.85rem;text-transform:uppercase;letter-spacing:.04em;color:var(--ink-3);margin:0 0 8px}' +
    '.ux-r-big{font-size:2rem;font-weight:700;line-height:1.1;color:var(--ink)}' +
    '.ux-r-sub{color:var(--ink-2);font-size:.9rem;margin-top:4px}' +
    '.ux-r-potm{display:flex;align-items:center;gap:12px}' +
    '.ux-r-potm .ux-photo{width:56px;height:56px;flex:0 0 56px;border-radius:12px;overflow:hidden;display:flex;align-items:center;justify-content:center;background:var(--chip);color:var(--ink-3);font-weight:700}' +
    '.ux-r-potm .ux-photo img{width:100%;height:100%;object-fit:cover}' +
    '.ux-r-potm a{color:var(--ink);text-decoration:none;font-weight:600;min-height:44px;display:flex;align-items:center}' +
    '.ux-r-cal{display:grid;grid-template-columns:repeat(7,1fr);gap:4px}' +
    '.ux-r-cal i{font-style:normal;font-size:.7rem;color:var(--ink-3);text-align:center;padding:2px 0}' +
    '.ux-r-cal b{font-weight:400;font-size:.8rem;text-align:center;padding:6px 0;border-radius:8px;color:var(--ink-2);min-height:28px;background:transparent}' +
    '.ux-r-cal b.on{background:var(--accent);color:#fff;font-weight:700}' +
    '.ux-r-cal b.today{outline:1.5px solid var(--accent)}' +
    '.ux-r-cal b.dim{opacity:.25}' +
    '.ux-r-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}' +
    '.ux-r-actions button{min-height:44px;padding:0 18px;border-radius:12px;border:1px solid var(--line);background:var(--paper);color:var(--ink);font-weight:600;font-size:.95rem;cursor:pointer}' +
    '.ux-r-actions button.primary{background:var(--accent);border-color:var(--accent);color:#fff}' +
    '.ux-r-empty{text-align:center;padding:28px 12px;color:var(--ink-2)}' +
    '.ux-r-mil{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}' +
    '.ux-r-mil span{padding:6px 12px;border-radius:999px;background:var(--chip);color:var(--ink-2);font-size:.85rem;font-weight:600}' +
    '.ux-r-extra-card{margin-top:16px}' +
    '.ux-r-extra-card a{color:var(--ink);text-decoration:none;font-weight:600;min-height:44px;display:flex;align-items:center;gap:8px}' +
    '.ux-dash{margin-top:14px}' +
    '.ux-dash-link{font-size:.9rem;color:var(--ink-2)}' +
    '.ux-mem{background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:14px;margin-top:12px;display:flex;gap:10px;align-items:flex-start}' +
    '.ux-mem div{flex:1}' +
    '.ux-mem a{color:var(--ink);font-weight:600;text-decoration:none}' +
    '.ux-mem p{margin:0;color:var(--ink-2);font-size:.92rem}' +
    '.ux-mem-x{min-width:44px;min-height:44px;border:none;background:transparent;color:var(--ink-3);font-size:1.2rem;cursor:pointer}' +
    '.ux-det-sec{margin:18px 0;background:var(--paper);border:1px solid var(--line);border-radius:16px;padding:14px}' +
    '.ux-det-sec h2{font-size:.85rem;text-transform:uppercase;letter-spacing:.04em;color:var(--ink-3);margin:0 0 10px}' +
    '.ux-patina{display:flex;gap:10px}' +
    '.ux-patina figure{flex:1;margin:0;min-width:0}' +
    '.ux-patina img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:12px;display:block;background:var(--chip)}' +
    '.ux-patina figcaption{font-size:.78rem;color:var(--ink-3);margin-top:4px}' +
    '.ux-timeline{list-style:none;margin:0;padding:0}' +
    '.ux-tl-item{display:flex;gap:10px;padding:10px 0;border-bottom:1px solid var(--line)}' +
    '.ux-tl-item:last-child{border-bottom:none}' +
    '.ux-tl-d{flex:0 0 88px;font-size:.78rem;color:var(--ink-3);padding-top:2px}' +
    '.ux-tl-c{flex:1;min-width:0;font-size:.94rem;color:var(--ink)}' +
    '.ux-tl-c .mc-muted{font-size:.82rem}' +
    '.ux-tl-btn{background:var(--chip);border:none;color:var(--ink);border-radius:10px;padding:8px 12px;min-height:44px;font-size:.9rem;cursor:pointer;text-align:left;width:100%}' +
    '.ux-tl-btn:active{background:var(--chip-hover)}' +
    '.ux-tbl{width:100%;max-width:100%}' +
    '.ux-showall{min-height:44px;width:100%;margin-top:10px;border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:12px;font-weight:600;cursor:pointer}' +
    '.ux-modal-prev img{width:100%;height:auto;border-radius:12px;display:block}' +
    '.ux-modal-prev .ux-dl{display:flex;align-items:center;justify-content:center;min-height:48px;margin-top:12px;border-radius:12px;background:var(--accent);color:#fff;font-weight:700;text-decoration:none}' +
    '.ux-modal-prev .ux-cl{min-height:44px;width:100%;margin-top:8px;border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:12px;font-weight:600;cursor:pointer}' +
    '@media(prefers-reduced-motion:reduce){.ux-recap *,.ux-dash *,.ux-det-sec *{transition:none!important;animation:none!important}}';

  var styleEl = document.createElement('style');
  styleEl.setAttribute('data-ux', 'recap');
  styleEl.textContent = css;
  (document.head || document.documentElement).appendChild(styleEl);

  var dismissedMemory = '';
  try { dismissedMemory = localStorage.getItem('mpux.dismissedMemory') || ''; } catch (e) {}

  function ym(d) { return d.slice(0, 7); }
  function ymPrev(ymVal) {
    var y = +ymVal.slice(0, 4), m = +ymVal.slice(5, 7) - 1;
    if (m < 1) { m = 12; y--; }
    return y + '-' + (m < 10 ? '0' : '') + m;
  }
  function ymNext(ymVal) {
    var y = +ymVal.slice(0, 4), m = +ymVal.slice(5, 7) + 1;
    if (m > 12) { m = 1; y++; }
    return y + '-' + (m < 10 ? '0' : '') + m;
  }
  function ymLabel(ymVal) {
    var d = new Date(+ymVal.slice(0, 4), +ymVal.slice(5, 7) - 1, 1);
    return d.toLocaleString(undefined, { month: 'long', year: 'numeric' });
  }
  function daysInMonth(ymVal) {
    return new Date(+ymVal.slice(0, 4), +ymVal.slice(5, 7), 0).getDate();
  }
  function lastDayStr(ymVal) {
    var d = daysInMonth(ymVal);
    return ymVal + '-' + (d < 10 ? '0' : '') + d;
  }

  function availMonths(ctx) {
    var m = ctx.model(), set = {}, k;
    (m.usage || []).forEach(function (u) { if (u.date) set[u.date.slice(0, 7)] = 1; });
    (m.txns || []).forEach(function (t) { if (t.date) set[t.date.slice(0, 7)] = 1; });
    var arr = Object.keys(set).sort();
    var cur = (m.today || '').slice(0, 7);
    if (cur) { if (arr.indexOf(cur) < 0) arr.push(cur); arr.sort(); }
    var prev = cur ? ymPrev(cur) : arr[arr.length - 1];
    if (prev && arr.indexOf(prev) < 0) { arr.push(prev); arr.sort(); }
    return arr.length ? arr : [prev || cur].filter(Boolean);
  }

  function defaultMonth(ctx) {
    var m = ctx.model(), cur = (m.today || '').slice(0, 7);
    if (!cur) return (availMonths(ctx)[0] || '');
    var prev = ymPrev(cur);
    var today = m.today;
    var last = lastDayStr(cur);
    if (today === last) return cur;
    var usage = m.usage || [];
    var prevHas = usage.some(function (u) { return u.date && u.date.slice(0, 7) === prev; });
    var curHas = usage.some(function (u) { return u.date && u.date.slice(0, 7) === cur; });
    if (!prevHas && curHas) return cur;
    return prev;
  }

  function monthUsage(ctx, ymVal) {
    return (ctx.model().usage || []).filter(function (u) { return u.date && u.date.slice(0, 7) === ymVal; });
  }

  function recapData(ctx, ymVal) {
    var m = ctx.model();
    var usage = monthUsage(ctx, ymVal);
    var dates = {}, penDays = {}, penSet = {};
    usage.forEach(function (u) {
      dates[u.date] = 1;
      if (!penDays[u.penId]) penDays[u.penId] = {};
      penDays[u.penId][u.date] = 1;
      penSet[u.penId] = 1;
    });
    var distDates = Object.keys(dates).sort();
    var potm = null, best = 0;
    Object.keys(penDays).forEach(function (pid) {
      var n = Object.keys(penDays[pid]).length;
      if (n > best) { best = n; potm = pid; }
    });
    var owned = (m.pens || []).filter(function (p) { return p.status === 'Owned'; }).length;
    // pen back into rotation
    var back = null;
    (m.pens || []).forEach(function (p) {
      if (!penDays[p.id]) return;
      var before = (p.usageDates || []).filter(function (d) { return d < ymVal + '-' + '01'; }).sort();
      if (!before.length) return;
      var lastBefore = before[before.length - 1];
      var firstInMonth = Object.keys(penDays[p.id]).sort()[0];
      var gap = ctx.diff(lastBefore, firstInMonth);
      if (gap >= 14 && !back) back = p;
    });
    // milestones
    var miles = [];
    (m.pens || []).forEach(function (p) {
      var uds = (p.usageDates || []).filter(function (d) { return d.slice(0, 7) === ymVal; }).sort();
      if (!uds.length) return;
      var all = (p.usageDates || []).slice().sort();
      var idx = all.indexOf(uds[uds.length - 1]);
      [10, 50, 100].forEach(function (n) {
        if (all.length >= n) {
          var hit = all[n - 1];
          if (hit && hit.slice(0, 7) === ymVal) miles.push({ pen: p, n: n, date: hit });
        }
      });
      if (p.acquired && p.acquired.slice(0, 7) === ymVal) {
        var years = +ymVal.slice(0, 4) - +p.acquired.slice(0, 4);
        if (years >= 1) miles.push({ pen: p, years: years, date: p.acquired, anniv: true });
      }
    });
    return {
      ym: ymVal, usage: usage, dates: distDates, penDays: penDays,
      potm: potm ? ctx.find(potm) : null, potmDays: best,
      owned: owned, usedPens: Object.keys(penSet).length,
      back: back, mils: miles
    };
  }

  function spending(ctx, ymVal) {
    var m = ctx.model();
    var total = 0, undated = 0, count = 0;
    var plus = { 'Buy': 1, 'Upgrade/Part': 1, 'Trade In': 1 };
    var minus = { 'Refund': 1, 'Return': 1 };
    (m.txns || []).forEach(function (t) {
      if (!t.date) {
        if (plus[t.type] || minus[t.type]) undated++;
        return;
      }
      if (t.date.slice(0, 7) !== ymVal) return;
      if (plus[t.type]) { total += (+t.lineTotal || 0); count++; }
      else if (minus[t.type]) { total -= (+t.lineTotal || 0); count++; }
    });
    return { total: total, undated: undated, count: count };
  }

  function renderCal(data, ymVal) {
    var first = new Date(+ymVal.slice(0, 4), +ymVal.slice(5, 7) - 1, 1);
    var startDow = first.getDay();
    var dim = daysInMonth(ymVal);
    var today = ctxModelToday;
    var h = '<div class="ux-r-cal">';
    ['S', 'M', 'T', 'W', 'T', 'F', 'S'].forEach(function (d) { h += '<i>' + d + '</i>'; });
    for (var i = 0; i < startDow; i++) h += '<b class="dim"></b>';
    var dateSet = {};
    data.dates.forEach(function (d) { dateSet[d] = 1; });
    for (var d = 1; d <= dim; d++) {
      var ds = ymVal + '-' + (d < 10 ? '0' : '') + d;
      var c = 'ux-day' + (dateSet[ds] ? ' on' : '') + (ds === today ? ' today' : '');
      h += '<b class="' + c + '">' + d + '</b>';
    }
    h += '</div>';
    return h;
  }
  var ctxModelToday = '';

  function render(ctx) {
    var model = ctx.model();
    ctxModelToday = model.today || '';
    var months = availMonths(ctx);
    var pref = uxLocal.recapMonth;
    var ymVal = (pref && months.indexOf(pref) >= 0) ? pref : defaultMonth(ctx);
    if (!ymVal) ymVal = months[0] || (model.today || '').slice(0, 7);

    var data = recapData(ctx, ymVal);
    var label = ymLabel(ymVal);
    var idx = months.indexOf(ymVal);
    var prevM = idx > 0 ? months[idx - 1] : null;
    var nextM = idx < months.length - 1 ? months[idx + 1] : null;
    var isCur = ymVal === (model.today || '').slice(0, 7);

    var h = '<div class="ux-recap">';
    h += '<a class="ux-r-back" href="#dashboard">← Dashboard</a>';
    h += '<h1>Your month in pens</h1>';
    h += '<div class="ux-r-private">Private recap — stays on your device</div>';

    h += '<div class="ux-r-mnav">';
    h += '<button type="button" data-ux-mprev' + (prevM ? '' : ' disabled') + ' aria-label="Previous month">‹</button>';
    h += '<select data-ux-msel aria-label="Choose month">';
    months.slice().reverse().forEach(function (mm) {
      h += '<option value="' + ctx.esc(mm) + '"' + (mm === ymVal ? ' selected' : '') + '>' + ctx.esc(ymLabel(mm)) + '</option>';
    });
    h += '</select>';
    h += '<button type="button" data-ux-mnext' + (nextM ? '' : ' disabled') + ' aria-label="Next month">›</button>';
    h += '</div>';

    if (!data.usage.length) {
      h += '<div class="ux-r-card ux-r-empty"><p>No pen activity recorded for ' + ctx.esc(label) + '.</p><p class="mu-muted mc-muted">Log a use or explore another month.</p></div>';
    } else {
      h += '<div class="ux-r-cards">';
      // pen of the month
      h += '<div class="ux-r-card"><h2>Pen of the month</h2>';
      if (data.potm) {
        h += '<div class="ux-r-potm">' + ctx.photo(data.potm) +
          '<div><a href="#pen/' + ctx.esc(data.potm.id) + '">' + ctx.esc(ctx.title(data.potm)) + '</a>' +
          '<div class="ux-r-sub">Carried ' + data.potmDays + ' day' + (data.potmDays === 1 ? '' : 's') + '</div></div></div>';
      } else {
        h += '<div class="ux-r-sub">No clear favorite this month.</div>';
      }
      h += '</div>';

      // days writing
      h += '<div class="ux-r-card"><h2>Days writing</h2>';
      h += '<div class="ux-r-big">' + data.dates.length + '</div>';
      h += '<div class="ux-r-sub">Distinct day' + (data.dates.length === 1 ? '' : 's') + ' with pen use</div></div>';

      // different pens
      h += '<div class="ux-r-card"><h2>Different pens used</h2>';
      h += '<div class="ux-r-big">' + data.usedPens + (data.owned ? ' <span style="font-size:1rem;color:var(--ink-3)">of ' + data.owned + ' owned</span>' : '') + '</div>';
      h += '<div class="ux-r-sub">' + data.usedPens + ' pen' + (data.usedPens === 1 ? '' : 's') + ' in rotation</div></div>';

      // calendar
      h += '<div class="ux-r-card"><h2>' + ctx.esc(label) + '</h2>' + renderCal(data, ymVal) + '</div>';

      // back into rotation
      if (data.back) {
        h += '<div class="ux-r-card"><h2>Back in rotation</h2>';
        h += '<div class="ux-r-potm">' + ctx.photo(data.back) +
          '<div><a href="#pen/' + ctx.esc(data.back.id) + '">' + ctx.esc(ctx.title(data.back)) + '</a>' +
          '<div class="ux-r-sub">Returned after a rest</div></div></div></div>';
      }

      // milestones
      if (data.mils.length) {
        h += '<div class="ux-r-card"><h2>Milestones</h2><div class="ux-r-mil">';
        data.mils.forEach(function (mi) {
          var t = mi.anniv ? (mi.years + ' year' + (mi.years === 1 ? '' : 's') + ' with ' + ctx.title(mi.pen)) :
            (mi.n + ' days with ' + ctx.title(mi.pen));
          h += '<span>' + ctx.esc(t) + '</span>';
        });
        h += '</div></div>';
      }
      h += '</div>';
    }

    // spending (hidden by default)
    var showSpend = uxLocal.recapSpend;
    var sp = spending(ctx, ymVal);
    h += '<div class="ux-r-card ux-r-extra-card"><button type="button" class="mc-btn" data-ux-spend-toggle style="min-height:44px">' + (showSpend ? 'Hide spending' : 'Show spending') + '</button>';
    if (showSpend) {
      h += '<div style="margin-top:12px"><div class="ux-r-big">' + ctx.esc(ctx.money(sp.total)) + '</div>' +
        '<div class="ux-r-sub">' + sp.count + ' transaction' + (sp.count === 1 ? '' : 's') + ' in ' + ctx.esc(label) + '</div>';
      if (sp.undated) h += '<div class="ux-r-sub">' + sp.undated + ' purchase' + (sp.undated === 1 ? '' : 's') + ' with no date (not assigned to a month).</div>';
      h += '</div>';
    }
    h += '</div>';

    // actions
    h += '<div class="ux-r-actions">';
    h += '<button type="button" class="primary" data-ux-saveimg>Save image</button>';
    h += '</div>';
    h += '</div>';

    var root = ctx.root();
    root.innerHTML = h;
    bindRecap(ctx, ymVal, data, months);
  }

  function bindRecap(ctx, ymVal, data, months) {
    var root = ctx.root();
    var idx = months.indexOf(ymVal);
    var prevBtn = root.querySelector('[data-ux-mprev]');
    var nextBtn = root.querySelector('[data-ux-mnext]');
    var sel = root.querySelector('[data-ux-msel]');
    var tog = root.querySelector('[data-ux-spend-toggle]');
    var save = root.querySelector('[data-ux-saveimg]');
    function go(m) { (uxLocal.recapMonth = m); ctx.render(); }
    if (prevBtn && !prevBtn.disabled) prevBtn.addEventListener('click', function () { if (idx > 0) go(months[idx - 1]); });
    if (nextBtn && !nextBtn.disabled) nextBtn.addEventListener('click', function () { if (idx < months.length - 1) go(months[idx + 1]); });
    if (sel) sel.addEventListener('change', function () { go(sel.value); });
    if (tog) tog.addEventListener('click', function () {
      (uxLocal.recapSpend = !uxLocal.recapSpend); ctx.render();
    });
    if (save) save.addEventListener('click', function () { openImagePreview(ctx, ymVal, data); });
  }

  function drawImage(ctx, ymVal, data) {
    var W = 1080, H = 1350;
    var c = document.createElement('canvas');
    c.width = W; c.height = H;
    var g = c.getContext('2d');
    var bg = '#F6F1E7', ink = '#2A2520', accent = '#7C5C3A', line = '#DDD3C2';
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.fillStyle = accent; g.fillRect(0, 0, W, 14);
    g.fillStyle = ink;
    g.font = '700 64px Georgia, serif';
    g.textAlign = 'left';
    g.fillText(ymLabel(ymVal), 80, 160);
    g.font = '400 34px -apple-system, Helvetica, sans-serif';
    g.fillStyle = '#6b6257';
    g.fillText('Days writing', 80, 280);
    g.fillStyle = ink;
    g.font = '700 120px Georgia, serif';
    g.fillText(String(data.dates.length), 80, 410);
    g.font = '400 34px -apple-system, Helvetica, sans-serif';
    g.fillStyle = '#6b6257';
    g.fillText('Different pens', 560, 280);
    g.fillStyle = ink;
    g.font = '700 120px Georgia, serif';
    g.fillText(String(data.usedPens), 560, 410);
    if (data.potm) {
      g.fillStyle = '#6b6257';
      g.font = '400 34px -apple-system, Helvetica, sans-serif';
      g.fillText('Pen of the month', 80, 560);
      g.fillStyle = ink;
      g.font = '700 54px Georgia, serif';
      var name = ctx.title(data.potm);
      if (name.length > 34) name = name.slice(0, 33) + '…';
      g.fillText(name, 80, 630);
    }
    // calendar dots
    var first = new Date(+ymVal.slice(0, 4), +ymVal.slice(5, 7) - 1, 1);
    var startDow = first.getDay(), dim = daysInMonth(ymVal);
    var set = {}; data.dates.forEach(function (d) { set[d] = 1; });
    var cell = 78, gx = 267, gy = 680;
    var cols = 7;
    for (var i = 0; i < startDow + dim; i++) {
      var col = i % cols, row = Math.floor(i / cols);
      if (i < startDow) continue;
      var d = i - startDow + 1;
      var ds = ymVal + '-' + (d < 10 ? '0' : '') + d;
      var x = gx + col * cell + cell / 2, y = gy + row * cell + cell / 2;
      g.beginPath(); g.arc(x, y, 28, 0, Math.PI * 2);
      g.fillStyle = set[ds] ? accent : line;
      g.fill();
    }
    g.fillStyle = '#a89e90';
    g.font = '400 26px -apple-system, Helvetica, sans-serif';
    g.textAlign = 'center';
    g.fillText('Private recap · stays on your device', W / 2, H - 60);
    return c.toDataURL('image/png');
  }

  function openImagePreview(ctx, ymVal, data) {
    var url;
    try { url = drawImage(ctx, ymVal, data); }
    catch (e) { ctx.toast('Could not create image', true); return; }
    var name = 'pen-recap-' + ymVal + '.png';
    var h = '<div class="ux-modal-prev">' +
      '<h3 style="margin:0 0 10px">Your recap image</h3>' +
      '<img src="' + url + '" alt="Recap for ' + ctx.esc(ymLabel(ymVal)) + '">' +
      '<a class="ux-dl" download="' + ctx.esc(name) + '" href="' + url + '">Download image</a>' +
      '<button type="button" class="ux-cl" data-ux-prev-close>Close</button>' +
      '</div>';
    ctx.openModal(h);
    var m = ctx.modal();
    if (m) {
      var cl = m.querySelector('[data-ux-prev-close]');
      if (cl) cl.addEventListener('click', function () { ctx.closeModal(); });
    }
  }

  function extras(ctx) {
    var model = ctx.model();
    var h = '';
    var usage = model.usage || [];
    // recap entry
    if (ctx.pref('recaps', true) && usage.length) {
      var today = model.today || '';
      var cur = today.slice(0, 7);
      var day = +today.slice(8, 10);
      var dim = today ? daysInMonth(cur) : 0;
      var isBoundary = today && (day === dim || day <= 7);
      var labelMonth = isBoundary ? ymLabel(day <= 7 && day > 1 ? ymPrev(cur) : cur) : ymLabel(ymPrev(cur || cur));
      if (isBoundary) {
        var mName = ymLabel(cur);
        h += '<div class="ux-r-card ux-r-extra-card"><a href="#recap">Your ' + ctx.esc(mName) + ' recap is ready →</a></div>';
      } else {
        h += '<div class="ux-dash ux-dash-link"><a href="#recap" style="color:var(--ink-2);text-decoration:none;min-height:44px;display:inline-flex;align-items:center">Monthly recap →</a></div>';
      }
    }
    // memories
    if (ctx.pref('memories', true)) {
      var mem = buildMemory(ctx, model);
      if (mem && mem.key !== dismissedMemory) {
        h += '<div class="ux-mem" data-ux-mem="' + ctx.esc(mem.key) + '"><div>' + mem.html + '</div>' +
          '<button type="button" class="ux-mem-x" data-ux-mem-x aria-label="Dismiss memory">×</button></div>';
      }
    }
    return h;
  }

  function buildMemory(ctx, model) {
    var today = model.today || '';
    var pens = model.pens || [];
    // anniversary
    var ann = null;
    pens.forEach(function (p) {
      if (!p.acquired || !today) return;
      if (p.acquired.slice(5) === today.slice(5)) {
        var y = +today.slice(0, 4) - +p.acquired.slice(0, 4);
        if (y >= 1 && !ann) ann = { pen: p, years: y };
      }
    });
    if (ann) {
      return {
        key: today + ':anniv',
        html: '<p>' + ann.years + ' year' + (ann.years === 1 ? '' : 's') + ' ago today, your <a href="#pen/' + ctx.esc(ann.pen.id) + '">' + ctx.esc(ctx.title(ann.pen)) + '</a> arrived.</p>'
      };
    }
    // recent milestone within 14 days
    var milHit = null;
    pens.forEach(function (p) {
      var all = (p.usageDates || []).slice().sort();
      [10, 50, 100].forEach(function (n) {
        if (all.length >= n) {
          var hit = all[n - 1];
          if (hit && ctx.diff(hit, today) >= 0 && ctx.diff(hit, today) <= 14 && !milHit) {
            milHit = { pen: p, n: n };
          }
        }
      });
    });
    if (milHit) {
      return {
        key: today + ':mil',
        html: '<p>Your <a href="#pen/' + ctx.esc(milHit.pen.id) + '">' + ctx.esc(ctx.title(milHit.pen)) + '</a> reached ' + milHit.n + ' days of use!</p>'
      };
    }
    // full week
    var owned = pens.filter(function (p) { return p.status === 'Owned'; });
    if (owned.length >= 1) {
      var allUsed = owned.every(function (p) {
        return (p.usageDates || []).some(function (d) {
          var diff = ctx.diff(d, today);
          return diff >= 0 && diff <= 6;
        });
      });
      if (allUsed) {
        return { key: today + ':week', html: '<p>You used every pen in your collection this week. Nice rotation!</p>' };
      }
    }
    // random older memory on day%3===0
    var dayNum = +today.slice(8, 10);
    if (dayNum % 3 === 0 || today) {
      if (!today) return null;
      if (dayNum % 3 !== 0) return null;
      var seed = +today.replace(/-/g, '') % 9973;
      var pairs = [];
      (model.txns || []).forEach(function (t) {
        if (t.date && ctx.diff(t.date, today) > 30 && (t.type === 'Buy')) {
          var p = ctx.find(t.penId);
          if (p) pairs.push({ kind: 'buy', date: t.date, pen: p });
        }
      });
      (model.usage || []).forEach(function (u) {
        if (u.date && ctx.diff(u.date, today) > 30) {
          var p = ctx.find(u.penId);
          if (p) pairs.push({ kind: 'use', date: u.date, pen: p });
        }
      });
      if (!pairs.length) return null;
      var pick = pairs[seed % pairs.length];
      var verb = pick.kind === 'buy' ? 'purchase' : 'use';
      return {
        key: today + ':rand',
        html: '<p>' + ctx.esc(ctx.fullDate(pick.date)) + ' — a ' + verb + ' of <a href="#pen/' + ctx.esc(pick.pen.id) + '">' + ctx.esc(ctx.title(pick.pen)) + '</a>.</p>'
      };
    }
    return null;
  }

  function bindExtras(ctx) {
    var root = ctx.root();
    var xs = root.querySelectorAll('[data-ux-mem-x]');
    Array.prototype.forEach.call(xs, function (b) {
      b.addEventListener('click', function () {
        var card = b.closest('[data-ux-mem]');
        if (!card) return;
        dismissedMemory = card.getAttribute('data-ux-mem') || '';
        try { localStorage.setItem('mpux.dismissedMemory', dismissedMemory); } catch (e) {}
        card.remove();
      });
    });
  }

  // Detail sections
  function detail(ctx, p) {
    var model = ctx.model();
    var h = '';
    if (ctx.pref('memories', true)) {
      h += detailMilestones(ctx, p);
    }
    h += detailPatina(ctx, p);
    h += detailTimeline(ctx, p, model);
    return h;
  }

  function detailMilestones(ctx, p) {
    var all = (p.usageDates || []).slice().sort();
    var n = all.length;
    var badges = [];
    [10, 50, 100].forEach(function (m) { if (n >= m) badges.push(m); });
    var next = null;
    if (n < 10) next = 10; else if (n < 50) next = 50; else if (n < 100) next = 100;
    var pct = next ? Math.round((n / next) * 100) : 100;
    var h = '<section class="ux-det-sec"><h2>Milestones</h2>';
    if (badges.length) {
      h += '<div class="ux-r-mil">';
      badges.forEach(function (b) { h += '<span>' + b + ' days</span>'; });
      h += '</div>';
    }
    if (next) {
      h += '<div class="ux-r-sub" style="margin-top:10px">' + (next - n) + ' day' + ((next - n) === 1 ? '' : 's') + ' to ' + next + ' days of use (' + pct + '%)</div>';
    } else {
      h += '<div class="ux-r-sub" style="margin-top:10px">All milestones reached!</div>';
    }
    if (p.acquired) {
      var years = p.acquired.slice(0, 4) && ctx.model().today ? (+ctx.model().today.slice(0, 4) - +p.acquired.slice(0, 4)) : 0;
      var nextAnniv = '';
      if (years >= 1) nextAnniv = ' — ' + years + ' year' + (years === 1 ? '' : 's') + ' together';
      h += '<div class="ux-r-sub">Acquired ' + ctx.esc(ctx.fullDate(p.acquired)) + ctx.esc(nextAnniv) + '</div>';
    }
    h += '</section>';
    return h;
  }

  function detailPatina(ctx, p) {
    var ids = p.photoIds || [];
    if (ids.length < 2) {
      if (ids.length === 1) return '<section class="ux-det-sec"><h2>Patina</h2><div class="ux-r-sub">Add another photo later to compare how its patina changes.</div></section>';
      return '';
    }
    var kind = ctx.state.demo ? 'url' : 'drive';
    function im(id, alt) {
      return '<img data-photo-kind="' + kind + '" data-photo-key="' + ctx.esc(id) + '" alt="' + ctx.esc(alt) + '">';
    }
    var h = '<section class="ux-det-sec"><h2>Patina</h2><div class="ux-patina">';
    h += '<figure>' + im(ids[0], 'First photo of ' + ctx.title(p)) + '<figcaption>First photo</figcaption></figure>';
    h += '<figure>' + im(ids[ids.length - 1], 'Latest photo of ' + ctx.title(p)) + '<figcaption>Latest photo</figcaption></figure>';
    h += '</div></section>';
    return h;
  }

  function detailTimeline(ctx, p, model) {
    var entries = [];
    // usage
    (model.usage || []).forEach(function (u) {
      if (u.penId !== p.id) return;
      if (!u.note && !u.refill) return;
      entries.push({ date: u.date || '', kind: 'usage', refill: u.refill, note: u.note });
    });
    // transactions
    (model.txns || []).forEach(function (t) {
      if (t.penId !== p.id) return;
      entries.push({ date: t.date || '', kind: 'txn', txn: t });
    });
    // milestones
    var all = (p.usageDates || []).slice().sort();
    [10, 50, 100].forEach(function (n) {
      if (all.length >= n) entries.push({ date: all[n - 1], kind: 'mil', n: n });
    });
    entries.sort(function (a, b) {
      if (!a.date && b.date) return 1;
      if (a.date && !b.date) return -1;
      return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
    });
    var h = '<section class="ux-det-sec"><h2>Timeline</h2>';
    if (!entries.length) {
      h += '<div class="ux-r-sub">No activity yet. Start logging uses to build the story.</div></section>';
      return h;
    }
    var showAll = (uxLocal.timelineAll === ctx.state.penId);
    var limit = showAll ? entries.length : 12;
    h += '<ul class="ux-timeline">';
    entries.slice(0, limit).forEach(function (e) {
      var dateLabel = e.date ? ctx.fullDate(e.date) : 'Date unknown';
      h += '<li class="ux-tl-item"><div class="ux-tl-d">' + ctx.esc(dateLabel) + '</div><div class="ux-tl-c">';
      if (e.kind === 'txn') {
        h += '<button type="button" class="ux-tl-btn" data-ux-txn="' + ctx.esc(e.txn.id) + '">' +
          ctx.esc(e.txn.type) + (e.txn.counterparty ? ' · ' + ctx.esc(e.txn.counterparty) : '') +
          (e.txn.lineTotal ? ' · ' + ctx.esc(ctx.money(e.txn.lineTotal)) : '') + '</button>';
      } else if (e.kind === 'usage') {
        var parts = [];
        if (e.refill) parts.push(ctx.esc(e.refill));
        if (e.note) parts.push(ctx.esc(e.note));
        h += parts.join(' — ');
      } else if (e.kind === 'mil') {
        h += '<div class="mc-muted">Reached ' + e.n + ' days of use</div>';
      }
      h += '</div></li>';
    });
    h += '</ul>';
    if (!showAll && entries.length > 12) {
      h += '<button type="button" class="ux-showall" data-ux-tl-all>Show all (' + entries.length + ')</button>';
    }
    h += '</section>';
    return h;
  }

  function bindDetail(ctx, p) {
    var root = ctx.root();
    var showBtn = root.querySelector('[data-ux-tl-all]');
    if (showBtn) showBtn.addEventListener('click', function () {
      (uxLocal.timelineAll = ctx.state.penId); ctx.render();
    });
    var txns = root.querySelectorAll('[data-ux-txn]');
    Array.prototype.forEach.call(txns, function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-ux-txn');
        if (ctx.openTxn) ctx.openTxn(id);
      });
    });
    ctx.watch(root);
  }

  window.MPUXRecap = {
    extras: extras,
    bindExtras: bindExtras,
    render: render,
    detail: detail,
    bindDetail: bindDetail
  };
})();
