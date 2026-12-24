/* Fuzzy search for Stock Watch (/stock-watch/). Plain ES5, no new libraries.
   Fuzzy (typo) matching is done by Fuse.js 6.6.2 (vendor/fuse.min.js), the same file and version the
   Maker Map search uses, with the map's settings: includeScore, ignoreLocation, threshold 0.4,
   minMatchCharLength 4 for keywords, and results kept when Fuse score <= 0.4 (map.js suggestMakers).
   Like the map, word-prefix hits count first (they are exact matches here), then Fuse.

   Rules:
   - Every word of the query must match (AND). Spaces, hyphens and punctuation are ignored, so
     "bilet spin" and "bilet-spin" match "Billetspin" (neighbouring query words are also tried joined).
   - A word matches exactly when it is found in the text (as before: anywhere in the text).
   - Words of 3 letters or fewer never match fuzzily.
   - Longer words match closely when Fuse finds a word of the listed pens (or two neighbouring words
     joined, for a missing space) with score <= 0.4 that starts with the same letter.
   - Material words the map knows: ti = titanium, zirc = zirconium, alu = aluminum/aluminium.
   - Price phrases ("under 100", "over 250", "100-250", "$150+", "between 100 and 200") filter on
     the pen's listed price, compared in the currency it is listed in (no conversion).
   - Exact matches come first. Close matches are added only when there are no exact matches or
     only a few (FEW or fewer).
*/
(function (root) {
  'use strict';

  var FEW = 3;
  var FUSE_MAX_SCORE = 0.35; // map uses 0.4; stricter here because pen words give loose 0.4 hits (see notes)

  function norm(s) {
    s = String(s == null ? '' : s).toLowerCase();
    try { s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) {}
    return s;
  }

  // Material / mechanism words, same groups as the map's SEARCH_SYNONYMS where pen titles use them.
  var SYNONYMS = [
    ['titanium', 'ti', 'titan'],
    ['zirconium', 'zirc'],
    ['aluminum', 'aluminium', 'alu'],
    ['stainless', 'steel'],
    ['bolt action', 'bolt-action', 'boltaction'],
    ['side click', 'side-click', 'sideclick'],
    ['top click', 'top-click', 'topclick'],
    ['rollerball', 'roller ball'],
    ['ballpoint', 'ball point'],
    ['multipen', 'multi pen', 'multi-pen']
  ];
  var SYN = {};
  SYNONYMS.forEach(function (group) {
    var keys = group.map(function (g) { return g.replace(/[^a-z0-9]+/g, ''); });
    keys.forEach(function (k) {
      SYN[k] = keys.filter(function (o) { return o !== k; });
    });
  });

  function words(s) {
    return norm(s).split(/[^a-z0-9]+/).filter(Boolean);
  }

  // Document text prepared once: normalised text, words, words joined without separators,
  // and neighbouring word pairs joined (a missing space in the title).
  function prep(text) {
    var n = norm(text);
    var w = n.split(/[^a-z0-9]+/).filter(Boolean);
    var pairs = [];
    for (var i = 0; i + 1 < w.length; i++) pairs.push(w[i] + w[i + 1]);
    return { text: n, words: w, joined: w.join(''), pairs: pairs };
  }

  // ---- Fuse index over the words (and joined word pairs) used in the listed pens ----
  var FuseLib = null;
  var vocabIndex = null;   // Fuse over single words
  var pairIndex = null;    // Fuse over joined neighbouring words
  var vocabReady = false;
  var closeCache = {};

  function getFuse() {
    if (FuseLib) return FuseLib;
    if (typeof root.Fuse === 'function') FuseLib = root.Fuse;
    else if (typeof module === 'object' && module && module.exports && typeof require === 'function') {
      try { FuseLib = require('./vendor/fuse.min.js'); } catch (e) { FuseLib = null; }
    }
    return FuseLib;
  }
  function setFuse(f) { FuseLib = f; vocabIndex = null; pairIndex = null; vocabReady = false; closeCache = {}; }

  // texts: array of strings (pen titles with maker names). Builds the word lists Fuse searches.
  function buildVocabulary(texts) {
    var F = getFuse();
    vocabIndex = null; pairIndex = null; vocabReady = false; closeCache = {};
    if (!F) return false;
    var vocab = {}, pairs = {};
    (texts || []).forEach(function (t) {
      var w = words(t);
      for (var i = 0; i < w.length; i++) {
        vocab[w[i]] = 1;
        if (i + 1 < w.length) pairs[w[i] + w[i + 1]] = 1;
      }
    });
    Object.keys(SYN).forEach(function (k) { if (k.length >= 4) vocab[k] = 1; });
    // Map keyword settings (map.js keywordFuse), searched over whole words.
    vocabIndex = new F(Object.keys(vocab), { includeScore: true, ignoreLocation: true, threshold: 0.4, minMatchCharLength: 4 });
    pairIndex = new F(Object.keys(pairs), { includeScore: true, ignoreLocation: true, threshold: 0.4, minMatchCharLength: 4 });
    vocabReady = true;
    return true;
  }
  function isReady() { return vocabReady; }

  // Words close to term according to Fuse: { words: {word: 1}, pairs: {pair: 1} } or null.
  function closeWords(term) {
    if (!vocabReady || term.length <= 3) return null;
    if (closeCache[term]) return closeCache[term];
    var out = { words: {}, pairs: {}, any: false };
    vocabIndex.search(term).forEach(function (r) {
      if (r.score <= FUSE_MAX_SCORE && r.item !== term && r.item.charAt(0) === term.charAt(0)) { out.words[r.item] = 1; out.any = true; }
    });
    // Joined pairs only for longer terms, so a short term does not spill across two words.
    if (term.length >= 6) {
      pairIndex.search(term).forEach(function (r) {
        if (r.score <= FUSE_MAX_SCORE && r.item.charAt(0) === term.charAt(0)) { out.pairs[r.item] = 1; out.any = true; }
      });
    }
    // A misspelt material word ("titanum" -> titanium) also brings in its synonyms ("ti").
    Object.keys(out.words).forEach(function (w) {
      var syn = SYN[w];
      if (syn) syn.forEach(function (s) { out.words[s] = out.words[s] || 2; });
    });
    closeCache[term] = out;
    return out;
  }

  function hasWord(doc, w) {
    return doc.words.indexOf(w) !== -1;
  }

  // Exact: the term appears in the text (today's substring rule) or in the text with spaces removed.
  function exactTerm(doc, term) {
    if (!term) return true;
    if (doc.text.indexOf(term) !== -1) return true;
    if (doc.joined.indexOf(term) !== -1) return true;
    return false;
  }

  function termForms(term) {
    var forms = [term];
    var syn = SYN[term];
    if (syn) syn.forEach(function (s) { if (forms.indexOf(s) === -1) forms.push(s); });
    return forms;
  }

  // A joined span ("biletspin") may only match a word of about the same length, so "billetspin energl"
  // is not treated as one word close to "billetspin".
  function similarLength(a, b) { return Math.abs(a.length - b.length) <= 2; }

  function fuzzyTerm(doc, term, joinedSpan) {
    var c = closeWords(term);
    if (!c || !c.any) return false;
    var i;
    for (i = 0; i < doc.words.length; i++) {
      var w = doc.words[i];
      if (c.words[w] && (!joinedSpan || similarLength(term, w))) {
        // Synonyms of 2 letters ("ti") only count as a whole word.
        if (!(w.length <= 2 && c.words[w] === 2) || hasWord(doc, w)) return true;
      }
    }
    // Joined query words ("bilet spin") stand for one word, so they only match single words.
    if (joinedSpan) return false;
    for (i = 0; i < doc.pairs.length; i++) if (c.pairs[doc.pairs[i]]) return true;
    return false;
  }

  // Match one query term. Returns 2 = exact, 1 = close, 0 = no match.
  function termLevel(doc, term, joinedSpan) {
    var forms = termForms(term);
    for (var i = 0; i < forms.length; i++) {
      var f = forms[i];
      if (f.length <= 2 && f !== term) { if (hasWord(doc, f)) return 2; continue; }
      if (exactTerm(doc, f)) return 2;
    }
    if (term.length <= 3) return 0;
    if (fuzzyTerm(doc, term, joinedSpan)) return 1;
    return 0;
  }

  // ---- Price phrases (same wording as the map) ----
  function parsePrice(text) {
    var price = null;
    function take(re, fn) {
      text = text.replace(re, function () {
        var p = fn.apply(null, arguments);
        if (p && !price) price = p;
        return ' ';
      });
    }
    take(/\bbetween\s*\$?\s*(\d+)\s*(?:and|-|\u2013|\u2014|to)\s*\$?\s*(\d+)/gi, function (f, a, b) { return { min: Math.min(+a, +b), max: Math.max(+a, +b), label: '$' + Math.min(+a, +b) + '\u2013$' + Math.max(+a, +b) }; });
    take(/\$?\s*(\d+)\s*(?:to|-|\u2013|\u2014)\s*\$?\s*(\d+)(?![\w])/gi, function (f, a, b) { return { min: Math.min(+a, +b), max: Math.max(+a, +b), label: '$' + Math.min(+a, +b) + '\u2013$' + Math.max(+a, +b) }; });
    take(/\b(?:under|below|less\s+than|cheaper\s+than)\s*\$?\s*(\d+)/gi, function (f, n) { return { max: +n, maxOpen: true, label: 'under $' + (+n) }; });
    take(/<\s*\$?\s*(\d+)/g, function (f, n) { return { max: +n, maxOpen: true, label: 'under $' + (+n) }; });
    take(/\b(?:over|above|more\s+than|greater\s+than)\s*\$?\s*(\d+)/gi, function (f, n) { return { min: +n, minOpen: true, label: 'over $' + (+n) }; });
    take(/>\s*\$?\s*(\d+)/g, function (f, n) { return { min: +n, minOpen: true, label: 'over $' + (+n) }; });
    take(/\$?\s*(\d+)\s*\+/g, function (f, n) { return { min: +n, label: '$' + (+n) + '+' }; });
    return { price: price, rest: text };
  }

  // query: raw string. Returns { raw, terms, price, empty }.
  function parseQuery(q) {
    var raw = String(q == null ? '' : q);
    var n = norm(raw).replace(/[\u201c\u201d]/g, '"').replace(/^\s+|\s+$/g, '');
    var p = parsePrice(n);
    var terms = p.rest.split(/[^a-z0-9$]+/).map(function (t) { return t.replace(/\$/g, ''); }).filter(Boolean);
    return { raw: raw, terms: terms, price: p.price, empty: !terms.length && !p.price };
  }

  function priceOk(price, range) {
    if (!range) return true;
    if (!price || typeof price.min !== 'number') return false;
    var lo = price.min, hi = typeof price.max === 'number' ? price.max : price.min;
    if (typeof range.min === 'number') {
      if (range.minOpen ? !(hi > range.min) : !(hi >= range.min)) return false;
    }
    if (typeof range.max === 'number') {
      if (range.maxOpen ? !(lo < range.max) : !(lo <= range.max)) return false;
    }
    return true;
  }

  // Match a prepared doc. Returns 0 (no), 1 (close) or 2 (exact).
  // Neighbouring query words are also tried joined ("ener gel" -> "energel", "bilet spin" -> "biletspin").
  function matchDoc(doc, query) {
    if (!query || query.empty) return 2;
    if (!priceOk(doc.price, query.price)) return 0;
    var terms = query.terms;
    var n = terms.length;
    if (!n) return 2;
    var best = [2];
    for (var i = 0; i < n; i++) {
      if (best[i] == null) continue;
      for (var len = 1; len <= 3 && i + len <= n; len++) {
        var span = terms.slice(i, i + len).join('');
        if (len > 1 && span.length < 4) continue;
        var lvl = termLevel(doc, span, len > 1);
        if (!lvl) continue;
        var v = Math.min(best[i], lvl);
        var j = i + len;
        if (best[j] == null || v > best[j]) best[j] = v;
      }
    }
    return best[n] || 0;
  }

  // Split items into exact and close matches, and decide whether close matches are shown.
  function search(items, query, few) {
    var exact = [], close = [];
    if (few == null) few = FEW;
    items.forEach(function (it) {
      var lvl = matchDoc(it.doc, query);
      if (lvl === 2) exact.push(it);
      else if (lvl === 1) close.push(it);
    });
    var useClose = close.length > 0 && exact.length <= few;
    return { exact: exact, close: close, shown: useClose ? exact.concat(close) : exact, fuzzy: useClose };
  }

  var api = {
    FEW: FEW,
    FUSE_MAX_SCORE: FUSE_MAX_SCORE,
    norm: norm,
    prep: prep,
    words: words,
    setFuse: setFuse,
    buildVocabulary: buildVocabulary,
    isReady: isReady,
    closeWords: closeWords,
    parseQuery: parseQuery,
    matchDoc: matchDoc,
    search: search,
    priceOk: priceOk
  };
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  root.StockSearch = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
