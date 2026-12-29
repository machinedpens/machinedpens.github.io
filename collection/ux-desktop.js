(function () {
  'use strict';

  var STYLE_ID = 'ux-desktop-style';
  var inited = false;
  var ctxRef = null;
  var lastView = null;
  var lastPen = null;
  var qf = { open: false, items: [], active: 0, input: null };

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var css = [
      '.ux-enter{animation:ux-enter .18s ease-out both}',
      '@keyframes ux-enter{from{opacity:.4;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}',
      '@media (prefers-reduced-motion: reduce){.ux-enter{animation:none!important}}',
      '.ux-split{display:grid;grid-template-columns:280px minmax(0,1fr);gap:16px;align-items:start}',
      '.ux-detail-side{position:sticky;top:12px;max-height:calc(100vh - 24px);overflow:auto;background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:10px}',
      '.ux-detail-side h2{margin:0 0 8px;font-size:14px;color:var(--ink-2);letter-spacing:.02em}',
      '.ux-side-search{width:100%;box-sizing:border-box;min-height:44px;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink);font-size:15px}',
      '.ux-side-list{margin-top:8px;display:flex;flex-direction:column;gap:4px}',
      '.ux-side-item{display:flex;align-items:center;gap:8px;width:100%;min-height:44px;padding:6px 8px;border:0;border-radius:10px;background:transparent;color:var(--ink);text-align:left;cursor:pointer;font:inherit}',
      '.ux-side-item:hover,.ux-side-item:focus-visible{background:var(--chip-hover)}',
      '.ux-side-item[aria-current="true"]{background:var(--active)}',
      '.ux-side-item .ux-photo{width:32px;height:32px;flex:0 0 32px;border-radius:8px;overflow:hidden;display:inline-flex;align-items:center;justify-content:center;background:var(--chip)}',
      '.ux-side-item .ux-photo img{width:100%;height:100%;object-fit:cover;display:block}',
      '.ux-side-text{min-width:0;display:flex;flex-direction:column}',
      '.ux-side-title{font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.ux-side-maker{font-size:12px;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.ux-qf-wrap{padding:2px}',
      '.ux-qf-input{width:100%;box-sizing:border-box;min-height:44px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;font-size:16px;background:var(--bg);color:var(--ink)}',
      '.ux-qf-list{margin-top:8px;max-height:56vh;overflow:auto;display:flex;flex-direction:column;gap:2px}',
      '.ux-qf-item{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:6px 10px;border:0;border-radius:10px;background:transparent;color:var(--ink);text-align:left;cursor:pointer;font:inherit}',
      '.ux-qf-item:hover,.ux-qf-item[data-active="true"]{background:var(--chip-hover)}',
      '.ux-qf-item .ux-photo{width:34px;height:34px;flex:0 0 34px;border-radius:8px;overflow:hidden;display:inline-flex;align-items:center;justify-content:center;background:var(--chip)}',
      '.ux-qf-item .ux-photo img{width:100%;height:100%;object-fit:cover;display:block}',
      '.ux-qf-label{flex:1;min-width:0;display:flex;flex-direction:column}',
      '.ux-qf-name{font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.ux-qf-sub{font-size:12px;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.ux-qf-grp{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--ink-3);padding:8px 10px 2px}',
      '.ux-more{min-width:44px;min-height:44px}',
      '@media (max-width:1179px){.ux-split{display:block}.ux-detail-side{position:static;max-height:none}}'
    ].join('');
    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = css;
    document.head.appendChild(s);
  }

  function isTyping(el) {
    if (!el) return false;
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function isSignedIn(ctx) {
    return ctx && ctx.state && ctx.state.signedIn && ctx.state.model && ctx.state.model.pens;
  }

  function activeModal(ctx) {
    try { var m = ctx.modal(); return m && !m.hidden ? m : null; } catch (e) { return null; }
  }

  function updateThemeColor() {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    var c = '';
    try {
      c = getComputedStyle(document.body).backgroundColor;
    } catch (e) {}
    if (!c || c === 'transparent' || c === 'rgba(0, 0, 0, 0)') {
      var dark = false;
      try {
        dark = document.documentElement.getAttribute('data-theme') === 'dark' ||
          (document.documentElement.getAttribute('data-mode') === 'dark') ||
          (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches &&
            document.documentElement.getAttribute('data-mode') !== 'light');
      } catch (e) {}
      c = dark ? '#12100e' : '#f5ecdd';
    }
    meta.setAttribute('content', c);
  }

  function updateTitleLink(ctx) {
    var a = document.querySelector('a.title-link');
    if (!a || !ctx || !ctx.state || !ctx.state.demo) return;
    var params = null;
    try { params = new URLSearchParams(location.search); } catch (e) {}
    var mode = params && params.get('mode');
    var href = '/collection/?demo=1';
    if (mode) href += '&mode=' + encodeURIComponent(mode);
    var hash = location.hash || '#dashboard';
    a.setAttribute('href', href + hash);
  }

  function headerButtons(show) {
    var f = document.getElementById('ux-find-header');
    var s = document.getElementById('ux-header-settings');
    if (f) f.hidden = !show;
    if (s) s.hidden = !show;
  }

  var SVG_NS = 'http://www.w3.org/2000/svg';
  function makeIcon(kind) {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '22');
    svg.setAttribute('height', '22');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    var paths = [];
    if (kind === 'dashboard') {
      paths = ['M4 4h7v7H4z', 'M13 4h7v5h-7z', 'M13 11h7v9h-7z', 'M4 13h7v7H4z'];
    } else if (kind === 'pens') {
      paths = ['M4 20l4-1 9.5-9.5a2.2 2.2 0 0 0-3.1-3.1L4.9 15.9 4 20z', 'M13.5 7.5l3 3'];
    } else if (kind === 'add') {
      paths = ['M12 5v14', 'M5 12h14'];
    } else if (kind === 'usage') {
      paths = ['M4 6h16v14H4z', 'M8 3v4', 'M16 3v4', 'M9 14l2 2 4-4'];
    } else if (kind === 'log') {
      paths = ['M5 7h14', 'M5 12h14', 'M5 17h10'];
    }
    for (var i = 0; i < paths.length; i++) {
      var p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', paths[i]);
      svg.appendChild(p);
    }
    return svg;
  }

  function decorateNav() {
    var btns = document.querySelectorAll('#mc-nav button[data-view]');
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i];
      var span = b.firstElementChild;
      if (!span || span.tagName.toLowerCase() !== 'span') continue;
      var v = b.getAttribute('data-view');
      if (span.firstElementChild && span.firstElementChild.tagName.toLowerCase() === 'svg') continue;
      var icon = null;
      if (v === 'dashboard') icon = makeIcon('dashboard');
      else if (v === 'pens') icon = makeIcon('pens');
      else if (v === 'add') icon = makeIcon('add');
      else if (v === 'usage') icon = makeIcon('usage');
      else if (v === 'log') icon = makeIcon('log');
      if (icon) {
        span.textContent = '';
        span.appendChild(icon);
      }
    }
  }

  function penLabel(p) {
    try { return ctxRef.title(p); } catch (e) { return [p.maker, p.model].filter(Boolean).join(' '); }
  }

  function openQuickFind(ctx) {
    if (!isSignedIn(ctx)) return;
    var esc = ctx.esc;
    var html = '<div class="ux-qf-wrap">' +
      '<input class="ux-qf-input" type="text" role="combobox" aria-expanded="true" aria-controls="ux-qf-list" aria-autocomplete="list" aria-label="Quick find" placeholder="Find a pen or go to…" autocomplete="off" spellcheck="false">' +
      '<div class="ux-qf-list" id="ux-qf-list" role="listbox"></div>' +
      '</div>';
    ctx.openModal(html);
    var modal = activeModal(ctx);
    if (!modal) return;
    qf.input = modal.querySelector('.ux-qf-input');
    qf.open = true;
    qf.active = 0;
    renderQuickFind(ctx, '');
    if (qf.input) {
      qf.input.addEventListener('input', function () { renderQuickFind(ctx, qf.input.value || ''); });
      qf.input.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') { e.preventDefault(); moveActive(ctx, 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); moveActive(ctx, -1); }
        else if (e.key === 'Enter') { e.preventDefault(); chooseActive(ctx); }
        else if (e.key === 'Escape') { e.preventDefault(); closeQuickFind(ctx); }
      });
      setTimeout(function () { try { qf.input.focus(); } catch (e) {} }, 0);
    }
  }

  function closeQuickFind(ctx) {
    qf.open = false;
    qf.items = [];
    try { ctx.closeModal(); } catch (e) {}
  }

  function renderQuickFind(ctx, query) {
    var esc = ctx.esc;
    var modal = activeModal(ctx);
    if (!modal) return;
    var list = modal.querySelector('#ux-qf-list');
    if (!list) return;
    var model = ctx.state.model;
    var q = (query || '').trim().toLowerCase();
    var items = [];
    var navs = [
      ['Dashboard', '#dashboard'], ['Pens', '#pens'], ['Usage', '#usage'],
      ['Wishlist', '#wishlist'], ['Log', '#log'], ['Settings', '#settings'],
      ['Monthly recap', '#recap'], ['Add pen', '#add']
    ];
    var i;
    if (!q) {
      items.push({ grp: 'Go to' });
      for (i = 0; i < navs.length; i++) {
        items.push({ type: 'nav', label: navs[i][0], href: navs[i][1] });
      }
      var owned = (model.pens || []).filter(function (p) { return p.status === 'Owned' || !p.status; }).slice(0, 6);
      if (owned.length) {
        items.push({ grp: 'Pens' });
        for (i = 0; i < owned.length; i++) items.push({ type: 'pen', pen: owned[i] });
      }
    } else {
      var navMatches = navs.filter(function (n) { return n[0].toLowerCase().indexOf(q) >= 0; }).slice(0, 3);
      for (i = 0; i < navMatches.length; i++) {
        items.push({ type: 'nav', label: navMatches[i][0], href: navMatches[i][1] });
      }
      var match = function (p) {
        var s = [p.maker, p.model, p.variant, p.material].join(' ').toLowerCase();
        if (s.indexOf(q) >= 0) return true;
        if (window.MPMakerAliases) {
          try {
            var names = window.MPMakerAliases.lookup(q) || [];
            for (var ai = 0; ai < names.length; ai++) if (String(p.maker || '').toLowerCase() === String(names[ai]).toLowerCase()) return true;
          } catch (e) {}
        }
        return false;
      };
      var ownedM = (model.pens || []).filter(function (p) { return (p.status === 'Owned' || !p.status) && match(p); });
      var otherM = (model.pens || []).filter(function (p) { return p.status && p.status !== 'Owned' && match(p); });
      for (i = 0; i < ownedM.length; i++) items.push({ type: 'pen', pen: ownedM[i] });
      for (i = 0; i < otherM.length; i++) items.push({ type: 'pen', pen: otherM[i], other: true });
    }
    // flatten groups into result item list, max 10 results
    var results = [];
    var groupMarkers = {};
    for (i = 0; i < items.length; i++) {
      if (items[i].grp) { groupMarkers[results.length] = items[i].grp; continue; }
      if (results.length < 10) results.push(items[i]);
    }
    qf.items = results;
    if (qf.active >= results.length) qf.active = 0;

    var out = '';
    var lastGrp = null;
    for (i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.grp) { lastGrp = it.grp; out += '<div class="ux-qf-grp">' + esc(it.grp) + '</div>'; continue; }
      var idx = qf.items.indexOf(it);
      if (idx < 0) continue;
      var activeAttr = idx === qf.active ? 'true' : 'false';
      if (it.type === 'nav') {
        out += '<button type="button" class="ux-qf-item" role="option" aria-selected="' + activeAttr + '" data-idx="' + idx + '" data-active="' + activeAttr + '">' +
          '<span class="ux-qf-label"><span class="ux-qf-name">' + esc(it.label) + '</span></span></button>';
      } else {
        var p = it.pen;
        var name = ctx.title(p);
        var sub = [p.maker, p.status && p.status !== 'Owned' ? p.status : ''].filter(Boolean).join(' · ');
        out += '<button type="button" class="ux-qf-item" role="option" aria-selected="' + activeAttr + '" data-idx="' + idx + '" data-active="' + activeAttr + '">' +
          ctx.photo(p, 'ux-qf-thumb') +
          '<span class="ux-qf-label"><span class="ux-qf-name">' + esc(name) + '</span>' +
          (sub ? '<span class="ux-qf-sub">' + esc(sub) + '</span>' : '') + '</span></button>';
      }
    }
    if (!qf.items.length) {
      out = '<div class="ux-qf-grp">No matches</div>';
    }
    list.innerHTML = out;
    var btns = list.querySelectorAll('.ux-qf-item');
    for (i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', (function (b) {
        return function () {
          var idx = parseInt(b.getAttribute('data-idx'), 10);
          qf.active = idx;
          chooseActive(ctx);
        };
      })(btns[i]));
    }
    try { ctx.watch(modal); } catch (e) {}
  }

  function moveActive(ctx, dir) {
    if (!qf.items.length) return;
    qf.active = (qf.active + dir + qf.items.length) % qf.items.length;
    var modal = activeModal(ctx);
    if (!modal) return;
    var els = modal.querySelectorAll('.ux-qf-item');
    for (var i = 0; i < els.length; i++) {
      var idx = parseInt(els[i].getAttribute('data-idx'), 10);
      var isA = idx === qf.active;
      els[i].setAttribute('data-active', isA ? 'true' : 'false');
      els[i].setAttribute('aria-selected', isA ? 'true' : 'false');
      if (isA && els[i].scrollIntoView) {
        try { els[i].scrollIntoView({ block: 'nearest' }); } catch (e) {}
      }
    }
  }

  function chooseActive(ctx) {
    var it = qf.items[qf.active];
    if (!it) return;
    closeQuickFind(ctx);
    if (it.type === 'nav') {
      ctx.go(it.href);
    } else if (it.type === 'pen') {
      ctx.go('#pen/' + encodeURIComponent(it.pen.id));
    }
  }

  function onKeydown(e) {
    var ctx = ctxRef;
    if (!ctx || !isSignedIn(ctx)) return;
    var mod = e.metaKey || e.ctrlKey;
    var key = e.key;
    // Cmd/Ctrl-K or /
    if ((mod && (key === 'k' || key === 'K')) || (key === '/' && !mod && !e.altKey)) {
      if (key === '/' && isTyping(document.activeElement)) return;
      e.preventDefault();
      var currentModal = activeModal(ctx);
      if (qf.open && currentModal && currentModal.querySelector('.ux-qf-input')) closeQuickFind(ctx); else openQuickFind(ctx);
      return;
    }
    if (key === 'Escape') {
      if (qf.open) {
        qf.open = false;
        var findModal = activeModal(ctx);
        if (findModal && findModal.querySelector('.ux-qf-input')) { e.preventDefault(); closeQuickFind(ctx); return; }
      }
      if (activeModal(ctx)) return;
      if (ctx.state.view === 'pen') {
        if (isTyping(document.activeElement)) return;
        var expanded = document.querySelector('[aria-expanded="true"][role="combobox"]');
        if (expanded) return;
        e.preventDefault();
        ctx.go('#pens');
      }
      return;
    }
    if (!mod && !e.altKey && (key === 'n' || key === 'N')) {
      if (isTyping(document.activeElement)) return;
      if (activeModal(ctx)) return;
      e.preventDefault();
      try { if (typeof ctx.prepareAdd === 'function') ctx.prepareAdd(); } catch (err) {}
      ctx.go('#add');
    }
  }

  function buildSplit(ctx) {
    if (window.innerWidth < 1180) return;
    if (ctx.state.view !== 'pen') return;
    var root = ctx.root();
    if (!root || root.querySelector('.ux-split')) return;

    var model = ctx.state.model;
    var esc = ctx.esc;
    var current = null;
    try { current = ctx.find(ctx.state.penId); } catch (e) {}

    var pens = (model.pens || []).filter(function (p) {
      return p.status === 'Owned' || !p.status || (current && p.id === current.id);
    });

    var aside = document.createElement('aside');
    aside.className = 'ux-detail-side';
    aside.setAttribute('aria-label', 'Pens');

    var h = document.createElement('h2');
    h.textContent = 'Pens';
    aside.appendChild(h);

    var search = document.createElement('input');
    search.type = 'text';
    search.className = 'ux-side-search';
    search.placeholder = 'Search pens';
    search.setAttribute('aria-label', 'Search pens');
    search.autocomplete = 'off';
    search.spellcheck = false;
    aside.appendChild(search);

    var list = document.createElement('div');
    list.className = 'ux-side-list';
    aside.appendChild(list);

    function fill(filter) {
      var q = (filter || '').trim().toLowerCase();
      var rows = '';
      for (var i = 0; i < pens.length; i++) {
        var p = pens[i];
        var name = ctx.title(p);
        var hay = [name, p.maker, p.model, p.variant, p.material].join(' ').toLowerCase();
        var aliasHit = false;
        if (q && window.MPMakerAliases) {
          try {
            var an = window.MPMakerAliases.lookup(q) || [];
            for (var ai = 0; ai < an.length; ai++) if (String(p.maker || '').toLowerCase() === String(an[ai]).toLowerCase()) aliasHit = true;
          } catch (e) {}
        }
        if (q && hay.indexOf(q) < 0 && !aliasHit) continue;
        var isCur = current && p.id === current.id;
        var curAttr = isCur ? ' aria-current="true"' : '';
        var photo = ctx.photo(p, 'ux-side-photo');
        rows += '<button type="button" class="ux-side-item" data-ux-side-pen="' + esc(p.id) + '"' + curAttr + '>' +
          photo +
          '<span class="ux-side-text"><span class="ux-side-title">' + esc(name) + '</span>' +
          '<span class="ux-side-maker">' + esc(p.maker || '') + '</span></span></button>';
      }
      if (!rows) rows = '<div class="ux-side-maker" style="padding:10px">No pens match</div>';
      list.innerHTML = rows;
      var btns = list.querySelectorAll('[data-ux-side-pen]');
      for (var j = 0; j < btns.length; j++) {
        btns[j].addEventListener('click', function () {
          var id = this.getAttribute('data-ux-side-pen');
          ctx.go('#pen/' + encodeURIComponent(id));
        });
      }
      try { ctx.watch(aside); } catch (e) {}
    }

    fill('');
    search.addEventListener('input', function () { fill(search.value); });

    var main = document.createElement('div');
    main.className = 'ux-detail-main';
    while (root.firstChild) main.appendChild(root.firstChild);

    var split = document.createElement('div');
    split.className = 'ux-split';
    split.appendChild(aside);
    split.appendChild(main);
    root.appendChild(split);

    try { ctx.watch(root); } catch (e) {}
  }

  function animateEnter(ctx) {
    if (!ctx.pref('motion', true)) { lastView = ctx.state.view; lastPen = ctx.state.penId; return; }
    var root = ctx.root();
    if (!root) return;
    var reduce = false;
    try { reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
    if (reduce) return;
    var view = ctx.state.view;
    var pen = ctx.state.penId;
    if (view === lastView && pen === lastPen) { lastView = view; lastPen = pen; return; }
    lastView = view;
    lastPen = pen;
    root.classList.remove('ux-enter');
    // force reflow
    void root.offsetWidth;
    root.classList.add('ux-enter');
    var done = function () {
      root.classList.remove('ux-enter');
      root.removeEventListener('animationend', done);
    };
    root.addEventListener('animationend', done);
    setTimeout(done, 400);
  }

  window.MPUXDesktop = {
    init: function (ctx) {
      ctxRef = ctx;
      injectStyles();
      if (inited) return;
      inited = true;

      var find = document.getElementById('ux-find-header');
      if (find) {
        find.addEventListener('click', function (e) {
          e.preventDefault();
          openQuickFind(ctxRef);
        });
      }
      var settings = document.getElementById('ux-header-settings');
      if (settings) {
        settings.addEventListener('click', function (e) {
          e.preventDefault();
          if (ctxRef) ctxRef.go('#settings');
        });
      }

      document.addEventListener('keydown', onKeydown, true);
      window.addEventListener('resize', function () {
        if (!ctxRef || !isSignedIn(ctxRef) || ctxRef.state.view !== 'pen') return;
        var split = ctxRef.root().querySelector('.ux-split');
        if (window.innerWidth >= 1180 && !split) buildSplit(ctxRef);
        else if (window.innerWidth < 1180 && split) {
          var main = split.querySelector('.ux-detail-main');
          while (main.firstChild) ctxRef.root().insertBefore(main.firstChild, split);
          split.remove();
        }
      });
      try {
        var mq = window.matchMedia('(prefers-color-scheme: dark)');
        var changed = function () {
          if (ctxRef.state) {
            var saved = '';
            try { saved = localStorage.getItem('maker-map-mode') || ''; } catch (e) {}
            var q = new URLSearchParams(location.search).get('mode');
            if (!q && saved !== 'light' && saved !== 'dark') {
              var mode = mq.matches ? 'dark' : 'light';
              document.documentElement.setAttribute('data-mode', mode);
              if (document.documentElement.getAttribute('data-family') === 'default') document.documentElement.setAttribute('data-theme', mode);
            }
          }
          updateThemeColor();
        };
        if (mq.addEventListener) mq.addEventListener('change', changed);
      } catch (e) {}

      decorateNav();
      updateThemeColor();
      updateTitleLink(ctxRef);
      headerButtons(isSignedIn(ctxRef));
    },
    afterRender: function (ctx) {
      ctxRef = ctx;
      injectStyles();
      var show = isSignedIn(ctx);
      headerButtons(show);
      decorateNav();
      updateThemeColor();
      updateTitleLink(ctx);
      if (show) {
        buildSplit(ctx);
        animateEnter(ctx);
      }
    }
  };
})();
