/* Maker page cards: pen links (#pen-<id>) and the share/copy-link button on each card.
   Links resolve through the page's link map, so older links (product-address links, variant ids)
   land on exactly one card. */
(function () {
  var root = document.querySelector('[data-maker-cards]');
  if (!root) return;
  var msg = document.getElementById('mp-linkmsg');
  var map = {};
  try { var el = document.getElementById('mp-linkmap'); if (el) map = JSON.parse(el.textContent) || {}; } catch (e) { map = {}; }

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
    var t = root.querySelectorAll('.mp-target');
    for (var i = 0; i < t.length; i++) t[i].classList.remove('mp-target');
  }
  function cardsFor(key) {
    var out = [], all = root.querySelectorAll('.mp-card');
    for (var i = 0; i < all.length; i++) if (all[i].getAttribute('data-key') === key) out.push(all[i]);
    return out;
  }
  function resolve(pen) {
    if (Object.prototype.hasOwnProperty.call(map, pen)) return map[pen];
    // Mock-up links used the bare product-address id; newer links prefix it with p-.
    if (Object.prototype.hasOwnProperty.call(map, 'p-' + pen)) return map['p-' + pen];
    if (cardsFor(pen).length) return pen;
    return null;
  }
  function land() {
    var pen = penFromHash();
    clearTargets();
    if (pen == null) { if (msg) msg.hidden = true; return; }
    var key = resolve(pen);
    var cards = key ? cardsFor(key) : [];
    if (!cards.length) {
      if (msg) {
        msg.textContent = "That pen link doesn't match any pen on this page. It may be from another maker, or the link may be incomplete. All of this maker's pens are listed below.";
        msg.hidden = false;
      }
      root.scrollIntoView({ block: 'start' });
      return;
    }
    if (msg) msg.hidden = true;
    // One card only: an in-stock card if the pen is in stock, otherwise its history card.
    var target = cards[0];
    for (var i = 0; i < cards.length; i++) if (cards[i].classList.contains('pen-card--in') && !cards[i].closest('.mp-history') && !(cards[i].parentElement && cards[i].parentElement.closest('.mp-more--out'))) { target = cards[i]; break; }
    openAncestors(target);
    target.classList.add('mp-target');
    requestAnimationFrame(function () { target.scrollIntoView({ block: 'center' }); });
  }

  function penUrl(key) { return location.origin + location.pathname + '#pen-' + key; }
  var toastTimer = null;
  function toast(text) {
    var t = document.querySelector('.mp-toast');
    if (!t) { t = document.createElement('div'); t.className = 'mp-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2200);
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
    var url = penUrl(btn.getAttribute('data-key'));
    var title = btn.getAttribute('data-title') || document.title;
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
