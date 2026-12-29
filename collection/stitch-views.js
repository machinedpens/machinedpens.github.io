(function () {
  'use strict';

  var D = null;
  function d() {
    if (!D) {
      D = window.MPStitchData;
      if (!D) throw new Error('MPStitchData missing');
    }
    return D;
  }

  function esc(ctx, s) {
    if (ctx && typeof ctx.esc === 'function') return ctx.esc(s == null ? '' : String(s));
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function money(ctx, n) {
    if (ctx && typeof ctx.money === 'function') {
      var formatted = String(ctx.money(n));
      return formatted.replace(/([.,]00)(?![0-9])/, '');
    }
    if (n == null || isNaN(n)) return '';
    return '$' + Math.round(Number(n));
  }

  function s(v) { return v == null ? '' : String(v); }

  function attr(ctx, v) { return esc(ctx, v); }

  function isArchived(pen) {
    var st = s(pen && pen.status);
    return st === 'Sold' || st === 'Traded' || st === 'Gifted' || st === 'Returned';
  }

  function extras(ctx, pen) {
    try {
      var fn = d().extras;
      if (typeof fn === 'function') return fn(ctx, pen) || {};
    } catch (e) {}
    var out = {};
    var r = pen && pen.raw;
    if (r && r.extraDetails && window.MPNextForm && typeof window.MPNextForm.parseDetails === 'function') {
      try { out = window.MPNextForm.parseDetails(r.extraDetails) || {}; } catch (e2) { out = {}; }
    }
    return out;
  }

  function extrasObj(pen, ctx) {
    var e = extras(ctx, pen);
    if (e && typeof e === 'object') return e;
    return {};
  }

  function pickExtra(e, names) {
    if (!e) return '';
    for (var i = 0; i < names.length; i++) {
      var k = names[i];
      for (var key in e) {
        if (Object.prototype.hasOwnProperty.call(e, key) && key.toLowerCase() === k.toLowerCase()) {
          var v = e[key];
          if (v != null && String(v).trim() !== '') return String(v).trim();
        }
      }
    }
    return '';
  }

  function acquiredLabel(ctx, pen) {
    try {
      var fn = d().acquiredLabel;
      if (typeof fn === 'function') return fn(pen, ctx) || '';
    } catch (e) {}
    return '';
  }

  function market(pen) {
    try {
      var fn = d().market;
      if (typeof fn === 'function') return fn(pen) || '';
    } catch (e) {}
    return '';
  }

  function shortDate(ctx, v) {
    try {
      var fn = d().shortDate;
      if (typeof fn === 'function') return fn(v) || '';
    } catch (e) {}
    return s(v);
  }

  function notesList(ctx, pen) {
    try {
      var fn = d().notesList;
      if (typeof fn === 'function') return fn(ctx, pen) || [];
    } catch (e) {}
    return [];
  }

  function carryLog(ctx, pen) {
    try {
      var fn = d().carryLog;
      if (typeof fn === 'function') return fn(ctx, pen) || [];
    } catch (e) {}
    return [];
  }

  function verdictOf(pen) { return s(extrasObj(pen, null).verdict || extrasObj(pen, null).verdict || (pen && pen.verdict)).trim(); }

  function penVerdict(ctx, pen) {
    var e = extrasObj(pen, ctx);
    return s(e.verdict || e.Verdict || (pen && pen.verdict)).trim();
  }

  function inRotation(ctx, pen) {
    if (isArchived(pen)) return false;
    try {
      if (pen && typeof pen.inRotation === 'boolean') return pen.inRotation;
    } catch (e) {}
    try {
      var ex = window.MPStitchData && window.MPStitchData.extras(ctx, pen);
      return !!(ex && ex.inRotation);
    } catch (e) { return false; }
  }

  function refillOf(pen) {
    if (!pen) return '';
    return s(pen.refill || pen.refillSize || pen.refill_size || '');
  }

  function fitsOf(pen) {
    if (!pen) return '';
    return s(pen.fits || pen.fitsRefills || '');
  }

  function penPrice(ctx, pen) {
    if (!pen) return '';
    var lc = pen.landedCost;
    var zero = (lc == null || Number(lc) === 0);
    if (zero) {
      var txns = pen.txns || [];
      var hasAcq = false;
      for (var i = 0; i < txns.length; i++) {
        var t = txns[i];
        if (t && (t.type === 'Buy' || t.type === 'Trade In' || t.type === 'Gift Received' || t.type === 'Upgrade/Part')) { hasAcq = true; break; }
      }
      if (!hasAcq) return '';
      if (lc == null) return '';
    }
    if (zero) {
      var gift = (pen.txns || []).some(function (t) { return t && t.type === 'Gift Received'; });
      if (gift) return 'Gift';
    }
    return money(ctx, lc);
  }

  function photoHtml(ctx, pen, imgClass, alt) {
    var out = '';
    if (ctx && typeof ctx.photo === 'function') {
      try { out = ctx.photo(pen, { imgClass: imgClass, alt: alt }); } catch (e) { out = ''; }
    }
    out = s(out);
    if (!out) {
      return '<div class="w-full h-full flex items-center justify-center text-light-outline"><span class="material-symbols-outlined text-[32px]" aria-hidden="true">stylus_note</span></div>';
    }
    if (/<img\b/i.test(out)) {
      if (imgClass && !/class=/.test(out)) {
        out = out.replace(/<img\b/i, '<img class="' + imgClass + '"');
      }
      return out;
    }
    return '<div class="w-full h-full flex items-center justify-center text-light-outline">' + out + '</div>';
  }

  function makerModel(pen) {
    var mk = s(pen && pen.maker);
    var md = s(pen && pen.model);
    if (mk && md) return mk + ' ' + md;
    return mk || md;
  }

  /* ------------------------------------------------------------------ */
  /* Filtering & sorting                                                */
  /* ------------------------------------------------------------------ */

  var MATERIALS_BASE = ['Titanium', 'Copper', 'Brass', 'Zirconium'];

  function materialChips(ctx) {
    var pens = (ctx.state && ctx.state.model && ctx.state.model.pens) || [];
    var seen = {};
    var list = MATERIALS_BASE.slice();
    MATERIALS_BASE.forEach(function (m) { seen[m.toLowerCase()] = true; });
    pens.forEach(function (p) {
      var m = s(p && p.material).trim();
      if (!m) return;
      var k = m.toLowerCase();
      if (seen[k]) return;
      seen[k] = true;
      list.push(m);
    });
    return list;
  }

  function queryMatch(ctx, pen, q) {
    if (!q) return true;
    var hay = [
      s(pen.maker), s(pen.model), s(pen.material), s(pen.variant),
      refillOf(pen), fitsOf(pen), s(pen.notes)
    ].join(' ').toLowerCase();
    return hay.indexOf(q) !== -1;
  }

  function filterPens(ctx, ui) {
    var model = (ctx.state && ctx.state.model) || {};
    var pens = (model.pens || []).slice();
    var filter = (ui && ui.filter) || 'all';
    var query = s(ui && ui.query).trim().toLowerCase();

    var out = pens.filter(function (p) {
      if (filter === 'archived') {
        if (!isArchived(p)) return false;
      } else {
        if (isArchived(p)) return false;
      }

      if (filter === 'rotation') {
        if (!inRotation(ctx, p)) return false;
      } else if (filter === 'Keeper') {
        if (penVerdict(ctx, p).toLowerCase() !== 'keeper') return false;
      } else if (filter === 'Bolt Action') {
        if (s(p.mechanism).toLowerCase().indexOf('bolt') === -1) return false;
      } else if (filter !== 'all' && filter !== 'archived') {
        if (s(p.material).toLowerCase() !== filter.toLowerCase()) return false;
      }

      if (query && !queryMatch(ctx, pen => 0 || pen, query)) return false;
      return true;
    });

    // note: queryMatch uses one arg; fix below
    if (query) {
      out = out.filter(function (p) { return queryMatch(ctx, p, query); });
    }

    var sort = (ui && ui.sort) || 'newest';
    if (sort === 'price') {
      out.sort(function (a, b) { return (Number(b.landedCost) || 0) - (Number(a.landedCost) || 0); });
    } else if (sort === 'keepers') {
      var rank = function (p) {
        var v = penVerdict(ctx, p).toLowerCase();
        if (v === 'keeper') return 0;
        if (v === 'on the fence') return 1;
        if (v === 'move on') return 2;
        return 3;
      };
      out.sort(function (a, b) {
        var r = rank(a) - rank(b);
        if (r !== 0) return r;
        var da = acquiredDateKey(a), db = acquiredDateKey(b);
        return db.localeCompare(da);
      });
    } else {
      out.sort(function (a, b) {
        var da = acquiredDateKey(a), db = acquiredDateKey(b);
        if (!da && !db) return 0;
        if (!da) return 1;
        if (!db) return -1;
        return db.localeCompare(da);
      });
    }
    return out;
  }

  function acquiredDateKey(pen) {
    var v = s(pen && pen.acquired).trim();
    return v;
  }

  /* ------------------------------------------------------------------ */
  /* Cards                                                              */
  /* ------------------------------------------------------------------ */

  function verdictBadge(ctx, pen) {
    if (isArchived(pen)) return '';
    if (penVerdict(ctx, pen).toLowerCase() === 'keeper') {
      return '<span class="absolute top-sm right-sm px-sm py-xs rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm">Keeper</span>';
    }
    return '';
  }

  function statusBadge(ctx, pen) {
    var st = s(pen && pen.status);
    if (st === 'Sold') {
      var proc = pen && pen.proceeds;
      var txt = 'Sold';
      if (proc != null && Number(proc) !== 0) txt += ' · ' + money(ctx, proc);
      return '<span class="absolute top-sm left-sm px-sm py-xs rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm">' + esc(ctx, txt) + '</span>';
    }
    if (st === 'Traded') {
      return '<span class="absolute top-sm left-sm px-sm py-xs rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm">Traded</span>';
    }
    if (st === 'Gifted' || st === 'Returned') {
      return '<span class="absolute top-sm left-sm px-sm py-xs rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm">' + esc(ctx, st) + '</span>';
    }
    if (inRotation(ctx, pen)) {
      return '<span class="absolute top-sm left-sm px-sm py-xs rounded-full bg-light-tertiary text-light-on-tertiary font-label text-label-sm">Carried</span>';
    }
    return '';
  }

  function card(ctx, pen) {
    var maker = s(pen.maker);
    var model = s(pen.model);
    var alloy = s(pen.material);
    var acq = acquiredLabel(ctx, pen);
    var subParts = [];
    if (alloy) subParts.push(alloy);
    if (acq) subParts.push(acq);
    var sub = subParts.join(' · ');
    var price = penPrice(ctx, pen);
    var refill = refillOf(pen);

    var imgWrap = '<div class="relative rounded-md bg-light-surface-container-low overflow-hidden aspect-square">' +
      photoHtml(ctx, pen, 'w-full h-full object-cover', makerModel(pen) || 'Pen photo') +
      statusBadge(ctx, pen) +
      verdictBadge(ctx, pen) +
      '</div>';

    return '<div role="button" tabindex="0" data-pen-id="' + attr(ctx, pen.id) + '" class="h-full rounded-lg bg-light-surface-container-lowest p-md shadow-[0_4px_16px_-4px_rgba(35,25,23,0.07)] border border-light-outline-variant/50 flex flex-col gap-sm text-left transition-transform duration-state-change ease-state-change hover:-translate-y-0.5 cursor-pointer">' +
      imgWrap +
      '<header class="flex flex-col gap-xs flex-1">' +
        '<span class="font-label text-label-sm text-light-on-surface-variant">' + esc(ctx, maker) + '</span>' +
        '<h3 class="font-title text-title-sm text-light-on-surface leading-snug">' + esc(ctx, model) + '</h3>' +
        '<p class="font-body text-body-sm text-light-on-surface-variant">' + esc(ctx, sub) + '</p>' +
      '</header>' +
      '<div class="pt-sm border-t border-light-outline-variant/40 flex items-center justify-between gap-xs">' +
        '<span class="font-mono text-mono-sm tabular-nums text-light-on-surface">' + esc(ctx, price) + '</span>' +
        '<span class="font-label text-label-sm text-light-primary">' + esc(ctx, refill) + '</span>' +
      '</div>' +
    '</div>';
  }

  /* ------------------------------------------------------------------ */
  /* Chips                                                              */
  /* ------------------------------------------------------------------ */

  function chip(ctx, filterKey, label, selected) {
    var cls = selected
      ? 'filter-chip inline-flex items-center gap-xs px-lg py-sm rounded-full bg-light-secondary text-light-on-secondary border border-light-secondary font-label text-label-md whitespace-nowrap'
      : 'filter-chip inline-flex items-center gap-xs px-lg py-sm rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-md whitespace-nowrap hover:bg-light-surface-container-low';
    return '<button data-filter="' + attr(ctx, filterKey) + '" aria-pressed="' + (selected ? 'true' : 'false') + '" type="button" class="' + cls + '">' +
      '<span>' + esc(ctx, label) + '</span>' +
    '</button>';
  }

  function chipsRail(ctx, ui) {
    var filter = (ui && ui.filter) || 'all';
    var out = '';
    out += chip(ctx, 'all', 'All', filter === 'all');
    out += chip(ctx, 'rotation', 'In rotation', filter === 'rotation');
    out += chip(ctx, 'Keeper', 'Keepers', filter === 'Keeper');
    materialChips(ctx).forEach(function (m) {
      out += chip(ctx, m, m, filter.toLowerCase() === m.toLowerCase() && filter !== 'all');
    });
    out += chip(ctx, 'Bolt Action', 'Bolt Action', filter === 'Bolt Action');
    out += chip(ctx, 'archived', 'Sold & Traded', filter === 'archived');
    return out;
  }

  function headingFor(filter) {
    switch (filter) {
      case 'rotation': return 'In Rotation';
      case 'Keeper': return 'Keepers';
      case 'archived': return 'Sold & Traded';
      case 'Bolt Action': return 'Bolt Action';
      case 'all': return 'All Specimens';
      default: return s(filter) || 'All Specimens';
    }
  }

  function sortLabel(sort) {
    if (sort === 'price') return 'Price';
    if (sort === 'keepers') return 'Verdict';
    return 'Newest';
  }

  /* ------------------------------------------------------------------ */
  /* Collection screen                                                  */
  /* ------------------------------------------------------------------ */

  function summaryText(ctx) {
    var model = (ctx.state && ctx.state.model) || {};
    var pens = (model.pens || []).filter(function (p) { return !isArchived(p); });
    var carried = 0;
    pens.forEach(function (p) { if (inRotation(ctx, p)) carried++; });
    return pens.length + ' pens · ' + carried + ' carried · ' + money(ctx, model.totals && model.totals.totalSpent || 0);
  }

  function collection(ctx, ui) {
    ui = ui || {};
    var model = (ctx.state && ctx.state.model) || {};
    var allPens = model.pens || [];
    var emptyCollection = allPens.length === 0;

    var list = filterPens(ctx, ui);
    var filter = ui.filter || 'all';
    var heading = headingFor(filter);
    var shown = emptyCollection ? 0 : list.length;

    var cards = '';
    if (!emptyCollection) {
      cards = list.map(function (pen) { return card(ctx, pen); }).join('');
    }

    var gridHtml = emptyCollection ? '' : cards;

    var emptyState = emptyCollection
      ? '<div id="empty-state" class="rounded-lg bg-light-surface-container-low p-xl flex flex-col items-center text-center gap-sm">' +
          '<span class="material-symbols-outlined text-[28px] text-light-on-surface-variant" aria-hidden="true">stylus_note</span>' +
          '<p class="font-title text-title-sm text-light-on-surface">No pens yet</p>' +
          '<p class="font-body text-body-sm text-light-on-surface-variant">Tap Add pen to add your first pen.</p>' +
        '</div>'
      : '<div id="empty-state" hidden class="rounded-lg bg-light-surface-container-low p-xl flex flex-col items-center text-center gap-sm">' +
          '<span class="material-symbols-outlined text-[28px] text-light-on-surface-variant" aria-hidden="true">stylus_note</span>' +
          '<p class="font-title text-title-sm text-light-on-surface">No pens match this filter</p>' +
          '<p class="font-body text-body-sm text-light-on-surface-variant">Clear the active filter or log a new specimen.</p>' +
        '</div>';

    var gridHeading = emptyCollection ? 'All Specimens' : heading;

    var html =
      '<div class="stitch-screen stitch-wrap min-h-screen max-w-md mx-auto bg-light-surface flex flex-col">' +
        '<header class="sticky top-0 z-20 bg-light-surface border-b border-light-outline-variant/50 px-page-margin pt-lg pb-md flex flex-col gap-md">' +
          '<div class="flex items-center justify-between gap-md">' +
            '<div class="flex flex-col gap-xs">' +
              '<h1 class="font-headline text-display-lg-mobile text-light-on-surface text-balance">Pen Roll</h1>' +
              '<a href="#" data-go="spending" aria-label="View spending and breakdown" class="inline-flex items-center gap-xs text-light-on-surface-variant hover:text-light-primary">' +
                '<span id="collection-summary" class="font-mono text-mono-sm tabular-nums">' + esc(ctx, summaryText(ctx)) + '</span>' +
                '<span class="material-symbols-outlined text-[16px]" aria-hidden="true">chevron_right</span>' +
              '</a>' +
            '</div>' +
            '<div class="flex items-center gap-xs">' +
              '<button id="stitch-menu-btn" type="button" aria-label="More" class="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high">' +
                '<span class="material-symbols-outlined text-[18px]" aria-hidden="true">more_horiz</span>' +
              '</button>' +
              '<button id="open-add-btn" type="button" class="inline-flex items-center justify-center gap-xs px-lg py-sm rounded-full bg-light-primary text-light-on-primary font-label text-label-md whitespace-nowrap hover:bg-light-primary-container active:scale-[0.98]">' +
                '<span class="material-symbols-outlined text-[18px]" aria-hidden="true">add</span>' +
                '<span>Add pen</span>' +
              '</button>' +
            '</div>' +
          '</div>' +
          '<div class="relative flex items-center">' +
            '<span class="material-symbols-outlined text-[18px] text-light-on-surface-variant absolute left-md pointer-events-none" aria-hidden="true">search</span>' +
            '<input id="search-input" type="search" value="' + attr(ctx, ui.query || '') + '" placeholder="Search maker, model, alloy, or refill..." aria-label="Search pen collection" style="padding-left:40px" class="w-full rounded-full border border-light-outline-variant/70 bg-light-surface-container-low pl-xl pr-2xl py-sm font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:ring-light-primary">' +
            '<button id="clear-search-btn" type="button" hidden aria-label="Clear search" class="absolute right-sm inline-flex items-center justify-center w-7 h-7 rounded-full text-light-on-surface-variant hover:bg-light-surface-container-high hover:text-light-on-surface">' +
              '<span class="material-symbols-outlined text-[16px]" aria-hidden="true">close</span>' +
            '</button>' +
          '</div>' +
          '<nav aria-label="Filter collection" class="flex items-center gap-sm overflow-x-auto no-scrollbar pb-xs">' +
            chipsRail(ctx, ui) +
          '</nav>' +
        '</header>' +
        '<main class="flex-1 px-page-margin py-lg flex flex-col gap-xl">' +
          '<section aria-label="Specimen catalog" class="flex flex-col gap-md">' +
            '<div class="flex items-center justify-between gap-sm">' +
              '<div class="flex items-baseline gap-sm">' +
                '<h2 id="grid-heading" class="font-headline text-headline-md text-light-on-surface">' + esc(ctx, gridHeading) + '</h2>' +
                '<span id="visible-count" class="font-label text-label-sm text-light-on-surface-variant tabular-nums">' + esc(ctx, shown + ' shown') + '</span>' +
              '</div>' +
              '<button id="sort-toggle-btn" type="button" aria-label="Change sort order" class="inline-flex items-center gap-xs px-md py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-low">' +
                '<span class="material-symbols-outlined text-[16px] text-light-on-surface-variant" aria-hidden="true">swap_vert</span>' +
                '<span id="sort-label">' + esc(ctx, sortLabel(ui.sort || 'newest')) + '</span>' +
              '</button>' +
            '</div>' +
            '<div id="pen-grid" class="grid grid-cols-2 gap-md items-stretch">' +
              gridHtml +
            '</div>' +
            emptyState +
          '</section>' +
        '</main>' +

        /* Detail drawer */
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
          '<div class="p-lg flex flex-col gap-lg max-h-[663px] overflow-y-auto">' +
            '<div class="flex gap-md items-center">' +
              '<div id="detail-img" class="w-24 h-24 rounded-md bg-light-surface-container-low overflow-hidden shrink-0"></div>' +
              '<div class="flex flex-col gap-xs">' +
                '<h2 id="detail-title" class="font-headline text-headline-md text-light-on-surface text-balance"></h2>' +
                '<p id="detail-alloy" class="font-body text-body-md text-light-on-surface-variant"></p>' +
              '</div>' +
            '</div>' +
            '<div class="grid grid-cols-2 gap-sm">' +
              '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Weight</span>' +
                '<span id="detail-weight" class="font-mono text-mono-md tabular-nums text-light-on-surface"></span>' +
              '</div>' +
              '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Diameter</span>' +
                '<span id="detail-diameter" class="font-mono text-mono-md tabular-nums text-light-on-surface"></span>' +
              '</div>' +
              '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Mechanism</span>' +
                '<span id="detail-mechanism" class="font-title text-title-sm text-light-on-surface"></span>' +
              '</div>' +
              '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Length</span>' +
                '<span id="detail-length" class="font-mono text-mono-md tabular-nums text-light-on-surface"></span>' +
              '</div>' +
            '</div>' +
            '<div class="rounded-md bg-light-surface-container-low p-md flex items-center justify-between gap-md">' +
              '<div class="flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Installed refill</span>' +
                '<span id="detail-refill" class="font-mono text-mono-md text-light-on-surface"></span>' +
              '</div>' +
              '<button id="swap-refill-btn" type="button" class="px-md py-sm rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-high">' +
                '<span>Swap refill</span>' +
              '</button>' +
            '</div>' +
            '<div class="flex flex-col gap-xs">' +
              '<span class="font-label text-label-sm text-light-on-surface-variant">Collector verdict</span>' +
              '<div role="group" aria-label="Specimen verdict" class="grid grid-cols-3 gap-sm">' +
                '<button type="button" data-verdict="Keeper" class="drawer-verdict-chip inline-flex items-center justify-center px-sm py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-low">' +
                  '<span>Keeper</span>' +
                '</button>' +
                '<button type="button" data-verdict="On the fence" class="drawer-verdict-chip inline-flex items-center justify-center px-sm py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-low">' +
                  '<span>On the fence</span>' +
                '</button>' +
                '<button type="button" data-verdict="Move on" class="drawer-verdict-chip inline-flex items-center justify-center px-sm py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-low">' +
                  '<span>Move on</span>' +
                '</button>' +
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
                '<button id="toggle-rotation-btn" type="button" class="flex-1 inline-flex items-center justify-center gap-sm py-md px-lg rounded-full bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container">' +
                  '<span>Remove from rotation</span>' +
                '</button>' +
                '<button id="drawer-release-btn" type="button" class="px-md py-md rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-md whitespace-nowrap hover:bg-light-surface-container-high">' +
                  '<span>Sold / Traded</span>' +
                '</button>' +
              '</div>' +
              '<a id="detail-full-link" href="#" class="inline-flex items-center justify-center gap-xs py-xs font-label text-label-md text-light-primary hover:underline rounded-full">' +
                '<span>View full page</span>' +
                '<span class="material-symbols-outlined text-[16px]" aria-hidden="true">arrow_forward</span>' +
              '</a>' +
            '</div>' +
          '</div>' +
        '</dialog>' +

        /* Add drawer */
        '<dialog id="add-drawer" aria-labelledby="add-drawer-title" class="w-full max-w-md m-auto mb-0 rounded-t-xl bg-light-surface-container-lowest text-light-on-surface p-0 shadow-[0_-8px_32px_rgba(35,25,23,0.16)]">' +
          '<header class="flex items-center justify-between px-lg py-md border-b border-light-outline-variant/50">' +
            '<h2 id="add-drawer-title" class="font-title text-title-md text-light-on-surface">Log new specimen</h2>' +
            '<button id="close-add-btn" type="button" aria-label="Close add pen form" class="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high">' +
              '<span class="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>' +
            '</button>' +
          '</header>' +
          '<form id="add-pen-form" class="p-lg flex flex-col gap-md">' +
            '<div class="grid grid-cols-2 gap-md">' +
              '<label class="flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Maker</span>' +
                '<input name="maker" required placeholder="e.g. Fellhoelter" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
              '</label>' +
              '<label class="flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Model</span>' +
                '<input name="model" required placeholder="e.g. TiBolt" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
              '</label>' +
            '</div>' +
            '<div class="grid grid-cols-2 gap-md">' +
              '<label class="flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Alloy</span>' +
                '<select name="alloy" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
                  '<option value="Titanium">Titanium</option>' +
                  '<option value="Copper">Copper</option>' +
                  '<option value="Brass">Brass</option>' +
                  '<option value="Zirconium">Zirconium</option>' +
                '</select>' +
              '</label>' +
              '<label class="flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Mechanism</span>' +
                '<select name="mechanism" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
                  '<option value="Bolt Action">Bolt Action</option>' +
                  '<option value="Click">Click</option>' +
                  '<option value="Side Click">Side Click</option>' +
                  '<option value="Capped">Capped</option>' +
                '</select>' +
              '</label>' +
            '</div>' +
            '<div class="grid grid-cols-2 gap-md">' +
              '<label class="flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Spent ($)</span>' +
                '<input name="price" type="number" step="1" min="0" value="125" required class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm font-mono text-mono-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
              '</label>' +
              '<label class="flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Acquired</span>' +
                '<select name="acquired" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
                  '<option value="Today">Today</option>' +
                  '<option value="This week">This week</option>' +
                  '<option value="Last month">Last month</option>' +
                  '<option value="Last year">Last year</option>' +
                '</select>' +
              '</label>' +
            '</div>' +
            '<button type="submit" class="mt-sm w-full inline-flex items-center justify-center py-md px-xl rounded-full bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container">' +
              '<span>Save specimen</span>' +
            '</button>' +
          '</form>' +
        '</dialog>' +
      '</div>';

    return html;
  }

  /* ------------------------------------------------------------------ */
  /* Drawer model                                                       */
  /* ------------------------------------------------------------------ */

  function drawerModel(ctx, pen) {
    pen = pen || {};
    var e = extrasObj(pen, ctx);
    var alloy = s(pen.material);
    var variant = s(pen.variant);
    var alloyLineParts = [];
    if (variant) alloyLineParts.push(variant);
    if (alloy) alloyLineParts.push(alloy);
    var alloyLine = alloyLineParts.join(' · ');

    var verdict = penVerdict(ctx, pen);
    var archived = isArchived(pen);

    var badgeText = 'In rotation';
    var badgeClass = 'px-sm py-xs rounded-full bg-light-tertiary text-light-on-tertiary font-label text-label-sm';
    if (archived) {
      badgeText = s(pen.status) || 'Archived';
      badgeClass = 'px-sm py-xs rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm';
    } else if (inRotation(ctx, pen)) {
      badgeText = 'In rotation';
    } else {
      badgeText = 'On the bench';
      badgeClass = 'px-sm py-xs rounded-full bg-light-surface-container text-light-on-surface font-label text-label-sm';
    }

    if (!verdict && !archived) {
      // still show badge
    }

    var weight = pickExtra(e, ['Weight']) || s(pen.weight);
    var diameter = pickExtra(e, ['Diameter']) || s(pen.diameter);
    var length = pickExtra(e, ['Length']) || s(pen.length);
    var mechanism = s(pen.mechanism) || pickExtra(e, ['Mechanism']);
    var refill = refillOf(pen) || pickExtra(e, ['Refill', 'Installed refill']);

    var notes = s(pen.notes) || '';
    if (!notes) {
      var list = notesList(ctx, pen);
      if (Array.isArray(list) && list.length) {
        var last = list[list.length - 1];
        notes = typeof last === 'string' ? last : s(last && (last.text || last.note || last.body));
      }
    }

    var toggleText = archived
      ? 'Restore to roll'
      : (inRotation(ctx, pen) ? 'Remove from rotation' : 'Add to carry rotation');

    return {
      makerLine: s(pen.maker),
      title: s(pen.model),
      alloyLine: alloyLine,
      weight: weight || '—',
      diameter: diameter || '—',
      mechanism: mechanism || '—',
      length: length || '—',
      refill: refill || '—',
      notes: notes || '—',
      verdict: verdict || '',
      badgeText: badgeText,
      badgeClass: badgeClass,
      toggleText: toggleText,
      showRelease: !archived,
      archived: archived
    };
  }

  /* ------------------------------------------------------------------ */
  /* Pen details screen                                                 */
  /* ------------------------------------------------------------------ */

  function provenanceText(ctx, pen) {
    var mkt = market(pen);
    var mk = s(pen.maker);
    var seller = s(pen.seller || pen.counterparty || '');
    var txns = pen.txns || [];
    if (!seller) {
      for (var i = 0; i < txns.length; i++) {
        var t = txns[i];
        if (t && t.counterparty && (t.type === 'Buy' || t.type === 'Trade In' || t.type === 'Gift Received')) {
          seller = s(t.counterparty);
          break;
        }
      }
    }
    var rawMarket = '';
    for (var j = 0; j < txns.length; j++) {
      if (txns[j] && txns[j].raw && txns[j].raw.market) { rawMarket = s(txns[j].raw.market); break; }
    }
    var m = mkt || rawMarket;
    if (m.toLowerCase() === 'primary' || m.toLowerCase() === 'direct') {
      return mk ? ('Direct from ' + mk) : 'Direct';
    }
    if (m.toLowerCase() === 'secondary') {
      return seller ? ('Secondary · ' + seller) : 'Secondary';
    }
    if (seller) return seller;
    return '';
  }

  function verdictChip(ctx, val, current) {
    var sel = current && current.toLowerCase() === val.toLowerCase();
    var cls = sel
      ? 'verdict-chip inline-flex items-center justify-center px-md py-sm rounded-full bg-light-secondary text-light-on-secondary border border-light-secondary font-label text-label-md whitespace-nowrap'
      : 'verdict-chip inline-flex items-center justify-center px-md py-sm rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-md whitespace-nowrap hover:bg-light-surface-container-low';
    return '<button type="button" data-verdict="' + attr(ctx, val) + '" aria-pressed="' + (sel ? 'true' : 'false') + '" class="' + cls + '">' +
      '<span>' + esc(ctx, val) + '</span>' +
    '</button>';
  }

  function specCell(ctx, label, value, id, mono) {
    return '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs">' +
      '<span class="font-label text-label-sm text-light-on-surface-variant">' + esc(ctx, label) + '</span>' +
      '<span id="' + attr(ctx, id) + '" class="' + (mono ? 'font-mono text-mono-md tabular-nums' : 'font-title text-title-sm') + ' text-light-on-surface">' + esc(ctx, value) + '</span>' +
    '</div>';
  }

  function details(ctx, pen) {
    pen = pen || {};
    var e = extrasObj(pen, ctx);
    var archived = isArchived(pen);
    var rot = inRotation(ctx, pen);
    var verdict = penVerdict(ctx, pen);

    var maker = s(pen.maker);
    var model = s(pen.model);
    var acq = acquiredLabel(ctx, pen);
    var price = penPrice(ctx, pen);
    var acqPrice = 'Acquired' + (acq ? ' ' + acq : '') + (price ? ' · ' + price : '');

    var finishParts = [];
    var variant = s(pen.variant);
    var material = s(pen.material);
    if (variant) finishParts.push(variant);
    if (material) finishParts.push(material);
    var finishLine = finishParts.join(' · ');

    var prov = provenanceText(ctx, pen);

    var weight = pickExtra(e, ['Weight']) || s(pen.weight);
    var diameter = pickExtra(e, ['Diameter']) || s(pen.diameter);
    var length = pickExtra(e, ['Length']) || s(pen.length);
    var mechanism = s(pen.mechanism) || pickExtra(e, ['Mechanism']);
    var clip = pickExtra(e, ['Clip']);

    // Edit drawer: prefill from stored values only (never derived text or landed cost).
    var rawTxns = (ctx.state && ctx.state.data && Array.isArray(ctx.state.data.txns)) ? ctx.state.data.txns : (pen.txns || []);
    var editBuy = null;
    for (var bi = 0; bi < rawTxns.length; bi++) {
      var bt = rawTxns[bi];
      if (bt && String(bt.penId) === String(pen.id) && bt.type === 'Buy') { editBuy = bt; break; }
    }
    var editPrice = editBuy && editBuy.amount != null ? String(editBuy.amount) : '';
    var editCur = editBuy && editBuy.currency ? String(editBuy.currency).toUpperCase() : '';
    var editPriceLabel = 'Price' + (editCur && editCur !== 'USD' ? ' (' + editCur + ')' : ' ($)');
    var editProv = editBuy ? s(editBuy.counterparty) : '';
    if (!editProv) {
      var rawPenX = null;
      var rawPensX = (ctx.state && ctx.state.data && ctx.state.data.pens) || [];
      for (var pi = 0; pi < rawPensX.length; pi++) { if (rawPensX[pi] && String(rawPensX[pi].id) === String(pen.id)) rawPenX = rawPensX[pi]; }
      var detX = {};
      try { if (window.MPNextForm && rawPenX && rawPenX.extraDetails) detX = window.MPNextForm.parseDetails(rawPenX.extraDetails) || {}; } catch (eX) { detX = {}; }
      editProv = s(detX['Seller'] || detX['Provenance'] || '');
    }
    var editMech = s(pen.mechanism);
    var editWeight = pickExtra(e, ['Weight']);
    var editDiameter = pickExtra(e, ['Diameter']);
    var editLength = pickExtra(e, ['Length']);

    var specCells = '';
    if (weight) specCells += specCell(ctx, 'Weight', weight, 'spec-weight', true);
    if (diameter) specCells += specCell(ctx, 'Diameter', diameter, 'spec-diameter', true);
    if (length) specCells += specCell(ctx, 'Length', length, 'spec-length', true);
    if (mechanism) specCells += specCell(ctx, 'Mechanism', mechanism, 'spec-mechanism', false);
    if (clip) specCells += specCell(ctx, 'Clip', clip, 'spec-clip', false);

    var specsHtml;
    if (specCells) {
      specsHtml = '<div class="grid grid-cols-3 gap-sm">' + specCells + '</div>';
    } else {
      specsHtml = '<div class="rounded-lg bg-light-surface-container-low p-md flex items-center justify-between gap-md border border-light-outline-variant/40">' +
        '<span class="font-body text-body-sm text-light-on-surface-variant">No specs yet</span>' +
        '<button type="button" data-action="edit" class="px-md py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-primary font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-low">Add specs</button>' +
      '</div>';
    }

    var refill = refillOf(pen) || pickExtra(e, ['Refill', 'Installed refill']);
    var ink = s(pen.ink) || pickExtra(e, ['Ink']);
    var fits = fitsOf(pen) || pickExtra(e, ['Fits']);
    var refillSection;
    if (refill || ink || fits) {
      var fitsTags = '';
      if (fits) {
        var parts = fits.split(/[,;|]/).map(function (x) { return x.trim(); }).filter(Boolean);
        if (!parts.length) parts = [fits];
        parts.forEach(function (fp) {
          fitsTags += '<span class="px-sm py-xs rounded-full bg-light-surface-container text-light-on-surface font-label text-label-sm">' + esc(ctx, fp) + '</span>';
        });
        fitsTags = '<div class="pt-sm border-t border-light-outline-variant/40 flex items-center gap-xs flex-wrap">' +
          '<span class="font-label text-label-sm text-light-on-surface-variant mr-xs">Fits:</span>' + fitsTags +
        '</div>';
      }
      refillSection =
        '<section aria-label="Refill setup" class="flex flex-col gap-md">' +
          '<h3 class="font-title text-title-md text-light-on-surface">Refill &amp; Ink</h3>' +
          '<div class="rounded-lg bg-light-surface-container-lowest p-lg border border-light-outline-variant/50 flex flex-col gap-md">' +
            '<div class="flex items-center justify-between gap-md">' +
              '<div class="flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Currently installed</span>' +
                '<span id="current-refill" class="font-mono text-mono-md text-light-on-surface">' + esc(ctx, refill) + '</span>' +
                (ink ? '<span id="current-ink" class="font-body text-body-sm text-light-on-surface-variant">' + esc(ctx, ink) + '</span>' : '<span id="current-ink" class="font-body text-body-sm text-light-on-surface-variant"></span>') +
              '</div>' +
              '<button id="swap-refill-btn" type="button" data-action="swap-refill" class="px-md py-sm rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-high">' +
                '<span>Swap refill</span>' +
              '</button>' +
            '</div>' +
            fitsTags +
          '</div>' +
        '</section>';
    } else {
      refillSection =
        '<section aria-label="Refill setup" class="flex flex-col gap-md">' +
          '<h3 class="font-title text-title-md text-light-on-surface">Refill &amp; Ink</h3>' +
          '<div class="flex items-center justify-between gap-md">' +
            '<span class="font-body text-body-sm text-light-on-surface-variant">No refill recorded</span>' +
            '<button id="swap-refill-btn" type="button" data-action="swap-refill" class="px-md py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-primary font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-low">Add refill</button>' +
          '</div>' +
        '</section>';
    }

    var notes = notesList(ctx, pen);
    var notesHtml = '';
    var notesCount = Array.isArray(notes) ? notes.length : 0;
    if (notesCount) {
      notesHtml = notes.map(function (n) {
        var text = typeof n === 'string' ? n : s(n && (n.text || n.note || n.body));
        var date = (n && typeof n === 'object') ? (n.date || n.when || n.created || n.at) : '';
        var label = date ? shortDate(ctx, date) : 'Notes';
        return '<li class="rounded-lg bg-light-surface-container-low p-md flex flex-col gap-xs">' +
          '<span class="font-mono text-mono-sm text-light-on-surface-variant">' + esc(ctx, label) + '</span>' +
          '<p class="font-body text-body-md text-light-on-surface text-pretty max-w-prose">' + esc(ctx, text) + '</p>' +
        '</li>';
      }).join('');
    } else {
      notesHtml = '<li class="rounded-lg bg-light-surface-container-low p-md flex flex-col gap-xs">' +
        '<p class="font-body text-body-sm text-light-on-surface-variant">No bench notes yet.</p>' +
      '</li>';
    }

    var carry = carryLog(ctx, pen);
    var carryHtml = '';
    var carryCount = Array.isArray(carry) ? carry.length : 0;
    if (carryCount) {
      carryHtml = carry.map(function (c) {
        var text = typeof c === 'string' ? c : s(c && (c.text || c.note || c.label || c.event || c.description));
        var date = (c && typeof c === 'object') ? (c.date || c.when) : '';
        return '<li class="rounded-md bg-light-surface-container-lowest px-md py-sm border border-light-outline-variant/40 flex items-center justify-between gap-sm">' +
          '<span class="font-body text-body-sm text-light-on-surface">' + esc(ctx, text) + '</span>' +
          '<span class="font-mono text-mono-sm tabular-nums text-light-on-surface-variant">' + esc(ctx, date ? shortDate(ctx, date) : '') + '</span>' +
        '</li>';
      }).join('');
    } else {
      carryHtml = '<li class="rounded-md bg-light-surface-container-lowest px-md py-sm border border-light-outline-variant/40 flex items-center justify-between gap-sm">' +
        '<span class="font-body text-body-sm text-light-on-surface-variant">Not carried yet</span>' +
        '<span class="font-mono text-mono-sm tabular-nums text-light-on-surface-variant"></span>' +
      '</li>';
    }

    // Extra details from "other" labels (excluding known spec keys)
    var knownKeys = ['weight', 'diameter', 'length', 'mechanism', 'clip', 'refill', 'installed refill', 'ink', 'fits', 'verdict', 'value currency'];
    var extraCells = '';
    var otherObj = e && (e.other || e.Other || null);
    var extraPairs = [];
    if (otherObj && typeof otherObj === 'object') {
      for (var k in otherObj) {
        if (!Object.prototype.hasOwnProperty.call(otherObj, k)) continue;
        var vv = otherObj[k];
        if (vv == null || String(vv).trim() === '') continue;
        extraPairs.push([k, String(vv)]);
      }
    } else if (e && typeof e === 'object') {
      for (var kk in e) {
        if (!Object.prototype.hasOwnProperty.call(e, kk)) continue;
        if (kk === 'other' || kk === 'Other') continue;
        if (knownKeys.indexOf(kk.toLowerCase()) !== -1) continue;
        var v2 = e[kk];
        if (v2 == null || String(v2).trim() === '') continue;
        extraPairs.push([kk, String(v2)]);
      }
    }
    if (extraPairs.length) {
      extraCells = '<div class="grid grid-cols-2 gap-sm">' + extraPairs.map(function (pair) {
        return '<div class="rounded-md bg-light-surface-container-low p-md flex flex-col gap-xs">' +
          '<span class="font-label text-label-sm text-light-on-surface-variant">' + esc(ctx, pair[0]) + '</span>' +
          '<span class="font-mono text-mono-md tabular-nums text-light-on-surface">' + esc(ctx, pair[1]) + '</span>' +
        '</div>';
      }).join('') + '</div>';
    }
    var detailsSection = extraPairs.length
      ? '<section aria-label="Details" class="flex flex-col gap-md">' +
          '<h3 class="font-title text-title-md text-light-on-surface">Details</h3>' +
          extraCells +
        '</section>'
      : '';

    var verdictUpdated = '';
    var vDate = e.verdictUpdated || e['Verdict updated'] || pen.verdictUpdated || '';
    if (vDate) verdictUpdated = 'Updated ' + shortDate(ctx, vDate);

    var rotationPill = archived
      ? '<span id="rotation-pill" class="px-md py-xs rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm whitespace-nowrap">' + esc(ctx, s(pen.status) || 'Archived') + '</span>'
      : (rot
          ? '<span id="rotation-pill" class="px-md py-xs rounded-full bg-light-tertiary text-light-on-tertiary font-label text-label-sm whitespace-nowrap">In rotation</span>'
          : '<span id="rotation-pill" class="px-md py-xs rounded-full bg-light-surface-container text-light-on-surface font-label text-label-sm whitespace-nowrap">On the bench</span>');

    var toggleCarryText = archived
      ? 'Restore to roll'
      : (rot ? 'Remove from rotation' : 'Add to carry rotation');

    var footerButtons = archived
      ? '<div class="pt-sm pb-lg flex items-center gap-sm">' +
          '<button id="toggle-carry-btn" type="button" class="flex-1 inline-flex items-center justify-center gap-sm px-lg py-md rounded-full bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container active:scale-[0.98]">' +
            '<span>' + esc(ctx, 'Restore to roll') + '</span>' +
          '</button>' +
          '<span id="open-release-btn-hidden" hidden></span>' +
        '</div>'
      : '<div class="pt-sm pb-lg flex items-center gap-sm">' +
          '<button id="toggle-carry-btn" type="button" class="flex-1 inline-flex items-center justify-center gap-sm px-lg py-md rounded-full bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container active:scale-[0.98]">' +
            '<span>' + esc(ctx, toggleCarryText) + '</span>' +
          '</button>' +
          '<button id="open-release-btn" type="button" class="inline-flex items-center justify-center px-lg py-md rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-lg whitespace-nowrap hover:bg-light-surface-container-high">' +
            '<span>Sold / Traded</span>' +
          '</button>' +
        '</div>';

    var archivedNotice = archived
      ? '<section aria-label="Status" class="rounded-lg bg-light-surface-container-low p-md border border-light-outline-variant/40 flex items-center justify-between gap-md">' +
          '<span class="font-label text-label-sm text-light-on-surface-variant">Status</span>' +
          '<span id="archived-status" class="font-title text-title-sm text-light-on-surface">' + esc(ctx, s(pen.status) || 'Archived') + '</span>' +
        '</section>'
      : '';

    var moreRow =
      '<div class="pt-sm border-t border-light-outline-variant/40 flex flex-col gap-sm">' +
        '<span class="font-label text-label-sm text-light-on-surface-variant">More</span>' +
        '<div class="flex items-center gap-md flex-wrap">' +
          '<button type="button" data-action="duplicate" class="px-md py-xs rounded-full bg-light-surface-container-low border border-light-outline-variant font-label text-label-sm text-light-on-surface">Duplicate</button>' +
          '<button type="button" data-action="delete" class="px-md py-xs rounded-full bg-light-surface-container-low border border-light-outline-variant font-label text-label-sm text-light-error">Delete pen</button>' +
          '<button type="button" data-action="add-photos" class="px-md py-xs rounded-full bg-light-surface-container-low border border-light-outline-variant font-label text-label-sm text-light-on-surface">Add photos</button>' +
        '</div>' +
      '</div>';

    var html =
      '<div class="stitch-screen stitch-wrap min-h-screen max-w-md mx-auto bg-light-surface flex flex-col">' +
        '<header class="sticky top-0 z-20 bg-light-surface border-b border-light-outline-variant/50 px-page-margin py-md flex items-center justify-between gap-md">' +
          '<div class="flex items-center gap-md">' +
            '<a href="#" data-go="collection" aria-label="Back to Pen Collection" class="inline-flex items-center justify-center w-10 h-10 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high">' +
              '<span class="material-symbols-outlined text-[20px]" aria-hidden="true">arrow_back</span>' +
            '</a>' +
            '<h1 class="font-headline text-headline-md text-light-on-surface">Specimen Details</h1>' +
          '</div>' +
          '<div class="flex items-center gap-xs">' +
            rotationPill +
            '<button id="open-edit-btn" type="button" aria-label="Edit specimen details" class="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high">' +
              '<span class="material-symbols-outlined text-[18px]" aria-hidden="true">edit</span>' +
            '</button>' +
          '</div>' +
        '</header>' +
        '<main class="flex-1 px-page-margin py-lg flex flex-col gap-xl">' +
          archivedNotice +
          '<section aria-label="Specimen overview" class="flex flex-col gap-md">' +
            '<article class="rounded-lg bg-light-surface-container-lowest p-md shadow-[0_4px_16px_-4px_rgba(35,25,23,0.08)] border border-light-outline-variant/50 flex flex-col gap-md">' +
              '<div id="spec-img" class="rounded-md bg-light-surface-container-low overflow-hidden aspect-[4/3]">' +
                photoHtml(ctx, pen, 'w-full h-full object-cover', makerModel(pen) || 'Pen photo') +
              '</div>' +
              '<header class="flex flex-col gap-xs px-xs pb-xs">' +
                '<div class="flex items-center justify-between gap-sm">' +
                  '<span id="spec-maker" class="font-label text-label-md text-light-on-surface-variant">' + esc(ctx, maker) + '</span>' +
                  '<span id="spec-acquired-price" class="font-mono text-mono-sm tabular-nums text-light-on-surface-variant">' + esc(ctx, acqPrice) + '</span>' +
                '</div>' +
                '<h2 id="spec-model" class="font-headline text-display-lg-mobile text-light-on-surface text-balance">' + esc(ctx, model) + '</h2>' +
                '<p id="spec-finish" class="font-body text-body-md text-light-on-surface-variant">' + esc(ctx, finishLine) + '</p>' +
                (prov
                  ? '<div class="pt-xs mt-xs border-t border-light-outline-variant/40 flex items-center justify-between gap-sm">' +
                      '<span class="font-label text-label-sm text-light-on-surface-variant">Provenance</span>' +
                      '<span id="spec-provenance" class="font-body text-body-sm text-light-on-surface">' + esc(ctx, prov) + '</span>' +
                    '</div>'
                  : '<div class="pt-xs mt-xs border-t border-light-outline-variant/40 flex items-center justify-between gap-sm" hidden></div>') +
              '</header>' +
            '</article>' +
          '</section>' +
          '<section aria-label="Collector verdict" class="flex flex-col gap-md">' +
            '<div class="flex items-baseline justify-between gap-sm">' +
              '<h3 class="font-title text-title-md text-light-on-surface">Collector Verdict</h3>' +
              '<span id="verdict-status" class="font-mono text-mono-sm text-light-on-surface-variant">' + esc(ctx, verdictUpdated) + '</span>' +
            '</div>' +
            '<div role="group" aria-label="Pen verdict" class="grid grid-cols-3 gap-sm">' +
              verdictChip(ctx, 'Keeper', verdict) +
              verdictChip(ctx, 'On the fence', verdict) +
              verdictChip(ctx, 'Move on', verdict) +
            '</div>' +
          '</section>' +
          '<section aria-label="Machined specifications" class="flex flex-col gap-md">' +
            '<h3 class="font-title text-title-md text-light-on-surface">Machined Specs</h3>' +
            specsHtml +
          '</section>' +
          refillSection +
          '<section aria-label="Patina and bench notes" class="flex flex-col gap-md">' +
            '<div class="flex items-baseline justify-between gap-sm">' +
              '<h3 class="font-title text-title-md text-light-on-surface">Patina &amp; Bench Notes</h3>' +
              '<span id="notes-count" class="font-mono text-mono-sm tabular-nums text-light-on-surface-variant">' + esc(ctx, notesCount + (notesCount === 1 ? ' entry' : ' entries')) + '</span>' +
            '</div>' +
            '<form id="add-note-form" class="flex items-center gap-sm">' +
              '<input id="note-input" type="text" placeholder="Jot a quick thought as it breaks in..." aria-label="Add a quick note" class="flex-1 rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-md py-sm font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:ring-light-primary">' +
              '<button type="submit" class="px-md py-sm rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm whitespace-nowrap hover:bg-light-surface-container-high">' +
                '<span>Add note</span>' +
              '</button>' +
            '</form>' +
            '<ul id="notes-list" class="flex flex-col gap-sm">' + notesHtml + '</ul>' +
          '</section>' +
          '<section aria-label="Carry history" class="flex flex-col gap-md">' +
            '<div class="flex items-baseline justify-between">' +
              '<h3 class="font-title text-title-md text-light-on-surface">Carry Log</h3>' +
              '<span id="carry-count" class="font-mono text-mono-sm tabular-nums text-light-on-surface-variant">' + esc(ctx, carryCount + (carryCount === 1 ? ' entry' : ' entries')) + '</span>' +
            '</div>' +
            '<ul id="carry-log-list" class="flex flex-col gap-sm">' + carryHtml + '</ul>' +
          '</section>' +
          detailsSection +
          footerButtons +
          moreRow +
        '</main>' +

        '<dialog id="release-drawer" aria-labelledby="release-drawer-title" class="w-full max-w-md m-auto mb-0 rounded-t-xl bg-light-surface-container-lowest text-light-on-surface p-0 shadow-[0_-8px_32px_rgba(35,25,23,0.16)]">' +
          '<header class="flex items-center justify-between px-lg py-md border-b border-light-outline-variant/50">' +
            '<h2 id="release-drawer-title" class="font-title text-title-md text-light-on-surface">Log sale or trade</h2>' +
            '<button id="close-release-btn" type="button" aria-label="Close sale or trade form" class="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high">' +
              '<span class="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>' +
            '</button>' +
          '</header>' +
          '<form id="release-form" class="p-lg flex flex-col gap-md">' +
            '<div role="group" aria-label="Outcome type" class="grid grid-cols-2 gap-sm">' +
              '<button type="button" data-release-type="sold" aria-pressed="true" class="release-type-btn px-md py-sm rounded-full bg-light-secondary text-light-on-secondary border border-light-secondary font-label text-label-md">' +
                '<span>Sold</span>' +
              '</button>' +
              '<button type="button" data-release-type="traded" aria-pressed="false" class="release-type-btn px-md py-sm rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-md hover:bg-light-surface-container-low">' +
                '<span>Traded</span>' +
              '</button>' +
            '</div>' +
            '<div id="sold-fields" class="grid grid-cols-2 gap-md">' +
              '<label class="flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Recovered ($)</span>' +
                '<input id="sale-price-input" type="number" min="0" step="1" value="110" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm font-mono text-mono-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
              '</label>' +
              '<label class="flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">When</span>' +
                '<select id="sale-when-select" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
                  '<option value="Today">Today</option>' +
                  '<option value="This week">This week</option>' +
                  '<option value="Last month">Last month</option>' +
                '</select>' +
              '</label>' +
            '</div>' +
            '<div id="trade-fields" hidden class="flex flex-col gap-md">' +
              '<label class="flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Traded for</span>' +
                '<input id="trade-for-input" type="text" placeholder="e.g. Fellhoelter TiBolt" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
              '</label>' +
            '</div>' +
            '<button type="submit" class="mt-sm w-full inline-flex items-center justify-center py-md px-xl rounded-full bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container">' +
              '<span>Record &amp; archive</span>' +
            '</button>' +
          '</form>' +
        '</dialog>' +

        '<dialog id="edit-drawer" aria-labelledby="edit-drawer-title" class="w-full max-w-md m-auto mb-0 max-h-[90dvh] overflow-y-auto rounded-t-xl bg-light-surface-container-lowest text-light-on-surface p-0 shadow-[0_-8px_32px_rgba(35,25,23,0.16)]">' +
          '<header class="sticky top-0 z-10 flex items-center justify-between px-lg py-md border-b border-light-outline-variant/50 bg-light-surface-container-lowest">' +
            '<h2 id="edit-drawer-title" class="font-title text-title-md text-light-on-surface">Edit pen</h2>' +
            '<button id="close-edit-btn" type="button" aria-label="Close edit drawer" class="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high">' +
              '<span class="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>' +
            '</button>' +
          '</header>' +
          '<form id="edit-form" class="p-lg flex flex-col gap-md max-h-[calc(90dvh-64px)] overflow-y-auto overscroll-contain">' +
            '<div class="grid grid-cols-2 gap-sm">' +
'<label class="flex flex-col gap-xs">' +
  '<span class="font-label text-label-sm text-light-on-surface-variant">Maker</span>' +
  '<input id="edit-maker" type="text" value="' + attr(ctx, maker) + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
'</label>' +
'<label class="flex flex-col gap-xs">' +
  '<span class="font-label text-label-sm text-light-on-surface-variant">Model</span>' +
  '<input id="edit-model" type="text" value="' + attr(ctx, model) + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
'</label>' +
'</div>' +
            '<div class="grid grid-cols-2 gap-sm">' +
'<label class="flex flex-col gap-xs">' +
  '<span class="font-label text-label-sm text-light-on-surface-variant">Finish</span>' +
  '<input id="edit-finish" type="text" value="' + attr(ctx, variant) + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
'</label>' +
'<label class="flex flex-col gap-xs">' +
  '<span class="font-label text-label-sm text-light-on-surface-variant">Material</span>' +
  '<input id="edit-material" type="text" value="' + attr(ctx, material) + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
'</label>' +
'</div>' +
            '<div class="grid grid-cols-2 gap-sm">' +
'<label class="flex flex-col gap-xs">' +
  '<span class="font-label text-label-sm text-light-on-surface-variant">' + esc(ctx, editPriceLabel) + '</span>' +
  '<input id="edit-price" type="number" min="0" step="any" inputmode="decimal" value="' + attr(ctx, editPrice) + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm font-mono text-mono-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
'</label>' +
'<label class="flex flex-col gap-xs">' +
  '<span class="font-label text-label-sm text-light-on-surface-variant">Mechanism</span>' +
  '<input id="edit-mechanism" type="text" value="' + attr(ctx, editMech) + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
'</label>' +
'</div>' +
            '<div class="grid grid-cols-2 gap-sm">' +
'<label class="flex flex-col gap-xs">' +
  '<span class="font-label text-label-sm text-light-on-surface-variant">Clip</span>' +
  '<input id="edit-clip" type="text" value="' + attr(ctx, clip) + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
'</label>' +
'<label class="flex flex-col gap-xs">' +
  '<span class="font-label text-label-sm text-light-on-surface-variant">Provenance / seller</span>' +
  '<input id="edit-provenance" type="text" value="' + attr(ctx, editProv) + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm text-body-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
'</label>' +
'</div>' +
            '<div class="grid grid-cols-3 gap-sm">' +
'<label class="flex flex-col gap-xs">' +
  '<span class="font-label text-label-sm text-light-on-surface-variant">Weight</span>' +
  '<input id="edit-weight" type="text" value="' + attr(ctx, editWeight) + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm font-mono text-mono-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
'</label>' +
'<label class="flex flex-col gap-xs">' +
  '<span class="font-label text-label-sm text-light-on-surface-variant">Diameter</span>' +
  '<input id="edit-diameter" type="text" value="' + attr(ctx, editDiameter) + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm font-mono text-mono-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
'</label>' +
'<label class="flex flex-col gap-xs">' +
  '<span class="font-label text-label-sm text-light-on-surface-variant">Length</span>' +
  '<input id="edit-length" type="text" value="' + attr(ctx, editLength) + '" class="rounded-md border border-light-outline-variant bg-light-surface-container-low px-md py-sm font-mono text-mono-md text-light-on-surface focus:border-light-primary focus:ring-light-primary">' +
'</label>' +
'</div>' +
            '<button type="submit" class="mt-sm w-full inline-flex items-center justify-center py-md px-xl rounded-full bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container">' +
              '<span>Save changes</span>' +
            '</button>' +
          '</form>' +
        '</dialog>' +
      '</div>';

    return html;
  }

  /* ------------------------------------------------------------------ */
  /* Spending screen                                                    */
  /* ------------------------------------------------------------------ */

  function daysBetween(from, to) {
    var a = Date.parse(from + 'T00:00:00');
    var b = Date.parse(to + 'T00:00:00');
    if (isNaN(a) || isNaN(b)) return Infinity;
    return (b - a) / 86400000;
  }

  function spending(ctx, ui) {
    ui = ui || {};
    var model = (ctx.state && ctx.state.model) || {};
    var totals = model.totals || {};
    var pensAll = model.pens || [];
    var today = model.today || new Date().toISOString().slice(0, 10);

    var pool = pensAll;
    if (Array.isArray(ui.range)) {
      var set = {};
      ui.range.forEach(function (id) { set[id] = true; });
      pool = pensAll.filter(function (p) { return set[p.id]; });
    }

    var totalSpent = Number(totals.totalSpent) || 0;
    var recovered = 0;
    if (totals.realizedFromSales != null && !isNaN(Number(totals.realizedFromSales))) {
      recovered = Number(totals.realizedFromSales);
    } else {
      pool.forEach(function (p) {
        if (p.status === 'Sold' && p.proceeds != null) recovered += Number(p.proceeds) || 0;
      });
    }
    var net = totalSpent - recovered;
    var avg = pool.length ? Math.round(totalSpent / pool.length) : 0;

    // Last 30 days spend from txns
    var recent = 0;
    var txns = model.txns || [];
    txns.forEach(function (t) {
      if (!t) return;
      if (t.date && (t.cashFlow != null ? Number(t.cashFlow) < 0 : true)) {
        var dd = daysBetween(t.date, today);
        if (dd >= 0 && dd <= 30) {
          if (t.cashFlow != null) recent += Math.abs(Number(t.cashFlow)) || 0;
          else if (t.amount != null) recent += Number(t.amount) || 0;
        }
      }
    });

    var ownedCount = totals.ownedNow != null ? Number(totals.ownedNow) : pool.filter(function (p) { return !isArchived(p); }).length;
    var archivedCount = pool.filter(function (p) { return isArchived(p); }).length;

    var makerSet = {}, alloySet = {};
    pool.forEach(function (p) {
      var mk = s(p.maker).trim();
      if (mk) makerSet[mk.toLowerCase()] = mk;
      var al = s(p.material).trim();
      if (al) alloySet[al.toLowerCase()] = al;
    });
    var makersCount = Object.keys(makerSet).length;
    var alloysCount = Object.keys(alloySet).length;

    var keepers = 0, fence = 0, out = 0;
    pool.forEach(function (p) {
      var v = penVerdict(ctx, p).toLowerCase();
      if (v === 'keeper') keepers++;
      else if (v === 'on the fence') fence++;
      else if (v === 'move on') out++;
    });

    // Breakdown
    var by = ui.by || 'alloy';
    var mode = ui.mode || 'spend';
    var groups = {};
    pool.forEach(function (p) {
      var key;
      if (by === 'maker') key = s(p.maker).trim() || 'Unknown';
      else if (by === 'refill') key = refillOf(p).trim() || 'Unknown';
      else key = s(p.material).trim() || 'Unknown';
      var k = key.toLowerCase();
      if (!groups[k]) groups[k] = { key: key, label: key, count: 0, spend: 0, penIds: [] };
      groups[k].count++;
      groups[k].spend += Number(p.landedCost) || 0;
      groups[k].penIds.push(p.id);
    });
    var rows = Object.keys(groups).map(function (k) { return groups[k]; });
    rows.sort(function (a, b) {
      if (mode === 'count') {
        if (b.count !== a.count) return b.count - a.count;
      }
      return b.spend - a.spend;
    });
    var maxVal = 0;
    rows.forEach(function (r) {
      var v = mode === 'count' ? r.count : r.spend;
      if (v > maxVal) maxVal = v;
    });
    var barColors = ['bg-light-secondary', 'bg-light-primary', 'bg-light-tertiary', 'bg-light-primary-container'];
    var breakdownHtml = rows.map(function (r, i) {
      var val = mode === 'count' ? r.count : r.spend;
      var pct = maxVal > 0 ? Math.round(val / maxVal * 100) : 0;
      if (pct < 4 && val > 0) pct = 4;
      var color = barColors[i % barColors.length];
      var valueText = mode === 'count' ? String(r.count) : money(ctx, r.spend);
      return '<button type="button" data-breakdown-key="' + attr(ctx, r.key) + '" data-breakdown-by="' + attr(ctx, by) + '" class="w-full text-left rounded-md bg-light-surface-container-low p-md flex flex-col gap-sm hover:bg-light-surface-container">' +
        '<div class="flex items-baseline justify-between gap-sm">' +
          '<div class="flex items-baseline gap-sm">' +
            '<span class="font-title text-title-sm text-light-on-surface">' + esc(ctx, r.label) + '</span>' +
            '<span class="font-body text-body-sm text-light-on-surface-variant">' + esc(ctx, r.count + (r.count === 1 ? ' pen' : ' pens')) + '</span>' +
          '</div>' +
          '<span class="font-mono text-mono-md tabular-nums text-light-on-surface">' + esc(ctx, valueText) + '</span>' +
        '</div>' +
        '<div class="w-full h-2 rounded-full bg-light-surface-container-highest overflow-hidden">' +
          '<div class="h-full rounded-full ' + color + '" style="width: ' + pct + '%"></div>' +
        '</div>' +
      '</button>';
    }).join('');
    if (!breakdownHtml) {
      breakdownHtml = '<div class="rounded-md bg-light-surface-container-low p-md"><span class="font-body text-body-sm text-light-on-surface-variant">Nothing to break down yet.</span></div>';
    }

    // Acquisitions
    var acqPens = pool.filter(function (p) { return p.acquired || p.status === 'Owned'; });
    acqPens.sort(function (a, b) {
      var da = s(a.acquired), db = s(b.acquired);
      if (!da && !db) return 0;
      if (!da) return 1;
      if (!db) return -1;
      return db.localeCompare(da);
    });
    acqPens = acqPens.slice(0, 50);
    var acqHtml = acqPens.map(function (p) {
      var al = s(p.material);
      var lab = acquiredLabel(ctx, p);
      var subParts = [];
      if (al) subParts.push(al);
      if (lab) subParts.push(lab);
      var sub = subParts.join(' · ');
      var price = penPrice(ctx, p);
      return '<li>' +
        '<button type="button" data-pen-id="' + attr(ctx, p.id) + '" class="w-full text-left rounded-md bg-light-surface-container-lowest p-md border border-light-outline-variant/50 flex items-center justify-between gap-md hover:bg-light-surface-container-low">' +
          '<div class="flex flex-col gap-xs">' +
            '<span class="font-title text-title-sm text-light-on-surface">' + esc(ctx, makerModel(p)) + '</span>' +
            '<span class="font-body text-body-sm text-light-on-surface-variant">' + esc(ctx, sub) + '</span>' +
          '</div>' +
          '<div class="flex items-center gap-xs">' +
            '<span class="font-mono text-mono-md tabular-nums text-light-on-surface">' + esc(ctx, price) + '</span>' +
            '<span class="material-symbols-outlined text-[16px] text-light-on-surface-variant" aria-hidden="true">chevron_right</span>' +
          '</div>' +
        '</button>' +
      '</li>';
    }).join('');
    var acqSection = acqHtml
      ? '<section aria-label="Acquisition timeline" class="flex flex-col gap-md pb-lg">' +
          '<h2 class="font-title text-title-md text-light-on-surface">Acquisitions</h2>' +
          '<ul id="acquisitions-list" class="flex flex-col gap-sm">' + acqHtml + '</ul>' +
        '</section>'
      : '';

    // Sales & trades
    var archivedPens = pool.filter(function (p) { return p.status === 'Sold' || p.status === 'Traded'; });
    var salesHtml = archivedPens.map(function (p) {
      var title = makerModel(p);
      if (p.status === 'Sold') {
        var when = p.soldDate || p.releaseDate || p.acquired || '';
        var whenLabel = when ? shortDate(ctx, when) : '';
        var paid = (p.landedCost != null) ? (' (paid ' + money(ctx, p.landedCost) + ')') : '';
        var sub = 'Sold' + (whenLabel ? ' · ' + whenLabel : '') + paid;
        var proc = p.proceeds != null ? Number(p.proceeds) : 0;
        var procText = (proc >= 0 ? '+$' : '-$') ;
        procText = '' + money(ctx, proc);
        if (!/^[+-]/.test(procText)) procText = (proc >= 0 ? '+' : '') + procText;
        return '<li class="rounded-md bg-light-surface-container-lowest p-md border border-light-outline-variant/50 flex items-center justify-between gap-md">' +
          '<div class="flex flex-col gap-xs">' +
            '<span class="font-title text-title-sm text-light-on-surface">' + esc(ctx, title) + '</span>' +
            '<span class="font-body text-body-sm text-light-on-surface-variant">' + esc(ctx, sub) + '</span>' +
          '</div>' +
          '<span class="font-mono text-mono-md tabular-nums text-light-tertiary">' + esc(ctx, procText) + '</span>' +
        '</li>';
      }
      // Traded
      var tradeWhen = p.tradedDate || p.releaseDate || p.acquired || '';
      var tradeWhenLabel = tradeWhen ? shortDate(ctx, tradeWhen) : '';
      var counterparty = '';
      var txnsP = p.txns || [];
      for (var i = 0; i < txnsP.length; i++) {
        if (txnsP[i] && txnsP[i].type === 'Trade Out' && txnsP[i].counterparty) { counterparty = s(txnsP[i].counterparty); break; }
      }
      var subT = 'Traded';
      if (counterparty) subT += ' for ' + counterparty;
      if (tradeWhenLabel) subT += ' · ' + tradeWhenLabel;
      return '<li class="rounded-md bg-light-surface-container-lowest p-md border border-light-outline-variant/50 flex items-center justify-between gap-md">' +
        '<div class="flex flex-col gap-xs">' +
          '<span class="font-title text-title-sm text-light-on-surface">' + esc(ctx, title) + '</span>' +
          '<span class="font-body text-body-sm text-light-on-surface-variant">' + esc(ctx, subT) + '</span>' +
        '</div>' +
        '<span class="px-sm py-xs rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm whitespace-nowrap">Trade</span>' +
      '</li>';
    }).join('');
    var salesSection = salesHtml
      ? '<section aria-label="Sales and trades" class="flex flex-col gap-md pb-lg">' +
          '<div class="flex items-baseline justify-between gap-sm">' +
            '<h2 class="font-title text-title-md text-light-on-surface">Sales &amp; Trades</h2>' +
            '<span id="sales-count" class="font-mono text-mono-sm tabular-nums text-light-on-surface-variant">' + esc(ctx, archivedPens.length + ' archived') + '</span>' +
          '</div>' +
          '<ul id="sales-list" class="flex flex-col gap-sm">' + salesHtml + '</ul>' +
        '</section>'
      : '';

    // Sweet spot
    var sweet = null;
    try {
      var fn = d().sweetSpot;
      if (typeof fn === 'function') sweet = fn(ctx);
    } catch (e) { sweet = null; }

    var sweetSection = '';
    if (sweet) {
      var sw = s(sweet.weight || sweet.weightRange || '');
      var sd = s(sweet.diameter || sweet.diameterRange || sweet.dia || '');
      var sf = s(sweet.format || sweet.topFormat || sweet.refill || '');
      var swKeepers = sweet.keepers != null ? String(sweet.keepers) : (keepers + ' Keepers');
      var swDirect = sweet.direct && typeof sweet.direct === 'object' ? (sweet.direct.total ? 'Direct: ' + sweet.direct.kept + '/' + sweet.direct.total + ' kept' : '') : s(sweet.direct || sweet.directLabel || '');
      var swSecondary = sweet.secondary && typeof sweet.secondary === 'object' ? (sweet.secondary.total ? 'Secondary: ' + sweet.secondary.kept + '/' + sweet.secondary.total + ' kept' : '') : s(sweet.secondary || sweet.secondaryLabel || '');
      var swBlurb = s(sweet.blurb || sweet.description || sweet.sentence || '');
      sweetSection =
        '<section aria-label="Collector sweet spot" class="flex flex-col gap-md">' +
          '<div class="flex items-baseline justify-between gap-sm">' +
            '<h2 class="font-title text-title-md text-light-on-surface">Your Sweet Spot</h2>' +
            '<span id="sweet-keepers" class="font-mono text-mono-sm text-light-on-surface-variant">' + esc(ctx, swKeepers) + '</span>' +
          '</div>' +
          '<div class="rounded-lg bg-light-surface-container-low p-lg flex flex-col gap-md border border-light-outline-variant/50">' +
            '<div class="grid grid-cols-3 gap-sm">' +
              '<div class="rounded-md bg-light-surface-container-lowest p-sm flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Weight</span>' +
                '<span id="sweet-weight" class="font-mono text-mono-sm tabular-nums text-light-on-surface">' + esc(ctx, sw) + '</span>' +
              '</div>' +
              '<div class="rounded-md bg-light-surface-container-lowest p-sm flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Diameter</span>' +
                '<span id="sweet-dia" class="font-mono text-mono-sm tabular-nums text-light-on-surface">' + esc(ctx, sd) + '</span>' +
              '</div>' +
              '<div class="rounded-md bg-light-surface-container-lowest p-sm flex flex-col gap-xs">' +
                '<span class="font-label text-label-sm text-light-on-surface-variant">Top Format</span>' +
                '<span id="sweet-format" class="font-mono text-mono-sm text-light-primary">' + esc(ctx, sf) + '</span>' +
              '</div>' +
            '</div>' +
            (swBlurb ? '<p class="font-body text-body-sm text-light-on-surface-variant text-pretty">' + esc(ctx, swBlurb) + '</p>' : '') +
            '<div class="flex flex-wrap gap-xs pt-xs border-t border-light-outline-variant/40">' +
              (swDirect ? '<span id="sweet-direct" class="px-sm py-xs rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm">' + esc(ctx, swDirect) + '</span>' : '<span id="sweet-direct" hidden></span>') +
              (swSecondary ? '<span id="sweet-secondary" class="px-sm py-xs rounded-full bg-light-surface-container text-light-on-surface font-label text-label-sm">' + esc(ctx, swSecondary) + '</span>' : '<span id="sweet-secondary" hidden></span>') +
            '</div>' +
          '</div>' +
        '</section>';
    }

    function metricTab(val, label, active) {
      var cls = active
        ? 'metric-tab px-md py-xs rounded-full bg-light-secondary text-light-on-secondary border border-light-secondary font-label text-label-sm'
        : 'metric-tab px-md py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm hover:bg-light-surface-container-low';
      return '<button type="button" data-metric="' + val + '" aria-pressed="' + (active ? 'true' : 'false') + '" class="' + cls + '"><span>' + esc(ctx, label) + '</span></button>';
    }
    function viewTab(val, label, active) {
      var cls = active
        ? 'breakdown-tab px-md py-xs rounded-full bg-light-secondary text-light-on-secondary border border-light-secondary font-label text-label-sm'
        : 'breakdown-tab px-md py-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm hover:bg-light-surface-container-low';
      return '<button type="button" data-view="' + val + '" aria-pressed="' + (active ? 'true' : 'false') + '" class="' + cls + '"><span>' + esc(ctx, label) + '</span></button>';
    }

    var recoveredText = (recovered > 0 ? '+' : '') + money(ctx, recovered);

    var html =
      '<div class="stitch-screen stitch-wrap min-h-screen max-w-md mx-auto bg-light-surface flex flex-col">' +
        '<header class="sticky top-0 z-20 bg-light-surface border-b border-light-outline-variant/50 px-page-margin py-md flex items-center justify-between gap-md">' +
          '<div class="flex items-center gap-md">' +
            '<a href="#" data-go="collection" aria-label="Back to Pen Collection" class="inline-flex items-center justify-center w-10 h-10 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high">' +
              '<span class="material-symbols-outlined text-[20px]" aria-hidden="true">arrow_back</span>' +
            '</a>' +
            '<h1 class="font-headline text-headline-md text-light-on-surface">Spending</h1>' +
          '</div>' +
          '<span class="font-label text-label-sm text-light-on-surface-variant">' + esc(ctx, pool.length + (pool.length === 1 ? ' specimen' : ' specimens')) + '</span>' +
        '</header>' +
        '<main class="flex-1 px-page-margin py-lg flex flex-col gap-xl">' +
          '<section aria-label="Total collection spend">' +
            '<article class="rounded-lg bg-light-surface-container-lowest p-lg shadow-[0_4px_16px_-4px_rgba(35,25,23,0.08)] border border-light-outline-variant/50 flex flex-col gap-md">' +
              '<div class="flex items-start justify-between gap-sm">' +
                '<div class="flex flex-col gap-xs">' +
                  '<span class="font-label text-label-md text-light-on-surface-variant">Total invested</span>' +
                  '<p id="hero-total" class="font-headline text-display-lg-mobile tabular-nums text-light-on-surface">' + esc(ctx, money(ctx, totalSpent)) + '</p>' +
                '</div>' +
                '<div class="flex flex-col items-end gap-xs">' +
                  '<span id="hero-avg" class="px-md py-xs rounded-full bg-light-surface-container text-light-on-surface font-label text-label-sm tabular-nums">' + esc(ctx, money(ctx, avg) + ' avg') + '</span>' +
                  '<span id="hero-net" class="font-mono text-mono-sm tabular-nums text-light-tertiary">' + esc(ctx, money(ctx, net) + ' net') + '</span>' +
                '</div>' +
              '</div>' +
              '<div class="grid grid-cols-2 gap-sm pt-sm border-t border-light-outline-variant/40">' +
                '<div class="flex flex-col gap-xs">' +
                  '<span class="font-label text-label-sm text-light-on-surface-variant">Last 30 days</span>' +
                  '<span id="hero-recent" class="font-mono text-mono-md tabular-nums text-light-primary">' + esc(ctx, money(ctx, recent)) + '</span>' +
                '</div>' +
                '<div class="flex flex-col gap-xs">' +
                  '<span class="font-label text-label-sm text-light-on-surface-variant">Recovered (sales)</span>' +
                  '<span id="hero-recovered" class="font-mono text-mono-md tabular-nums text-light-tertiary">' + esc(ctx, recoveredText) + '</span>' +
                '</div>' +
              '</div>' +
            '</article>' +
          '</section>' +
          '<section aria-label="Collection stats" class="grid grid-cols-3 gap-sm">' +
            '<div class="rounded-md bg-light-surface-container-lowest p-md border border-light-outline-variant/50 flex flex-col gap-xs">' +
              '<span class="font-label text-label-sm text-light-on-surface-variant">In Roll</span>' +
              '<span id="stat-active" class="font-mono text-mono-md tabular-nums text-light-on-surface">' + esc(ctx, ownedCount + ' active') + '</span>' +
              '<span id="stat-archived" class="font-body text-body-sm text-light-on-surface-variant">' + esc(ctx, archivedCount + ' archived') + '</span>' +
            '</div>' +
            '<div class="rounded-md bg-light-surface-container-lowest p-md border border-light-outline-variant/50 flex flex-col gap-xs">' +
              '<span class="font-label text-label-sm text-light-on-surface-variant">Makers</span>' +
              '<span id="stat-makers" class="font-mono text-mono-md tabular-nums text-light-on-surface">' + esc(ctx, makersCount + (makersCount === 1 ? ' maker' : ' makers')) + '</span>' +
              '<span id="stat-alloys" class="font-body text-body-sm text-light-on-surface-variant">' + esc(ctx, alloysCount + (alloysCount === 1 ? ' alloy' : ' alloys')) + '</span>' +
            '</div>' +
            '<div class="rounded-md bg-light-surface-container-lowest p-md border border-light-outline-variant/50 flex flex-col gap-xs">' +
              '<span class="font-label text-label-sm text-light-on-surface-variant">Verdicts</span>' +
              '<span id="stat-keepers" class="font-mono text-mono-md tabular-nums text-light-tertiary">' + esc(ctx, keepers + (keepers === 1 ? ' Keeper' : ' Keepers')) + '</span>' +
              '<span id="stat-verdicts-sub" class="font-body text-body-sm text-light-on-surface-variant">' + esc(ctx, fence + ' fence · ' + out + ' out') + '</span>' +
            '</div>' +
          '</section>' +
          sweetSection +
          '<section aria-label="Spend breakdown" class="flex flex-col gap-md">' +
            '<div class="flex items-center justify-between gap-sm">' +
              '<h2 class="font-title text-title-md text-light-on-surface">Breakdown</h2>' +
              '<div class="flex items-center gap-xs" role="group" aria-label="Breakdown metric">' +
                metricTab('spend', 'Spend', mode === 'spend') +
                metricTab('count', 'Count', mode === 'count') +
              '</div>' +
            '</div>' +
            '<div class="flex items-center gap-xs flex-wrap" role="tablist" aria-label="Breakdown grouping">' +
              viewTab('alloy', 'By Alloy', by === 'alloy') +
              viewTab('maker', 'By Maker', by === 'maker') +
              viewTab('refill', 'By Refill Size', by === 'refill') +
            '</div>' +
            '<div id="breakdown-list" class="flex flex-col gap-sm">' + breakdownHtml + '</div>' +
          '</section>' +
          acqSection +
          salesSection +
        '</main>' +
      '</div>';

    return html;
  }

  /* ------------------------------------------------------------------ */
  /* Pens sheet                                                         */
  /* ------------------------------------------------------------------ */

  function pensSheet(ctx, title, pens) {
    pens = pens || [];
    var rows = pens.map(function (p) {
      var price = penPrice(ctx, p);
      return '<li>' +
        '<button type="button" data-pen-id="' + attr(ctx, p.id) + '" class="w-full text-left rounded-md bg-light-surface-container-lowest p-sm border border-light-outline-variant/50 flex items-center gap-sm hover:bg-light-surface-container-low">' +
          '<div class="w-12 h-12 rounded-md bg-light-surface-container-low overflow-hidden shrink-0">' +
            photoHtml(ctx, p, 'w-full h-full object-cover', makerModel(p) || 'Pen photo') +
          '</div>' +
          '<div class="flex flex-1 flex-col gap-xs min-w-0">' +
            '<span class="font-label text-label-sm text-light-on-surface-variant">' + esc(ctx, s(p.maker)) + '</span>' +
            '<span class="font-title text-title-sm text-light-on-surface truncate">' + esc(ctx, s(p.model)) + '</span>' +
          '</div>' +
          '<span class="font-mono text-mono-sm tabular-nums text-light-on-surface">' + esc(ctx, price) + '</span>' +
        '</button>' +
      '</li>';
    }).join('');

    return '<dialog id="pens-sheet" aria-labelledby="pens-sheet-title" class="w-full max-w-md m-auto mb-0 rounded-t-xl bg-light-surface-container-lowest text-light-on-surface p-0 shadow-[0_-8px_32px_rgba(35,25,23,0.16)]">' +
      '<header class="flex items-center justify-between px-lg py-md border-b border-light-outline-variant/50">' +
        '<h2 id="pens-sheet-title" class="font-title text-title-md text-light-on-surface">' + esc(ctx, title || 'Pens') + '</h2>' +
        '<button id="close-pens-sheet-btn" type="button" aria-label="Close" class="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container text-light-on-surface hover:bg-light-surface-container-high">' +
          '<span class="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>' +
        '</button>' +
      '</header>' +
      '<div class="p-lg max-h-[663px] overflow-y-auto">' +
        (rows
          ? '<ul class="flex flex-col gap-sm">' + rows + '</ul>'
          : '<p class="font-body text-body-sm text-light-on-surface-variant">No pens.</p>') +
      '</div>' +
    '</dialog>';
  }

  window.MPStitchViews = {
    collection: collection,
    filterPens: filterPens,
    drawerModel: drawerModel,
    details: details,
    spending: spending,
    pensSheet: pensSheet
  };
})();
