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
    var t = (e.product || e.product_name || '').split(' \u2013 ')[0];
    // Some shop feeds put the literal word "undefined" in front of a title; don't show it.
    return t.replace(/^undefined\s+-\s+/i, '') || t;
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

  function renderTile(heading, sub, rows, emptyText, tileClass) {
    var cls = 'st-tile' + (tileClass ? ' ' + tileClass : '');
    var html = '<section class="' + cls + '"><h2 class="maker-kicker">' + escapeHtml(heading) + '</h2>';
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

  function makeRow(e, watchMap, metric, pillClass) {
    var t = escapeHtml(titleOf(e));
    var w = escapeHtml(whoOf(e, watchMap));
    var p = fmtPrice(e.price);
    var time = fmtTime(e.detected_at);
    var metaParts = [w];
    if (p) metaParts.push(p);
    metaParts.push(time);
    if (metric && !pillClass) metaParts.push(metric);
    var meta = metaParts.join(' \u00b7 ');
    var url = e.product_url || '#';
    var html = '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener">' + t + '</a> <span class="st-meta">' + meta + '</span>';
    if (pillClass && metric) {
      html += ' <span class="st-pill ' + pillClass + '">' + escapeHtml(metric) + '</span>';
    }
    return html;
  }

  function buildTiles(d, period) {
    var watchMap = {};
    (d.watch || []).forEach(function (w) { watchMap[w.id] = w; });
    var events = (d.restocks || []).filter(function (e) {
      return new Date(e.detected_at).getTime() >= periodStart(period);
    });
    events = suppressFastSoldOut(events);

    var tiles = [];

    // 1. Fast sell-out
    var soldOuts = events.filter(function (e) { return e.type === 'sold_out'; });
    var withMs = soldOuts.filter(function (e) { return typeof e.sold_out_in_ms === 'number'; }).sort(function (a, b) { return a.sold_out_in_ms - b.sold_out_in_ms; });
    var fastNoMs = soldOuts.filter(function (e) { return e.fast === true && typeof e.sold_out_in_ms !== 'number'; });
    var fastSellout = withMs.concat(fastNoMs).slice(0, 5);
    tiles.push(renderTile(
      'Fast sell-out',
      'Pens that sold out quickly, including restocks',
      fastSellout.map(function (e) {
        var metric = typeof e.sold_out_in_ms === 'number' ? 'sold out in ' + fmtDur(e.sold_out_in_ms) : 'sold out fast';
        return makeRow(e, watchMap, metric, 'st-pill-sold');
      }),
      'Nothing yet ' + (period === 'today' ? 'today' : period === 'week' ? 'this week' : ''),
      'st-tile-fast'
    ));

    // 2. Highest price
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
      highest.map(function (e) {
        var pillClass = e.type === 'sold_out' ? 'st-pill-sold' : 'st-pill-good';
        return makeRow(e, watchMap, typeLabel[e.type] || e.type, pillClass);
      }),
      'Nothing yet ' + (period === 'today' ? 'today' : period === 'week' ? 'this week' : ''),
      'st-tile-price'
    ));

    // 3. New stocks
    var newEvents = events.filter(function (e) { return e.type === 'new'; }).sort(function (a, b) { return new Date(b.detected_at) - new Date(a.detected_at); });
    tiles.push(renderTile(
      'New stocks \u00b7 ' + newEvents.length,
      'Products seen for the first time',
      newEvents.slice(0, 5).map(function (e) { return makeRow(e, watchMap, 'new', 'st-pill-good'); }),
      'Nothing yet ' + (period === 'today' ? 'today' : period === 'week' ? 'this week' : ''),
      'st-tile-new'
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
    var filterPromise = Promise.resolve(null);
    if (window.MakerFilter) filterPromise = MakerFilter.load().catch(function () { return null; });
    Promise.all([
      fetch('/data/restocks.json', { cache: 'no-store' }).then(function (r) { return r.json(); }),
      filterPromise
    ])
    .then(function (res) {
      var d = res[0];
      var filter = res[1];
      // Map-only: fail closed. Without a ready filter, show the error state, never unfiltered data.
      if (!filter || !filter.ready) throw new Error('Maker filter unavailable');
      dataCache = filter.filterData(d);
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
