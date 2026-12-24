/*
 * Keyword matching for maker alerts. Plain ES5, no dependencies.
 * Browser: window.MPKeywordMatch. Node tests: import via createRequire.
 *
 * Rules:
 * - A pen matches when ANY keyword occurs in its name.
 * - Capitals, spaces and hyphens (and dash characters) are ignored, so
 *   "energel" = "Ener-Gel" = "EnerGel". Other characters are kept.
 * - No keywords (or only blank ones) means "All pens": everything matches.
 */
(function (root) {
  "use strict";

  var MAX_KEYWORDS = 5;
  var MIN_LEN = 2;
  var MAX_LEN = 30;
  var RECENT_ALERTS = 12;
  var MAX_SUGGESTIONS = 5;

  // Letters/digits that carry meaning keep words apart only when they are
  // real separators; hyphens, dashes and spaces are removed entirely.
  var STRIP_RE = /[\s\-\u00AD\u2010-\u2015\u2212]/g;

  function normalize(s) {
    return String(s == null ? "" : s).toLowerCase().replace(STRIP_RE, "");
  }

  function cleanKeyword(s) {
    return String(s == null ? "" : s).replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "");
  }

  // Returns { keywords: [...], error: "" | "short" | "long" | "duplicate" | "full" | "empty" }
  function addKeyword(list, raw) {
    var out = (list || []).slice();
    var word = cleanKeyword(raw);
    var key = normalize(word);
    if (!key) return { keywords: out, error: "empty" };
    if (key.length < MIN_LEN) return { keywords: out, error: "short" };
    if (word.length > MAX_LEN) return { keywords: out, error: "long" };
    for (var i = 0; i < out.length; i++) {
      if (normalize(out[i]) === key) return { keywords: out, error: "duplicate" };
    }
    if (out.length >= MAX_KEYWORDS) return { keywords: out, error: "full" };
    out.push(word);
    return { keywords: out, error: "" };
  }

  // Cleans a stored/received list: strings only, trimmed, deduped, capped.
  function cleanList(list) {
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length; i++) {
      if (typeof list[i] !== "string") continue;
      out = addKeyword(out, list[i]).keywords;
    }
    return out;
  }

  function matches(name, keywords) {
    var keys = cleanList(keywords);
    if (!keys.length) return true;
    var n = normalize(name);
    for (var i = 0; i < keys.length; i++) {
      if (n.indexOf(normalize(keys[i])) !== -1) return true;
    }
    return false;
  }

  function matchingNames(names, keywords) {
    var out = [];
    for (var i = 0; i < (names || []).length; i++) {
      if (matches(names[i], keywords)) out.push(names[i]);
    }
    return out;
  }

  // events: [{ maker_slug, type, detected_at, product, product_name }]
  // Returns the maker's latest alert events (new / back in stock), oldest first.
  function recentAlerts(events, slug, limit) {
    var list = [];
    for (var i = 0; i < (events || []).length; i++) {
      var e = events[i];
      if (!e || e.maker_slug !== slug) continue;
      if (e.type !== "new" && e.type !== "restock") continue;
      list.push(e);
    }
    list.sort(function (a, b) {
      var x = String(a.detected_at || ""), y = String(b.detected_at || "");
      return x < y ? -1 : x > y ? 1 : 0;
    });
    return list.slice(-(limit || RECENT_ALERTS));
  }

  function eventName(e) {
    return String((e && (e.product || e.product_name)) || "");
  }

  // { matched, total, from, to } over the maker's latest alerts.
  function matchStats(events, slug, keywords) {
    var recent = recentAlerts(events, slug, RECENT_ALERTS);
    var matched = 0;
    for (var i = 0; i < recent.length; i++) {
      if (matches(eventName(recent[i]), keywords)) matched++;
    }
    return {
      matched: matched,
      total: recent.length,
      from: recent.length ? recent[0].detected_at : "",
      to: recent.length ? recent[recent.length - 1].detected_at : ""
    };
  }

  var STOP = {};
  ("pen pens the and with for of in a an to by x w edc style new limited release releases special edition " +
   "right left hand hand only set pack preorder pre pre-order order sale blem undefined default title " +
   "your own build custom collaboration series finish clip clips nose body mechanism accents type ii mk " +
   "gen full stepped bullet action click plus grab bag prototypes prototype experimental model base line usa shop version v0 v.03 standard short long mini pocket").split(" ").forEach(function (w) {
    STOP[w] = 1;
  });

  function splitWords(name) {
    return String(name || "")
      .split(/[\s\/,;:()\[\]{}"\u201c\u201d\u2018\u2019+\u2013\u2014|*!?]+/)
      .map(function (w) {
        return w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.]+$/gu, "").replace(/\.+$/, "");
      })
      .filter(Boolean);
  }

  function titleCase(w) {
    if (w !== w.toLowerCase() && w !== w.toUpperCase()) return w; // keep EnerGel, CamPen
    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  }

  /*
   * Suggested keywords for a maker, from its own pen names.
   * names: every known pen name for the maker (in stock now + recent history).
   * recentNames: names from the maker's latest alerts (optional). Words that came
   * up in recent alerts rank first, so the chips reflect what has been dropping.
   * Maker name words are dropped (they match everything), as are filler words,
   * pure numbers, product codes and words in almost every name.
   */
  function wordCounts(names, makerKeys, counts, display, order) {
    names.forEach(function (n) {
      var seen = {};
      splitWords(n).forEach(function (w) {
        var k = normalize(w);
        var lower = w.toLowerCase();
        if (seen[k]) return;
        seen[k] = 1;
        if (k.length < 3 || k.length > MAX_LEN) return;
        if (STOP[lower] || STOP[k]) return;
        if (/^\d+([.,]\d+)?(mm)?$/.test(lower)) return;
        if (/^\d/.test(lower) && /\d$/.test(lower) && /[a-z]/.test(lower) && lower.length > 6) return; // product codes
        if (/^pl$/.test(lower)) return;
        if (makerKeys[k]) return;
        if (!counts[k]) counts[k] = 0;
        if (!display[k]) { display[k] = titleCase(w); order.push(k); }
        counts[k]++;
      });
    });
  }

  function suggestKeywords(names, makerName, slug, exclude, limit, recentNames) {
    var makerKeys = {};
    splitWords(makerName).concat(String(slug || "").split("-")).forEach(function (w) {
      makerKeys[normalize(w)] = 1;
    });
    makerKeys[normalize(makerName)] = 1;
    var ex = {};
    cleanList(exclude).forEach(function (k) { ex[normalize(k)] = 1; });

    function uniqNames(list) {
      var u = {};
      (list || []).forEach(function (n) { if (n) u[String(n)] = 1; });
      return Object.keys(u);
    }
    var all = uniqNames(names);
    var recent = uniqNames(recentNames);
    if (!all.length) all = recent;
    if (!all.length) return [];

    var counts = {}, display = {}, order = [], rcounts = {};
    wordCounts(all, makerKeys, counts, display, order);
    wordCounts(recent, makerKeys, rcounts, display, order);

    var minCount = all.length >= 4 ? 2 : 1;
    var picked = order.filter(function (k) {
      if (ex[k]) return false;
      if ((counts[k] || 0) < minCount && (rcounts[k] || 0) < 2) return false;
      if (all.length >= 3 && (counts[k] || 0) >= all.length * 0.9) return false; // in nearly every name: filters nothing
      if (recent.length >= 3 && (rcounts[k] || 0) >= recent.length) return false;
      return true;
    });
    picked.sort(function (a, b) {
      var ra = rcounts[a] || 0, rb = rcounts[b] || 0;
      if (rb !== ra) return rb - ra;
      var ca = counts[a] || 0, cb = counts[b] || 0;
      if (cb !== ca) return cb - ca;
      return order.indexOf(a) - order.indexOf(b);
    });
    return picked.slice(0, limit || MAX_SUGGESTIONS).map(function (k) { return display[k]; });
  }

  function summary(keywords, max) {
    var keys = cleanList(keywords);
    max = max || 2;
    if (keys.length <= max) return keys.join(", ");
    return keys.slice(0, max).join(", ") + " +" + (keys.length - max);
  }


  // ---------- "Only alert me for" + "Skip" rules (v2) ----------
  // A maker's rule is { only: [...], skip: [...] }.
  // - no "only" words: every pen counts
  // - any "only" word matches
  // - a pen matching any "skip" word never alerts (skip wins)
  // Stored shapes accepted: { only, skip } (current), ["word", ...] (first preview = only words), missing = all pens.

  function readRule(value) {
    var rule = { only: [], skip: [] };
    if (Array.isArray(value)) {
      rule.only = cleanList(value);
    } else if (value && typeof value === "object") {
      rule.only = cleanList(value.only);
      rule.skip = cleanList(value.skip);
      // A word can't be in both rows; skip wins if stored data has it twice.
      rule.only = rule.only.filter(function (w) {
        return !rule.skip.some(function (s) { return normalize(s) === normalize(w); });
      });
    }
    return rule;
  }

  function ruleIsAll(rule) {
    var r = readRule(rule);
    return !r.only.length && !r.skip.length;
  }

  function ruleEquals(a, b) {
    var x = readRule(a), y = readRule(b);
    function same(p, q) {
      if (p.length !== q.length) return false;
      var pk = p.map(normalize).sort(), qk = q.map(normalize).sort();
      for (var i = 0; i < pk.length; i++) if (pk[i] !== qk[i]) return false;
      return true;
    }
    return same(x.only, y.only) && same(x.skip, y.skip);
  }

  function hitWord(name, words) {
    var n = normalize(name);
    for (var i = 0; i < words.length; i++) {
      if (n.indexOf(normalize(words[i])) !== -1) return words[i];
    }
    return "";
  }

  // { alert: bool, reason: "" | "skip" | "only", word }
  function evaluatePen(name, rule) {
    var r = readRule(rule);
    var sk = hitWord(name, r.skip);
    if (sk) return { alert: false, reason: "skip", word: sk };
    if (r.only.length && !hitWord(name, r.only)) return { alert: false, reason: "only", word: "" };
    return { alert: true, reason: "", word: "" };
  }

  function withoutWord(list, key) {
    return list.filter(function (w) { return normalize(w) !== key; });
  }

  // row: "only" | "skip". Returns { rule, error, moved } where moved is the word taken from the other row.
  function addRuleWord(rule, row, raw) {
    var r = readRule(rule);
    var other = row === "skip" ? "only" : "skip";
    var word = cleanKeyword(raw);
    var key = normalize(word);
    if (!key) return { rule: r, error: "empty", moved: "" };
    if (key.length < MIN_LEN) return { rule: r, error: "short", moved: "" };
    if (word.length > MAX_LEN) return { rule: r, error: "long", moved: "" };
    if (r[row].some(function (w) { return normalize(w) === key; })) return { rule: r, error: "duplicate", moved: "" };
    if (r[row].length >= MAX_KEYWORDS) return { rule: r, error: "full", moved: "" };
    var moved = "";
    r[other].forEach(function (w) { if (normalize(w) === key) moved = w; });
    if (moved) r[other] = withoutWord(r[other], key);
    r[row] = r[row].concat([word]);
    return { rule: r, error: "", moved: moved };
  }

  function removeRuleWord(rule, row, word) {
    var r = readRule(rule);
    r[row] = withoutWord(r[row], normalize(word));
    return r;
  }

  // List summary: "All pens", "Energel, zirc +1", "All pens, not Parker", "Energel, not Parker".
  function ruleSummary(rule, max) {
    var r = readRule(rule);
    max = max || 2;
    var parts = [];
    if (r.only.length) parts.push(summary(r.only, max));
    else if (r.skip.length) parts.push("All pens");
    if (r.skip.length) parts.push("not " + summary(r.skip, max));
    return parts.length ? parts.join(", ") : "All pens";
  }

  // Recent pens for the maker screen: latest alert events (newest first),
  // or current in-stock names when the maker has no alert history.
  function recentPens(events, slug, stockNames, limit) {
    var recent = recentAlerts(events, slug, limit || RECENT_ALERTS);
    if (recent.length) {
      return {
        source: "alerts",
        pens: recent.slice().reverse().map(function (e) { return { name: eventName(e), at: e.detected_at || "" }; })
      };
    }
    var seen = {}, pens = [];
    (stockNames || []).forEach(function (n) {
      var k = normalize(n);
      if (!n || seen[k]) return;
      seen[k] = 1;
      pens.push({ name: String(n), at: "" });
    });
    return { source: pens.length ? "stock" : "none", pens: pens.slice(0, limit || RECENT_ALERTS) };
  }

  function ruleStats(pens, rule) {
    var matched = 0;
    (pens || []).forEach(function (p) { if (evaluatePen(p.name, rule).alert) matched++; });
    return { matched: matched, total: (pens || []).length };
  }

  var api = {
    MAX_KEYWORDS: MAX_KEYWORDS,
    MIN_LEN: MIN_LEN,
    MAX_LEN: MAX_LEN,
    RECENT_ALERTS: RECENT_ALERTS,
    normalize: normalize,
    cleanKeyword: cleanKeyword,
    addKeyword: addKeyword,
    cleanList: cleanList,
    matches: matches,
    matchingNames: matchingNames,
    recentAlerts: recentAlerts,
    eventName: eventName,
    matchStats: matchStats,
    suggestKeywords: suggestKeywords,
    summary: summary,
    readRule: readRule,
    ruleIsAll: ruleIsAll,
    ruleEquals: ruleEquals,
    evaluatePen: evaluatePen,
    addRuleWord: addRuleWord,
    removeRuleWord: removeRuleWord,
    ruleSummary: ruleSummary,
    recentPens: recentPens,
    ruleStats: ruleStats
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.MPKeywordMatch = api;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this));
