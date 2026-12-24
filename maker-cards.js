/* Maker page cards mock-up: pen links (#pen-<id>) and the share/copy-link button on each card. */
(function () {
  var root = document.querySelector('[data-maker-cards]');
  if (!root) return;
  var msg = document.getElementById('mp-linkmsg');

  function openAncestors(el) {
    var d = el.parentElement ? el.parentElement.closest('details') : null;
    while (d) { d.open = true; d = d.parentElement ? d.parentElement.closest('details') : null; }
  }
  function penFromHash() {
    var h = '';
    try { h = decodeURIComponent((location.hash || '').slice(1)); } catch (e) { h = (location.hash || '').slice(1); }
    return h.indexOf('pen-') === 0 ? h.slice(4) : null;
  }
  function clearTargets() {
    root.querySelectorAll('.mp-target').forEach(function (el) { el.classList.remove('mp-target'); });
  }
  function showMessage(text) {
    if (!msg) return;
    msg.textContent = text;
    msg.hidden = false;
  }
  function hideMessage() { if (msg) msg.hidden = true; }

  function land() {
    var pen = penFromHash();
    clearTargets();
    if (pen == null) { hideMessage(); return; }
    var sel = '[data-pen="' + pen.replace(/["\\]/g, '') + '"]';
    var cards = root.querySelectorAll(sel);
    if (!cards.length) {
      showMessage("That pen link doesn't match any pen on this page. It may be from another maker, or the link may be incomplete. All of this maker's pens are listed below.");
      root.scrollIntoView({ block: 'start' });
      return;
    }
    hideMessage();
    // Prefer the in-stock card when the pen is in stock again; otherwise the newest sold-out card carries the id.
    var target = root.querySelector('[id="pen-' + pen.replace(/["\\]/g, '') + '"]') || cards[0];
    openAncestors(target);
    cards.forEach(function (c) { c.classList.add('mp-target'); });
    requestAnimationFrame(function () { target.scrollIntoView({ block: 'center' }); });
  }

  function penUrl(pen) {
    return location.origin + location.pathname + '#pen-' + pen;
  }
  var toastTimer = null;
  function toast(text) {
    var t = document.querySelector('.mp-toast');
    if (!t) { t = document.createElement('div'); t.className = 'mp-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.remove(); }, 2200);
  }
  function copy(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) {}
      ta.remove();
      ok ? resolve() : reject(new Error('copy failed'));
    });
  }
  root.addEventListener('click', function (ev) {
    var btn = ev.target.closest ? ev.target.closest('.mp-share') : null;
    if (!btn) return;
    ev.preventDefault();
    var pen = btn.getAttribute('data-pen');
    var url = penUrl(pen);
    var cardEl = btn.closest('.pen-card');
    var nameEl = cardEl && cardEl.querySelector('.pen-card-name');
    var title = nameEl ? nameEl.textContent : document.title;
    var done = function () { btn.classList.add('mp-copied'); setTimeout(function () { btn.classList.remove('mp-copied'); }, 1800); toast('Link copied'); };
    if (navigator.share) {
      navigator.share({ title: title, url: url }).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        copy(url).then(done, function () { toast(url); });
      });
      return;
    }
    copy(url).then(done, function () { window.prompt('Copy this link', url); });
  });

  window.addEventListener('hashchange', land);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', land); else land();
  window.addEventListener('load', function () { if (penFromHash() != null) land(); });
})();
