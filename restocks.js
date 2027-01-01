(function () {
  'use strict';

  var RESTOCKS_URL = '/data/restocks.json?v=20261210f';
  var MAKERS_URL = '/makers.json?v=20261226c';
  var RECENT_DAYS = 3;
  var BLIP_MS = 90 * 60000;
  var SHOW_CAP = 10;
  var SHEET_LANDED = 5;
  var SHEET_SOLD = 3;
  var LAST_CHECKED_KEY = 'mm_restocks_last_checked';
  var LAST_CHECKED_TTL = 180000; // 3 minutes
  var GITHUB_RUNS_URL = 'https://api.github.com/repos/machinedpens/machinedpens.github.io/actions/workflows/restocks.yml/runs?per_page=1&status=completed';
  var FAV_KEY = 'machinedpens-maker-map-favorites';
  var QTY_HISTORY_URL = '/data/qty-history.json';

  function mpTrack(path, title) { try { if (window.MPTrack && window.MPTrack.track) window.MPTrack.track(path, title); } catch (e) {} }
  function mpSlug(text) { try { if (window.MPTrack && window.MPTrack.slug) return window.MPTrack.slug(text); } catch (e) {} return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item'; }

  var favOnly = false;
  var fastOnly = false;
  var qtyHistory = null;
  var restocksFileMs = null;
  var sellingFast = {};
  var sellingFastOrder = [];
  var sellingFastCards = [];
  var soldFastHistory = null;
  var soldFastHistoryCards = [];
  var makerFilter = null;

  function loadQtyHistory() {
    if (qtyHistory !== null) return Promise.resolve(qtyHistory);
    return fetch(QTY_HISTORY_URL, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        qtyHistory = data || {};
        if (loaded) render();
        return qtyHistory;
      })
      .catch(function () {
        qtyHistory = {};
        return qtyHistory;
      });
  }

  function loadSoldFastHistory() {
    if (soldFastHistory !== null) return Promise.resolve(soldFastHistory);
    return fetch('/data/sold-fast-history.json', { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        soldFastHistory = Array.isArray(data) ? data : [];
        if (loaded) render();
        return soldFastHistory;
      })
      .catch(function () {
        soldFastHistory = [];
        return soldFastHistory;
      });
  }

  function qtyHistoryLine(points) {
    if (!points || points.length < 2) return '';
    var collapsed = [];
    for (var i = 0; i < points.length; i++) {
      if (collapsed.length === 0 || collapsed[collapsed.length - 1][1] !== points[i][1]) collapsed.push(points[i]);
    }
    if (collapsed.length < 2) return '';
    var runStart = 0;
    for (var k = 1; k < collapsed.length; k++) {
      var up = collapsed[k][1] - collapsed[k - 1][1];
      if (up >= 2 && (up >= 5 || up * 10 >= collapsed[k - 1][1])) runStart = k;
    }
    var peak = runStart;
    for (var m = runStart + 1; m < collapsed.length; m++) {
      if (collapsed[m][1] > collapsed[peak][1]) peak = m;
    }
    var startQty = collapsed[peak][1];
    if (collapsed[collapsed.length - 1][1] >= startQty) return '';
    var nyDay = { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric' };
    var peakDate = new Date(collapsed[peak][0] * 60000);
    var when = peakDate.toLocaleDateString('en-US', nyDay) === new Date().toLocaleDateString('en-US', nyDay)
      ? 'today'
      : 'on ' + peakDate.toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' });
    var diff = Date.now() - peakDate.getTime();
    var ago = '';
    if (diff >= 60000) {
      var minutes = Math.floor(diff / 60000);
      if (minutes < 60) ago = minutes + 'm ago';
      else {
        var hours = Math.floor(diff / 3600000);
        if (hours < 24) ago = hours + 'h ago';
        else ago = Math.floor(diff / 86400000) + 'd ago';
      }
    }
    return (runStart > 0 ? 'restocked to ' : 'started at ') + startQty + ' ' + when + (ago ? ' (' + ago + ')' : '');
  }

  function stockQtyPeak(points) {
    if (!points || points.length === 0) return null;
    var collapsed = [];
    for (var i = 0; i < points.length; i++) {
      if (collapsed.length === 0 || collapsed[collapsed.length - 1][1] !== points[i][1]) collapsed.push(points[i]);
    }
    var n = collapsed[collapsed.length - 1][1];
    if (collapsed.length < 2) return { n: n, m: null, hasM: false };
    var runStart = 0;
    for (var k = 1; k < collapsed.length; k++) {
      var up = collapsed[k][1] - collapsed[k - 1][1];
      if (up >= 2 && (up >= 5 || up * 10 >= collapsed[k - 1][1])) runStart = k;
    }
    var peak = runStart;
    for (var m = runStart + 1; m < collapsed.length; m++) {
      if (collapsed[m][1] > collapsed[peak][1]) peak = m;
    }
    var startQty = collapsed[peak][1];
    var hasM = n < startQty;
    return { n: n, m: hasM ? startQty : null, hasM: hasM };
  }

  function activityQtyHistory(g) {
    if (!qtyHistory || !g.watch_id) return null;
    var byWatch = qtyHistory[g.watch_id];
    if (!byWatch) return null;
    var watch = data && data.watch ? data.watch.find(function (w) { return w.id === g.watch_id; }) : null;
    var key = null;
    if (g.product) key = String(g.product).replace(/^\s+|\s+$/g, '');
    if (!key && g.title) key = String(g.title).replace(/^\s+|\s+$/g, '');
    if (!key) return null;
    if (Object.prototype.hasOwnProperty.call(byWatch, key)) {
      return { points: byWatch[key], watch: watch };
    }
    var lowerKey = key.toLowerCase();
    for (var k in byWatch) {
      if (Object.prototype.hasOwnProperty.call(byWatch, k) && k.toLowerCase() === lowerKey) {
        return { points: byWatch[k], watch: watch };
      }
    }
    return null;
  }

  function activityQtyHtml(g) {
    if (g.trpcOption) {
      if (data && data.stock_now && data.stock_now['trc-titanium-bolt-action-pens']) {
        var items = data.stock_now['trc-titanium-bolt-action-pens'].items;
        if (Array.isArray(items)) {
          for (var i = 0; i < items.length; i++) {
            var it = items[i];
            if (it && it.name && String(it.name).indexOf(g.trpcOption) !== -1) {
              if (typeof it.qty === 'number' && it.qty > 0) {
                var cls = 'sw-qty' + (it.qty === 1 || it.qty === 2 ? ' sw-qty--low' : '');
                return '<span class="' + cls + '">' + it.qty + ' left</span>';
              }
              return '';
            }
          }
        }
      }
      return '';
    }
    var info = activityQtyHistory(g);
    if (!info) return '';
    if (info.watch && info.watch.hide_qty) return '';
    if (data && data.stock_now && data.stock_now[g.watch_id] && data.stock_now[g.watch_id].hide_qty) return '';
    var stats = stockQtyPeak(info.points);
    if (!stats) return '';
    var out = g.kind === 'sold' || ((g.kind === 'new' || g.kind === 'back') && g.soldAfter);
    var n = stats.n;
    if (typeof n !== 'number' || n <= 0) {
      if (out) {
        var m = stats.hasM ? stats.m : stats.n;
        return '<span class="sw-qty">0 of ' + m + ' left</span>';
      }
      return '';
    }
    if (out) {
      var m = stats.hasM ? stats.m : stats.n;
      return '<span class="sw-qty">0 of ' + m + ' left</span>';
    }
    if (stats.hasM) {
      var cls = 'sw-qty' + (n === 1 || n === 2 ? ' sw-qty--low' : '');
      return '<span class="' + cls + '">' + n + ' of ' + stats.m + ' left</span>';
    }
    var cls = 'sw-qty' + (n === 1 || n === 2 ? ' sw-qty--low' : '');
    return '<span class="' + cls + '">' + n + ' left</span>';
  }

  // Freshness of the stock data in ms since epoch: restocks.json `updated` if it has a time part, else the file's Last-Modified header, else null.
  function restocksFreshMs(updated, lastModified) {
    if (typeof updated === 'string' && updated.indexOf('T') !== -1) {
      var t = Date.parse(updated);
      if (!isNaN(t)) return t;
    }
    if (lastModified) {
      var m = Date.parse(lastModified);
      if (!isNaN(m)) return m;
    }
    return null;
  }
  function stockDataFresh() {
    return restocksFileMs !== null && Date.now() - restocksFileMs <= 90 * 60000;
  }

  // Selling fast: returns { score } when the in-stock product's current sell-down run qualifies, else null.
  function sellingFastInfo(points, nowMs) {
    if (!points || points.length < 2) return null;
    var c = [];
    for (var i = 0; i < points.length; i++) {
      if (c.length === 0 || c[c.length - 1][1] !== points[i][1]) c.push(points[i]);
    }
    if (c.length < 2) return null;
    var runStart = 0;
    for (var k = 1; k < c.length; k++) {
      var up = c[k][1] - c[k - 1][1];
      if (up >= 2 && (up >= 5 || up * 10 >= c[k - 1][1])) runStart = k;
    }
    var peak = runStart;
    for (var m = runStart + 1; m < c.length; m++) {
      if (c[m][1] > c[peak][1]) peak = m;
    }
    var startQty = c[peak][1];
    var startMs = c[peak][0] * 60000;
    var currQty = c[c.length - 1][1];
    var sold = startQty - currQty;
    var downSteps = 0;
    for (var d = peak + 1; d < c.length; d++) {
      if (c[d][1] < c[d - 1][1]) downSteps++;
    }
    if (!(sold >= 3 && downSteps >= 2 && startQty >= 5)) return null;
    var hours = Math.max(0, nowMs - startMs) / 3600000;
    var pct = sold / startQty;
    var batch = (nowMs - startMs) <= 24 * 3600000 && pct >= 0.45;
    // 2h late spike: quantity in effect at now - 2h (last collapsed point at or before it, else the first point),
    // but never below the current run's start if the run began inside the window.
    var wStart = nowMs - 2 * 3600000;
    var qAt = c[0][1];
    for (var w = 0; w < c.length; w++) {
      if (c[w][0] * 60000 <= wStart) qAt = c[w][1];
    }
    if (startMs > wStart && startQty > qAt) qAt = startQty;
    var drop2 = qAt - currQty;
    var spike = drop2 >= 3 && qAt > 0 && drop2 / qAt >= 0.30;
    if (!batch && !spike) return null;
    var rate2 = qAt > 0 ? Math.max(0, drop2) / qAt / 2 : 0;
    return { score: Math.max(pct / Math.max(1, hours), rate2), pct: pct, startQty: startQty, currQty: currQty };
  }

  function sellingFastKey(watchId, product) { return watchId + '\n' + product; }

  function sfhIsProductInStock(stockNow, watchId, key) {
    var snap = stockNow && stockNow[watchId];
    if (!snap) return false;
    if (snap.hide_qty === true) return false;
    var items = Array.isArray(snap.items) ? snap.items : [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if ((it.product || it.name) === key && it.qty !== 0) return true;
    }
    return false;
  }

  // Pure: compute sold-fast candidates from qty-history + restocks data (same rules as Part A).
  function soldFastHistoryFromData(history, restocks, nowMs) {
    var watchList = restocks.watch || [];
    var watchById = {};
    for (var i = 0; i < watchList.length; i++) watchById[watchList[i].id] = watchList[i];
    var stockNow = restocks.stock_now || {};

    var candidates = [];
    for (var watchId in history) {
      if (!Object.prototype.hasOwnProperty.call(history, watchId)) continue;
      if (!stockNow[watchId]) continue;
      if (!watchById[watchId]) continue;
      var snap = stockNow[watchId];
      if (snap.hide_qty === true) continue;

      var byProduct = history[watchId];
      for (var key in byProduct) {
        if (!Object.prototype.hasOwnProperty.call(byProduct, key)) continue;
        var points = byProduct[key];
        if (!Array.isArray(points) || points.length < 2) continue;
        if (sfhIsProductInStock(stockNow, watchId, key)) continue;

        var lastPoint = points[points.length - 1];
        var lastPointTimeMs = lastPoint[0] * 60000;

        var soldAtMs = lastPointTimeMs;
        var soldEvent = null;
        var events = restocks.restocks || [];
        for (var e = 0; e < events.length; e++) {
          var ev = events[e];
          if (ev.type !== 'sold_out') continue;
          if (ev.watch_id !== watchId) continue;
          if (ev.product !== key && ev.product_name !== key) continue;
          var t = Date.parse(ev.detected_at);
          if (isNaN(t)) continue;
          if (t < lastPointTimeMs - 60000) continue;
          if (!soldEvent || t > soldEvent.t) soldEvent = { t: t, event: ev };
        }
        if (soldEvent) soldAtMs = soldEvent.t;
        if (soldAtMs < lastPointTimeMs - 60000) continue;

        var qualifies = false;
        for (var i = 2; i <= points.length; i++) {
          var prefix = points.slice(0, i);
          var prefixNowMs = prefix[prefix.length - 1][0] * 60000;
          if (sellingFastInfo(prefix, prefixNowMs)) { qualifies = true; break; }
        }
        if (!qualifies && sellingFastInfo(points, soldAtMs)) qualifies = true;
        if (!qualifies) continue;

        var c = [];
        for (var i = 0; i < points.length; i++) {
          if (c.length === 0 || c[c.length - 1][1] !== points[i][1]) c.push(points[i]);
        }
        var runStart = 0;
        for (var k = 1; k < c.length; k++) {
          var up = c[k][1] - c[k - 1][1];
          if (up >= 2 && (up >= 5 || up * 10 >= c[k - 1][1])) runStart = k;
        }
        var peak = runStart;
        for (var m = runStart + 1; m < c.length; m++) {
          if (c[m][1] > c[peak][1]) peak = m;
        }
        var startQty = c[peak][1];
        var peakTimeMs = c[peak][0] * 60000;
        var soldDurationMs = Math.max(0, soldAtMs - peakTimeMs);

        var soldEventObj = soldEvent ? soldEvent.event : null;
        var watchRow = watchById[watchId];
        var isRetailer = !!(watchRow.retailer || !watchRow.maker_slug);
        var maker = null;
        if (soldEventObj) {
          maker = soldEventObj.maker_slug || soldEventObj.maker || (isRetailer ? null : watchRow.maker_slug) || null;
        } else {
          maker = isRetailer ? null : watchRow.maker_slug;
        }
        var title = key;
        var url = soldEventObj ? (soldEventObj.product_url || '') : '';

        candidates.push({
          watch_id: watchId,
          product: key,
          maker: maker,
          title: title,
          url: url,
          startQty: startQty,
          soldQty: startQty,
          soldDurationMs: soldDurationMs,
          soldAtMs: soldAtMs
        });
      }
    }
    return candidates;
  }

  // Frontend: build sold-fast history cards, merge with persisted file, filter in-stock, sort, cap at 15.
  function computeSoldFastHistory() {
    soldFastHistoryCards = [];
    if (!qtyHistory || !data) return;
    var nowMs = Date.now();
    var stockNow = data.stock_now || {};

    var candidates = soldFastHistoryFromData(qtyHistory, data, nowMs);

    var merged = new Map();
    for (var i = 0; i < candidates.length; i++) {
      merged.set(candidates[i].watch_id + '\n' + candidates[i].product, candidates[i]);
    }
    for (var i = 0; i < (soldFastHistory || []).length; i++) {
      var prev = soldFastHistory[i];
      var key = prev.watch_id + '\n' + prev.product;
      if (stockNow[prev.watch_id] && sfhIsProductInStock(stockNow, prev.watch_id, prev.product)) continue;
      var existing = merged.get(key);
      if (existing) {
        if (prev.soldAtMs > existing.soldAtMs) merged.set(key, prev);
      } else {
        merged.set(key, prev);
      }
    }

    var items = Array.from(merged.values()).filter(function (item) {
      if (!stockNow[item.watch_id]) return true;
      return !sfhIsProductInStock(stockNow, item.watch_id, item.product);
    });
    items.sort(function (a, b) { return b.soldAtMs - a.soldAtMs; });
    soldFastHistoryCards = items.slice(0, 15);
  }

  function soldFastAgo(soldAtMs) {
    var diff = Date.now() - soldAtMs;
    var minutes = Math.floor(diff / 60000);
    if (minutes < 60) return minutes + 'm ago';
    var hours = Math.floor(diff / 3600000);
    if (hours < 24) return hours + 'h ago';
    return Math.floor(diff / 86400000) + 'd ago';
  }

  function soldFastHistoryHtml(cards) {
    return (cards || []).map(function (c) {
      var href = c.url || '/stock-watch/';
      var makerName = c.maker ? makerDisplayName(c.maker) : '';
      var title = cleanPenTitle(makerName ? stripMakerName(c.title, makerName) : c.title);
      var label = 'Sold fast' + (makerName ? ' \u00b7 ' + escapeHtml(makerName) : '');
      var dur = formatDuration(c.soldDurationMs);
      var ago = soldFastAgo(c.soldAtMs);
      return '<a class="sw-fast sw-fast--sold" href="' + escapeHtml(href) + '"' + (/^https?:/.test(href) ? ' rel="noopener"' : '') + '>' +
        '<span class="sw-fast-text"><span class="sw-fast-label">' + escapeHtml(label) + '</span><span class="sw-fast-name">' + escapeHtml(title) + '</span></span>' +
        '<span class="sw-fast-dur"><b>Sold out</b><span>' + escapeHtml(String(c.startQty)) + ' in ' + escapeHtml(dur) + '</span><span class="sw-fast-ago">' + escapeHtml(ago) + '</span></span>' +
        '</a>';
    }).join('');
  }

  // Recompute the (max 3) selling-fast pens across all shops with real counts.
  function computeSellingFast() {
    sellingFast = {};
    sellingFastOrder = [];
    sellingFastCards = [];
    if (!stockDataFresh() || !qtyHistory || !data || !data.stock_now) return;
    var nowMs = Date.now();
    var found = [];
    var stockNow = data.stock_now;
    Object.keys(stockNow).forEach(function (wid) {
      var snap = stockNow[wid] || {};
      if (snap.hide_qty === true) return;
      var hist = qtyHistory[wid];
      if (!hist) return;
      var seen = {};
      (Array.isArray(snap.items) ? snap.items : []).forEach(function (item) {
        if (!(typeof item.qty === 'number' && item.qty > 0)) return;
        var product = item.product || item.name;
        if (seen[product]) return;
        seen[product] = true;
        if (!hist[product]) return;
        var info = sellingFastInfo(hist[product], nowMs);
        if (info) {
          var watchRow = (data.watch || []).filter(function (w) { return w.id === wid; })[0] || null;
          var mk = item.maker || item.brand || '';
          if (!mk && watchRow && watchRow.maker_slug && !isRetailerRow(watchRow)) mk = watchRow.maker_slug;
          if (!mk && snap.maker_slug && !snap.retailer) mk = snap.maker_slug;
          var makerName = mk ? makerDisplayName(mk) : '';
          found.push({
            key: sellingFastKey(wid, product),
            score: info.score,
            currQty: info.currQty,
            startQty: info.startQty,
            maker: makerName,
            title: cleanPenTitle(makerName ? stripMakerName(product, makerName) : product),
            url: item.product_url || item.url || ''
          });
        }
      });
    });
    found.sort(function (a, b) { return b.score - a.score; });
    found.slice(0, 3).forEach(function (f, idx) {
      sellingFast[f.key] = idx;
      sellingFastOrder.push(f.key);
      sellingFastCards.push(f);
    });
  }

  function isSellingFast(watchId, product) {
    return Object.prototype.hasOwnProperty.call(sellingFast, sellingFastKey(watchId, product));
  }

  // ---- Stock Watch revamp: state, search, sort, grouping (page mode) ----
  var SORT_KEY = 'sw-sort';
  var BIG_SHOP = 40;      // shops with more models than this start with maker groups collapsed
  var SMALL_GROUP = 8;    // maker groups with this many models or fewer always start open
  var swState = { q: '', sort: 'default', stockFilter: 'all' };
  var swDeckCounts = { all: 0, makers: 0, retailers: 0, low: 0, preorder: 0, sold: 0 };
  var openState = {};     // data-key -> true/false: manual open/closed choices (recorded only while no search query)

  function norm(s) {
    s = String(s == null ? '' : s).toLowerCase();
    try { s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) {}
    return s;
  }
  function queryTokens() {
    var q = norm(swState.q).replace(/^\s+|\s+$/g, '');
    return q ? q.split(/\s+/) : [];
  }
  function matchesTokens(text, tokens) {
    if (!tokens.length) return true;
    var t = norm(text);
    for (var i = 0; i < tokens.length; i++) if (t.indexOf(tokens[i]) === -1) return false;
    return true;
  }
  // ---- Fuzzy search (stock-search.js, page mode only) ----
  var swFuzzy = { parsed: null, raw: null, soldChip: false, feed: null, stock: null, cache: typeof WeakMap === 'function' ? new WeakMap() : null };
  function fuzzyOn() {
    return !!(swFeed && swStock) && typeof StockSearch !== 'undefined' && !!StockSearch;
  }
  function fuzzyParsed() {
    if (swFuzzy.raw !== swState.q) { swFuzzy.raw = swState.q; swFuzzy.parsed = StockSearch.parseQuery(swState.q); }
    return swFuzzy.parsed;
  }
  // True while a search is active (text or a price phrase).
  // Fuse.js (the map's vendor/fuse.min.js) is loaded only when the search box is first used,
  // then the word list it searches is built from the pens on the page.
  var fuseState = { loading: false, loaded: false, vocabData: null };
  function ensureFuse() {
    if (!fuzzyOn() || fuseState.loading || fuseState.loaded) { if (fuseState.loaded) ensureVocab(); return; }
    fuseState.loading = true;
    function ready() {
      fuseState.loading = false;
      fuseState.loaded = true;
      ensureVocab();
      if (searchActive()) render();
      var input = document.getElementById('sw-q');
      if (input && document.activeElement === input && input.value) renderSwSuggestions();
    }
    if (typeof Fuse === 'function') { ready(); return; }
    var sc = document.createElement('script');
    sc.src = '/vendor/fuse.min.js?v=20261209b';
    sc.onload = ready;
    sc.onerror = function () { fuseState.loading = false; };
    document.head.appendChild(sc);
  }
  function ensureVocab() {
    if (!fuseState.loaded || !data || fuseState.vocabData === data || typeof Fuse !== 'function') return;
    var texts = [];
    var watchById = {};
    (data.watch || []).forEach(function (w) { watchById[w.id] = w; });
    Object.keys(data.stock_now || {}).forEach(function (id) {
      var w = watchById[id] || {};
      (data.stock_now[id].items || []).forEach(function (it) {
        var mk = it.maker || w.maker_slug || '';
        texts.push((it.product || it.name || '') + ' ' + (mk ? makerDisplayName(mk) + ' ' + mk.replace(/-/g, ' ') : '') + ' ' + (it.brand || '') + ' ' + (w.label || ''));
      });
    });
    (data.restocks || []).forEach(function (e) {
      var mk = makersOf(e) || '';
      texts.push((e.product_name || e.title || '') + ' ' + (mk ? makerDisplayName(mk) + ' ' + mk.replace(/-/g, ' ') : ''));
    });
    Object.keys(makersMap).forEach(function (slug) { texts.push(makersMap[slug] + ' ' + slug.replace(/-/g, ' ')); });
    StockSearch.setFuse(Fuse);
    StockSearch.buildVocabulary(texts);
    fuseState.vocabData = data;
    swFuzzy.cache = typeof WeakMap === 'function' ? new WeakMap() : null;
  }

  function searchActive() {
    if (fuzzyOn()) return !fuzzyParsed().empty;
    return queryTokens().length > 0;
  }
  function priceRangeOf(g) {
    var amt = g.price && typeof g.price.amount === 'number' && g.price.amount > 0 ? g.price.amount : null;
    var lo = typeof g.min === 'number' ? g.min : (typeof g.min_price === 'number' ? g.min_price : amt);
    var hi = typeof g.max === 'number' ? g.max : (typeof g.max_price === 'number' ? g.max_price : amt);
    if (typeof lo !== 'number' && typeof hi !== 'number') return null;
    if (typeof lo !== 'number') lo = hi;
    if (typeof hi !== 'number') hi = lo;
    return { min: lo, max: hi };
  }
  function searchDoc(g, text) {
    var c = swFuzzy.cache;
    var hit = c && c.get(g);
    if (hit && hit.text === text && hit.q === swState.q) return hit.doc;
    var doc = StockSearch.prep(text);
    doc.price = priceRangeOf(g);
    if (c) c.set(g, { text: text, q: swState.q, doc: doc });
    return doc;
  }
  // 2 = exact match, 1 = close (typo) match, 0 = no match.
  function searchLevel(g, text) {
    return StockSearch.matchDoc(searchDoc(g, text), fuzzyParsed());
  }
  // Keep exact matches; add close matches only when exact ones are none or few (StockSearch.FEW).
  // Returns { list, exact, close, fuzzy }.
  function pickSearchMatches(cands) {
    var exact = [], close = [];
    cands.forEach(function (c) { if (c.lvl === 2) exact.push(c.g); else if (c.lvl === 1) close.push(c.g); });
    var useClose = close.length > 0 && exact.length <= StockSearch.FEW;
    return { list: useClose ? exact.concat(close) : exact, exact: exact.length, close: close.length, fuzzy: useClose, exactItems: exact };
  }

  function titleCaseSlug(slug) {
    return String(slug || '').split('-').filter(Boolean).map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
  }
  function makerDisplayName(slug) {
    return (slug && makersMap[slug]) || titleCaseSlug(slug);
  }
  // Strip the repeated maker name, an optional "Pen", and a following ":", "-" or en dash (display only).
  // Falls back to the full title if the result is shorter than 3 characters. Same rules as tools/build-maker-pages.mjs.
  function stripPrefix(title, name) {
    var words = String(name || '').replace(/^\s+|\s+$/g, '').split(/\s+/).filter(Boolean);
    if (!words.length) return title;
    var pattern = words.map(function (w) { return w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('[\\s\\-]+');
    var re = new RegExp('^' + pattern + '(?:\\s+Pen\\b)?\\s*[:\\-\\u2013]?\\s*', 'i');
    if (!re.test(title)) return title;
    var out = title.replace(re, '').replace(/^\s+|\s+$/g, '');
    return out.length < 3 ? title : out;
  }

  // Display only: drop the maker's name from a pen title when the maker is already shown as the card headline.
  // Case-insensitive, whole-word match of the full maker name (words may be separated by spaces or hyphens).
  // Cleans leftover separators; keeps the original title if fewer than 2 letters/digits would remain.
  function stripMakerName(title, maker) {
    var orig = String(title || '');
    var name = String(maker || '').replace(/^\s+|\s+$/g, '');
    if (!name) return orig;
    var core = name.split(/\s+/).map(function (w) { return w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('[\\s\\-]+');
    var re = new RegExp('(^|[^\\p{L}\\p{N}])(?:by\\s+)?' + core + '(?=$|[^\\p{L}\\p{N}])', 'giu');
    if (!re.test(orig)) return orig;
    var s = orig.replace(re, function (m, pre) { return pre; });
    s = s.replace(/\s+/g, ' ');
    s = s.replace(/\s+([\-\u2013\u2014:|\/,])\s*[\-\u2013\u2014:|\/,]+\s*/g, ' $1 ');
    s = s.replace(/\s+[\-\u2013\u2014:|\/,]\s+(?=[x\u00d7]\s)/gi, ' ');
    s = s.replace(/^[\s\-\u2013\u2014:|\/,]+/, '').replace(/[\s\-\u2013\u2014:|\/,]+$/g, '');
    s = s.replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
    if (/^(?:x|\u00d7)\s+/i.test(s) && !/^(?:x|\u00d7)\s+/i.test(orig.replace(/^\s+/, ''))) s = s.replace(/^(?:x|\u00d7)\s+/i, '');
    if (s.replace(/[^\p{L}\p{N}]/gu, '').length < 2) return orig;
    return s;
  }

  // Compare numbers ascending (dir 1) or descending (dir -1); null (no price) always sorts last.
  function cmpNullLast(a, b, dir) {
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return dir * (a - b);
  }
  function cmpTitle(a, b) { return String(a.product).localeCompare(String(b.product)); }
  function sortModels(groups, mode) {
    var arr = groups.slice();
    if (mode === 'price-asc') arr.sort(function (a, b) { return cmpNullLast(a.min, b.min, 1) || cmpTitle(a, b); });
    else if (mode === 'price-desc') arr.sort(function (a, b) { return cmpNullLast(a.max, b.max, -1) || cmpTitle(a, b); });
    else if (mode === 'az') arr.sort(cmpTitle);
    return arr; // 'default' and 'count' keep the scraped order
  }
  function groupsStats(groups) {
    var min = null, max = null;
    groups.forEach(function (g) {
      if (g.min !== null && (min === null || g.min < min)) min = g.min;
      if (g.max !== null && (max === null || g.max > max)) max = g.max;
    });
    return { min: min, max: max, count: groups.length };
  }
  // Orders {name, groups, ...} entries (shops or maker buckets) by the sort mode. Entries with slug === null ("Other brands") stay last.
  function sortEntries(list, mode, nameOf) {
    var arr = list.slice();
    arr.forEach(function (e) { e.stats = groupsStats(e.groups); });
    arr.sort(function (a, b) {
      if (!a.slug !== !b.slug && (a.slug === null || b.slug === null)) return a.slug === null ? 1 : -1;
      if (mode === 'price-asc') return cmpNullLast(a.stats.min, b.stats.min, 1) || (b.stats.count - a.stats.count);
      if (mode === 'price-desc') return cmpNullLast(a.stats.max, b.stats.max, -1) || (b.stats.count - a.stats.count);
      if (mode === 'az') return String(nameOf(a)).localeCompare(String(nameOf(b)));
      if (mode === 'count') return (b.stats.count - a.stats.count) || String(nameOf(a)).localeCompare(String(nameOf(b)));
      return 0;
    });
    return arr;
  }
  function groupByMaker(groups) {
    var map = {}, list = [];
    groups.forEach(function (g) {
      var key = g.maker || '';
      if (!map[key]) {
        map[key] = { slug: key || null, name: key ? makerDisplayName(key) : 'Other brands', groups: [] };
        list.push(map[key]);
      }
      map[key].groups.push(g);
    });
    return list;
  }
  function modelRowHtml(g, stripName, hideQty, shop, watchId) {
    var shortTitle = cleanPenTitle(stripName ? stripPrefix(g.product, stripName) : g.product);
    var price = groupPriceText(g);
    var qtyHtml = '';
    if (typeof hideQty === 'boolean' && !hideQty && g.qtyMissing === false && typeof g.qty === 'number' && g.qty > 0) {
      var qtyText = String(g.qty) + ' left';
      if (g.qtyVariants > 1) {
        qtyText += ' \u00b7 ' + g.qtyVariants + ' options';
      }
      var cls = 'sw-qty' + (g.qty <= 2 ? ' sw-qty--low' : '');
      var titleAttr = '';
      if (g.qtyVariants > 1) {
        titleAttr = ' title="Summed across in-stock options"';
      }
      if (g.qtySource === 'cart' && g.qtyAt) {
        var cartDate = new Date(g.qtyAt);
        if (!isNaN(cartDate.getTime())) {
          var cartStr = cartDate.toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';
          titleAttr = ' title="Counted via cart, ' + escapeHtml(cartStr) + '"';
        }
      }
      qtyHtml = '<span class="' + cls + '"' + titleAttr + '>' + escapeHtml(qtyText) + '</span>';
    }
    var optsHtml = (g.count > 1 ? '<span class="sw-opts">' + g.count + ' options</span>' : '');
    if (g.modelListings > 1) optsHtml = '<span class="sw-opts">' + g.modelListings + ' listings</span>';
    var histHtml = '';
    if (typeof hideQty === 'boolean' && !hideQty && qtyHistory && watchId && qtyHistory[watchId] && qtyHistory[watchId][g.product]) {
      var line = qtyHistoryLine(qtyHistory[watchId][g.product]);
      if (line) histHtml = '<span class="sw-hist">' + escapeHtml(line) + '</span>';
    }
    return '<li class="restock-item"><a class="restock-link" href="' + escapeHtml(g.url) + '" rel="noopener" title="' + escapeHtml(g.product) + '" data-shop="' + escapeHtml(shop || '') + '" data-product="' + escapeHtml(g.product) + '"><span class="sw-t">' + escapeHtml(shortTitle) + '</span></a>' +
      (price ? '<span class="restock-price">' + escapeHtml(price) + '</span>' : '') +
      optsHtml + qtyHtml + histHtml + '</li>';
  }
  // Rows for a list of models. stripName strips the maker prefix. In "Other brands" (isOther) rows are ordered by brand and each brand run gets a sw-brand-label line.
  // Stock Watch "In stock now": model rows as shared pen cards (always in stock = green).
  var cardMode = false;
  function modelCardHtml(g, stripName, hideQty, shop, watchId) {
    var PC = (typeof PenCard !== 'undefined') ? PenCard : require('./pen-card.js');
    var price = groupPriceText(g);
    var meta = [];
    if (g.modelListings > 1) meta.push('<span class="sw-opts">' + g.modelListings + ' listings</span>');
    else if (g.count > 1) meta.push('<span class="sw-opts">' + g.count + ' options</span>');
    if (typeof hideQty === 'boolean' && !hideQty && g.qtyMissing === false && typeof g.qty === 'number' && g.qty > 0) {
      var qtyText = String(g.qty) + ' left';
      if (g.qtyVariants > 1) qtyText += ' \u00b7 ' + g.qtyVariants + ' options';
      var titleAttr = g.qtyVariants > 1 ? ' title="Summed across in-stock options"' : '';
      if (g.qtySource === 'cart' && g.qtyAt) {
        var cartDate = new Date(g.qtyAt);
        if (!isNaN(cartDate.getTime())) titleAttr = ' title="Counted via cart, ' + escapeHtml(cartDate.toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET') + '"';
      }
      meta.push('<span class="sw-qty' + (g.qty <= 2 ? ' sw-qty--low' : '') + '"' + titleAttr + '>' + escapeHtml(qtyText) + '</span>');
    }
    if (typeof hideQty === 'boolean' && !hideQty && qtyHistory && watchId && qtyHistory[watchId] && qtyHistory[watchId][g.product]) {
      var line = qtyHistoryLine(qtyHistory[watchId][g.product]);
      if (line) meta.push('<span class="sw-hist">' + escapeHtml(line) + '</span>');
    }
    if (cardMode && typeof hideQty === 'boolean' && !hideQty && watchId && isSellingFast(watchId, g.product)) {
      meta.push('<span class="sw-selling-fast">Selling fast</span>');
    }
    var makerHtml = '';
    var displayName = cleanPenTitle(g.product);
    var headlineMaker = '';
    if (stripName) {
      makerHtml = '<span class="pen-card-maker">' + escapeHtml(stripName) + '</span>';
      headlineMaker = stripName;
    } else if (g.brand) {
      makerHtml = '<span class="pen-card-maker">' + escapeHtml(g.brand) + '</span>';
    } else if (shop && (makersMap[shop] || (data && data.watch && data.watch.some(function (w) { return w.id === watchId && w.maker_slug === shop; })))) {
      makerHtml = '<a class="pen-card-maker" href="/makers/' + escapeHtml(shop.toLowerCase()) + '/">' + escapeHtml(makerDisplayName(shop)) + '</a>';
      headlineMaker = makerDisplayName(shop);
    }
    if (headlineMaker) {
      displayName = cleanPenTitle(stripMakerName(g.product, headlineMaker));
    }
    return PC.html({
      state: 'in',
      cls: 'restock-item',
      name: displayName,
      url: g.url,
      nameClass: 'restock-link',
      nameAttrs: ' title="' + escapeHtml(g.product) + '" data-shop="' + escapeHtml(shop || '') + '" data-product="' + escapeHtml(g.product) + '"',
      metaHtml: meta.join(' \u00b7 '),
      pillHtml: '<span class="sw-tag sw-tag-back">In stock</span>',
      priceHtml: price ? escapeHtml(price) : '',
      makerHtml: makerHtml
    });
  }

  function modelRowsHtml(groups, stripName, isOther, hideQty, shop, watchId) {
    var list = groups;
    var anyBrand = !!isOther && groups.some(function (g) { return g.brand; });
    if (anyBrand) {
      list = groups.slice().sort(function (a, b) {
        return (a.brand ? 0 : 1) - (b.brand ? 0 : 1) || String(a.brand).localeCompare(String(b.brand));
      });
    }
    var html = '', last = null;
    list.forEach(function (g) {
      if (anyBrand && g.brand !== last) {
        last = g.brand;
        html += '<li class="sw-brand-label">' + escapeHtml(g.brand || 'Other') + '</li>';
      }
      html += cardMode ? modelCardHtml(g, stripName, hideQty, shop, watchId) : modelRowHtml(g, stripName, hideQty, shop, watchId);
    });
    return html;
  }

  function readFavorites() {
    try {
      var raw = localStorage.getItem(FAV_KEY);
      if (!raw) return [];
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.map(function (s) { return String(s).toLowerCase(); });
    } catch (e) {
      return [];
    }
  }

  function makersOf(x) { return (x && (x.maker_slug || x.maker)) || null; }
  function isRetailerRow(x) { return !!(x && (x.retailer || !x.maker_slug)); }

  function byFav(arr) {
    var favs = readFavorites();
    if (!favOnly || !favs.length) return arr;
    var set = {};
    favs.forEach(function (s) { set[s] = true; });
    return arr.filter(function (g) {
      var mk = makersOf(g);
      return mk && set[mk.toLowerCase()];
    });
  }

  // Retained helpers
  var MODEL_GROUP_MAKERS = { 'tactile-turn': true, 'big-idea-design': true };
  var MODEL_STRIP_WORDS = { tactile: 1, turn: 1, big: 1, idea: 1, design: 1, bigidea: 1, bigidesign: 1, pen: 1, pens: 1, size: 1, w: 1, with: 1, the: 1, mini: 1, short: 1, standard: 1, titanium: 1, black: 1, dlc: 1, stonewashed: 1, stonewash: 1, machined: 1, raw: 1, brass: 1, copper: 1, bronze: 1, zirconium: 1, stainless: 1, steel: 1, aluminum: 1, aluminium: 1, blue: 1, red: 1, yellow: 1, green: 1, orange: 1, grey: 1, gray: 1, purple: 1, white: 1, silver: 1, gold: 1, polished: 1, cerakote: 1, cerakoted: 1, anodized: 1, splatter: 1, accent: 1, accents: 1, tone: 1, schmidt: 1, easyflow: 1, g2: 1, '9000': 1, parker: 1, d1: 1, refill: 1, top: 1, back: 1, piece: 1, body: 1, custom: 1, handle: 1, consignment: 1 };

  // Model key for retailer listings: drops brand, size, finish, colour and material words; keeps mechanism and edition/collab words.
  function retailerModelKey(title, maker) {
    var raw = String(title || '').toLowerCase();
    var keepClip = raw.indexOf('clip action') !== -1 || raw.indexOf('clip-action') !== -1;
    var s = raw.replace(/\b\d+-[a-z0-9-]+\b/g, ' ').replace(/\btt-[a-z0-9-]+\b/g, ' ');
    s = s.replace(/\b\d+(?:\.\d+)?\s*(?:"|”|″|inch(?:es)?\b)/g, ' ');
    s = s.replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ');
    var words = s.split(/\s+/).filter(function (w) {
      if (!w) return false;
      if (/^20\d\d$/.test(w)) return false;
      if (/^\d+-[a-z0-9-]+$/.test(w) || /^tt-[a-z0-9-]+$/.test(w)) return false;
      if (w === 'clip' && !keepClip) return false;
      if (maker === 'big-idea-design' && w === 'mini') return true;
      return !MODEL_STRIP_WORDS[w];
    });
    return words.join(' ');
  }

  function retailerDisplayTitle(title) {
    var s = String(title || '');
    for (var i = 0; i < 3; i++) {
      var before = s;
      s = s.replace(/^\s*\*?\s*(tactile turn|big idea design|big i design|big design)\s*/i, '');
      s = s.replace(/^\s*\*?\s*consignment\*?\s*/i, '');
      s = s.replace(/^[\s\-\u2013\/:,]+/, '');
      if (s === before) break;
    }
    s = s.replace(/[\s\-\u2013\/:,]+$/, '');
    return s;
  }

  // groups: array from groupByProduct. Only for retailer watches, merges groups whose maker is tactile-turn or big-idea-design
  // and that share the same model key, within this one retailer. Other groups are returned unchanged, in order.
  function groupRetailerModels(groups, isRetailer) {
    if (!isRetailer) return groups;
    var out = [];
    var index = {};
    groups.forEach(function (g) {
      var mk = g.maker || '';
      var key = MODEL_GROUP_MAKERS[mk] ? retailerModelKey(g.product, mk) : '';
      if (!key) { out.push(g); return; }
      var id = mk + '|' + key;
      if (!Object.prototype.hasOwnProperty.call(index, id)) {
        var copy = {};
        for (var k in g) if (Object.prototype.hasOwnProperty.call(g, k)) copy[k] = g[k];
        copy.modelListings = 1;
        copy.modelKeyText = key;
        copy.displayTitle = retailerDisplayTitle(g.product);
        index[id] = out.length;
        out.push(copy);
      } else {
        var t = out[index[id]];
        t.modelListings++;
        var display = retailerDisplayTitle(g.product);
        if (display && (!t.displayTitle || display.length < t.displayTitle.length)) t.displayTitle = display;
        t.count += g.count;
        if (g.min !== null && (t.min === null || g.min < t.min)) t.min = g.min;
        if (g.max !== null && (t.max === null || g.max > t.max)) t.max = g.max;
        if (typeof g.qty === 'number') { t.qty += g.qty; }
        if (g.qtyMissing) t.qtyMissing = true;
      }
    });
    out.forEach(function (g) {
      if (g.modelListings > 1) {
        g.product = g.displayTitle || g.product;
      }
      delete g.displayTitle;
    });
    return out;
  }

  function groupByProduct(items) {
    var groups = [];
    var seen = {};
    items.forEach(function (item) {
      var key = item.product || item.name;
      if (!seen[key]) {
        seen[key] = {
          product: key,
          url: item.product_url || item.url,
          count: 0,
          min: null,
          max: null,
          currency: null,
          maker: item.maker || null,
          brand: item.brand || '',
          qty: 0,
          qtyMissing: false,
          qtyVariants: 0,
          qtySource: null,
          qtyAt: null,
          preorder: false
        };
        groups.push(seen[key]);
      }
      var g = seen[key];
      if (itemPreorder(item)) g.preorder = true;
      g.count++;
      var amt = item.price && item.price.amount;
      if (typeof amt === 'number' && amt > 0) {
        if (g.min === null || amt < g.min) g.min = amt;
        if (g.max === null || amt > g.max) g.max = amt;
      }
      if (!g.currency && item.price && item.price.currency) g.currency = item.price.currency;
      if (typeof item.qty === 'number' && item.qty > 0) {
        g.qty += item.qty;
        g.qtyVariants += (typeof item.qty_variants === 'number' ? item.qty_variants : 1);
      } else {
        g.qtyMissing = true;
      }
      if (item.qty_source === 'cart' && !g.qtySource) {
        g.qtySource = 'cart';
        g.qtyAt = item.qty_at;
      }
    });
    return groups;
  }

  // Round 1 — latest timestamp index
  var itemTsMap = {}; // watchId + "\n" + productUrl -> epoch ms

  function parseTs(s){ var t = s ? Date.parse(s) : NaN; return isNaN(t) ? null : t; }

  function buildItemTsMap(evts){
    itemTsMap = {};
    if (!Array.isArray(evts)) return;
    for (var i=0;i<evts.length;i++){
      var e = evts[i];
      if (!e || (e.type !== 'new' && e.type !== 'restock')) continue;
      var key = (e.watch_id || '') + '\n' + (e.product_url || '');
      if (!key) continue;
      var c = parseTs(e.in_stock_since);
      if (c === null) c = parseTs(e.listed_at);
      if (c === null) c = parseTs(e.detected_at);
      if (c === null) continue;
      var prev = itemTsMap[key];
      itemTsMap[key] = (prev == null || c > prev) ? c : prev;
    }
  }

  function itemTimestamp(item, w){
    var key = w.id + '\n' + (item.product_url || item.url || '');
    return itemTsMap.hasOwnProperty(key) ? itemTsMap[key] : null;
  }

  function groupPriceText(g) {
    if (g.min === null || g.max === null) return '';
    if (g.min === g.max) return priceText({ amount: g.min, currency: g.currency });
    return priceText({ amount: g.min, currency: g.currency }) + '–' + priceText({ amount: g.max, currency: g.currency });
  }

  function groupLine(g, stripName) {
    return modelRowHtml(g, stripName);
  }

  // Builds the "In stock now" shop list for /stock-watch/. Returns { html, models, shops }.
  function buildStockHtml(watchList, stockNow, hasFavs) {
    cardMode = true;
    var tokens = queryTokens();
    var searching = tokens.length > 0;
    var favSet = null;
    if (favOnly && hasFavs) {
      favSet = {};
      readFavorites().forEach(function (s) { favSet[s] = true; });
    }
    var rows = [];
    watchList.forEach(function (w) {
      var snap = stockNow[w.id] || {};
      var items = Array.isArray(snap.items) ? snap.items : [];
      var isRetailer = !!(w.retailer || !w.maker_slug);
      var totalItems = items.length;
      if (favSet && isRetailer) {
        items = items.filter(function (item) { return item.maker && favSet[item.maker.toLowerCase()]; });
      }
      var shownItems = items.length;
      var allGroups = groupByProduct(items);
      allGroups = groupRetailerModels(allGroups, isRetailer);
      var productTs = {};
      items.forEach(function(it){
        var t = itemTimestamp(it, w);
        if (t === null) return;
        var k = it.product_url || it.url;
        if (k === '') return;
        if (!productTs.hasOwnProperty(k) || t > productTs[k]) productTs[k] = t;
      });
      allGroups.forEach(function(g, i){
        g._ts = productTs.hasOwnProperty(g.url) ? productTs[g.url] : null;
        g._src = isRetailer ? 'retail' : 'own';
        g._seq = i;
      });
      var groups = allGroups;
      if (searching) {
        groups = allGroups.filter(function (g) {
          var mk = g.maker || w.maker_slug || '';
          var text = g.product + ' ' + (mk ? makerDisplayName(mk) + ' ' + mk : '') + ' ' + (g.brand || '') + ' ' + w.label;
          return fuzzyOn() ? searchLevel(g, text) > 0 : matchesTokens(text, tokens);
        });
        if (!groups.length) return;
      }
      rows.push({ w: w, slug: w.id, snap: snap, isRetailer: isRetailer, groups: groups, allGroups: allGroups, totalItems: totalItems, shownItems: shownItems });
    });

    var fastActive = fastOnly && sellingFastOrder.length > 0;
    if (fastActive) {
      var fastRows = [];
      rows.forEach(function (r) {
        var hideQtyR = r.w.hide_qty === true || r.snap.hide_qty === true;
        if (hideQtyR) return;
        var keep = r.groups.filter(function (g) { return isSellingFast(r.w.id, g.product); });
        if (!keep.length) return;
        keep = keep.slice().sort(function (a, b) { return sellingFast[sellingFastKey(r.w.id, a.product)] - sellingFast[sellingFastKey(r.w.id, b.product)]; });
        var best = sellingFast[sellingFastKey(r.w.id, keep[0].product)];
        fastRows.push({ w: r.w, slug: r.slug, snap: r.snap, isRetailer: r.isRetailer, groups: keep, allGroups: keep, totalItems: r.totalItems, shownItems: r.shownItems, best: best });
      });
      fastRows.sort(function (a, b) { return a.best - b.best; });
      rows = fastRows;
    }

    if (!fastActive && swState.sort !== 'default') {
      rows = sortEntries(rows, swState.sort, function (r) { return r.w.label; });
    }

    var models = 0;
    var html = '<ul class="restock-shops">';
    rows.forEach(function (r) {
      var w = r.w, N = r.groups.length;
      models += N;
      var preorder = isPreorder(w, r.snap);
      var key = w.id;
      var isOpen = searching || fastActive ? true : (openState[key] === true);
      html += '<li class="restock-shop" id="' + escapeHtml(w.id) + '">';
      html += '<details class="restock-line-details" data-key="' + escapeHtml(key) + '"' + (isOpen ? ' open' : '') + '>';
      html += '<summary class="restock-line-link">';
      html += '<span class="restock-line-name">' + escapeHtml(w.label) + (r.isRetailer ? ' <span class="sw-retailer">Retailer</span>' : '') + '</span>';
      var metaText;
      if (preorder) {
        metaText = ' \u00b7 ' + N + (searching ? ' of ' + r.allGroups.length : '') + ' on preorder';
      } else if (searching) {
        metaText = ' \u00b7 ' + N + ' of ' + r.allGroups.length + ' in stock';
      } else if (favOnly && hasFavs && r.isRetailer) {
        metaText = ' \u00b7 ' + r.shownItems + ' of ' + r.totalItems + ' in stock';
      } else {
        metaText = ' \u00b7 ' + N + ' in stock';
      }
      html += '<span class="restock-line-meta">' + metaText + '</span>';
      html += '<span class="restock-line-chevron" aria-hidden="true"></span>';
      html += '</summary>';

      if (N > 0) {
        var buckets = r.isRetailer ? groupByMaker(r.groups) : [];
        var hideQty = r.w.hide_qty === true || r.snap.hide_qty === true;
        if (r.isRetailer && buckets.length > 1) {
          // Totals per maker before searching decide the default open state.
          var totals = {};
          groupByMaker(r.allGroups).forEach(function (b) { totals[b.slug || 'other'] = b.groups.length; });
          sortEntries(buckets, swState.sort === 'default' ? 'count' : swState.sort, function (b) { return b.name; }).forEach(function (b) {
            var bk = b.slug || 'other';
            var gkey = w.id + '/' + bk;
            var total = totals[bk] || b.groups.length;
            var defOpen = r.allGroups.length <= BIG_SHOP || total <= SMALL_GROUP;
            var gOpen = searching || fastActive ? true : (openState[gkey] === undefined ? defOpen : openState[gkey]);
            var nText = searching ? b.groups.length + ' of ' + total : String(b.groups.length);
            html += '<details class="sw-maker-group" data-key="' + escapeHtml(gkey) + '" data-maker="' + escapeHtml(bk) + '"' + (gOpen ? ' open' : '') + '>';
            html += '<summary><span class="sw-mg-name">' + escapeHtml(b.name) + '</span><span class="sw-mg-n">' + nText + '</span></summary>';
            html += '<ul class="restock-items pen-cards">' + modelRowsHtml(sortModels(b.groups, swState.sort), b.slug ? b.name : '', !b.slug, hideQty, (w.retailer || !w.maker_slug) ? w.id : w.maker_slug, w.id) + '</ul>';
            html += '</details>';
          });
        } else if (buckets.length === 1) {
          html += '<ul class="restock-items pen-cards">' + modelRowsHtml(sortModels(buckets[0].groups, swState.sort), buckets[0].slug ? buckets[0].name : '', !buckets[0].slug, hideQty, (w.retailer || !w.maker_slug) ? w.id : w.maker_slug, w.id) + '</ul>';
        } else {
          html += '<ul class="restock-items pen-cards">' + modelRowsHtml(sortModels(r.groups, swState.sort), '', false, hideQty, (w.retailer || !w.maker_slug) ? w.id : w.maker_slug, w.id) + '</ul>';
        }
      } else {
        html += '<p class="restocks-empty">' + (preorder ? 'Nothing on preorder right now.' : 'Nothing in stock right now.') + '</p>';
      }

      if (r.isRetailer) {
        if (!w.private) html += '<p class="dr-see-all"><a href="/retailers/' + escapeHtml(w.id) + '/">All about ' + escapeHtml(w.label) + ' \u2192</a></p>';
      } else {
        html += '<p class="dr-see-all"><a href="/makers/' + escapeHtml(w.maker_slug) + '/">All about ' + escapeHtml(makersMap[w.maker_slug] || w.maker_slug) + ' \u2192</a></p>';
      }
      html += '</details>';
      html += '</li>';
    });
    html += '</ul>';
    return { html: html, models: models, shops: rows.length };
  }

  function preorderActive(watchList, stockNow) {
    for (var i = 0; i < watchList.length; i++) {
      if (isPreorder(watchList[i], stockNow[watchList[i].id])) return true;
    }
    return false;
  }

  // Round 3 — builder for maker-stacked decks on the In stock tab
  function buildMakerDecksHtml(watchList, stockNow, hasFavs) {
    cardMode = true;
    var tokens = queryTokens();
    var searching = tokens.length > 0;
    var favSet = null;
    if (favOnly && hasFavs) {
      favSet = {};
      readFavorites().forEach(function (s) { favSet[s] = true; });
    }

    var stockCands = [];
    var makers = {}; // slug -> { slug, name, groups: [], watch: null }
    var models = 0;
    var decks = 0;
    swDeckCounts = { all: 0, makers: 0, retailers: 0, low: 0, preorder: 0, sold: 0 };

    watchList.forEach(function (w) {
      var snap = stockNow[w.id] || {};
      var items = Array.isArray(snap.items) ? snap.items : [];
      var isRetailer = !!(w.retailer || !w.maker_slug);

      if (favSet && isRetailer) {
        items = items.filter(function (item) { return item.maker && favSet[item.maker.toLowerCase()]; });
      }

      var allGroups = groupRetailerModels(groupByProduct(items), isRetailer);
      var productTs = {};
      items.forEach(function (it) {
        var t = itemTimestamp(it, w);
        if (t === null) return;
        var k = it.product_url || it.url;
        if (k === '') return;
        if (!productTs.hasOwnProperty(k) || t > productTs[k]) productTs[k] = t;
      });
      allGroups.forEach(function (g, i) {
        g._ts = productTs.hasOwnProperty(g.url) ? productTs[g.url] : null;
        g._src = isRetailer ? 'retail' : 'own';
        g._seq = i;
        g._watch = w;
      });

      if (searching) {
        if (fuzzyOn()) {
          allGroups.forEach(function (g) {
            var mk = g.maker || w.maker_slug || '';
            var lvl = searchLevel(g, g.product + ' ' + (mk ? makerDisplayName(mk) + ' ' + mk : '') + ' ' + (g.brand || '') + ' ' + w.label);
            if (lvl) stockCands.push({ g: g, lvl: lvl, w: w, isRetailer: isRetailer });
          });
          return;
        }
        allGroups = allGroups.filter(function (g) {
          var mk = g.maker || w.maker_slug || '';
          return matchesTokens(g.product + ' ' + (mk ? makerDisplayName(mk) + ' ' + mk : '') + ' ' + (g.brand || '') + ' ' + w.label, tokens);
        });
        if (!allGroups.length) return;
      }

      allGroups.forEach(function (g) {
        var slug = g.maker || w.maker_slug || g.brand || 'other';
        if (!makers[slug]) {
          makers[slug] = { slug: slug, name: '', groups: [], watch: null };
        }
        makers[slug].groups.push(g);
        if (!isRetailer && w.maker_slug === slug) {
          makers[slug].watch = w;
        }
      });
    });

    if (searching && fuzzyOn()) {
      var picked = pickSearchMatches(stockCands);
      swFuzzy.stock = picked;
      var keep = picked.list;
      stockCands.forEach(function (c) {
        if (keep.indexOf(c.g) === -1) return;
        var g = c.g, w = c.w;
        var slug = g.maker || w.maker_slug || g.brand || 'other';
        if (!makers[slug]) makers[slug] = { slug: slug, name: '', groups: [], watch: null };
        makers[slug].groups.push(g);
        if (!c.isRetailer && w.maker_slug === slug) makers[slug].watch = w;
      });
    }

    // Selling fast filter (same as buildStockHtml)
    if (fastOnly && sellingFastOrder.length > 0) {
      Object.keys(makers).forEach(function (slug) {
        var m = makers[slug];
        m.groups = m.groups.filter(function (g) {
          var w = g._watch;
          if (!w) return false;
          if (w.hide_qty === true) return false;
          var snap = stockNow[w.id] || {};
          if (snap.hide_qty === true) return false;
          return isSellingFast(w.id, g.product);
        });
      });
      Object.keys(makers).forEach(function (slug) {
        if (!makers[slug].groups.length) delete makers[slug];
      });
    }

    // Resolve maker names
    Object.keys(makers).forEach(function (slug) {
      var m = makers[slug];
      var w = m.watch;
      if (w) {
        m.name = w.label || makersMap[slug] || makerDisplayName(slug) || 'Other';
      } else {
        m.name = makersMap[slug] || makerDisplayName(slug) || 'Other';
      }
    });

    // Sort makers A-Z (case-insensitive)
    var makerList = Object.keys(makers).map(function (slug) { return makers[slug]; });
    makerList.sort(function (a, b) {
      return String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase());
    });

    // Filter + sort items within each maker, then sort decks
    var prepared = [];
    makerList.forEach(function (m) {
      var groups = m.groups.slice();

      // own listings first, then retailer listings (pre-sort tie-break)
      groups.sort(function (a, b) {
        if (a._src === b._src) return 0;
        return a._src === 'own' ? -1 : 1;
      });

      // Chip counts: computed before stockFilter, after search and favorites
      swDeckCounts.all += groups.length;
      groups.forEach(function (g) {
        if (g._src === 'own') swDeckCounts.makers++;
        else if (g._src === 'retail') swDeckCounts.retailers++;
        if (typeof g.qty === 'number' && g.qtyMissing !== true && g.qty <= 2) swDeckCounts.low++;
        var w = g._watch;
        if (groupIsPreorder(g, w, w ? stockNow[w.id] : null)) swDeckCounts.preorder++;
      });

      // Apply stock filter
      var filtered = groups.filter(function (g) {
        switch (swState.stockFilter) {
          case 'all': return true;
          case 'makers': return g._src === 'own';
          case 'retailers': return g._src === 'retail';
          case 'low': return typeof g.qty === 'number' && g.qtyMissing !== true && g.qty <= 2;
          case 'preorder': {
            var w = g._watch;
            return groupIsPreorder(g, w, w ? stockNow[w.id] : null);
          }
          default: return true;
        }
      });

      if (!filtered.length) return;

      // Sort items inside deck
      var mode = swState.sort;
      if (mode === 'default') {
        filtered.sort(function (a, b) {
          var ts = (b._ts || 0) - (a._ts || 0);
          if (ts !== 0) return ts;
          if (a._src === b._src) return 0;
          return a._src === 'own' ? -1 : 1;
        });
      } else if (mode === 'price-asc') {
        filtered.sort(function (a, b) { return cmpNullLast(a.min, b.min, 1) || cmpTitle(a, b); });
      } else if (mode === 'price-desc') {
        filtered.sort(function (a, b) { return cmpNullLast(a.max, b.max, -1) || cmpTitle(a, b); });
      } else if (mode === 'az') {
        filtered.sort(cmpTitle);
      } else if (mode === 'count') {
        filtered.sort(function (a, b) {
          var aNum = typeof a.qty === 'number';
          var bNum = typeof b.qty === 'number';
          if (aNum && !bNum) return -1;
          if (!aNum && bNum) return 1;
          if (aNum && bNum && b.qty !== a.qty) return b.qty - a.qty;
          return cmpTitle(a, b);
        });
      }

      prepared.push({ m: m, groups: filtered });
    });

    // Sort decks
    prepared.sort(function (a, b) {
      var mode = swState.sort;
      if (mode === 'price-asc') {
        return cmpNullLast(a.groups[0].min, b.groups[0].min, 1) || String(a.m.name).localeCompare(String(b.m.name));
      }
      if (mode === 'price-desc') {
        return cmpNullLast(a.groups[0].max, b.groups[0].max, -1) || String(a.m.name).localeCompare(String(b.m.name));
      }
      if (mode === 'count') {
        return (b.groups.length - a.groups.length) || String(a.m.name).localeCompare(String(b.m.name));
      }
      return String(a.m.name).toLowerCase().localeCompare(String(b.m.name).toLowerCase());
    });

    var html = '<ul class="sw-list pen-cards">';

    prepared.forEach(function (entry) {
      var m = entry.m;
      var filtered = entry.groups;
      var lead = filtered[0];
      var moreItems = filtered.length - 1;
      var retailMore = 0;
      filtered.forEach(function (g) { if (g._src === 'retail') retailMore++; });

      var leadWatch = lead._watch;
      var leadSnap = leadWatch ? stockNow[leadWatch.id] : null;
      var preorder = groupIsPreorder(lead, leadWatch, leadSnap);
      var hideQty = leadWatch && (leadWatch.hide_qty === true || (leadSnap && leadSnap.hide_qty === true));
      var leadAtHtml = '';
      if (lead._src === 'retail' && leadWatch) {
        var leadIsPrivate = /^private-/.test(leadWatch.id);
        var leadAtUrl = leadIsPrivate ? (leadWatch.url || '') : ('/retailers/' + escapeHtml(leadWatch.id) + '/');
        var leadAtRel = leadIsPrivate ? ' rel="noopener"' : '';
        if (leadAtUrl) leadAtHtml = '<a class="sw-at" href="' + escapeHtml(leadAtUrl) + '"' + leadAtRel + '>@ ' + escapeHtml(leadWatch.label) + '</a>';
      }

      // Maker link / headline id
      var makerHtml = '';
      var headlineId = '';
      if (m.watch) {
        makerHtml = '<a class="pen-card-maker" href="/makers/' + escapeHtml(m.watch.id) + '/">' + escapeHtml(m.name) + '</a>';
        headlineId = ' id="' + escapeHtml(m.watch.id) + '"';
      } else if (makersMap[m.slug]) {
        makerHtml = '<a class="pen-card-maker" href="/makers/' + escapeHtml(m.slug) + '/">' + escapeHtml(m.name) + '</a>';
      } else {
        makerHtml = '<span class="pen-card-maker">' + escapeHtml(m.name) + '</span>';
      }

      // Lead card
      var leadPrice = groupPriceText(lead);
      var leadQtyHtml = '';
      if (!hideQty && lead.qtyMissing === false && typeof lead.qty === 'number' && lead.qty > 0) {
        var qtyText = String(lead.qty) + ' left';
        var cls = 'sw-qty' + (lead.qty <= 2 ? ' sw-qty--low' : '');
        leadQtyHtml = '<span class="' + cls + '">' + escapeHtml(qtyText) + '</span>';
      }
      var leadName = cleanPenTitle(stripMakerName(lead.product, m.name));
      var leadUrl = lead.url || '';
      var leadAttrs = ' title="' + escapeHtml(lead.product) + '" data-product="' + escapeHtml(lead.product) + '"';
      if (leadWatch && !/^private-/.test(leadWatch.id)) {
        leadAttrs += ' data-watch-id="' + escapeHtml(leadWatch.id) + '"';
        leadAttrs += ' data-shop="' + escapeHtml((leadWatch.retailer || !leadWatch.maker_slug) ? leadWatch.id : leadWatch.maker_slug) + '"';
      }

      var mfMulti = filtered.length > 1;
      var mfDirect = filtered.length - retailMore;
      var mfSub = mfSubtitle(m.slug, mfDirect, retailMore, mfMulti);
      var mfBar = '';
      if (mfMulti) {
        var mfRange = mfPriceRange(filtered);
        var mfLow = null;
        filtered.forEach(function (g) {
          if (!mfQtyKnown(g) || g.qty > 5) return;
          if (!mfLow || g.qty < mfLow.qty) mfLow = g;
        });
        var feat = mfLow || lead;
        var featLow = !!mfLow;
        var fw = feat._watch;
        var featName = cleanPenTitle(stripMakerName(feat.product, m.name));
        var featPrice = groupPriceText(feat);
        var featQty = mfQtyKnown(feat) ? String(feat.qty) + ' left' : '';
        var featAttrs = ' title="' + escapeHtml(feat.product) + '" data-product="' + escapeHtml(feat.product) + '"';
        if (fw && !/^private-/.test(fw.id)) {
          featAttrs += ' data-watch-id="' + escapeHtml(fw.id) + '"';
          featAttrs += ' data-shop="' + escapeHtml((fw.retailer || !fw.maker_slug) ? fw.id : fw.maker_slug) + '"';
        }
        html += '<li class="pen-card pen-card--in pen-card--headline sw-mf"' + headlineId + ' data-maker-slug="' + escapeHtml(m.slug) + '" data-maker="' + escapeHtml(m.name) + '" data-key="maker-' + escapeHtml(m.slug) + '">';
        html += '<div class="sw-mf-body">';
        html += '<div class="sw-mf-top"><span class="mk-makerwrap">' + makerHtml + '</span>';
        html += '<span class="sw-mf-side">' + (preorder ? '<span class="sw-mf-pill">' + filtered.length + ' on preorder</span>' : '') + (mfRange ? '<span class="sw-mf-range">' + escapeHtml(mfRange) + '</span>' : '') + '</span></div>';
        if (mfSub) html += '<div class="sw-mf-sub">' + escapeHtml(mfSub) + '</div>';
        html += '<a class="sw-mf-feat restock-link" href="' + escapeHtml(feat.url || '') + '"' + featAttrs + '>';
        html += '<span class="sw-mf-feat-label' + (featLow ? ' sw-mf-feat-label--low' : '') + '">' + (featLow ? 'Low stock:' : (preorder ? 'Featured:' : 'Newest:')) + '</span>';
        html += '<span class="sw-mf-feat-name">' + escapeHtml(featName) + '</span>';
        html += '<span class="sw-mf-feat-side">' + (featPrice ? '<span class="sw-mf-feat-price">' + escapeHtml(featPrice) + '</span>' : '') + (featQty ? '<span class="sw-qty' + (feat.qty <= 2 ? ' sw-qty--low' : '') + '">' + (featPrice ? ' \u00b7 ' : '') + escapeHtml(featQty) + '</span>' : '') + '</span>';
        html += '</a>';
        html += '</div>';
      } else {
      html += '<li class="pen-card pen-card--in pen-card--headline"' + headlineId + ' data-maker-slug="' + escapeHtml(m.slug) + '" data-maker="' + escapeHtml(m.name) + '" data-key="maker-' + escapeHtml(m.slug) + '">';
      html += '<div class="pen-card-main">';
      html += '<div class="pen-card-head">';
      html += '<span class="mk-makerwrap">' + makerHtml + '</span>';
      html += '<span class="pen-card-head-side">' + (preorder ? '<span class="sw-tag sw-tag-back">Preorder</span>' : '') + '<span class="pen-card-price">' + escapeHtml(leadPrice) + '</span></span>';
      html += '</div>';
      if (mfSub) html += '<div class="sw-mf-sub sw-mf-sub--single">' + escapeHtml(mfSub) + '</div>';
      html += '<a class="pen-card-name restock-link" href="' + escapeHtml(leadUrl) + '"' + leadAttrs + '>' + escapeHtml(leadName) + '</a>';
      var leadMetaParts = [];
      if (leadAtHtml) leadMetaParts.push(leadAtHtml);
      if (leadQtyHtml) leadMetaParts.push(leadQtyHtml);
      html += '<div class="pen-card-meta">' + leadMetaParts.join(' \u00b7 ') + '</div>';
      html += '</div>';
      html += '</li>';
      }


      if (moreItems > 0) {
        var isOpen = searching || openState['maker-' + m.slug] === true;
        var deckClass = moreItems === 1 ? 'sw-deck-1' : 'sw-deck-2';
        var labelText = '+ ' + moreItems + ' more ' + (preorder ? 'on preorder' : 'in stock');
        if (retailMore > 0) {
          labelText += ' · ' + retailMore + ' at retailers';
        }
        var hideHtml = '<span class="sw-deck-hide">Hide ' + moreItems + ' more</span>';

        mfBar = '<div class="sw-mf-bar">';
        mfBar += '<button type="button" class="pen-photo-btn sw-mf-photos" data-mf-photos="1" aria-label="Show photos of ' + escapeHtml(m.name) + ' pens" hidden>' + MF_PHOTO_SVG + '<span class="sw-mf-photos-label">Photos</span></button>';
        mfBar += '<button type="button" class="sw-mf-toggle" aria-expanded="' + (isOpen ? 'true' : 'false') + '"><span class="sw-mf-show">Show all ' + filtered.length + ' \u25be</span><span class="sw-mf-hide">Hide list \u25b4</span></button>';
        mfBar += '</div>';
        html += mfBar;
        html += '<details class="sw-mf-details" data-key="maker-' + escapeHtml(m.slug) + '"' + (isOpen ? ' open' : '') + '>';
        html += '<summary class="sw-mf-summary" tabindex="-1" aria-hidden="true"></summary>';
        html += mfFilterBarHtml(m.slug, filtered);
        html += '<ul class="sw-list pen-cards sw-mf-rows">';

        filtered.forEach(function (g) {
          var gw = g._watch;
          var isPrivate = gw && /^private-/.test(gw.id);
          var atHtml = '';
          if (g._src === 'retail' && gw) {
            var atUrl = isPrivate ? (gw.url || '') : ('/retailers/' + escapeHtml(gw.id) + '/');
            var atRel = isPrivate ? ' rel="noopener"' : '';
            if (atUrl) atHtml = '<a class="sw-at" href="' + escapeHtml(atUrl) + '"' + atRel + '>@ ' + escapeHtml(gw.label) + '</a>';
          }

          var gHideQty = gw && (gw.hide_qty === true || (stockNow[gw.id] && stockNow[gw.id].hide_qty === true));
          var qtyHtml = '';
          if (!gHideQty && g.qtyMissing === false && typeof g.qty === 'number' && g.qty > 0) {
            var qText = String(g.qty) + ' left';
            if (g.qtyVariants > 1) qText += ' \u00b7 ' + g.qtyVariants + ' options';
            var qCls = 'sw-qty' + (g.qty <= 2 ? ' sw-qty--low' : '');
            var titleAttr = '';
            if (g.qtyVariants > 1) {
              titleAttr = ' title="Summed across in-stock options"';
            }
            if (g.qtySource === 'cart' && g.qtyAt) {
              var cartDate = new Date(g.qtyAt);
              if (!isNaN(cartDate.getTime())) {
                var cartStr = cartDate.toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';
                titleAttr = ' title="Counted via cart, ' + escapeHtml(cartStr) + '"';
              }
            }
            qtyHtml = '<span class="' + qCls + '"' + titleAttr + '>' + escapeHtml(qText) + '</span>';
          }

          var metaParts = [];
          if (atHtml) metaParts.push(atHtml);
          if (qtyHtml) metaParts.push(qtyHtml);
          if (!qtyHtml || qtyHtml.indexOf(' options') === -1) {
            if (g.modelListings > 1) metaParts.push('<span class="sw-opts">' + g.modelListings + ' listings</span>');
            else if (g.count > 1) metaParts.push('<span class="sw-opts">' + g.count + ' options</span>');
          }
          if (qtyHistory && gw && qtyHistory[gw.id] && qtyHistory[gw.id][g.product]) {
            var line = qtyHistoryLine(qtyHistory[gw.id][g.product]);
            if (line) metaParts.push('<span class="sw-hist">' + escapeHtml(line) + '</span>');
          }
          if (cardMode && !gHideQty && gw && isSellingFast(gw.id, g.product)) {
            metaParts.push('<span class="sw-selling-fast">Selling fast</span>');
          }

          var nameAttrs = ' title="' + escapeHtml(g.product) + '" data-product="' + escapeHtml(g.product) + '"';
          if (gw && !isPrivate) {
            nameAttrs += ' data-watch-id="' + escapeHtml(gw.id) + '"';
            nameAttrs += ' data-shop="' + escapeHtml((gw.retailer || !gw.maker_slug) ? gw.id : gw.maker_slug) + '"';
          }

          var PC = (typeof PenCard !== 'undefined') ? PenCard : require('./pen-card.js');
          var price = groupPriceText(g);
          var gPreorder = groupIsPreorder(g, gw, gw ? stockNow[gw.id] : null);
          var pillHtml = '<span class="sw-tag sw-tag-back">' + escapeHtml(gPreorder ? 'Preorder' : 'In stock') + '</span>';

          var mfRowHtml = PC.html({
            state: 'in',
            cls: 'restock-item',
            name: cleanPenTitle(stripMakerName(g.product, m.name)),
            url: g.url,
            nameClass: 'restock-link',
            nameAttrs: nameAttrs,
            metaHtml: metaParts.join(' \u00b7 '),
            pillHtml: pillHtml,
            priceHtml: price ? escapeHtml(price) : '',
            makerHtml: ''
          });
          if (filtered.length >= 8) {
            var mfAttrs = ' data-mf-order="' + filtered.indexOf(g) + '"' +
              ' data-mf-price="' + (typeof g.min === 'number' ? g.min : '') + '"' +
              ' data-mf-qty="' + (mfQtyKnown(g) ? g.qty : '') + '"' +
              ' data-mf-mats="' + escapeHtml(mfMaterials(g.product).join(' ')) + '"';
            mfRowHtml = mfRowHtml.replace('<li class="pen-card', '<li' + mfAttrs + ' class="pen-card');
          }
          html += mfRowHtml;
        });

        html += '</ul>';
        html += '</details>';
        html += '</li>';
      }

      // TRCPC: grouped card on top; its options sit in a stacked deck that opens on click.
      if (m.slug === 'the-right-choice-painting-company' && !mfMulti) {
        var trpcOpts = [];
        filtered.forEach(function (g) {
          var gw = g._watch;
          if (!gw || gw.id !== TRCPC_WATCH_ID) return;
          var snap = stockNow[gw.id] || {};
          (Array.isArray(snap.items) ? snap.items : []).forEach(function (it) {
            if ((it.product || it.name) === g.product) trpcOpts.push({ it: it, w: gw });
          });
        });
        if (trpcOpts.length > 1) {
          var trpcOpen = searching || openState['trpc-options-stock'] === true;
          var trpcN = trpcOpts.length;
          var trpcMakerName = makerDisplayName(m.slug);
          html += '<li class="sw-more-li sw-deck sw-deck-in ' + (trpcN === 2 ? 'sw-deck-1' : 'sw-deck-2') + ' sw-edge1-in' + (trpcN === 2 ? '' : ' sw-edge2-in') + '">';
          html += '<details class="sw-maker-more sw-deck-details" data-key="trpc-options-stock"' + (trpcOpen ? ' open' : '') + '>';
          html += '<summary><span class="sw-deck-label">+ ' + trpcN + ' options</span><span class="sw-deck-hide">Hide ' + trpcN + ' options</span><span class="sw-deck-chev" aria-hidden="true"></span></summary>';
          html += '<ul class="sw-list pen-cards">';
          trpcOpts.forEach(function (o) {
            var it = o.it;
            var gw = o.w;
            var gSnap = stockNow[gw.id] || null;
            var gPreorder = isPreorder(gw, gSnap) || itemPreorder(it);
            var gHideQty = gw.hide_qty === true || (gSnap && gSnap.hide_qty === true);
            var optName = trpcVariantName(it);
            var amt = it.price && typeof it.price.amount === 'number' && it.price.amount > 0 ? it.price.amount : null;
            var optPrice = amt !== null ? priceText({ amount: amt, currency: (it.price && it.price.currency) || null }) : '';
            var meta = [];
            if (!gHideQty && typeof it.qty === 'number' && it.qty > 0) {
              meta.push('<span class="sw-qty' + (it.qty <= 2 ? ' sw-qty--low' : '') + '">' + escapeHtml(String(it.qty) + ' left') + '</span>');
            }
            html += '<li class="pen-card pen-card--in pen-card--headline" data-maker-slug="' + escapeHtml(m.slug) + '" data-maker="' + escapeHtml(m.name) + '">';
            html += '<div class="pen-card-main">';
            html += '<div class="pen-card-head">';
            html += '<span class="mk-makerwrap"><a class="pen-card-maker" href="/makers/' + escapeHtml(m.slug) + '/">' + escapeHtml(trpcMakerName) + '</a></span>';
            html += '<span class="pen-card-head-side"><span class="sw-tag sw-tag-back">' + escapeHtml(gPreorder ? 'Preorder' : 'In stock') + '</span><span class="pen-card-price">' + escapeHtml(optPrice) + '</span></span>';
            html += '</div>';
            html += '<a class="pen-card-name restock-link" href="' + escapeHtml(it.url || it.product_url || '') + '" title="' + escapeHtml(optName) + '" data-product="' + escapeHtml(optName) + '" data-watch-id="' + escapeHtml(gw.id) + '" data-shop="' + escapeHtml(gw.maker_slug) + '">' + escapeHtml(optName) + '</a>';
            html += '<div class="pen-card-meta">' + meta.join(' \u00b7 ') + '</div>';
            html += '</div>';
            html += '</li>';
          });
          html += '</ul></details></li>';
        }
      }

      decks++;
      models += filtered.length;
    });

    // Compute sold-out count for the chip (same rules as the sold-out view)
    var soldGroups = computeRecentGroups(data, Date.now()).sold;
    if (favSet) {
      soldGroups = soldGroups.filter(function (g) {
        var mk = g.maker || g.maker_slug || g.brand || 'other';
        return favSet[mk.toLowerCase()] === true;
      });
    }
    if (searching) {
      soldGroups = filterSoldGroupsBySearch(soldGroups, tokens);
    }
    swDeckCounts.sold = soldGroups.length;

    html += '</ul>';
    return { html: html, models: models, decks: decks, counts: swDeckCounts };
  }

  function soldGroupText(g) {
    var w = null;
    for (var i = 0; i < (data.watch || []).length; i++) {
      if (data.watch[i].id === g.watch_id) { w = data.watch[i]; break; }
    }
    var shopLabel = w ? w.label : '';
    var mk = g.maker || g.maker_slug || g.brand || 'other';
    return g.title + ' ' + makerDisplayName(mk) + ' ' + mk + ' ' + shopLabel;
  }
  function filterSoldGroupsBySearch(groups, tokens) {
    if (!fuzzyOn()) {
      return groups.filter(function (g) { return matchesTokens(soldGroupText(g), tokens); });
    }
    var cands = [];
    groups.forEach(function (g) {
      var lvl = searchLevel(g, soldGroupText(g));
      if (lvl) cands.push({ g: g, lvl: lvl });
    });
    var picked = pickSearchMatches(cands);
    if (swFuzzy.soldChip || swState.stockFilter === 'sold') swFuzzy.stock = picked;
    return picked.list;
  }

  // Build sold-out maker decks for the In stock tab when the "Sold out" chip is active.
  function buildSoldOutDecksHtml(nowMs) {
    cardMode = true;
    var tokens = queryTokens();
    var searching = tokens.length > 0;
    var favSet = null;
    if (favOnly) {
      var favs = readFavorites();
      if (favs.length > 0) {
        favSet = {};
        favs.forEach(function (s) { favSet[s] = true; });
      }
    }

    var groups = computeRecentGroups(data, nowMs).sold;

    // Favorites filter
    if (favSet) {
      groups = groups.filter(function (g) {
        var mk = g.maker || g.maker_slug || g.brand || 'other';
        return favSet[mk.toLowerCase()] === true;
      });
    }

    // Search filter
    if (searching) {
      groups = filterSoldGroupsBySearch(groups, tokens);
    }

    // Group by maker
    var makers = {};
    groups.forEach(function (g) {
      var key = g.maker || g.maker_slug || g.brand || 'other';
      if (!makers[key]) makers[key] = [];
      makers[key].push(g);
    });

    // Resolve maker names and sort A-Z
    var makerList = Object.keys(makers).map(function (key) {
      var mw = null;
      for (var i = 0; i < (data.watch || []).length; i++) {
        var x = data.watch[i];
        if (x.maker_slug === key && !x.retailer) { mw = x; break; }
      }
      var name = mw ? mw.label : (makersMap[key] || makerDisplayName(key));
      return { key: key, name: name, groups: makers[key] };
    });
    makerList.sort(function (a, b) {
      return String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase());
    });

    // Sort within each maker: most recent sold out first
    makerList.forEach(function (m) {
      m.groups.sort(function (a, b) {
        return Date.parse(b.detected_at) - Date.parse(a.detected_at);
      });
    });

    var count = 0;
    makerList.forEach(function (m) { count += m.groups.length; });
    swDeckCounts.sold = count;

    var html = '';
    if (count === 0) {
      html = searching
        ? '<p class="restocks-empty">No sold-out pens match ' + quotedQuery() + '.</p><p class="sw-empty-actions"><button type="button" class="sw-linkbtn" data-sw-clear>Clear search</button></p>'
        : '<p class="restocks-empty">No pens sold out in the last 3 days.</p>';
    } else {
      html = '<ul class="sw-list pen-cards">';
      makerList.forEach(function (m) {
        var mg = m.groups;
        var lead = mg[0];
        var more = mg.length - 1;

        // Resolve lead watch
        var leadWatch = null;
        for (var i = 0; i < (data.watch || []).length; i++) {
          if (data.watch[i].id === lead.watch_id) { leadWatch = data.watch[i]; break; }
        }
        var isRetailer = leadWatch ? !!(leadWatch.retailer || !leadWatch.maker_slug) : false;
        var isPrivate = leadWatch ? /^private-/.test(leadWatch.id) : false;

        // Maker link (same resolution as in-stock decks)
        var makerHtml = '';
        var mw = null;
        for (var i = 0; i < (data.watch || []).length; i++) {
          var x = data.watch[i];
          if (x.maker_slug === m.key && !x.retailer) { mw = x; break; }
        }
        if (mw) {
          makerHtml = '<a class="pen-card-maker" href="/makers/' + escapeHtml(mw.id) + '/">' + escapeHtml(m.name) + '</a>';
        } else if (makersMap[m.key]) {
          makerHtml = '<a class="pen-card-maker" href="/makers/' + escapeHtml(m.key) + '/">' + escapeHtml(m.name) + '</a>';
        } else {
          makerHtml = '<span class="pen-card-maker">' + escapeHtml(m.name) + '</span>';
        }

        // @ retailer tag
        var atHtml = '';
        if (isRetailer && leadWatch) {
          var atUrl = isPrivate ? (leadWatch.url || '') : ('/retailers/' + escapeHtml(leadWatch.id) + '/');
          var atRel = isPrivate ? ' rel="noopener"' : '';
          if (atUrl) atHtml = '<a class="sw-at" href="' + escapeHtml(atUrl) + '"' + atRel + '>@ ' + escapeHtml(leadWatch.label) + '</a>';
        }

        // Price
        var price = priceText(lead.price);

        // Duration text
        var durText = exactWindowHtml(lead);
        if (!durText && typeof lead.sold_out_in_ms === 'number' && isFinite(lead.sold_out_in_ms) && lead.sold_out_in_ms >= 0) {
          durText = 'Sold out in ' + formatDuration(lead.sold_out_in_ms);
        }

        // Relative time
        var timeStr = timeAgo(new Date(Date.parse(lead.detected_at)));

        // Meta parts in order: @ retailer, "Sold out in X", relative time
        var metaParts = [];
        if (atHtml) metaParts.push(atHtml);
        if (durText) {
          if (lead.exactWindow) {
            metaParts.push(durText);
          } else if (typeof lead.sold_out_in_ms === 'number' && isFinite(lead.sold_out_in_ms) && lead.sold_out_in_ms < 86400000) {
            metaParts.push('<span class="sw-sellfast">' + escapeHtml(durText) + '</span>');
          } else {
            metaParts.push(escapeHtml(durText));
          }
        }
        // Piece count, same helper as Latest (blank when no count is known)
        var leadQty = activityQtyHtml(lead);
        if (leadQty) metaParts.push(leadQty);
        metaParts.push(timeStr);

        // Lead card name
        var leadName = cleanPenTitle(stripMakerName(lead.title, m.name));
        var leadUrl = lead.url || '';
        var leadAttrs = ' title="' + escapeHtml(lead.title) + '" data-product="' + escapeHtml(lead.title) + '"';
        if (leadWatch && !isPrivate) {
          leadAttrs += ' data-watch-id="' + escapeHtml(leadWatch.id) + '"';
          leadAttrs += ' data-shop="' + escapeHtml((leadWatch.retailer || !leadWatch.maker_slug) ? leadWatch.id : leadWatch.maker_slug) + '"';
        }

        html += '<li class="pen-card pen-card--out is-sold pen-card--headline" data-maker-slug="' + escapeHtml(m.key) + '" data-maker="' + escapeHtml(m.name) + '" data-key="sold-' + escapeHtml(m.key) + '">';
        html += '<div class="pen-card-main">';
        html += '<div class="pen-card-head">';
        html += '<span class="mk-makerwrap">' + makerHtml + '</span>';
        html += '<span class="pen-card-head-side"><span class="pen-card-price">' + escapeHtml(price) + '</span></span>';
        html += '</div>';
        html += '<a class="pen-card-name restock-link" href="' + escapeHtml(leadUrl) + '"' + leadAttrs + '>' + escapeHtml(leadName) + '</a>';
        html += '<div class="pen-card-meta">' + metaParts.join(' \u00b7 ') + '</div>';
        html += '</div>';
        html += '</li>';

        if (more > 0) {
          var isOpen = searching || openState['sold-' + m.key] === true;
          var deckClass = more === 1 ? 'sw-deck-1' : 'sw-deck-2';
          var labelText = '+ ' + more + ' more sold out';
          var hideHtml = '<span class="sw-deck-hide">Hide ' + more + ' more</span>';

          html += '<li class="sw-more-li sw-deck sw-deck-out ' + deckClass + ' sw-edge1-out sw-edge2-out">';
          html += '<details class="sw-maker-more sw-deck-details" data-key="sold-' + escapeHtml(m.key) + '"' + (isOpen ? ' open' : '') + '>';
          html += '<summary>';
          html += '<span class="sw-deck-label">' + escapeHtml(labelText) + '</span>';
          html += hideHtml;
          html += '<span class="sw-deck-chev" aria-hidden="true"></span>';
          html += '</summary>';
          html += '<ul class="sw-list pen-cards">';

          mg.slice(1).forEach(function (g) {
            var gw = null;
            for (var i = 0; i < (data.watch || []).length; i++) {
              if (data.watch[i].id === g.watch_id) { gw = data.watch[i]; break; }
            }
            var gIsRetailer = gw ? !!(gw.retailer || !gw.maker_slug) : false;
            var gIsPrivate = gw ? /^private-/.test(gw.id) : false;

            var gAtHtml = '';
            if (gIsRetailer && gw) {
              var gAtUrl = gIsPrivate ? (gw.url || '') : ('/retailers/' + escapeHtml(gw.id) + '/');
              var gAtRel = gIsPrivate ? ' rel="noopener"' : '';
              if (gAtUrl) gAtHtml = '<a class="sw-at" href="' + escapeHtml(gAtUrl) + '"' + gAtRel + '>@ ' + escapeHtml(gw.label) + '</a>';
            }

            var gPrice = priceText(g.price);
            var gDurText = exactWindowHtml(g);
            if (!gDurText && typeof g.sold_out_in_ms === 'number' && isFinite(g.sold_out_in_ms) && g.sold_out_in_ms >= 0) {
              gDurText = 'Sold out in ' + formatDuration(g.sold_out_in_ms);
            }
            var gTimeStr = timeAgo(new Date(Date.parse(g.detected_at)));

            var gMetaParts = [];
            if (gAtHtml) gMetaParts.push(gAtHtml);
            if (gDurText) {
              if (g.exactWindow) {
                gMetaParts.push(gDurText);
              } else if (typeof g.sold_out_in_ms === 'number' && isFinite(g.sold_out_in_ms) && g.sold_out_in_ms < 86400000) {
                gMetaParts.push('<span class="sw-sellfast">' + escapeHtml(gDurText) + '</span>');
              } else {
                gMetaParts.push(escapeHtml(gDurText));
              }
            }
            var gQty = activityQtyHtml(g);
            if (gQty) gMetaParts.push(gQty);
            gMetaParts.push(gTimeStr);

            var gName = stripMakerName(g.title, m.name);
            var gUrl = g.url || '';
            var gAttrs = ' title="' + escapeHtml(g.title) + '" data-product="' + escapeHtml(g.title) + '"';
            if (gw && !gIsPrivate) {
              gAttrs += ' data-watch-id="' + escapeHtml(gw.id) + '"';
              gAttrs += ' data-shop="' + escapeHtml((gw.retailer || !gw.maker_slug) ? gw.id : gw.maker_slug) + '"';
            }

            var PC = (typeof PenCard !== 'undefined') ? PenCard : require('./pen-card.js');
            html += PC.html({
              state: 'out',
              cls: 'restock-item',
              name: gName,
              url: gUrl,
              nameClass: 'restock-link',
              nameAttrs: gAttrs,
              metaHtml: gMetaParts.join(' \u00b7 '),
              pillHtml: '',
              priceHtml: gPrice ? escapeHtml(gPrice) : '',
              makerHtml: ''
            });
          });

          html += '</ul>';
          html += '</details>';
          html += '</li>';
        }
      });
      html += '</ul>';
    }

    return { html: html, models: count, decks: makerList.length, counts: swDeckCounts };
  }

  // Render stock filter chips into #sw-feed-chips (replaces Latest chips while In stock tab is active)
  function renderStockChips() {
    var chipsEl = document.getElementById('sw-feed-chips');
    if (!chipsEl) return;
    if (chipsEl.dataset.swOriginal === undefined) {
      chipsEl.dataset.swOriginal = chipsEl.innerHTML;
      chipsEl.classList.add('mk-chips');
    }
    var c = swDeckCounts;
    var f = swState.stockFilter;
    chipsEl.innerHTML =
      '<button class="sw-chip" data-sw-chip="all" aria-pressed="' + (f === 'all' ? 'true' : 'false') + '">All</button>' +
      '<button class="sw-chip" data-sw-chip="makers" aria-pressed="' + (f === 'makers' ? 'true' : 'false') + '">Maker shops <span class="sw-chip-n">' + c.makers + '</span></button>' +
      '<button class="sw-chip" data-sw-chip="retailers" aria-pressed="' + (f === 'retailers' ? 'true' : 'false') + '">At retailers <span class="sw-chip-n">' + c.retailers + '</span></button>' +
      '<button class="sw-chip" data-sw-chip="low" aria-pressed="' + (f === 'low' ? 'true' : 'false') + '">Low stock <span class="sw-chip-n">' + c.low + '</span></button>' +
      '<button class="sw-chip" data-sw-chip="preorder" aria-pressed="' + (f === 'preorder' ? 'true' : 'false') + '">Preorder <span class="sw-chip-n">' + c.preorder + '</span></button>' +
      '<button class="sw-chip sold-out-chip" data-sw-chip="sold" aria-pressed="' + (f === 'sold' ? 'true' : 'false') + '">Sold out <span class="sw-chip-n">' + (c.sold || 0) + '</span></button>';
  }

  // Restore the original Latest feed chips
  function restoreLatestChips() {
    var chipsEl = document.getElementById('sw-feed-chips');
    if (!chipsEl) return;
    if (chipsEl.dataset.swOriginal !== undefined) {
      chipsEl.innerHTML = chipsEl.dataset.swOriginal;
    }
    // Keep the chosen Latest filter marked after the chips are put back.
    var chips = chipsEl.querySelectorAll('[data-sw-filter]');
    for (var i = 0; i < chips.length; i++) {
      chips[i].setAttribute('aria-pressed', chips[i].getAttribute('data-sw-filter') === feedFilter ? 'true' : 'false');
    }
  }

  // Item-level preorder: the checker marks items whose title says preorder ("PREORDER - ...").
  function itemPreorder(it) {
    return !!(it && (it.preorder === true || /\bpre[\s-]?orders?\b/i.test(String(it.name || ''))));
  }
  function groupIsPreorder(g, w, snap) {
    return isPreorder(w, snap) || !!(g && g.preorder);
  }
  // Old watch ids folded into one watch (merged_from in restocks.json), so old links still land.
  var WATCH_ID_ALIASES = { 'oz-long-john': 'oz-machine-company', 'oz-little-john': 'oz-machine-company' };
  function isPreorder(w, snap) {
    return (w && w.stock_label === 'preorder') || (snap && snap.stock_label === 'preorder');
  }

  function priceText(p) {
    if (!p || !(p.amount > 0)) return '';
    var cur = p.currency || 'USD';
    if (cur !== 'USD') {
      try {
        return new Intl.NumberFormat('en-US', { style: 'currency', currency: cur, maximumFractionDigits: p.amount % 1 ? 2 : 0 }).format(p.amount);
      } catch (e) {
        return p.amount + ' ' + cur;
      }
    }
    return '$' + (p.amount % 1 ? p.amount.toFixed(2) : String(p.amount));
  }

  function exactWindow(e) {
    if (!e || e.exact !== true || !e.exact_window) return null;
    var start = Date.parse(e.exact_window.in_stock_since);
    var end = Date.parse(e.exact_window.sold_out_at);
    if (!isFinite(start) || !isFinite(end) || end < start) return null;
    return { start: start, end: end };
  }

  function combineExactWindows(windows) {
    if (!windows.length || windows.some(function (w) { return !w; })) return null;
    return {
      start: Math.min.apply(null, windows.map(function (w) { return w.start; })),
      end: Math.max.apply(null, windows.map(function (w) { return w.end; }))
    };
  }

  function exactWindowHtml(g) {
    var w = g && g.exactWindow;
    if (!w) return '';
    var start = new Date(w.start), end = new Date(w.end);
    function clock(d) {
      return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/[\u202f\u00a0]/g, ' ');
    }
    function day(d) {
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ';
    }
    var a = clock(start), b = clock(end);
    if (start.toDateString() !== end.toDateString()) {
      a = day(start) + a;
      b = day(end) + b;
    } else {
      var pa = a.slice(-2), pb = b.slice(-2);
      if ((pa === 'AM' || pa === 'PM') && pa === pb) a = a.slice(0, -3);
      if (start.toDateString() !== new Date().toDateString()) a = day(start) + a;
    }
    var total = Math.round((w.end - w.start) / 60000);
    var days = Math.floor(total / 1440);
    var hours = Math.floor((total % 1440) / 60);
    var mins = total % 60;
    var parts = [];
    if (days) parts.push(days + 'd');
    if (hours) parts.push(hours + 'h');
    if (mins) parts.push(mins + 'm');
    if (!parts.length) parts.push('<1m');
    return escapeHtml('In stock ' + a + ' \u2013 ' + b + ' \u00b7 ' + parts.join(' '));
  }

  function formatDuration(ms) {
    if (ms < 60000) return '<1m';
    if (ms < 3600000) return Math.floor(ms / 60000) + 'm';
    if (ms < 86400000) {
      var h = Math.floor(ms / 3600000);
      var m = Math.floor((ms % 3600000) / 60000);
      if (m === 0 || h >= 10) return h + 'h';
      return h + 'h ' + m + 'm';
    }
    return Math.floor(ms / 86400000) + 'd';
  }

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function slugify(name) {
    return name.toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  var makersInfo = {}; // slug -> maker record from makers.json (location, mechanisms, models)
  function buildMakersMap(makers) {
    var map = {};
    makers.forEach(function (m) {
      var slug = m.slug || slugify(m.name);
      map[slug] = m.name;
      makersInfo[slug] = m;
    });
    return map;
  }

  // ---- Maker-first cards (Stock Watch "In stock now") ----
  var MF_MECH = { 'bolt-action': 'Bolt-action', 'side-click': 'Side-click', 'top-click': 'Top-click', 'twist': 'Twist', 'capped': 'Capped', 'magnetic': 'Magnetic' };
  var MF_PHOTO_SVG = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" stroke-width="1.8"></rect><circle cx="9" cy="10.2" r="1.5" fill="currentColor"></circle><path d="M5.5 16.5l4.2-4.2a1 1 0 0 1 1.4 0l2.4 2.4 1.8-1.8a1 1 0 0 1 1.4 0L19 15.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path></svg>';
  function mfLocation(slug) {
    var info = makersInfo[slug];
    if (!info) return '';
    var city = info.city || '';
    var region = info.region || '';
    if (city && region && city !== region) return city + ', ' + region;
    return city || region || info.region_name || '';
  }
  // Model families from makers.json "models"; otherwise the maker's mechanisms (skipping "unique").
  function mfModels(slug) {
    var info = makersInfo[slug];
    if (!info) return '';
    if (info.models) return String(info.models);
    var mechs = (info.mechanisms || []).map(function (k) { return MF_MECH[k] || ''; }).filter(Boolean);
    if (!mechs.length) return '';
    if (mechs.length === 1) return mechs[0];
    return mechs.slice(0, -1).join(', ') + ' & ' + mechs[mechs.length - 1];
  }
  function mfSubtitle(slug, direct, retail, multi) {
    var parts = [];
    var loc = mfLocation(slug);
    if (loc) parts.push(loc);
    if (multi && direct > 0 && retail > 0) {
      parts.push(direct + ' direct');
      parts.push(retail + ' at retailers');
    } else {
      var models = mfModels(slug);
      if (models) parts.push(models);
      if (multi && retail > 0 && direct === 0) parts.push('all ' + retail + ' at retailers');
    }
    return parts.join(' \u00b7 ');
  }
  // Price range across a maker's pens; '' when no prices or when currencies differ.
  function mfPriceRange(groups) {
    var min = null, max = null, cur = null;
    for (var i = 0; i < groups.length; i++) {
      var g = groups[i];
      if (g.min === null || g.max === null) continue;
      var c = g.currency || 'USD';
      if (cur === null) cur = c; else if (cur !== c) return '';
      if (min === null || g.min < min) min = g.min;
      if (max === null || g.max > max) max = g.max;
    }
    if (min === null) return '';
    if (min === max) return priceText({ amount: min, currency: cur });
    return priceText({ amount: min, currency: cur }) + '\u2013' + priceText({ amount: max, currency: cur });
  }

  // ---- Maker drawer filter & sort (expanded list, makers with 8+ pens) ----
  var mfFilters = {}; // maker slug -> { sort, mat, price }
  var MF_MATS = [
    ['ti', 'Ti', /\btitanium|\bti\b/i],
    ['zirc', 'Zirc', /\bzirc(?!uti)|\bzirconium/i],
    ['copper', 'Copper', /\bcopper/i],
    ['brass', 'Brass', /\bbrass/i],
    ['bronze', 'Bronze', /\bbronze/i],
    ['ultem', 'Ultem', /\bultem/i],
    ['aluminum', 'Aluminum', /\balumin(?:i)?um/i],
    ['steel', 'Steel', /\bsteel|\bstainless/i],
    ['timascus', 'Timascus', /\btimascus|\bzircuti|\bmokuti/i],
    ['mokume', 'Mokume', /\bmokume/i],
    ['damascus', 'Damascus', /\bdamascus/i],
    ['carbon', 'Carbon', /\bcarbon/i]
  ];
  function mfMaterials(title) {
    var t = String(title || '');
    var out = [];
    for (var i = 0; i < MF_MATS.length; i++) if (MF_MATS[i][2].test(t)) out.push(MF_MATS[i][0]);
    return out;
  }
  function mfMoney(n, cur) {
    return priceText({ amount: n, currency: cur || 'USD' });
  }
  // Buckets: <$100, $100-$200, $200-$300, $300+ (more 100-wide edges only if prices exceed $400).
  function mfBuckets(groups) {
    var prices = [];
    var cur = null;
    for (var i = 0; i < groups.length; i++) {
      var g = groups[i];
      if (g.min === null || g.min === undefined) continue;
      var c = g.currency || 'USD';
      if (cur === null) cur = c; else if (cur !== c) return null; // mixed currency
      prices.push(g.min);
    }
    if (!prices.length) return [];
    var max = Math.max.apply(null, prices);
    var edges = [100, 200, 300];
    while (edges[edges.length - 1] < max && edges.length < 12) edges.push(edges[edges.length - 1] + 100);
    if (max < 100) edges = [25, 50, 75];
    var buckets = [];
    var lo = 0;
    for (var e = 0; e <= edges.length; e++) {
      var hi = e < edges.length ? edges[e] : Infinity;
      var n = 0;
      for (var k = 0; k < prices.length; k++) if (prices[k] >= lo && prices[k] < hi) n++;
      if (n > 0) {
        var label;
        if (lo === 0) label = '<' + mfMoney(hi, cur);
        else if (hi === Infinity) label = mfMoney(lo, cur) + '+';
        else label = mfMoney(lo, cur) + '\u2013' + mfMoney(hi, cur);
        buckets.push({ id: lo + '-' + (hi === Infinity ? '' : hi), label: label });
      }
      lo = hi;
    }
    return buckets;
  }
  function mfFilterBarHtml(slug, groups) {
    if (groups.length < 8) return '';
    var matCount = {};
    groups.forEach(function (g) {
      mfMaterials(g.product).forEach(function (id) { matCount[id] = (matCount[id] || 0) + 1; });
    });
    var mats = MF_MATS.filter(function (m) { return matCount[m[0]] > 0; });
    var buckets = mfBuckets(groups);
    var st = mfFilters[slug] || {};
    var h = '<div class="sw-mf-filters" data-mf-slug="' + escapeHtml(slug) + '">';
    h += '<label class="sw-mf-fpill sw-mf-fsort"><select data-mf-ctl="sort" aria-label="Sort pens">';
    [['', 'Sort'], ['price-asc', 'Price \u2191'], ['price-desc', 'Price \u2193'], ['low', 'Low stock']].forEach(function (o) {
      h += '<option value="' + o[0] + '"' + ((st.sort || '') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
    });
    h += '</select></label>';
    if (mats.length >= 2) {
      h += '<span class="sw-mf-fpill sw-mf-fmat"><select data-mf-ctl="mat" aria-label="Filter by material">';
      h += '<option value="">Material</option><option value="all">All</option>';
      mats.forEach(function (m) {
        h += '<option value="' + m[0] + '"' + (st.mat === m[0] ? ' selected' : '') + '>' + m[1] + '</option>';
      });
      h += '</select><button type="button" class="sw-mf-fx" data-mf-clear="mat" aria-label="Clear material filter" hidden>\u00d7</button></span>';
    }
    if (buckets && buckets.length >= 2) {
      h += '<span class="sw-mf-fpill sw-mf-fprice"><select data-mf-ctl="price" aria-label="Filter by price">';
      h += '<option value="">Price</option><option value="all">All</option>';
      buckets.forEach(function (b) {
        h += '<option value="' + b.id + '"' + (st.price === b.id ? ' selected' : '') + '>' + escapeHtml(b.label) + '</option>';
      });
      h += '</select><button type="button" class="sw-mf-fx" data-mf-clear="price" aria-label="Clear price filter" hidden>\u00d7</button></span>';
    }
    h += '<span class="sw-mf-fcount" hidden></span>';
    h += '</div>';
    return h;
  }
  function mfApplyFilters(card) {
    var bar = card.querySelector('.sw-mf-filters');
    var ul = card.querySelector('.sw-mf-rows');
    if (!bar || !ul) return;
    var slug = bar.getAttribute('data-mf-slug');
    var st = mfFilters[slug] || (mfFilters[slug] = {});
    var sortSel = bar.querySelector('[data-mf-ctl="sort"]');
    var matSel = bar.querySelector('[data-mf-ctl="mat"]');
    var priceSel = bar.querySelector('[data-mf-ctl="price"]');
    function hasOpt(sel, v) { if (!sel || !v) return false; for (var i = 0; i < sel.options.length; i++) if (sel.options[i].value === v) return true; return false; }
    if (st.mat && !hasOpt(matSel, st.mat)) st.mat = '';
    if (st.price && !hasOpt(priceSel, st.price)) st.price = '';
    if (sortSel) sortSel.value = st.sort || '';
    if (matSel) matSel.value = st.mat || '';
    if (priceSel) priceSel.value = st.price || '';
    var rows = Array.prototype.slice.call(ul.children).filter(function (li) { return li.classList.contains('pen-card'); });
    var sorted = rows.slice().sort(function (a, b) {
      var oa = +a.getAttribute('data-mf-order'), ob = +b.getAttribute('data-mf-order');
      var pa = a.getAttribute('data-mf-price'), pbv = b.getAttribute('data-mf-price');
      pa = pa === '' || pa === null ? null : +pa; pbv = pbv === '' || pbv === null ? null : +pbv;
      if (st.sort === 'price-asc') return cmpNullLast(pa, pbv, 1) || (oa - ob);
      if (st.sort === 'price-desc') return cmpNullLast(pa, pbv, -1) || (oa - ob);
      if (st.sort === 'low') {
        var qa = a.getAttribute('data-mf-qty'), qb = b.getAttribute('data-mf-qty');
        qa = qa === '' || qa === null ? null : +qa; qb = qb === '' || qb === null ? null : +qb;
        return cmpNullLast(qa, qb, 1) || (oa - ob);
      }
      return oa - ob;
    });
    if (sorted.some(function (li, i) { return li !== rows[i]; })) sorted.forEach(function (li) { ul.appendChild(li); });
    var shown = 0;
    var pb = null;
    if (st.price) { var parts = st.price.split('-'); pb = { lo: +parts[0], hi: parts[1] === '' ? Infinity : +parts[1] }; }
    sorted.forEach(function (li) {
      var ok = true;
      if (st.mat) ok = (' ' + (li.getAttribute('data-mf-mats') || '') + ' ').indexOf(' ' + st.mat + ' ') !== -1;
      if (ok && pb) {
        var p = li.getAttribute('data-mf-price');
        ok = p !== '' && p !== null && +p >= pb.lo && +p < pb.hi;
      }
      li.hidden = !ok;
      if (ok) shown++;
    });
    [['mat', matSel], ['price', priceSel]].forEach(function (pair) {
      var pill = pair[1] && pair[1].parentElement;
      if (!pill) return;
      var on = !!st[pair[0]];
      pill.classList.toggle('is-on', on);
      var x = pill.querySelector('.sw-mf-fx');
      if (x) x.hidden = !on;
    });
    var count = bar.querySelector('.sw-mf-fcount');
    if (count) {
      var active = !!(st.mat || st.price);
      count.hidden = !active;
      count.textContent = active ? shown + '/' + rows.length : '';
    }
  }
  function mfApplyAllFilters() {
    var cards = document.querySelectorAll('#sw-stock .sw-mf');
    for (var i = 0; i < cards.length; i++) if (cards[i].querySelector('.sw-mf-filters')) mfApplyFilters(cards[i]);
  }

  function mfQtyKnown(g) {
    var gw = g._watch;
    if (gw && gw.hide_qty === true) return false;
    if (gw && data && data.stock_now && data.stock_now[gw.id] && data.stock_now[gw.id].hide_qty === true) return false;
    return g.qtyMissing === false && typeof g.qty === 'number' && g.qty > 0;
  }

  // New helpers
  function timeAgo(date) {
    var diff = Date.now() - date.getTime();
    var minutes = Math.floor(diff / 60000);
    var hours = Math.floor(diff / 3600000);
    var days = Math.floor(diff / 86400000);

    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + 'm ago';
    if (hours < 24) return hours + 'h ago';
    if (days === 1) return 'yesterday';
    if (days < 30) return days + 'd ago';
    return date.toLocaleDateString();
  }

  function formatLastChecked(iso) {
    var date = new Date(iso);
    if (isNaN(date.getTime())) return 'Checked every 15 minutes';
    var diff = Date.now() - date.getTime();
    var days = Math.floor(diff / 86400000);
    if (days >= 1) {
      return 'Checked ' + days + 'd ago';
    }
    var rel = timeAgo(date);
    return 'Checked ' + rel;
  }

  function getCachedLastChecked() {
    try {
      var raw = sessionStorage.getItem(LAST_CHECKED_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.t || !parsed.at) return null;
      if (Date.now() - parsed.at > LAST_CHECKED_TTL) return null;
      return parsed.t;
    } catch (e) {
      return null;
    }
  }

  function setCachedLastChecked(iso) {
    try {
      sessionStorage.setItem(LAST_CHECKED_KEY, JSON.stringify({ t: iso, at: Date.now() }));
    } catch (e) {}
  }

  function fetchLastChecked() {
    var cached = getCachedLastChecked();
    if (cached) return Promise.resolve(cached);
    return fetch(GITHUB_RUNS_URL, { headers: { Accept: 'application/vnd.github+json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('not ok');
        return res.json();
      })
      .then(function (data) {
        var runs = data && data.workflow_runs;
        if (!runs || !runs.length) throw new Error('no runs');
        var iso = runs[0].updated_at || runs[0].created_at;
        if (!iso) throw new Error('no date');
        var date = new Date(iso);
        if (isNaN(date.getTime())) throw new Error('invalid date');
        setCachedLastChecked(iso);
        return iso;
      })
      .catch(function () {
        return null;
      });
  }

  function updateFastChip() {
    var host = document.getElementById('in-stock');
    if (!host) return;
    var chip = document.getElementById('sw-fast-toggle');
    if (!chip) {
      var wrap = document.createElement('div');
      wrap.className = 'sw-feed-chips sw-stock-chips';
      wrap.id = 'sw-stock-chips';
      wrap.setAttribute('role', 'group');
      wrap.setAttribute('aria-label', 'Filter in-stock pens');
      wrap.innerHTML = '<button type="button" class="sw-chip" id="sw-fast-toggle" aria-pressed="false"></button>';
      var h = document.getElementById('stock-h');
      if (h && h.parentNode === host) host.insertBefore(wrap, h.nextSibling);
      else host.insertBefore(wrap, host.firstChild);
      chip = document.getElementById('sw-fast-toggle');
      chip.addEventListener('click', function () {
        fastOnly = !fastOnly;
        render();
      });
    }
    var n = sellingFastOrder.length;
    var wrapEl = document.getElementById('sw-stock-chips');
    if (n === 0) {
      fastOnly = false;
      wrapEl.hidden = true;
      return;
    }
    wrapEl.hidden = false;
    chip.textContent = 'Selling fast (' + n + ')';
    chip.setAttribute('aria-pressed', fastOnly ? 'true' : 'false');
  }

  function updateLastCheckedElements() {
    fetchLastChecked().then(function (iso) {
      lastCheckedIso = iso;
      lastCheckedDone = true;
      applyLastChecked();
    });
  }

  function applyLastChecked() {
    if (!lastCheckedDone) return;
    var els = document.querySelectorAll('[data-sw-checked]');
    if (!els.length) return;
    var text = lastCheckedIso ? formatLastChecked(lastCheckedIso) : 'Checked every 15 minutes';
    // Compact Stock Watch header: "6m ago" instead of "Checked 6m ago" so the one row fits on a phone.
    if (document.querySelector('.sw-compact')) text = lastCheckedIso ? text.replace(/^Checked (.*)$/, 'Checked\u00a0$1') : 'every 15 min';
    var title = lastCheckedIso ? new Date(lastCheckedIso).toLocaleString() : '';
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      el.setAttribute('tabindex', '0');
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', 'Tap to refresh');
      if (isRefreshing) {
        el.textContent = 'Refreshing…';
        el.classList.add('refreshing');
        continue;
      }
      var cm = el.closest && el.closest('.sw-compact') ? /^Checked\s(.*)$/.exec(text) : null;
      if (cm) el.innerHTML = '<span class="sw-checked-word">Checked </span>' + escapeHtml(cm[1]);
      else el.textContent = text;
      if (title) el.setAttribute('title', title);
      if (el.tagName === 'TIME') el.setAttribute('datetime', lastCheckedIso || '');
      el.classList.remove('refreshing');
    }
  }

  function productTitle(e) {
    var name = e.product || e.product_name || '';
    return name.split(' \u2013 ')[0];
  }

  function stripModelSerials(s, useNFKC) {
    s = String(s || '');
    s = s.replace(/[\u2122\u00ae\u00a9]/g, '');
    s = s.replace(/[\u201c\u201d\u201e\u2033]/g, '"').replace(/[\u2018\u2019]/g, "'");
    if (useNFKC) {
      try { s = s.normalize('NFKC'); } catch (e) {}
    }
    s = s.replace(/^\s*[A-Z]{1,4}-\d{2,6}(?:-[A-Za-z0-9]{1,3})?\s*[:\-\u2013]?\s*/, '');
    s = s.replace(/#\s*\d+/g, '');
    s = s.replace(/\bno\.?\s*\d+\b/gi, '');
    s = s.replace(/\bs\/?n\s*:?\s*\d+/gi, '');
    s = s.replace(/\bserial\s*(?:no\.?|number|#)?\s*:?\s*\d+/gi, '');
    s = s.replace(/\b\d+\s*(?:of|\/)\s*\d+\b/gi, '');
    s = s.replace(/\b0\d{3,}\b/g, '');
    s = s.replace(/\b\d{5,}\b/g, '');
    s = s.replace(/\*?\bblem(?:ish|ished)?\b\*?/gi, '');
    return s;
  }

  function modelKey(makerSlug, title) {
    var s = stripModelSerials(title, true);
    s = s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/^\s+|\s+$/g, '');
    if (s.length < 3) {
      s = String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/^\s+|\s+$/g, '');
    }
    return (makerSlug || '') + '|' + s;
  }

  function modelDisplayTitle(title) {
    var original = String(title || '');
    var s = stripModelSerials(original, false);
    s = s.replace(/\s+/g, ' ');
    s = s.replace(/^[\s:\-\u2013,]+/, '').replace(/[\s:\-\u2013,]+$/, '');
    var quoteCount = 0;
    for (var i = 0; i < s.length; i++) if (s.charAt(i) === '"') quoteCount++;
    if (quoteCount % 2 === 1) {
      if (s.charAt(0) === '"') s = s.slice(1);
      else s = s.replace(/"/g, '');
    }
    s = s.replace(/^\s+|\s+$/g, '');
    if (s.length < 3) return original;
    return s;
  }

  // TRCPC sells different kinds of pens as options of one Shopify listing; show each option as its own card.
  var TRCPC_WATCH_ID = 'trc-titanium-bolt-action-pens';
  function isTrpcWatch(g) {
    return !!(g && g.watch_id === TRCPC_WATCH_ID);
  }
  // Some shop feeds put the literal word "undefined" in front of a title; don't show it.
  function cleanPenTitle(t) {
    var s = String(t == null ? '' : t);
    var out = s.replace(/^undefined\s+-\s+/i, '');
    return out || s;
  }
  function trpcVariantName(source) {
    source = source || {};
    var raw = cleanPenTitle(String(source.product_name || source.name || source.product || ''));
    var stripped = raw.replace(/^\s*Titanium bolt pens\s*[\-\u2013\u2014:]?\s*/i, '').replace(/^\s+|\s+$/g, '');
    if (stripped.length < 2) return productTitle(source);
    return stripped;
  }

  function groupSerialized(list) {
    var input = Array.isArray(list) ? list : [];
    var output = [];
    var bucketIndex = {};
    var bucketMembers = {};
    input.forEach(function (g) {
      if (g.batch || g.serialGroup) {
        output.push(g);
        return;
      }
      var key = g.kind + '|' + (g.watch_id || '') + '|' + modelKey(makersOf(g) || g.watch_id, g.title);
      // Keep repeated restocks of the same product as separate cards.
      if (g.feedEvent) {
        var baseKey = key;
        var suffix = 0;
        while (Object.prototype.hasOwnProperty.call(bucketMembers, key) &&
               bucketMembers[key].some(function (m) { return (m.url || m.title) === (g.url || g.title); })) {
          suffix++;
          key = baseKey + '|repeat' + suffix;
        }
      }
      if (!Object.prototype.hasOwnProperty.call(bucketIndex, key)) {
        bucketIndex[key] = output.length;
        bucketMembers[key] = [g];
        output.push(g);
      } else {
        bucketMembers[key].push(g);
      }
    });
    Object.keys(bucketIndex).forEach(function (key) {
      var members = bucketMembers[key];
      if (members.length < 2) return;
      var sorted = members.slice().sort(function (a, b) { return Date.parse(b.detected_at) - Date.parse(a.detected_at); });
      var first = sorted[0];
      var minPrice = null;
      var maxPrice = null;
      sorted.forEach(function (m) {
        var amt = typeof m.min_price === 'number' ? m.min_price : (m.price && m.price.amount);
        if (typeof amt === 'number' && isFinite(amt) && amt > 0) {
          if (minPrice === null || amt < minPrice) minPrice = amt;
          if (maxPrice === null || amt > maxPrice) maxPrice = amt;
        }
      });
      var wasNew = false;
      var everyFast = true;
      var everySoldAfter = true;
      var goneCount = 0;
      var minSoldOutMs = null;
      sorted.forEach(function (m) {
        if (m.wasNew) wasNew = true;
        if (!m.fast) everyFast = false;
        if (!m.soldAfter) everySoldAfter = false;
        if (m.soldAfter) goneCount++;
        if (typeof m.sold_out_in_ms === 'number' && isFinite(m.sold_out_in_ms)) {
          if (minSoldOutMs === null || m.sold_out_in_ms < minSoldOutMs) minSoldOutMs = m.sold_out_in_ms;
        }
      });
      output[bucketIndex[key]] = {
        serialGroup: true,
        kind: first.kind,
        items: sorted,
        count: sorted.length,
        title: modelDisplayTitle(first.title),
        url: first.source_url || first.url,
        source_url: first.source_url || null,
        maker_slug: first.maker_slug,
        maker: first.maker || null,
        watch_id: first.watch_id,
        detected_at: first.detected_at,
        price: null,
        options: sorted.length,
        min_price: minPrice,
        max_price: maxPrice,
        wasNew: wasNew,
        fast: everyFast,
        soldAfter: everySoldAfter,
        goneCount: goneCount,
        pairedSoldOut: everySoldAfter && sorted.every(function (m) { return m.pairedSoldOut; }),
        sold_after_ms: everySoldAfter && sorted.every(function (m) { return m.pairedSoldOut; }) ? first.sold_after_ms : undefined,
        exactWindow: sorted.some(function (m) { return m.exactWindow; }) ? combineExactWindows(sorted.map(function (m) { return m.exactWindow; })) : null,
        sold_out_in_ms: minSoldOutMs,
        listed_at: null,
        partialSold: 0
      };
    });
    return output;
  }

  // Display only: pair each sell-out with the restock/new event that started that stock period.
  function feedVariantKey(e) {
    var variant = e.variant_id != null ? String(e.variant_id) : null;
    if (variant == null) {
      var id = String(e.id || '');
      var prefix = (e.type === 'sold_out' ? 'soldout' : e.type) + '-' + (e.watch_id || '') + '-';
      if (id.indexOf(prefix) === 0) {
        var m = /^(.+)-\d{8}T\d{6}$/.exec(id.slice(prefix.length));
        if (m) variant = m[1];
      }
    }
    if (variant != null) return JSON.stringify([e.watch_id || '', 'variant', variant]);
    return JSON.stringify([e.watch_id || '', 'product', e.product_url || '', e.product_name || e.product || '']);
  }

  function pairRestockEvents(input) {
    var events = Array.isArray(input) ? input : [];
    var buckets = new Map();
    var soldForLand = new Map();
    var merged = new Set();
    events.forEach(function (e, i) {
      if (!e || (e.type !== 'new' && e.type !== 'restock' && e.type !== 'sold_out')) return;
      if (isNaN(Date.parse(e.detected_at))) return;
      var key = feedVariantKey(e);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push({ e: e, i: i });
    });
    buckets.forEach(function (list) {
      list.sort(function (a, b) {
        var diff = Date.parse(a.e.detected_at) - Date.parse(b.e.detected_at);
        if (diff) return diff;
        if ((a.e.type === 'sold_out') !== (b.e.type === 'sold_out')) return a.e.type === 'sold_out' ? 1 : -1;
        // The data file lists newest events first.
        return b.i - a.i;
      });
      var used = new Set();
      // Exact in_stock_since matches take priority.
      list.forEach(function (item, idx) {
        var s = item.e;
        if (s.type !== 'sold_out' || !s.in_stock_since) return;
        var since = Date.parse(s.in_stock_since);
        if (isNaN(since)) return;
        for (var j = idx - 1; j >= 0; j--) {
          var r = list[j];
          if (r.e.type === 'sold_out' || used.has(r.i)) continue;
          if (Date.parse(r.e.detected_at) === since || (r.e.in_stock_since && Date.parse(r.e.in_stock_since) === since)) {
            used.add(r.i);
            soldForLand.set(r.i, s);
            merged.add(item.i);
            break;
          }
        }
      });
      // Some "new" events are detected after their in_stock_since time.
      list.forEach(function (item, idx) {
        var s = item.e;
        if (s.type !== 'sold_out' || merged.has(item.i)) return;
        for (var j = idx - 1; j >= 0; j--) {
          var r = list[j];
          if (r.e.type === 'sold_out') break;
          if (!used.has(r.i)) {
            used.add(r.i);
            soldForLand.set(r.i, s);
            merged.add(item.i);
          }
          break;
        }
      });
    });
    var out = [];
    events.forEach(function (e, i) {
      if (merged.has(i)) return;
      if (soldForLand.has(i)) {
        var copy = Object.assign({}, e, { paired_sold_out: soldForLand.get(i) });
        out.push(copy);
      } else {
        out.push(e);
      }
    });
    return out;
  }

  function buildPairedFeed(d, events, legacySold) {
    var paired = pairRestockEvents(events);
    var buckets = new Map();
    var mergedSold = new Set();
    var remainingSold = new Set();
    paired.forEach(function (e) {
      if (e.paired_sold_out) mergedSold.add(e.paired_sold_out);
      if (e.type === 'sold_out') remainingSold.add(e);
      if (e.type !== 'new' && e.type !== 'restock') return;
      if (!(e.product_url || e.product_name)) return;
      // Keep variants that landed together in one card; separate repeated restocks.
      var key = JSON.stringify([e.watch_id || '', e.product_url || e.product_name, e.type, Date.parse(e.detected_at)]);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(e);
    });

    var landed = [];
    buckets.forEach(function (list) {
      var first = list[0];
      var names = {};
      var options = 0;
      var minPrice = null;
      var soldCount = 0;
      var lastSold = null;
      var minDuration = null;
      list.forEach(function (e) {
        var name = e.product_name || '';
        if (!Object.prototype.hasOwnProperty.call(names, name)) { names[name] = true; options++; }
        var amt = e.price && e.price.amount;
        if (typeof amt === 'number' && amt > 0 && (minPrice === null || amt < minPrice)) minPrice = amt;
        var s = e.paired_sold_out;
        if (s) {
          soldCount++;
          if (!lastSold || Date.parse(s.detected_at) > Date.parse(lastSold.detected_at)) lastSold = s;
          var duration = typeof s.sold_out_in_ms === 'number' && isFinite(s.sold_out_in_ms) && s.sold_out_in_ms >= 0
            ? s.sold_out_in_ms : Math.max(0, Date.parse(s.detected_at) - Date.parse(e.detected_at));
          if (minDuration === null || duration < minDuration) minDuration = duration;
        }
      });
      var allSold = soldCount === list.length;
      landed.push({
        feedEvent: true,
        title: productTitle(first),
        trpcOption: isTrpcWatch(first) ? trpcVariantName(first) : undefined,
        url: first.product_url,
        maker_slug: first.maker_slug,
        maker: first.maker || null,
        watch_id: first.watch_id,
        price: first.price,
        detected_at: first.detected_at,
        options: options,
        wasNew: first.type === 'new',
        partial: false,
        fast: first.fast === true,
        listed_at: first.listed_at || null,
        source_url: first.source_url || null,
        sold_out_in_ms: minDuration,
        min_price: minPrice,
        kind: first.type === 'new' ? 'new' : 'back',
        partialSold: allSold ? 0 : soldCount,
        soldAfter: allSold,
        sold_at: lastSold ? lastSold.detected_at : null,
        sold_after_ms: minDuration,
        pairedSoldOut: !!lastSold,
        exactWindow: allSold && list.some(function (e) { return !!exactWindow(e.paired_sold_out); })
          ? combineExactWindows(list.map(function (e) { return exactWindow(e.paired_sold_out); })) : null
      });
    });

    function productOf(e) { return e.product_url || e.url || e.product_name; }
    function hasUnpaired(g) {
      var found = false;
      remainingSold.forEach(function (e) {
        if ((e.product_url || e.product_name) === (g.url || productOf(e)) &&
            (!g.watch_id || e.watch_id === g.watch_id) &&
            Date.parse(e.detected_at) === Date.parse(g.detected_at)) found = true;
      });
      return found;
    }
    var sold = [];
    legacySold.forEach(function (g) {
      if (g.batch) {
        // A batch represents several products; retain it only if it contains an unpaired sell-out.
        var keepBatch = false;
        remainingSold.forEach(function (e) {
          if (e.fast && (e.watch_id || e.maker_slug) === (g.watch_id || g.maker_slug) &&
              e.detected_at === g.detected_at && g.batchUrls.indexOf(e.product_url) !== -1) keepBatch = true;
        });
        if (keepBatch) sold.push(g);
      } else if (hasUnpaired(g)) {
        sold.push(g);
      }
    });

    function newest(a, b) { return Date.parse(b.detected_at) - Date.parse(a.detected_at); }
    landed.sort(newest);
    return { landed: landed, sold: sold };
  }

  function computeRecentGroups(d, nowMs, pairedFeed) {
    if (!d || !d.restocks) return { landed: [], sold: [] };
    var cutoff = nowMs - RECENT_DAYS * 86400000;

    // Blip suppression: drop sold_out + restock pairs within BLIP_MS (same variant)
    var blipDropped = new Set();
    var blipUsedRestock = new Set();
    var blipSoldOuts = [];
    var blipRestocks = [];
    d.restocks.forEach(function (e) {
      if (e.type === 'sold_out') blipSoldOuts.push(e);
      else if (e.type === 'restock') blipRestocks.push(e);
    });
    blipSoldOuts.sort(function (a, b) { return Date.parse(a.detected_at) - Date.parse(b.detected_at); });
    blipSoldOuts.forEach(function (s) {
      var sTime = Date.parse(s.detected_at);
      if (isNaN(sTime)) return;
      var best = null;
      var bestTime = null;
      blipRestocks.forEach(function (r) {
        if (blipUsedRestock.has(r)) return;
        if (r.product_url !== s.product_url || r.product_name !== s.product_name) return;
        var rTime = Date.parse(r.detected_at);
        if (isNaN(rTime)) return;
        var diff = rTime - sTime;
        if (diff <= 0 || diff > BLIP_MS) return;
        if (best === null || rTime < bestTime) { best = r; bestTime = rTime; }
      });
      if (best) {
        blipUsedRestock.add(best);
        blipDropped.add(s);
        blipDropped.add(best);
      }
    });

    // Preview-reversal suppression: drop fast sold_out events that have a later new/restock within 48h
    var allRestocks = d.restocks;
    var suppressedKeys = new Set();
    allRestocks.forEach(function (e) {
      if (e.type === 'sold_out' && e.fast === true) {
        var key = e.product_url || e.product_name;
        if (!key) return;
        var eTime = Date.parse(e.detected_at);
        if (isNaN(eTime)) return;
        var hasReversal = allRestocks.some(function (o) {
          if (o.type !== 'new' && o.type !== 'restock') return false;
          var oKey = o.product_url || o.product_name;
          if (oKey !== key) return false;
          var oTime = Date.parse(o.detected_at);
          if (isNaN(oTime)) return false;
          return oTime > eTime && (oTime - eTime) <= 48 * 3600000;
        });
        if (hasReversal) suppressedKeys.add(key + '|' + eTime);
      }
    });

    var events = d.restocks.filter(function (e) {
      if (blipDropped.has(e)) return false;
      var t = Date.parse(e.detected_at);
      if (isNaN(t) || t < cutoff) return false;
      if (e.type === 'sold_out' && e.fast === true) {
        var key = e.product_url || e.product_name;
        if (key && suppressedKeys.has(key + '|' + t)) return false;
      }
      return true;
    });

    // Group by product_url || product_name
    var groups = {};
    events.forEach(function (e) {
      var key = e.product_url || e.product_name;
      if (!key) return;
      if (!groups[key]) groups[key] = [];
      groups[key].push(e);
    });

    var landed = [];
    var sold = [];

    var inStockUrls = {};
    Object.keys(d.stock_now || {}).forEach(function (wid) {
      var snap = d.stock_now[wid];
      (snap && Array.isArray(snap.items) ? snap.items : []).forEach(function (it) {
        if (it.product_url) inStockUrls[it.product_url] = true;
      });
    });

    Object.keys(groups).forEach(function (key) {
      var groupEvents = groups[key];
      // Sort by detected_at descending
      groupEvents.sort(function (a, b) {
        return Date.parse(b.detected_at) - Date.parse(a.detected_at);
      });
      var latest = groupEvents[0];
      var wasNew = groupEvents.some(function (e) { return e.type === 'new'; });
      var latestIsSold = latest.type === 'sold_out';
      var landEvents = groupEvents.filter(function (e) {
        return e.type === 'new' || e.type === 'restock';
      });
      var soldEvents = groupEvents.filter(function (e) {
        return e.type === 'sold_out';
      });
      var latestLand = landEvents.length ? landEvents[0] : null;
      var url = latest.product_url;

      var soldOutDurations = soldEvents
        .map(function (e) { return e.sold_out_in_ms; })
        .filter(function (v) { return typeof v === 'number' && isFinite(v) && v >= 0; });
      var minSoldOutMs = soldOutDurations.length > 0 ? Math.min.apply(null, soldOutDurations) : null;

      function minPriceOf(list) {
        var minPrice = null;
        list.forEach(function (e) {
          var amt = e.price && e.price.amount;
          if (typeof amt === 'number' && amt > 0) {
            if (minPrice === null || amt < minPrice) minPrice = amt;
          }
        });
        return minPrice;
      }

      var stock = !!(url && inStockUrls[url]);
      var landedEntry = null;

      function distinctVariantCount(list) {
        var seen = {};
        var n = 0;
        list.forEach(function (e) {
          var vn = e.product_name || '';
          if (!Object.prototype.hasOwnProperty.call(seen, vn)) { seen[vn] = true; n++; }
        });
        return n;
      }

      if (landEvents.length > 0) {
        landedEntry = {
          title: productTitle(latestLand),
          trpcOption: isTrpcWatch(latestLand) ? trpcVariantName(latestLand) : undefined,
          url: latestLand.product_url,
          maker_slug: latestLand.maker_slug,
          maker: latestLand.maker || null,
          watch_id: latestLand.watch_id,
          price: latestLand.price,
          detected_at: latestLand.detected_at,
          options: distinctVariantCount(landEvents),
          wasNew: wasNew,
          partial: false,
          fast: latestLand.fast === true,
          listed_at: latestLand.listed_at || null,
          source_url: latestLand.source_url || null,
          sold_out_in_ms: minSoldOutMs,
          min_price: minPriceOf(landEvents),
          kind: wasNew ? 'new' : 'back',
          partialSold: 0,
          soldAfter: false
        };
        if (stock) {
          var latestByVariant = {};
          groupEvents.forEach(function (e) {
            var vn = e.product_name || '';
            if (!Object.prototype.hasOwnProperty.call(latestByVariant, vn)) latestByVariant[vn] = e;
          });
          var partialSoldCount = 0;
          Object.keys(latestByVariant).forEach(function (vn) {
            if (latestByVariant[vn].type === 'sold_out') partialSoldCount++;
          });
          landedEntry.partialSold = partialSoldCount;
        }
        landed.push(landedEntry);
      }

      if (latestIsSold && !stock) {
        var g = {
          title: productTitle(latest),
          trpcOption: isTrpcWatch(latest) ? trpcVariantName(latest) : undefined,
          url: latest.product_url,
          maker_slug: latest.maker_slug,
          maker: latest.maker || null,
          watch_id: latest.watch_id,
          price: latest.price,
          detected_at: latest.detected_at,
          options: distinctVariantCount(soldEvents),
          wasNew: wasNew,
          partial: false,
          fast: latest.fast === true,
          listed_at: latest.listed_at || null,
          source_url: latest.source_url || null,
          sold_out_in_ms: minSoldOutMs,
          min_price: minPriceOf(soldEvents)
        };
        g.kind = 'sold';
        if (exactWindow(latest)) g.exactWindow = exactWindow(latest);
        sold.push(g);
        if (landedEntry) {
          landedEntry.soldAfter = true;
          landedEntry.sold_at = latest.detected_at;
          var soldAfterMs = Date.parse(latest.detected_at) - Date.parse(landedEntry.detected_at);
          landedEntry.sold_after_ms = soldAfterMs > 0 ? soldAfterMs : 0;
        }
      }
    });

    // Batch collapse: group fast sold entries by (watch_id || maker_slug) + '|' + detected_at
    var batchMap = {};
    sold.forEach(function (g) {
      if (g.fast) {
        var batchKey = (g.watch_id || g.maker_slug) + '|' + g.detected_at;
        if (!batchMap[batchKey]) batchMap[batchKey] = [];
        batchMap[batchKey].push(g);
      }
    });

    var toRemove = new Set();
    var toAdd = [];
    Object.keys(batchMap).forEach(function (batchKey) {
      var batch = batchMap[batchKey];
      if (batch.length > 10) {
        var first = batch[0];
        batch.forEach(function (g) { toRemove.add(g); });
        toAdd.push({
          kind: 'sold',
          fast: true,
          batch: true,
          batchCount: batch.length,
          batchUrls: batch.map(function (g) { return g.url; }),
          title: batch.length + ' pens listed & sold out',
          url: first.source_url || ('/makers/' + (first.maker_slug || first.maker) + '/'),
          maker_slug: first.maker_slug,
          maker: first.maker || null,
          watch_id: first.watch_id,
          detected_at: first.detected_at,
          options: 1,
          partial: false
        });
      }
    });

    if (toRemove.size > 0) {
      sold = sold.filter(function (g) { return !toRemove.has(g); });
      sold = sold.concat(toAdd);
    }

    // Sort each list newest first
    landed.sort(function (a, b) { return Date.parse(b.detected_at) - Date.parse(a.detected_at); });
    sold.sort(function (a, b) { return Date.parse(b.detected_at) - Date.parse(a.detected_at); });

    if (pairedFeed) return buildPairedFeed(d, events, sold);
    return { landed: landed, sold: sold };
  }

  function computeFeedGroups(d, nowMs) { return computeRecentGroups(d, nowMs, true); }

  function recentGroups() { return computeRecentGroups(data, Date.now()); }

  function renderHeadline(sold) {
    var el = document.getElementById('sw-headline');
    if (!el) return;
    var startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    var startMs = startOfToday.getTime();
    var best = null;
    var bestMs = null;
    for (var i = 0; i < sold.length; i++) {
      var g = sold[i];
      var t = Date.parse(g.detected_at);
      if (isNaN(t) || t < startMs) continue;
      var soldOutMs = g.sold_out_in_ms;
      if (typeof soldOutMs !== 'number' || !isFinite(soldOutMs) || soldOutMs < 0) continue;
      if (best === null || soldOutMs < bestMs) {
        best = g;
        bestMs = soldOutMs;
      }
    }
    if (!best) {
      el.hidden = true;
      return;
    }
    var fastHref = best.url || best.product_url || '/stock-watch/stats/';
    el.setAttribute('href', fastHref);
    if (/^https?:/.test(fastHref)) el.setAttribute('rel', 'noopener');
    el.innerHTML = '<span class="sw-fast-text"><span class="sw-fast-label">Fastest today</span><span class="sw-fast-name">' + escapeHtml(cleanPenTitle(best.title)) + '</span></span>' +
      '<span class="sw-fast-dur"><b>' + escapeHtml(formatDuration(best.sold_out_in_ms)) + '</b><span>sold out</span></span>';
    el.hidden = false;
  }

  // HTML for the top Selling fast headline cards (pure; exported for tests).
  function sellingFastTopHtml(cards) {
    return (cards || []).map(function (c) {
      var href = c.url || '/stock-watch/';
      return '<a class="sw-fast sw-fast--live" href="' + escapeHtml(href) + '"' + (/^https?:/.test(href) ? ' rel="noopener"' : '') + '>' +
        '<span class="sw-fast-text"><span class="sw-fast-label">Selling fast' + (c.maker ? ' \u00b7 ' + escapeHtml(c.maker) : '') + '</span>' +
        '<span class="sw-fast-name">' + escapeHtml(cleanPenTitle(c.title)) + '</span></span>' +
        '<span class="sw-fast-dur"><b>' + escapeHtml(String(c.currQty)) + '</b><span>left of ' + escapeHtml(String(c.startQty)) + '</span></span>' +
        '</a>';
    }).join('');
  }

  function renderSellingFastTop() {
    var host = document.getElementById('sw-selling-fast-top');
    if (!host) return;
    var liveCards = sellingFastCards;
    var historyCards = soldFastHistoryCards;
    if (document.querySelector('script[data-dropping-soon]')) {
      var stripNow = Date.now();
      historyCards = historyCards.filter(function (c) {
        var age = stripNow - Number(c.soldAtMs);
        if (!(age >= 0 && age <= 72 * 60 * 60 * 1000)) return false;
        if (!makerFilter || !makerFilter.ready || !makerFilter.onMap(c.maker)) return false;
        var wid = String(c.watch_id || '');
        var w = ((data && data.watch) || []).filter(function (x) { return x.id === wid; })[0];
        var snap = data && data.stock_now && data.stock_now[wid];
        return !/^private-/.test(wid) && !(w && (w.private || w.restricted)) && !(snap && (snap.private || snap.restricted));
      });
    }
    if (!liveCards.length && !historyCards.length) {
      host.innerHTML = '';
      host.hidden = true;
      return;
    }
    var allCards = liveCards.concat(historyCards);
    var track = host.querySelector('.sw-fast-track');
    var prevScroll = track ? track.scrollLeft : 0;
    var sameCount = track && track.children.length === allCards.length;
    var html;
    if (allCards.length === 1) {
      html = sellingFastTopHtml(liveCards) + soldFastHistoryHtml(historyCards);
    } else {
      html = '<div class="sw-fast-carousel">' +
        '<div class="sw-fast-track" tabindex="0" aria-label="Selling fast and recently sold fast">' +
        sellingFastTopHtml(liveCards) + soldFastHistoryHtml(historyCards) +
        '</div>' +
        '<div class="sw-fast-nav">' +
        '<button type="button" class="sw-fast-prev" aria-label="Previous">&#8249;</button>' +
        '<span class="sw-fast-count">1 / ' + allCards.length + '</span>' +
        '<button type="button" class="sw-fast-next" aria-label="Next">&#8250;</button>' +
        '</div>' +
        '</div>';
    }
    host.innerHTML = html;
    host.hidden = false;
    if (sameCount) {
      var newTrack = host.querySelector('.sw-fast-track');
      if (newTrack) newTrack.scrollLeft = prevScroll;
    }
    bindCarousel(host);
    host.dispatchEvent(new Event('sw-fast-refresh'));
  }

  function bindCarousel(host) {
    if (host.dataset.swFastCarouselBound === '1') return;
    host.dataset.swFastCarouselBound = '1';
    host.addEventListener('click', function (e) {
      var prevBtn = e.target.closest('.sw-fast-prev');
      var nextBtn = e.target.closest('.sw-fast-next');
      if (!prevBtn && !nextBtn) return;
      var track = host.querySelector('.sw-fast-track');
      if (!track) return;
      var cards = track.children;
      var n = cards.length;
      if (n <= 1) return;
      var rect = cards[0] ? cards[0].getBoundingClientRect() : { width: 0 };
      var cardWidth = rect.width + 8;
      if (prevBtn) track.scrollBy({ left: -cardWidth, behavior: 'smooth' });
      else if (nextBtn) track.scrollBy({ left: cardWidth, behavior: 'smooth' });
      setTimeout(updateCarouselButtons, 100);
    });
    // Scroll does not bubble; listen in the capture phase so re-rendered tracks are covered.
    host.addEventListener('scroll', updateCarouselButtons, true);
    host.addEventListener('sw-fast-refresh', updateCarouselButtons);
    updateCarouselButtons();

    function updateCarouselButtons() {
      var track = host.querySelector('.sw-fast-track');
      var nav = host.querySelector('.sw-fast-nav');
      if (!track || !nav) return;
      var cards = track.children;
      var n = cards.length;
      if (n <= 1) { nav.hidden = true; return; }
      nav.hidden = false;
      var prevBtn = nav.querySelector('.sw-fast-prev');
      var nextBtn = nav.querySelector('.sw-fast-next');
      var countEl = nav.querySelector('.sw-fast-count');
      var maxScroll = track.scrollWidth - track.clientWidth;
      if (prevBtn) prevBtn.disabled = track.scrollLeft <= 0;
      if (nextBtn) nextBtn.disabled = track.scrollLeft >= maxScroll - 1;
      var rect = cards[0] ? cards[0].getBoundingClientRect() : { width: 0 };
      var cardWidth = rect.width + 8;
      var idx = cardWidth > 0 ? Math.round(track.scrollLeft / cardWidth) : 0;
      if (idx < 0) idx = 0;
      if (idx >= n) idx = n - 1;
      if (countEl) countEl.textContent = (idx + 1) + ' / ' + n;
    }
  }

  function tagHtml(g, preorder) {
    if (g.kind === 'new') {
      return '<span class="sw-tag sw-tag-new">' + escapeHtml('\u2726 New' + (preorder ? ' on preorder' : '')) + '</span>';
    } else if (g.kind === 'back') {
      return '<span class="sw-tag sw-tag-back">' + escapeHtml('\u21ba Back in stock') + '</span>';
    } else { // sold
      var text = g.fast ? '\u2715 Sold out fast' : '\u2715 Sold out';
      var cls = g.fast ? 'sw-tag sw-tag-sold sw-tag-fast' : 'sw-tag sw-tag-sold';
      return '<span class="' + cls + '">' + escapeHtml(text) + '</span>';
    }
  }

  function retailerWatch(id) {
    return (data && data.watch || []).find(function (w) { return w.id === id && (w.retailer || !w.maker_slug); }) || null;
  }

  function shopSlugFor(g) {
    try {
      var m = typeof location !== 'undefined' && location.pathname ? location.pathname.match(/^\/(makers|retailers)\/([^\/]+)\//) : null;
      if (m) return m[2];
    } catch (e) {}
    var w = data && data.watch && data.watch.find(function (x) { return x.id === g.watch_id; });
    if (w && (w.retailer || !w.maker_slug)) return w.id;
    if (w && w.maker_slug) return w.maker_slug;
    return g.watch_id || makersOf(g) || 'unknown';
  }

  function pairedRestockTimeHtml(g) {
    if (g.exactWindow) return exactWindowHtml(g);
    var date = new Date(Date.parse(g.detected_at));
    var opts = { hour: 'numeric', minute: '2-digit' };
    var today = new Date();
    if (date.toDateString() !== today.toDateString()) {
      opts.month = 'short';
      opts.day = 'numeric';
    }
    return (g.kind === 'new' ? 'New ' : 'Restocked ') +
      '<time datetime="' + escapeHtml(g.detected_at) + '" title="' + escapeHtml(date.toLocaleString()) + '">' +
      escapeHtml(date.toLocaleString('en-US', opts)) + '</time> \u00b7 sold out in ' + formatDuration(g.sold_after_ms);
  }

  function rowHtml(g, opts) {
    opts = opts || {};
    var preorder = false;
    if (data && data.watch) {
      var watch = data.watch.find(function (w) { return w.id === g.watch_id; });
      preorder = isPreorder(watch, null) || !!(g && (g.preorder === true || /\bpre[\s-]?orders?\b/i.test(String(g.product_name || g.title || g.product || ''))));
    }
    var tag = tagHtml(g, preorder);
    if ((g.kind === 'new' || g.kind === 'back') && g.soldAfter) {
      tag = tag.replace('class="', 'class="sw-tag-dim ');
      if (g.serialGroup) {
        tag += ' <span class="sw-tag sw-tag-sold">\u2715 All sold out</span>';
      } else {
        tag += ' <span class="sw-tag sw-tag-sold">\u2715 Sold out in ' + formatDuration(g.sold_after_ms) + '</span>';
      }
    }
    var mk = makersOf(g);
    var rw = !g.maker_slug ? retailerWatch(g.watch_id) : null;
    var labelHtml = '';
    if (!opts.hideMaker && mk) {
      labelHtml = '<a class="sw-maker-label" href="/makers/' + escapeHtml(mk.toLowerCase()) + '/">' + escapeHtml(makerDisplayName(mk)) + '</a>';
    } else if (!opts.hideMaker && rw) {
      labelHtml = '<a class="sw-maker-label" href="' + escapeHtml(rw.private ? rw.url : '/retailers/' + rw.id + '/') + '"' + (rw.private ? ' rel="noopener"' : '') + '>' + escapeHtml(rw.label) + '</a> <span class="sw-retailer">' + (rw.private ? 'Restricted retailer' : 'Retailer') + '</span>';
    }
    var parts = [];

    // Price formatting
    var priceStr = priceText(g.price);
    var minPriceStr = g.min_price != null ? priceText({ amount: g.min_price, currency: g.price && g.price.currency || g.currency }) : null;
    if (g.serialGroup) {
      var groupPrice = '<span class="sw-price">';
      if (g.min_price != null) {
        groupPrice += (g.min_price === g.max_price ? priceText({ amount: g.min_price, currency: g.price && g.price.currency || g.currency }) : 'from ' + priceText({ amount: g.min_price, currency: g.price && g.price.currency || g.currency })) + ' \u00b7 ';
      }
      groupPrice += g.count + ' listings</span>';
      parts.push(groupPrice);
    } else if (g.options > 1) {
      if (minPriceStr) {
        parts.push('<span class="sw-price">from ' + minPriceStr + ' \u00b7 ' + g.options + ' options</span>');
      } else {
        parts.push('<span class="sw-price">' + g.options + ' options</span>');
      }
    } else if (priceStr) {
      parts.push('<span class="sw-price">' + priceStr + '</span>');
    }

    if (g.serialGroup && g.goneCount > 0 && g.goneCount < g.count) {
      parts.push('<span class="sw-partial">' + g.goneCount + ' sold out</span>');
    }
    if ((g.kind === 'new' || g.kind === 'back') && g.partialSold > 0) {
      parts.push('<span class="sw-partial">' + g.partialSold + (g.partialSold === 1 ? ' option' : ' options') + ' sold out</span>');
    }

    if (rw && mk) {
      parts.push('<a class="sw-at" href="' + escapeHtml(rw.private ? rw.url : '/retailers/' + rw.id + '/') + '">@ ' + escapeHtml(rw.label) + '</a>');
    }

    // Fast sold out: add "Listed ... · gone by next check" before time
    if (g.kind === 'sold' && g.fast && g.listed_at && !g.batch) {
      var listedDate = new Date(Date.parse(g.listed_at));
      var detectedDate = new Date(Date.parse(g.detected_at));
      if (!isNaN(listedDate.getTime()) && !isNaN(detectedDate.getTime())) {
        var sameDay = listedDate.toDateString() === detectedDate.toDateString();
        var shortTime = listedDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        var display = sameDay ? shortTime : listedDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' + shortTime;
        var fullTitle = listedDate.toLocaleString();
        parts.push('<span title="Listed ' + escapeHtml(fullTitle) + '">Listed ' + escapeHtml(display) + ' \u00b7 gone by next check</span>');
      }
    }

    if (g.kind === 'sold' && g.exactWindow) {
      parts.push(exactWindowHtml(g));
    } else if (g.kind === 'sold' && !g.fast && typeof g.sold_out_in_ms === 'number' && isFinite(g.sold_out_in_ms) && g.sold_out_in_ms >= 0) {
      if (g.sold_out_in_ms < 86400000) {
        parts.push('<span class="sw-sellfast">Sold out in ' + formatDuration(g.sold_out_in_ms) + '</span>');
      } else {
        parts.push('Sold out in ' + formatDuration(g.sold_out_in_ms));
      }
    }
    var qtyBadge = activityQtyHtml(g);
    if (qtyBadge) parts.push(qtyBadge);
    var timeStr = timeAgo(new Date(Date.parse(g.detected_at)));
    var timeHtml = '<time datetime="' + escapeHtml(g.detected_at) + '" title="' + escapeHtml(new Date(Date.parse(g.detected_at)).toLocaleString()) + '">' + escapeHtml(timeStr) + '</time>';
    if (g.pairedSoldOut && g.soldAfter && (g.kind === 'new' || g.kind === 'back')) {
      timeHtml = pairedRestockTimeHtml(g);
      tag = tagHtml(g, preorder).replace('class="', 'class="sw-tag-dim ');
    }
    parts.push(timeHtml);
    var meta = parts.join(' \u00b7 ');
    var rowClass = 'sw-row' + (g.kind === 'sold' ? ' is-sold' : '') + ((g.kind === 'new' || g.kind === 'back') && g.soldAfter ? ' is-gone' : '');
    var html = '<li class="' + rowClass + '">' +
      labelHtml +
      '<a class="sw-name" href="' + escapeHtml(g.url) + '" rel="noopener" data-shop="' + escapeHtml(shopSlugFor(g)) + '" data-product="' + escapeHtml(g.title || '') + '">' + escapeHtml(cleanPenTitle(g.title)) + '</a>' +
      '<p class="sw-meta">' + tag + ' ' + meta + '</p>' +
      '<span class="sw-chev" aria-hidden="true">&#8250;</span>' +
      '</li>';
    if (g.serialGroup) {
      html += '<li class="sw-more-li"><details class="sw-maker-more sw-serial"><summary>All ' + g.count + ' listings</summary><ul class="sw-list">';
      (g.items || []).forEach(function (member) {
        html += rowHtml(member && member.trpcOption ? Object.assign({}, member, { title: member.trpcOption }) : member, { hideMaker: true });
      });
      html += '</ul></details></li>';
    }
    return html;
  }

  // Stock Watch page only: same content as rowHtml, laid out as a shared pen card (pen-card.js).
  function cardRowHtml(g, opts) {
    opts = opts || {};
    var PC = (typeof PenCard !== 'undefined') ? PenCard : require('./pen-card.js');
    var preorder = false;
    if (data && data.watch) {
      var watch = data.watch.find(function (w) { return w.id === g.watch_id; });
      preorder = isPreorder(watch, null) || !!(g && (g.preorder === true || /\bpre[\s-]?orders?\b/i.test(String(g.product_name || g.title || g.product || ''))));
    }
    var tag = tagHtml(g, preorder);
    var gone = (g.kind === 'new' || g.kind === 'back') && g.soldAfter;
    if (gone) {
      tag = tag.replace('class="', 'class="sw-tag-dim ');
      tag += ' <span class="sw-tag sw-tag-sold">\u2715 ' + (g.serialGroup ? 'All sold out' : 'Sold out in ' + formatDuration(g.sold_after_ms)) + '</span>';
    }
    var mk = makersOf(g);
    var rw = !g.maker_slug ? retailerWatch(g.watch_id) : null;
    var meta = [];
    var makerHtml = '';
    var displayName = cleanPenTitle(g.title);
    if (!opts.hideMaker && mk) {
      makerHtml = '<a class="pen-card-maker" href="/makers/' + escapeHtml(mk.toLowerCase()) + '/">' + escapeHtml(makerDisplayName(mk)) + '</a>';
      displayName = cleanPenTitle(stripMakerName(g.title, makerDisplayName(mk)));
    } else if (!opts.hideMaker && rw) {
      makerHtml = '<a class="pen-card-maker" href="' + escapeHtml(rw.private ? rw.url : '/retailers/' + rw.id + '/') + '"' + (rw.private ? ' rel="noopener"' : '') + '>' + escapeHtml(rw.label) + '</a> <span class="sw-retailer">' + (rw.private ? 'Restricted retailer' : 'Retailer') + '</span>';
    } else if (opts.hideMaker && mk) {
      displayName = cleanPenTitle(stripMakerName(g.title, makerDisplayName(mk)));
    }
    if (rw && mk) {
      meta.push('<a class="sw-at" href="' + escapeHtml(rw.private ? rw.url : '/retailers/' + rw.id + '/') + '">@ ' + escapeHtml(rw.label) + '</a>');
    }
    var priceStr = priceText(g.price);
    var minPriceStr = g.min_price != null ? priceText({ amount: g.min_price, currency: g.price && g.price.currency || g.currency }) : null;
    var priceHtml = '';
    if (g.serialGroup) {
      if (g.min_price != null) priceHtml += (g.min_price === g.max_price ? priceText({ amount: g.min_price, currency: g.price && g.price.currency || g.currency }) : 'from ' + priceText({ amount: g.min_price, currency: g.price && g.price.currency || g.currency }));
      meta.push(g.count + ' listings');
    } else if (g.options > 1) {
      if (minPriceStr) priceHtml = 'from ' + minPriceStr;
      meta.push(g.options + ' options');
    } else if (priceStr) {
      priceHtml = priceStr;
    }
    if (g.serialGroup && g.goneCount > 0 && g.goneCount < g.count) {
      meta.push('<span class="sw-partial">' + g.goneCount + ' sold out</span>');
    }
    if ((g.kind === 'new' || g.kind === 'back') && g.partialSold > 0) {
      meta.push('<span class="sw-partial">' + g.partialSold + (g.partialSold === 1 ? ' option' : ' options') + ' sold out</span>');
    }
    if (g.kind === 'sold' && g.fast && g.listed_at && !g.batch) {
      var listedDate = new Date(Date.parse(g.listed_at));
      var detectedDate = new Date(Date.parse(g.detected_at));
      if (!isNaN(listedDate.getTime()) && !isNaN(detectedDate.getTime())) {
        var sameDay = listedDate.toDateString() === detectedDate.toDateString();
        var shortTime = listedDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        var display = sameDay ? shortTime : listedDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' + shortTime;
        meta.push('<span title="Listed ' + escapeHtml(listedDate.toLocaleString()) + '">Listed ' + escapeHtml(display) + ' \u00b7 gone by next check</span>');
      }
    }
    if (g.kind === 'sold' && g.exactWindow) {
      meta.push(exactWindowHtml(g));
    } else if (g.kind === 'sold' && !g.fast && typeof g.sold_out_in_ms === 'number' && isFinite(g.sold_out_in_ms) && g.sold_out_in_ms >= 0) {
      var dur = 'Sold out in ' + formatDuration(g.sold_out_in_ms);
      meta.push(g.sold_out_in_ms < 86400000 ? '<span class="sw-sellfast">' + dur + '</span>' : dur);
    }
    var qtyBadge = activityQtyHtml(g);
    if (qtyBadge) meta.push(qtyBadge);
    if (g.pairedSoldOut && gone) {
      meta.unshift(pairedRestockTimeHtml(g));
      tag = '';
    } else {
      meta.push('<time datetime="' + escapeHtml(g.detected_at) + '" title="' + escapeHtml(new Date(Date.parse(g.detected_at)).toLocaleString()) + '">' + escapeHtml(timeAgo(new Date(Date.parse(g.detected_at)))) + '</time>');
    }
    var out = g.kind === 'sold' || gone;
    return PC.html({
      state: out ? 'out' : 'in',
      cls: (g.kind === 'sold' ? 'is-sold' : '') + (gone ? ' is-gone' : ''),
      name: displayName,
      url: g.url,
      nameClass: 'sw-name',
      nameAttrs: ' data-shop="' + escapeHtml(shopSlugFor(g)) + '" data-product="' + escapeHtml(g.title || '') + '"',
      metaHtml: meta.join(' \u00b7 '),
      pillHtml: tag,
      priceHtml: priceHtml,
      makerHtml: makerHtml
    });
  }

  function listHtml(groups, cap, opts) {
    cap = cap || Infinity;
    var show = groups.slice(0, cap);
    var hidden = groups.slice(cap);
    var html = '<ul class="sw-list">';
    show.forEach(function (g) {
      html += rowHtml(g, opts);
    });
    html += '</ul>';
    if (hidden.length > 0) {
      html += '<details class="sw-more"><summary>Show ' + hidden.length + ' more</summary><ul class="sw-list">';
      hidden.forEach(function (g) {
        html += rowHtml(g, opts);
      });
      html += '</ul></details>';
    }
    return html;
  }

  // TRCPC: stacked deck under the grouped "Titanium bolt pens" card; opens on click to show each option as its own card.
  function trpcOptionsDeckHtml(g) {
    if (!g || !g.serialGroup || !isTrpcWatch(g) || !Array.isArray(g.items) || g.items.length < 2) return '';
    var n = g.items.length;
    var html = '<li class="sw-more-li sw-deck sw-deck-in ' + (n === 2 ? 'sw-deck-1' : 'sw-deck-2') + ' sw-edge1-in' + (n === 2 ? '' : ' sw-edge2-in') + '">';
    html += '<details class="sw-maker-more sw-deck-details"><summary><span class="sw-deck-label">+ ' + n + ' options</span><span class="sw-deck-hide">Hide ' + n + ' options</span><span class="sw-deck-chev" aria-hidden="true"></span></summary><ul class="sw-list pen-cards">';
    g.items.forEach(function (member) {
      html += cardRowHtml(member && member.trpcOption ? Object.assign({}, member, { title: member.trpcOption }) : member, { hideMaker: false });
    });
    html += '</ul></details></li>';
    return html;
  }

  function groupedListHtml(groups, cap, opts) {
    cap = cap || Infinity;
    var cards = !!(opts && opts.cards);
    var row = cards ? cardRowHtml : rowHtml;
    var ulCls = cards ? 'sw-list pen-cards' : 'sw-list';
    // Bucket by maker_slug || maker || watch_id || ''
    var buckets = [];
    var bucketMap = {};
    groups.forEach(function (g) {
      var key = makersOf(g) || g.watch_id || '';
      if (!bucketMap[key]) {
        bucketMap[key] = [];
        buckets.push(bucketMap[key]);
      }
      bucketMap[key].push(g);
    });

    var shown = buckets.slice(0, cap);
    var hidden = buckets.slice(cap);

    function renderBucket(bucket) {
      var first = bucket[0];
      var html = row(first, opts);
      if (cards) html += trpcOptionsDeckHtml(first);
      if (bucket.length > 1) {
        var rw = !makersOf(first) ? retailerWatch(first.watch_id) : null;
        var name = rw ? escapeHtml(rw.label) : escapeHtml(makersMap[makersOf(first)] || makersOf(first) || 'this shop');
        var n = bucket.length - 1;
        if (cards) {
          // Determine top card's displayed state
          var topIsOut = first.kind === 'sold' || ((first.kind === 'new' || first.kind === 'back') && first.soldAfter);
          // Count hidden items by displayed kind
          var counts = { new: 0, back: 0, sold: 0 };
          for (var i = 1; i < bucket.length; i++) {
            var g = bucket[i];
            var isOut = g.kind === 'sold' || ((g.kind === 'new' || g.kind === 'back') && g.soldAfter);
            if (isOut) counts.sold++;
            else if (g.kind === 'back') counts.back++;
            else counts.new++;
          }
          // Build label from non-zero counts in order: new, back, sold
          var parts = [];
          var firstPart = true;
          if (counts.new > 0) {
            parts.push('+ ' + counts.new + (firstPart ? ' more new' : ' new'));
            firstPart = false;
          }
          if (counts.back > 0) {
            parts.push((firstPart ? '+ ' : '') + counts.back + (firstPart ? ' more back in stock' : ' back in stock'));
            firstPart = false;
          }
          if (counts.sold > 0) {
            parts.push((firstPart ? '+ ' : '') + counts.sold + (firstPart ? ' more sold out' : ' sold out'));
            firstPart = false;
          }
          var label = parts.join(' \u00b7 ');
          var deckClass = topIsOut ? 'sw-deck-out' : 'sw-deck-in';
          var countClass = n === 1 ? 'sw-deck-1' : 'sw-deck-2';

          // Edge color classes based on hidden cards' colors
          var hiddenGreen = counts.new + counts.back;
          var hiddenRed = counts.sold;
          var edge1Class = '', edge2Class = '';
          if (n === 1) {
            edge1Class = hiddenRed > 0 ? 'sw-edge1-out' : 'sw-edge1-in';
          } else {
            if (hiddenGreen > 0 && hiddenRed === 0) {
              edge1Class = 'sw-edge1-in';
              edge2Class = 'sw-edge2-in';
            } else if (hiddenRed > 0 && hiddenGreen === 0) {
              edge1Class = 'sw-edge1-out';
              edge2Class = 'sw-edge2-out';
            } else {
              if (topIsOut) {
                edge1Class = 'sw-edge1-out';
                edge2Class = 'sw-edge2-in';
              } else {
                edge1Class = 'sw-edge1-in';
                edge2Class = 'sw-edge2-out';
              }
            }
          }
          var edgeClasses = edge1Class + (edge2Class ? ' ' + edge2Class : '');
          html += '<li class="sw-more-li sw-deck ' + deckClass + ' ' + countClass + ' ' + edgeClasses + '"><details class="sw-maker-more sw-deck-details"><summary><span class="sw-deck-label">' + label + '</span><span class="sw-deck-hide">Hide ' + n + ' more</span><span class="sw-deck-chev" aria-hidden="true"></span></summary><ul class="' + ulCls + '">';
          for (var i = 1; i < bucket.length; i++) {
            html += row(bucket[i], Object.assign({}, opts, { hideMaker: true }));
            html += trpcOptionsDeckHtml(bucket[i]);
          }
          html += '</ul></details></li>';
        } else {
          html += '<li class="sw-more-li"><details class="sw-maker-more"><summary>+ ' + n + ' more from ' + name + '</summary><ul class="' + ulCls + '">';
          for (var i = 1; i < bucket.length; i++) {
            html += row(bucket[i], Object.assign({}, opts, { hideMaker: true }));
          }
          html += '</ul></details></li>';
        }
      }
      return html;
    }

    var html = '<ul class="' + ulCls + '">';
    shown.forEach(function (bucket) {
      html += renderBucket(bucket);
    });
    html += '</ul>';
    if (hidden.length > 0) {
      html += '<details class="sw-more"><summary>Show ' + hidden.length + ' more</summary><ul class="' + ulCls + '">';
      hidden.forEach(function (bucket) {
        html += renderBucket(bucket);
      });
      html += '</ul></details>';
    }
    return html;
  }

  function earlyNote() {
    if (!data || !data.tracking_since) return '';
    var since = Date.parse(data.tracking_since);
    if (isNaN(since)) return '';
    var cutoff = Date.now() - RECENT_DAYS * 86400000;
    if (since > cutoff) {
      var date = new Date(since);
      return 'Tracking began ' + date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', so this list may be incomplete.';
    }
    return '';
  }

  function stockSummary() {
    if (!data) return '';
    var watchList = data.watch || [];
    var stockNow = data.stock_now || {};
    var totalInStock = 0;
    var preorderCount = 0;
    watchList.forEach(function (w) {
      var snap = stockNow[w.id] || {};
      var items = Array.isArray(snap.items) ? snap.items : [];
      var preorder = isPreorder(w, snap);
      var groups = groupByProduct(items);
      if (preorder) {
        preorderCount += groups.length;
      } else {
        groups.forEach(function (gg) { if (gg.preorder) preorderCount++; else totalInStock++; });
      }
    });
    var shops = watchList.length;
    var text = totalInStock + ' pens in stock';
    if (preorderCount) text += ' \u00b7 ' + preorderCount + ' on preorder';
    text += ' \u00b7 ' + shops + ' shops watched';
    return text;
  }

  if (typeof module === 'object' && module && module.exports) {
    module.exports = {
      computeRecentGroups: computeRecentGroups,
      pairRestockEvents: pairRestockEvents,
      computeFeedGroups: computeFeedGroups,
      modelKey: modelKey,
      modelDisplayTitle: modelDisplayTitle,
      groupSerialized: groupSerialized,
      rowHtml: rowHtml,
      tagHtml: tagHtml,
      groupedListHtml: groupedListHtml,
      cardRowHtml: cardRowHtml,
      formatDuration: formatDuration,
      escapeHtml: escapeHtml,
      sellingFastTopHtml: sellingFastTopHtml,
      sellingFastInfo: sellingFastInfo,
      _setState: function (d, mm) { data = d; makersMap = mm || {}; }
    };
    return;
  }

  // ---- Pens first: one Filter button, and "new since your last visit" ----
  // Visit rule: the last visit is kept on this device only (localStorage). The page saves the time you were
  // last here; if you come back within 30 minutes (a refresh, a quick switch away), it still counts as the
  // same visit and the "since" line keeps the same starting point. After 30+ minutes away, a new visit
  // starts and the line counts from the end of the previous visit.
  var VISIT_KEY = 'sw-last-visit';
  var VISIT_GAP_MS = 30 * 60000;
  var visit = null; // { since: ms|null, first: bool }
  var sinceOnly = false;
  var sinceInfo = null;

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  function initVisit() {
    var now = Date.now();
    var saved = null;
    try { saved = JSON.parse(lsGet(VISIT_KEY) || 'null'); } catch (e) { saved = null; }
    if (!saved || typeof saved.last !== 'number') {
      visit = { since: null, first: true };
      lsSet(VISIT_KEY, JSON.stringify({ last: now, since: null }));
      return;
    }
    var since = (typeof saved.since === 'number') ? saved.since : null;
    if (now - saved.last >= VISIT_GAP_MS) since = saved.last; // new visit: count from the end of the last one
    visit = { since: since, first: since === null };
    lsSet(VISIT_KEY, JSON.stringify({ last: now, since: since }));
  }
  function touchVisit() {
    if (!visit) return;
    lsSet(VISIT_KEY, JSON.stringify({ last: Date.now(), since: visit.since }));
  }

  function dayStart(ms) { var d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function sinceWhenText(since, now) {
    if (since < now - RECENT_DAYS * 86400000) return 'in the last 3 days';
    var days = Math.round((dayStart(now) - dayStart(since)) / 86400000);
    if (days <= 0) return 'since your last visit';
    if (days === 1) return 'since yesterday';
    if (days < 7) return 'since ' + new Date(since).toLocaleDateString(undefined, { weekday: 'long' });
    return 'in the last 3 days';
  }
  function pens(n) { return n + (n === 1 ? ' pen' : ' pens'); }

  // Landed entries (new + back in stock) after the previous visit. Sold-outs are never counted.
  function computeSince(landedAll) {
    if (!visit || visit.first || visit.since === null) return null;
    var now = Date.now();
    var from = Math.max(visit.since, now - RECENT_DAYS * 86400000);
    // Only pens that are still available now (not sold out since), and each pen once.
    var seenPen = {};
    var items = landedAll.filter(function (g) {
      if (!(Date.parse(g.detected_at) > from) || g.soldAfter) return false;
      var key = (g.watch_id || '') + '|' + (g.url || g.title || '');
      if (seenPen[key]) return false;
      seenPen[key] = true;
      return true;
    });
    var nNew = 0, nBack = 0;
    items.forEach(function (g) { if (g.kind === 'new') nNew++; else nBack++; });
    return { items: items, nNew: nNew, nBack: nBack, total: items.length, when: sinceWhenText(visit.since, now) };
  }

  function sinceText(info) {
    var t;
    if (info.nNew && info.nBack) t = pens(info.total) + ' new or back in stock ' + info.when;
    else if (info.nBack) t = info.total + (info.total === 1 ? ' pen' : ' pens') + ' back in stock ' + info.when;
    else t = pens(info.total) + ' new ' + info.when;
    return t;
  }

  function favFirst(list) {
    var favs = readFavorites();
    if (!favs.length) return list;
    var set = {};
    favs.forEach(function (s) { set[s] = true; });
    var a = [], b = [];
    list.forEach(function (g) { var mk = makersOf(g); (mk && set[String(mk).toLowerCase()] ? a : b).push(g); });
    return a.concat(b);
  }

  function renderSince(landedAll) {
    var box = document.getElementById('sw-since');
    if (!box) return null;
    var btn = document.getElementById('sw-since-btn');
    var x = document.getElementById('sw-since-x');
    var info = computeSince(landedAll);
    sinceInfo = info;
    if (!info) { box.hidden = true; sinceOnly = false; return null; }
    box.hidden = false;
    if (!info.total) {
      sinceOnly = false;
      box.classList.add('sw-since--quiet');
      btn.disabled = true;
      btn.textContent = 'Nothing new ' + info.when;
      btn.setAttribute('aria-pressed', 'false');
      x.hidden = true;
      return info;
    }
    box.classList.remove('sw-since--quiet');
    btn.disabled = false;
    btn.textContent = (sinceOnly ? '\u2713 ' : '') + sinceText(info) + (sinceOnly ? '' : ' \u203a');
    btn.setAttribute('aria-pressed', sinceOnly ? 'true' : 'false');
    x.hidden = !sinceOnly;
    return info;
  }

  function activeFilterCount() {
    var n = 0;
    if (swTab === 'in-stock') { if (swState.stockFilter !== 'all') n++; }
    else if (feedFilter !== 'all') n++;
    if (swState.sort !== 'default') n++;
    return n;
  }
  function updateFilterButton() {
    var btn = document.getElementById('sw-filter-btn');
    if (!btn) return;
    var n = activeFilterCount();
    btn.classList.toggle('is-active', n > 0);
    var badge = document.getElementById('sw-filter-n');
    if (badge) { badge.hidden = n === 0; badge.textContent = n ? String(n) : ''; }
    btn.setAttribute('aria-label', n ? 'Filter and sort, ' + n + ' active' : 'Filter and sort');
    var clr = document.getElementById('sw-filter-clear');
    if (clr) clr.hidden = n === 0;
  }

  function setupPensFirst() {
    var btn = document.getElementById('sw-filter-btn');
    var panel = document.getElementById('sw-filter-panel');
    if (btn && panel) {
      btn.addEventListener('click', function () {
        var open = panel.hidden;
        panel.hidden = !open;
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      panel.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); btn.focus(); }
      });
    }
    var clr = document.getElementById('sw-filter-clear');
    if (clr) {
      clr.addEventListener('click', function () {
        feedFilter = 'all';
        swState.stockFilter = 'all';
        swState.sort = 'default';
        try { sessionStorage.setItem(SORT_KEY, 'default'); } catch (e) {}
        var sortEl = document.getElementById('sw-sort');
        if (sortEl) sortEl.value = 'default';
        var chips = document.querySelectorAll('[data-sw-filter]');
        for (var i = 0; i < chips.length; i++) chips[i].setAttribute('aria-pressed', chips[i].getAttribute('data-sw-filter') === 'all' ? 'true' : 'false');
        render();
      });
    }
    var sb = document.getElementById('sw-since-btn');
    if (sb) sb.addEventListener('click', function () {
      if (sb.disabled) return;
      sinceOnly = !sinceOnly;
      render();
    });
    var sx = document.getElementById('sw-since-x');
    if (sx) sx.addEventListener('click', function () { sinceOnly = false; render(); });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') touchVisit(); });
    window.addEventListener('pagehide', touchVisit);
    setInterval(function () { if (document.visibilityState !== 'hidden') touchVisit(); }, 60000);
  }

  // UI elements
  var panel = document.getElementById('restocks-panel');
  var toggle = document.getElementById('restocks-toggle');
  var countEl = document.getElementById('restocks-count');
  var toggleSub = document.getElementById('restocks-toggle-sub');
  var body = document.getElementById('restocks-body');
  var list = document.getElementById('restocks-list');
  var emptyEl = document.getElementById('restocks-empty');
  var scrim = document.getElementById('restocks-scrim');
  var closeBtn = document.getElementById('restocks-close');
  var isCompact = list && list.getAttribute('data-view') === 'compact';

  // Page mode elements
  var swFeed = document.getElementById('sw-feed');
  var swStock = document.getElementById('sw-stock');
  var swNote = document.getElementById('sw-note');
  var feedFilter = 'all';

  // Maker mode element
  var makerRecent = document.getElementById('maker-stock-recent');

  var data = null;
  var rawData = null;
  var makersMap = {};

  // ---------- Restricted retailers (key-gated) ----------
  // push-ui.js fetches these from the push Worker only when the saved access key
  // unlocks them, then fires "mp:private-sources". They are merged into a copy of
  // the public data as retailer watches so In stock now, Just landed and Just
  // sold out show them like any other retailer. Nothing is stored or tracked.
  function privPrice(str) {
    var s = String(str || '');
    var m = /USD\s*([\d,]+(?:\.\d+)?)/.exec(s);
    if (m) return { amount: Number(m[1].replace(/,/g, '')), currency: 'USD' };
    m = /([A-Z]{3})\s*([\d,]+(?:\.\d+)?)/.exec(s);
    if (m) return { amount: Number(m[2].replace(/,/g, '')), currency: m[1] };
    return null;
  }
  function mergePrivate(json) {
    var srcs = window.MPPrivateSources;
    if (!json || !Array.isArray(srcs) || !srcs.length) return json;
    var d = Object.assign({}, json);
    d.watch = (Array.isArray(json.watch) ? json.watch : []).slice();
    d.stock_now = Object.assign({}, json.stock_now || {});
    d.restocks = (Array.isArray(json.restocks) ? json.restocks : []).slice();
    srcs.forEach(function (src) {
      if (!src || typeof src.slug !== 'string') return;
      var id = 'private-' + src.slug;
      var label = String(src.name || src.slug);
      d.watch.push({ id: id, maker_slug: null, retailer: true, private: true, anywhere: src.matchMakers === true, label: label, url: src.url, short: label.slice(0, 2).toUpperCase(), short_label: label });
      var items = Array.isArray(src.items) ? src.items : [];
      var avail = items.filter(function (it) { return it && it.available; });
      d.stock_now[id] = {
        label: label, maker_slug: null, retailer: true, private: true, url: src.url,
        in_stock: avail.length, total: items.length,
        changed_at: src.checkedAt ? new Date(src.checkedAt * 1000).toISOString() : null,
        items: avail.map(function (it) { return { name: it.title, url: it.url, product: it.title, product_url: it.url, price: privPrice(it.price) }; })
      };
      (Array.isArray(src.recent) ? src.recent : []).forEach(function (e) {
        if (!e || !e.type || !e.t) return;
        d.restocks.push({
          id: id + '-' + e.type + '-' + e.id + '-' + e.t, type: e.type, maker_slug: null, watch_id: id,
          product_name: e.title, product: e.title, product_url: e.url, source_url: src.url,
          detected_at: new Date(e.t * 1000).toISOString(), price: privPrice(e.price)
        });
      });
    });
    return d;
  }
  // The only place the page's data is set: merge private sources, apply the map-only policy, build maps.
  // Every load path (initial load, refresh, private sources) goes through here. If the policy isn't
  // loaded, nothing is shown (fail closed) rather than unfiltered items.
  function setPageData(json) {
    if (!makerFilter || !makerFilter.ready) throw new Error('Maker filter unavailable');
    data = makerFilter.filterData(mergePrivate(json));
    buildItemTsMap(data.restocks);
  }
  window.addEventListener('mp:private-sources', function () {
    if (!rawData) return;
    try { setPageData(rawData); } catch (err) { console.error('Failed to load restocks data:', err); return; }
    render();
  });
  var loaded = false;
  var lastCheckedIso = null;
  var lastCheckedDone = false;

  var lastFetchTime = 0;
  var isRefreshing = false;
  var REFRESH_STALE_MS = 90000;   // 90s
  var PERIODIC_MS = 300000;       // 5min
  var initialLoadStarted = false; // prevents duplicate fetch on visibilityreturn

  function fetchStockData(force) {
    if (isRefreshing) return;
    if (!force && Date.now() - lastFetchTime <= REFRESH_STALE_MS) return;
    isRefreshing = true;
    lastFetchTime = Date.now();
    var targets = document.querySelectorAll('[data-sw-checked]');
    for (var i = 0; i < targets.length; i++) {
      targets[i].textContent = 'Refreshing…';
      targets[i].classList.add('refreshing');
    }
    var url = RESTOCKS_URL + '&t=' + Date.now();
    fetch(url, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json().then(function (j) { j.__lastModified = res.headers.get('Last-Modified'); return j; });
      })
      .then(function (json) {
        restocksFileMs = restocksFreshMs(json.updated, json.__lastModified);
        rawData = json;
        setPageData(json);
        lastFetchTime = Date.now();
        loaded = true;
        render();
        isRefreshing = false;
        updateLastCheckedElements();
      })
      .catch(function (err) {
        console.error('Stock refresh failed:', err);
        isRefreshing = false;
        applyLastChecked();
      });
  }

  function checkAndRefresh() {
    if (isRefreshing) return;
    if (document.visibilityState !== 'visible') return;
    if (!initialLoadStarted) return;
    if (Date.now() - lastFetchTime > REFRESH_STALE_MS) fetchStockData(false);
  }

  function setRestocksOpen(open) {
    if (!toggle) return; // only on homepage where toggle exists

    var expanded = open;
    body.hidden = !expanded;
    toggle.setAttribute('aria-expanded', expanded);
    panel.classList.toggle('is-open', expanded);

    var isPhone = window.matchMedia('(max-width: 640px)').matches;

    if (expanded && isPhone) {
      if (scrim) scrim.hidden = false;
      document.body.classList.add('drops-sheet-open');
      body.setAttribute('role', 'dialog');
      body.setAttribute('aria-modal', 'true');
      body.setAttribute('aria-label', 'Stock Watch');
    } else {
      if (scrim) scrim.hidden = true;
      var dropsBodyEl = document.getElementById('drops-body');
      var dropsSheetOpen = dropsBodyEl && !dropsBodyEl.hidden && window.matchMedia('(max-width: 640px)').matches;
      if (!dropsSheetOpen) document.body.classList.remove('drops-sheet-open');
      body.removeAttribute('role');
      body.removeAttribute('aria-modal');
      body.removeAttribute('aria-label');
    }
  }

  function togglePanel() {
    var expanded = body.hidden;
    setRestocksOpen(expanded);
  }

  function closeDropsPanel() {
    var dropsBody = document.getElementById('drops-body');
    var dropsToggle = document.getElementById('drops-toggle');
    if (dropsBody && !dropsBody.hidden && dropsToggle) {
      dropsToggle.click();
    }
  }

  function scrollToHashSoon() {
    if (!location.hash || location.hash.length < 2) return;
    var id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch (e) { id = location.hash.slice(1); }
    id = WATCH_ID_ALIASES[id] || id;
    var parts = id.split('/');
    var shopId = parts[0];
    var makerKey = parts[1] || '';
    setTimeout(function () {
      var el = document.getElementById(shopId);
      // A merged maker with nothing in stock and no recent events has no entry on Stock Watch: open its maker page.
      if (!el && shopId === 'oz-machine-company' && location.pathname.indexOf('/stock-watch') === 0) {
        location.replace('/makers/oz-machine-company/');
        return;
      }
      var el = document.getElementById(shopId);
      if (el && el.classList.contains('restock-shop')) {
        var details = el.querySelector('details.restock-line-details');
        if (details) details.open = true;
        if (makerKey) {
          var mgs = el.querySelectorAll('details.sw-maker-group');
          for (var i = 0; i < mgs.length; i++) {
            if (mgs[i].getAttribute('data-key') === shopId + '/' + makerKey) mgs[i].open = true;
          }
        }
        el.scrollIntoView({ block: 'start' });
      }
    }, 0);
  }

  // Stock Watch tabs: Latest | In stock N | Stats. Latest and In stock switch the visible section.
  var swTab = 'latest';
  function setTab(tab, updateHash) {
    if (!swFeed || !swStock || !document.getElementById('sw-tabs')) return;
    swTab = tab === 'in-stock' ? 'in-stock' : 'latest';
    var latest = document.getElementById('latest');
    var stock = document.getElementById('in-stock');
    var drops = document.getElementById('drops');
    var searching = searchActive();
    // While searching, show both lists so search still covers everything.
    if (latest) latest.hidden = !searching && swTab !== 'latest';
    if (stock) stock.hidden = !searching && swTab !== 'in-stock';
    if (drops) drops.classList.toggle('sw-tab-hidden', !searching && swTab !== 'latest');
    var tabs = document.querySelectorAll('[data-sw-tab]');
    for (var i = 0; i < tabs.length; i++) {
      if (tabs[i].getAttribute('data-sw-tab') === swTab) tabs[i].setAttribute('aria-current', 'page');
      else tabs[i].removeAttribute('aria-current');
    }
    if (swTab === 'in-stock') {
      renderStockChips();
    } else {
      restoreLatestChips();
    }
    if (updateHash) {
      try { history.replaceState(null, '', swTab === 'in-stock' ? '#in-stock' : location.pathname + location.search); } catch (e) {}
    }
  }
  function tabFromHash() {
    var h = (location.hash || '').slice(1);
    if (h === 'in-stock') return 'in-stock';
    if (!h || h === 'latest' || h === 'landed' || h === 'sold' || h === 'drops') return 'latest';
    var id = h.split('/')[0];
    var el = document.getElementById(id);
    if (el && el.classList.contains('restock-shop')) return 'in-stock';
    if (el && el.classList.contains('pen-card--headline')) return 'in-stock';
    var els = document.querySelectorAll('#sw-stock [data-watch-id]');
    for (var i = 0; i < els.length; i++) {
      if (els[i].getAttribute('data-watch-id') === id) return 'in-stock';
    }
    return null;
  }

  // The Expand all / Collapse all button reads "Collapse all" only when every group in the stock list is open.
  function updateToggleAllLabel() {
    var btn = document.getElementById('sw-toggle-all');
    if (!btn || !swStock) return;
    var all = swStock.querySelectorAll('details');
    var anyClosed = false;
    for (var i = 0; i < all.length; i++) if (!all[i].open) anyClosed = true;
    btn.textContent = (all.length && !anyClosed) ? 'Collapse all' : 'Expand all';
  }


  // "At retailers": one row per public retailer, with how many of its pens (from map makers) are in stock.
  function retailerBrowseListHtml() {
    var stockNow = (data && data.stock_now) || {};
    var rows = ((data && data.watch) || []).filter(function (w) { return w && w.retailer && !w.private; }).map(function (w) {
      var items = (stockNow[w.id] && Array.isArray(stockNow[w.id].items)) ? stockNow[w.id].items : [];
      var makers = [];
      var seen = {};
      items.forEach(function (it) {
        var key = it.product_url || it.url || it.name;
        if (key) seen[key] = true;
        if (it.maker && makers.indexOf(it.maker) === -1) makers.push(it.maker);
      });
      var names = makers.map(function (slug) { return (makersInfo[slug] && makersInfo[slug].name) || slug; });
      var sub = names.slice(0, 2).join(', ') + (names.length > 2 ? ' + more' : '');
      var n = Object.keys(seen).length;
      return { id: w.id, label: w.label || w.id, sub: sub, n: n };
    }).sort(function (a, b) { return a.label.localeCompare(b.label); });
    if (!rows.length) return '<p class="restocks-empty">No retailers to show.</p>';
    return '<ul class="sw-retailer-list">' + rows.map(function (r) {
      return '<li><a class="sw-retailer-row" href="/retailers/' + escapeHtml(r.id) + '/"><span class="sw-retailer-main"><b>' + escapeHtml(r.label) + '</b>' +
        (r.sub ? '<small>' + escapeHtml(r.sub) + '</small>' : '') +
        '<small>' + r.n + (r.n === 1 ? ' pen' : ' pens') + ' in stock</small></span><span class="sw-retailer-arrow" aria-hidden="true">\u203a</span></a></li>';
    }).join('') + '</ul>';
  }


  // Retailer page: maker dropdown above the in-stock list.
  function setupRetailerPageFilter() {
    var main = document.querySelector('body.retailer-page main');
    if (!main || document.getElementById('rt-maker-filter')) return;
    var details = main.querySelector('.maker-stock-details');
    if (!details) return;
    var groups = details.querySelectorAll('.sw-maker-group[data-maker]');
    var cards = details.querySelectorAll('.pen-card[data-maker-slug]');
    var opts = [];
    var seen = {};
    function add(slug, name) {
      if (!slug || seen[slug]) return;
      seen[slug] = true;
      opts.push({ slug: slug, name: name || slug });
    }
    for (var i = 0; i < groups.length; i++) {
      var nm = groups[i].querySelector('.sw-mg-name');
      add(groups[i].getAttribute('data-maker'), nm ? nm.textContent.trim() : '');
    }
    for (var j = 0; j < cards.length; j++) {
      var mk = cards[j].querySelector('.pen-card-maker');
      add(cards[j].getAttribute('data-maker-slug'), mk ? mk.textContent.trim() : '');
    }
    if (opts.length < 2) return;
    opts.sort(function (a, b) { return a.name.localeCompare(b.name); });
    var sel = document.createElement('select');
    sel.id = 'rt-maker-filter';
    sel.className = 'rt-maker-filter';
    sel.setAttribute('aria-label', 'Filter by maker');
    sel.innerHTML = '<option value="">All makers</option>' + opts.map(function (o) {
      return '<option value="' + escapeHtml(o.slug) + '">' + escapeHtml(o.name) + '</option>';
    }).join('');
    sel.addEventListener('change', function () {
      var v = sel.value;
      details.open = true;
      for (var k = 0; k < groups.length; k++) {
        groups[k].hidden = !!v && groups[k].getAttribute('data-maker') !== v;
        if (v && !groups[k].hidden) groups[k].open = true;
      }
      if (!groups.length) {
        for (var m = 0; m < cards.length; m++) cards[m].hidden = !!v && cards[m].getAttribute('data-maker-slug') !== v;
      }
    });
    details.parentNode.insertBefore(sel, details);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupRetailerPageFilter);
  else setupRetailerPageFilter();

  function renderPageMode(groups) {
    var soldOutResult = null;
    // Sold out filter: replace in-stock decks with sold-out decks
    if (swState.stockFilter === 'sold') {
      var nowMs = Date.now();
      soldOutResult = buildSoldOutDecksHtml(nowMs);
      swStock.innerHTML = soldOutResult.html;
      renderStockChips();
      var heading = document.getElementById('stock-h');
      if (heading) {
        heading.textContent = 'Sold out · last 3 days';
        var note = document.querySelector('.sold-note');
        if (!note) {
          note = document.createElement('p');
          note.className = 'sold-note';
          note.textContent = 'Pens that sold out in the last 3 days, grouped by maker A–Z, most recently sold out first.';
          heading.parentNode.insertBefore(note, heading.nextSibling);
        }
      }
    }
    var heading = document.getElementById('stock-h');
    if (heading && swState.stockFilter !== 'sold') {
      heading.textContent = 'In stock now';
      var existing = heading.nextElementSibling;
      if (existing && existing.classList.contains('sold-note')) existing.remove();
    }
    var favs = readFavorites();
    var hasFavs = favs.length > 0;

    // Favorites toggle button
    var favToggle = document.getElementById('sw-fav-toggle');
    if (favToggle) {
      if (!hasFavs) {
        favToggle.hidden = true;
      } else {
        favToggle.hidden = false;
        favToggle.textContent = '\u2605 Favorites (' + favs.length + ')';
        favToggle.setAttribute('aria-pressed', favOnly ? 'true' : 'false');
      }
    }

    // Apply favorites filter
    var landed = byFav(groups.landed);
    var sold = byFav(groups.sold);

    // Search filter for the landed and sold feeds (text: title + maker name + shop label)
    var tokens = queryTokens();
    swFuzzy.feed = null;
    swFuzzy.stock = null;
    if (searchActive()) {
      var feedText = function (g) {
        var shop = '';
        (data && data.watch || []).forEach(function (w) { if (w.id === g.watch_id) shop = w.label || ''; });
        var mk = makersOf(g);
        return g.title + ' ' + (mk ? makerDisplayName(mk) + ' ' + mk : '') + ' ' + shop;
      };
      if (fuzzyOn()) {
        // Exact and close matches are decided over both feeds together (New/Sold chips apply after).
        var feedCands = [];
        landed.concat(sold).forEach(function (g) {
          var lvl = searchLevel(g, feedText(g));
          if (lvl) feedCands.push({ g: g, lvl: lvl });
        });
        var fp = pickSearchMatches(feedCands);
        swFuzzy.feed = fp;
        landed = landed.filter(function (g) { return fp.list.indexOf(g) !== -1; });
        sold = sold.filter(function (g) { return fp.list.indexOf(g) !== -1; });
      } else {
        var feedMatch = function (g) { return matchesTokens(feedText(g), tokens); };
        landed = landed.filter(feedMatch);
        sold = sold.filter(feedMatch);
      }
    }

    // "New since your last visit": count the same landed entries the feed shows (after favorites/search).
    var sinceRes = renderSince(landed);
    if (sinceOnly && sinceRes && sinceRes.total && !searchActive() && swTab === 'latest') {
      var sinceSet = sinceRes.items;
      landed = landed.filter(function (g) { return sinceSet.indexOf(g) !== -1; });
      sold = [];
    }

    landed = groupSerialized(landed);
    sold = groupSerialized(sold);

    // Note
    var note = earlyNote();
    if (swNote) {
      swNote.textContent = note;
      swNote.hidden = !note;
    }

    // Merged feed
    var soldLanded = landed.filter(function (g) { return g.pairedSoldOut && g.soldAfter; });
    var feed = (feedFilter === 'sold' ? soldLanded : landed).concat(feedFilter === 'new' ? [] : sold);
    feed.sort(function (a, b) { return Date.parse(b.detected_at) - Date.parse(a.detected_at); });
    if (sinceOnly && sinceRes && sinceRes.total) feed = favFirst(feed);
    if (swFeed) {
      if (feed.length > 0) {
        swFeed.innerHTML = groupedListHtml(feed, SHOW_CAP, { cards: true });
      } else {
        var msg;
        if (tokens.length) {
          msg = fuzzyOn() ? 'No matches in the last 3 days.' : 'No matches in this section.';
        } else if (favOnly && hasFavs) {
          msg = 'No activity from your favorite makers in the last 3 days.';
        } else if (feedFilter === 'sold') {
          msg = 'No sell-outs in the last 3 days.';
        } else {
          msg = 'Nothing new in the last 3 days. Checked every 15 minutes.';
        }
        swFeed.innerHTML = '<p class="restocks-empty">' + escapeHtml(msg) + '</p>';
      }
    }
    var dropsSec = document.getElementById('drops');
    if (dropsSec) dropsSec.classList.toggle('sw-filter-hidden', feedFilter === 'sold');

    // Chip counts
    var stockCountEl = document.querySelector('[data-sw-count="stock"]');

    // Stock summary per shop
    if (swStock && data) {
      var watchList = data.watch || [];
      var stockNow = data.stock_now || {};
      var filteredWatchList;
      if (favOnly && hasFavs) {
        var favs = readFavorites();
        var favSet = {};
        favs.forEach(function (s) { favSet[s] = true; });
        filteredWatchList = watchList.filter(function (w) {
          if (w.maker_slug && favSet[w.maker_slug.toLowerCase()]) return true;
          if (isRetailerRow(w)) {
            var snap = stockNow[w.id] || {};
            var items = Array.isArray(snap.items) ? snap.items : [];
            return items.some(function (item) {
              return item.maker && favSet[item.maker.toLowerCase()];
            });
          }
          return false;
        });
      } else {
        filteredWatchList = byFav(watchList);
      }
      computeSellingFast();
      if (swState.stockFilter === 'retailers') {
        swStock.innerHTML = retailerBrowseListHtml();
        renderStockChips();
      } else if (swState.stockFilter !== 'sold') {
        var built = buildMakerDecksHtml(filteredWatchList, stockNow, hasFavs);
        if (stockCountEl) stockCountEl.textContent = String(built.models);
        var searching = tokens.length > 0;
        if (favOnly && hasFavs && filteredWatchList.length === 0) {
        swStock.innerHTML = '<p class="restocks-empty">None of your favorite makers are watched yet.</p>';
      } else if (built.decks === 0) {
        if (searching) {
          swStock.innerHTML = '<p class="restocks-empty">No pens match \u201c' + escapeHtml(swState.q) + '\u201d.</p>' +
            '<p class="sw-empty-actions"><button type="button" class="sw-linkbtn" data-sw-clear>Clear search</button></p>' +
            (favOnly && hasFavs ? '<p class="restocks-empty">Favorites is on. Turn it off to search all makers.</p>' : '');
        } else {
          var emptyMsg = preorderActive(filteredWatchList, stockNow) ? 'Nothing on preorder right now.' : 'Nothing in stock right now.';
          swStock.innerHTML = '<p class="restocks-empty">' + escapeHtml(emptyMsg) + '</p>';
        }
      } else {
        swStock.innerHTML = built.html;
        mfApplyAllFilters();
        renderStockChips();
      }
      var resultEl = document.getElementById('sw-result');
      if (resultEl) {
        var resultText = '';
        if (searching) {
          resultText = built.models === 0 ? 'No matches' : built.models + (built.models === 1 ? ' model' : ' models') + ' in ' + built.decks + (built.decks === 1 ? ' maker' : ' makers');
        }
        resultEl.textContent = resultText;
        resultEl.hidden = !resultText;
      }
    } else {
      // Sold out filter active: keep In stock tab count showing the in-stock total
      var totalInStock = buildMakerDecksHtml(filteredWatchList, stockNow, hasFavs).models;
      if (stockCountEl) stockCountEl.textContent = String(totalInStock);
      renderStockChips();
      var searching = tokens.length > 0;
      var resultEl = document.getElementById('sw-result');
      if (resultEl) {
        var resultText = '';
        if (searching && soldOutResult) {
          resultText = soldOutResult.models === 0 ? 'No matches' : soldOutResult.models + (soldOutResult.models === 1 ? ' model' : ' models') + ' in ' + soldOutResult.decks + (soldOutResult.decks === 1 ? ' maker' : ' makers');
        }
        resultEl.textContent = resultText;
        resultEl.hidden = !resultText;
      }
    }
    updateToggleAllLabel();
    updateFastChip();
    updateFilterButton();
    }
    if (fuzzyOn()) renderSearchNote();
    computeSellingFast();
    computeSoldFastHistory();
    renderSellingFastTop();
    setTab(swTab, false);
  }

  // Plain note above the results when close (typo) matches are shown, and a clear no-results message.
  function quotedQuery() {
    return '\u201c' + String(swState.q || '').replace(/^\s+|\s+$/g, '') + '\u201d';
  }
  function fuzzyNoteText(p) {
    if (!p || !p.fuzzy) return '';
    if (p.exact === 0) return 'No exact match for ' + quotedQuery() + '. Showing close matches.';
    return 'Also showing close matches for ' + quotedQuery() + '.';
  }
  function renderSearchNote() {
    var el = document.getElementById('sw-search-note');
    if (!el) return;
    var text = '';
    if (searchActive()) {
      var parts = [];
      var latest = document.getElementById('latest');
      var stock = document.getElementById('in-stock');
      var f = swFuzzy.feed, st = swFuzzy.stock;
      var feedShown = f ? f.list.length : 0;
      var stockShown = st ? st.list.length : 0;
      if (f && f.fuzzy) parts.push(fuzzyNoteText(f));
      if (st && st.fuzzy && fuzzyNoteText(st) !== parts[0]) parts.push(fuzzyNoteText(st));
      text = parts.join(' ');
      var price = fuzzyParsed().price;
      if (price && (feedShown || stockShown)) {
        text += (text ? ' ' : '') + 'Price ' + price.label + ', in each pen\u2019s listed currency.';
      }
      if (!feedShown && !stockShown) {
        text = 'No pens match ' + quotedQuery() + '. Check the spelling, or try fewer words or a maker name.';
      }
    }
    el.textContent = text;
    el.hidden = !text;
    // The note already says nothing matched, so drop the repeated "No matches" line above it.
    var resultEl = document.getElementById('sw-result');
    if (resultEl && text && resultEl.textContent === 'No matches') resultEl.hidden = true;
  }

  function renderHomepageMode(groups) {
    if (!panel || !list) return;

    var favs = readFavorites();
    var hasFavs = favs.length > 0;

    // Apply favorites filter
    var landed = byFav(groups.landed);
    var sold = byFav(groups.sold);

    landed = groupSerialized(landed);
    sold = groupSerialized(sold);

    // Count badge
    if (countEl) {
      if (landed.length > 0) {
        countEl.textContent = landed.length;
        countEl.hidden = false;
      } else {
        countEl.hidden = true;
      }
    }

    // Toggle subtitle
    if (toggleSub) {
      toggleSub.textContent = landed.length + ' landed \u00b7 ' + sold.length + ' sold out \u00b7 3d';
      toggleSub.hidden = false;
    }

    // Panel body
    var html = '';
    var note = earlyNote();
    if (note) {
      html += '<p class="restocks-empty">' + escapeHtml(note) + '</p>';
    }

    // Favorites chip button in sheet
    if (hasFavs) {
      html += '<button type="button" class="sw-chip sw-chip-fav" data-sw-fav-sheet aria-pressed="' + (favOnly ? 'true' : 'false') + '">\u2605 Favorites (' + favs.length + ')</button>';
    }

    html += '<h3 class="drops-group-label">Just landed</h3>';
    if (landed.length > 0) {
      html += groupedListHtml(landed, SHEET_LANDED);
    } else {
      var msg = favOnly && hasFavs
        ? 'No activity from your favorite makers in the last 3 days.'
        : 'Nothing new in the last 3 days. Checked every 15 minutes.';
      html += '<p class="restocks-empty">' + escapeHtml(msg) + '</p>';
    }

    html += '<h3 class="drops-group-label">Just sold out</h3>';
    if (sold.length > 0) {
      html += groupedListHtml(sold, SHEET_SOLD);
    } else {
      var msg = favOnly && hasFavs
        ? 'No activity from your favorite makers in the last 3 days.'
        : 'No sell-outs in the last 3 days.';
      html += '<p class="restocks-empty">' + escapeHtml(msg) + '</p>';
    }

    html += '<p class="restocks-empty">' + escapeHtml(stockSummary()) + '</p>';
    html += '<p class="restocks-empty sw-checked" data-sw-checked>Checked every 15 minutes</p>';

    list.innerHTML = html;
    panel.hidden = false;
    applyLastChecked();
  }

  function renderMakerMode(groups) {
    if (!makerRecent) return;
    var makerSlug = makerRecent.getAttribute('data-maker');
    var watchId = makerRecent.getAttribute('data-watch');
    if (!makerSlug && !watchId) return;

    // Combine landed and sold for this maker, sort by detected_at desc
    var landedGoneUrls = {};
    groups.landed.forEach(function (g) {
      if (g.soldAfter && g.url && !g.feedEvent) landedGoneUrls[g.url] = true;
    });
    var soldFiltered = groups.sold.filter(function (g) {
      if (g.url && landedGoneUrls[g.url]) return false;
      if (g.batch && g.batchUrls && g.batchUrls.length && g.batchUrls.every(function (u) { return landedGoneUrls[u]; })) return false;
      return true;
    });
    var all = groups.landed.concat(soldFiltered).filter(function (g) {
      return watchId ? g.watch_id === watchId : makersOf(g) === makerSlug;
    }).sort(function (a, b) {
      return Date.parse(b.detected_at) - Date.parse(a.detected_at);
    });

    all = groupSerialized(all);

    if (all.length > 0) {
      makerRecent.innerHTML = listHtml(all, SHOW_CAP, { hideMaker: true });
    } else {
      makerRecent.innerHTML = '<p class="restocks-empty">No changes in the last 3 days.</p>';
    }
  }

  function render() {
    if (!loaded) return;
    var groups = recentGroups();

    // Decide mode
    if (swFeed && swStock && swNote) {
      renderPageMode(computeFeedGroups(data, Date.now()));
    } else if (toggle && isCompact) {
      renderHomepageMode(groups);
    } else if (makerRecent) {
      renderMakerMode(computeFeedGroups(data, Date.now()));
    }
    // If none of the above, we still have data loaded for API (forMaker, etc.)
    if (!(swFeed && swStock && swNote) && document.getElementById('sw-headline')) {
      // Stats page: the "Fastest today" headline (and Selling fast cards) moved here from Stock Watch.
      renderHeadline(groups.sold);
      computeSellingFast();
      computeSoldFastHistory();
      renderSellingFastTop();
    }
  }

  // Pages without the alerts bell (push-ui.js) load restricted retailers themselves.
  function loadPrivateIfNoBell() {
    if (document.getElementById('alerts-toggle')) return;
    var code = '';
    try { code = localStorage.getItem('machinedpens-push-access-code') || ''; } catch (e) {}
    if (!code) return;
    fetch('https://stock-watch-push.machinedpens.workers.dev/private/sources', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
      body: JSON.stringify({ accessCode: code })
    }).then(function (res) { return res.ok ? res.json() : null; }).then(function (j) {
      var list = j && Array.isArray(j.sources) ? j.sources : [];
      if (!list.length) return;
      window.MPPrivateSources = list;
      try { window.dispatchEvent(new CustomEvent('mp:private-sources', { detail: list })); } catch (e) {}
    }).catch(function () {});
  }

  // Deep link handling for alerts: ?pen=<product url> (single-item / fast alerts, rewritten by sw.js) and #shop hashes.
  var deepLinkHandled = null;
  function openAncestors(el) {
    var d = el && el.parentElement ? el.parentElement.closest('details') : null;
    while (d) { d.open = true; d = d.parentElement ? d.parentElement.closest('details') : null; }
  }
  function handleDeepLink() {
    if (!swFeed || !swStock) return; // only on Stock Watch page
    if (!loaded) return;
    var penUrl = null;
    try { penUrl = new URLSearchParams(location.search).get('pen'); } catch (e) {}
    var hash = (location.hash || '').slice(1);
    var key = (penUrl || '') + '|' + hash;
    if (deepLinkHandled === key) return;
    deepLinkHandled = key;
    if (penUrl && findAndHighlightPen(penUrl)) return;
    if (hash) {
      var id = WATCH_ID_ALIASES[hash.split('/')[0]] || hash.split('/')[0];
      var shopEl = document.getElementById(id);
      var isHeadline = shopEl && shopEl.classList.contains('pen-card--headline');
      var isShop = shopEl && shopEl.classList.contains('restock-shop');
      var retailerEl = findStockWatchEl(id);
      if (isShop || isHeadline || retailerEl) setTab('in-stock', false);
      scrollToHashSoon();
      setTimeout(function () { highlightHashTarget(hash); }, 0);
    }
  }

  function normPenUrl(u) {
    try {
      var h = new URL(u, location.origin).href;
      return h.charAt(h.length - 1) === '/' ? h.slice(0, -1) : h;
    } catch (e) { return String(u || ''); }
  }
  function findPenCard(container, target) {
    if (!container) return null;
    var links = container.querySelectorAll('li.pen-card a[href]');
    for (var i = 0; i < links.length; i++) {
      if (normPenUrl(links[i].href) === target) return links[i].closest('li.pen-card');
    }
    return null;
  }
  function findAndHighlightPen(penUrl) {
    var target = normPenUrl(penUrl);
    var card = findPenCard(swFeed, target);
    if (card) {
      setTab('latest', false);
      openAncestors(card);
      highlightCard(card);
      return true;
    }
    card = findPenCard(swStock, target);
    if (card) {
      setTab('in-stock', false);
      openAncestors(card);
      highlightCard(card);
      return true;
    }
    return false; // not shown (e.g. hidden by the maker filter, or older than 3 days and sold out)
  }

  function highlightCard(card) {
    if (!card) return;
    card.classList.add('pen-card-alert');
    try { card.scrollIntoView({ block: 'center' }); } catch (e) { card.scrollIntoView(); }
    setTimeout(function () { card.classList.remove('pen-card-alert'); }, 4000);
  }

  // Safe lookup of an In stock element by watch id (the hash may contain selector characters).
  function findStockWatchEl(id) {
    if (!swStock) return null;
    var els = swStock.querySelectorAll('[data-watch-id]');
    for (var i = 0; i < els.length; i++) {
      if (els[i].getAttribute('data-watch-id') === id) return els[i];
    }
    return null;
  }

  function highlightHashTarget(hash) {
    var parts = hash.split('/');
    var id = parts[0];
    var el = document.getElementById(id);
    if (el && el.classList.contains('pen-card--headline')) {
      openAncestors(el);
      el.classList.add('sw-alert-flash');
      setTimeout(function () { el.classList.remove('sw-alert-flash'); }, 4000);
      el.scrollIntoView({ block: 'start' });
      return;
    }
    var target = findStockWatchEl(id);
    if (target) {
      var details = target.closest('details.sw-maker-more');
      if (details) {
        openAncestors(details);
        details.open = true;
      }
      target.classList.add('sw-alert-flash');
      setTimeout(function () { target.classList.remove('sw-alert-flash'); }, 4000);
      target.scrollIntoView({ block: 'start' });
      return;
    }
    el = document.getElementById(id);
    if (!el || !el.classList.contains('restock-shop')) return;
    var target2 = el;
    if (parts[1]) {
      var mgs = el.querySelectorAll('details.sw-maker-group');
      for (var i = 0; i < mgs.length; i++) {
        if (mgs[i].getAttribute('data-key') === id + '/' + parts[1]) { target2 = mgs[i]; break; }
      }
    }
    target2.classList.add('sw-alert-flash');
    setTimeout(function () { target2.classList.remove('sw-alert-flash'); }, 4000);
  }


  // ---- Fuzzy search UI: clear button and suggestions (same behaviour as the Maker Map search) ----
  var swSuggest = { items: [], index: -1, index_: null, indexData: null };
  function makerOnMap(slug) {
    if (!slug) return false;
    return Object.prototype.hasOwnProperty.call(makersMap, slug);
  }
  function suggestIndex() {
    if (swSuggest.indexData === data && swSuggest.index_) return swSuggest.index_;
    var makers = {};
    var pens = [];
    var seenPen = {};
    function makerEntry(slug) {
      if (!makers[slug]) makers[slug] = { slug: slug, name: makerDisplayName(slug), stock: 0, any: 0, doc: null };
      return makers[slug];
    }
    var watchById = {};
    (data && data.watch || []).forEach(function (w) { watchById[w.id] = w; });
    Object.keys(data && data.stock_now || {}).forEach(function (id) {
      var w = watchById[id] || {};
      var snap = data.stock_now[id] || {};
      var items = Array.isArray(snap.items) ? snap.items : [];
      var isRetailer = !!(w.retailer || !w.maker_slug);
      var groups = groupRetailerModels(groupByProduct(items), isRetailer);
      groups.forEach(function (g) {
        var slug = g.maker || w.maker_slug || '';
        if (!makerOnMap(slug)) return;
        var m = makerEntry(slug);
        m.stock++;
        var price = groupPriceText(g);
        pens.push({ kind: 'stock', title: g.product, maker: slug, makerName: m.name, url: g.url, price: price, g: g,
          text: g.product + ' ' + m.name + ' ' + slug + ' ' + (g.brand || '') + ' ' + (w.label || '') });
      });
    });
    var recent = computeRecentGroups(data, Date.now());
    [['latest', recent.landed], ['sold', recent.sold]].forEach(function (pair) {
      (pair[1] || []).forEach(function (g) {
        var slug = makersOf(g) || '';
        if (!makerOnMap(slug)) return;
        var url = g.product_url || g.url || '';
        var key = slug + '|' + normPenUrl(url || g.title);
        if (seenPen[key]) return;
        seenPen[key] = true;
        var m = makerEntry(slug);
        pens.push({ kind: pair[0], title: g.title, maker: slug, makerName: m.name, url: url, price: g.price ? priceText(g.price) : '', g: g,
          text: soldGroupText(g) });
      });
    });
    Object.keys(makers).forEach(function (slug) {
      var m = makers[slug];
      m.doc = StockSearch.prep(m.name + ' ' + slug.replace(/-/g, ' '));
    });
    pens.forEach(function (p) {
      p.doc = StockSearch.prep(p.text);
      p.doc.price = priceRangeOf(p.g);
      p.key = p.maker + '|' + StockSearch.norm(p.title);
    });
    // A pen in stock and in the feed: keep the in-stock one.
    var byKey = {}, out = [];
    pens.forEach(function (p) {
      if (byKey[p.key] != null) {
        if (p.kind === 'stock' && out[byKey[p.key]].kind !== 'stock') out[byKey[p.key]] = p;
        return;
      }
      byKey[p.key] = out.length;
      out.push(p);
    });
    swSuggest.index_ = { makers: Object.keys(makers).map(function (k) { return makers[k]; }), pens: out };
    swSuggest.indexData = data;
    return swSuggest.index_;
  }
  // Some shop feeds put the literal word "undefined" in front of a title; don't show it.
  function cleanSuggestTitle(t) {
    var out = String(t || '').replace(/^undefined\s*[-:–]?\s*/i, '').replace(/^\s+|\s+$/g, '');
    return out || String(t || '');
  }
  function buildSuggestions(q) {
    var parsed = StockSearch.parseQuery(q);
    if (parsed.empty) return [];
    var idx = suggestIndex();
    // Favorites on: suggest only favorite makers and their pens, like the lists below.
    var favSet = null;
    if (favOnly) {
      var favs = readFavorites();
      if (favs.length) { favSet = {}; favs.forEach(function (f) { favSet[String(f).toLowerCase()] = true; }); }
    }
    function favOk(slug) { return !favSet || favSet[String(slug || '').toLowerCase()] === true; }
    var items = [];
    if (parsed.terms.length) {
      var mc = [];
      idx.makers.forEach(function (m) {
        if (!favOk(m.slug)) return;
        var lvl = StockSearch.matchDoc(m.doc, { terms: parsed.terms, price: null, empty: false });
        if (lvl) mc.push({ g: m, lvl: lvl });
      });
      var mp = pickSearchMatches(mc);
      mp.list.sort(function (a, b) {
        var ea = mp.exactItems.indexOf(a) !== -1 ? 0 : 1, eb = mp.exactItems.indexOf(b) !== -1 ? 0 : 1;
        if (ea !== eb) return ea - eb;
        if (a.stock !== b.stock) return b.stock - a.stock;
        return a.name.localeCompare(b.name);
      });
      mp.list.slice(0, 4).forEach(function (m) { items.push({ kind: 'maker', m: m }); });
    }
    var pc = [];
    idx.pens.forEach(function (p) {
      if (!favOk(p.maker)) return;
      var lvl = StockSearch.matchDoc(p.doc, parsed);
      if (lvl) pc.push({ g: p, lvl: lvl });
    });
    var pp = pickSearchMatches(pc);
    var pens = pp.list;
    // In-stock pens first, then recent activity.
    pens = pens.filter(function (p) { return p.kind === 'stock'; }).concat(pens.filter(function (p) { return p.kind !== 'stock'; }));
    pens.slice(0, 6).forEach(function (p) { items.push({ kind: 'pen', p: p }); });
    return items;
  }
  function hideSwSuggestions() {
    var list = document.getElementById('sw-suggest');
    var input = document.getElementById('sw-q');
    swSuggest.index = -1;
    swSuggest.items = [];
    if (list) { list.hidden = true; list.innerHTML = ''; }
    var noteEl = document.getElementById('sw-search-note');
    if (noteEl) noteEl.classList.remove('sw-note-covered');
    if (input) {
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }
  }
  function renderSwSuggestions() {
    var list = document.getElementById('sw-suggest');
    var input = document.getElementById('sw-q');
    if (!list || !input || !fuzzyOn() || !data) return;
    var items = buildSuggestions(input.value);
    swSuggest.items = items;
    swSuggest.index = -1;
    list.innerHTML = '';
    if (!items.length) { hideSwSuggestions(); return; }
    var lastKind = '';
    items.forEach(function (item, i) {
      if (item.kind !== lastKind) {
        var h = document.createElement('li');
        h.className = 'sw-suggest-head';
        h.setAttribute('role', 'presentation');
        h.textContent = item.kind === 'maker' ? 'Makers' : 'Pens';
        list.appendChild(h);
        lastKind = item.kind;
      }
      var li = document.createElement('li');
      li.id = 'sw-suggest-' + i;
      li.setAttribute('role', 'option');
      li.setAttribute('data-sw-suggest', String(i));
      var name = document.createElement('span');
      name.className = 'filter-suggest-name';
      var place = document.createElement('span');
      place.className = 'filter-suggest-place';
      if (item.kind === 'maker') {
        name.textContent = item.m.name;
        place.textContent = item.m.stock ? item.m.stock + ' in stock' : 'Nothing in stock now';
      } else {
        name.textContent = cleanSuggestTitle(stripPrefix(item.p.title, item.p.makerName) || item.p.title);
        var bits = [item.p.makerName];
        if (item.p.kind === 'sold') bits.push('Sold out');
        else if (item.p.kind === 'latest') bits.push('Last 3 days');
        if (item.p.price) bits.push(item.p.price);
        place.textContent = bits.join(' \u00b7 ');
      }
      li.appendChild(name);
      li.appendChild(place);
      li.addEventListener('mousedown', function (ev) { ev.preventDefault(); });
      li.addEventListener('click', function (ev) { ev.preventDefault(); pickSwSuggestion(i); });
      list.appendChild(li);
    });
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    var note = document.getElementById('sw-search-note');
    if (note) note.classList.add('sw-note-covered');
  }
  function moveSwSuggest(dir) {
    var list = document.getElementById('sw-suggest');
    if (!list || list.hidden) return;
    var opts = list.querySelectorAll('[role="option"]');
    if (!opts.length) return;
    swSuggest.index += dir;
    if (swSuggest.index < 0) swSuggest.index = opts.length - 1;
    if (swSuggest.index >= opts.length) swSuggest.index = opts.length - 1;
    for (var i = 0; i < opts.length; i++) opts[i].setAttribute('aria-selected', i === swSuggest.index ? 'true' : 'false');
    var input = document.getElementById('sw-q');
    if (input) input.setAttribute('aria-activedescendant', opts[swSuggest.index].id);
    opts[swSuggest.index].scrollIntoView({ block: 'nearest' });
  }
  function findPenCardByUrl(url) {
    if (!url) return null;
    var target = normPenUrl(url);
    var order = swTab === 'latest' ? [swFeed, swStock] : [swStock, swFeed];
    for (var i = 0; i < order.length; i++) {
      var c = findPenCard(order[i], target);
      if (c) return { card: c, where: order[i] === swFeed ? 'latest' : 'in-stock' };
      // headline cards use the pen name link too
      var links = order[i] ? order[i].querySelectorAll('a[href]') : [];
      for (var j = 0; j < links.length; j++) {
        if (normPenUrl(links[j].href) === target) {
          var li = links[j].closest('li');
          if (li) return { card: li, where: order[i] === swFeed ? 'latest' : 'in-stock' };
        }
      }
    }
    return null;
  }
  function syncClearButton() {
    var btn = document.getElementById('sw-search-clear');
    var input = document.getElementById('sw-q');
    if (btn && input) btn.hidden = !input.value;
  }
  function applyQueryNow(value) {
    var input = document.getElementById('sw-q');
    if (input) input.value = value;
    swState.q = value;
    syncClearButton();
    render();
  }
  function pickSwSuggestion(i) {
    var item = swSuggest.items[i];
    if (!item) return;
    hideSwSuggestions();
    var input = document.getElementById('sw-q');
    if (item.kind === 'maker') {
      // Filter to that maker with the page's existing search.
      applyQueryNow(item.m.name);
      mpTrack('stock-search/maker', 'Stock Watch search maker');
      if (input) input.blur();
      return;
    }
    var p = item.p;
    // Make sure the pen is listed: keep the query if it already shows the pen, else search its title.
    var found = findPenCardByUrl(p.url);
    if (!found) {
      applyQueryNow(p.title);
      found = findPenCardByUrl(p.url);
    }
    if (!found && p.makerName) {
      applyQueryNow(p.makerName);
      found = findPenCardByUrl(p.url);
    }
    if (found) {
      if (found.where === 'latest' && swTab !== 'latest') setTab('latest', false);
      if (found.where === 'in-stock' && swTab !== 'in-stock' && swFeed && swFeed.contains(found.card) === false) { /* both visible while searching */ }
      openAncestors(found.card);
      highlightCard(found.card);
    }
    mpTrack('stock-search/pen', 'Stock Watch search pen');
    if (input) input.blur();
  }
  function bindFuzzySearchUI() {
    if (!fuzzyOn()) return;
    var input = document.getElementById('sw-q');
    var box = document.getElementById('sw-search-box');
    if (!input || !box) return;
    var clearBtn = document.getElementById('sw-search-clear');
    syncClearButton();
    input.addEventListener('input', function () {
      syncClearButton();
      ensureFuse();
      renderSwSuggestions();
    });
    input.addEventListener('focus', function () {
      ensureFuse();
      if (input.value) renderSwSuggestions();
    });
    if (input.value) ensureFuse();
    input.addEventListener('keydown', function (ev) {
      var list = document.getElementById('sw-suggest');
      var open = list && !list.hidden;
      if (ev.key === 'ArrowDown') {
        if (!open && input.value) renderSwSuggestions();
        if (list && !list.hidden) { ev.preventDefault(); moveSwSuggest(1); }
      } else if (ev.key === 'ArrowUp') {
        if (open) { ev.preventDefault(); moveSwSuggest(-1); }
      } else if (ev.key === 'Enter') {
        if (open && swSuggest.index >= 0) {
          ev.preventDefault();
          pickSwSuggestion(swSuggest.index);
        } else {
          hideSwSuggestions();
          swState.q = input.value;
          render();
          input.blur();
        }
      } else if (ev.key === 'Escape') {
        if (open) {
          ev.preventDefault();
          ev.stopPropagation();
          hideSwSuggestions();
        }
      }
    });
    if (clearBtn) {
      clearBtn.addEventListener('click', function (ev) {
        ev.preventDefault();
        hideSwSuggestions();
        applyQueryNow('');
        input.focus();
      });
    }
    document.addEventListener('click', function (ev) {
      if (!ev.target.closest || !ev.target.closest('#sw-search-box')) hideSwSuggestions();
    });
    input.addEventListener('search', function () { syncClearButton(); });
  }

  // Stale home-screen app: a resumed app window may keep an old page. When it comes back after
  // 60s+ hidden, fetch the page fresh and reload if it references a newer restocks.js version.
  var hiddenSince = null;
  function checkStaleApp(force) {
    if (location.pathname.indexOf('/stock-watch') !== 0) return;
    if (document.hidden) { hiddenSince = Date.now(); return; }
    var wasHiddenLong = hiddenSince && Date.now() - hiddenSince > 60000;
    hiddenSince = null;
    if (!force && !wasHiddenLong) return;
    fetch(location.pathname, { cache: 'no-store' })
      .then(function (res) { return res.ok ? res.text() : ''; })
      .then(function (html) {
        var currentScript = document.querySelector('script[src*="restocks.js"]');
        var currentVersion = currentScript ? (currentScript.getAttribute('src') || '').match(/[?&]v=([^&]+)/) : null;
        var newVersion = html.match(/restocks\.js\?v=([^"'\s>]+)/);
        if (currentVersion && newVersion && currentVersion[1] !== newVersion[1]) location.reload();
      })
      .catch(function () {});
  }

  function init() {
    loadPrivateIfNoBell();
    // Determine mode
    var isPageMode = !!(swFeed && swStock && swNote);
    var isHomepageMode = !!(toggle && isCompact);
    var isMakerMode = !!makerRecent;

    // If none of the three modes, we still fetch data for API but don't render UI
    var needMakers = !isMakerMode;

    var promise = Promise.resolve();
    if (needMakers) {
      promise = fetch(MAKERS_URL)
        .then(function (res) { return res.json(); })
        .then(function (makersData) {
          makersMap = buildMakersMap(makersData.makers || []);
        });
    }

    promise.then(function () {
      lastFetchTime = Date.now();
      initialLoadStarted = true;
      loadQtyHistory();
      loadSoldFastHistory();
      var filterPromise = Promise.resolve(null);
      // Map-only guard on every page that runs restocks.js (Stock Watch, maker and retailer pages).
      filterPromise = window.MakerFilter ? MakerFilter.load() : new Promise(function (resolve) {
        var sc = document.createElement('script');
        sc.src = '/maker-filter.js?v=20261227a';
        sc.onload = function () { if (!window.MakerFilter) { resolve(null); return; } MakerFilter.load().then(resolve, function () { resolve(null); }); };
        sc.onerror = function () { resolve(null); };
        document.head.appendChild(sc);
      });
      return Promise.all([fetch(RESTOCKS_URL), filterPromise]);
    })
    .then(function (res) {
      var filter = res[1];
      return res[0].json().then(function (restocksData) { return [restocksData, filter, res[0].headers.get('Last-Modified')]; });
    })
    .then(function (res) {
      var restocksData = res[0];
      var filter = res[1];
      var lastMod = res[2];
      if (filter) makerFilter = filter;
      restocksFileMs = restocksFreshMs(restocksData.updated, lastMod);
      rawData = restocksData;
      setPageData(restocksData);
      loaded = true;
      lastFetchTime = Date.now();
      if (fuseState.loaded) ensureVocab();
      if (swFeed && swStock && document.getElementById('sw-tabs')) { swTab = tabFromHash() || 'latest'; setTab(swTab, false); }
      scrollToHashSoon();
      render();
      handleDeepLink();
    })
    .catch(function (err) {
      console.error('Failed to load restocks data:', err);
      // Fail closed: if nothing was shown yet, say so instead of leaving the page half-loaded.
      if (!loaded) {
        ['sw-feed', 'sw-stock'].forEach(function (id) {
          var el = document.getElementById(id);
          if (el && !el.children.length) el.innerHTML = '<p class="restocks-empty">Could not load stock data.</p>';
        });
      }
    });

    if (isPageMode && document.getElementById('sw-since')) {
      initVisit();
      setupPensFirst();
    }

    // Last-checked indicator for homepage and page mode
    if (isHomepageMode || isPageMode || document.querySelector(".sw-compact [data-sw-checked]")) {
      updateLastCheckedElements();
      setInterval(updateLastCheckedElements, 60000);
    }

    if (swFeed && swStock && document.getElementById('sw-tabs')) {
      swTab = tabFromHash() || 'latest';
      var tabsNav = document.getElementById('sw-tabs');
      if (tabsNav) tabsNav.addEventListener('click', function (e) {
        var t = e.target.closest && e.target.closest('[data-sw-tab]');
        if (!t) return;
        e.preventDefault();
        setTab(t.getAttribute('data-sw-tab'), true);
      });
      var dropsLine = document.querySelector('#sw-drops-none a');
      if (dropsLine) dropsLine.addEventListener('click', function () { setTab('latest', false); });
      window.addEventListener('hashchange', function () {
        var t = tabFromHash();
        if (t) setTab(t, false);
        scrollToHashSoon();
        handleDeepLink();
      });
      setTab(swTab, false);
    }

    document.addEventListener('visibilitychange', function () {
      checkAndRefresh();
      checkStaleApp();
    });
    window.addEventListener('pageshow', function (e) { if (e.persisted) { checkAndRefresh(); checkStaleApp(true); } });
    setInterval(checkAndRefresh, PERIODIC_MS);
    if (document.querySelector('script[data-dropping-soon]')) {
      setInterval(function () {
        if (loaded && soldFastHistoryCards.some(function (c) { return Date.now() - Number(c.soldAtMs) > 72 * 60 * 60 * 1000; })) {
          soldFastHistoryCards = soldFastHistoryCards.filter(function (c) { return Date.now() - Number(c.soldAtMs) <= 72 * 60 * 60 * 1000; });
          renderSellingFastTop();
        }
      }, 30000);
    }

    // Service Worker message listener for push notification deep links
    if (navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener('message', function (event) {
        if (!event.data || event.data.type !== 'sw-open-alert' || !event.data.url) return;
        try {
          var url = new URL(event.data.url, location.origin);
          if (url.origin === location.origin) {
            location.replace(event.data.url);
          }
        } catch (e) {}
      });
    }

    document.addEventListener('click', function (e) {
      if (!e.target.closest) return;
      var target = e.target.closest('[data-sw-checked]');
      if (target) { mpTrack('stock-refresh', 'Tap to refresh'); fetchStockData(true); }
      var refreshBtn = e.target.closest('[data-sw-refresh]');
      if (refreshBtn) { mpTrack('stock-refresh', 'Refresh button'); fetchStockData(true); }
    });
    document.addEventListener('keydown', function (e) {
      if (!e.target.closest) return;
      if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-sw-checked]')) {
        e.preventDefault(); mpTrack('stock-refresh', 'Tap to refresh'); fetchStockData(true);
      }
    });

    document.addEventListener('click', function (e) {
      if (!e.target.closest) return;
      var fb = e.target.closest('[data-sw-filter]');
      if (fb) {
        feedFilter = fb.getAttribute('data-sw-filter');
        var chips = document.querySelectorAll('[data-sw-filter]');
        for (var i = 0; i < chips.length; i++) {
          chips[i].setAttribute('aria-pressed', chips[i] === fb ? 'true' : 'false');
        }
        render();
      }
      var chip = e.target.closest('[data-sw-chip]');
      if (chip) {
        swState.stockFilter = chip.getAttribute('data-sw-chip');
        render();
      }
    });
    function onOutClick(e) {
      if (!e.target || !e.target.closest) return;
      if (e.type === 'auxclick' && e.button !== 1) return;
      var a = e.target.closest('a.restock-link[data-shop], a.sw-name[data-shop]');
      if (!a) return;
      var product = a.getAttribute('data-product') || a.textContent || '';
      if (/^private-/.test(a.getAttribute('data-shop') || '')) return; // restricted retailers are never sent to analytics
      mpTrack('out/' + (a.getAttribute('data-shop') || 'unknown') + '/' + mpSlug(product), product.trim());
    }
    document.addEventListener('click', onOutClick);
    document.addEventListener('auxclick', onOutClick);

    // Favorites toggle handler (page mode)
    var favToggle = document.getElementById('sw-fav-toggle');
    if (favToggle) {
      favToggle.addEventListener('click', function () {
        favOnly = !favOnly;
        mpTrack(favOnly ? 'stock-fav/on' : 'stock-fav/off', 'Stock Watch favorites');
        render();
      });
    }

    // Stock Watch revamp: search, sort, expand/collapse all (page mode only)
    if (isPageMode) {
      var qEl = document.getElementById('sw-q');
      var sortEl = document.getElementById('sw-sort');
      var allBtn = document.getElementById('sw-toggle-all');
      try {
        var savedSort = sessionStorage.getItem(SORT_KEY);
        if (savedSort && sortEl && sortEl.querySelector('option[value="' + savedSort + '"]')) swState.sort = savedSort;
      } catch (e) {}
      if (sortEl) {
        sortEl.value = swState.sort;
        sortEl.addEventListener('change', function () {
          swState.sort = sortEl.value;
          try { sessionStorage.setItem(SORT_KEY, swState.sort); } catch (e) {}
          render();
        });
      }
      if (qEl) {
        var qTimer = null;
        var qTrackTimer = null;
        qEl.addEventListener('input', function () {
          clearTimeout(qTimer);
          qTimer = setTimeout(function () {
            swState.q = qEl.value;
            render();
          }, 150);
          clearTimeout(qTrackTimer);
          qTrackTimer = setTimeout(function () {
            if (qEl.value.trim()) mpTrack('stock-search', 'Stock Watch search');
          }, 1000);
        });
      }
      if (allBtn) {
        allBtn.addEventListener('click', function () {
          var all = swStock.querySelectorAll('details');
          var anyClosed = false;
          for (var i = 0; i < all.length; i++) if (!all[i].open) anyClosed = true;
          if (swTab !== 'in-stock' && !searchActive()) { setTab('in-stock', true); anyClosed = true; }
          for (var j = 0; j < all.length; j++) all[j].open = anyClosed;
          updateToggleAllLabel();
        });
      }
      // Remember manual open/closed choices (only while no search is active); a search auto-opens matches and is undone when cleared.
      swStock.addEventListener('toggle', function (e) {
        var t = e.target;
        updateToggleAllLabel();
        if (swState.q) return;
        var key = t && t.getAttribute ? t.getAttribute('data-key') : null;
        if (key) openState[key] = t.open;
      }, true);
      swStock.addEventListener('change', function (e) {
        var sel = e.target;
        if (!sel || !sel.getAttribute || !sel.getAttribute('data-mf-ctl')) return;
        var bar = sel.closest('.sw-mf-filters');
        var card = sel.closest('.sw-mf');
        if (!bar || !card) return;
        var slug = bar.getAttribute('data-mf-slug');
        var st = mfFilters[slug] || (mfFilters[slug] = {});
        var ctl = sel.getAttribute('data-mf-ctl');
        st[ctl] = sel.value === 'all' ? '' : sel.value;
        mfApplyFilters(card);
      });
      swStock.addEventListener('click', function (e) {
        var x = e.target.closest ? e.target.closest('.sw-mf-fx') : null;
        if (!x) return;
        var bar = x.closest('.sw-mf-filters');
        var card = x.closest('.sw-mf');
        if (!bar || !card) return;
        var slug = bar.getAttribute('data-mf-slug');
        var st = mfFilters[slug] || (mfFilters[slug] = {});
        st[x.getAttribute('data-mf-clear')] = '';
        mfApplyFilters(card);
      });
      swStock.addEventListener('click', function (e) {
        var mfBtn = e.target.closest ? e.target.closest('.sw-mf-toggle') : null;
        if (!mfBtn) return;
        var mfCard = mfBtn.closest('.sw-mf');
        var mfDet = mfCard && mfCard.querySelector('details.sw-mf-details');
        if (!mfDet) return;
        mfDet.open = !mfDet.open;
        mfBtn.setAttribute('aria-expanded', mfDet.open ? 'true' : 'false');
      });
      swStock.addEventListener('toggle', function (e) {
        var t = e.target;
        if (!t || !t.classList || !t.classList.contains('sw-mf-details')) return;
        var card = t.closest('.sw-mf');
        var btn = card && card.querySelector('.sw-mf-toggle');
        if (btn) btn.setAttribute('aria-expanded', t.open ? 'true' : 'false');
      }, true);
      swStock.addEventListener('click', function (e) {
        var clr = e.target.closest ? e.target.closest('[data-sw-clear]') : null;
        if (!clr) return;
        swState.q = '';
        if (qEl) { qEl.value = ''; qEl.focus(); }
        render();
      });
      bindFuzzySearchUI();
    }

    // Homepage mode event listeners
    if (isHomepageMode) {
      if (toggle) {
        toggle.addEventListener('click', function () {
          if (body.hidden) closeDropsPanel();
          togglePanel();
        });
      }
      if (closeBtn) {
        closeBtn.addEventListener('click', function () { setRestocksOpen(false); });
      }
      if (scrim) {
        scrim.addEventListener('click', function () { setRestocksOpen(false); });
      }
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && !body.hidden) {
          var isPhone = window.matchMedia('(max-width: 640px)').matches;
          if (isPhone) setRestocksOpen(false);
        }
      });
      // Favorites chip in sheet (event delegation)
      if (list) {
        list.addEventListener('click', function (e) {
          var btn = e.target.closest('[data-sw-fav-sheet]');
          if (btn) {
            favOnly = !favOnly;
            mpTrack(favOnly ? 'stock-fav/on' : 'stock-fav/off', 'Stock Watch favorites');
            render();
          }
        });
      }
    } else if (body) {
      body.hidden = false;
    }
  }

  // API for map page (and others)
  function forMaker(slug) {
    if (!loaded) return [];
    var groups = recentGroups();
    return groups.landed
      .filter(function (g) { return g.maker_slug === slug && !g.soldAfter; })
      .map(function (g) {
        return {
          product_name: g.title,
          detected_at: g.detected_at,
          price: g.price,
          kind: g.kind // 'new' or 'back'
        };
      });
  }

  function watching(slug) {
    if (!data || !data.watch) return false;
    return data.watch.some(function (w) { return w.maker_slug === slug; });
  }

  function addCardLine(meta, m) {
    var items = forMaker(m.slug);
    var p = document.createElement('p');
    p.className = 'drop';

    var k = document.createElement('span');
    k.className = 'k';
    k.textContent = 'Stock';
    p.appendChild(k);

    p.appendChild(document.createTextNode(' '));

    var v = document.createElement('span');
    v.className = 'v';

    if (items.length > 0) {
      var item = items[0];
      var dropName = document.createElement('span');
      dropName.className = 'drop-name';
      dropName.textContent = item.product_name;
      v.appendChild(dropName);

      var dropSub = document.createElement('span');
      dropSub.className = 'drop-sub';
      var timeAgoStr = timeAgo(new Date(Date.parse(item.detected_at)));
      var priceStr = priceText(item.price) ? ' \u00b7 ' + priceText(item.price) : '';
      var verb = item.kind === 'new' ? 'New ' : 'Back in stock ';
      dropSub.textContent = verb + timeAgoStr + priceStr;
      v.appendChild(dropSub);
    } else if (watching(m.slug)) {
      var dropSub = document.createElement('span');
      dropSub.className = 'drop-sub';
      dropSub.textContent = 'Watching this shop for stock changes';
      v.appendChild(dropSub);
    } else {
      return;
    }

    p.appendChild(v);
    meta.appendChild(p);
  }

  window.MPRestocks = {
    forMaker: forMaker,
    watching: watching,
    addCardLine: addCardLine
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
