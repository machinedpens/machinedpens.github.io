/* Dropping soon strip + compact Selling fast / Sold fast strip for /stock-watch/.
   Standalone IIFE; loaded only on that page, after maker-filter.js. */
(function () {
  'use strict';

  var V = '?v=20270101b';
  var ET = 'America/New_York';
  var PHOTO_SVG = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" stroke-width="1.8"/><circle cx="9" cy="10.2" r="1.5" fill="currentColor"/><path d="M5.5 16.5l4.2-4.2a1 1 0 0 1 1.4 0l2.4 2.4 1.8-1.8a1 1 0 0 1 1.4 0L19 15.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  if (document.body) document.body.classList.add('sw-dropping-soon');

  // ---------- helpers ----------
  function safeUrl(u) {
    if (!u) return '';
    var s = String(u).trim();
    if (/^https?:\/\//i.test(s)) return s;
    if (s.charAt(0) === '/' && s.charAt(1) !== '/') return s;
    return '';
  }
  function fetchJson(url) {
    return fetch(url, { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }
  function norm(s) {
    return String(s == null ? '' : s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  }

  // ---------- ET dates ----------
  var etFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: ET, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  });
  function etOffsetMinutes(date) {
    var p = {};
    etFmt.formatToParts(date).forEach(function (x) { p[x.type] = x.value; });
    var asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, (+p.hour) % 24, +p.minute, +p.second);
    return Math.round((asUTC - date.getTime()) / 60000);
  }
  function etMidnightUtc(y, m, d) {
    var guess = Date.UTC(y, m - 1, d);
    var off = etOffsetMinutes(new Date(guess));
    var t = guess - off * 60000;
    var off2 = etOffsetMinutes(new Date(t));
    if (off2 !== off) t = guess - off2 * 60000;
    return t;
  }
  var DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
  function parseStart(s) {
    if (!s) return null;
    var m = DATE_ONLY.exec(String(s).trim());
    if (m) {
      var y = +m[1], mo = +m[2], d = +m[3];
      return { start: etMidnightUtc(y, mo, d), end: etMidnightUtc(y, mo, d + 1), dateOnly: true };
    }
    var t = Date.parse(s);
    if (isNaN(t)) return null;
    return { start: t, end: t, dateOnly: false };
  }
  var fmtDate = new Intl.DateTimeFormat('en-US', { timeZone: ET, month: 'short', day: 'numeric' });
  var fmtTime = new Intl.DateTimeFormat('en-US', { timeZone: ET, hour: 'numeric', minute: '2-digit' });
  var fmtDateTime = new Intl.DateTimeFormat('en-US', { timeZone: ET, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  // ---------- misc ----------
  var NON_PEN = /\b(watch|watches|smartwatch|strap|straps|bracelet|bracelets|keychain|keychains|patch|patches|sticker|stickers|apparel|shirt|shirts|hat|hats|mug|mugs|tumbler|tumblers|notebook|notebooks|journal|journals)\b/i;
  function isNonPen(name) { return NON_PEN.test(name) && !/\bpens?\b/i.test(name); }
  function urlKey(u) {
    if (!u) return '';
    try {
      var x = new URL(u, location.origin);
      return x.hostname.toLowerCase().replace(/^www\./, '') + x.pathname.replace(/\/+$/, '') + x.search;
    } catch (e) { return ''; }
  }
  function lookup(images, url) {
    if (images[url]) return safeUrl(images[url]);
    var key = urlKey(url);
    var found = Object.keys(images).find(function (u) { return urlKey(u) === key; });
    return found ? safeUrl(images[found]) : '';
  }

  function shopName(url) {
    try {
      var u = new URL(url, location.origin);
      var host = u.hostname.replace(/^www\./, '').toLowerCase();
      if (/(^|\.)urbanedc\.com$/.test(host)) return 'Urban EDC';
    } catch (e) {}
    return '';
  }

  function fmtPrice(amount, currency) {
    var n = Number(amount);
    if (!isFinite(n)) return '';
    var s = (Math.round(n * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
    var cur = currency || 'USD';
    return cur === 'USD' ? '$' + s : s + ' ' + cur;
  }
  function fmtPriceRange(prices) {
    if (!prices || !prices.length) return '';
    var amounts = prices.map(function (p) { return p.amount; })
      .filter(function (n) { return typeof n === 'number' && isFinite(n); });
    if (!amounts.length) return '';
    var min = Math.min.apply(null, amounts);
    var max = Math.max.apply(null, amounts);
    var s = fmtPrice(min, prices[0].currency);
    return min === max ? s : 'from ' + s;
  }

  function photoOpen() {
    var backdrop = document.querySelector('.pp-backdrop');
    return !!(backdrop && !backdrop.hidden);
  }

  // ---------- nav ----------
  function createNav() {
    var el = document.createElement('div');
    el.className = 'sw-fast-nav';
    var prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'sw-fast-prev';
    prev.setAttribute('aria-label', 'Previous');
    prev.textContent = '\u2039';
    var count = document.createElement('span');
    count.className = 'sw-fast-count';
    var next = document.createElement('button');
    next.type = 'button';
    next.className = 'sw-fast-next';
    next.setAttribute('aria-label', 'Next');
    next.textContent = '\u203a';
    el.appendChild(prev);
    el.appendChild(count);
    el.appendChild(next);
    return { el: el, prev: prev, count: count, next: next };
  }
  function trackStep(track) {
    var card = track.querySelector('.sw-strip-card');
    if (!card) return 0;
    var cs = getComputedStyle(track);
    var gap = parseFloat(cs.columnGap || cs.gap) || 0;
    return card.offsetWidth + gap;
  }
  function updateCount(nav, track) {
    var cards = track.querySelectorAll('.sw-strip-card');
    var n = cards.length;
    if (!n) { nav.count.textContent = ''; return; }
    var step = trackStep(track) || 1;
    var idx = Math.round(track.scrollLeft / step) + 1;
    idx = Math.max(1, Math.min(n, idx));
    nav.count.textContent = idx + '/' + n;
  }
  function updateButtons(nav, track, count) {
    nav.prev.hidden = nav.next.hidden = nav.count.hidden = count <= 1;
    nav.prev.disabled = !track || track.scrollLeft <= 1;
    nav.next.disabled = !track || track.scrollLeft >= track.scrollWidth - track.clientWidth - 1;
  }
  function bindTrack(track, nav, go) {
    track.addEventListener('scroll', function () {
      updateButtons(nav, track, track.querySelectorAll('.sw-strip-card').length);
    }, { passive: true });
    track.addEventListener('scroll', function () { updateCount(nav, track); }, { passive: true });
    track.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (photoOpen()) return;
      e.preventDefault();
      go(e.key === 'ArrowRight' ? 1 : -1);
    });
  }

  // ---------- cards ----------
  function photoButton(name) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pen-photo-btn';
    btn.setAttribute('aria-label', 'Show photo of ' + name);
    btn.title = 'Show photo';
    btn.innerHTML = PHOTO_SVG;
    return btn;
  }
  function stretchedLink(url, label) {
    var a = document.createElement('a');
    a.className = 'sw-strip-link';
    a.href = url;
    a.rel = 'noopener';
    a.setAttribute('aria-label', label);
    return a;
  }

  function transformSoldCard(a, images) {
    if (!a || a.classList.contains('sw-strip-card')) return;
    var href = safeUrl(a.getAttribute('href'));
    var labelEl = a.querySelector('.sw-fast-label');
    var nameEl = a.querySelector('.sw-fast-name');
    var maker = '';
    if (labelEl) {
      var t = labelEl.textContent || '';
      var i = t.indexOf('\u00b7');
      maker = (i >= 0 ? t.slice(i + 1) : t).trim();
    }
    var name = nameEl ? nameEl.textContent.trim() : '';
    var photo = lookup(images, href);

    var div = document.createElement('div');
    div.className = a.className + ' sw-strip-card';
    while (a.firstChild) div.appendChild(a.firstChild);
    // Drop any photo icon moved in from the old banner so we end up with exactly one.
    var stale = div.querySelectorAll('.pen-photo-btn');
    for (var i = 0; i < stale.length; i++) stale[i].remove();
    div.setAttribute('data-url', href);
    div.setAttribute('data-title', name);
    div.setAttribute('data-maker', maker);
    if (photo) div.setAttribute('data-photo', photo);
    div.insertBefore(stretchedLink(href, name + (maker ? ' by ' + maker : '')), div.firstChild);
    if (photo) div.appendChild(photoButton(name));
    a.parentNode.replaceChild(div, a);
  }

  function buildDropCard(item) {
    var card = document.createElement('div');
    card.className = 'sw-fast sw-fast--upcoming sw-strip-card';
    card.setAttribute('data-url', item.url);
    card.setAttribute('data-title', item.name);
    card.setAttribute('data-maker', item.makerName);
    if (item.photo) card.setAttribute('data-photo', item.photo);
    if (item.priceText) card.setAttribute('data-price', item.priceText);
    card.appendChild(stretchedLink(item.url, item.name + (item.makerName ? ' by ' + item.makerName : '')));

    var text = document.createElement('span');
    text.className = 'sw-fast-text';
    var label = document.createElement('span');
    label.className = 'sw-fast-label';
    label.textContent = item.makerName + (item.shop ? ' \u00b7 ' + item.shop : '');
    var name = document.createElement('span');
    name.className = 'sw-fast-name';
    name.textContent = item.name;
    text.appendChild(label);
    text.appendChild(name);
    card.appendChild(text);

    var dur = document.createElement('span');
    dur.className = 'sw-fast-dur';
    var b = document.createElement('b');
    b.textContent = item.whenText;
    dur.appendChild(b);
    if (item.timeText) {
      var tm = document.createElement('span');
      tm.textContent = item.timeText;
      dur.appendChild(tm);
    }
    var p = document.createElement('span');
    p.className = 'sw-strip-price';
    p.textContent = item.priceText || 'Price TBA';
    dur.appendChild(p);
    card.appendChild(dur);

    if (item.photo) card.appendChild(photoButton(item.name));
    return card;
  }

  // ---------- sold strip ----------
  function setupSold(host, images) {
    var head = null, nav = null, boundTrack = null, scrollLeft = 0, scheduled = false;

    function ensureHead() {
      if (head || !host.parentNode) return;
      head = document.createElement('div');
      head.className = 'sw-strip-head';
      var h = document.createElement('h2');
      h.className = 'maker-kicker';
      h.textContent = 'Selling fast / Sold fast';
      head.appendChild(h);
      nav = createNav();
      head.appendChild(nav.el);
      host.parentNode.insertBefore(head, host);
      nav.prev.addEventListener('click', function () { go(-1); });
      nav.next.addEventListener('click', function () { go(1); });
    }
    function track() { return host.querySelector('.sw-fast-track'); }
    function go(dir) {
      var t = track();
      if (!t) return;
      var step = trackStep(t);
      if (step) t.scrollBy({ left: dir * step });
    }
    function transform() {
      scheduled = false;
      ensureHead();
      var t = track();
      if (t && t === boundTrack) scrollLeft = t.scrollLeft;
      var cards = host.querySelectorAll('a.sw-fast');
      for (var i = 0; i < cards.length; i++) transformSoldCard(cards[i], images);
      var internal = host.querySelector('.sw-fast-nav');
      if (internal) internal.hidden = true;
      var t2 = track();
      if (t2 && nav) {
        t2.scrollLeft = scrollLeft;
        if (boundTrack !== t2) { boundTrack = t2; bindTrack(t2, nav, go); }
        updateCount(nav, t2);
      } else if (nav) {
        var n = host.querySelectorAll('.sw-strip-card').length;
        nav.count.textContent = n ? '1/' + n : '';
      }
      var count = host.querySelectorAll('.sw-strip-card').length;
      if (nav) updateButtons(nav, track(), count);
      if (head) head.hidden = host.hasAttribute('hidden') || !count;
    }
    function schedule() {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(transform);
    }
    host.addEventListener('sw-fast-refresh', schedule);
    new MutationObserver(schedule).observe(host, {
      childList: true, attributes: true, attributeFilter: ['hidden']
    });
    schedule();
  }

  // ---------- drops strip ----------
  function hasNewAvailability(restocksData, url, firstSeen) {
    if (!restocksData || !Array.isArray(restocksData.restocks)) return false;
    var seen = firstSeen ? parseStart(firstSeen) : null;
    var fs = seen ? seen.start : NaN;
    return restocksData.restocks.some(function (e) {
      if (!e || (e.type !== 'new' && e.type !== 'restock')) return false;
      var u = safeUrl(e.product_url) || safeUrl(e.url);
      if (urlKey(u) !== urlKey(url)) return false;
      if (isNaN(fs)) return true;
      var t = Date.parse(e.detected_at);
      return !isNaN(t) && t >= fs;
    });
  }

  function buildItems(dropsData, filter, images, restocksData, makerNames) {
    var drops = (dropsData && Array.isArray(dropsData.drops)) ? dropsData.drops : [];
    var now = Date.now();
    var groups = [];
    var watches = {};
    ((restocksData && restocksData.watch) || []).forEach(function (w) { watches[w.id] = w; });

    drops.forEach(function (d) {
      if (!d || !d.approved_at || d.status !== 'confirmed' || d.lifecycle !== 'upcoming') return;
      if (d.private || d.restricted || d.public === false) return;
      var w = d.retailer_id ? watches[d.retailer_id] : null;
      if (d.retailer_id && (/^private-/.test(String(d.retailer_id)) || !w)) return;
      if (w && (w.private || w.restricted)) return;
      if (!filter.onMap(d.maker_slug)) return;
      var name = String(d.product_name || '').trim();
      if (!name || isNonPen(name)) return;
      var url = safeUrl(d.official_url);
      if (!url) return;

      var start = parseStart(d.starts_at);
      if (d.starts_at && !start) return;
      if (start && start.end <= now) return;
      if (d.ends_at && Date.parse(d.ends_at) <= now) return;
      if (!start && hasNewAvailability(restocksData, url, d.first_seen || d.approved_at)) return;

      var key = urlKey(url);
      var nameKey = norm(name.split(/\s+[–—]\s+/)[0]) + '|' + d.maker_slug;
      var shop = shopName(url) || new URL(url, location.origin).hostname;
      var g = groups.find(function (x) {
        return x.keys.indexOf(key) !== -1 ||
          (x.nameKey === nameKey && x.shop === shop &&
           (x.start ? x.start.start : Infinity) === (start ? start.start : Infinity));
      });
      if (!g) {
        g = { name: name, maker_slug: d.maker_slug, keys: [], start: start, url: url, nameKey: nameKey, shop: shop, prices: [], photo: '' };
        groups.push(g);
      }
      g.keys.push(key);
      if (!g.photo) g.photo = lookup(images, url) || safeUrl(d.image);
      (Array.isArray(d.prices) ? d.prices : []).forEach(function (p) {
        if (p && typeof p.amount === 'number') g.prices.push({ amount: p.amount, currency: p.currency });
      });
    });

    var items = groups.map(function (g) {
      var makerName = makerNames[g.maker_slug] || g.maker_slug;
      var name = g.name;
      var rest = name.replace(/^URBAN x /i, '');
      if (rest.toLowerCase().indexOf(makerName.toLowerCase() + ' ') === 0) name = rest.slice(makerName.length + 1);
      return {
        name: name,
        makerName: makerName,
        shop: shopName(g.url),
        url: g.url,
        photo: g.photo,
        priceText: fmtPriceRange(g.prices),
        whenText: g.start ? fmtDate.format(new Date(g.start.start)) : 'Coming soon',
        timeText: g.start && !g.start.dateOnly ? fmtTime.format(new Date(g.start.start)) + ' ET' : '',
        start: g.start ? g.start.start : Infinity,
        end: g.start ? g.start.end : null
      };
    });
    items.sort(function (a, b) {
      if (a.start !== b.start) return a.start < b.start ? -1 : 1;
      return a.makerName.localeCompare(b.makerName) || a.name.localeCompare(b.name);
    });
    return items;
  }

  function updateNoneLink(n) {
    var p = document.getElementById('sw-drops-none');
    if (!p) return;
    var a = p.querySelector('a');
    if (a) a.textContent = 'Dropping soon: ' + n + ' scheduled';
    p.hidden = n === 0;
  }

  function setupDrops(section, filter, dropsData, images, restocksData, makerNames) {
    var h = document.getElementById('drops-h');
    if (h) h.textContent = 'Dropping soon';

    var oldList = document.getElementById('drops-upcoming-list');
    if (oldList) oldList.remove();
    var oldNone = document.getElementById('drops-none');
    if (oldNone) oldNone.remove();

    var head = document.createElement('div');
    head.className = 'sw-strip-head';
    if (h && h.parentNode === section) {
      section.insertBefore(head, h);
      head.appendChild(h);
    } else {
      section.insertBefore(head, section.firstChild);
    }
    var nav = createNav();
    head.appendChild(nav.el);

    var carousel = document.createElement('div');
    carousel.className = 'sw-fast-carousel';
    section.appendChild(carousel);
    var track = document.createElement('div');
    track.className = 'sw-fast-track';
    track.tabIndex = 0;
    track.setAttribute('aria-label', 'Dropping soon');
    carousel.appendChild(track);

    function go(dir) {
      var step = trackStep(track);
      if (step) track.scrollBy({ left: dir * step });
    }
    nav.prev.addEventListener('click', function () { go(-1); });
    nav.next.addEventListener('click', function () { go(1); });
    bindTrack(track, nav, go);

    var timer = null;
    var signature = null;
    function render() {
      var items = buildItems(dropsData, filter, images, restocksData, makerNames);
      if (timer) clearTimeout(timer);
      if (!items.length) {
        section.hidden = true;
        track.innerHTML = '';
        signature = '';
        updateNoneLink(0);
        return;
      }
      section.hidden = false;
      updateNoneLink(items.length);
      var nextSignature = JSON.stringify(items);
      if (nextSignature !== signature) {
        var previous = track.scrollLeft;
        track.innerHTML = '';
        items.forEach(function (it) { track.appendChild(buildDropCard(it)); });
        track.scrollLeft = previous;
        signature = nextSignature;
      }
      updateCount(nav, track);
      updateButtons(nav, track, items.length);
      var now = Date.now();
      var next = Infinity;
      items.forEach(function (it) {
        if (it.end != null && it.end > now && it.end < next) next = it.end;
      });
      if (timer) clearTimeout(timer);
      if (next !== Infinity) timer = setTimeout(render, Math.min(2147483647, Math.max(1000, next - now + 100)));
    }
    render();
    document.addEventListener('visibilitychange', function () { if (!document.hidden) render(); });
    window.addEventListener('pageshow', render);
    if ((dropsData.drops || []).some(function (d) { return d && d.lifecycle === 'upcoming' && !d.starts_at; })) {
      setInterval(function () {
        if (document.hidden) return;
        fetchJson('/data/restocks.json' + V).then(function (d) { if (d) { restocksData = d; render(); } });
      }, 180000);
    }
  }

  // ---------- init ----------
  function init() {
    var soldHost = document.getElementById('sw-selling-fast-top');
    var dropsSection = document.getElementById('drops');
    var imagesPromise = fetchJson('/data/stock-images.json' + V);

    if (soldHost) imagesPromise.then(function (d) {
      setupSold(soldHost, (d && d.images) || {});
    });

    if (dropsSection) {
      var fail = function () {
        dropsSection.hidden = true;
        updateNoneLink(0);
      };
      if (typeof MakerFilter === 'undefined' || !MakerFilter.create) { fail(); return; }
      var dropsPromise = fetchJson('/data/drops.json' + V);
      var retailPromise = dropsPromise.then(function (d) {
        var needs = d && Array.isArray(d.drops) && d.drops.some(function (x) {
          return x && x.lifecycle === 'upcoming' && (!x.starts_at || x.retailer_id);
        });
        return needs ? fetchJson('/data/restocks.json' + V) : null;
      });
      Promise.all([dropsPromise, imagesPromise, retailPromise, fetchJson('/makers.json' + V)]).then(function (res) {
        var filter = MakerFilter.create(res[3], null);
        if (!res[0] || !Array.isArray(res[0].drops) || !filter || !filter.ready) { fail(); return; }
        var makerNames = {};
        res[3].makers.forEach(function (m) {
          if (m && m.slug) makerNames[m.slug] = m.name || m.slug;
        });
        setupDrops(dropsSection, filter, res[0], (res[1] && res[1].images) || {}, res[2], makerNames);
        if (location.hash === '#drops' && !dropsSection.hidden) dropsSection.scrollIntoView({ block: 'start' });
      }).catch(fail);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
