(function () {
  'use strict';

  var SLUGS = [
    'billetspin',
    'confounded-machine',
    'grimsmo',
    'machinewise',
    'magnus-pens',
    'oz-machine-company',
    'seguin',
    'tactile-turn',
    'the-right-choice-painting-company'
  ];

  var LABEL_ORDER = { current: 0, soldout: 1, past: 2 };

  var state = {
    promise: null,
    catalog: null
  };

  function fetchJson(url) {
    if (typeof fetch !== 'function') return Promise.resolve(null);
    return fetch(url).then(function (res) {
      if (!res || !res.ok) return null;
      return res.json().catch(function () { return null; });
    }).catch(function () { return null; });
  }

  function asArray(v) { return Array.isArray(v) ? v : []; }
  function asObj(v) { return v && typeof v === 'object' ? v : {}; }

  function normalize(str) {
    if (str == null) return '';
    return String(str).toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function normUrl(u) {
    if (!u) return '';
    return String(u).replace(/\/+$/, '');
  }

  function parsePrice(v) {
    if (v == null) return null;
    if (typeof v === 'object') return parsePrice(v.amount);
    if (typeof v === 'number') return isFinite(v) ? v : null;
    var s = String(v).trim();
    if (!s) return null;
    var m = s.match(/-?\d[\d,]*(?:\.\d+)?/);
    if (!m) return null;
    var n = parseFloat(m[0].replace(/,/g, ''));
    return isFinite(n) ? n : null;
  }

  function isoDate(v) {
    if (!v) return '';
    var s = String(v).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    var d = new Date(s);
    if (isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10);
  }

  function roundWhole(n) { return Math.round(n); }

  function compact(v) { return normalize(v).replace(/ /g, ''); }

  function looseUrl(u) {
    return String(u || '').split('#')[0].split('?')[0].replace(/\/+$/, '')
      .replace(/^https?:\/\/(www\.)?/i, '').toLowerCase();
  }

  function buildCatalog(raw) {
    var restockState = asObj(raw.restockState);
    var restocks = asObj(raw.restocks);
    var archive = asObj(raw.archive);
    var stockImages = asObj(raw.stockImages);
    var makersRaw = asObj(raw.makers);
    var historyBySlug = asObj(raw.historyBySlug);

    var watches = asObj(restockState.watches);
    var watchMeta = {};
    asArray(restocks.watch).forEach(function (w) {
      if (w && w.id != null) watchMeta[String(w.id)] = w;
    });
    var imageMap = asObj(stockImages.images);
    var makerNames = {};
    asArray(makersRaw.makers).forEach(function (v) {
      if (v && v.slug) makerNames[v.slug] = v.name || v.slug;
    });
    // Model History carries the makers' own spelling (for example, BilletSPIN).
    SLUGS.forEach(function (slug) {
      var h = asObj(historyBySlug[slug]);
      if (h.name) makerNames[slug] = h.name;
    });
    var brandNames = Object.create(null);
    Object.keys(makerNames).forEach(function (slug) {
      brandNames[compact(slug)] = slug;
      brandNames[compact(makerNames[slug])] = slug;
    });
    asArray(makersRaw.makers).forEach(function (v) {
      if (v && v.slug && v.name) brandNames[compact(v.name)] = v.slug;
    });
    var aliases = asObj(asObj(raw.aliases).aliases);
    Object.keys(aliases).forEach(function (a) {
      if (aliases[a] && makerNames[aliases[a]]) brandNames[compact(a)] = aliases[a];
    });
    function canonical(name) {
      var slug = brandNames[compact(name)];
      return slug ? makerNames[slug] : name;
    }

    var swItems = [];
    var swById = {};

    Object.keys(watches).forEach(function (watchId) {
      var w = asObj(watches[watchId]);
      var meta = asObj(watchMeta[watchId]);
      var watchLabel = meta.label || w.label || w.name || '';
      var watchSlug = meta.maker_slug || w.maker_slug || '';
      var isRetailer = !!meta.retailer;
      var products = asObj(w.products);

      Object.keys(products).forEach(function (pid) {
        var p = asObj(products[pid]);
        var maker = canonical(p.brand || makerNames[watchSlug] || watchLabel || '');
        var available = !!p.available;
        var priceObj = asObj(p.price);
        var price = priceObj.amount != null ? (typeof priceObj.amount === 'number' ? priceObj.amount : parsePrice(priceObj.amount)) : null;
        var currency = priceObj.currency || '';
        var productUrl = p.product_url || p.url || '';
        var image = imageMap[p.product_url] || imageMap[p.url] || '';
        var listedAt = isoDate(p.listed_at);
        var catalogId = 'sw:' + watchId + ':' + pid;

        var item = {
          catalogId: catalogId,
          source: 'sw',
          label: available ? 'current' : 'soldout',
          name: p.name || '',
          maker: maker,
          makerSlug: watchSlug,
          shop: watchLabel,
          isRetailer: isRetailer,
          price: price,
          currency: currency,
          image: image,
          date: listedAt,
          dateApprox: false,
          dateKind: listedAt ? 'listed' : '',
          url: productUrl,
          inStock: available,
          _watchId: watchId,
          _pid: pid,
          _productUrl: p.product_url || p.url || '',
          _altUrl: p.url || '',
          _product: p.product || p.name || '',
          _preorder: !!p.preorder
        };
        swItems.push(item);
        swById[catalogId] = item;
      });
    });

    var histItems = [];
    var histById = {};

    SLUGS.forEach(function (slug) {
      var data = asObj(historyBySlug[slug]);
      var makerName = makerNames[slug] || data.name || slug;
      var list = asArray(data.pens || data.items || data.entries || data);
      list.forEach(function (entry) {
        if (!entry || typeof entry !== 'object') return;
        var id = entry.id != null ? String(entry.id) : '';
        if (!id) return;
        var catalogId = 'hist:' + slug + ':' + id;
        var date = isoDate(entry.date);
        var histCurrency = entry.currency || (/^\s*CA\$/i.test(String(entry.price || '')) ? 'CAD' : 'USD');
        var item = {
          catalogId: catalogId,
          source: 'hist',
          label: 'past',
          name: entry.title || entry.name || '',
          maker: makerName,
          makerSlug: slug,
          shop: '',
          isRetailer: false,
          price: parsePrice(entry.price),
          currency: histCurrency,
          image: entry.thumb || entry.img || entry.image || '',
          date: date,
          dateApprox: !!entry.date_approx,
          dateKind: 'released',
          url: '/makers/' + slug + '/',
          inStock: null,
          _title: entry.title || entry.name || '',
          _line: entry.line || '',
          _pageUrl: entry.pageUrl || entry.url || '',
          _img: entry.img || '',
          _thumb: entry.thumb || ''
        };
        histItems.push(item);
        histById[catalogId] = item;
      });
    });

    // Keep products that only remain in public restock events.
    var swUrls = Object.create(null);
    var swNamed = Object.create(null);
    swItems.forEach(function (it) {
      if (it.url) swUrls[it._watchId + '|' + looseUrl(it.url)] = it;
      swNamed[it._watchId + '|' + normalize(it.name)] = it;
    });
    asArray(restocks.restocks).concat(asArray(archive.events)).forEach(function (ev) {
      if (!ev || !ev.watch_id) return;
      var wid = String(ev.watch_id);
      var name = ev.product_name || ev.product || '';
      if (!name) return;
      var url = ev.product_url || '';
      var existing = swNamed[wid + '|' + normalize(name)] || (url && swUrls[wid + '|' + looseUrl(url)]);
      if (existing) {
        // Different variants can share a product URL; keep distinct variant names.
        if (normalize(existing.name) === normalize(name) || !existing._product) {
          if (existing.price == null && ev.price != null) {
            existing.price = parsePrice(ev.price);
            existing.currency = (ev.price && ev.price.currency) || 'USD';
          }
          return;
        }
      }
      var m = String(ev.id || '').match(/^[a-z]+-(.+)-(\d{8}T\d{6})$/);
      var pid = '';
      if (m && m[1].indexOf(wid + '-') === 0) pid = m[1].slice(wid.length + 1);
      if (!pid) return;
      var id = 'sw:' + wid + ':' + pid;
      if (swById[id]) return;
      var meta = asObj(watchMeta[wid]);
      var slug = ev.maker_slug || (!meta.retailer && meta.maker_slug) || '';
      var maker = canonical(ev.brand || ev.maker || makerNames[slug] || meta.label || '');
      var item = {
        catalogId: id, source: 'sw', label: 'soldout', name: name,
        maker: maker, makerSlug: slug, shop: meta.label || '',
        isRetailer: !!meta.retailer,
        price: parsePrice(ev.price),
        currency: (ev.price && typeof ev.price === 'object' && ev.price.currency) || 'USD',
        image: imageMap[url] || '', date: '', dateApprox: false, dateKind: 'listed',
        url: url, inStock: false, _watchId: wid, _pid: pid, _productUrl: url,
        _preorder: !!ev.preorder, _product: ev.product || name
      };
      swItems.push(item);
      swById[id] = item;
      if (url) swUrls[wid + '|' + looseUrl(url)] = item;
      swNamed[wid + '|' + normalize(name)] = item;
    });

    // Fill missing thumbnails from the same URL or the same product elsewhere.
    var imageUrls = Object.create(null), imageNames = Object.create(null);
    Object.keys(imageMap).forEach(function (u) {
      if (imageMap[u]) imageUrls[looseUrl(u)] = imageMap[u];
    });
    histItems.concat(swItems).forEach(function (it) {
      if (!it.image) return;
      var k = compact(it.maker);
      if (k) {
        var nk = k + '|' + normalize(it.name);
        if (!imageNames[nk]) imageNames[nk] = it.image;
      }
    });
    swItems.forEach(function (it) {
      if (it.image) return;
      it.image = imageUrls[looseUrl(it.url)] || imageUrls[looseUrl(it._altUrl)] ||
        imageNames[compact(it.maker) + '|' + normalize(it.name)] || '';
    });

    var allItems = swItems.concat(histItems);
    var searchIndex = allItems.map(function (item) {
      var hay = normalize([item.maker, item.shop, item.name, item._line || ''].join(' '));
      return { item: item, hay: hay, words: hay ? hay.split(' ') : [] };
    });

    return {
      ready: true,
      _raw: raw,
      _swItems: swItems,
      _swById: swById,
      _histItems: histItems,
      _histById: histById,
      _archive: archive,
      _restocks: restocks,
      _searchIndex: searchIndex,
      _watchMeta: watchMeta
    };
  }

  function load() {
    if (state.promise) return state.promise;

    var urls = [
      '/data/restock-state.json',
      '/data/restocks.json',
      '/data/maker-history-archive.json',
      '/data/stock-images.json',
      '/makers.json'
    ];
    SLUGS.forEach(function (slug) {
      urls.push('/data/history/' + slug + '.json');
    });
    urls.push('/data/retailer-brand-aliases.json');

    var p = Promise.all(urls.map(fetchJson)).then(function (results) {
      var raw = {
        restockState: results[0] || {},
        restocks: results[1] || {},
        archive: results[2] || {},
        stockImages: results[3] || {},
        makers: results[4] || {},
        historyBySlug: {}
      };
      SLUGS.forEach(function (slug, i) {
        raw.historyBySlug[slug] = results[5 + i] || {};
      });
      raw.aliases = results[5 + SLUGS.length] || {};
      var catalog = buildCatalog(raw);
      var seeded = Promise.resolve();
      function addSeeded(extra) {
        extra.forEach(function (it) {
          catalog._swItems.push(it);
          catalog._swById[it.catalogId] = it;
          // Seed items arrive after the search index is built, so index them here too.
          var hay = normalize([it.maker, it.shop, it.name, it._line || ''].join(' '));
          catalog._searchIndex.push({ item: it, hay: hay, words: hay ? hay.split(' ') : [] });
        });
      }
      var seedJobs = [];
      if (window.MPCatalogAutmog) {
        seedJobs.push(window.MPCatalogAutmog.load().then(function (seed) {
          addSeeded(window.MPCatalogAutmog.merge(catalog._swItems.concat(catalog._histItems), seed));
        }).catch(function () {}));
      }
      if (window.MPCatalogSeeds) {
        seedJobs.push(window.MPCatalogSeeds.load().then(function (loaded) {
          loaded.forEach(function (entry) {
            addSeeded(window.MPCatalogSeeds.merge(entry.cfg, catalog._swItems.concat(catalog._histItems), entry.items));
          });
        }).catch(function () {}));
      }
      seeded = Promise.all(seedJobs);
      return seeded.then(function () {
        state.catalog = catalog;
        return catalog;
      });
    }).catch(function (err) {
      state.promise = null;
      state.catalog = null;
      throw err;
    });

    state.promise = p;
    return p;
  }

  function ensureCatalog() {
    return state.catalog ? Promise.resolve(state.catalog) : load();
  }

  function parseId(catalogId) {
    if (!catalogId || typeof catalogId !== 'string') return null;
    if (catalogId.indexOf('seed:') === 0) {
      return { kind: 'sw', watchId: 'autmog', pid: catalogId };
    }
    if (catalogId.indexOf('sw:') === 0) {
      var parts = catalogId.slice(3).split(':');
      if (parts.length < 2) return null;
      var watchId = parts[0];
      var pid = parts.slice(1).join(':');
      if (!watchId || !pid) return null;
      return { kind: 'sw', watchId: watchId, pid: pid };
    }
    if (catalogId.indexOf('hist:') === 0) {
      var hparts = catalogId.slice(5).split(':');
      if (hparts.length < 2) return null;
      var makerSlug = hparts[0];
      var id = hparts.slice(1).join(':');
      if (!makerSlug || !id) return null;
      return { kind: 'hist', makerSlug: makerSlug, id: id };
    }
    if (catalogId.indexOf(':') === -1 && catalogId.indexOf('/') !== -1) {
      var idx = catalogId.indexOf('/');
      var slug = catalogId.slice(0, idx);
      var penId = catalogId.slice(idx + 1);
      if (!slug || !penId) return null;
      return { kind: 'hist', makerSlug: slug, id: penId };
    }
    return null;
  }

  function rankMatch(hay, words, queryWords) {
    if (!words.length || !queryWords.length) return -1;
    var wordStarts = 0;
    var substr = 0;
    for (var i = 0; i < queryWords.length; i++) {
      var qw = queryWords[i];
      if (!qw) continue;
      var found = false;
      for (var j = 0; j < words.length; j++) {
        if (words[j].indexOf(qw) === 0) { found = true; break; }
      }
      if (found) { wordStarts++; continue; }
      if (hay.indexOf(qw) !== -1) { substr++; }
    }
    var total = wordStarts + substr;
    if (total < queryWords.length) return -1;
    if (wordStarts === queryWords.length) return 0;
    return 1;
  }

  function search(query, opts) {
    var c = state.catalog;
    if (!c) return [];
    opts = opts || {};
    var limit = opts.limit || 10;
    var filter = opts.filter || 'all';
    var q = normalize(query);
    if (!q) return [];
    var queryWords = q.split(' ').filter(Boolean);
    if (!queryWords.length) return [];

    var results = [];
    for (var i = 0; i < c._searchIndex.length; i++) {
      var entry = c._searchIndex[i];
      var item = entry.item;
      if (filter !== 'all' && item.label !== filter) continue;
      var score = rankMatch(entry.hay, entry.words, queryWords);
      if (score < 0) continue;
      results.push({ score: score, item: item });
    }

    results.sort(function (a, b) {
      if (a.score !== b.score) return a.score - b.score;
      var la = LABEL_ORDER[a.item.label];
      var lb = LABEL_ORDER[b.item.label];
      if (la !== lb) return la - lb;
      var na = (a.item.name || '').toLowerCase();
      var nb = (b.item.name || '').toLowerCase();
      if (na < nb) return -1;
      if (na > nb) return 1;
      return 0;
    });

    // Keep current, sold-out and past items together: when one label would crowd out
    // another that also matched, share the slots round-robin across labels.
    var picked;
    if (filter === 'all' && results.length > limit) {
      var groups = { current: [], soldout: [], past: [] };
      results.forEach(function (r) { (groups[r.item.label] || groups.past).push(r); });
      var present = ['current', 'soldout', 'past'].filter(function (k) { return groups[k].length; });
      var top = results.slice(0, limit);
      var crowded = present.some(function (k) { return !top.some(function (r) { return r.item.label === k; }); });
      if (crowded && present.length > 1) {
        picked = [];
        var idx = { current: 0, soldout: 0, past: 0 };
        while (picked.length < limit) {
          var added = false;
          for (var gi = 0; gi < present.length && picked.length < limit; gi++) {
            var k = present[gi];
            if (idx[k] < groups[k].length) { picked.push(groups[k][idx[k]++]); added = true; }
          }
          if (!added) break;
        }
        picked.sort(function (a, b) {
          if (a.score !== b.score) return a.score - b.score;
          return LABEL_ORDER[a.item.label] - LABEL_ORDER[b.item.label];
        });
      } else picked = top;
    } else picked = results.slice(0, limit);
    return picked.map(function (r) { return cleanResult(r.item); });
  }

  function cleanResult(item) {
    if (!item) return null;
    var copy = {
      catalogId: item.catalogId,
      source: item.source,
      label: item.label,
      name: item.name,
      maker: item.maker,
      makerSlug: item.makerSlug,
      shop: item.shop,
      isRetailer: item.isRetailer,
      price: item.price,
      currency: item.currency,
      image: item.image,
      date: item.date,
      dateApprox: item.dateApprox,
      dateKind: item.dateKind,
      url: item.url,
      inStock: item.inStock
    };
    if (item.missing) copy.missing = true;
    return copy;
  }

  function get(catalogId) {
    var c = state.catalog;
    if (!c) return null;
    var parsed = parseId(catalogId);
    if (!parsed) return null;

    if (parsed.kind === 'sw') {
      var existing = c._swById[catalogId];
      if (existing) return cleanResult(existing);
      // Missing from state: try to recover info from events/restocks.
      var events = asArray(c._archive.events).concat(asArray(c._restocks.restocks));
      var found = null;
      for (var i = 0; i < events.length; i++) {
        var ev = events[i];
        if (!ev || typeof ev !== 'object') continue;
        var evWatch = ev.watch_id != null ? String(ev.watch_id) : (ev.watchId != null ? String(ev.watchId) : '');
        var evPid = ev.pid != null ? String(ev.pid) : (ev.product_id != null ? String(ev.product_id) : '');
        var evId = ev.id != null ? String(ev.id) : '';
        if (evWatch === parsed.watchId && (evPid === parsed.pid || evId === parsed.pid)) {
          found = ev;
          break;
        }
      }
      if (found) {
        var meta = asObj(c._watchMeta[parsed.watchId]);
        return {
          catalogId: catalogId,
          source: 'sw',
          missing: true,
          label: 'soldout',
          name: found.name || found.product_name || found.title || '',
          maker: found.brand || found.maker || meta.maker_slug || meta.label || '',
          makerSlug: meta.maker_slug || '',
          shop: meta.label || '',
          isRetailer: !!meta.retailer,
          price: parsePrice(found.price),
          currency: (found.price && found.price.currency) || 'USD',
          image: '',
          date: '',
          dateApprox: false,
          dateKind: 'listed',
          url: found.product_url || found.url || '',
          inStock: false
        };
      }
      return {
        catalogId: catalogId,
        source: 'sw',
        missing: true,
        label: 'soldout',
        name: '',
        maker: '',
        makerSlug: '',
        shop: '',
        isRetailer: false,
        price: null,
        currency: '',
        image: '',
        date: '',
        dateApprox: false,
        dateKind: '',
        url: '',
        inStock: false
      };
    }

    if (parsed.kind === 'hist') {
      var h = c._histById[catalogId];
      if (h) return cleanResult(h);
      var canonical = 'hist:' + parsed.makerSlug + ':' + parsed.id;
      var h2 = c._histById[canonical];
      if (h2) return cleanResult(h2);
      return null;
    }
    return null;
  }

  function swDetails(catalogId) {
    var c = state.catalog;
    if (!c) return null;
    var parsed = parseId(catalogId);
    if (!parsed || parsed.kind !== 'sw') return null;

    var item = get(catalogId);
    var watchId = parsed.watchId;
    var pid = parsed.pid;
    var stateWatch = asObj(asObj(c._raw.restockState).watches)[watchId];
    var products = asObj(asObj(stateWatch).products);
    var product = asObj(products[pid]);
    var meta = asObj(c._watchMeta[watchId]);
    var productUrl = product.product_url || product.url || (item ? item.url : '');
    var normProductUrl = normUrl(productUrl);

    var status;
    if (products && Object.prototype.hasOwnProperty.call(products, pid)) {
      status = product.available ? 'in' : 'out';
    } else {
      status = 'missing';
    }

    var price = product.price && product.price.amount != null ? product.price.amount : (item ? item.price : null);
    if (typeof price !== 'number') price = parsePrice(price);
    var currency = (product.price && product.price.currency) || (item && item.currency) || '';
    var url = productUrl;
    var shop = meta.label || (item && item.shop) || '';
    var maker = product.brand || (item && item.maker) || meta.maker_slug || shop;

    var archiveEvents = asArray(c._archive.events);
    var restockEvents = asArray(c._restocks.restocks);
    var allEvents = archiveEvents.concat(restockEvents);

    function eventMatches(ev) {
      if (!ev || typeof ev !== 'object' || !normProductUrl) return false;
      if (ev.watch_id != null && String(ev.watch_id) !== watchId) return false;
      return normUrl(ev.product_url) === normProductUrl;
    }
    function evCurrency(ev) { return (ev.price && typeof ev.price === 'object' && ev.price.currency) || currency || 'USD'; }

    var soldSeen = {};
    var sold = [];
    allEvents.forEach(function (ev) {
      if (!eventMatches(ev)) return;
      var type = ev.type || ev.event || ev.kind || '';
      if (type !== 'sold_out') return;
      var evId = ev.id != null ? String(ev.id) : '';
      var dedupeKey = evId || (isoDate(ev.date) + '|' + String(ev.price || ''));
      if (soldSeen[dedupeKey]) return;
      soldSeen[dedupeKey] = true;
      var p = parsePrice(ev.price);
      sold.push({
        date: isoDate(ev.detected_at),
        price: p,
        currency: evCurrency(ev),
        _ts: ev.detected_at ? new Date(ev.detected_at).getTime() : 0
      });
    });
    sold.sort(function (a, b) { return (b._ts || 0) - (a._ts || 0); });
    sold = sold.map(function (s) {
      return { date: s.date, price: s.price, currency: s.currency };
    });

    var priceHistorySeen = [];
    var priceHistory = [];
    allEvents.forEach(function (ev) {
      if (!eventMatches(ev)) return;
      var p = parsePrice(ev.price);
      if (p == null) return;
      var type = ev.type || ev.event || ev.kind || '';
      var d = isoDate(ev.detected_at);
      var cur = evCurrency(ev);
      if (priceHistory.length && priceHistory[priceHistory.length - 1].price === p) {
        return;
      }
      if (priceHistorySeen.indexOf(p) !== -1) {
        // Allow revisiting a price only if it differs from the last; collapse consecutive.
      }
      priceHistorySend: {
        priceHistory.push({ date: d, price: p, currency: cur, type: type, _ts: ev.detected_at ? new Date(ev.detected_at).getTime() : 0 });
      }
    });
    // Sort chronological
    priceHistory.sort(function (a, b) { return (a._ts || 0) - (b._ts || 0); });
    // Re-collapse after sorting in case order differed
    var collapsed = [];
    priceHistory.forEach(function (row) {
      if (collapsed.length && collapsed[collapsed.length - 1].price === row.price) return;
      collapsed.push(row);
    });
    priceHistory = collapsed.map(function (row) {
      return { date: row.date, price: row.price, currency: row.currency, type: row.type };
    });
    if (price != null) {
      if (!priceHistory.length || priceHistory[priceHistory.length - 1].price !== price) {
        priceHistory.push({ date: '', price: price, currency: currency || 'USD', type: 'current' });
      }
    }

    var recent = sold.slice(0, 5).filter(function (s) {
      if (s.price == null) return false;
      var cur = (s.currency || '').toUpperCase();
      return cur === '' || cur === 'USD';
    });
    var suggestion = null;
    if (recent.length) {
      var prices = recent.map(function (s) { return s.price; });
      var sorted = prices.slice().sort(function (a, b) { return a - b; });
      var mid = Math.floor(sorted.length / 2);
      var median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
      suggestion = {
        value: roundWhole(median),
        count: recent.length,
        from: recent[recent.length - 1].date,
        to: recent[0].date
      };
    }

    return {
      item: item,
      status: status,
      preorder: !!product.preorder,
      price: price != null ? price : null,
      currency: currency,
      url: url,
      shop: shop,
      maker: maker,
      sold: sold,
      priceHistory: priceHistory,
      suggestion: suggestion
    };
  }

  function histDetails(catalogId) {
    var c = state.catalog;
    if (!c) return null;
    var parsed = parseId(catalogId);
    if (!parsed || parsed.kind !== 'hist') return null;
    var canonical = 'hist:' + parsed.makerSlug + ':' + parsed.id;
    var raw = c._histById[canonical] || c._histById[catalogId];
    if (!raw) return null;
    return {
      item: cleanResult(raw),
      title: raw._title || raw.name || '',
      maker: raw.maker,
      makerSlug: raw.makerSlug,
      date: raw.date,
      dateApprox: raw.dateApprox,
      price: raw.price,
      line: raw._line || '',
      image: raw._img || raw._thumb || raw.image || '',
      pageUrl: raw._pageUrl || raw.url || ''
    };
  }

  function alertUrl(catalogId) {
    var c = state.catalog;
    var parsed = parseId(catalogId);
    if (!parsed || parsed.kind !== 'sw') return '';
    var item = c && c._swById[catalogId];
    var productUrl = (item && item._productUrl) || '';
    if (!productUrl && c) {
      var sw = asObj(asObj(asObj(c._raw.restockState).watches)[parsed.watchId]);
      var p = asObj(asObj(sw.products)[parsed.pid]);
      productUrl = p.product_url || p.url || '';
    }
    if (!productUrl) return '';
    return '/stock-watch/?pen=' + encodeURIComponent(productUrl);
  }

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // Day precision, for stock events: 'Dec 10, 2026'.
  function formatDay(date) {
    var m = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return formatDate(date, false);
    var mi = parseInt(m[2], 10) - 1;
    if (mi < 0 || mi > 11) return m[1];
    return MONTHS[mi] + ' ' + parseInt(m[3], 10) + ', ' + m[1];
  }

  function formatDate(date, approx) {
    if (!date) return '';
    var s = String(date);
    var m = s.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
    var label = '';
    if (m) {
      var year = m[1];
      var monthIdx = parseInt(m[2], 10) - 1;
      if (monthIdx >= 0 && monthIdx < 12) {
        label = MONTHS[monthIdx] + ' ' + year;
      } else {
        label = year;
      }
    } else {
      var d = new Date(s);
      if (isNaN(d.getTime())) return '';
      label = MONTHS[d.getMonth()] + ' ' + d.getFullYear();
    }
    return (approx ? '~' : '') + label;
  }

  var publicPromise = null;
  function publicData() {
    if (!publicPromise) {
      publicPromise = load().then(function (c) {
        var raw = c._raw;
        return {
          makers: asArray(asObj(raw.makers).makers),
          history: raw.historyBySlug,
          aliases: asObj(asObj(raw.aliases).aliases),
          watches: c._watchMeta,
          stockNow: asObj(c._restocks.stock_now),
          images: asObj(asObj(raw.stockImages).images),
          items: c._histItems.concat(c._swItems)
        };
      }).catch(function (e) { publicPromise = null; throw e; });
    }
    return publicPromise;
  }

  window.MPCatalog = {
    load: load,
    publicData: publicData,
    search: search,
    parseId: parseId,
    get: get,
    swDetails: swDetails,
    histDetails: histDetails,
    alertUrl: alertUrl,
    formatDate: formatDate,
    formatDay: formatDay
  };

  Object.defineProperty(window.MPCatalog, 'ready', {
    enumerable: true,
    get: function () { return !!(state.catalog && state.catalog.ready); }
  });
})();
