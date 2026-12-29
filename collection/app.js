/* collection/app.js — My Collection UI.
 * Plain ES2019 browser script. Uses window.MPModel, window.MPStore, window.MPDemo (demo mode).
 */
(function () {
  'use strict';

  /* ================================================================== helpers */

  var M = window.MPModel;
  var appEl, navEl, bannerEl, toastTimer = null, modalEl;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function safeLink(u) {
    var s = String(u || '').trim();
    return /^https?:\/\//i.test(s) ? s : '';
  }

  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function penTitle(p) {
    var maker = String(p.maker || '').trim();
    var model = String(p.model || '').trim();
    if (maker && model.toLowerCase().indexOf(maker.toLowerCase()) === 0) return model;
    return (maker + ' ' + model).trim();
  }


  /* ===== next: currency, aliases ===== */
  var nextAliasReady = null;
  function nextLoadAliases() {
    if (nextAliasReady) return nextAliasReady;
    if (!window.MPMakerAliases) return Promise.resolve();
    nextAliasReady = Promise.all([
      fetch('/makers.json').then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }),
      fetch('/data/retailer-brand-aliases.json').then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; })
    ]).then(function (res) {
      var makers = Array.isArray(res[0]) ? res[0] : (res[0].makers || []);
      var extra = [];
      if (state.data && state.data.pens) state.data.pens.forEach(function (p) { if (p.maker) extra.push({ name: p.maker, slug: '' }); });
      window.MPMakerAliases.init(makers.concat(extra), res[1] || {});
    }).catch(function () {});
    return nextAliasReady;
  }
  function nextAliasNames(q) {
    if (!window.MPMakerAliases || !q) return [];
    try { return window.MPMakerAliases.lookup(q) || []; } catch (e) { return []; }
  }
  function nextCanonicalMaker(s) {
    var raw = String(s || '').trim();
    if (!raw || !window.MPMakerAliases) return null;
    try { return window.MPMakerAliases.canonical(raw); } catch (e) { return null; }
  }
  function nextDefaultCurrency() {
    var c = state.data && state.data.settings && state.data.settings['Currency'];
    c = String(c || 'USD').toUpperCase();
    return window.MPCurrency && window.MPCurrency.CODES.indexOf(c) >= 0 ? c : 'USD';
  }
  function nextApplyCurrency() {
    if (!window.MPCurrency) return;
    window.MPCurrency.setDefaultCode(nextDefaultCurrency());
  }
  function nextRecordCurrency(txn) {
    if (window.MPCurrency) return window.MPCurrency.recordCurrency(txn);
    return (txn && txn.currency) || 'USD';
  }
  // Build a display copy with amounts converted into the default currency.
  // Original records in state.data stay unchanged so edits save the recorded amounts.
  function nextDisplayData(data) {
    if (!data || !window.MPCurrency) return data;
    nextApplyCurrency();
    var target = window.MPCurrency.defaultCode();
    var unconverted = 0;
    var copy = Object.assign({}, data);
    copy.txns = (data.txns || []).map(function (t) {
      var from = nextRecordCurrency(t);
      if (from === target) return t;
      var c = Object.assign({}, t);
      ['amount', 'shipping', 'fees', 'tradeValue'].forEach(function (k) {
        if (c[k] === null || c[k] === undefined || c[k] === '') return;
        var v = window.MPCurrency.convert(Number(c[k]), from, target);
        if (v === null) { unconverted++; }
        else c[k] = Math.round(v * 100) / 100;
      });
      return c;
    });
    copy.pens = (data.pens || []).map(function (p) {
      var details = window.MPNextForm ? window.MPNextForm.parseDetails(p.extraDetails || '') : {};
      var from = details['Value currency'] || 'USD';
      if (p.estValue === null || p.estValue === undefined || p.estValue === '' || from === target) return p;
      var v = window.MPCurrency.convert(Number(p.estValue), from, target);
      if (v === null) { unconverted++; return p; }
      var c = Object.assign({}, p);
      c.estValue = Math.round(v * 100) / 100;
      return c;
    });
    state.nextUnconverted = unconverted;
    return copy;
  }
  function nextBuild(data) {
    return M.build(nextDisplayData(data), todayStr());
  }

  function money(n) {
    if (window.MPCurrency) return window.MPCurrency.format(n, window.MPCurrency.defaultCode());
    return M && M.money ? M.money(n) : String(n);
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function monthKey(dateStr) { return dateStr ? String(dateStr).slice(0, 7) : ''; }

  function fmtTs(dateStr) { return uxFullDate(dateStr); }

  function parseNum(v) {
    if (v === null || v === undefined) return null;
    var s = String(v).trim();
    if (!s) return null;
    var n = Number(s.replace(/[$,]/g, ''));
    return isFinite(n) ? n : null;
  }

  function toast(msg, isError) {
    if (window.MPUXToast) {
      window.MPUXToast.show(msg, { error: !!isError });
      return;
    }
    if (toastTimer) clearTimeout(toastTimer);
    var el = $('#mc-toast');
    el.textContent = msg;
    el.className = 'mc-toast' + (isError ? ' is-error' : '');
    el.hidden = false;
    toastTimer = setTimeout(function () {
      el.hidden = true;
      toastTimer = null;
    }, isError ? 3600 : 2000);
  }

  function setBusy(btn, busy, label) {
    if (!btn) return;
    if (busy) {
      btn.disabled = true;
      if (!btn.dataset.origLabel) btn.dataset.origLabel = btn.textContent;
      btn.textContent = label || 'Saving…';
    } else {
      btn.disabled = false;
      if (btn.dataset.origLabel) {
        btn.textContent = btn.dataset.origLabel;
        delete btn.dataset.origLabel;
      }
    }
  }

  /* Wrap store writes: disable button, toast on success/error. */
  function saveAction(btn, fn) {
    if (!isOnline()) {
      toast("You're offline. Changes can't be saved right now.", true);
      return Promise.resolve(null);
    }
    setBusy(btn, true);
    return Promise.resolve().then(fn).then(function (res) {
      setBusy(btn, false);
      toast('Saved');
      return res;
    }).catch(function (err) {
      setBusy(btn, false);
      toast(err && err.message ? err.message : 'Something went wrong.', true);
      throw err;
    });
  }

  function isOnline() {
    if (state.demo) return true;
    return navigator.onLine !== false;
  }

  /* ================================================================== state */

  var state = {
    demo: false,
    configured: false,
    signedIn: false,
    loading: false,
    error: null,
    data: null,
    model: null,
    view: 'dashboard',
    penId: null,
    filters: {
      search: '',
      maker: '',
      material: '',
      status: 'Owned',
      sort: 'Newest',
      spendGrain: 'month',
      usagePeriod: '30',
      logType: '',
      logPen: ''
    },
    history: [],
    historyByMaker: {},
    addTab: 'pen',
    photoCounting: {}
  };

  function dataApi() {
    return state.demo ? window.MPDemo : window.MPStore;
  }

  /* ================================================================== history */

  var HISTORY_FILES = [
    'billetspin.json',
    'confounded-machine.json',
    'grimsmo.json',
    'machinewise.json',
    'magnus-pens.json',
    'oz-machine-company.json',
    'seguin.json',
    'tactile-turn.json',
    'the-right-choice-painting-company.json'
  ];

  function loadHistory() {
    var fetches = HISTORY_FILES.map(function (file) {
      return fetch('/data/history/' + file, { cache: 'force-cache' })
        .then(function (r) {
          if (!r.ok) return null;
          return r.json();
        })
        .catch(function () { return null; });
    });
    return Promise.all(fetches).then(function (list) {
      state.history = list.filter(function (h) { return h && Array.isArray(h.pens); });
      state.historyByMaker = {};
      state.history.forEach(function (h) {
        var key = normMaker(h.name || h.maker || '');
        if (key) state.historyByMaker[key] = h;
      });
    });
  }

  function normMaker(s) {
    return String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function makersFromHistory() {
    var names = state.history.map(function (h) { return h.name || h.maker || ''; }).filter(Boolean);
    // Also from existing pens.
    if (state.model) {
      state.model.pens.forEach(function (p) { if (p.maker) names.push(p.maker); });
    }
    var seen = {}, out = [];
    names.forEach(function (n) {
      var k = normMaker(n);
      if (!k || seen[k]) return;
      seen[k] = true;
      out.push(n);
    });
    out.sort(function (a, b) { return a.localeCompare(b); });
    return out;
  }

  function modelsForMaker(maker) {
    var h = state.historyByMaker[normMaker(maker)];
    var out = [];
    if (h) {
      h.pens.forEach(function (p) {
        if (p && p.title && out.indexOf(p.title) < 0) out.push(p.title);
      });
    }
    // Also existing pens of this maker.
    if (state.model) {
      state.model.pens.forEach(function (p) {
        if (normMaker(p.maker) === normMaker(maker) && p.model && out.indexOf(p.model) < 0) out.push(p.model);
      });
    }
    return out;
  }

  function matchCatalog(maker, model) {
    var h = state.historyByMaker[normMaker(maker)];
    if (!h || !model) return null;
    var cand = String(model).trim().toLowerCase();
    if (!cand) return null;
    var needle = normMaker(cand);
    var found = null;
    for (var i = 0; i < h.pens.length; i++) {
      var p = h.pens[i];
      if (!p || !p.title) continue;
      var t = String(p.title).trim().toLowerCase();
      if (!t) continue;
      // exact or contains (case-insensitive), prefer exact
      if (t === cand) { found = p; break; }
      if (!found && (t.indexOf(cand) >= 0 || normMaker(t).indexOf(needle) >= 0)) found = p;
    }
    if (!found) return null;
    var slug = h.maker || h.name || '';
    return {
      catalogId: slug + '/' + found.id,
      officialPhoto: found.thumb || found.img || ''
    };
  }

  /* ================================================================== init */

  function init() {
    appEl = $('#mc-app');
    navEl = $('#mc-nav');
    bannerEl = $('#mc-banner');
    modalEl = $('#mc-modal');

    var params = new URLSearchParams(location.search);
    state.demo = params.get('demo') === '1';
    state.configured = window.MPStore ? window.MPStore.isConfigured() : false;

    wireNav();
    wireAccount();
    if (window.MPUXDesktop) window.MPUXDesktop.init(ux);
    wireHash();
    wireOnline();
    wireModal();

    window.addEventListener('hashchange', onHashChange);

    if (state.demo) {
      state.signedIn = true;
      startLoad(true);
    } else if (!state.configured) {
      renderSignedOut(true);
    } else if (window.MPStore.isSignedIn()) {
      state.signedIn = true;
      afterSignIn();
    } else {
      renderSignedOut(false);
    }
  }

  function wireNav() {
    navEl.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-view]');
      if (!btn) return;
      var v = btn.getAttribute('data-view');
      if (v === 'add' && !qaSaving) {
        var wasTxn = state.addTab === 'txn';
        state.addTab = 'pen';
        if (wasTxn && location.hash === '#add') { renderAdd(); return; }
      }
      location.hash = '#' + v;
    });
  }

  function wireAccount() {
    var btn = $('#mc-account');
    if (!btn) return;
    btn.addEventListener('click', function () {
      doAccountAction(btn);
    });
  }

  function updateAccountButton() {
    var btn = $('#mc-account');
    if (!btn) return;
    if (!state.signedIn) {
      btn.hidden = true;
      return;
    }
    btn.hidden = false;
    btn.textContent = state.demo ? 'Exit demo' : 'Sign out';
  }

  function doAccountAction(btn) {
    if (state.demo) {
      // Leave demo: go back to clean URL.
      var url = location.pathname;
      location.href = url;
      return;
    }
    confirmModal('Sign out?', 'You can sign back in anytime with Google.', 'Sign out', function () {
      setBusy(btn, true, 'Signing out…');
      if (uxPending.length) {
        uxFlush().then(function () {
          if (uxRestoredAfterFailure) { uxRestoredAfterFailure = false; setBusy(btn, false); return; }
          state.signedIn = false;
          state.data = null;
          state.model = null;
          updateAccountButton();
          Promise.resolve(window.MPStore.signOut()).then(function () {
            setBusy(btn, false);
            navEl.hidden = true;
            renderSignedOut(false);
          });
        });
        return;
      }
      state.signedIn = false;
      state.data = null;
      state.model = null;
      updateAccountButton();
      var p = window.MPStore.signOut();
      Promise.resolve(p).then(function () {
        navEl.hidden = true;
        renderSignedOut(false);
      });
    });
  }

  function wireOnline() {
    window.addEventListener('online', updateOfflineBanner);
    window.addEventListener('offline', updateOfflineBanner);
  }

  function updateOfflineBanner() {
    if (state.demo) return;
    if (navigator.onLine === false) {
      showBanner("You're offline. Changes can't be saved right now.", true);
    } else if (bannerEl.getAttribute('data-kind') === 'offline') {
      hideBanner();
    }
  }

  function showBanner(text, warn) {
    bannerEl.textContent = text;
    bannerEl.className = 'mc-banner' + (warn ? ' is-warn' : '');
    bannerEl.hidden = false;
  }
  function hideBanner() {
    bannerEl.hidden = true;
    bannerEl.textContent = '';
    bannerEl.removeAttribute('data-kind');
  }

  function wireHash() {
    if (!location.hash) location.hash = '#dashboard';
  }

  function onHashChange() {
    if (!state.signedIn || !state.data) return;
    parseHashAndRender();
  }

  function parseHashAndRender() {
    var h = (location.hash || '#dashboard').replace(/^#/, '');
    var parts = h.split('/');
    var view = parts[0] || 'dashboard';
    state.penId = null;
    if (view === 'log' && state.pendingLogChart) {
      state.filters.logChart = state.pendingLogChart;
    } else {
      state.filters.logChart = null;
    }
    state.pendingLogChart = null;
    if (view !== 'wishlist') state.wishAdd = false;
    if (view === 'pen' && parts[1]) {
      state.penId = decodeURIComponent(parts[1]);
      state.view = 'pen';
    } else {
      state.view = view;
    }
    if (state.model && state.model.pens.length === 0 && state.view !== 'add' && state.view !== 'wishlist' && state.view !== 'settings') {
      // Empty collection view; still render the current view (dashboard shows empty CTA).
    }
    render();
  }

  /* ================================================================== modal */

  var modalResolve = null;

  function wireModal() {
    modalEl.addEventListener('click', function (e) {
      if (e.target === modalEl) closeModal(null);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !modalEl.hidden) closeModal(null);
    });
  }

  function openModal(html) {
    modalEl.innerHTML = '<div class="mc-sheet" role="dialog" aria-modal="true">' + html + '</div>';
    modalEl.hidden = false;
    var first = modalEl.querySelector('input, select, textarea, button');
    if (first) setTimeout(function () { first.focus(); }, 30);
  }

  function closeModal(result) {
    modalEl.hidden = true;
    modalEl.innerHTML = '';
    if (modalResolve) {
      var r = modalResolve;
      modalResolve = null;
      r(result);
    }
  }

  function confirmModal(title, text, confirmLabel, onConfirm, danger) {
    openModal(
      '<h3>' + esc(title) + '</h3>' +
      '<p>' + esc(text) + '</p>' +
      '<div class="mc-sheet-actions">' +
      '<button type="button" class="mc-btn" data-modal-cancel>Cancel</button>' +
      '<button type="button" class="mc-btn ' + (danger ? 'mc-btn-danger' : 'mc-btn-primary') + '" data-modal-ok>' + esc(confirmLabel || 'Confirm') + '</button>' +
      '</div>'
    );
    modalEl.querySelector('[data-modal-cancel]').addEventListener('click', function () { closeModal(null); });
    modalEl.querySelector('[data-modal-ok]').addEventListener('click', function () { closeModal('ok'); if (onConfirm) onConfirm(); });
  }

  function promptModal(title, fieldsHtml, submitLabel, onSubmit, validate) {
    openModal(
      '<form class="mc-form" id="mc-modal-form">' +
      '<h3>' + esc(title) + '</h3>' +
      fieldsHtml +
      '<div class="mc-sheet-actions">' +
      '<button type="button" class="mc-btn" data-modal-cancel>Cancel</button>' +
      '<button type="submit" class="mc-btn mc-btn-primary">' + esc(submitLabel || 'Save') + '</button>' +
      '</div>' +
      '</form>'
    );
    modalEl.querySelector('[data-modal-cancel]').addEventListener('click', function () { closeModal(null); });
    var form = modalEl.querySelector('#mc-modal-form');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = form.querySelector('button[type="submit"]');
      if (validate && !validate()) return;
      setBusy(btn, true);
      Promise.resolve(onSubmit(form)).then(function (ok) {
        setBusy(btn, false);
        if (ok !== false) closeModal('ok');
      }).catch(function (err) {
        setBusy(btn, false);
        toast(err && err.message ? err.message : 'Something went wrong.', true);
      });
    });
  }

  /* ================================================================== auth flow */

  function renderSignedOut(notConfigured) {
    updateAccountButton();
    state.view = 'signedout';
    navEl.hidden = true;
    hideBanner();
    if (state.demo) return;
    if (notConfigured) {
      appEl.innerHTML =
        '<div class="mc-card mc-center">' +
          '<h1>My Collection</h1>' +
          '<p>Sign in with Google to open your collection. Your pens, transactions and photos stay in your own Google Drive.</p>' +
          '<button type="button" class="mc-btn mc-btn-primary" disabled>Sign in with Google</button>' +
          '<p class="mc-privacy">Google sign-in isn\'t set up yet.</p>' +
          '<p class="mc-privacy">This page only accesses the collection files it creates.</p>' +
        '</div>';
    } else {
      appEl.innerHTML =
        '<div class="mc-card mc-center">' +
          '<h1>My Collection</h1>' +
          '<p>Sign in with Google to open your collection. Your pens, transactions and photos stay in your own Google Drive.</p>' +
          '<button type="button" class="mc-btn mc-btn-primary" id="mc-signin">Sign in with Google</button>' +
          '<p class="mc-privacy">This page only accesses the collection files it creates.</p>' +
        '</div>';
      var btn = $('#mc-signin');
      if (window.MPStore.prepareSignIn) window.MPStore.prepareSignIn();
      if (btn) btn.addEventListener('click', function () {
        setBusy(btn, true, 'Signing in…');
        window.MPStore.signIn().then(function () {
          state.signedIn = true;
          afterSignIn();
        }).catch(function (err) {
          setBusy(btn, false);
          toast(err && err.message ? err.message : 'Sign in failed.', true);
        });
      });
    }
  }

  function afterSignIn() {
    updateAccountButton();
    state.loading = true;
    render();
    window.MPStore.findCollection().then(function (found) {
      state.loading = false;
      if (!found || !found.sheetId) {
        renderFirstRun();
      } else {
        startLoad(false);
      }
    }).catch(function (err) {
      state.loading = false;
      state.error = err;
      renderError();
    });
  }

  function renderFirstRun() {
    navEl.hidden = true;
    appEl.innerHTML =
      '<div class="mc-card mc-center">' +
        '<h1>Create your collection</h1>' +
        '<p>We\'ll create a Google Sheet called “Machined Pens – My Collection” and a private folder for photos in your Drive.</p>' +
        '<button type="button" class="mc-btn mc-btn-primary" id="mc-create">Create my collection</button>' +
        '<div style="margin-top:12px"><button type="button" class="mc-linkbtn" id="mc-find">Find an existing collection</button></div>' +
      '</div>';
    $('#mc-create').addEventListener('click', function () {
      var b = this;
      saveAction(b, function () {
        return window.MPStore.createCollection().then(function () { startLoad(false); });
      }).catch(function () {});
    });
    $('#mc-find').addEventListener('click', function () {
      var b = this;
      setBusy(b, true, 'Searching…');
      window.MPStore.findCollection().then(function (found) {
        setBusy(b, false);
        if (found && found.sheetId) startLoad(false);
        else toast('No existing collection found in your Drive.', true);
      }).catch(function (err) {
        setBusy(b, false);
        toast(err && err.message ? err.message : 'Search failed.', true);
      });
    });
  }

  function startLoad(isDemo) {
    state.loading = true;
    state.error = null;
    render();

    var api = dataApi();
    var historyP = loadHistory();
    var maybeSheetSignIn = state.demo ? Promise.resolve() : Promise.resolve();

    maybeSheetSignIn.then(function () {
      return api.loadAll();
    }).then(function (data) {
      return historyP.then(function () { return data; });
    }).then(function (data) {
      state.data = data;
      nextApplyCurrency();
      state.model = nextBuild(data);
      state.loading = false;
      nextLoadAliases();
      if (window.MPCurrency) window.MPCurrency.loadRates().then(function () {
        if (state.data) { state.model = nextBuild(state.data); if (!state.loading) render(); }
      }).catch(function () {});
      state.signedIn = true;
      updateAccountButton();
      navEl.hidden = false;
      if (state.demo) {
        showBanner('Demo data', false);
        bannerEl.setAttribute('data-kind', 'demo');
      } else {
        updateOfflineBanner();
      }
      // route
      if (!location.hash || location.hash === '#signedout') location.hash = '#dashboard';
      parseHashAndRender();
      // monthly snapshot
      return maybeMonthlySnapshot();
    }).catch(function (err) {
      state.loading = false;
      state.error = err;
      renderError();
    });
  }

  function maybeMonthlySnapshot() {
    if (!state.model || state.demo && isDemoNoWrite()) return Promise.resolve();
    var settings = state.data.settings || {};
    var on = String(settings.monthlySnapshot || 'Off').toLowerCase() === 'on';
    if (!on) return Promise.resolve();
    var mk = monthKey(state.model.today);
    var exists = state.model.snapshots.some(function (s) { return monthKey(s.date) === mk; });
    if (exists) return Promise.resolve();
    return writeSnapshot('Monthly', true).catch(function () { /* silent */ });
  }

  function isDemoNoWrite() {
    // Demo store writes are in-memory and safe; keep this as a hook.
    return false;
  }

  function reloadData() {
    var api = dataApi();
    return api.loadAll().then(function (data) {
      state.data = data;
      state.model = nextBuild(data);
      uxApplyPending();
      render();
      return data;
    });
  }

  /* ================================================================== error */

  function renderError() {
    navEl.hidden = true;
    var msg = state.error && state.error.message ? state.error.message : 'Something went wrong.';
    var needsSignIn = !state.demo && state.error && (state.error.code === 'auth' || state.error.code === 'cancelled' || state.error.status === 401 || !window.MPStore.isSignedIn());
    appEl.innerHTML =
      '<div class="mc-card mc-center">' +
        '<h1>Couldn\'t load your collection</h1>' +
        '<p>' + esc(msg) + '</p>' +
        '<button type="button" class="mc-btn mc-btn-primary" id="mc-retry">' + (needsSignIn ? 'Sign in again' : 'Retry') + '</button>' +
      '</div>';
    $('#mc-retry').addEventListener('click', function () {
      if (state.demo) startLoad(true);
      else if (needsSignIn) {
        var retry = this;
        setBusy(retry, true, 'Signing in…');
        window.MPStore.signIn().then(function () {
          state.signedIn = true;
          state.error = null;
          afterSignIn();
        }).catch(function (err) {
          setBusy(retry, false);
          toast(err && err.message ? err.message : 'Sign in failed.', true);
        });
      }
      else if (state.signedIn) startLoad(false);
      else renderSignedOut(false);
    });
  }

  /* ================================================================== loading */

  function renderLoading() {
    appEl.innerHTML =
      '<p class="mc-loading-text">Loading your collection…</p>' +
      '<div class="mc-skel-stats">' +
        '<div class="mc-skeleton mc-skel-tile"></div>' +
        '<div class="mc-skeleton mc-skel-tile"></div>' +
        '<div class="mc-skeleton mc-skel-tile"></div>' +
        '<div class="mc-skeleton mc-skel-tile"></div>' +
      '</div>' +
      '<div class="mc-skeleton mc-skel-chart"></div>' +
      '<div class="mc-card"><div class="mc-skeleton mc-skel-line"></div><div class="mc-skeleton mc-skel-line" style="width:80%"></div></div>' +
      '<div class="mc-card"><div class="mc-skeleton mc-skel-line"></div><div class="mc-skeleton mc-skel-line" style="width:70%"></div></div>';
  }


  /* ================================================================== catalog links (Stock Watch + past catalog) */

  var catalogState = { loading: false, failed: false };
  var addPick = null;   // catalog item picked on the Add pen form
  var wishPick = null;  // catalog item picked on the wishlist form

  function catalogReady() { return !!(window.MPCatalog && window.MPCatalog.ready); }

  // Load public catalog data once, then re-render the current view if it shows catalog info.
  function ensureCatalog() {
    if (!window.MPCatalog || catalogReady() || catalogState.loading || catalogState.failed) return;
    catalogState.loading = true;
    window.MPCatalog.load().then(function () {
      catalogState.loading = false;
      if (state.view === 'pen' || state.view === 'wishlist') render();
      else refreshChips();
    }).catch(function () {
      catalogState.loading = false;
      catalogState.failed = true;
      if (state.view === 'pen' || state.view === 'wishlist') render();
    });
  }

  function refreshChips() {
    var c = $('#pf-cat-chip');
    if (c && addPick) c.innerHTML = window.MPCatalogUI.chipHtml(addPick.catalogId);
    var w = $('#wf-cat-chip');
    if (w && wishPick) w.innerHTML = window.MPCatalogUI.chipHtml(wishPick.catalogId);
  }

  // Legacy PR #61 ids are "<makerSlug>/<penId>"; store history links as hist:<makerSlug>:<penId>.
  function histId(legacy) {
    if (!legacy) return '';
    if (legacy.indexOf('hist:') === 0 || legacy.indexOf('sw:') === 0) return legacy;
    var i = legacy.indexOf('/');
    return i > 0 ? 'hist:' + legacy.slice(0, i) + ':' + legacy.slice(i + 1) : legacy;
  }

  function openCatalogLinkModal(kind, id) {
    var q = '';
    if (kind === 'pen') { var p = findPen(id); if (p) q = ((p.maker || '') + ' ' + (p.model || '')).trim(); }
    else {
      var w = (state.data.wishlist || []).filter(function (x) { return x.id === id; })[0];
      if (w) q = ((w.maker || '') + ' ' + (w.model || '')).trim();
    }
    openModal(
      '<h3>Link to catalog</h3>' +
      '<p class="mc-muted">Search Stock Watch (in stock and sold out) and past catalog models.</p>' +
      window.MPCatalogUI.pickerHtml('modal', { initialQuery: q }) +
      '<div class="mc-sheet-actions"><button type="button" class="mc-btn" data-modal-cancel>Cancel</button></div>'
    );
    modalEl.querySelector('[data-modal-cancel]').addEventListener('click', function () { closeModal(null); });
    window.MPCatalogUI.bindPicker(modalEl, 'modal', {
      onPick: function (item) {
        closeModal(null);
        if (!isOnline()) { toast("You're offline. Changes can't be saved right now.", true); return; }
        var api = dataApi();
        var job;
        var pendingLink = uxPending.filter(function (x) { return x.kind === (kind === 'pen' ? 'link-pen' : 'link-wish') && String(x.id) === String(id); })[0];
        if (pendingLink && pendingLink.status === 'waiting') {
          clearTimeout(pendingLink.timer);
          pendingLink.status = 'undone';
          uxDrop(pendingLink);
        }
        if (kind === 'pen') {
          var p = findPen(id);
          var upd = { catalogId: item.catalogId };
          if (item.image && (!p || !p.officialPhoto)) upd.officialPhoto = item.image;
          job = api.updatePen(id, upd);
        } else {
          var w = (state.data.wishlist || []).filter(function (x) { return x.id === id; })[0];
          var wu = { catalogId: item.catalogId };
          if (item.source === 'sw' && item.url && w && !w.link) wu.link = item.url;
          job = api.updateWish(id, wu);
        }
        job.then(function () { toast('Linked to ' + item.name); return reloadData(); })
          .catch(function (err) { toast(err && err.message ? err.message : 'Could not save the link.', true); });
      }
    });
  }

  function removeCatalogLink(kind, id) {
    var api = dataApi();
    var list = kind === 'pen' ? state.data.pens : state.data.wishlist;
    var item = (list || []).filter(function (x) { return String(x.id) === String(id); })[0];
    if (!item || !item.catalogId) return;
    var old = item.catalogId;
    uxDeferred(kind === 'pen' ? 'link-pen' : 'link-wish', id, 'Catalog link removed', function () {
      return kind === 'pen' ? api.updatePen(id, { catalogId: '' }) : api.updateWish(id, { catalogId: '' });
    }, function () {
      if (!state.data) return;
      var arr = kind === 'pen' ? state.data.pens : state.data.wishlist;
      var target = (arr || []).filter(function (x) { return String(x.id) === String(id); })[0];
      if (target && !target.catalogId) target.catalogId = old;
    });
  }

  function bindCatalogCard(p) {
    $all('[data-cat-link]', appEl).forEach(function (b) {
      b.addEventListener('click', function () { openCatalogLinkModal('pen', p.id); });
    });
    $all('.mc-cat-card [data-cat-unlink]', appEl).forEach(function (b) {
      b.addEventListener('click', function () { removeCatalogLink('pen', p.id); });
    });
    var useBtn = $('[data-cat-use-value]', appEl);
    if (useBtn) useBtn.addEventListener('click', function () {
      var v = parseNum(useBtn.getAttribute('data-cat-use-value'));
      if (v === null) return;
      saveAction(useBtn, function () {
        return dataApi().updatePen(p.id, { estValue: v, valueDate: todayStr() }).then(function () { return reloadData(); });
      }).catch(function () {});
    });
  }

  /* ================================================================== UX integration */

  var uxPending = [];
  var uxRestoredAfterFailure = false;

  // Closing the page should not silently lose a confirmed-by-action removal;
  // if the browser stops it, the original data simply remains.
  window.addEventListener('pagehide', function () {
    if (uxPending.length) uxFlush();
  });
  window.addEventListener('beforeunload', function (e) {
    if (!state.demo && uxPending.length) {
      uxFlush();
      e.preventDefault();
      e.returnValue = '';
    }
  });
  var uxBusy = {};
  var uxGalleryLoaded = false;
  var uxPrefQueue = Promise.resolve();
  var UX_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  function uxDateParts(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  }
  function uxFullDate(s) {
    var p = uxDateParts(s);
    return p ? UX_MONTHS[p[1] - 1] + ' ' + p[2] + ', ' + p[0] : (s ? String(s) : '—');
  }
  function uxDate(s) {
    var p = uxDateParts(s);
    if (!p) return s ? String(s) : '—';
    var t = state.model ? state.model.today : todayStr();
    return Number(t.slice(0, 4)) === p[0] ? UX_MONTHS[p[1] - 1] + ' ' + p[2] : uxFullDate(s);
  }
  function uxAddDays(s, n) {
    var p = uxDateParts(s);
    if (!p) return '';
    var d = new Date(p[0], p[1] - 1, p[2] + n);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function uxDiff(a, b) {
    return M.dayDiff(a, b);
  }
  function uxToday() { return state.model ? state.model.today : todayStr(); }
  function uxAgo(s) {
    if (!s) return 'never';
    var d = uxDiff(s, uxToday());
    if (d === 0) return 'today';
    if (d === 1) return 'yesterday';
    if (d > 1 && d < 30) return d + ' days ago';
    return uxDate(s);
  }

  function uxPrefs() {
    var raw = state.data && state.data.settings && state.data.settings['UX preferences'];
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try { var v = JSON.parse(raw); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
    catch (e) { return {}; }
  }
  function uxPref(k, def) {
    var p = uxPrefs();
    return Object.prototype.hasOwnProperty.call(p, k) ? p[k] : def;
  }
  function uxSetPref(k, v) {
    var api = dataApi();
    var p = uxPrefs();
    p = Object.assign({}, p);
    p[k] = v;
    var json = JSON.stringify(p);
    state.data.settings['UX preferences'] = json;
    var job = uxPrefQueue.then(function () { return api.setSetting('UX preferences', json); });
    uxPrefQueue = job.catch(function () {});
    return job.catch(function (err) {
      toast(err && err.message ? err.message : 'Could not save preference.', true);
      return reloadData().then(function () { throw err; });
    });
  }

  function uxGalleryKey() { return state.demo ? 'mp-collection-gallery-demo' : 'mp-collection-gallery'; }
  function uxLoadGallery() {
    if (uxGalleryLoaded) return;
    uxGalleryLoaded = true;
    try {
      var g = JSON.parse(localStorage.getItem(uxGalleryKey()) || 'null');
      if (g && typeof g === 'object') {
        ['maker','material','status','sort','album','layout'].forEach(function (k) {
          if (typeof g[k] === 'string') state.filters[k] = g[k];
        });
      }
    } catch (e) {}
  }
  function uxSaveGallery() {
    var f = state.filters, g = {};
    ['maker','material','status','sort','album','layout'].forEach(function (k) { g[k] = f[k] || ''; });
    try { localStorage.setItem(uxGalleryKey(), JSON.stringify(g)); } catch (e) {}
  }

  function uxToast(msg, opts) {
    if (window.MPUXToast) return window.MPUXToast.show(msg, opts || {});
    toast(msg, opts && opts.error);
  }
  function uxFeedback() {
    if (uxPref('motion', true) && window.MPUXToast) window.MPUXToast.feedback();
    if (uxPref('motion', true)) {
      document.querySelectorAll('#mc-app [aria-pressed="true"]#mc-used-today').forEach(function (b) { b.classList.add('ux-checking'); });
    }
  }
  function uxRebuild() {
    if (!state.data) return;
    state.model = nextBuild(state.data);
  }
  function uxApplyPending() {
    if (!state.data || !uxPending.length) return;
    var changed = false;
    uxPending.forEach(function (p) {
      if (p.kind === 'usage' || p.kind === 'wish') {
        var list = p.kind === 'usage' ? state.data.usage : state.data.wishlist;
        for (var i = list.length - 1; i >= 0; i--) {
          if (String(list[i].id) === String(p.id)) { list.splice(i, 1); changed = true; }
        }
      } else if (p.kind === 'link-pen' || p.kind === 'link-wish') {
        var arr = p.kind === 'link-pen' ? state.data.pens : state.data.wishlist;
        arr.forEach(function (x) {
          if (String(x.id) === String(p.id) && x.catalogId) { x.catalogId = ''; changed = true; }
        });
      }
    });
    if (changed) uxRebuild();
  }

  function uxDeferred(kind, id, message, commit, restore) {
    if (!isOnline()) { toast("You're offline. Changes can't be saved right now.", true); return; }
    if (uxPending.some(function (p) { return p.kind === kind && String(p.id) === String(id); })) return;
    var entry = { kind: kind, id: id, status: 'waiting', commit: commit, restore: restore };
    if (kind === 'usage') {
      entry.usage = Object.assign({}, state.data.usage.filter(function (u) { return String(u.id) === String(id); })[0] || {});
    }
    entry.cancel = function () {
      if (entry.status !== 'waiting') return;
      clearTimeout(entry.timer);
      entry.status = 'undone';
      uxDrop(entry);
      entry.restore();
      uxRebuild();
      if (window.MPUXToast && window.MPUXToast.dismiss) window.MPUXToast.dismiss(entry);
      if (!(state.view === 'add' || (state.view === 'wishlist' && state.wishAdd))) render();
      toast('Restored');
    };
    uxPending.push(entry);
    uxApplyPending();
    render();

    // Each removal has its own timer.
    entry.timer = setTimeout(function () { uxCommit(entry); }, 6000);
    uxToast(message, {
      duration: 6000,
      keep: true,
      owner: entry,
      actions: [{
        label: 'Undo',
        run: function () {
          if (entry.status !== 'waiting') return;
          entry.cancel();
        }
      }]
    });
  }
  function uxDrop(entry) {
    var i = uxPending.indexOf(entry);
    if (i >= 0) uxPending.splice(i, 1);
  }
  function uxCommit(entry) {
    if (entry.status !== 'waiting') return entry.promise || Promise.resolve();
    clearTimeout(entry.timer);
    entry.status = 'committing';
    entry.promise = Promise.resolve().then(entry.commit).then(function () {
      uxDrop(entry);
    }).catch(function (err) {
      uxRestoredAfterFailure = true;
      uxDrop(entry);
      entry.restore();
      uxRebuild();
      toast((err && err.message ? err.message : 'Could not remove this item.') + ' The item was restored.', true);
      if (state.view !== 'add') render();
    });
    return entry.promise;
  }
  function uxFlush() {
    return Promise.all(uxPending.map(uxCommit));
  }

  function uxReservedIds(kind, ids) {
    return ids.concat(uxPending.filter(function (p) { return p.kind === kind; }).map(function (p) { return p.id; }));
  }

  function uxUsageOn(penId, date) {
    if (!state.data) return null;
    for (var i = 0; i < state.data.usage.length; i++) {
      var u = state.data.usage[i];
      if (String(u.penId) === String(penId) && M.isoDate(u.date) === date) return u;
    }
    return null;
  }

  function uxRemoveUsage(u) {
    if (!u) return;
    var copy = Object.assign({}, u);
    var api = dataApi();
    uxDeferred('usage', copy.id, 'Usage removed', function () {
      return api.deleteUsage(copy.id);
    }, function () {
      if (!state.data.usage.some(function (x) { return String(x.id) === String(copy.id); })) state.data.usage.push(copy);
    });
  }

  function uxLog(p, date, quiet) {
    date = date || uxToday();
    if (!p) return Promise.resolve(null);
    if (!isOnline()) { toast("You're offline. Changes can't be saved right now.", true); return Promise.resolve(null); }
    var existing = uxUsageOn(p.id, date);
    if (existing) return Promise.resolve(existing);
    // Logging again before a pending removal expires keeps the original entry and its notes.
    var pendingSame = uxPending.filter(function (e) {
      return e.kind === 'usage' && e.status === 'waiting' && e.usage &&
        String(e.usage.penId) === String(p.id) && M.isoDate(e.usage.date) === date;
    })[0];
    if (pendingSame && pendingSame.cancel) {
      pendingSame.cancel();
      return Promise.resolve(Object.assign({}, pendingSame.usage));
    }
    var lock = p.id + '|' + date;
    if (uxBusy[lock]) return uxBusy[lock];
    var api = dataApi();
    var usage = { id: '', date: date, penId: p.id, refill: '', note: '' };

    var job = uxLogQueue.then(function () {
      usage.id = M.nextId('U-', uxReservedIds('usage', state.data.usage.map(function (u) { return u.id; })), 4);
      return api.addUsage(usage);
    }).then(function () {
      if (!uxUsageOn(p.id, date)) state.data.usage.push(usage);
      uxRebuild();
      if (!(state.view === 'add' || (state.view === 'wishlist' && state.wishAdd))) render();
      uxFeedback();
      if (!quiet) {
        var modelPen = findPen(p.id);
        var days = modelPen ? modelPen.daysUsed : 0;
        var msg = 'Logged ' + (p.model || penTitle(p)) + ' for ' + (date === uxToday() ? 'today' : date === uxAddDays(uxToday(), -1) ? 'yesterday' : uxDate(date));
        if ([10, 50, 100].indexOf(days) >= 0 && uxPref('memories', true)) msg += ' · ' + days + ' days of use';
        uxToast(msg, {
          duration: 6000,
          check: true,
          actions: [
            { label: 'Add note', run: function () { uxNote(p, date); } },
            { label: 'Undo', run: function () {
                var current = state.data.usage.filter(function (u) { return String(u.id) === String(usage.id); })[0];
                if (current) uxRemoveUsage(current);
            } }
          ]
        });
      }
      return usage;
    }).catch(function (err) {
      toast(err && err.message ? err.message : 'Could not log usage.', true);
      return null;
    }).then(function (res) {
      delete uxBusy[lock];
      return res;
    });
    uxLogQueue = job;
    return job;
  }
  var uxLogQueue = Promise.resolve();

  var UX_TAGS = [
    ['Smooth', 'Smooth'],
    ['New refill', 'New refill'],
    ['Pocket carry', 'Pocket carry'],
    ['Desk day', 'Desk day']
  ];

  function uxNote(p, date) {
    date = date || uxToday();
    return uxLog(p, date, true).then(function (u) {
      if (!u) return;
      var current = uxUsageOn(p.id, date) || u;
      var rawNote = current.note || '';
      var refill = current.refill || '';
      openModal(
        '<form class="mc-form ux-note-form" id="ux-note-form">' +
          '<h3>' + esc(penTitle(p)) + '</h3>' +
          '<p class="mc-muted">' + esc(uxFullDate(date)) + '</p>' +
          '<div class="ux-tags">' + UX_TAGS.map(function (t) {
            var on = rawNote.toLowerCase().indexOf(t[0].toLowerCase()) >= 0;
            return '<button type="button" class="ux-chip" data-ux-tag="' + esc(t[0]) + '" aria-pressed="' + on + '">' + esc(t[1]) + '</button>';
          }).join('') + '</div>' +
          '<div class="mc-field"><label for="ux-note">How does it feel today?</label><textarea id="ux-note" placeholder="Optional note">' + esc(rawNote) + '</textarea></div>' +
          '<div class="mc-field"><label for="ux-refill">Refill</label><input id="ux-refill" value="' + esc(refill) + '" placeholder="Optional"></div>' +
          '<div class="mc-sheet-actions"><button type="button" class="mc-btn" id="ux-note-cancel">Skip</button>' +
          '<button type="submit" class="mc-btn mc-btn-primary">Save note</button></div>' +
        '</form>'
      );
      var form = $('#ux-note-form');
      var noteEl = $('#ux-note');
      $all('[data-ux-tag]', form).forEach(function (b) {
        b.addEventListener('click', function () {
          var tag = b.getAttribute('data-ux-tag');
          var parts = noteEl.value.split(/\s+·\s+/).map(function (s) { return s.trim(); }).filter(Boolean);
          var i = parts.findIndex(function (s) { return s.toLowerCase() === tag.toLowerCase(); });
          if (b.getAttribute('aria-pressed') === 'true') {
            if (i >= 0) parts.splice(i, 1);
            else parts = parts.map(function (s) { return s.replace(new RegExp(tag, 'ig'), '').trim(); }).filter(Boolean);
            b.setAttribute('aria-pressed', 'false');
          } else {
            parts.push(tag);
            b.setAttribute('aria-pressed', 'true');
          }
          noteEl.value = parts.join(' · ');
        });
      });
      $('#ux-note-cancel').addEventListener('click', function () { closeModal(null); });
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var btn = form.querySelector('button[type="submit"]');
        if (btn.disabled) return;
        var fields = { refill: $('#ux-refill').value.trim(), note: noteEl.value.trim() };
        saveAction(btn, function () {
          return dataApi().updateUsage(current.id, fields).then(function () {
            var target = state.data.usage.filter(function (x) { return String(x.id) === String(current.id); })[0];
            if (target) { target.refill = fields.refill; target.note = fields.note; }

            uxRebuild();
            closeModal(null);
            render();
          });
        }).catch(function () {});
      });
    });
  }

  function uxFavorites() {
    var f = uxPref('favorites', []);
    return Array.isArray(f) ? f.map(String).filter(function (id) { return !!findPen(id); }).slice(0, 3) : [];
  }
  function uxIsFav(p) { return !!p && uxFavorites().indexOf(String(p.id)) >= 0; }
  function uxPin(p) {
    if (!p) return;
    if (!isOnline()) { toast("You're offline. Changes can't be saved right now.", true); return; }
    var f = uxFavorites(), id = String(p.id), i = f.indexOf(id);
    if (i >= 0) f.splice(i, 1);
    else {
      if (f.length >= 3) { toast('You can pin three favorites. Unpin one first.'); return; }
      f.push(id);
    }
    uxSetPref('favorites', f).then(function () {
      render();
      toast(i >= 0 ? 'Favorite unpinned' : 'Pinned to favorites');
    }).catch(function () {});
  }

  function uxPhoto(p, cls) {
    var inner = p ? penThumbHtml(p) : '';
    if (!p || inner.indexOf('mc-placeholder') >= 0) {
      inner = '<span class="ux-photo-empty" aria-hidden="true"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m15 5 4 4M4 20l4.5-1L20 7.5a2.1 2.1 0 0 0-3-3L5.5 16 4 20Z"/></svg></span>';
    }
    return '<span class="ux-photo ' + esc(cls || '') + '">' + inner + '</span>';
  }
  function uxWatch(root) {
    $all('img[data-photo-kind]', root || appEl).forEach(watchPhoto);
  }

  var ux = {
    state: state,
    model: function () { return state.model; },
    root: function () { return appEl; },
    esc: esc, title: penTitle, money: money,
    date: uxDate, fullDate: uxFullDate, ago: uxAgo, addDays: uxAddDays, diff: uxDiff,
    photo: uxPhoto, watch: uxWatch,
    find: findPen,
    go: function (h) { location.hash = h; },
    render: function () { render(); },
    toast: function (m, e) { toast(m, e); },
    undo: function (m, fn) { uxToast(m, { duration: 6000, actions: [{ label: 'Undo', run: fn }] }); },
    api: dataApi,
    reload: function () { return reloadData(); },
    isOnline: isOnline,
    openModal: openModal, closeModal: closeModal,
    modal: function () { return modalEl; },
    confirm: confirmModal,
    pref: uxPref, setPref: uxSetPref,
    usageOn: uxUsageOn,
    log: function (p, d) { return uxLog(p, d, false); },
    unlog: function (p, d) { var u = uxUsageOn(p.id, d || uxToday()); if (u) uxRemoveUsage(u); },
    note: uxNote,
    removeUsage: uxRemoveUsage,
    isFav: uxIsFav, pin: uxPin,
    loadGallery: uxLoadGallery, saveGallery: uxSaveGallery,
    bindPenActions: function (root) { if (window.MPUXActions) window.MPUXActions.bind(root, ux); },
    openTxn: function (id) { openTxnModal(id); },
    links: linksHtml,
    snapshot: function (btn) { saveAction(btn, function () { return writeSnapshot('Manual', false); }).catch(function () {}); },
    openLog: function (filter) {
      state.filters.logType = '';
      state.filters.logPen = '';
      state.filters.logChart = filter || null;
      if (location.hash === '#log') render(); else { state.pendingLogChart = filter || null; location.hash = '#log'; }
    },
    prepareAdd: function () { state.addTab = 'pen'; state.wishAdd = false; }
  };

  /* ================================================================== render router */

  function render() {
    if (state.loading) { renderLoading(); if (window.MPStitch && window.MPStitch.active) { try { window.MPStitch.afterRender(ux); } catch (e) { console.error(e); } } return; }
    if (state.error) { renderError(); if (window.MPStitch && window.MPStitch.active) { try { window.MPStitch.afterRender(ux); } catch (e) { console.error(e); } } return; }
    if (!state.signedIn) {
      renderSignedOut(false);
      if (window.MPUXDesktop) window.MPUXDesktop.afterRender(ux);
      if (window.MPStitch && window.MPStitch.active) { try { window.MPStitch.afterRender(ux); } catch (e) { console.error(e); } }
      return;
    }
    if (!state.model) { renderLoading(); if (window.MPStitch && window.MPStitch.active) { try { window.MPStitch.afterRender(ux); } catch (e) { console.error(e); } } return; }

    uxApplyPending();
    updateNav();
    document.body.setAttribute('data-view', state.view);
    document.body.classList.toggle('ux-reduced-motion', !uxPref('motion', true));

    switch (state.view) {
      case 'dashboard': renderDashboard(); break;
      case 'pens': renderPens(); break;
      case 'pen': renderPenDetail(); break;
      case 'add': renderAdd(); break;
      case 'usage': renderUsage(); break;
      case 'log': renderLog(); break;
      case 'wishlist': renderWishlist(); break;
      case 'settings':
        renderSettings();
        if (window.MPUXSettings) window.MPUXSettings.decorate(ux);
        break;
      case 'recap':
        if (window.MPUXRecap) window.MPUXRecap.render(ux);
        else renderDashboard();
        break;
      default: renderDashboard();
    }
    uxWatch(appEl);
    if (window.MPUXDesktop) window.MPUXDesktop.afterRender(ux);
    if (window.MPStitch && window.MPStitch.active) { try { window.MPStitch.afterRender(ux); } catch (e) { console.error(e); } }
  }

  function updateNav() {
    navEl.hidden = false;
    var map = { 'pen': 'pens', 'wishlist': 'pens', 'recap': 'dashboard' };
    var active = map[state.view] || state.view;
    $all('button[data-view]', navEl).forEach(function (b) {
      if (b.getAttribute('data-view') === active) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
  }

  /* ================================================================== photos: lazy loader */

  var photoObserver = null;
  var photoCache = {};

  function ensurePhotoObserver() {
    if (photoObserver) return photoObserver;
    if (!('IntersectionObserver' in window)) return null;
    photoObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var img = entry.target;
        photoObserver.unobserve(img);
        loadImg(img);
      });
    }, { rootMargin: '150px' });
    return photoObserver;
  }

  function loadImg(img) {
    var kind = img.getAttribute('data-photo-kind');
    var key = img.getAttribute('data-photo-key');
    if (!kind || !key) return;
    if (kind === 'url') {
      img.src = key;
      img.removeAttribute('data-photo-kind');
      return;
    }
    if (kind === 'drive') {
      if (photoCache[key]) {
        img.src = photoCache[key];
        return;
      }
      window.MPStore.photoBlobUrl(key).then(function (url) {
        photoCache[key] = url;
        img.src = url;
      }).catch(function () {
        var p = img.closest('.mc-pen-thumb, .mc-photo');
        if (p) p.classList.add('is-failed');
        img.remove();
      });
    }
  }

  function watchPhoto(img) {
    var io = ensurePhotoObserver();
    if (io) io.observe(img);
    else loadImg(img);
  }

  /* Photo priority for a pen card: personal first (blob), else official, else placeholder. */
  function penThumbHtml(pen, cls) {
    var personal = pen.photoIds && pen.photoIds.length ? pen.photoIds[0] : '';
    var official = pen.officialPhoto || '';
    if (personal) {
      var kind = state.demo ? 'url' : 'drive';
      return '<img data-photo-kind="' + kind + '" data-photo-key="' + esc(personal) + '" alt="">';
    }
    if (official) {
      return '<img data-photo-kind="url" data-photo-key="' + esc(official) + '" alt="" loading="lazy">';
    }
    return '<span class="mc-placeholder">No photo</span>';
  }

  /* ================================================================== dashboard */

  function renderDashboard() {
    if (window.MPUXDashboard) { window.MPUXDashboard.render(ux); return; }
    var m = state.model;
    var t = m.totals;
    var hasPens = m.pens.length > 0;

    var html = '';

    if (!hasPens) {
      html +=
        '<div class="mc-card mc-center">' +
          '<h1>No pens yet.</h1>' +
          '<p>Add your first pen to start tracking spend, value and usage.</p>' +
          '<button type="button" class="mc-btn mc-btn-primary" id="mc-first-pen">Add your first pen</button>' +
        '</div>';
      appEl.innerHTML = html;
      bindClick('#mc-first-pen', function () { location.hash = '#add'; state.addTab = 'pen'; });
      return;
    }

    // 4 stat tiles
    var unvalued = t.unvaluedOwned;
    var realizedCls = t.realizedPL < 0 ? 'mc-neg' : (t.realizedPL > 0 ? 'mc-pos' : '');
    html += '<div class="mc-stats">' +
      statTile('Total spent', money(t.totalSpent), '') +
      statTile('Owned now', String(t.ownedNow), 'of ' + t.pensEver + ' ever owned') +
      statTile('Realized P/L', '<span class="' + realizedCls + '">' + money(t.realizedPL) + '</span>', '') +
      statTile('Est. value', money(t.estimatedValue), unvalued ? (unvalued + ' unvalued') : '') +
    '</div>';

    // Spent by maker
    html += '<div class="mc-card">' +
      '<div class="mc-section-head"><h2>Spent by maker</h2></div>' +
      chartSpentByMaker(m.spendByMaker) +
    '</div>';

    // Spent over time
    html += '<div class="mc-card">' +
      '<div class="mc-section-head"><h2>Spent over time</h2>' +
        '<div class="mc-segmented" role="group" aria-label="Spend over time grain">' +
          '<button type="button" data-grain="month" aria-pressed="' + (state.filters.spendGrain === 'month') + '">Month</button>' +
          '<button type="button" data-grain="year" aria-pressed="' + (state.filters.spendGrain === 'year') + '">Year</button>' +
        '</div>' +
      '</div>' +
      chartSpentOverTime(state.filters.spendGrain === 'year' ? m.spendByYear : m.spendByMonth, state.filters.spendGrain) +
    '</div>';

    // Collection value line chart
    html += '<div class="mc-card">' +
      '<div class="mc-section-head"><h2>Collection value</h2>' +
        '<button type="button" class="mc-btn mc-btn-sm" id="mc-snapshot">Save snapshot</button>' +
      '</div>' +
      chartCollectionValue(m.snapshots) +
    '</div>';

    // Usage summary
    html += '<div class="mc-card">' +
      '<div class="mc-section-head"><h2>Usage</h2>' +
        '<button type="button" class="mc-linkbtn mc-btn-sm" data-goto="usage">Open usage</button>' +
      '</div>' +
      '<div class="mc-stats" style="margin-bottom:0;">' +
        statTile('Uses last 30 days', String(t.usesLast30Days), '') +
        statTile('Pens to rotate', String(t.pensToRotate), m.rotationDays + '-day rotation') +
      '</div>' +
    '</div>';

    // Actions
    html += '<div class="mc-card">' +
      '<div class="mc-row-actions">' +
        '<button type="button" class="mc-btn" data-goto="wishlist">Wishlist</button>' +
        '<button type="button" class="mc-btn" data-goto="settings">Settings</button>' +
      '</div>' +
      linksHtml() +
    '</div>';

    appEl.innerHTML = html;

    // bind
    $all('.mc-segmented button[data-grain]', appEl).forEach(function (b) {
      b.addEventListener('click', function () {
        state.filters.spendGrain = b.getAttribute('data-grain');
        renderDashboard();
      });
    });
    bindClick('#mc-snapshot', function () {
      saveAction(this, function () { return writeSnapshot('Manual', false); });
    });
    bindGoto();
  }

  function statTile(label, value, detail) {
    return '<div class="mc-stat">' +
      '<p class="mc-stat-label">' + esc(label) + '</p>' +
      '<p class="mc-stat-value">' + (value.indexOf('<') >= 0 ? value : esc(value)) + '</p>' +
      (detail ? '<p class="mc-stat-detail">' + esc(detail) + '</p>' : '') +
    '</div>';
  }

  function linksHtml() {
    if (state.demo) return '';
    var links = window.MPStore.links();
    var out = '';
    if (links.sheetUrl || links.folderUrl) {
      out = '<div class="mc-links">';
      if (links.sheetUrl) out += '<a class="mc-btn mc-btn-sm" href="' + esc(links.sheetUrl) + '" target="_blank" rel="noopener">Open Google Sheet</a>';
      if (links.folderUrl) out += '<a class="mc-btn mc-btn-sm" href="' + esc(links.folderUrl) + '" target="_blank" rel="noopener">Open photos folder</a>';
      out += '</div>';
    }
    return out;
  }

  function writeSnapshot(source, quiet) {
    var m = state.model;
    var t = m.totals;
    var snap = {
      date: m.today,
      ownedPens: t.ownedNow,
      landedCost: t.landedOwned,
      estValue: t.estimatedValue,
      source: source
    };
    return dataApi().addSnapshot(snap).then(function () {
      if (!quiet) toast('Saved');
      return reloadData();
    }).catch(function (err) {
      if (!quiet) toast(err && err.message ? err.message : 'Could not save snapshot.', true);
      throw err;
    });
  }

  /* ================================================================== charts */

  function svgOpen(w, h, label) {
    return '<svg class="mc-chart" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + esc(label) + '" preserveAspectRatio="xMinYMin meet">';
  }

  function niceMax(v) {
    if (!(v > 0)) return 1;
    var exp = Math.floor(Math.log(v) / Math.LN10);
    var base = Math.pow(10, exp);
    var n = v / base;
    var step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
    return step * base;
  }

  function shortMoney(n) {
    var a = Math.abs(n);
    if (a >= 1000000) return '$' + (n / 1000000).toFixed(a >= 10000000 ? 0 : 1) + 'M';
    if (a >= 1000) return '$' + (n / 1000).toFixed(a >= 10000 ? 0 : 1) + 'k';
    return '$' + Math.round(n);
  }

  function chartSpentByMaker(rows) {
    var items = rows.filter(function (r) { return r.spend !== 0; }).slice(0, 8);
    if (!items.length) return '<div class="mc-chart-empty">No spending yet.</div>';
    var max = Math.max.apply(null, items.map(function (r) { return Math.abs(r.spend); })) || 1;
    return '<div class="mc-hbars" role="img" aria-label="Spent by maker">' + items.map(function (r) {
      var pct = Math.max(2, Math.abs(r.spend) / max * 100);
      return '<div class="mc-hbar">' +
        '<span class="mc-hbar-label">' + esc(r.maker) + '</span>' +
        '<span class="mc-hbar-track"><span class="mc-hbar-fill" style="width:' + pct.toFixed(1) + '%"></span></span>' +
        '<span class="mc-hbar-value">' + esc(money(r.spend)) + '</span>' +
      '</div>';
    }).join('') + '</div>';
  }

  function chartSpentOverTime(rows, grain) {
    var items = rows.filter(function (r) { return r.spend !== 0; });
    if (!items.length) return '<div class="mc-chart-empty">No spending yet.</div>';
    // last 12 buckets max
    if (items.length > 12) items = items.slice(items.length - 12);
    var max = niceMax(Math.max.apply(null, items.map(function (r) { return Math.abs(r.spend); })));
    var W = 560, H = 200, padL = 44, padB = 34, padT = 12, padR = 8;
    var plotW = W - padL - padR, plotH = H - padT - padB;
    var bw = plotW / items.length;
    var barW = Math.max(6, Math.min(38, bw * 0.68));
    var s = svgOpen(W, H, 'Spent over time');
    // baseline
    s += '<line class="mc-axis" x1="' + padL + '" y1="' + (H - padB) + '" x2="' + (W - padR) + '" y2="' + (H - padB) + '"></line>';
    // y ticks
    for (var g = 0; g <= 2; g++) {
      var vy = max * g / 2;
      var y = (H - padB) - (vy / max) * plotH;
      s += '<line class="mc-grid" x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '"></line>';
      s += '<text class="mc-label" x="0" y="' + (y + 4).toFixed(1) + '">' + esc(shortMoney(vy)) + '</text>';
    }
    items.forEach(function (r, i) {
      var v = Math.abs(r.spend);
      var h = max ? (v / max) * plotH : 0;
      var x = padL + i * bw + (bw - barW) / 2;
      var y = (H - padB) - h;
      s += '<rect class="mc-bar" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(0.5, h).toFixed(1) + '" rx="2"></rect>';
      var key = grain === 'year' ? r.year : (r.month ? r.month.slice(2).replace('-', '/') : '');
      s += '<text class="mc-label" x="' + (padL + i * bw + bw / 2).toFixed(1) + '" y="' + (H - padB + 16) + '" text-anchor="middle">' + esc(key) + '</text>';
    });
    s += '</svg>';
    return s;
  }

  function chartCollectionValue(snaps) {
    var pts = snaps.filter(function (s) { return s.date && isFinite(s.estimatedValue); });
    if (pts.length < 2) {
      var last = pts.length ? pts[0] : null;
      return '<div class="mc-chart-empty">' +
        (last ? 'Latest snapshot: ' + esc(last.date) + ' — ' + esc(money(last.estimatedValue)) + '. ' : '') +
        'Save snapshots over time to see a value trend.</div>';
    }
    if (pts.length > 24) pts = pts.slice(pts.length - 24);
    var max = niceMax(Math.max.apply(null, pts.map(function (p) { return p.estimatedValue; })));
    var W = 560, H = 200, padL = 44, padB = 28, padT = 12, padR = 10;
    var plotW = W - padL - padR, plotH = H - padT - padB;
    function x(i) { return padL + (pts.length === 1 ? plotW / 2 : i / (pts.length - 1) * plotW); }
    function y(v) { return (H - padB) - (v / max) * plotH; }
    var s = svgOpen(W, H, 'Collection value over time');
    s += '<line class="mc-axis" x1="' + padL + '" y1="' + (H - padB) + '" x2="' + (W - padR) + '" y2="' + (H - padB) + '"></line>';
    for (var g = 0; g <= 2; g++) {
      var vy = max * g / 2;
      var yy = y(vy);
      s += '<line class="mc-grid" x1="' + padL + '" y1="' + yy.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + yy.toFixed(1) + '"></line>';
      s += '<text class="mc-label" x="0" y="' + (yy + 4).toFixed(1) + '">' + esc(shortMoney(vy)) + '</text>';
    }
    var d = '';
    pts.forEach(function (p, i) {
      d += (i ? ' L ' : 'M ') + x(i).toFixed(1) + ' ' + y(p.estimatedValue).toFixed(1);
    });
    s += '<path class="mc-line" d="' + d + '"></path>';
    pts.forEach(function (p, i) {
      s += '<circle class="mc-dot" cx="' + x(i).toFixed(1) + '" cy="' + y(p.estimatedValue).toFixed(1) + '" r="3.2"></circle>';
    });
    var first = pts[0], lastP = pts[pts.length - 1];
    s += '<text class="mc-label" x="' + padL + '" y="' + (H - 8) + '">' + esc(first.date.slice(2)) + '</text>';
    s += '<text class="mc-label" x="' + (W - padR) + '" y="' + (H - 8) + '" text-anchor="end">' + esc(lastP.date.slice(2)) + '</text>';
    s += '</svg>';
    return s;
  }

  /* ================================================================== pens gallery */

  function renderPens() {
    if (window.MPUXCase) { window.MPUXCase.render(ux); return; }
    var m = state.model;
    var f = state.filters;
    var makers = uniqueSorted(m.pens.map(function (p) { return p.maker; }).filter(Boolean));
    var materials = uniqueSorted(m.pens.map(function (p) { return p.material; }).filter(Boolean));

    var html = '';
    html += '<div class="mc-filter-bar">' +
      '<input type="search" id="mc-search" placeholder="Search pens" aria-label="Search pens" value="' + esc(f.search) + '">' +
      '<select id="mc-maker-filter" aria-label="Filter by maker"><option value="">All makers</option>' +
        makers.map(function (x) { return '<option value="' + esc(x) + '"' + (f.maker === x ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') +
      '</select>' +
      '<select id="mc-material-filter" aria-label="Filter by material"><option value="">All materials</option>' +
        materials.map(function (x) { return '<option value="' + esc(x) + '"' + (f.material === x ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') +
      '</select>' +
    '</div>';

    html += '<div class="mc-filter-row">' +
      '<div class="mc-pills" role="group" aria-label="Status">' +
        ['All', 'Owned', 'Sold', 'Traded', 'Gifted'].map(function (st) {
          return '<button type="button" class="mc-pill" data-status="' + st + '" aria-pressed="' + (f.status === st) + '">' + st + '</button>';
        }).join('') +
      '</div>' +
      '<select id="mc-sort" aria-label="Sort">' +
        [['Newest', 'Newest'], ['Maker', 'Maker'], ['Cost', 'Cost'], ['Last used', 'Last used']].map(function (o) {
          return '<option value="' + o[0] + '"' + (f.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('') +
      '</select>' +
    '</div>';

    var list = filteredPens();
    if (!m.pens.length) {
      html += '<div class="mc-card mc-center"><h1>No pens yet.</h1>' +
        '<p>Add your first pen to get started.</p>' +
        '<button type="button" class="mc-btn mc-btn-primary" id="mc-first-pen">Add your first pen</button></div>';
    } else if (!list.length) {
      html += '<div class="mc-empty">No pens match these filters.</div>';
    } else {
      html += '<div class="mc-grid">' + list.map(penCardHtml).join('') + '</div>';
    }

    appEl.innerHTML = html;

    // bind
    var search = $('#mc-search');
    var t = null;
    search.addEventListener('input', function () {
      clearTimeout(t);
      var v = search.value;
      t = setTimeout(function () {
        state.filters.search = v;
        renderPens();
        var again = $('#mc-search');
        if (again) {
          again.focus();
          var n = again.value.length;
          try { again.setSelectionRange(n, n); } catch (e) {}
        }
      }, 160);
    });
    $('#mc-maker-filter').addEventListener('change', function () { state.filters.maker = this.value; renderPens(); });
    $('#mc-material-filter').addEventListener('change', function () { state.filters.material = this.value; renderPens(); });
    $('#mc-sort').addEventListener('change', function () { state.filters.sort = this.value; renderPens(); });
    $all('.mc-pill[data-status]', appEl).forEach(function (b) {
      b.addEventListener('click', function () { state.filters.status = b.getAttribute('data-status'); renderPens(); });
    });
    $all('.mc-pen-card', appEl).forEach(function (c) {
      c.addEventListener('click', function () {
        location.hash = '#pen/' + encodeURIComponent(c.getAttribute('data-id'));
      });
    });
    bindClick('#mc-first-pen', function () { location.hash = '#add'; state.addTab = 'pen'; });

    // observe photos
    $all('.mc-pen-thumb img[data-photo-kind]', appEl).forEach(watchPhoto);
  }

  function uniqueSorted(arr) {
    var seen = {}, out = [];
    arr.forEach(function (x) {
      var k = String(x);
      if (!k || seen[k]) return;
      seen[k] = true;
      out.push(k);
    });
    out.sort(function (a, b) { return a.localeCompare(b); });
    return out;
  }

  function filteredPens() {
    var m = state.model;
    var f = state.filters;
    var q = (f.search || '').trim().toLowerCase();
    var out = m.pens.filter(function (p) {
      if (f.status !== 'All' && p.status !== f.status) return false;
      if (f.maker && p.maker !== f.maker) return false;
      if (f.material && p.material !== f.material) return false;
      if (q) {
        var hay = (p.maker + ' ' + p.model + ' ' + (p.variant || '') + ' ' + (p.material || '') + ' ' + (p.notes || '')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });

    out.sort(function (a, b) {
      switch (f.sort) {
        case 'Maker':
          return (a.maker + ' ' + a.model).toLowerCase().localeCompare((b.maker + ' ' + b.model).toLowerCase());
        case 'Cost':
          return (b.landedCost || 0) - (a.landedCost || 0);
        case 'Last used':
          return (b.lastUsed || '').localeCompare(a.lastUsed || '');
        default: // Newest: acquired desc, then id desc
          return ((b.acquired || '') .localeCompare(a.acquired || '')) || (b.id || '').localeCompare(a.id || '');
      }
    });
    return out;
  }

  function penCardHtml(p) {
    var badge = p.status !== 'Owned' ? '<span class="mc-badge mc-badge-' + p.status.toLowerCase() + '">' + esc(p.status) + '</span>' : '';
    var modelLine = p.model + (p.variant ? ' · ' + p.variant : '');
    return '<button type="button" class="mc-pen-card" data-id="' + esc(p.id) + '">' +
      '<div class="mc-pen-thumb">' + badge + penThumbHtml(p) + '</div>' +
      '<div class="mc-pen-body">' +
        '<span class="mc-pen-maker">' + esc(p.maker || '—') + '</span>' +
        '<span class="mc-pen-model">' + esc(modelLine || '—') + '</span>' +
        '<span class="mc-pen-cost">' + esc(money(p.landedCost)) + '</span>' +
      '</div>' +
    '</button>';
  }

  /* ================================================================== pen detail */

  function findPen(id) {
    if (!state.model) return null;
    for (var i = 0; i < state.model.pens.length; i++) {
      if (state.model.pens[i].id === id) return state.model.pens[i];
    }
    return null;
  }

  function renderPenDetail() {
    var p = findPen(state.penId);
    if (!p) {
      appEl.innerHTML = '<button type="button" class="mc-back" data-back>← Back</button>' +
        '<div class="mc-empty">That pen could not be found.</div>';
      bindBack();
      return;
    }

    var html = '<button type="button" class="mc-back" data-back>← Back</button>';

    html += '<div class="ux-detail-grid"><div class="ux-detail-left"><div class="mc-detail-head">' +
      '<h1>' + esc(penTitle(p) || '—') + '</h1>' +
      (p.variant ? '<p class="mc-muted">' + esc(p.variant) + '</p>' : '') +
      '<p class="mc-muted">' +
        '<span class="mc-badge mc-badge-' + p.status.toLowerCase() + '">' + esc(p.status) + '</span>' +
        (p.rotation === 'Rotate' ? ' <span class="mc-badge mc-badge-rotate">Rotate</span>' : '') +
      '</p>' +
    '</div>';

    // photo strip
    html += '<div class="mc-photo-strip" id="mc-photos">' + photoStripHtml(p) + '</div>';
    html += '<div class="mc-upload-progress" id="mc-upload-progress" aria-live="polite"></div>';

    html += '<div class="mc-row-actions" style="margin-bottom:14px;">' +
      '<label class="mc-btn" style="position:relative;overflow:hidden;cursor:pointer;">' +
        (p.photoIds.length >= 6 ? 'Photo limit reached' : 'Add photos') +
        '<input type="file" id="mc-photo-input" accept="image/*" multiple style="position:absolute;inset:0;opacity:0;cursor:pointer;"' + (p.photoIds.length >= 6 ? ' disabled' : '') + '>' +
      '</label>' +
      '<button type="button" class="mc-btn' + (isUsedToday(p.id) ? ' mc-btn-primary' : '') + '" id="mc-used-today" aria-pressed="' + isUsedToday(p.id) + '">' +
        (isUsedToday(p.id) ? 'Used today ✓' : 'Used today') +
      '</button>' +
    '</div>';

    // facts
    html += '<div class="mc-section"><h2 class="mc-sr-only">Facts</h2>' +
      '<dl class="mc-facts">' +
        fact('Acquired', esc(p.acquired ? uxFullDate(p.acquired) : 'Unknown')) +
        fact('Landed cost', esc(money(p.landedCost))) +
        fact('Est. current value',
          '<span class="mc-inline-edit">' +
            '<input type="number" inputmode="decimal" step="0.01" id="mc-est-value" value="' + (p.estValue === null || p.estValue === undefined ? '' : esc(p.estValue)) + '" placeholder="—" aria-label="Estimated current value">' +
            '<button type="button" class="mc-btn mc-btn-sm" id="mc-est-save">Save</button>' +
          '</span>') +
        fact('Profit from sales', p.realized === null ? '—' : '<span class="' + (p.realized < 0 ? 'mc-neg' : p.realized > 0 ? 'mc-pos' : '') + '">' + esc(money(p.realized)) + '</span>') +
        fact('Days used', String(p.daysUsed)) +
        fact('Last used', p.lastUsed ? '<span title="' + esc(uxFullDate(p.lastUsed)) + '">' + esc(uxAgo(p.lastUsed)) + '</span>' : 'Never') +
        fact('Cost per use', p.costPerUse === null ? '—' : esc(money(p.costPerUse))) +
        (p.material ? fact('Material', esc(p.material)) : '') +
        (p.storage ? fact('Storage', esc(p.storage)) : '') +
      '</dl>' +
    '</div>';

    // catalog link / Stock Watch
    html += window.MPCatalogUI ? (catalogState.failed && p.catalogId ? '<div class="mc-card mc-cat-card"><div class="mc-section-head"><h2>Catalog link</h2></div><p class="mc-muted">Catalog data unavailable right now.</p></div>' : window.MPCatalogUI.penCardHtml(p)) : '';

    html += '</div><div class="ux-detail-right">';

    if (window.MPUXRecap) html += window.MPUXRecap.detail(ux, p);

    // transactions for pen
    var txns = p.txns.slice().reverse(); // newest first
    var sumIn = 0, sumOut = 0;
    p.txns.forEach(function (t) { if (t.tradeValue === undefined) return; });
    html += '<div class="mc-section">' +
      '<div class="mc-section-head"><h2>Transactions</h2>' +
        '<button type="button" class="mc-btn mc-btn-sm" id="mc-add-txn">Add transaction</button>' +
      '</div>' +
      (txns.length ? '<div class="mc-list">' + txns.map(function (t) { return txnRowHtml(t, p); }).join('') + '</div>' : '<div class="mc-empty">No transactions yet.</div>') +
    '</div>';

    // usage history for pen
    var uses = state.model.usage.filter(function (u) { return u.penId === p.id; })
      .sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); });
    html += '<div class="mc-section">' +
      '<div class="mc-section-head"><h2>Usage history (' + p.daysUsed + ')</h2></div>' +
      (uses.length ? '<details class="ux-details"><summary>Show usage history</summary><div class="mc-list">' + uses.map(function (u) { return usageRowHtml(u); }).join('') + '</div></details>' : '<div class="mc-empty">Not used yet.</div>') +
    '</div>';

    var rawPen = (state.data.pens || []).filter(function (x) { return x.id === p.id; })[0] || p;
    if (window.MPNextForm && rawPen.extraDetails) {
      var detailObj = window.MPNextForm.parseDetails(rawPen.extraDetails);
      delete detailObj['Value currency'];
      var detailHtml = window.MPNextForm.detailsListHtml(detailObj, esc);
      if (detailHtml) html += '<section class="mc-card next-extra"><h2>Details</h2>' + detailHtml + '</section>';
    }
    html += '<details class="ux-details ux-record"><summary>Record details</summary><p>Pen: ' + esc(p.id) + '</p>' +
      p.txns.map(function (t) { return '<p>' + esc(t.id) + ' · ' + esc(t.type) + ' · ' + esc(t.date ? uxFullDate(t.date) : 'Date unknown') + '</p>'; }).join('') +
      '</details>';

    // edit + delete
    html += '<div class="mc-row-actions" style="margin-top:18px;">' +
      '<button type="button" class="mc-btn" id="mc-edit-pen">Edit pen</button>' +
      '<button type="button" class="mc-btn" id="mc-dup-pen">Duplicate</button>' +
      '<button type="button" class="mc-btn" id="ux-detail-pin" aria-pressed="' + uxIsFav(p) + '">' + (uxIsFav(p) ? 'Unpin favorite' : 'Pin favorite') + '</button>' +
      '<button type="button" class="mc-btn mc-btn-danger" id="mc-delete-pen">Delete pen</button>' +
    '</div></div></div>';

    appEl.innerHTML = html;

    bindBack();
    bindClick('#ux-detail-pin', function () { uxPin(p); });
    if (window.MPUXRecap) window.MPUXRecap.bindDetail(ux, p);
    $all('#mc-photos img[data-photo-kind]', appEl).forEach(watchPhoto);

    var input = $('#mc-photo-input');
    if (input) input.addEventListener('change', function () { handlePhotoUpload(p, input); });

    $('#mc-used-today').addEventListener('click', function () { toggleUsedToday(p, this); });

    $('#mc-est-save').addEventListener('click', function () {
      var val = parseNum($('#mc-est-value').value);
      saveAction(this, function () {
        return dataApi().updatePen(p.id, { estValue: val === null ? '' : val, valueDate: todayStr() })
          .then(function () { return reloadData(); });
      }).catch(function () {});
    });

    $('#mc-add-txn').addEventListener('click', function () {
      location.hash = '#add';
      state.addTab = 'txn';
      state.presetPenId = p.id;
    });

    bindTxnRowClicks(p);
    bindUsageDelete();
    bindBack();
    if (window.MPCatalogUI) { bindCatalogCard(p); if (p.catalogId) ensureCatalog(); }

    $('#mc-edit-pen').addEventListener('click', function () { openEditPenModal(p); });
    var dupBtn = $('#mc-dup-pen');
    if (dupBtn) dupBtn.addEventListener('click', function () {
      var raw = (state.data.pens || []).filter(function (x) { return x.id === p.id; })[0] || p;
      state.nextDuplicate = { maker: raw.maker, model: raw.model, variant: raw.variant, material: raw.material, extraDetails: raw.extraDetails || '' };
      state.addTab = 'pen';
      state.wishAdd = false;
      location.hash = '#add';
    });
    $('#mc-delete-pen').addEventListener('click', function () {
      confirmModal('Delete pen?', 'This permanently deletes ' + penTitle(p) + ' along with its transactions and usage entries. Photos stay in your Drive folder.', 'Delete', function () {
        if (!isOnline()) { toast("You're offline. Changes can't be saved right now.", true); return; }
        var api = dataApi();
        uxFlush()
          .then(function () {
            return api.deleteTxns ? api.deleteTxns(p.txns.map(function (t) { return t.id; })) : Promise.all(p.txns.map(function (t) { return api.deleteTxn(t.id); }));
          })
          .then(function () {
            var usage = state.model.usage.filter(function (u) { return u.penId === p.id; });
            return api.deleteUsages ? api.deleteUsages(usage.map(function (u) { return u.id; })) : Promise.all(usage.map(function (u) { return api.deleteUsage(u.id); }));
          })
          .then(function () { return api.deletePenRow(p.id); })
          .then(function () {
            toast('Saved');
            location.hash = '#pens';
            return reloadData();
          })
          .catch(function (err) {
            toast(err && err.message ? err.message : 'Delete failed.', true);
          });
      }, true);
    });
  }

  function fact(label, valueHtml) {
    return '<div class="mc-fact"><dt>' + esc(label) + '</dt><dd>' + valueHtml + '</dd></div>';
  }

  function photoStripHtml(p) {
    var html = '';
    var ids = p.photoIds || [];
    ids.forEach(function (fid) {
      var kind = state.demo ? 'url' : 'drive';
      html += '<div class="mc-photo">' +
        '<img data-photo-kind="' + kind + '" data-photo-key="' + esc(fid) + '" alt="">' +
        '<button type="button" class="mc-photo-del" data-del-photo="' + esc(fid) + '" aria-label="Delete photo">✕</button>' +
      '</div>';
    });
    if (!ids.length && p.officialPhoto) {
      html += '<div class="mc-photo"><img data-photo-kind="url" data-photo-key="' + esc(p.officialPhoto) + '" alt=""></div>';
    }
    if (!ids.length && !p.officialPhoto) {
      html = uxPhoto(p, 'ux-detail-placeholder');
    }
    // wire deletes after insertion (handled in renderPenDetail via delegation)
    return html;
  }

  // Global delegation for photo delete buttons (added once below).
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-del-photo]');
    if (!btn) return;
    var fid = btn.getAttribute('data-del-photo');
    var p = state.penId ? findPen(state.penId) : null;
    if (!p) return;
    e.preventDefault();
    confirmModal('Delete photo?', 'The photo is moved to Trash in your Drive.', 'Delete', function () {
      if (!isOnline()) { toast("You're offline. Changes can't be saved right now.", true); return; }
      var api = dataApi();
      var next = p.photoIds.filter(function (x) { return x !== fid; });
      Promise.resolve()
        .then(function () { return api.trashPhoto(fid); })
        .then(function () { return api.setPenPhotos(p.id, next); })
        .then(function () { delete photoCache[fid]; toast('Saved'); return reloadData(); })
        .catch(function (err) { toast(err && err.message ? err.message : 'Could not delete photo.', true); });
    }, true);
  });

  /* ---- photo upload (resize + upload) ---- */

  function handlePhotoUpload(pen, input) {
    var files = Array.prototype.slice.call(input.files || []);
    input.value = '';
    if (!files.length) return;
    var room = 6 - pen.photoIds.length;
    if (room <= 0) { toast('Photo limit reached (6).', true); return; }
    if (files.length > room) {
      toast('Only ' + room + ' more photo' + (room === 1 ? '' : 's') + ' can be added.', true);
      files = files.slice(0, room);
    }
    if (!isOnline()) { toast("You're offline. Changes can't be saved right now.", true); return; }

    var progress = $('#mc-upload-progress');
    var api = dataApi();
    var ids = pen.photoIds.slice();
    var total = files.length;
    var idx = 0;

    function next() {
      if (idx >= files.length) {
        progress.textContent = '';
        return api.setPenPhotos(pen.id, ids).then(function () {
          toast('Saved');
          return reloadData();
        });
      }
      var file = files[idx];
      progress.textContent = 'Uploading ' + (idx + 1) + ' of ' + total + '…';
      resizeImage(file).then(function (blob) {
        var name = 'pen-' + pen.id + '-' + Date.now() + (blob.type === 'image/webp' ? '.webp' : '.jpg');
        return api.uploadPhoto(blob, name);
      }).then(function (fid) {
        ids.push(fid);
        photoCache[fid] = state.demo ? fid : null;
        delete photoCache[fid];
        idx += 1;
        return next();
      }).catch(function (err) {
        progress.textContent = '';
        toast(err && err.message ? err.message : 'Upload failed.', true);
        // still persist whatever succeeded
        if (ids.length !== pen.photoIds.length) {
          api.setPenPhotos(pen.id, ids).then(function () { reloadData(); }).catch(function () {});
        }
      });
    }
    next();
  }

  function resizeImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var maxLong = 1600;
          var w = img.naturalWidth, h = img.naturalHeight;
          var scale = Math.min(1, maxLong / Math.max(w, h));
          var tw = Math.max(1, Math.round(w * scale));
          var th = Math.max(1, Math.round(h * scale));
          var canvas = document.createElement('canvas');
          canvas.width = tw;
          canvas.height = th;
          var ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, tw, th);
          URL.revokeObjectURL(url);
          function toBlob(type, q) {
            return new Promise(function (res) {
              canvas.toBlob(function (b) { res(b); }, type, q);
            });
          }
          toBlob('image/webp', 0.85).then(function (blob) {
            if (blob && blob.type === 'image/webp') return resolve(blob);
            return toBlob('image/jpeg', 0.9).then(function (jpg) { resolve(jpg); });
          });
        } catch (e) {
          URL.revokeObjectURL(url);
          reject(e);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('Could not read that image.'));
      };
      img.src = url;
    });
  }

  /* ---- usage today toggle ---- */

  function isUsedToday(penId) {
    var t = state.model ? state.model.today : todayStr();
    if (!state.data) return false;
    return state.data.usage.some(function (u) { return u.penId === penId && M.isoDate(u.date) === t; });
  }

  function findTodayUsage(penId) {
    var t = state.model ? state.model.today : todayStr();
    if (!state.data) return null;
    for (var i = 0; i < state.data.usage.length; i++) {
      var u = state.data.usage[i];
      if (u.penId === penId && M.isoDate(u.date) === t) return u;
    }
    return null;
  }

  function toggleUsedToday(pen, btn) {
    var existing = findTodayUsage(pen.id);
    if (existing) uxRemoveUsage(existing);
    else uxLog(pen, state.model.today, false);
  }

  /* ---- edit pen modal ---- */

  function openEditPenModal(p) {
    var fields =
      '<div class="mc-field"><label for="ep-maker">Maker</label><input id="ep-maker" list="dl-makers" value="' + esc(p.maker) + '" required></div>' +
      '<div class="mc-field"><label for="ep-model">Model</label><input id="ep-model" list="dl-models" value="' + esc(p.model) + '" required></div>' +
      '<div class="mc-field"><label for="ep-variant">Variant</label><input id="ep-variant" value="' + esc(p.variant || '') + '"></div>' +
      '<div class="mc-grid-2">' +
        '<div class="mc-field"><label for="ep-material">Material</label><input id="ep-material" list="dl-materials" value="' + esc(p.material || '') + '"></div>' +
        '<div class="mc-field"><label for="ep-mechanism">Mechanism</label><input id="ep-mechanism" value="' + esc(p.mechanism || '') + '"></div>' +
      '</div>' +
      '<div class="mc-grid-2">' +
        '<div class="mc-field"><label for="ep-condition">Condition</label><input id="ep-condition" value="' + esc(p.condition || '') + '"></div>' +
        '<div class="mc-field"><label for="ep-storage">Storage</label><input id="ep-storage" value="' + esc(p.storage || '') + '"></div>' +
      '</div>' +
      '<div class="mc-field"><label for="ep-est">Est. current value</label><input id="ep-est" type="number" inputmode="decimal" step="0.01" value="' + (p.estValue === null || p.estValue === undefined ? '' : esc(p.estValue)) + '"></div>' +
      '<div class="mc-field"><label for="ep-notes">Notes</label><textarea id="ep-notes">' + esc(p.notes || '') + '</textarea></div>' +
      (window.MPNextForm ? '<div id="ep-extra-slot">' + window.MPNextForm.makerFieldsHtml(p.maker, (function () { var d = window.MPNextForm.parseDetails(p.extraDetails || ''); delete d['Value currency']; return d; })(), esc) + '</div>' : '') +
      datalistsHtml();

    promptModal('Edit pen', fields, 'Save', function (form) {
      var maker = form.querySelector('#ep-maker').value.trim();
      var model = form.querySelector('#ep-model').value.trim();
      if (!maker || !model) { toast('Maker and model are required.', true); return false; }
      var est = parseNum(form.querySelector('#ep-est').value);
      var updates = {
        maker: maker,
        model: model,
        variant: form.querySelector('#ep-variant').value.trim(),
        material: form.querySelector('#ep-material').value.trim(),
        mechanism: form.querySelector('#ep-mechanism').value.trim(),
        condition: form.querySelector('#ep-condition').value.trim(),
        storage: form.querySelector('#ep-storage').value.trim(),
        notes: form.querySelector('#ep-notes').value.trim(),
        estValue: est === null ? '' : est
      };
      if (est !== null) updates.valueDate = todayStr();
      if (window.MPNextForm && form.querySelector('#ep-extra-slot')) {
        var prevDetails = window.MPNextForm.parseDetails(p.extraDetails || '');
        var nextDetails = window.MPNextForm.readMakerFields(form.querySelector('#ep-extra-slot'));
        if (prevDetails['Value currency']) nextDetails['Value currency'] = prevDetails['Value currency'];
        updates.extraDetails = window.MPNextForm.serializeDetails(nextDetails);
      }
      // refresh catalog match if changed, but never replace a link the user chose
      var match = p.catalogId ? null : matchCatalog(maker, model);
      if (match) {
        match = { catalogId: histId(match.catalogId), officialPhoto: match.officialPhoto };
        updates.catalogId = match.catalogId;
        updates.officialPhoto = match.officialPhoto;
      }
      return saveAction(form.querySelector('button[type="submit"]'), function () {
        return dataApi().updatePen(p.id, updates).then(function () { return reloadData(); });
      }).then(function () { return true; }).catch(function () { return false; });
    });
  }

  /* ================================================================== transactions row */

  function txnRowHtml(t, pen) {
    var label = t.type;
    var amt = t.cashFlow;
    var amtCls = amt > 0 ? 'mc-pos' : amt < 0 ? 'mc-neg' : '';
    var amtText = amt === 0 ? '' : (amt > 0 ? '+' : '') + money(amt);
    return '<button type="button" class="mc-list-row is-button" data-txn-id="' + esc(t.id) + '">' +
      '<div class="mc-list-main">' +
        '<span class="mc-list-title">' + esc(label) + (t.counterparty ? ' · ' + esc(t.counterparty) : '') + '</span>' +
        '<span class="mc-list-sub">' + esc(t.date ? uxDate(t.date) : 'Date unknown') + (t.payment ? ' · ' + esc(t.payment) : '') + (t.notes ? ' · ' + esc(t.notes) : '') + '</span>' +
      '</div>' +
      '<div class="mc-list-amt ' + amtCls + '">' + esc(amtText) + '</div>' +
    '</button>';
  }

  function bindTxnRowClicks() {
    $all('[data-txn-id]', appEl).forEach(function (el) {
      el.addEventListener('click', function () {
        var id = el.getAttribute('data-txn-id');
        openTxnModal(id);
      });
    });
  }

  function usageRowHtml(u) {
    var p = u.penId ? findPen(u.penId) : null;
    var name = p ? penTitle(p) : (u.penId || '—');
    var onDetail = state.view === 'pen';
    return '<div class="mc-list-row">' +
      '<div class="mc-list-main">' +
        '<span class="mc-list-title">' + esc(onDetail ? uxFullDate(u.date) : name) + '</span>' +
        '<span class="mc-list-sub">' + (onDetail ? '' : esc(uxDate(u.date))) + (u.refill ? (onDetail ? '' : ' · ') + esc(u.refill) : '') + (u.note ? ' · ' + esc(u.note) : '') + '</span>' +
      '</div>' +
      '<span class="ux-row-buttons">' + (p && u.date ? '<button type="button" class="mc-btn mc-btn-sm" data-edit-usage="' + esc(u.id) + '">Note</button>' : '') +
      '<button type="button" class="mc-btn mc-btn-sm" data-del-usage="' + esc(u.id) + '">Delete</button></span>' +
    '</div>';
  }

  function bindUsageDelete() {
    $all('[data-del-usage]', appEl).forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var id = btn.getAttribute('data-del-usage');
        var u = state.data.usage.filter(function (x) { return String(x.id) === String(id); })[0];
        if (u) uxRemoveUsage(u);
      });
    });
    $all('[data-edit-usage]', appEl).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-edit-usage');
        var u = state.data.usage.filter(function (x) { return String(x.id) === String(id); })[0];
        var p = u && findPen(u.penId);
        if (p && M.isoDate(u.date)) uxNote(p, M.isoDate(u.date));
      });
    });
  }

  /* ================================================================== add view */

  var qaRecentMakers = [];
  var qaScriptPromise = null;
  var qaSaving = false;
  var qaCleanup = null;

  function loadQuickAdd() {
    if (window.MPSuggest) return window.MPSuggest.load();
    if (!qaScriptPromise) {
      qaScriptPromise = new Promise(function (resolve, reject) {
        var script = document.createElement('script');
        script.src = '/collection/quick-suggestions.js?v=20261229c';
        script.onload = resolve;
        script.onerror = function () { script.remove(); reject(new Error('Could not load suggestions.')); };
        document.head.appendChild(script);
      }).catch(function (e) { qaScriptPromise = null; throw e; });
    }
    return qaScriptPromise.then(function () { return window.MPSuggest.load(); });
  }

  function renderAdd() {
    if (qaCleanup) { qaCleanup(); qaCleanup = null; }
    var html;
    if (state.addTab === 'txn') {
      html = '<div class="mc-qa-head"><h1>Add transaction</h1>' +
        '<button type="button" class="mc-qa-link" data-addtab="pen">Add a pen instead</button></div>' + txnFormHtml();
    } else {
      html = '<div class="mc-qa-head"><h1>Add pen</h1>' +
        (window.MPUXParse ? '<button type="button" class="ux-chip ux-line-toggle" id="pf-line-toggle" aria-expanded="false" aria-controls="pf-line-box">One-line entry</button>' : '') +
        '</div>' + penFormHtml() +
        '<div class="mc-qa-secondary"><button type="button" class="mc-qa-link" data-addtab="txn">Log a sale, trade or other transaction</button></div>';
    }
    appEl.innerHTML = html;
    $all('[data-addtab]', appEl).forEach(function (b) {
      b.addEventListener('click', function () {
        if (qaSaving) return;
        state.addTab = b.getAttribute('data-addtab');
        renderAdd();
      });
    });
    if (state.addTab === 'pen') bindPenForm();
    else bindTxnForm();
    bindClick('#pf-line-toggle', function () {
      var box = $('#pf-line-box');
      box.open = !box.open;
      this.setAttribute('aria-expanded', box.open ? 'true' : 'false');
      if (box.open) $('#pf-line').focus();
    });
  }

  function datalistsHtml() {
    var makers = makersFromHistory();
    var materials = MATERIALS_LIST();
    var allModels = [];
    state.history.forEach(function (h) {
      h.pens.forEach(function (p) { if (p.title && allModels.indexOf(p.title) < 0) allModels.push(p.title); });
    });
    allModels.sort();
    return '<datalist id="dl-makers">' + makers.map(function (m) { return '<option value="' + esc(m) + '">'; }).join('') + '</datalist>' +
      '<datalist id="dl-models">' + allModels.map(function (m) { return '<option value="' + esc(m) + '">'; }).join('') + '</datalist>' +
      '<datalist id="dl-materials">' + materials.map(function (m) { return '<option value="' + esc(m) + '">'; }).join('') + '</datalist>';
  }

  var PAYMENTS = ['Credit card', 'Debit card', 'PayPal', 'Venmo', 'Cash', 'Check', 'Trade', 'Other'];
  var PRIORITIES = ['High', 'Medium', 'Low'];
  var TYPES = ['Buy', 'Sell', 'Trade Out', 'Trade In', 'Refund', 'Return', 'Upgrade/Part', 'Gift Received', 'Gift Given'];

  function MATERIALS_LIST() {
    var fromSettings = state.data && state.data.settings && state.data.settings._materials;
    var list = ['Titanium', 'Zirconium', 'Stainless steel', 'Aluminum', 'Copper', 'Brass', 'Bronze', 'Mokume', 'Damascus', 'Carbon fiber', 'Ultem', 'Other'];
    var seen = {}, out = [];
    list.concat(fromSettings || []).forEach(function (x) {
      if (x && !seen[x]) { seen[x] = true; out.push(x); }
    });
    return out;
  }

  function penFormHtml() {
    addPick = null;
    var now = new Date();
    var months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var years = '';
    for (var y = now.getFullYear(); y >= 1990; y--) years += '<option value="' + y + '">' + y + '</option>';

    function text(id, label, placeholder) {
      return '<div class="mc-field mc-ac" data-ac="' + id + '"><label for="' + id + '">' + label + '</label>' +
        '<input id="' + id + '" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="' + id + '-list"' +
        ' autocomplete="off" autocapitalize="' + (id === 'pf-maker' ? 'words' : 'sentences') + '" spellcheck="false"' +
        (id === 'pf-maker' || id === 'pf-model' ? ' required' : '') +
        ' placeholder="' + placeholder + '">' +
        (id === 'pf-model' ? '<div id="pf-selected" class="mc-qa-selected" hidden></div>' : '') +
        '<div class="mc-ac-list" id="' + id + '-list" role="listbox" aria-label="' + label + ' suggestions" hidden></div></div>' +
        (id === 'pf-model' ? '<div id="pf-stock-status" class="mc-qa-picked-status" hidden></div>' : '');
    }

    var wish = state.view === 'wishlist' && state.wishAdd;
    return '<form class="mc-form mc-qa' + (wish ? ' is-wish' : '') + '" id="mc-pen-form" novalidate>' +
      (wish || !window.MPUXParse ? '' :
        '<details class="ux-line" id="pf-line-box"><summary>Or describe it in one line</summary>' +
        '<div class="mc-field"><label for="pf-line">Describe your pen</label>' +
        '<input id="pf-line" type="text" autocomplete="off" placeholder="Grimsmo Saga titanium $325 yesterday">' +
        '<button type="button" class="mc-btn" id="pf-line-fill">Fill in the form</button></div>' +
        '<div id="pf-line-result" aria-live="polite"></div></details>') +
      text('pf-maker', 'Maker', 'Type a maker') +
      text('pf-model', 'Model', 'Type a model') +
      '<div class="mc-qa-pair">' +
        '<div class="mc-field"><label for="pf-price">' + (wish ? 'Target price' : 'Price paid') + '</label>' +
          '<input id="pf-price" type="text" inputmode="decimal" autocomplete="off" placeholder="0.00" aria-describedby="pf-price-hint">' +
          '<span class="mc-qa-hint" id="pf-price-hint"></span></div>' +
        '<div class="mc-field"><label for="pf-date" id="pf-date-label">Date bought <span>(optional)</span></label>' +
          '<div class="ux-date-wrap" id="pf-date-wrap"><input id="pf-date" type="text" value="" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="e.g. yesterday" aria-describedby="pf-date-hint">' +
          '<label class="ux-calendar-btn" title="Choose from calendar"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/></svg><input id="pf-calendar" class="ux-calendar" type="date" aria-label="Choose date from calendar" title="Choose date from calendar"></label></div>' +
          '<div class="mc-qa-month" id="pf-month-box" hidden>' +
            '<select id="pf-month" aria-label="Month bought"><option value="">Month</option>' +
              months.map(function (m, i) { return '<option value="' + pad2(i + 1) + '">' + m.slice(0, 3) + '</option>'; }).join('') +
            '</select>' +
            '<select id="pf-year" aria-label="Year bought"><option value="">Year</option>' + years + '</select>' +
          '</div>' +
          '<div class="mc-qa-date-actions">' +
            (wish || !window.MPNextForm ? '<button type="button" class="mc-qa-link" id="pf-today">Today</button>' : '') +
            '<button type="button" class="mc-qa-link" id="pf-month-toggle" aria-pressed="false">Month / year</button>' +
            '<button type="button" class="mc-qa-link" id="pf-date-clear" hidden>Clear</button>' +
          '</div>' +
          '<span class="mc-qa-hint" id="pf-date-hint" aria-live="polite"></span>' +
        '</div>' +
      '</div>' +
      (wish || !window.MPNextForm ? '' : window.MPNextForm.boughtHtml(esc)) +
      (wish || !window.MPNextForm ? '' : window.MPNextForm.compactRowHtml(esc)) +
      (wish || !window.MPNextForm ? '' : '<div id="next-qty-extra"></div>') +
      '<details class="mc-qa-more" id="pf-more">' +
        '<summary>More details</summary>' +
        '<div class="mc-qa-more-body">' +
          '<div class="mc-qa-pair">' +
            text('pf-variant', 'Variant / finish', 'Optional') +
            text('pf-material', 'Material', 'Optional') +
          '</div>' +
          '<div class="mc-qa-pair">' +
            '<div class="mc-field"><label for="pf-shipping">Shipping</label><input id="pf-shipping" type="text" inputmode="decimal" placeholder="0.00"></div>' +
            '<div class="mc-field"><label for="pf-tax">Tax / fees</label><input id="pf-tax" type="text" inputmode="decimal" placeholder="0.00"></div>' +
          '</div>' +
          '<div class="mc-qa-pair">' +
            text('pf-seller', 'Seller', 'Optional') +
            '<div class="mc-field"><label for="pf-payment">Payment method</label><select id="pf-payment"><option value=""></option>' +
              PAYMENTS.map(function (x) { return '<option value="' + esc(x) + '">' + esc(x) + '</option>'; }).join('') +
            '</select></div>' +
          '</div>' +
          (wish ? '<div class="mc-field"><label for="pf-priority">Priority</label><select id="pf-priority"><option value=""></option>' +
              PRIORITIES.map(function (x) { return '<option>' + esc(x) + '</option>'; }).join('') + '</select></div>' +
            '<div class="mc-field"><label for="pf-link">Link</label><input id="pf-link" type="url" inputmode="url" placeholder="https://"></div>' : '') +
          (wish || !window.MPNextForm ? '' : '<div id="next-maker-slot"></div>') +
          '<div class="mc-field"><label for="pf-notes">Notes</label><textarea id="pf-notes"></textarea></div>' +
          '<div class="mc-field"><label for="pf-photo">Photo</label><input id="pf-photo" type="file" accept="image/*"></div>' +
        '</div>' +
      '</details>' +
      '<p class="mc-qa-error" id="pf-error" role="alert" hidden></p>' +
      '<div class="mc-qa-actions">' +
        '<button type="submit" class="mc-btn mc-btn-primary" id="pf-save">' + (wish ? 'Add to wishlist' : 'Add pen') + '</button>' +
        '<button type="submit" class="mc-btn" id="pf-next">Add &amp; next</button>' +
      '</div>' +
    '</form>';

  }

  function qaThumb(image) {
    var placeholder = '<span class="mc-qa-thumb mc-qa-placeholder" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m15 5 4 4M4 20l4.5-1L20 7.5a2.1 2.1 0 0 0-3-3L5.5 16 4 20Z"/></svg></span>';
    if (!image) return placeholder;
    return '<span class="mc-qa-thumb"><img src="' + esc(image) + '" alt="" loading="lazy" decoding="async"></span>';
  }

  function qaStatus(it) {
    if (!it || !it.label) return '';
    if (it.kind === 'family' && it.inStockCount) return '<span class="mc-qa-status is-current">' + it.inStockCount + ' in stock</span>';
    if (it.label === 'current') return '<span class="mc-qa-status is-current">In stock</span>';
    if (it.label === 'soldout') return '<span class="mc-qa-status is-soldout">Sold out</span>';
    return '<span class="mc-qa-status is-past">Past catalog</span>';
  }

  // Typical price for a model family. Family prices only counted USD listings, so
  // makers priced in other currencies (e.g. Autmog in CAD) had none. Use the median
  // of the family's listing prices, converted to USD when rates are available.
  function qaFamilyPrice(f) {
    if (!f || f.kind !== 'family') return null;
    if (f.price != null && f.price !== '') return { amount: Number(f.price), currency: String(f.currency || 'USD').toUpperCase() };
    var items = Array.isArray(f.items) ? f.items : [];
    var usdVals = [], byCur = {};
    items.forEach(function (it) {
      if (!it || it.price == null || it.price === '') return;
      var n = Number(it.price);
      if (!isFinite(n) || n <= 0) return;
      var c = String(it.currency || 'USD').toUpperCase();
      (byCur[c] = byCur[c] || []).push(n);
      if (window.MPCurrency) {
        var u = window.MPCurrency.convert(n, c, 'USD');
        if (u != null && isFinite(u)) usdVals.push(u);
      } else if (c === 'USD') usdVals.push(n);
    });
    function med(a) {
      a = a.slice().sort(function (x, y) { return x - y; });
      if (!a.length) return null;
      var i = Math.floor(a.length / 2);
      return a.length % 2 ? a[i] : Math.round((a[i - 1] + a[i]) * 50) / 100;
    }
    var priced = Object.keys(byCur).reduce(function (t, c) { return t + byCur[c].length; }, 0);
    if (usdVals.length && usdVals.length === priced) return { amount: Math.round(med(usdVals) * 100) / 100, currency: 'USD' };
    var curs = Object.keys(byCur);
    if (curs.length === 1) return { amount: med(byCur[curs[0]]), currency: curs[0] };
    return null;
  }

  function qaPrice(item) {
    if (item && item.kind === 'family' && (item.price == null || item.price === '')) {
      var fp = qaFamilyPrice(item);
      if (!fp) return '';
      item = { price: fp.amount, currency: fp.currency };
    }
    if (!item || item.price == null || item.price === '') return '';
    var n = Number(item.price);
    if (!isFinite(n)) return '';
    var c = String(item.currency || 'USD').toUpperCase();
    var s = Number.isInteger(n) ? String(n) : n.toFixed(2);
    return c === 'USD' ? '$' + s : s + ' ' + c;
  }

  function bindPenForm() {
    var form = $('#mc-pen-form');
    var wishMode = form.classList.contains('is-wish');
    function el(id) { return form.querySelector('#pf-' + id) || document.getElementById('pf-' + id); }
    var maker = el('maker'), model = el('model');
    var touched = {};
    var picked = null;
    var monthMode = false;
    var controls = {};
    var progress = null;
    var autoFields = ['price', 'variant', 'material', 'seller'];

    function idx() { return window.MPSuggest ? window.MPSuggest.ready() : null; }
    function nk(s) {
      return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
    }
    function canonical(s) {
      var m = idx() && idx().findMaker(s);
      if (m) return m.name;
      var alias = nextCanonicalMaker(s);
      return alias || String(s || '').trim();
    }
    function mk(s) {
      var m = idx() && idx().findMaker(s);
      return m ? m.key : nk(s);
    }
    function pens() { return state.model ? state.model.pens : []; }
    function desktop() { return !!(window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine) and (min-width: 700px)').matches); }

    function personalMakers() {
      var out = [];
      function push(name) {
        if (!name) return;
        var k = mk(name);
        if (!out.some(function (x) { return x.key === k; })) out.push({ key: k, name: canonical(name) });
      }
      qaRecentMakers.forEach(push);
      pens().slice().reverse().forEach(function (p) { push(p.maker); });
      return out;
    }

    function textOptions(list, query) {
      var q = String(query || '').trim().toLowerCase();
      var seen = new Set(), out = [];
      list.forEach(function (v) {
        if (!v) return;
        var n = String(v).toLowerCase();
        if (seen.has(n)) return;
        seen.add(n);
        if (!q || n.indexOf(q) >= 0) out.push({ value: String(v), title: String(v) });
      });
      if (q) out.sort(function (a, b) {
        return (a.value.toLowerCase().indexOf(q) === 0 ? 0 : 1) - (b.value.toLowerCase().indexOf(q) === 0 ? 0 : 1);
      });
      return out.slice(0, 7);
    }

    function ownPens() {
      var name = maker.value.trim();
      if (!name) return pens().slice().reverse();
      return pens().filter(function (p) { return mk(p.maker) === mk(name); }).reverse();
    }

    function makerOptions(q) {
      var personal = personalMakers();
      var x = idx();
      var out = [], seen = new Set();
      if (x) {
        var keys = personal.map(function (p) { return p.key; });
        personal.forEach(function (p) {
          if (!x.findMaker(p.name) && (!q || p.name.toLowerCase().indexOf(q.toLowerCase()) >= 0)) {
            out.push({ value: p.name, title: p.name, sub: 'In your collection' });
          }
        });
        var aliasHits = nextAliasNames(q);
        aliasHits.forEach(function (name) {
          var m = x.findMaker(name);
          if (!m || seen.has(m.key)) return;
          seen.add(m.key);
          out.push({ value: m.name, title: m.name, sub: 'Alias for ' + String(q || '').trim().toUpperCase() });
        });
        x.searchMakers(q, keys, 8).forEach(function (m) {
          if (seen.has(m.key)) return;
          seen.add(m.key);
          out.push({ value: m.name, title: m.name, sub: keys.indexOf(m.key) >= 0 ? 'In your collection' : (m.items.length ? m.items.length + (m.items.length === 1 ? ' listing' : ' listings') : '') , order: keys.indexOf(m.key) });
        });
        // Custom makers from the user's collection belong with their own makers.
        out.sort(function (a, b) {
          function pos(o) { var i = keys.indexOf(mk(o.value)); return i < 0 ? 10000 : i; }
          var aq = q && nk(a.value) === nk(q), bq = q && nk(b.value) === nk(q);
          if (aq !== bq) return aq ? -1 : 1;
          return pos(a) - pos(b);
        });
      } else {
        out = textOptions(personal.map(function (p) { return p.name; }).concat(makersFromHistory()), q);
      }
      return out.slice(0, 8);
    }

    function modelOptions(q) {
      var x = idx();
      var name = maker.value.trim();
      if (name && !(x && x.findMaker(name))) name = nextCanonicalMaker(name) || name;
      var out = [];
      if (x) {
        x.searchModels(q, name, 8).forEach(function (it) {
          var info = it.maker || '';
          if (it.kind === 'family') {
            info += (info ? ' · ' : '') + (it.stockCount ? 'Stock Watch' : 'Several versions');
          } else if (it.stockSource) {
            var shop = it.stockShop || it.shop || it.maker;
            info = shop === it.maker ? shop : (it.maker + ' · ' + shop);
          }
          out.push({
            value: it.name, title: it.name, rich: true, image: it.image,
            badge: qaStatus(it), sub: info,
            price: qaPrice(it), item: it
          });
        });
      }
      var words = String(q || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
      var extra = [];
      ownPens().forEach(function (p) {
        var hay = (p.maker + ' ' + p.model).toLowerCase();
        if (words.every(function (w) { return hay.indexOf(w) >= 0; })) {
          extra.push({ value: p.model, title: p.model, sub: p.maker + ' · In your collection', rich: true, image: p.officialPhoto || '', own: p });
        }
      });
      if (!x) {
        var list = name ? modelsForMaker(name) : [];
        list.forEach(function (m) {
          if (words.length && words.every(function (w) { return m.toLowerCase().indexOf(w) >= 0; })) {
            extra.push({ value: m, title: m, sub: name, rich: true });
          }
        });
      }
      // Empty model field searches all makers only after the user starts typing.
      if (!name && !q) extra = [];
      extra.forEach(function (o) {
        if (out.length >= 8) return;
        var om = o.own ? o.own.maker : name;
        if (!out.some(function (v) { return nk(v.value) === nk(o.value) && (!v.item || mk(v.item.maker) === mk(om)); })) out.push(o);
      });
      return out;
    }

    function detailOptions(kind, q) {
      var x = idx(), name = maker.value.trim();
      var m = x && name ? x.findMaker(name) : null;
      var list = [];
      var related = picked;
      if (kind === 'material') {
        if (related) {
          list.push(related.material);
          list = list.concat(related.materialList || (related.family ? related.family.materialList : []));
        }
        if (m) list = list.concat(m.materialList);
        ownPens().forEach(function (p) { list.push(p.material); });
        list = list.concat(MATERIALS_LIST());
      } else if (kind === 'variant') {
        if (related) {
          list.push(related.variant);
          list = list.concat(related.variantList || (related.family ? related.family.variantList : []));
        }
        ownPens().forEach(function (p) { list.push(p.variant); });
        if (m) list = list.concat(m.variantList);
        else if (x) {
          for (var i = 0; i < x.makers.length && list.length < 300; i++) list = list.concat(x.makers[i].variantList.slice(0, 10));
        }
      } else if (kind === 'seller') {
        if (related) list.push(related.seller);
        if (m) list = list.concat(m.sellerList);
        else if (name) list.push(canonical(name));
        var ids = new Set(ownPens().map(function (p) { return p.id; }));
        (state.model ? state.model.txns : []).forEach(function (t) {
          if (t.type === 'Buy' && t.counterparty && (!name || ids.has(t.penId))) list.push(t.counterparty);
        });
        if (x) list = list.concat(x.retailers);
      }
      return textOptions(list, q);
    }

    function renderSelected() {
      var box = el('selected');
      model.classList.toggle('has-thumb', !!picked);
      var statusBox = el('stock-status');
      var badge = qaStatus(picked);
      if (badge) {
        var pickedShop = picked.kind === 'family' ? 'Several versions' : picked.stockSource ? (picked.stockShop || picked.shop || picked.maker) : 'Model History';
        statusBox.innerHTML = badge + '<span>' + esc(pickedShop) + '</span>';
        statusBox.hidden = false;
      } else {
        statusBox.hidden = true;
        statusBox.innerHTML = '';
      }
      if (!picked) { box.hidden = true; box.innerHTML = ''; return; }
      box.innerHTML = qaThumb(picked.image);
      box.title = picked.kind === 'family' ? 'Several versions' : 'Linked to catalog';
      box.hidden = false;
      bindImages(box);
    }

    function bindImages(root) {
      $all('img', root).forEach(function (img) {
        img.addEventListener('error', function () {
          var parent = img.parentNode;
          parent.classList.add('mc-qa-placeholder');
          img.remove();
        });
      });
    }

    function nextRetailSuggestion() {
      if (!picked) return null;
      var basePrice = picked.price, baseCur = picked.currency;
      if (picked.kind === 'family' && (basePrice == null || basePrice === '')) {
        var fp = qaFamilyPrice(picked);
        if (fp) { basePrice = fp.amount; baseCur = fp.currency; }
      }
      if (basePrice == null || basePrice === '') return null;
      var n = Number(basePrice);
      if (!isFinite(n) || n <= 0) return null;
      var from = String(baseCur || 'USD').toUpperCase();
      var target = window.MPCurrency ? window.MPCurrency.defaultCode() : 'USD';
      if (from === target) return { amount: n, from: from, converted: false };
      if (!window.MPCurrency) return null;
      var v = window.MPCurrency.convert(n, from, target);
      if (v === null) return { amount: null, from: from, converted: false, unavailable: true };
      var rounded = target === 'JPY' ? Math.round(v) : Math.round(v * 100) / 100;
      return { amount: rounded, from: from, converted: true };
    }

    function updatePriceHint() {
      var hint = el('price-hint');
      var sug = nextRetailSuggestion();
      var priceEl = el('price');
      if (sug && sug.amount != null && priceEl.value === '' && !touched.price) {
        var dc = window.MPCurrency ? window.MPCurrency.defaultCode() : 'USD';
        priceEl.value = dc === 'JPY' ? String(Math.round(sug.amount)) : Number(sug.amount).toFixed(2);
        priceEl.setAttribute('data-retail-filled', '1');
      }
      if (sug && sug.amount != null && priceEl.getAttribute('data-retail-filled') === '1' && priceEl.value !== '') {
        var label = picked.kind === 'family' ? 'Typical retail price' : 'Retail price';
        var shown = window.MPCurrency ? window.MPCurrency.format(sug.amount, window.MPCurrency.defaultCode()) : String(sug.amount);
        hint.textContent = label + ' ' + shown + ' filled in' +
          (sug.converted ? ' (converted from ' + qaPrice(picked) + (window.MPCurrency && window.MPCurrency.ratesDate() ? ', ' + window.MPCurrency.note() : '') + ')' : '') +
          '. Change it to what you paid.';
      } else if (sug && sug.unavailable && !priceEl.value) {
        hint.textContent = 'Listed at ' + qaPrice(picked) + '. Exchange rate unavailable, so enter the price yourself.';
      } else if (picked && picked.price != null && !sug && !priceEl.value) {
        hint.textContent = 'Listed at ' + qaPrice(picked) + '.';
      } else hint.textContent = '';
    }

    function nextMatchTypedModel() {
      if (picked || !idx()) return;
      var m = idx().findMaker(canonical(maker.value));
      if (!m) return;
      var want = window.MPSuggest.norm(model.value);
      if (!want) return;
      var hits = m.items.filter(function (it) { return it.catalogId && it.n === want; });
      if (hits.length === 1) {
        picked = hits[0];
        addPick = picked.catalogId ? picked : null;
        renderSelected();
        updatePriceHint();
      } else if (!hits.length) {
        // A unique family name typed exactly also counts.
        var fam = (m.families ? Array.from(m.families.values()) : []).filter(function (f) { return f && f.n === want; });
        if (fam.length === 1) {
          picked = fam[0];
          renderSelected();
          updatePriceHint();
        }
      }
    }

    function setAuto(values) {
      autoFields.forEach(function (f) {
        if (touched[f]) return;
        var v = values ? values[f] : '';
        el(f).value = v == null ? '' : String(v);
      });
      updatePriceHint();
    }

    function detach() {
      picked = null;
      addPick = null;
      setAuto(null);
      renderSelected();
    }

    function pickModel(o) {
      if (o.item) {
        picked = o.item;
        addPick = picked.catalogId ? picked : null;
        maker.value = picked.maker;
        model.value = picked.name;
        setAuto({
          price: '',
          variant: picked.variant || '',
          material: picked.material || '',
          seller: picked.seller || ''
        });
      } else if (o.own) {
        detach();
        maker.value = o.own.maker;
        model.value = o.own.model;
        var p = o.own;
        if (!touched.variant) el('variant').value = p.variant || '';
        if (!touched.material) el('material').value = p.material || '';
        if (p.catalogId || p.officialPhoto) {
          picked = { kind: 'item', name: p.model, maker: p.maker, catalogId: p.catalogId || '', image: p.officialPhoto || '' };
          addPick = picked.catalogId ? picked : null;
        }
      } else {
        detach();
        model.value = o.value;
      }
      renderSelected();
      controls.maker.close();
    }

    function combo(id, options, choose) {
      var input = el(id);
      var wrap = input.closest('.mc-ac');
      var list = document.getElementById('pf-' + id + '-list');
      var opts = [], active = -1, timer = null, suppressBlur = false;

      function close() {
        clearTimeout(timer);
        list.hidden = true;
        input.setAttribute('aria-expanded', 'false');
        input.removeAttribute('aria-activedescendant');
        wrap.classList.remove('is-open');
        active = -1;
      }
      function setActive(i) {
        active = i;
        $all('[role="option"]', list).forEach(function (row, j) {
          row.setAttribute('aria-selected', j === i ? 'true' : 'false');
          if (j === i) {
            input.setAttribute('aria-activedescendant', row.id);
            var top = row.offsetTop, bottom = top + row.offsetHeight;
            if (top < list.scrollTop) list.scrollTop = top;
            else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
          }
        });
        if (i < 0) input.removeAttribute('aria-activedescendant');
      }
      function open() {
        if (!form.isConnected || qaSaving) return;
        Object.keys(controls).forEach(function (k) { if (k !== id) controls[k].close(); });
        var query = input.value.trim();
        // When a detail is already filled automatically, show alternatives on opening.
        if ((id === 'variant' || id === 'material' || id === 'seller') && !touched[id]) query = '';
        opts = options(query);
        if (!opts.length) { list.innerHTML = ''; close(); return; }
        list.innerHTML = opts.map(function (o, i) {
          return '<div class="mc-ac-option" role="option" id="pf-' + id + '-opt-' + i + '" data-index="' + i + '" aria-selected="false">' +
            (o.rich ? qaThumb(o.image) : '') +
            '<span class="mc-ac-text"><span class="mc-ac-title">' + esc(o.title) + '</span>' +
            (o.badge ? '<span class="mc-ac-sub mc-ac-statusline">' + o.badge + '<span class="mc-ac-shop">' + esc(o.sub || '') + '</span></span>' :
              (o.sub ? '<span class="mc-ac-sub">' + esc(o.sub) + '</span>' : '')) + '</span>' +
            (o.price ? '<span class="mc-ac-price">' + esc(o.price) + '</span>' : '') + '</div>';
        }).join('');
        bindImages(list);
        list.hidden = false;
        list.scrollTop = 0;
        wrap.classList.add('is-open');
        input.setAttribute('aria-expanded', 'true');
        setActive(-1);
      }
      function select(i) {
        var o = opts[i];
        if (!o) return;
        close();
        choose(o);
      }
      input.addEventListener('focus', function () {
        if (initialFocus) return;
        open();
      });
      input.addEventListener('click', function () { if (list.hidden) open(); });
      input.addEventListener('input', function () {
        if (autoFields.indexOf(id) >= 0) touched[id] = true;
        open();
      });
      input.addEventListener('keydown', function (e) {
        if (e.isComposing) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (list.hidden) open();
          if (!opts.length || list.hidden) return;
          var next = e.key === 'ArrowDown' ? active + 1 : active - 1;
          if (next >= opts.length) next = 0;
          if (next < 0) next = opts.length - 1;
          setActive(next);
        } else if (e.key === 'Enter') {
          if (!list.hidden) {
            e.preventDefault();
            if (active >= 0) select(active);
            else {
              close();
              // Move on without accidentally saving an unfinished pen.
              if (id === 'maker') {
                initialFocus = true;
                model.focus();
                initialFocus = false;
              }
            }
          }
        } else if (e.key === 'Escape') {
          if (!list.hidden) { e.preventDefault(); close(); }
        } else if (e.key === 'Tab') {
          close();
        }
      });
      // Keep focus in the text box while tapping or clicking a suggestion.
      list.addEventListener('pointerdown', function (e) {
        suppressBlur = true;
        if (e.pointerType === 'mouse') e.preventDefault();
      });
      list.addEventListener('mousedown', function (e) { e.preventDefault(); });
      list.addEventListener('pointercancel', function () { suppressBlur = false; });
      list.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        suppressBlur = false;
        var row = e.target.closest('[role="option"]');
        if (row) select(Number(row.getAttribute('data-index')));
      });
      input.addEventListener('blur', function () {
        clearTimeout(timer);
        timer = setTimeout(function () {
          suppressBlur = false;
          if (document.activeElement !== input) close();
        }, 300);
      });
      controls[id] = {
        close: close,
        refresh: function () { if (document.activeElement === input && !initialFocus && !suppressBlur) open(); }
      };
    }

    var initialFocus = false;

    combo('maker', makerOptions, function (o) {
      var changed = mk(maker.value) !== mk(o.value);
      if (changed && picked) {
        if (nk(model.value) === nk(picked.name)) model.value = '';
        detach();
      }
      maker.value = o.value;
      // Focusing during the tap keeps the mobile keyboard available.
      initialFocus = true;
      model.focus({ preventScroll: true });
      initialFocus = false;
      controls.model.refresh();
    });
    combo('model', modelOptions, function (o) {
      pickModel(o);
      model.blur();
    });
    ['variant', 'material', 'seller'].forEach(function (id) {
      combo(id, function (q) { return detailOptions(id, q); }, function (o) {
        el(id).value = o.value;
        touched[id] = true;
        if (id === 'material') renderSelected();
      });
    });

    maker.addEventListener('input', function () {
      if (picked && mk(maker.value) !== mk(picked.maker)) {
        if (nk(model.value) === nk(picked.name)) model.value = '';
        detach();
      }
    });
    model.addEventListener('input', function () {
      if (picked && model.value !== picked.name) detach();
    });
    model.addEventListener('change', function () { nextMatchTypedModel(); });
    maker.addEventListener('change', function () { nextMatchTypedModel(); });
    autoFields.forEach(function (id) {
      el(id).addEventListener('input', function () {
        touched[id] = true;
        if (id === 'price') { el('price').removeAttribute('data-retail-filled'); updatePriceHint(); }
      });
    });
    // A retail price that was filled in is a suggestion. The first edit replaces it
    // instead of appending, so typing 300 over 575 does not become 575300.
    (function () {
      var priceEl = el('price');
      function retailStillThere() { return priceEl.getAttribute('data-retail-filled') === '1' && priceEl.value !== ''; }
      priceEl.addEventListener('focus', function () {
        if (retailStillThere()) setTimeout(function () { if (retailStillThere()) priceEl.select(); }, 0);
      });
      priceEl.addEventListener('beforeinput', function (e) {
        if (!retailStillThere()) return;
        var all = priceEl.selectionStart === 0 && priceEl.selectionEnd === priceEl.value.length;
        if (all) return;
        if (e.inputType && e.inputType.indexOf('insert') === 0) {
          priceEl.value = '';
        } else if (e.inputType && e.inputType.indexOf('delete') === 0) {
          priceEl.value = '';
          e.preventDefault();
        }
      });
    })();
    el('selected').addEventListener('click', function (e) {
      var b = e.target.closest('[data-qa-material]');
      if (!b) return;
      el('material').value = b.getAttribute('data-qa-material');
      touched.material = true;
      renderSelected();
    });

    function outside(e) {
      if (!form.isConnected) { cleanup(); return; }
      Object.keys(controls).forEach(function (id) {
        var field = el(id);
        var wrap = field && field.closest('.mc-ac');
        if (wrap && !wrap.contains(e.target)) controls[id].close();
      });
    }
    function cleanup() { document.removeEventListener('pointerdown', outside, true); }
    document.addEventListener('pointerdown', outside, true);
    qaCleanup = cleanup;

    function parsedDate() {
      var raw = el('date').value.trim();
      if (!raw) return { ok: false, empty: true };
      if (window.MPUXParse) return window.MPUXParse.date(raw, todayStr());
      return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? { ok: true, date: raw, approx: false } : { ok: false, error: 'Enter a date.' };
    }

    function syncDate() {
      var parsed = parsedDate();
      var has = monthMode ? !!(el('month').value || el('year').value) : !!el('date').value.trim();
      el('date-clear').hidden = !has;
      el('date').hidden = monthMode;
      el('date-wrap').hidden = monthMode;
      el('month-box').hidden = !monthMode;
      el('month-toggle').setAttribute('aria-pressed', monthMode ? 'true' : 'false');
      el('month-toggle').textContent = monthMode ? 'Exact date' : 'Month / year';
      el('date-label').setAttribute('for', monthMode ? 'pf-month' : 'pf-date');
      var hint = el('date-hint');
      hint.textContent = '';
      el('date').removeAttribute('aria-invalid');
      if (!monthMode && has) {
        if (parsed.ok) {
          hint.textContent = parsed.approx ? 'Month: ' + UX_MONTHS[Number(parsed.date.slice(5, 7)) - 1] + ' ' + parsed.date.slice(0, 4) + ' (day not recorded)' : uxFullDate(parsed.date);
          el('calendar').value = parsed.date;
        } else {
          hint.textContent = parsed.error || 'Enter a date such as yesterday or Mar 2025.';
          el('date').setAttribute('aria-invalid', 'true');
        }
      } else if (!has) {
        el('calendar').value = '';
      }
    }
    function setDate(value) {
      monthMode = false;
      el('month').value = '';
      el('year').value = '';
      el('date').value = value || '';
      syncDate();
    }
    if (el('today')) el('today').addEventListener('click', function () { setDate(todayStr()); });
    el('calendar').max = todayStr();
    el('calendar').addEventListener('change', function () { setDate(this.value); });
    el('month-toggle').addEventListener('click', function () {
      monthMode = !monthMode;
      if (monthMode) {
        var pd = parsedDate(), d = pd.ok ? pd.date : '';
        el('month').value = d ? d.slice(5, 7) : '';
        el('year').value = d ? d.slice(0, 4) : '';
      } else {
        var mm = el('month').value, yy = el('year').value;
        el('date').value = mm && yy ? UX_MONTHS[Number(mm) - 1] + ' ' + yy : '';
      }
      syncDate();
    });
    el('date-clear').addEventListener('click', function () { setDate(''); nextBoughtPrecision = ''; });
    var nextBoughtPrecision = '';
    var nextMarket = '';
    var nextMarketTouched = false;
    var nextBasis = 'each';
    if (window.MPNextForm) window.MPNextForm.injectStyles();
    $all('[data-next-bought]', form).forEach(function (b) {
      b.addEventListener('click', function () {
        var kind = b.getAttribute('data-next-bought');
        var v = window.MPNextForm.boughtValue(kind, todayStr());
        monthMode = false;
        el('month-box').hidden = true;
        el('date').value = kind === 'today' ? todayStr() : (kind === 'longago' ? '' : v.label.replace(/^This month \(|\)$/g, '').replace(/^This year \(|\)$/g, ''));
        if (kind === 'month') el('date').value = v.label.replace('This month (', '').replace(')', '');
        if (kind === 'year') el('date').value = v.date.slice(0, 4);
        if (kind === 'longago') el('date').value = 'Long ago';
        nextBoughtPrecision = v.precision;
        $all('[data-next-bought]', form).forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
        var hint = el('date-hint');
        hint.textContent = v.label;
      });
    });
    ['date'].forEach(function (id) {
      el(id).addEventListener('input', function () {
        nextBoughtPrecision = '';
        $all('[data-next-bought]', form).forEach(function (x) { x.setAttribute('aria-pressed', 'false'); });
      });
    });
    function nextRefreshMakerFields() {
      var slot = form.querySelector('#next-maker-slot');
      if (!slot || !window.MPNextForm) return;
      var prev = window.MPNextForm.readMakerFields(slot);
      slot.innerHTML = window.MPNextForm.makerFieldsHtml(canonical(maker.value), prev, esc);
      var addBtn = slot.querySelector('#next-custom-add');
      if (addBtn) addBtn.addEventListener('click', function () {
        var input = slot.querySelector('#next-custom-label');
        var label = (input.value || '').trim();
        if (!label) return;
        var vals = window.MPNextForm.readMakerFields(slot);
        if (!(label in vals)) vals[label] = ' ';
        slot.innerHTML = window.MPNextForm.makerFieldsHtml(canonical(maker.value), vals, esc);
        var created = slot.querySelector('[data-next-mf="' + label.replace(/"/g, '') + '"]');
        if (created) created.focus();
        nextRefreshMakerFieldsKeep(slot);
      });
    }
    function nextRefreshMakerFieldsKeep(slot) {
      var addBtn = slot.querySelector('#next-custom-add');
      if (addBtn && !addBtn.__bound) {
        addBtn.__bound = true;
        addBtn.addEventListener('click', function () {
          var input = slot.querySelector('#next-custom-label');
          var label = (input.value || '').trim();
          if (!label) return;
          var vals = window.MPNextForm.readMakerFields(slot);
          vals[label] = vals[label] || ' ';
          slot.innerHTML = window.MPNextForm.makerFieldsHtml(canonical(maker.value), vals, esc);
          nextRefreshMakerFieldsKeep(slot);
        });
      }
    }
    function nextSuggestMarket() {
      if (nextMarketTouched || !window.MPNextForm) return;
      var sellerEl = el('seller');
      var seller = sellerEl ? sellerEl.value.trim() : '';
      var makerName = canonical(maker.value);
      var retailer = false;
      try {
        var x = idx();
        if (x && seller && x.retailers) retailer = x.retailers.some(function (r) { return String(r).toLowerCase() === seller.toLowerCase(); });
      } catch (e) {}
      var sug = window.MPNextForm.suggestMarket({ seller: seller, maker: makerName, sellerIsRetailer: retailer, sellerIsMaker: !seller });
      nextMarket = sug.market || '';
      $all('[data-next-market]', form).forEach(function (b) {
        b.setAttribute('aria-pressed', b.getAttribute('data-next-market') === nextMarket ? 'true' : 'false');
      });
      var hint = form.querySelector('#next-market-hint');
      if (hint) hint.textContent = nextMarket ? sug.reason : '';
    }
    $all('[data-next-market]', form).forEach(function (b) {
      b.addEventListener('click', function () {
        var v = b.getAttribute('data-next-market');
        nextMarketTouched = true;
        nextMarket = nextMarket === v ? '' : v;
        $all('[data-next-market]', form).forEach(function (x) {
          x.setAttribute('aria-pressed', x.getAttribute('data-next-market') === nextMarket ? 'true' : 'false');
        });
        var hint = form.querySelector('#next-market-hint');
        if (hint) hint.textContent = '';
      });
    });
    if (el('seller')) el('seller').addEventListener('change', nextSuggestMarket);
    maker.addEventListener('change', function () { nextRefreshMakerFields(); nextSuggestMarket(); });
    var qty = form.querySelector('#next-qty');
    var qtyExtra = form.querySelector('#next-qty-extra');
    if (qty && qtyExtra && window.MPNextForm) {
      qtyExtra.innerHTML =
        '<div role="group" aria-label="Price is" class="next-qty-basis" id="next-qty-basis" hidden>' +
        '<button type="button" class="ux-chip" data-next-basis="each" aria-pressed="true">Price is per pen</button>' +
        '<button type="button" class="ux-chip" data-next-basis="total" aria-pressed="false">Price is the total</button>' +
        '</div><span class="mc-qa-hint" id="next-qty-hint"></span>';
    }
    $all('[data-next-step]', form).forEach(function (b) {
      b.addEventListener('click', function () {
        if (!qty) return;
        var n = parseInt(qty.value, 10) || 1;
        n = Math.max(1, Math.min(50, n + Number(b.getAttribute('data-next-step'))));
        qty.value = String(n);
        qty.dispatchEvent(new Event('input', { bubbles: true }));
      });
    });
    if (qty) qty.addEventListener('input', function () {
      var n = parseInt(qty.value, 10) || 1;
      var basis = form.querySelector('#next-qty-basis');
      if (basis) basis.hidden = n <= 1;
      var hint = form.querySelector('#next-qty-hint');
      if (hint) hint.textContent = n > 1 ? ('Adds ' + n + ' separate pens, so each can be used, sold or numbered on its own.') : '';
    });
    $all('[data-next-basis]', form).forEach(function (b) {
      b.addEventListener('click', function () {
        nextBasis = b.getAttribute('data-next-basis');
        $all('[data-next-basis]', form).forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      });
    });
    nextRefreshMakerFields();
    nextSuggestMarket();
    if (state.nextDuplicate) {
      var dup = state.nextDuplicate;
      state.nextDuplicate = null;
      maker.value = dup.maker || '';
      model.value = dup.model || '';
      if (dup.variant) el('variant').value = dup.variant;
      if (dup.material) el('material').value = dup.material;
      var slot = form.querySelector('#next-maker-slot');
      if (slot && window.MPNextForm) {
        slot.innerHTML = window.MPNextForm.makerFieldsHtml(dup.maker, window.MPNextForm.parseDetails(dup.extraDetails || ''), esc);
        nextRefreshMakerFieldsKeep(slot);
      }
      var head = document.querySelector('.mc-qa-head h1');
      if (head) head.textContent = 'Duplicate pen';
    }
    ['date', 'month', 'year'].forEach(function (id) {
      el(id).addEventListener('input', syncDate);
      el(id).addEventListener('change', syncDate);
    });

    if (wishMode) {
      ['date'].forEach(function () { el('date').closest('.mc-field').hidden = true; });
      ['shipping', 'seller'].forEach(function (id) { el(id).closest('.mc-qa-pair').hidden = true; });
      el('photo').closest('.mc-field').hidden = true;
    }

    function showError(msg, focus) {
      el('error').textContent = msg;
      el('error').hidden = !msg;
      if (focus) focus.focus();
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (qaSaving) return;
      Object.keys(controls).forEach(function (k) { controls[k].close(); });
      var next = e.submitter && e.submitter.id === 'pf-next';
      // Older Safari may not provide submitter; the button click also records this.
      if (!e.submitter && lastSubmit) next = lastSubmit === 'pf-next';
      lastSubmit = '';

      var makerV = canonical(maker.value);
      var modelV = model.value.trim();
      if (!makerV) { showError('Enter a maker.', maker); return; }
      if (!modelV) { showError('Enter a model.', model); return; }

      var date = '';
      var approx = false;
      var nextPrecision = '';
      if (!wishMode && !nextBoughtPrecision && el('date') && el('date').dataset.stitchPrecision) nextBoughtPrecision = el('date').dataset.stitchPrecision;
      if (!wishMode && nextBoughtPrecision === 'longago') {
        date = '';
        nextPrecision = 'longago';
      } else if (!wishMode && nextBoughtPrecision === 'year') {
        var yEntered = /^(\d{4})/.exec(el('date').value.trim());
        date = (yEntered ? yEntered[1] : String(new Date().getFullYear())) + '-01-01';
        nextPrecision = 'year';
      } else if (!wishMode && !monthMode) {
        var enteredDate = parsedDate();
        if (!enteredDate.ok && !enteredDate.empty) {
          showError(enteredDate.error || 'Check the date.', el('date'));
          return;
        }
        if (enteredDate.ok) { date = enteredDate.date; approx = !!enteredDate.approx; if (approx) nextPrecision = 'month'; }
        if (enteredDate.ok && nextBoughtPrecision === 'month') nextPrecision = 'month';
      }
      if (!wishMode && monthMode) {
        var mm = el('month').value, yy = el('year').value;
        if ((mm && !yy) || (!mm && yy)) { showError('Choose both a month and a year, or clear the date.', el('month')); return; }
        date = mm && yy ? yy + '-' + mm + '-01' : '';
        approx = !!date;
        if (approx) nextPrecision = 'month';
      }

      var amounts = {};
      var bad = false;
      ['price', 'shipping', 'tax'].forEach(function (f) {
        var raw = el(f).value.trim();
        var n = parseNum(raw);
        amounts[f] = n;
        if (!bad && raw && (n === null || n < 0 || !/^\$?\s*(\d+|\d{1,3}(,\d{3})+)?(\.\d+)?$/.test(raw))) {
          bad = true;
          if (f !== 'price') el('more').open = true;
          showError('Enter a valid amount for ' + (f === 'price' ? 'price paid' : f === 'shipping' ? 'shipping' : 'tax / fees') + '.', el(f));
        }
      });
      if (bad) return;
      if (!isOnline()) { showError("You're offline. Changes can't be saved right now."); return; }
      showError('');

      var api = dataApi();
      var seller = el('seller').value.trim();
      var payment = el('payment').value;
      var photo = el('photo').files && el('photo').files[0];

      if (!progress) progress = { penSaved: false, txnSaved: false, photoId: '' };
      var newId = progress.id || M.nextId('P-', state.data.pens.map(function (p) { return p.id; }), 3);
      progress.id = newId;

      var exact = null;
      if (!picked && idx()) {
        // Free text still links automatically only when it exactly matches a public listing.
        var x = idx(), m = x.findMaker(makerV);
        if (m) exact = m.items.find(function (it) { return it.catalogId && it.n === window.MPSuggest.norm(modelV); }) || null;
      }
      var link = picked || exact;
      var extraDetails = '';
      if (window.MPNextForm) {
        var slot = form.querySelector('#next-maker-slot');
        var details = slot ? window.MPNextForm.readMakerFields(slot) : {};
        Object.keys(details).forEach(function (k) { if (String(details[k]).trim() === '') delete details[k]; });
        extraDetails = window.MPNextForm.serializeDetails(details);
      }
      var qtyEl = form.querySelector('#next-qty');
      var qty = qtyEl ? Math.max(1, Math.min(50, parseInt(qtyEl.value, 10) || 1)) : 1;
      var pen = {
        id: newId, maker: makerV, model: modelV,
        extraDetails: extraDetails,
        variant: el('variant').value.trim(),
        material: el('material').value.trim(),
        mechanism: '',
        catalogId: link ? (link.catalogId || '') : '',
        officialPhoto: link ? (link.image || '') : '',
        photoIds: [], photoLink: '', estValue: null, valueDate: '',
        condition: '', storage: '', notes: el('notes').value.trim()
      };
      // Preserve the previous automatic match for an exact Model History title if suggestions haven't loaded.
      if (!link && !idx()) {
        var legacy = state.historyByMaker[normMaker(makerV)];
        var found = legacy && legacy.pens.find(function (p) { return p.title && normMaker(p.title) === normMaker(modelV); });
        if (found) {
          pen.catalogId = histId((legacy.maker || '') + '/' + found.id);
          pen.officialPhoto = found.thumb || found.img || '';
        }
      }

      if (wishMode) {
        var wishLink = el('link').value.trim();
        if (wishLink && !safeLink(wishLink)) { el('more').open = true; showError('Enter a link starting with http:// or https://.', el('link')); return; }
        if (!wishLink && link && link.source === 'sw' && safeLink(link.url)) wishLink = link.url;
        var wishNotes = pen.notes;
        if (pen.material && !pen.variant) pen.variant = pen.material;
        var wishItem = {
          id: M.nextId('W-', uxReservedIds('wish', (state.data.wishlist || []).map(function (w) { return w.id; })), 3),
          maker: pen.maker, model: pen.model, variant: pen.variant,
          targetPrice: amounts.price === null ? '' : amounts.price,
          priority: el('priority').value, link: wishLink, notes: wishNotes,
          bought: '', catalogId: pen.catalogId
        };
        qaSaving = true;
        form.setAttribute('aria-busy', 'true');
        el('save').disabled = true;
        el('next').disabled = true;
        api.addWish(wishItem).then(function () {
          state.data.wishlist.push(wishItem);
          qaSaving = false;
          addPick = null;
          if (!next && state.view === 'wishlist') state.wishAdd = false;
          toast('Added ' + penTitle(wishItem) + ' to wishlist');
          render();
          return reloadData().catch(function () {});
        }).catch(function (err) {
          qaSaving = false;
          form.removeAttribute('aria-busy');
          el('save').disabled = false;
          el('next').disabled = false;
          showError(err && err.message ? err.message : 'Could not save the wishlist item.');
        });
        return;
      }

      qaSaving = true;
      var save = el('save'), nextBtn = el('next');
      save.disabled = true;
      nextBtn.disabled = true;
      var activeBtn = next ? nextBtn : save;
      setBusy(activeBtn, true);
      form.setAttribute('aria-busy', 'true');

      var job = Promise.resolve();
      if (photo && !progress.photoId && !progress.penSaved) {
        job = resizeImage(photo).then(function (blob) {
          return api.uploadPhoto(blob, 'pen-' + newId + '-' + Date.now() + (blob.type === 'image/webp' ? '.webp' : '.jpg'));
        }).then(function (fid) {
          if (!fid) throw new Error('Could not upload the photo.');
          progress.photoId = fid;
        });
      }
      var noteText = '';
      if (nextPrecision === 'month' && date) noteText = 'Purchase month: ' + date.slice(0, 7);
      else if (nextPrecision === 'year' && date) noteText = 'Purchase year: ' + date.slice(0, 4);
      else if (nextPrecision === 'longago') noteText = 'Purchase: long ago';
      var currencyCode = nextDefaultCurrency();
      function splitOrEach(value, n, index) {
        if (value === null || value === undefined) return '';
        if (n <= 1 || nextBasis !== 'total') return value;
        return window.MPNextForm.splitAmount(value, n)[index];
      }
      function nextWriteCopyTxn(copyId, index) {
        var needsTxn = date || nextPrecision || amounts.price !== null || amounts.shipping !== null || amounts.tax !== null || seller || payment || nextMarket;
        progress.savedTxn = progress.savedTxn || {};
        if (!needsTxn) { progress.savedTxn[index] = true; progress.savedCopies = index + 1; return Promise.resolve(); }
        if (!progress.txnFor) progress.txnFor = {};
        if (!progress.txnFor[index]) {
          progress.txnFor[index] = M.nextId('T-', state.data.txns.map(function (t) { return t.id; }).concat(Object.keys(progress.txnFor).map(function (k) { return progress.txnFor[k]; })), 4);
        }
        var txnId = progress.txnFor[index];
        return api.addTxn({
          id: txnId, date: date || '', penId: copyId, type: 'Buy',
          counterparty: seller,
          amount: splitOrEach(amounts.price, qty, index),
          shipping: splitOrEach(amounts.shipping, qty, index),
          fees: splitOrEach(amounts.tax, qty, index),
          tradeValue: '', payment: payment, tradeId: '',
          notes: noteText,
          market: nextMarket || '',
          datePrecision: nextPrecision || '',
          currency: currencyCode
        }).then(function () { progress.savedTxn[index] = true; progress.savedCopies = index + 1; progress.txnSaved = true; });
      }
      job.then(function () {
        if (progress.photoId) pen.photoIds = [progress.photoId];
        if (!progress.savedCopies) progress.savedCopies = 0;
        var chain = Promise.resolve();
        for (var qi = 0; qi < qty; qi++) {
          (function (index) {
            chain = chain.then(function () {
              if (progress.savedPen && progress.savedPen[index]) {
                if (progress.savedTxn && progress.savedTxn[index]) return;
                return nextWriteCopyTxn(progress.savedPen[index], index);
              }
              var copy = Object.assign({}, pen);
              var copyId = index === 0 ? newId : M.nextId('P-', state.data.pens.map(function (p) { return p.id; }).concat(progress.copyIds || []), 3);
              copy.id = copyId;
              progress.copyIds = (progress.copyIds || []).concat([copyId]);
              if (index > 0 && copy.extraDetails && window.MPNextForm) {
                // A serial number belongs to one physical pen, so extra copies start without it.
                var det = window.MPNextForm.parseDetails(copy.extraDetails);
                Object.keys(det).forEach(function (k) { if (/^serial/i.test(k)) delete det[k]; });
                copy.extraDetails = window.MPNextForm.serializeDetails(det);
              }
              if (index > 0) copy.photoIds = [];
              return api.addPen(copy).then(function () {
                progress.savedPen = progress.savedPen || {};
                progress.savedPen[index] = copyId;
                progress.penSaved = true;
                return nextWriteCopyTxn(copyId, index);
              });
            });
          })(qi);
        }
        return chain;
      }).then(function () {
        progress.done = true;
        qaRecentMakers = [makerV].concat(qaRecentMakers.filter(function (m) { return mk(m) !== mk(makerV); })).slice(0, 8);
        addPick = null;
        return api.loadAll().then(function (data) {
          state.data = data;
          state.model = nextBuild(data);
        }, function () {
          // The write succeeded. Keep local state usable even if the refresh failed.
          state.data.pens.push(pen);
          throw new Error('Saved, but the collection could not refresh. Reload the page to see it.');
        });
      }).then(function () {
        qaSaving = false;
        toast(next ? 'Added ' + penTitle(pen) : 'Saved');
        if (next) {
          state.addTab = 'pen';
          if (state.view === 'add') {
            window.scrollTo(0, 0);
            renderAdd();
          } else render();
        } else {
          location.hash = '#pen/' + encodeURIComponent(newId);
          state.penId = newId;
          state.view = 'pen';
          render();
        }
      }).catch(function (err) {
        qaSaving = false;
        form.removeAttribute('aria-busy');
        setBusy(activeBtn, false);
        save.disabled = false;
        nextBtn.disabled = false;
        var msg = err && err.message ? err.message : 'Could not save the pen.';
        if (progress && progress.done) {
          save.disabled = true;
          nextBtn.disabled = true;
        } else if (progress && progress.penSaved) {
          msg = 'The pen was saved, but its purchase details were not. Try again to finish saving. ' + msg;
        }
        showError(msg);
      });
    });
    if (el('line')) {
      var lineResult = el('line-result');
      var applyLine = function (r, item) {
        if (qaSaving) return;
        detach();
        maker.value = item ? item.maker : (r.maker || '');
        model.value = r.model || '';
        ['price', 'material', 'variant'].forEach(function (k) { touched[k] = false; });
        if (item) pickModel({ item: item });
        el('price').value = r.price == null ? '' : String(r.price);
        touched.price = r.price != null;
        if (r.material) {
          el('material').value = r.material;
          touched.material = true;
          el('more').open = true;
        }
        setDate(r.date ? (r.approx ? UX_MONTHS[Number(r.date.slice(5, 7)) - 1] + ' ' + r.date.slice(0, 4) : r.date) : '');
        Object.keys(controls).forEach(function (k) { controls[k].close(); });
        updatePriceHint();
        var messages = [];
        if (maker.value) messages.push('Maker: ' + maker.value);
        if (model.value) messages.push('Model: ' + model.value);
        messages.push(r.price == null ? 'Price: left blank' : 'Price: ' + money(r.price));
        messages.push(r.date ? 'Date: ' + (r.approx ? el('date').value : uxFullDate(r.date)) : 'Date: left blank');
        var warnings = (r.warnings || []).slice();
        lineResult.innerHTML = '<p class="mc-qa-hint">Filled in. Review the fields below before saving.</p><ul>' +
          messages.map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('') + '</ul>' +
          warnings.map(function (w) { return '<p class="mc-qa-error">' + esc(w) + '</p>'; }).join('') +
          (!item && r.candidates && r.candidates.length ?
            '<p class="mc-qa-hint">Several catalog entries could match. Choose one or edit the fields:</p>' + r.candidates.map(function (c, i) {
              return '<button type="button" class="mc-btn ux-line-choice" data-line-choice="' + i + '">' + esc(c.maker + ' · ' + c.name) + '</button>';
            }).join('') : '');
        $all('[data-line-choice]', lineResult).forEach(function (b) {
          b.addEventListener('click', function () { applyLine(r, r.candidates[Number(b.getAttribute('data-line-choice'))]); });
        });
      };
      var fillLine = function (button) {
        var raw = el('line').value.trim();
        if (!raw) { el('line').focus(); return; }
        var run = function () {
          if (!form.isConnected) return;
          var x = idx();
          var makers = [];
          pens().forEach(function (p) { if (p.maker) makers.push({ name: p.maker, aliases: [] }); });
          if (x) x.makers.forEach(function (m) { makers.push({ name: m.name, aliases: m.names || [] }); });
          // Very short aliases can match unrelated words.
          makers = makers.map(function (m) { return { name: m.name, aliases: m.aliases.filter(function (a) { return String(a).length > 2; }) }; });
          var catalog = {
            makers: makers,
            search: function (q, makerName) { return x ? x.searchModels(q, makerName || '', 8) : []; }
          };
          var r = window.MPUXParse.line(raw, catalog, todayStr());
          applyLine(r, r.match);
        };
        loadQuickAdd().then(run, run);
      };
      el('line-fill').addEventListener('click', fillLine);
      el('line').addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); fillLine(); }
      });
    }

    var lastSubmit = '';
    el('save').addEventListener('click', function () { lastSubmit = 'pf-save'; });
    el('next').addEventListener('click', function () { lastSubmit = 'pf-next'; });

    initialFocus = true;
    if (desktop()) maker.focus({ preventScroll: true });
    initialFocus = false;

    loadQuickAdd().then(function () {
      if (!form.isConnected) return;
      ['maker', 'model', 'variant', 'material', 'seller'].forEach(function (id) { controls[id].refresh(); });
    }).catch(function () {
      // The form remains usable as free text when public suggestions can't load.
      if (form.isConnected) {
        ['maker', 'model'].forEach(function (id) { el(id).setAttribute('title', 'Suggestions are unavailable. You can still type your pen.'); });
      }
    });
  }

  /* ---- transaction form ---- */

  function txnFormHtml() {
    var t = todayStr();
    var pens = state.model ? state.model.pens : [];
    var preset = state.presetPenId || '';
    var penOpts = pens.map(function (p) {
      return '<option value="' + esc(p.id) + '"' + (preset === p.id ? ' selected' : '') + '>' + esc(penTitle(p) + (p.variant ? ' · ' + p.variant : '')) + '</option>';
    }).join('');

    var html = '<form class="mc-form" id="mc-txn-form">' +
      '<div class="mc-field"><label for="tf-type">Type</label><select id="tf-type">' +
        TYPES.map(function (ty) { return '<option value="' + esc(ty) + '">' + esc(ty) + '</option>'; }).join('') +
      '</select></div>';

    // Standard mode fields
    html += '<div id="tf-standard">' +
      '<div class="mc-field"><label for="tf-pen">Pen</label><select id="tf-pen"><option value="">— choose pen —</option>' + penOpts + '</select></div>' +
      '<div class="mc-field"><label for="tf-date">Date</label><input id="tf-date" type="date" value="' + t + '"></div>' +
      '<div class="mc-grid-2">' +
        '<div class="mc-field"><label for="tf-amount">Amount</label><input id="tf-amount" type="number" inputmode="decimal" step="0.01" placeholder="0.00"></div>' +
        '<div class="mc-field"><label for="tf-shipping">Shipping</label><input id="tf-shipping" type="number" inputmode="decimal" step="0.01" placeholder="0.00"></div>' +
      '</div>' +
      '<div class="mc-grid-2">' +
        '<div class="mc-field"><label for="tf-fees">Fees / tax</label><input id="tf-fees" type="number" inputmode="decimal" step="0.01" placeholder="0.00"></div>' +
        '<div class="mc-field"><label for="tf-tradeval">Trade value</label><input id="tf-tradeval" type="number" inputmode="decimal" step="0.01" placeholder="0.00"></div>' +
      '</div>' +
      '<div class="mc-grid-2">' +
        '<div class="mc-field"><label for="tf-counterparty">Counterparty / seller</label><input id="tf-counterparty"></div>' +
        '<div class="mc-field"><label for="tf-payment">Payment method</label><select id="tf-payment"><option value=""></option>' +
          PAYMENTS.map(function (x) { return '<option value="' + esc(x) + '">' + esc(x) + '</option>'; }).join('') +
        '</select></div>' +
      '</div>' +
      '<div class="mc-field"><label for="tf-notes">Notes</label><textarea id="tf-notes"></textarea></div>' +
    '</div>';

    // Trade Out mode fields
    html += '<div id="tf-trade" hidden>' +
      '<div class="mc-field"><label for="tf-out-pen">Outgoing pen</label><select id="tf-out-pen"><option value="">— choose pen —</option>' + penOpts + '</select></div>' +
      '<div class="mc-field"><label for="tf-in-maker">Incoming maker</label><input id="tf-in-maker" list="dl-makers" autocomplete="off"></div>' +
      '<div class="mc-field"><label for="tf-in-model">Incoming model</label><input id="tf-in-model" list="dl-models" autocomplete="off"></div>' +
      '<div class="mc-field"><label for="tf-in-variant">Incoming variant / finish</label><input id="tf-in-variant"></div>' +
      '<div class="mc-field"><label for="tf-tradeval2">Agreed trade value (optional)</label><input id="tf-tradeval2" type="number" inputmode="decimal" step="0.01" placeholder="0.00"></div>' +
      '<div class="mc-grid-2">' +
        '<div class="mc-field"><label for="tf-cash-dir">Cash</label><select id="tf-cash-dir">' +
          '<option value="paid">I paid</option><option value="received">I received</option>' +
        '</select></div>' +
        '<div class="mc-field"><label for="tf-cash-amt">Cash difference</label><input id="tf-cash-amt" type="number" inputmode="decimal" step="0.01" placeholder="0.00"></div>' +
      '</div>' +
      '<div class="mc-field"><label for="tf-trade-date">Date</label><input id="tf-trade-date" type="date" value="' + t + '"></div>' +
      '<div class="mc-field"><label for="tf-trade-notes">Notes</label><textarea id="tf-trade-notes"></textarea></div>' +
    '</div>';

    html += '<button type="submit" class="mc-btn mc-btn-primary mc-btn-block">Save transaction</button>';
    html += datalistsHtml() + '</form>';
    return html;
  }

  function bindTxnForm() {
    var form = $('#mc-txn-form');
    var typeSel = $('#tf-type');
    var std = $('#tf-standard');
    var trade = $('#tf-trade');

    // Group secondary transaction fields behind a disclosure.
    function wrapField(id) {
      var input = $('#' + id, form);
      return input ? input.closest('.mc-field') : null;
    }
    var more = document.createElement('details');
    more.className = 'mc-qa-more';
    more.innerHTML = '<summary>More details</summary><div class="mc-qa-more-body"><div class="mc-qa-pair" id="tf-costs"></div></div>';
    var costs = more.querySelector('#tf-costs');
    var moreBody = more.querySelector('.mc-qa-more-body');
    ['tf-shipping', 'tf-fees', 'tf-counterparty', 'tf-payment', 'tf-notes'].forEach(function (id) {
      var field = wrapField(id);
      if (id === 'tf-shipping' || id === 'tf-fees') costs.appendChild(field);
      else moreBody.appendChild(field);
    });
    std.appendChild(more);
    $all('.mc-grid-2', std).forEach(function (grid) {
      if (!grid.children.length) grid.remove();
      else grid.classList.add('mc-qa-single');
    });
    var tradeMore = document.createElement('details');
    tradeMore.className = 'mc-qa-more';
    tradeMore.innerHTML = '<summary>More details</summary><div class="mc-qa-more-body"></div>';
    ['tf-in-variant', 'tf-trade-notes'].forEach(function (id) {
      tradeMore.querySelector('.mc-qa-more-body').appendChild(wrapField(id));
    });
    trade.appendChild(tradeMore);

    function syncMode() {
      var type = typeSel.value;
      var isTrade = type === 'Trade Out';
      std.hidden = isTrade;
      trade.hidden = !isTrade;
      var gift = type === 'Gift Received' || type === 'Gift Given';
      wrapField('tf-tradeval').hidden = type !== 'Trade In';
      wrapField('tf-payment').hidden = gift;
      wrapField('tf-shipping').hidden = type === 'Refund';
      wrapField('tf-fees').hidden = type === 'Refund' || type === 'Gift Given';
      var labels = {
        'Buy': 'Seller', 'Sell': 'Buyer', 'Trade In': 'Received from',
        'Refund': 'Refund from', 'Return': 'Returned to', 'Upgrade/Part': 'Seller',
        'Gift Received': 'Gift from', 'Gift Given': 'Gift to'
      };
      var counter = form.querySelector('label[for="tf-counterparty"]');
      if (counter) counter.textContent = labels[type] || 'Counterparty / seller';
      var amount = form.querySelector('label[for="tf-amount"]');
      if (amount) amount.textContent = gift ? 'Value (optional)' : 'Amount';
    }
    typeSel.addEventListener('change', syncMode);
    syncMode();

    // Incoming model datalist follows incoming maker.
    var inMaker = $('#tf-in-maker'), inModel = $('#tf-in-model'), dlModels = $('#dl-models');
    function refreshModels() {
      var list = modelsForMaker(inMaker.value);
      dlModels.innerHTML = list.map(function (m) { return '<option value="' + esc(m) + '">'; }).join('');
    }
    if (inMaker) { inMaker.addEventListener('input', refreshModels); inMaker.addEventListener('change', refreshModels); }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = form.querySelector('button[type="submit"]');
      var type = typeSel.value;
      var api = dataApi();

      if (type === 'Trade Out') {
        var outId = $('#tf-out-pen').value;
        var inMakerV = $('#tf-in-maker').value.trim();
        var inModelV = $('#tf-in-model').value.trim();
        if (!outId) { toast('Choose the outgoing pen.', true); return; }
        if (!inMakerV || !inModelV) { toast('Incoming maker and model are required.', true); return; }
        var outPen = findPen(outId);
        var agreed = parseNum($('#tf-tradeval2').value);
        var cashDir = $('#tf-cash-dir').value;
        var cashAmt = parseNum($('#tf-cash-amt').value) || 0;
        var d = $('#tf-trade-date').value || todayStr();
        var notes = $('#tf-trade-notes').value.trim();
        var estimated = false;
        var tradeValue = agreed;
        if (tradeValue === null) {
          tradeValue = outPen ? outPen.landedCost : 0;
          estimated = true;
          notes = (notes ? notes + ' ' : '') + 'Trade value estimated from landed cost';
        }

        var newPenId = M.nextId('P-', state.data.pens.map(function (p) { return p.id; }), 3);
        var tradeId = M.nextId('TR-', state.data.txns.map(function (t) { return t.tradeId; }).filter(Boolean), 3);
        var match = matchCatalog(inMakerV, inModelV);
        var inPen = {
          id: newPenId, maker: inMakerV, model: inModelV,
          variant: $('#tf-in-variant').value.trim(), material: '',
          mechanism: '', catalogId: match ? match.catalogId : '',
          officialPhoto: match ? match.officialPhoto : '',
          photoIds: [], photoLink: '', estValue: null, valueDate: '', condition: '', storage: '', notes: ''
        };
        var outTxnId = M.nextId('T-', state.data.txns.map(function (t) { return t.id; }), 4);
        var inTxnId = M.nextId('T-', state.data.txns.map(function (t) { return t.id; }).concat([outTxnId]), 4);

        saveAction(btn, function () {
          return api.addPen(inPen).then(function () {
            // Trade Out: amount = cash received (if I received), tradeValue = agreed
            return api.addTxn({
              id: outTxnId,
              date: d,
              penId: outId,
              type: 'Trade Out',
              counterparty: '',
              amount: cashDir === 'received' ? cashAmt : 0,
              shipping: '',
              fees: '',
              tradeValue: tradeValue,
              payment: '',
              tradeId: tradeId,
              notes: notes
            });
          }).then(function () {
            // Trade In: amount = cash paid (if I paid), tradeValue = agreed
            return api.addTxn({
              id: inTxnId,
              date: d,
              penId: newPenId,
              type: 'Trade In',
              counterparty: '',
              amount: cashDir === 'paid' ? cashAmt : 0,
              shipping: '',
              fees: '',
              tradeValue: tradeValue,
              payment: '',
              tradeId: tradeId,
              notes: notes
            });
          }).then(function () {
            state.addTab = 'txn';
            location.hash = '#pen/' + encodeURIComponent(newPenId);
            return reloadData();
          });
        }).catch(function () {});
        return;
      }

      // Standard mode
      var penId = $('#tf-pen').value;
      if (!penId) { toast('Choose a pen.', true); return; }
      var txnId = M.nextId('T-', state.data.txns.map(function (t) { return t.id; }), 4);
      var txn = {
        id: txnId,
        date: $('#tf-date').value || todayStr(),
        penId: penId,
        type: type,
        counterparty: $('#tf-counterparty').value.trim(),
        amount: parseNum($('#tf-amount').value) === null ? '' : parseNum($('#tf-amount').value),
        shipping: wrapField('tf-shipping').hidden || parseNum($('#tf-shipping').value) === null ? '' : parseNum($('#tf-shipping').value),
        fees: wrapField('tf-fees').hidden || parseNum($('#tf-fees').value) === null ? '' : parseNum($('#tf-fees').value),
        tradeValue: wrapField('tf-tradeval').hidden || parseNum($('#tf-tradeval').value) === null ? '' : parseNum($('#tf-tradeval').value),
        payment: wrapField('tf-payment').hidden ? '' : $('#tf-payment').value,
        tradeId: '',
        notes: $('#tf-notes').value.trim()
      };
      saveAction(btn, function () {
        return api.addTxn(txn).then(function () {
          state.addTab = 'txn';
          return reloadData();
        });
      }).catch(function () {});
    });

    // A nudge: hide trade value except for trade types? Keep visible; harmless.
  }

  /* ---- edit transaction modal ---- */

  function openTxnModal(txnId) {
    var t = null;
    for (var i = 0; i < state.data.txns.length; i++) {
      var x = state.data.txns[i];
      if (x.id === txnId) { t = x; break; }
    }
    if (!t) return;
    var pens = state.model.pens;
    var penOpts = pens.map(function (p) {
      return '<option value="' + esc(p.id) + '"' + (p.id === t.penId ? ' selected' : '') + '>' + esc(penTitle(p) + (p.variant ? ' · ' + p.variant : '')) + '</option>';
    }).join('');
    var fields =
      '<div class="mc-field"><label for="et-pen">Pen</label><select id="et-pen">' + penOpts + '</select></div>' +
      '<div class="mc-field"><label for="et-type">Type</label><select id="et-type">' +
        TYPES.map(function (ty) { return '<option value="' + esc(ty) + '"' + (ty === t.type ? ' selected' : '') + '>' + esc(ty) + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="mc-field"><label for="et-date">Date</label><input id="et-date" type="date" value="' + esc(t.date || '') + '"></div>' +
      '<div class="mc-grid-2">' +
        '<div class="mc-field"><label for="et-amount">Amount</label><input id="et-amount" type="number" inputmode="decimal" step="0.01" value="' + (t.amount === null || t.amount === undefined ? '' : esc(t.amount)) + '"></div>' +
        '<div class="mc-field"><label for="et-shipping">Shipping</label><input id="et-shipping" type="number" inputmode="decimal" step="0.01" value="' + (t.shipping === null || t.shipping === undefined ? '' : esc(t.shipping)) + '"></div>' +
      '</div>' +
      '<div class="mc-grid-2">' +
        '<div class="mc-field"><label for="et-fees">Fees / tax</label><input id="et-fees" type="number" inputmode="decimal" step="0.01" value="' + (t.fees === null || t.fees === undefined ? '' : esc(t.fees)) + '"></div>' +
        '<div class="mc-field"><label for="et-tradeval">Trade value</label><input id="et-tradeval" type="number" inputmode="decimal" step="0.01" value="' + (t.tradeValue === null || t.tradeValue === undefined ? '' : esc(t.tradeValue)) + '"></div>' +
      '</div>' +
      '<div class="mc-field"><label for="et-counterparty">Counterparty / seller</label><input id="et-counterparty" value="' + esc(t.counterparty || '') + '"></div>' +
      '<div class="mc-field"><label for="et-payment">Payment method</label><select id="et-payment"><option value=""></option>' +
        PAYMENTS.map(function (x) { return '<option value="' + esc(x) + '"' + (x === t.payment ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="mc-field"><label for="et-notes">Notes</label><textarea id="et-notes">' + esc(t.notes || '') + '</textarea></div>' +
      '<button type="button" class="mc-btn mc-btn-danger mc-btn-block" id="et-delete">Delete transaction</button>';

    promptModal('Edit transaction', fields, 'Save', function (form) {
      var updates = {
        penId: form.querySelector('#et-pen').value,
        type: form.querySelector('#et-type').value,
        date: form.querySelector('#et-date').value,
        amount: parseNum(form.querySelector('#et-amount').value) === null ? '' : parseNum(form.querySelector('#et-amount').value),
        shipping: parseNum(form.querySelector('#et-shipping').value) === null ? '' : parseNum(form.querySelector('#et-shipping').value),
        fees: parseNum(form.querySelector('#et-fees').value) === null ? '' : parseNum(form.querySelector('#et-fees').value),
        tradeValue: parseNum(form.querySelector('#et-tradeval').value) === null ? '' : parseNum(form.querySelector('#et-tradeval').value),
        counterparty: form.querySelector('#et-counterparty').value.trim(),
        payment: form.querySelector('#et-payment').value,
        notes: form.querySelector('#et-notes').value.trim()
      };
      return saveAction(form.querySelector('button[type="submit"]'), function () {
        return dataApi().updateTxn(t.id, updates).then(function () { return reloadData(); });
      }).then(function () { return true; }).catch(function () { return false; });
    });

    var del = modalEl.querySelector('#et-delete');
    if (del) del.addEventListener('click', function () {
      closeModal(null);
      confirmModal('Delete transaction?', 'This removes ' + t.id + ' (' + t.type + ').', 'Delete', function () {
        if (!isOnline()) { toast("You're offline. Changes can't be saved right now.", true); return; }
        dataApi().deleteTxn(t.id).then(function () { toast('Saved'); return reloadData(); })
          .catch(function (err) { toast(err && err.message ? err.message : 'Delete failed.', true); });
      }, true);
    });
  }

  /* ================================================================== usage view */

  function renderUsage() {
    if (window.MPUXCarry) { window.MPUXCarry.usage(ux); return; }
    var m = state.model;
    var owned = m.pens.filter(function (p) { return p.status === 'Owned'; });
    var t = m.today;

    var html = '<div class="mc-section">' +
      '<div class="mc-section-head"><h2>Today</h2></div>' +
      '<p class="mc-muted" style="margin:0 0 8px;">Tap a pen to log today\'s use. Tap again to undo.</p>';

    if (!owned.length) {
      html += '<div class="mc-empty">No owned pens to log.</div>';
    } else {
      html += '<div class="mc-usage-list">';
      owned.sort(function (a, b) { return (a.maker + ' ' + a.model).toLowerCase().localeCompare((b.maker + ' ' + b.model).toLowerCase()); });
      owned.forEach(function (p) {
        var used = isUsedToday(p.id);
        html += '<div class="mc-usage-row' + (used ? ' is-logged' : '') + '">' +
          '<span class="mc-usage-name">' + esc(penTitle(p)) +
            '<small>' + esc(p.id) + (p.rotation === 'Rotate' ? ' · Rotate' : '') + '</small>' +
          '</span>' +
          '<div class="mc-usage-actions">' +
            '<button type="button" class="mc-toggle" data-toggle-use="' + esc(p.id) + '" aria-pressed="' + used + '">' +
              (used ? 'Logged ✓' : 'Used today') +
            '</button>' +
            (used ? '<button type="button" class="mc-note-btn" data-add-note="' + esc(p.id) + '">Add note</button>' : '') +
          '</div>' +
        '</div>';
      });
      html += '</div>';
    }
    html += '</div>';

    // period pills
    html += '<div class="mc-section">' +
      '<div class="mc-section-head"><h2>Most used</h2>' +
        '<div class="mc-pills" role="group" aria-label="Period">' +
          [['30', '30 days'], ['90', '90 days'], ['all', 'All time']].map(function (o) {
            return '<button type="button" class="mc-pill" data-period="' + o[0] + '" aria-pressed="' + (state.filters.usagePeriod === o[0]) + '">' + o[1] + '</button>';
          }).join('') +
        '</div>' +
      '</div>';

    var stats = m.usageStats(state.filters.usagePeriod === 'all' ? 'all' : state.filters.usagePeriod + 'd');
    if (!stats.mostUsed.length) {
      html += '<div class="mc-empty">No uses logged in this period.</div>';
    } else {
      html += '<div class="mc-list">' + stats.mostUsed.slice(0, 8).map(function (r) {
        return '<button type="button" class="mc-list-row is-button" data-pen-link="' + esc(r.id) + '">' +
          '<div class="mc-list-main"><span class="mc-list-title">' + esc(penTitle(r)) + '</span>' +
          '<span class="mc-list-sub">' + esc(r.id) + (r.lastUsed ? ' · last ' + esc(r.lastUsed) : '') + '</span></div>' +
          '<div class="mc-list-amt">' + r.uses + '</div>' +
        '</button>';
      }).join('') + '</div>';
    }
    html += '</div>';

    // least used
    html += '<div class="mc-section">' +
      '<div class="mc-section-head"><h2>Least used</h2></div>';
    if (!stats.leastUsed.length) {
      html += '<div class="mc-empty">No owned pens.</div>';
    } else {
      html += '<div class="mc-list">' + stats.leastUsed.slice(0, 8).map(function (r) {
        return '<button type="button" class="mc-list-row is-button" data-pen-link="' + esc(r.id) + '">' +
          '<div class="mc-list-main"><span class="mc-list-title">' + esc(penTitle(r)) + '</span>' +
          '<span class="mc-list-sub">' + esc(r.id) + '</span></div>' +
          '<div class="mc-list-amt">' + r.uses + '</div>' +
        '</button>';
      }).join('') + '</div>';
    }
    html += '</div>';

    // rotation
    html += '<div class="mc-section">' +
      '<div class="mc-section-head"><h2>Rotation</h2></div>';
    if (!m.rotation.length) {
      html += '<div class="mc-empty">No owned pens.</div>';
    } else {
      html += '<div class="mc-list">' + m.rotation.map(function (p) {
        var sub = p.lastUsed
          ? (p.daysSinceUsed === 0 ? 'Used today' : p.daysSinceUsed + ' day' + (p.daysSinceUsed === 1 ? '' : 's') + ' ago')
          : 'Never logged';
        var highlight = p.rotation === 'Rotate' ? ' <span class="mc-badge mc-badge-rotate">Rotate</span>' : '';
        return '<button type="button" class="mc-list-row is-button" data-pen-link="' + esc(p.id) + '">' +
          '<div class="mc-list-main"><span class="mc-list-title">' + esc(penTitle(p)) + highlight + '</span>' +
          '<span class="mc-list-sub">' + esc(sub) + '</span></div>' +
          '<div class="mc-list-amt">' + esc(p.id) + '</div>' +
        '</button>';
      }).join('') + '</div>';
    }
    html += '</div>';

    // recent history
    var recent = state.data ? state.data.usage.slice().sort(function (a, b) {
      return (b.date || '').localeCompare(a.date || '') || (b.id || '').localeCompare(a.id || '');
    }).slice(0, 40) : [];
    html += '<div class="mc-section">' +
      '<div class="mc-section-head"><h2>Recent usage</h2></div>' +
      (recent.length ? '<div class="mc-list">' + recent.map(usageRowHtml).join('') + '</div>' : '<div class="mc-empty">No usage yet.</div>') +
    '</div>';

    appEl.innerHTML = html;

    $all('[data-toggle-use]', appEl).forEach(function (b) {
      b.addEventListener('click', function () {
        var p = findPen(b.getAttribute('data-toggle-use'));
        if (p) toggleUsedToday(p, b);
      });
    });
    $all('[data-add-note]', appEl).forEach(function (b) {
      b.addEventListener('click', function () {
        var pid = b.getAttribute('data-add-note');
        var u = findTodayUsage(pid);
        if (!u) return;
        promptModal('Add note',
          '<div class="mc-field"><label for="un-refill">Refill</label><input id="un-refill" value="' + esc(u.refill || '') + '"></div>' +
          '<div class="mc-field"><label for="un-note">Note</label><textarea id="un-note">' + esc(u.note || '') + '</textarea></div>',
          'Save', function (form) {
            var refill = form.querySelector('#un-refill').value.trim();
            var note = form.querySelector('#un-note').value.trim();
            // Update: store has no updateUsage, so delete + re-add preserving id/date.
            var api = dataApi();
            return saveAction(form.querySelector('button[type="submit"]'), function () {
              return api.deleteUsage(u.id).then(function () {
                return api.addUsage({ id: u.id, date: u.date, penId: u.penId, refill: refill, note: note });
              }).then(function () { return reloadData(); });
            }).then(function () { return true; }).catch(function () { return false; });
          });
      });
    });
    $all('[data-period]', appEl).forEach(function (b) {
      b.addEventListener('click', function () { state.filters.usagePeriod = b.getAttribute('data-period'); renderUsage(); });
    });
    bindPenLinks();
    bindUsageDelete();
  }

  function bindPenLinks() {
    $all('[data-pen-link]', appEl).forEach(function (el) {
      el.addEventListener('click', function () {
        location.hash = '#pen/' + encodeURIComponent(el.getAttribute('data-pen-link'));
      });
    });
  }

  /* ================================================================== log view */

  function renderLog() {
    var m = state.model;
    var f = state.filters;
    var types = uniqueSorted(m.txns.map(function (t) { return t.type; }).filter(Boolean));
    var pens = m.pens;

    var chart = f.logChart;
    var list = m.txns.slice().filter(function (t) {
      if (f.logType && t.type !== f.logType) return false;
      if (f.logPen && t.penId !== f.logPen) return false;
      if (chart) {
        if (['Buy', 'Upgrade/Part', 'Trade In', 'Refund', 'Return'].indexOf(t.type) < 0) return false;
        if (chart.maker !== undefined) {
          var cp = pens.filter(function (x) { return x.id === t.penId; })[0];
          var maker = cp && cp.maker ? cp.maker.trim() : 'Unknown';
          if ((maker || 'Unknown') !== chart.maker) return false;
        }
        if (chart.period && String(t.date || '').slice(0, 7) !== chart.period) return false;
        if (chart.year && String(t.date || '').slice(0, 4) !== String(chart.year)) return false;
        if (chart.undated && t.date) return false;
      }
      return true;
    }).sort(function (a, b) {
      return (b.date || '').localeCompare(a.date || '') || (b.id || '').localeCompare(a.id || '');
    });

    var out = 0, inn = 0;
    list.forEach(function (t) {
      if (t.cashFlow > 0) inn += t.cashFlow;
      else if (t.cashFlow < 0) out += -t.cashFlow;
    });

    var html = '<div class="mc-totals">' +
      statTile('Cash out', money(out), '') +
      statTile('Cash in', money(inn), '') +
    '</div>';

    html += '<div class="mc-txn-filters">' +
      '<select id="lf-type" aria-label="Filter by type"><option value="">All types</option>' +
        types.map(function (ty) { return '<option value="' + esc(ty) + '"' + (f.logType === ty ? ' selected' : '') + '>' + esc(ty) + '</option>'; }).join('') +
      '</select>' +
      '<select id="lf-pen" aria-label="Filter by pen"><option value="">All pens</option>' +
        pens.map(function (p) { return '<option value="' + esc(p.id) + '"' + (f.logPen === p.id ? ' selected' : '') + '>' + esc(penTitle(p)) + '</option>'; }).join('') +
      '</select>' +
    '</div>';

    html += '<div class="mc-row-actions" style="margin-bottom:12px;">' +
      '<button type="button" class="mc-btn mc-btn-primary" id="lg-add">Add transaction</button>' +
    '</div>';

    if (!list.length) {
      html += '<div class="mc-empty">No transactions match these filters.</div>';
    } else {
      html += '<div class="mc-list">';
      list.forEach(function (t) {
        var p = t.penId ? findPen(t.penId) : null;
        var penLabel = p ? penTitle(p) : (t.penId ? 'Removed pen' : '');
        var amt = t.cashFlow;
        var amtCls = amt > 0 ? 'mc-pos' : amt < 0 ? 'mc-neg' : '';
        html += '<button type="button" class="mc-list-row is-button" data-txn-id="' + esc(t.id) + '">' +
          '<div class="mc-list-main">' +
            '<span class="mc-list-title">' + esc(t.type) + (penLabel ? ' · ' + esc(penLabel) : '') + '</span>' +
            '<span class="mc-list-sub">' + esc(t.date ? uxFullDate(t.date) : 'Date unknown') + (t.counterparty ? ' · ' + esc(t.counterparty) : '') + '</span>' +
          '</div>' +
          '<div class="mc-list-amt ' + amtCls + '">' + esc(amt === 0 ? '' : (amt > 0 ? '+' : '') + money(amt)) + '</div>' +
        '</button>';
      });
      html += '</div>';
    }

    if (chart) {
      var chartLabel = chart.maker !== undefined ? chart.maker :
        chart.period ? uxFullDate(chart.period + '-01').replace(/^(\w+) 1, /, '$1 ') :
        chart.year ? String(chart.year) : 'Without a date';
      html = '<div class="ux-log-filter"><span>Spending: <strong>' + esc(chartLabel) + '</strong></span>' +
        '<button type="button" class="ux-chip" id="ux-clear-log">Clear filter</button></div>' + html;
    }
    appEl.innerHTML = html;
    bindClick('#ux-clear-log', function () { state.filters.logChart = null; renderLog(); });

    $('#lf-type').addEventListener('change', function () { state.filters.logType = this.value; renderLog(); });
    $('#lf-pen').addEventListener('change', function () { state.filters.logPen = this.value; renderLog(); });
    bindTxnRowClicks();
    $('#lg-add').addEventListener('click', function () {
      state.addTab = 'txn';
      location.hash = '#add';
    });
  }

  /* ================================================================== wishlist */

  function renderWishlist() {
    if (qaCleanup) { qaCleanup(); qaCleanup = null; }
    if (state.wishAdd) {
      appEl.innerHTML = '<div class="mc-qa-head"><h1>Add to wishlist</h1>' +
        '<button type="button" class="mc-qa-link" id="ux-wish-cancel">Cancel</button></div>' + penFormHtml();
      bindClick('#ux-wish-cancel', function () {
        if (qaSaving) return;
        state.wishAdd = false;
        renderWishlist();
      });
      bindPenForm();
      return;
    }

    var items = (state.data.wishlist || []).slice().sort(function (a, b) {
      var pa = PRIORITIES.indexOf(a.priority), pb = PRIORITIES.indexOf(b.priority);
      if (pa < 0) pa = 99; if (pb < 0) pb = 99;
      return pa - pb;
    });

    var html = '<div class="mc-section">' +
      '<div class="mc-section-head ux-wish-titlebar"><h1>Wishlist</h1>' +
      '<button type="button" class="mc-btn mc-btn-primary" id="ux-wish-add">Add to wishlist</button></div>';

    if (!items.length) {
      html += '<div class="mc-empty">No wishlist items yet. Add a pen you would like to own.</div>';
    } else {
      items.forEach(function (w) {
        var bought = !!w.bought;
        html += '<div class="mc-wish' + (bought ? ' is-bought' : '') + '">' +
          '<div class="mc-wish-head">' +
            '<span class="mc-wish-title">' + esc(w.maker || '—') + ' ' + esc(w.model || '') + (w.variant ? ' · ' + esc(w.variant) : '') + '</span>' +
            (w.priority ? '<span class="mc-badge">' + esc(w.priority) + '</span>' : '') +
          '</div>' +
          '<div class="mc-wish-sub">' +
            (w.targetPrice !== null && w.targetPrice !== undefined && w.targetPrice !== '' ? 'Target ' + esc(money(w.targetPrice)) : 'No target price') +
            (bought ? ' · Bought' : '') +
          '</div>' +
          (w.notes ? '<div class="mc-wish-sub">' + esc(w.notes) + '</div>' : '') +
          (safeLink(w.link) ? '<div><a href="' + esc(safeLink(w.link)) + '" target="_blank" rel="noopener noreferrer">View listing</a></div>' : '') +
          (window.MPCatalogUI ? '<div class="mc-wish-cat" data-wish-cat="' + esc(w.id) + '">' + window.MPCatalogUI.wishHtml(w) + '</div>' : '') +
          '<div class="mc-wish-actions">' +
            (bought ? '' : '<button type="button" class="mc-btn mc-btn-sm" data-wish-bought="' + esc(w.id) + '">Bought</button>') +
            '<button type="button" class="mc-btn mc-btn-sm" data-wish-more="' + esc(w.id) + '" aria-label="More actions for ' + esc(penTitle(w)) + '">More</button>' +
          '</div>' +
        '</div>';
      });
    }
    html += '</div><button type="button" class="mc-btn" data-goto="pens">Back to pens</button>';
    appEl.innerHTML = html;
    bindGoto();

    $all('.mc-wish-cat [data-cat-link]', appEl).forEach(function (b) { b.hidden = true; });
    bindClick('#ux-wish-add', function () { state.wishAdd = true; renderWishlist(); });
    if (window.MPCatalogUI) ensureCatalog();

    $all('[data-wish-bought]', appEl).forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-wish-bought');
        var w = (state.data.wishlist || []).filter(function (x) { return x.id === id; })[0];
        if (!w) return;
        if (b.disabled) return;
        b.disabled = true;
        convertWishToPen(w, b);
        Promise.resolve(uxWishConversion).then(function () { if (b.isConnected && state.data && state.data.wishlist.indexOf(w) >= 0 && !w.bought) b.disabled = false; });
      });
    });

    function removeWish(w) {
      var copy = Object.assign({}, w), api = dataApi();
      closeModal(null);
      uxDeferred('wish', copy.id, 'Wishlist item removed', function () {
        return api.deleteWish(copy.id);
      }, function () {
        if (state.data && !state.data.wishlist.some(function (x) { return String(x.id) === String(copy.id); })) state.data.wishlist.push(copy);
      });
    }

    $all('[data-wish-more]', appEl).forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-wish-more');
        var w = state.data.wishlist.filter(function (x) { return x.id === id; })[0];
        if (!w) return;
        openModal('<h3>' + esc(penTitle(w)) + '</h3><div class="ux-menu-list">' +
          '<button type="button" class="mc-btn" data-wm="edit">Edit details</button>' +
          (window.MPCatalogUI ? '<button type="button" class="mc-btn" data-wm="link">' + (w.catalogId ? 'Change catalog link' : 'Link to catalog') + '</button>' : '') +
          (w.catalogId ? '<button type="button" class="mc-btn" data-wm="unlink">Remove catalog link</button>' : '') +
          '<button type="button" class="mc-btn mc-btn-danger" data-wm="delete">Remove from wishlist</button>' +
          '<button type="button" class="mc-btn" data-wm="cancel">Cancel</button></div>');
        $all('[data-wm]', modalEl).forEach(function (x) {
          x.addEventListener('click', function () {
            var action = x.getAttribute('data-wm');
            closeModal(null);
            if (action === 'link') openCatalogLinkModal('wish', id);
            else if (action === 'unlink') removeCatalogLink('wish', id);
            else if (action === 'delete') removeWish(w);
            else if (action === 'edit') editWish(w);
          });
        });
      });
    });

    function editWish(w) {
      var fields =
        '<div class="mc-field"><label for="uw-price">Target price</label><input id="uw-price" inputmode="decimal" value="' + esc(w.targetPrice == null ? '' : w.targetPrice) + '"></div>' +
        '<div class="mc-field"><label for="uw-priority">Priority</label><select id="uw-priority"><option value=""></option>' +
        PRIORITIES.map(function (x) { return '<option' + (w.priority === x ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select></div>' +
        '<div class="mc-field"><label for="uw-link">Link</label><input id="uw-link" type="url" value="' + esc(w.link || '') + '"></div>' +
        '<div class="mc-field"><label for="uw-notes">Notes</label><textarea id="uw-notes">' + esc(w.notes || '') + '</textarea></div>';
      promptModal(penTitle(w), fields, 'Save', function (form) {
        var raw = $('#uw-price', form).value.trim(), n = parseNum(raw);
        if (raw && (n === null || n < 0)) { toast('Enter a valid target price.', true); return false; }
        var link = $('#uw-link', form).value.trim();
        if (link && !safeLink(link)) { toast('Enter a link starting with http:// or https://.', true); return false; }
        return saveAction(form.querySelector('button[type="submit"]'), function () {
          return dataApi().updateWish(w.id, { targetPrice: n === null ? '' : n, priority: $('#uw-priority', form).value, link: link, notes: $('#uw-notes', form).value.trim() })
            .then(reloadData);
        }).then(function (r) { return isOnline(); });
      });
    }
  }

  var uxWishConversion = null;

  function convertWishToPen(w, btn) {
    var newId = M.nextId('P-', state.data.pens.map(function (p) { return p.id; }), 3);
    var txnId = M.nextId('T-', state.data.txns.map(function (t) { return t.id; }), 4);
    var match = matchCatalog(w.maker, w.model);
    var wishCatalogId = w.catalogId || (match ? histId(match.catalogId) : '');
    var wishPhoto = match ? match.officialPhoto : '';
    if (w.catalogId && catalogReady()) {
      var linked = window.MPCatalog.get(w.catalogId);
      if (linked && linked.image) wishPhoto = linked.image;
    }
    var price = w.targetPrice === null || w.targetPrice === undefined ? '' : w.targetPrice;
    var api = dataApi();
    uxWishConversion = saveAction(btn, function () {
      return api.addPen({
        id: newId, maker: w.maker, model: w.model, variant: w.variant || '',
        material: '', mechanism: '', catalogId: wishCatalogId,
        officialPhoto: wishPhoto,
        photoIds: [], photoLink: '', estValue: null, valueDate: '',
        condition: '', storage: '', notes: w.notes || ''
      }).then(function () {
        return api.addTxn({
          id: txnId, date: todayStr(), penId: newId, type: 'Buy',
          counterparty: '', amount: price, shipping: '', fees: '', tradeValue: '',
          payment: '', tradeId: '', notes: 'From wishlist ' + w.id
        });
      }).then(function () {
        return api.updateWish(w.id, { bought: 'Yes' });
      }).then(function () {
        location.hash = '#pen/' + encodeURIComponent(newId);
        return reloadData();
      });
    }).catch(function () { if (btn) btn.disabled = false; });
  }

  /* ================================================================== settings */

  function renderSettings() {
    var s = state.data.settings || {};
    var rot = Number(s.rotationDays) || 30;
    var monthly = String(s.monthlySnapshot || 'Off').toLowerCase() === 'on';
    var links = state.demo ? { sheetUrl: '', folderUrl: '' } : window.MPStore.links();

    var html = '<div class="mc-card">' +
      '<h2>Settings</h2>' +
      '<div class="mc-form">' +
        '<div class="mc-field"><label for="st-rot">Rotation days</label>' +
          '<div class="mc-inline-edit"><input id="st-rot" type="number" min="1" step="1" value="' + esc(rot) + '">' +
          '<button type="button" class="mc-btn mc-btn-sm" id="st-rot-save">Save</button></div>' +
          '<span class="mc-muted">Pens not used in this many days are flagged to rotate.</span>' +
        '</div>' +
        '<div class="mc-field"><label for="st-monthly">Monthly snapshot</label>' +
          '<select id="st-monthly"><option value="Off"' + (!monthly ? ' selected' : '') + '>Off</option><option value="On"' + (monthly ? ' selected' : '') + '>On</option></select>' +
          '<span class="mc-muted">Saves a value snapshot automatically once a month.</span>' +
        '</div>' +
      '</div>' +
    '</div>';

    html += '<div class="mc-card">' +
      '<h2>Data</h2>' +
      '<div class="mc-row-actions">' +
        '<button type="button" class="mc-btn" id="st-export">Export pens CSV</button>' +
      '</div>' +
      (links.sheetUrl ? '<div class="mc-links"><a class="mc-btn mc-btn-sm" href="' + esc(links.sheetUrl) + '" target="_blank" rel="noopener">Open Google Sheet</a>' : '') +
      (links.folderUrl ? '<a class="mc-btn mc-btn-sm" href="' + esc(links.folderUrl) + '" target="_blank" rel="noopener">Open photos folder</a></div>' : '') +
    '</div>';

    if (!state.demo) {
      html += '<div class="mc-card">' +
        '<h2>Account</h2>' +
        '<div class="mc-row-actions">' +
          '<button type="button" class="mc-btn" id="st-signout">Sign out</button>' +
          '<button type="button" class="mc-btn mc-btn-danger" id="st-forget">Forget this device</button>' +
        '</div>' +
        '<p class="mc-muted" style="margin-top:10px;">Forget this device removes the saved spreadsheet and folder IDs from this browser. Your files stay in Drive.</p>' +
      '</div>';
    }

    appEl.innerHTML = html;

    $('#st-rot-save').addEventListener('click', function () {
      var v = parseNum($('#st-rot').value);
      if (v === null || v < 1) { toast('Enter a number of days.', true); return; }
      saveAction(this, function () {
        return dataApi().setSetting('Rotation days', Math.round(v))
          .then(function () { state.data.settings.rotationDays = Math.round(v); return reloadData(); });
      }).catch(function () {});
    });

    $('#st-monthly').addEventListener('change', function () {
      var val = this.value;
      var sel = this;
      saveAction(null, function () {
        return dataApi().setSetting('Monthly snapshot', val)
          .then(function () { state.data.settings.monthlySnapshot = val; return reloadData(); });
      }).then(function () {
        if (val === 'On') maybeMonthlySnapshot();
      }).catch(function () { sel.value = val === 'On' ? 'Off' : 'On'; });
    });

    $('#st-export').addEventListener('click', exportPensCsv);

    if (!state.demo) {
      $('#st-signout').addEventListener('click', function () { doAccountAction(this); });
      $('#st-forget').addEventListener('click', function () {
        confirmModal('Forget this device?', 'You can find the collection again by signing in and choosing "Find an existing collection".', 'Forget', function () {
          window.MPStore.forgetIds();
          state.signedIn = false;
          state.data = null;
          state.model = null;
          updateAccountButton();
          navEl.hidden = true;
          toast('Saved');
          location.hash = '#dashboard';
          setTimeout(function () { renderSignedOut(false); }, 50);
        }, true);
      });
    }
  }

  function exportPensCsv() {
    var m = state.model;
    var rows = [
      ['Pen ID', 'Maker', 'Model', 'Variant/Material', 'Material', 'Mechanism', 'Status', 'Acquired', 'Landed Cost', 'Est. Current Value', 'Realized P/L', 'Days Used', 'Last Used', 'Cost per Use', 'Rotation', 'Notes']
    ];
    m.pens.forEach(function (p) {
      rows.push([
        p.id, p.maker, p.model, p.variant || '', p.material || '', p.mechanism || '',
        p.status, p.acquired || '', p.landedCost, p.estValue === null ? '' : p.estValue,
        p.realized === null ? '' : p.realized, p.daysUsed, p.lastUsed || '',
        p.costPerUse === null ? '' : p.costPerUse, p.rotation || '', p.notes || ''
      ]);
    });
    var csv = rows.map(function (r) {
      return r.map(function (v) {
        var s = v === null || v === undefined ? '' : String(v);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(',');
    }).join('\r\n');
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'my-collection-pens-' + todayStr() + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('Exported');
  }

  /* ================================================================== misc bindings */

  function bindClick(sel, fn) {
    var el = $(sel, appEl);
    if (el) el.addEventListener('click', fn);
  }

  function bindGoto() {
    $all('[data-goto]', appEl).forEach(function (b) {
      if (b.tagName === 'A') return;
      b.addEventListener('click', function () { location.hash = '#' + b.getAttribute('data-goto'); });
    });
  }

  function bindBack() {
    var b = $('[data-back]', appEl);
    if (!b) return;
    b.addEventListener('click', function () {
      if (history.length > 1) history.back();
      else location.hash = '#pens';
    });
  }

  /* ================================================================== boot */

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
