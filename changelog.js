/* Changelog page (/changelog/). The pure helpers at the top are exported for Node
   (tools/changelog.test.mjs); everything after the export block runs only in a
   browser: it fetches /data/changelog.json, /makers.json and /data/restocks.json,
   fills the four stat tiles (with a count-up), the streak line, the "new since your
   last visit" line and the timeline. ES5 only. */
(function () {
  'use strict';

  var DAY_MS = 86400000;
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];

  /* ---------- pure helpers (no DOM) ---------- */

  // "YYYY-MM-DD" -> Date at UTC midnight, or null when it does not parse.
  function parseISO(dateStr) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''));
    return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
  }

  // "2026-12-14" -> "December 14, 2026" (the raw string back when it does not parse).
  function formatDate(dateStr) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''));
    if (!m) return String(dateStr || '');
    return MONTHS[+m[2] - 1] + ' ' + (+m[3]) + ', ' + (+m[1]);
  }

  // A Date -> "YYYY-MM-DD" in the reader's own calendar ("" when invalid).
  function toLocalDateStr(date) {
    var d = date instanceof Date ? date : new Date(date);
    if (!d || isNaN(d.getTime())) return '';
    var y = d.getFullYear();
    var mo = d.getMonth() + 1;
    var day = d.getDate();
    return y + '-' + (mo < 10 ? '0' + mo : String(mo)) + '-' + (day < 10 ? '0' + day : String(day));
  }

  // Days newest first, by date. Returns a copy; unparseable dates sort last.
  function sortDaysDesc(days) {
    var arr = Array.isArray(days) ? days.slice() : [];
    arr.sort(function (a, b) {
      var ta = a && a.date ? parseISO(a.date) : null;
      var tb = b && b.date ? parseISO(b.date) : null;
      return (tb ? tb.getTime() : 0) - (ta ? ta.getTime() : 0);
    });
    return arr;
  }

  // Total entries across all days.
  function countEntries(changelog) {
    if (!changelog || !changelog.days) return 0;
    var n = 0;
    for (var i = 0; i < changelog.days.length; i++) {
      var day = changelog.days[i];
      if (day && day.entries) n += day.entries.length;
    }
    return n;
  }

  function countMakers(makersJson) {
    return (makersJson && makersJson.makers) ? makersJson.makers.length : 0;
  }

  // Shops on Stock Watch = watch entries flagged as retailers.
  function countShops(restocksJson) {
    if (!restocksJson || !restocksJson.watch) return 0;
    var n = 0;
    for (var i = 0; i < restocksJson.watch.length; i++) {
      if (restocksJson.watch[i] && restocksJson.watch[i].retailer === true) n++;
    }
    return n;
  }

  // Whole calendar days from launch ("YYYY-MM-DD") to today (a Date). Both sides are
  // compared as calendar parts through Date.UTC (today's parts are local), so DST
  // cannot shift the count. Clamped at 0.
  function daysSinceLaunch(launch, today) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(launch || ''));
    if (!m) return 0;
    var d = today instanceof Date ? today : new Date(today);
    if (!d || isNaN(d.getTime())) return 0;
    var launchMs = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    var todayMs = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    var days = Math.floor((todayMs - launchMs) / DAY_MS);
    return days > 0 ? days : 0;
  }

  // Consecutive calendar days ending at the latest changelog date. Dates are sorted
  // and de-duplicated, so input order does not matter: Dec 14..9 then Dec 3 -> 6.
  function shippingStreak(changelog) {
    if (!changelog || !changelog.days) return 0;
    var times = [];
    for (var i = 0; i < changelog.days.length; i++) {
      var day = changelog.days[i];
      if (!day || !day.date) continue;
      var t = parseISO(day.date);
      if (t) times.push(t.getTime());
    }
    if (!times.length) return 0;
    times.sort(function (a, b) { return b - a; });
    var unique = [];
    for (var j = 0; j < times.length; j++) {
      if (!unique.length || unique[unique.length - 1] !== times[j]) unique.push(times[j]);
    }
    var streak = 1;
    for (var k = 1; k < unique.length; k++) {
      if (unique[k - 1] - unique[k] === DAY_MS) streak++;
      else break;
    }
    return streak;
  }

  /* ---------- Node export: everything below is browser-only ---------- */

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      countEntries: countEntries,
      countMakers: countMakers,
      countShops: countShops,
      daysSinceLaunch: daysSinceLaunch,
      shippingStreak: shippingStreak,
      formatDate: formatDate,
      parseISO: parseISO,
      toLocalDateStr: toLocalDateStr,
      sortDaysDesc: sortDaysDesc
    };
    return;
  }

  /* ---------- browser code ---------- */

  var LAST_VISIT_KEY = 'mp-changelog-last-visit';
  var CHANGELOG_URL = '/data/changelog.json';
  var MAKERS_URL = '/makers.json';
  var RESTOCKS_URL = '/data/restocks.json';
  // One markdown-style link per title or text; only https:// URLs become <a>.
  var LINK_RE = /\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/;

  function fetchJson(url) {
    return fetch(url + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      });
  }

  function prefersReducedMotion() {
    try {
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) {
      return false;
    }
  }

  // Counts a tile up from 0 over ~900ms. The final value lands at once under
  // prefers-reduced-motion or without requestAnimationFrame. A failed fetch never
  // calls this, so that tile keeps its "–" placeholder.
  function setStat(el, value) {
    if (!el) return;
    var v = Number(value);
    if (!isFinite(v)) return;
    if (prefersReducedMotion() || typeof window.requestAnimationFrame !== 'function') {
      el.textContent = String(v);
      return;
    }
    el.textContent = '0';
    var duration = 900;
    var start = null;
    function step(ts) {
      if (start === null) start = ts;
      var p = Math.min(1, (ts - start) / duration);
      var eased = 1 - Math.pow(1 - p, 3);
      el.textContent = String(Math.round(v * eased));
      if (p < 1) window.requestAnimationFrame(step);
      else el.textContent = String(v);
    }
    window.requestAnimationFrame(step);
  }

  // Appends str to parent as text, turning one [label](https://…) into a link.
  // Built with createTextNode/textContent only, so data is always escaped.
  function appendTextWithLink(parent, str) {
    var s = String(str == null ? '' : str);
    var m = LINK_RE.exec(s);
    if (!m) {
      parent.appendChild(document.createTextNode(s));
      return;
    }
    if (m.index > 0) parent.appendChild(document.createTextNode(s.slice(0, m.index)));
    var a = document.createElement('a');
    a.href = m[2];
    a.rel = 'noopener';
    a.textContent = m[1];
    parent.appendChild(a);
    var rest = s.slice(m.index + m[0].length);
    if (rest) parent.appendChild(document.createTextNode(rest));
  }

  function renderEntry(entry, isNew) {
    var e = entry || {};
    var li = document.createElement('li');
    li.className = 'cl-entry';
    var strong = document.createElement('strong');
    appendTextWithLink(strong, e.title || '');
    li.appendChild(strong);
    if (e.text) {
      li.appendChild(document.createTextNode(' '));
      appendTextWithLink(li, e.text);
    }
    if (e.tag) {
      li.appendChild(document.createTextNode(' '));
      var tag = document.createElement('span');
      tag.className = 'cl-tag cl-tag-' + String(e.tag).toLowerCase().replace(/\s+/g, '-');
      tag.textContent = e.tag;
      li.appendChild(tag);
    }
    if (e.milestone) {
      li.appendChild(document.createTextNode(' '));
      var chip = document.createElement('span');
      chip.className = 'cl-milestone';
      chip.textContent = '\uD83C\uDFC6 ' + e.milestone;
      li.appendChild(chip);
    }
    if (isNew) {
      li.appendChild(document.createTextNode(' '));
      var badge = document.createElement('span');
      badge.className = 'cl-new-badge';
      badge.textContent = 'New';
      li.appendChild(badge);
    }
    return li;
  }

  // Builds the timeline and returns how many entries sit on days dated after
  // lastVisitDateStr (null -> first visit -> no New badges).
  function renderTimeline(changelog, lastVisitDateStr) {
    var timeline = document.getElementById('cl-timeline');
    if (!timeline) return 0;
    while (timeline.firstChild) timeline.removeChild(timeline.firstChild);
    var days = sortDaysDesc((changelog && changelog.days) || []);
    var newCount = 0;
    for (var i = 0; i < days.length; i++) {
      var day = days[i] || {};
      var isNew = !!lastVisitDateStr && String(day.date || '') > lastVisitDateStr;
      var entries = Array.isArray(day.entries) ? day.entries : [];
      if (isNew) newCount += entries.length;
      var section = document.createElement('section');
      section.className = 'cl-day';
      var h2 = document.createElement('h2');
      h2.textContent = formatDate(day.date);
      section.appendChild(h2);
      var ul = document.createElement('ul');
      for (var j = 0; j < entries.length; j++) {
        ul.appendChild(renderEntry(entries[j], isNew));
      }
      section.appendChild(ul);
      timeline.appendChild(section);
    }
    return newCount;
  }

  function readLastVisit() {
    try {
      var raw = localStorage.getItem(LAST_VISIT_KEY);
      if (!raw) return null;
      var n = Number(raw);
      if (!isFinite(n) || n <= 0) return null;
      return n;
    } catch (e) {
      return null;
    }
  }

  function writeLastVisit() {
    try {
      localStorage.setItem(LAST_VISIT_KEY, String(Date.now()));
    } catch (e) {}
  }

  function renderChangelog(changelog) {
    var lastVisit = readLastVisit();
    var lastVisitDateStr = lastVisit === null ? null : toLocalDateStr(new Date(lastVisit));
    var firstVisit = lastVisit === null || !lastVisitDateStr;

    setStat(document.getElementById('cl-stat-updates'), countEntries(changelog));
    setStat(document.getElementById('cl-stat-days'), daysSinceLaunch(changelog && changelog.launch, new Date()));

    var streak = shippingStreak(changelog);
    var streakEl = document.getElementById('cl-streak');
    if (streakEl) {
      if (streak >= 2) {
        streakEl.textContent = '\uD83D\uDD25 Updates shipped ' + streak + ' days in a row';
        streakEl.hidden = false;
      } else {
        streakEl.hidden = true;
      }
    }

    var newCount = renderTimeline(changelog, firstVisit ? null : lastVisitDateStr);

    var newEl = document.getElementById('cl-new');
    if (newEl) {
      if (firstVisit) {
        newEl.textContent = "Welcome! Check back here to see what's new.";
        newEl.hidden = false;
      } else if (newCount > 0) {
        newEl.textContent = newCount + ' new since your last visit';
        newEl.hidden = false;
      } else {
        newEl.hidden = true;
      }
    }

    // Stored only after a successful render, so a failed load does not eat the
    // reader's "new" badges for next time.
    writeLastVisit();
  }

  function init() {
    fetchJson(CHANGELOG_URL).then(function (changelog) {
      renderChangelog(changelog);
    }, function () {
      var el = document.getElementById('cl-timeline');
      if (el) el.textContent = "Couldn't load the changelog.";
    });
    // Each file is independent, so one failure leaves only its own tile at "–".
    fetchJson(MAKERS_URL).then(function (makersJson) {
      setStat(document.getElementById('cl-stat-makers'), countMakers(makersJson));
    }, function () {});
    fetchJson(RESTOCKS_URL).then(function (restocksJson) {
      setStat(document.getElementById('cl-stat-shops'), countShops(restocksJson));
    }, function () {});
  }

  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  }
})();
