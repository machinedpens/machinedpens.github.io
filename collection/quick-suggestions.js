(function (global) {
  'use strict';

  function norm(s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function key(s) { return norm(s).replace(/ /g, ''); }
  function arr(v) { return Array.isArray(v) ? v : []; }
  function count(map, v) { if (v) map.set(v, (map.get(v) || 0) + 1); }
  function ranked(map) {
    return Array.from(map.keys()).sort(function (a, b) { return map.get(b) - map.get(a) || a.localeCompare(b); });
  }
  function pretty(s) {
    s = String(s || '').trim();
    if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s)) {
      return s.split('-').map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
    }
    return s;
  }

  var MATERIALS = [
    ['Titanium', /\b(titanium|timascus|ti)\b/i],
    ['Zirconium', /\b(zirconium|zirc|zr|zircuti)\b/i],
    ['Stainless steel', /\b(stainless(?: steel)?|ss)\b/i],
    ['Aluminum', /\b(aluminum|aluminium|7075|6061)\b/i],
    ['Copper', /\b(copper|cu)\b/i],
    ['Brass', /\bbrass\b/i],
    ['Bronze', /\bbronze\b/i],
    ['Mokume', /\b(mokume|moku me|mokuti)\b/i],
    ['Damascus', /\b(damascus|damasteel)\b/i],
    ['Carbon fiber', /\bcarbon(?: fiber| fibre)?\b/i],
    ['Ultem', /\bultem\b/i],
    ['Micarta', /\bmicarta\b/i],
    ['Tungsten', /\btungsten\b/i]
  ];
  var MAPPED = {
    titanium: 'Titanium', aluminum: 'Aluminum', zirconium: 'Zirconium', mokume: 'Mokume',
    'carbon-fiber': 'Carbon fiber', ultem: 'Ultem', brass: 'Brass', copper: 'Copper',
    bronze: 'Bronze', 'stainless-steel': 'Stainless steel', micarta: 'Micarta', tungsten: 'Tungsten',
    'steel-damascus': 'Damascus', 'zirconium-damascus': 'Damascus', 'titanium-damascus': 'Damascus',
    peek: 'PEEK', delrin: 'Delrin'
  };

  function materialsIn(name) {
    var s = norm(name);
    return MATERIALS.filter(function (m) { return m[1].test(s); }).map(function (m) { return m[0]; });
  }
  function materialOf(name) {
    // Ignore clips and refill descriptions: they don't identify the pen's body.
    var s = norm(name)
      .replace(/\b(nickel aluminum bronze|nickel bronze|aluminum bronze)\b/g, 'bronze')
      .replace(/\b(titanium|ti|steel|ss|zirconium|zirc|brass|copper|aluminum) clip\b/g, '')
      .trim();
    var m = materialsIn(s);
    return m.length === 1 ? m[0] : '';
  }
  function usd(item) {
    if (!item || item.price == null || item.price === '') return null;
    var c = String(item.currency || 'USD').toUpperCase();
    var n = Number(item.price);
    return c === 'USD' && isFinite(n) && n > 0 ? n : null;
  }
  function median(values) {
    var a = values.filter(function (n) { return n != null; }).sort(function (x, y) { return x - y; });
    if (!a.length) return null;
    var i = Math.floor(a.length / 2);
    return a.length % 2 ? a[i] : Math.round((a[i - 1] + a[i]) * 50) / 100;
  }

  var FINISH = /\b(stone ?washed?|stonewash|tumbled|polished|satin|blasted|anodized|ano|dlc|pvd|raw|cerakote|fluted|frag|spiral|dragonskin|diamond|helix|bead blasted)\b/ig;
  var GENERIC = /^(the|a|an|new|limited|edition|pen|pens|edc|custom|special|release|pre|order|seasonal|collaboration|collaborations|prototypes|other|titanium|zirconium|copper|brass|aluminum|stainless|steel|dlc|pvd|nickel|original|standard|bundle|and|with|ink)$/;

  var index = null, promise = null;

  function build(data) {
    var makers = new Map(), aliases = new Map(), bySlug = new Map();

    function register(name, slug, raw) {
      name = String(name || '').trim();
      if (!name) return null;
      var k = (slug && bySlug.get(slug)) || aliases.get(key(name)) || key(name);
      var m = makers.get(k);
      if (!m) {
        m = { key: k, name: pretty(name), slug: slug || '', website: '', items: [], families: new Map(),
          materials: new Map(), variants: new Map(), sellers: new Map(), stock: 0, names: [] };
        makers.set(k, m);
      }
      aliases.set(key(name), k);
      if (m.names.indexOf(name) < 0) m.names.push(name);
      if (slug) { bySlug.set(slug, k); aliases.set(key(slug), k); }
      if (raw) {
        m.website = raw.website || '';
        arr(raw.materials).forEach(function (v) { if (MAPPED[v]) count(m.materials, MAPPED[v]); });
      }
      return m;
    }

    arr(data.makers).forEach(function (m) { if (m) register(m.name, m.slug, m); });
    Object.keys(data.history || {}).forEach(function (slug) {
      var h = data.history[slug] || {};
      var m = register(h.name || slug, slug);
      if (m && h.name) m.name = h.name;
    });
    Object.keys(data.aliases || {}).forEach(function (a) {
      var k = bySlug.get(data.aliases[a]);
      if (k && !aliases.has(key(a))) aliases.set(key(a), k);
    });

    var retailers = new Set();
    Object.keys(data.watches || {}).forEach(function (id) {
      var w = data.watches[id] || {};
      if (w.retailer) { if (w.label) retailers.add(w.label); }
      else if (w.maker_slug && !bySlug.has(w.maker_slug)) {
        register(String(w.label || w.maker_slug).split(' - ')[0].replace(/\s+collection$/i, ''), w.maker_slug);
      }
    });

    var retailerKeys = new Set(Array.from(retailers).map(key));
    var titlePrefixes = new Map(aliases);
    function titleMaker(name) {
      var words = norm(name).split(' ');
      for (var len = Math.min(4, words.length); len >= 1; len--) {
        var phrase = words.slice(0, len).join('');
        if (phrase.length < 3) continue;
        var k = titlePrefixes.get(phrase);
        if (k && !retailerKeys.has(k)) return makers.get(k);
      }
      return null;
    }

    function findMaker(name) {
      var k = key(name);
      return makers.get(aliases.get(k) || k) || null;
    }

    var items = [], deduped = new Map();
    function add(src, historical) {
      if (!src || !src.name) return;
      var m = findMaker(src.maker);
      if (src.isRetailer && (!m || retailerKeys.has(m.key) || key(src.maker) === key(src.shop))) {
        var fromTitle = titleMaker(src.name);
        if (fromTitle) m = fromTitle;
      }
      if (!m && !src.isRetailer && src.makerSlug) m = makers.get(bySlug.get(src.makerSlug));
      if (!m) {
        var label = src.maker || src.makerSlug || src.shop;
        if (!label) return;
        m = register(pretty(label), '');
      }
      var seller = src.isRetailer ? (src.shop || '') : m.name;
      count(m.sellers, seller);
      var id = m.key + '|' + norm(src.name);
      var old = deduped.get(id);
      var variant = variantOf(src);
      if (old) {
        if (!old.image && src.image) old.image = src.image;
        if (old.price == null && src.price != null) { old.price = src.price; old.currency = src.currency; }
        if (src.source === 'sw') {
          old.stockPrices.push(usd(src));
          var shopName = src.shop || (src.isRetailer ? seller : m.name);
          if (!src.isRetailer) shopName = m.name;
          if (!old.stockSource || src.label === 'current' && old.label !== 'current') {
            old.stockShop = shopName;
            old.isRetailer = !!src.isRetailer;
            old.shop = src.shop || '';
            // Prefer the available listing's price when a past entry meets current stock.
            if (src.label === 'current' && src.price != null) {
              old.price = src.price;
              old.currency = src.currency || 'USD';
            }
            old.seller = seller;
          }
          old.stockSource = true;
          if (src.label === 'current') old.label = 'current';
          else if (old.label === 'past') old.label = 'soldout';
          if (!old.catalogId && src.catalogId) old.catalogId = src.catalogId;
          if (!old.sellers.has(seller)) count(old.sellers, seller);
        }
        if (!old.variant && variant) old.variant = variant;
        return;
      }
      var it = {
        kind: 'item', catalogId: src.catalogId || '', source: src.source,
        label: src.label || 'past', name: String(src.name).trim(), maker: m.name, makerKey: m.key,
        price: src.price == null ? null : src.price, currency: src.currency || 'USD',
        image: src.image || '', date: src.date || '', seller: seller,
        material: materialOf(src.name), variant: variant,
        product: src._product || src.product || src.name, line: src._line || '',
        stockPrices: src.source === 'sw' ? [usd(src)] : [],
        sellers: new Map(), isRetailer: !!src.isRetailer, shop: src.shop || '',
        stockSource: src.source === 'sw',
        stockShop: src.source === 'sw' ? (src.isRetailer ? (src.shop || seller) : m.name) : ''
      };
      count(it.sellers, seller);
      it.n = norm(it.name);
      it.hay = ' ' + norm(m.name + ' ' + it.name + ' ' + it.line) + ' ';
      deduped.set(id, it);
      items.push(it);
      m.items.push(it);
      if (src.source === 'sw') m.stock++;
      materialsIn(it.name).forEach(function (v) { m.materials.set(v, (m.materials.get(v) || 0) + 2); });
      if (variant) count(m.variants, variant);
    }

    function variantOf(src) {
      var name = String(src.name || '').trim();
      var product = String(src._product || src.product || '').trim();
      if (product && product !== name) {
        if (name.toLowerCase().indexOf(product.toLowerCase()) === 0) {
          var rest = name.slice(product.length).replace(/^[\s\-–—:|,/]+/, '').trim();
          if (rest && rest.length <= 100) return rest;
        }
      }
      var parts = name.split(/\s+[–—-]\s+|\s+\|\s+/);
      if (parts.length > 1 && parts[0].length > 0) {
        var tail = parts.slice(1).join(' – ').trim();
        if (tail && tail.length <= 100) return tail;
      }
      var f = name.match(FINISH);
      if (f) {
        var seen = [], out = [];
        f.forEach(function (x) {
          var n = x.toLowerCase();
          if (seen.indexOf(n) < 0) {
            seen.push(n);
            out.push(/^(dlc|pvd)$/.test(n) ? n.toUpperCase() : n.charAt(0).toUpperCase() + n.slice(1));
          }
        });
        return out.slice(0, 3).join(', ');
      }
      return '';
    }

    arr(data.items).forEach(function (it) { add(it); });
    // Include any currently listed products that exist only in the public stock snapshot.
    Object.keys(data.stockNow || {}).forEach(function (id) {
      var w = data.stockNow[id] || {};
      var meta = (data.watches || {})[id] || {};
      arr(w.items).forEach(function (p) {
        if (!p || !p.name) return;
        var maker = p.brand || (meta.maker_slug && bySlug.has(meta.maker_slug) ? makers.get(bySlug.get(meta.maker_slug)).name : '') || w.label || '';
        var price = p.price || {};
        add({ name: p.name, maker: maker, makerSlug: meta.maker_slug || '', source: 'sw', label: 'current',
          shop: meta.label || w.label || '', isRetailer: !!meta.retailer,
          price: price.amount == null ? null : Number(price.amount), currency: price.currency || 'USD',
          image: (data.images || {})[p.product_url] || (data.images || {})[p.url] || '', product: p.product || p.name });
      });
    });

    // Build model families from Maker Map models, Model History lines and listing names.
    function family(m, name) {
      name = String(name || '').replace(/[™®]/g, '').trim();
      var n = norm(name);
      if (!n) return null;
      var short = n.replace(/ pen$/, '');
      if (m.families.has(short)) return m.families.get(short);
      if (m.families.has(n)) return m.families.get(n);
      var f = { kind: 'family', name: name, maker: m.name, makerKey: m.key, items: [], n: n };
      m.families.set(short || n, f);
      return f;
    }

    var known = new Map();
    function learn(m, name) {
      name = String(name || '').trim();
      var n = norm(name);
      if (!m || n.length < 2) return;
      if (/^\d+[\s–-]+\d+$/.test(name)) return;
      if (n.split(' ').every(function (w) { return GENERIC.test(w); })) return;
      if (!known.has(m.key)) known.set(m.key, []);
      var list = known.get(m.key);
      if (!list.some(function (x) { return norm(x) === n; })) list.push(name);
    }

    arr(data.makers).forEach(function (raw) {
      if (!raw || !raw.models) return;
      var m = findMaker(raw.name);
      String(raw.models).split(/,|\s+&\s+|\s+and\s+/).forEach(function (x) { learn(m, x); });
    });
    Object.keys(data.history || {}).forEach(function (slug) {
      var h = data.history[slug] || {};
      var m = findMaker(h.name || slug);
      arr(h.pens).forEach(function (p) {
        if (!p || !p.line) return;
        var line = p.line;
        if (slug === 'grimsmo' && !/mini saga/i.test(line)) line = 'Saga';
        if (slug === 'machinewise' && /^ROTA\b/i.test(line)) line = 'ROTA';
        // A Maker Map model is the broader family (Soul includes Soul Pen).
        var list = known.get(m && m.key) || [];
        if (list.some(function (x) { return norm(line) === norm(x) || norm(line) === norm(x) + ' pen'; })) return;
        learn(m, line);
      });
    });

    makers.forEach(function (m) {
      var list = (known.get(m.key) || []).slice().sort(function (a, b) { return norm(b).length - norm(a).length; });
      var candidates = list.map(function (name) { return { name: name, n: ' ' + norm(name) + ' ' }; });
      var prefixes = m.names.concat([m.name]).map(norm).sort(function (a, b) { return b.length - a.length; });

      function clean(it) {
        var n = norm(it.product);
        n = n.replace(/^(plj?\s?\d+[a-z]?\s*)/, '');
        prefixes.forEach(function (p) { if (n.indexOf(p + ' ') === 0) n = n.slice(p.length + 1); });
        return n;
      }

      var derived = new Map();
      m.items.forEach(function (it) {
        var padded = ' ' + it.n + ' ';
        var hit = null;
        for (var i = 0; i < candidates.length; i++) {
          if (padded.indexOf(candidates[i].n) >= 0) { hit = candidates[i].name; break; }
        }
        if (hit) { attach(family(m, hit), it); return; }

        // Product names shared across variants are useful families.
        var base = String(it.product || it.name);
        base = base.replace(/^\s*PLJ?-?\d+(-[A-Z])?\s*[:–—-]\s*/i, '');
        base = base.replace(/#\s*\d+/g, '').replace(/[™®*]/g, '');
        var seg = base.split(/\s+[–—|]\s+|\s+-\s+|-\s+|\s+-|[,(|]/)[0].trim();
        var words = seg.split(/\s+/).filter(Boolean);
        var normSeg = norm(seg);
        for (var j = 0; j < prefixes.length; j++) {
          var p = prefixes[j];
          if (normSeg.indexOf(p + ' ') === 0) {
            var len = p.split(' ').length;
            words = words.slice(len);
            break;
          }
        }
        var out = [];
        for (var k = 0; k < words.length; k++) {
          var w = words[k];
          var nw = norm(w);
          if (!nw) continue;
          if (/^\d{3,}$/.test(nw)) break;
          if (materialsIn(w).length) {
            if (!out.length) continue;
            break;
          }
          out.push(w);
          if (out.length === 3) break;
        }
        while (out.length && /^(the|a|new|limited edition)$/i.test(out[0])) out.shift();
        var d = out.join(' ').replace(/[\s:–—-]+$/, '');
        it._derived = d;
        it._clean = clean(it);
        if (d) count(derived, norm(d));
      });

      // If the first word repeats across several different listings, it is often the family name.
      var first = new Map();
      m.items.forEach(function (it) {
        if (!it.family && it._derived) {
          var w = norm(it._derived.split(' ')[0]);
          if (w.length >= 3 && !GENERIC.test(w) && !/^\d+$/.test(w) &&
              !/^(mini|full|short|long|slim|bolt|side|click|black|blue|red|green|two|dual|lefty|deluxe|satin|stonewashed|tumbled)$/.test(w)) {
            count(first, w);
          }
        }
      });
      m.items.forEach(function (it) {
        if (it.family || !it._derived) return;
        var d = it._derived;
        var w0 = d.split(' ')[0];
        var whole = derived.get(norm(d)) || 0;
        var f0 = first.get(norm(w0)) || 0;
        if (f0 >= 3 && whole < 3) d = w0;
        else if (whole < 3) return;
        if (norm(d).split(' ').every(function (w) { return GENERIC.test(w) || /^\d+$/.test(w); })) return;
        attach(family(m, d), it);
      });
      list.forEach(function (name) { family(m, name); });
    });

    function attach(f, it) {
      if (!f) return;
      f.items.push(it);
      it.family = f;
    }

    var families = [];
    makers.forEach(function (m) {
      m.sellerList = [];
      // The maker's own store comes first, followed by retailers that carry it.
      m.sellerList.push(m.name);
      ranked(m.sellers).forEach(function (s) { if (m.sellerList.indexOf(s) < 0) m.sellerList.push(s); });
      m.materialList = ranked(m.materials);
      m.variantList = ranked(m.variants);
      m.hay = ' ' + norm(m.name + ' ' + m.names.join(' ')) + ' ';
      m.families.forEach(function (f) {
        var stock = [];
        f.items.forEach(function (it) { stock = stock.concat(it.stockPrices); });
        f.price = median(stock);
        if (f.price == null) f.price = median(f.items.map(usd));
        f.currency = 'USD';
        f.image = (f.items.find(function (it) { return it.image; }) || {}).image || '';
        f.seller = m.name;
        var mats = new Map(), vars = new Map();
        f.stockCount = f.items.filter(function (it) { return it.stockSource; }).length;
        f.inStockCount = f.items.filter(function (it) { return it.stockSource && it.label === 'current'; }).length;
        f.label = f.inStockCount ? 'current' : f.stockCount ? 'soldout' : (f.items.length ? 'past' : '');
        f.items.forEach(function (it) {
          if (it.material) count(mats, it.material);
          if (it.variant) count(vars, it.variant);
        });
        f.materialList = ranked(mats);
        f.variantList = ranked(vars);
        // Only fill a material when every listing in the family names the same one.
        var allKnown = f.items.length > 0 && f.items.every(function (it) { return !!it.material; });
        f.material = allKnown && f.materialList.length === 1 ? f.materialList[0] : '';
        f.variant = '';
        f.hay = ' ' + norm(m.name + ' ' + f.name) + ' ';
        families.push(f);
      });

      // Use a related photo from the same family for listings without their own image.
      m.items.forEach(function (it) {
        if (it.image || !it.family) return;
        var f = it.family;
        var same = it.material && f.items.find(function (x) { return x.image && !x.fallbackImage && x.material === it.material; });
        var img = same ? same.image : f.image;
        if (img) { it.image = img; it.fallbackImage = true; }
      });
      aliases.forEach(function (k, a) {
        if (k === m.key) m.hay += ' ' + a + ' ';
      });
    });

    var makerList = Array.from(makers.values()).sort(function (a, b) {
      return b.stock - a.stock || b.items.length - a.items.length || a.name.localeCompare(b.name);
    });
    makerList.forEach(function (m, i) { m.order = i; });

    function matches(hay, words) {
      for (var i = 0; i < words.length; i++) if (hay.indexOf(words[i]) < 0) return false;
      return true;
    }
    function rank(n, hay, q, words) {
      if (!q) return 0;
      if (n === q) return 0;
      if (!matches(hay, words)) return 99;
      if (n.indexOf(q) === 0) return 1;
      var starts = words.every(function (w) { return hay.indexOf(' ' + w) >= 0; });
      return starts ? 2 : 3;
    }

    return {
      makers: makerList, items: items, families: families, findMaker: findMaker,
      retailers: Array.from(retailers).sort(),

      searchMakers: function (q, personal, limit) {
        q = norm(q);
        var words = q ? q.split(' ') : [];
        var out = [];
        makerList.forEach(function (m) {
          var r = rank(norm(m.name), m.hay, q, words);
          if (r === 99 && q && key(m.name).indexOf(key(q)) === 0) r = 1;
          if (r === 99) return;
          var p = personal ? personal.indexOf(m.key) : -1;
          out.push({ m: m, r: r === 0 && q ? -1 : (p >= 0 ? 0 : r + 1), p: p });
        });
        // Prefer the user's own makers among the matches.
        out.sort(function (a, b) {
          var ao = a.p >= 0 ? 0 : 1, bo = b.p >= 0 ? 0 : 1;
          if ((a.r === -1) !== (b.r === -1)) return a.r === -1 ? -1 : 1;
          if (ao !== bo) return ao - bo;
          if (ao === 0 && a.p !== b.p) return a.p - b.p;
          return a.r - b.r || a.m.order - b.m.order;
        });
        return out.slice(0, limit || 8).map(function (x) { return x.m; });
      },

      searchModels: function (q, makerName, limit) {
        q = norm(q);
        limit = limit || 8;
        var maker = makerName ? findMaker(makerName) : null;
        if (makerName && !maker) return [];
        if (maker && q) {
          var mn = norm(maker.name);
          if (q === mn) q = '';
          else if (q.indexOf(mn + ' ') === 0) q = q.slice(mn.length + 1);
        }
        var words = q ? q.split(' ') : [];
        var list = maker ? maker.items : items;
        var fl = maker ? Array.from(maker.families.values()) : families;
        var fs = [], found = [];
        if (q || maker) {
          for (var i = 0; i < fl.length; i++) {
            var f = fl[i];
            var fr = rank(f.n, f.hay, q, words);
            if (fr <= 2) fs.push({ f: f, r: fr });
          }
        }
        if (!q && !maker) return [];
        for (var j = 0; j < list.length; j++) {
          var it = list[j];
          var r = rank(it.n, it.hay, q, words);
          if (r === 99) continue;
          var score = r * 10;
          if (!it.image) score += 3;
          else if (it.fallbackImage) score += 1;
          if (it.price == null) score += 1;
          if (!it.catalogId) score += 2;
          found.push({ it: it, score: score, order: j });
        }
        fs.sort(function (a, b) { return a.r - b.r || b.f.items.length - a.f.items.length; });
        found.sort(function (a, b) { return a.score - b.score || (b.it.date || '').localeCompare(a.it.date || '') || a.order - b.order; });

        // Put an in-stock listing, a sold-out listing and a past catalog item near the top.
        var familyPicks = fs.slice(0, 2).map(function (x) { return x.f; });
        var out = familyPicks.slice(0, 1);
        var strong = [[], [], []], weak = [[], [], []];
        found.forEach(function (x) {
          var it = x.it;
          var group = it.label === 'current' ? 0 : it.label === 'soldout' ? 1 : 2;
          if (q && it.n === q && out.length < 2) { out.push(it); return; }
          var tier = q && rank(it.n, it.hay, q, words) === 3 ? weak : strong;
          tier[group].push(it);
        });
        [strong, weak].forEach(function (groups, tierIndex) {
          var offsets = [0, 0, 0], cycle = 0;
          while (out.length < limit) {
            var added = false;
            for (var g = 0; g < 3 && out.length < limit; g++) {
              if (offsets[g] < groups[g].length) {
                out.push(groups[g][offsets[g]++]);
                added = true;
              }
            }
            if (!added) break;
            cycle++;
            if (tierIndex === 0 && cycle === 1 && familyPicks[1] && out.length < limit) out.push(familyPicks[1]);
          }
        });
        if (familyPicks[1] && out.indexOf(familyPicks[1]) < 0 && out.length < limit) out.push(familyPicks[1]);
        return out.slice(0, limit);
      }
    };
  }

  function load() {
    if (index) return Promise.resolve(index);
    if (promise) return promise;
    if (!global.MPCatalog || !global.MPCatalog.publicData) return Promise.reject(new Error('Catalog unavailable'));
    promise = global.MPCatalog.publicData().then(function (data) {
      // Let the form paint before building the index.
      return new Promise(function (resolve) { setTimeout(resolve, 0); }).then(function () {
        index = build(data);
        return index;
      });
    }).catch(function (e) { promise = null; throw e; });
    return promise;
  }

  global.MPSuggest = {
    load: load, ready: function () { return index; },
    norm: norm, key: key, materialOf: materialOf, usd: usd
  };
})(window);
