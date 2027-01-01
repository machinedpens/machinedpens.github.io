/* Shared click-to-show pen photo preview for Stock Watch and Maker pages.
   - Fetches /data/stock-images.json lazily on idle (never blocks first paint).
   - Injects a 44x44 icon-only photo button only on cards whose URL has a thumbnail.
   - Opens a responsive preview: bottom sheet with drag-to-close on mobile (<= 640px),
     centered lightbox on desktop (> 640px), with Prev/Next navigation, swipe, Esc,
     focus trap, loading skeleton, and broken-image fallback. */
(function () {
  var IMAGES_URL = '/data/stock-images.json?v=20261226a';
  var imageMap = null;
  var loadStarted = false;

  var CAMERA_SVG = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" stroke-width="1.8"/>' +
    '<circle cx="9" cy="10.2" r="1.5" fill="currentColor"/>' +
    '<path d="M5.5 16.5l4.2-4.2a1 1 0 0 1 1.4 0l2.4 2.4 1.8-1.8a1 1 0 0 1 1.4 0L19 15.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';

  var CLOSE_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  var PREV_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true"><path d="M15 6l-6 6 6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var NEXT_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true"><path d="M9 6l6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var BROKEN_SVG = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" stroke-width="1.7"/><path d="M4 4l16 16" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';

  function stripQuery(url) {
    if (!url) return '';
    try {
      var u = new URL(url, location.href);
      u.search = '';
      u.hash = '';
      return u.toString();
    } catch (e) {
      return String(url).split(/[?#]/)[0];
    }
  }

  function lookupImage(url) {
    if (!imageMap || !url) return null;
    return imageMap[url] || imageMap[stripQuery(url)] || null;
  }

  function cardMeta(card) {
    // Strip cards (e.g. Selling Fast / Drops) carry their data as attributes.
    if (card.classList.contains('sw-strip-card')) {
      var stripImg = card.getAttribute('data-photo');
      if (!stripImg) return null;
      return {
        card: card,
        url: card.getAttribute('data-url') || '',
        img: stripImg,
        title: (card.getAttribute('data-title') || '').trim(),
        maker: (card.getAttribute('data-maker') || '').trim(),
        price: (card.getAttribute('data-price') || '').trim()
      };
    }
    // Maker-first summary cards are not a pen themselves (their nested rows are).
    if (card.classList.contains('sw-mf')) return null;
    var link = card.querySelector('a.pen-card-name');
    if (!link) return null;
    var url = link.getAttribute('href') || '';
    if (!url || url === '#') return null;
    var img = lookupImage(url);
    if (!img) return null;
    var title = (link.textContent || link.getAttribute('title') || '').trim();
    var makerEl = card.querySelector('.pen-card-maker');
    var maker = makerEl ? (makerEl.textContent || '').trim() : '';
    var priceEl = card.querySelector('.pen-card-price');
    var price = priceEl && !priceEl.classList.contains('pen-card-noprice') ? (priceEl.textContent || '').trim() : '';
    return { card: card, url: url, img: img, title: title, maker: maker, price: price };
  }

  function enhanceCard(card) {
    if (!card || card.dataset.ppChecked === '1') return;
    var link = card.querySelector('a.pen-card-name');
    if (!link) return;
    var url = link.getAttribute('href') || '';
    var img = lookupImage(url);
    card.dataset.ppChecked = '1';
    if (!img) return;
    if (card.querySelector('.pen-photo-btn')) return;

    var name = (link.textContent || link.getAttribute('title') || 'pen').trim();
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pen-photo-btn';
    btn.setAttribute('aria-label', 'Show photo of ' + name);
    btn.setAttribute('title', 'Show photo');
    btn.innerHTML = CAMERA_SVG;

    var actions = card.querySelector('.pen-card-actions');
    var share = card.querySelector('.mp-share');
    if (actions) {
      actions.insertBefore(btn, share || actions.firstChild);
    } else if (share && share.parentNode) {
      var wrap = document.createElement('div');
      wrap.className = 'pen-card-actions';
      share.parentNode.insertBefore(wrap, share);
      wrap.appendChild(btn);
      wrap.appendChild(share);
    } else if (card.classList.contains('pen-card--headline')) {
      card.appendChild(btn);
    } else {
      var side = card.querySelector('.pen-card-side');
      if (side) side.appendChild(btn);
      else card.appendChild(btn);
    }
  }

  // Sold fast / Selling fast strip banners: same small photo icon as the stock cards (no inline photo).
  // The banner itself is a link, so the icon is a span with role=button placed inside it.
  function fastMeta(banner) {
    var url = banner.getAttribute('href') || '';
    if (!url || url === '#') return null;
    var img = lookupImage(url);
    if (!img) return null;
    var nameEl = banner.querySelector('.sw-fast-name');
    var title = ((nameEl ? nameEl.textContent : banner.textContent) || '').trim();
    var labelEl = banner.querySelector('.sw-fast-label');
    var label = labelEl ? (labelEl.textContent || '') : '';
    var maker = label.indexOf('·') >= 0 ? label.split('·').slice(1).join('·').trim() : '';
    return { card: banner, url: url, img: img, title: title, maker: maker, price: '' };
  }

  function enhanceFastBanner(banner) {
    if (!banner) return;
    if (banner.classList.contains('sw-strip-card')) {
      // Converted strip cards own their icon; drop any legacy icon moved in from the old banner.
      var legacy = banner.querySelectorAll('.sw-fast-photo');
      for (var j = 0; j < legacy.length; j++) legacy[j].remove();
      var btns = banner.querySelectorAll('.pen-photo-btn');
      for (var k = 1; k < btns.length; k++) btns[k].remove();
      return;
    }
    var existing = banner.querySelectorAll('.pen-photo-btn');
    if (existing.length) {
      for (var m = 1; m < existing.length; m++) existing[m].remove();
      return;
    }
    var meta = fastMeta(banner);
    if (!meta) return;
    var btn = document.createElement('span');
    btn.className = 'pen-photo-btn sw-fast-photo';
    btn.setAttribute('role', 'button');
    btn.setAttribute('tabindex', '0');
    btn.setAttribute('aria-label', 'Show photo of ' + (meta.title || 'pen'));
    btn.setAttribute('title', 'Show photo');
    btn.innerHTML = CAMERA_SVG;
    var dur = banner.querySelector('.sw-fast-dur');
    banner.insertBefore(btn, dur || null);
  }

  function enhanceFastStrip() {
    var banners = document.querySelectorAll('.sw-fast-stack .sw-fast');
    for (var i = 0; i < banners.length; i++) enhanceFastBanner(banners[i]);
  }

  function fastStripList(banner) {
    var strip = banner.closest('.sw-fast-stack') || document;
    var banners = strip.querySelectorAll('.sw-fast');
    var list = [], startIdx = 0;
    for (var i = 0; i < banners.length; i++) {
      var b = banners[i];
      if (!b.querySelector('.pen-photo-btn')) continue;
      var meta = fastMeta(b);
      if (!meta) continue;
      if (b === banner) startIdx = list.length;
      list.push(meta);
    }
    return { list: list, startIdx: startIdx };
  }

  function enhanceAll(root) {
    if (!imageMap) return;
    var scope = root && root.querySelectorAll ? root : document;
    var cards = scope.querySelectorAll('.pen-card');
    for (var i = 0; i < cards.length; i++) enhanceCard(cards[i]);
    enhanceFastStrip();
    updateMakerPhotoButtons();
  }

  // Maker-first cards: "Photos (N)" counts this maker's pens that have a photo; hidden when none.
  function updateMakerPhotoButtons() {
    var btns = document.querySelectorAll('.sw-mf-photos');
    for (var i = 0; i < btns.length; i++) {
      var btn = btns[i];
      var lead = btn.closest('.sw-mf');
      if (!lead) continue;
      var res = buildList(makerGroupCards(lead), null, false);
      var n = res.list.length;
      var label = btn.querySelector('.sw-mf-photos-label');
      var txt = 'Photos (' + n + ')';
      if (label && label.textContent !== txt) label.textContent = txt; // avoid re-triggering the list MutationObserver
      btn.hidden = n === 0;
      var bar = btn.parentElement;
      if (bar) bar.classList.toggle('sw-mf-bar--single', n === 0);
    }
  }

  // Preview dialog state
  var ui = null;
  var items = [];
  var currentIndex = 0;
  var openerBtn = null;
  var prevOverflow = '';

  function ensureDialog() {
    if (ui) return ui;
    var backdrop = document.createElement('div');
    backdrop.className = 'pp-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', 'Pen photo preview');
    backdrop.hidden = true;
    backdrop.innerHTML =
      '<div class="pp-sheet">' +
        '<div class="pp-handle-wrap" aria-hidden="true"><span class="pp-handle"></span></div>' +
        '<div class="pp-topbar">' +
          '<span class="pp-counter" aria-live="polite"></span>' +
          '<button type="button" class="pp-close" aria-label="Close photo preview" title="Close">' + CLOSE_SVG + '</button>' +
        '</div>' +
        '<div class="pp-stage">' +
          '<div class="pp-skeleton" aria-hidden="true"></div>' +
          '<img class="pp-img" alt="" referrerpolicy="no-referrer" loading="eager" decoding="async">' +
          '<div class="pp-fallback">' + BROKEN_SVG + '<span>Photo unavailable</span></div>' +
          '<button type="button" class="pp-nav pp-prev" aria-label="Previous pen photo" title="Previous">' + PREV_SVG + '</button>' +
          '<button type="button" class="pp-nav pp-next" aria-label="Next pen photo" title="Next">' + NEXT_SVG + '</button>' +
        '</div>' +
        '<div class="pp-caption">' +
          '<div class="pp-info">' +
            '<p class="pp-maker" hidden></p>' +
            '<p class="pp-title"></p>' +
            '<div class="pp-price" hidden></div>' +
          '</div>' +
          '<a class="pp-shop" href="#" target="_blank" rel="noopener noreferrer">Open on shop →</a>' +
        '</div>' +
      '</div>';

    document.body.appendChild(backdrop);

    var sheet = backdrop.querySelector('.pp-sheet');
    var handleWrap = backdrop.querySelector('.pp-handle-wrap');
    var counter = backdrop.querySelector('.pp-counter');
    var closeBtn = backdrop.querySelector('.pp-close');
    var stage = backdrop.querySelector('.pp-stage');
    var imgEl = backdrop.querySelector('.pp-img');
    var prevBtn = backdrop.querySelector('.pp-prev');
    var nextBtn = backdrop.querySelector('.pp-next');
    var makerEl = backdrop.querySelector('.pp-maker');
    var titleEl = backdrop.querySelector('.pp-title');
    var priceEl = backdrop.querySelector('.pp-price');
    var shopEl = backdrop.querySelector('.pp-shop');

    imgEl.addEventListener('load', function () {
      stage.classList.remove('is-error');
      stage.classList.add('is-loaded');
    });
    imgEl.addEventListener('error', function () {
      stage.classList.remove('is-loaded');
      stage.classList.add('is-error');
    });

    closeBtn.addEventListener('click', closePreview);
    prevBtn.addEventListener('click', function () { step(-1); });
    nextBtn.addEventListener('click', function () { step(1); });
    backdrop.addEventListener('click', function (ev) {
      if (ev.target === backdrop) closePreview();
    });

    // Touch gestures: vertical swipe down to close (mobile sheet), horizontal swipe on stage for Prev/Next
    var startX = 0, startY = 0, mode = null, lastDy = 0, startTime = 0;
    function onTouchStart(ev) {
      if (!ev.touches || ev.touches.length !== 1) return;
      startX = ev.touches[0].clientX;
      startY = ev.touches[0].clientY;
      lastDy = 0;
      startTime = Date.now();
      mode = null;
    }
    function onTouchMove(ev) {
      if (!ev.touches || ev.touches.length !== 1) return;
      var dx = ev.touches[0].clientX - startX;
      var dy = ev.touches[0].clientY - startY;
      if (!mode && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
        if (Math.abs(dy) > Math.abs(dx) && dy > 0 && window.innerWidth <= 640) {
          mode = 'drag-close';
          sheet.classList.add('is-dragging');
        } else if (Math.abs(dx) > Math.abs(dy) && items.length > 1) {
          mode = 'swipe-nav';
        }
      }
      if (mode === 'drag-close') {
        lastDy = Math.max(0, dy);
        sheet.style.transform = 'translateY(' + lastDy + 'px)';
        if (ev.cancelable) ev.preventDefault();
      }
    }
    function onTouchEnd(ev) {
      if (mode === 'drag-close') {
        sheet.classList.remove('is-dragging');
        var elapsed = Math.max(1, Date.now() - startTime);
        var velocity = lastDy / elapsed;
        if (lastDy > 80 || (lastDy > 35 && velocity > 0.45)) {
          sheet.style.transform = '';
          closePreview();
        } else {
          sheet.style.transform = '';
        }
      } else if (mode === 'swipe-nav' && ev.changedTouches && ev.changedTouches[0]) {
        var dx = ev.changedTouches[0].clientX - startX;
        if (dx < -45) step(1);
        else if (dx > 45) step(-1);
      }
      mode = null;
    }
    sheet.addEventListener('touchstart', onTouchStart, { passive: true });
    sheet.addEventListener('touchmove', onTouchMove, { passive: false });
    sheet.addEventListener('touchend', onTouchEnd, { passive: true });
    handleWrap.addEventListener('click', closePreview);

    ui = {
      backdrop: backdrop,
      sheet: sheet,
      counter: counter,
      closeBtn: closeBtn,
      stage: stage,
      imgEl: imgEl,
      prevBtn: prevBtn,
      nextBtn: nextBtn,
      makerEl: makerEl,
      titleEl: titleEl,
      priceEl: priceEl,
      shopEl: shopEl
    };
    return ui;
  }

  function showItem(idx) {
    if (!ui || !items.length) return;
    currentIndex = (idx + items.length) % items.length;
    var item = items[currentIndex];

    ui.stage.classList.remove('is-loaded', 'is-error');
    ui.imgEl.alt = item.title || 'Pen photo';
    ui.imgEl.src = item.img;
    if (ui.imgEl.complete && ui.imgEl.naturalWidth > 0) {
      ui.stage.classList.add('is-loaded');
    }

    if (item.maker) {
      ui.makerEl.textContent = item.maker;
      ui.makerEl.hidden = false;
    } else {
      ui.makerEl.textContent = '';
      ui.makerEl.hidden = true;
    }
    ui.titleEl.textContent = item.title || 'Pen';
    if (item.price) {
      ui.priceEl.textContent = item.price;
      ui.priceEl.hidden = false;
    } else {
      ui.priceEl.textContent = '';
      ui.priceEl.hidden = true;
    }
    ui.shopEl.href = item.url;

    var multi = items.length > 1;
    ui.prevBtn.hidden = !multi;
    ui.nextBtn.hidden = !multi;
    ui.counter.textContent = multi ? (currentIndex + 1) + ' / ' + items.length : '';
  }

  function step(delta) {
    if (items.length <= 1) return;
    showItem(currentIndex + delta);
  }

  // Stock Watch groups pens by maker: a maker's lead card, then its "+ N more" deck
  // (li.sw-deck, possibly followed by extra decks such as TRCPC option decks). Return the
  // maker's lead card for any card in that group, or null when the card isn't in a maker group.
  function makerGroupLead(card) {
    // Maker-first cards keep their pen list inside the maker card itself.
    var mf = card.closest('.sw-mf');
    if (mf) return mf;
    var deck = card.closest('li.sw-deck');
    if (deck) {
      var parentDeck = deck.parentElement ? deck.parentElement.closest('li.sw-deck') : null;
      while (parentDeck) {
        deck = parentDeck;
        parentDeck = deck.parentElement ? deck.parentElement.closest('li.sw-deck') : null;
      }
      var prev = deck.previousElementSibling;
      while (prev && !prev.classList.contains('pen-card') && prev.classList.contains('sw-deck')) prev = prev.previousElementSibling;
      return prev && prev.classList.contains('pen-card') ? prev : null;
    }
    if (!card.classList.contains('pen-card--headline')) return null;
    var next = card.nextElementSibling;
    // In stock / sold-out decks carry data-maker-slug; Latest feed headline cards are maker leads too.
    if (card.hasAttribute('data-maker-slug') || card.closest('#sw-feed') || (next && next.classList.contains('sw-deck'))) return card;
    return null;
  }

  function makerGroupCards(lead) {
    var cards = [lead];
    if (lead.classList.contains('sw-mf')) {
      // Follow the drawer's current order, and skip rows hidden by the maker's filter bar.
      var inner = lead.querySelectorAll('.sw-mf-rows > .pen-card');
      if (!inner.length) inner = lead.querySelectorAll('.pen-card');
      for (var k = 0; k < inner.length; k++) if (!inner[k].hidden) cards.push(inner[k]);
    }
    var sib = lead.nextElementSibling;
    while (sib && sib.classList.contains('sw-deck')) {
      var inner = sib.querySelectorAll('.pen-card');
      for (var i = 0; i < inner.length; i++) cards.push(inner[i]);
      sib = sib.nextElementSibling;
    }
    return cards;
  }

  function buildList(cards, triggerCard, skipHidden) {
    var list = [];
    var startIdx = 0;
    var seen = [];
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      if (seen.indexOf(c) !== -1) continue;
      seen.push(c);
      if (!c.querySelector('.pen-photo-btn')) continue;
      // Outside maker groups, skip cards hidden inside closed <details> unless it's the triggered card
      if (skipHidden && c !== triggerCard && (c.getClientRects().length === 0 || c.closest('details:not([open])'))) continue;
      var meta = cardMeta(c);
      if (!meta) continue;
      if (c === triggerCard) startIdx = list.length;
      list.push(meta);
    }
    return { list: list, startIdx: startIdx };
  }

  function collectListItems(triggerCard) {
    // Strip cards: step only through the photo cards in the same strip, in DOM order.
    var strip = triggerCard.closest('#sw-selling-fast-top, #drops');
    if (strip) {
      return buildList(strip.querySelectorAll('.sw-strip-card'), triggerCard, false);
    }
    // Maker pages (/makers/<slug>/) are already a single maker: keep the page's visible cards.
    var makerPage = triggerCard.closest('[data-maker-cards]');
    if (!makerPage && triggerCard.closest('#sw-feed, #sw-stock')) {
      var lead = makerGroupLead(triggerCard);
      // Maker group: every pen with a photo for this maker, including collapsed "+ N more" decks.
      if (lead) return buildList(makerGroupCards(lead), triggerCard, false);
    }
    var container = makerPage || triggerCard.closest('#sw-feed, #sw-stock') || document;
    return buildList(container.querySelectorAll('.pen-card'), triggerCard, true);
  }

  function onKeyDown(ev) {
    if (!ui || ui.backdrop.hidden) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      closePreview();
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      step(-1);
    } else if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      step(1);
    } else if (ev.key === 'Tab') {
      var focusables = Array.prototype.filter.call(
        ui.sheet.querySelectorAll('button:not([hidden]), a[href]:not([hidden])'),
        function (el) { return el.offsetParent !== null; }
      );
      if (!focusables.length) return;
      var first = focusables[0];
      var last = focusables[focusables.length - 1];
      if (ev.shiftKey && document.activeElement === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && document.activeElement === last) {
        ev.preventDefault();
        first.focus();
      }
    }
  }

  function openPreview(btn) {
    var banner = btn.closest('.sw-fast:not(.sw-strip-card)');
    var card = btn.closest('.pen-card, .sw-strip-card') || (typeof fastStripList === 'function' ? banner : null);
    if (!card) return;
    var res = card === banner && typeof fastStripList === 'function' ? fastStripList(card) : collectListItems(card);
    if (!res.list.length) return;
    items = res.list;
    openerBtn = btn;

    ensureDialog();
    showItem(res.startIdx);

    prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    ui.backdrop.hidden = false;
    requestAnimationFrame(function () {
      ui.backdrop.classList.add('is-open');
    });
    document.addEventListener('keydown', onKeyDown, true);
    ui.closeBtn.focus();
  }

  function closePreview() {
    if (!ui || ui.backdrop.hidden) return;
    ui.backdrop.classList.remove('is-open');
    document.removeEventListener('keydown', onKeyDown, true);
    document.body.style.overflow = prevOverflow;
    ui.backdrop.hidden = true;
    ui.imgEl.removeAttribute('src');

    var targetBtn = openerBtn;
    if (items[currentIndex] && items[currentIndex].card) {
      var currentBtn = items[currentIndex].card.querySelector('.pen-photo-btn');
      if (currentBtn && currentBtn.offsetParent !== null) targetBtn = currentBtn;
    }
    if (targetBtn && typeof targetBtn.focus === 'function') {
      try { targetBtn.focus(); } catch (e) {}
    }
    openerBtn = null;
  }

  // Keyboard activation for the span photo icon on strip banners.
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    var btn = ev.target && ev.target.closest ? ev.target.closest('.pen-photo-btn[role="button"]') : null;
    if (!btn) return;
    ev.preventDefault();
    ev.stopPropagation();
    openPreview(btn);
  });

  document.addEventListener('click', function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('.pen-photo-btn') : null;
    if (!btn) return;
    ev.preventDefault();
    ev.stopPropagation();
    openPreview(btn);
  });

  function observeDynamicLists() {
    if (typeof MutationObserver === 'undefined') return;
    var targets = [document.getElementById('sw-feed'), document.getElementById('sw-stock'), document.getElementById('sw-selling-fast-top')];
    targets.forEach(function (el) {
      if (!el) return;
      var mo = new MutationObserver(function () { enhanceAll(el); });
      mo.observe(el, { childList: true, subtree: true });
    });
  }

  function loadImages() {
    if (loadStarted) return;
    loadStarted = true;
    fetch(IMAGES_URL)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !data.images || typeof data.images !== 'object') return;
        imageMap = data.images;
        enhanceAll(document);
        observeDynamicLists();
      })
      .catch(function () {});
  }

  function scheduleLoad() {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(loadImages, { timeout: 1000 });
    } else {
      setTimeout(loadImages, 120);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scheduleLoad);
  } else {
    scheduleLoad();
  }
})();
