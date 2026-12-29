(function (global) {
  'use strict';

  var SW_LIMIT = 10;
  var DEBOUNCE_MS = 120;

  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function money(price, currency) {
    if (price === null || price === undefined || price === '' || isNaN(Number(price))) return '';
    var n = Number(price);
    var s = Number.isInteger(n) ? '$' + n : '$' + n.toFixed(2);
    if (currency && String(currency).toUpperCase() !== 'USD') {
      s += ' ' + String(currency).toUpperCase();
    }
    return s;
  }

  function fmtDate(date, approx) {
    if (!date) return '';
    try {
      if (global.MPCatalog && typeof global.MPCatalog.formatDate === 'function') {
        return global.MPCatalog.formatDate(date, approx);
      }
    } catch (e) { /* fall through */ }
    return String(date);
  }

  function fmtDay(date) {
    if (!date) return '';
    if (global.MPCatalog && typeof global.MPCatalog.formatDay === 'function') return global.MPCatalog.formatDay(date);
    return fmtDate(date, false);
  }

  function labelText(label) {
    if (label === 'current') return 'In stock';
    if (label === 'soldout') return 'Sold out';
    if (label === 'past') return 'Past catalog';
    return '';
  }

  function pillHtml(label) {
    if (!label) return '';
    var cls = label === 'current' ? 'mc-cat-in' : label === 'soldout' ? 'mc-cat-out' : 'mc-cat-past';
    return '<span class="mc-cat-pill ' + cls + '">' + esc(labelText(label)) + '</span>';
  }

  function swStatusLabel(status) {
    if (status === 'in') return { cls: 'mc-cat-in', text: 'In stock' };
    if (status === 'out') return { cls: 'mc-cat-out', text: 'Sold out' };
    return { cls: 'mc-cat-past', text: 'Not listed any more' };
  }

  function pickerHtml(key, opts) {
    opts = opts || {};
    var k = esc(key);
    var label = opts.label || 'Link to a catalog pen';
    var placeholder = opts.placeholder || 'Search Stock Watch and past catalog…';
    var initialQuery = opts.initialQuery || '';
    return '' +
      '<div class="mc-cat-picker" data-cat-picker="' + k + '">' +
        '<label for="mc-cat-q-' + k + '">' + esc(label) + '</label>' +
        '<input id="mc-cat-q-' + k + '" type="search" role="combobox"' +
          ' aria-expanded="false" aria-autocomplete="list" aria-controls="mc-cat-list-' + k + '"' +
          ' autocomplete="off" placeholder="' + esc(placeholder) + '"' +
          ' value="' + esc(initialQuery) + '">' +
        '<div class="mc-cat-filters" role="group" aria-label="Filter catalog results" hidden>' +
          '<button type="button" class="mc-cat-chip-btn" data-cat-filter="all" aria-pressed="true">All</button>' +
          '<button type="button" class="mc-cat-chip-btn" data-cat-filter="current" aria-pressed="false">In stock</button>' +
          '<button type="button" class="mc-cat-chip-btn" data-cat-filter="soldout" aria-pressed="false">Sold out</button>' +
          '<button type="button" class="mc-cat-chip-btn" data-cat-filter="past" aria-pressed="false">Past catalog</button>' +
        '</div>' +
        '<ul class="mc-cat-results" role="listbox" id="mc-cat-list-' + k + '"></ul>' +
        '<p class="mc-cat-status mc-muted" aria-live="polite"></p>' +
      '</div>';
  }

  function resultRowHtml(item) {
    var thumb = item.image
      ? '<img class="mc-cat-thumb" src="' + esc(item.image) + '" alt="" loading="lazy">'
      : '<span class="mc-cat-thumb mc-cat-thumb-empty" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m15 5 4 4M4 20l4.5-1L20 7.5a2.1 2.1 0 0 0-3-3L5.5 16 4 20Z"/></svg></span>';
    var name = esc(item.name || item.title || '');
    var sub = [];
    if (item.maker) sub.push(esc(item.maker));
    if (item.isRetailer && item.shop) sub.push(esc(item.shop));
    var subline = sub.join(' &middot; ');
    var dateText = '';
    if (item.source === 'hist' && item.date) {
      dateText = 'Released ' + esc(fmtDate(item.date, item.dateApprox));
    } else if (item.source === 'sw' && item.date) {
      dateText = 'Listed ' + esc(fmtDate(item.date, false));
    }
    var price = money(item.price, item.currency);
    return '' +
      '<li role="option" tabindex="-1" data-cat-id="' + esc(item.catalogId) + '">' +
        thumb +
        '<span class="mc-cat-body">' +
          '<span class="mc-cat-name">' + name + '</span>' +
          (subline ? '<span class="mc-cat-sub">' + subline + '</span>' : '') +
          '<span class="mc-cat-meta">' +
            pillHtml(item.label) +
            (dateText ? '<span class="mc-cat-date">' + dateText + '</span>' : '') +
            (price ? '<span class="mc-cat-price">' + esc(price) + '</span>' : '') +
          '</span>' +
        '</span>' +
      '</li>';
  }

  function bindPicker(root, key, handlers) {
    if (!root) return;
    handlers = handlers || {};
    var picker = root.querySelector('[data-cat-picker="' + key + '"]') || root.querySelector('.mc-cat-picker');
    if (!picker) return;
    var input = picker.querySelector('input');
    var list = picker.querySelector('.mc-cat-results');
    var status = picker.querySelector('.mc-cat-status');
    var filters = picker.querySelector('.mc-cat-filters');
    if (!input || !list) return;

    var state = { filter: 'all', results: [], timer: null, reqSeq: 0, activeIndex: -1 };

    function setStatus(text) {
      if (status) status.textContent = text || '';
    }
    function setExpanded(on) {
      input.setAttribute('aria-expanded', on ? 'true' : 'false');
    }
    function showFilters(on) {
      if (filters) filters.hidden = !on;
    }
    function updatePressed() {
      if (!filters) return;
      var btns = filters.querySelectorAll('[data-cat-filter]');
      for (var i = 0; i < btns.length; i++) {
        var f = btns[i].getAttribute('data-cat-filter');
        btns[i].setAttribute('aria-pressed', f === state.filter ? 'true' : 'false');
      }
    }

    function renderResults() {
      list.innerHTML = state.results.map(resultRowHtml).join('');
      state.activeIndex = -1;
      setExpanded(state.results.length > 0);
    }

    function runSearch() {
      var q = input.value.trim();
      if (!q) {
        state.results = [];
        renderResults();
        setStatus('');
        showFilters(false);
        return;
      }
      showFilters(true);
      updatePressed();
      setStatus('Loading catalog…');
      var seq = ++state.reqSeq;

      var ready = (global.MPCatalog && global.MPCatalog.ready)
        ? Promise.resolve()
        : (global.MPCatalog && typeof global.MPCatalog.load === 'function' ? global.MPCatalog.load() : Promise.reject(new Error('no catalog')));

      ready.then(function () {
        return global.MPCatalog.search(q, { limit: SW_LIMIT, filter: state.filter });
      }).then(function (results) {
        if (seq !== state.reqSeq) return;
        state.results = results || [];
        renderResults();
        if (state.results.length === 0) {
          setStatus('No catalog matches. You can still type the pen in by hand.');
        } else {
          setStatus('');
        }
      }).catch(function () {
        if (seq !== state.reqSeq) return;
        state.results = [];
        renderResults();
        setStatus('Catalog data unavailable right now.');
      });
    }

    function scheduleSearch() {
      if (state.timer) clearTimeout(state.timer);
      state.timer = setTimeout(function () {
        state.timer = null;
        runSearch();
      }, DEBOUNCE_MS);
    }

    function setActive(index) {
      var items = list.querySelectorAll('[role="option"]');
      if (!items.length) { state.activeIndex = -1; return; }
      if (index < 0) index = items.length - 1;
      if (index >= items.length) index = 0;
      state.activeIndex = index;
      for (var i = 0; i < items.length; i++) {
        items[i].classList.toggle('is-active', i === index);
      }
      items[index].scrollIntoView({ block: 'nearest' });
    }

    function findResult(id) {
      for (var i = 0; i < state.results.length; i++) {
        if (state.results[i].catalogId === id) return state.results[i];
      }
      return null;
    }

    function pick(id) {
      var item = findResult(id);
      if (item && typeof handlers.onPick === 'function') handlers.onPick(item);
    }

    input.addEventListener('input', scheduleSearch);

    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (state.results.length) setActive(state.activeIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (state.activeIndex <= 0) { input.focus(); state.activeIndex = -1; }
        else setActive(state.activeIndex - 1);
      } else if (e.key === 'Enter') {
        if (state.activeIndex >= 0 && state.results[state.activeIndex]) {
          e.preventDefault();
          pick(state.results[state.activeIndex].catalogId);
        }
      } else if (e.key === 'Escape') {
        state.results = [];
        renderResults();
        setStatus('');
      }
    });

    list.addEventListener('keydown', function (e) {
      var li = e.target && e.target.closest ? e.target.closest('[role="option"]') : null;
      var items = Array.prototype.slice.call(list.querySelectorAll('[role="option"]'));
      var idx = items.indexOf(li);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (idx < items.length - 1) { items[idx + 1].focus(); state.activeIndex = idx + 1; }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (idx > 0) { items[idx - 1].focus(); state.activeIndex = idx - 1; }
        else { input.focus(); state.activeIndex = -1; }
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (li) pick(li.getAttribute('data-cat-id'));
      } else if (e.key === 'Escape') {
        state.results = [];
        renderResults();
        setStatus('');
        input.focus();
      }
    });

    list.addEventListener('click', function (e) {
      var li = e.target && e.target.closest ? e.target.closest('[role="option"]') : null;
      if (li) pick(li.getAttribute('data-cat-id'));
    });

    if (filters) {
      filters.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('[data-cat-filter]') : null;
        if (!btn) return;
        state.filter = btn.getAttribute('data-cat-filter') || 'all';
        updatePressed();
        runSearch();
      });
    }

    if (optsInitialQuery()) {
      runSearch();
    }

    function optsInitialQuery() {
      return input.value.trim().length > 0;
    }
  }

  function isLoaded() {
    return !!(global.MPCatalog && global.MPCatalog.ready);
  }

  function chipHtml(catalogId) {
    if (!catalogId) return '';
    var parsed = null;
    try { parsed = global.MPCatalog.parseId(catalogId); } catch (e) { parsed = null; }
    if (!parsed) return '';
    var name = 'Linked to catalog';
    var label = '';
    if (isLoaded()) {
      var item = null;
      try { item = global.MPCatalog.get(catalogId); } catch (e) { item = null; }
      if (item) {
        name = item.name || item.title || name;
        label = item.label || (parsed.kind === 'sw' ? 'current' : 'past');
      } else if (parsed.kind === 'hist') {
        label = 'past';
      }
    } else if (parsed.kind === 'hist') {
      label = 'past';
    }
    return '' +
      '<div class="mc-cat-chip">Linked: ' + esc(name) +
        ' ' + (label ? pillHtml(label) : '') +
        ' <button type="button" data-cat-unlink aria-label="Remove catalog link">&#x2715;</button>' +
      '</div>';
  }

  function footerButtons() {
    return '' +
      '<div class="mc-cat-card-foot">' +
        '<button type="button" class="mc-btn mc-btn-sm" data-cat-link>Change link</button>' +
        '<button type="button" class="mc-btn mc-btn-sm mc-btn-ghost" data-cat-unlink>Remove link</button>' +
      '</div>';
  }

  function unlinkedCardHtml() {
    return '' +
      '<div class="mc-card mc-cat-card">' +
        '<div class="mc-section-head"><h2>Catalog link</h2></div>' +
        '<p class="mc-muted">Not linked to Stock Watch or the past catalog.</p>' +
        '<button type="button" class="mc-btn mc-btn-sm" data-cat-link>Link to catalog</button>' +
      '</div>';
  }

  function loadingCardHtml() {
    return '' +
      '<div class="mc-card mc-cat-card">' +
        '<div class="mc-section-head"><h2>Catalog link</h2></div>' +
        '<p class="mc-muted">Loading Stock Watch…</p>' +
      '</div>';
  }

  function swCardHtml(pen, details) {
    var st = swStatusLabel(details.status);
    var item = details.item || {};
    var name = item.name || pen.model || '';
    var maker = details.maker || item.maker || pen.maker || '';
    var shop = details.shop || item.shop || '';
    var price = (details.price !== undefined && details.price !== null) ? details.price : item.price;
    var currency = details.currency || item.currency;
    var url = details.url || item.url || '';

    var h = '<div class="mc-card mc-cat-card">';
    h += '<div class="mc-section-head"><h2>Stock Watch</h2></div>';
    h += '<div class="mc-cat-card-head">';
    h += '<span class="mc-cat-pill ' + st.cls + '">' + esc(st.text) + '</span>';
    if (details.preorder) h += '<span class="mc-cat-note">Preorder</span>';
    h += '</div>';
    h += '<p class="mc-cat-card-title">' + esc(name) + '</p>';
    var subParts = [maker];
    if (shop && String(shop).toLowerCase() !== String(maker || '').toLowerCase()) subParts.push(shop);
    if (maker || shop) {
      h += '<p class="mc-cat-card-sub mc-muted">' + esc(subParts.filter(Boolean).join(' · ')) + '</p>';
    }
    if (price !== null && price !== undefined) {
      h += '<p class="mc-cat-card-price">' + esc(money(price, currency)) + '</p>';
    }
    if (url) {
      h += '<p><a class="mc-cat-link" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">View listing</a></p>';
    }

    var prices = Array.isArray(details.priceHistory) ? details.priceHistory : [];
    h += '<div class="mc-cat-block">';
    h += '<h3>Price history</h3>';
    var distinct = {};
    prices.forEach(function (e) { if (e && e.price != null) distinct[Number(e.price).toFixed(2)] = true; });
    if (Object.keys(distinct).length >= 2) {
      h += '<ul class="mc-cat-list">';
      for (var i = 0; i < prices.length; i++) {
        var e = prices[i];
        var when = e.date ? esc(fmtDay(e.date)) : '';
        var kindText = e.type === 'current' ? 'now' : e.type === 'sold_out' ? 'sold out' : e.type === 'restock' ? 'restocked' : (e.type || '');
        var line = [];
        if (when) line.push(when);
        line.push(money(e.price, e.currency || currency));
        if (kindText) line.push(kindText);
        h += '<li>' + esc(line.join(' · ')) + '</li>';
      }
      h += '</ul>';
    } else {
      h += '<p class="mc-muted">No price changes recorded' +
        (price !== null && price !== undefined ? ' — current price ' + esc(money(price, currency)) : '') + '.</p>';
    }
    h += '</div>';

    var sold = Array.isArray(details.sold) ? details.sold : [];
    h += '<div class="mc-cat-block">';
    h += '<h3>Recently sold</h3>';
    if (sold.length) {
      h += '<ul class="mc-cat-list">';
      var max = Math.min(5, sold.length);
      for (var j = 0; j < max; j++) {
        var s = sold[j];
        h += '<li>' + esc([s.date ? fmtDay(s.date) : '', money(s.price, s.currency)].filter(Boolean).join(' · ')) + '</li>';
      }
      h += '</ul>';
    } else {
      h += '<p class="mc-muted">No recorded sales for this pen yet.</p>';
    }
    h += '</div>';

    if (details.suggestion && details.suggestion.value !== null && details.suggestion.value !== undefined) {
      var sug = details.suggestion;
      h += '<div class="mc-cat-block mc-cat-suggest">';
      h += '<p>Suggested value ' + esc(money(sug.value)) +
        ' · median of ' + esc(sug.count) + ' sale' + (Number(sug.count) === 1 ? '' : 's') +
        (sug.from || sug.to ? ', ' + esc(fmtDay(sug.from || sug.to)) + (sug.to && sug.from && sug.to !== sug.from ? ' – ' + esc(fmtDay(sug.to)) : '') : '') + '</p>';
      var estEqual = pen && pen.estValue !== null && pen.estValue !== undefined &&
        Math.abs(Number(pen.estValue) - Number(sug.value)) < 0.005;
      if (estEqual) {
        h += '<p class="mc-muted">Matches your Est. Value</p>';
      } else {
        h += '<button type="button" class="mc-btn mc-btn-sm" data-cat-use-value="' + esc(sug.value) + '">Use ' + esc(money(sug.value)) + ' as Est. Value</button>';
      }
      h += '</div>';
    }

    h += footerButtons();
    h += '</div>';
    return h;
  }

  function histCardHtml(pen, parsed) {
    var details = null;
    try { details = global.MPCatalog.histDetails(pen.catalogId); } catch (e) { details = null; }
    var h = '<div class="mc-card mc-cat-card">';
    h += '<div class="mc-section-head"><h2>Model History</h2></div>';
    if (!details) {
      h += '<p class="mc-muted">Linked past catalog item not found.</p>';
      h += footerButtons();
      h += '</div>';
      return h;
    }
    h += '<div class="mc-cat-card-head"><span class="mc-cat-pill mc-cat-past">Past catalog</span></div>';
    h += '<p class="mc-cat-card-title">' + esc(details.title || details.item && details.item.title || pen.model || '') + '</p>';
    if (details.maker) {
      h += '<p class="mc-cat-card-sub mc-muted">' + esc(details.maker) + '</p>';
    }
    if (details.date) {
      h += '<p class="mc-cat-card-sub">Released ' + esc(fmtDate(details.date, details.dateApprox)) + '</p>';
    }
    if (details.price !== null && details.price !== undefined) {
      h += '<p class="mc-cat-card-price">' + esc(money(details.price)) + '</p>';
    }
    if (details.line) {
      h += '<p class="mc-cat-card-sub mc-muted">Line: ' + esc(details.line) + '</p>';
    }
    var img = details.image || details.item && details.item.image;
    if (img) {
      h += '<p><img class="mc-cat-card-photo" src="' + esc(img) + '" alt="" loading="lazy"></p>';
    }
    if (details.pageUrl) {
      h += '<p><a class="mc-cat-link" href="' + esc(details.pageUrl) + '" target="_blank" rel="noopener noreferrer">View on maker page</a></p>';
    }
    h += footerButtons();
    h += '</div>';
    return h;
  }

  function penCardHtml(pen) {
    pen = pen || {};
    if (!pen.catalogId) return unlinkedCardHtml();
    var parsed = null;
    try { parsed = global.MPCatalog.parseId(pen.catalogId); } catch (e) { parsed = null; }
    if (!parsed) return unlinkedCardHtml();
    if (!isLoaded()) return loadingCardHtml();

    if (parsed.kind === 'sw') {
      var details = null;
      try { details = global.MPCatalog.swDetails(pen.catalogId); } catch (e) { details = null; }
      if (!details) return loadingCardHtml();
      return swCardHtml(pen, details);
    }
    return histCardHtml(pen, parsed);
  }

  function wishHtml(w) {
    w = w || {};
    if (!w.catalogId) {
      return '<button type="button" class="mc-btn mc-btn-sm" data-cat-link>Link to catalog</button>';
    }
    var parsed = null;
    try { parsed = global.MPCatalog.parseId(w.catalogId); } catch (e) { parsed = null; }
    if (!parsed) {
      return '<button type="button" class="mc-btn mc-btn-sm" data-cat-link>Link to catalog</button>';
    }

    var h = '';
    if (parsed.kind === 'sw') {
      var status = 'missing';
      var target = '';
      try {
        var d = global.MPCatalog.swDetails(w.catalogId);
        if (d) {
          status = d.status || 'missing';
          target = d.maker || d.shop || '';
        }
      } catch (e) { /* default */ }
      var st = swStatusLabel(status);
      h += '<span class="mc-cat-pill ' + st.cls + '">' + esc(st.text) + '</span>';
      if (!w.bought) {
        var alertHref = '';
        try { alertHref = global.MPCatalog.alertUrl(w.catalogId) || ''; } catch (e2) { alertHref = ''; }
        if (alertHref) {
          h += ' <a class="mc-btn mc-btn-sm" data-cat-alert href="' + esc(alertHref) + '" target="_blank" rel="noopener noreferrer">Get restock alert</a>';
          h += ' <span class="mc-wish-sub">Opens Stock Watch on this pen. Tap the bell there to turn on alerts for ' + esc(target || 'this pen') + '.</span>';
        }
      }
    } else {
      h += '<span class="mc-cat-pill mc-cat-past">Past catalog</span>';
    }
    h += ' <button type="button" class="mc-btn mc-btn-sm mc-btn-ghost" data-cat-link>Change link</button>';
    return h;
  }

  global.MPCatalogUI = {
    pickerHtml: pickerHtml,
    bindPicker: bindPicker,
    chipHtml: chipHtml,
    penCardHtml: penCardHtml,
    wishHtml: wishHtml,
    labelText: labelText,
    _esc: esc
  };
})(window);
