(function () {
  'use strict';

  var STYLE_ID = 'mpux-toast-actions-style';
  var DURATION = 2600;
  var ERROR_DURATION = 4000;

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '#mc-toast{position:fixed;left:50%;transform:translateX(-50%);',
      'bottom:calc(78px + env(safe-area-inset-bottom,0px));',
      'max-width:calc(100vw - 24px);z-index:1000;',
      'display:flex;flex-direction:column;align-items:stretch;gap:8px;',
      'padding:10px 14px;border-radius:14px;box-sizing:border-box;',
      'background:#1b1b1f;color:#fff;font-size:15px;line-height:1.35;',
      'box-shadow:0 8px 28px rgba(0,0,0,.28);',
      'pointer-events:auto;-webkit-tap-highlight-color:transparent;',
      'animation:mpux-toast-in .16s ease-out;}',
      '#mc-toast[hidden]{display:none!important;}',
      '@media (min-width:720px){#mc-toast{bottom:24px;}}',
      '.ux-toast-msg{overflow-wrap:anywhere;word-break:break-word;}',
      '.ux-toast-actions{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;}',
      '.ux-toast-action{appearance:none;-webkit-appearance:none;border:1px solid rgba(255,255,255,.32);',
      'background:rgba(255,255,255,.12);color:#fff;font:inherit;font-weight:600;',
      'min-height:44px;min-width:44px;padding:0 16px;border-radius:10px;cursor:pointer;',
      'display:inline-flex;align-items:center;justify-content:center;}',
      '.ux-toast-action:active{background:rgba(255,255,255,.22);}',
      '.ux-toast-action:focus-visible{outline:2px solid #fff;outline-offset:2px;}',
      '.ux-toast-error{background:#7a1f1f;color:#fff;}',
      '.ux-toast-error .ux-toast-action{border-color:rgba(255,255,255,.4);}',
      '@keyframes mpux-toast-in{from{opacity:0;transform:translateX(-50%) translateY(6px);}to{opacity:1;transform:translateX(-50%) translateY(0);}}',
      '@media (prefers-reduced-motion: reduce){#mc-toast{animation:none!important;}}',
      '.ux-swipe-tx{will-change:transform;}',
      '@media (prefers-reduced-motion: reduce){.ux-swipe-tx{transition:none!important;}}',
      '.ux-hover-actions{display:none;}',
      '@media (hover:hover) and (pointer:fine){',
      '.ux-hover-actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;align-items:center;}',
      '.ux-hover-actions button{appearance:none;-webkit-appearance:none;border:1px solid var(--line,#d0d0d6);',
      'background:var(--chip,#f1f1f5);color:var(--ink,#1b1b1f);font:inherit;font-size:13px;font-weight:600;',
      'min-height:44px;min-width:44px;padding:0 14px;border-radius:10px;cursor:pointer;}',
      '.ux-hover-actions button:hover{background:var(--chip-hover,#e4e4ea);}',
      '.ux-hover-actions button:focus-visible{outline:2px solid var(--accent,#3b6ef5);outline-offset:2px;}',
      '}',
      '@media (hover:hover) and (pointer:fine){',
      '.ux-hover-target .ux-hover-actions{display:none;}',
      '.ux-hover-target:hover .ux-hover-actions,.ux-hover-target:focus-within .ux-hover-actions{display:flex;}',
      '}',
      '.ux-more{min-height:44px;min-width:44px;display:inline-flex;align-items:center;justify-content:center;',
      'border:0;background:transparent;color:var(--ink-2,#555);font-size:20px;line-height:1;border-radius:10px;cursor:pointer;padding:0;}',
      '.ux-more:hover{background:var(--chip,#f1f1f5);}',
      '.ux-more:focus-visible{outline:2px solid var(--accent,#3b6ef5);outline-offset:2px;}',
      '.ux-sheet-list{display:flex;flex-direction:column;gap:8px;margin-top:12px;}',
      '.ux-sheet-btn{appearance:none;-webkit-appearance:none;width:100%;min-height:48px;text-align:left;',
      'font:inherit;font-size:15px;font-weight:600;padding:10px 14px;border-radius:12px;cursor:pointer;',
      'border:1px solid var(--line,#d0d0d6);background:var(--paper,#fff);color:var(--ink,#1b1b1f);}',
      '.ux-sheet-btn:hover{background:var(--chip,#f1f1f5);}',
      '.ux-sheet-btn:focus-visible{outline:2px solid var(--accent,#3b6ef5);outline-offset:2px;}',
      '.ux-sheet-btn.ux-sheet-danger{color:#b3261e;}',
      '.ux-sheet-btn.ux-sheet-active{background:var(--active,#e8efff);border-color:var(--accent,#3b6ef5);}'
    ].join('');
    document.head.appendChild(style);
  }

  function getToastEl() {
    var el = document.getElementById('mc-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'mc-toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      el.setAttribute('aria-atomic', 'true');
      el.hidden = true;
      document.body.appendChild(el);
    }
    if (!el.hasAttribute('role')) el.setAttribute('role', 'status');
    return el;
  }

  var toasts = [];
  var seq = 0;

  function draw() {
    var el = getToastEl();
    var now = Date.now();
    toasts = toasts.filter(function (t) {
      if (t.expires <= now) { clearTimeout(t.timer); return false; }
      return true;
    });
    while (el.firstChild) el.removeChild(el.firstChild);
    el.className = 'ux-toast-stack';
    el.hidden = !toasts.length;
    toasts.forEach(function (t) {
      var item = document.createElement('div');
      item.className = 'ux-toast-item' + (t.error ? ' ux-toast-error' : '') + (t.check ? ' ux-toast-check' : '');
      var msg = document.createElement('div');
      msg.className = 'ux-toast-msg';
      msg.textContent = t.message;
      item.appendChild(msg);
      if (t.actions.length) {
        var wrap = document.createElement('div');
        wrap.className = 'ux-toast-actions';
        t.actions.forEach(function (a) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'ux-toast-action';
          b.textContent = a.label;
          b.addEventListener('click', function (ev) {
            ev.preventDefault(); ev.stopPropagation();
            remove(t.id);
            try { a.run(); } catch (e) { setTimeout(function () { throw e; }, 0); } 
          });
          wrap.appendChild(b);
        });
        item.appendChild(wrap);
      }
      el.appendChild(item);
    });
  }
  function remove(id) {
    toasts = toasts.filter(function (t) {
      if (t.id !== id) return true;
      clearTimeout(t.timer);
      return false;
    });
    draw();
  }
  function show(message, opts) {
    injectStyle();
    opts = opts || {};
    var actions = Array.isArray(opts.actions) ? opts.actions.filter(function (a) { return a && typeof a.run === 'function'; }) : [];
    var duration = typeof opts.duration === 'number' ? opts.duration : (opts.error ? ERROR_DURATION : DURATION);
    // Keep earlier Undo actions available until their own timers expire.
    toasts = toasts.filter(function (t) {
      if (t.persistent || (t.actions.length && t.keep)) return true;
      clearTimeout(t.timer);
      return false;
    });
    if (toasts.length >= 3) { clearTimeout(toasts[0].timer); toasts.shift(); }
    var t = { id: ++seq, message: message == null ? '' : String(message), error: !!opts.error,
      actions: actions, keep: !!opts.keep, check: !!opts.check, expires: Date.now() + (duration > 0 ? duration : 86400000) };
    // A newer logging message supersedes the previous logging message, but not pending removals.
    t.owner = opts.owner || null;
    toasts.push(t);
    if (duration > 0) t.timer = setTimeout(function () { remove(t.id); }, duration);
    draw();
  }
  function hide() {
    toasts.forEach(function (t) { clearTimeout(t.timer); });
    toasts = [];
    draw();
  }

  function feedback(kind) {
    try {
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    } catch (e) { return; }
    try {
      if (navigator && typeof navigator.vibrate === 'function') {
        navigator.vibrate(kind === 'error' ? [18, 40, 18] : 10);
      }
    } catch (e) { /* ignore */ }
  }

  window.MPUXToast = {
    dismiss: function (owner) {
      var t = toasts.filter(function (x) { return x.owner === owner; })[0];
      if (t) remove(t.id);
    },
    show: show,
    hide: hide,
    feedback: feedback
  };

  // ---------- Actions binding ----------
  var globalBound = false;
  var suppressClickUntil = 0;

  function onGlobalClickCapture(ev) {
    if (Date.now() < suppressClickUntil && ev.target.closest && ev.target.closest('[data-ux-pen]')) {
      ev.preventDefault();
      ev.stopPropagation();
      suppressClickUntil = 0;
    }
  }

  function ensureGlobalListeners() {
    if (globalBound) return;
    globalBound = true;
    document.addEventListener('click', onGlobalClickCapture, true);
  }

  function isInteractive(target) {
    if (!target || !target.closest) return false;
    var control = target.closest('button, a, input, textarea, select, [data-ux-menu]');
    if (!control) return false;
    if (control.matches('.ux-card-open, .ux-use-thumb, .ux-use-name a, .ux-carry-row a, [data-ux-open]')) return false;
    return true;
  }

  function escAttr(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function penTitle(ctx, p) {
    try {
      if (typeof ctx.title === 'function') return ctx.title(p) || 'Pen';
    } catch (e) { /* ignore */ }
    return [p && p.maker, p && p.model].filter(Boolean).join(' ') || 'Pen';
  }

  function yesterdayStr(ctx) {
    try {
      return ctx.addDays(ctx.state && ctx.state.model ? ctx.state.model.today : null, -1);
    } catch (e) { return ''; }
  }

  function todayStr(ctx) {
    try { return ctx.state.model.today; } catch (e) { return ''; }
  }

  function openMenu(ctx, el, p) {
    var today = todayStr(ctx);
    var yest = el.getAttribute('data-ux-yesterday') || yesterdayStr(ctx);
    var ctxDateAttr = el.getAttribute('data-ux-date');
    var noteDate = ctxDateAttr || today;
    var wasToday = false;
    var wasYest = false;
    try { wasToday = !!ctx.usageOn(p.id, today); } catch (e) { wasToday = false; }
    try { wasYest = yest ? !!ctx.usageOn(p.id, yest) : false; } catch (e) { wasYest = false; }
    var fav = false;
    try { fav = !!ctx.isFav(p); } catch (e) { fav = false; }

    var title = penTitle(ctx, p);
    var rows = [];
    rows.push({ label: 'Open pen', kind: 'open' });
    rows.push({ label: wasToday ? 'Undo today' : 'Log for today', kind: 'today' });
    rows.push({ label: wasYest ? 'Undo yesterday' : 'Log for yesterday', kind: 'yest' });
    rows.push({ label: 'Add note for ' + (ctxDateAttr ? 'selected day' : 'today'), kind: 'note' });
    rows.push({ label: fav ? 'Unpin favorite' : 'Pin favorite', kind: 'fav' });
    rows.push({ label: 'Cancel', kind: 'cancel', danger: true });

    var html = '<div class="ux-sheet">' +
      '<h2 class="ux-sheet-title" style="margin:0 0 4px;font-size:17px;">' + ctx.esc(title) + '</h2>' +
      '<div class="ux-sheet-list">';
    rows.forEach(function (r, i) {
      html += '<button type="button" class="ux-sheet-btn' +
        (r.danger ? ' ux-sheet-danger' : '') +
        '" data-ux-sheet-action="' + escAttr(r.kind) + '">' + ctx.esc(r.label) + '</button>';
    });
    html += '</div></div>';

    ctx.openModal(html);
    var modal = null;
    try { modal = ctx.modal(); } catch (e) { modal = null; }
    if (!modal) return;

    modal.addEventListener('click', function handler(ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-ux-sheet-action]') : null;
      if (!btn) return;
      ev.preventDefault();
      ev.stopPropagation();
      var kind = btn.getAttribute('data-ux-sheet-action');
      ctx.closeModal();
      modal.removeEventListener('click', handler);
      if (kind === 'open') {
        try { ctx.go('#pen/' + encodeURIComponent(p.id)); } catch (e) { /* ignore */ }
      } else if (kind === 'today') {
        if (wasToday) { try { ctx.unlog(p, today); } catch (e) {} }
        else { try { Promise.resolve(ctx.log(p, today)); } catch (e) {} }
      } else if (kind === 'yest') {
        if (wasYest) { try { ctx.unlog(p, yest); } catch (e) {} }
        else { try { Promise.resolve(ctx.log(p, yest)); } catch (e) {} }
      } else if (kind === 'note') {
        try { Promise.resolve(ctx.note(p, noteDate)); } catch (e) {}
      } else if (kind === 'fav') {
        try { ctx.pin(p); } catch (e) {}
      }
    });
  }

  function buildHoverActions(ctx, el, p) {
    if (el.querySelector(':scope > .ux-hover-actions') || el.querySelector('.ux-hover-actions')) return;
    var isUsage = el.classList.contains('ux-use-row') || el.getAttribute('data-ux-swipe') === 'usage';
    var box = document.createElement('div');
    box.className = 'ux-hover-actions';

    function mk(label, fn) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        fn();
      });
      return b;
    }

    if (isUsage) {
      box.appendChild(mk('Note', function () {
        var date = el.getAttribute('data-ux-date') || todayStr(ctx);
        try { Promise.resolve(ctx.note(p, date)); } catch (e) {}
      }));
      box.appendChild(mk('Yesterday', function () {
        var y = el.getAttribute('data-ux-yesterday') || yesterdayStr(ctx);
        var logged = false;
        try { logged = !!ctx.usageOn(p.id, y); } catch (e) {}
        if (logged) { try { ctx.unlog(p, y); } catch (e) {} }
        else { try { Promise.resolve(ctx.log(p, y)); } catch (e) {} }
      }));
    } else {
      box.appendChild(mk('Log today', function () {
        var t = todayStr(ctx);
        var logged = false;
        try { logged = !!ctx.usageOn(p.id, t); } catch (e) {}
        if (logged) { try { ctx.unlog(p, t); } catch (e) {} }
        else { try { Promise.resolve(ctx.log(p, t)); } catch (e) {} }
      }));
      var fav = false;
      try { fav = !!ctx.isFav(p); } catch (e) {}
      box.appendChild(mk(fav ? 'Unpin' : 'Pin', function () {
        try { ctx.pin(p); } catch (e) {}
      }));
    }

    el.classList.add('ux-hover-target');
    el.appendChild(box);
  }

  function attachSwipe(ctx, el, p) {
    var startX = 0, startY = 0, tracking = false, decided = false, isHorizontal = false, moved = false;
    var isUsage = el.classList.contains('ux-use-row') || el.getAttribute('data-ux-swipe') === 'usage';
    var reduced = false;
    try { reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}

    function reset() {
      tracking = false; decided = false; isHorizontal = false; moved = false;
      if (!reduced) el.style.transform = '';
    }

    el.addEventListener('touchstart', function (ev) {
      if (ev.touches.length !== 1) { reset(); return; }
      if (isInteractive(ev.target)) return; // let menu/buttons work
      var t = ev.touches[0];
      startX = t.clientX; startY = t.clientY;
      tracking = true; decided = false; isHorizontal = false; moved = false;
    }, { passive: true });

    el.addEventListener('touchmove', function (ev) {
      if (!tracking) return;
      var t = ev.touches[0];
      if (t.clientX == null) return;
      var dx = t.clientX - startX;
      var dy = t.clientY - startY;
      if (!decided) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        decided = true;
        isHorizontal = Math.abs(dx) > 1.5 * Math.abs(dy);
      }
      if (!isHorizontal) return;
      moved = true;
      if (!reduced) {
        var clamped = Math.max(-90, Math.min(90, dx));
        el.style.transform = 'translateX(' + clamped + 'px)';
      }
    }, { passive: true });

    el.addEventListener('touchend', function (ev) {
      if (!tracking) { return; }
      var t = (ev.changedTouches && ev.changedTouches[0]) || null;
      var dx = t ? t.clientX - startX : 0;
      var dy = t ? t.clientY - startY : 0;
      var horizontal = isHorizontal && Math.abs(dx) > 1.5 * Math.abs(dy);
      var didSwipe = horizontal && Math.abs(dx) > 70;
      tracking = false;
      if (!reduced) el.style.transform = '';
      if (didSwipe) {
        moved = true;
        suppressClickUntil = Date.now() + 450;
        if (isUsage) {
          if (dx > 0) {
            var date = el.getAttribute('data-ux-date') || todayStr(ctx);
            try { Promise.resolve(ctx.note(p, date)); } catch (e) {}
          } else {
            var y = el.getAttribute('data-ux-yesterday') || yesterdayStr(ctx);
            try { Promise.resolve(ctx.log(p, y)); } catch (e) {}
          }
        } else {
          try { ctx.pin(p); } catch (e) {}
        }
      }
    }, { passive: true });

    el.addEventListener('touchcancel', function () {
      reset();
    }, { passive: true });
  }

  function bind(root, ctx) {
    if (!root || !ctx) return;
    injectStyle();
    ensureGlobalListeners();

    var els = root.querySelectorAll ? root.querySelectorAll('[data-ux-pen]') : [];
    // Include root itself if it matches.
    if (root.matches && root.matches('[data-ux-pen]')) els = [root].concat(Array.prototype.slice.call(els));

    Array.prototype.forEach.call(els, function (el) {
      if (el.dataset && el.dataset.uxBound === '1') return;
      if (el.dataset) el.dataset.uxBound = '1';
      if (!el.style.touchAction && !el.classList.contains('ux-use-row')) {
        el.style.touchAction = 'pan-y';
      } else if (el.classList.contains('ux-use-row')) {
        el.style.touchAction = 'pan-y';
      }

      var penId = el.getAttribute('data-ux-pen');
      var p = penId ? ctx.find(penId) : null;
      if (!p) {
        // Still bind menu using a minimal pen object if available later.
        p = { id: penId };
      }

      // Menu button
      var menuBtn = el.querySelector('[data-ux-menu]');
      if (menuBtn) {
        if (!menuBtn.getAttribute('type')) menuBtn.setAttribute('type', 'button');
        if (!menuBtn.hasAttribute('aria-label')) {
          menuBtn.setAttribute('aria-label', 'Actions for ' + penTitle(ctx, p));
        }
        menuBtn.addEventListener('click', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          var live = ctx.find(penId) || p;
          openMenu(ctx, el, live);
        });
      }

      attachSwipe(ctx, el, p);
      buildHoverActions(ctx, el, p);
    });
  }

  window.MPUXActions = { bind: bind };
})();
