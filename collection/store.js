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
        else reject(makeError('Google sign-in failed to load.', 'auth'));
      };
      script.onerror = function () {
        GIS_PROMISE = null;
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

  function requestToken(promptValue) {
    return ensureTokenClient().then(function (base) {
      return new Promise(function (resolve, reject) {
        var settled = false;
        function done(resp) {
          if (settled) return;
          settled = true;
          if (resp && resp.access_token) {
            var expiresIn = Number(resp.expires_in) || 3600;
            TOKEN = {
              accessToken: resp.access_token,
              expiresAt: Date.now() + (expiresIn * 1000) - 30000
            };
            resolve(TOKEN);
          } else if (resp && resp.error) {
            var code = resp.error === 'access_denied' ? 'cancelled' : 'auth';
            reject(makeError(resp.error_description || 'Sign in was cancelled or failed.', code));
          } else {
            reject(makeError('Sign in was cancelled or failed.', 'auth'));
          }
        }
        try {
          base.callback = done;
          base.requestAccessToken({ prompt: promptValue || '' });
        } catch (e) {
          reject(makeError('Sign in failed. Try again.', 'auth'));
        }
      });
    });
  }

  function signIn() {
    // Must be invoked directly from a user gesture.
    return requestToken('');
  }

  function refreshSilently() {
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
      return fetch(url, init).then(function (resp) {
        if (resp.status === 401) {
          if (retried) return resp;
          return refreshSilently().then(function () {
            return apiFetch(url, options, true);
          });
        }
        return resp;
      }, function () {
        throw makeError("You're offline. Changes can't be saved right now.", 'offline');
      });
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

  function driveUrl(path, query) {
    var url = 'https://www.googleapis.com/drive/v3/' + path;
    if (query) url += '?' + new URLSearchParams(query).toString();
    return url;
  }

  function sheetsUrl(path, query) {
    var url = 'https://sheets.googleapis.com/v4/' + path;
    if (query) url += '?' + new URLSearchParams(query).toString();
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
        if (err.status === 403) return false;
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
      ',REGEXMATCH(' + tx + '$D$2:$D$' + LAST + ',"^(Buy|Trade In|Gift Received)$"))),"")';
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

  function createCollection() {
    return Promise.all([createFolder(), createSpreadsheet()]).then(function (results) {
      var ids = { folderId: results[0], sheetId: results[1] };
      writeIds(ids);
      return setupWorkbook(ids.sheetId).then(function () { return ids; });
    });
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
    return apiJson('GET', sheetsUrl('spreadsheets/' + sheetId, { fields: 'sheets(properties(sheetId,title,index),charts(chartId))' }));
  }

  // Safe to call again: only adds missing tabs, rewrites headers/formulas, skips charts if present.
  function setupWorkbook(sheetId) {
    var base = sheetsUrl('spreadsheets/' + sheetId);
    return getMeta(sheetId).then(function (meta) {
      var titles = (meta.sheets || []).map(function (s) { return s.properties.title; });
      var requests = [];
      if (titles.indexOf('Dashboard') < 0 && meta.sheets && meta.sheets.length) {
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
      put("'Settings'!A1:G" + settings.length, settings);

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
        .then(function () { return applyFormattingAndValidation(sheetId, byTitle); })
        .then(function () {
          var hasCharts = (meta.sheets || []).some(function (s) { return s.properties.title === 'Dashboard' && s.charts && s.charts.length; });
          if (hasCharts) return null;
          return addCharts(sheetId, byTitle);
        });
    });
  }

  function applyFormattingAndValidation(sheetId, byTitle) {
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
      cell: { userEnteredFormat: { numberFormat: { type: 'NUMBER', pattern: '#,##0.##' } } }, fields: 'userEnteredFormat.numberFormat' } });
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

    function cond(title, letter, formula, bg) {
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

  function loadAll() {
    var sheetId = getSheetId();
    var ranges = [
      quoteSheet('Pens') + '!A2:O1000',
      quoteSheet('Transactions') + '!A2:L1000',
      quoteSheet('Usage') + '!A2:E1000',
      quoteSheet('Wishlist') + '!A2:J1000',
      quoteSheet('Snapshots') + '!A2:E1000',
      quoteSheet('Settings') + '!A1:B10'
    ];
    var url = sheetsUrl('spreadsheets/' + sheetId + '/values:batchGet', {
      ranges: ranges,
      valueRenderOption: 'UNFORMATTED_VALUE',
      dateTimeRenderOption: 'FORMATTED_STRING'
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

  function valuesAppend(sheetTitle, range, values) {
    var sheetId = getSheetId();
    var url = sheetsUrl('spreadsheets/' + sheetId + '/values/' + encodeURIComponent(quoteSheet(sheetTitle) + '!' + range) + ':append', {
      valueInputOption: 'USER_ENTERED',
      insertDataOption: 'INSERT_ROWS'
    });
    return apiJson('POST', url, { values: values });
  }

  function valuesUpdate(sheetTitle, range, values) {
    var sheetId = getSheetId();
    var url = sheetsUrl('spreadsheets/' + sheetId + '/values/' + encodeURIComponent(quoteSheet(sheetTitle) + '!' + range), {
      valueInputOption: 'USER_ENTERED'
    });
    return apiJson('PUT', url, { values: values });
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

  // Find first empty row in a column (returns row number >= 2)
  function firstEmptyRow(sheetTitle, colLetter) {
    var sheetId = getSheetId();
    var url = sheetsUrl('spreadsheets/' + sheetId + '/values/' + encodeURIComponent(quoteSheet(sheetTitle) + '!' + colLetter + '2:' + colLetter + '1000'));
    return apiJson('GET', url).then(function (res) {
      var rows = res.values || [];
      var i = 0;
      while (i < rows.length && rows[i] && rows[i][0] !== '' && rows[i][0] !== undefined && rows[i][0] !== null) i++;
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
        pen.estValue || '',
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
    return findRowById('Pens', 'A', id).then(function (row) {
      if (!row) throw makeError('Pen not found.', 'notfound');
      var updates = [];
      Object.keys(fields || {}).forEach(function (k) {
        var c = PEN_FIELD_COL[k];
        if (!c) return; // ignore formula/computed fields
        var v = fields[k];
        if (k === 'photoIds' && Array.isArray(v)) v = v.join(',');
        updates.push(valuesUpdate('Pens', c + row, [[v === undefined || v === null ? '' : v]]));
      });
      return Promise.all(updates).then(function () { return { row: row }; });
    });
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
    return findRowById('Transactions', 'A', id).then(function (row) {
      if (!row) throw makeError('Transaction not found.', 'notfound');
      var updates = [];
      Object.keys(fields || {}).forEach(function (k) {
        var c = TXN_FIELD_COL[k];
        if (!c) return;
        var v = fields[k];
        updates.push(valuesUpdate('Transactions', c + row, [[v === undefined || v === null ? '' : v]]));
      });
      return Promise.all(updates).then(function () { return { row: row }; });
    });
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
    return findRowById('Wishlist', 'A', id).then(function (row) {
      if (!row) throw makeError('Wishlist item not found.', 'notfound');
      var updates = [];
      Object.keys(fields || {}).forEach(function (k) {
        var c = WISH_FIELD_COL[k];
        if (!c) return;
        var v = fields[k];
        updates.push(valuesUpdate('Wishlist', c + row, [[v === undefined || v === null ? '' : v]]));
      });
      return Promise.all(updates).then(function () { return { row: row }; });
    });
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
      // append new key
      return valuesAppend('Settings', 'A:B', [[key, value]]);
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
    var folderId = getFolderId();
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

  /* ------------------------------------------------------------------ */
  /* Expose                                                              */
  /* ------------------------------------------------------------------ */

  window.MPStore = {
    // config / auth
    isConfigured: isConfigured,
    signIn: signIn,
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
    addUsage: addUsage,
    deleteUsage: deleteUsage,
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
    quoteSheet: quoteSheet
  };
})();
