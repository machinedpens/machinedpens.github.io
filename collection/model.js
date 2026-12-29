/* collection/model.js — pure calculations for My Collection.
 * Dependency-free browser script (no modules, no network, no DOM). Exposes window.MPModel.
 * Mirrors the Google Sheet formulas in BUILD-SPEC.md; the Sheet stays the source of truth.
 */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------------ constants */

  var MS_DAY = 86400000;

  // Disposal types -> status. The disposal with the latest date wins.
  var DISPOSAL_STATUS = {
    'Sell': 'Sold',
    'Trade Out': 'Traded',
    'Gift Given': 'Gifted',
    'Return': 'Returned'
  };
  // Types that establish the "Acquired" date (earliest wins).
  var ACQUIRE_TYPES = { 'Buy': true, 'Trade In': true, 'Gift Received': true };
  // Types whose line total adds to landed cost.
  var COST_TYPES = { 'Buy': true, 'Upgrade/Part': true, 'Trade In': true, 'Gift Received': true };
  // Types whose cash flow counts as "spend" (cash paid; Refund/Return reduce it).
  var SPEND_TYPES = { 'Buy': true, 'Upgrade/Part': true, 'Trade In': true, 'Refund': true, 'Return': true };

  var STATUSES = ['Owned', 'Sold', 'Traded', 'Gifted', 'Returned'];

  /* -------------------------------------------------------------------- helpers */

  function has(map, key) { return Object.prototype.hasOwnProperty.call(map, key); }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function fmtDate(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  // Normalize anything date-ish to "YYYY-MM-DD", or "" when unusable.
  function normDate(v) {
    if (v === null || v === undefined || v === '') return '';
    if (v instanceof Date) return isNaN(v.getTime()) ? '' : fmtDate(v);
    var s = String(v).trim();
    if (!s) return '';
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    if (m) return m[1] + '-' + pad2(Number(m[2])) + '-' + pad2(Number(m[3]));
    var d = new Date(s);
    return isNaN(d.getTime()) ? '' : fmtDate(d);
  }

  // UTC day number for a date string (null when invalid).
  function dayNumber(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normDate(v));
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  // Whole days from `from` to `to` (positive when `to` is later). null if invalid.
  function dayDiff(from, to) {
    var a = dayNumber(from), b = dayNumber(to);
    if (a === null || b === null) return null;
    return Math.round((b - a) / MS_DAY);
  }

  // Money-ish value -> number or null (blank). Accepts "$1,200.50", "(12.00)", numbers, "".
  function numOrNull(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v instanceof Date) return null;
    var s = String(v).trim();
    if (!s) return null;
    var cleaned = s.replace(/[\s$,]/g, '');
    var paren = /^\(.*\)$/.test(cleaned);
    if (paren) cleaned = cleaned.slice(1, -1);
    if (cleaned.charAt(0) === '+') cleaned = cleaned.slice(1);
    var n = Number(cleaned);
    if (!isFinite(n)) return null;
    return paren ? -Math.abs(n) : n;
  }

  function toNum(v) {
    var n = numOrNull(v);
    return n === null ? 0 : n;
  }

  function round2(x) {
    if (!isFinite(x)) return 0;
    var sign = x < 0 ? -1 : 1;
    return sign * Math.round(Math.abs(x) * 100 + 1e-9) / 100;
  }

  // "$1,234.56" / "-$12.00" / "—" for null/blank.
  function money(n) {
    var v = numOrNull(n);
    if (v === null) return '—';
    var neg = v < 0;
    var cents = Math.round(Math.abs(v) * 100);
    var whole = Math.floor(cents / 100);
    var frac = cents % 100;
    var s = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-$' : '$') + s + '.' + pad2(frac);
  }

  // Next ID for a prefix: max existing number + 1, zero-padded to `width`
  // (width defaults to the longest existing digit run, else 3).
  function nextId(prefix, ids, width) {
    prefix = prefix === null || prefix === undefined ? '' : String(prefix);
    var esc = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var re = new RegExp('^' + esc + '(\\d+)$');
    var max = 0, maxLen = 0;
    (ids || []).forEach(function (item) {
      var id = item && typeof item === 'object' ? item.id : item;
      if (id === null || id === undefined) return;
      var m = re.exec(String(id).trim());
      if (!m) return;
      var n = parseInt(m[1], 10);
      if (n > max) max = n;
      if (m[1].length > maxLen) maxLen = m[1].length;
    });
    var w = width === null || width === undefined ? (maxLen || 3) : width;
    var out = String(max + 1);
    while (out.length < w) out = '0' + out;
    return prefix + out;
  }

  // Transaction cash flow: money into the collection (+) or out of it (-).
  // Buy / Upgrade/Part / Trade In: -lineTotal. Sell: +(amount - shipping - fees).
  // Trade Out: +(amount - shipping - fees). Refund / Return: +lineTotal. Gifts: 0.
  function cashFlowFor(type, amount, shipping, fees, lineTotal) {
    switch (type) {
      case 'Buy':
      case 'Upgrade/Part':
      case 'Trade In':
        return -lineTotal;
      case 'Sell':
      case 'Trade Out':
        return amount - shipping - fees;
      case 'Refund':
      case 'Return':
        return lineTotal;
      default:
        return 0; // Gift Received, Gift Given, anything unknown
    }
  }

  // "30d" / 30 / "all" -> number of days, or null for all time.
  function parsePeriod(period) {
    if (period === null || period === undefined) return null;
    if (typeof period === 'number') return period > 0 ? Math.floor(period) : null;
    var s = String(period).trim().toLowerCase();
    if (!s || s === 'all' || s === 'alltime' || s === 'all time' || s === 'all-time') return null;
    var m = /^(\d+)\s*(d|days?)?$/.exec(s);
    if (!m) return null;
    var n = parseInt(m[1], 10);
    return n > 0 ? n : null;
  }

  function normSnapshot(s) {
    s = s || {};
    var value = s.estimatedValue !== null && s.estimatedValue !== undefined ? s.estimatedValue
      : (s.estValue !== null && s.estValue !== undefined ? s.estValue : s.value);
    return {
      row: s.row,
      date: normDate(s.date),
      ownedPens: toNum(s.ownedPens !== null && s.ownedPens !== undefined ? s.ownedPens : s.owned),
      landedCost: toNum(s.landedCost),
      estimatedValue: toNum(value),
      source: s.source === null || s.source === undefined ? '' : String(s.source)
    };
  }

  /* ---------------------------------------------------------------------- build */

  /**
   * Compute the whole collection model from raw sheet rows.
   * @param {object} data  {pens, txns, usage, wishlist, snapshots, settings}
   * @param {string|Date} [today]  "YYYY-MM-DD" (defaults to the real today)
   * @returns {object} {today, rotationDays, pens, txns, usage, totals, spendByMaker,
   *                    spendByMonth, spendByYear, usageStats(period), rotation, snapshots}
   */
  function build(data, today) {
    data = data || {};
    var settings = data.settings || {};

    var rotationDays = numOrNull(settings.rotationDays);
    if (rotationDays === null || rotationDays <= 0) rotationDays = 30;

    var todayStr = normDate(today) || normDate(new Date());

    /* ---- transactions (numeric fields normalized, lineTotal + cashFlow added) ---- */
    var txns = (data.txns || []).map(function (t) {
      var amount = toNum(t.amount);
      var shipping = toNum(t.shipping);
      var fees = toNum(t.fees);
      var tradeValue = toNum(t.tradeValue);
      var lineTotal = round2(amount + shipping + fees);
      var type = t.type === null || t.type === undefined ? '' : String(t.type).trim();
      return {
        row: t.row,
        id: t.id || '',
        date: normDate(t.date),
        penId: t.penId || '',
        type: type,
        counterparty: t.counterparty || '',
        payment: t.payment || '',
        tradeId: t.tradeId || '',
        notes: t.notes || '',
        amount: t.amount === null || t.amount === undefined ? null : amount,
        shipping: t.shipping === null || t.shipping === undefined ? null : shipping,
        fees: t.fees === null || t.fees === undefined ? null : fees,
        tradeValue: t.tradeValue === null || t.tradeValue === undefined ? null : tradeValue,
        lineTotal: lineTotal,
        cashFlow: round2(cashFlowFor(type, amount, shipping, fees, lineTotal)),
        raw: t
      };
    });

    var txnsByPen = new Map();
    txns.forEach(function (t) {
      if (!t.penId) return;
      var arr = txnsByPen.get(t.penId);
      if (!arr) { arr = []; txnsByPen.set(t.penId, arr); }
      arr.push(t);
    });
    txnsByPen.forEach(function (arr) {
      arr.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    });

    /* ---- usage (one use per pen per day: unique dates) ---- */
    var usageRows = (data.usage || []).map(function (u) {
      return {
        row: u.row,
        id: u.id || '',
        date: normDate(u.date),
        penId: u.penId || '',
        refill: u.refill || '',
        note: u.note || '',
        raw: u
      };
    });

    var usageByPen = new Map(); // penId -> {seen: {}, list: [dates ascending]}
    usageRows.forEach(function (u) {
      if (!u.penId || !u.date) return;
      var rec = usageByPen.get(u.penId);
      if (!rec) { rec = { seen: Object.create(null), list: [] }; usageByPen.set(u.penId, rec); }
      if (!rec.seen[u.date]) { rec.seen[u.date] = true; rec.list.push(u.date); }
    });
    usageByPen.forEach(function (rec) { rec.list.sort(); });

    /* ---- pens ---- */
    var penById = new Map();
    var pensOut = (data.pens || []).map(function (p) {
      var id = p.id === null || p.id === undefined ? '' : String(p.id);
      var list = txnsByPen.get(id) || [];

      var status = 'Owned', statusDate = null, acquired = null;
      var landed = 0, proceeds = 0, proceedsSales = 0, proceedsTrades = 0;
      var cashIn = 0, cashOut = 0;

      list.forEach(function (t) {
        // Status: latest disposal wins.
        var mapped = DISPOSAL_STATUS[t.type];
        if (mapped && (statusDate === null || t.date >= statusDate)) {
          statusDate = t.date;
          status = mapped;
        }
        // Acquired: earliest acquisition date.
        if (ACQUIRE_TYPES[t.type] && t.date && (acquired === null || t.date < acquired)) acquired = t.date;
        // Landed cost: acquisitions + Trade In trade value - Refund - Return.
        if (COST_TYPES[t.type]) landed += t.lineTotal;
        if (t.type === 'Trade In') landed += t.tradeValue;
        if (t.type === 'Refund' || t.type === 'Return') landed -= t.lineTotal;
        // Proceeds.
        if (t.type === 'Sell') {
          var ps = t.amount - t.shipping - t.fees;
          proceeds += ps; proceedsSales += ps;
        }
        if (t.type === 'Trade Out') {
          var pt = t.tradeValue + t.amount - t.shipping - t.fees;
          proceeds += pt; proceedsTrades += pt;
        }
        // Cash in/out for this pen.
        if (t.cashFlow > 0) cashIn += t.cashFlow;
        else if (t.cashFlow < 0) cashOut += -t.cashFlow;
      });

      landed = round2(landed);
      proceeds = round2(proceeds);

      var useRec = usageByPen.get(id);
      var useDates = useRec ? useRec.list.slice() : [];
      var daysUsed = useDates.length;
      var lastUsed = daysUsed ? useDates[daysUsed - 1] : null;
      var daysSinceUsed = lastUsed ? dayDiff(lastUsed, todayStr) : null;
      var costPerUse = daysUsed > 0 ? round2(landed / daysUsed) : null;

      // Rotation: owned pens only.
      var rotation = '';
      if (status === 'Owned') {
        if (!lastUsed) rotation = 'Never logged';
        else if (daysSinceUsed !== null && daysSinceUsed >= rotationDays) rotation = 'Rotate';
      }

      var realized = (status === 'Sold' || status === 'Traded') ? round2(proceeds - landed) : null;
      var realizedFromSales = status === 'Sold' ? round2(proceedsSales - landed) : null;
      var realizedFromTrades = status === 'Traded' ? round2(proceedsTrades - landed) : null;

      var estValue = numOrNull(p.estValue);
      var photoIds = Array.isArray(p.photoIds)
        ? p.photoIds.slice()
        : (p.photoIds ? String(p.photoIds).split(',').map(function (s) { return s.trim(); }).filter(Boolean) : []);

      var pen = Object.assign({}, p, {
        id: id,
        maker: p.maker === null || p.maker === undefined ? '' : String(p.maker),
        model: p.model === null || p.model === undefined ? '' : String(p.model),
        photoIds: photoIds,
        estValue: estValue,
        status: status,
        acquired: acquired,
        landedCost: landed,
        proceeds: proceeds,
        realized: realized,
        realizedFromSales: realizedFromSales,
        realizedFromTrades: realizedFromTrades,
        daysUsed: daysUsed,
        lastUsed: lastUsed,
        daysSinceUsed: daysSinceUsed,
        costPerUse: costPerUse,
        rotation: rotation,
        cashIn: round2(cashIn),
        cashOut: round2(cashOut),
        txns: list,
        usageDates: useDates
      });
      penById.set(id, pen);
      return pen;
    });

    /* ---- totals ---- */
    var statusCounts = {};
    STATUSES.forEach(function (s) { statusCounts[s] = 0; });

    var totals = {
      totalSpent: 0,
      cashIn: 0,
      cashOut: 0,
      netCash: 0,
      realizedPL: 0,
      realizedFromSales: 0,
      realizedFromTrades: 0,
      estimatedValue: 0,
      unvaluedOwned: 0,
      unrealized: 0,
      landedOwned: 0,
      pensEver: pensOut.length,
      ownedNow: 0,
      sold: 0,
      traded: 0,
      gifted: 0,
      returned: 0,
      statusCounts: statusCounts,
      usesLast30Days: 0,
      usesTotal: 0,
      pensToRotate: 0
    };

    pensOut.forEach(function (p) {
      statusCounts[p.status] = (statusCounts[p.status] || 0) + 1;
      if (p.realized !== null) {
        totals.realizedPL += p.realized;
        if (p.status === 'Sold') totals.realizedFromSales += p.realized;
        if (p.status === 'Traded') totals.realizedFromTrades += p.realized;
      }
      if (p.status === 'Owned') {
        totals.ownedNow += 1;
        totals.landedOwned += p.landedCost;
        if (p.estValue === null) {
          totals.unvaluedOwned += 1;
        } else {
          totals.estimatedValue += p.estValue;
          totals.unrealized += p.estValue - p.landedCost;
        }
        if (p.rotation === 'Rotate') totals.pensToRotate += 1;
      }
    });
    totals.sold = statusCounts.Sold || 0;
    totals.traded = statusCounts.Traded || 0;
    totals.gifted = statusCounts.Gifted || 0;
    totals.returned = statusCounts.Returned || 0;

    /* ---- cash flow aggregates ---- */
    var makerSpend = new Map();
    var monthSpend = new Map();
    var yearSpend = new Map();

    txns.forEach(function (t) {
      if (t.cashFlow > 0) totals.cashIn += t.cashFlow;
      else if (t.cashFlow < 0) totals.cashOut += -t.cashFlow;

      if (!has(SPEND_TYPES, t.type)) return;
      var spend = -t.cashFlow; // Buy/Upgrade/Part/Trade In: +lineTotal; Refund/Return: -lineTotal
      totals.totalSpent += spend;

      var pen = penById.get(t.penId);
      var maker = pen && pen.maker ? pen.maker.trim() : 'Unknown';
      if (!maker) maker = 'Unknown';
      makerSpend.set(maker, (makerSpend.get(maker) || 0) + spend);

      var precision = t.datePrecision || '';
      if (!precision && t.notes) {
        if (/Purchase month:/i.test(t.notes)) precision = 'month';
        else if (/Purchase year:/i.test(t.notes)) precision = 'year';
        else if (/Purchase: long ago/i.test(t.notes)) precision = 'longago';
      }
      if (t.date && precision !== 'longago') {
        var mk = t.date.slice(0, 7);
        var yr = t.date.slice(0, 4);
        if (precision !== 'year') monthSpend.set(mk, (monthSpend.get(mk) || 0) + spend);
        yearSpend.set(yr, (yearSpend.get(yr) || 0) + spend);
      }
    });

    totals.totalSpent = round2(totals.totalSpent);
    totals.cashIn = round2(totals.cashIn);
    totals.cashOut = round2(totals.cashOut);
    totals.netCash = round2(totals.cashIn - totals.cashOut);
    totals.realizedPL = round2(totals.realizedPL);
    totals.realizedFromSales = round2(totals.realizedFromSales);
    totals.realizedFromTrades = round2(totals.realizedFromTrades);
    totals.estimatedValue = round2(totals.estimatedValue);
    totals.unrealized = round2(totals.unrealized);
    totals.landedOwned = round2(totals.landedOwned);

    /* ---- usage aggregates (unique pen/day) ---- */
    usageByPen.forEach(function (rec) {
      rec.list.forEach(function (d) {
        totals.usesTotal += 1;
        var diff = dayDiff(d, todayStr);
        // Last 30 days, inclusive of today and today-30 (matches Sheet COUNTIFS >= TODAY()-30).
        if (diff !== null && diff >= 0 && diff <= 30) totals.usesLast30Days += 1;
      });
    });

    /* ---- spend breakdowns ---- */
    var spendByMaker = Array.from(makerSpend.entries()).map(function (e) {
      return { maker: e[0], spend: round2(e[1]) };
    }).sort(function (a, b) {
      return (b.spend - a.spend) || a.maker.localeCompare(b.maker);
    });

    var spendByMonth = Array.from(monthSpend.entries()).map(function (e) {
      return { month: e[0], spend: round2(e[1]) };
    }).sort(function (a, b) {
      return a.month < b.month ? -1 : a.month > b.month ? 1 : 0;
    });

    var spendByYear = Array.from(yearSpend.entries()).map(function (e) {
      return { year: e[0], spend: round2(e[1]) };
    }).sort(function (a, b) {
      return a.year < b.year ? -1 : a.year > b.year ? 1 : 0;
    });

    /* ---- rotation: owned pens, never logged first, then longest idle ---- */
    var rotation = pensOut.filter(function (p) { return p.status === 'Owned'; }).sort(function (a, b) {
      var an = a.daysSinceUsed === null, bn = b.daysSinceUsed === null;
      if (an !== bn) return an ? -1 : 1;
      if (!an && !bn && b.daysSinceUsed !== a.daysSinceUsed) return b.daysSinceUsed - a.daysSinceUsed;
      var al = (a.maker + ' ' + a.model).trim().toLowerCase();
      var bl = (b.maker + ' ' + b.model).trim().toLowerCase();
      return al < bl ? -1 : al > bl ? 1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });

    /* ---- snapshots ---- */
    var snapshots = (data.snapshots || []).map(normSnapshot).filter(function (s) {
      return !!s.date;
    }).sort(function (a, b) {
      return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
    });

    /* ---- usageStats(period): most/least used owned pens for a period ---- */
    // period: number of days, "30d" / "90d", or "all" / null.
    function usageStats(period) {
      var days = parsePeriod(period);
      var per = new Map(); // penId -> {uses, last}

      usageByPen.forEach(function (rec, penId) {
        var count = 0, last = null;
        rec.list.forEach(function (d) {
          if (days !== null) {
            var diff = dayDiff(d, todayStr);
            if (diff === null || diff < 0 || diff > days) return;
          }
          count += 1;
          last = d;
        });
        if (count > 0) per.set(penId, { uses: count, last: last });
      });

      var rows = pensOut.filter(function (p) { return p.status === 'Owned'; }).map(function (p) {
        var r = per.get(p.id);
        return {
          id: p.id,
          maker: p.maker,
          model: p.model,
          uses: r ? r.uses : 0,
          lastUsed: r ? r.last : null,
          lastUsedEver: p.lastUsed,
          daysSinceUsed: p.daysSinceUsed,
          rotation: p.rotation
        };
      });

      function label(r) { return (r.maker + ' ' + r.model).trim().toLowerCase(); }

      var mostUsed = rows.filter(function (r) { return r.uses > 0; }).sort(function (a, b) {
        return (b.uses - a.uses) || label(a).localeCompare(label(b));
      });
      var leastUsed = rows.slice().sort(function (a, b) {
        return (a.uses - b.uses) || label(a).localeCompare(label(b));
      });

      var totalUses = rows.reduce(function (sum, r) { return sum + r.uses; }, 0);

      return {
        period: days === null ? 'all' : days + 'd',
        days: days,
        totalUses: totalUses,
        mostUsed: mostUsed,
        leastUsed: leastUsed
      };
    }

    return {
      today: todayStr,
      rotationDays: rotationDays,
      pens: pensOut,
      txns: txns,
      usage: usageRows,
      totals: totals,
      spendByMaker: spendByMaker,
      spendByMonth: spendByMonth,
      spendByYear: spendByYear,
      usageStats: usageStats,
      rotation: rotation,
      snapshots: snapshots
    };
  }

  /* --------------------------------------------------------------------- export */

  global.MPModel = {
    build: build,
    money: money,
    nextId: nextId,
    isoDate: normDate,
    dayDiff: dayDiff
  };
})(typeof window !== 'undefined' ? window : this);
