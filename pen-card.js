/* Shared pen card: one row layout for pen lists (Stock Watch now; other pages can opt in later).
   PenCard.html({ state: 'in' | 'out', name, url, nameClass, nameAttrs, metaHtml, pillHtml, priceHtml, cls })
   state 'out' = sold out (rose tint); anything else = in stock (green tint).
   metaHtml, pillHtml and priceHtml are trusted HTML built by the caller; name and url are escaped here.
   An empty priceHtml shows a muted em dash.
   On sold-out (out) cards the sold-out pills are removed; a known sell-out duration moves to the meta line as plain muted text. */
(function (root) {
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  // Some shop feeds put the literal word "undefined" in front of a title; don't show it.
  function cleanName(s) {
    var t = String(s == null ? '' : s);
    var out = t.replace(/^undefined\s+-\s+/i, '');
    return out || t;
  }
  function html(o) {
    o = o || {};
    if (o.name != null) o.name = cleanName(o.name);
    if (o.nameAttrs) o.nameAttrs = String(o.nameAttrs).replace(/(title|data-product)="undefined\s+-\s+/gi, '$1="');
    var state = o.state === 'out' ? 'out' : 'in';
    var name = '<a class="pen-card-name' + (o.nameClass ? ' ' + o.nameClass : '') + '" href="' + esc(o.url) + '" rel="noopener"' + (o.nameAttrs || '') + '>' + esc(o.name) + '</a>';
    var metaHtml = o.metaHtml || '';
    var pillHtml = o.pillHtml || '';
    var makerHtml = o.makerHtml || '';
    if (state === 'out') {
      // Rose background already says sold out: drop all status pills; keep any sell-out duration as plain muted meta text.
      pillHtml = pillHtml.replace(/<span class="[^"]*sw-tag-sold[^"]*">([\s\S]*?)<\/span>/g, function (m, text) {
        var t = text.replace(/^\s*✕\s*/, '').replace(/^\s+|\s+$/g, '');
        if (/^Sold out in /.test(t) && metaHtml.indexOf(t) === -1) {
          var timeAt = metaHtml.lastIndexOf('<time');
          var dur = '<span class="pen-card-dur">' + t + '</span>';
          if (timeAt > 0) metaHtml = metaHtml.slice(0, timeAt) + dur + ' · ' + metaHtml.slice(timeAt);
          else metaHtml = metaHtml ? metaHtml + ' · ' + dur : dur;
        }
        return '';
      }).replace(/^\s+|\s+$/g, '');
      pillHtml = ''; // rose cards carry no status pill at all
    }
    var price = o.priceHtml
      ? '<span class="pen-card-price">' + o.priceHtml + '</span>'
      : '<span class="pen-card-price pen-card-noprice" aria-label="No price">\u2014</span>';
    if (makerHtml) {
      // Headline layout: maker on top with pill/price, then name + meta below
      return '<li class="pen-card pen-card--' + state + (o.cls ? ' ' + o.cls : '') + ' pen-card--headline">' +
        '<div class="pen-card-main">' +
        '<div class="pen-card-head">' + makerHtml + '<span class="pen-card-head-side">' + pillHtml + price + '</span></div>' +
        name +
        (metaHtml ? '<div class="pen-card-meta">' + metaHtml + '</div>' : '') +
        '</div>' +
        '</li>';
    }
    return '<li class="pen-card pen-card--' + state + (o.cls ? ' ' + o.cls : '') + '">' +
      '<div class="pen-card-main">' + name +
      (metaHtml ? '<div class="pen-card-meta">' + metaHtml + '</div>' : '') +
      '</div>' +
      '<div class="pen-card-side">' + pillHtml + price + '</div>' +
      '</li>';
  }
  var api = { html: html };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PenCard = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
