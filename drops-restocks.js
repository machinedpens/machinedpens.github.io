// Drops list for the /drops-restocks/ page. Reads data/drops.json and makers.json at
// runtime and fills the Live now / Upcoming / Past lists, using the same row markup
// and the same rules as the homepage Drops panel in map.js.
(function () {
  'use strict';

  var onWrap = document.getElementById('drops-ongoing');
  var upWrap = document.getElementById('drops-upcoming-group');
  var pastWrap = document.getElementById('drops-past');
  var onList = document.getElementById('drops-ongoing-list');
  var upList = document.getElementById('drops-upcoming-list');
  var pastList = document.getElementById('drops-past-list');
  var noneEl = document.getElementById('drops-none');
  if (!upList) return;

  var makers = [];

  function escapeHtml(text) {
    var div = document.createElement('div');
    div.textContent = text == null ? '' : String(text);
    return div.innerHTML;
  }

  function isDropUpcoming(d) {
    if (!d || d.lifecycle !== 'upcoming') return false;
    if (d.ends_at && Date.parse(d.ends_at) < Date.now()) return false;
    if (!d.starts_at || Date.parse(d.starts_at) <= Date.now()) return false;
    return true;
  }
  function isDropOpen(d) {
    if (!d || !d.starts_at) return false;
    var t = Date.parse(d.starts_at);
    if (isNaN(t) || t > Date.now()) return false;
    return d.ends_at == null || Date.parse(d.ends_at) > Date.now();
  }
  function dateRefMs(ref) {
    if (!ref) return NaN;
    var t = Date.parse(ref);
    if (!isNaN(t)) return t;
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ref));
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], 23, 59, 59).getTime();
    return NaN;
  }
  function isDropPast(d) {
    if (!d) return false;
    if (d.lifecycle === 'past') {
      var ref = dateRefMs(d.ends_at || d.last_checked);
      if (isNaN(ref)) return true;
      return Date.now() - ref <= 14 * 86400000;
    }
    if (d.lifecycle === 'upcoming' && d.ends_at && Date.parse(d.ends_at) < Date.now()) return true;
    return false;
  }
  function dropCompare(a, b) {
    if (a.starts_at && b.starts_at) return a.starts_at.localeCompare(b.starts_at);
    if (a.starts_at) return -1;
    if (b.starts_at) return 1;
    return (a.product_name || '').localeCompare(b.product_name || '');
  }
  function dropStatusLabel(d) {
    return d.status === 'confirmed' ? 'Confirmed' : d.status === 'tentative' ? 'Tentative' : 'Unconfirmed';
  }
  var ZONE_ABBR = {
    'America/New_York': 'ET', 'America/Detroit': 'ET', 'America/Toronto': 'ET', 'America/Montreal': 'ET', 'America/Indiana/Indianapolis': 'ET',
    'America/Chicago': 'CT', 'America/Winnipeg': 'CT', 'America/Mexico_City': 'CT',
    'America/Denver': 'MT', 'America/Edmonton': 'MT', 'America/Boise': 'MT', 'America/Phoenix': 'MT',
    'America/Los_Angeles': 'PT', 'America/Vancouver': 'PT',
    'America/Anchorage': 'AKT', 'Pacific/Honolulu': 'HT', 'America/Halifax': 'AT'
  };
  function zoneAbbr(tz, date) {
    if (tz && ZONE_ABBR[tz]) return ZONE_ABBR[tz];
    try {
      var parts = new Intl.DateTimeFormat('en-US', { timeZone: tz || undefined, timeZoneName: 'short' }).formatToParts(date);
      var z = parts.filter(function (x) { return x.type === 'timeZoneName'; })[0];
      return z ? z.value : '';
    } catch (e) { return ''; }
  }
  function fmtDropTime(iso, tz, short) {
    var t = Date.parse(iso);
    if (!iso || isNaN(t)) return '';
    var date = new Date(t);
    try {
      var opts = short
        ? { month: 'short', day: 'numeric' }
        : { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
      if (tz) opts.timeZone = tz;
      var out = new Intl.DateTimeFormat('en-US', opts).format(date);
      return short ? out : out + ' ' + zoneAbbr(tz, date);
    } catch (e) { return ''; }
  }
  function dropSpanText(ms, prefix) {
    var hour = 3600000, day = 24 * hour;
    if (!(ms > 0)) return prefix ? '' : 'Closed';
    var body;
    if (ms < hour) body = Math.max(1, Math.ceil(ms / 60000)) + ' min';
    else if (ms < day) {
      var hrs = Math.floor(ms / hour);
      body = hrs + (hrs === 1 ? ' hr' : ' hrs');
    } else if (ms <= 2 * day) body = '1 day';
    else body = Math.floor(ms / day) + ' days';
    return prefix ? prefix + body : body + ' left';
  }
  function dropTimerText(endsAt) {
    if (!endsAt || isNaN(Date.parse(endsAt))) return 'Closed';
    return dropSpanText(Date.parse(endsAt) - Date.now(), '');
  }
  function dropOpensInText(startsAt) {
    if (!startsAt || isNaN(Date.parse(startsAt))) return '';
    return dropSpanText(Date.parse(startsAt) - Date.now(), 'Opens in ');
  }
  function dropTimerHtml(d) {
    if (!isDropOpen(d) || !d.ends_at) return '';
    return '<span class="drop-timer" data-ends="' + escapeHtml(d.ends_at) + '">' + escapeHtml(dropTimerText(d.ends_at)) + '</span>';
  }
  function dropStockNote(d) {
    if (d.drop_type === 'preorder') return 'Pre-order open';
    if (d.status !== 'confirmed') return 'New release';
    return 'On sale now';
  }
  function dropWhenText(d) {
    if (isDropOpen(d)) return d.ends_at ? dropTimerText(d.ends_at) : dropStockNote(d);
    if (d.starts_at && Date.parse(d.starts_at) > Date.now()) return dropOpensInText(d.starts_at);
    if (d.lifecycle === 'past' || (d.ends_at && Date.parse(d.ends_at) < Date.now())) {
      return d.ends_at ? 'Closed ' + fmtDropTime(d.ends_at, d.timezone, true) : 'Closed';
    }
    return d.date_text || '';
  }
  function row(d) {
    var maker = makers.filter(function (m) { return m.slug === d.maker_slug; })[0];
    var who = maker ? maker.name : d.maker_slug;
    var open = isDropOpen(d);
    var past = !open && (d.lifecycle === 'past' || (d.ends_at && Date.parse(d.ends_at) < Date.now()));
    var when = open && d.ends_at ? dropTimerHtml(d) : (dropWhenText(d) ? '<span class="drop-opens"' + (d.starts_at && Date.parse(d.starts_at) > Date.now() ? ' data-starts="' + escapeHtml(d.starts_at) + '"' : '') + '>' + escapeHtml(dropWhenText(d)) + '</span>' : '');
    var unsure = d.status !== 'confirmed' ? '<span class="drop-unsure">' + escapeHtml(dropStatusLabel(d).toLowerCase()) + '</span>' : '';
    var meta = [when, unsure].filter(Boolean).join('<span class="drop-sep" aria-hidden="true"> · </span>');
    return '<li class="drop-row' + (open ? ' is-ongoing' : (past ? '' : ' is-upcoming')) + '">' +
      '<span class="drop-mark" aria-hidden="true"></span>' +
      '<span class="drop-what"><a class="drop-maker" href="/makers/' + encodeURIComponent(d.maker_slug) + '/">' + escapeHtml(who) + '</a>' +
      (d.product_name ? '<span class="drop-sep" aria-hidden="true"> · </span><span class="drop-product">' + escapeHtml(d.product_name) + '</span>' : '') +
      '</span>' +
      (meta ? '<span class="drop-meta">' + meta + '</span>' : '') +
      '</li>';
  }

  function render(drops) {
    var upcoming = drops.filter(isDropUpcoming).slice().sort(dropCompare);
    // Only show upcoming drops (no "Open now" or "Past drops" groups)
    upList.innerHTML = upcoming.map(row).join('');
    if (onWrap) onWrap.hidden = true;
    if (upWrap) upWrap.hidden = !upcoming.length;
    if (pastWrap) pastWrap.hidden = true;
    if (noneEl) noneEl.hidden = upcoming.length > 0;

    // Stock Watch page: show/hide Drops section and compact "none" line
    var dropsSection = document.getElementById('drops');
    var dropsNoneCompact = document.getElementById('sw-drops-none');
    if (dropsSection) dropsSection.hidden = upcoming.length === 0;
    if (dropsNoneCompact) {
      // Compact line only when drops exist ("Drops: none scheduled" is no longer shown).
      dropsNoneCompact.hidden = upcoming.length === 0;
      var a = dropsNoneCompact.querySelector('a') || dropsNoneCompact;
      a.textContent = 'Drops: ' + upcoming.length + ' scheduled';
    }
  }

  function getJson(url) {
    return fetch(url).then(function (r) { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); });
  }

  Promise.all([
    getJson('/data/drops.json?v=20261209d').catch(function () { return { drops: [] }; }),
    getJson('/makers.json?v=20261209d').catch(function () { return { makers: [] }; }),
    getJson('/data/retailer-brand-aliases.json?v=20261216t').catch(function () { return null; })
  ]).then(function (res) {
    makers = (res[1] && res[1].makers) || [];
    var drops = (res[0] && res[0].drops) || [];
    // Map-only: fail closed. Without a ready filter, show no drops rather than unfiltered ones.
    var filter = window.MakerFilter ? MakerFilter.create(res[1], res[2]) : null;
    drops = filter && filter.ready ? filter.filterDrops(drops) : [];
    render(drops);
  });
})();
