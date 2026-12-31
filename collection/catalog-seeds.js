(function () {
  'use strict';

  // Past-model ("old model") catalogs for makers whose shop no longer lists them.
  // Each entry points at a JSON file shaped like collection/autmog-catalog.json
  // (items with id, title, model, variant, material, mechanism, size, price,
  // currency, available, published, url, image, traits), plus optional brand/source.
  var CATALOGS = [
    { url: '/collection/spp-catalog.json', maker: 'SPP', slug: 'spp', watchId: 'spp' },
    { url: '/collection/q3d-catalog.json', maker: 'Q3D', slug: 'q3d', watchId: 'q3d' }
  ];

  var promises = {};

  function normalizeUrl(u) {
    if (typeof u !== 'string') return '';
    var s = u.trim();
    if (!s) return '';
    s = s.toLowerCase();
    s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
    s = s.replace(/^www\./, '');
    var q = s.indexOf('?');
    if (q !== -1) s = s.slice(0, q);
    var h = s.indexOf('#');
    if (h !== -1) s = s.slice(0, h);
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

  function loadOne(cfg) {
    if (!promises[cfg.slug]) {
      promises[cfg.slug] = fetch(cfg.url)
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
    return promises[cfg.slug];
  }

  // Resolves to [{ cfg, items }] for every configured catalog.
  function load() {
    return Promise.all(CATALOGS.map(function (cfg) {
      return loadOne(cfg).then(function (items) {
        return { cfg: cfg, items: items };
      });
    }));
  }

  function toCatalogItem(cfg, seed) {
    var price = typeof seed.price === 'number' ? seed.price : null;
    var currency = typeof seed.currency === 'string' ? seed.currency : '';
    return {
      catalogId: 'seed:' + cfg.slug + ':' + seed.id,
      source: 'seed',
      label: 'past',
      name: seed.title || '',
      maker: cfg.maker,
      makerSlug: cfg.slug,
      shop: cfg.maker,
      isRetailer: false,
      price: price,
      currency: price === null ? '' : currency,
      image: seed.image || '',
      date: seed.published || '',
      dateApprox: false,
      dateKind: seed.published ? 'listed' : '',
      url: seed.source_url || seed.url || '',
      inStock: false,
      _watchId: cfg.watchId,
      _pid: String(seed.id),
      _productUrl: seed.url || '',
      _altUrl: seed.url || '',
      _product: seed.title || '',
      _preorder: false,
      _line: [seed.brand || '', seed.model || ''].join(' '),
      model: seed.model || '',
      variant: seed.variant || '',
      material: seed.material || '',
      mechanism: seed.mechanism || '',
      size: seed.size || '',
      brand: seed.brand || ''
    };
  }

  function belongsTo(cfg, item) {
    if (!item) return false;
    var maker = normalizeName(item.maker || '');
    if (maker && maker === normalizeName(cfg.maker)) return true;
    if (item._watchId && String(item._watchId).toLowerCase() === cfg.watchId) return true;
    if (item.makerSlug && String(item.makerSlug).toLowerCase() === cfg.slug) return true;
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

  // Returns seed items (converted) that are not already present in existingItems.
  function merge(cfg, existingItems, seedItems) {
    var existing = Array.isArray(existingItems) ? existingItems : [];
    var seeds = Array.isArray(seedItems) ? seedItems : [];
    var urlSet = Object.create(null);
    var nameSet = Object.create(null);
    var idSet = Object.create(null);

    for (var i = 0; i < existing.length; i++) {
      var ex = existing[i];
      if (!ex) continue;
      if (ex.catalogId) idSet[ex.catalogId] = true;
      var cands = itemUrlCandidates(ex);
      for (var c = 0; c < cands.length; c++) {
        var nu = normalizeUrl(cands[c]);
        if (nu) urlSet[nu] = true;
      }
      if (belongsTo(cfg, ex)) {
        var nn = normalizeName(ex.name || '');
        if (nn) nameSet[nn] = true;
      }
    }

    var added = [];
    for (var s = 0; s < seeds.length; s++) {
      var seed = seeds[s];
      if (!seed || typeof seed !== 'object' || seed.id == null) continue;
      var converted = toCatalogItem(cfg, seed);
      if (idSet[converted.catalogId]) continue;
      var seedName = normalizeName(seed.title || '');
      // Only skip on URL when the seed has its own product URL that is already listed
      // under the same name; several variants share one product URL.
      if (seedName && nameSet[seedName]) continue;
      added.push(converted);
      idSet[converted.catalogId] = true;
      if (seedName) nameSet[seedName] = true;
    }
    return added;
  }

  window.MPCatalogSeeds = {
    catalogs: CATALOGS,
    load: load,
    merge: merge,
    normalizeUrl: normalizeUrl,
    normalizeName: normalizeName
  };
})();
