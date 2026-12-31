/* Model History: a maker's past pens as a timeline (hero swiper + thumbnail strip + optional grid).
 *
 * Any maker page with <section data-maker-history="<slug>"> loads /data/history/<slug>.json
 * ({ name, pens: [{ id, title, date, date_approx, price, line, img, thumb, photoCredit?, photoCreditUrl? }] }) after the page has loaded,
 * so the first paint is not affected. SPP and Q3D instead load /collection/<slug>-catalog.json.
 * Catalog entries remain visible without photos, using a "No photo" placeholder. photoCredit names a third-party photo source (review blog, YouTube,
 * Reddit); maker photos have none and are covered by the footer line. tools/build-maker-pages.mjs adds that section whenever the file exists.
 */
(function () {
  'use strict';

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtDate(p) {
    var m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(p.date || '');
    if (!m) return '';
    var out = m[2] ? MONTHS[+m[2] - 1] + ' ' : '';
    if (m[3]) out += (+m[3]) + ', ';
    out += m[1];
    return (p.date_approx ? '~' : '') + out;
  }

  function yearOf(p) { return String(p.date || '').slice(0, 4); }

  var SPP_ERAS = ['Urban Survival Gear 2015–2021', 'SPP 2022–2023'];
  // SPP has items without photos; collection/ uses the same "No photo" wording.
  var NO_PHOTO = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200"><text x="150" y="100" fill="#8a8178" font-family="sans-serif" font-size="24" text-anchor="middle" dominant-baseline="middle">No photo</text></svg>');

  // These makers read the shared past catalogs directly; collection/<slug>-catalog.json stays the source of truth.
  var CATALOG_NAMES = { 'spp': 'SPP (formerly Urban Survival Gear)', 'q3d': 'Q3D' };
  function hasCatalog(slug) { return Object.prototype.hasOwnProperty.call(CATALOG_NAMES, slug); }

  function fromCatalog(cat, slug) {
    return {
      name: CATALOG_NAMES[slug],
      pens: ((cat && cat.items) || []).map(function (it) {
        var img = it.image || NO_PHOTO;
        var era = it.brand === 'Urban Survival Gear' ? 0 : 1;
        var hasPrice = it.price != null && it.price !== '';
        return {
          id: it.id, title: it.title, model: it.model || '', material: it.material || '',
          date: it.published || '', date_approx: false,
          price: hasPrice ? (it.currency === 'USD' ? '$' : (it.currency ? it.currency + ' ' : '')) + it.price : '',
          line: slug === 'spp' ? SPP_ERAS[era] : '', era: slug === 'spp' ? era : 0, img: img, thumb: img
        };
      }).sort(function (a, b) { return a.era - b.era; })
    };
  }

  function init(section) {
    var slug = section.getAttribute('data-maker-history');
    if (!slug || !/^[a-z0-9-]+$/.test(slug)) return;
    fetch(hasCatalog(slug) ? '/collection/' + slug + '-catalog.json' : '/data/history/' + slug + '.json', { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (data) {
        if (hasCatalog(slug)) data = fromCatalog(data, slug);
        var pens = (Array.isArray(data) ? data : (data && data.pens) || []).filter(function (p) {
          return p && p.id && p.title && p.img;
        });
        if (pens.length) render(section, pens, (data && !Array.isArray(data) && data.name) || '');
      })
      .catch(function () { /* no history: leave the section hidden */ });
  }

  function safeUrl(u) { return /^https?:\/\//i.test(String(u || '')) ? String(u) : ''; }

  // 'Photo: <a>Source</a>' (or plain text when no URL), empty when the pen has no third-party credit.
  function creditHtml(p, link) {
    if (!p.photoCredit) return '';
    var url = link ? safeUrl(p.photoCreditUrl) : '';
    return 'Photo: ' + (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(p.photoCredit) + '</a>' : esc(p.photoCredit));
  }

  function render(section, all, makerName) {
    var slug = section.getAttribute('data-maker-history');
    var state = { line: 'All', sort: 'oldest', index: 0, grid: false, gridBuilt: false, q: '' };
    // Search text per pen: title, line, date (ISO, year and written-out month) and price, lowercased.
    all.forEach(function (p) {
      p._search = [p.title, p.line, p.material || '', p.model || '', p.date, yearOf(p), fmtDate(p).replace('~', ''), p.price, String(p.price || '').replace(/,/g, '')].join(' ').toLowerCase();
    });
    var lines = [];
    all.forEach(function (p) { if (p.line && lines.indexOf(p.line) < 0) lines.push(p.line); });
    var years = [];
    all.forEach(function (p) { var y = yearOf(p); if (y && years.indexOf(y) < 0) years.push(y); });
    years.sort();

    function pill(kind, value, label) {
      return '<button type="button" class="mh-pill" data-mh-' + kind + '="' + esc(value) + '" aria-pressed="false">' + esc(label) + '</button>';
    }

    section.innerHTML =
      '<div class="mh-head">' +
        '<h2 class="maker-kicker" id="model-history-h">Model History</h2>' +
        '<span class="mh-count" data-mh-count></span>' +
        '<span class="mh-spacer"></span>' +
        '<button type="button" class="mh-pill mh-sort" data-mh-sort aria-label="Sort order"></button>' +
        '<button type="button" class="mh-pill mh-viewall" data-mh-viewall aria-expanded="false" aria-controls="mh-grid">View all</button>' +
      '</div>' +
      '<div class="mh-search">' +
        '<svg class="mh-search-ico" viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12.8 12.8 17 17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' +
        '<input type="search" class="mh-search-input" data-mh-search placeholder="Search models, finishes, years..." aria-label="Search model history" autocomplete="off" spellcheck="false" enterkeyhint="search">' +
        '<button type="button" class="mh-search-clear" data-mh-clear aria-label="Clear search" hidden>&times;</button>' +
      '</div>' +
      (lines.length > 1 ? '<div class="mh-pills" role="group" aria-label="Filter by pen line">' +
        pill('line', 'All', 'All') + lines.map(function (l) { return pill('line', l, l); }).join('') + '</div>' : '') +
      (years.length > 1 ? '<div class="mh-pills mh-years" role="group" aria-label="Jump to year">' +
        years.map(function (y) { return pill('year', y, y); }).join('') + '</div>' : '') +
      '<div class="mh-stage">' +
        '<button type="button" class="mh-arrow mh-prev" data-mh-step="-1" aria-label="Previous pen">&#8249;</button>' +
        '<figure class="mh-hero" data-mh-hero tabindex="0" aria-roledescription="carousel" aria-label="Pen history. Swipe or use the left and right arrow keys.">' +
          '<div class="mh-photo"><img data-mh-img alt="" decoding="async" draggable="false"></div>' +
          '<figcaption class="mh-caption">' +
            '<span class="mh-title" data-mh-title></span>' +
            '<span class="mh-meta"><span data-mh-date></span><span class="mh-dot" aria-hidden="true">&middot;</span><span class="mh-price" data-mh-price></span>' +
            (hasCatalog(slug) ? '<span class="mh-material" data-mh-material></span>' : '') +'<span class="mh-line" data-mh-linetag></span></span>' +
            '<span class="mh-pos" data-mh-pos aria-live="polite"></span>' +
            '<span class="mh-credit" data-mh-credit hidden></span>' +
          '</figcaption>' +
        '</figure>' +
        '<button type="button" class="mh-arrow mh-next" data-mh-step="1" aria-label="Next pen">&#8250;</button>' +
      '</div>' +
      '<div class="mh-strip" data-mh-strip role="listbox" aria-label="All pens in this view"></div>' +
      '<div class="mh-grid" id="mh-grid" data-mh-grid hidden></div>' +
      '<p class="mh-empty" data-mh-empty hidden>No pens match your search.</p>' +
      (makerName ? '<p class="mh-footnote">Official product photos by ' + esc(makerName) + ' unless credited otherwise.</p>' : '');

    var $ = function (sel) { return section.querySelector(sel); };
    var hero = $('[data-mh-hero]'), img = $('[data-mh-img]'), strip = $('[data-mh-strip]'), grid = $('[data-mh-grid]');
    var view = [];

    function computeView() {
      var terms = state.q.toLowerCase().split(/\s+/).filter(Boolean);
      view = all.filter(function (p) {
        if (state.line !== 'All' && p.line !== state.line) return false;
        for (var t = 0; t < terms.length; t++) if (p._search.indexOf(terms[t]) < 0) return false;
        return true;
      });
      view.sort(function (a, b) {
        if (hasCatalog(slug)) {
          // Keep eras together; undated pens go to the end of their era.
          var dir = state.sort === 'newest' ? -1 : 1;
          if (a.era !== b.era) return dir * (a.era - b.era);
          if (!a.date !== !b.date) return a.date ? -1 : 1;
        }
        var c = String(a.date).localeCompare(String(b.date)) || String(a.title).localeCompare(String(b.title));
        return state.sort === 'newest' ? -c : c;
      });
    }

    function buildStrip() {
      strip.innerHTML = view.map(function (p, i) {
        return '<button type="button" class="mh-thumb" role="option" data-mh-i="' + i + '" aria-selected="false" title="' +
          esc(p.title + ' \u00b7 ' + fmtDate(p)) + '"><img src="' + esc(p.thumb || p.img) + '" alt="' + esc(p.title) + '" loading="lazy" decoding="async" width="72" height="54" draggable="false"></button>';
      }).join('');
      state.gridBuilt = false;
      if (state.grid) buildGrid();
    }

    function buildGrid() {
      if (state.gridBuilt) return;
      grid.innerHTML = view.map(function (p, i) {
        return '<button type="button" class="mh-card" data-mh-i="' + i + '">' +
          '<img src="' + esc(p.thumb || p.img) + '" alt="" loading="lazy" decoding="async">' +
          '<span class="mh-card-title">' + esc(p.title) + '</span>' +
          '<span class="mh-card-meta">' + (hasCatalog(slug)
            ? esc([fmtDate(p), p.price, p.material].filter(Boolean).join(' \u00b7 '))
            : esc(fmtDate(p)) + (p.price ? ' &middot; ' + esc(p.price) : '')) + '</span>' +
          (p.photoCredit ? '<span class="mh-card-credit">' + creditHtml(p, false) + '</span>' : '') + '</button>';
      }).join('');
      state.gridBuilt = true;
    }

    function scrollIntoStrip(el) {
      if (!el) return;
      var left = el.offsetLeft - strip.offsetLeft - (strip.clientWidth - el.offsetWidth) / 2;
      strip.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
    }

    function show(i, opts) {
      if (!view.length) return;
      state.index = Math.max(0, Math.min(view.length - 1, i));
      var p = view[state.index];
      img.src = p.img;
      img.alt = p.title;
      $('[data-mh-title]').textContent = p.title;
      var dateEl = $('[data-mh-date]');
      dateEl.textContent = fmtDate(p);
      if (p.date_approx) dateEl.title = 'Approximate date (from the listing or archive date)';
      else dateEl.removeAttribute('title');
      dateEl.classList.toggle('mh-approx', !!p.date_approx);
      $('[data-mh-price]').textContent = p.price || '';
      if (hasCatalog(slug)) {
        $('[data-mh-material]').textContent = p.material ? ((p.date || p.price ? '\u00b7 ' : '') + p.material) : '';
        $('.mh-dot').style.display = p.date && p.price ? '' : 'none';
      }
      $('[data-mh-linetag]').textContent = p.line || '';
      $('[data-mh-pos]').textContent = (state.index + 1) + ' / ' + view.length;
      var creditEl = $('[data-mh-credit]');
      creditEl.innerHTML = creditHtml(p, true);
      creditEl.hidden = !p.photoCredit;
      $('[data-mh-step="-1"]').disabled = state.index === 0;
      $('[data-mh-step="1"]').disabled = state.index === view.length - 1;
      var thumbs = strip.children;
      for (var k = 0; k < thumbs.length; k++) {
        var on = k === state.index;
        thumbs[k].classList.toggle('is-active', on);
        thumbs[k].setAttribute('aria-selected', on ? 'true' : 'false');
      }
      if (state.gridBuilt) {
        var cards = grid.children;
        for (var j = 0; j < cards.length; j++) cards[j].classList.toggle('is-active', j === state.index);
      }
      var y = yearOf(p);
      section.querySelectorAll('[data-mh-year]').forEach(function (b) {
        b.classList.toggle('is-current', b.getAttribute('data-mh-year') === y);
      });
      if (!opts || opts.scroll !== false) scrollIntoStrip(thumbs[state.index]);
      // Preload neighbours so swiping feels instant.
      [state.index - 1, state.index + 1].forEach(function (n) {
        if (view[n]) { var pre = new Image(); pre.decoding = 'async'; pre.src = view[n].img; }
      });
    }

    function refresh(keepId) {
      computeView();
      buildStrip();
      var empty = !view.length;
      $('[data-mh-empty]').hidden = !empty;
      $('.mh-stage').hidden = empty;
      strip.hidden = empty;
      if (empty) {
        grid.hidden = true;
        $('[data-mh-count]').textContent = '0 pens' + (state.q ? ' · no matches' : '');
        return;
      }
      grid.hidden = !state.grid;
      section.querySelectorAll('[data-mh-line]').forEach(function (b) {
        if (b.hasAttribute('data-mh-line') && b.tagName === 'BUTTON') b.setAttribute('aria-pressed', b.getAttribute('data-mh-line') === state.line ? 'true' : 'false');
      });
      var vy = [];
      view.forEach(function (p) { var y = yearOf(p); if (y && vy.indexOf(y) < 0) vy.push(y); });
      vy.sort();
      $('[data-mh-count]').textContent = view.length + (view.length === 1 ? ' pen' : ' pens') +
        (vy.length ? ' \u00b7 ' + vy[0] + (vy.length > 1 ? '\u2013' + vy[vy.length - 1] : '') : '');
      section.querySelectorAll('[data-mh-year]').forEach(function (b) {
        b.hidden = vy.indexOf(b.getAttribute('data-mh-year')) < 0;
      });
      var sortBtn = $('[data-mh-sort]');
      sortBtn.textContent = state.sort === 'newest' ? 'Newest first' : 'Oldest first';
      var idx = 0;
      if (hasCatalog(slug)) {
        idx = Math.max(0, view.findIndex(function (p) { return p.img && p.img !== NO_PHOTO; }));
      }
      if (keepId) {
        for (var i = 0; i < view.length; i++) if (view[i].id === keepId) { idx = i; break; }
      }
      show(idx);
    }

    function currentId() { return view[state.index] && view[state.index].id; }

    section.addEventListener('click', function (e) {
      var t = e.target.closest('button');
      if (!t || !section.contains(t)) return;
      if (t.hasAttribute('data-mh-step')) { show(state.index + (+t.getAttribute('data-mh-step'))); return; }
      if (t.hasAttribute('data-mh-i')) {
        show(+t.getAttribute('data-mh-i'));
        if (t.classList.contains('mh-card')) {
          var top = section.getBoundingClientRect().top + window.scrollY - 12;
          window.scrollTo({ top: top, behavior: 'smooth' });
        }
        return;
      }
      if (t.hasAttribute('data-mh-line') && t.tagName === 'BUTTON') { state.line = t.getAttribute('data-mh-line'); refresh(); return; }
      if (t.hasAttribute('data-mh-clear')) {
        var inp = $('[data-mh-search]');
        inp.value = ''; state.q = ''; t.hidden = true;
        refresh();
        inp.focus();
        return;
      }
      if (t.hasAttribute('data-mh-sort')) { var id = currentId(); state.sort = state.sort === 'newest' ? 'oldest' : 'newest'; refresh(id); return; }
      if (t.hasAttribute('data-mh-year')) {
        var yr = t.getAttribute('data-mh-year');
        var yearIdx = -1;
        for (var i = 0; i < view.length; i++) {
          if (yearOf(view[i]) !== yr) continue;
          if (!hasCatalog(slug) || (view[i].img && view[i].img !== NO_PHOTO)) { yearIdx = i; break; }
          if (yearIdx < 0) yearIdx = i;
        }
        if (yearIdx >= 0) show(yearIdx);
        return;
      }
      if (t.hasAttribute('data-mh-viewall')) {
        state.grid = !state.grid;
        if (state.grid) buildGrid();
        grid.hidden = !state.grid;
        t.setAttribute('aria-expanded', state.grid ? 'true' : 'false');
        t.textContent = state.grid ? 'Hide grid' : 'View all';
        show(state.index, { scroll: false });
      }
    });

    section.addEventListener('input', function (e) {
      if (!e.target.matches('[data-mh-search]')) return;
      state.q = e.target.value.trim();
      $('[data-mh-clear]').hidden = !e.target.value;
      refresh();
    });
    section.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && e.target.matches('[data-mh-search]') && e.target.value) {
        e.target.value = ''; state.q = '';
        $('[data-mh-clear]').hidden = true;
        refresh();
        return;
      }
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.target.closest('input, textarea, select')) return;
      e.preventDefault();
      show(state.index + (e.key === 'ArrowRight' ? 1 : -1));
    });

    // Pointer swipe on the hero photo.
    var sx = 0, sy = 0, tracking = false;
    hero.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      tracking = true; sx = e.clientX; sy = e.clientY;
    });
    hero.addEventListener('pointerup', function (e) {
      if (!tracking) return;
      tracking = false;
      var dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) show(state.index + (dx < 0 ? 1 : -1));
    });
    hero.addEventListener('pointercancel', function () { tracking = false; });

    section.hidden = false;
    refresh();
  }

  function start() {
    var sections = document.querySelectorAll('[data-maker-history]');
    if (!sections.length) return;
    var run = function () { sections.forEach(init); };
    // Fetch after load so the history never competes with the page's own assets.
    if (document.readyState === 'complete') run();
    else window.addEventListener('load', run, { once: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
