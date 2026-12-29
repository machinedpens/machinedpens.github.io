(function () {
  'use strict';

  window.MPStitch = { active: true, afterRender: afterRender };
  var VIEWS = window.MPStitchViews || null;

  var listenersBound = false;
  var lastView = '';
  var lastPenId = '';

  // persistent UI state
  function loadUi() {
    try {
      var raw = sessionStorage.getItem('stitch-ui');
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return {};
  }
  function saveUi() {
    try { sessionStorage.setItem('stitch-ui', JSON.stringify(ui)); } catch (e) {}
  }

  var ui = Object.assign(
    { q: '', filter: 'all', sort: 0, spendTab: 'all', spendMode: 'spend' },
    loadUi()
  );

  var SORT_LABELS = ['Newest', 'Price', 'Keepers first'];
  var ALLOY_CHIPS = ['Titanium', 'Copper', 'Brass', 'Zirconium', 'Bronze'];
  var REFILL_PRESETS = ['Parker G2', 'Pilot G2 0.7', 'Jetstream SXR-600'];
  var VENUES = ['Reddit', 'eBay', 'Discord', 'Facebook', 'Other'];

  // ------------------------------------------------------------------
  // small helpers
  // ------------------------------------------------------------------
  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'html') n.innerHTML = attrs[k];
        else if (k === 'text') n.textContent = attrs[k];
        else if (k === 'class') n.className = attrs[k];
        else if (k === 'dataset') {
          Object.keys(attrs[k]).forEach(function (d) { n.dataset[d] = attrs[k][d]; });
        } else n.setAttribute(k, attrs[k]);
      });
    }
    (children || []).forEach(function (c) {
      if (c == null) return;
      n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return n;
  }

  function $(id) { return document.getElementById(id); }
  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function escOf(ctx) {
    return ctx && ctx.esc ? ctx.esc : function (s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    };
  }

  function today(ctx) {
    if (window.MPStitchData && window.MPStitchData.today) {
      try { return window.MPStitchData.today(ctx); } catch (e) {}
    }
    if (ctx && ctx.state && ctx.state.model && ctx.state.model.today) return ctx.state.model.today;
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function isoFrom(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtShortDate(s) {
    if (!s) return '';
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s));
    if (!m) return String(s);
    return MONTHS[parseInt(m[2], 10) - 1] + ' ' + parseInt(m[3], 10);
  }

  function money(ctx, n) {
    if (n === '' || n == null || isNaN(Number(n))) return '';
    return ctx.money ? String(ctx.money(Number(n))).replace(/([.,]00)(?![0-9])/, '') : String(n);
  }

  function asArr(v) { return Array.isArray(v) ? v : []; }

  function nextId(prefix, ids, width) {
    var set = {};
    asArr(ids).forEach(function (id) { set[id] = true; });
    var max = 0;
    asArr(ids).forEach(function (id) {
      var s = String(id || '');
      if (s.indexOf(prefix) === 0) {
        var n = parseInt(s.slice(prefix.length), 10);
        if (!isNaN(n) && n > max) max = n;
      }
    });
    var n = max + 1;
    var pad = String(n);
    while (pad.length < (width || 4)) pad = '0' + pad;
    return prefix + pad;
  }

  // ------------------------------------------------------------------
  // data adapter (prefers window.MPStitchData, falls back to local)
  // ------------------------------------------------------------------
  function D() { return window.MPStitchData || localData; }

  function defaultExtras(pen) {
    var str = pen && pen.extraDetails;
    if (window.MPNextForm && typeof window.MPNextForm.parseDetails === 'function') {
      try { return window.MPNextForm.parseDetails(str || '') || {}; } catch (e) {}
    }
    var o = {};
    if (!str) return o;
    String(str).split(';').forEach(function (seg) {
      var i = seg.indexOf(':');
      if (i < 0) return;
      var k = seg.slice(0, i).trim();
      var v = seg.slice(i + 1).trim();
      if (k) o[k] = v;
    });
    return o;
  }

  function defaultSerializeExtras(obj) {
    if (window.MPNextForm && typeof window.MPNextForm.serializeDetails === 'function') {
      try { return window.MPNextForm.serializeDetails(obj || {}); } catch (e) {}
    }
    return Object.keys(obj || {}).filter(function (k) {
      return obj[k] != null && String(obj[k]).trim() !== '';
    }).map(function (k) { return k + ': ' + String(obj[k]); }).join('; ');
  }

  var localData = {
    extras: function (pen) { return defaultExtras(pen); },
    serialize: defaultSerializeExtras,
    save: function (ctx, penId, patch) {
      var model = ctx.state.model || {};
      var pen = null;
      asArr(model.pens).forEach(function (p) { if (p.id === penId) pen = p; });
      if (!pen) return;
      var rawPen = findRawPen(ctx, penId);
      var ex = defaultExtras(pen);
      Object.keys(patch || {}).forEach(function (k) {
        if (patch[k] === undefined || patch[k] === null) { delete ex[k]; return; }
        ex[k] = patch[k];
      });
      var str = defaultSerializeExtras(ex);
      return ctx.api().updatePen(penId, { extraDetails: str }).then(function () {
        if (rawPen) rawPen.extraDetails = str;
        pen.extraDetails = str;
      });
    },
    market: function (txn) {
      var raw = txn && txn.raw;
      if (!raw) return 'Primary';
      return raw.market ? raw.market : 'Primary';
    },
    isArchived: function (pen) {
      var st = pen && pen.status;
      return st === 'Sold' || st === 'Traded' || st === 'Gifted' || st === 'Returned';
    },
    carryLog: function (ctx, pen) {
      var ex = defaultExtras(pen);
      var log = ex['Carry log'];
      if (!log) return [];
      var out = [];
      String(log).split('|').forEach(function (seg) {
        seg = seg.trim();
        if (!seg) return;
        var m = /^(\d{4}-\d{2}-\d{2})\s+(.*)$/.exec(seg);
        if (m) out.push({ date: m[1], text: m[2] });
        else out.push({ date: '', text: seg });
      });
      return out;
    },
    notesList: function (pen) {
      var ex = defaultExtras(pen);
      var raw = ex['Bench notes'] || '';
      if (!raw) return [];
      var out = [];
      String(raw).split('|').forEach(function (seg) {
        seg = seg.trim();
        if (!seg) return;
        var m = /^(\d{4}-\d{2}-\d{2})\s+(.*)$/.exec(seg);
        if (m) out.push({ date: m[1], text: m[2] });
        else out.push({ date: '', text: seg });
      });
      if (!out.length && pen && pen.notes) out.push({ date: '', text: pen.notes });
      return out;
    },
    breakdown: function (ctx) {
      var model = ctx.state.model || {};
      var txns = asArr(model.txns);
      var groups = {};

      function push(key, label, txn) {
        if (!groups[key]) groups[key] = { key: key, label: label, spent: 0, count: 0, penIds: [] };
        var g = groups[key];
        var amt = Number(txn.lineTotal != null ? txn.lineTotal : txn.amount) || 0;
        if (txn.type === 'Buy' || txn.type === 'Trade In' || txn.type === 'Upgrade/Part') g.spent += Math.abs(amt);
        g.count += 1;
        if (txn.penId && g.penIds.indexOf(txn.penId) < 0) g.penIds.push(txn.penId);
      }

      txns.forEach(function (t) {
        if (t.type !== 'Buy' && t.type !== 'Trade In' && t.type !== 'Upgrade/Part') return;
        var pen = null;
        asArr(model.pens).forEach(function (p) { if (p.id === t.penId) pen = p; });
        if (!pen) return;
        var maker = pen.maker || 'Unknown';
        push('maker:' + maker, maker, t);
        var alloy = pen.material || 'Unknown';
        push('alloy:' + alloy, alloy, t);
      });

      return Object.keys(groups).map(function (k) { return groups[k]; }).sort(function (a, b) {
        return b.spent - a.spent;
      });
    },
    today: function (ctx) { return today(ctx); }
  };

  D().extras = D().extras || defaultExtras;
  D().market = D().market || localData.market;
  D().isArchived = D().isArchived || localData.isArchived;
  D().carryLog = D().carryLog || localData.carryLog;
  D().notesList = D().notesList || localData.notesList;
  D().breakdown = D().breakdown || localData.breakdown;
  D().today = D().today || localData.today;
  D().save = D().save || localData.save;

  var Dsave = function (ctx, penId, patch) {
    return Promise.resolve(D().save(ctx, penId, patch));
  };
  var Dmarket = function (txn) { return D().market(txn); };
  var DisArchived = function (pen) { return D().isArchived(pen); };
  var DcarryLog = function (ctx, pen) { return asArr(D().carryLog(ctx, pen)); };
  var DnotesList = function (pen) { return asArr(D().notesList(pen)); };
  var Dbreakdown = function (ctx) { return asArr(D().breakdown(ctx)); };

  function findRawPen(ctx, id) {
    var data = ctx && ctx.state && ctx.state.data;
    var pens = data && data.pens;
    if (!pens) return null;
    var found = null;
    asArr(pens).forEach(function (p) { if (p && p.id === id) found = p; });
    return found;
  }

  function findModelPen(ctx, id) {
    var model = ctx && ctx.state && ctx.state.model;
    if (!model) return null;
    var found = null;
    asArr(model.pens).forEach(function (p) { if (p && p.id === id) found = p; });
    return found;
  }

  function pick(pen, ex, keys) {
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (ex && ex[k] != null && String(ex[k]).trim() !== '') return String(ex[k]).trim();
      if (pen && pen[k] != null && String(pen[k]).trim() !== '') return String(pen[k]).trim();
    }
    return '';
  }

  function specVal(pen, ex, key, unit) {
    var v = pick(pen, ex, [key, key + ' (g)', key + ' (mm)', key + ' (mm)', key + ' (grams)']);
    if (!v) return '—';
    if (unit && !/[a-zA-Z]/.test(v)) return v + ' ' + unit;
    return v;
  }

  function provenanceOf(pen, txns) {
    var buy = null;
    asArr(txns).forEach(function (t) {
      if (t && t.penId === pen.id && t.type === 'Buy') buy = t;
    });
    var ex = D().extras(pen);
    var seller = pick(pen, ex, ['Seller', 'Provenance', 'Vendor', 'Source']);
    if (buy && buy.counterparty) seller = buy.counterparty;
    var market = buy ? Dmarket(buy) : '';
    if (market === 'Secondary') {
      var venue = pick(pen, ex, ['Venue']);
      if (seller) return 'Secondary · ' + seller;
      if (venue) return 'Secondary · ' + venue;
      return 'Secondary market';
    }
    if (seller) return seller;
    if (pen && pen.maker) return 'Direct from ' + pen.maker;
    return '—';
  }

  function rotationState(pen) {
    var ex = D().extras(pen);
    var v = ex['In rotation'];
    if (v == null) return !!(ex && ex.inRotation);
    var s = String(v).toLowerCase();
    return s !== 'false' && s !== 'no' && s !== '0' && s !== 'off';
  }

  function verdictOf(pen) {
    var ex = D().extras(pen);
    return ex['Verdict'] || '';
  }

  function verdictUpdated(pen) {
    var ex = D().extras(pen);
    return ex['Verdict updated'] || '';
  }

  function refillOf(pen) {
    var ex = D().extras(pen);
    return pick(pen, ex, ['Refill', 'Installed refill', 'Refill installed']);
  }

  function inkOf(pen) {
    var ex = D().extras(pen);
    return pick(pen, ex, ['Ink', 'Ink colour', 'Ink color']);
  }

  function clipOf(pen) {
    var ex = D().extras(pen);
    return pick(pen, ex, ['Clip', 'Clip type']);
  }

  function fitsOf(pen) {
    var ex = D().extras(pen);
    var v = pick(pen, ex, ['Fits', 'Refill fits', 'Compatibility']);
    if (!v) return [];
    return v.split(/[,|]/).map(function (s) { return s.trim(); }).filter(Boolean);
  }

  function benchNotesText(pen) {
    var notes = DnotesList(pen);
    if (notes.length) return notes[notes.length - 1].text;
    return pen && pen.notes ? pen.notes : '';
  }

  function appendCarryLog(ctx, pen, text, dateISO) {
    var ex = window.MPStitchData.extras(ctx, pen);
    var list = (ex.carry || []).slice();
    list.push({ date: dateISO || today(ctx), text: text });
    return Dsave(ctx, pen.id, { carry: list });
  }

  function appendBenchNote(ctx, pen, text, dateISO) {
    var ex = window.MPStitchData.extras(ctx, pen);
    var list = (ex.notes || []).slice();
    list.push({ date: dateISO || today(ctx), text: text });
    return Dsave(ctx, pen.id, { notes: list });
  }

  // ------------------------------------------------------------------
  // Views
  // ------------------------------------------------------------------
  function cardHtml(ctx, pen) {
    var esc = escOf(ctx);
    var archived = DisArchived(pen);
    var inRot = rotationState(pen);
    var verdict = verdictOf(pen);
    var price = pen.landedCost != null ? pen.landedCost : '';
    var photoId = (pen.photoIds && pen.photoIds[0]) || null;
    var photoHtml = ctx.photo
      ? ctx.photo({ id: pen.id, photoIds: pen.photoIds, officialPhoto: pen.officialPhoto, catalogId: pen.catalogId, maker: pen.maker, model: pen.model, material: pen.material })
      : '';

    var badgeHtml = '';
    if (archived) {
      badgeHtml = '<span class="px-sm py-2xs rounded-full bg-light-surface-container-high text-light-on-surface-variant font-label text-label-sm whitespace-nowrap">' + esc(pen.status || 'Archived') + '</span>';
    } else if (inRot) {
      badgeHtml = '<span class="px-sm py-2xs rounded-full bg-light-tertiary text-light-on-tertiary font-label text-label-sm whitespace-nowrap">In rotation</span>';
    } else if (verdict) {
      badgeHtml = '<span class="px-sm py-2xs rounded-full bg-light-surface-container text-light-on-surface font-label text-label-sm whitespace-nowrap">' + esc(verdict) + '</span>';
    }

    var alloy = esc(pen.material || '') + (pen.mechanism ? ' · ' + esc(pen.mechanism) : '');
    var priceHtml = price !== '' && price != null
      ? '<span class="font-mono text-mono-sm tabular-nums text-light-on-surface">' + esc(money(ctx, price)) + '</span>'
      : '';

    var imgWrapClass = 'rounded-md bg-light-surface-container-low overflow-hidden aspect-[4/3]';
    var wrapOpen = '<div class="' + imgWrapClass + '">';
    var wrapClose = '</div>';

    return '' +
      '<button type="button" data-pen-card="' + esc(pen.id) + '" data-pen-id="' + esc(pen.id) + '" class="text-left w-full rounded-lg bg-light-surface-container-lowest p-sm shadow-[0_4px_16px_-4px_rgba(35,25,23,0.07)] border border-light-outline-variant/50 flex flex-col gap-sm hover:shadow-[0_8px_24px_-6px_rgba(35,25,23,0.14)] active:scale-[0.99] transition-shadow">' +
        wrapOpen + (photoHtml || '<div class="w-full h-full flex items-center justify-center text-light-on-surface-variant"><span class="material-symbols-outlined text-[28px]">stylus_note</span></div>') + wrapClose +
        '<div class="flex flex-col gap-2xs px-2xs pb-2xs">' +
          '<div class="flex items-center justify-between gap-xs">' +
            '<span class="font-label text-label-sm text-light-on-surface-variant truncate">' + esc(pen.maker || '') + '</span>' +
            badgeHtml +
          '</div>' +
          '<h3 class="font-title text-title-sm text-light-on-surface leading-tight text-balance">' + esc(pen.model || '') + '</h3>' +
          '<div class="flex items-center justify-between gap-xs pt-2xs">' +
            '<span class="font-body text-body-sm text-light-on-surface-variant truncate">' + alloy + '</span>' +
            priceHtml +
          '</div>' +
        '</div>' +
      '</button>';
  }

  function filterPens(ctx, uiState) {
    var model = ctx.state.model || {};
    var q = (uiState.q || '').trim().toLowerCase();
    var filter = uiState.filter || 'all';
    var list = asArr(model.pens).filter(function (pen) {
      var archived = DisArchived(pen);
      if (filter === 'archived') {
        if (!archived) return false;
      } else if (archived) {
        return false;
      }
      if (filter === 'rotation') {
        if (!rotationState(pen)) return false;
      } else if (filter === 'Keeper') {
        if (verdictOf(pen) !== 'Keeper') return false;
      } else if (ALLOY_CHIPS.indexOf(filter) >= 0) {
        if ((pen.material || '') !== filter) return false;
      } else if (filter === 'Bolt Action') {
        if ((pen.mechanism || '') !== 'Bolt Action') return false;
      }
      if (q) {
        var ex = D().extras(pen);
        var hay = [pen.maker, pen.model, pen.variant, pen.material, pen.mechanism, pen.notes,
          ex['Refill'], ex['Installed refill'], ex['Ink'], ex['Clip'], ex['Refill installed']].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });

    var sortIdx = Number(uiState.sort) || 0;
    list.sort(function (a, b) {
      if (sortIdx === 1) {
        return (Number(b.landedCost) || 0) - (Number(a.landedCost) || 0);
      }
      if (sortIdx === 2) {
        var ak = verdictOf(a) === 'Keeper' ? 1 : 0;
        var bk = verdictOf(b) === 'Keeper' ? 1 : 0;
        if (ak !== bk) return bk - ak;
      }
      var ad = a.acquired || '';
      var bd = b.acquired || '';
      if (ad === bd) return 0;
      return ad < bd ? 1 : -1;
    });
    return list;
  }

  function collection(ctx, uiState) {
    var esc = escOf(ctx);
    var model = ctx.state.model || {};
    var totals = model.totals || {};
    var pens = asArr(model.pens);
    var owned = pens.filter(function (p) { return !DisArchived(p); });
    var carried = owned.filter(function (p) { return rotationState(p); }).length;

    var summary = owned.length + ' pen' + (owned.length === 1 ? '' : 's') + ' · ' + carried + ' carried';
    if (totals.totalSpent != null) summary += ' · ' + money(ctx, totals.totalSpent);

    var filterChips = [
      { key: 'all', label: 'All' },
      { key: 'rotation', label: 'In rotation' },
      { key: 'Keeper', label: 'Keepers' },
      { key: 'Titanium', label: 'Titanium' },
      { key: 'Copper', label: 'Copper' },
      { key: 'Brass', label: 'Brass' },
      { key: 'Zirconium', label: 'Zirconium' },
      { key: 'Bolt Action', label: 'Bolt Action' },
      { key: 'archived', label: 'Sold &amp; Traded' }
    ];
    var chipsHtml = filterChips.map(function (c) {
      var active = (uiState.filter || 'all') === c.key;
      var cls = active
        ? 'filter-chip inline-flex items-center gap-xs px-lg py-sm rounded-full bg-light-secondary text-light-on-secondary border border-light-secondary font-label text-label-md whitespace-nowrap'
        : 'filter-chip inline-flex items-center gap-xs px-lg py-sm rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-md whitespace-nowrap hover:bg-light-surface-container-low';
      return '<button data-filter="' + esc(c.key) + '" aria-pressed="' + (active ? 'true' : 'false') + '" type="button" class="' + cls + '"><span>' + c.label + '</span></button>';
    }).join('');

    var html = '' +
      '<div class="min-h-[884px] max-w-md mx-auto bg-light-surface flex flex-col stitch-screen" data-stitch-screen="collection">' +
        '<header class="sticky top-0 z-20 bg-light-surface border-b border-light-outline-variant/50 px-page-margin pt-lg pb-md flex flex-col gap-md">' +
          '<div class="flex items-center justify-between gap-md">' +
            '<div class="flex flex-col gap-xs">' +
              '<h1 class="font-headline text-display-lg-mobile text-light-on-surface text-balance">Pen Roll</h1>' +
              '<a href="#spending" data-go="spending" aria-label="View spending and breakdown" class="inline-flex items-center gap-xs text-light-on-surface-variant hover:text-light-primary">' +
                '<span id="collection-summary" class="font-mono text-mono-sm tabular-nums">' + esc(summary) + '</span>' +
                '<span class="material-symbols-outlined text-[16px]" aria-hidden="true">chevron_right</span>' +
              '</a>' +
            '</div>' +
            '<div class="flex items-center gap-xs">' +
              '<button id="stitch-menu-btn" type="button" aria-label="Open menu" class="inline-flex items-center justify-center w-10 h-10 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high">' +
                '<span class="material-symbols-outlined text-[20px]" aria-hidden="true">menu</span>' +
              '</button>' +
              '<button id="open-add-btn" type="button" data-go="add" class="inline-flex items-center justify-center gap-xs px-lg py-sm rounded-full bg-light-primary text-light-on-primary font-label text-label-md whitespace-nowrap hover:bg-light-primary-container active:scale-[0.98]">' +
                '<span class="material-symbols-outlined text-[18px]" aria-hidden="true">add</span>' +
                '<span>Add pen</span>' +
              '</button>' +
            '</div>' +
          '</div>' +
          '<div class="relative flex items-center">' +
            '<span class="material-symbols-outlined text-[18px] text-light-on-surface-variant absolute left-md pointer-events-none" aria-hidden="true">search</span>' +
            '<input id="search-input" type="search" value="' + esc(uiState.q || '') + '" placeholder="Search maker, model, alloy, or refill..." aria-label="Search pen collection" class="w-full rounded-full border border-light-outline-variant/70 bg-light-surface-container-low pl-xl pr-2xl py-sm font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:ring-light-primary">' +
            '<button id="clear-search-btn" type="button" ' + ((uiState.q || '') ? '' : 'hidden ') + 'aria-label="Clear search" class="absolute right-sm inline-flex items-center justify-center w-7 h-7 rounded-full text-light-on-surface-variant hover:bg-light-surface-container-high hover:text-light-on-surface">' +
              '<span class="material-symbols-outlined text-[16px]" aria-hidden="true">close</span>' +
            '</button>' +
          '</div>' +
          '<nav aria-label="Filter collection" class="flex items-center gap-sm overflow-x-auto no-scrollbar pb-xs">' + chipsHtml + '</nav>' +
        '</header>' +
        '<main class="flex-1 px-page-margin py-lg flex flex-col gap-xl">' +
          '<section aria-label="Specimen catalog" class="flex flex-col gap-md">' +
            '<div class="flex items-center justify-between gap-sm">' +
              '<div class="flex items-baseline gap-sm">' +
                '<h2 id="grid-heading" class="font-headline text-headline-md text-light-on-surface">' + (uiState.filter === 'archived' ? 'Sold &amp; Traded' : 'All Specimens') + '</h2>' +
                '<span id="visible-count" class="font-label text-label-sm text-light-on-surface-variant tabular-nums"></span>' +
              '</div>' +
              '<button id="sort-toggle-btn" type="button" aria-label="Change sort order" class="inline-flex items-center gap-xs px-md py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-low">' +
                '<span class="material-symbols-outlined text-[16px] text-light-on-surface-variant" aria-hidden="true">swap_vert</span>' +
                '<span id="sort-label">' + esc(SORT_LABELS[Number(uiState.sort) % 3]) + '</span>' +
              '</button>' +
            '</div>' +
            '<div id="pen-grid" class="grid grid-cols-2 gap-md items-stretch"></div>' +
            '<div id="empty-state" hidden class="rounded-lg bg-light-surface-container-low p-xl flex flex-col items-center text-center gap-sm">' +
              '<span class="material-symbols-outlined text-[28px] text-light-on-surface-variant" aria-hidden="true">stylus_note</span>' +
              '<p class="font-title text-title-sm text-light-on-surface">No pens match this filter</p>' +
              '<p class="font-body text-body-sm text-light-on-surface-variant">Clear the active filter or log a new specimen.</p>' +
            '</div>' +
          '</section>' +
        '</main>' +
        drawerHtml(ctx) +
      '</div>';

    return html;
  }

  function drawerHtml() {
    return '' +
      '<dialog id="detail-drawer" aria-labelledby="detail-title" class="w-full max-w-md m-auto mb-0 rounded-t-xl bg-light-surface-container-lowest text-light-on-surface p-0 shadow-[0_-8px_32px_rgba(35,25,23,0.16)]">' +
        '<header class="flex items-center justify-between px-lg py-md border-b border-light-outline-variant/50">' +
          '<div class="flex items-center gap-sm">' +
            '<span id="detail-badge" class="px-sm py-xs rounded-full bg-light-tertiary text-light-on-tertiary font-label text-label-sm">In rotation</span>' +
            '<span id="detail-maker" class="font-label text-label-md text-light-on-surface-variant"></span>' +
          '</div>' +
          '<button id="close-detail-btn" type="button" aria-label="Close specimen details" class="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high">' +
            '<span class="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>' +
          '</button>' +
        '</header>' +
        '<div class="p-lg flex flex-col gap-lg max-h-[663px] overflow-y-auto" data-stitch-vh="max-h-[663px]===max-h-[75vh]">' +
          '<div class="flex gap-md items-center">' +
            '<div id="detail-img-wrap" class="w-24 h-24 rounded-md bg-light-surface-container-low overflow-hidden shrink-0"></div>' +
            '<div class="flex flex-col gap-xs">' +
              '<h2 id="detail-title" class="font-headline text-headline-md text-light-on-surface text-balance"></h2>' +
              '<p id="detail-alloy" class="font-body text-body-md text-light-on-surface-variant"></p>' +
            '</div>' +
          '</div>' +
          '<div class="grid grid-cols-2 gap-sm">' +
            '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Weight</span><span id="detail-weight" class="font-mono text-mono-md tabular-nums text-light-on-surface">—</span></div>' +
            '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Diameter</span><span id="detail-diameter" class="font-mono text-mono-md tabular-nums text-light-on-surface">—</span></div>' +
            '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Mechanism</span><span id="detail-mechanism" class="font-title text-title-sm text-light-on-surface">—</span></div>' +
            '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Length</span><span id="detail-length" class="font-mono text-mono-md tabular-nums text-light-on-surface">—</span></div>' +
          '</div>' +
          '<div class="rounded-md bg-light-surface-container-low p-md flex items-center justify-between gap-md">' +
            '<div class="flex flex-col gap-xs">' +
              '<span class="font-label text-label-sm text-light-on-surface-variant">Installed refill</span>' +
              '<span id="detail-refill" class="font-mono text-mono-md text-light-on-surface">—</span>' +
            '</div>' +
            '<button id="swap-refill-btn" type="button" class="px-md py-sm rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-high"><span>Swap refill</span></button>' +
          '</div>' +
          '<div id="detail-refill-edit" hidden class="flex items-center gap-sm"></div>' +
          '<div class="flex flex-col gap-xs">' +
            '<span class="font-label text-label-sm text-light-on-surface-variant">Collector verdict</span>' +
            '<div role="group" aria-label="Specimen verdict" class="grid grid-cols-3 gap-sm">' +
              '<button type="button" data-verdict="Keeper" class="drawer-verdict-chip inline-flex items-center justify-center px-sm py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-low"><span>Keeper</span></button>' +
              '<button type="button" data-verdict="On the fence" class="drawer-verdict-chip inline-flex items-center justify-center px-sm py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-low"><span>On the fence</span></button>' +
              '<button type="button" data-verdict="Move on" class="drawer-verdict-chip inline-flex items-center justify-center px-sm py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-low"><span>Move on</span></button>' +
            '</div>' +
          '</div>' +
          '<div class="flex flex-col gap-xs">' +
            '<span class="font-label text-label-sm text-light-on-surface-variant">Patina &amp; bench notes</span>' +
            '<p id="detail-notes" class="font-body text-body-md text-light-on-surface text-pretty max-w-prose"></p>' +
          '</div>' +
          '<form id="drawer-release-form" hidden class="rounded-lg bg-light-surface-container-low p-md flex flex-col gap-md border border-light-outline-variant/50">' +
            '<div class="flex items-center justify-between gap-sm">' +
              '<span class="font-title text-title-sm text-light-on-surface">Log sale or trade</span>' +
              '<div class="flex items-center gap-xs">' +
                '<button type="button" data-release-type="sold" aria-pressed="true" class="drawer-release-type px-sm py-xs rounded-full bg-light-secondary text-light-on-secondary border border-light-secondary font-label text-label-sm">Sold</button>' +
                '<button type="button" data-release-type="traded" aria-pressed="false" class="drawer-release-type px-sm py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm">Traded</button>' +
              '</div>' +
            '</div>' +
            '<div id="drawer-sold-row" class="flex items-center gap-sm">' +
              '<input id="drawer-sale-price" type="number" min="0" step="1" placeholder="Sold for ($)" class="w-full rounded-md border border-light-outline-variant bg-light-surface-container-lowest px-md py-sm font-mono text-mono-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
            '</div>' +
            '<div id="drawer-trade-row" hidden class="flex items-center gap-sm">' +
              '<input id="drawer-trade-for" type="text" placeholder="Traded for (e.g. TiBolt)" class="w-full rounded-md border border-light-outline-variant bg-light-surface-container-lowest px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
            '</div>' +
            '<div class="flex items-center justify-end gap-sm">' +
              '<button id="cancel-release-btn" type="button" class="px-md py-xs rounded-full text-light-on-surface-variant font-label text-label-sm hover:bg-light-surface-container">Cancel</button>' +
              '<button type="submit" class="px-md py-xs rounded-full bg-light-primary text-light-on-primary font-label text-label-sm hover:bg-light-primary-container">Record &amp; archive</button>' +
            '</div>' +
          '</form>' +
          '<div class="pt-sm border-t border-light-outline-variant/50 flex flex-col gap-sm">' +
            '<div class="flex items-center gap-sm">' +
              '<button id="toggle-rotation-btn" type="button" class="flex-1 inline-flex items-center justify-center gap-sm py-md px-lg rounded-full bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container"><span>Remove from rotation</span></button>' +
              '<button id="drawer-release-btn" type="button" class="px-md py-md rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-md whitespace-nowrap hover:bg-light-surface-container-high"><span>Sold / Traded</span></button>' +
            '</div>' +
            '<a id="detail-full-link" href="#pen/" class="inline-flex items-center justify-center gap-xs py-xs font-label text-label-md text-light-primary hover:underline rounded-full">' +
              '<span>View full page</span>' +
              '<span class="material-symbols-outlined text-[16px]" aria-hidden="true">arrow_forward</span>' +
            '</a>' +
          '</div>' +
        '</div>' +
      '</dialog>';
  }

  function drawerModel(ctx, pen) {
    var model = ctx.state.model || {};
    var ex = D().extras(pen);
    var archived = DisArchived(pen);
    var inRot = rotationState(pen);
    var verdict = verdictOf(pen);
    var txns = asArr(model.txns).filter(function (t) { return t && t.penId === pen.id; });

    var badge = archived ? (pen.status || 'Archived') : (inRot ? 'In rotation' : (verdict || 'In collection'));

    return {
      id: pen.id,
      maker: pen.maker || '',
      title: pen.model || '',
      alloy: [pen.material, pen.mechanism].filter(Boolean).join(' · ') || '—',
      weight: specVal(pen, ex, 'Weight', 'g'),
      diameter: specVal(pen, ex, 'Diameter', 'mm'),
      mechanism: pen.mechanism || ex['Mechanism'] || '—',
      length: specVal(pen, ex, 'Length', 'mm'),
      refill: refillOf(pen) || '—',
      notes: benchNotesText(pen) || 'No notes yet.',
      verdict: verdict,
      verdictUpdated: verdictUpdated(pen),
      archived: archived,
      inRotation: inRot,
      badge: badge,
      toggleLabel: archived ? 'Restore to roll' : (inRot ? 'Remove from rotation' : 'Add to rotation'),
      photo: {
        id: pen.id,
        photoIds: pen.photoIds,
        officialPhoto: pen.officialPhoto,
        catalogId: pen.catalogId,
        maker: pen.maker,
        model: pen.model,
        material: pen.material
      },
      fullLink: '#pen/' + pen.id,
      canRelease: !archived,
      txns: txns
    };
  }

  function details(ctx, pen) {
    var esc = escOf(ctx);
    var model = ctx.state.model || {};
    var ex = D().extras(pen);
    var txns = asArr(model.txns).filter(function (t) { return t && t.penId === pen.id; });
    var buy = null;
    txns.forEach(function (t) { if (t.type === 'Buy') buy = t; });

    var archived = DisArchived(pen);
    var inRot = rotationState(pen);
    var verdict = verdictOf(pen) || '';
    var updated = verdictUpdated(pen);

    var rotPillClass = (inRot && !archived)
      ? 'px-md py-xs rounded-full bg-light-tertiary text-light-on-tertiary font-label text-label-sm whitespace-nowrap'
      : 'px-md py-xs rounded-full bg-light-surface-container-high text-light-on-surface-variant font-label text-label-sm whitespace-nowrap';

    var acquiredLabel = pen.acquired ? 'Acquired ' + fmtShortDate(pen.acquired) : 'Acquisition date unknown';
    var priceLabel = buy ? money(ctx, Math.abs(Number(buy.lineTotal != null ? buy.lineTotal : buy.amount) || 0)) : '';
    var acquiredPrice = acquiredLabel + (priceLabel ? ' · ' + priceLabel : '');

    var finishBits = [pen.material, pen.variant].filter(Boolean).join(' · ');
    var mechBits = pen.mechanism ? ' · ' + pen.mechanism : '';

    var notes = DnotesList(pen);
    if (!notes.length && pen.notes) notes = [{ date: '', text: pen.notes }];
    var notesHtml = notes.length ? notes.map(function (n) {
      return '<li class="rounded-lg bg-light-surface-container-low p-md flex flex-col gap-xs">' +
        (n.date ? '<span class="font-mono text-mono-sm text-light-on-surface-variant">' + esc(fmtShortDate(n.date)) + '</span>' : '') +
        '<p class="font-body text-body-md text-light-on-surface text-pretty max-w-prose">' + esc(n.text) + '</p>' +
      '</li>';
    }).join('') : '<li class="rounded-lg bg-light-surface-container-low p-md"><p class="font-body text-body-sm text-light-on-surface-variant">No bench notes yet.</p></li>';

    var carry = DcarryLog(ctx, pen);
    var carryHtml = carry.length ? carry.slice().reverse().map(function (c) {
      return '<li class="rounded-md bg-light-surface-container-lowest px-md py-sm border border-light-outline-variant/40 flex items-center justify-between gap-sm">' +
        '<span class="font-body text-body-sm text-light-on-surface">' + esc(c.text) + '</span>' +
        '<span class="font-mono text-mono-sm tabular-nums text-light-on-surface-variant">' + esc(c.date ? fmtShortDate(c.date) : '') + '</span>' +
      '</li>';
    }).join('') : '<li class="rounded-md bg-light-surface-container-lowest px-md py-sm border border-light-outline-variant/40"><span class="font-body text-body-sm text-light-on-surface-variant">No carry entries yet.</span></li>';

    var carryDays = 0;
    asArr(model.usage).forEach(function (u) {
      if (!u) return;
      if (u.penId === pen.id) carryDays += 1;
    });
    var carryCount = carryDays ? carryDays + ' day' + (carryDays === 1 ? '' : 's') + ' total' : carry.length + ' entries';

    var fits = fitsOf(pen);
    var fitsHtml = fits.length ? fits.map(function (f) {
      return '<span class="px-sm py-xs rounded-full bg-light-surface-container text-light-on-surface font-label text-label-sm">' + esc(f) + '</span>';
    }).join('') : '<span class="px-sm py-xs rounded-full bg-light-surface-container text-light-on-surface font-label text-label-sm">Parker G2</span>';

    var verdictChip = function (label) {
      var sel = verdict === label;
      var cls = sel
        ? 'verdict-chip inline-flex items-center justify-center px-md py-sm rounded-full bg-light-secondary text-light-on-secondary border border-light-secondary font-label text-label-md whitespace-nowrap'
        : 'verdict-chip inline-flex items-center justify-center px-md py-sm rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-md whitespace-nowrap hover:bg-light-surface-container-low';
      return '<button type="button" data-verdict="' + esc(label) + '" aria-pressed="' + (sel ? 'true' : 'false') + '" class="' + cls + '"><span>' + esc(label) + '</span></button>';
    };

    var refill = refillOf(pen) || '—';
    var ink = inkOf(pen);
    var clip = clipOf(pen) || '—';

    var html = '' +
      '<div class="min-h-[884px] max-w-md mx-auto bg-light-surface flex flex-col stitch-screen stitch-details" data-stitch-screen="details">' +
        '<header class="sticky top-0 z-20 bg-light-surface border-b border-light-outline-variant/50 px-page-margin py-md flex items-center justify-between gap-md">' +
          '<div class="flex items-center gap-md">' +
            '<a href="#collection" data-go="collection" aria-label="Back to Pen Collection" class="inline-flex items-center justify-center w-10 h-10 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high">' +
              '<span class="material-symbols-outlined text-[20px]" aria-hidden="true">arrow_back</span>' +
            '</a>' +
            '<h1 class="font-headline text-headline-md text-light-on-surface">Specimen Details</h1>' +
          '</div>' +
          '<div class="flex items-center gap-xs">' +
            '<span id="rotation-pill" class="' + rotPillClass + '">' + (archived ? esc(pen.status || 'Archived') : (inRot ? 'In rotation' : 'Not carried')) + '</span>' +
            '<button id="open-edit-btn" type="button" aria-label="Edit specimen details" class="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high">' +
              '<span class="material-symbols-outlined text-[18px]" aria-hidden="true">edit</span>' +
            '</button>' +
          '</div>' +
        '</header>' +
        '<main class="flex-1 px-page-margin py-lg flex flex-col gap-xl">' +
          '<section aria-label="Specimen overview" class="flex flex-col gap-md">' +
            '<article class="rounded-lg bg-light-surface-container-lowest p-md shadow-[0_4px_16px_-4px_rgba(35,25,23,0.08)] border border-light-outline-variant/50 flex flex-col gap-md">' +
              '<div id="spec-img-wrap" class="rounded-md bg-light-surface-container-low overflow-hidden aspect-[4/3]"></div>' +
              '<header class="flex flex-col gap-xs px-xs pb-xs">' +
                '<div class="flex items-center justify-between gap-sm">' +
                  '<span id="spec-maker" class="font-label text-label-md text-light-on-surface-variant">' + esc(pen.maker || '') + '</span>' +
                  '<span id="spec-acquired-price" class="font-mono text-mono-sm tabular-nums text-light-on-surface-variant">' + esc(acquiredPrice) + '</span>' +
                '</div>' +
                '<h2 id="spec-model" class="font-headline text-display-lg-mobile text-light-on-surface text-balance">' + esc(pen.model || '') + '</h2>' +
                '<p id="spec-finish" class="font-body text-body-md text-light-on-surface-variant">' + esc((finishBits || '—') + mechBits) + '</p>' +
                '<div class="pt-xs mt-xs border-t border-light-outline-variant/40 flex items-center justify-between gap-sm">' +
                  '<span class="font-label text-label-sm text-light-on-surface-variant">Provenance</span>' +
                  '<span id="spec-provenance" class="font-body text-body-sm text-light-on-surface">' + esc(provenanceOf(pen, txns)) + '</span>' +
                '</div>' +
              '</header>' +
            '</article>' +
          '</section>' +
          '<section aria-label="Collector verdict" class="flex flex-col gap-md">' +
            '<div class="flex items-baseline justify-between gap-sm">' +
              '<h3 class="font-title text-title-md text-light-on-surface">Collector Verdict</h3>' +
              '<span id="verdict-status" class="font-mono text-mono-sm text-light-on-surface-variant">' + (updated ? 'Updated ' + esc(fmtShortDate(updated)) : 'Not rated') + '</span>' +
            '</div>' +
            '<div role="group" aria-label="Pen verdict" class="grid grid-cols-3 gap-sm">' +
              verdictChip('Keeper') + verdictChip('On the fence') + verdictChip('Move on') +
            '</div>' +
          '</section>' +
          '<section aria-label="Machined specifications" class="flex flex-col gap-md">' +
            '<h3 class="font-title text-title-md text-light-on-surface">Machined Specs</h3>' +
            '<div class="grid grid-cols-3 gap-sm">' +
              '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Weight</span><span id="spec-weight" class="font-mono text-mono-md tabular-nums text-light-on-surface">' + esc(specVal(pen, ex, 'Weight', 'g')) + '</span></div>' +
              '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Diameter</span><span id="spec-diameter" class="font-mono text-mono-md tabular-nums text-light-on-surface">' + esc(specVal(pen, ex, 'Diameter', 'mm')) + '</span></div>' +
              '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Length</span><span id="spec-length" class="font-mono text-mono-md tabular-nums text-light-on-surface">' + esc(specVal(pen, ex, 'Length', 'mm')) + '</span></div>' +
            '</div>' +
            '<div class="grid grid-cols-2 gap-sm">' +
              '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Mechanism</span><span id="spec-mechanism" class="font-title text-title-sm text-light-on-surface">' + esc(pen.mechanism || '—') + '</span></div>' +
              '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Clip</span><span id="spec-clip" class="font-title text-title-sm text-light-on-surface">' + esc(clip) + '</span></div>' +
            '</div>' +
          '</section>' +
          '<section aria-label="Refill setup" class="flex flex-col gap-md">' +
            '<h3 class="font-title text-title-md text-light-on-surface">Refill &amp; Ink</h3>' +
            '<div class="rounded-lg bg-light-surface-container-lowest p-lg border border-light-outline-variant/50 flex flex-col gap-md">' +
              '<div class="flex items-center justify-between gap-md">' +
                '<div class="flex flex-col gap-xs">' +
                  '<span class="font-label text-label-sm text-light-on-surface-variant">Currently installed</span>' +
                  '<span id="current-refill" class="font-mono text-mono-md text-light-on-surface">' + esc(refill) + '</span>' +
                  '<span id="current-ink" class="font-body text-body-sm text-light-on-surface-variant">' + esc(ink || 'Ink not recorded') + '</span>' +
                '</div>' +
                '<button id="swap-refill-btn" type="button" class="px-md py-sm rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-high"><span>Swap refill</span></button>' +
              '</div>' +
              '<div id="detail-refill-edit" hidden class="flex flex-col gap-sm"></div>' +
              '<div class="pt-sm border-t border-light-outline-variant/40 flex items-center gap-xs flex-wrap">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant mr-xs">Fits:</span>' +
                fitsHtml +
              '</div>' +
            '</div>' +
          '</section>' +
          '<section aria-label="Patina and bench notes" class="flex flex-col gap-md">' +
            '<div class="flex items-baseline justify-between gap-sm">' +
              '<h3 class="font-title text-title-md text-light-on-surface">Patina &amp; Bench Notes</h3>' +
              '<span id="notes-count" class="font-mono text-mono-sm tabular-nums text-light-on-surface-variant">' + notes.length + ' entr' + (notes.length === 1 ? 'y' : 'ies') + '</span>' +
            '</div>' +
            '<form id="add-note-form" class="flex items-center gap-sm">' +
              '<input id="note-input" type="text" placeholder="Jot a quick thought as it breaks in..." aria-label="Add a quick note" class="flex-1 rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-md py-sm font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:ring-light-primary">' +
              '<button type="submit" class="px-md py-sm rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-high"><span>Add note</span></button>' +
            '</form>' +
            '<ul id="notes-list" class="flex flex-col gap-sm">' + notesHtml + '</ul>' +
          '</section>' +
          '<section aria-label="Carry history" class="flex flex-col gap-md">' +
            '<div class="flex items-baseline justify-between">' +
              '<h3 class="font-title text-title-md text-light-on-surface">Carry Log</h3>' +
              '<span id="carry-count" class="font-mono text-mono-sm tabular-nums text-light-on-surface-variant">' + esc(carryCount) + '</span>' +
            '</div>' +
            '<ul id="carry-log-list" class="flex flex-col gap-sm">' + carryHtml + '</ul>' +
          '</section>' +
          '<div class="pt-sm pb-lg flex items-center gap-sm">' +
            '<button id="toggle-carry-btn" type="button" class="flex-1 inline-flex items-center justify-center gap-sm px-lg py-md rounded-full bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container active:scale-[0.98]"><span>' + (archived ? 'Restore to roll' : (inRot ? 'Remove from rotation' : 'Add to rotation')) + '</span></button>' +
            (archived ? '' : '<button id="open-release-btn" type="button" class="inline-flex items-center justify-center px-lg py-md rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-lg whitespace-nowrap hover:bg-light-surface-container-high"><span>Sold / Traded</span></button>') +
          '</div>' +
        '</main>' +
        releaseDrawerHtml(ctx, pen) +
        editDrawerHtml(ctx, pen) +
      '</div>';

    return html;
  }

  function releaseDrawerHtml(ctx, pen) {
    var esc = escOf(ctx);
    return '' +
      '<dialog id="release-drawer" aria-labelledby="release-drawer-title" class="w-full max-w-md m-auto mb-0 rounded-t-xl bg-light-surface-container-lowest text-light-on-surface p-0 shadow-[0_-8px_32px_rgba(35,25,23,0.16)]">' +
        '<header class="flex items-center justify-between px-lg py-md border-b border-light-outline-variant/50">' +
          '<h2 id="release-drawer-title" class="font-title text-title-md text-light-on-surface">Log sale or trade</h2>' +
          '<button id="close-release-btn" type="button" aria-label="Close sale or trade form" class="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high"><span class="material-symbols-outlined text-[18px]" aria-hidden="true">close</span></button>' +
        '</header>' +
        '<form id="release-form" class="p-lg flex flex-col gap-md">' +
          '<div role="group" aria-label="Outcome type" class="grid grid-cols-2 gap-sm">' +
            '<button type="button" data-release-type="sold" aria-pressed="true" class="release-type-btn px-md py-sm rounded-full bg-light-secondary text-light-on-secondary border border-light-secondary font-label text-label-md"><span>Sold</span></button>' +
            '<button type="button" data-release-type="traded" aria-pressed="false" class="release-type-btn px-md py-sm rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-md hover:bg-light-surface-container-low"><span>Traded</span></button>' +
          '</div>' +
          '<div id="sold-fields" class="grid grid-cols-2 gap-md">' +
            '<label class="flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Recovered (' + esc(window.MPCurrency && window.MPCurrency.symbol ? window.MPCurrency.symbol(window.MPCurrency.defaultCode ? window.MPCurrency.defaultCode() : 'USD') : '$') + ')</span>' +
              '<input id="sale-price-input" type="number" min="0" step="1" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm font-mono text-mono-md text-light-on-surface focus:border-light-primary focus:ring-light-primary"></label>' +
            '<label class="flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">When</span>' +
              '<select id="sale-when-select" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
                '<option value="Today">Today</option><option value="This week">This week</option><option value="Last month">Last month</option></select></label>' +
          '</div>' +
          '<div id="trade-fields" hidden class="flex flex-col gap-md">' +
            '<label class="flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Traded for</span>' +
              '<input id="trade-for-input" type="text" placeholder="e.g. Fellhoelter TiBolt" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary"></label>' +
          '</div>' +
          '<button type="submit" class="mt-sm w-full inline-flex items-center justify-center py-md px-xl rounded-full bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container"><span>Record &amp; archive</span></button>' +
        '</form>' +
      '</dialog>';
  }

  function editDrawerHtml(ctx, pen) {
    var esc = escOf(ctx);
    var ex = D().extras(pen);
    var model = ctx.state.model || {};
    var buy = null;
    asArr(model.txns).forEach(function (t) { if (t && t.penId === pen.id && t.type === 'Buy') buy = t; });
    var price = buy && buy.amount != null ? buy.amount : (pen.landedCost != null ? pen.landedCost : '');
    var seller = buy && buy.counterparty ? buy.counterparty : pick(pen, ex, ['Seller', 'Provenance']);
    var sym = window.MPCurrency && window.MPCurrency.symbol ? window.MPCurrency.symbol(window.MPCurrency.defaultCode ? window.MPCurrency.defaultCode() : 'USD') : '$';

    return '' +
      '<dialog id="edit-drawer" aria-labelledby="edit-drawer-title" class="w-full max-w-md m-auto mb-0 rounded-t-xl bg-light-surface-container-lowest text-light-on-surface p-0 shadow-[0_-8px_32px_rgba(35,25,23,0.16)]">' +
        '<header class="flex items-center justify-between px-lg py-md border-b border-light-outline-variant/50">' +
          '<h2 id="edit-drawer-title" class="font-title text-title-md text-light-on-surface">Edit specs &amp; provenance</h2>' +
          '<button id="close-edit-btn" type="button" aria-label="Close edit drawer" class="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high"><span class="material-symbols-outlined text-[18px]" aria-hidden="true">close</span></button>' +
        '</header>' +
        '<form id="edit-form" class="p-lg flex flex-col gap-md">' +
          '<div class="grid grid-cols-2 gap-sm">' +
            '<label class="flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Maker</span><input id="edit-maker" type="text" value="' + esc(pen.maker || '') + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary"></label>' +
            '<label class="flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Model</span><input id="edit-model" type="text" value="' + esc(pen.model || '') + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary"></label>' +
          '</div>' +
          '<div class="grid grid-cols-2 gap-sm">' +
            '<label class="flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Finish</span><input id="edit-finish" type="text" value="' + esc(pen.variant || '') + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary"></label>' +
            '<label class="flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Material</span><input id="edit-material" type="text" value="' + esc(pen.material || '') + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary"></label>' +
          '</div>' +
          '<div class="grid grid-cols-2 gap-sm">' +
            '<label class="flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Price (' + esc(sym) + ')</span><input id="edit-price" type="number" min="0" step="1" value="' + esc(price) + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm font-mono text-mono-md text-light-on-surface focus:border-light-primary focus:ring-light-primary"></label>' +
            '<label class="flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Mechanism</span><input id="edit-mechanism" type="text" value="' + esc(pen.mechanism || '') + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary"></label>' +
          '</div>' +
          '<div class="grid grid-cols-3 gap-sm">' +
            '<label class="flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Weight</span><input id="edit-weight" type="text" value="' + esc(ex['Weight'] || '') + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm font-mono text-mono-md text-light-on-surface focus:border-light-primary focus:ring-light-primary"></label>' +
            '<label class="flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Diameter</span><input id="edit-diameter" type="text" value="' + esc(ex['Diameter'] || '') + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm font-mono text-mono-md text-light-on-surface focus:border-light-primary focus:ring-light-primary"></label>' +
            '<label class="flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Length</span><input id="edit-length" type="text" value="' + esc(ex['Length'] || '') + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm font-mono text-mono-md text-light-on-surface focus:border-light-primary focus:ring-light-primary"></label>' +
          '</div>' +
          '<div class="grid grid-cols-2 gap-sm">' +
            '<label class="flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Clip</span><input id="edit-clip" type="text" value="' + esc(ex['Clip'] || '') + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary"></label>' +
            '<label class="flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Provenance / seller</span><input id="edit-provenance" type="text" value="' + esc(seller || '') + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary"></label>' +
          '</div>' +
          '<label class="flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Notes</span><textarea id="edit-notes" rows="2" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' + esc(pen.notes || '') + '</textarea></label>' +
          '<div class="flex items-center justify-between gap-sm rounded-md bg-light-surface-container-low p-md">' +
            '<span class="font-label text-label-sm text-light-on-surface-variant">Specimen photo</span>' +
            '<label class="inline-flex items-center gap-xs px-md py-xs rounded-full bg-light-surface-container text-light-on-surface font-label text-label-sm cursor-pointer hover:bg-light-surface-container-high">' +
              '<span class="material-symbols-outlined text-[16px]" aria-hidden="true">photo_camera</span><span>Change photo</span>' +
              '<input id="edit-photo-input" type="file" accept="image/*" class="sr-only">' +
            '</label>' +
          '</div>' +
          '<button type="submit" class="mt-sm w-full inline-flex items-center justify-center py-md px-xl rounded-full bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container"><span>Save changes</span></button>' +
        '</form>' +
      '</dialog>';
  }

  // ------------------------------------------------------------------
  // spending screen
  // ------------------------------------------------------------------
  function spending(ctx, uiState) {
    var esc = escOf(ctx);
    var model = ctx.state.model || {};
    var totals = model.totals || {};
    var txns = asArr(model.txns);
    var groups = Dbreakdown(ctx);
    var tab = uiState.spendTab || 'all';
    var mode = uiState.spendMode || 'spend';

    var shown = groups.filter(function (g) {
      if (tab === 'all') return true;
      if (tab === 'makers') return g.key.indexOf('maker:') === 0;
      if (tab === 'alloys') return g.key.indexOf('alloy:') === 0;
      return true;
    });

    var maxSpent = 0;
    shown.forEach(function (g) { if (g.spent > maxSpent) maxSpent = g.spent; });

    var rowsHtml = shown.length ? shown.map(function (g) {
      var val = mode === 'spend' ? money(ctx, g.spent) : String(g.count);
      var width = mode === 'spend' && maxSpent > 0 ? Math.max(4, Math.round((g.spent / maxSpent) * 100)) : 100;
      return '<button type="button" data-breakdown-key="' + esc(g.key) + '" class="w-full text-left rounded-lg bg-light-surface-container-lowest p-md border border-light-outline-variant/50 flex flex-col gap-sm hover:bg-light-surface-container-low">' +
        '<div class="flex items-center justify-between gap-sm">' +
          '<span class="font-label text-label-md text-light-on-surface">' + esc(g.label) + '</span>' +
          '<span class="font-mono text-mono-md tabular-nums text-light-on-surface">' + esc(val) + '</span>' +
        '</div>' +
        '<div class="h-2 rounded-full bg-light-surface-container overflow-hidden"><div class="h-full rounded-full bg-light-primary" style="width:' + width + '%"></div></div>' +
      '</button>';
    }).join('') : '<div class="rounded-lg bg-light-surface-container-low p-lg text-center font-body text-body-sm text-light-on-surface-variant">No spending recorded yet.</div>';

    var buyTxns = txns.filter(function (t) { return t.type === 'Buy' || t.type === 'Trade In' || t.type === 'Upgrade/Part'; });
    var saleTxns = txns.filter(function (t) { return t.type === 'Sell' || t.type === 'Trade Out' || t.type === 'Refund'; });

    var acqHtml = buyTxns.length ? buyTxns.slice().reverse().map(function (t) {
      var pen = findModelPen(ctx, t.penId);
      var label = pen ? ((pen.maker || '') + ' ' + (pen.model || '')).trim() : (t.counterparty || 'Unknown pen');
      var amt = t.lineTotal != null ? t.lineTotal : t.amount;
      return '<button type="button" data-open-pen="' + esc(t.penId || '') + '" class="w-full text-left rounded-md bg-light-surface-container-lowest px-md py-sm border border-light-outline-variant/40 flex items-center justify-between gap-sm hover:bg-light-surface-container-low">' +
        '<span class="flex flex-col"><span class="font-body text-body-sm text-light-on-surface">' + esc(label) + '</span><span class="font-mono text-mono-sm text-light-on-surface-variant">' + esc(t.date || '') + '</span></span>' +
        '<span class="font-mono text-mono-sm tabular-nums text-light-on-surface">' + esc(money(ctx, Math.abs(Number(amt) || 0))) + '</span>' +
      '</button>';
    }).join('') : '<div class="font-body text-body-sm text-light-on-surface-variant">No acquisitions yet.</div>';

    var salesHtml = saleTxns.length ? saleTxns.slice().reverse().map(function (t) {
      var pen = findModelPen(ctx, t.penId);
      var label = pen ? ((pen.maker || '') + ' ' + (pen.model || '')).trim() : (t.counterparty || 'Unknown pen');
      var amt = t.lineTotal != null ? t.lineTotal : t.amount;
      return '<button type="button" data-open-pen="' + esc(t.penId || '') + '" class="w-full text-left rounded-md bg-light-surface-container-lowest px-md py-sm border border-light-outline-variant/40 flex items-center justify-between gap-sm hover:bg-light-surface-container-low">' +
        '<span class="flex flex-col"><span class="font-body text-body-sm text-light-on-surface">' + esc(label) + '</span><span class="font-mono text-mono-sm text-light-on-surface-variant">' + esc(t.type) + (t.date ? ' · ' + esc(t.date) : '') + '</span></span>' +
        '<span class="font-mono text-mono-sm tabular-nums text-light-on-surface">' + esc(money(ctx, Math.abs(Number(amt) || 0))) + '</span>' +
      '</button>';
    }).join('') : '<div class="font-body text-body-sm text-light-on-surface-variant">No sales yet.</div>';

    var tabBtn = function (key, label) {
      var active = tab === key;
      var cls = active
        ? 'inline-flex items-center px-md py-xs rounded-full bg-light-secondary text-light-on-secondary border border-light-secondary font-label text-label-sm whitespace-nowrap'
        : 'inline-flex items-center px-md py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-low';
      return '<button type="button" data-spend-tab="' + key + '" aria-pressed="' + (active ? 'true' : 'false') + '" class="' + cls + '">' + label + '</button>';
    };
    var modeBtn = function (key, label) {
      var active = mode === key;
      var cls = active
        ? 'inline-flex items-center px-md py-xs rounded-full bg-light-secondary text-light-on-secondary border border-light-secondary font-label text-label-sm whitespace-nowrap'
        : 'inline-flex items-center px-md py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-low';
      return '<button type="button" data-spend-mode="' + key + '" aria-pressed="' + (active ? 'true' : 'false') + '" class="' + cls + '">' + label + '</button>';
    };

    return '' +
      '<div class="min-h-[884px] max-w-md mx-auto bg-light-surface flex flex-col stitch-screen" data-stitch-screen="spending">' +
        '<header class="sticky top-0 z-20 bg-light-surface border-b border-light-outline-variant/50 px-page-margin py-md flex items-center justify-between gap-md">' +
          '<div class="flex items-center gap-md">' +
            '<a href="#collection" data-go="collection" aria-label="Back to Pen Collection" class="inline-flex items-center justify-center w-10 h-10 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high">' +
              '<span class="material-symbols-outlined text-[20px]" aria-hidden="true">arrow_back</span>' +
            '</a>' +
            '<h1 class="font-headline text-headline-md text-light-on-surface">Spending</h1>' +
          '</div>' +
          '<span class="font-label text-label-sm text-light-on-surface-variant">Breakdown</span>' +
        '</header>' +
        '<main class="flex-1 px-page-margin py-lg flex flex-col gap-xl">' +
          '<section aria-label="Totals" class="grid grid-cols-2 gap-sm">' +
            '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Total spent</span><span class="font-mono text-mono-md tabular-nums text-light-on-surface">' + esc(money(ctx, totals.totalSpent || 0)) + '</span></div>' +
            '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Cash in</span><span class="font-mono text-mono-md tabular-nums text-light-on-surface">' + esc(money(ctx, totals.cashIn || 0)) + '</span></div>' +
            '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Net cash</span><span class="font-mono text-mono-md tabular-nums text-light-on-surface">' + esc(money(ctx, totals.netCash || 0)) + '</span></div>' +
            '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs"><span class="font-label text-label-sm text-light-on-surface-variant">Realized P/L</span><span class="font-mono text-mono-md tabular-nums text-light-on-surface">' + esc(money(ctx, totals.realizedPL || 0)) + '</span></div>' +
          '</section>' +
          '<section aria-label="Breakdown" class="flex flex-col gap-md">' +
            '<div class="flex items-center justify-between gap-sm flex-wrap">' +
              '<div class="flex items-center gap-xs flex-wrap">' + tabBtn('all', 'All') + tabBtn('makers', 'Makers') + tabBtn('alloys', 'Alloys') + '</div>' +
              '<div class="flex items-center gap-xs">' + modeBtn('spend', 'Spend') + modeBtn('count', 'Count') + '</div>' +
            '</div>' +
            '<div class="flex flex-col gap-sm">' + rowsHtml + '</div>' +
          '</section>' +
          '<section aria-label="Acquisitions" class="flex flex-col gap-md">' +
            '<h3 class="font-title text-title-md text-light-on-surface">Acquisitions</h3>' +
            '<div class="flex flex-col gap-sm">' + acqHtml + '</div>' +
          '</section>' +
          '<section aria-label="Sales" class="flex flex-col gap-md">' +
            '<h3 class="font-title text-title-md text-light-on-surface">Sales &amp; Trades</h3>' +
            '<div class="flex flex-col gap-sm">' + salesHtml + '</div>' +
          '</section>' +
        '</main>' +
      '</div>';
  }

  function pensSheet(ctx, title, pens) {
    var esc = escOf(ctx);
    var items = asArr(pens).map(function (pen) {
      if (!pen) return '';
      return '<button type="button" data-open-pen="' + esc(pen.id) + '" class="w-full text-left rounded-md bg-light-surface-container-lowest px-md py-sm border border-light-outline-variant/40 flex items-center justify-between gap-sm hover:bg-light-surface-container-low">' +
        '<span class="flex flex-col"><span class="font-body text-body-sm text-light-on-surface">' + esc(((pen.maker || '') + ' ' + (pen.model || '')).trim()) + '</span><span class="font-label text-label-sm text-light-on-surface-variant">' + esc(pen.material || '') + '</span></span>' +
        '<span class="font-mono text-mono-sm tabular-nums text-light-on-surface">' + esc(pen.landedCost != null ? money(ctx, pen.landedCost) : '') + '</span>' +
      '</button>';
    }).join('');

    return '<dialog id="pens-sheet" class="w-full max-w-md m-auto mb-0 rounded-t-xl bg-light-surface-container-lowest text-light-on-surface p-0 shadow-[0_-8px_32px_rgba(35,25,23,0.16)]">' +
      '<header class="flex items-center justify-between px-lg py-md border-b border-light-outline-variant/50">' +
        '<h2 class="font-title text-title-md text-light-on-surface">' + esc(title || 'Specimens') + '</h2>' +
        '<button id="close-pens-sheet-btn" type="button" aria-label="Close" class="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high"><span class="material-symbols-outlined text-[18px]" aria-hidden="true">close</span></button>' +
      '</header>' +
      '<div class="p-lg flex flex-col gap-sm max-h-[663px] overflow-y-auto">' + (items || '<div class="font-body text-body-sm text-light-on-surface-variant">No specimens.</div>') + '</div>' +
    '</dialog>';
  }

  var OWN_VIEWS = window.MPStitchViews = VIEWS || {
    collection: collection,
    filterPens: filterPens,
    drawerModel: drawerModel,
    details: details,
    spending: spending,
    pensSheet: pensSheet
  };

  function legacyBackBar() {
    return '<div class="sticky top-0 z-30 bg-light-surface border-b border-light-outline-variant/50 px-page-margin py-md stitch-legacy-bar">' +
      '<button type="button" data-go="collection" class="inline-flex items-center gap-xs font-label text-label-md text-light-on-surface hover:text-light-primary">' +
        '<span class="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_back</span>' +
        '<span>Pen Roll</span>' +
      '</button>' +
    '</div>';
  }

  // ------------------------------------------------------------------
  // render entry
  // ------------------------------------------------------------------
  function viewFromState(state) {
    var view = state && state.view ? state.view : 'dashboard';
    if (view === 'pen') return 'details';
    if (view === 'add') return 'add';
    if (view === 'recap' || view === 'empty') return 'collection';
    if (view === 'dashboard' || view === 'pens' || view === 'usage' || view === 'log') return 'collection';
    return view;
  }

  function vui() {
    var so = SORT_LABELS_ID[Number(ui.sort) || 0] || 'newest';
    return { filter: ui.filter || 'all', sort: so, query: ui.q || '', by: ui.spendBy || 'alloy', mode: ui.spendMode || 'spend' };
  }
  var SORT_LABELS_ID = ['newest', 'price', 'keepers'];

  function afterRender(ctx) {
    try {
      var root = ctx && ctx.root ? ctx.root() : document.getElementById('mc-app');
      if (!root) return;
      if (!ctx.esc) ctx.esc = escOf(ctx);

      bindOnce(ctx);

      var state = ctx.state || {};
      var body = document.body;
      if (body) body.classList.add('stitch-on');

      var view = viewFromState(state);

      // Hide old header/nav
      qsa('.mc-header, header.site-header, #mc-nav').forEach(function (n) {
        n.style.display = 'none';
      });

      if (state.view === 'signedout' || state.loading || state.error || state.signedIn === false) {
        root.classList.add('stitch-legacy');
        wrapLegacy(ctx, root);
        finish(ctx, root);
        lastView = 'legacy';
        return;
      }

      if (view === 'wishlist' || view === 'settings') {
        root.classList.add('stitch-legacy');
        wrapLegacy(ctx, root);
        finish(ctx, root);
        lastView = view;
        return;
      }

      root.classList.remove('stitch-legacy');

      if (view === 'collection') {
        root.innerHTML = (VIEWS || OWN_VIEWS).collection(ctx, vui());
        populateGrid(ctx, root);
        bindCollection(ctx, root);
        lastView = 'collection';
      } else if (view === 'details') {
        var pen = findModelPen(ctx, state.penId);
        if (!pen) {
          if (window.location.hash !== '#collection') location.hash = '#collection';
          else ctx.render();
          return;
        }
        root.innerHTML = (VIEWS || OWN_VIEWS).details(ctx, pen);
        bindDetails(ctx, root, pen);
        lastView = 'details';
        lastPenId = pen.id;
      } else if (view === 'spending') {
        root.innerHTML = (VIEWS || OWN_VIEWS).spending(ctx, vui());
        /* spending uses delegated handlers */
        lastView = 'spending';
      } else if (view === 'add') {
        var form = root.querySelector('#mc-pen-form');
        if (!form) {
          // existing form might not be present (e.g. error) -> leave old UI
          root.classList.add('stitch-legacy');
          wrapLegacy(ctx, root);
          finish(ctx, root);
          lastView = 'legacy';
          return;
        }
        try {
          decorateAddScreen(ctx, root, form);
          tidyAddScreen(form);
        } catch (err) {
          console.error('stitch add decorate failed', err);
        }
        lastView = 'add';
      } else {
        root.innerHTML = (VIEWS || OWN_VIEWS).collection(ctx, vui());
        populateGrid(ctx, root);
        bindCollection(ctx, root);
        lastView = 'collection';
      }

      // handle pending add-screen extras (venue/rotation/fields) after save navigation
      if (view === 'details' && pendingAddSave && pendingAddSave.done) {
        var pid = state.penId;
        if (pendingAddSave.newIds.indexOf(pid) >= 0) {
          applyPendingAddExtras(ctx, pid);
        }
        pendingAddSave = null;
      }

      finish(ctx, root);
    } catch (e) {
      console.error('Stitch render failed', e);
      try {
        if (ctx && ctx.root) ctx.root().classList.add('stitch-legacy');
      } catch (e2) {}
    }
  }

  function finish(ctx, root) {
    if (ctx && ctx.watch) {
      try { ctx.watch(root); } catch (e) {}
    }
    // remove duplicate dialogs appended to body from previous renders
    qsa('dialog.stitch-body-dialog').forEach(function (d) { d.remove(); });
  }

  function wrapLegacy(ctx, root) {
    qsa('.stitch-legacy-bar', root).forEach(function (n) { n.remove(); });
    if (!root.querySelector('.stitch-legacy-bar')) {
      var bar = document.createElement('div');
      bar.innerHTML = legacyBackBar();
      var node = bar.firstChild;
      root.insertBefore(node, root.firstChild);
      if (ctx && ctx.watch) { try { ctx.watch(node); } catch (e) {} }
    }
  }

  // ------------------------------------------------------------------
  // collection binding
  // ------------------------------------------------------------------
  function populateGrid(ctx, root) {
    var grid = root.querySelector('#pen-grid');
    if (!grid) return;
    var list;
    if (VIEWS && VIEWS.collection) {
      var tmp = document.createElement('div');
      tmp.innerHTML = VIEWS.collection(ctx, vui());
      var g2 = tmp.querySelector('#pen-grid');
      list = VIEWS.filterPens ? VIEWS.filterPens(ctx, vui()) : [];
      grid.innerHTML = g2 ? g2.innerHTML : '';
    } else {
      list = filterPens(ctx, ui);
      grid.innerHTML = list.map(function (p) { return cardHtml(ctx, p); }).join('');
    }

    var count = root.querySelector('#visible-count');
    if (count) count.textContent = list.length + ' shown';

    var heading = root.querySelector('#grid-heading');
    if (heading) heading.textContent = ui.filter === 'archived' ? 'Sold & Traded' : 'All Specimens';

    var empty = root.querySelector('#empty-state');
    if (empty) empty.hidden = list.length > 0;

    var sum = root.querySelector('#collection-summary');
    if (sum) {
      var model = ctx.state.model || {};
      var owned = asArr(model.pens).filter(function (p) { return !DisArchived(p); });
      var carried = owned.filter(function (p) { return rotationState(p); }).length;
      var s = owned.length + ' pen' + (owned.length === 1 ? '' : 's') + ' · ' + carried + ' carried';
      if (model.totals && model.totals.totalSpent != null) s += ' · ' + money(ctx, model.totals.totalSpent);
      sum.textContent = s;
    }

    if (ctx.watch) { try { ctx.watch(grid); } catch (e) {} }
  }

  function bindCollection(ctx, root) {
    var search = root.querySelector('#search-input');
    var clear = root.querySelector('#clear-search-btn');
    if (search) {
      search.addEventListener('input', function () {
        ui.q = search.value;
        saveUi();
        populateGrid(ctx, root);
        if (clear) clear.hidden = !search.value;
      });
    }
    if (clear) {
      clear.addEventListener('click', function () {
        if (search) { search.value = ''; search.focus(); }
        ui.q = '';
        saveUi();
        populateGrid(ctx, root);
        clear.hidden = true;
      });
    }

    qsa('.filter-chip', root).forEach(function (chip) {
      chip.addEventListener('click', function () {
        ui.filter = chip.getAttribute('data-filter') || 'all';
        saveUi();
        qsa('.filter-chip', root).forEach(function (c) {
          var active = c === chip;
          c.setAttribute('aria-pressed', active ? 'true' : 'false');
          c.className = active
            ? 'filter-chip inline-flex items-center gap-xs px-lg py-sm rounded-full bg-light-secondary text-light-on-secondary border border-light-secondary font-label text-label-md whitespace-nowrap'
            : 'filter-chip inline-flex items-center gap-xs px-lg py-sm rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-md whitespace-nowrap hover:bg-light-surface-container-low';
        });
        populateGrid(ctx, root);
      });
    });

    var sortBtn = root.querySelector('#sort-toggle-btn');
    if (sortBtn) {
      sortBtn.addEventListener('click', function () {
        ui.sort = (Number(ui.sort) + 1) % 3;
        saveUi();
        var lbl = root.querySelector('#sort-label');
        if (lbl) lbl.textContent = SORT_LABELS[ui.sort];
        populateGrid(ctx, root);
      });
    }

    var menuBtn = root.querySelector('#stitch-menu-btn');
    if (menuBtn) {
      menuBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var existing = document.getElementById('stitch-menu-pop');
        if (existing) { existing.remove(); return; }
        var links = {};
        try { links = ctx.api().links ? ctx.api().links() : {}; } catch (e) {}

        var items = [];
        items.push({ label: 'Settings', hash: '#settings' });
        items.push({ label: 'Wishlist', hash: '#wishlist' });
        if (links && links.sheetUrl && !ctx.state.demo) {
          items.push({ label: 'Open Google Sheet', url: links.sheetUrl });
        }

        var pop = el('div', { id: 'stitch-menu-pop', class: 'fixed z-50 mt-2 rounded-lg bg-light-surface-container-lowest shadow border border-light-outline-variant/50 p-sm flex flex-col min-w-[11rem]', style: 'top:' + (menuBtn.getBoundingClientRect().bottom + 6) + 'px;right:' + Math.max(12, window.innerWidth - menuBtn.getBoundingClientRect().right) + 'px' });

        items.forEach(function (it) {
          var b;
          if (it.url) {
            b = el('a', { href: it.url, target: '_blank', rel: 'noopener', class: 'px-md py-sm rounded-md font-label text-label-md text-light-on-surface hover:bg-light-surface-container flex items-center gap-xs' }, [it.label]);
          } else {
            b = el('button', { type: 'button', class: 'px-md py-sm rounded-md font-label text-label-md text-light-on-surface hover:bg-light-surface-container text-left flex items-center gap-xs', 'data-go': it.hash.replace('#', '') }, [it.label]);
            b.addEventListener('click', function () {
              pop.remove();
              location.hash = it.hash;
            });
          }
          b.textContent = it.label;
          pop.appendChild(b);
        });

        document.body.appendChild(pop);
        setTimeout(function () {
          function close(e) {
            if (!pop.contains(e.target) && e.target !== menuBtn) {
              pop.remove();
              document.removeEventListener('click', close, true);
            }
          }
          document.addEventListener('click', close, true);
        }, 0);
      });
    }
  }

  // ------------------------------------------------------------------
  // drawer open
  // ------------------------------------------------------------------
  function openDrawer(ctx, root, penId) {
    var pen = findModelPen(ctx, penId);
    if (!pen) return;
    var drawer = root.querySelector('#detail-drawer');
    if (!drawer) return;
    var dm = (VIEWS && VIEWS.drawerModel ? VIEWS.drawerModel : drawerModel)(ctx, pen);

    setText(drawer, '#detail-maker', dm.maker);
    setText(drawer, '#detail-title', dm.title);
    setText(drawer, '#detail-alloy', dm.alloy);
    setText(drawer, '#detail-weight', dm.weight);
    setText(drawer, '#detail-diameter', dm.diameter);
    setText(drawer, '#detail-mechanism', dm.mechanism);
    setText(drawer, '#detail-length', dm.length);
    setText(drawer, '#detail-refill', dm.refill);
    setText(drawer, '#detail-notes', dm.notes);
    setText(drawer, '#detail-badge', dm.badge);

    var badge = drawer.querySelector('#detail-badge');
    if (badge) {
      badge.className = dm.archived
        ? 'px-sm py-xs rounded-full bg-light-surface-container-high text-light-on-surface-variant font-label text-label-sm'
        : (dm.inRotation ? 'px-sm py-xs rounded-full bg-light-tertiary text-light-on-tertiary font-label text-label-sm' : 'px-sm py-xs rounded-full bg-light-surface-container text-light-on-surface font-label text-label-sm');
    }

    // photo
    var imgWrap = drawer.querySelector('#detail-img-wrap');
    if (imgWrap) {
      var img = imgWrap.querySelector('#detail-img');
      if (img && ctx.photo) {
        // current structure may include img; set src if returned looks like url
        img.removeAttribute('src');
      }
      imgWrap.innerHTML = ctx.photo ? ctx.photo(dm.photo) : '';
      if (ctx.watch) { try { ctx.watch(imgWrap); } catch (e) {} }
    }

    // verdict chips
    qsa('.drawer-verdict-chip', drawer).forEach(function (c) {
      var sel = c.getAttribute('data-verdict') === dm.verdict;
      c.className = sel
        ? 'drawer-verdict-chip inline-flex items-center justify-center px-sm py-xs rounded-full bg-light-secondary text-light-on-secondary border border-light-secondary font-label text-label-sm whitespace-nowrap'
        : 'drawer-verdict-chip inline-flex items-center justify-center px-sm py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-low';
      c.setAttribute('aria-pressed', sel ? 'true' : 'false');
    });

    var toggle = drawer.querySelector('#toggle-rotation-btn span');
    if (toggle) toggle.textContent = dm.toggleLabel;

    var relBtn = drawer.querySelector('#drawer-release-btn');
    if (relBtn) relBtn.hidden = !dm.canRelease;

    var relForm = drawer.querySelector('#drawer-release-form');
    if (relForm) relForm.hidden = true;

    var full = drawer.querySelector('#detail-full-link');
    if (full) {
      full.setAttribute('href', '#' + 'pen/' + pen.id);
      full.dataset.go = 'pen/' + pen.id;
    }

    drawer.dataset.penId = pen.id;
    drawer.dataset.releaseType = 'sold';

    // reset refill edit
    var refEdit = drawer.querySelector('#detail-refill-edit');
    if (refEdit) { refEdit.hidden = true; refEdit.innerHTML = ''; }

    if (drawer.showModal) {
      try { drawer.showModal(); } catch (e) {}
    } else {
      drawer.setAttribute('open', '');
    }
  }

  function setText(root, sel, txt) {
    var n = root.querySelector(sel);
    if (n) n.textContent = txt == null ? '' : txt;
  }

  // ------------------------------------------------------------------
  // details binding
  // ------------------------------------------------------------------
  function bindDetails(ctx, root, pen) {
    // photo
    var wrap = root.querySelector('#spec-img-wrap');
    if (wrap && ctx.photo) {
      wrap.innerHTML = ctx.photo({
        id: pen.id, photoIds: pen.photoIds, officialPhoto: pen.officialPhoto,
        catalogId: pen.catalogId, maker: pen.maker, model: pen.model, material: pen.material
      });
    }

    // refill edit
    var refEdit = root.querySelector('#detail-refill-edit');
    var swapBtn = root.querySelector('#swap-refill-btn');
    if (swapBtn) {
      swapBtn.addEventListener('click', function () {
        if (!refEdit) return;
        if (!refEdit.hidden) { refEdit.hidden = true; refEdit.innerHTML = ''; return; }
        refEdit.hidden = false;
        refEdit.innerHTML = '' +
          '<div class="flex items-center gap-sm">' +
            '<input id="swap-refill-input" type="text" placeholder="e.g. Schmidt EasyFlow 9000" class="flex-1 rounded-md border border-light-outline-variant bg-light-surface-container-lowest px-md py-sm font-mono text-mono-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
            '<button id="swap-refill-save" type="button" class="px-md py-sm rounded-full bg-light-primary text-light-on-primary font-label text-label-sm"><span>Save</span></button>' +
          '</div>' +
          '<input id="swap-ink-input" type="text" placeholder="Ink (optional, e.g. Black 0.7 mm)" class="rounded-md border border-light-outline-variant bg-light-surface-container-lowest px-md py-sm font-body text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">';
        var inp = refEdit.querySelector('#swap-refill-input');
        if (inp) inp.focus();
      });
    }

    // add note
    var noteForm = root.querySelector('#add-note-form');
    if (noteForm) {
      noteForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var inp = root.querySelector('#note-input');
        var val = inp ? inp.value.trim() : '';
        if (!val) return;
        appendBenchNote(ctx, pen, val).then(function () {
          if (inp) inp.value = '';
          ctx.reload ? ctx.reload() : ctx.render();
        }).catch(function (e) { console.error(e); });
      });
    }

    // release drawer
    var relBtn = root.querySelector('#open-release-btn');
    var relDrawer = root.querySelector('#release-drawer');
    if (relBtn && relDrawer && relDrawer.showModal) {
      relBtn.addEventListener('click', function () {
        relDrawer.dataset.releaseType = 'sold';
        syncReleaseDrawer(relDrawer, 'sold');
        try { relDrawer.showModal(); } catch (e) {}
      });
    }
    if (relDrawer) {
      relDrawer.dataset.penId = pen.id;
      var relTypes = qsa('[data-release-type]', relDrawer);
      relTypes.forEach(function (b) {
        b.addEventListener('click', function () {
          relDrawer.dataset.releaseType = b.getAttribute('data-release-type');
          syncReleaseDrawer(relDrawer, relDrawer.dataset.releaseType);
        });
      });
    }
  }

  function syncReleaseDrawer(dlg, type) {
    qsa('[data-release-type]', dlg).forEach(function (b) {
      var sel = b.getAttribute('data-release-type') === type;
      b.setAttribute('aria-pressed', sel ? 'true' : 'false');
      if (b.classList.contains('release-type-btn') || b.classList.contains('drawer-release-type')) {
        b.className = b.className.replace(/bg-light-secondary text-light-on-secondary border border-light-secondary|bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface/g, '');
        b.className = b.className.trim() + (sel
          ? ' bg-light-secondary text-light-on-secondary border border-light-secondary'
          : ' bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface');
      }
    });
    var sold = dlg.querySelector('#sold-fields, #drawer-sold-row');
    var trade = dlg.querySelector('#trade-fields, #drawer-trade-row');
    if (sold) sold.hidden = type === 'traded';
    if (trade) trade.hidden = type === 'sold';
  }

  // ------------------------------------------------------------------
  // release / archive writes
  // ------------------------------------------------------------------
  function recordRelease(ctx, penId, opts) {
    var model = ctx.state.model || {};
    var txns = asArr(model.txns);
    var ids = txns.map(function (t) { return t.id; });
    var api = ctx.api();
    var d = today(ctx);
    opts = opts || {};

    if (opts.type === 'traded') {
      var forText = (opts.forText || '').trim();
      return api.addTxn({
        id: nextId('T-', ids, 4),
        date: d,
        penId: penId,
        type: 'Trade Out',
        amount: '',
        shipping: '',
        fees: '',
        tradeValue: opts.tradeValue != null ? opts.tradeValue : '',
        counterparty: forText,
        payment: '',
        tradeId: '',
        notes: forText ? 'Traded for ' + forText : ''
      }).then(function () {
        ctx.reload ? ctx.reload() : ctx.render();
      });
    }

    return api.addTxn({
      id: nextId('T-', ids, 4),
      date: d,
      penId: penId,
      type: 'Sell',
      amount: opts.amount != null ? opts.amount : '',
      shipping: '',
      fees: '',
      tradeValue: '',
      counterparty: '',
      payment: '',
      tradeId: '',
      notes: ''
    }).then(function () {
      ctx.reload ? ctx.reload() : ctx.render();
    });
  }

  // ------------------------------------------------------------------
  // global delegation
  // ------------------------------------------------------------------
  function resizePhoto(file) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var max = 1600, w = img.naturalWidth, h = img.naturalHeight;
        var k = Math.min(1, max / Math.max(w, h));
        var c = document.createElement('canvas');
        c.width = Math.round(w * k); c.height = Math.round(h * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { resolve(b || file); }, 'image/jpeg', 0.86);
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  }

  function uploadPenPhotos(ctx, pen, files) {
    var api = ctx.api();
    var list = Array.prototype.slice.call(files || []).slice(0, Math.max(0, 6 - asArr(pen.photoIds).length));
    if (!list.length) return;
    var ids = asArr(pen.photoIds).slice();
    var chain = Promise.resolve();
    list.forEach(function (f) {
      chain = chain.then(function () { return resizePhoto(f); }).then(function (blob) {
        return api.uploadPhoto(blob, 'pen-' + pen.id + '-' + Date.now() + '.jpg');
      }).then(function (fid) { if (fid) ids.push(fid); });
    });
    chain.then(function () { return api.setPenPhotos(pen.id, ids); })
      .then(function () { ctx.toast && ctx.toast('Photo added'); return ctx.reload ? ctx.reload() : null; })
      .catch(function (e) { ctx.toast && ctx.toast(e && e.message ? e.message : 'Photo upload failed.', true); });
  }

  function bindOnce(ctx) {
    if (listenersBound) return;
    listenersBound = true;
    var root = ctx.root ? ctx.root() : document.getElementById('mc-app') || document.body;

    root.addEventListener('click', function (ev) {
      try { handleClick(ctx, ev); } catch (e) { console.error('stitch click', e); }
    });

    root.addEventListener('submit', function (ev) {
      try { handleSubmit(ctx, ev); } catch (e) { console.error('stitch submit', e); }
    });
  }

  function closestAttr(t, attr) {
    var n = t;
    while (n && n !== document) {
      if (n.getAttribute && n.hasAttribute && n.hasAttribute(attr)) return n;
      n = n.parentNode;
    }
    return null;
  }

  function handleClick(ctx, ev) {
    var t = ev.target;
    if (!t || !t.closest) return;
    var root = ctx.root ? ctx.root() : document.getElementById('mc-app') || document.body;

    // go links
    var goEl = t.closest('[data-go]');
    if (goEl && !goEl.closest('#mc-pen-form')) {
      var g = goEl.getAttribute('data-go');
      if (g) {
        location.hash = '#' + String(g).replace(/^#/, '');
        if (goEl.tagName === 'A') ev.preventDefault();
        return;
      }
    }

    // card tap -> drawer
    var card = t.closest('[data-pen-card]') || (t.closest('#pen-grid') ? t.closest('#pen-grid [data-pen-id]') : null);
    if (card) {
      var pid = card.getAttribute('data-pen-card') || card.getAttribute('data-pen-id');
      openDrawer(ctx, root, pid);
      return;
    }

    var anyPen = t.closest('[data-pen-id]');
    if (anyPen && anyPen.id === 'detail-drawer') anyPen = null;
    if (anyPen && !anyPen.closest('#pen-grid')) {
      var sheet = anyPen.closest('dialog');
      if (sheet && sheet.close) { try { sheet.close(); } catch (e) {} }
      location.hash = '#pen/' + encodeURIComponent(anyPen.getAttribute('data-pen-id'));
      return;
    }

    var mt = t.closest('[data-metric]');
    if (mt) { ui.spendMode = mt.getAttribute('data-metric'); saveUi(); ctx.render(); return; }
    var vb = t.closest('[data-breakdown-by], [data-view]');
    if (vb && (vb === document.body || vb === document.documentElement || t.closest('[data-breakdown-key]'))) vb = null;
    if (vb && vb.closest('.stitch-screen') && !vb.closest('#pen-grid')) {
      ui.spendBy = vb.getAttribute('data-breakdown-by') || vb.getAttribute('data-view');
      saveUi(); ctx.render(); return;
    }

    var act = t.closest('[data-action]');
    if (act) {
      var a = act.getAttribute('data-action');
      var penA = findModelPen(ctx, ctx.state.penId);
      if (a === 'edit') { var ed0 = document.getElementById('edit-drawer'); if (ed0 && ed0.showModal) { try { ed0.showModal(); } catch (e) {} } return; }
      if (penA && a === 'duplicate') {
        var rawA = findRawPen(ctx, penA.id) || penA;
        try { sessionStorage.setItem('stitch-duplicate', JSON.stringify({ maker: rawA.maker || '', model: rawA.model || '', variant: rawA.variant || '', material: rawA.material || '', extraDetails: rawA.extraDetails || '' })); } catch (e) {}
        location.hash = '#add';
        return;
      }
      if (penA && a === 'delete') {
        var doDelete = function () {
          var api = ctx.api();
          var tx = asArr(penA.txns).map(function (x) { return x.id; });
          var us = asArr((ctx.state.model || {}).usage).filter(function (u) { return u && u.penId === penA.id; }).map(function (u) { return u.id; });
          Promise.resolve(api.deleteTxns ? api.deleteTxns(tx) : Promise.all(tx.map(function (id) { return api.deleteTxn(id); })))
            .then(function () { return api.deleteUsages ? api.deleteUsages(us) : Promise.all(us.map(function (id) { return api.deleteUsage(id); })); })
            .then(function () { return api.deletePenRow(penA.id); })
            .then(function () { location.hash = '#dashboard'; return ctx.reload ? ctx.reload() : null; })
            .catch(function (e) { ctx.toast && ctx.toast(e && e.message ? e.message : 'Delete failed.', true); });
        };
        if (ctx.confirm) ctx.confirm('Delete pen?', 'This permanently deletes ' + (penA.maker || '') + ' ' + (penA.model || '') + ' along with its transactions. Photos stay in your Drive folder.', 'Delete', doDelete, true);
        else if (window.confirm('Delete this pen?')) doDelete();
        return;
      }
      if (penA && a === 'add-photos') {
        var fi = document.createElement('input');
        fi.type = 'file'; fi.accept = 'image/*'; fi.multiple = true;
        fi.addEventListener('change', function () { uploadPenPhotos(ctx, penA, fi.files); });
        fi.click();
        return;
      }
    }

    // open pen links
    var openPen = t.closest('[data-open-pen]');
    if (openPen) {
      var id = openPen.getAttribute('data-open-pen');
      if (id) location.hash = '#pen/' + id;
      return;
    }

    // drawer close
    if (t.closest('#close-detail-btn')) {
      var dlg = $('detail-drawer');
      if (dlg && dlg.close) { try { dlg.close(); } catch (e) {} } else if (dlg) dlg.removeAttribute('open');
      return;
    }

    // drawer verdict chips
    var dv = t.closest('.drawer-verdict-chip');
    if (dv) {
      var drawer = dv.closest('#detail-drawer');
      var penId = drawer && drawer.dataset ? drawer.dataset.penId : '';
      if (!penId) return;
      var verdict = dv.getAttribute('data-verdict');
      Dsave(ctx, penId, { 'Verdict': verdict, 'Verdict updated': today(ctx) }).then(function () {
        var pen = findModelPen(ctx, penId);
        if (pen) openDrawer(ctx, root, penId);
      }).catch(function (e) { console.error(e); });
      return;
    }

    // drawer rotation toggle / restore
    if (t.closest('#toggle-rotation-btn')) {
      var d2 = t.closest('#detail-drawer');
      if (d2) {
        var pid2 = d2.dataset ? d2.dataset.penId : '';
        toggleRotation(ctx, pid2, true);
        return;
      }
    }

    // drawer release show
    if (t.closest('#drawer-release-btn')) {
      var rf = root.querySelector('#drawer-release-form');
      if (rf) { rf.hidden = false; }
      return;
    }
    if (t.closest('#cancel-release-btn')) {
      var rf2 = root.querySelector('#drawer-release-form');
      if (rf2) rf2.hidden = true;
      return;
    }
    var rtype = t.closest('.drawer-release-type');
    if (rtype) {
      var form = rtype.closest('#drawer-release-form');
      if (form) {
        form.dataset.releaseType = rtype.getAttribute('data-release-type');
        qsa('.drawer-release-type', form).forEach(function (b) {
          var sel = b === rtype;
          b.setAttribute('aria-pressed', sel ? 'true' : 'false');
          b.className = 'drawer-release-type px-sm py-xs rounded-full font-label text-label-sm ' + (sel
            ? 'bg-light-secondary text-light-on-secondary border border-light-secondary'
            : 'bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface');
        });
        var sr = form.querySelector('#drawer-sold-row');
        var tr = form.querySelector('#drawer-trade-row');
        var isTraded = rtype.getAttribute('data-release-type') === 'traded';
        if (sr) sr.hidden = isTraded;
        if (tr) tr.hidden = !isTraded;
      }
      return;
    }

    // drawer swap refill
    if (t.closest('#swap-refill-btn')) {
      var drawer3 = t.closest('#detail-drawer') || root;
      var editBox = drawer3.querySelector('#detail-refill-edit');
      if (editBox) {
        if (!editBox.hidden) { editBox.hidden = true; editBox.innerHTML = ''; return; }
        editBox.hidden = false;
        editBox.innerHTML = '<div class="flex items-center gap-sm">' +
          '<input id="drawer-refill-input" type="text" placeholder="Refill (e.g. Schmidt EasyFlow 9000)" class="flex-1 rounded-md border border-light-outline-variant bg-light-surface-container-lowest px-md py-sm font-mono text-mono-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
          '<button id="drawer-refill-save" type="button" class="px-md py-sm rounded-full bg-light-primary text-light-on-primary font-label text-label-sm"><span>Save</span></button>' +
        '</div>';
        var inp = editBox.querySelector('#drawer-refill-input');
        if (inp) inp.focus();
      }
      return;
    }
    if (t.closest('#drawer-refill-save')) {
      var dbox = t.closest('#detail-drawer') || root;
      var pin = dbox.querySelector('#drawer-refill-input');
      var pid3 = dbox && dbox.dataset ? dbox.dataset.penId : '';
      var val = pin ? pin.value.trim() : '';
      if (!val || !pid3) return;
      var pen3 = findModelPen(ctx, pid3);
      Dsave(ctx, pid3, { 'Refill': val }).then(function () {
        if (pen3) return appendCarryLog(ctx, pen3, 'Installed ' + val);
      }).then(function () {
        var dlg3 = dbox.id === 'detail-drawer' ? dbox : $('detail-drawer');
        if (dlg3) {
          try { dlg3.close(); } catch (e) {}
        }
        ctx.reload ? ctx.reload() : ctx.render();
      }).catch(function (e) { console.error(e); });
      return;
    }
    if (t.closest('#swap-refill-save')) {
      var ebox = t.closest('#detail-refill-edit');
      var pin2 = ebox ? ebox.querySelector('#swap-refill-input') : null;
      var inkInp = ebox ? ebox.querySelector('#swap-ink-input') : null;
      var val2 = pin2 ? pin2.value.trim() : '';
      var penFromState = findModelPen(ctx, ctx.state.penId);
      if (!val2 || !penFromState) return;
      var patch = { 'Refill': val2 };
      if (inkInp && inkInp.value.trim()) patch['Ink'] = inkInp.value.trim();
      Dsave(ctx, penFromState.id, patch).then(function () {
        return appendCarryLog(ctx, penFromState, 'Installed ' + val2);
      }).then(function () {
        ctx.reload ? ctx.reload() : ctx.render();
      }).catch(function (e) { console.error(e); });
      return;
    }

    // details verdict chips
    var vchip = t.closest('.verdict-chip');
    if (vchip && !vchip.closest('#detail-drawer')) {
      var pen4 = findModelPen(ctx, ctx.state.penId);
      if (!pen4) return;
      var v = vchip.getAttribute('data-verdict');
      Dsave(ctx, pen4.id, { 'Verdict': v, 'Verdict updated': today(ctx) }).then(function () {
        ctx.reload ? ctx.reload() : ctx.render();
      }).catch(function (e) { console.error(e); });
      return;
    }

    // details rotation / restore
    if (t.closest('#toggle-carry-btn')) {
      var pen5 = findModelPen(ctx, ctx.state.penId);
      if (pen5) toggleRotation(ctx, pen5.id, false);
      return;
    }

    // edit drawer open/close
    if (t.closest('#open-edit-btn')) {
      var ed = root.querySelector('#edit-drawer');
      if (ed && ed.showModal) { try { ed.showModal(); } catch (e) {} }
      return;
    }
    if (t.closest('#close-edit-btn')) {
      var ed2 = root.querySelector('#edit-drawer');
      if (ed2 && ed2.close) { try { ed2.close(); } catch (e) {} }
      return;
    }
    if (t.closest('#close-release-btn')) {
      var rd = root.querySelector('#release-drawer');
      if (rd && rd.close) { try { rd.close(); } catch (e) {} }
      return;
    }

    // details more row handled by details listeners (bound in bindDetails)

    // spending tabs
    var st = t.closest('[data-spend-tab]');
    if (st) {
      ui.spendTab = st.getAttribute('data-spend-tab');
      saveUi();
      ctx.render();
      return;
    }
    var sm = t.closest('[data-spend-mode]');
    if (sm) {
      ui.spendMode = sm.getAttribute('data-spend-mode');
      saveUi();
      ctx.render();
      return;
    }
    var bk = t.closest('[data-breakdown-key]');
    if (bk) {
      var key = bk.getAttribute('data-breakdown-key');
      var byK = bk.getAttribute('data-breakdown-by') || ui.spendBy || 'alloy';
      var pensAll = asArr((ctx.state.model || {}).pens);
      var ids = [];
      pensAll.forEach(function (pp) {
        var k2;
        if (byK === 'maker') k2 = String(pp.maker || '').trim() || 'Unknown';
        else if (byK === 'refill') { var exr = window.MPStitchData.extras(ctx, pp) || {}; k2 = String(exr.refill || '').trim() || 'Unknown'; }
        else k2 = String(pp.material || '').trim() || 'Unknown';
        if (k2.toLowerCase() === String(key).toLowerCase() || k2 === key) ids.push(pp.id);
      });
      var g = { label: key, penIds: ids };
      if (!ids.length) g = null;
      if (!g) return;
      var pens = asArr(g.penIds).map(function (id) { return findModelPen(ctx, id); }).filter(Boolean);
      openPensSheet(ctx, root, g.label, pens);
      return;
    }
    if (t.closest('#close-pens-sheet-btn')) {
      var ps = root.querySelector('#pens-sheet');
      if (ps) { try { ps.close(); } catch (e) { ps.removeAttribute('open'); } }
      return;
    }

    // add screen (rearranged) - alloy / acquired / source / venue / refill / toggle handled here
    if (typeof handleAddClick === 'function') handleAddClick(ctx, ev);
  }

  function openPensSheet(ctx, root, title, pens) {
    var old = document.getElementById('pens-sheet');
    if (old) old.remove();
    var wrap = document.createElement('div');
    wrap.innerHTML = pensSheet(ctx, title, pens);
    var dlg = wrap.firstElementChild;
    dlg.classList.add('stitch-body-dialog');
    document.body.appendChild(dlg);
    if (ctx.watch) { try { ctx.watch(dlg); } catch (e) {} }
    if (dlg.showModal) { try { dlg.showModal(); } catch (e) {} }
    var closeBtn = dlg.querySelector('#close-pens-sheet-btn');
    if (closeBtn) closeBtn.addEventListener('click', function () {
      try { dlg.close(); } catch (e) { dlg.remove(); }
      setTimeout(function () { dlg.remove(); }, 0);
    });
  }

  function toggleRotation(ctx, penId, isDrawer) {
    var pen = findModelPen(ctx, penId);
    if (!pen) return;
    var archived = DisArchived(pen);
    if (archived) {
      // restore: delete Sell / Trade Out txns
      var model = ctx.state.model || {};
      var ids = asArr(model.txns).filter(function (t) {
        return t && t.penId === penId && (t.type === 'Sell' || t.type === 'Trade Out');
      }).map(function (t) { return t.id; });
      if (!ids.length) {
        ctx.toast && ctx.toast('Nothing to restore');
        return;
      }
      return restorePen(ctx, ids);
    }
    var inRot = rotationState(pen);
    var next = !inRot;
    Dsave(ctx, penId, { 'In rotation': next ? 'true' : 'false' }).then(function () {
      return appendCarryLog(ctx, pen, next ? 'Added to carry rotation' : 'Removed from rotation');
    }).then(function () {
      if (isDrawer) {
        var dlg = $('detail-drawer');
        if (dlg && dlg.close) { try { dlg.close(); } catch (e) {} }
      }
      ctx.reload ? ctx.reload() : ctx.render();
    }).catch(function (e) { console.error(e); });
  }

  function restorePen(ctx, txnIds) {
    var api = ctx.api();
    var p;
    if (api.deleteTxns) p = api.deleteTxns(txnIds);
    else {
      p = Promise.resolve();
      txnIds.forEach(function (id) {
        p = p.then(function () { return api.deleteTxn(id); });
      });
    }
    return Promise.resolve(p).then(function () {
      ctx.reload ? ctx.reload() : ctx.render();
    }).catch(function (e) { console.error(e); });
  }

  function handleSubmit(ctx, ev) {
    var form = ev.target;
    if (!form || !form.id) return;

    if (form.id === 'drawer-release-form') {
      ev.preventDefault();
      var drawer = form.closest('#detail-drawer');
      var penId = drawer ? drawer.dataset.penId : '';
      if (!penId) return;
      var type = form.dataset.releaseType === 'traded' ? 'traded' : 'sold';
      if (type === 'traded') {
        var tf = form.querySelector('#drawer-trade-for');
        recordRelease(ctx, penId, { type: 'traded', forText: tf ? tf.value : '' });
      } else {
        var sp = form.querySelector('#drawer-sale-price');
        recordRelease(ctx, penId, { type: 'sold', amount: sp ? sp.value : '' });
      }
      return;
    }

    if (form.id === 'release-form') {
      ev.preventDefault();
      var dlg = form.closest('#release-drawer');
      var pid = dlg && dlg.dataset ? dlg.dataset.penId : ctx.state.penId;
      var typ = (dlg && dlg.dataset && dlg.dataset.releaseType) === 'traded' ? 'traded' : 'sold';
      if (typ === 'traded') {
        var tf2 = form.querySelector('#trade-for-input');
        recordRelease(ctx, pid, { type: 'traded', forText: tf2 ? tf2.value : '' });
      } else {
        var sp2 = form.querySelector('#sale-price-input');
        recordRelease(ctx, pid, { type: 'sold', amount: sp2 ? sp2.value : '' });
      }
      if (dlg && dlg.close) { try { dlg.close(); } catch (e) {} }
      return;
    }

    if (form.id === 'edit-form') {
      ev.preventDefault();
      handleEditSubmit(ctx, form);
      return;
    }

    if (form.id === 'mc-pen-form') {
      // let the existing app handler run; we only snapshot what's needed to apply extras after nav
      preparePendingAddSave(ctx, form);
      return;
    }
  }

  function handleEditSubmit(ctx, form) {
    var pen = findModelPen(ctx, ctx.state.penId);
    if (!pen) return;
    var api = ctx.api();
    var rawPen = findRawPen(ctx, pen.id) || pen;

    // A field counts as changed only if the user altered what the drawer showed.
    function field(id) {
      var n = form.querySelector(id);
      if (!n) return null;
      var now = String(n.value == null ? '' : n.value).trim();
      var was = String(n.defaultValue == null ? '' : n.defaultValue).trim();
      return { now: now, was: was, changed: now !== was };
    }
    function sameNumber(a, b) {
      if (a === b) return true;
      if (a === '' || b === '') return false;
      var x = Number(a), y = Number(b);
      return !isNaN(x) && !isNaN(y) && x === y;
    }

    var penUpd = {};
    [['#edit-maker', 'maker'], ['#edit-model', 'model'], ['#edit-finish', 'variant'],
     ['#edit-material', 'material'], ['#edit-mechanism', 'mechanism'], ['#edit-notes', 'notes']].forEach(function (pair) {
      var f = field(pair[0]);
      if (!f || !f.changed) return;
      // notes: compare against the stored text so trimming alone never rewrites multi-line notes
      if (pair[1] === 'notes' && String(rawPen.notes == null ? '' : rawPen.notes) === f.now) return;
      penUpd[pair[1]] = f.now;
    });

    var extrasPatch = {};
    var extrasChanged = false;
    [['#edit-weight', 'Weight'], ['#edit-diameter', 'Diameter'], ['#edit-length', 'Length'], ['#edit-clip', 'Clip']].forEach(function (pair) {
      var f = field(pair[0]);
      if (!f || !f.changed) return;
      extrasPatch[pair[1]] = f.now || null;
      extrasChanged = true;
    });

    // price / provenance -> the Buy txn, in the txn's own recorded amount and currency
    var rawTxns = asArr(ctx.state.data && ctx.state.data.txns);
    if (!rawTxns.length) rawTxns = asArr((ctx.state.model || {}).txns);
    var buy = null;
    rawTxns.forEach(function (t) { if (!buy && t && String(t.penId) === String(pen.id) && t.type === 'Buy') buy = t; });

    var priceF = field('#edit-price');
    var provF = field('#edit-provenance');
    var priceChanged = !!(priceF && priceF.changed && !sameNumber(priceF.now, priceF.was));
    var provChanged = !!(provF && provF.changed);
    var txnUpd = {};
    var newBuy = null;
    if (buy) {
      if (priceChanged) txnUpd.amount = priceF.now;
      if (provChanged) txnUpd.counterparty = provF.now;
    } else {
      if (priceChanged && priceF.now !== '' && Number(priceF.now) !== 0) {
        newBuy = {
          date: pen.acquired || today(ctx),
          penId: pen.id,
          type: 'Buy',
          amount: priceF.now,
          shipping: '', fees: '', tradeValue: '',
          counterparty: provF ? provF.now : '',
          payment: '', tradeId: '', notes: ''
        };
      } else if (provChanged) {
        // no Buy to hold the seller: keep it in Extra details instead of creating a $0 Buy
        extrasPatch.other = { 'Seller': provF.now || null };
        extrasChanged = true;
      }
    }

    var p = Promise.resolve();
    if (Object.keys(penUpd).length) p = p.then(function () { return api.updatePen(pen.id, penUpd); });
    if (extrasChanged) p = p.then(function () { return Dsave(ctx, pen.id, extrasPatch); });
    if (buy && Object.keys(txnUpd).length) p = p.then(function () { return api.updateTxn(buy.id, txnUpd); });
    if (newBuy) {
      p = p.then(function () {
        var ids = asArr((ctx.state.model || {}).txns).map(function (t) { return t.id; })
          .concat(rawTxns.map(function (t) { return t.id; }));
        newBuy.id = nextId('T-', ids, 4);
        return api.addTxn(newBuy);
      });
    }

    p.then(function () {
      var dlg = form.closest('#edit-drawer');
      if (dlg && dlg.close) { try { dlg.close(); } catch (e) {} }
      ctx.reload ? ctx.reload() : ctx.render();
    }).catch(function (e) {
      console.error(e);
      ctx.toast && ctx.toast('Could not save changes', true);
    });
  }

  // ------------------------------------------------------------------
  // details more actions (duplicate/delete/add photos)
  // ------------------------------------------------------------------
  function wireDetailsMore(ctx, root, pen) {
    // handled via delegation if buttons exist; also add photo input
    var photoBtn = root.querySelector('#details-add-photo-btn');
    var fileInp = root.querySelector('#details-add-photo-input');
    if (photoBtn && fileInp) {
      photoBtn.addEventListener('click', function () { fileInp.click(); });
      fileInp.addEventListener('change', function () {
        handlePhotoUpload(ctx, pen, fileInp);
      });
    }
    var editPhoto = root.querySelector('#edit-photo-input');
    if (editPhoto) {
      editPhoto.addEventListener('change', function () {
        handlePhotoUpload(ctx, pen, editPhoto);
      });
    }
  }

  function handlePhotoUpload(ctx, pen, input) {
    var file = input.files && input.files[0];
    if (!file) return;
    var api = ctx.api();
    resizeImage(file, 1600).then(function (blob) {
      return api.uploadPhoto(blob, file.name || 'photo.jpg');
    }).then(function (res) {
      var id = res && (res.id || res.photoId || res);
      if (!id) throw new Error('upload failed');
      var existing = asArr(pen.photoIds).slice();
      existing.push(id);
      return api.setPenPhotos(pen.id, existing);
    }).then(function () {
      ctx.toast && ctx.toast('Photo added');
      ctx.reload ? ctx.reload() : ctx.render();
    }).catch(function (e) {
      console.error(e);
      ctx.toast && ctx.toast('Could not add photo', true);
    });
  }

  function resizeImage(file, maxDim) {
    return new Promise(function (resolve) {
      try {
        if (!window.FileReader || !window.Image) { resolve(file); return; }
        var reader = new FileReader();
        reader.onload = function () {
          var img = new Image();
          img.onload = function () {
            try {
              var w = img.width, h = img.height;
              if (w <= maxDim && h <= maxDim) { resolve(file); return; }
              var ratio = Math.min(maxDim / w, maxDim / h);
              var cw = Math.round(w * ratio), ch = Math.round(h * ratio);
              var canvas = document.createElement('canvas');
              canvas.width = cw; canvas.height = ch;
              var c = canvas.getContext('2d');
              c.drawImage(img, 0, 0, cw, ch);
              canvas.toBlob(function (b) { resolve(b || file); }, 'image/jpeg', 0.85);
            } catch (e) { resolve(file); }
          };
          img.onerror = function () { resolve(file); };
          img.src = reader.result;
        };
        reader.onerror = function () { resolve(file); };
        reader.readAsDataURL(file);
      } catch (e) { resolve(file); }
    });
  }

  // duplicate / delete
  function wireDetailsMoreButtons(ctx, root, pen) {
    var dup = root.querySelector('#details-duplicate-btn');
    if (dup) {
      dup.addEventListener('click', function () {
        var ex = D().extras(pen);
        var copy = {};
        Object.keys(ex).forEach(function (k) {
          if (/serial/i.test(k)) return;
          copy[k] = ex[k];
        });
        try {
          sessionStorage.setItem('stitch-duplicate', JSON.stringify({
            maker: pen.maker || '', model: pen.model || '', variant: pen.variant || '',
            material: pen.material || '', extraDetails: copy
          }));
        } catch (e) {}
        location.hash = '#add';
      });
    }
    var del = root.querySelector('#details-delete-btn');
    if (del) {
      del.addEventListener('click', function () {
        var fn = function () {
          var api = ctx.api();
          var modelData = ctx.state.model || {};
          var txnIds = asArr(modelData.txns).filter(function (t) { return t && t.penId === pen.id; }).map(function (t) { return t.id; });
          var usageIds = asArr(modelData.usage).filter(function (u) { return u && u.penId === pen.id; }).map(function (u) { return u.id; });

          var p = Promise.resolve();
          if (txnIds.length) {
            if (api.deleteTxns) p = p.then(function () { return api.deleteTxns(txnIds); });
            else txnIds.forEach(function (id) { p = p.then(function () { return api.deleteTxn(id); }); });
          }
          if (usageIds.length && api.deleteUsages) {
            p = p.then(function () { return api.deleteUsages(usageIds); });
          } else if (api.deleteUsage) {
            usageIds.forEach(function (id) { p = p.then(function () { return api.deleteUsage(id); }); });
          }
          return p.then(function () { return api.deletePenRow(pen.id); });
        };
        if (ctx.confirm) {
          ctx.confirm('Delete specimen', 'Delete this pen and its transactions?', 'Delete', function () {
            fn().then(function () {
              location.hash = '#collection';
              ctx.reload ? ctx.reload() : ctx.render();
            }).catch(function (e) { console.error(e); });
          }, true);
        } else {
          fn().then(function () { location.hash = '#collection'; ctx.reload ? ctx.reload() : ctx.render(); }).catch(function (e) { console.error(e); });
        }
      });
    }
  }

  // ------------------------------------------------------------------
  // add screen rearrangement (idempotent)
  // ------------------------------------------------------------------
  var pendingAddSave = null;
  var addVenue = '';
  var addRefill = '';
  var addRotation = false;
  var addExtraFields = {};


  function tidyOptionalDuplicates() {
    ['pf-variant', 'pf-shipping', 'pf-tax', 'pf-payment'].forEach(function (id) {
      var n = document.getElementById(id);
      if (!n) return;
      var wrap = n.closest('.mc-field') || n.parentElement;
      if (wrap) wrap.hidden = true;
    });
    var seller = document.getElementById('pf-seller');
    var slot = document.getElementById('pf-seller-slot');
    var secondary = document.getElementById('secondary-details');
    if (seller && slot && secondary && !secondary.contains(slot)) {
      var label = slot.closest('label');
      secondary.appendChild(label || slot);
    }
    var notes = document.getElementById('pf-notes');
    if (notes) {
      var nl = notes.closest('.mc-field');
      var lab = nl && nl.querySelector('label');
      if (lab) lab.textContent = 'Finish & patina notes';
    }
    var compact = document.getElementById('next-compact');
    if (compact) {
      var mg = compact.querySelector('.next-compact-group');
      if (mg && mg.querySelector('#next-market-label')) mg.hidden = true;
    }
    var mh = document.getElementById('next-market-hint');
    if (mh) mh.hidden = true;
    var more = document.getElementById('pf-more');
    if (more) {
      var sum = more.querySelector('summary');
      if (sum) sum.hidden = true;
      Array.prototype.forEach.call(more.querySelectorAll('label'), function (lab) {
        var t = (lab.textContent || '').trim();
        if (t === 'Material' || t === 'Seller' || t === 'Photo') lab.hidden = true;
      });
    }
  }

  function tidyAddScreen(form) {
    tidyOptionalDuplicates();
    if (!form) return;
    var optBody = document.getElementById('pf-optional-body');
    var slot = document.getElementById('next-maker-slot');
    if (slot && form.contains(optBody) && slot.parentNode !== form) form.appendChild(slot);
    else if (optBody && slot && !optBody.contains(slot)) optBody.appendChild(slot);
    var moreHidden = document.getElementById('pf-more');
    if (moreHidden && optBody && moreHidden.contains(optBody)) moreHidden.hidden = false;
    var more = document.getElementById('pf-more');
    if (more && optBody && !more.contains(optBody) && !more.querySelector('#next-maker-slot, [data-next-mf]')) {
      var ctrl = Array.prototype.filter.call(more.querySelectorAll('input, select, textarea, button'), function (x) {
        return !(x.closest && x.closest('#pf-optional-body'));
      });
      if (!ctrl.length) more.hidden = true;
    }
    // Old price/date pair: hide if its inputs were moved elsewhere.
    var dateLabel = document.getElementById('pf-date-label');
    if (dateLabel) {
      var pair = dateLabel.closest('.mc-qa-pair');
      var price = document.getElementById('pf-price');
      var date = document.getElementById('pf-date');
      if (pair && price && date && !pair.contains(price) && !pair.contains(date)) pair.hidden = true;
    }
    var compact = document.getElementById('next-compact');
    if (compact && optBody && !optBody.contains(compact)) {
      // Source chips live in compact; keep visible only if not duplicated.
    }
  }

  function decorateAddScreen(ctx, root, form) {
    if (!form) return;
    var esc = escOf(ctx);

    // Idempotency: if already decorated, refresh chips and return
    if (form.dataset.stitchDecorated === '1') {
      refreshAddChips(form);
      return;
    }

    // Build header before form
    var container = form.parentElement || root;
    var existingHeader = container.querySelector('.stitch-add-header');

    // Ensure Stitch classes on form
    form.className = (form.className || '') + ' flex flex-col gap-xl stitch-add-form';
    if (!/stitch-add-column/.test(form.className)) {
      form.className += ' px-page-margin py-lg pb-2xl max-w-md mx-auto w-full';
    }
    form.dataset.stitchDecorated = '1';

    if (!existingHeader) {
      var header = document.createElement('header');
      header.className = 'stitch-add-header sticky top-0 z-20 bg-light-surface border-b border-light-outline-variant/50 px-page-margin py-md flex items-center justify-between gap-md max-w-md mx-auto w-full';
      header.innerHTML =
        '<div class="flex items-center gap-md">' +
          '<button type="button" aria-label="Back to Pen Collection" data-go="collection" class="inline-flex items-center justify-center w-10 h-10 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high">' +
            '<span class="material-symbols-outlined text-[20px]" aria-hidden="true">arrow_back</span>' +
          '</button>' +
          '<h1 class="font-headline text-headline-md text-light-on-surface">Add New Pen</h1>' +
        '</div>' +
        '<span class="font-label text-label-sm text-light-on-surface-variant">Bench Entry</span>';
      container.insertBefore(header, form);
    }

    // ---- Photo card
    var photo = document.getElementById('pf-photo');
    var photoSection = document.createElement('section');
    photoSection.setAttribute('aria-label', 'Specimen photograph');
    photoSection.className = 'flex flex-col gap-sm order-first';
    photoSection.innerHTML =
      '<div class="rounded-lg bg-light-surface-container-lowest p-md shadow-[0_4px_16px_-4px_rgba(35,25,23,0.07)] border border-light-outline-variant/50 flex items-center gap-md">' +
        '<div id="pf-preview" class="w-24 h-24 rounded-md bg-light-surface-container-low overflow-hidden shrink-0 flex items-center justify-center text-light-on-surface-variant">' +
          '<span class="material-symbols-outlined text-[28px]" aria-hidden="true">stylus_note</span>' +
        '</div>' +
        '<div class="flex flex-col gap-sm flex-1">' +
          '<div class="flex flex-col gap-xs">' +
            '<span class="font-title text-title-sm text-light-on-surface">Specimen photo</span>' +
            '<p class="font-body text-body-sm text-light-on-surface-variant">Updates with your alloy selection or upload a bench shot.</p>' +
          '</div>' +
          '<div id="pf-photo-slot"></div>' +
        '</div>' +
      '</div>';
    // move pf-photo into slot as pill
    var slot = photoSection.querySelector('#pf-photo-slot');
    if (photo) {
      var photoWrap = document.createElement('label');
      photoWrap.className = 'inline-flex items-center gap-xs px-md py-xs rounded-full bg-light-surface-container text-light-on-surface font-label text-label-sm cursor-pointer hover:bg-light-surface-container-high';
      photoWrap.innerHTML = '<span class="material-symbols-outlined text-[16px]" aria-hidden="true">photo_camera</span><span>Choose photo</span>';
      photo.style.display = 'none';
      photo.classList.add('sr-only');
      photoWrap.appendChild(photo);
      slot.appendChild(photoWrap);
    } else {
      slot.innerHTML = '<span class="font-body text-body-sm text-light-on-surface-variant">Photo upload unavailable</span>';
    }
    form.parentElement.insertBefore(photoSection, form);
    // prepend inside form visual order: photo above all content (since form is column)

    // Update preview
    wirePhotoPreview(root);

    // ---- Identity grid
    var makerWrap = document.getElementById('pf-maker') ? document.getElementById('pf-maker').parentElement : null;
    var modelWrap = document.getElementById('pf-model') ? document.getElementById('pf-model').parentElement : null;
    if (makerWrap && modelWrap) {
      var identity = document.createElement('section');
      identity.setAttribute('aria-label', 'Pen identity');
      identity.className = 'flex flex-col gap-md';
      identity.innerHTML = '<h2 class="font-title text-title-md text-light-on-surface">What pen is it?</h2>';
      var grid = document.createElement('div');
      grid.className = 'grid grid-cols-2 gap-md';
      grid.style.position = 'relative';
      makerWrap.style.position = 'relative';
      modelWrap.style.position = 'relative';
      styleInputs(makerWrap);
      styleInputs(modelWrap);
      grid.appendChild(makerWrap);
      grid.appendChild(modelWrap);
      identity.appendChild(grid);
      insertAfter(photoSection, identity);
    }

    // ---- Alloy chips
    var materialInput = document.getElementById('pf-material');
    var alloySection = document.createElement('section');
    alloySection.setAttribute('aria-label', 'Alloy');
    alloySection.className = 'flex flex-col gap-md';
    alloySection.innerHTML =
      '<div class="flex flex-col gap-sm">' +
        '<span class="font-label text-label-md text-light-on-surface">Alloy</span>' +
        '<div id="alloy-group" class="flex flex-wrap gap-sm" role="radiogroup" aria-label="Select alloy"></div>' +
        '<div id="alloy-other-wrap" hidden></div>' +
      '</div>';
    var group = alloySection.querySelector('#alloy-group');
    ALLOY_CHIPS.concat(['Other']).forEach(function (name) {
      var b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('data-alloy', name);
      b.setAttribute('aria-pressed', 'false');
      b.className = 'alloy-chip inline-flex items-center px-lg py-sm rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-md hover:bg-light-surface-container-low';
      b.innerHTML = '<span>' + esc(name === 'Other' ? 'Other' : name) + '</span>';
      group.appendChild(b);
    });
    var otherWrap = alloySection.querySelector('#alloy-other-wrap');
    if (materialInput) {
      var matWrap = document.createElement('label');
      matWrap.className = 'flex flex-col gap-xs';
      matWrap.innerHTML = '<span class="font-label text-label-sm text-light-on-surface-variant">Other alloy</span>';
      styleInputs(matWrap);
      matWrap.appendChild(materialInput);
      materialInput.placeholder = 'e.g. Aluminum, stainless, Ultem';
      otherWrap.appendChild(matWrap);
    }

    // Insert alloy after identity
    var identityEl = form.parentElement.querySelector('section[aria-label="Pen identity"]');
    if (identityEl) insertAfter(identityEl, alloySection); else form.parentElement.appendChild(alloySection);

    // ---- Purchase & Acquired
    var priceInput = document.getElementById('pf-price');
    var dateInput = document.getElementById('pf-date');
    var purchase = document.createElement('section');
    purchase.setAttribute('aria-label', 'Purchase and acquisition');
    purchase.className = 'flex flex-col gap-md';
    var sym = (window.MPCurrency && window.MPCurrency.symbol && window.MPCurrency.defaultCode)
      ? window.MPCurrency.symbol(window.MPCurrency.defaultCode()) : '$';

    purchase.innerHTML =
      '<h2 class="font-title text-title-md text-light-on-surface">Purchase &amp; Acquired</h2>' +
      '<label class="flex flex-col gap-xs">' +
        '<span class="font-label text-label-md text-light-on-surface">How much did you spend?</span>' +
        '<div class="relative flex items-center">' +
          '<span class="absolute left-md font-mono text-mono-md text-light-on-surface-variant">' + esc(sym) + '</span>' +
          '<input id="pf-price-slot-holder" type="text" class="hidden">' +
        '</div>' +
      '</label>' +
      '<div class="flex flex-col gap-sm">' +
        '<span class="font-label text-label-md text-light-on-surface">When did you acquire it?</span>' +
        '<div id="acquired-group" class="flex flex-wrap gap-sm" role="radiogroup" aria-label="Select acquisition time"></div>' +
      '</div>' +
      '<label class="flex flex-col gap-xs">' +
        '<span class="font-label text-label-sm text-light-on-surface-variant">Exact date</span>' +
        '<div id="pf-date-slot"></div>' +
      '</label>';

    // move price into the relative flex holder
    if (priceInput) {
      var rel = purchase.querySelector('.relative.flex.items-center');
      var holder = purchase.querySelector('#pf-price-slot-holder');
      if (holder) holder.remove();
      priceInput.classList.add('w-full', 'rounded-md', 'border', 'border-light-outline-variant', 'bg-light-surface-container-lowest', 'pl-xl', 'pr-md', 'py-md', 'font-mono', 'text-mono-md', 'tabular-nums', 'text-light-on-surface', 'focus:border-light-primary', 'focus:ring-light-primary');
      if (rel) rel.appendChild(priceInput);
    }
    // move date
    if (dateInput) {
      var dateSlot = purchase.querySelector('#pf-date-slot');
      dateInput.classList.add('w-full', 'rounded-md', 'border', 'border-light-outline-variant', 'bg-light-surface-container-lowest', 'px-md', 'py-sm', 'font-mono', 'text-mono-md', 'text-light-on-surface', 'focus:border-light-primary', 'focus:ring-light-primary');
      if (dateSlot) dateSlot.appendChild(dateInput);
    }

    // Acquired chips: reuse existing [data-next-bought] + add new
    var acqGroup = purchase.querySelector('#acquired-group');
    var boughtChips = qsa('[data-next-bought]', document);
    var labelMap = { today: 'Today', month: 'Last month', year: 'Last year', longago: 'Earlier' };
    var orderKeys = ['today', 'week', 'month', 'year', 'longago'];
    boughtChips.forEach(function (c) {
      var key = c.getAttribute('data-next-bought');
      c.setAttribute('data-acq-key', key);
      c.textContent = labelMap[key] || c.textContent;
    });

    function makeAcqChip(key, label, existing) {
      var b = existing || document.createElement('button');
      if (!existing) {
        b.type = 'button';
        b.setAttribute('data-next-bought', key);
        b.setAttribute('data-acq-key', key);
        b.textContent = label;
      }
      b.className = 'acquired-chip inline-flex items-center px-lg py-sm rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-md hover:bg-light-surface-container-low';
      b.setAttribute('aria-pressed', 'false');
      return b;
    }

    var acqNodes = {};
    qsa('[data-acq-key]', document).forEach(function (c) { acqNodes[c.getAttribute('data-acq-key')] = c; });
    var weekChip = acqNodes['week'] || makeAcqChip('week', 'This week');
    var lastMonthChip = null;

    orderKeys.forEach(function (k) {
      var node = k === 'week' ? weekChip : (k === 'lastmonth' ? lastMonthChip : (acqNodes[k] || makeAcqChip(k, labelMap[k] || k)));
      if (node) acqGroup.appendChild(node);
    });

    // ---- Source
    var sourceSection = document.createElement('div');
    sourceSection.className = 'flex flex-col gap-sm';
    sourceSection.innerHTML =
      '<span class="font-label text-label-md text-light-on-surface">Source</span>' +
      '<div id="source-group" class="grid grid-cols-2 gap-sm" role="radiogroup" aria-label="Purchase source"></div>' +
      '<div id="secondary-details" hidden class="rounded-lg bg-light-surface-container-low p-md flex flex-col gap-md border border-light-outline-variant/50">' +
        '<div class="flex flex-col gap-sm">' +
          '<span class="font-label text-label-sm text-light-on-surface-variant">Where did you pick it up?</span>' +
          '<div class="flex flex-wrap gap-xs" role="radiogroup" aria-label="Secondary venue" id="venue-group"></div>' +
        '</div>' +
        '<label class="flex flex-col gap-xs">' +
          '<span class="font-label text-label-sm text-light-on-surface-variant">From who (optional)</span>' +
          '<div id="pf-seller-slot"></div>' +
        '</label>' +
      '</div>';
    var sourceGroup = sourceSection.querySelector('#source-group');
    var marketBtns = qsa('[data-next-market]', document);
    marketBtns.forEach(function (m) {
      var val = m.getAttribute('data-next-market');
      m.textContent = val === 'Primary' ? 'Direct' : val;
      m.className = 'source-chip inline-flex items-center justify-center px-lg py-sm rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-md hover:bg-light-surface-container-low';
      m.setAttribute('aria-pressed', 'false');
      sourceGroup.appendChild(m);
    });
    // venue chips
    var venueGroup = sourceSection.querySelector('#venue-group');
    VENUES.forEach(function (v) {
      var b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('data-venue', v);
      b.setAttribute('aria-pressed', 'false');
      b.className = 'venue-chip inline-flex items-center px-md py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm hover:bg-light-surface-container-high';
      b.innerHTML = '<span>' + esc(v) + '</span>';
      venueGroup.appendChild(b);
    });

    // move pf-seller into secondary section if present
    var sellerInput = document.getElementById('pf-seller');
    if (sellerInput) {
      var sellerWrap = sellerInput.closest('label') || sellerInput;
      var sellerSlot = sourceSection.querySelector('#pf-seller-slot');
      sellerInput.classList.add('w-full', 'rounded-md', 'border', 'border-light-outline-variant', 'bg-light-surface-container-lowest', 'px-md', 'py-sm', 'text-body-md', 'text-light-on-surface', 'focus:border-light-primary', 'focus:ring-light-primary');
      if (sellerWrap && sellerWrap !== sellerInput && sellerSlot) {
        sellerSlot.appendChild(sellerWrap);
      } else if (sellerSlot) {
        sellerSlot.appendChild(sellerInput);
      }
    }

    purchase.appendChild(sourceSection);

    // Insert purchase after alloy section
    var alloyEl = form.parentElement.querySelector('section[aria-label="Alloy"]');
    if (alloyEl) insertAfter(alloyEl, purchase); else form.parentElement.appendChild(purchase);

    // ---- Rotation toggle
    var rotRow = document.createElement('label');
    rotRow.className = 'rounded-lg bg-light-surface-container-low p-md flex items-center justify-between gap-md cursor-pointer';
    rotRow.innerHTML =
      '<div class="flex flex-col gap-xs">' +
        '<span class="font-title text-title-sm text-light-on-surface">Add to carry rotation</span>' +
        '<span class="font-body text-body-sm text-light-on-surface-variant">Mark as currently pocketed</span>' +
      '</div>' +
      '<input id="pf-rotation-check" name="inRotation" type="checkbox" class="h-5 w-5 rounded border-light-outline text-light-primary focus:ring-light-primary">';
    insertAfter(purchase, rotRow);

    // ---- Optional details: convert #pf-more
    var more = document.getElementById('pf-more');
    var optionalSection = document.createElement('details');
    optionalSection.className = 'rounded-lg bg-light-surface-container-low border border-light-outline-variant/50 overflow-hidden';
    optionalSection.innerHTML =
      '<summary class="px-lg py-md flex items-center justify-between cursor-pointer select-none list-none">' +
        '<span class="font-label text-label-lg text-light-on-surface">Optional specs, refill &amp; notes</span>' +
        '<span class="material-symbols-outlined text-[20px] text-light-on-surface-variant" aria-hidden="true">expand_more</span>' +
      '</summary>' +
      '<div id="pf-optional-body" class="px-lg pb-lg pt-sm flex flex-col gap-md border-t border-light-outline-variant/40"></div>';
    var optBody = optionalSection.querySelector('#pf-optional-body');

    // 3-col numeric inputs
    var numGrid = document.createElement('div');
    numGrid.className = 'grid grid-cols-3 gap-sm';
    [['Weight (g)', 'pf-opt-weight', 'number', '34.2'], ['Dia. (mm)', 'pf-opt-diameter', 'number', '10.9'], ['Length (mm)', 'pf-opt-length', 'number', '130']].forEach(function (cfg) {
      var l = document.createElement('label');
      l.className = 'flex flex-col gap-xs';
      l.innerHTML = '<span class="font-label text-label-sm text-light-on-surface-variant">' + esc(cfg[0]) + '</span>' +
        '<input id="' + cfg[1] + '" type="' + cfg[2] + '" step="0.1" placeholder="' + cfg[3] + '" class="w-full rounded-md border border-light-outline-variant bg-light-surface-container-lowest px-md py-sm font-mono text-mono-md tabular-nums text-light-on-surface focus:border-light-primary focus:ring-light-primary">';
      numGrid.appendChild(l);
    });
    optBody.appendChild(numGrid);

    // Refill
    var refillWrap = document.createElement('div');
    refillWrap.className = 'flex flex-col gap-sm';
    refillWrap.innerHTML =
      '<label class="flex flex-col gap-xs">' +
        '<span class="font-label text-label-sm text-light-on-surface-variant">Installed refill</span>' +
        '<input id="pf-opt-refill" type="text" placeholder="e.g. Schmidt EasyFlow 9000" class="w-full rounded-md border border-light-outline-variant bg-light-surface-container-lowest px-md py-sm font-mono text-mono-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
      '</label>' +
      '<div class="flex flex-wrap gap-xs" id="refill-preset-group"></div>';
    var rp = refillWrap.querySelector('#refill-preset-group');
    REFILL_PRESETS.forEach(function (r) {
      var b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('data-refill', r);
      b.className = 'refill-preset px-md py-xs rounded-full bg-light-surface-container text-light-on-surface font-label text-label-sm hover:bg-light-surface-container-high';
      b.innerHTML = '<span>' + esc(r) + '</span>';
      rp.appendChild(b);
    });
    optBody.appendChild(refillWrap);

    // Move existing inputs into optional body
    function moveInto(idOrNode, labelText) {
      var node = typeof idOrNode === 'string' ? document.getElementById(idOrNode) : idOrNode;
      if (!node) return;
      var wrap = node.closest('label') || node.parentElement;
      if (!wrap) return;
      // avoid re-moving if already inside optBody
      if (optBody.contains(wrap)) return;
      styleInputs(wrap);
      optBody.appendChild(wrap);
    }

    // finish/variant, material(other), shipping, tax, payment, notes, quantity, one-line describe
    moveInto('pf-variant', 'Finish');
    if (otherWrap && materialInput && otherWrap.parentElement && optBody && !optBody.contains(otherWrap)) {
      // move the "Other alloy" label into optional body as well (keep reference in alloy section? show there)
      // keep otherWrap in alloy section; also put material input? We cannot duplicate; keep it in alloyWrap.
    }
    moveInto('pf-shipping');
    moveInto('pf-tax');
    moveInto('pf-seller');
    moveInto('pf-payment');
    moveInto('pf-notes');
    moveInto('next-compact');
    moveInto('pf-line-box');

    // maker-specific slot
    var makerSlot = document.getElementById('next-maker-slot');
    if (makerSlot && !optBody.contains(makerSlot)) {
      optBody.appendChild(makerSlot);
    }

    // maker-specific slot (serial number, custom fields) lives inside #pf-more
    var makerSlot2 = document.getElementById('next-maker-slot');
    if (makerSlot2 && !optBody.contains(makerSlot2)) optBody.appendChild(makerSlot2);
    // Drop leftover empty wrappers from the old layout (labels whose inputs were moved).
    Array.prototype.slice.call(form.children).forEach(function (ch) {
      if (ch === optionalSection || ch.contains(optionalSection)) return;
      if (ch.querySelector('input, select, textarea, button, img')) return;
      if (ch.id === 'pf-error') return;
      ch.hidden = true;
    });
    var moreLeft = document.getElementById('pf-more');
    if (moreLeft && !moreLeft.querySelector('input, select, textarea, button')) moreLeft.hidden = true;
    if (moreLeft && moreLeft.querySelector('#next-maker-slot') === null && makerSlot2) {
      // remaining content in pf-more is only empty labels; hide if no controls besides those
      var ctrls = Array.prototype.filter.call(moreLeft.querySelectorAll('input, select, textarea, button'), function (x) { return true; });
      if (!ctrls.length) moreLeft.hidden = true;
    }

    // Insert optional section after rotation row
    insertAfter(rotRow, optionalSection);

    // ---- Save buttons
    var saveBtn = document.getElementById('pf-save');
    if (saveBtn) {
      saveBtn.className = 'w-full inline-flex items-center justify-center gap-sm px-xl py-md rounded-full bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container active:scale-[0.98]';
      saveBtn.textContent = 'Save specimen';
    }
    var nextBtn = document.getElementById('pf-next');
    if (nextBtn) {
      nextBtn.className = 'w-full inline-flex items-center justify-center gap-sm px-xl py-md rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-lg hover:bg-light-surface-container-low';
    }
    // place save near end of form
    var saveRow = document.createElement('div');
    saveRow.className = 'pt-sm flex flex-col gap-sm';
    if (saveBtn) saveRow.appendChild(saveBtn);
    if (nextBtn) saveRow.appendChild(nextBtn);
    form.appendChild(saveRow);
    (function () {
      var opt = document.getElementById('pf-optional-body');
      var det = opt && opt.closest('details');
      if (det && det.contains(saveRow)) {
        if (saveBtn) saveBtn.setAttribute('form', form.id || 'mc-pen-form');
        if (nextBtn) nextBtn.setAttribute('form', form.id || 'mc-pen-form');
        saveRow.className = 'px-lg pt-sm pb-lg flex flex-col gap-sm';
        det.parentNode.insertBefore(saveRow, det.nextSibling);
      }
    })();

    // hide describe
    var lineBox = document.getElementById('pf-line-box');
    if (lineBox) lineBox.style.display = 'none';
    // error area
    var errEl = document.getElementById('pf-error');
    if (errEl) errEl.className = 'font-body text-body-sm text-light-error';

    // wire add interactions
    wireAddInteractions(ctx, root, form);

    // duplicate prefill
    prefillDuplicate(ctx, form);

    refreshAddChips(form);
  }

  function insertAfter(ref, node) {
    if (!ref || !ref.parentNode) return;
    if (ref.nextSibling) ref.parentNode.insertBefore(node, ref.nextSibling);
    else ref.parentNode.appendChild(node);
  }

  function styleInputs(wrap) {
    if (!wrap) return;
    qsa('input, textarea, select', wrap).forEach(function (i) {
      if (i.type === 'hidden' || i.classList.contains('sr-only')) return;
      if (!/rounded|stitch-styled/.test(i.className)) {
        i.classList.add('w-full', 'rounded-md', 'border', 'border-light-outline-variant', 'bg-light-surface-container-lowest', 'px-md', 'py-sm', 'text-body-md', 'text-light-on-surface', 'focus:border-light-primary', 'focus:ring-light-primary');
        i.classList.add('stitch-styled');
      }
    });
  }

  function refreshAddChips(form) {
    var material = document.getElementById('pf-material');
    var val = material ? material.value.trim() : '';
    var group = document.querySelector('#alloy-group');
    var otherWrap = document.querySelector('#alloy-other-wrap');
    if (group) {
      qsa('.alloy-chip', group).forEach(function (b) {
        var a = b.getAttribute('data-alloy');
        var sel = false;
        if (a === 'Other') sel = !!val && ALLOY_CHIPS.indexOf(val) < 0;
        else sel = val === a;
        b.setAttribute('aria-pressed', sel ? 'true' : 'false');
        b.className = 'alloy-chip inline-flex items-center px-lg py-sm rounded-full font-label text-label-md ' + (sel
          ? 'bg-light-secondary text-light-on-secondary border border-light-secondary'
          : 'bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container-low');
      });
    }
    if (otherWrap) {
      otherWrap.hidden = !(val && ALLOY_CHIPS.indexOf(val) < 0);
    }

    // market/source
    var srcGroup = document.querySelector('#source-group');
    var isSecondary = false;
    var marketBtns = qsa('[data-next-market]', form);
    marketBtns.forEach(function (m) {
      var sel = m.getAttribute('aria-pressed') === 'true' || m.classList.contains('active') || m.getAttribute('aria-selected') === 'true';
      if (m.getAttribute('data-next-market') === 'Secondary' && sel) isSecondary = true;
      // reflect based on data-next-market
    });
    // determine selected secondary from existing app if available: check #pf-seller or secondary panel
    var secPanel = document.querySelector('#secondary-details');
    if (secPanel) {
      var anySecondary = marketBtns.some(function (m) {
        return m.getAttribute('data-next-market') === 'Secondary' && (m.getAttribute('aria-pressed') === 'true' || m.getAttribute('aria-selected') === 'true' || m.classList.contains('active'));
      });
      secPanel.hidden = !anySecondary;
    }
    if (srcGroup) {
      qsa('.source-chip', srcGroup).forEach(function (b) {
        var sel = b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-selected') === 'true' || b.classList.contains('active');
        b.className = 'source-chip inline-flex items-center justify-center px-lg py-sm rounded-full font-label text-label-md ' + (sel
          ? 'bg-light-secondary text-light-on-secondary border border-light-secondary'
          : 'bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container-low');
      });
    }
  }

  function wirePhotoPreview(root) {
    var photo = document.getElementById('pf-photo');
    var preview = document.getElementById('pf-preview');
    if (!photo || !preview) return;

    function update() {
      var selected = document.getElementById('pf-selected');
      var img = selected ? selected.querySelector('img') : null;
      if (img && img.src) {
        preview.innerHTML = '';
        var i = document.createElement('img');
        i.src = img.src;
        i.className = 'w-full h-full object-cover';
        i.alt = 'Selected pen specimen preview';
        preview.appendChild(i);
        return;
      }
      if (photo.files && photo.files[0] && window.FileReader) {
        var fr = new FileReader();
        fr.onload = function () {
          preview.innerHTML = '';
          var i2 = document.createElement('img');
          i2.src = fr.result;
          i2.className = 'w-full h-full object-cover';
          i2.alt = 'Selected pen specimen preview';
          preview.appendChild(i2);
        };
        fr.readAsDataURL(photo.files[0]);
        return;
      }
      preview.innerHTML = '<span class="material-symbols-outlined text-[28px]" aria-hidden="true">stylus_note</span>';
    }
    photo.addEventListener('change', update);
    var selected = document.getElementById('pf-selected');
    if (selected) {
      var obs = new MutationObserver(update);
      obs.observe(selected, { childList: true, subtree: true, attributes: true });
    }
    // also update when material changes
    var material = document.getElementById('pf-material');
    if (material) material.addEventListener('change', update);
    update();
  }

  function wireAddInteractions(ctx, root, form) {
    // alloy chips
    qsa('.alloy-chip', document).forEach(function (b) {
      b.addEventListener('click', function () {
        var a = b.getAttribute('data-alloy');
        var material = document.getElementById('pf-material');
        if (!material) return;
        if (a === 'Other') {
          var otherWrap = document.querySelector('#alloy-other-wrap');
          if (otherWrap) otherWrap.hidden = false;
          material.focus();
        } else {
          material.value = a;
          material.dispatchEvent(new Event('input', { bubbles: true }));
          material.dispatchEvent(new Event('change', { bubbles: true }));
        }
        refreshAddChips(form);
      });
    });
    var material = document.getElementById('pf-material');
    if (material) {
      material.addEventListener('input', function () { refreshAddChips(form); });
      material.addEventListener('change', function () { refreshAddChips(form); });
    }

    // acquired chips
    qsa('[data-acq-key]', document).forEach(function (c) {
      c.addEventListener('click', function () {
        var key = c.getAttribute('data-acq-key');
        var date = document.getElementById('pf-date');
        if (date) {
          if (key === 'today') {
            date.value = isoFrom(new Date());
          } else if (key === 'longago') {
            date.value = 'Long ago';
          } else if (key === 'week') {
            var d = new Date();
            var diff = (d.getDay() + 6) % 7; // Monday
            d.setDate(d.getDate() - diff);
            date.value = isoFrom(d);
          } else if (key === 'month') {
            var d3 = new Date();
            d3.setDate(1);
            d3.setMonth(d3.getMonth() - 1);
            date.value = isoFrom(d3);
          } else if (key === 'year') {
            date.value = String(new Date().getFullYear() - 1);
          } else if (key === 'lastmonth') {
            var d2 = new Date();
            d2.setDate(1);
            d2.setMonth(d2.getMonth() - 1);
            date.value = isoFrom(d2);
          }
          date.dispatchEvent(new Event('input', { bubbles: true }));
          date.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (date) {
          var prec = key === 'month' ? 'month' : (key === 'year' ? 'year' : (key === 'longago' ? 'longago' : ''));
          if (prec) date.dataset.stitchPrecision = prec; else delete date.dataset.stitchPrecision;
        }
        // highlight
        qsa('[data-acq-key]', document).forEach(function (x) {
          var sel = x === c;
          x.setAttribute('aria-pressed', sel ? 'true' : 'false');
          x.className = 'acquired-chip inline-flex items-center px-lg py-sm rounded-full font-label text-label-md ' + (sel
            ? 'bg-light-secondary text-light-on-secondary border border-light-secondary'
            : 'bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container-low');
        });
      });
    });

    // source chips
    qsa('[data-next-market]', document).forEach(function (b) {
      b.addEventListener('click', function () {
        var val = b.getAttribute('data-next-market');
        // toggle visual; app may also handle
        qsa('[data-next-market]', document).forEach(function (x) {
          var sel = x === b;
          x.setAttribute('aria-pressed', sel ? 'true' : 'false');
          x.className = 'source-chip inline-flex items-center justify-center px-lg py-sm rounded-full font-label text-label-md ' + (sel
            ? 'bg-light-secondary text-light-on-secondary border border-light-secondary'
            : 'bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container-low');
        });
        var panel = document.querySelector('#secondary-details');
        if (panel) panel.hidden = val !== 'Secondary';
      });
    });

    // venue chips
    qsa('.venue-chip', document).forEach(function (b) {
      b.addEventListener('click', function () {
        addVenue = b.getAttribute('data-venue') || '';
        qsa('.venue-chip', document).forEach(function (x) {
          var sel = x === b;
          x.setAttribute('aria-pressed', sel ? 'true' : 'false');
          x.className = 'venue-chip inline-flex items-center px-md py-xs rounded-full font-label text-label-sm ' + (sel
            ? 'bg-light-secondary text-light-on-secondary border border-light-secondary'
            : 'bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container-high');
        });
      });
    });

    // refill presets
    qsa('.refill-preset', document).forEach(function (b) {
      b.addEventListener('click', function () {
        var inp = document.getElementById('pf-opt-refill');
        if (inp) {
          inp.value = b.getAttribute('data-refill') || '';
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
    });

    // rotation checkbox
    var rc = document.getElementById('pf-rotation-check');
    if (rc) {
      rc.checked = false;
      rc.addEventListener('change', function () { addRotation = rc.checked; });
    }
  }

  function prefillDuplicate(ctx, form) {
    var raw = null;
    try { raw = sessionStorage.getItem('stitch-duplicate'); } catch (e) {}
    if (!raw) return;
    try { sessionStorage.removeItem('stitch-duplicate'); } catch (e) {}
    var data;
    try { data = JSON.parse(raw); } catch (e) { return; }
    if (!data) return;

    var setVal = function (id, v) {
      var n = document.getElementById(id);
      if (!n) return;
      n.value = v == null ? '' : v;
      n.dispatchEvent(new Event('input', { bubbles: true }));
      n.dispatchEvent(new Event('change', { bubbles: true }));
    };
    if (data.maker) setVal('pf-maker', data.maker);
    if (data.model) setVal('pf-model', data.model);
    if (data.variant) setVal('pf-variant', data.variant);
    if (data.material) setVal('pf-material', data.material);
    addExtraFields = data.extraDetails || {};
    refreshAddChips(form);
  }

  function preparePendingAddSave(ctx, form) {
    var model = ctx.state.model || {};
    var beforeIds = asArr(model.pens).map(function (p) { return p.id; });

    var venue = addVenue;
    var rotation = false;
    var rcheck = document.getElementById('pf-rotation-check');
    if (rcheck) rotation = !!rcheck.checked;

    var refillInp = document.getElementById('pf-opt-refill');
    var weightInp = document.getElementById('pf-opt-weight');
    var diaInp = document.getElementById('pf-opt-diameter');
    var lenInp = document.getElementById('pf-opt-length');
    var sellerInp = document.getElementById('pf-seller');

    var extras = {};
    if (weightInp && weightInp.value.trim()) extras['Weight'] = weightInp.value.trim();
    if (diaInp && diaInp.value.trim()) extras['Diameter'] = diaInp.value.trim();
    if (lenInp && lenInp.value.trim()) extras['Length'] = lenInp.value.trim();
    if (refillInp && refillInp.value.trim()) {
      extras['Refill'] = refillInp.value.trim();
      addRefill = refillInp.value.trim();
    }
    if (venue) extras['Venue'] = venue;
    if (sellerInp && sellerInp.value.trim()) extras['Seller'] = sellerInp.value.trim();

    // duplicate extras (except serial)
    if (addExtraFields && Object.keys(addExtraFields).length) {
      Object.keys(addExtraFields).forEach(function (k) {
        if (/serial/i.test(k)) return;
        if (addExtraFields[k] != null && String(addExtraFields[k]).trim() !== '') {
          extras[k] = addExtraFields[k];
        }
      });
    }

    pendingAddSave = {
      done: false,
      beforeIds: beforeIds,
      newIds: [],
      extras: extras,
      rotation: rotation,
      refill: addRefill,
      venue: venue
    };

    // poll for navigation to new pen after save
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      var st = ctx.state || {};
      if (st.view === 'pen' && st.penId && beforeIds.indexOf(st.penId) < 0) {
        clearInterval(timer);
        pendingAddSave.done = true;
        if (pendingAddSave.newIds.indexOf(st.penId) < 0) pendingAddSave.newIds.push(st.penId);
        // afterRender will apply when it runs
        setTimeout(function () { applyPendingAddExtrasOnNav(ctx, st.penId); }, 0);
      } else if (tries > 60) {
        clearInterval(timer);
      }
    }, 250);
  }

  function applyPendingAddExtrasOnNav(ctx, penId) {
    if (!pendingAddSave) return;
    var all = pendingAddSave;
    all.newIds = all.newIds || [];
    if (all.newIds.indexOf(penId) < 0) all.newIds.push(penId);
    // apply to this pen
    var pen = findModelPen(ctx, penId);
    if (!pen) return;
    var patch = Object.assign({}, all.extras || {});
    if (all.rotation) patch['In rotation'] = 'true';
    var p = Dsave(ctx, penId, patch);
    var others = asArr(ctx.state.data && ctx.state.data.pens).map(function (x) { return x.id; }).filter(function (id) { return all.beforeIds.indexOf(id) < 0 && id !== penId; });
    others.forEach(function (oid) {
      p = p.then(function () { return Dsave(ctx, oid, patch); }).then(function () {
        var po = findModelPen(ctx, oid);
        if (all.rotation && po) return appendCarryLog(ctx, po, 'Added to carry rotation');
      }).then(function () {
        var po2 = findModelPen(ctx, oid);
        if (all.extras && all.extras['Refill'] && po2) return appendCarryLog(ctx, po2, 'Installed ' + all.extras['Refill']);
      });
    });
    if (all.rotation) {
      p = p.then(function () {
        var pen2 = findModelPen(ctx, penId);
        if (pen2) return appendCarryLog(ctx, pen2, 'Added to carry rotation');
      });
    }
    if (all.extras && all.extras['Refill']) {
      p = p.then(function () {
        var pen3 = findModelPen(ctx, penId);
        if (pen3) return appendCarryLog(ctx, pen3, 'Installed ' + all.extras['Refill']);
      });
    }
    p.then(function () {
      ctx.reload ? ctx.reload() : ctx.render();
    }).catch(function (e) { console.error(e); });
    pendingAddSave = null;
    addVenue = '';
    addRefill = '';
    addExtraFields = {};
  }

  function applyPendingAddExtras(ctx, penId) {
    applyPendingAddExtrasOnNav(ctx, penId);
  }

  // ensure details more buttons are wired after each render
  var origFinish = finish;
  finish = function (ctx, root) {
    try {
      if (lastView === 'details' && ctx.state && ctx.state.penId) {
        var pen = findModelPen(ctx, ctx.state.penId);
        if (pen) {
          wireDetailsMore(ctx, root, pen);
          wireDetailsMoreButtons(ctx, root, pen);
        }
      }
    } catch (e) { console.error(e); }
    origFinish(ctx, root);
  };

  // expose data adapter for integrator
  window.MPStitchData = Object.assign({
    read: function (pen) { return D().extras(pen); },
    write: function (obj) { return window.MPNextForm && window.MPNextForm.serializeDetails ? window.MPNextForm.serializeDetails(obj || {}) : localData.serialize(obj); },
    extras: function (pen) { return D().extras(pen); },
    save: function (ctx, penId, patch) { return Dsave(ctx, penId, patch); },
    market: function (txn) { return Dmarket(txn); },
    isArchived: function (pen) { return DisArchived(pen); },
    carryLog: function (ctx, pen) { return DcarryLog(ctx, pen); },
    notesList: function (pen) { return DnotesList(pen); },
    breakdown: function (ctx) { return Dbreakdown(ctx); },
    today: function (ctx) { return today(ctx); }
  }, window.MPStitchData || {});

  // Re-bind listeners when root changes (render replaces #mc-app)
  var origBindOnce = bindOnce;
  bindOnce = function (ctx) {
    if (listenersBound) return;
    listenersBound = true;
    var root = ctx.root ? ctx.root() : document.getElementById('mc-app') || document.body;
    root.addEventListener('click', function (ev) {
      try { handleClick(ctx, ev); } catch (e) { console.error('stitch click', e); }
    });
    root.addEventListener('submit', function (ev) {
      try { handleSubmit(ctx, ev); } catch (e) { console.error('stitch submit', e); }
    });
    // close drawer on backdrop click
    root.addEventListener('click', function (ev) {
      var dlg = ev.target;
      if (dlg && dlg.tagName === 'DIALOG' && dlg.id === 'detail-drawer') {
        try { dlg.close(); } catch (e) {}
      }
    });
  };
})();
