(function () {
  'use strict';

  var SPENDING_TYPES = {
    'Buy': true,
    'Upgrade/Part': true,
    'Trade In': true,
    'Refund': true,
    'Return': true
  };

  function isSpending(t) {
    return !!(t && SPENDING_TYPES[t.type]);
  }

  function isOwned(pen) {
    if (!pen) return false;
    return !pen.status || pen.status === 'Owned';
  }

  function safeEsc(ctx, s) {
    if (ctx && typeof ctx.esc === 'function') return ctx.esc(s == null ? '' : String(s));
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeMoney(ctx, n) {
    if (ctx && typeof ctx.money === 'function') return ctx.money(n);
    var num = Number(n);
    if (!isFinite(num)) return String(n == null ? '' : n);
    return num.toFixed(2);
  }

  function safeTitle(ctx, pen) {
    if (ctx && typeof ctx.title === 'function') return ctx.title(pen);
    if (!pen) return '';
    var parts = [pen.maker, pen.model, pen.variant].filter(function (x) {
      return x != null && x !== '';
    });
    return parts.join(' ');
  }

  function safePhoto(ctx, pen, cls) {
    if (ctx && typeof ctx.photo === 'function') return ctx.photo(pen, cls);
    return '';
  }

  function makerName(pen) {
    if (!pen) return '';
    return pen.maker == null || pen.maker === '' ? '(no maker)' : String(pen.maker);
  }

  function txnsOf(model) {
    if (!model || !Array.isArray(model.txns)) return [];
    return model.txns;
  }

  function pensOf(model) {
    if (!model || !Array.isArray(model.pens)) return [];
    return model.pens;
  }

  function txnSpendAmount(t) {
    if (!t) return 0;
    if (t.cashFlow !== null && t.cashFlow !== undefined && t.cashFlow !== '') {
      var c = Number(t.cashFlow);
      if (isFinite(c)) return -c;
    }
    var n = Number(t.amount) || 0;
    n += Number(t.shipping) || 0;
    n += Number(t.fees) || 0;
    return n;
  }

  function isUndatedTxn(t) {
    if (!t) return true;
    if (t.datePrecision === 'longago') return true;
    if (!t.date) return true;
    return false;
  }

  // Returns true if txn belongs to period identified by grain+key.
  function txnInPeriod(t, grain, key) {
    if (!t || !t.date) return false;
    if (t.datePrecision === 'longago') return false;
    var date = String(t.date);
    if (date.length < 4) return false;
    var year = date.slice(0, 4);
    if (grain === 'year') {
      if (t.datePrecision === 'month') return year === key;
      if (t.datePrecision === 'year') return year === key;
      return year === key;
    }
    // month
    if (t.datePrecision === 'year') return false; // year-only doesn't belong to any month
    if (t.datePrecision === 'month') return date.slice(0, 7) === key;
    return date.slice(0, 7) === key;
  }

  function makeSpendByMakerMap(model) {
    var map = {};
    var arr = model && Array.isArray(model.spendByMaker) ? model.spendByMaker : [];
    for (var i = 0; i < arr.length; i++) {
      var item = arr[i];
      if (!item) continue;
      var name = item.maker == null || item.maker === '' ? '(no maker)' : String(item.maker);
      var sp = Number(item.spend);
      if (!isFinite(sp)) sp = 0;
      map[name] = (map[name] || 0) + sp;
    }
    return map;
  }

  function pensForMaker(model, maker, mode) {
    var pens = pensOf(model);
    var target = maker == null || maker === '' ? '(no maker)' : String(maker);
    if (mode === 'spend') {
      var spendPens = {};
      var txns = txnsOf(model);
      for (var i = 0; i < txns.length; i++) {
        var t = txns[i];
        if (!t || !isSpending(t)) continue;
        if (t.penId == null) continue;
        spendPens[String(t.penId)] = true;
      }
      var outSpend = [];
      for (var j = 0; j < pens.length; j++) {
        var p = pens[j];
        if (!p) continue;
        if (makerName(p) !== target) continue;
        if (spendPens[String(p.id)]) outSpend.push(p);
      }
      return outSpend;
    }
    // count mode
    var out = [];
    for (var k = 0; k < pens.length; k++) {
      var pen = pens[k];
      if (!pen) continue;
      if (makerName(pen) !== target) continue;
      if (!isOwned(pen)) continue;
      out.push(pen);
    }
    return out;
  }

  function makerCountData(model) {
    var pens = pensOf(model);
    var counts = {};
    for (var i = 0; i < pens.length; i++) {
      var p = pens[i];
      if (!p) continue;
      if (!isOwned(p)) continue;
      var name = makerName(p);
      counts[name] = (counts[name] || 0) + 1;
    }
    var arr = [];
    for (var k in counts) {
      if (Object.prototype.hasOwnProperty.call(counts, k)) {
        arr.push({ maker: k, count: counts[k] });
      }
    }
    arr.sort(function (a, b) {
      if (b.count !== a.count) return b.count - a.count;
      return a.maker < b.maker ? -1 : a.maker > b.maker ? 1 : 0;
    });
    return arr;
  }

  function makerSpendData(model) {
    var map = makeSpendByMakerMap(model);
    var arr = [];
    for (var k in map) {
      if (Object.prototype.hasOwnProperty.call(map, k)) {
        arr.push({ maker: k, spend: map[k] });
      }
    }
    arr.sort(function (a, b) {
      if (b.spend !== a.spend) return b.spend - a.spend;
      return a.maker < b.maker ? -1 : a.maker > b.maker ? 1 : 0;
    });
    return arr;
  }

  function makerSectionHtml(ctx, mode) {
    var m = mode === 'spend' ? 'spend' : 'count';
    var model = ctx && typeof ctx.model === 'function' ? ctx.model() : null;
    var esc = function (s) { return safeEsc(ctx, s); };

    var label = m === 'spend' ? 'Spent by maker' : 'Pens by maker';
    var hint = m === 'spend' ? 'Tap to switch to Pens by maker' : 'Tap to switch to Spent by maker';

    var html = '<section class="ux-card" data-ux-section="makers" data-next-glance="1">';
    html += '<div class="next-glance-head">';
    html += '<h3 class="ux-card-title">At a glance</h3>';
    html += '<button type="button" class="ux-chip" data-next-glance-toggle aria-pressed="' + (m === 'spend' ? 'true' : 'false') + '">';
    html += '<span class="next-glance-label">' + esc(label) + '</span>';
    html += '</button>';
    html += '<div class="next-glance-hint" data-next-glance-hint>' + esc(hint) + '</div>';
    html += '</div>';

    if (m === 'count') {
      var pens = pensOf(model);
      if (pens.length === 0) {
        html += '<div class="next-glance-empty">No pens yet.</div>';
      } else {
        var data = makerCountData(model);
        if (data.length === 0) {
          html += '<div class="next-glance-empty">No pens yet.</div>';
        } else {
          var top = data.slice(0, 8);
          var maxCount = top.length ? top[0].count : 1;
          html += '<div class="ux-makers next-makers">';
          for (var i = 0; i < top.length; i++) {
            var row = top[i];
            var pct = maxCount > 0 ? Math.max(2, Math.round((row.count / maxCount) * 100)) : 0;
            html += '<button type="button" class="ux-maker-row next-maker-row" data-next-maker="' + esc(row.maker) + '" data-next-mode="count">';
            html += '<span class="ux-maker-name">' + esc(row.maker) + '</span>';
            html += '<span class="ux-maker-barwrap"><span class="ux-maker-bar" style="width:' + pct + '%"></span></span>';
            html += '<span class="ux-maker-amt">' + esc(String(row.count)) + '</span>';
            html += '</button>';
          }
          html += '</div>';
          if (data.length > top.length) {
            html += '<div class="next-more-makers">+' + esc(String(data.length - top.length)) + ' more makers</div>';
          }
        }
      }
    } else {
      var spendData = makerSpendData(model);
      if (spendData.length === 0) {
        html += '<div class="next-glance-empty">No spending by maker yet.</div>';
      } else {
        var topS = spendData.slice(0, 8);
        var maxS = topS.length ? Math.abs(topS[0].spend) : 1;
        html += '<div class="ux-makers next-makers">';
        for (var j = 0; j < topS.length; j++) {
          var sr = topS[j];
          var pctS = maxS > 0 ? Math.max(2, Math.round((Math.abs(sr.spend) / maxS) * 100)) : 0;
          html += '<button type="button" class="ux-maker-row next-maker-row" data-next-maker="' + esc(sr.maker) + '" data-next-mode="spend">';
          html += '<span class="ux-maker-name">' + esc(sr.maker) + '</span>';
          html += '<span class="ux-maker-barwrap"><span class="ux-maker-bar" style="width:' + pctS + '%"></span></span>';
          html += '<span class="ux-maker-amt">' + esc(safeMoney(ctx, sr.spend)) + '</span>';
          html += '</button>';
        }
        html += '</div>';
        if (spendData.length > topS.length) {
          html += '<div class="next-more-makers">+' + esc(String(spendData.length - topS.length)) + ' more makers</div>';
        }
      }
    }

    html += '</section>';
    return html;
  }

  function bindMakerSection(root, ctx, handlers) {
    if (!root) return;
    handlers = handlers || {};
    var toggle = root.querySelector('[data-next-glance-toggle]');
    if (toggle) {
      if (toggle.__nextBound) {
        toggle.removeEventListener('click', toggle.__nextBound);
      }
      var onToggle = function (ev) {
        if (ev) ev.preventDefault();
        if (typeof handlers.toggle === 'function') handlers.toggle();
      };
      toggle.__nextBound = onToggle;
      toggle.addEventListener('click', onToggle);
    }
    var rows = root.querySelectorAll('[data-next-maker]');
    for (var i = 0; i < rows.length; i++) {
      (function (row) {
        if (row.__nextBound) row.removeEventListener('click', row.__nextBound);
        var onRow = function (ev) {
          if (ev) ev.preventDefault();
          var maker = row.getAttribute('data-next-maker');
          var mode = row.getAttribute('data-next-mode') || 'count';
          if (typeof handlers.maker === 'function') handlers.maker(maker, mode);
        };
        row.__nextBound = onRow;
        row.addEventListener('click', onRow);
      })(rows[i]);
    }
  }

  function pensForPeriod(model, grain, key) {
    var g = grain === 'year' ? 'year' : 'month';
    var target = key == null ? '' : String(key);
    var txns = txnsOf(model);
    var penMap = {};
    var pens = pensOf(model);
    for (var i = 0; i < pens.length; i++) {
      if (pens[i] && pens[i].id != null) penMap[String(pens[i].id)] = pens[i];
    }
    var byPen = {};
    for (var j = 0; j < txns.length; j++) {
      var t = txns[j];
      if (!t) continue;
      if (!isSpending(t)) continue;
      if (!txnInPeriod(t, g, target)) continue;
      var pid = t.penId == null ? '' : String(t.penId);
      var pen = penMap[pid] || null;
      if (!byPen[pid]) {
        byPen[pid] = { pen: pen, amount: 0, txns: [] };
      }
      byPen[pid].amount += txnSpendAmount(t);
      byPen[pid].txns.push(t);
    }
    var out = [];
    for (var k in byPen) {
      if (Object.prototype.hasOwnProperty.call(byPen, k)) {
        var rec = byPen[k];
        if (!rec.pen) continue;
        out.push(rec);
      }
    }
    out.sort(function (a, b) {
      return Math.abs(b.amount) - Math.abs(a.amount);
    });
    return out;
  }

  function pensUndated(model) {
    var txns = txnsOf(model);
    var penMap = {};
    var pens = pensOf(model);
    for (var i = 0; i < pens.length; i++) {
      if (pens[i] && pens[i].id != null) penMap[String(pens[i].id)] = pens[i];
    }
    var byPen = {};
    for (var j = 0; j < txns.length; j++) {
      var t = txns[j];
      if (!t) continue;
      if (!isSpending(t)) continue;
      if (!isUndatedTxn(t)) continue;
      var pid = t.penId == null ? '' : String(t.penId);
      var pen = penMap[pid] || null;
      if (!pen) continue;
      if (!byPen[pid]) {
        byPen[pid] = { pen: pen, amount: 0, txns: [] };
      }
      byPen[pid].amount += txnSpendAmount(t);
      byPen[pid].txns.push(t);
    }
    var out = [];
    for (var k in byPen) {
      if (Object.prototype.hasOwnProperty.call(byPen, k)) {
        out.push(byPen[k]);
      }
    }
    out.sort(function (a, b) {
      return Math.abs(b.amount) - Math.abs(a.amount);
    });
    return out;
  }

  function periodPrecisionNote(model, grain, key) {
    var g = grain === 'year' ? 'year' : 'month';
    var target = key == null ? '' : String(key);
    var txns = txnsOf(model);
    var monthOnly = 0;
    var yearOnly = 0;
    for (var i = 0; i < txns.length; i++) {
      var t = txns[i];
      if (!t) continue;
      if (!isSpending(t)) continue;
      if (!txnInPeriod(t, g, target)) continue;
      if (g === 'month') {
        if (t.datePrecision === 'month') monthOnly++;
        if (t.datePrecision === 'year') yearOnly++;
      } else {
        if (t.datePrecision === 'year') yearOnly++;
      }
    }
    if (g === 'month') {
      // In a month, month-only purchases are only one known by month and show up.
      // year-only txns are excluded from month periods, so only month-only ones matter.
      if (monthOnly > 0) {
        return 'Includes ' + monthOnly + ' purchase' + (monthOnly === 1 ? '' : 's') + ' known only by month.';
      }
      return '';
    }
    if (yearOnly > 0) {
      return 'Includes ' + yearOnly + ' purchase' + (yearOnly === 1 ? '' : 's') + ' known only by year.';
    }
    return '';
  }


  function injectDashStyles() {
    if (document.getElementById('next-dash-style')) return;
    var st = document.createElement('style');
    st.id = 'next-dash-style';
    st.textContent = '.next-pens-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}.next-pen-link{display:flex;align-items:center;gap:10px;width:100%;text-align:left;background:var(--paper,#1c1c1c);border:1px solid var(--line,#333);border-radius:12px;padding:8px 10px;color:inherit;font:inherit;min-height:52px}.next-pen-photo{flex:0 0 44px;width:44px;height:44px;border-radius:8px;overflow:hidden;display:flex;align-items:center;justify-content:center}.next-pen-photo img{width:100%;height:100%;object-fit:cover}.next-pen-info{display:flex;flex-direction:column;gap:2px;min-width:0}.next-pen-title{font-weight:600}.next-pen-amount{opacity:.8;font-size:13px}.modal-pens .modal-title{margin:0 0 10px}.modal-foot{margin-top:12px}';
    document.head.appendChild(st);
  }
  function showPens(ctx, title, rows) {
    var esc = function (s) { return safeEsc(ctx, s); };
    var html = '<div class="modal-pens" data-next-pens="1">';
    html += '<div class="modal-head">';
    html += '<h3 class="modal-title">' + esc(title || '') + '</h3>';
    html += '</div>';
    html += '<div class="modal-body">';
    if (!rows || !rows.length) {
      html += '<div class="next-empty">No pens behind this bar.</div>';
    } else {
      html += '<ul class="next-pens-list">';
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i] || {};
        var pen = r.pen || {};
        var showAmount = r.amount != null && r.amount !== 0;
        html += '<li class="next-pens-item">';
        html += '<button type="button" class="next-pen-link" data-next-pen-go="#pen/' + esc(pen.id != null ? pen.id : '') + '">';
        html += '<span class="next-pen-photo">' + safePhoto(ctx, pen, 'next-pen-thumb') + '</span>';
        html += '<span class="next-pen-info">';
        html += '<span class="next-pen-title">' + esc(safeTitle(ctx, pen)) + '</span>';
        
        if (showAmount) {
          html += '<span class="next-pen-amount">' + esc(safeMoney(ctx, r.amount)) + '</span>';
        }
        html += '</span>';
        html += '</button>';
        html += '</li>';
      }
      html += '</ul>';
    }
    html += '</div>';
    html += '<div class="modal-foot">';
    html += '<button type="button" class="ux-btn" data-next-close="1">Close</button>';
    html += '</div>';
    html += '</div>';

    injectDashStyles();
    if (ctx && typeof ctx.openModal === 'function') ctx.openModal(html);

    // Wire close + pen navigation via document listener if available (modal detection).
    var bind = function () {
      var modal = document.querySelector('[data-next-pens="1"]');
      if (!modal) return;
      var closeBtn = modal.querySelector('[data-next-close]');
      if (closeBtn && !closeBtn.__nextBound) {
        var onClose = function (ev) {
          ev.preventDefault();
          if (ctx && typeof ctx.closeModal === 'function') ctx.closeModal();
        };
        closeBtn.__nextBound = onClose;
        closeBtn.addEventListener('click', onClose);
      }
      var links = modal.querySelectorAll('[data-next-pen-go]');
      for (var i = 0; i < links.length; i++) {
        (function (link) {
          if (link.__nextBound) return;
          var onGo = function (ev) {
            ev.preventDefault();
            var hash = link.getAttribute('data-next-pen-go');
            if (ctx && typeof ctx.go === 'function') ctx.go(hash);
            if (ctx && typeof ctx.closeModal === 'function') ctx.closeModal();
          };
          link.__nextBound = onGo;
          link.addEventListener('click', onGo);
        })(links[i]);
      }
    };
    if (typeof setTimeout === 'function') {
      setTimeout(bind, 0);
    } else {
      bind();
    }
  }

  window.MPNextDash = {
    makerSectionHtml: makerSectionHtml,
    bindMakerSection: bindMakerSection,
    pensForMaker: pensForMaker,
    pensForPeriod: pensForPeriod,
    pensUndated: pensUndated,
    showPens: showPens,
    periodPrecisionNote: periodPrecisionNote
  };
})();
