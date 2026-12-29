/* ux-carry.js — "What are you carrying today?" dashboard block + Usage view.
   Plain browser JS, IIFE, no dependencies. Requires window.MPUXCarry consumer glue provided by ctx. */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * Module state
   * ------------------------------------------------------------------ */
  var selectedDay = 'today'; // 'today' | 'yesterday'
  var bindToken = 0;

  var STYLE_ID = 'ux-carry-style';
  var CSS = [
    '.ux-carry{max-width:960px;margin:0 auto;}',
    '.ux-carry-date{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-3);margin:0 0 4px;font-weight:600;}',
    '.ux-carry-h{font-size:22px;line-height:1.25;margin:0 0 12px;color:var(--ink);font-weight:700;}',
    '.ux-carry-seg{display:inline-flex;gap:4px;background:var(--chip);border-radius:999px;padding:4px;margin-bottom:16px;}',
    '.ux-carry-seg button{appearance:none;border:0;background:transparent;color:var(--ink-2);font:inherit;font-size:14px;font-weight:600;padding:10px 18px;min-height:44px;min-width:44px;border-radius:999px;cursor:pointer;line-height:1;}',
    '.ux-carry-seg button[aria-pressed="true"]{background:var(--active,var(--paper));color:var(--ink);box-shadow:0 1px 2px rgba(0,0,0,.12);}',
    '.ux-carry-seg button:focus-visible{outline:2px solid var(--accent);outline-offset:2px;}',

    '.ux-carry-feature{background:var(--paper);border:1px solid var(--line);border-radius:16px;padding:14px;display:flex;flex-direction:column;gap:12px;margin-bottom:16px;}',
    '.ux-carry-feature .ux-photo{display:block;height:140px;border-radius:12px;overflow:hidden;background:var(--chip);}',
    '.ux-carry-feature .ux-photo img{width:100%;height:100%;object-fit:cover;display:block;}',
    '.ux-carry-feature .ux-photo .ux-photo-ph{display:flex;align-items:center;justify-content:center;height:100%;width:100%;color:var(--ink-3);font-size:32px;font-weight:700;background:var(--chip);}',
    '.ux-carry-eyebrow{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-3);font-weight:600;margin:0;}',
    '.ux-carry-feature-title{font-size:18px;font-weight:700;margin:2px 0 2px;color:var(--ink);line-height:1.25;}',
    '.ux-carry-feature-title a{color:inherit;text-decoration:none;}',
    '.ux-carry-meta{font-size:13px;color:var(--ink-2);margin:0;}',
    '.ux-carry-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;}',
    '.ux-carry-feature .mc-btn-primary,.ux-carry-row .mc-btn{min-height:44px;display:inline-flex;align-items:center;justify-content:center;padding:0 16px;border-radius:999px;font:inherit;font-size:14px;font-weight:600;cursor:pointer;border:1px solid transparent;background:var(--chip);color:var(--ink);line-height:1;}',
    '.ux-carry-feature .mc-btn-primary{background:var(--accent);color:#fff;border-color:var(--accent);flex:1 1 auto;}',
    '.ux-carry-feature .mc-btn-primary[disabled]{opacity:.55;cursor:default;}',
    '.ux-carry-feature .mc-btn[disabled]{opacity:.55;cursor:default;}',
    '.ux-carry-feature .mc-btn:focus-visible,.ux-carry-row .mc-btn:focus-visible{outline:2px solid var(--accent);outline-offset:2px;}',

    '.ux-carry-list{display:flex;flex-direction:column;gap:8px;margin-bottom:12px;}',
    '.ux-carry-row{display:flex;align-items:center;gap:12px;background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:10px;}',
    '.ux-carry-row .ux-photo{flex:0 0 56px;width:56px;height:56px;border-radius:10px;overflow:hidden;background:var(--chip);}',
    '.ux-carry-row .ux-photo img{width:100%;height:100%;object-fit:cover;display:block;}',
    '.ux-carry-row .ux-photo .ux-photo-ph{display:flex;align-items:center;justify-content:center;height:100%;width:100%;color:var(--ink-3);font-weight:700;background:var(--chip);}',
    '.ux-carry-row-main{flex:1 1 auto;min-width:0;}',
    '.ux-carry-row-name{font-size:15px;font-weight:600;color:var(--ink);margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.ux-carry-row-name a{color:inherit;text-decoration:none;}',
    '.ux-carry-row-sub{font-size:12px;color:var(--ink-2);margin:2px 0 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.ux-carry-row .ux-carry-row-btn{flex:0 0 auto;}',

    '.ux-carry-link{display:inline-flex;align-items:center;min-height:44px;font-size:14px;font-weight:600;color:var(--accent);text-decoration:none;}',
    '.ux-carry-link:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:8px;}',

    '.ux-carry-week{background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:12px 14px;margin-top:8px;}',
    '.ux-carry-week-dots{display:flex;gap:8px;margin-bottom:8px;}',
    '.ux-carry-dot{width:28px;height:28px;border-radius:999px;border:1px solid var(--line);display:flex;align-items:center;justify-content:center;font-size:12px;color:var(--ink-3);background:var(--chip);}',
    '.ux-carry-dot.on{background:var(--accent);border-color:var(--accent);color:#fff;}',
    '.ux-carry-week-label{font-size:13px;color:var(--ink-2);margin:0;}',
    '.ux-carry-week-days{display:flex;gap:8px;margin-bottom:8px;}',
    '.ux-carry-wday{flex:1 1 0;display:flex;flex-direction:column;align-items:center;gap:4px;font-size:11px;color:var(--ink-3);min-width:0;}',
    '.ux-carry-wday span.ux-carry-wday-lbl{text-transform:uppercase;letter-spacing:.04em;}',

    '.ux-carry-empty{background:var(--paper);border:1px dashed var(--line);border-radius:14px;padding:18px;text-align:center;color:var(--ink-2);font-size:14px;margin-bottom:12px;}',
    '.ux-carry-empty .mc-btn{margin-top:10px;min-height:44px;padding:0 18px;border-radius:999px;font:inherit;font-weight:600;cursor:pointer;background:var(--accent);color:#fff;border:0;display:inline-flex;align-items:center;justify-content:center;}',

    /* ---------------- Usage view ---------------- */
    '.ux-use-head{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-bottom:12px;}',
    '.ux-use-head h2{font-size:22px;margin:0;color:var(--ink);font-weight:700;}',
    '.ux-use-controls{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:14px;align-items:flex-end;}',
    '.ux-use-controls label{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:600;color:var(--ink-3);text-transform:uppercase;letter-spacing:.06em;}',
    '.ux-use-controls select{min-height:44px;padding:0 12px;border-radius:10px;border:1px solid var(--line);background:var(--paper);color:var(--ink);font:inherit;font-size:14px;font-weight:500;}',
    '.ux-use-controls select:focus-visible{outline:2px solid var(--accent);outline-offset:2px;}',

    '.ux-use-list{display:flex;flex-direction:column;gap:8px;margin-bottom:18px;}',
    '.ux-use-row{display:flex;align-items:center;gap:10px;background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:10px;flex-wrap:wrap;position:relative;}',
    '.ux-use-row .ux-use-thumb{flex:0 0 52px;width:52px;height:52px;padding:0;border:0;border-radius:10px;overflow:hidden;background:var(--chip);cursor:pointer;min-width:44px;min-height:44px;}',
    '.ux-use-row .ux-use-thumb .ux-photo{display:block;width:100%;height:100%;}',
    '.ux-use-row .ux-use-thumb img{width:100%;height:100%;object-fit:cover;display:block;}',
    '.ux-use-row .ux-use-thumb .ux-photo-ph{display:flex;align-items:center;justify-content:center;width:100%;height:100%;color:var(--ink-3);font-weight:700;background:var(--chip);}',
    '.ux-use-main{flex:1 1 120px;min-width:0;}',
    '.ux-use-name{font-size:15px;font-weight:600;color:var(--ink);margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.ux-use-name a{color:inherit;text-decoration:none;}',
    '.ux-use-sub{font-size:12px;color:var(--ink-2);margin:2px 0 0;}',
    '.ux-use-btns{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-left:auto;}',
    '.ux-use-btns button{min-height:44px;min-width:44px;padding:0 12px;border-radius:999px;font:inherit;font-size:13px;font-weight:600;cursor:pointer;border:1px solid var(--line);background:var(--chip);color:var(--ink);display:inline-flex;align-items:center;justify-content:center;line-height:1;}',
    '.ux-use-btns button.ux-use-primary{background:var(--accent);border-color:var(--accent);color:#fff;}',
    '.ux-use-btns button:focus-visible{outline:2px solid var(--accent);outline-offset:2px;}',
    '.ux-use-row .ux-more{min-height:44px;min-width:44px;border-radius:999px;border:1px solid var(--line);background:var(--chip);color:var(--ink-2);font-size:18px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;}',
    '.ux-use-row .ux-more:focus-visible{outline:2px solid var(--accent);outline-offset:2px;}',

    '.ux-use-recent{background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:0 14px;margin-bottom:18px;}',
    '.ux-use-recent summary{min-height:44px;display:flex;align-items:center;cursor:pointer;font-weight:600;color:var(--ink);list-style:none;font-size:15px;}',
    '.ux-use-recent summary::-webkit-details-marker{display:none;}',
    '.ux-use-recent summary::after{content:"▾";margin-left:auto;color:var(--ink-3);font-size:14px;transition:transform .15s ease;}',
    '.ux-use-recent[open] summary::after{transform:rotate(180deg);}',
    '.ux-use-recent ul{list-style:none;margin:0;padding:0 0 8px;}',
    '.ux-use-recent li{display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line);flex-wrap:wrap;}',
    '.ux-use-recent .ux-ur-main{flex:1 1 120px;min-width:0;}',
    '.ux-use-recent .ux-ur-title{font-size:14px;font-weight:600;color:var(--ink);margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.ux-use-recent .ux-ur-sub{font-size:12px;color:var(--ink-2);margin:2px 0 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.ux-use-recent .ux-ur-btns{display:flex;gap:6px;margin-left:auto;}',
    '.ux-use-recent .ux-ur-btns button{min-height:44px;min-width:44px;padding:0 12px;border-radius:999px;font:inherit;font-size:13px;font-weight:600;cursor:pointer;border:1px solid var(--line);background:var(--chip);color:var(--ink);display:inline-flex;align-items:center;justify-content:center;line-height:1;}',
    '.ux-use-recent .ux-ur-btns button:focus-visible{outline:2px solid var(--accent);outline-offset:2px;}',
    '.ux-use-empty{background:var(--paper);border:1px dashed var(--line);border-radius:14px;padding:20px;text-align:center;color:var(--ink-2);font-size:14px;}',
    '.ux-use-empty .mc-btn{margin-top:12px;min-height:44px;padding:0 18px;border-radius:999px;font:inherit;font-weight:600;cursor:pointer;background:var(--accent);color:#fff;border:0;display:inline-flex;align-items:center;justify-content:center;text-decoration:none;}',

    '@media (prefers-reduced-motion: reduce){',
    '  .ux-carry *, .ux-use-*{transition:none !important;animation:none !important;}',
    '}'
  ].join('\n');

  function injectStyle() {
    if (typeof document === 'undefined') return;
    if (document.getElementById(STYLE_ID)) return;
    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }

  /* ------------------------------------------------------------------ *
   * Small helpers
   * ------------------------------------------------------------------ */
  function M(ctx) {
    try {
      var m = ctx && typeof ctx.model === 'function' ? ctx.model() : (ctx && ctx.state ? ctx.state.model : null);
      return m || {};
    } catch (e) { return {}; }
  }

  function esc(ctx, s) {
    if (ctx && typeof ctx.esc === 'function') return ctx.esc(s == null ? '' : s);
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function modelOf(ctx, p) {
    if (!p) return '';
    var m = p.model || '';
    if (m) return m;
    // fall back to first token of title if model missing
    var t = (ctx && typeof ctx.title === 'function') ? ctx.title(p) : '';
    return t || 'pen';
  }

  function titleOf(ctx, p) {
    if (!p) return '';
    if (typeof ctx.title === 'function') return ctx.title(p);
    return [p.maker, p.model, p.variant].filter(Boolean).join(' ');
  }

  function photoOf(ctx, p, extra) {
    if (typeof ctx.photo === 'function') return ctx.photo(p, extra || '');
    return '<span class="ux-photo' + (extra ? ' ' + esc(ctx, extra) : '') + '"></span>';
  }

  function isOwned(p) { return p && (p.status == null || p.status === '' || p.status === 'Owned'); }

  function ownedPens(ctx) {
    var m = M(ctx);
    var pens = Array.isArray(m.pens) ? m.pens : (m.pens && typeof m.pens === 'object' ? Object.values(m.pens) : []);
    return pens.filter(isOwned);
  }

  function allPens(ctx) {
    var m = M(ctx);
    return Array.isArray(m.pens) ? m.pens : (m.pens && typeof m.pens === 'object' ? Object.values(m.pens) : []);
  }

  function allUsage(ctx) {
    var m = M(ctx);
    return Array.isArray(m.usage) ? m.usage : (m.usage && typeof m.usage === 'object' ? Object.values(m.usage) : []);
  }

  function selectedDate(ctx) {
    var m = M(ctx);
    var today = m.today || (ctx && ctx.state && ctx.state.data && ctx.state.data.today) || '';
    if (!today) return '';
    if (selectedDay === 'yesterday' && typeof ctx.addDays === 'function') {
      return ctx.addDays(today, -1);
    }
    return today;
  }

  function dayWord() { return selectedDay === 'yesterday' ? 'yesterday' : 'today'; }

  function dateLine(ctx) {
    var m = M(ctx);
    var d = m.today || '';
    if (!d) return '';
    if (typeof ctx.fullDate === 'function') return ctx.fullDate(d);
    if (typeof ctx.date === 'function') return ctx.date(d);
    return d;
  }

  function usageOn(ctx, penId, date) {
    if (typeof ctx.usageOn === 'function') {
      try { return ctx.usageOn(penId, date); } catch (e) { /* fallthrough */ }
    }
    var m = M(ctx);
    var arr = allUsage(ctx);
    for (var i = 0; i < arr.length; i++) {
      var u = arr[i];
      if (u && u.penId === penId && u.date === date) return u;
    }
    return null;
  }

  function usageDates(p) {
    if (!p) return [];
    if (Array.isArray(p.usageDates)) return p.usageDates;
    return [];
  }

  function penUsageCount(ctx, p, period) {
    var m = M(ctx);
    if (typeof m.usageStats === 'function') {
      try {
        var st = m.usageStats(period || 'all');
        if (st) {
          // st may be an object keyed by pen id, an array of {penId,count}, or {pens:{...}}
          var byId = null;
          if (typeof st.get === 'function') { byId = st.get(p.id); }
          else if (st[p.id] != null) { byId = st[p.id]; }
          else if (st.pens && st.pens[p.id] != null) { byId = st.pens[p.id]; }
          else if (st.byPen && st.byPen[p.id] != null) { byId = st.byPen[p.id]; }
          else if (Array.isArray(st)) {
            for (var i = 0; i < st.length; i++) {
              if (st[i] && (st[i].penId === p.id || st[i].id === p.id)) { byId = st[i]; break; }
            }
          }
          if (byId != null) {
            if (typeof byId === 'number') return byId;
            if (typeof byId.count === 'number') return byId.count;
            if (typeof byId.uses === 'number') return byId.uses;
            if (typeof byId.total === 'number') return byId.total;
          }
          if (typeof st.byPen === 'object' && st.byPen && byId == null) {
            // maybe keyed by catalog id; ignore
          }
        }
      } catch (e) { /* ignore */ }
    }
    return fallbackCount(ctx, p, period);
  }

  function fallbackCount(ctx, p, period) {
    var m = M(ctx);
    var today = m.today || '';
    var arr = allUsage(ctx).filter(function (u) { return u && u.penId === p.id && u.date; });
    if (!period || period === 'all' || !today) return arr.length;
    var days = 0;
    if (period === '30d' || period === '30') days = 30;
    else if (period === '90d' || period === '90') days = 90;
    if (!days) return arr.length;
    var cutoff = typeof ctx.addDays === 'function' ? ctx.addDays(today, -days) : '';
    if (!cutoff) return arr.length;
    return arr.filter(function (u) { return u.date >= cutoff; }).length;
  }

  function lastUsedOf(ctx, p) {
    var m = M(ctx);
    var arr = allUsage(ctx).filter(function (u) { return u && u.penId === p.id && u.date; });
    if (arr.length) {
      arr.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
      return arr[0].date;
    }
    if (p.lastUsed) return p.lastUsed;
    var dates = usageDates(p).filter(Boolean);
    if (dates.length) {
      dates.sort(function (a, b) { return a < b ? 1 : a > b ? -1 : 0; });
      return dates[0];
    }
    return '';
  }

  function recentCarry(ctx, date) {
    // Most recent usage before `date` for an owned pen.
    var owned = ownedPens(ctx);
    var ownedIds = {};
    owned.forEach(function (p) { ownedIds[p.id] = true; });
    var arr = allUsage(ctx).filter(function (u) {
      return u && u.penId && ownedIds[u.penId] && u.date && u.date < date;
    });
    if (!arr.length) return null;
    arr.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
    var pick = arr[0];
    return { pen: ctx.find ? ctx.find(pick.penId) : null, date: pick.date, usage: pick };
  }

  function findOwned(ctx, id) {
    var owned = ownedPens(ctx);
    for (var i = 0; i < owned.length; i++) if (owned[i].id === id) return owned[i];
    if (ctx.find) {
      var p = ctx.find(id);
      if (p && isOwned(p)) return p;
    }
    return null;
  }

  function weekdayLabel(s) {
    if (!s) return '';
    var parts = String(s).split('-');
    if (parts.length !== 3) return '';
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if (isNaN(d.getTime())) return '';
    var names = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
    return names[d.getDay()];
  }

  function addDaysStr(ctx, s, n) {
    if (typeof ctx.addDays === 'function') { try { return ctx.addDays(s, n); } catch (e) { /* fallthrough */ } }
    if (!s) return '';
    var parts = String(s).split('-');
    if (parts.length !== 3) return '';
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if (isNaN(d.getTime())) return '';
    d.setDate(d.getDate() + n);
    var mm = String(d.getMonth() + 1).padStart(2, '0');
    var dd = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + mm + '-' + dd;
  }

  function diffDays(ctx, a, b) {
    if (typeof ctx.diff === 'function') { try { return ctx.diff(a, b); } catch (e) { /* fallthrough */ } }
    if (!a || !b) return null;
    var pa = String(a).split('-'), pb = String(b).split('-');
    if (pa.length !== 3 || pb.length !== 3) return null;
    var da = new Date(Number(pa[0]), Number(pa[1]) - 1, Number(pa[2]));
    var db = new Date(Number(pb[0]), Number(pb[1]) - 1, Number(pb[2]));
    if (isNaN(da.getTime()) || isNaN(db.getTime())) return null;
    return Math.round((db - da) / 86400000);
  }

  function prefGet(ctx, key, dflt) {
    if (typeof ctx.pref === 'function') {
      try {
        var v = ctx.pref(key, dflt);
        if (v && typeof v.then === 'function') return dflt;
        return v == null ? dflt : v;
      } catch (e) { return dflt; }
    }
    return dflt;
  }

  function agoCopy(ctx, date) {
    if (typeof ctx.ago === 'function') { try { return ctx.ago(date); } catch (e) { /* fallthrough */ } }
    if (!date) return 'never';
    var m = M(ctx);
    var today = m.today || '';
    if (date === today) return 'today';
    var d = today ? diffDays(ctx, date, today) : null;
    if (d == null) return 'never';
    if (d === 1) return 'yesterday';
    if (d > 1) return d + ' days ago';
    return 'today';
  }

  /* ------------------------------------------------------------------ *
   * Dashboard block
   * ------------------------------------------------------------------ */
  function dashboardHtml(ctx) {
    var m = M(ctx);
    var today = m.today || '';
    var date = selectedDate(ctx);
    var owned = ownedPens(ctx);
    var heading = selectedDay === 'yesterday'
      ? 'What did you carry yesterday?'
      : 'What are you carrying today?';
    var parts = [];
    parts.push('<section class="ux-carry" aria-label="Today\'s carry">');

    parts.push('<p class="ux-carry-date">' + esc(ctx, dateLine(ctx)) + '</p>');
    parts.push('<h2 class="ux-carry-h">' + esc(ctx, heading) + '</h2>');

    parts.push('<div class="ux-carry-seg" role="group" aria-label="Choose day">' +
      '<button type="button" data-carry-day="today" aria-pressed="' + (selectedDay === 'today' ? 'true' : 'false') + '">Today</button>' +
      '<button type="button" data-carry-day="yesterday" aria-pressed="' + (selectedDay === 'yesterday' ? 'true' : 'false') + '">Yesterday</button>' +
      '</div>');

    if (!owned.length) {
      parts.push('<div class="ux-carry-empty">No pens in your collection yet. Add one to start tracking what you carry.' +
        '<br><button type="button" class="mc-btn mc-btn-primary" data-carry-goto="add">Add a pen</button></div>');
      parts.push('</section>');
      return parts.join('');
    }

    // --- Featured card ---
    var featured = null;
    var featuredId = null;
    var recent = date ? recentCarry(ctx, date) : null;
    if (recent && recent.pen) {
      featured = recent.pen;
      featuredId = recent.pen.id;
      var isYest = today && recent.date === addDaysStr(ctx, today, -1);
      var label = isYest ? "Yesterday's carry" : 'Last carried';
      var fLogged = usageOn(ctx, featured.id, date);
      parts.push(featureCardHtml(ctx, featured, label, recent.date, fLogged));
    }

    // --- Up to 3 other owned pens ---
    var picks = [];
    var seen = {};
    function pushPick(p) {
      if (!p || seen[p.id]) return;
      if (featuredId && p.id === featuredId) return;
      seen[p.id] = true;
      picks.push(p);
    }
    // "recent pens" = owned sorted by lastUsed desc (missing last)
    var recentOwned = owned.slice().sort(function (a, b) {
      var la = lastUsedOf(ctx, a), lb = lastUsedOf(ctx, b);
      if (la && lb) return la < lb ? 1 : la > lb ? -1 : 0;
      if (la) return -1;
      if (lb) return 1;
      return 0;
    });
    recentOwned.forEach(function (p) { if (picks.length < 2) pushPick(p); });
    // one pen due for rotation
    var rot = Array.isArray(m.rotation) ? m.rotation : [];
    for (var i = 0; i < rot.length && picks.length < 3; i++) {
      var rp = rot[i];
      if (rp && isOwned(rp) && !seen[rp.id]) { pushPick(rp); break; }
    }
    // pad to 3 with remaining recent
    recentOwned.forEach(function (p) { if (picks.length < 3) pushPick(p); });
    picks = picks.slice(0, 3);

    if (picks.length) {
      parts.push('<div class="ux-carry-list">');
      picks.forEach(function (p) {
        parts.push(carryRowHtml(ctx, p, date, owned.length));
      });
      parts.push('</div>');
    }

    parts.push('<a class="ux-carry-link" href="#usage">Log another pen</a>');

    // --- Weekly row ---
    if (prefGet(ctx, 'weekly', true)) {
      var wk = weeklyHtml(ctx, today);
      if (wk) parts.push(wk);
    }

    parts.push('</section>');
    return parts.join('');
  }

  function featureCardHtml(ctx, p, label, carriedDate, logged) {
    var material = p.material || '';
    var sub = material;
    if (carriedDate && typeof ctx.date === 'function') {
      var dTxt = ctx.date(carriedDate);
      sub = sub ? (sub + ' · ' + dTxt) : dTxt;
    } else if (carriedDate) {
      sub = sub ? (sub + ' · ' + carriedDate) : carriedDate;
    }
    var mdl = modelOf(ctx, p);
    var btnLabel = 'Log ' + mdl + ' for ' + dayWord();
    var html = '<article class="ux-carry-feature">';
    html += photoOf(ctx, p, 'ux-carry-feature-photo');
    html += '<div>';
    html += '<p class="ux-carry-eyebrow">' + esc(ctx, label) + '</p>';
    html += '<h3 class="ux-carry-feature-title"><a href="#pen/' + esc(ctx, p.id) + '">' + esc(ctx, titleOf(ctx, p)) + '</a></h3>';
    if (sub) html += '<p class="ux-carry-meta">' + esc(ctx, sub) + '</p>';
    html += '</div>';
    html += '<div class="ux-carry-actions">';
    if (logged) {
      html += '<button type="button" class="mc-btn-primary" disabled aria-disabled="true">Logged ✓</button>';
      html += '<button type="button" class="mc-btn" data-carry-note="' + esc(ctx, p.id) + '">Add note</button>';
    } else {
      html += '<button type="button" class="mc-btn-primary" data-carry-log="' + esc(ctx, p.id) + '">' + esc(ctx, btnLabel) + '</button>';
    }
    html += '</div>';
    html += '</article>';
    return html;
  }

  function carryRowHtml(ctx, p, date, ownedCount) {
    var logged = !!usageOn(ctx, p.id, date);
    var subtitle = '';
    if (logged) {
      subtitle = 'Logged for ' + dayWord();
    } else {
      var m = M(ctx);
      var rotationDays = Number(m.rotationDays) || 0;
      var dsu = (typeof p.daysSinceUsed === 'number') ? p.daysSinceUsed : null;
      var last = lastUsedOf(ctx, p);
      if (dsu != null && rotationDays && dsu >= rotationDays) {
        subtitle = 'Time to rotate · ' + dsu + ' days';
      } else if (last) {
        subtitle = 'Last used ' + agoCopy(ctx, last);
      } else {
        subtitle = 'Never logged';
      }
    }
    var mdl = modelOf(ctx, p);
    var btn;
    if (logged) {
      btn = '<button type="button" class="mc-btn ux-carry-row-btn" data-carry-unlog="' + esc(ctx, p.id) + '" aria-label="Undo logging ' + esc(ctx, mdl) + ' for ' + dayWord() + '">Undo</button>';
    } else {
      btn = '<button type="button" class="mc-btn ux-carry-row-btn" data-carry-log="' + esc(ctx, p.id) + '" aria-label="Log ' + esc(ctx, mdl) + ' for ' + dayWord() + '">Log</button>';
    }
    return '<article class="ux-carry-row">' +
      photoOf(ctx, p) +
      '<div class="ux-carry-row-main">' +
        '<p class="ux-carry-row-name"><a href="#pen/' + esc(ctx, p.id) + '">' + esc(ctx, titleOf(ctx, p)) + '</a></p>' +
        '<p class="ux-carry-row-sub">' + esc(ctx, subtitle) + '</p>' +
      '</div>' +
      btn +
      '</article>';
  }

  function weeklyHtml(ctx, today) {
    if (!today) return '';
    var days = [];
    for (var i = 6; i >= 0; i--) days.push(addDaysStr(ctx, today, -i));
    var usedPenIds = {};
    var arr = allUsage(ctx);
    var ownedIds = {};
    ownedPens(ctx).forEach(function (p) { ownedIds[p.id] = true; });
    var anyDay = false;
    var dayHas = {};
    arr.forEach(function (u) {
      if (!u || !u.date) return;
      if (days.indexOf(u.date) === -1) return;
      dayHas[u.date] = true;
      anyDay = true;
      if (u.penId && ownedIds[u.penId]) usedPenIds[u.penId] = true;
    });
    var usedCount = Object.keys(usedPenIds).length;
    var total = ownedPens(ctx).length;
    if (total === 0) return '';

    var dots = '';
    days.forEach(function (d) {
      var on = !!dayHas[d];
      dots += '<div class="ux-carry-wday">' +
        '<div class="ux-carry-dot' + (on ? ' on' : '') + '" aria-hidden="true">' + (on ? '✓' : '') + '</div>' +
        '<span class="ux-carry-wday-lbl">' + esc(ctx, weekdayLabel(d)) + '</span>' +
        '</div>';
    });

    var msg;
    if (usedCount === 0) {
      msg = 'No carries logged this week — your pens are ready when you are.';
    } else if (usedCount === 1) {
      msg = 'You wrote with 1 of your ' + total + ' pens this week.';
    } else {
      msg = 'You wrote with ' + usedCount + ' of your ' + total + ' pens this week.';
    }
    return '<div class="ux-carry-week" aria-label="This week">' +
      '<div class="ux-carry-week-days">' + dots + '</div>' +
      '<p class="ux-carry-week-label">' + esc(ctx, msg) + '</p>' +
      '</div>';
  }

  /* ------------------------------------------------------------------ *
   * bindDashboard
   * ------------------------------------------------------------------ */
  function bindDashboard(ctx) {
    var root = ctx && typeof ctx.root === 'function' ? ctx.root() : document.getElementById('mc-app');
    if (!root) return;
    if (root.__uxCarryBound === bindToken && bindToken !== 0) { /* still rebind controls safely */ }
    root.__uxCarryBound = bindToken;

    // Day switch
    var dayBtns = root.querySelectorAll('[data-carry-day]');
    Array.prototype.forEach.call(dayBtns, function (b) {
      b.addEventListener('click', function () {
        var d = b.getAttribute('data-carry-day');
        if (d !== 'today' && d !== 'yesterday') return;
        if (selectedDay === d) return;
        selectedDay = d;
        if (typeof ctx.render === 'function') ctx.render();
      });
    });

    // Goto add (#add)
    var gotos = root.querySelectorAll('[data-carry-goto]');
    Array.prototype.forEach.call(gotos, function (b) {
      b.addEventListener('click', function () {
        var where = b.getAttribute('data-carry-goto');
        if (typeof ctx.go === 'function') ctx.go('#' + where);
        else if (typeof location !== 'undefined') location.hash = '#' + where;
      });
    });

    var date = selectedDate(ctx);

    // Log buttons
    var logs = root.querySelectorAll('[data-carry-log]');
    Array.prototype.forEach.call(logs, function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-carry-log');
        var p = findOwned(ctx, id);
        if (!p) return;
        if (b.disabled) return;
        b.disabled = true;
        var pr;
        try { pr = ctx.log(p, date); } catch (e) { pr = null; }
        Promise.resolve(pr).catch(function () { b.disabled = false; });
      });
    });

    // Unlog buttons
    var unlogs = root.querySelectorAll('[data-carry-unlog]');
    Array.prototype.forEach.call(unlogs, function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-carry-unlog');
        var p = findOwned(ctx, id);
        if (!p) return;
        try {
          var pr = ctx.unlog(p, date);
          Promise.resolve(pr).catch(function () {});
        } catch (e) { /* ignore */ }
      });
    });

    // Note buttons
    var notes = root.querySelectorAll('[data-carry-note]');
    Array.prototype.forEach.call(notes, function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-carry-note');
        var p = findOwned(ctx, id);
        if (!p) return;
        try {
          var pr = ctx.note(p, date);
          Promise.resolve(pr).catch(function () {});
        } catch (e) { /* ignore */ }
      });
    });

    if (typeof ctx.watch === 'function') { try { ctx.watch(root); } catch (e) {} }
  }

  /* ------------------------------------------------------------------ *
   * Usage view
   * ------------------------------------------------------------------ */
  var usageState = { sort: 'most', period: '30d' };

  function usageStatsCount(ctx, p, period) {
    return penUsageCount(ctx, p, period);
  }

  function sortPens(ctx, pens, sortKey, period) {
    var m = M(ctx);
    var arr = pens.slice();
    if (sortKey === 'least') {
      arr.sort(function (a, b) {
        return usageStatsCount(ctx, a, period) - usageStatsCount(ctx, b, period) || titleOf(ctx, a).localeCompare(titleOf(ctx, b));
      });
    } else if (sortKey === 'rotation') {
      var rotIds = {};
      var rot = Array.isArray(m.rotation) ? m.rotation : [];
      rot.forEach(function (p, i) { if (p && p.id) rotIds[p.id] = i; });
      arr.sort(function (a, b) {
        var ra = rotIds[a.id] != null ? rotIds[a.id] : 9999;
        var rb = rotIds[b.id] != null ? rotIds[b.id] : 9999;
        if (ra !== rb) return ra - rb;
        var la = lastUsedOf(ctx, a), lb = lastUsedOf(ctx, b);
        if (!la && lb) return -1;
        if (la && !lb) return 1;
        if (la && lb) return la < lb ? -1 : la > lb ? 1 : 0;
        return titleOf(ctx, a).localeCompare(titleOf(ctx, b));
      });
    } else if (sortKey === 'maker') {
      arr.sort(function (a, b) {
        var ma = (a.maker || '').toLowerCase(), mb = (b.maker || '').toLowerCase();
        if (ma !== mb) return ma < mb ? -1 : 1;
        return titleOf(ctx, a).localeCompare(titleOf(ctx, b));
      });
    } else { // most
      arr.sort(function (a, b) {
        return usageStatsCount(ctx, b, period) - usageStatsCount(ctx, a, period) || titleOf(ctx, a).localeCompare(titleOf(ctx, b));
      });
    }
    return arr;
  }

  function periodLabel(period) {
    if (period === '90d') return 'Last 90 days';
    if (period === 'all') return 'All time';
    return 'Last 30 days';
  }

  function usageRowHtml(ctx, p, date, period) {
    var logged = !!usageOn(ctx, p.id, date);
    var count = usageStatsCount(ctx, p, period);
    var last = lastUsedOf(ctx, p);
    var lastTxt = last ? 'last used ' + agoCopy(ctx, last) : 'never logged';
    var countTxt = count + (count === 1 ? ' use' : ' uses');
    var subtitle = countTxt + ' · ' + lastTxt;
    var mdl = modelOf(ctx, p);
    var html = '<article class="ux-use-row" data-ux-pen="' + esc(ctx, p.id) + '">';
    html += '<button type="button" class="ux-use-thumb" data-use-open="' + esc(ctx, p.id) + '" aria-label="Open ' + esc(ctx, titleOf(ctx, p)) + '">' +
      photoOf(ctx, p) + '</button>';
    html += '<div class="ux-use-main">' +
      '<p class="ux-use-name"><a href="#pen/' + esc(ctx, p.id) + '">' + esc(ctx, titleOf(ctx, p)) + '</a></p>' +
      '<p class="ux-use-sub">' + esc(ctx, subtitle) + '</p>' +
      '</div>';
    html += '<div class="ux-use-btns">';
    if (logged) {
      html += '<button type="button" data-use-unlog="' + esc(ctx, p.id) + '" aria-label="Undo logging ' + esc(ctx, mdl) + ' for ' + dayWord() + '">Undo</button>';
      html += '<button type="button" data-use-note="' + esc(ctx, p.id) + '" aria-label="Add a note for ' + esc(ctx, mdl) + '">Note</button>';
    } else {
      html += '<button type="button" class="ux-use-primary" data-use-log="' + esc(ctx, p.id) + '" aria-label="Log ' + esc(ctx, mdl) + ' for ' + dayWord() + '">Log</button>';
    }
    html += '<button type="button" class="ux-more" data-ux-menu="' + esc(ctx, p.id) + '" aria-label="Actions for ' + esc(ctx, titleOf(ctx, p)) + '">⋯</button>';
    html += '</div>';
    html += '</article>';
    return html;
  }

  function recentUsageHtml(ctx, date) {
    var arr = allUsage(ctx).filter(function (u) { return u && u.penId && u.date; });
    arr.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return (b.id || '') < (a.id || '') ? -1 : 1;
    });
    var latest = arr.slice(0, 40);
    if (!latest.length) return '';
    var html = '<details class="ux-use-recent">';
    html += '<summary>Recent usage</summary>';
    html += '<ul>';
    latest.forEach(function (u) {
      var p = ctx.find ? ctx.find(u.penId) : null;
      var name = p ? titleOf(ctx, p) : 'Unknown pen';
      var href = p ? '#pen/' + p.id : '#usage';
      var note = '';
      if (u.note) note = String(u.note);
      if (u.refill) note = note ? (u.refill + ' · ' + note) : u.refill;
      var dTxt = typeof ctx.date === 'function' ? ctx.date(u.date) : u.date;
      html += '<li data-use-recent="' + esc(ctx, u.id) + '">';
      html += '<div class="ux-ur-main">';
      html += '<p class="ux-ur-title"><a href="' + esc(ctx, href) + '" style="color:inherit;text-decoration:none;">' + esc(ctx, name) + '</a></p>';
      html += '<p class="ux-ur-sub">' + esc(ctx, dTxt) + (note ? ' · ' + esc(ctx, note) : '') + '</p>';
      html += '</div>';
      html += '<div class="ux-ur-btns">';
      html += '<button type="button" data-use-edit="' + esc(ctx, u.id) + '" aria-label="Edit note for ' + esc(ctx, name) + ' on ' + esc(ctx, dTxt) + '">Edit note</button>';
      html += '<button type="button" data-use-remove="' + esc(ctx, u.id) + '" aria-label="Remove usage of ' + esc(ctx, name) + ' on ' + esc(ctx, dTxt) + '">Remove</button>';
      html += '</div>';
      html += '</li>';
    });
    html += '</ul>';
    html += '</details>';
    return html;
  }

  function usage(ctx) {
    var root = ctx && typeof ctx.root === 'function' ? ctx.root() : document.getElementById('mc-app');
    if (!root) return;

    var m = M(ctx);
    var date = selectedDate(ctx);
    var owned = ownedPens(ctx);

    var parts = [];
    parts.push('<section class="ux-use" aria-label="Usage">');

    parts.push('<div class="ux-use-head">');
    parts.push('<h2>Usage</h2>');
    parts.push('<div class="ux-carry-seg" role="group" aria-label="Choose day">' +
      '<button type="button" data-carry-day="today" aria-pressed="' + (selectedDay === 'today' ? 'true' : 'false') + '">Today</button>' +
      '<button type="button" data-carry-day="yesterday" aria-pressed="' + (selectedDay === 'yesterday' ? 'true' : 'false') + '">Yesterday</button>' +
      '</div>');
    parts.push('</div>');

    if (!owned.length) {
      parts.push('<div class="ux-use-empty">No pens in your collection yet. Add a pen to start logging usage.' +
        '<br><button type="button" class="mc-btn mc-btn-primary" data-use-goto="add">Add a pen</button></div>');
      parts.push('</section>');
      root.innerHTML = parts.join('');
      bindUsage(ctx, root, date);
      return;
    }

    // Controls
    parts.push('<div class="ux-use-controls">');
    parts.push('<label>Sort' +
      '<select data-use-sort aria-label="Sort pens">' +
        optionHtml('most', 'Most used', usageState.sort) +
        optionHtml('least', 'Least used', usageState.sort) +
        optionHtml('rotation', 'Needs rotation', usageState.sort) +
        optionHtml('maker', 'Maker', usageState.sort) +
      '</select></label>');
    parts.push('<label>Period' +
      '<select data-use-period aria-label="Usage period">' +
        optionHtml('30d', 'Last 30 days', usageState.period) +
        optionHtml('90d', 'Last 90 days', usageState.period) +
        optionHtml('all', 'All time', usageState.period) +
      '</select></label>');
    parts.push('</div>');

    // List
    var sorted = sortPens(ctx, owned, usageState.sort, usageState.period);
    parts.push('<div class="ux-use-list">');
    sorted.forEach(function (p) {
      parts.push(usageRowHtml(ctx, p, date, usageState.period));
    });
    parts.push('</div>');

    // Recent usage
    var recent = recentUsageHtml(ctx, date);
    if (recent) parts.push(recent);

    parts.push('</section>');
    root.innerHTML = parts.join('');

    bindUsage(ctx, root, date);

    if (typeof ctx.watch === 'function') { try { ctx.watch(root); } catch (e) {} }
    if (typeof ctx.bindPenActions === 'function') { try { ctx.bindPenActions(root); } catch (e) {} }
  }

  function optionHtml(value, label, current) {
    return '<option value="' + value + '"' + (value === current ? ' selected' : '') + '>' + label + '</option>';
  }

  function bindUsage(ctx, root, date) {
    // Day switch (shared data-carry-day attribute)
    var dayBtns = root.querySelectorAll('[data-carry-day]');
    Array.prototype.forEach.call(dayBtns, function (b) {
      b.addEventListener('click', function () {
        var d = b.getAttribute('data-carry-day');
        if (d !== 'today' && d !== 'yesterday') return;
        if (selectedDay === d) return;
        selectedDay = d;
        usage(ctx); // re-render usage view directly
      });
    });

    // Goto add
    var gotos = root.querySelectorAll('[data-use-goto]');
    Array.prototype.forEach.call(gotos, function (b) {
      b.addEventListener('click', function () {
        var where = b.getAttribute('data-use-goto');
        if (typeof ctx.go === 'function') ctx.go('#' + where);
        else if (typeof location !== 'undefined') location.hash = '#' + where;
      });
    });

    // Sort
    var sortSel = root.querySelector('[data-use-sort]');
    if (sortSel) {
      sortSel.addEventListener('change', function () {
        usageState.sort = sortSel.value || 'most';
        usage(ctx);
      });
    }
    // Period
    var periodSel = root.querySelector('[data-use-period]');
    if (periodSel) {
      periodSel.addEventListener('change', function () {
        usageState.period = periodSel.value || '30d';
        usage(ctx);
      });
    }

    // Open pen
    var opens = root.querySelectorAll('[data-use-open]');
    Array.prototype.forEach.call(opens, function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-use-open');
        if (typeof ctx.go === 'function') ctx.go('#pen/' + id);
        else if (typeof location !== 'undefined') location.hash = '#pen/' + id;
      });
    });

    // Log
    var logs = root.querySelectorAll('[data-use-log]');
    Array.prototype.forEach.call(logs, function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-use-log');
        var p = findOwned(ctx, id);
        if (!p || b.disabled) return;
        b.disabled = true;
        var pr;
        try { pr = ctx.log(p, date); } catch (e) { pr = null; }
        Promise.resolve(pr).then(function () {
          usage(ctx);
        }).catch(function () { b.disabled = false; });
      });
    });

    // Unlog
    var unlogs = root.querySelectorAll('[data-use-unlog]');
    Array.prototype.forEach.call(unlogs, function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-use-unlog');
        var p = findOwned(ctx, id);
        if (!p) return;
        var pr;
        try { pr = ctx.unlog(p, date); } catch (e) { pr = null; }
        Promise.resolve(pr).then(function () {
          usage(ctx);
        }).catch(function () {});
      });
    });

    // Note
    var notes = root.querySelectorAll('[data-use-note]');
    Array.prototype.forEach.call(notes, function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-use-note');
        var p = findOwned(ctx, id);
        if (!p) return;
        var pr;
        try { pr = ctx.note(p, date); } catch (e) { pr = null; }
        Promise.resolve(pr).then(function () {
          usage(ctx);
        }).catch(function () {});
      });
    });

    // Recent usage: edit note
    var edits = root.querySelectorAll('[data-use-edit]');
    Array.prototype.forEach.call(edits, function (b) {
      b.addEventListener('click', function () {
        var uid = b.getAttribute('data-use-edit');
        var u = findUsage(ctx, uid);
        if (!u) return;
        var p = ctx.find ? ctx.find(u.penId) : null;
        if (!p) return;
        var pr;
        try { pr = ctx.note(p, u.date); } catch (e) { pr = null; }
        Promise.resolve(pr).then(function () {
          usage(ctx);
        }).catch(function () {});
      });
    });

    // Recent usage: remove
    var removes = root.querySelectorAll('[data-use-remove]');
    Array.prototype.forEach.call(removes, function (b) {
      b.addEventListener('click', function () {
        var uid = b.getAttribute('data-use-remove');
        var u = findUsage(ctx, uid);
        if (!u) return;
        var pr;
        if (typeof ctx.removeUsage === 'function') {
          try { pr = ctx.removeUsage(u); } catch (e) { pr = null; }
        } else if (typeof ctx.unlog === 'function') {
          var p = ctx.find ? ctx.find(u.penId) : null;
          if (!p) return;
          try { pr = ctx.unlog(p, u.date); } catch (e) { pr = null; }
        }
        Promise.resolve(pr).then(function () {
          usage(ctx);
        }).catch(function () {});
      });
    });
  }

  function findUsage(ctx, id) {
    var arr = allUsage(ctx);
    for (var i = 0; i < arr.length; i++) {
      if (arr[i] && arr[i].id === id) return arr[i];
    }
    return null;
  }

  /* ------------------------------------------------------------------ *
   * Export
   * ------------------------------------------------------------------ */
  injectStyle();

  window.MPUXCarry = {
    dashboardHtml: dashboardHtml,
    bindDashboard: bindDashboard,
    usage: usage
  };
})();
