(function () {
  'use strict';

  var STYLE_ID = 'ux-settings-style';

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var css = [
      '.ux-settings{max-width:680px;margin:0 auto;display:flex;flex-direction:column;gap:18px}',
      '.ux-settings > h1{font-size:22px;margin:0;color:var(--ink)}',
      '.ux-settings-group{font-size:12px;text-transform:uppercase;letter-spacing:.09em;color:var(--ink-3);margin:6px 0 -8px;font-weight:600}',
      '.ux-settings .mc-card{padding:14px 16px;border-radius:14px}',
      '.ux-settings .mc-card h2:first-child{margin-top:0}',
      '.ux-set-row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;padding:4px 0}',
      '.ux-set-row label{font-size:15px;color:var(--ink)}',
      '.ux-set-row input[type="checkbox"]{width:22px;height:22px;flex:0 0 22px;accent-color:var(--accent)}',
      '.ux-set-select{min-height:44px;padding:8px 12px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink);font-size:15px;min-width:140px}',
      '.ux-set-row select{font:inherit}',
      '.ux-demo-note{margin:0;padding:6px 0;color:var(--ink-2);font-size:14px}'
    ].join('');
    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = css;
    document.head.appendChild(s);
  }

  function updateThemeColor() {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    var c = '';
    try { c = getComputedStyle(document.body).backgroundColor; } catch (e) {}
    if (!c || c === 'transparent' || c === 'rgba(0, 0, 0, 0)') {
      var dark = false;
      try {
        var mode = document.documentElement.getAttribute('data-mode') || localStorage.getItem('maker-map-mode') || 'system';
        dark = mode === 'dark' || (mode !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
      } catch (e) {}
      c = dark ? '#12100e' : '#f5ecdd';
    }
    meta.setAttribute('content', c);
  }

  function readMode() {
    try {
      var m = localStorage.getItem('maker-map-mode');
      if (m === 'light' || m === 'dark' || m === 'system') return m;
    } catch (e) {}
    try {
      var dm = document.documentElement.getAttribute('data-mode');
      if (dm === 'light' || dm === 'dark' || dm === 'system') return dm;
    } catch (e) {}
    return 'system';
  }

  function systemDark() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); } catch (e) {}
    return false;
  }

  function applyMode(mode) {
    try { localStorage.setItem('maker-map-mode', mode); } catch (e) {}
    var html = document.documentElement;
    html.setAttribute('data-mode', mode);
    var resolved = mode === 'system' ? (systemDark() ? 'dark' : 'light') : mode;
    if (html.getAttribute('data-family') === 'default' || !html.getAttribute('data-family')) {
      html.setAttribute('data-theme', resolved);
    }
    try {
      if (window.history && window.history.replaceState) {
        var url = new URL(location.href);
        if (url.searchParams && url.searchParams.has('mode')) {
          url.searchParams.delete('mode');
          history.replaceState(history.state, '', url.pathname + (url.searchParams.toString() ? '?' + url.searchParams.toString() : '') + url.hash);
        }
      }
    } catch (e) {}
    updateThemeColor();
  }

  function row(labelText, inputEl) {
    var div = document.createElement('div');
    div.className = 'ux-set-row';
    var label = document.createElement('label');
    label.textContent = labelText;
    div.appendChild(label);
    div.appendChild(inputEl);
    return div;
  }

  function checkbox(pref, labelText, ctx) {
    var input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('aria-label', labelText);
    var current = true;
    try { current = ctx.pref(pref, true); } catch (e) {}
    input.checked = !!current;
    input.addEventListener('change', function () {
      try { ctx.setPref(pref, input.checked); } catch (e) {}
    });
    return row(labelText, input);
  }

  window.MPUXSettings = {
    decorate: function (ctx) {
      injectStyles();
      var root = ctx.root();
      if (!root) return;
      if (root.querySelector('.ux-settings')) return;

      // capture existing settings cards before clearing
      var cards = Array.prototype.slice.call(root.querySelectorAll('.mc-card'));
      root.innerHTML = '';

      var wrap = document.createElement('div');
      wrap.className = 'ux-settings';

      var h1 = document.createElement('h1');
      h1.textContent = 'Settings';
      wrap.appendChild(h1);

      // --- Appearance ---
      var hApp = document.createElement('h2');
      hApp.className = 'ux-settings-group';
      hApp.textContent = 'Appearance';
      wrap.appendChild(hApp);

      var appCard = document.createElement('div');
      appCard.className = 'mc-card';
      var select = document.createElement('select');
      select.className = 'ux-set-select';
      select.setAttribute('aria-label', 'Theme');
      var opts = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']];
      for (var i = 0; i < opts.length; i++) {
        var o = document.createElement('option');
        o.value = opts[i][0];
        o.textContent = opts[i][1];
        select.appendChild(o);
      }
      select.value = readMode();
      select.addEventListener('change', function () { applyMode(select.value); });
      appCard.appendChild(row('Theme', select));
      wrap.appendChild(appCard);

      if (window.MPCurrency && ctx.state && ctx.state.data) {
        var cur = document.createElement('select');
        cur.className = 'ux-set-select';
        cur.id = 'next-currency';
        cur.setAttribute('aria-label', 'Default currency');
        var current = String((ctx.state.data.settings && ctx.state.data.settings['Currency']) || 'USD').toUpperCase();
        window.MPCurrency.CODES.forEach(function (code) {
          var o = document.createElement('option');
          o.value = code;
          o.textContent = code;
          if (code === current) o.selected = true;
          cur.appendChild(o);
        });
        cur.addEventListener('change', function () {
          var code = cur.value;
          var api = typeof ctx.api === "function" ? ctx.api() : ctx.api;
          Promise.resolve(api.setSetting('Currency', code)).then(function () {
            ctx.state.data.settings['Currency'] = code;
            window.MPCurrency.setDefaultCode(code);
            if (ctx.reload) return ctx.reload();
          }).catch(function () {});
        });
        appCard.appendChild(row('Default currency', cur));
        var note = document.createElement('p');
        note.className = 'ux-demo-note';
        note.textContent = 'Totals use this currency. Catalog prices in another currency are converted with free ECB rates when available, and labeled. Amounts you entered keep the currency they were recorded in.';
        appCard.appendChild(note);
      }

      // classify existing cards
      var rotationCard = null, dataCard = null, accountCard = null;
      for (var c = 0; c < cards.length; c++) {
        var card = cards[c];
        var heading = card.querySelector('h2');
        var ht = heading ? (heading.textContent || '').trim().toLowerCase() : '';
        if (ht === 'settings' && !rotationCard) rotationCard = card;
        else if (ht === 'data' && !dataCard) dataCard = card;
        else if (ht === 'account' && !accountCard) accountCard = card;
      }
      // fallback: first card is rotation, second data, third account
      var remaining = cards.filter(function (c) { return c !== rotationCard && c !== dataCard && c !== accountCard; });
      if (!rotationCard && remaining.length) rotationCard = remaining.shift();
      if (!dataCard && remaining.length) dataCard = remaining.shift();
      if (!accountCard && remaining.length) accountCard = remaining.shift();

      // --- Rotation and reminders ---
      if (rotationCard) {
        var hRot = document.createElement('h2');
        hRot.className = 'ux-settings-group';
        hRot.textContent = 'Rotation and reminders';
        wrap.appendChild(hRot);
        var rotHeading = rotationCard.querySelector('h2');
        if (rotHeading && (rotHeading.textContent || '').trim().toLowerCase() === 'settings') {
          rotHeading.parentNode.removeChild(rotHeading);
        }
        wrap.appendChild(rotationCard);
      }

      // --- Fun and recaps ---
      var hFun = document.createElement('h2');
      hFun.className = 'ux-settings-group';
      hFun.textContent = 'Fun and recaps';
      wrap.appendChild(hFun);
      var funCard = document.createElement('div');
      funCard.className = 'mc-card';
      funCard.appendChild(checkbox('weekly', 'Weekly activity', ctx));
      funCard.appendChild(checkbox('recaps', 'Monthly recaps', ctx));
      funCard.appendChild(checkbox('memories', 'Milestones and memories', ctx));
      funCard.appendChild(checkbox('motion', 'Animations and vibration', ctx));
      wrap.appendChild(funCard);

      // --- Dashboard ---
      var hDash = document.createElement('h2');
      hDash.className = 'ux-settings-group';
      hDash.textContent = 'Dashboard';
      wrap.appendChild(hDash);
      var dashCard = document.createElement('div');
      dashCard.className = 'mc-card';
      [['stats','Summary'],['makers','Spent by maker'],['time','Spent over time'],['value','Collection value'],['usage','Usage']].forEach(function (item) {
        var input = document.createElement('input');
        input.type = 'checkbox';
        input.setAttribute('aria-label', item[1]);
        function current() {
          var v = ctx.pref('dashboardSections', null);
          return Array.isArray(v) ? v.slice() : ['stats','makers','time','value','usage'];
        }
        input.checked = current().indexOf(item[0]) >= 0;
        input.addEventListener('change', function () {
          var list = current().filter(function (k) { return k !== item[0]; });
          if (input.checked) list.push(item[0]);
          Promise.resolve(ctx.setPref('dashboardSections', list)).catch(function () {});
        });
        dashCard.appendChild(row(item[1], input));
      });
      wrap.appendChild(dashCard);

      // --- Google Sheet and backup ---
      if (dataCard) {
        var hData = document.createElement('h2');
        hData.className = 'ux-settings-group';
        hData.textContent = 'Google Sheet and backup';
        wrap.appendChild(hData);
        var dataHeading = dataCard.querySelector('h2');
        if (dataHeading && (dataHeading.textContent || '').trim().toLowerCase() === 'data') {
          dataHeading.parentNode.removeChild(dataHeading);
        }
        wrap.appendChild(dataCard);
      }

      // --- Account ---
      var hAcc = document.createElement('h2');
      hAcc.className = 'ux-settings-group';
      hAcc.textContent = 'Account';
      wrap.appendChild(hAcc);
      if (ctx.state && ctx.state.demo) {
        var demoCard = document.createElement('div');
        demoCard.className = 'mc-card';
        var p = document.createElement('p');
        p.className = 'ux-demo-note';
        p.textContent = "You're viewing demo data.";
        demoCard.appendChild(p);
        wrap.appendChild(demoCard);
      } else if (accountCard) {
        var accHeading = accountCard.querySelector('h2');
        if (accHeading && (accHeading.textContent || '').trim().toLowerCase() === 'account') {
          accHeading.parentNode.removeChild(accHeading);
        }
        wrap.appendChild(accountCard);
      }

      root.appendChild(wrap);
    }
  };
})();
