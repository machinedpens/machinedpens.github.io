(function () {
  'use strict';

  var VERSION = 1;

  var PEN_EXTRA_HEADER = 'Extra details';
  var PEN_EXTRA_COL = 'Z';
  var PEN_COLUMN_COUNT = 26; // A..Z

  var TXN_HEADERS = {
    O: 'Market',
    P: 'Date precision',
    Q: 'Currency'
  };
  var TXN_COLUMN_COUNT = 17; // A..Q

  var TXN_FIELDS = ['market', 'datePrecision', 'currency'];
  var TXN_FIELD_COLS = { market: 'O', datePrecision: 'P', currency: 'Q' };

  var PENS_SHEET = 'Pens';
  var TXNS_SHEET = 'Transactions';

  function quoteSheet(name) {
    return "'" + String(name).replace(/'/g, "''") + "'";
  }

  function pensRange(a1) {
    return quoteSheet(PENS_SHEET) + '!' + a1;
  }

  function txnsRange(a1) {
    return quoteSheet(TXNS_SHEET) + '!' + a1;
  }

  function getRaw() {
    var store = window.MPStore;
    if (!store || !store.__raw) return null;
    var raw = store.__raw;
    if (typeof raw.batchGet !== 'function' || typeof raw.batchWrite !== 'function') {
      return null;
    }
    return raw;
  }

  function getSheetId() {
    var raw = getRaw();
    if (!raw || typeof raw.getSheetId !== 'function') return null;
    try {
      return raw.getSheetId();
    } catch (e) {
      return null;
    }
  }

  function isBlank(v) {
    return v === undefined || v === null || String(v).trim() === '';
  }

  function padValues(rows, count) {
    var out = rows || [];
    var res = new Array(count);
    for (var i = 0; i < count; i++) {
      res[i] = out[i];
    }
    return res;
  }

  function firstValue(valueRange, rowIdx, colIdx) {
    if (!valueRange || !valueRange.values) return undefined;
    var row = valueRange.values[rowIdx || 0];
    if (!row) return undefined;
    return row[colIdx || 0];
  }

  function readBatch(sheetId, ranges, option) {
    var raw = getRaw();
    if (!raw) return Promise.resolve(null);
    try {
      return Promise.resolve(raw.batchGet(sheetId, ranges, option || 'RAW')).catch(function () {
        return null;
      });
    } catch (e) {
      return Promise.resolve(null);
    }
  }

  function writeRaw(sheetId, updates) {
    var raw = getRaw();
    if (!raw) return Promise.resolve(false);
    var filtered = [];
    for (var i = 0; i < updates.length; i++) {
      if (updates[i] && updates[i].range) filtered.push(updates[i]);
    }
    if (!filtered.length) return Promise.resolve(true);
    try {
      return Promise.resolve(raw.batchWrite(sheetId, filtered, 'RAW')).then(
        function () { return true; },
        function () { return false; }
      );
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  // Upgrade state: run at most once per page load, but only mark done on success.
  var upgradePromise = null;

  function runUpgradeOnce(sheetId) {
    if (upgradePromise) return upgradePromise;

    upgradePromise = (function () {
      var raw = getRaw();
      if (!raw || !sheetId) {
        return Promise.resolve(false);
      }

      var metaPromise;
      try {
        if (typeof raw.spreadsheetMeta === 'function') {
          metaPromise = Promise.resolve(raw.spreadsheetMeta(sheetId)).catch(function () {
            return null;
          });
        } else {
          metaPromise = Promise.resolve(null);
        }
      } catch (e) {
        metaPromise = Promise.resolve(null);
      }

      var headersPromise = readBatch(
        sheetId,
        [pensRange('Z1'), txnsRange('O1:Q1')],
        'RAW'
      );

      return Promise.all([metaPromise, headersPromise]).then(function (results) {
        var meta = results[0];
        var headerResp = results[1];

        var penHeaderCell = firstValue(
          headerResp && headerResp.valueRanges ? headerResp.valueRanges[0] : null
        );
        var txnHeaderRow = firstValue(
          headerResp && headerResp.valueRanges ? headerResp.valueRanges[1] : null,
          0, 0
        );
        var txnHeaderRowArr = null;
        if (headerResp && headerResp.valueRanges && headerResp.valueRanges[1] &&
            headerResp.valueRanges[1].values &&
            headerResp.valueRanges[1].values[0]) {
          txnHeaderRowArr = headerResp.valueRanges[1].values[0];
        }

        var penHeaderBlank = isBlank(penHeaderCell);
        var penHeaderOk = penHeaderBlank ||
          String(penHeaderCell) === PEN_EXTRA_HEADER;

        var txnHeaderChecks = {};
        var txnHeaderWrites = [];
        var txnHeaderOk = {};
        var keys = ['O', 'P', 'Q'];
        for (var i = 0; i < keys.length; i++) {
          var col = keys[i];
          var cell = txnHeaderRowArr ? txnHeaderRowArr[i] : (i === 0 ? txnHeaderRow : undefined);
          var blank = isBlank(cell);
          var expected = TXN_HEADERS[col];
          var ok = blank || String(cell) === expected;
          txnHeaderChecks[col] = { blank: blank, ok: ok };
          txnHeaderOk[col] = ok;
          if (blank && ok) {
            txnHeaderWrites.push({
              range: txnsRange(col + '1'),
              values: [[expected]]
            });
          }
        }

        var appendPromise = Promise.resolve();
        // 1) Append columns if needed (before writing headers).
        if (meta && Array.isArray(meta.sheets) && typeof raw.batchUpdateSpreadsheet === 'function') {
          var requests = [];
          var pensSheet = null;
          var txnsSheet = null;
          for (var s = 0; s < meta.sheets.length; s++) {
            var props = meta.sheets[s] && meta.sheets[s].properties;
            if (!props) continue;
            if (props.title === PENS_SHEET) pensSheet = props;
            else if (props.title === TXNS_SHEET) txnsSheet = props;
          }

          if (pensSheet && pensSheet.gridProperties) {
            var penCols = Number(pensSheet.gridProperties.columnCount) || 0;
            if (penCols < PEN_COLUMN_COUNT) {
              requests.push({
                appendDimension: {
                  sheetId: pensSheet.sheetId,
                  dimension: 'COLUMNS',
                  length: PEN_COLUMN_COUNT - penCols
                }
              });
            }
          }
          if (txnsSheet && txnsSheet.gridProperties) {
            var txnCols = Number(txnsSheet.gridProperties.columnCount) || 0;
            if (txnCols < TXN_COLUMN_COUNT) {
              requests.push({
                appendDimension: {
                  sheetId: txnsSheet.sheetId,
                  dimension: 'COLUMNS',
                  length: TXN_COLUMN_COUNT - txnCols
                }
              });
            }
          }

          if (requests.length) {
            try {
              appendPromise = Promise.resolve(raw.batchUpdateSpreadsheet(sheetId, requests)).catch(function () {});
            } catch (e) {}
          }
        }

        return appendPromise.then(function () {
        // 2) Write only blank headers, never overwrite non-blank.
        var headerWrites = [];
        if (penHeaderBlank && penHeaderOk) {
          headerWrites.push({
            range: pensRange(PEN_EXTRA_COL + '1'),
            values: [[PEN_EXTRA_HEADER]]
          });
        }
        for (var w = 0; w < txnHeaderWrites.length; w++) {
          headerWrites.push(txnHeaderWrites[w]);
        }

        return writeRaw(sheetId, headerWrites).then(function (ok) {
          return ok;
        });
        });
      });
    })();

    return upgradePromise;
  }

  function loadExtraData(sheetId, data) {
    return readBatch(
      sheetId,
      [
        pensRange('A2:A1000'),
        pensRange('Z2:Z1000'),
        txnsRange('A2:A1000'),
        txnsRange('O2:Q1000')
      ],
      'RAW'
    ).then(function (resp) {
      if (!resp || !resp.valueRanges) return data;

      var vr = resp.valueRanges;
      var penIds = (vr[0] && vr[0].values) || [];
      var penExtras = (vr[1] && vr[1].values) || [];
      var txnIds = (vr[2] && vr[2].values) || [];
      var txnCols = (vr[3] && vr[3].values) || [];

      var extraById = {};
      for (var i = 0; i < penIds.length; i++) {
        var pid = penIds[i] && penIds[i][0];
        if (isBlank(pid)) continue;
        var ex = penExtras[i] && penExtras[i][0];
        extraById[String(pid)] = isBlank(ex) ? '' : String(ex);
      }

      var txnById = {};
      for (var j = 0; j < txnIds.length; j++) {
        var tid = txnIds[j] && txnIds[j][0];
        if (isBlank(tid)) continue;
        var row = txnCols[j] || [];
        txnById[String(tid)] = {
          market: isBlank(row[0]) ? '' : String(row[0]),
          datePrecision: isBlank(row[1]) ? '' : String(row[1]),
          currency: isBlank(row[2]) ? '' : String(row[2])
        };
      }

      if (data && Array.isArray(data.pens)) {
        for (var p = 0; p < data.pens.length; p++) {
          var pen = data.pens[p];
          if (!pen || isBlank(pen.id)) continue;
          var key = String(pen.id);
          if (Object.prototype.hasOwnProperty.call(extraById, key)) {
            pen.extraDetails = extraById[key];
          } else if (pen.extraDetails === undefined) {
            pen.extraDetails = '';
          }
        }
      }

      if (data && Array.isArray(data.txns)) {
        for (var t = 0; t < data.txns.length; t++) {
          var txn = data.txns[t];
          if (!txn || isBlank(txn.id)) continue;
          var tkey = String(txn.id);
          if (Object.prototype.hasOwnProperty.call(txnById, tkey)) {
            var vals = txnById[tkey];
            txn.market = vals.market;
            txn.datePrecision = vals.datePrecision;
            txn.currency = vals.currency;
          } else {
            if (txn.market === undefined) txn.market = '';
            if (txn.datePrecision === undefined) txn.datePrecision = '';
            if (txn.currency === undefined) txn.currency = '';
          }
        }
      }

      return data;
    }).catch(function () {
      return data;
    });
  }

  function findRowById(sheetId, sheetRangeIds, id) {
    if (isBlank(id)) return Promise.resolve(null);
    return readBatch(sheetId, [sheetRangeIds], 'RAW').then(function (resp) {
      if (!resp || !resp.valueRanges || !resp.valueRanges[0]) return null;
      var values = resp.valueRanges[0].values || [];
      var want = String(id);
      for (var i = 0; i < values.length; i++) {
        var cell = values[i] && values[i][0];
        if (!isBlank(cell) && String(cell) === want) {
          return i + 2; // data starts at row 2
        }
      }
      return null;
    }).catch(function () {
      return null;
    });
  }

  function findPenRow(sheetId, id) {
    return findRowById(sheetId, pensRange('A2:A1000'), id);
  }

  function findTxnRow(sheetId, id) {
    return findRowById(sheetId, txnsRange('A2:A1000'), id);
  }

  function writePenExtraAtRow(sheetId, row, value) {
    if (!row) return Promise.resolve(false);
    return writeRaw(sheetId, [{
      range: pensRange(PEN_EXTRA_COL + row),
      values: [[value]]
    }]);
  }

  function writeTxnFieldAtRow(sheetId, row, field, value) {
    var col = TXN_FIELD_COLS[field];
    if (!col || !row) return Promise.resolve(false);
    return writeRaw(sheetId, [{
      range: txnsRange(col + row),
      values: [[value]]
    }]);
  }

  function resolveRowFromResultOrLookup(sheetId, result, finder) {
    if (result && typeof result.row === 'number' && result.row > 0) {
      return Promise.resolve(result.row);
    }
    var id = result && result.id;
    if (isBlank(id)) return Promise.resolve(null);
    return finder(sheetId, id);
  }

  function wrapStore(store) {
    if (!store || store.__mpNextStoreWrapped) return;
    store.__mpNextStoreWrapped = true;

    var origLoadAll = store.loadAll;
    var origAddPen = store.addPen;
    var origUpdatePen = store.updatePen;
    var origAddTxn = store.addTxn;
    var origUpdateTxn = store.updateTxn;
    var origDeletePenRow = store.deletePenRow;
    var origDeleteTxn = store.deleteTxn;
    var origDeleteTxns = store.deleteTxns;

    if (typeof origLoadAll === 'function') {
      store.loadAll = function () {
        var args = arguments;
        var result = origLoadAll.apply(this, args);
        var raw = getRaw();
        var sheetId = getSheetId();
        if (!raw || !sheetId) return result;

        return Promise.resolve(result).then(function (data) {
          return runUpgradeOnce(sheetId).then(function () {
            return loadExtraData(sheetId, data);
          }).catch(function () {
            return data;
          });
        });
      };
    }

    if (typeof origAddPen === 'function') {
      store.addPen = function (pen) {
        var self = this;
        var args = arguments;
        var result = origAddPen.apply(self, args);
        var raw = getRaw();
        var sheetId = getSheetId();
        if (!raw || !sheetId) return result;

        return Promise.resolve(result).then(function (res) {
          if (!pen || isBlank(pen.extraDetails)) return res;
          return resolveRowFromResultOrLookup(sheetId, res, findPenRow)
            .then(function (row) {
              return writePenExtraAtRow(sheetId, row, String(pen.extraDetails));
            })
            .then(function () { return res; })
            .catch(function () { return res; });
        });
      };
    }

    if (typeof origUpdatePen === 'function') {
      store.updatePen = function (id, fields) {
        var self = this;
        var args = arguments;
        var result = origUpdatePen.apply(self, args);
        var raw = getRaw();
        var sheetId = getSheetId();
        if (!raw || !sheetId) return result;

        return Promise.resolve(result).then(function (res) {
          if (!fields || !Object.prototype.hasOwnProperty.call(fields, 'extraDetails')) {
            return res;
          }
          var value = isBlank(fields.extraDetails) ? '' : String(fields.extraDetails);
          return findPenRow(sheetId, id).then(function (row) {
            return writePenExtraAtRow(sheetId, row, value);
          }).then(function () { return res; })
            .catch(function () { return res; });
        });
      };
    }

    if (typeof origAddTxn === 'function') {
      store.addTxn = function (txn) {
        var self = this;
        var args = arguments;
        var result = origAddTxn.apply(self, args);
        var raw = getRaw();
        var sheetId = getSheetId();
        if (!raw || !sheetId) return result;

        return Promise.resolve(result).then(function (res) {
          if (!txn) return res;
          return resolveRowFromResultOrLookup(sheetId, res, findTxnRow)
            .then(function (row) {
              if (!row) return false;
              var writes = [];
              for (var i = 0; i < TXN_FIELDS.length; i++) {
                var f = TXN_FIELDS[i];
                if (!isBlank(txn[f])) {
                  writes.push({
                    range: txnsRange(TXN_FIELD_COLS[f] + row),
                    values: [[String(txn[f])]]
                  });
                }
              }
              return writeRaw(sheetId, writes);
            })
            .then(function () { return res; })
            .catch(function () { return res; });
        });
      };
    }

    if (typeof origUpdateTxn === 'function') {
      store.updateTxn = function (id, fields) {
        var self = this;
        var args = arguments;
        var result = origUpdateTxn.apply(self, args);
        var raw = getRaw();
        var sheetId = getSheetId();
        if (!raw || !sheetId) return result;

        return Promise.resolve(result).then(function (res) {
          if (!fields) return res;
          var present = null;
          for (var i = 0; i < TXN_FIELDS.length; i++) {
            if (Object.prototype.hasOwnProperty.call(fields, TXN_FIELDS[i])) {
              if (!present) present = [];
              present.push(TXN_FIELDS[i]);
            }
          }
          if (!present) return res;

          return findTxnRow(sheetId, id).then(function (row) {
            if (!row) return false;
            var writes = [];
            for (var j = 0; j < present.length; j++) {
              var f = present[j];
              var v = isBlank(fields[f]) ? '' : String(fields[f]);
              writes.push({
                range: txnsRange(TXN_FIELD_COLS[f] + row),
                values: [[v]]
              });
            }
            return writeRaw(sheetId, writes);
          }).then(function () { return res; })
            .catch(function () { return res; });
        });
      };
    }

    if (typeof origDeletePenRow === 'function') {
      store.deletePenRow = function (id) {
        var self = this;
        var args = arguments;
        var raw = getRaw();
        var sheetId = getSheetId();
        if (!raw || !sheetId) {
          return origDeletePenRow.apply(self, args);
        }

        return findPenRow(sheetId, id).then(function (row) {
          var result = origDeletePenRow.apply(self, args);
          return Promise.resolve(result).then(function (res) {
            return writePenExtraAtRow(sheetId, row, '')
              .catch(function () {})
              .then(function () { return res; });
          });
        }).catch(function () {
          return origDeletePenRow.apply(self, args);
        });
      };
    }

    if (typeof origDeleteTxn === 'function') {
      store.deleteTxn = function (id) {
        var self = this;
        var args = arguments;
        var raw = getRaw();
        var sheetId = getSheetId();
        if (!raw || !sheetId) {
          return origDeleteTxn.apply(self, args);
        }

        return findTxnRow(sheetId, id).then(function (row) {
          var result = origDeleteTxn.apply(self, args);
          return Promise.resolve(result).then(function (res) {
            if (!row) return res;
            var writes = [];
            for (var i = 0; i < TXN_FIELDS.length; i++) {
              var f = TXN_FIELDS[i];
              writes.push({
                range: txnsRange(TXN_FIELD_COLS[f] + row),
                values: [['']]
              });
            }
            return writeRaw(sheetId, writes)
              .catch(function () {})
              .then(function () { return res; });
          });
        }).catch(function () {
          return origDeleteTxn.apply(self, args);
        });
      };
    }

    if (typeof origDeleteTxns === 'function') {
      store.deleteTxns = function (ids) {
        var self = this;
        var args = arguments;
        var raw = getRaw();
        var sheetId = getSheetId();
        if (!raw || !sheetId) {
          return origDeleteTxns.apply(self, args);
        }

        var arr = Array.isArray(ids) ? ids : [];
        if (!arr.length) {
          return origDeleteTxns.apply(self, args);
        }

        // Find all rows first (batch read of ids column would be ideal; do per-id lookups).
        return readBatch(sheetId, [txnsRange('A2:A1000')], 'RAW').then(function (resp) {
          var rowById = {};
          var values = resp && resp.valueRanges && resp.valueRanges[0] &&
            resp.valueRanges[0].values ? resp.valueRanges[0].values : [];
          for (var i = 0; i < values.length; i++) {
            var cell = values[i] && values[i][0];
            if (!isBlank(cell)) rowById[String(cell)] = i + 2;
          }

          var result = origDeleteTxns.apply(self, args);
          return Promise.resolve(result).then(function (res) {
            var writes = [];
            for (var k = 0; k < arr.length; k++) {
              var row = rowById[String(arr[k])];
              if (!row) continue;
              for (var f = 0; f < TXN_FIELDS.length; f++) {
                var field = TXN_FIELDS[f];
                writes.push({
                  range: txnsRange(TXN_FIELD_COLS[field] + row),
                  values: [['']]
                });
              }
            }
            return writeRaw(sheetId, writes)
              .catch(function () {})
              .then(function () { return res; });
          });
        }).catch(function () {
          return origDeleteTxns.apply(self, args);
        });
      };
    }
  }

  // Wrap MPStore (Google Sheets store).
  if (window.MPStore) {
    wrapStore(window.MPStore);
  }

  // Wrap MPDemo if present. It has no __raw, so all wrappers short-circuit to passthrough.
  if (window.MPDemo) {
    try {
      wrapStore(window.MPDemo);
    } catch (e) {}
  }

  // Also expose a hook for late assignment of MPStore (if it appears after this script).
  window.MPNextStore = {
    version: VERSION
  };
  // Internal re-wrap helper for integrators.
  Object.defineProperty(window.MPNextStore, '+_wrap', {
    enumerable: false,
    value: function () {
      if (window.MPStore) wrapStore(window.MPStore);
      if (window.MPDemo) {
        try { wrapStore(window.MPDemo); } catch (e) {}
      }
    }
  });
  Object.defineProperty(window.MPNextStore, 'wrapStores', {
    enumerable: true,
    value: function (options) {
      var opts = options || {};
      if (opts.store) wrapStore(opts.store);
      if (opts.demo) {
        try { wrapStore(opts.demo); } catch (e) {}
      }
    }
  });
  Object.defineProperty(window.MPNextStore, '_runUpgradeOnce', {
    enumerable: false,
    value: function (sheetId) {
      return runUpgradeOnce(sheetId || getSheetId());
    }
  });
})();
