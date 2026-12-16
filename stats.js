(function () {
  'use strict';

  var grid = document.getElementById('st-grid');
  var periodBtns = document.querySelectorAll('[data-st-period]');
  var currentPeriod = 'today';
  var dataCache = null;

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function slugToTitle(slug) {
    if (!slug) return '';
    return slug.split('-').map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
  }

  function titleOf(e) {
    return (e.product || e.product_name || '').split(' \u2013 ')[0];
  }

  function whoOf(e, watchMap) {
    if (e.maker_slug) return slugToTitle(e.maker_slug);
    if (e.maker) return slugToTitle(e.maker);
    var w = watchMap[e.watch_id];
    return w ? w.label : e.watch_id;
  }

  function fmtPrice(p) {
    if (!p || typeof p.amount !== 'number') return '';
    var prefix = (p.currency && p.currency !== 'USD') ? p.currency + ' ' : '$';
    return prefix + Math.round(p.amount);
  }

  function fmtDur(ms) {
    if (ms < 3600000) {
      var min = Math.round(ms / 60000);
      return min + ' min';
    }
    if (ms < 172800000) {
      var h = ms / 3600000;
      return (h < 10 ? h.toFixed(1) : Math.round(h)) + ' h';
    }
    var days = Math.round(ms / 86400000);
    return days + ' days';
  }

  function fmtTime(iso) {
    try {
      return new Date(iso).toLocaleString('en-US', {
        timeZone: 'America/New_York',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit'
      }) + ' ET';
    } catch (e) {
      return iso;
    }
  }

  function getNyMidnightTimestamp(date) {
    var parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).formatToParts(date);
    var obj = {};
    parts.forEach(function (p) { obj[p.type] = p.value; });
    var ny = Date.UTC(+obj.year, +obj.month - 1, +obj.day, +obj.hour, +obj.minute, +obj.second);
    var utc = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds());
    var offset = ny - utc;
    var midnightNy = Date.UTC(+obj.year, +obj.month - 1, +obj.day, 0, 0, 0);
    return midnightNy - offset;
  }

  function periodStart(period) {
    var now = new Date();
    if (period === 'today') {
      return getNyMidnightTimestamp(now);
    }
    if (period === 'week') {
      var todayMidnight = getNyMidnightTimestamp(now);
      var parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        weekday: 'short'
      }).formatToParts(now);
      var wd = parts.find(function (p) { return p.type === 'weekday'; }).value;
      var dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wd);
      var daysBack = (dow + 6) % 7;
      return todayMidnight - daysBack * 86400000;
    }
    return 0;
  }

  function suppressFastSoldOut(events) {
    var byKey = {};
    events.forEach(function (e) {
      if (e.type === 'sold_out' && e.fast === true && !e.sold_out_in_ms) {
        var key = e.product_url || e.product_name;
        if (!byKey[key]) byKey[key] = [];
        byKey[key].push(e);
      }
    });
    var toRemove = new Set();
    Object.keys(byKey).forEach(function (key) {
      var soldOuts = byKey[key];
      events.forEach(function (e) {
        if ((e.type === 'new' || e.type === 'restock') && (e.product_url === key || e.product_name === key)) {
          soldOuts.forEach(function (so) {
            if (e.detected_at > so.detected_at && new Date(e.detected_at) - new Date(so.detected_at) <= 48 * 3600000) {
              toRemove.add(so);
            }
          });
        }
      });
    });
    return events.filter(function (e) { return !toRemove.has(e); });
  }

  function renderTile(heading, sub, rows, emptyText) {
    var html = '<section class="st-tile"><h2 class="maker-kicker">' + escapeHtml(heading) + '</h2>';
    if (sub) html += '<p class="st-sub">' + escapeHtml(sub) + '</p>';
    if (rows && rows.length) {
      html += '<ol class="st-list">';
      rows.forEach(function (r) {
        html += '<li>' + r + '</li>';
      });
      html += '</ol>';
    } else {
      html += '<p class="restocks-empty">' + escapeHtml(emptyText) + '</p>';
    }
    html += '</section>';
    return html;
  }

  function makeRow(e, watchMap, metric) {
    var t = escapeHtml(titleOf(e));
    var w = escapeHtml(whoOf(e, watchMap));
    var p = fmtPrice(e.price);
    var time = fmtTime(e.detected_at);
    var metaParts = [w];
    if (p) metaParts.push(p);
    metaParts.push(time);
    if (metric) metaParts.push(metric);
    var meta = metaParts.join(' \u00b7 ');
    var url = e.product_url || '#';
    return '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener">' + t + '</a> <span class="st-meta">' + meta + '</span>';
  }

  function makeSimpleRow(text) {
    return '<span class="st-meta">' + escapeHtml(text) + '</span>';
  }

  function buildTiles(d, period) {
    var watchMap = {};
    (d.watch || []).forEach(function (w) { watchMap[w.id] = w; });
    var events = (d.restocks || []).filter(function (e) {
      return new Date(e.detected_at).getTime() >= periodStart(period);
    });
    events = suppressFastSoldOut(events);

    var tiles = [];

    // 1. Hyped
    var hypedGroups = {};
    events.filter(function (e) { return e.type === 'restock'; }).forEach(function (e) {
      var key = e.watch_id + '|' + titleOf(e) + '|' + e.detected_at.slice(0, 16);
      if (!hypedGroups[key]) hypedGroups[key] = [];
      hypedGroups[key].push(e);
    });
    var hyped = Object.keys(hypedGroups).map(function (key) {
      var group = hypedGroups[key];
      return { count: group.length, latest: group[0], events: group };
    }).sort(function (a, b) { return b.count - a.count || new Date(b.latest.detected_at) - new Date(a.latest.detected_at); }).slice(0, 5);
    tiles.push(renderTile(
      'Hyped',
      'Restocks that brought back the most pens',
      hyped.map(function (h) { return makeRow(h.latest, watchMap, h.count + ' variant' + (h.count !== 1 ? 's' : '')); }),
      'Nothing yet ' + (period === 'today' ? 'today' : period === 'week' ? 'this week' : '')
    ));

    // 2. Fast sell-out
    var soldOuts = events.filter(function (e) { return e.type === 'sold_out'; });
    var withMs = soldOuts.filter(function (e) { return typeof e.sold_out_in_ms === 'number'; }).sort(function (a, b) { return a.sold_out_in_ms - b.sold_out_in_ms; });
    var fastNoMs = soldOuts.filter(function (e) { return e.fast === true && typeof e.sold_out_in_ms !== 'number'; });
    var fastSellout = withMs.concat(fastNoMs).slice(0, 5);
    tiles.push(renderTile(
      'Fast sell-out',
      'Pens that sold out quickly',
      fastSellout.map(function (e) {
        var metric = typeof e.sold_out_in_ms === 'number' ? 'sold out in ' + fmtDur(e.sold_out_in_ms) : 'sold out fast';
        return makeRow(e, watchMap, metric);
      }),
      'Nothing yet ' + (period === 'today' ? 'today' : period === 'week' ? 'this week' : '')
    ));

    // 3. Fast restock
    var restocks = events.filter(function (e) { return e.type === 'restock'; });
    var soldOutByUrl = {};
    events.filter(function (e) { return e.type === 'sold_out'; }).forEach(function (e) {
      var key = e.product_url || e.product_name;
      if (!soldOutByUrl[key]) soldOutByUrl[key] = [];
      soldOutByUrl[key].push(e);
    });
    var fastRestocks = restocks.map(function (r) {
      var key = r.product_url || r.product_name;
      var later = (soldOutByUrl[key] || []).filter(function (so) { return new Date(so.detected_at) > new Date(r.detected_at); });
      if (!later.length) return null;
      later.sort(function (a, b) { return new Date(a.detected_at) - new Date(b.detected_at); });
      var gap = new Date(later[0].detected_at) - new Date(r.detected_at);
      return { restock: r, gap: gap };
    }).filter(function (x) { return x !== null; }).sort(function (a, b) { return a.gap - b.gap; }).slice(0, 5);
    tiles.push(renderTile(
      'Fast restock',
      'Restocks that sold out again quickly',
      fastRestocks.map(function (x) { return makeRow(x.restock, watchMap, 'gone in ' + fmtDur(x.gap)); }),
      'Nothing yet ' + (period === 'today' ? 'today' : period === 'week' ? 'this week' : '')
    ));

    // 4. Highest price
    var priced = events.filter(function (e) { return e.price && typeof e.price.amount === 'number'; });
    var byUrl = {};
    priced.forEach(function (e) {
      var key = e.product_url || e.product_name;
      var amt = e.price.amount;
      if (!byUrl[key] || amt > byUrl[key].price.amount) byUrl[key] = e;
    });
    var highest = Object.values(byUrl).sort(function (a, b) { return b.price.amount - a.price.amount; }).slice(0, 5);
    var typeLabel = { 'new': 'new', 'restock': 'back in stock', 'sold_out': 'sold out' };
    tiles.push(renderTile(
      'Highest price',
      'Priciest pens that dropped or sold out',
      highest.map(function (e) { return makeRow(e, watchMap, typeLabel[e.type] || e.type); }),
      'Nothing yet ' + (period === 'today' ? 'today' : period === 'week' ? 'this week' : '')
    ));

    // 5. Most sold
    var soldCounts = {};
    events.filter(function (e) { return e.type === 'sold_out'; }).forEach(function (e) {
      var t = titleOf(e);
      if (!soldCounts[t] || new Date(e.detected_at) > new Date(soldCounts[t].detected_at)) {
        soldCounts[t] = e;
      }
    });
    var mostSold = Object.values(soldCounts).sort(function (a, b) {
      var ca = events.filter(function (e) { return e.type === 'sold_out' && titleOf(e) === titleOf(a); }).length;
      var cb = events.filter(function (e) { return e.type === 'sold_out' && titleOf(e) === titleOf(b); }).length;
      return cb - ca;
    }).slice(0, 5);
    tiles.push(renderTile(
      'Most sold',
      'Models that sold out most often',
      mostSold.map(function (e) {
        var count = events.filter(function (x) { return x.type === 'sold_out' && titleOf(x) === titleOf(e); }).length;
        return makeRow(e, watchMap, count + ' sell-out' + (count !== 1 ? 's' : ''));
      }),
      'Nothing yet ' + (period === 'today' ? 'today' : period === 'week' ? 'this week' : '')
    ));

    // 6. New stocks
    var newEvents = events.filter(function (e) { return e.type === 'new'; }).sort(function (a, b) { return new Date(b.detected_at) - new Date(a.detected_at); });
    tiles.push(renderTile(
      'New stocks \u00b7 ' + newEvents.length,
      'Products seen for the first time',
      newEvents.slice(0, 5).map(function (e) { return makeRow(e, watchMap, 'new'); }),
      'Nothing yet ' + (period === 'today' ? 'today' : period === 'week' ? 'this week' : '')
    ));

    // 7. Most restocked
    var restockCounts = {};
    events.filter(function (e) { return e.type === 'restock'; }).forEach(function (e) {
      var w = whoOf(e, watchMap);
      restockCounts[w] = (restockCounts[w] || 0) + 1;
    });
    var mostRestocked = Object.keys(restockCounts).sort(function (a, b) { return restockCounts[b] - restockCounts[a]; }).slice(0, 5);
    tiles.push(renderTile(
      'Most restocked',
      'Makers with the most restocks',
      mostRestocked.map(function (w) { return makeSimpleRow(w + ' \u00b7 ' + restockCounts[w] + ' restock' + (restockCounts[w] !== 1 ? 's' : '')); }),
      'Nothing yet ' + (period === 'today' ? 'today' : period === 'week' ? 'this week' : '')
    ));

    // 8. Stock summary (not period based)
    var inStock = 0, preorder = 0;
    (d.watch || []).forEach(function (w) {
      var snap = (d.stock_now && d.stock_now[w.id]) || {};
      var items = snap.items || [];
      var titles = new Set();
      items.forEach(function (it) {
        var t = (it.name || '').split(' \u2013 ')[0];
        if (t) titles.add(t);
      });
      var isPre = w.preorder === true || snap.preorder === true;
      if (isPre) preorder += titles.size; else inStock += titles.size;
    });
    var shopsWatched = (d.watch || []).length;
    var summaryText = inStock + ' pens in stock' + (preorder ? ' \u00b7 ' + preorder + ' on preorder' : '') + ' \u00b7 ' + shopsWatched + ' shops watched';
    tiles.push(renderTile(
      'Stock summary',
      'Right now',
      ['<p class="st-big">' + escapeHtml(summaryText) + '</p>'],
      ''
    ));

    return tiles.join('');
  }

  function render(period) {
    currentPeriod = period;
    periodBtns.forEach(function (btn) {
      var pressed = btn.getAttribute('data-st-period') === period;
      btn.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    });
    if (!dataCache) {
      grid.innerHTML = '<p class="restocks-empty">Loading\u2026</p>';
      return;
    }
    grid.innerHTML = buildTiles(dataCache, period);
  }

  function init() {
    fetch('/data/restocks.json', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        dataCache = d;
        render(currentPeriod);
      })
      .catch(function () {
        grid.innerHTML = '<p class="restocks-empty">Could not load stats.</p>';
      });

    periodBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        render(btn.getAttribute('data-st-period'));
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
