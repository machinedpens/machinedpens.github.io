/* MPOneLineRow: shared one-line list rows.
   Markup: <li class="oneline-row"> [maker] <a class="ol-name">name</a> <span class="ol-right">badge price time</span> </li>
   The name truncates with an ellipsis; .ol-right (and the maker label) never shrink.
   Styles live in restocks.css under "Shared one-line rows". */
(function () {
  'use strict';
  // Established short forms for maker / shop names. Anything else multi-word becomes its initials.
  var SHORT = {
    'arizona custom knives': 'ACK', 'african sporting creations': 'ASC', 'triple aught design': 'TAD',
    'the right choice painting company': 'TRC', 'dlt trading': 'DLT', 'urban edc': 'UEDC', 'edc lifestyle': 'EDCL',
    'northwest knives': 'NWK', 'southern blades': 'SB', 'blade & beam': 'B&B', 'blade and beam': 'B&B',
    'sunderland machine works': 'SMW', 'oz machine company': 'OZ', 'big idea design': 'BID', 'matthew martin makes': 'MMM',
    'arno bernard pens': 'ABP', 'blackside customs': 'BSC', 'confounded machine': 'CM', 'nottingham tactical': 'NT'
  };
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function abbrev(name) {
    var full = String(name || '').trim();
    var key = full.toLowerCase().replace(/\s+-\s+.*$/, '').replace(/\s+(pens|collection)$/, '').trim();
    if (SHORT[full.toLowerCase()]) return SHORT[full.toLowerCase()];
    if (SHORT[key]) return SHORT[key];
    var words = full.split(/[\s\-]+/).filter(function (w) {
      var lw = w.toLowerCase();
      return w && lw !== 'and' && lw !== '&' && lw !== 'the' && lw !== 'of';
    });
    if (words.length <= 1) return full;
    return words.map(function (w) { return w.charAt(0).toUpperCase(); }).join('');
  }
  function attrsHtml(attrs) {
    var out = '';
    if (!attrs) return out;
    Object.keys(attrs).forEach(function (k) { if (attrs[k] != null) out += ' ' + k + '="' + esc(attrs[k]) + '"'; });
    return out;
  }
  // row({ name, url, title, maker: {name, short, url, cls, extraHtml} | "Name", badge (html), price (text) ,
  //       priceMissing, time (text or html), timeHtml, rightHtml, leadHtml, afterHtml, cls, nameCls, rightCls, attrs, nameAttrs, tag })
  // badge, rightHtml, timeHtml, leadHtml, afterHtml and maker.extraHtml are inserted as HTML (caller escapes them).
  function row(o) {
    o = o || {};
    var maker = o.maker;
    if (typeof maker === 'string') maker = { name: maker };
    var makerHtml = '';
    if (maker && maker.name) {
      var full = maker.name;
      makerHtml = '<' + (maker.url ? 'a' : 'span') + ' class="ol-maker' + (maker.cls ? ' ' + esc(maker.cls) : '') + '"' +
        (maker.url ? ' href="' + esc(maker.url) + '"' : '') + ' title="' + esc(full) + '" data-full="' + esc(full) + '">' +
        esc(maker.short || full) + '</' + (maker.url ? 'a' : 'span') + '>' + (maker.extraHtml || '');
    }
    var title = o.title || o.name || '';
    var nameHtml = '<a class="ol-name' + (o.nameCls ? ' ' + esc(o.nameCls) : '') + '"' + (o.url ? ' href="' + esc(o.url) + '" rel="noopener"' : '') +
      ' title="' + esc(title) + '"' + attrsHtml(o.nameAttrs) + '>' + (o.nameHtml != null ? o.nameHtml : esc(o.name || '')) + '</a>';
    var right;
    if (o.rightHtml != null) {
      right = o.rightHtml;
    } else {
      var bits = [];
      if (o.badge) bits.push(o.badge);
      if (o.price != null && o.price !== '') bits.push('<span class="sw-price">' + esc(o.price) + '</span>');
      else if (o.priceMissing) bits.push('<span class="sw-price ol-noprice">\u2014</span>');
      if (o.timeHtml) bits.push(o.timeHtml);
      else if (o.time) bits.push('<span class="ol-time">' + esc(o.time) + '</span>');
      right = bits.join(' \u00b7 ');
    }
    var tag = o.tag || 'li';
    var rightTag = o.rightTag || 'span';
    return '<' + tag + ' class="oneline-row' + (o.cls ? ' ' + esc(o.cls) : '') + '"' + attrsHtml(o.attrs) + '>' +
      (o.leadHtml || '') + makerHtml + nameHtml +
      '<' + rightTag + ' class="ol-right' + (o.rightCls ? ' ' + esc(o.rightCls) : '') + '">' + right + '</' + rightTag + '>' +
      (o.afterHtml || '') + '</' + tag + '>';
  }
  // Swap a [data-full] element's own text (keeping child elements such as a Retailer badge).
  function setName(el, short) {
    var full = el.getAttribute('data-full');
    var txt = short ? abbrev(full) : full;
    if (el.classList.contains('sw-at')) txt = '@ ' + txt;
    var node = null;
    for (var i = 0; i < el.childNodes.length; i++) {
      if (el.childNodes[i].nodeType === 3 && el.childNodes[i].textContent.trim()) { node = el.childNodes[i]; break; }
    }
    if (node) node.textContent = (el.classList.contains('restock-line-name') && node.textContent.slice(-1) === ' ' ? txt + ' ' : txt);
    else el.textContent = txt;
  }
  function nameTruncated(rowEl) {
    var n = rowEl.querySelector('.ol-name');
    if (!n) return false;
    if (n.scrollWidth > n.clientWidth + 1) return true;
    var kids = n.querySelectorAll('*');
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (k.scrollWidth > k.clientWidth + 1 && getComputedStyle(k).textOverflow === 'ellipsis') return true;
    }
    return false;
  }
  // Abbreviate maker/shop names only in rows whose product name is truncated (tight rows).
  function fit(root) {
    root = root || document;
    var rows = root.querySelectorAll('.oneline-row');
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (r.offsetParent === null) continue;
      var els = r.querySelectorAll('[data-full]');
      if (!els.length) continue;
      for (var j = 0; j < els.length; j++) setName(els[j], false);
      if (nameTruncated(r)) for (var k = 0; k < els.length; k++) setName(els[k], true);
    }
  }
  var api = { abbrev: abbrev, row: row, fit: fit, setName: setName, shortNames: SHORT };
  if (typeof window !== 'undefined') window.MPOneLineRow = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})();
