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
      var spendAmt = {};
      var txns = txnsOf(model);
      for (var i = 0; i < txns.length; i++) {
        var t = txns[i];
        if (!t || !isSpending(t)) continue;
        if (t.penId == null) continue;
        spendPens[String(t.penId)] = true;
        spendAmt[String(t.penId)] = (spendAmt[String(t.penId)] || 0) + txnSpendAmount(t);
      }
      var outSpend = [];
      for (var j = 0; j < pens.length; j++) {
        var p = pens[j];
        if (!p) continue;
        if (makerName(p) !== target) continue;
        if (spendPens[String(p.id)]) { try { Object.defineProperty(p, '_nextSpend', { value: spendAmt[String(p.id)] || 0, configurable: true, enumerable: false, writable: true }); } catch (e) {} outSpend.push(p); }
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
    injectDashStyles();
    var m = mode === 'spend' ? 'spend' : 'count';
    var model = ctx && typeof ctx.model === 'function' ? ctx.model() : null;
    var esc = function (s) { return safeEsc(ctx, s); };

    var html = '<section class="ux-card" data-ux-section="makers" data-next-glance="1">';
    html += '<div class="next-glance-head">';
    html += '<h3 class="ux-card-title next-glance-title" data-next-glance-head="1" title="Tap to switch between pens and spent">At a glance</h3>';
    html += '<span class="ux-seg next-glance-seg" role="group" aria-label="At a glance view" data-next-glance-toggle="1">';
    html += '<button type="button" data-next-glance-set="count" aria-pressed="' + (m === 'count' ? 'true' : 'false') + '">Pens</button>';
    html += '<button type="button" data-next-glance-set="spend" aria-pressed="' + (m === 'spend' ? 'true' : 'false') + '">Spent</button>';
    html += '</span>';
    html += '</div>';
    html += '<div class="next-glance-sub">' + (m === 'spend' ? 'Spent by maker' : 'Pens by maker') + ' \u00b7 tap a bar to see its pens</div>';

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
            html += '<span class="next-maker-top"><span class="ux-maker-name">' + esc(row.maker) + '</span>';
            html += '<span class="ux-maker-amt">' + esc(String(row.count)) + '</span></span>';
            html += '<span class="ux-maker-barwrap" aria-hidden="true"><span class="ux-maker-bar" style="width:' + pct + '%"></span></span>';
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
          html += '<span class="next-maker-top"><span class="ux-maker-name">' + esc(sr.maker) + '</span>';
          html += '<span class="ux-maker-amt">' + esc(safeMoney(ctx, sr.spend)) + '</span></span>';
          html += '<span class="ux-maker-barwrap" aria-hidden="true"><span class="ux-maker-bar" style="width:' + pctS + '%"></span></span>';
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
    var segBtns = root.querySelectorAll('[data-next-glance-set]');
    for (var t = 0; t < segBtns.length; t++) {
      (function (btn) {
        if (btn.__nextBound) btn.removeEventListener('click', btn.__nextBound);
        var onSet = function (ev) {
          if (ev) ev.preventDefault();
          if (btn.getAttribute('aria-pressed') === 'true') return;
          if (typeof handlers.set === 'function') handlers.set(btn.getAttribute('data-next-glance-set'));
          else if (typeof handlers.toggle === 'function') handlers.toggle();
        };
        btn.__nextBound = onSet;
        btn.addEventListener('click', onSet);
      })(segBtns[t]);
    }
    var head = root.querySelector('[data-next-glance-head]');
    if (head) {
      if (head.__nextBound) head.removeEventListener('click', head.__nextBound);
      var onHead = function (ev) {
        if (ev) ev.preventDefault();
        if (typeof handlers.toggle === 'function') handlers.toggle();
      };
      head.__nextBound = onHead;
      head.addEventListener('click', onHead);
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
    st.textContent = '.next-pens-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}' +
      '.next-pen-link{display:flex;align-items:center;justify-content:flex-start;gap:12px;width:100%;text-align:left;background:var(--paper,var(--chip));border:1px solid var(--line,#333);border-radius:12px;padding:8px 10px;color:inherit;font:inherit;min-height:60px;cursor:pointer}' +
      '.next-pen-photo{flex:0 0 48px;width:48px;height:48px;border-radius:8px;overflow:hidden;display:flex;align-items:center;justify-content:center;background:var(--chip)}' +
      '.next-pen-photo .ux-photo{width:48px;height:48px;border-radius:8px}' +
      '.next-pen-photo img{width:100%;height:100%;object-fit:contain}' +
      '.next-pen-info{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0;flex:1 1 auto;text-align:left}' +
      '.next-pen-title{font-weight:600;text-align:left}' +
      '.next-pen-sub{opacity:.75;font-size:13px;text-align:left}' +
      '.next-pen-amount{flex:0 0 auto;font-weight:600;font-variant-numeric:tabular-nums;margin-left:auto;padding-left:8px}' +
      '.modal-pens .modal-title{margin:0 0 4px;text-align:left}.modal-pens .next-pens-note{margin:0 0 10px;font-size:13px;opacity:.75;text-align:left}.modal-foot{margin-top:12px;text-align:left}' +
      '.next-glance-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}' +
      '.next-glance-head .ux-card-title{margin:0}' +
      '.next-glance-title{cursor:pointer}' +
      '.next-glance-seg button{min-width:64px}' +
      '.next-glance-sub{font-size:13px;color:var(--ink-2);margin:6px 0 10px}' +
      '.next-maker-row{display:flex;flex-direction:column;align-items:stretch;gap:6px;padding:8px 8px}' +
      '.next-maker-top{display:flex;align-items:baseline;justify-content:space-between;gap:10px;width:100%}' +
      '.next-maker-row .ux-maker-name{flex:1 1 auto;min-width:0;max-width:none;overflow:visible;text-overflow:clip;white-space:normal;overflow-wrap:anywhere;line-height:1.25}' +
      '.next-maker-row .ux-maker-barwrap{display:block;width:100%;flex:none;height:10px}' +
      '.next-maker-row .ux-maker-bar{display:block;height:100%;min-width:6px;background:var(--accent,#c8642a)}' +
      '.ux-maker-bar{display:block}' +
      '.next-more-makers{font-size:13px;color:var(--ink-2);margin-top:6px}';
    document.head.appendChild(st);
  }
  function showPens(ctx, title, rows, opts) {
    opts = opts || {};
    var esc = function (s) { return safeEsc(ctx, s); };
    var html = '<div class="modal-pens" data-next-pens="1">';
    html += '<div class="modal-head">';
    html += '<h3 class="modal-title">' + esc(title || '') + '</h3>';
    html += '</div>';
    if (rows && rows.length) {
      var note = rows.length + (rows.length === 1 ? ' pen' : ' pens');
      if (opts.subtitle) note = opts.subtitle + ' \u00b7 ' + note;
      html += '<p class="next-pens-note">' + esc(note) + '</p>';
    }
    html += '<div class="modal-body">';
    if (!rows || !rows.length) {
      html += '<div class="next-empty">No pens behind this bar.</div>';
    } else {
      html += '<ul class="next-pens-list">';
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i] || {};
        var pen = r.pen || {};
        var showAmount = r.amount != null && r.amount !== '';
        html += '<li class="next-pens-item">';
        html += '<button type="button" class="next-pen-link" data-next-pen-go="#pen/' + esc(pen.id != null ? pen.id : '') + '">';
        html += '<span class="next-pen-photo">' + safePhoto(ctx, pen, 'next-pen-thumb') + '</span>';
        html += '<span class="next-pen-info">';
        html += '<span class="next-pen-title">' + esc(safeTitle(ctx, pen)) + '</span>';
        var sub = [];
        if (pen.status && pen.status !== 'Owned') sub.push(pen.status);
        if (pen.material) sub.push(pen.material);
        if (sub.length) html += '<span class="next-pen-sub">' + esc(sub.join(' \u00b7 ')) + '</span>';
        html += '</span>';
        if (showAmount) {
          html += '<span class="next-pen-amount">' + esc(safeMoney(ctx, r.amount)) + '</span>';
        }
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
      if (ctx && typeof ctx.watch === 'function') { try { ctx.watch(modal); } catch (e) {} }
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
