/* collection/demo-data.js — in-memory mock collection for ?demo=1.
 * Never calls Google. All names below are product catalog names; no personal data.
 */
(function () {
  'use strict';

  function svgPen(body, accent, label) {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">' +
      '<rect width="400" height="300" fill="#f3eadb"/>' +
      '<g transform="translate(40 150) rotate(-18)">' +
      '<rect x="0" y="-16" width="250" height="32" rx="14" fill="' + body + '"/>' +
      '<rect x="250" y="-12" width="46" height="24" rx="6" fill="' + accent + '"/>' +
      '<polygon points="296,-10 330,0 296,10" fill="#c9cdd3"/>' +
      '<rect x="30" y="-22" width="10" height="18" rx="3" fill="' + accent + '"/>' +
      '</g>' +
      '<text x="200" y="278" text-anchor="middle" font-family="sans-serif" font-size="16" fill="#6b5b4b">' + label + '</text>' +
      '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function daysAgo(n) {
    var d = new Date();
    d.setDate(d.getDate() - n);
    var p = function (x) { return (x < 10 ? '0' : '') + x; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  var photos = {
    'demo-photo-1': svgPen('#8d939c', '#3f4650', 'Demo photo'),
    'demo-photo-2': svgPen('#b08d57', '#5c4526', 'Demo photo'),
    'demo-photo-3': svgPen('#4f6f8f', '#22384d', 'Demo photo')
  };

  var db = {
    pens: [
      { id: 'P-001', maker: 'Tactile Turn', model: 'Bolt Action', variant: 'Stonewashed titanium', material: 'Titanium', mechanism: 'Bolt', catalogId: 'sw:tactile-turn:p:15116894568816', officialPhoto: 'https://cdn.jsdelivr.net/gh/machinedpens/pen-history-assets@main/tactile-turn/thumb/aluminum-bolt-action-pen.webp', photoIds: [], photoLink: '', estValue: 165, valueDate: daysAgo(20), condition: 'Excellent', storage: 'Case', notes: '' },
      { id: 'P-002', maker: 'BilletSPIN', model: 'Soul Pen', variant: 'Zirconium', material: 'Zirconium', mechanism: 'Bolt', catalogId: '', officialPhoto: 'https://cdn.jsdelivr.net/gh/machinedpens/pen-history-assets@main/billetspin/thumb/distressed-zirc-soul-pen.webp', photoIds: [], photoLink: '', estValue: 210, valueDate: daysAgo(20), condition: 'Excellent', storage: 'Case', notes: '' },
      { id: 'P-003', maker: 'Grimsmo', model: 'Saga', variant: 'Raw titanium', material: 'Titanium', mechanism: 'Bolt', catalogId: 'sw:grimsmo:68915936133208', officialPhoto: 'https://cdn.jsdelivr.net/gh/machinedpens/pen-history-assets@main/grimsmo/thumb/saga-0047-launch.webp', photoIds: [], photoLink: '', estValue: 340, valueDate: daysAgo(20), condition: 'Good', storage: 'Desk', notes: '' },
      { id: 'P-004', maker: 'MachineWise', model: 'ROTA V1', variant: 'Raw titanium', material: 'Titanium', mechanism: 'Bolt', catalogId: '', officialPhoto: 'https://cdn.jsdelivr.net/gh/machinedpens/pen-history-assets@main/machinewise/thumb/rota-v1-raw-titanium.webp', photoIds: [], photoLink: '', estValue: null, valueDate: '', condition: 'Good', storage: 'Drawer', notes: '' },
      { id: 'P-005', maker: 'Magnus Pens', model: 'The One', variant: 'Stealth matte', material: 'Titanium', mechanism: 'Bolt', catalogId: '', officialPhoto: 'https://cdn.jsdelivr.net/gh/machinedpens/pen-history-assets@main/magnus-pens/thumb/the-one-stealth-matte.webp', photoIds: [], photoLink: '', estValue: 150, valueDate: daysAgo(40), condition: 'Good', storage: '', notes: 'Sold to a collector' },
      { id: 'P-006', maker: 'Oz Machine Company', model: 'Little John', variant: 'Satin', material: 'Titanium', mechanism: 'Bolt', catalogId: '', officialPhoto: 'https://cdn.jsdelivr.net/gh/machinedpens/pen-history-assets@main/oz-machine-company/thumb/little-john-satin-blurple-accents.webp', photoIds: [], photoLink: '', estValue: null, valueDate: '', condition: '', storage: '', notes: '' },
      { id: 'P-007', maker: 'Seguin', model: 'Seguin Ink V1', variant: 'Tumbled', material: 'Titanium', mechanism: 'Click', catalogId: '', officialPhoto: 'https://cdn.jsdelivr.net/gh/machinedpens/pen-history-assets@main/seguin/thumb/seguin-ink-v1-tumbled.webp', photoIds: [], photoLink: '', estValue: 120, valueDate: daysAgo(10), condition: 'New', storage: 'Case', notes: '' },
      { id: 'P-008', maker: 'Confounded Machine', model: 'MK1A Space Pen', variant: 'Aluminum', material: 'Aluminum', mechanism: 'Bolt', catalogId: 'hist:confounded-machine:mk1a-space-pen', officialPhoto: 'https://cdn.jsdelivr.net/gh/machinedpens/pen-history-assets@main/confounded-machine/thumb/mk1a-space-pen.webp', photoIds: [], photoLink: '', estValue: null, valueDate: '', condition: '', storage: '', notes: 'Gifted' }
    ],
    txns: [
      { id: 'T-0001', date: '2025-02-14', penId: 'P-001', type: 'Buy', counterparty: 'Maker site', amount: 145, shipping: 8, fees: 0, tradeValue: '', payment: 'Credit card', tradeId: '', notes: '' },
      { id: 'T-0002', date: '2025-04-02', penId: 'P-002', type: 'Buy', counterparty: 'Maker site', amount: 195, shipping: 0, fees: 0, tradeValue: '', payment: 'PayPal', tradeId: '', notes: '' },
      { id: 'T-0003', date: '2025-05-18', penId: 'P-005', type: 'Buy', counterparty: 'Maker site', amount: 125, shipping: 6, fees: 0, tradeValue: '', payment: 'Credit card', tradeId: '', notes: '' },
      { id: 'T-0004', date: '2025-06-21', penId: 'P-003', type: 'Buy', counterparty: 'Drop', amount: 325, shipping: 12, fees: 0, tradeValue: '', payment: 'Credit card', tradeId: '', notes: '' },
      { id: 'T-0005', date: '2025-08-09', penId: 'P-001', type: 'Upgrade/Part', counterparty: 'Maker site', amount: 28, shipping: 4, fees: 0, tradeValue: '', payment: 'Credit card', tradeId: '', notes: 'Titanium clip' },
      { id: 'T-0006', date: '2025-09-30', penId: 'P-006', type: 'Buy', counterparty: 'Maker site', amount: 200, shipping: 0, fees: 0, tradeValue: '', payment: 'Venmo', tradeId: '', notes: '' },
      { id: 'T-0007', date: '2025-11-12', penId: 'P-005', type: 'Sell', counterparty: 'Collector', amount: 160, shipping: 7, fees: 5, tradeValue: '', payment: 'PayPal', tradeId: '', notes: '' },
      { id: 'T-0008', date: '2026-01-16', penId: 'P-004', type: 'Buy', counterparty: 'Maker site', amount: 185, shipping: 5, fees: 0, tradeValue: '', payment: 'Credit card', tradeId: '', notes: '' },
      { id: 'T-0009', date: '2026-03-04', penId: 'P-006', type: 'Trade Out', counterparty: 'Trade partner', amount: 0, shipping: 0, fees: 0, tradeValue: 220, payment: 'Trade', tradeId: 'TR-001', notes: '' },
      { id: 'T-0010', date: '2026-03-04', penId: 'P-007', type: 'Trade In', counterparty: 'Trade partner', amount: 20, shipping: 0, fees: 0, tradeValue: 220, payment: 'Trade', tradeId: 'TR-001', notes: 'Paid $20 difference' },
      { id: 'T-0011', date: '2026-05-22', penId: 'P-008', type: 'Gift Received', counterparty: '', amount: 0, shipping: 0, fees: 0, tradeValue: '', payment: '', tradeId: '', notes: '' },
      { id: 'T-0012', date: daysAgo(48), penId: 'P-002', type: 'Upgrade/Part', counterparty: 'Maker site', amount: 35, shipping: 0, fees: 0, tradeValue: '', payment: 'Credit card', tradeId: '', notes: 'Replacement bolt' }
    ],
    usage: [],
    wishlist: [
      { id: 'W-001', maker: 'Grimsmo', model: 'Norseman', variant: 'Titanium', targetPrice: 450, priority: 'High', link: '', notes: '', bought: '' },
      { id: 'W-002', maker: 'BilletSPIN', model: 'Campen', variant: '', targetPrice: 180, priority: 'Medium', link: '', notes: 'Watch for a restock', bought: '' , catalogId: 'sw:billetspin-fusion:63179497ac6a307a04d96649' }
    ],
    snapshots: [
      { date: '2026-07-01', ownedPens: 5, landedCost: 1120, estValue: 1180, source: 'Manual' },
      { date: '2026-08-01', ownedPens: 5, landedCost: 1120, estValue: 1210, source: 'Monthly' },
      { date: '2026-09-01', ownedPens: 5, landedCost: 1155, estValue: 1240, source: 'Monthly' },
      { date: '2026-10-01', ownedPens: 5, landedCost: 1155, estValue: 1230, source: 'Monthly' },
      { date: '2026-11-01', ownedPens: 5, landedCost: 1155, estValue: 1265, source: 'Monthly' },
      { date: '2026-12-01', ownedPens: 5, landedCost: 1155, estValue: 1285, source: 'Monthly' }
    ],
    settings: { 'Rotation days': 30, 'Monthly snapshot': 'Off', rotationDays: 30, monthlySnapshot: 'Off' }
  };

  // Usage spread: P-001 used often and today-ish, P-003 idle > 30 days, P-004 never logged.
  var plan = [
    ['P-001', [0, 2, 5, 8, 12, 15, 19, 23, 27, 33, 40, 48]],
    ['P-002', [1, 6, 11, 18, 26, 35]],
    ['P-003', [41, 55, 70]],
    ['P-007', [3, 9, 16, 29]],
    ['P-008', [7, 21]]
  ];
  var n = 1;
  plan.forEach(function (pair) {
    pair[1].forEach(function (d) {
      db.usage.push({ id: 'U-' + String(n++).padStart(4, '0'), date: daysAgo(d), penId: pair[0], refill: '', note: '' });
    });
  });

  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function later(v) { return new Promise(function (res) { setTimeout(function () { res(v); }, 40); }); }
  function find(list, id) {
    for (var i = 0; i < list.length; i++) if (String(list[i].id) === String(id)) return list[i];
    return null;
  }
  function remove(list, id) {
    var i = list.findIndex(function (x) { return String(x.id) === String(id); });
    if (i >= 0) list.splice(i, 1);
  }

  window.MPDemo = {
    loadAll: function () { return later(clone(db)); },
    addPen: function (p) { var c = clone(p); c.photoIds = c.photoIds || []; db.pens.push(c); return later({ id: c.id }); },
    updatePen: function (id, fields) {
      var p = find(db.pens, id);
      if (p) Object.keys(fields || {}).forEach(function (k) { p[k] = fields[k]; });
      return later({ id: id });
    },
    deletePenRow: function (id) { remove(db.pens, id); return later(); },
    addTxn: function (t) { db.txns.push(clone(t)); return later({ id: t.id }); },
    updateTxn: function (id, fields) {
      var t = find(db.txns, id);
      if (t) Object.keys(fields || {}).forEach(function (k) { t[k] = fields[k]; });
      return later({ id: id });
    },
    deleteTxn: function (id) { remove(db.txns, id); return later(); },
    addUsage: function (u) { db.usage.push(clone(u)); return later({ id: u.id }); },
    updateUsage: function (id, fields) {
      var u = find(db.usage, id);
      if (!u) return Promise.reject(new Error('Usage entry not found.'));
      if (fields && 'refill' in fields) u.refill = fields.refill;
      if (fields && 'note' in fields) u.note = fields.note;
      return later({ id: id });
    },
    deleteUsage: function (id) { remove(db.usage, id); return later(); },
    addWish: function (w) { db.wishlist.push(clone(w)); return later({ id: w.id }); },
    updateWish: function (id, fields) {
      var w = find(db.wishlist, id);
      if (w) Object.keys(fields || {}).forEach(function (k) { w[k] = fields[k]; });
      return later({ id: id });
    },
    deleteWish: function (id) { remove(db.wishlist, id); return later(); },
    addSnapshot: function (s) { db.snapshots.push(clone(s)); return later(); },
    setSetting: function (key, value) {
      db.settings[key] = value;
      if (key === 'Rotation days') db.settings.rotationDays = Number(value) || 30;
      if (key === 'Monthly snapshot') db.settings.monthlySnapshot = String(value);
      return later();
    },
    setPenPhotos: function (penId, ids) {
      var p = find(db.pens, penId);
      if (p) p.photoIds = (ids || []).slice();
      return later();
    },
    uploadPhoto: function (blob) {
      var id = 'demo-upload-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
      return new Promise(function (res) {
        var r = new FileReader();
        r.onload = function () { setTimeout(function () { res(r.result); }, 250); };
        r.onerror = function () { res(''); };
        r.readAsDataURL(blob);
      });
    },
    photoBlobUrl: function (id) { return later(photos[id] || ''); },
    trashPhoto: function () { return later(); },
    links: function () { return { sheetUrl: '', folderUrl: '' }; }
  };
})();
