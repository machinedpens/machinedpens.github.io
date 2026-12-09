(function () {
  'use strict';

  var RESTOCKS_URL = 'data/restocks.json?v=20261209b';
  var MAKERS_URL = 'makers.json?v=20261209b';
  var RECENT_DAYS = 14;

  var panel = document.getElementById('restocks-panel');
  var toggle = document.getElementById('restocks-toggle');
  var countEl = document.getElementById('restocks-count');
  var toggleSub = document.getElementById('restocks-toggle-sub');
  var body = document.getElementById('restocks-body');
  var list = document.getElementById('restocks-list');
  var emptyEl = document.getElementById('restocks-empty');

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

    var watchCount = data.watch ? Object.keys(data.watch).length : 0;

    if (recent.length === 0) {
      countEl.hidden = true;
      toggleSub.textContent = 'watching ' + watchCount + ' shop' + (watchCount === 1 ? '' : 's');
      emptyEl.textContent = 'Watching ' + watchCount + ' shop' + (watchCount === 1 ? '' : 's') + ' for restocks. Nothing has come back in stock lately.';
      emptyEl.hidden = false;
      list.innerHTML = '';
      return;
    }

    countEl.textContent = recent.length;
    countEl.hidden = false;

    var latest = recent[0];
    var latestMakerName = makersMap[latest.maker_slug] || latest.maker_slug;
    toggleSub.textContent = 'latest: ' + latestMakerName;
    toggleSub.hidden = false;

    emptyEl.hidden = true;

    list.innerHTML = recent.map(function (r) {
      var makerName = makersMap[r.maker_slug] || r.maker_slug;
      var productUrl = r.product_url || '#';
      var productName = r.product_name || 'Unknown product';
      var price = priceText(r.price) ? ' · ' + priceText(r.price) : '';
      var timeAgo = relativeTime(new Date(Date.parse(r.detected_at)));

      return '<li class="drop-row is-ongoing">' +
        '<span class="drop-mark" aria-hidden="true"></span>' +
        '<span class="drop-what">' +
        '<a class="drop-maker" href="/makers/' + escapeHtml(r.maker_slug) + '/">' + escapeHtml(makerName) + '</a>' +
        '<span class="drop-sep"> · </span>' +
        '<a class="drop-product" href="' + escapeHtml(productUrl) + '" rel="noopener">' + escapeHtml(productName) + '</a>' +
        '</span>' +
        '<span class="drop-meta">' + escapeHtml(timeAgo) + price + '</span>' +
        '</li>';
    }).join('');
  }

  function togglePanel() {
    var expanded = body.hidden;
    body.hidden = !expanded;
    toggle.setAttribute('aria-expanded', expanded);
  }

  function init() {
    if (!panel || !toggle || !body || !list || !emptyEl) return;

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
        panel.hidden = false;
        render();
      })
      .catch(function (err) {
        console.error('Failed to load restocks data:', err);
      });

    toggle.addEventListener('click', togglePanel);
  }

  function forMaker(slug) {
    if (!loaded) return [];
    return recent.filter(function (r) { return r.maker_slug === slug; });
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
