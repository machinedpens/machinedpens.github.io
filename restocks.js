(function () {
  'use strict';

  var RESTOCKS_URL = '/data/restocks.json?v=20261210a';
  var MAKERS_URL = '/makers.json?v=20261209g';
  var RECENT_DAYS = 14;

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
          max: null
        };
        groups.push(seen[key]);
      }
      var g = seen[key];
      g.count++;
      var amt = item.price && item.price.amount;
      if (typeof amt === 'number' && amt > 0) {
        if (g.min === null || amt < g.min) g.min = amt;
        if (g.max === null || amt > g.max) g.max = amt;
      }
    });
    return groups;
  }

  function groupPriceText(g) {
    if (g.min === null || g.max === null) return '';
    if (g.min === g.max) return priceText({ amount: g.min });
    return priceText({ amount: g.min }) + '–' + priceText({ amount: g.max });
  }

  function groupLine(g) {
    var priceHtml = groupPriceText(g);
    var countHtml = g.count > 1 ? escapeHtml(g.count + ' options') + ' · ' : '';
    return '<li class="restock-item"><a class="restock-link" href="' + escapeHtml(g.url) + '" rel="noopener">' + escapeHtml(g.product) + '</a><span class="restock-price">' + countHtml + escapeHtml(priceHtml) + '</span></li>';
  }

  function isPreorder(w, snap) {
    return (w && w.stock_label === 'preorder') || (snap && snap.stock_label === 'preorder');
  }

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

  var data = null;
  var makersMap = {};
  var recent = [];
  var loaded = false;

  function priceText(p) {
    if (!p || !(p.amount > 0)) return '';
    return '$' + (p.amount % 1 ? p.amount.toFixed(2) : String(p.amount));
  }
  function escapeHtml(text) {
    var div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  function slugify(name) {
    return name.toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function relativeTime(date) {
    var diff = Date.now() - date.getTime();
    var minutes = Math.floor(diff / 60000);
    var hours = Math.floor(diff / 3600000);
    var days = Math.floor(diff / 86400000);

    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + 'm ago';
    if (hours < 24) return hours + 'h ago';
    if (days < 30) return days + 'd ago';
    return date.toLocaleDateString();
  }

  function buildMakersMap(makers) {
    var map = {};
    makers.forEach(function (m) {
      var slug = m.slug || slugify(m.name);
      map[slug] = m.name;
    });
    return map;
  }

  function filterRecent(restocks) {
    var cutoff = Date.now() - RECENT_DAYS * 86400000;
    return restocks
      .filter(function (r) {
        var d = Date.parse(r.detected_at);
        return !isNaN(d) && d >= cutoff;
      })
      .sort(function (a, b) {
        return Date.parse(b.detected_at) - Date.parse(a.detected_at);
      });
  }

  function render() {
    if (!loaded) return;

    var watchList = data.watch || [];
    var stockNow = data.stock_now || {};
    var restocks = data.restocks || [];

    // Total in-stock product groups across non-preorder shops
    var totalInStock = 0;
    watchList.forEach(function (w) {
      var snap = stockNow[w.id] || {};
      var items = Array.isArray(snap.items) ? snap.items : [];
      var preorder = isPreorder(w, snap);
      if (!preorder) {
        var groups = groupByProduct(items);
        totalInStock += groups.length;
      }
    });

    if (countEl) {
      if (totalInStock > 0) {
        countEl.textContent = totalInStock;
        countEl.hidden = false;
      } else {
        countEl.hidden = true;
      }
    }


    emptyEl.hidden = true;

    var cutoff24h = Date.now() - 24 * 3600000;

    if (isCompact) {
      list.innerHTML = watchList.map(function (w) {
        var snap = stockNow[w.id] || {};
        var items = Array.isArray(snap.items) ? snap.items : [];
        var groups = groupByProduct(items);
        var N = groups.length;
        var preorder = isPreorder(w, snap);

        var changes = restocks
          .filter(function (r) {
            var matchId = r.watch_id ? (r.watch_id === w.id) : (r.maker_slug === w.maker_slug);
            var d = Date.parse(r.detected_at);
            return matchId && !isNaN(d) && d >= cutoff24h;
          });

        var changeCount = changes.length;
        var changeWord = changeCount === 1 ? 'change' : 'changes';

        var metaText = preorder
          ? ' · ' + N + ' model' + (N === 1 ? '' : 's') + ' on preorder · ' + changeCount + ' ' + changeWord + ' today'
          : ' · ' + N + ' in stock · ' + changeCount + ' ' + changeWord + ' today';

        var html = '<li class="restock-line">';
        html += '<details class="restock-line-details">';
        html += '<summary class="restock-line-link" title="' + escapeHtml(w.label) + '">';
        html += '<span class="restock-line-name">' + escapeHtml(w.short_label || w.label) + '</span>';
        html += '<span class="restock-line-meta">' + metaText + '</span>';
        html += '<span class="restock-line-chevron" aria-hidden="true"></span>';
        html += '</summary>';

        if (N > 0) {
          var showGroups = groups.slice(0, 8);
          html += '<ul class="restock-items">';
          showGroups.forEach(function (g) {
            html += groupLine(g);
          });
          html += '</ul>';
        } else {
          html += '<p class="restocks-empty">' + (preorder ? 'Nothing on preorder right now.' : 'Nothing in stock right now.') + '</p>';
        }

        html += '<p class="dr-see-all"><a href="/drops-restocks/#' + encodeURIComponent(w.id) + '">Show all on Drops &amp; Restocks →</a></p>';
        html += '</details>';
        html += '</li>';
        return html;
      }).join('');
    } else {
      list.innerHTML = watchList.map(function (w) {
        var snap = stockNow[w.id] || {};
        var items = Array.isArray(snap.items) ? snap.items : [];
        var groups = groupByProduct(items);
        var N = groups.length;
        var preorder = isPreorder(w, snap);

        // Events for this watch in last 24h
        var changes = restocks
          .filter(function (r) {
            var matchId = r.watch_id ? (r.watch_id === w.id) : (r.maker_slug === w.maker_slug);
            var d = Date.parse(r.detected_at);
            return matchId && !isNaN(d) && d >= cutoff24h;
          })
          .sort(function (a, b) {
            return Date.parse(b.detected_at) - Date.parse(a.detected_at);
          });

        var makerName = makersMap[w.maker_slug] || w.maker_slug;
        var makerUrl = '/makers/' + escapeHtml(w.maker_slug) + '/';

        var html = '<li class="restock-shop" id="' + escapeHtml(w.id) + '">';
        html += '<p class="restock-shop-name"><a href="' + makerUrl + '">' + escapeHtml(w.label) + '</a></p>';

        // In stock now / On preorder section
        var label = preorder
          ? 'On preorder (' + N + ' model' + (N === 1 ? '' : 's') + ')'
          : 'In stock now (' + N + ')';
        html += '<p class="drops-group-label restock-sub">' + escapeHtml(label) + '</p>';

        if (N > 0) {
          var showGroups = groups.slice(0, 5);
          var hiddenGroups = groups.slice(5);

          html += '<ul class="restock-items">';
          showGroups.forEach(function (g) {
            html += groupLine(g);
          });
          html += '</ul>';

          if (hiddenGroups.length > 0) {
            html += '<details class="restock-more">';
            html += '<summary>Show all ' + N + '</summary>';
            html += '<ul class="restock-items">';
            hiddenGroups.forEach(function (g) {
              html += groupLine(g);
            });
            html += '</ul>';
            html += '</details>';
          }
        } else {
          html += '<p class="restocks-empty">' + (preorder ? 'Nothing on preorder right now.' : 'Nothing in stock right now.') + '</p>';
        }

        // Last 24 hours section
        html += '<p class="drops-group-label restock-sub">Last 24 hours</p>';

        if (changes.length > 0) {
          html += '<ul class="restock-changes">';
          changes.forEach(function (c) {
            var isSoldOut = c.type === 'sold_out';
            var kindText = isSoldOut ? 'Sold out' : 'Back in stock';
            var kindClass = isSoldOut ? 'is-sold-out' : 'is-restock';
            var productUrl = c.product_url || '#';
            var productName = c.product_name || 'Unknown product';
            var price = priceText(c.price) ? ' · ' + priceText(c.price) : '';
            var timeAgo = relativeTime(new Date(Date.parse(c.detected_at)));

            html += '<li class="restock-change ' + kindClass + '">';
            html += '<span class="restock-change-kind">' + escapeHtml(kindText) + '</span>';
            html += '<a class="restock-link" href="' + escapeHtml(productUrl) + '" rel="noopener">' + escapeHtml(productName) + '</a>';
            html += '<span class="drop-meta">' + escapeHtml(timeAgo) + price + '</span>';
            html += '</li>';
          });
          html += '</ul>';
        } else {
          html += '<p class="restocks-empty">No changes in the last 24 hours.</p>';
        }

        html += '</li>';
        return html;
      }).join('');
    }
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
      body.setAttribute('aria-label', 'Restocks');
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

  // Shop blocks are rendered after the data loads, so a #watch-id link in the URL
  // cannot jump on its own; scroll to it once the blocks exist.
  function scrollToHashSoon() {
    if (!location.hash || location.hash.length < 2) return;
    var id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch (e) { id = location.hash.slice(1); }
    setTimeout(function () {
      var el = document.getElementById(id);
      if (el && el.classList.contains('restock-shop')) el.scrollIntoView({ block: 'start' });
    }, 0);
  }

  function init() {
    if (!panel || !list || !emptyEl) return;

    // Close Drops panel if opening Restocks
    function closeDropsPanel() {
      var dropsBody = document.getElementById('drops-body');
      var dropsToggle = document.getElementById('drops-toggle');
      if (dropsBody && !dropsBody.hidden && dropsToggle) {
        dropsToggle.click();
      }
    }

    fetch(MAKERS_URL)
      .then(function (res) { return res.json(); })
      .then(function (makersData) {
        makersMap = buildMakersMap(makersData.makers || []);
        return fetch(RESTOCKS_URL);
      })
      .then(function (res) { return res.json(); })
      .then(function (restocksData) {
        data = restocksData;
        recent = filterRecent(data.restocks || []);
        loaded = true;
        scrollToHashSoon();
        panel.hidden = false;
        render();

      })
      .catch(function (err) {
        console.error('Failed to load restocks data:', err);
      });

    if (toggle) {
      toggle.addEventListener('click', function () {
        if (body.hidden) closeDropsPanel();
        togglePanel();
      });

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
    } else if (body) {
      body.hidden = false;
    }
  }

  function forMaker(slug) {
    if (!loaded) return [];
    return recent.filter(function (r) {
      return r.maker_slug === slug && r.type !== 'sold_out';
    });
  }

  function watching(slug) {
    if (!data || !data.watch) return false;
    return slug in data.watch;
  }

  function addCardLine(meta, m) {
    var items = forMaker(m.slug);
    var p = document.createElement('p');
    p.className = 'drop';

    var k = document.createElement('span');
    k.className = 'k';
    k.textContent = 'Restock';
    p.appendChild(k);

    p.appendChild(document.createTextNode(' '));

    var v = document.createElement('span');
    v.className = 'v';

    if (items.length > 0) {
      var item = items[0];
      var dropName = document.createElement('span');
      dropName.className = 'drop-name';
      dropName.textContent = item.product_name || 'Unknown product';
      v.appendChild(dropName);

      var dropSub = document.createElement('span');
      dropSub.className = 'drop-sub';
      var timeAgo = relativeTime(new Date(Date.parse(item.detected_at)));
      var price = priceText(item.price) ? ' · ' + priceText(item.price) : '';
      dropSub.textContent = 'Back in stock ' + timeAgo + price;
      v.appendChild(dropSub);
    } else if (watching(m.slug)) {
      var dropSub = document.createElement('span');
      dropSub.className = 'drop-sub';
      dropSub.textContent = 'Watching this shop for restocks';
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
