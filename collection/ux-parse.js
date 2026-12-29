(function (global) {
  'use strict';

  var MONTHS = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12
  };

  var MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  var WEEKDAYS = {
    sun: 0, sunday: 0,
    mon: 1, monday: 1,
    tue: 2, tues: 2, tuesday: 2,
    wed: 3, weds: 3, wednesday: 3,
    thu: 4, thur: 4, thurs: 4, thursday: 4,
    fri: 5, friday: 5,
    sat: 6, saturday: 6
  };

  var MATERIALS = [
    { re: /\b(titanium|ti)\b/i, name: 'Titanium' },
    { re: /\b(zirconium|zirc)\b/i, name: 'Zirconium' },
    { re: /\b(stainless\s+steel|ss)\b/i, name: 'Stainless steel' },
    { re: /\b(aluminum|aluminium)\b/i, name: 'Aluminum' },
    { re: /\bcopper\b/i, name: 'Copper' },
    { re: /\bbrass\b/i, name: 'Brass' },
    { re: /\bbronze\b/i, name: 'Bronze' },
    { re: /\bmokume(?:\s+gane)?\b/i, name: 'Mokume' },
    { re: /\bdamascus\b/i, name: 'Damascus' },
    { re: /\bcarbon\s*fiber\b/i, name: 'Carbon fiber' },
    { re: /\bultem\b/i, name: 'Ultem' }
  ];

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function normalize(text) {
    return String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  }

  function toDateObj(iso) {
    var p = iso.split('-');
    return new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])));
  }

  function toISO(d) {
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }

  function addDays(iso, n) {
    var d = toDateObj(iso);
    d.setUTCDate(d.getUTCDate() + n);
    return toISO(d);
  }

  function dayOfWeek(iso) {
    return toDateObj(iso).getUTCDay();
  }

  function diffDays(a, b) {
    return Math.round((toDateObj(a) - toDateObj(b)) / 86400000);
  }

  // Parse today's reference date into ISO. Accepts Date or string; defaults to local today.
  function resolveToday(today) {
    if (today instanceof Date && !isNaN(today.getTime())) {
      return today.getFullYear() + '-' + pad2(today.getMonth() + 1) + '-' + pad2(today.getDate());
    }
    if (typeof today === 'string') {
      var m = today.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (m) return validYMD(+m[1], +m[2], +m[3]) ? today : null;
    }
    var now = new Date();
    return now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate());
  }

  function validYMD(y, m, d) {
    if (m < 1 || m > 12 || d < 1 || d > 31) return false;
    var dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  function fmtMonthDayYear(iso) {
    var p = iso.split('-');
    var y = +p[0], m = +p[1], d = +p[2];
    return MONTH_ABBR[m - 1] + ' ' + d + ', ' + y;
  }

  function fmtMonthYear(iso) {
    var p = iso.split('-');
    var y = +p[0], m = +p[1];
    return MONTH_FULL[m - 1] + ' ' + y;
  }

  function monthFromWord(w) {
    return MONTHS[String(w).toLowerCase()] || null;
  }

  function weekdayFromWord(w) {
    var k = String(w).toLowerCase();
    return (k in WEEKDAYS) ? WEEKDAYS[k] : null;
  }

  function fail(empty, error) {
    return { ok: false, empty: !!empty, error: error || '' };
  }

  function ok(iso, approx, label) {
    return { ok: true, date: iso, approx: !!approx, label: label || fmtMonthDayYear(iso) };
  }

  function isFuture(iso, todayISO) {
    return diffDays(iso, todayISO) > 0;
  }

  // Core date parser. Returns {kind:'ok'|'empty'|'error', ...}
  function parseDateCore(rawText, todayISO) {
    var text = normalize(rawText);
    if (!text) return { kind: 'empty' };

    var lower = text.toLowerCase();

    // Relative phrases
    if (lower === 'today' || lower === 'now') {
      return { kind: 'ok', date: todayISO, approx: false, label: 'Today' };
    }
    if (lower === 'yesterday') {
      return { kind: 'ok', date: addDays(todayISO, -1), approx: false, label: 'Yesterday' };
    }
    if (lower === 'day before yesterday') {
      return { kind: 'ok', date: addDays(todayISO, -2), approx: false, label: 'Day before yesterday' };
    }

    var m;
    // N days ago / N weeks ago
    m = lower.match(/^(\d+)\s+days?\s+ago$/);
    if (m) {
      var n = parseInt(m[1], 10);
      var iso = addDays(todayISO, -n);
      if (isFuture(iso, todayISO)) return { kind: 'error', error: 'That date is in the future.' };
      return { kind: 'ok', date: iso, approx: false, label: n === 1 ? '1 day ago' : n + ' days ago' };
    }
    m = lower.match(/^(\d+)\s+weeks?\s+ago$/);
    if (m) {
      var w = parseInt(m[1], 10);
      var isoW = addDays(todayISO, -7 * w);
      if (isFuture(isoW, todayISO)) return { kind: 'error', error: 'That date is in the future.' };
      return { kind: 'ok', date: isoW, approx: false, label: w === 1 ? '1 week ago' : w + ' weeks ago' };
    }

    // last <weekday> / this <weekday> / bare weekday -> most recent occurrence before today
    m = lower.match(/^(?:(last|this)\s+)?([a-z]+)$/);
    if (m) {
      var wd = weekdayFromWord(m[2]);
      if (wd !== null) {
        var todayWd = dayOfWeek(todayISO);
        var back = (todayWd - wd + 7) % 7;
        if (back === 0) back = 7; // strictly before today
        var isoD = addDays(todayISO, -back);
        if (m[1] === 'this' && isFuture(isoD, todayISO)) {
          return { kind: 'error', error: 'That date is in the future.' };
        }
        var label = (m[1] === 'last' ? 'Last ' : (m[1] === 'this' ? 'This ' : '')) +
          m[2].charAt(0).toUpperCase() + m[2].slice(1);
        return { kind: 'ok', date: isoD, approx: false, label: label };
      }
    }

    // Year only -> reject with explanation
    if (/^\d{4}$/.test(lower)) {
      return { kind: 'error', error: 'A year alone is not enough; a month or full date is needed.' };
    }

    // ISO full date 2025-03-04
    m = lower.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) {
      var y1 = +m[1], mo1 = +m[2], da1 = +m[3];
      if (!validYMD(y1, mo1, da1)) return { kind: 'error', error: 'Invalid calendar date.' };
      var iso1 = y1 + '-' + pad2(mo1) + '-' + pad2(da1);
      if (isFuture(iso1, todayISO)) return { kind: 'error', error: 'That date is in the future.' };
      return { kind: 'ok', date: iso1, approx: false, label: fmtMonthDayYear(iso1) };
    }

    // YYYY-MM (month + year)
    m = lower.match(/^(\d{4})-(\d{1,2})$/);
    if (m) {
      var y2 = +m[1], mo2 = +m[2];
      if (mo2 < 1 || mo2 > 12) return { kind: 'error', error: 'Invalid month.' };
      var iso2 = y2 + '-' + pad2(mo2) + '-01';
      if (isFuture(iso2, todayISO)) return { kind: 'error', error: 'That date is in the future.' };
      return { kind: 'ok', date: iso2, approx: true, label: fmtMonthYear(iso2) };
    }

    // Month YYYY  ("Mar 2025", "March, 2025")
    m = lower.match(/^([a-z]+),?\s+(\d{4})$/);
    if (m) {
      var mo3 = monthFromWord(m[1]);
      if (mo3 !== null) {
        var y3 = +m[2];
        var iso3 = y3 + '-' + pad2(mo3) + '-01';
        if (isFuture(iso3, todayISO)) return { kind: 'error', error: 'That date is in the future.' };
        return { kind: 'ok', date: iso3, approx: true, label: fmtMonthYear(iso3) };
      }
    }

    // Month Day, Year ("March 4, 2025" / "Mar 4 2025")
    m = lower.match(/^([a-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
    if (m) {
      var mo4 = monthFromWord(m[1]);
      if (mo4 !== null) {
        var da4 = +m[2], y4 = +m[3];
        if (!validYMD(y4, mo4, da4)) return { kind: 'error', error: 'Invalid calendar date.' };
        var iso4 = y4 + '-' + pad2(mo4) + '-' + pad2(da4);
        if (isFuture(iso4, todayISO)) return { kind: 'error', error: 'That date is in the future.' };
        return { kind: 'ok', date: iso4, approx: false, label: fmtMonthDayYear(iso4) };
      }
    }

    // Day Month Year ("4 March 2025")
    m = lower.match(/^(\d{1,2})\s+([a-z]+),?\s+(\d{4})$/);
    if (m) {
      var da5 = +m[1], mo5 = monthFromWord(m[2]), y5 = +m[3];
      if (mo5 !== null) {
        if (!validYMD(y5, mo5, da5)) return { kind: 'error', error: 'Invalid calendar date.' };
        var iso5 = y5 + '-' + pad2(mo5) + '-' + pad2(da5);
        if (isFuture(iso5, todayISO)) return { kind: 'error', error: 'That date is in the future.' };
        return { kind: 'ok', date: iso5, approx: false, label: fmtMonthDayYear(iso5) };
      }
    }

    // Month Day (no year) -> most recent past occurrence
    m = lower.match(/^([a-z]+)\s+(\d{1,2})$/);
    if (m) {
      var mo6 = monthFromWord(m[1]);
      if (mo6 !== null) {
        var da6 = +m[2];
        var ty = +todayISO.slice(0, 4);
        var cand = ty + '-' + pad2(mo6) + '-' + pad2(da6);
        if (!validYMD(ty, mo6, da6)) return { kind: 'error', error: 'Invalid calendar date.' };
        if (isFuture(cand, todayISO)) {
          cand = (ty - 1) + '-' + pad2(mo6) + '-' + pad2(da6);
          if (!validYMD(ty - 1, mo6, da6)) return { kind: 'error', error: 'Invalid calendar date.' };
        }
        return { kind: 'ok', date: cand, approx: false, label: fmtMonthDayYear(cand) };
      }
    }

    // US numeric M/D/YYYY
    m = lower.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) {
      var usM = +m[1], usD = +m[2], usY = +m[3];
      if (!validYMD(usY, usM, usD)) return { kind: 'error', error: 'Invalid calendar date.' };
      var isoUs = usY + '-' + pad2(usM) + '-' + pad2(usD);
      if (isFuture(isoUs, todayISO)) return { kind: 'error', error: 'That date is in the future.' };
      return { kind: 'ok', date: isoUs, approx: false, label: fmtMonthDayYear(isoUs) };
    }

    return { kind: 'error', error: 'Could not understand the date: "' + text + '".' };
  }

  function date(text, today) {
    var todayISO = resolveToday(today);
    if (!todayISO) return fail(false, 'Invalid reference date.');
    var res = parseDateCore(text, todayISO);
    if (res.kind === 'empty') return fail(true, '');
    if (res.kind === 'error') return fail(false, res.error);
    return ok(res.date, res.approx, res.label);
  }

  // ---- Money formatting ----
  function formatMoney(value, currency) {
    if (value == null || isNaN(value)) return '';
    var cur = (currency || 'USD').toUpperCase();
    var rounded = Math.round(value * 100) / 100;
    var str;
    if (rounded % 1 === 0) {
      str = String(rounded);
    } else {
      str = rounded.toFixed(2);
    }
    if (cur === 'USD') return '$' + str;
    return str + ' ' + cur;
  }

  // ---- Line parsing ----
  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function buildDatePattern() {
    // Alternation ordered most specific first.
    var months = Object.keys(MONTHS).sort(function (a, b) { return b.length - a.length; }).join('|');
    var wds = Object.keys(WEEKDAYS).sort(function (a, b) { return b.length - a.length; }).join('|');
    var parts = [
      'day before yesterday',
      'today',
      'now',
      'yesterday',
      '\\d+\\s+days?\\s+ago',
      '\\d+\\s+weeks?\\s+ago',
      '(?:last|this)\\s+(?:' + wds + ')',
      '(?:' + wds + ')',
      '\\d{4}-\\d{1,2}-\\d{1,2}',
      '\\d{1,2}\\/\\d{1,2}\\/\\d{4}',
      '(?:' + months + ')\\.?,?\\s+\\d{1,2},?\\s+\\d{4}',
      '\\d{1,2}\\s+(?:' + months + ')\\.?,?\\s+\\d{4}',
      '(?:' + months + ')\\.?,?\\s+\\d{4}',
      '(?:' + months + ')\\.?\\s+\\d{1,2}'
    ];
    return new RegExp('(?:\\bon\\s+)?\\b(' + parts.join('|') + ')\\b', 'gi');
  }

  function findDateMatches(text) {
    var re = buildDatePattern();
    var out = [];
    var m;
    while ((m = re.exec(text)) !== null) {
      var phrase = m[1];
      // Skip bare weekday words that could be part of maker/model names if they're too short? Keep them.
      out.push({
        index: m.index,
        length: m[0].length,
        phrase: phrase
      });
      if (re.lastIndex === m.index) re.lastIndex++;
    }
    return out;
  }

  function buildPricePatterns(text) {
    var found = [];
    var re, m;

    // $1,250.50  /  $325  /  $325.00
    re = /\$\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/g;
    while ((m = re.exec(text)) !== null) {
      var whole = m[1].replace(/,/g, '');
      var frac = m[2] || '';
      var val = parseFloat(whole + (frac ? '.' + frac : ''));
      found.push({ index: m.index, length: m[0].length, value: val, currency: 'USD', raw: m[0] });
    }

    // 325 USD  /  325.50 usd
    re = /(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*(USD|EUR|GBP|CAD|AUD|JPY)\b/gi;
    while ((m = re.exec(text)) !== null) {
      var whole2 = m[1].replace(/,/g, '');
      var frac2 = m[2] || '';
      var val2 = parseFloat(whole2 + (frac2 ? '.' + frac2 : ''));
      found.push({ index: m.index, length: m[0].length, value: val2, currency: m[3].toUpperCase(), raw: m[0] });
    }

    // "paid 325" / "for $325" (handled by above for $) -> "paid 325"
    re = /\bpaid\s+(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\b/gi;
    while ((m = re.exec(text)) !== null) {
      var whole3 = m[1].replace(/,/g, '');
      var frac3 = m[2] || '';
      var val3 = parseFloat(whole3 + (frac3 ? '.' + frac3 : ''));
      // Avoid overlapping with a $ capture on same number
      var overlaps = found.some(function (f) {
        return m.index >= f.index && m.index < f.index + f.length;
      });
      if (!overlaps) {
        found.push({ index: m.index, length: m[0].length, value: val3, currency: 'USD', raw: m[0] });
      }
    }

    // sort by index
    found.sort(function (a, b) { return a.index - b.index; });
    return found;
  }

  function stripSpans(text, spans) {
    if (!spans.length) return text;
    spans = spans.slice().sort(function (a, b) { return b.index - a.index; });
    var out = text;
    for (var i = 0; i < spans.length; i++) {
      var s = spans[i];
      out = out.slice(0, s.index) + ' ' + out.slice(s.index + s.length);
    }
    return out;
  }

  function findMaterial(text) {
    for (var i = 0; i < MATERIALS.length; i++) {
      var mat = MATERIALS[i];
      var m = mat.re.exec(text);
      if (m) return { name: mat.name, index: m.index, length: m[0].length, raw: m[0] };
    }
    return null;
  }

  function findMaker(text, catalog) {
    if (!catalog || !Array.isArray(catalog.makers)) return null;
    var candidates = [];
    catalog.makers.forEach(function (mk) {
      if (!mk || !mk.name) return;
      var names = [mk.name].concat(Array.isArray(mk.aliases) ? mk.aliases : []);
      names.forEach(function (n) {
        if (!n) return;
        candidates.push({ maker: mk.name, token: String(n), len: String(n).length });
      });
    });
    candidates.sort(function (a, b) { return b.len - a.len; });

    for (var i = 0; i < candidates.length; i++) {
      var c = candidates[i];
      var re = new RegExp('(?:^|[^A-Za-z0-9])(' + escapeRegExp(c.token) + ')(?=$|[^A-Za-z0-9])', 'i');
      var m = re.exec(text);
      if (m) {
        // compute actual index of token inside match
        var tokenIdx = m.index + m[0].indexOf(m[1]);
        return {
          maker: c.maker,
          token: c.token,
          index: tokenIdx,
          length: m[1].length,
          raw: m[1]
        };
      }
    }
    return null;
  }

  function cleanQuery(text) {
    return text
      .replace(/[,\s]+/g, ' ')
      .replace(/^\s+|\s+$/g, '')
      .replace(/\b(for|paid|on|at)\b\s*$/i, '')
      .trim();
  }

  function line(text, catalog, today) {
    var raw = normalize(text);
    var todayISO = resolveToday(today);
    if (!todayISO) {
      return {
        maker: null, model: '', price: null, date: '', approx: false,
        material: null, match: null, candidates: [], ambiguous: false,
        understood: [], warnings: ['Invalid reference date.']
      };
    }

    var result = {
      maker: null,
      model: '',
      price: null,
      date: '',
      approx: false,
      material: null,
      match: null,
      candidates: [],
      ambiguous: false,
      understood: [],
      warnings: []
    };

    if (!raw) {
      result.warnings.push('Nothing to parse.');
      return result;
    }

    var working = raw;

    // ---- Price ----
    var priceMatches = buildPricePatterns(working);
    if (priceMatches.length > 0) {
      if (priceMatches.length > 1) {
        result.warnings.push('Multiple prices found; using the first.');
        result.ambiguous = true;
      }
      var p = priceMatches[0];
      result.price = p.value;
      result._currency = p.currency;
      result.understood.push('Price: ' + formatMoney(p.value, p.currency));
      working = stripSpans(working, priceMatches);
    }

    // ---- Date ----
    var dateMatches = findDateMatches(working);
    var dateSpans = [];
    if (dateMatches.length > 0) {
      var resolved = [];
      var dateErrors = [];
      dateMatches.forEach(function (dm) {
        var r = parseDateCore(dm.phrase, todayISO);
        dateSpans.push({ index: dm.index, length: dm.length });
        if (r.kind === 'ok') {
          resolved.push({ ok: true, date: r.date, approx: r.approx, label: r.label, phrase: dm.phrase });
        } else if (r.kind === 'error') {
          dateErrors.push(r.error);
        }
      });

      // De-duplicate identical resolved dates
      var uniq = [];
      resolved.forEach(function (r) {
        if (!uniq.some(function (u) { return u.date === r.date; })) uniq.push(r);
      });

      if (dateErrors.length && !uniq.length) {
        dateErrors.forEach(function (e) { result.warnings.push(e); });
      } else if (uniq.length > 1) {
        result.warnings.push('Multiple different dates found; using the first.');
        result.ambiguous = true;
      }

      if (uniq.length > 0) {
        result.date = uniq[0].date;
        result.approx = uniq[0].approx;
        result.understood.push('Date: ' + fmtMonthDayYear(uniq[0].date) + (uniq[0].approx ? ' (approx.)' : ''));
      }
      dateErrors.forEach(function (e) { result.warnings.push(e); });

      working = stripSpans(working, dateSpans);
    }

    // ---- Material ----
    var mat = findMaterial(working);
    if (mat) {
      result.material = mat.name;
      result.understood.push('Material: ' + mat.name);
      working = stripSpans(working, [{ index: mat.index, length: mat.length }]);
    }

    // ---- Maker ----
    var makerMatch = findMaker(working, catalog);
    if (makerMatch) {
      result.maker = makerMatch.maker;
      result.understood.push('Maker: ' + makerMatch.maker);
      working = stripSpans(working, [{ index: makerMatch.index, length: makerMatch.length }]);
    }

    // ---- Model query ----
    var modelQuery = cleanQuery(working);
    result.model = modelQuery;

    // ---- Catalog search ----
    if (catalog && typeof catalog.search === 'function') {
      var queries = [];
      if (modelQuery) queries.push(modelQuery);
      if (result.maker && modelQuery) queries.push(modelQuery);
      // Also try material-qualified query if we stripped material and have no results
      var seenKeys = {};
      var allCandidates = [];
      queries.forEach(function (q) {
        try {
          var res = catalog.search(q, result.maker) || [];
          res.forEach(function (c) {
            if (!c) return;
            var key = (c.kind || '') + '|' + (c.maker || '') + '|' + (c.name || '');
            if (!seenKeys[key]) {
              seenKeys[key] = true;
              allCandidates.push(c);
            }
          });
        } catch (e) { /* ignore search errors */ }
      });

      result.candidates = allCandidates.slice(0, 5);

      // Match selection
      if (allCandidates.length > 0) {
        var exactTitle = allCandidates.filter(function (c) {
          return c.name && modelQuery && String(c.name).toLowerCase() === modelQuery.toLowerCase();
        });
        if (exactTitle.length === 1) {
          result.match = exactTitle[0];
        } else {
          var familyExact = allCandidates.filter(function (c) {
            return c.kind === 'family' && c.name && modelQuery &&
              String(c.name).toLowerCase() === modelQuery.toLowerCase();
          });
          if (familyExact.length >= 1) {
            result.match = familyExact[0];
          } else if (allCandidates.length === 1) {
            result.match = allCandidates[0];
          } else {
            result.match = null;
            result.ambiguous = true;
          }
        }
      } else {
        result.match = null;
        if (!modelQuery) {
          result.warnings.push('No model specified.');
        }
      }
    } else {
      if (!modelQuery) {
        result.warnings.push('No model specified.');
      }
    }

    if (!result.maker) {
      result.warnings.push('Maker not recognized.');
    }
    if (!modelQuery) {
      result.warnings.push('Model not recognized.');
    }

    // Understood: add model info
    if (result.match && result.match.name) {
      var desc = 'Match: ' + (result.match.kind === 'family' ? 'family ' : '') + result.match.name;
      if (result.match.maker) desc += ' by ' + result.match.maker;
      result.understood.push(desc);
    } else if (modelQuery) {
      result.understood.push('Model: ' + modelQuery);
    }

    return result;
  }

  global.MPUXParse = {
    date: date,
    line: line
  };

})(window);
