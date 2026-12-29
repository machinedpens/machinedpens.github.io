(function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * MPUXCase — Pens gallery ("My pens") for the pen collection app.
   * Exposes window.MPUXCase = { render(ctx) }
   * ------------------------------------------------------------------ */

  var STYLE_ID = 'ux-case-style';
  var panelOpen = false;          // module-scoped: filters panel open across renders
  var txnChoiceOpen = false;      // grouping mode in case view (not persisted)
  var searchTimer = null;
  var lastAlbumChipsKey = '';

  var GALLERY_DEFAULTS = {
    search: '',
    maker: '',
    material: '',
    status: 'Owned',
    sort: 'Newest',
    album: 'None',
    unvalued: false,
    layout: 'grid'
  };

  var STATUS_CHIPS = [
    { value: 'Owned', label: 'Owned' },
    { value: 'All', label: 'All' },
    { value: 'Past', label: 'Past pens' }
  ];

  var SECONDARY_STATUSES = ['Sold', 'Traded', 'Gifted', 'Returned'];

  var SORT_OPTIONS = [
    { value: 'Newest', label: 'Newest' },
    { value: 'Maker', label: 'Maker' },
    { value: 'Cost', label: 'Cost' },
    { value: 'LastUsed', label: 'Last used' }
  ];

  var ALBUM_OPTIONS = [
    { value: 'None', label: 'None' },
    { value: 'maker', label: 'By maker' },
    { value: 'material', label: 'By material' },
    { value: 'storage', label: 'By storage' }
  ];

  var CASE_GROUP_OPTIONS = [
    { value: 'maker', label: 'Maker' },
    { value: 'storage', label: 'Storage' },
    { value: 'none', label: 'None' }
  ];

  /* ---------------------------- CSS -------------------------------- */

  var CSS = [
    '.ux-case{--ux-radius:14px;--ux-radius-sm:10px;max-width:1280px;margin:0 auto;padding:0 0 40px;box-sizing:border-box;color:var(--ink);}',
    '.ux-case *,.ux-case *::before,.ux-case *::after{box-sizing:border-box;}',
    '.ux-case-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:6px 0 14px;}',
    '.ux-case-head h1{font-size:1.35rem;margin:0;line-height:1.2;color:var(--ink);}',
    '.ux-wish-link{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;border-radius:999px;border:1px solid var(--line);background:var(--paper);color:var(--ink);text-decoration:none;font-size:.92rem;font-weight:600;}',
    '.ux-wish-link:hover,.ux-wish-link:focus-visible{background:var(--chip-hover);}',
    '.ux-search-row{display:flex;gap:10px;align-items:stretch;margin-bottom:12px;}',
    '.ux-search-wrap{position:relative;flex:1 1 auto;min-width:0;}',
    '.ux-search-input{width:100%;min-height:44px;padding:0 14px;border-radius:var(--ux-radius-sm);border:1px solid var(--line);background:var(--paper);color:var(--ink);font-size:1rem;}',
    '.ux-search-input::placeholder{color:var(--ink-3);}',
    '.ux-search-input:focus-visible{outline:2px solid var(--accent);outline-offset:1px;}',
    '.ux-filter-btn{flex:0 0 auto;display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 14px;border-radius:var(--ux-radius-sm);border:1px solid var(--line);background:var(--paper);color:var(--ink);font-size:.92rem;font-weight:600;cursor:pointer;}',
    '.ux-filter-btn:hover,.ux-filter-btn:focus-visible{background:var(--chip-hover);}',
    '.ux-filter-btn[aria-expanded="true"]{border-color:var(--accent);}',
    '.ux-filter-count{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:var(--accent);color:var(--paper);font-size:.75rem;font-weight:700;line-height:1;}',
    '.ux-filters-panel{margin:0 0 14px;padding:14px;border:1px solid var(--line);border-radius:var(--ux-radius);background:var(--paper);}',
    '.ux-filters-grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));}',
    '.ux-field{display:flex;flex-direction:column;gap:6px;min-width:0;}',
    '.ux-field label{font-size:.78rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--ink-3);}',
    '.ux-select{min-height:44px;padding:0 12px;border-radius:var(--ux-radius-sm);border:1px solid var(--line);background:var(--bg);color:var(--ink);font-size:.95rem;width:100%;}',
    '.ux-select:focus-visible{outline:2px solid var(--accent);outline-offset:1px;}',
    '.ux-chip-row{display:flex;gap:8px;overflow-x:auto;padding:2px 1px 10px;-webkit-overflow-scrolling:touch;scrollbar-width:none;}',
    '.ux-chip-row::-webkit-scrollbar{display:none;}',
    '.ux-chip{flex:0 0 auto;display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 14px;border-radius:999px;border:1px solid var(--line);background:var(--chip);color:var(--ink);font-size:.9rem;font-weight:600;white-space:nowrap;cursor:pointer;}',
    '.ux-chip:hover,.ux-chip:focus-visible{background:var(--chip-hover);}',
    '.ux-chip[aria-pressed="true"],.ux-chip.ux-chip-active{background:var(--active);border-color:var(--accent);}',
    '.ux-chip .ux-chip-count{font-weight:700;color:var(--ink-2);}',
    '.ux-chip-remove{border-style:dashed;background:var(--paper);}',
    '.ux-chip-x{font-size:1.05rem;line-height:1;color:var(--ink-2);}',
    '.ux-album-row{display:flex;gap:8px;overflow-x:auto;padding:0 1px 10px;-webkit-overflow-scrolling:touch;scrollbar-width:none;}',
    '.ux-album-row::-webkit-scrollbar{display:none;}',
    '.ux-album-chip{background:var(--paper);}',
    '.ux-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:2px 0 14px;}',
    '.ux-segmented{display:inline-flex;border:1px solid var(--line);border-radius:999px;background:var(--paper);padding:3px;gap:3px;}',
    '.ux-seg{min-height:44px;padding:0 16px;border:0;border-radius:999px;background:transparent;color:var(--ink-2);font-size:.9rem;font-weight:600;cursor:pointer;}',
    '.ux-seg:hover{background:var(--chip-hover);}',
    '.ux-seg[aria-pressed="true"]{background:var(--active);color:var(--ink);}',
    '.ux-result-meta{font-size:.85rem;color:var(--ink-3);}',
    '.ux-empty{margin:0;padding:28px 20px;border:1px solid var(--line);border-radius:var(--ux-radius);background:var(--paper);text-align:center;color:var(--ink-2);}',
    '.ux-empty p{margin:0 0 14px;color:var(--ink-2);}',
    '.ux-btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;border-radius:999px;border:1px solid var(--line);background:var(--paper);color:var(--ink);font-size:.92rem;font-weight:600;cursor:pointer;text-decoration:none;}',
    '.ux-btn:hover,.ux-btn:focus-visible{background:var(--chip-hover);}',
    '.ux-btn-primary{background:var(--accent);border-color:var(--accent);color:var(--paper);}',
    '.ux-btn-primary:hover,.ux-btn-primary:focus-visible{filter:brightness(1.06);background:var(--accent);}',
    '.ux-grid{display:grid;gap:14px;grid-template-columns:repeat(2,minmax(0,1fr));}',
    '@media (min-width:700px){.ux-grid{grid-template-columns:repeat(3,minmax(0,1fr));}}',
    '@media (min-width:1080px){.ux-grid{grid-template-columns:repeat(4,minmax(0,1fr));}}',
    '.ux-card{position:relative;border:1px solid var(--line);border-radius:var(--ux-radius);background:var(--paper);overflow:hidden;display:flex;flex-direction:column;min-width:0;}',
    '.ux-card-open{display:flex;flex-direction:column;flex:1 1 auto;min-width:0;width:100%;padding:0;border:0;background:transparent;color:inherit;text-align:left;cursor:pointer;font:inherit;}',
    '.ux-card-open:focus-visible{outline:2px solid var(--accent);outline-offset:-2px;}',
    '.ux-card .ux-photo{display:block;width:100%;aspect-ratio:4/3;overflow:hidden;background:var(--bg);}',
    '.ux-card .ux-photo img{width:100%;height:100%;object-fit:cover;display:block;}',
    '.ux-card-body{padding:10px 12px 12px;display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 auto;}',
    '.ux-card-maker{font-size:.76rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    '.ux-card-model{font-size:.98rem;font-weight:600;color:var(--ink);line-height:1.25;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word;}',
    '.ux-card-variant{font-size:.82rem;color:var(--ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    '.ux-card-cost{margin-top:4px;font-size:.84rem;color:var(--ink-2);font-weight:600;}',
    '.ux-pin-flag{position:absolute;top:8px;left:8px;z-index:2;display:inline-flex;align-items:center;justify-content:center;height:24px;padding:0 8px;border-radius:999px;background:var(--accent);color:var(--paper);font-size:.72rem;font-weight:700;pointer-events:none;}',
    '.ux-status-badge{position:absolute;top:8px;right:52px;z-index:2;display:inline-flex;align-items:center;height:24px;padding:0 8px;border-radius:999px;background:var(--active);border:1px solid var(--line);color:var(--ink);font-size:.72rem;font-weight:700;pointer-events:none;}',
    '.ux-card .ux-more,.ux-slot .ux-more{position:absolute;top:5px;right:5px;z-index:3;display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;border-radius:999px;border:1px solid var(--line);background:var(--paper);color:var(--ink);font-size:1.2rem;line-height:1;cursor:pointer;padding:0;}',
    '.ux-more:hover,.ux-more:focus-visible{background:var(--chip-hover);}',
    '.ux-album-section{margin-bottom:26px;}',
    '.ux-album-head{display:flex;align-items:baseline;gap:8px;margin:0 0 10px;}',
    '.ux-album-title{font-size:1rem;font-weight:700;margin:0;color:var(--ink);}',
    '.ux-album-title-count{font-size:.85rem;font-weight:600;color:var(--ink-3);}',
    '.ux-case-tray{border:1px solid var(--line);border-radius:var(--ux-radius);padding:14px;background:linear-gradient(180deg,var(--paper),var(--bg));}',
    '.ux-case-tray-title{font-size:1.1rem;font-weight:700;margin:0 0 4px;color:var(--ink);}',
    '.ux-case-tray-sub{font-size:.84rem;color:var(--ink-3);margin:0 0 14px;}',
    '.ux-case-group{margin-bottom:18px;}',
    '.ux-case-group:last-child{margin-bottom:0;}',
    '.ux-case-group-head{display:flex;align-items:baseline;gap:8px;margin:0 0 8px;}',
    '.ux-case-group-title{font-size:.95rem;font-weight:700;margin:0;color:var(--ink);}',
    '.ux-case-group-count{font-size:.82rem;color:var(--ink-3);font-weight:600;}',
    '.ux-case-grid{display:grid;gap:10px;grid-template-columns:minmax(0,1fr);}',
    '@media (min-width:820px){.ux-case-grid{grid-template-columns:repeat(2,minmax(0,1fr));}}',
    '.ux-slot{position:relative;display:flex;align-items:stretch;gap:12px;border:1px solid var(--line);border-radius:var(--ux-radius-sm);background:var(--paper);padding:10px;min-width:0;box-shadow:inset 0 1px 0 rgba(0,0,0,.06);}',
    '.ux-slot-photo{flex:0 0 110px;width:110px;height:82px;border-radius:8px;overflow:hidden;background:var(--bg);}',
    '.ux-slot-photo .ux-photo{display:block;width:100%;height:100%;}',
    '.ux-slot-photo .ux-photo img{width:100%;height:100%;object-fit:cover;display:block;}',
    '.ux-slot-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px;padding-right:40px;}',
    '.ux-slot-model{font-size:.95rem;font-weight:600;color:var(--ink);line-height:1.25;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;word-break:break-word;}',
    '.ux-slot-maker{font-size:.78rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    '.ux-slot-last{font-size:.8rem;color:var(--ink-2);}',
    '.ux-slot .ux-more{background:var(--paper);}',
    '.ux-case-favs{margin-bottom:16px;}',
    '.ux-case-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px;}',
    '.ux-case-toolbar label{font-size:.78rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--ink-3);}',
    '.ux-case-toolbar .ux-select{min-height:44px;width:auto;min-width:140px;}',
    '.ux-case-pin-label{font-size:.78rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--ink-3);margin:0 0 6px;}',
    '.ux-sr{position:absolute!important;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;}',
    '.ux-msg{margin:0;color:var(--ink-2);font-size:.9rem;}',
    '.ux-single-note{margin:0 0 12px;font-size:.86rem;color:var(--ink-3);}',
    '@media (prefers-reduced-motion: reduce){.ux-case *,.ux-case *::before,.ux-case *::after{animation:none!important;transition:none!important;scroll-behavior:auto!important;}}',
    '@media (max-width:420px){.ux-card-body{padding:8px 10px 10px;}.ux-slot-photo{flex-basis:88px;width:88px;height:70px;}}'
  ].join('\n');

  function ensureStyle() {
    if (typeof document === 'undefined') return;
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  /* ------------------------- small utils --------------------------- */

  function filterDefaults() {
    return {
      search: '',
      maker: '',
      material: '',
      status: 'Owned',
      sort: 'Newest',
      album: 'None',
      unvalued: false,
      layout: 'grid'
    };
  }

  function has(obj, key) {
    return obj && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function ensureFilters(ctx) {
    if (!ctx.state.filters || typeof ctx.state.filters !== 'object') {
      ctx.state.filters = filterDefaults();
    }
    var f = ctx.state.filters;
    var d = filterDefaults();
    if (!has(f, 'search') || typeof f.search !== 'string') f.search = d.search;
    if (!has(f, 'maker') || typeof f.maker !== 'string') f.maker = d.maker;
    if (!has(f, 'material') || typeof f.material !== 'string') f.material = d.material;
    if (!has(f, 'status') || typeof f.status !== 'string') f.status = d.status;
    if (!has(f, 'sort') || typeof f.sort !== 'string') f.sort = d.sort;
    if (!has(f, 'album') || typeof f.album !== 'string') f.album = d.album;
    if (!has(f, 'unvalued')) f.unvalued = false;
    if (f.layout !== 'grid' && f.layout !== 'case') f.layout = 'grid';
    return f;
  }

  function saveFilters(ctx) {
    try {
      if (typeof ctx.saveGallery === 'function') {
        ctx.saveGallery();
      } else if (typeof ctx.setPref === 'function') {
        var payload = {};
        var d = filterDefaults();
        var f = ctx.state.filters || d;
        for (var k in d) {
          if (k === 'search') continue;
          payload[k] = f[k];
        }
        ctx.setPref('gallery', payload);
      }
    } catch (e) { /* ignore */ }
  }

  function normalize(s) {
    return String(s == null ? '' : s).toLowerCase().trim();
  }

  function isOwned(pen) {
    return !pen || !pen.status || pen.status === 'Owned';
  }

  function isPast(pen) {
    return !!pen && !!pen.status && pen.status !== 'Owned';
  }

  function albumStoreKey(pen) {
    var s = String(pen && pen.storage != null ? pen.storage : '').trim();
    return s || 'Unspecified';
  }

  function makerKey(pen) {
    var s = String(pen && pen.maker != null ? pen.maker : '').trim();
    return s || 'Other';
  }

  function materialKey(pen) {
    var s = String(pen && pen.material != null ? pen.material : '').trim();
    return s || 'Other';
  }

  function num(n) {
    var v = Number(n);
    return isFinite(v) ? v : 0;
  }

  function moneyCtx(ctx, n) {
    var v = num(n);
    if (typeof ctx.money === 'function') {
      try { return ctx.money(v); } catch (e) {}
    }
    return '$' + v.toFixed(2);
  }

  function penTitle(ctx, p) {
    if (typeof ctx.title === 'function') {
      try {
        var t = ctx.title(p);
        if (t) return t;
      } catch (e) {}
    }
    var parts = [];
    if (p.maker) parts.push(p.maker);
    if (p.model) parts.push(p.model);
    if (p.variant) parts.push(p.variant);
    return parts.join(' ') || 'Pen';
  }

  function safeId(seg) {
    return String(seg == null ? '' : seg).replace(/"/g, '&quot;');
  }

  function penAnchor(ctx) {
    var p = ctx && ctx.state && ctx.state.penId;
    return p ? String(p) : '';
  }

  function getPens(ctx) {
    var m = (typeof ctx.model === 'function' ? ctx.model() : ctx.model) || {};
    var pens = m.pens || (ctx.state && ctx.state.data && ctx.state.data.pens) || [];
    return Array.isArray(pens) ? pens : [];
  }

  function penTxns(ctx, p) {
    if (p && Array.isArray(p.txns)) return p.txns;
    var m = (typeof ctx.model === 'function' ? ctx.model() : ctx.model) || {};
    var txns = m.txns || (ctx.state && ctx.state.data && ctx.state.data.txns) || [];
    if (!Array.isArray(txns) || !p) return [];
    return txns.filter(function (t) { return t && t.penId === p.id; });
  }

  function hasTxnType(txns, type) {
    for (var i = 0; i < txns.length; i++) {
      if (txns[i] && txns[i].type === type) return true;
    }
    return false;
  }

  function collections(ctx) {
    var pens = getPens(ctx);
    var makers = {}, materials = {}, storages = {};
    var ownedMaterials = {}, ownedMakers = {};
    for (var i = 0; i < pens.length; i++) {
      var p = pens[i];
      if (!p) continue;
      var mk = String(p.maker || '').trim();
      var mt = String(p.material || '').trim();
      var st = String(p.storage || '').trim();
      if (mk) { makers[mk] = (makers[mk] || 0) + 1; if (isOwned(p)) ownedMakers[mk] = (ownedMakers[mk] || 0) + 1; }
      if (mt) { materials[mt] = (materials[mt] || 0) + 1; if (isOwned(p)) ownedMaterials[mt] = (ownedMaterials[mt] || 0) + 1; }
      if (st) storages[st] = (storages[st] || 0) + 1;
    }
    return {
      pens: pens,
      makers: Object.keys(makers).sort(),
      materials: Object.keys(materials).sort(),
      storages: Object.keys(storages).sort(),
      ownedMaterials: ownedMaterials,
      ownedMakers: ownedMakers
    };
  }

  /* ------------------------- filtering ----------------------------- */

  function activeSecondaryCount(f) {
    var n = 0;
    if (f.maker) n++;
    if (f.material) n++;
    if (f.unvalued) n++;
    if (SECONDARY_STATUSES.indexOf(f.status) !== -1) n++;
    return n;
  }

  function matchesStatus(pen, status) {
    if (status === 'Owned') return isOwned(pen);
    if (status === 'All') return true;
    if (status === 'Past') return isPast(pen);
    if (status === 'Sold' || status === 'Traded' || status === 'Gifted' || status === 'Returned') {
      return !!pen && pen.status === status;
    }
    return true;
  }

  function matchesQuery(pen, q) {
    if (!q) return true;
    var hay = [
      pen.maker, pen.model, pen.variant, pen.material, pen.mechanism,
      pen.condition, pen.storage, pen.notes, pen.status
    ].map(function (v) { return normalize(v); }).join(' ');
    if (hay.indexOf(q) !== -1) return true;
    if (window.MPMakerAliases && q) {
      try {
        var names = window.MPMakerAliases.lookup(q) || [];
        var mk = normalize(pen.maker);
        for (var i = 0; i < names.length; i++) if (normalize(names[i]) === mk) return true;
      } catch (e) {}
    }
    return false;
  }

  function isUnvalued(pen) {
    var v = pen && pen.estValue;
    if (v === null || v === undefined || v === '') return true;
    var n = Number(v);
    return !isFinite(n) || n <= 0;
  }

  function filterPens(pens, f) {
    var q = normalize(f.search);
    var out = [];
    for (var i = 0; i < pens.length; i++) {
      var p = pens[i];
      if (!p) continue;
      if (!matchesStatus(p, f.status)) continue;
      if (f.maker && String(p.maker || '').trim() !== f.maker) continue;
      if (f.material && String(p.material || '').trim() !== f.material) continue;
      if (f.unvalued && !isUnvalued(p)) continue;
      if (!matchesQuery(p, q)) continue;
      out.push(p);
    }
    return out;
  }

  function sortPens(ctx, pens, sort) {
    var arr = pens.slice();
    var favFn = function (p) {
      if (typeof ctx.isFav === 'function') {
        try { return ctx.isFav(p) ? 1 : 0; } catch (e) {}
      }
      return 0;
    };
    var cost = function (p) { return num(p && p.landedCost); };
    var dateVal = function (s) {
      if (!s) return -Infinity;
      var t = Date.parse(s);
      return isFinite(t) ? t : -Infinity;
    };
    var lastUsedVal = function (p) {
      if (!p) return -Infinity;
      if (p.lastUsed) return dateVal(p.lastUsed);
      if (p.lastUsed === '' || p.lastUsed === null) return -Infinity;
      return -Infinity;
    };
    var cmpStr = function (a, b) {
      a = normalize(a); b = normalize(b);
      return a < b ? -1 : a > b ? 1 : 0;
    };

    arr.sort(function (a, b) {
      var fav = favFn(b) - favFn(a);
      if (fav !== 0) return fav;
      if (sort === 'Maker') {
        var c = cmpStr(a.maker, b.maker);
        if (c !== 0) return c;
        return cmpStr(a.model, b.model);
      }
      if (sort === 'Cost') {
        return cost(b) - cost(a);
      }
      if (sort === 'LastUsed') {
        var la = lastUsedVal(a), lb = lastUsedVal(b);
        if (la === lb) {
          var c2 = cmpStr(a.maker, b.maker);
          if (c2 !== 0) return c2;
          return cmpStr(a.model, b.model);
        }
        return lb - la;
      }
      // Newest: most recently acquired first; null/'' at the end.
      var da = dateVal(a.acquired), db = dateVal(b.acquired);
      if (da === db) {
        var c3 = cmpStr(a.maker, b.maker);
        if (c3 !== 0) return c3;
        return cmpStr(a.model, b.model);
      }
      return db - da;
    });
    return arr;
  }

  /* ------------------------- HTML builders ------------------------- */

  function esc(ctx, s) {
    if (s === null || s === undefined) return '';
    try {
      if (typeof ctx.esc === 'function') return ctx.esc(String(s));
    } catch (e) {}
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function photoHtml(ctx, p, extra) {
    var cls = 'ux-photo';
    if (extra) cls += ' ' + extra;
    try {
      if (typeof ctx.photo === 'function') {
        var raw = String(ctx.photo(p, cls) || '');
        if (raw) {
          // ctx.photo returns a .ux-photo span already; keep it and add our class.
          if (raw.indexOf('ux-photo') === -1) {
            raw = '<span class="ux-photo">' + raw + '</span>';
          }
          return raw;
        }
      }
    } catch (e) {}
    var label = esc(ctx, penTitle(ctx, p));
    return '<span class="' + cls + '" aria-hidden="true" role="img" aria-label="' + label + '"></span>';
  }

  function moreButtonHtml(ctx, p) {
    var label = 'Actions for ' + (penTitle(ctx, p));
    return '<button type="button" class="ux-more" data-ux-menu="' + esc(ctx, p.id) + '" aria-label="' + esc(ctx, label) + '" title="' + esc(ctx, label) + '">⋯</button>';
  }

  function costLine(ctx, p) {
    var txns = penTxns(ctx, p);
    var landed = num(p.landedCost);
    if (hasTxnType(txns, 'Gift Received') && landed === 0) {
      return 'Gift received';
    }
    if (txns.length === 0 && landed === 0) {
      return 'No cost recorded';
    }
    return 'Cost ' + moneyCtx(ctx, landed);
  }

  function statusBadgeHtml(ctx, p) {
    if (!p || !p.status || p.status === 'Owned') return '';
    return '<span class="ux-status-badge">' + esc(ctx, p.status) + '</span>';
  }

  function pinFlagHtml(ctx, p) {
    var fav = false;
    if (typeof ctx.isFav === 'function') {
      try { fav = !!ctx.isFav(p); } catch (e) {}
    }
    return fav ? '<span class="ux-pin-flag" aria-hidden="true">★ Pinned</span>' : '';
  }

  function cardHtml(ctx, p) {
    var href = '#pen/' + encodeURIComponent(String(p.id));
    var model = p.model ? esc(ctx, p.model) : esc(ctx, penTitle(ctx, p));
    var maker = p.maker ? '<div class="ux-card-maker">' + esc(ctx, p.maker) + '</div>' : '';
    var variant = p.variant ? '<div class="ux-card-variant">' + esc(ctx, p.variant) + '</div>' : '';
    var cost = '<div class="ux-card-cost">' + esc(ctx, costLine(ctx, p)) + '</div>';
    return [
      '<article class="mc-pen-card ux-card" data-id="' + esc(ctx, p.id) + '" data-ux-pen="' + esc(ctx, p.id) + '">',
      pinFlagHtml(ctx, p),
      statusBadgeHtml(ctx, p),
      moreButtonHtml(ctx, p),
      '<button type="button" class="ux-card-open" data-ux-open="' + esc(ctx, href) + '">',
      photoHtml(ctx, p),
      '<span class="ux-card-body">',
      maker,
      '<span class="ux-card-model">' + model + '</span>',
      variant,
      cost,
      '</span>',
      '</button>',
      '</article>'
    ].join('');
  }

  function slotHtml(ctx, p) {
    var model = p.model ? esc(ctx, p.model) : esc(ctx, penTitle(ctx, p));
    var maker = p.maker ? '<div class="ux-slot-maker">' + esc(ctx, p.maker) + '</div>' : '';
    var last = 'Last used: ';
    if (typeof ctx.ago === 'function') {
      try { last += ctx.ago(p.lastUsed); } catch (e) { last += 'never'; }
    } else {
      last += p.lastUsed || 'never';
    }
    var href = '#pen/' + encodeURIComponent(String(p.id));
    return [
      '<article class="ux-slot" data-id="' + esc(ctx, p.id) + '" data-ux-pen="' + esc(ctx, p.id) + '">',
      '<button type="button" class="ux-card-open ux-slot-open" data-ux-open="' + esc(ctx, href) + '">',
      '<span class="ux-slot-photo">' + photoHtml(ctx, p) + '</span>',
      '<span class="ux-slot-main">',
      '<span class="ux-slot-model">' + model + '</span>',
      maker,
      '<span class="ux-slot-last">' + esc(ctx, last) + '</span>',
      '</span>',
      '</button>',
      moreButtonHtml(ctx, p),
      '</article>'
    ].join('');
  }

  /* ------------------------- album helpers ------------------------- */

  function topEntries(counts, limit) {
    return Object.keys(counts)
      .map(function (k) { return { name: k, count: counts[k] }; })
      .sort(function (a, b) {
        if (b.count !== a.count) return b.count - a.count;
        return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      })
      .slice(0, limit);
  }

  function albumChips(ctx, pens) {
    var matCounts = {}, makerCounts = {};
    var owned = pens.filter(isOwned);
    for (var i = 0; i < owned.length; i++) {
      var p = owned[i];
      var m = String(p.material || '').trim();
      var k = String(p.maker || '').trim();
      if (m) matCounts[m] = (matCounts[m] || 0) + 1;
      if (k) makerCounts[k] = (makerCounts[k] || 0) + 1;
    }
    var mats = topEntries(matCounts, 3).map(function (e) {
      return { type: 'material', value: e.name, count: e.count, label: e.name + ' · ' + e.count };
    });
    var makes = topEntries(makerCounts, 3).map(function (e) {
      return { type: 'maker', value: e.name, count: e.count, label: e.name + ' · ' + e.count };
    });
    return mats.concat(makes);
  }

  function groupPens(pens, album) {
    var groups = {};
    var order = [];
    for (var i = 0; i < pens.length; i++) {
      var p = pens[i];
      var key;
      if (album === 'maker') key = makerKey(p);
      else if (album === 'material') key = materialKey(p);
      else if (album === 'storage') key = albumStoreKey(p);
      else key = 'All';
      if (!groups[key]) { groups[key] = []; order.push(key); }
      groups[key].push(p);
    }
    order.sort(function (a, b) {
      if (a === 'Other' || a === 'Unspecified') return 1;
      if (b === 'Other' || b === 'Unspecified') return -1;
      return a < b ? -1 : a > b ? 1 : 0;
    });
    return order.map(function (k) { return { title: k, pens: groups[k] }; });
  }

  /* ------------------------- render pieces ------------------------- */

  function headingHtml(ctx) {
    return [
      '<div class="ux-case-head">',
      '<h1>My pens</h1>',
      '<a class="ux-wish-link" href="#wishlist">Wishlist</a>',
      '</div>'
    ].join('');
  }

  function searchRowHtml(ctx, f) {
    var count = activeSecondaryCount(f);
    var countHtml = count > 0 ? ' <span class="ux-filter-count" aria-label="' + esc(ctx, String(count) + ' active filters') + '">' + esc(ctx, String(count)) + '</span>' : '';
    return [
      '<div class="ux-search-row">',
      '<div class="ux-search-wrap">',
      '<label class="ux-sr" for="mc-search">Search pens</label>',
      '<input id="mc-search" class="ux-search-input" type="search" autocomplete="off" autocapitalize="off" spellcheck="false"',
      ' placeholder="Search maker, model, material…" value="' + esc(ctx, f.search) + '" aria-label="Search pens">',
      '</div>',
      '<button type="button" class="ux-filter-btn" id="ux-filter-toggle" aria-expanded="' + (panelOpen ? 'true' : 'false') + '" aria-controls="ux-filters-panel">Filters' + countHtml + '</button>',
      '</div>'
    ].join('');
  }

  function optionsHtml(list, current, emptyLabel) {
    var out = [];
    if (emptyLabel !== undefined) {
      out.push('<option value=""' + (!current ? ' selected' : '') + '>' + emptyLabel + '</option>');
    }
    for (var i = 0; i < list.length; i++) {
      var o = list[i];
      var value = o.value !== undefined ? o.value : o;
      var label = o.label !== undefined ? o.label : o;
      out.push('<option value="' + value + '"' + (String(current) === String(value) ? ' selected' : '') + '>' + label + '</option>');
    }
    return out.join('');
  }

  function filtersPanelHtml(ctx, f, col) {
    if (!panelOpen) return '';
    var makerOpts = optionsHtml(col.makers.map(esc.bind(null, ctx)), f.maker, 'Any maker');
    var matOpts = optionsHtml(col.materials.map(esc.bind(null, ctx)), f.material, 'Any material');
    var sortOpts = optionsHtml(SORT_OPTIONS.map(function (o) { return { value: o.value, label: esc(ctx, o.label) }; }), f.sort);
    var albumOpts = optionsHtml(ALBUM_OPTIONS.map(function (o) { return { value: o.value, label: esc(ctx, o.label) }; }), f.album);
    return [
      '<div class="ux-filters-panel" id="ux-filters-panel" role="region" aria-label="Filters">',
      '<div class="ux-filters-grid">',
      '<div class="ux-field"><label for="ux-f-maker">Maker</label><select id="ux-f-maker" class="ux-select" data-ux-filter="maker">' + makerOpts + '</select></div>',
      '<div class="ux-field"><label for="ux-f-material">Material</label><select id="ux-f-material" class="ux-select" data-ux-filter="material">' + matOpts + '</select></div>',
      '<div class="ux-field"><label for="ux-f-sort">Sort</label><select id="ux-f-sort" class="ux-select" data-ux-filter="sort">' + sortOpts + '</select></div>',
      '<div class="ux-field"><label for="ux-f-album">Group</label><select id="ux-f-album" class="ux-select" data-ux-filter="album">' + albumOpts + '</select></div>',
      '</div>',
      '</div>'
    ].join('');
  }

  function statusChipsHtml(ctx, f, ownedCount, pastCount) {
    var html = [];
    for (var i = 0; i < STATUS_CHIPS.length; i++) {
      var c = STATUS_CHIPS[i];
      var label = c.label;
      if (c.value === 'Owned') label += ' · ' + ownedCount;
      if (c.value === 'Past') label = 'Past pens · ' + pastCount;
      var pressed = f.status === c.value;
      html.push(
        '<button type="button" class="ux-chip" data-ux-status="' + esc(ctx, c.value) + '" aria-pressed="' + (pressed ? 'true' : 'false') + '">' +
        esc(ctx, label) + '</button>'
      );
    }
    return '<div class="ux-chip-row" role="group" aria-label="Filter by status">' + html.join('') + '</div>';
  }

  function activeFilterChipsHtml(ctx, f) {
    var chips = [];
    if (f.maker) {
      chips.push('<button type="button" class="ux-chip ux-chip-remove" data-ux-clear="maker" aria-label="Remove maker filter ' + esc(ctx, f.maker) + '"><span>' + esc(ctx, f.maker) + '</span><span class="ux-chip-x" aria-hidden="true">×</span></button>');
    }
    if (f.material) {
      chips.push('<button type="button" class="ux-chip ux-chip-remove" data-ux-clear="material" aria-label="Remove material filter ' + esc(ctx, f.material) + '"><span>' + esc(ctx, f.material) + '</span><span class="ux-chip-x" aria-hidden="true">×</span></button>');
    }
    if (f.unvalued) {
      chips.push('<button type="button" class="ux-chip ux-chip-remove" data-ux-clear="unvalued" aria-label="Remove filter Missing estimated value"><span>Missing estimated value</span><span class="ux-chip-x" aria-hidden="true">×</span></button>');
    }
    if (SECONDARY_STATUSES.indexOf(f.status) !== -1) {
      chips.push('<button type="button" class="ux-chip ux-chip-remove" data-ux-clear="status" aria-label="Remove status filter ' + esc(ctx, f.status) + '"><span>' + esc(ctx, f.status) + '</span><span class="ux-chip-x" aria-hidden="true">×</span></button>');
    }
    if (!chips.length) return '';
    return '<div class="ux-chip-row" role="group" aria-label="Active filters">' + chips.join('') + '</div>';
  }

  function albumRowHtml(ctx, f, pens) {
    var chips = albumChips(ctx, pens);
    if (!chips.length) return '';
    var html = [];
    for (var i = 0; i < chips.length; i++) {
      var c = chips[i];
      var active = (c.type === 'material' && f.material === c.value) || (c.type === 'maker' && f.maker === c.value);
      html.push(
        '<button type="button" class="ux-chip ux-album-chip" data-ux-album-type="' + esc(ctx, c.type) + '" data-ux-album-value="' + esc(ctx, c.value) + '" aria-pressed="' + (active ? 'true' : 'false') + '">' +
        esc(ctx, c.label) + '</button>'
      );
    }
    return '<div class="ux-album-row" role="group" aria-label="Collections">' + html.join('') + '</div>';
  }

  function layoutSwitchHtml(ctx, f) {
    return [
      '<div class="ux-segmented" role="group" aria-label="Layout">',
      '<button type="button" class="ux-seg" data-ux-layout="grid" aria-pressed="' + (f.layout === 'grid' ? 'true' : 'false') + '">Grid</button>',
      '<button type="button" class="ux-seg" data-ux-layout="case" aria-pressed="' + (f.layout === 'case' ? 'true' : 'false') + '">Case</button>',
      '</div>'
    ].join('');
  }

  function emptyCollectionHtml(ctx) {
    return [
      '<div class="ux-empty">',
      '<p>You haven’t added any pens yet.</p>',
      '<button type="button" class="ux-btn ux-btn-primary" id="mc-first-pen" data-ux-goto="#add">Add your first pen</button>',
      '</div>'
    ].join('');
  }

  function noMatchesHtml(ctx) {
    return [
      '<div class="ux-empty">',
      '<p>No pens match these filters.</p>',
      '<button type="button" class="ux-btn" data-ux-clear-all>Clear filters</button>',
      '</div>'
    ].join('');
  }

  function gridHtml(ctx, f, pens) {
    if (f.album === 'maker' || f.album === 'material' || f.album === 'storage') {
      var groups = groupPens(pens, f.album);
      var out = [];
      for (var i = 0; i < groups.length; i++) {
        var g = groups[i];
        out.push('<section class="ux-album-section">');
        out.push('<div class="ux-album-head"><h2 class="ux-album-title">' + esc(ctx, g.title) + '</h2><span class="ux-album-title-count">' + esc(ctx, String(g.pens.length)) + '</span></div>');
        out.push('<div class="ux-grid">');
        for (var j = 0; j < g.pens.length; j++) out.push(cardHtml(ctx, g.pens[j]));
        out.push('</div>');
        out.push('</section>');
      }
      return out.join('');
    }
    var cards = [];
    for (var k = 0; k < pens.length; k++) cards.push(cardHtml(ctx, pens[k]));
    return '<div class="ux-grid">' + cards.join('') + '</div>';
  }

  function caseGroupBy(ctx) {
    var stored = '';
    try { stored = ctx.pref('caseGroup', 'maker'); } catch (e) { stored = 'maker'; }
    if (CASE_GROUP_OPTIONS.some(function (o) { return o.value === stored; })) return stored;
    return 'maker';
  }

  function caseViewHtml(ctx, f, pens) {
    var owned = f.status === 'Owned';
    var allOwnedCount = getPens(ctx).filter(isOwned).length;
    var subText;
    if (owned) {
      subText = allOwnedCount === 1 ? '1 pen in your case.' : allOwnedCount + ' pens in your case.';
      if (f.status === 'Owned' && pens.length !== allOwnedCount) {
        subText = pens.length + ' of ' + allOwnedCount + ' pens shown.';
      }
    } else if (f.status === 'All') {
      subText = 'Showing all pens.';
    } else {
      subText = 'Showing ' + f.status + ' pens.';
    }

    var favs = [];
    var rest = [];
    for (var i = 0; i < pens.length; i++) {
      var p = pens[i];
      var fav = false;
      if (typeof ctx.isFav === 'function') {
        try { fav = !!ctx.isFav(p); } catch (e) {}
      }
      if (fav && favs.length < 3) favs.push(p);
      else rest.push(p);
    }

    var groupBy = caseGroupBy(ctx);
    var out = [];
    out.push('<div class="ux-case-tray">');
    out.push('<h2 class="ux-case-tray-title">My pen case</h2>');
    out.push('<p class="ux-case-tray-sub">' + esc(ctx, subText) + '</p>');

    out.push('<div class="ux-case-toolbar">');
    out.push('<label for="ux-case-group">Group by</label>');
    out.push('<select id="ux-case-group" class="ux-select" data-ux-case-group>' +
      optionsHtml(CASE_GROUP_OPTIONS.map(function (o) { return { value: o.value, label: esc(ctx, o.label) }; }), groupBy) +
      '</select>');
    out.push('</div>');

    if (favs.length) {
      out.push('<section class="ux-case-favs">');
      out.push('<p class="ux-case-pin-label">Favorites</p>');
      out.push('<div class="ux-case-grid">');
      for (var fi = 0; fi < favs.length; fi++) out.push(slotHtml(ctx, favs[fi]));
      out.push('</div>');
      out.push('</section>');
    }

    if (!rest.length && !favs.length) {
      out.push('<p class="ux-msg">No pens here yet. Pens you own will appear in the case.</p>');
    } else if (!rest.length && favs.length) {
      out.push('<p class="ux-msg">All shown pens are pinned as favorites.</p>');
    } else {
      var groups;
      if (groupBy === 'maker') groups = groupPens(rest, 'maker');
      else if (groupBy === 'storage') groups = groupPens(rest, 'storage');
      else groups = [{ title: '', pens: rest }];

      for (var gi = 0; gi < groups.length; gi++) {
        var g = groups[gi];
        out.push('<section class="ux-case-group">');
        if (g.title) {
          out.push('<div class="ux-case-group-head"><h3 class="ux-case-group-title">' + esc(ctx, g.title) + '</h3><span class="ux-case-group-count">' + esc(ctx, String(g.pens.length)) + '</span></div>');
        }
        out.push('<div class="ux-case-grid">');
        for (var si = 0; si < g.pens.length; si++) out.push(slotHtml(ctx, g.pens[si]));
        out.push('</div>');
        out.push('</section>');
      }
    }

    out.push('</div>');
    return out.join('');
  }

  /* ------------------------- main render --------------------------- */

  function render(ctx) {
    ensureStyle();
    var root = ctx.root();
    if (!root) return;

    // Restore saved gallery filters once.
    try {
      if (typeof ctx.loadGallery === 'function') ctx.loadGallery();
    } catch (e) { /* ignore */ }

    var f = ensureFilters(ctx);

    // Remember focus/cursor of search before re-render.
    var active = document.activeElement;
    var searchFocused = !!(active && active.id === 'mc-search');
    var selStart = null, selEnd = null;
    if (searchFocused) {
      try { selStart = active.selectionStart; selEnd = active.selectionEnd; } catch (e) {}
    }

    var col = collections(ctx);
    var pens = col.pens;

    var ownedCount = 0, pastCount = 0;
    for (var i = 0; i < pens.length; i++) {
      if (isOwned(pens[i])) ownedCount++;
      else if (isPast(pens[i])) pastCount++;
    }

    var container = document.createElement('div');
    container.className = 'ux-case';

    var body = [];
    body.push(headingHtml(ctx));

    if (!pens.length) {
      body.push(searchRowHtml(ctx, f));
      body.push(emptyCollectionHtml(ctx));
      container.innerHTML = body.join('');
      root.innerHTML = '';
      root.appendChild(container);
      try { if (typeof ctx.watch === 'function') ctx.watch(root); } catch (e) {}
      try { if (typeof ctx.bindPenActions === 'function') ctx.bindPenActions(root); } catch (e) {}
      return;
    }

    var matched = filterPens(pens, f);
    var sorted = sortPens(ctx, matched, f.sort);

    body.push(searchRowHtml(ctx, f));
    body.push(filtersPanelHtml(ctx, f, col));
    body.push(statusChipsHtml(ctx, f, ownedCount, pastCount));
    body.push(activeFilterChipsHtml(ctx, f));
    body.push(albumRowHtml(ctx, f, pens));

    var singleNote = '';
    if (pens.length === 1) {
      singleNote = '<p class="ux-single-note">Your collection has one pen.</p>';
    }

    var resultMeta = '';
    if (matched.length) {
      resultMeta = '<span class="ux-result-meta">' + esc(ctx, String(matched.length)) + ' of ' + esc(ctx, String(pens.length)) + ' pens</span>';
    }

    body.push('<div class="ux-toolbar">' + layoutSwitchHtml(ctx, f) + resultMeta + '</div>');
    body.push(singleNote);

    if (!matched.length) {
      body.push(noMatchesHtml(ctx));
    } else if (f.layout === 'case') {
      body.push(caseViewHtml(ctx, f, sorted));
    } else {
      body.push(gridHtml(ctx, f, sorted));
    }

    container.innerHTML = body.join('');
    root.innerHTML = '';
    root.appendChild(container);

    // Restore search focus/cursor.
    if (searchFocused) {
      var input = container.querySelector('#mc-search');
      if (input) {
        input.focus();
        try {
          if (selStart !== null && selEnd !== null) input.setSelectionRange(selStart, selEnd);
        } catch (e) {}
      }
    }

    try { if (typeof ctx.watch === 'function') ctx.watch(root); } catch (e) {}
    try { if (typeof ctx.bindPenActions === 'function') ctx.bindPenActions(root); } catch (e) {}

    bindEvents(ctx, root, penAnchor(ctx));
  }

  /* ------------------------- events -------------------------------- */

  function navigate(hash) {
    if (!hash) return;
    try { window.location.hash = hash; } catch (e) {}
  }

  function bindEvents(ctx, root, anchor) {
    var container = root.querySelector('.ux-case');
    if (!container) return;

    // Search input (debounced).
    var input = container.querySelector('#mc-search');
    if (input) {
      input.addEventListener('input', function () {
        var val = input.value || '';
        if (searchTimer) clearTimeout(searchTimer);
        searchTimer = setTimeout(function () {
          searchTimer = null;
          var f = ensureFilters(ctx);
          f.search = val;
          // do not save search to prefs (per spec, search is not persisted)
          if (typeof ctx.render === 'function') ctx.render();
        }, 160);
      });
      input.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
          var f = ensureFilters(ctx);
          f.search = input.value || '';
          if (typeof ctx.render === 'function') ctx.render();
        }
      });
    }

    // Filters toggle.
    var toggle = container.querySelector('#ux-filter-toggle');
    if (toggle) {
      toggle.addEventListener('click', function () {
        panelOpen = !panelOpen;
        if (typeof ctx.render === 'function') ctx.render();
      });
    }

    // Filter selects.
    Array.prototype.forEach.call(container.querySelectorAll('[data-ux-filter]'), function (sel) {
      sel.addEventListener('change', function () {
        var f = ensureFilters(ctx);
        var key = sel.getAttribute('data-ux-filter');
        if (key === 'maker') f.maker = sel.value;
        else if (key === 'material') f.material = sel.value;
        else if (key === 'sort') f.sort = sel.value;
        else if (key === 'album') f.album = sel.value;
        saveFilters(ctx);
        if (typeof ctx.render === 'function') ctx.render();
      });
    });

    // Status chips.
    Array.prototype.forEach.call(container.querySelectorAll('[data-ux-status]'), function (btn) {
      btn.addEventListener('click', function () {
        var f = ensureFilters(ctx);
        f.status = btn.getAttribute('data-ux-status');
        saveFilters(ctx);
        if (typeof ctx.render === 'function') ctx.render();
      });
    });

    // Active filter clear chips.
    Array.prototype.forEach.call(container.querySelectorAll('[data-ux-clear]'), function (btn) {
      btn.addEventListener('click', function () {
        var f = ensureFilters(ctx);
        var key = btn.getAttribute('data-ux-clear');
        if (key === 'maker') f.maker = '';
        else if (key === 'material') f.material = '';
        else if (key === 'unvalued') f.unvalued = false;
        else if (key === 'status') f.status = 'Owned';
        saveFilters(ctx);
        if (typeof ctx.render === 'function') ctx.render();
      });
    });

    // Album chips (toggle maker/material filter).
    Array.prototype.forEach.call(container.querySelectorAll('[data-ux-album-type]'), function (btn) {
      btn.addEventListener('click', function () {
        var f = ensureFilters(ctx);
        var type = btn.getAttribute('data-ux-album-type');
        var value = btn.getAttribute('data-ux-album-value');
        if (type === 'maker') {
          f.maker = f.maker === value ? '' : value;
        } else if (type === 'material') {
          f.material = f.material === value ? '' : value;
        }
        saveFilters(ctx);
        if (typeof ctx.render === 'function') ctx.render();
      });
    });

    // Layout segmented switch.
    Array.prototype.forEach.call(container.querySelectorAll('[data-ux-layout]'), function (btn) {
      btn.addEventListener('click', function () {
        var f = ensureFilters(ctx);
        f.layout = btn.getAttribute('data-ux-layout') === 'case' ? 'case' : 'grid';
        saveFilters(ctx);
        if (typeof ctx.render === 'function') ctx.render();
      });
    });

    // Case "Group by" select.
    var groupSel = container.querySelector('[data-ux-case-group]');
    if (groupSel) {
      groupSel.addEventListener('change', function () {
        try {
          var res = ctx.setPref('caseGroup', groupSel.value);
          if (res && typeof res.then === 'function') res.then(function () { if (typeof ctx.render === 'function') ctx.render(); }, function () { if (typeof ctx.render === 'function') ctx.render(); });
          else if (typeof ctx.render === 'function') ctx.render();
        } catch (e) {
          if (typeof ctx.render === 'function') ctx.render();
        }
      });
    }

    // Empty-collection first-pen button / clear filters.
    var firstPen = container.querySelector('#mc-first-pen');
    if (firstPen) {
      firstPen.addEventListener('click', function () { navigate('#add'); });
    }
    Array.prototype.forEach.call(container.querySelectorAll('[data-ux-clear-all]'), function (btn) {
      btn.addEventListener('click', function () {
        var f = ensureFilters(ctx);
        var layout = f.layout;
        Object.assign(ctx.state.filters, filterDefaults());
        ctx.state.filters.layout = layout;
        saveFilters(ctx);
        if (typeof ctx.render === 'function') ctx.render();
      });
    });

    // Card / slot open buttons.
    Array.prototype.forEach.call(container.querySelectorAll('[data-ux-open]'), function (btn) {
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var href = btn.getAttribute('data-ux-open');
        navigate(href);
      });
    });
  }

  /* ------------------------- export -------------------------------- */

  window.MPUXCase = { render: render };

})();
