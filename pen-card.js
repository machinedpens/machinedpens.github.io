/* Shared pen card: one row layout for pen lists (Stock Watch now; other pages can opt in later).
   PenCard.html({ state: 'in' | 'out', name, url, nameClass, nameAttrs, metaHtml, pillHtml, priceHtml, cls })
   state 'out' = sold out (rose tint); anything else = in stock (green tint).
   metaHtml, pillHtml and priceHtml are trusted HTML built by the caller; name and url are escaped here.
   An empty priceHtml shows a muted em dash. */
(function (root) {
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function html(o) {
    o = o || {};
    var state = o.state === 'out' ? 'out' : 'in';
    var name = '<a class="pen-card-name' + (o.nameClass ? ' ' + o.nameClass : '') + '" href="' + esc(o.url) + '" rel="noopener"' + (o.nameAttrs || '') + '>' + esc(o.name) + '</a>';
    var price = o.priceHtml
      ? '<span class="pen-card-price">' + o.priceHtml + '</span>'
      : '<span class="pen-card-price pen-card-noprice" aria-label="No price">\u2014</span>';
    return '<li class="pen-card pen-card--' + state + (o.cls ? ' ' + o.cls : '') + '">' +
      '<div class="pen-card-main">' + name +
      (o.metaHtml ? '<div class="pen-card-meta">' + o.metaHtml + '</div>' : '') +
      '</div>' +
      '<div class="pen-card-side">' + (o.pillHtml || '') + price + '</div>' +
      '</li>';
  }
  var api = { html: html };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PenCard = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
