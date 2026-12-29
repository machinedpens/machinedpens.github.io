(function () {
  'use strict';

  var SCOPE = 'https://www.googleapis.com/auth/drive.file';
  var SHEET_NAME = 'Machined Pens – My Collection';
  var FOLDER_NAME = 'Machined Pens – Collection Photos';
  var LS_IDS = 'mp-collection-ids';
  var EPOCH = Date.UTC(1899, 11, 30);
  var TABS = ['Dashboard', 'Pens', 'Transactions', 'Usage', 'Wishlist', 'Snapshots', 'Settings'];

  var TOKEN = null;      // { accessToken, expiresAt }
  var TOKEN_CLIENT = null;
  var GIS_PROMISE = null;
  var BLOB_URLS = {};    // fileId -> object URL

  /* ------------------------------------------------------------------ */
  /* Configuration                                                       */
  /* ------------------------------------------------------------------ */

  function config() {
    return window.MP_COLLECTION_CONFIG || {};
  }

  function isConfigured() {
    var c = config();
    return !!(c.clientId && String(c.clientId).trim());
  }

  /* ------------------------------------------------------------------ */
  /* Errors                                                              */
  /* ------------------------------------------------------------------ */

  function makeError(message, code, status) {
    var e = new Error(message);
    if (code) e.code = code;
    if (status) e.status = status;
    return e;
  }

  function friendlyStatus(status) {
    if (status === 400) return 'Google rejected that request.';
    if (status === 401) return 'Sign in again to continue.';
    if (status === 403) return "Google Drive didn't allow that. Check your account or permissions.";
    if (status === 404) return 'That file was not found in your Drive.';
    if (status === 429) return 'Too many requests. Try again in a moment.';
    if (status >= 500) return 'Google is having a problem. Try again shortly.';
    return 'Something went wrong talking to Google.';
  }

  function parseError(status, bodyText) {
    var detail = '';
    try {
      var j = JSON.parse(bodyText || '{}');
      if (j.error) {
        if (typeof j.error === 'string') detail = j.error;
        else detail = j.error.message || '';
      }
    } catch (e) { /* ignore */ }
    var msg = friendlyStatus(status);
    return makeError(detail ? msg + ' (' + detail + ')' : msg, 'http', status);
  }

  /* ------------------------------------------------------------------ */
  /* Auth (Google Identity Services token client)                        */
  /* ------------------------------------------------------------------ */

  function loadGis() {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) {
      return Promise.resolve();
    }
    if (GIS_PROMISE) return GIS_PROMISE;
    GIS_PROMISE = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = function () {
        if (window.google && window.google.accounts && window.google.accounts.oauth2) resolve();
        else {
          GIS_PROMISE = null;
          script.remove();
          reject(makeError('Google sign-in failed to load.', 'auth'));
        }
      };
      script.onerror = function () {
        GIS_PROMISE = null;
        script.remove();
        reject(makeError('Google sign-in failed to load. Check your connection.', 'offline'));
      };
      document.head.appendChild(script);
    });
    return GIS_PROMISE;
  }

  function ensureTokenClient() {
    if (TOKEN_CLIENT) return Promise.resolve(TOKEN_CLIENT);
    if (!isConfigured()) {
      return Promise.reject(makeError("Google sign-in isn't set up yet.", 'config'));
    }
    return loadGis().then(function () {
      if (TOKEN_CLIENT) return TOKEN_CLIENT;
      return new Promise(function (resolve, reject) {
        try {
          TOKEN_CLIENT = window.google.accounts.oauth2.initTokenClient({
            client_id: String(config().clientId).trim(),
            scope: SCOPE,
            callback: function () { /* replaced per-request below */ }
          });
          resolve(TOKEN_CLIENT);
        } catch (e) {
          reject(makeError('Google sign-in failed to load.', 'auth'));
        }
      });
    });
  }

  var AUTH_PENDING = null;
  var NEED_CONSENT = false;

  function requestToken(promptValue) {
    if (AUTH_PENDING) return AUTH_PENDING;

    function launch(client) {
      return new Promise(function (resolve, reject) {
        var settled = false;
        function finish(err, value) {
          if (settled) return;
          settled = true;
          if (err) reject(err);
          else resolve(value);
        }
        client.callback = function (resp) {
          if (settled) return;
          if (resp && resp.access_token) {
            var granted = resp.scope === undefined ? [SCOPE] : String(resp.scope).split(' ');
            if (granted.indexOf(SCOPE) < 0) {
              TOKEN = null;
              NEED_CONSENT = true;
              finish(makeError('Allow access to the collection files in Google Drive to continue.', 'auth'));
              return;
            }
            var expiresIn = Number(resp.expires_in) || 3600;
            NEED_CONSENT = false;
            TOKEN = {
              accessToken: resp.access_token,
              expiresAt: Date.now() + (expiresIn * 1000) - 30000
            };
            finish(null, TOKEN);
          } else if (resp && resp.error) {
            var code = resp.error === 'access_denied' ? 'cancelled' : 'auth';
            finish(makeError(resp.error === 'access_denied' ? 'Google sign-in was cancelled or access was denied.' : (resp.error_description || 'Sign in was cancelled or failed.'), code));
          } else {
            finish(makeError('Sign in was cancelled or failed.', 'auth'));
          }
        };
        client.error_callback = function (err) {
          var type = err && err.type;
          var msg = type === 'popup_failed_to_open'
            ? 'The Google sign-in window was blocked. Allow pop-ups for this site and try again.'
            : type === 'popup_closed'
              ? 'The Google sign-in window was closed. Try again.'
              : 'Sign in failed. Try again.';
          finish(makeError(msg, type === 'popup_closed' ? 'cancelled' : 'auth'));
        };
        try {
          client.requestAccessToken({ prompt: NEED_CONSENT ? 'consent' : (promptValue || '') });
        } catch (e) {
          finish(makeError('Sign in failed. Try again.', 'auth'));
        }
      });
    }

    // Open the popup synchronously when the library is already loaded, preserving the user gesture.
    var p = TOKEN_CLIENT ? launch(TOKEN_CLIENT) : ensureTokenClient().then(launch);
    AUTH_PENDING = p;
    function clear() { if (AUTH_PENDING === p) AUTH_PENDING = null; }
    p.then(clear, clear);
    return p;
  }

  function prepareSignIn() {
    if (!isConfigured()) return Promise.resolve();
    return ensureTokenClient().then(function () {}, function () { /* retry when the user clicks */ });
  }

  function signIn() {
    // Must be invoked directly from a user gesture.
    return requestToken('');
  }

  function refreshAfter401(usedToken) {
    // Another concurrent request may already have refreshed the token.
    if (TOKEN && TOKEN.accessToken !== usedToken && TOKEN.expiresAt > Date.now()) {
      return Promise.resolve(TOKEN.accessToken);
    }
    TOKEN = null;
    return requestToken('').catch(function () {
      throw makeError('Sign in again to continue.', 'auth');
    });
  }

  function signOut() {
    var token = TOKEN && TOKEN.accessToken;
    TOKEN = null;
    // Clear cached photo object URLs to release memory.
    Object.keys(BLOB_URLS).forEach(function (id) {
      try { URL.revokeObjectURL(BLOB_URLS[id]); } catch (e) { /* ignore */ }
    });
    BLOB_URLS = {};
    if (!token) return Promise.resolve();
    var url = 'https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(token);
    return fetch(url, { method: 'POST' }).catch(function () { /* best effort */ });
  }

  function isSignedIn() {
    return !!(TOKEN && TOKEN.accessToken && TOKEN.expiresAt > Date.now());
  }

  function currentToken() {
    if (TOKEN && TOKEN.expiresAt > Date.now()) return Promise.resolve(TOKEN.accessToken);
    return Promise.reject(makeError('Sign in again to continue.', 'auth'));
  }

  /* ------------------------------------------------------------------ */
  /* Low-level REST helpers (Drive v3 / Sheets v4)                       */
  /* ------------------------------------------------------------------ */

  function apiFetch(url, options, retried) {
    options = options || {};
    return currentToken().then(function (token) {
      var headers = Object.assign({}, options.headers || {});
      headers.Authorization = 'Bearer ' + token;
      var init = Object.assign({}, options, { headers: headers });
      function send(attempt) {
        var h = Object.assign({}, options.headers || {});
        // Use the current token if an earlier retry refreshed it.
        h.Authorization = 'Bearer ' + (TOKEN && attempt > 0 ? TOKEN.accessToken : token);
        var sentToken = h.Authorization.slice(7);
        return fetch(url, Object.assign({}, init, { headers: h })).then(function (resp) {
          if (resp.status === 401) {
            if (retried) return resp;
            return refreshAfter401(sentToken).then(function () {
              return apiFetch(url, options, true);
            });
          }
          // 429 means Google rejected the request before applying it.
          if (resp.status === 429 && attempt < 2) {
            return new Promise(function (resolve) {
              setTimeout(resolve, (attempt + 1) * 1500 + Math.floor(Math.random() * 500));
            }).then(function () { return send(attempt + 1); });
          }
          return resp;
        }, function () {
          throw makeError("You're offline. Changes can't be saved right now.", 'offline');
        });
      }
      return send(0);
    });
  }

  function apiJson(method, url, body) {
    var headers = { 'Content-Type': 'application/json' };
    var options = { method: method, headers: headers };
    if (body !== undefined) options.body = JSON.stringify(body);
    return apiFetch(url, options).then(function (resp) {
      return resp.text().then(function (text) {
        if (!resp.ok) throw parseError(resp.status, text);
        return text ? JSON.parse(text) : {};
      });
    });
  }

  // Google repeated query parameters must appear as separate key=value pairs.
  function queryString(query) {
    var params = new URLSearchParams();
    Object.keys(query).forEach(function (key) {
      var value = query[key];
      if (value === undefined || value === null) return;
      if (Array.isArray(value)) {
        value.forEach(function (item) { params.append(key, String(item)); });
      } else {
        params.append(key, String(value));
      }
    });
    return params.toString();
  }

  function driveUrl(path, query) {
    var url = 'https://www.googleapis.com/drive/v3/' + path;
    if (query) url += '?' + queryString(query);
    return url;
  }

  function sheetsUrl(path, query) {
    var url = 'https://sheets.googleapis.com/v4/' + path;
    if (query) url += '?' + queryString(query);
    return url;
  }

  /* ------------------------------------------------------------------ */
  /* localStorage ids                                                    */
  /* ------------------------------------------------------------------ */

  function readIds() {
    try {
      var raw = localStorage.getItem(LS_IDS);
      if (!raw) return null;
      var obj = JSON.parse(raw);
      if (obj && (obj.sheetId || obj.folderId)) return obj;
    } catch (e) { /* ignore */ }
    return null;
  }

  function writeIds(ids) {
    try { localStorage.setItem(LS_IDS, JSON.stringify(ids)); } catch (e) { /* ignore */ }
  }

  function forgetIds() {
    try { localStorage.removeItem(LS_IDS); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------------ */
  /* Discovery                                                           */
  /* ------------------------------------------------------------------ */

  function fileExists(id) {
    if (!id) return Promise.resolve(false);
    return apiJson('GET', driveUrl('files/' + encodeURIComponent(id), { fields: 'id,trashed' }))
      .then(function (f) { return !!f && !f.trashed; })
      .catch(function (err) {
        if (err.status === 404) return false;
        throw err;
      });
  }

  function findByProperty(value) {
    var q = "appProperties has { key='mpCollection' and value='" + value + "' } and trashed=false";
    return apiJson('GET', driveUrl('files', {
      q: q,
      fields: 'files(id,name,trashed)',
      pageSize: 5
    })).then(function (res) {
      var f = res.files && res.files[0];
      return f ? f.id : null;
    });
  }

  function findCollection() {
    var ids = readIds();
    var sheetCheck = ids && ids.sheetId ? fileExists(ids.sheetId) : Promise.resolve(false);
    var folderCheck = ids && ids.folderId ? fileExists(ids.folderId) : Promise.resolve(false);
    return Promise.all([sheetCheck, folderCheck]).then(function (res) {
      var sheetId = res[0] ? ids.sheetId : null;
      var folderId = res[1] ? ids.folderId : null;
      var pSheet = sheetId ? Promise.resolve(sheetId) : findByProperty('sheet');
      var pFolder = folderId ? Promise.resolve(folderId) : findByProperty('photos');
      return Promise.all([pSheet, pFolder]).then(function (found) {
        var out = { sheetId: found[0], folderId: found[1] };
        if (!out.sheetId && !out.folderId) return null;
        writeIds({ sheetId: out.sheetId || null, folderId: out.folderId || null });
        return out;
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* Workbook creation                                                   */
  /* ------------------------------------------------------------------ */

  var HEADERS = {
    Pens: ['Pen ID', 'Maker', 'Model', 'Variant/Material', 'Material', 'Mechanism',
      'Catalog ID', 'Official Photo URL', 'Photo File IDs', 'Photo Link',
      'Est. Current Value', 'Value Date', 'Condition', 'Storage', 'Notes',
      'Status', 'Acquired', 'Landed Cost', 'Proceeds', 'Realized P/L',
      'Days Used', 'Last Used', 'Days Since Used', 'Cost per Use', 'Rotation'],
    Transactions: ['Txn ID', 'Date', 'Pen ID', 'Type', 'Counterparty/Seller', 'Amount',
      'Shipping', 'Fees/Tax', 'Trade Value', 'Payment Method', 'Trade ID', 'Notes',
      'Line Total', 'Cash Flow'],
    Usage: ['Usage ID', 'Date', 'Pen ID', 'Refill', 'Note'],
    Wishlist: ['Wish ID', 'Maker', 'Model', 'Variant/Material', 'Target Price', 'Priority', 'Link', 'Notes', 'Bought', 'Catalog ID'],
    Snapshots: ['Date', 'Owned Pens', 'Landed Cost', 'Estimated Value', 'Source'],
    Settings: ['Key', 'Value']
  };

  var TYPES = ['Buy', 'Sell', 'Trade Out', 'Trade In', 'Refund', 'Return', 'Upgrade/Part', 'Gift Received', 'Gift Given'];
  var PAYMENTS = ['Credit card', 'Debit card', 'PayPal', 'Venmo', 'Cash', 'Check', 'Trade', 'Other'];
  var PRIORITIES = ['High', 'Medium', 'Low'];
  var MATERIALS = ['Titanium', 'Zirconium', 'Stainless steel', 'Aluminum', 'Copper', 'Brass', 'Bronze', 'Mokume', 'Damascus', 'Carbon fiber', 'Ultem', 'Other'];
  var LAST = 1000;
  var TABLE_ROWS = 60;

  function col(n) {
    var s = '';
    while (n > 0) {
      var r = (n - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function quoteSheet(name) {
    return "'" + name.replace(/'/g, "''") + "'";
  }

  function colToIndex(letter) {
    var n = 0;
    for (var i = 0; i < letter.length; i++) n = n * 26 + (letter.charCodeAt(i) - 64);
    return n - 1;
  }

  // Calculated columns P..Y for one Pens row.
  function pensFormulas(r) {
    var tx = 'Transactions!';
    var status = '=IF($A' + r + '="","",IFERROR(LET(d,SORT(FILTER({' + tx + '$B$2:$B$' + LAST + ',' + tx + '$D$2:$D$' + LAST + '},' +
      tx + '$C$2:$C$' + LAST + '=$A' + r + ',REGEXMATCH(' + tx + '$D$2:$D$' + LAST + ',"^(Sell|Trade Out|Gift Given|Return)$")),1,FALSE),' +
      'SWITCH(INDEX(d,1,2),"Sell","Sold","Trade Out","Traded","Gift Given","Gifted","Return","Returned","Owned")),"Owned"))';
    var acquired = '=IF($A' + r + '="","",IFERROR(MIN(FILTER(' + tx + '$B$2:$B$' + LAST + ',' + tx + '$C$2:$C$' + LAST + '=$A' + r +
      ',REGEXMATCH(' + tx + '$D$2:$D$' + LAST + ',"^(Buy|Trade In|Gift Received)$"),' + tx + '$B$2:$B$' + LAST + '<>"")),""))';
    function sumM(type) { return 'SUMIFS(' + tx + '$M$2:$M$' + LAST + ',' + tx + '$C$2:$C$' + LAST + ',$A' + r + ',' + tx + '$D$2:$D$' + LAST + ',"' + type + '")'; }
    function sumI(type) { return 'SUMIFS(' + tx + '$I$2:$I$' + LAST + ',' + tx + '$C$2:$C$' + LAST + ',$A' + r + ',' + tx + '$D$2:$D$' + LAST + ',"' + type + '")'; }
    var landed = '=IF($A' + r + '="","",' + sumM('Buy') + '+' + sumM('Upgrade/Part') + '+' + sumM('Trade In') + '+' + sumM('Gift Received') +
      '+' + sumI('Trade In') + '-' + sumM('Refund') + '-' + sumM('Return') + ')';
    function proceedsOf(type, withTrade) {
      var parts = [];
      if (withTrade) parts.push(sumI(type));
      parts.push('SUMIFS(' + tx + '$F$2:$F$' + LAST + ',' + tx + '$C$2:$C$' + LAST + ',$A' + r + ',' + tx + '$D$2:$D$' + LAST + ',"' + type + '")');
      parts.push('-SUMIFS(' + tx + '$G$2:$G$' + LAST + ',' + tx + '$C$2:$C$' + LAST + ',$A' + r + ',' + tx + '$D$2:$D$' + LAST + ',"' + type + '")');
      parts.push('-SUMIFS(' + tx + '$H$2:$H$' + LAST + ',' + tx + '$C$2:$C$' + LAST + ',$A' + r + ',' + tx + '$D$2:$D$' + LAST + ',"' + type + '")');
      return parts.join('+').replace(/\+-/g, '-');
    }
    var proceeds = '=IF($A' + r + '="","",' + proceedsOf('Sell', false) + '+' + proceedsOf('Trade Out', true) + ')';
    var realized = '=IF(OR($P' + r + '="Sold",$P' + r + '="Traded"),$S' + r + '-$R' + r + ',"")';
    var daysUsed = '=IF($A' + r + '="","",IFERROR(COUNTUNIQUE(FILTER(Usage!$B$2:$B$' + LAST + ',Usage!$C$2:$C$' + LAST + '=$A' + r + ',Usage!$B$2:$B$' + LAST + '<>"")),0))';
    var lastUsed = '=IF($A' + r + '="","",IFERROR(MAX(FILTER(Usage!$B$2:$B$' + LAST + ',Usage!$C$2:$C$' + LAST + '=$A' + r + ')),""))';
    var daysSince = '=IF($V' + r + '="","",TODAY()-$V' + r + ')';
    var costPerUse = '=IF(OR($U' + r + '="",$U' + r + '=0),"",$R' + r + '/$U' + r + ')';
    var rotation = '=IF(OR($A' + r + '="",$P' + r + '<>"Owned"),"",IF($V' + r + '="","Never logged",IF($W' + r + '>=Settings!$B$2,"Rotate","")))';
    return [status, acquired, landed, proceeds, realized, daysUsed, lastUsed, daysSince, costPerUse, rotation];
  }

  // Calculated columns M..N for one Transactions row.
  function txnFormulas(r) {
    var line = '=IF($A' + r + '="","",N($F' + r + ')+N($G' + r + ')+N($H' + r + '))';
    var cash = '=IF($A' + r + '="","",SWITCH($D' + r + ',' +
      '"Buy",-$M' + r + ',"Upgrade/Part",-$M' + r + ',"Trade In",-$M' + r + ',' +
      '"Sell",N($F' + r + ')-N($G' + r + ')-N($H' + r + '),"Trade Out",N($F' + r + ')-N($G' + r + ')-N($H' + r + '),' +
      '"Refund",$M' + r + ',"Return",$M' + r + ',0))';
    return [line, cash];
  }

  var CREATING = null;
  function createCollection() {
    if (CREATING) return CREATING;
    CREATING = findCollection().then(function (found) {
      var ids = { folderId: found && found.folderId, sheetId: found && found.sheetId };
      var sheetExisted = !!ids.sheetId;
      var folderP = ids.folderId ? Promise.resolve(ids.folderId) : createFolder().then(function (id) {
        ids.folderId = id;
        writeIds(ids);
        return id;
      });
      var sheetP = ids.sheetId ? Promise.resolve(ids.sheetId) : createSpreadsheet().then(function (id) {
        ids.sheetId = id;
        writeIds(ids);
        return id;
      });
      return Promise.all([folderP, sheetP]).then(function () {
        writeIds(ids);
        READY[ids.sheetId] = null;
        return (sheetExisted ? ensureWorkbook(ids.sheetId) : setupWorkbook(ids.sheetId)).then(function () {
          READY[ids.sheetId] = Promise.resolve();
          return ids;
        });
      });
    });
    var current = CREATING;
    function clear() { if (CREATING === current) CREATING = null; }
    current.then(clear, clear);
    return current;
  }

  function createFolder() {
    return apiJson('POST', driveUrl('files', { fields: 'id,name' }), {
      name: FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
      appProperties: { mpCollection: 'photos' }
    }).then(function (f) { return f.id; });
  }

  function createSpreadsheet() {
    return apiJson('POST', driveUrl('files', { fields: 'id,name' }), {
      name: SHEET_NAME,
      mimeType: 'application/vnd.google-apps.spreadsheet',
      appProperties: { mpCollection: 'sheet' }
    }).then(function (f) { return f.id; });
  }

  function getMeta(sheetId) {
    return apiJson('GET', sheetsUrl('spreadsheets/' + sheetId, { fields: 'sheets(properties(sheetId,title,index,gridProperties),charts(chartId),conditionalFormats)' }));
  }

  // Safe to call again: only adds missing tabs, rewrites headers/formulas, skips charts if present.
  function setupWorkbook(sheetId) {
    var base = sheetsUrl('spreadsheets/' + sheetId);
    return getMeta(sheetId).then(function (meta) {
      var titles = (meta.sheets || []).map(function (s) { return s.properties.title; });
      var requests = [];
      if (titles.indexOf('Dashboard') < 0 && meta.sheets && meta.sheets.length === 1 && TABS.indexOf(titles[0]) < 0) {
        requests.push({ updateSheetProperties: { properties: { sheetId: meta.sheets[0].properties.sheetId, title: 'Dashboard' }, fields: 'title' } });
        titles[0] = 'Dashboard';
      }
      TABS.forEach(function (name, i) {
        if (titles.indexOf(name) < 0) {
          requests.push({ addSheet: { properties: { title: name, index: i, gridProperties: { rowCount: LAST, columnCount: name === 'Dashboard' ? 20 : 26 } } } });
        }
      });
      if (!requests.length) return meta;
      return apiJson('POST', base + ':batchUpdate', { requests: requests }).then(function () { return getMeta(sheetId); });
    }).then(function (meta) {
      return apiJson('GET', sheetsUrl('spreadsheets/' + sheetId + '/values/' + encodeURIComponent("'Settings'!A1:G100"), { valueRenderOption: 'FORMULA' }))
        .then(function (res) { return { meta: meta, settings: res.values || [] }; });
    }).then(function (initial) {
      var meta = initial.meta;
      var existingSettings = initial.settings;
      var byTitle = {};
      (meta.sheets || []).forEach(function (s) { byTitle[s.properties.title] = s.properties; });
      var writes = [];
      function put(range, values) { writes.push({ range: range, values: values }); }

      TABS.forEach(function (t) {
        if (t === 'Dashboard' || !HEADERS[t]) return;
        put(quoteSheet(t) + '!A1:' + col(HEADERS[t].length) + '1', [HEADERS[t]]);
      });

      var settings = [['Key', 'Value', '', 'Transaction types', 'Payment methods', 'Priorities', 'Materials'],
        ['Rotation days', 30], ['Currency', 'USD'], ['Monthly snapshot', 'Off'], ['Schema version', 1]];
      var lists = [TYPES, PAYMENTS, PRIORITIES, MATERIALS];
      var maxLen = Math.max.apply(null, lists.map(function (l) { return l.length; }));
      for (var i = 0; i < maxLen; i++) {
        var row = settings[i + 1] ? settings[i + 1].slice() : ['', ''];
        while (row.length < 3) row.push('');
        lists.forEach(function (l) { row.push(l[i] || ''); });
        settings[i + 1] = row;
      }
      if (!existingSettings.length) {
        put("'Settings'!A1:G" + settings.length, settings);
      } else {
        // Preserve any settings already saved in an interrupted setup.
        put("'Settings'!D1:G" + settings.length, settings.map(function (row) { return row.slice(3, 7); }));
      }

      var pens = [], txns = [];
      for (var r = 2; r <= LAST; r++) { pens.push(pensFormulas(r)); txns.push(txnFormulas(r)); }
      put("'Pens'!P2:Y" + LAST, pens);
      put("'Transactions'!M2:N" + LAST, txns);

      // Dashboard summary
      put("'Dashboard'!A1:B12", [
        ['My Collection', ''],
        ['Total spent', '=SUMPRODUCT((REGEXMATCH(Transactions!D2:D1000,"^(Buy|Upgrade/Part|Trade In)$"))*(Transactions!M2:M1000))-SUMPRODUCT((REGEXMATCH(Transactions!D2:D1000,"^(Refund|Return)$"))*(Transactions!M2:M1000))'],
        ['Pens ever owned', '=COUNTA(Pens!A2:A1000)'],
        ['Owned now', '=COUNTIF(Pens!P2:P1000,"Owned")'],
        ['Sold', '=COUNTIF(Pens!P2:P1000,"Sold")'],
        ['Traded', '=COUNTIF(Pens!P2:P1000,"Traded")'],
        ['Gifted', '=COUNTIF(Pens!P2:P1000,"Gifted")'],
        ['Realized P/L', '=SUM(Pens!T2:T1000)'],
        ['Estimated value (owned)', '=SUMIFS(Pens!K2:K1000,Pens!P2:P1000,"Owned")'],
        ['Uses last 30 days', '=SUMPRODUCT((Usage!B2:B1000>=TODAY()-30)*(Usage!B2:B1000<>""))'],
        ['Pens to rotate', '=COUNTIF(Pens!Y2:Y1000,"Rotate")+COUNTIF(Pens!Y2:Y1000,"Never logged")'],
        ['Rotation days', '=Settings!B2']
      ]);

      // Spend by maker: D:E
      put("'Dashboard'!D1:E2", [['Spend by maker', ''], ['Maker', 'Spend']]);
      put("'Dashboard'!D3", [['=IFERROR(SORT(UNIQUE(FILTER(Pens!B2:B1000,Pens!B2:B1000<>""))),"")']]);
      var makerRows = [];
      for (var m = 3; m < 3 + TABLE_ROWS; m++) {
        makerRows.push(['=IF(D' + m + '="","",SUMPRODUCT((IFERROR(VLOOKUP(Transactions!$C$2:$C$1000,Pens!$A$2:$B$1000,2,FALSE),"")=D' + m + ')*(REGEXMATCH(Transactions!$D$2:$D$1000,"^(Buy|Upgrade/Part|Trade In)$"))*(Transactions!$M$2:$M$1000))-SUMPRODUCT((IFERROR(VLOOKUP(Transactions!$C$2:$C$1000,Pens!$A$2:$B$1000,2,FALSE),"")=D' + m + ')*(REGEXMATCH(Transactions!$D$2:$D$1000,"^(Refund|Return)$"))*(Transactions!$M$2:$M$1000)))']);
      }
      put("'Dashboard'!E3:E" + (2 + TABLE_ROWS), makerRows);

      // Spend by month: G:H
      put("'Dashboard'!G1:H2", [['Spend by month', ''], ['Month', 'Spend']]);
      put("'Dashboard'!G3", [["=IFERROR(QUERY({ARRAYFORMULA(IF(Transactions!B2:B1000=\"\",\"\",TEXT(Transactions!B2:B1000,\"yyyy-mm\"))),Transactions!M2:M1000,Transactions!D2:D1000},\"select Col1, sum(Col2) where Col1 is not null and (Col3 = 'Buy' or Col3 = 'Upgrade/Part' or Col3 = 'Trade In') group by Col1 order by Col1 label Col1 '', sum(Col2) ''\",0),\"\")"]]);

      // Value vs landed cost by maker (owned): J:L
      put("'Dashboard'!J1:L2", [['Collection value by maker', '', ''], ['Maker', 'Landed cost', 'Estimated value']]);
      put("'Dashboard'!J3", [['=IFERROR(SORT(UNIQUE(FILTER(Pens!B2:B1000,Pens!B2:B1000<>""))),"")']]);
      var valRows = [];
      for (var v = 3; v < 3 + TABLE_ROWS; v++) {
        valRows.push([
          '=IF(J' + v + '="","",SUMIFS(Pens!$R$2:$R$1000,Pens!$B$2:$B$1000,J' + v + ',Pens!$P$2:$P$1000,"Owned"))',
          '=IF(J' + v + '="","",SUMIFS(Pens!$K$2:$K$1000,Pens!$B$2:$B$1000,J' + v + ',Pens!$P$2:$P$1000,"Owned"))'
        ]);
      }
      put("'Dashboard'!K3:L" + (2 + TABLE_ROWS), valRows);

      // Most used pens: N:O
      put("'Dashboard'!N1:O2", [['Most used pens', ''], ['Pen', 'Days used']]);
      put("'Dashboard'!N3", [['=IFERROR(SORT(FILTER({ARRAYFORMULA(Pens!B2:B1000&" "&Pens!C2:C1000),Pens!U2:U1000},Pens!A2:A1000<>""),2,FALSE),"")']]);

      // Snapshots: Q:R
      put("'Dashboard'!Q1:R2", [['Value snapshots', ''], ['Date', 'Estimated value']]);
      put("'Dashboard'!Q3", [['=IFERROR(FILTER({Snapshots!A2:A1000,Snapshots!D2:D1000},Snapshots!A2:A1000<>""),"")']]);

      return apiJson('POST', base + '/values:batchUpdate', { valueInputOption: 'USER_ENTERED', data: writes })
        .then(function () { return applyFormattingAndValidation(sheetId, byTitle, meta); })
        .then(function () {
          var hasCharts = (meta.sheets || []).some(function (s) { return s.properties.title === 'Dashboard' && s.charts && s.charts.length; });
          if (hasCharts) return null;
          return addCharts(sheetId, byTitle);
        })
        .then(function () {
          var rows = existingSettings.length ? existingSettings : settings;
          for (var i = 1; i < rows.length; i++) {
            if (rows[i] && rows[i][0] === 'Schema version') {
              return batchWrite(sheetId, [{ range: "'Settings'!B" + (i + 1), values: [[2]] }], 'RAW');
            }
          }
          return null;
        });
    });
  }

  function dashboardTableFormats(dashId) {
    function f(r1, r2, c1, c2, type, pattern) {
      return { repeatCell: {
        range: { sheetId: dashId, startRowIndex: r1, endRowIndex: r2, startColumnIndex: c1, endColumnIndex: c2 },
        cell: { userEnteredFormat: { numberFormat: { type: type, pattern: pattern } } },
        fields: 'userEnteredFormat.numberFormat'
      } };
    }
    return [
      f(2, 7, 1, 2, 'NUMBER', '#,##0'),
      f(9, 12, 1, 2, 'NUMBER', '#,##0'),
      f(2, 2 + TABLE_ROWS, 4, 5, 'CURRENCY', '$#,##0.00'),
      f(2, 121 + 1, 7, 8, 'CURRENCY', '$#,##0.00'),
      f(2, 2 + TABLE_ROWS, 10, 12, 'CURRENCY', '$#,##0.00'),
      f(2, 500, 14, 15, 'NUMBER', '#,##0'),
      f(2, 500, 16, 17, 'DATE', 'yyyy-mm-dd'),
      f(2, 500, 17, 18, 'CURRENCY', '$#,##0.00')
    ];
  }

  function applyFormattingAndValidation(sheetId, byTitle, meta) {
    var base = sheetsUrl('spreadsheets/' + sheetId);
    var requests = [];
    function sid(t) { return byTitle[t].sheetId; }
    var header = { red: 0.953, green: 0.914, blue: 0.843 };

    TABS.forEach(function (t) {
      var width = t === 'Dashboard' ? 18 : HEADERS[t].length;
      requests.push({ repeatCell: {
        range: { sheetId: sid(t), startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: width },
        cell: { userEnteredFormat: { textFormat: { bold: true }, backgroundColor: header } },
        fields: 'userEnteredFormat(textFormat,backgroundColor)'
      } });
    });
    ['Pens', 'Transactions', 'Usage', 'Wishlist', 'Snapshots', 'Settings'].forEach(function (t) {
      requests.push({ updateSheetProperties: { properties: { sheetId: sid(t), gridProperties: { frozenRowCount: 1 } }, fields: 'gridProperties.frozenRowCount' } });
    });
    // Shade calculated columns so people know not to type there.
    var shade = { red: 0.97, green: 0.96, blue: 0.94 };
    requests.push({ repeatCell: { range: { sheetId: sid('Pens'), startRowIndex: 1, endRowIndex: LAST, startColumnIndex: 15, endColumnIndex: 25 },
      cell: { userEnteredFormat: { backgroundColor: shade } }, fields: 'userEnteredFormat.backgroundColor' } });
    requests.push({ repeatCell: { range: { sheetId: sid('Transactions'), startRowIndex: 1, endRowIndex: LAST, startColumnIndex: 12, endColumnIndex: 14 },
      cell: { userEnteredFormat: { backgroundColor: shade } }, fields: 'userEnteredFormat.backgroundColor' } });

    function widths(title, list) {
      list.forEach(function (w, i) {
        requests.push({ updateDimensionProperties: { range: { sheetId: sid(title), dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 }, properties: { pixelSize: w }, fields: 'pixelSize' } });
      });
    }
    widths('Dashboard', [190, 120]);
    widths('Pens', [70, 130, 160, 160, 120, 110, 150, 200, 200, 200, 110, 100, 100, 110, 220, 90, 100, 100, 100, 100, 80, 100, 100, 100, 100]);
    widths('Transactions', [80, 100, 70, 110, 160, 90, 80, 80, 90, 120, 80, 220, 90, 90]);

    function fmt(title, letter, type, pattern) {
      requests.push({ repeatCell: {
        range: { sheetId: sid(title), startRowIndex: 1, endRowIndex: LAST, startColumnIndex: colToIndex(letter), endColumnIndex: colToIndex(letter) + 1 },
        cell: { userEnteredFormat: { numberFormat: { type: type, pattern: pattern } } },
        fields: 'userEnteredFormat.numberFormat'
      } });
    }
    ['K', 'R', 'S', 'T', 'X'].forEach(function (c) { fmt('Pens', c, 'CURRENCY', '$#,##0.00'); });
    ['F', 'G', 'H', 'I', 'M', 'N'].forEach(function (c) { fmt('Transactions', c, 'CURRENCY', '$#,##0.00'); });
    fmt('Wishlist', 'E', 'CURRENCY', '$#,##0.00');
    fmt('Snapshots', 'C', 'CURRENCY', '$#,##0.00');
    fmt('Snapshots', 'D', 'CURRENCY', '$#,##0.00');
    [['Pens', 'L'], ['Pens', 'Q'], ['Pens', 'V'], ['Transactions', 'B'], ['Usage', 'B'], ['Snapshots', 'A']].forEach(function (p) { fmt(p[0], p[1], 'DATE', 'yyyy-mm-dd'); });
    requests.push({ repeatCell: { range: { sheetId: sid('Dashboard'), startRowIndex: 1, endRowIndex: 9, startColumnIndex: 1, endColumnIndex: 2 },
      cell: { userEnteredFormat: { numberFormat: { type: 'NUMBER', pattern: '#,##0' } } }, fields: 'userEnteredFormat.numberFormat' } });
    [1, 7, 8].forEach(function (rowIdx) {
      requests.push({ repeatCell: { range: { sheetId: sid('Dashboard'), startRowIndex: rowIdx, endRowIndex: rowIdx + 1, startColumnIndex: 1, endColumnIndex: 2 },
        cell: { userEnteredFormat: { numberFormat: { type: 'CURRENCY', pattern: '$#,##0.00' } } }, fields: 'userEnteredFormat.numberFormat' } });
    });

    function dropdownRange(title, letter, range) {
      requests.push({ setDataValidation: {
        range: { sheetId: sid(title), startRowIndex: 1, endRowIndex: LAST, startColumnIndex: colToIndex(letter), endColumnIndex: colToIndex(letter) + 1 },
        rule: { condition: { type: 'ONE_OF_RANGE', values: [{ userEnteredValue: range }] }, showCustomUi: true, strict: false }
      } });
    }
    dropdownRange('Transactions', 'D', '=Settings!$D$2:$D$' + (1 + TYPES.length));
    dropdownRange('Transactions', 'J', '=Settings!$E$2:$E$' + (1 + PAYMENTS.length));
    dropdownRange('Transactions', 'C', '=Pens!$A$2:$A$' + LAST);
    dropdownRange('Usage', 'C', '=Pens!$A$2:$A$' + LAST);
    dropdownRange('Wishlist', 'F', '=Settings!$F$2:$F$' + (1 + PRIORITIES.length));
    dropdownRange('Pens', 'E', '=Settings!$G$2:$G$' + (1 + MATERIALS.length));

    var hasConditional = ((meta && meta.sheets) || []).some(function (sh) {
      return sh.properties.title === 'Pens' && sh.conditionalFormats && sh.conditionalFormats.length;
    });
    function cond(title, letter, formula, bg) {
      if (hasConditional) return;
      var c = colToIndex(letter);
      requests.push({ addConditionalFormatRule: { index: 0, rule: {
        ranges: [{ sheetId: sid(title), startRowIndex: 1, endRowIndex: LAST, startColumnIndex: c, endColumnIndex: c + 1 }],
        booleanRule: { condition: { type: 'CUSTOM_FORMULA', values: [{ userEnteredValue: formula }] }, format: { backgroundColor: bg } }
      } } });
    }
    cond('Pens', 'P', '=$P2="Owned"', { red: 0.85, green: 0.94, blue: 0.85 });
    cond('Pens', 'P', '=$P2="Sold"', { red: 0.96, green: 0.9, blue: 0.8 });
    cond('Pens', 'P', '=$P2="Traded"', { red: 0.87, green: 0.9, blue: 0.97 });
    cond('Pens', 'P', '=$P2="Gifted"', { red: 0.95, green: 0.86, blue: 0.94 });
    cond('Pens', 'T', '=AND(ISNUMBER($T2),$T2<0)', { red: 0.98, green: 0.86, blue: 0.86 });
    cond('Pens', 'T', '=AND(ISNUMBER($T2),$T2>0)', { red: 0.85, green: 0.95, blue: 0.86 });
    cond('Pens', 'Y', '=$Y2="Rotate"', { red: 1, green: 0.93, blue: 0.75 });
    cond('Pens', 'Y', '=$Y2="Never logged"', { red: 0.95, green: 0.93, blue: 0.88 });
    requests = requests.concat(dashboardTableFormats(sid('Dashboard')));

    return apiJson('POST', base + ':batchUpdate', { requests: requests });
  }

  function addCharts(sheetId, byTitle) {
    var dash = byTitle['Dashboard'].sheetId;
    function src(r1, r2, c1, c2) { return { sources: [{ sheetId: dash, startRowIndex: r1, endRowIndex: r2, startColumnIndex: c1, endColumnIndex: c2 }] }; }
    function chart(title, type, domain, series, row, colIdx, stacked) {
      return { addChart: { chart: {
        spec: { title: title, basicChart: {
          chartType: type, legendPosition: series.length > 1 ? 'BOTTOM_LEGEND' : 'NO_LEGEND',
          headerCount: 1,
          domains: [{ domain: { sourceRange: domain } }],
          series: series.map(function (s) { return { series: { sourceRange: s }, targetAxis: type === 'BAR' ? 'BOTTOM_AXIS' : 'LEFT_AXIS' }; })
        } },
        position: { overlayPosition: { anchorCell: { sheetId: dash, rowIndex: row, columnIndex: colIdx }, widthPixels: 520, heightPixels: 320 } }
      } } };
    }
    var end = 2 + TABLE_ROWS;
    var requests = [
      chart('Spend by maker', 'BAR', src(1, end, 3, 4), [src(1, end, 4, 5)], 14, 0),
      chart('Spend by month', 'COLUMN', src(1, 122, 6, 7), [src(1, 122, 7, 8)], 14, 6),
      chart('Collection value by maker (owned)', 'COLUMN', src(1, end, 9, 10), [src(1, end, 10, 11), src(1, end, 11, 12)], 32, 0),
      chart('Most used pens', 'BAR', src(1, 22, 13, 14), [src(1, 22, 14, 15)], 32, 6),
      chart('Collection value over time', 'LINE', src(1, 500, 16, 17), [src(1, 500, 17, 18)], 50, 0)
    ];
    return apiJson('POST', sheetsUrl('spreadsheets/' + sheetId) + ':batchUpdate', { requests: requests });
  }

  /* ------------------------------------------------------------------ */
  /* Data access                                                         */
  /* ------------------------------------------------------------------ */

  function getSheetId() {
    var ids = readIds();
    if (ids && ids.sheetId) return ids.sheetId;
    throw makeError('No collection found.', 'collection');
  }

  function serialToDate(serial) {
    var ms = EPOCH + serial * 86400000;
    var d = new Date(ms);
    return d.toISOString().slice(0, 10);
  }

  function toDateString(val) {
    if (val === null || val === undefined || val === '') return '';
    if (typeof val === 'number' && isFinite(val)) {
      // Google Sheets serial number
      return serialToDate(val);
    }
    var s = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    // Try to parse common formats
    if (/^\d+(\.\d+)?$/.test(s)) {
      var n = Number(s);
      if (n > 10000 && n < 80000) return serialToDate(n);
    }
    var d = new Date(s);
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    return s;
  }

  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }

  var READY = {};

  function batchGet(sheetId, ranges, render) {
    return apiJson('GET', sheetsUrl('spreadsheets/' + sheetId + '/values:batchGet', {
      ranges: ranges,
      valueRenderOption: render || 'UNFORMATTED_VALUE',
      dateTimeRenderOption: 'SERIAL_NUMBER'
    })).then(function (res) {
      var vr = res.valueRanges || [];
      return ranges.map(function (_, i) { return (vr[i] && vr[i].values) || []; });
    });
  }

  function batchWrite(sheetId, data, inputOption) {
    if (!data.length) return Promise.resolve({});
    return apiJson('POST', sheetsUrl('spreadsheets/' + sheetId) + '/values:batchUpdate', {
      valueInputOption: inputOption || 'USER_ENTERED',
      data: data
    });
  }

  function cell(rows, r, c) {
    var row = rows[r] || [];
    return row[c || 0] === undefined ? '' : row[c || 0];
  }

  function previousAcquiredFormula(r) {
    return pensFormulas(r)[1].replace(',Transactions!$B$2:$B$' + LAST + '<>""','');
  }
  function oldAcquiredFormula(r) {
    var f = previousAcquiredFormula(r);
    return f.slice(0, -1);
  }

  // Check an existing workbook once per page load. Repair only missing or known
  // broken setup, preserving user data, settings, custom formulas and charts.
  function ensureWorkbook(sheetId) {
    if (READY[sheetId]) return READY[sheetId];
    var p = getMeta(sheetId).then(function (meta) {
      var byTitle = {};
      (meta.sheets || []).forEach(function (sh) { byTitle[sh.properties.title] = sh.properties; });
      var missing = TABS.filter(function (t) { return !byTitle[t]; });

      if (missing.length) {
        // A new or interrupted workbook has no collection data. Inspect every
        // existing tab before restarting setup so user-created content is safe.
        var existing = (meta.sheets || []).map(function (sh) { return quoteSheet(sh.properties.title) + '!A1:O' + LAST; });
        return batchGet(sheetId, existing, 'FORMULA').then(function (tabs) {
          var initialized = false;
          tabs.forEach(function (rows, i) {
            var title = meta.sheets[i].properties.title;
            rows.forEach(function (row, r) {
              if (!row || !row.some(function (v) { return v !== ''; })) return;
              // Settings and headers created by setup are not collection data.
              if (title === 'Settings') return;
              if (r === 0 && HEADERS[title] && row[0] === HEADERS[title][0]) return;
              if (title === 'Dashboard') return;
              initialized = true;
            });
          });
          if (initialized) {
            throw makeError('Your collection sheet is missing these tabs: ' + missing.join(', ') + '. Restore the original tab names and try again.', 'collection');
          }
          return setupWorkbook(sheetId);
        });
      }

      var ranges = TABS.filter(function (t) { return t !== 'Dashboard'; }).map(function (t) {
        return quoteSheet(t) + '!A1:' + col(HEADERS[t].length) + '1';
      });
      ranges.push("'Settings'!A2:B5", "'Pens'!Q2:Q" + LAST, "'Dashboard'!A1", "'Pens'!A2:A" + LAST, "'Transactions'!A2:A" + LAST);
      return batchGet(sheetId, ranges, 'FORMULA').then(function (data) {
        var headerTitles = TABS.filter(function (t) { return t !== 'Dashboard'; });
        var n = headerTitles.length;
        var settings = data[n], acquired = data[n + 1], dashboard = data[n + 2];
        var penHeader = data[headerTitles.indexOf('Pens')];

        // Setup never reached its first data write.
        if (!cell(penHeader, 0) && !cell(dashboard, 0)) {
          var editable = headerTitles.filter(function (t) { return t !== 'Settings'; });
          var lastCols = { Pens: 'O', Transactions: 'L', Usage: 'E', Wishlist: 'J', Snapshots: 'E' };
          return batchGet(sheetId, editable.map(function (t) { return quoteSheet(t) + '!' + 'A2:' + lastCols[t] + LAST; }), 'FORMULA')
            .then(function (content) {
              if (content.some(function (rows) { return rows.length > 0; })) {
                throw makeError('Your collection sheet is missing its headers. Restore them and try again.', 'collection');
              }
              return setupWorkbook(sheetId);
            });
        }

        var writes = [];
        var formats = [];
        var dashId = byTitle.Dashboard.sheetId;

        // Add headers that are blank. Never replace a header the user wrote.
        headerTitles.forEach(function (t, i) {
          var row = data[i][0] || [];
          HEADERS[t].forEach(function (h, c) {
            if (row[c] === undefined || row[c] === '') {
              writes.push({ range: quoteSheet(t) + '!' + col(c + 1) + '1', values: [[h]] });
              formats.push({ repeatCell: {
                range: { sheetId: byTitle[t].sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: c, endColumnIndex: c + 1 },
                cell: { userEnteredFormat: { textFormat: { bold: true }, backgroundColor: { red: 0.953, green: 0.914, blue: 0.843 } } },
                fields: 'userEnteredFormat(textFormat,backgroundColor)'
              } });
            }
          });
        });

        var changed = false;
        var q = [];
        for (var r = 2; r <= LAST; r++) {
          var current = cell(acquired, r - 2);
          if (current === oldAcquiredFormula(r) || current === previousAcquiredFormula(r) || current === '') {
            q.push([pensFormulas(r)[1]]);
            changed = true;
          } else {
            // null leaves the existing cell unchanged.
            q.push([null]);
          }
        }
        if (changed) writes.push({ range: "'Pens'!Q2:Q" + LAST, values: q });

        var version = '';
        settings.forEach(function (row) { if (row[0] === 'Schema version') version = row[1]; });
        var upgrade = Number(version || 0) < 2;
        var chain = Promise.resolve();

        if (upgrade) {
          formats = formats.concat(dashboardTableFormats(dashId));

          // Recover a setup that stopped after writing headers but before all formulas.
          var calcRanges = ["'Pens'!P2:Y" + LAST, "'Transactions'!M2:N" + LAST, "'Dashboard'!A1:R" + (2 + TABLE_ROWS)];
          chain = batchGet(sheetId, calcRanges, 'FORMULA').then(function (calc) {
            function fillMissing(sheet, startCol, rows, generator, skipCols) {
              for (var r = 2; r <= LAST; r++) {
                var existingRow = rows[r - 2] || [];
                var formulas = generator(r);
                var repair = formulas.some(function (_, c) {
                  return skipCols.indexOf(c) < 0 && (existingRow[c] === undefined || existingRow[c] === '');
                });
                if (!repair) continue;
                formulas.forEach(function (formula, c) {
                  if (skipCols.indexOf(c) >= 0) return;
                  if (existingRow[c] === undefined || existingRow[c] === '') {
                    writes.push({ partial: sheet + ':' + c, row: r, formula: formula });
                  }
                });
              }
            }
            fillMissing('Pens', 15, calc[0], pensFormulas, [1]);
            fillMissing('Transactions', 12, calc[1], txnFormulas, []);
            // Compress individual missing cells into column ranges.
            var groups = {};
            writes = writes.filter(function (w) {
              if (!w.partial) return true;
              (groups[w.partial] = groups[w.partial] || {})[w.row] = w.formula;
              return false;
            });
            Object.keys(groups).forEach(function (key) {
              var parts = key.split(':');
              var sheet = parts[0], c = Number(parts[1]);
              var letter = col((sheet === 'Pens' ? 15 : 12) + c + 1);
              var values = [];
              for (var r = 2; r <= LAST; r++) values.push([groups[key][r] === undefined ? null : groups[key][r]]);
              writes.push({ range: quoteSheet(sheet) + '!' + letter + '2:' + letter + LAST, values: values });
            });
          });
        }

        return chain.then(function () {
          return batchWrite(sheetId, writes, 'USER_ENTERED');
        }).then(function () {
          if (!formats.length) return null;
          return apiJson('POST', sheetsUrl('spreadsheets/' + sheetId) + ':batchUpdate', { requests: formats });
        }).then(function () {
          if (!upgrade) return null;
          var dashboardSheet = meta.sheets.filter(function (sh) { return sh.properties.title === 'Dashboard'; })[0];
          var pensSheet = meta.sheets.filter(function (sh) { return sh.properties.title === 'Pens'; })[0];
          var hasFormat = pensSheet.conditionalFormats && pensSheet.conditionalFormats.length;
          var hasCharts = dashboardSheet.charts && dashboardSheet.charts.length;

          // Only an interrupted initial setup lacks both formatting and charts.
          var recovery = Promise.resolve();
          if (!hasFormat && !hasCharts) {
            recovery = applyFormattingAndValidation(sheetId, byTitle, meta).then(function () {
              return addCharts(sheetId, byTitle);
            });
          } else if (!hasCharts && !data[n + 3].length && !data[n + 4].length) {
            recovery = addCharts(sheetId, byTitle);
          }
          return recovery;
        }).then(function () {
          if (!upgrade) return null;
          for (var i = 0; i < settings.length; i++) {
            if (settings[i][0] === 'Schema version') {
              return batchWrite(sheetId, [{ range: "'Settings'!B" + (i + 2), values: [[2]] }], 'RAW');
            }
          }
          return null;
        });
      });
    });
    READY[sheetId] = p;
    p.catch(function () { if (READY[sheetId] === p) delete READY[sheetId]; });
    return p;
  }

  function loadAll() {
    var sheetId = getSheetId();
    return ensureWorkbook(sheetId).then(function () { return readAll(sheetId); });
  }

  function readAll(sheetId) {
    var ranges = [
      quoteSheet('Pens') + '!A2:O1000',
      quoteSheet('Transactions') + '!A2:L1000',
      quoteSheet('Usage') + '!A2:E1000',
      quoteSheet('Wishlist') + '!A2:J1000',
      quoteSheet('Snapshots') + '!A2:E1000',
      quoteSheet('Settings') + '!A1:B100'
    ];
    var url = sheetsUrl('spreadsheets/' + sheetId + '/values:batchGet', {
      ranges: ranges,
      valueRenderOption: 'UNFORMATTED_VALUE',
      dateTimeRenderOption: 'SERIAL_NUMBER'
    });
    return apiJson('GET', url).then(function (res) {
      var vr = res.valueRanges || [];
      function getRows(i) { return (vr[i] && vr[i].values) || []; }

      var pens = getRows(0).map(function (r, i) {
        if (!r || !r[0]) return null;
        return {
          row: i + 2,
          id: r[0],
          maker: r[1] || '',
          model: r[2] || '',
          variant: r[3] || '',
          material: r[4] || '',
          mechanism: r[5] || '',
          catalogId: r[6] || '',
          officialPhoto: r[7] || '',
          photoIds: r[8] ? String(r[8]).split(',').map(function (x) { return x.trim(); }).filter(Boolean) : [],
          photoLink: r[9] || '',
          estValue: num(r[10]),
          valueDate: toDateString(r[11]),
          condition: r[12] || '',
          storage: r[13] || '',
          notes: r[14] || ''
        };
      }).filter(Boolean);

      var txns = getRows(1).map(function (r, i) {
        if (!r || !r[0]) return null;
        return {
          row: i + 2,
          id: r[0],
          date: toDateString(r[1]),
          penId: r[2] || '',
          type: r[3] || '',
          counterparty: r[4] || '',
          amount: num(r[5]),
          shipping: num(r[6]),
          fees: num(r[7]),
          tradeValue: num(r[8]),
          payment: r[9] || '',
          tradeId: r[10] || '',
          notes: r[11] || ''
        };
      }).filter(Boolean);

      var usage = getRows(2).map(function (r, i) {
        if (!r || !r[0]) return null;
        return {
          row: i + 2,
          id: r[0],
          date: toDateString(r[1]),
          penId: r[2] || '',
          refill: r[3] || '',
          note: r[4] || ''
        };
      }).filter(Boolean);

      var wishlist = getRows(3).map(function (r, i) {
        if (!r || !r[0]) return null;
        return {
          row: i + 2,
          id: r[0],
          maker: r[1] || '',
          model: r[2] || '',
          variant: r[3] || '',
          targetPrice: num(r[4]),
          priority: r[5] || '',
          link: r[6] || '',
          notes: r[7] || '',
          bought: r[8] || '',
          catalogId: r[9] || ''
        };
      }).filter(Boolean);

      var snapshots = getRows(4).map(function (r, i) {
        if (!r || !r[0]) return null;
        return {
          row: i + 2,
          date: toDateString(r[0]),
          ownedPens: num(r[1]),
          landedCost: num(r[2]),
          estValue: num(r[3]),
          source: r[4] || ''
        };
      }).filter(Boolean);

      var settings = {};
      getRows(5).forEach(function (r) {
        if (r && r[0]) settings[r[0]] = r[1];
      });

      settings.rotationDays = Number(settings['Rotation days']) || 30;
      settings.monthlySnapshot = String(settings['Monthly snapshot'] || 'Off');
      return { pens: pens, txns: txns, usage: usage, wishlist: wishlist, snapshots: snapshots, settings: settings };
    });
  }

  /* ------------------------------------------------------------------ */
  /* Writes                                                              */
  /* ------------------------------------------------------------------ */

  var DATE_COLUMNS = { Pens: ['L'], Transactions: ['B'], Usage: ['B'], Snapshots: ['A'] };

  // Store entered data literally. Dates are written as Sheets serial numbers so
  // they do not depend on the spreadsheet locale.
  function encodeValue(sheet, letter, value) {
    if (value === undefined || value === null) return '';
    if ((DATE_COLUMNS[sheet] || []).indexOf(letter) >= 0 && typeof value === 'string') {
      var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      if (m) return Math.round((Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - EPOCH) / 86400000);
    }
    return value;
  }

  function valuesUpdate(sheetTitle, range, values) {
    var sheetId = getSheetId();
    var start = (range.match(/^[A-Z]+/) || ['A'])[0];
    var startIndex = colToIndex(start);
    var encoded = values.map(function (row) {
      return row.map(function (v, i) { return encodeValue(sheetTitle, col(startIndex + i + 1), v); });
    });
    var url = sheetsUrl('spreadsheets/' + sheetId + '/values/' + encodeURIComponent(quoteSheet(sheetTitle) + '!' + range), {
      valueInputOption: 'RAW'
    });
    return apiJson('PUT', url, { values: encoded });
  }

  function updateFields(sheetTitle, mapping, id, fields, missingMessage) {
    return findRowById(sheetTitle, 'A', id).then(function (row) {
      if (!row) throw makeError(missingMessage, 'notfound');
      var data = [];
      Object.keys(fields || {}).forEach(function (k) {
        var c = mapping[k];
        if (!c) return; // ignore formula and computed columns
        var v = fields[k];
        if (k === 'photoIds' && Array.isArray(v)) v = v.join(',');
        data.push({ range: quoteSheet(sheetTitle) + '!' + c + row, values: [[encodeValue(sheetTitle, c, v)]] });
      });
      return batchWrite(getSheetId(), data, 'RAW').then(function () { return { row: row }; });
    });
  }

  function valuesClear(sheetTitle, range) {
    var sheetId = getSheetId();
    var url = sheetsUrl('spreadsheets/' + sheetId + '/values/' + encodeURIComponent(quoteSheet(sheetTitle) + '!' + range) + ':clear');
    return apiJson('POST', url, {});
  }

  function nextIdFromRows(rows, colIndex, prefix, pad) {
    var max = 0;
    rows.forEach(function (r) {
      if (!r || !r[colIndex]) return;
      var m = String(r[colIndex]).match(/(\d+)$/);
      if (m) max = Math.max(max, Number(m[1]));
    });
    return prefix + String(max + 1).padStart(pad, '0');
  }

  var INPUT_END = { Pens: 'O', Transactions: 'L', Usage: 'E', Wishlist: 'J', Snapshots: 'E' };

  // Find the first completely empty input row, preserving calculated columns.
  function firstEmptyRow(sheetTitle, colLetter) {
    var sheetId = getSheetId();
    var end = INPUT_END[sheetTitle] || colLetter;
    var url = sheetsUrl('spreadsheets/' + sheetId + '/values/' + encodeURIComponent(quoteSheet(sheetTitle) + '!' + colLetter + '2:' + end + LAST));
    return apiJson('GET', url).then(function (res) {
      var rows = res.values || [];
      var i = 0;
      while (i < rows.length && rows[i] && rows[i].some(function (v) { return v !== '' && v !== undefined && v !== null; })) i++;
      if (i + 2 > LAST) throw makeError('The ' + sheetTitle + ' tab is full (999 rows).', 'collection');
      return i + 2;
    });
  }

  function findRowById(sheetTitle, colLetter, id) {
    var sheetId = getSheetId();
    var url = sheetsUrl('spreadsheets/' + sheetId + '/values/' + encodeURIComponent(quoteSheet(sheetTitle) + '!' + colLetter + '2:' + colLetter + '1000'));
    return apiJson('GET', url).then(function (res) {
      var rows = res.values || [];
      for (var i = 0; i < rows.length; i++) {
        if (rows[i] && String(rows[i][0]) === String(id)) return i + 2;
      }
      return null;
    });
  }

  /* Pens */
  function addPen(pen) {
    return firstEmptyRow('Pens', 'A').then(function (row) {
      var r = [
        pen.id || '',
        pen.maker || '',
        pen.model || '',
        pen.variant || '',
        pen.material || '',
        pen.mechanism || '',
        pen.catalogId || '',
        pen.officialPhoto || '',
        Array.isArray(pen.photoIds) ? pen.photoIds.join(',') : (pen.photoIds || ''),
        pen.photoLink || '',
        pen.estValue === undefined || pen.estValue === null ? '' : pen.estValue,
        pen.valueDate || '',
        pen.condition || '',
        pen.storage || '',
        pen.notes || ''
      ];
      return valuesUpdate('Pens', 'A' + row + ':O' + row, [r]).then(function () {
        return { row: row, id: pen.id };
      });
    });
  }

  // Fields allowed in A..O (never formula columns P..Y)
  var PEN_FIELD_COL = {
    id: 'A', maker: 'B', model: 'C', variant: 'D', material: 'E', mechanism: 'F',
    catalogId: 'G', officialPhoto: 'H', photoIds: 'I', photoLink: 'J',
    estValue: 'K', valueDate: 'L', condition: 'M', storage: 'N', notes: 'O'
  };

  function updatePen(id, fields) {
    return updateFields('Pens', PEN_FIELD_COL, id, fields, 'Pen not found.');
  }

  function deletePenRow(id) {
    return findRowById('Pens', 'A', id).then(function (row) {
      if (!row) return;
      return valuesClear('Pens', 'A' + row + ':O' + row);
    });
  }

  /* Transactions */
  function addTxn(txn) {
    return firstEmptyRow('Transactions', 'A').then(function (row) {
      var r = [
        txn.id || '',
        txn.date || '',
        txn.penId || '',
        txn.type || '',
        txn.counterparty || '',
        txn.amount === undefined || txn.amount === null ? '' : txn.amount,
        txn.shipping === undefined || txn.shipping === null ? '' : txn.shipping,
        txn.fees === undefined || txn.fees === null ? '' : txn.fees,
        txn.tradeValue === undefined || txn.tradeValue === null ? '' : txn.tradeValue,
        txn.payment || '',
        txn.tradeId || '',
        txn.notes || ''
      ];
      return valuesUpdate('Transactions', 'A' + row + ':L' + row, [r]).then(function () {
        return { row: row, id: txn.id };
      });
    });
  }

  var TXN_FIELD_COL = {
    id: 'A', date: 'B', penId: 'C', type: 'D', counterparty: 'E', amount: 'F',
    shipping: 'G', fees: 'H', tradeValue: 'I', payment: 'J', tradeId: 'K', notes: 'L'
  };

  function updateTxn(id, fields) {
    return updateFields('Transactions', TXN_FIELD_COL, id, fields, 'Transaction not found.');
  }

  function deleteTxn(id) {
    return findRowById('Transactions', 'A', id).then(function (row) {
      if (!row) return;
      return valuesClear('Transactions', 'A' + row + ':L' + row);
    });
  }

  /* Usage */
  function addUsage(u) {
    return firstEmptyRow('Usage', 'A').then(function (row) {
      var r = [u.id || '', u.date || '', u.penId || '', u.refill || '', u.note || ''];
      return valuesUpdate('Usage', 'A' + row + ':E' + row, [r]).then(function () {
        return { row: row, id: u.id };
      });
    });
  }

  function updateUsage(id, fields) {
    return updateFields('Usage', { refill: 'D', note: 'E' }, id, fields, 'Usage entry not found.');
  }

  function deleteUsage(id) {
    return findRowById('Usage', 'A', id).then(function (row) {
      if (!row) return;
      return valuesClear('Usage', 'A' + row + ':E' + row);
    });
  }

  /* Wishlist */
  function addWish(w) {
    return firstEmptyRow('Wishlist', 'A').then(function (row) {
      var r = [
        w.id || '', w.maker || '', w.model || '', w.variant || '',
        w.targetPrice === undefined || w.targetPrice === null ? '' : w.targetPrice,
        w.priority || '', w.link || '', w.notes || '', w.bought || '', w.catalogId || ''
      ];
      return valuesUpdate('Wishlist', 'A' + row + ':J' + row, [r]).then(function () {
        return { row: row, id: w.id };
      });
    });
  }

  var WISH_FIELD_COL = {
    id: 'A', maker: 'B', model: 'C', variant: 'D', targetPrice: 'E',
    priority: 'F', link: 'G', notes: 'H', bought: 'I', catalogId: 'J'
  };

  function updateWish(id, fields) {
    return updateFields('Wishlist', WISH_FIELD_COL, id, fields, 'Wishlist item not found.');
  }

  function deleteWish(id) {
    return findRowById('Wishlist', 'A', id).then(function (row) {
      if (!row) return;
      return valuesClear('Wishlist', 'A' + row + ':J' + row);
    });
  }

  /* Snapshots */
  function addSnapshot(s) {
    return firstEmptyRow('Snapshots', 'A').then(function (row) {
      var r = [
        s.date || '', s.ownedPens === undefined ? '' : s.ownedPens,
        s.landedCost === undefined ? '' : s.landedCost,
        s.estValue === undefined ? '' : s.estValue,
        s.source || ''
      ];
      return valuesUpdate('Snapshots', 'A' + row + ':E' + row, [r]).then(function () {
        return { row: row };
      });
    });
  }

  /* Settings */
  function setSetting(key, value) {
    var sheetId = getSheetId();
    var url = sheetsUrl('spreadsheets/' + sheetId + '/values/' + encodeURIComponent(quoteSheet('Settings') + '!A2:A100'));
    return apiJson('GET', url).then(function (res) {
      var rows = res.values || [];
      var row = null;
      for (var i = 0; i < rows.length; i++) {
        if (rows[i] && String(rows[i][0]) === String(key)) { row = i + 2; break; }
      }
      if (row) {
        return valuesUpdate('Settings', 'B' + row, [[value]]);
      }
      // Use the first empty setting row without inserting rows.
      var target = 2;
      while (rows[target - 2] && rows[target - 2][0] !== '' && rows[target - 2][0] !== undefined) target++;
      if (target > 100) throw makeError('The Settings tab is full.', 'collection');
      return valuesUpdate('Settings', 'A' + target + ':B' + target, [[key, value]]);
    });
  }

  function deleteMany(sheetTitle, lastCol, ids) {
    var wanted = {};
    (ids || []).forEach(function (id) { wanted[String(id)] = true; });
    if (!(ids || []).length) return Promise.resolve();
    var sheetId = getSheetId();
    var url = sheetsUrl('spreadsheets/' + sheetId + '/values/' + encodeURIComponent(quoteSheet(sheetTitle) + '!A2:A' + LAST));
    return apiJson('GET', url).then(function (res) {
      var ranges = [];
      (res.values || []).forEach(function (r, i) {
        if (r && Object.prototype.hasOwnProperty.call(wanted, String(r[0]))) {
          ranges.push(quoteSheet(sheetTitle) + '!A' + (i + 2) + ':' + lastCol + (i + 2));
        }
      });
      if (!ranges.length) return {};
      return apiJson('POST', sheetsUrl('spreadsheets/' + sheetId) + '/values:batchClear', { ranges: ranges });
    });
  }

  /* Photos on pen row */
  function setPenPhotos(penId, idsArray) {
    var ids = Array.isArray(idsArray) ? idsArray.filter(Boolean) : [];
    var link = ids.length ? 'https://drive.google.com/file/d/' + ids[0] + '/view' : '';
    return updatePen(penId, { photoIds: ids.join(','), photoLink: link });
  }

  /* ------------------------------------------------------------------ */
  /* Drive photos                                                        */
  /* ------------------------------------------------------------------ */

  function getFolderId() {
    var ids = readIds();
    if (!ids || !ids.folderId) throw makeError('Photos folder not found.', 'collection');
    return ids.folderId;
  }

  function uploadPhoto(blob, filename) {
    var ids = readIds();
    if (!ids || !ids.sheetId) return Promise.reject(makeError('No collection found.', 'collection'));
    var folder = ids.folderId ? Promise.resolve(ids.folderId) : findByProperty('photos').then(function (id) {
      return id || createFolder();
    }).then(function (id) {
      var current = readIds() || {};
      current.folderId = id;
      writeIds(current);
      return id;
    });
    return folder.then(function (folderId) { return uploadPhotoTo(folderId, blob, filename); });
  }

  function uploadPhotoTo(folderId, blob, filename) {
    var boundary = 'mpcol_' + Math.random().toString(36).slice(2);
    var meta = {
      name: filename || ('photo-' + Date.now() + '.webp'),
      parents: [folderId],
      appProperties: { mpCollection: 'photo' }
    };
    var metadataPart =
      '--' + boundary + '\r\n' +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify(meta) + '\r\n' +
      '--' + boundary + '\r\n' +
      'Content-Type: ' + (blob.type || 'application/octet-stream') + '\r\n\r\n';

    var body = new Blob([metadataPart, blob, '\r\n--' + boundary + '--'], { type: 'multipart/related; boundary=' + boundary });
    var url = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name';
    return apiFetch(url, { method: 'POST', body: body, headers: { 'Content-Type': 'multipart/related; boundary=' + boundary } })
      .then(function (resp) {
        return resp.text().then(function (text) {
          if (!resp.ok) throw parseError(resp.status, text);
          var j = text ? JSON.parse(text) : {};
          if (!j.id) throw makeError('Google Drive did not return the uploaded photo.', 'upload');
          return j.id;
        });
      });
  }

  function photoBlobUrl(fileId) {
    if (BLOB_URLS[fileId]) return Promise.resolve(BLOB_URLS[fileId]);
    var url = driveUrl('files/' + encodeURIComponent(fileId), { alt: 'media' });
    return apiFetch(url, { method: 'GET' }).then(function (resp) {
      if (!resp.ok) {
        return resp.text().then(function (text) {
          throw parseError(resp.status, text);
        });
      }
      return resp.blob();
    }).then(function (blob) {
      var objUrl = URL.createObjectURL(blob);
      BLOB_URLS[fileId] = objUrl;
      return objUrl;
    });
  }

  function trashPhoto(fileId) {
    return apiJson('PATCH', driveUrl('files/' + encodeURIComponent(fileId), { fields: 'id,trashed' }), { trashed: true })
      .then(function (f) {
        if (BLOB_URLS[fileId]) {
          try { URL.revokeObjectURL(BLOB_URLS[fileId]); } catch (e) { /* ignore */ }
          delete BLOB_URLS[fileId];
        }
        return f;
      });
  }

  /* ------------------------------------------------------------------ */
  /* Links                                                               */
  /* ------------------------------------------------------------------ */

  function links() {
    var ids = readIds() || {};
    return {
      sheetUrl: ids.sheetId ? 'https://docs.google.com/spreadsheets/d/' + ids.sheetId + '/edit' : '',
      folderUrl: ids.folderId ? 'https://drive.google.com/drive/folders/' + ids.folderId : ''
    };
  }

  // Serialize sheet mutations so concurrent additions cannot choose the same row.
  var WRITE_QUEUE = Promise.resolve();
  function serialized(fn) {
    return function () {
      var args = arguments;
      var task = WRITE_QUEUE.then(function () { return fn.apply(null, args); });
      WRITE_QUEUE = task.then(function () {}, function () {});
      return task;
    };
  }
  var bulkQueue = (function () {
    var run = serialized(deleteMany);
    return function (sheet, lastCol, ids) { return run(sheet, lastCol, ids); };
  })();

  /* ------------------------------------------------------------------ */
  /* Expose                                                              */
  /* ------------------------------------------------------------------ */

  window.MPStore = {
    // config / auth
    isConfigured: isConfigured,
    signIn: signIn,
    prepareSignIn: prepareSignIn,
    signOut: signOut,
    isSignedIn: isSignedIn,
    // discovery / setup
    findCollection: findCollection,
    createCollection: createCollection,
    forgetIds: forgetIds,
    readIds: readIds,
    // data
    loadAll: loadAll,
    addPen: addPen,
    updatePen: updatePen,
    deletePenRow: deletePenRow,
    addTxn: addTxn,
    updateTxn: updateTxn,
    deleteTxn: deleteTxn,
    deleteTxns: function (ids) { return bulkQueue('Transactions', 'L', ids); },
    addUsage: addUsage,
    updateUsage: updateUsage,
    deleteUsage: deleteUsage,
    deleteUsages: function (ids) { return bulkQueue('Usage', 'E', ids); },
    addWish: addWish,
    updateWish: updateWish,
    deleteWish: deleteWish,
    addSnapshot: addSnapshot,
    setSetting: setSetting,
    setPenPhotos: setPenPhotos,
    // photos
    uploadPhoto: uploadPhoto,
    photoBlobUrl: photoBlobUrl,
    trashPhoto: trashPhoto,
    // links
    links: links,
    // helpers exposed for app.js
    nextIdFromRows: nextIdFromRows,
    toDateString: toDateString,
    quoteSheet: quoteSheet,
    // Raw access for next-store.js (optional appended columns).
    __raw: {
      getSheetId: getSheetId,
      batchGet: function (sheetId, ranges, render) {
        return batchGet(sheetId, ranges, render).then(function (rows) {
          return { valueRanges: rows.map(function (v) { return { values: v }; }) };
        });
      },
      batchWrite: batchWrite,
      spreadsheetMeta: getMeta,
      batchUpdateSpreadsheet: function (sheetId, requests) {
        return apiJson('POST', sheetsUrl('spreadsheets/' + sheetId) + ':batchUpdate', { requests: requests });
      }
    }
  };
  ['addPen', 'updatePen', 'deletePenRow', 'addTxn', 'updateTxn', 'deleteTxn',
    'addUsage', 'updateUsage', 'deleteUsage', 'addWish', 'updateWish', 'deleteWish',
    'addSnapshot', 'setSetting', 'setPenPhotos'].forEach(function (name) {
    window.MPStore[name] = serialized(window.MPStore[name]);
  });
})();
