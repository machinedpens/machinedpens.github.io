(function (global) {
  'use strict';

  var hasOwn = Object.prototype.hasOwnProperty;

  var normalizeCache = Object.create(null);

  function normalize(str) {
    if (str === null || str === undefined) {
      return '';
    }
    var s = String(str);
    if (hasOwn.call(normalizeCache, s)) {
      return normalizeCache[s];
    }
    var out;
    try {
      out = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    } catch (e) {
      out = s;
    }
    out = out.toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (Object.keys(normalizeCache).length > 5000) {
      normalizeCache = Object.create(null);
    }
    normalizeCache[s] = out;
    return out;
  }

  function tokenize(str) {
    if (str === null || str === undefined) {
      return [];
    }
    var s = String(str);
    try {
      s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    } catch (e) {
      /* ignore */
    }
    return s.toLowerCase().split(/[^a-z0-9]+/).filter(function (w) {
      return w.length > 0;
    });
  }

  function initials(words) {
    var out = '';
    for (var i = 0; i < words.length; i++) {
      if (words[i].length > 0) {
        out += words[i].charAt(0);
      }
    }
    return out;
  }

  function generatedInitials(name) {
    var words = tokenize(name);
    var variants = [];
    if (!words.length) {
      return variants;
    }

    var noLeading = words.slice();
    while (noLeading.length > 1 && (noLeading[0] === 'the' || noLeading[0] === 'and' || noLeading[0] === 'of')) {
      noLeading.shift();
    }

    var all = words.slice();
    var core = noLeading.filter(function (w) {
      return w !== 'co' && w !== 'company';
    });

    var candidates = [];
    if (noLeading.length) {
      candidates.push(initials(noLeading));
    }
    if (all.length) {
      candidates.push(initials(all));
    }
    if (core.length) {
      candidates.push(initials(core));
    }
    if (words.length !== noLeading.length) {
      candidates.push(initials((function () {
        var w = words.slice();
        while (w.length > 1 && (w[0] === 'the' || w[0] === 'and' || w[0] === 'of')) {
          w.shift();
        }
        return w;
      })()));
    }

    for (var i = 0; i < candidates.length; i++) {
      if (candidates[i] && variants.indexOf(candidates[i]) === -1) {
        variants.push(candidates[i]);
      }
    }
    return variants;
  }

  // Explicit, curated alias table (normalized alias -> maker name)
  var EXPLICIT_ALIASES = {
    'trcpc': 'The Right Choice Painting Company',
    'cm': 'Confounded Machine',
    'mcm': 'Matthew Martin Makes',
    'mcmpens': 'Matthew Martin Makes',
    'tt': 'Tactile Turn',
    'bs': 'Billetspin',
    'mw': 'MachineWise',
    'omc': 'OZ Machine Company',
    'bspc': 'Billetspin',
    'mp': 'Magnus Pens',
    'bid': 'Big Idea Design',
    'mf': 'Modern Fuel',
    'kc': 'Karas Pen Co',
    'nti': 'Nottingham Tactical'
  };

  var state = {
    makers: [],
    byName: Object.create(null), // normalized name -> {name, slug}
    aliasToName: Object.create(null),
    nameToAliases: Object.create(null),
    initialized: false
  };

  function addAlias(aliasKey, makerName) {
    var key = normalize(aliasKey);
    if (!key || !makerName) {
      return;
    }
    if (!state.aliasToName[key]) {
      state.aliasToName[key] = [];
    }
    if (state.aliasToName[key].indexOf(makerName) === -1) {
      state.aliasToName[key].push(makerName);
    }
    if (!state.nameToAliases[makerName]) {
      state.nameToAliases[makerName] = [];
    }
    if (state.nameToAliases[makerName].indexOf(key) === -1) {
      state.nameToAliases[makerName].push(key);
    }
  }

  function reset() {
    state.makers = [];
    state.byName = Object.create(null);
    state.aliasToName = Object.create(null);
    state.nameToAliases = Object.create(null);
    state.initialized = false;
  }

  function slugToName(slug) {
    if (slug === null || slug === undefined) {
      return null;
    }
    var s = String(slug).toLowerCase();
    var found = null;
    for (var i = 0; i < state.makers.length; i++) {
      var m = state.makers[i];
      if (!m.slug) {
        continue;
      }
      if (String(m.slug).toLowerCase() === s) {
        found = m;
        break;
      }
    }
    if (!found) {
      return null;
    }
    return found.name;
  }

  function init(makers, aliasMap) {
    reset();

    if (!Array.isArray(makers)) {
      makers = [];
    }

    // 1) Collect makers, register names + generated initials.
    var seen = Object.create(null);
    for (var i = 0; i < makers.length; i++) {
      var raw = makers[i];
      if (!raw || typeof raw !== 'object' || !raw.name) {
        continue;
      }
      var name = String(raw.name).trim();
      if (!name) {
        continue;
      }
      var key = normalize(name);
      if (!key) {
        continue;
      }
      if (seen[key]) {
        continue;
      }
      seen[key] = true;
      var entry = { name: name, slug: raw.slug || null };
      state.makers.push(entry);
      state.byName[key] = entry;
    }

    // 2) Generated initials for each maker (name + slug).
    for (var j = 0; j < state.makers.length; j++) {
      var maker = state.makers[j];
      var nameVariants = generatedInitials(maker.name);
      for (var k = 0; k < nameVariants.length; k++) {
        addAlias(nameVariants[k], maker.name);
      }
      if (maker.slug) {
        var slugVariants = generatedInitials(maker.slug);
        for (var l = 0; l < slugVariants.length; l++) {
          addAlias(slugVariants[l], maker.name);
        }
      }
    }

    // 3) Explicit curated aliases (mapped to canonical names when present).
    var explicitKeys = Object.keys(EXPLICIT_ALIASES);
    for (var e = 0; e < explicitKeys.length; e++) {
      var aliasKey = explicitKeys[e];
      var target = EXPLICIT_ALIASES[aliasKey];
      var canonical = resolveName(target);
      if (canonical) {
        addAlias(aliasKey, canonical);
      }
    }

    // 4) Retailer brand alias map (skip null values).
    if (aliasMap && typeof aliasMap === 'object') {
      var aliases = aliasMap.aliases;
      if (aliases && typeof aliases === 'object') {
        var aliasKeys = Object.keys(aliases);
        for (var a = 0; a < aliasKeys.length; a++) {
          var rawKey = aliasKeys[a];
          var value = aliases[rawKey];
          if (value === null || value === undefined) {
            continue;
          }
          var canonicalName = resolveName(value);
          if (canonicalName) {
            addAlias(rawKey, canonicalName);
          }
        }
      }
    }

    // 5) Sort each alias bucket by maker name for stable ordering.
    var bucketKeys = Object.keys(state.aliasToName);
    for (var b = 0; b < bucketKeys.length; b++) {
      state.aliasToName[bucketKeys[b]].sort(function (x, y) {
        return x.localeCompare(y);
      });
    }

    state.initialized = true;
  }

  // Resolve a name/slug to a known maker's canonical name.
  function resolveName(value) {
    if (value === null || value === undefined) {
      return null;
    }
    var v = String(value);
    var n = normalize(v);
    if (n && state.byName[n]) {
      return state.byName[n].name;
    }
    // Try slug match.
    var bySlug = slugToName(v);
    if (bySlug) {
      return bySlug;
    }
    // Try explicit alias target itself.
    var target = EXPLICIT_ALIASES[n];
    if (target) {
      var tn = normalize(target);
      if (state.byName[tn]) {
        return state.byName[tn].name;
      }
    }
    return null;
  }

  function lookup(query) {
    var q = normalize(query);
    if (!q) {
      return [];
    }
    var hits = state.aliasToName[q];
    if (!hits || !hits.length) {
      return [];
    }
    var names = hits.slice();
    names.sort(function (a, b) {
      return a.localeCompare(b);
    });
    return names;
  }

  function aliasesFor(name) {
    if (!name) {
      return [];
    }
    var key = normalize(name);
    var resolved = state.byName[key] ? state.byName[key].name : name;
    var list = state.nameToAliases[resolved];
    if (!list) {
      return [];
    }
    var out = list.slice();
    out.sort(function (a, b) {
      return a.localeCompare(b);
    });
    return out;
  }

  function canonical(query) {
    if (query === null || query === undefined) {
      return null;
    }
    var n = normalize(query);
    if (!n) {
      return null;
    }
    // Direct name match wins.
    if (state.byName[n]) {
      return state.byName[n].name;
    }
    // Exact alias match with unique maker.
    var hits = state.aliasToName[n];
    if (hits && hits.length === 1) {
      return hits[0];
    }
    return null;
  }

  function expandQuery(query) {
    return lookup(query);
  }

  function containsNormalized(haystack, needle) {
    if (!needle) {
      return false;
    }
    return haystack.indexOf(needle) !== -1;
  }

  function matchesMaker(makerName, query) {
    if (!makerName || query === null || query === undefined) {
      return false;
    }
    var nameEntry = state.byName[normalize(makerName)];
    var resolvedName = nameEntry ? nameEntry.name : String(makerName);
    var q = normalize(query);
    if (!q) {
      return false;
    }

    // Exact alias of the maker.
    var makerAliases = state.nameToAliases[resolvedName];
    if (makerAliases && makerAliases.indexOf(q) !== -1) {
      return true;
    }

    // Maker name contains query (normalized).
    var normName = normalize(resolvedName);
    if (containsNormalized(normName, q)) {
      return true;
    }

    // Also check slug.
    var slugOwner = null;
    for (var i = 0; i < state.makers.length; i++) {
      if (state.makers[i].name === resolvedName) {
        slugOwner = state.makers[i];
        break;
      }
    }
    if (slugOwner && slugOwner.slug && containsNormalized(normalize(slugOwner.slug), q)) {
      return true;
    }

    return false;
  }

  global.MPMakerAliases = {
    init: init,
    lookup: lookup,
    aliasesFor: aliasesFor,
    canonical: canonical,
    expandQuery: expandQuery,
    matchesMaker: matchesMaker
  };
})(typeof window !== 'undefined' ? window : this);
