(function () {
  'use strict';

  var SEED_URL = '/collection/autmog-catalog.json';
  var MAKER = 'Autmog';
  var MAKER_SLUG = 'autmog';
  var WATCH_ID = 'autmog';
  var CURRENCY = 'CAD';

  var seedPromise = null;

  function normalizeUrl(u) {
    if (typeof u !== 'string') return '';
    var s = u.trim();
    if (!s) return '';
    s = s.toLowerCase();
    // strip protocol
    s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
    // strip leading www.
    s = s.replace(/^www\./, '');
    // strip query string and hash
    var q = s.indexOf('?');
    if (q !== -1) s = s.slice(0, q);
    var h = s.indexOf('#');
    if (h !== -1) s = s.slice(0, h);
    // strip trailing slashes
    s = s.replace(/\/+$/, '');
    return s;
  }

  function normalizeName(s) {
    if (typeof s !== 'string') return '';
    return s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/^\s+|\s+$/g, '')
      .replace(/\s+/g, ' ');
  }

  function load() {
    if (!seedPromise) {
      seedPromise = fetch(SEED_URL)
        .then(function (res) {
          if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 'error'));
          return res.json();
        })
        .then(function (data) {
          if (data && Array.isArray(data.items)) return data.items;
          return [];
        })
        .catch(function () {
          return [];
        });
    }
    return seedPromise;
  }

  function toCatalogItem(seed) {
    var available = !!seed.available;
    var price = typeof seed.price === 'number' ? seed.price : null;
    var item = {
      catalogId: 'seed:autmog:' + seed.id,
      source: 'seed',
      label: available ? 'current' : 'soldout',
      name: seed.title || '',
      maker: MAKER,
      makerSlug: MAKER_SLUG,
      shop: MAKER,
      isRetailer: false,
      price: price,
      currency: CURRENCY,
      image: seed.image || '',
      date: seed.published || '',
      dateApprox: false,
      dateKind: 'listed',
      url: seed.url || '',
      inStock: available,
      _watchId: WATCH_ID,
      _pid: seed.id,
      _productUrl: seed.url || '',
      _altUrl: seed.url || '',
      _product: seed.title || '',
      _preorder: false,
      model: seed.model || '',
      variant: seed.variant || '',
      material: seed.material || '',
      mechanism: seed.mechanism || '',
      size: seed.size || ''
    };
    return item;
  }

  function isAutmogItem(item) {
    if (!item) return false;
    var maker = normalizeName(item.maker || '');
    if (maker && maker === normalizeName(MAKER)) return true;
    if (item._watchId && String(item._watchId).toLowerCase() === WATCH_ID) return true;
    if (item.makerSlug && String(item.makerSlug).toLowerCase() === MAKER_SLUG) return true;
    return false;
  }

  function itemUrlCandidates(item) {
    var out = [];
    if (!item) return out;
    if (item.url) out.push(item.url);
    if (item._productUrl) out.push(item._productUrl);
    if (item._altUrl) out.push(item._altUrl);
    return out;
  }

  function merge(existingItems, seedItems) {
    var existing = Array.isArray(existingItems) ? existingItems : [];
    var seeds = Array.isArray(seedItems) ? seedItems : [];

    var urlSet = Object.create(null);
    var nameSet = Object.create(null);

    for (var i = 0; i < existing.length; i++) {
      var ex = existing[i];
      if (!ex) continue;
      var cands = itemUrlCandidates(ex);
      for (var c = 0; c < cands.length; c++) {
        var nu = normalizeUrl(cands[c]);
        if (nu) urlSet[nu] = true;
      }
      if (isAutmogItem(ex)) {
        var nn = normalizeName(ex.name || '');
        if (nn) nameSet[nn] = true;
      }
    }

    var added = [];
    for (var s = 0; s < seeds.length; s++) {
      var seed = seeds[s];
      if (!seed || typeof seed !== 'object') continue;
      var seedUrl = normalizeUrl(seed.url);
      var seedName = normalizeName(seed.title || '');
      if (seedUrl && urlSet[seedUrl]) continue;
      if (seedName && nameSet[seedName]) continue;

      var converted = toCatalogItem(seed);
      added.push(converted);

      if (seedUrl) urlSet[seedUrl] = true;
      if (seedName) nameSet[seedName] = true;
    }

    return added;
  }

  window.MPCatalogAutmog = {
    load: load,
    merge: merge,
    normalizeUrl: normalizeUrl,
    normalizeName: normalizeName
  };
})();
