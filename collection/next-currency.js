(function (global) {
  'use strict';

  var CODES = ['USD', 'CAD', 'GBP', 'EUR', 'AUD', 'JPY'];
  var SYMBOLS = {
    USD: '$',
    CAD: 'CA$',
    GBP: '£',
    EUR: '€',
    AUD: 'A$',
    JPY: '¥'
  };
  var RATES_URL = 'https://api.frankfurter.dev/v1/latest?base=USD';
  var RATES_CACHE_KEY = 'mp-collection-rates';
  var CACHE_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
  var EMPTY = '—';

  var state = {
    defaultCode: 'USD',
    rates: null,
    ratesDate: '',
    loadPromise: null
  };

  var config = {
    getDefault: null,
    setDefault: null
  };

  function isValidCode(code) {
    return typeof code === 'string' && CODES.indexOf(code) !== -1;
  }

  function normalizeCode(code) {
    if (typeof code !== 'string') {
      return null;
    }
    var upper = code.trim().toUpperCase();
    return isValidCode(upper) ? upper : null;
  }

  function safeLocalStorageGet(key) {
    try {
      if (typeof global.localStorage === 'undefined' || !global.localStorage) {
        return null;
      }
      return global.localStorage.getItem(key);
    } catch (err) {
      return null;
    }
  }

  function safeLocalStorageSet(key, value) {
    try {
      if (typeof global.localStorage === 'undefined' || !global.localStorage) {
        return;
      }
      global.localStorage.setItem(key, value);
    } catch (err) {
      // ignore quota or security errors
    }
  }

  function isValidDateString(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return false;
    }
    var ts = Date.parse(value + 'T00:00:00Z');
    return !isNaN(ts);
  }

  function parseRatesPayload(payload) {
    if (!payload || typeof payload !== 'object') {
      return null;
    }
    var rates = payload.rates;
    if (!rates || typeof rates !== 'object') {
      return null;
    }
    var clean = {};
    for (var i = 0; i < CODES.length; i++) {
      var code = CODES[i];
      if (code === 'USD') {
        continue;
      }
      var value = rates[code];
      if (typeof value === 'number' && isFinite(value) && value > 0) {
        clean[code] = value;
      }
    }
    if (!clean.CAD && !clean.GBP && !clean.EUR && !clean.AUD && !clean.JPY) {
      return null;
    }
    return {
      base: payload.base && normalizeCode(payload.base) ? normalizeCode(payload.base) : 'USD',
      date: isValidDateString(payload.date) ? payload.date : '',
      rates: clean
    };
  }

  function applyRates(data) {
    if (!data || !data.rates) {
      return;
    }
    state.rates = data.rates;
    state.ratesDate = data.date || '';
  }

  function readCache() {
    var raw = safeLocalStorageGet(RATES_CACHE_KEY);
    if (!raw) {
      return null;
    }
    try {
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') {
        return null;
      }
      var data = parseRatesPayload(parsed);
      if (!data) {
        return null;
      }
      var fetchedAt = typeof parsed.fetchedAt === 'number' ? parsed.fetchedAt : NaN;
      if (!isFinite(fetchedAt)) {
        return null;
      }
      return {
        data: data,
        fetchedAt: fetchedAt
      };
    } catch (err) {
      return null;
    }
  }

  function isCacheFresh(cache) {
    if (!cache) {
      return false;
    }
    var age = Date.now() - cache.fetchedAt;
    return age >= 0 && age < CACHE_MAX_AGE_MS;
  }

  function writeCache(data) {
    try {
      var payload = {
        base: data.base || 'USD',
        date: data.date || '',
        rates: data.rates,
        fetchedAt: Date.now()
      };
      safeLocalStorageSet(RATES_CACHE_KEY, JSON.stringify(payload));
    } catch (err) {
      // ignore
    }
  }

  function rateFor(code) {
    if (code === 'USD') {
      return 1;
    }
    if (!state.rates || typeof state.rates[code] !== 'number') {
      return null;
    }
    var rate = state.rates[code];
    if (!isFinite(rate) || rate <= 0) {
      return null;
    }
    return rate;
  }

  function formatNumber(value, decimals) {
    var negative = value < 0;
    var abs = Math.abs(value);
    var fixed = abs.toFixed(decimals);
    var parts = fixed.split('.');
    var intPart = parts[0];
    var decPart = parts.length > 1 ? parts[1] : '';
    var grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    var out = grouped + (decPart ? '.' + decPart : '');
    return negative ? '-' + out : out;
  }

  function formatAmount(amount, code) {
    if (amount === null || amount === undefined || amount === '') {
      return EMPTY;
    }
    var num = typeof amount === 'number' ? amount : Number(amount);
    if (!isFinite(num)) {
      return EMPTY;
    }
    var normCode = normalizeCode(code) || 'USD';
    var symbol = SYMBOLS[normCode] || '';
    var decimals = normCode === 'JPY' ? 0 : 2;
    var rounded = decimals === 0 ? Math.round(num) : Math.round(num * 100) / 100;
    var negative = rounded < 0;
    var abs = Math.abs(rounded);
    var formatted = formatNumber(abs, decimals);
    return (negative ? '-' : '') + symbol + formatted;
  }

  function formatDateLabel(dateStr) {
    if (!isValidDateString(dateStr)) {
      return '';
    }
    var parts = dateStr.split('-');
    var year = parseInt(parts[0], 10);
    var month = parseInt(parts[1], 10);
    var day = parseInt(parts[2], 10);
    var date = new Date(Date.UTC(year, month - 1, day));
    var monthNames = [
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
      'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
    ];
    return monthNames[date.getUTCMonth()] + ' ' + date.getUTCDate() + ', ' + date.getUTCFullYear();
  }

  var MPCurrency = {
    CODES: CODES.slice(),

    configure: function (options) {
      if (!options || typeof options !== 'object') {
        return;
      }
      if (typeof options.getDefault === 'function') {
        config.getDefault = options.getDefault;
      } else if (options.getDefault === null) {
        config.getDefault = null;
      }
      if (typeof options.setDefault === 'function') {
        config.setDefault = options.setDefault;
      } else if (options.setDefault === null) {
        config.setDefault = null;
      }
    },

    defaultCode: function () {
      if (typeof config.getDefault === 'function') {
        try {
          var value = config.getDefault();
          if (value && typeof value.then === 'function') {
            // async default cannot be awaited synchronously; fall back to in-memory
          } else {
            var normalized = normalizeCode(value);
            if (normalized) {
              state.defaultCode = normalized;
              return normalized;
            }
          }
        } catch (err) {
          // ignore
        }
      }
      return isValidCode(state.defaultCode) ? state.defaultCode : 'USD';
    },

    setDefaultCode: function (code) {
      var normalized = normalizeCode(code);
      if (!normalized) {
        return false;
      }
      state.defaultCode = normalized;
      if (typeof config.setDefault === 'function') {
        try {
          var result = config.setDefault(normalized);
          if (result && typeof result.then === 'function') {
            result.catch(function () {});
          }
        } catch (err) {
          // ignore
        }
      }
      return true;
    },

    symbol: function (code) {
      var normalized = normalizeCode(code);
      return normalized ? (SYMBOLS[normalized] || '') : '';
    },

    format: function (amount, code) {
      return formatAmount(amount, code);
    },

    convert: function (amount, from, to) {
      var fromCode = normalizeCode(from);
      var toCode = normalizeCode(to);
      if (!fromCode || !toCode) {
        return null;
      }
      if (fromCode === toCode) {
        var num = typeof amount === 'number' ? amount : Number(amount);
        return isFinite(num) ? num : null;
      }
      var value = typeof amount === 'number' ? amount : Number(amount);
      if (!isFinite(value)) {
        return null;
      }
      if (fromCode === toCode) {
        return value;
      }
      var fromRate = rateFor(fromCode);
      var toRate = rateFor(toCode);
      if (fromRate === null || toRate === null) {
        return null;
      }
      return (value / fromRate) * toRate;
    },

    formatIn: function (amount, fromCode) {
      if (amount === null || amount === undefined || amount === '') {
        return EMPTY;
      }
      var from = normalizeCode(fromCode) || 'USD';
      var target = MPCurrency.defaultCode();
      if (from === target) {
        return formatAmount(amount, target);
      }
      var converted = MPCurrency.convert(amount, from, target);
      if (converted === null) {
        return formatAmount(amount, from) + ' (' + from + ', not converted)';
      }
      return formatAmount(converted, target);
    },

    loadRates: function () {
      if (state.loadPromise) {
        return state.loadPromise;
      }

      var cache = readCache();
      if (cache && isCacheFresh(cache)) {
        applyRates(cache.data);
        state.loadPromise = Promise.resolve(state.rates || null);
        return state.loadPromise;
      }

      if (cache && !state.rates) {
        applyRates(cache.data);
      }

      state.loadPromise = new Promise(function (resolve) {
        if (typeof global.fetch !== 'function') {
          resolve(state.rates || null);
          return;
        }
        var settled = false;
        var finish = function (value) {
          if (settled) {
            return;
          }
          settled = true;
          resolve(value);
        };

        try {
          global.fetch(RATES_URL, { method: 'GET' })
            .then(function (response) {
              if (!response || !response.ok) {
                throw new Error('Rate request failed');
              }
              return response.json();
            })
            .then(function (payload) {
              var data = parseRatesPayload(payload);
              if (!data) {
                throw new Error('Invalid rate payload');
              }
              applyRates(data);
              writeCache(data);
              finish(state.rates || null);
            })
            .catch(function () {
              finish(state.rates || null);
            });
        } catch (err) {
          finish(state.rates || null);
        }
      });

      state.loadPromise.then(function () {
        state.loadPromise = null;
      });

      return state.loadPromise;
    },

    ratesDate: function () {
      return state.ratesDate || '';
    },

    hasRates: function () {
      return !!(state.rates && Object.keys(state.rates).length > 0);
    },

    note: function () {
      if (!MPCurrency.hasRates()) {
        return '';
      }
      var label = formatDateLabel(state.ratesDate);
      if (!label) {
        return 'Converted at ECB rates';
      }
      return 'Converted at ECB rates from ' + label;
    },

    recordCurrency: function (txn) {
      if (!txn || typeof txn !== 'object') {
        return 'USD';
      }
      var normalized = normalizeCode(txn.currency);
      if (normalized) {
        return normalized;
      }
      return 'USD';
    }
  };

  // Prime in-memory rates from an existing cache, without network.
  (function primeFromCache() {
    var cache = readCache();
    if (cache) {
      applyRates(cache.data);
    }
  })();

  global.MPCurrency = MPCurrency;
})(typeof window !== 'undefined' ? window : this);
