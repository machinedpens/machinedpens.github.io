(function () {
  'use strict';

  var MONTHS = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  var MONTHS_SHORT = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
  ];

  var MAKER_FIELDS = {
    'Matthew Martin Makes': ['Serial number', 'Series', 'Edition'],
    'Grimsmo': ['Serial number'],
    'Confounded Machine': ['Serial number'],
    'Billetspin': ['Serial number']
  };

  var MAKER_ALIASES = {
    'mcm': 'Matthew Martin Makes',
    'mcm pens': 'Matthew Martin Makes',
    'matthew martin': 'Matthew Martin Makes',
    'matthew martin makes': 'Matthew Martin Makes',
    'matthew c martin': 'Matthew Martin Makes',
    'matthew c. martin': 'Matthew Martin Makes',
    'grimsmo': 'Grimsmo',
    'grimsmo knives': 'Grimsmo',
    'confounded machine': 'Confounded Machine',
    'billetspin': 'Billetspin'
  };

  function normKey(s) {
    return String(s == null ? '' : s)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function canonicalMaker(makerName) {
    var k = normKey(makerName);
    if (!k) return '';
    if (MAKER_ALIASES[k]) return MAKER_ALIASES[k];
    var keys = Object.keys(MAKER_FIELDS);
    for (var i = 0; i < keys.length; i++) {
      if (normKey(keys[i]) === k) return keys[i];
    }
    return '';
  }

  function fieldsForMaker(makerName) {
    var c = canonicalMaker(makerName);
    if (!c) return [];
    return MAKER_FIELDS[c].slice();
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function parseIso(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return null;
    return { y: parseInt(m[1], 10), m: parseInt(m[2], 10), d: parseInt(m[3], 10) };
  }

  function boughtValue(kind, todayIso) {
    var p = parseIso(todayIso);
    if (kind === 'longago') {
      return { date: '', precision: 'longago', label: 'Long ago (date unknown)' };
    }
    if (!p) return { date: '', precision: '', label: '' };
    if (kind === 'today') {
      return { date: todayIso, precision: '', label: 'Today' };
    }
    if (kind === 'month') {
      var dateM = pad2(p.y) + '-' + pad2(p.m) + '-01';
      var name = MONTHS[p.m - 1] || '';
      return {
        date: dateM,
        precision: 'month',
        label: 'This month (' + name + ' ' + p.y + ')'
      };
    }
    if (kind === 'year') {
      return {
        date: pad2(p.y) + '-01-01',
        precision: 'year',
        label: 'This year (' + p.y + ')'
      };
    }
    return { date: '', precision: '', label: '' };
  }

  function precisionLabel(precision, dateIso) {
    if (!precision) return dateIso || '';
    if (precision === 'month') {
      var p = parseIso(dateIso);
      if (!p) return dateIso || '';
      return (MONTHS_SHORT[p.m - 1] || '') + ' ' + p.y;
    }
    if (precision === 'year') {
      var py = parseIso(dateIso);
      var y = py ? py.y : String(dateIso || '').slice(0, 4);
      return y + ' (year only)';
    }
    if (precision === 'longago') return 'Long ago';
    return dateIso || '';
  }

  function boughtHtml(esc) {
    var e = esc || function (s) { return String(s == null ? '' : s); };
    var items = [
      ['today', 'Today'],
      ['month', 'This month'],
      ['year', 'This year'],
      ['longago', 'Long ago']
    ];
    var out = '<div class="next-bought" role="group" aria-label="' + e('When bought') + '">';
    for (var i = 0; i < items.length; i++) {
      out += '<button type="button" class="ux-chip" data-next-bought="' + e(items[i][0]) +
        '" aria-pressed="false">' + e(items[i][1]) + '</button>';
    }
    out += '</div>';
    return out;
  }

  function marketHtml(esc) {
    var e = esc || function (s) { return String(s == null ? '' : s); };
    return '<div class="mc-field next-market">' +
      '<span class="next-label" id="next-market-label">' + e('Bought') + '</span>' +
      '<div role="group" aria-labelledby="next-market-label" class="next-market-chips">' +
      '<button type="button" class="ux-chip" data-next-market="' + e('Primary') + '" aria-pressed="false">' + e('Primary') + '</button>' +
      '<button type="button" class="ux-chip" data-next-market="' + e('Secondary') + '" aria-pressed="false">' + e('Secondary') + '</button>' +
      '</div>' +
      '<span class="mc-qa-hint" id="next-market-hint"></span>' +
      '</div>';
  }

  function suggestMarket(opts) {
    opts = opts || {};
    var seller = normKey(opts.seller);
    var maker = normKey(opts.maker);
    var sellerIsMaker = !!opts.sellerIsMaker;
    var sellerIsRetailer = !!opts.sellerIsRetailer;

    if (!seller) {
      if (sellerIsMaker) {
        return { market: 'Primary', reason: 'Suggested: bought from the maker' };
      }
      return { market: '', reason: '' };
    }
    if (sellerIsMaker || (maker && seller === maker)) {
      return { market: 'Primary', reason: 'Suggested: bought from the maker' };
    }
    if (sellerIsRetailer) {
      return { market: 'Primary', reason: 'Suggested: bought from a retailer' };
    }
    return { market: 'Secondary', reason: 'Suggested: bought from another seller' };
  }

  function quantityHtml(esc) {
    var e = esc || function (s) { return String(s == null ? '' : s); };
    return '<div class="mc-field next-qty">' +
      '<label for="next-qty">' + e('Quantity') + '</label>' +
      '<input id="next-qty" type="number" inputmode="numeric" min="1" max="50" step="1" value="1">' +
      '<div role="group" aria-label="' + e('Price is') + '" class="next-qty-basis" id="next-qty-basis" hidden>' +
      '<button type="button" class="ux-chip" data-next-basis="each" aria-pressed="true">' + e('Price is per pen') + '</button>' +
      '<button type="button" class="ux-chip" data-next-basis="total" aria-pressed="false">' + e('Price is the total') + '</button>' +
      '</div>' +
      '<span class="mc-qa-hint" id="next-qty-hint"></span>' +
      '</div>';
  }

  function compactRowHtml(esc) {
    var e = esc || function (s) { return String(s == null ? '' : s); };
    return '<div class="next-compact" id="next-compact">' +
      '<div class="next-compact-group">' +
      '<span class="next-compact-label" id="next-market-label">' + e('Bought') + '</span>' +
      '<span role="group" aria-labelledby="next-market-label" class="ux-seg next-compact-seg">' +
      '<button type="button" data-next-market="' + e('Primary') + '" aria-pressed="false">' + e('Primary') + '</button>' +
      '<button type="button" data-next-market="' + e('Secondary') + '" aria-pressed="false">' + e('Secondary') + '</button>' +
      '</span>' +
      '</div>' +
      '<div class="next-compact-group next-compact-qty">' +
      '<label class="next-compact-label" for="next-qty">' + e('Qty') + '</label>' +
      '<span class="next-stepper">' +
      '<button type="button" class="next-step" data-next-step="-1" aria-label="' + e('Fewer pens') + '">&minus;</button>' +
      '<input id="next-qty" type="number" inputmode="numeric" min="1" max="50" step="1" value="1">' +
      '<button type="button" class="next-step" data-next-step="1" aria-label="' + e('More pens') + '">+</button>' +
      '</span>' +
      '</div>' +
      '<span class="mc-qa-hint next-compact-hint" id="next-market-hint"></span>' +
      '</div>';
  }

  function splitAmount(total, n) {
    var count = Math.max(1, parseInt(n, 10) || 1);
    var cents = Math.round((Number(total) || 0) * 100);
    var base = Math.trunc(cents / count);
    var rem = cents - base * count;
    var sign = rem < 0 || cents < 0 ? -1 : 1;
    rem = Math.abs(rem);
    var out = [];
    for (var i = 0; i < count; i++) {
      var c = base + (i >= count - rem ? sign : 0);
      out.push(c / 100);
    }
    return out;
  }

  function makerFieldsHtml(makerName, values, esc) {
    var e = esc || function (s) { return String(s == null ? '' : s); };
    var vals = values || {};
    var canonical = canonicalMaker(makerName);
    var configured = canonical ? MAKER_FIELDS[canonical].slice() : [];
    var heading = configured.length ? ('Details for ' + canonical) : 'Extra details';

    var labels = configured.slice();
    var valueKeys = Object.keys(vals);
    var configuredNorms = {};
    for (var i = 0; i < configured.length; i++) configuredNorms[normKey(configured[i])] = true;
    for (var j = 0; j < valueKeys.length; j++) {
      if (!configuredNorms[normKey(valueKeys[j])]) {
        labels.push(valueKeys[j]);
        configuredNorms[normKey(valueKeys[j])] = true;
      }
    }

    var out = '<div class="next-maker-fields" id="next-maker-fields">';
    out += '<div class="next-label">' + e(heading) + '</div>';
    for (var k = 0; k < labels.length; k++) {
      var label = labels[k];
      var id = 'next-mf-' + (k + 1);
      var val = vals[label] != null ? vals[label] : '';
      out += '<div class="mc-field">' +
        '<label for="' + e(id) + '">' + e(label) + '</label>' +
        '<input id="' + e(id) + '" type="text" data-next-mf="' + e(label) + '" value="' + e(val) + '">' +
        '</div>';
    }
    out += '<div class="next-custom-add">' +
      '<input id="next-custom-label" type="text" placeholder="' + e('Custom field name') + '" aria-label="' + e('Custom field name') + '">' +
      '<button type="button" class="ux-chip" id="next-custom-add">' + e('Add field') + '</button>' +
      '</div>';
    out += '</div>';
    return out;
  }

  function readMakerFields(root) {
    var res = {};
    if (!root || !root.querySelectorAll) return res;
    var inputs = root.querySelectorAll('[data-next-mf]');
    for (var i = 0; i < inputs.length; i++) {
      var inp = inputs[i];
      var label = inp.getAttribute('data-next-mf');
      var v = inp.value == null ? '' : String(inp.value).trim();
      if (label && v) res[label] = v;
    }
    return res;
  }

  function serializeDetails(obj) {
    if (!obj) return '';
    var keys = Object.keys(obj);
    var parts = [];
    for (var i = 0; i < keys.length; i++) {
      var label = String(keys[i] == null ? '' : keys[i]).trim();
      var value = obj[keys[i]];
      if (label === '' || value == null) continue;
      var v = String(value).replace(/\r\n|\r|\n/g, '%0A').replace(/;/g, '%3B').trim();
      if (v === '') continue;
      parts.push(label + ': ' + v);
    }
    return parts.join('; ');
  }

  function parseDetails(str) {
    var res = {};
    if (!str) return res;
    var parts = String(str).split(';');
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i].trim();
      if (!part) continue;
      var idx = part.indexOf(':');
      if (idx < 0) continue;
      var label = part.slice(0, idx).trim();
      var value = part.slice(idx + 1).trim().replace(/%3B/gi, ';').replace(/%0A/gi, '\n');
      if (label) res[label] = value;
    }
    return res;
  }

  function detailsListHtml(obj, esc) {
    var e = esc || function (s) { return String(s == null ? '' : s); };
    if (!obj) return '';
    var keys = Object.keys(obj);
    var rows = '';
    for (var i = 0; i < keys.length; i++) {
      var label = keys[i];
      var value = obj[label];
      if (value == null || String(value).trim() === '') continue;
      rows += '<dt>' + e(label) + '</dt><dd>' + e(value) + '</dd>';
    }
    if (!rows) return '';
    return '<dl class="next-details-list">' + rows + '</dl>';
  }

  var CSS = [
    '.next-bought, .next-market-chips, .next-qty-basis, .next-custom-add {',
    '  display: flex;',
    '  flex-wrap: wrap;',
    '  gap: 8px;',
    '  align-items: center;',
    '}',
    '.next-bought .ux-chip, .next-market-chips .ux-chip, .next-qty-basis .ux-chip, .next-custom-add .ux-chip {',
    '  min-height: 44px;',
    '  border: 1px solid var(--line);',
    '  background: var(--chip);',
    '  color: var(--ink);',
    '}',
    '.next-bought .ux-chip[aria-pressed="true"],',
    '.next-market-chips .ux-chip[aria-pressed="true"],',
    '.next-qty-basis .ux-chip[aria-pressed="true"],',
    '.next-custom-add .ux-chip[aria-pressed="true"] {',
    '  border-color: var(--accent);',
    '  background: var(--active);',
    '}',
    '.next-label { display: block; margin-bottom: 4px; }',
    '.next-maker-fields .mc-field { margin-bottom: 8px; }',
    '.next-custom-add input { flex: 1 1 10rem; min-height: 44px; padding: 8px 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--paper); color: var(--ink); font: inherit; }',
    '.next-qty-basis[hidden] { display: none; }',
    '.next-details-list { display: grid; grid-template-columns: max-content 1fr; gap: 4px 12px; margin: 0; }',
    '.next-details-list dt { font-weight: 600; }',
    '.next-details-list dd { margin: 0; }',
    '.next-compact { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 8px; margin: 10px 0 4px; }',
    '.next-compact-group { display: flex; align-items: center; gap: 6px; }',
    '.next-compact-qty { margin-left: auto; }',
    '.next-compact-label { font-size: 13px; color: var(--ink-2); font-weight: 600; }',
    '.next-compact-seg button { min-height: 40px; padding: 4px 10px; font-size: 13px; }',
    '.next-stepper { display: inline-flex; align-items: center; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; background: var(--paper); }',
    '.next-step { min-width: 36px; min-height: 40px; border: 0; background: var(--chip); color: var(--ink); font-size: 18px; cursor: pointer; }',
    '.next-stepper input { width: 36px; min-height: 40px; border: 0; text-align: center; background: transparent; color: var(--ink); font: inherit; -moz-appearance: textfield; padding: 0; }',
    '.next-stepper input::-webkit-outer-spin-button, .next-stepper input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }',
    '.next-compact-hint { flex: 1 0 100%; }',
    '.next-compact-hint:empty { display: none; }',
    '#next-qty-extra:empty { display: none; }',
    '#next-qty-extra { margin: 4px 0 8px; }'
  ].join('\n');

  function injectStyles() {
    if (typeof document === 'undefined') return;
    if (document.getElementById('next-form-style')) return;
    var style = document.createElement('style');
    style.id = 'next-form-style';
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  window.MPNextForm = {
    MAKER_FIELDS: MAKER_FIELDS,
    boughtHtml: boughtHtml,
    boughtValue: boughtValue,
    precisionLabel: precisionLabel,
    marketHtml: marketHtml,
    suggestMarket: suggestMarket,
    quantityHtml: quantityHtml,
    compactRowHtml: compactRowHtml,
    splitAmount: splitAmount,
    fieldsForMaker: fieldsForMaker,
    makerFieldsHtml: makerFieldsHtml,
    readMakerFields: readMakerFields,
    serializeDetails: serializeDetails,
    parseDetails: parseDetails,
    detailsListHtml: detailsListHtml,
    injectStyles: injectStyles
  };
})();
