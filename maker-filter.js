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

    // Collaboration with an on-map maker: an on-map maker name/alias (4+ chars) appears as whole words in the title.
    function collab(x) {
      var t = ' ' + norm(x.product_name || x.product || x.name) + ' ';
      var best = null;
      names.forEach(function (n) {
        if (n.key && n.key.length >= 4 && t.indexOf(' ' + n.key + ' ') !== -1 && (!best || n.key.length > best.key.length)) best = n;
      });
      return best ? best.slug : null;
    }
    function offOrCollab(x, status) {
      var c = collab(x);
      return c ? { slug: c, status: 'on' } : { slug: null, status: status };
    }

    // -> { slug: on-map slug or null, status: 'on' | 'off' | 'unknown' }
    function resolve(x, watch) {
      if (!x) return { slug: null, status: 'unknown' };
      var retailer = !(watch && watch.maker_slug) && !x.maker_slug;
      if (!retailer) {
        var ms = x.maker_slug || (watch && watch.maker_slug);
        return onMap(ms) ? { slug: ms, status: 'on' } : { slug: null, status: 'off' };
      }
      if (x.maker) return onMap(x.maker) ? { slug: x.maker, status: 'on' } : offOrCollab(x, 'off');
      var brand = norm(x.brand);
      if (brand) {
        if (Object.prototype.hasOwnProperty.call(aliases, brand)) {
          var a = aliases[brand];
          return onMap(a) ? { slug: a, status: 'on' } : offOrCollab(x, 'off');
        }
        for (var i = 0; i < names.length; i++) if (names[i].key === brand) return { slug: names[i].slug, status: 'on' };
        return offOrCollab(x, 'off'); // a named brand that isn't on the map
      }
      var t = norm(x.product_name || x.name || x.product).replace(/^(pre owned|preowned|pre order|preorder) /, '');
      // Reviewed off-map brands at the start of the title: maker known, off the map.
      var offKeys = Object.keys(aliases).filter(function (k) { return !aliases[k]; });
      for (var j = 0; j < offKeys.length; j++) {
        if (t === offKeys[j] || t.indexOf(offKeys[j] + ' ') === 0) return offOrCollab(x, 'off');
      }
      var best = null;
      names.forEach(function (n) {
        if (n.key && (t === n.key || t.indexOf(n.key + ' ') === 0) && (!best || n.key.length > best.key.length)) best = n;
      });
      if (best) return { slug: best.slug, status: 'on' };
      return offOrCollab(x, 'unknown');
    }

    // Returns a filtered copy of data/restocks.json (watch, stock_now items, restocks events).
    function filterData(d) {
      if (!d || !ready) return d;
      var out = Object.assign({}, d);
      var watchById = {};
      (d.watch || []).forEach(function (w) { watchById[w.id] = w; });
      var stock = {};
      Object.keys(d.stock_now || {}).forEach(function (id) {
        var snap = d.stock_now[id];
        var w = watchById[id] || snap;
        if (w && w.maker_slug) { if (onMap(w.maker_slug)) stock[id] = snap; return; }
        var items = Array.isArray(snap.items) ? snap.items : [];
        var kept = items.filter(function (it) { return resolve(it, w).status === 'on'; }).map(function (it) {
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
        return resolve(e, watchById[e.watch_id]).status === 'on';
      }).map(function (e) {
        if (e.maker_slug || e.maker) return e;
        return Object.assign({}, e, { maker: resolve(e, watchById[e.watch_id]).slug });
      });
      return out;
    }

    function filterDrops(drops) {
      if (!ready) return drops;
      return (drops || []).filter(function (x) { return onMap(x && x.maker_slug); });
    }

    return { ready: ready, resolve: resolve, filterData: filterData, filterDrops: filterDrops, onMap: onMap };
  }

  // Loads makers.json + aliases and resolves to a filter (a pass-through filter if makers.json fails).
  function load(fetchFn) {
    var f = fetchFn || root.fetch;
    function get(u) { return f(u).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
    return Promise.all([get('/makers.json?v=20261209g'), get('/data/retailer-brand-aliases.json?v=20261216t')])
      .then(function (res) { return create(res[0], res[1]); });
  }

  var api = { create: create, load: load, norm: norm };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MakerFilter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
