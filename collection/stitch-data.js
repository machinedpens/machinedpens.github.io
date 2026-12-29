(function () {
  'use strict';

  var LABEL_MAP = {
    verdict: 'Verdict',
    verdictUpdated: 'Verdict updated',
    inRotation: 'In rotation',
    weight: 'Weight',
    diameter: 'Diameter',
    length: 'Length',
    clip: 'Clip',
    refill: 'Refill',
    refillInk: 'Refill ink',
    fits: 'Fits',
    venue: 'Venue',
    notes: 'Bench notes',
    carry: 'Carry log'
  };

  var KEY_BY_LABEL = {};
  Object.keys(LABEL_MAP).forEach(function (k) {
    KEY_BY_LABEL[LABEL_MAP[k]] = k;
  });

  var VERDICTS = ['Keeper', 'On the fence', 'Move on'];
  var VENUES = ['Reddit', 'eBay', 'Discord', 'Facebook', 'Other'];

  // ---------- generic Extra details codec ----------

  function fallbackParseDetails(str) {
    var out = {};
    if (!str || typeof str !== 'string') return out;
    var parts = str.split(';');
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (!part) continue;
      var idx = part.indexOf(':');
      if (idx < 0) continue;
      var label = part.slice(0, idx).trim();
      var value = part.slice(idx + 1).trim();
      if (!label) continue;
      value = value.replace(/%3B/gi, ';').replace(/%0A/gi, '\n');
      out[label] = value;
    }
    return out;
  }

  function fallbackSerializeDetails(obj) {
    if (!obj || typeof obj !== 'object') return '';
    var parts = [];
    Object.keys(obj).forEach(function (label) {
      var value = obj[label];
      if (value === null || value === undefined) return;
      var s = String(value);
      if (s === '') return;
      s = s.replace(/\r\n|\r|\n/g, '%0A');
      s = s.replace(/;/g, '%3B');
      parts.push(label + ': ' + s);
    });
    return parts.join('; ');
  }

  function parseDetails(str) {
    try {
      if (window.MPNextForm && typeof window.MPNextForm.parseDetails === 'function') {
        var r = window.MPNextForm.parseDetails(str);
        if (r && typeof r === 'object') return r;
      }
    } catch (e) {}
    return fallbackParseDetails(str);
  }

  function serializeDetails(obj) {
    try {
      if (window.MPNextForm && typeof window.MPNextForm.serializeDetails === 'function') {
        var r = window.MPNextForm.serializeDetails(obj);
        if (typeof r === 'string') return r;
      }
    } catch (e) {}
    return fallbackSerializeDetails(obj);
  }

  // ---------- notes / carry list codec ----------

  function encodeListText(s) {
    return String(s == null ? '' : s)
      .replace(/%/g, '%25')
      .replace(/\|/g, '%7C')
      .replace(/~/g, '%7E')
      .replace(/;/g, '%3B')
      .replace(/\r\n/g, '%0A')
      .replace(/\n/g, '%0A')
      .replace(/\r/g, '%0A');
  }

  function decodeListText(s) {
    return String(s == null ? '' : s)
      .replace(/%0A/gi, '\n')
      .replace(/%3B/gi, ';')
      .replace(/%7E/g, '~')
      .replace(/%7C/g, '|')
      .replace(/%25/g, '%');
  }

  function parseList(raw) {
    var out = [];
    if (!raw || typeof raw !== 'string') return out;
    var chunks = raw.split('||');
    for (var i = 0; i < chunks.length; i++) {
      var chunk = chunks[i].trim();
      if (!chunk) continue;
      var idx = chunk.indexOf('~');
      if (idx < 0) {
        out.push({ date: '', text: decodeListText(chunk) });
      } else {
        out.push({
          date: chunk.slice(0, idx).trim(),
          text: decodeListText(chunk.slice(idx + 1))
        });
      }
    }
    return out;
  }

  function serializeList(entries) {
    if (!Array.isArray(entries)) return '';
    var parts = [];
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (!e) continue;
      var d = e.date ? String(e.date).trim() : '';
      var t = e.text == null ? '' : String(e.text);
      if (!d && !t) continue;
      parts.push(d + '~' + encodeListText(t));
    }
    return parts.join(' || ');
  }

  // ---------- read / write ----------

  function splitFits(s) {
    if (!s) return [];
    if (Array.isArray(s)) {
      return s.map(function (x) { return String(x).trim(); }).filter(Boolean);
    }
    return String(s).split(',').map(function (x) { return x.trim(); }).filter(Boolean);
  }

  function read(extraDetailsString) {
    var obj = parseDetails(extraDetailsString || '');
    var out = {
      verdict: '',
      verdictUpdated: '',
      inRotation: false,
      weight: '',
      diameter: '',
      length: '',
      clip: '',
      refill: '',
      refillInk: '',
      fits: [],
      venue: '',
      notes: [],
      carry: [],
      other: {}
    };

    Object.keys(obj).forEach(function (label) {
      var value = obj[label] == null ? '' : String(obj[label]);
      var key = KEY_BY_LABEL[label];
      if (!key) {
        out.other[label] = value;
        return;
      }
      switch (key) {
        case 'verdict':
          out.verdict = VERDICTS.indexOf(value) >= 0 ? value : (value || '');
          break;
        case 'verdictUpdated':
          out.verdictUpdated = value;
          break;
        case 'inRotation':
          out.inRotation = /^yes$/i.test(value.trim());
          break;
        case 'fits':
          out.fits = splitFits(value);
          break;
        case 'notes':
          out.notes = parseList(value);
          break;
        case 'carry':
          out.carry = parseList(value);
          break;
        default:
          out[key] = value;
          break;
      }
    });

    return out;
  }

  function isEmptyValue(key, v) {
    if (v === null || v === undefined) return true;
    if (typeof v === 'boolean') return false;
    if (Array.isArray(v)) {
      if (key === 'fits') return v.length === 0;
      return v.length === 0;
    }
    return String(v).trim() === '';
  }

  function toLabelValue(key, v) {
    switch (key) {
      case 'inRotation':
        if (typeof v === 'string') return /^(yes|true|1|on)$/i.test(v.trim()) ? 'Yes' : 'No';
        return v ? 'Yes' : 'No';
      case 'fits':
        return splitFits(v).join(', ');
      case 'notes':
      case 'carry':
        return serializeList(v);
      default:
        return String(v);
    }
  }

  function write(extraDetailsString, patch) {
    var existing = parseDetails(extraDetailsString || '');
    var patchObj = patch || {};

    // Work on an ordered map of label -> value.
    var order = Object.keys(existing);
    var map = {};
    order.forEach(function (label) { map[label] = existing[label]; });

    // Merge "other" labels first so read()'d objects can round-trip.
    if (patchObj.other && typeof patchObj.other === 'object') {
      Object.keys(patchObj.other).forEach(function (label) {
        if (KEY_BY_LABEL[label]) return; // managed label, ignore here
        var v = patchObj.other[label];
        if (v === null || v === undefined || String(v).trim() === '') {
          if (Object.prototype.hasOwnProperty.call(map, label)) {
            delete map[label];
            order = order.filter(function (l) { return l !== label; });
          }
        } else {
          if (!Object.prototype.hasOwnProperty.call(map, label)) order.push(label);
          map[label] = String(v);
        }
      });
    }

    Object.keys(patchObj).forEach(function (key) {
      if (key === 'other') return;
      if (!Object.prototype.hasOwnProperty.call(LABEL_MAP, key) && Object.prototype.hasOwnProperty.call(KEY_BY_LABEL, key)) key = KEY_BY_LABEL[key];
      if (!Object.prototype.hasOwnProperty.call(LABEL_MAP, key)) return;
      var label = LABEL_MAP[key];
      var v = Object.prototype.hasOwnProperty.call(patchObj, key) ? patchObj[key] : patchObj[LABEL_MAP[key]];

      if (isEmptyValue(key, v)) {
        if (Object.prototype.hasOwnProperty.call(map, label)) {
          delete map[label];
          order = order.filter(function (l) { return l !== label; });
        }
        return;
      }

      if (!Object.prototype.hasOwnProperty.call(map, label)) order.push(label);
      map[label] = toLabelValue(key, v);
    });

    var out = {};
    order.forEach(function (label) {
      if (Object.prototype.hasOwnProperty.call(map, label)) {
        var val = map[label];
        if (val !== null && val !== undefined && String(val) !== '') out[label] = val;
      }
    });

    return serializeDetails(out);
  }

  // ---------- date helpers ----------

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function parseISO(iso) {
    if (!iso || typeof iso !== 'string') return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
    if (!m) return null;
    var y = parseInt(m[1], 10), mo = parseInt(m[2], 10), da = parseInt(m[3], 10);
    if (mo < 1 || mo > 12 || da < 1 || da > 31) return null;
    return new Date(y, mo - 1, da);
  }

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function shortDate(iso) {
    var d = parseISO(iso);
    if (!d) return '';
    var now = new Date();
    var base = MONTHS[d.getMonth()] + ' ' + d.getDate();
    if (d.getFullYear() === now.getFullYear()) return base;
    return base + ', ' + d.getFullYear();
  }

  function dayDiff(a, b) {
    // whole days between two local dates
    var ad = new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime();
    var bd = new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime();
    return Math.round((ad - bd) / 86400000);
  }

  // ---------- domain helpers ----------

  function rawPen(ctx, id) {
    var pens = (ctx && ctx.state && ctx.state.data && ctx.state.data.pens) || [];
    for (var i = 0; i < pens.length; i++) {
      if (String(pens[i].id) === String(id)) return pens[i];
    }
    return null;
  }

  function rawId(pen) {
    if (!pen) return '';
    if (pen.id !== undefined && pen.id !== null) return pen.id;
    if (pen.penId !== undefined && pen.penId !== null) return pen.penId;
    return '';
  }

  function extras(ctx, pen) {
    var id = rawId(pen);
    var rp = rawPen(ctx, id) || pen || {};
    return read(rp.extraDetails || rp['Extra details'] || '');
  }

  function txnTypeIsAcquisition(t) {
    return t && (t.type === 'Buy' || t.type === 'Trade In' || t.type === 'Gift Received');
  }

  function acquisitionTxn(pen) {
    var txns = (pen && pen.txns) || [];
    var acqs = txns.filter(txnTypeIsAcquisition);
    if (!acqs.length) return null;
    acqs.sort(function (a, b) {
      var ad = a && a.date ? String(a.date) : '';
      var bd = b && b.date ? String(b.date) : '';
      if (ad < bd) return -1;
      if (ad > bd) return 1;
      return 0;
    });
    return acqs[0];
  }

  function market(pen) {
    var t = acquisitionTxn(pen);
    if (!t) return '';
    var raw = t.raw || {};
    var m = raw.market || t.market || '';
    if (m === 'Primary') return 'Direct';
    if (m === 'Secondary') return 'Secondary';
    return '';
  }

  function precisionOf(pen, txn) {
    var raw = (txn && txn.raw) || {};
    var p = raw.datePrecision || (txn && txn.datePrecision) || '';
    if (p) return String(p);
    var notes = (pen && pen.notes) || '';
    if (/Purchase month:/i.test(notes)) return 'month';
    if (/Purchase year:/i.test(notes)) return 'year';
    if (/Purchase:\s*long ago/i.test(notes)) return 'longago';
    return '';
  }

  function acquiredLabel(pen, ctx) {
    var acq = pen && pen.acquired;
    var txn = acquisitionTxn(pen);
    var prec = precisionOf(pen, txn);

    if (prec === 'longago') return 'Earlier';
    if (!acq) return '';

    var d = parseISO(acq);
    if (!d) return '';

    if (prec === 'year') {
      var nowY = new Date().getFullYear();
      if (d.getFullYear() === nowY) return String(nowY);
      if (d.getFullYear() === nowY - 1) return 'Last year';
      return 'Earlier';
    }

    var now = new Date();
    var todayD = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var diff = dayDiff(todayD, d); // positive = d in the past

    if (diff === 0) return 'Today';
    if (diff > 0 && diff <= 7) return 'This week';

    var sameYear = d.getFullYear() === now.getFullYear();
    if (sameYear) {
      if (prec === 'month') {
        if (d.getMonth() === now.getMonth()) return 'This month';
        if (diff > 0 && diff <= 45) return 'Last month';
        return MONTHS[d.getMonth()];
      }
      if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) return 'This month';
      if (diff > 0 && diff <= 45) return 'Last month';
      if (diff > 45) return MONTHS[d.getMonth()];
      return MONTHS[d.getMonth()];
    }

    if (d.getFullYear() === now.getFullYear() - 1) return 'Last year';
    return 'Earlier';
  }

  function acquiredExact(pen, ctx) {
    var txn = acquisitionTxn(pen);
    var prec = precisionOf(pen, txn);
    if (prec === 'longago') return 'Long ago';
    var acq = pen && pen.acquired;
    if (!acq) return '';
    var d = parseISO(acq);
    if (!d) return '';
    if (prec === 'year') return String(d.getFullYear());
    if (prec === 'month') return MONTHS[d.getMonth()] + ' ' + d.getFullYear();
    return MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
  }

  function price(pen) {
    var v = pen && pen.landedCost;
    if (v === null || v === undefined || v === '') return 0;
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }

  function statusOf(pen) {
    return (pen && pen.status) || 'Owned';
  }

  function isArchived(pen) {
    var s = statusOf(pen);
    return s === 'Sold' || s === 'Traded' || s === 'Gifted' || s === 'Returned';
  }

  function alloy(pen) {
    var m = pen && pen.material;
    if (!m) return '';
    return String(m).trim();
  }

  function refillSize(pen, ex) {
    ex = ex || {};
    if (ex.fits && ex.fits.length) return ex.fits[0];
    return '';
  }

  function sortNewestFirst(arr) {
    return arr.slice().sort(function (a, b) {
      var ad = a && a.date ? String(a.date) : '';
      var bd = b && b.date ? String(b.date) : '';
      if (ad === bd) return 0;
      if (!ad) return 1;
      if (!bd) return -1;
      return ad < bd ? 1 : -1;
    });
  }

  function carryLog(ctx, pen, ex) {
    ex = ex || extras(ctx, pen);
    var out = [];
    var c = ex.carry || [];
    for (var i = 0; i < c.length; i++) {
      if (!c[i]) continue;
      out.push({ date: c[i].date || '', text: c[i].text || '' });
    }

    var id = rawId(pen);
    var usage = (ctx && ctx.state && ctx.state.model && ctx.state.model.usage) || [];
    for (var j = 0; j < usage.length; j++) {
      var u = usage[j];
      if (!u) continue;
      if (String(u.penId) !== String(id)) continue;
      var text = u.note ? String(u.note) : (u.refill ? 'Used · ' + u.refill : 'Used');
      out.push({ date: u.date || '', text: text });
    }

    return sortNewestFirst(out);
  }

  function notesList(ctx, pen, ex) {
    ex = ex || extras(ctx, pen);
    var out = [];
    var n = ex.notes || [];
    for (var i = 0; i < n.length; i++) {
      if (!n[i]) continue;
      out.push({ date: n[i].date || '', text: n[i].text || '', legacy: false });
    }
    var sorted = sortNewestFirst(out);

    var id = rawId(pen);
    var rp = rawPen(ctx, id) || pen || {};
    var rawNotes = rp.notes || rp['Notes'] || '';
    if (typeof rawNotes === 'string' && rawNotes.trim() !== '') {
      sorted.push({ date: '', text: rawNotes.trim(), legacy: true });
    }
    return sorted;
  }

  function apiOf(ctx) {
    if (ctx && typeof ctx.api === 'function') return ctx.api();
    if (ctx && ctx.api && typeof ctx.api.updatePen === 'function') return ctx.api;
    return null;
  }

  function save(ctx, penId, patch) {
    var rp = rawPen(ctx, penId);
    if (!rp) return Promise.reject(new Error('Pen not found: ' + penId));
    var current = rp.extraDetails || rp['Extra details'] || '';
    var next = write(current, patch);
    rp.extraDetails = next;
    var api = apiOf(ctx);
    if (!api || typeof api.updatePen !== 'function') {
      return Promise.reject(new Error('updatePen unavailable'));
    }
    return Promise.resolve(api.updatePen(penId, { extraDetails: next }))
      .then(function () {
        if (ctx && typeof ctx.reload === 'function') return ctx.reload();
        return null;
      });
  }

  // ---------- sweet spot ----------

  function parseNumPrefix(str) {
    if (!str) return null;
    var m = /-?\d+(?:\.\d+)?/.exec(String(str));
    if (!m) return null;
    var n = parseFloat(m[0]);
    return isFinite(n) ? n : null;
  }

  function ownedPens(ctx) {
    var pens = (ctx && ctx.state && ctx.state.model && ctx.state.model.pens) || [];
    return pens.filter(function (p) { return statusOf(p) === 'Owned'; });
  }

  function allPens(ctx) {
    return (ctx && ctx.state && ctx.state.model && ctx.state.model.pens) || [];
  }

  function uniqueOrdered(arr) {
    var seen = {};
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var v = arr[i];
      if (!v) continue;
      if (seen[v]) continue;
      seen[v] = true;
      out.push(v);
    }
    return out;
  }

  function rangeStr(vals, unit) {
    if (!vals.length) return '';
    var min = Math.min.apply(null, vals);
    var max = Math.max.apply(null, vals);
    var a = (Math.round(min * 100) / 100);
    var b = (Math.round(max * 100) / 100);
    if (a === b) return a + ' ' + unit;
    return a + '–' + b + ' ' + unit;
  }

  function sweetSpot(ctx) {
    var owned = ownedPens(ctx);
    var keepers = [];
    var keeperExtras = [];
    var weights = [];
    var diameters = [];
    var formats = [];
    var alloys = [];

    for (var i = 0; i < owned.length; i++) {
      var p = owned[i];
      var ex = extras(ctx, p);
      if (ex.verdict === 'Keeper') {
        keepers.push(p);
        keeperExtras.push(ex);
        var w = parseNumPrefix(ex.weight);
        if (w !== null) weights.push(w);
        var d = parseNumPrefix(ex.diameter);
        if (d !== null) diameters.push(d);
        var fmt = ex.fits && ex.fits.length ? ex.fits[0] : (ex.refill || '');
        if (fmt) formats.push(String(fmt).trim());
        var a = alloy(p);
        if (a) alloys.push(a);
      }
    }

    if (keepers.length < 2) return null;

    // top format
    var fmtCounts = {};
    var topFormat = '';
    var topCount = 0;
    for (var f = 0; f < formats.length; f++) {
      var key = formats[f];
      if (!key) continue;
      fmtCounts[key] = (fmtCounts[key] || 0) + 1;
    }
    Object.keys(fmtCounts).forEach(function (k) {
      if (fmtCounts[k] > topCount) {
        topCount = fmtCounts[k];
        topFormat = k;
      } else if (fmtCounts[k] === topCount && (!topFormat || k < topFormat)) {
        topFormat = k;
      }
    });

    // alloys ranked by frequency, then name
    var alloyCounts = {};
    for (var al = 0; al < alloys.length; al++) {
      var ak = alloys[al];
      alloyCounts[ak] = (alloyCounts[ak] || 0) + 1;
    }
    var rankedAlloys = Object.keys(alloyCounts).sort(function (x, y) {
      if (alloyCounts[y] !== alloyCounts[x]) return alloyCounts[y] - alloyCounts[x];
      return x < y ? -1 : (x > y ? 1 : 0);
    });

    var weightRange = rangeStr(weights, 'g');
    var diameterRange = rangeStr(diameters, 'mm');

    // market breakdown among pens with a verdict
    var direct = { kept: 0, total: 0 };
    var secondary = { kept: 0, total: 0 };
    var all = allPens(ctx);
    for (var m = 0; m < all.length; m++) {
      var pp = all[m];
      var st = statusOf(pp);
      if (st !== 'Owned' && !isArchived(pp)) continue;
      var pex = extras(ctx, pp);
      if (!pex.verdict) continue;
      var mk = market(pp);
      var bucket = mk === 'Direct' ? direct : (mk === 'Secondary' ? secondary : null);
      if (!bucket) continue;
      bucket.total += 1;
      if (pex.verdict === 'Keeper') bucket.kept += 1;
    }

    // sentence from real data only
    var parts = [];
    if (rankedAlloys.length) {
      var topAlloys = rankedAlloys.slice(0, 2);
      if (topAlloys.length === 1) {
        parts.push('Your Keepers cluster in ' + topAlloys[0] + '.');
      } else {
        parts.push('Your Keepers cluster in ' + topAlloys[0] + ' and ' + topAlloys[1] + '.');
      }
    }
    if (weightRange) parts.push('Weight: ' + weightRange + '.');
    if (diameterRange) parts.push('Diameter: ' + diameterRange + '.');
    if (topFormat) parts.push('Most common format: ' + topFormat + '.');

    var sentence = parts.join(' ');

    return {
      keepers: keepers.length,
      weightRange: weightRange,
      diameterRange: diameterRange,
      topFormat: topFormat,
      alloys: uniqueOrdered(rankedAlloys),
      sentence: sentence,
      direct: direct,
      secondary: secondary
    };
  }

  // ---------- breakdown ----------

  function breakdown(ctx, by, mode) {
    var pens = allPens(ctx);
    var buckets = {};
    var order = [];

    function ensure(label) {
      if (!Object.prototype.hasOwnProperty.call(buckets, label)) {
        buckets[label] = { key: label, label: label, count: 0, spend: 0, penIds: [] };
        order.push(label);
      }
      return buckets[label];
    }

    for (var i = 0; i < pens.length; i++) {
      var p = pens[i];
      var label = '';
      if (by === 'alloy') {
        label = alloy(p) || 'Unknown';
      } else if (by === 'maker') {
        var mk = p && p.maker ? String(p.maker).trim() : '';
        label = mk || 'Unknown';
      } else if (by === 'refill') {
        var ex = extras(ctx, p);
        var rs = refillSize(p, ex) || ex.refill || '';
        label = rs ? String(rs).trim() : 'Unknown';
      } else {
        label = 'Unknown';
      }
      var b = ensure(label);
      b.count += 1;
      b.spend += price(p);
      b.penIds.push(rawId(p));
    }

    var arr = order.map(function (k) { return buckets[k]; });

    if (mode === 'count') {
      arr.sort(function (a, b) {
        if (b.count !== a.count) return b.count - a.count;
        if (b.spend !== a.spend) return b.spend - a.spend;
        return a.label < b.label ? -1 : (a.label > b.label ? 1 : 0);
      });
    } else {
      arr.sort(function (a, b) {
        if (b.spend !== a.spend) return b.spend - a.spend;
        if (b.count !== a.count) return b.count - a.count;
        return a.label < b.label ? -1 : (a.label > b.label ? 1 : 0);
      });
    }

    return arr;
  }

  // ---------- summary ----------

  function summary(ctx) {
    var owned = ownedPens(ctx);
    var carried = 0;
    for (var i = 0; i < owned.length; i++) {
      var ex = extras(ctx, owned[i]);
      if (ex.inRotation) carried += 1;
    }
    var totals = (ctx && ctx.state && ctx.state.model && ctx.state.model.totals) || {};
    var spent = totals.totalSpent;
    if (spent === undefined || spent === null) {
      spent = 0;
      var all = allPens(ctx);
      for (var j = 0; j < all.length; j++) spent += price(all[j]);
    }
    return {
      pens: owned.length,
      carried: carried,
      spent: Number(spent) || 0
    };
  }

  window.MPStitchData = {
    read: read,
    write: write,
    rawPen: rawPen,
    extras: extras,
    market: market,
    acquiredLabel: acquiredLabel,
    acquiredExact: acquiredExact,
    price: price,
    isArchived: isArchived,
    alloy: alloy,
    refillSize: refillSize,
    carryLog: carryLog,
    notesList: notesList,
    today: today,
    shortDate: shortDate,
    save: save,
    sweetSpot: sweetSpot,
    breakdown: breakdown,
    summary: summary
  };
})();
