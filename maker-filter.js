/* Shared maker filter for Stock Watch (/stock-watch/) and Stats (/stock-watch/stats/).
   Keeps only pens whose maker is on the Maker Map (makers.json "makers"). The maker is the pen's maker,
   not the shop:
     - a maker's own shop: the watch/event maker_slug
     - a retailer listing or event: its "maker" field (Maker Map slug set by the checker), else its "brand"
       looked up in data/retailer-brand-aliases.json, else (no brand) the start of the title matched
       against on-map maker names/aliases (same rule as tools/brand-match.mjs resolveMaker)
   Anything whose maker is off the map, or can't be determined, is hidden. */
(function (root) {
  function norm(s) {
    if (!s) return '';
    return String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  }

  // makersData: makers.json; aliasData: retailer-brand-aliases.json (optional)
  // Gift cards are not pens: shared rule for every watch (e.g. "Digital Gift Card", "E-Gift Card", "eGift").
  var GIFT_CARD = /\bgift[\s-]?cards?\b|\be[\s-]?gifts?\b/i;
  function isGiftCard(x) {
    if (!x) return false;
    if (typeof x === 'string') return GIFT_CARD.test(x);
    return GIFT_CARD.test(String(x.name || '')) || GIFT_CARD.test(String(x.product_name || '')) || GIFT_CARD.test(String(x.product || ''));
  }

  function create(makersData, aliasData) {
    var slugs = {};
    var names = []; // [{ key, slug }] on-map names/slugs for title prefix matching
    ((makersData && makersData.makers) || []).forEach(function (m) {
      if (!m || !m.slug) return;
      slugs[m.slug] = true;
      names.push({ key: norm(m.name), slug: m.slug });
      names.push({ key: norm(m.slug), slug: m.slug });
    });
    var aliases = {};
    var al = (aliasData && aliasData.aliases) || {};
    Object.keys(al).forEach(function (k) {
      if (k.charAt(0) === '_') return;
      var nk = norm(k);
      if (nk) aliases[nk] = al[k];
      if (typeof al[k] === 'string' && slugs[al[k]] && nk) names.push({ key: nk, slug: al[k] });
    });
    var ready = Object.keys(slugs).length > 0;

    function onMap(slug) { return !!(slug && slugs[slug]); }

    // Collaboration with an on-map maker. Tight rule, based on title structure only: the title names the
    // off-map brand (its brand field, or a reviewed off-map brand at the start of the title) and the on-map
    // maker right after it, optionally joined by " x " or " / ":
    //   "Big Idea Design x Chaves ..." (brand Chaves Knives), "Chaves Big Idea Design ...",
    //   "Heretic / Maverick Customs ...", "Heretic Knives Maverick Customs ..."
    // An on-map name merely mentioned elsewhere ("compatible with ...", "for Tactile Turn", a pattern name)
    // does not count.
    var offNameKeys = Object.keys(aliases).filter(function (k) { return !aliases[k]; });
    function collab(x, offBrandKey) {
      var t = norm(x.product_name || x.product || x.name);
      var offs = [];
      if (offBrandKey) offs.push(offBrandKey);
      offNameKeys.forEach(function (k) { if (t === k || t.indexOf(k + ' ') === 0) offs.push(k); });
      var best = null;
      offs.forEach(function (o) {
        if (!o) return;
        // The off-map brand as written in the title may be shorter than the brand field ("Heretic" vs "Heretic Knives").
        var forms = [o];
        var first = o.split(' ')[0];
        if (first.length >= 4 && first !== o) forms.push(first);
        var rest = null;
        forms.forEach(function (f) {
          if (rest !== null) return;
          if (t === f || t.indexOf(f + ' ') === 0) rest = t.slice(f.length + 1).replace(/^(x|and) /, '');
          // On-map maker first, then " x " the off-map brand: "big idea design x chaves ..."
          names.forEach(function (n) {
            if (rest !== null || !n.key) return;
            var pre = n.key + ' x ' + f;
            if (t.indexOf(pre + ' ') === 0 || t === pre) rest = n.key;
          });
        });
        if (rest === null) return;
        names.forEach(function (n) {
          if (n.key && n.key.length >= 4 && (rest === n.key || rest.indexOf(n.key + ' ') === 0) && (!best || n.key.length > best.key.length)) best = n;
        });
      });
      return best ? best.slug : null;
    }
    function offOrCollab(x, status, offBrandKey) {
      var c = collab(x, offBrandKey);
      return c ? { slug: c, status: 'on', collab: true } : { slug: null, status: status };
    }

    // Anywhere-in-title match, for listings whose title starts with brackets, symbols or a
    // condition word before the maker name. Token boundaries on the normalized title, so a
    // short name only matches as a whole word. Multi-word names also match when written
    // without spaces (compact form of at least 8 letters). Keys shorter than 3 are ignored.
    function escapeRe(k) { return k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
    function matchAnywhere(title) {
      var t0 = norm(title);
      if (!t0) return null;
      var t = ' ' + t0 + ' ';
      var best = null;
      names.forEach(function (n) {
        if (!n.key || n.key.replace(/ /g, '').length < 3) return;
        var hit = t.indexOf(' ' + n.key + ' ') !== -1;
        if (!hit && n.key.indexOf(' ') !== -1 && n.key.replace(/ /g, '').length >= 8) {
          var re = new RegExp('(^|[^a-z0-9])' + n.key.split(' ').map(escapeRe).join(' ?') + '($|[^a-z0-9])');
          hit = re.test(t0);
        }
        if (hit && (!best || n.key.length > best.key.length)) best = n;
      });
      if (!best) return null;
      // A reviewed off-map brand at the start of the title wins unless the on-map name is there too.
      for (var j = 0; j < offNameKeys.length; j++) {
        var k = offNameKeys[j];
        if ((t0 === k || t0.indexOf(k + ' ') === 0) && t.indexOf(' ' + best.key + ' ') !== 0 && k.length >= best.key.length) return null;
      }
      return best.slug;
    }
    function startsDecorated(title) {
      var raw = String(title || '').trim();
      return !!raw && !/^[a-z0-9]/i.test(raw);
    }

    // -> { slug: on-map slug or null, status: 'on' | 'off' | 'unknown' }
    function resolve(x, watch) {
      if (!x) return { slug: null, status: 'unknown' };
      var retailer = !(watch && watch.maker_slug) && !x.maker_slug;
      if (!retailer) {
        var ms = x.maker_slug || (watch && watch.maker_slug);
        return onMap(ms) ? { slug: ms, status: 'on' } : { slug: null, status: 'off' };
      }
      if (x.maker) return onMap(x.maker) ? { slug: x.maker, status: 'on' } : offOrCollab(x, 'off', norm(x.brand));
      var brand = norm(x.brand);
      if (brand) {
        if (Object.prototype.hasOwnProperty.call(aliases, brand)) {
          var a = aliases[brand];
          return onMap(a) ? { slug: a, status: 'on' } : offOrCollab(x, 'off', brand);
        }
        for (var i = 0; i < names.length; i++) if (names[i].key === brand) return { slug: names[i].slug, status: 'on' };
        return offOrCollab(x, 'off', brand); // a named brand that isn't on the map
      }
      var t = norm(x.product_name || x.name || x.product).replace(/^(pre owned|preowned|pre order|preorder) /, '');
      // Reviewed off-map brands at the start of the title: maker known, off the map.
      // Longest prefix wins: an on-map alias like "borka ti2design" beats the off-map brand "borka".
      var offKeys = offNameKeys;
      var offHit = null;
      for (var j = 0; j < offKeys.length; j++) {
        if ((t === offKeys[j] || t.indexOf(offKeys[j] + ' ') === 0) && (!offHit || offKeys[j].length > offHit.length)) offHit = offKeys[j];
      }
      var best = null;
      names.forEach(function (n) {
        if (n.key && (t === n.key || t.indexOf(n.key + ' ') === 0) && (!best || n.key.length > best.key.length)) best = n;
      });
      if (offHit && (!best || offHit.length >= best.key.length)) return offOrCollab(x, 'off', offHit);
      if (best) return { slug: best.slug, status: 'on' };
      var unknown = offOrCollab(x, 'unknown');
      if (unknown.status !== 'on') {
        var rawTitle = x.product_name || x.name || x.product;
        if ((watch && watch.anywhere === true) || startsDecorated(rawTitle)) {
          var anySlug = matchAnywhere(rawTitle);
          if (anySlug) return { slug: anySlug, status: 'on' };
        }
      }
      return unknown;
    }

    // Returns a filtered copy of data/restocks.json (watch, stock_now items, restocks events).
    function filterData(d) {
      if (!ready) throw new Error('Maker filter is not ready (makers.json missing, empty or invalid)');
      if (!d) return d;
      var out = Object.assign({}, d);
      var watchById = {};
      (d.watch || []).forEach(function (w) { watchById[w.id] = w; });
      var stock = {};
      Object.keys(d.stock_now || {}).forEach(function (id) {
        var snap = d.stock_now[id];
        var w = watchById[id] || snap;
        if (w && w.maker_slug) {
          if (!onMap(w.maker_slug)) return;
          var own = Array.isArray(snap.items) ? snap.items : null;
          if (!own) { stock[id] = snap; return; }
          var keptOwn = own.filter(function (it) { return !isGiftCard(it); });
          stock[id] = keptOwn.length === own.length ? snap : Object.assign({}, snap, { items: keptOwn, in_stock: keptOwn.length });
          return;
        }
        var items = Array.isArray(snap.items) ? snap.items : [];
        var kept = items.filter(function (it) { return !isGiftCard(it) && resolve(it, w).status === 'on'; }).map(function (it) {
          if (it.maker) return it;
          return Object.assign({}, it, { maker: resolve(it, w).slug }); // collaborations grouped under the on-map maker
        });
        if (!kept.length && items.length) return; // retailer with nothing from on-map makers
        stock[id] = Object.assign({}, snap, { items: kept, in_stock: kept.length === items.length ? snap.in_stock : kept.length });
      });
      out.stock_now = stock;
      out.watch = (d.watch || []).filter(function (w) {
        if (w.maker_slug) return onMap(w.maker_slug);
        return !d.stock_now || !d.stock_now[w.id] || !!stock[w.id];
      });
      out.restocks = (d.restocks || []).filter(function (e) {
        return !isGiftCard(e) && resolve(e, watchById[e.watch_id]).status === 'on';
      }).map(function (e) {
        if (e.maker_slug || e.maker) return e;
        return Object.assign({}, e, { maker: resolve(e, watchById[e.watch_id]).slug });
      });
      return out;
    }

    function filterDrops(drops) {
      if (!ready) throw new Error('Maker filter is not ready');
      return (drops || []).filter(function (x) { return onMap(x && x.maker_slug); });
    }

    // Label used in logs for hidden brands: the brand field, else the first two words of the title.
    function hiddenLabel(x) { return (x && (x.brand || '')) || String((x && (x.product_name || x.product || x.name)) || '').split(/\s+/).slice(0, 2).join(' '); }

    return { ready: ready, resolve: resolve, filterData: filterData, filterDrops: filterDrops, onMap: onMap, hiddenLabel: hiddenLabel };
  }

  // Loads makers.json + aliases and resolves to a filter. Rejects if makers.json can't be loaded or is
  // empty, so callers fail closed (show nothing) instead of showing unfiltered data.
  function load(fetchFn) {
    var f = fetchFn || root.fetch;
    function get(u) { return f(u).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
    return Promise.all([get('/makers.json?v=20261209g'), get('/data/retailer-brand-aliases.json?v=20261216t')])
      .then(function (res) {
        var f = create(res[0], res[1]);
        if (!f.ready) throw new Error('makers.json missing, empty or invalid');
        return f;
      });
  }

  var api = { create: create, load: load, norm: norm, isGiftCard: isGiftCard };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MakerFilter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
