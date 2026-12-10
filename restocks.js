(function () {
  'use strict';

  var RESTOCKS_URL = '/data/restocks.json?v=20261209e';
  var MAKERS_URL = '/makers.json?v=20261209e';
  var RECENT_DAYS = 14;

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

    // Total in-stock count across all shops
    var totalInStock = 0;
    watchList.forEach(function (w) {
      var snap = stockNow[w.id];
      if (snap && typeof snap.in_stock === 'number') {
        totalInStock += snap.in_stock;
      } else if (snap && Array.isArray(snap.items)) {
        totalInStock += snap.items.length;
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
        var inStock = (typeof snap.in_stock === 'number') ? snap.in_stock : (Array.isArray(snap.items) ? snap.items.length : 0);
        var items = Array.isArray(snap.items) ? snap.items : [];

        var changes = restocks
          .filter(function (r) {
            var matchId = r.watch_id ? (r.watch_id === w.id) : (r.maker_slug === w.maker_slug);
            var d = Date.parse(r.detected_at);
            return matchId && !isNaN(d) && d >= cutoff24h;
          });

        var changeCount = changes.length;
        var changeWord = changeCount === 1 ? 'change' : 'changes';

        var html = '<li class="restock-line">';
        html += '<details class="restock-line-details">';
        html += '<summary class="restock-line-link">';
        html += '<span class="restock-line-name">' + escapeHtml(w.label) + '</span>';
        html += '<span class="restock-line-meta"> · ' + inStock + ' in stock · ' + changeCount + ' ' + changeWord + ' today</span>';
        html += '<span class="restock-line-chevron" aria-hidden="true"></span>';
        html += '</summary>';

        if (inStock > 0 && items.length > 0) {
          var showItems = items.slice(0, 8);
          html += '<ul class="restock-items">';
          showItems.forEach(function (item) {
            var price = priceText(item.price);
            html += '<li class="restock-item">';
            html += '<a class="restock-link" href="' + escapeHtml(item.url) + '" rel="noopener">' + escapeHtml(item.name) + '</a>';
            if (price) html += '<span class="restock-price">' + escapeHtml(price) + '</span>';
            html += '</li>';
          });
          html += '</ul>';
        } else {
          html += '<p class="restocks-empty">Nothing in stock right now.</p>';
        }

        html += '<p class="dr-see-all"><a href="/drops-restocks/#' + encodeURIComponent(w.id) + '">Show all on Drops &amp; Restocks →</a></p>';
        html += '</details>';
        html += '</li>';
        return html;
      }).join('');
    } else {
      list.innerHTML = watchList.map(function (w) {
        var snap = stockNow[w.id] || {};
        var inStock = (typeof snap.in_stock === 'number') ? snap.in_stock : (Array.isArray(snap.items) ? snap.items.length : 0);
        var total = (typeof snap.total === 'number') ? snap.total : null;
        var items = Array.isArray(snap.items) ? snap.items : [];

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

        // In stock now section
        var inStockLabel = 'In stock now (' + inStock;
        if (total !== null) inStockLabel += ' of ' + total;
        inStockLabel += ')';
        html += '<p class="drops-group-label restock-sub">' + escapeHtml(inStockLabel) + '</p>';

        if (inStock > 0 && items.length > 0) {
          var showItems = items.slice(0, 5);
          var hiddenItems = items.slice(5);

          html += '<ul class="restock-items">';
          showItems.forEach(function (item) {
            var price = priceText(item.price);
            html += '<li class="restock-item">';
            html += '<a class="restock-link" href="' + escapeHtml(item.url) + '" rel="noopener">' + escapeHtml(item.name) + '</a>';
            if (price) html += '<span class="restock-price">' + escapeHtml(price) + '</span>';
            html += '</li>';
          });
          html += '</ul>';

          if (hiddenItems.length > 0) {
            html += '<details class="restock-more">';
            html += '<summary>Show all ' + items.length + '</summary>';
            html += '<ul class="restock-items">';
            hiddenItems.forEach(function (item) {
              var price = priceText(item.price);
              html += '<li class="restock-item">';
              html += '<a class="restock-link" href="' + escapeHtml(item.url) + '" rel="noopener">' + escapeHtml(item.name) + '</a>';
              if (price) html += '<span class="restock-price">' + escapeHtml(price) + '</span>';
              html += '</li>';
            });
            html += '</ul>';
            html += '</details>';
          }
        } else {
          html += '<p class="restocks-empty">Nothing in stock right now.</p>';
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
