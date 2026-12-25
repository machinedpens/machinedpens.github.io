/* Playable Terminal theme (Terminal only, light and dark).
   Loaded on demand by the small loader in index.html / stock-watch/index.html only while
   <html data-family="terminal">, so other themes never download this file.
   Home page: a command prompt under the map, and a one-time startup screen.
   Stock Watch: the Latest list is styled as a log by style.css (no DOM changes there).
   Only makers from makers.json (the map's makers) are ever listed. All output is built
   with DOM nodes and textContent, never innerHTML. */
(function (root) {
  "use strict";

  var COUNTRY_NAMES = {
    US: "United States", CA: "Canada", UK: "United Kingdom", GB: "United Kingdom", JP: "Japan",
    ZA: "South Africa", AU: "Australia", NZ: "New Zealand", PH: "Philippines", TR: "Turkey",
    BE: "Belgium", RO: "Romania", RU: "Russia", CN: "China", HU: "Hungary", PL: "Poland",
    DE: "Germany", FR: "France", IT: "Italy", ES: "Spain", NL: "Netherlands", CH: "Switzerland",
    AT: "Austria", IE: "Ireland", SE: "Sweden", DK: "Denmark", NO: "Norway", FI: "Finland",
    CZ: "Czechia", PT: "Portugal", GR: "Greece", KR: "South Korea", IN: "India", MX: "Mexico"
  };
  var COUNTRY_ALIASES = {
    us: "US", usa: "US", "u s": "US", "u s a": "US", america: "US", "united states": "US",
    "united states of america": "US", "the states": "US",
    uk: "UK", gb: "UK", "u k": "UK", britain: "UK", "great britain": "UK", england: "UK", "united kingdom": "UK",
    ca: "CA", can: "CA", canada: "CA",
    jp: "JP", jpn: "JP", japan: "JP",
    aus: "AU", nz: "NZ", "new zealand": "NZ", za: "ZA", rsa: "ZA", "south africa": "ZA",
    ph: "PH", philippines: "PH", "the philippines": "PH", tr: "TR", turkey: "TR", turkiye: "TR",
    pl: "PL", poland: "PL", be: "BE", belgium: "BE", ro: "RO", romania: "RO", ru: "RU", russia: "RU",
    cn: "CN", china: "CN", hu: "HU", hungary: "HU"
  };
  var COMMANDS = null; // set to ALL_COMMANDS below
  var BOOT_KEY = "maker-map-terminal-boot";

  function norm(s) {
    return String(s == null ? "" : s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
      .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
  }
  function countryName(code) { return COUNTRY_NAMES[code] || code || "Location unknown"; }
  function codeOf(m) { return m.country === "GB" ? "UK" : (m.country || "unknown"); }

  function onMapMakers(data) {
    var list = (data && Array.isArray(data.makers)) ? data.makers : [];
    return list.filter(function (m) { return m && m.slug && m.name && !("private" in m); });
  }

  function parse(line) {
    var raw = String(line == null ? "" : line).trim().replace(/^[$>]\s*/, "");
    if (!raw) return { cmd: "", arg: "", raw: "" };
    var m = raw.match(/^(\S+)\s*([\s\S]*)$/);
    return { cmd: m[1].toLowerCase(), arg: m[2].trim(), raw: raw };
  }

  function levenshtein(a, b) {
    var d = [], i, j;
    for (i = 0; i <= a.length; i++) d[i] = [i];
    for (j = 1; j <= b.length; j++) d[0][j] = j;
    for (i = 1; i <= a.length; i++) for (j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    return d[a.length][b.length];
  }
  function closestCommand(word) {
    var best = null, bd = 99;
    COMMANDS.forEach(function (c) { var d = levenshtein(word, c); if (d < bd) { bd = d; best = c; } });
    return bd <= 2 ? best : null;
  }

  function findCountry(arg, makers) {
    var k = norm(arg);
    if (!k) return null;
    var codes = {};
    makers.forEach(function (m) { codes[codeOf(m)] = true; });
    if (COUNTRY_ALIASES[k] && codes[COUNTRY_ALIASES[k]]) return COUNTRY_ALIASES[k];
    var found = null;
    Object.keys(codes).forEach(function (c) {
      if (norm(c) === k || norm(countryName(c)) === k) found = c;
    });
    return found;
  }

  function countriesWithCounts(makers) {
    var counts = {};
    makers.forEach(function (m) { var c = codeOf(m); counts[c] = (counts[c] || 0) + 1; });
    return Object.keys(counts).map(function (c) { return { code: c, name: countryName(c), n: counts[c] }; })
      .sort(function (a, b) { return b.n - a.n || a.name.localeCompare(b.name); });
  }

  // Fuzzy maker lookup: exact name/slug, then prefix/substring, then Fuse.js when available.
  function findMakers(q, makers, FuseCtor) {
    var k = norm(q);
    if (!k) return [];
    var exact = makers.filter(function (m) { return norm(m.name) === k || norm(m.slug) === k; });
    if (exact.length) return exact;
    var starts = makers.filter(function (m) { return norm(m.name).indexOf(k) === 0 || norm(m.slug).indexOf(k) === 0; });
    if (starts.length) return starts;
    var contains = makers.filter(function (m) { return norm(m.name).indexOf(k) >= 0; });
    if (contains.length) return contains;
    if (typeof FuseCtor === "function" && k.length >= 2) {
      try {
        var f = new FuseCtor(makers, { keys: ["name", "slug"], threshold: 0.4, ignoreLocation: true, minMatchCharLength: 2 });
        return f.search(q).slice(0, 5).map(function (r) { return r.item; });
      } catch (e) { /* fall through */ }
    }
    return [];
  }

  function place(m) {
    var parts = [];
    if (m.city) parts.push(m.city);
    if (m.region && m.country !== "UK") parts.push(m.region);
    var c = countryName(codeOf(m));
    if (c && parts.indexOf(c) < 0) parts.push(c);
    return parts.join(", ");
  }
  function words(list) {
    return (list || []).map(function (s) { return String(s).replace(/-/g, " "); }).join(", ");
  }

  /* ---------------- hardcore helpers (pure, also exported for tests) ---------------- */
  var COLORS = ["green", "amber", "ice"];
  var COLOR_KEY = "maker-map-terminal-color";
  var ALL_COMMANDS = ["help", "ls", "open", "cat", "grep", "stock", "tail", "random", "color", "fullscreen",
    "clear", "reboot", "whoami", "neofetch", "exit", "sudo"];
  COMMANDS = ALL_COMMANDS;
  var TAKES_ARG = { ls: 1, open: 1, cat: 1, grep: 1, stock: 1, tail: 1, color: 1, sudo: 1 };

  function commonPrefix(list) {
    if (!list.length) return "";
    var p = list[0];
    list.forEach(function (s) { while (s.toLowerCase().indexOf(p.toLowerCase()) !== 0) p = p.slice(0, -1); });
    return p;
  }

  // Tab completion. Returns { value, matches, completed } where matches are the candidates
  // when more than one remains (to list), and value is the new input text.
  function completeInput(line, makers) {
    var s = String(line == null ? "" : line);
    var list = makers || [];
    var m = s.match(/^(\s*)(\S*)(\s+)([\s\S]*)$/);
    var cands = [], prefix, head;
    if (!m) {
      prefix = s.replace(/^\s+/, "");
      head = s.slice(0, s.length - prefix.length);
      var pc = prefix.toLowerCase();
      cands = ALL_COMMANDS.filter(function (c) { return c.indexOf(pc) === 0; });
      if (cands.length === 1) return { value: head + cands[0] + (TAKES_ARG[cands[0]] ? " " : ""), matches: [], completed: true };
    } else {
      var cmd = m[2].toLowerCase(), rest = m[4];
      head = m[1] + m[2] + m[3];
      prefix = rest;
      var pr = norm(prefix);
      var add = function (label) { if (!pr || norm(label).indexOf(pr) === 0) cands.push(label); };
      if (cmd === "open" || cmd === "cat" || cmd === "stock" || cmd === "show") {
        list.forEach(function (mk) { add(mk.name); });
      } else if (cmd === "ls" || cmd === "list") {
        var seen = {};
        list.forEach(function (mk) { var n = countryName(codeOf(mk)); if (!seen[n]) { seen[n] = 1; add(n); } });
      } else if (cmd === "color") {
        COLORS.forEach(add);
      } else if (cmd === "tail") {
        add("stock");
      } else if (cmd === "sudo") {
        add("buy pen"); add("buy autmog");
      }
      cands.sort(function (a, b) { return a.localeCompare(b); });
      if (cands.length === 1) return { value: head + cands[0], matches: [], completed: true };
    }
    if (!cands.length) return { value: s, matches: [], completed: false };
    var cp = commonPrefix(cands);
    var value = cp.length > prefix.length ? head + cp : s;
    return { value: value, matches: cands, completed: false };
  }

  function grepMakers(term, makers) {
    var k = norm(term);
    if (!k) return [];
    var kc = k.replace(/ /g, "");
    return (makers || []).filter(function (m) {
      var fields = [m.name, m.city, m.region, m.region_name, countryName(codeOf(m)), m.previously, m.status_note, m.status_label]
        .concat(m.materials || [], m.mechanisms || [], m.pen_types || [], m.unique_mechanisms || []);
      return fields.some(function (f) {
        if (!f) return false;
        var n = norm(f);
        return n.indexOf(k) >= 0 || n.replace(/ /g, "").indexOf(kc) >= 0;
      });
    }).sort(function (a, b) { return a.name.localeCompare(b.name); });
  }

  function isPrivate(x) { return !!(x && typeof x === "object" && "private" in x); }

  // In-stock pens from makers' own shops only (no retailer listings), on-map makers only.
  function stockItems(restocks, makers) {
    var bySlug = {};
    (makers || []).forEach(function (m) { bySlug[m.slug] = m; });
    var out = [];
    var sn = (restocks && restocks.stock_now) || {};
    Object.keys(sn).forEach(function (id) {
      var w = sn[id];
      if (!w || w.retailer || isPrivate(w)) return;
      var mk = w.maker_slug && bySlug[w.maker_slug];
      if (!mk) return;
      (w.items || []).forEach(function (it) {
        if (!it || isPrivate(it)) return;
        if (it.maker && !bySlug[it.maker]) return;
        out.push({ slug: mk.slug, maker: mk.name, name: it.product || it.name || "", full: it.name || "",
          url: it.product_url || it.url || "", price: it.price || null, preorder: !!it.preorder || w.stock_label === "preorder" });
      });
    });
    return out;
  }

  function stockByMaker(items) {
    var g = {};
    items.forEach(function (it) { (g[it.slug] = g[it.slug] || { slug: it.slug, maker: it.maker, items: [] }).items.push(it); });
    return Object.keys(g).map(function (k) { return g[k]; })
      .sort(function (a, b) { return b.items.length - a.items.length || a.maker.localeCompare(b.maker); });
  }

  // Latest stock events from makers' own shops, on-map makers only, newest first.
  function tailEvents(restocks, makers, n) {
    var bySlug = {};
    (makers || []).forEach(function (m) { bySlug[m.slug] = m; });
    return ((restocks && restocks.restocks) || []).filter(function (e) {
      return e && !isPrivate(e) && e.maker_slug && bySlug[e.maker_slug];
    }).sort(function (a, b) { return String(b.detected_at).localeCompare(String(a.detected_at)); })
      .slice(0, n || 12).map(function (e) {
        return { type: e.type, slug: e.maker_slug, maker: bySlug[e.maker_slug].name, name: e.product || e.product_name || "",
          url: e.product_url || "", at: e.detected_at };
      });
  }

  function priceText(p) {
    if (!p || p.amount == null) return "";
    var cur = p.currency || "USD";
    var sym = cur === "USD" ? "$" : cur === "CAD" ? "CA$" : cur === "GBP" ? "\u00a3" : cur === "EUR" ? "\u20ac" : cur + " ";
    return sym + p.amount;
  }

  /* ---------------- browser only below ---------------- */
  if (typeof window === "undefined" || typeof document === "undefined") {
    if (typeof module !== "undefined" && module.exports) {
      module.exports = { parse: parse, norm: norm, findCountry: findCountry, countriesWithCounts: countriesWithCounts,
        findMakers: findMakers, closestCommand: closestCommand, onMapMakers: onMapMakers, place: place,
        completeInput: completeInput, grepMakers: grepMakers, stockItems: stockItems, stockByMaker: stockByMaker,
        tailEvents: tailEvents, priceText: priceText, commands: ALL_COMMANDS, colors: COLORS };
    }
    return;
  }

  var doc = document, html = doc.documentElement;
  var path = location.pathname.replace(/index\.html$/, "");
  var isHome = path === "/" || path === "";
  var isSW = /^\/stock-watch\/?$/.test(path);
  var params;
  try { params = new URLSearchParams(location.search); } catch (e) { params = new URLSearchParams(""); }
  function isTerminal() { return html.getAttribute("data-family") === "terminal"; }
  function paperView() { return params.get("still") === "1" || params.get("print") === "1" || doc.body.classList.contains("still"); }
  function reducedMotion() { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } }

  var dataPromise = null;
  function loadMakers() {
    if (!dataPromise) {
      dataPromise = fetch("/makers.json", { credentials: "same-origin" }).then(function (r) {
        if (!r.ok) throw new Error("makers.json " + r.status);
        return r.json();
      }).then(onMapMakers);
    }
    return dataPromise;
  }

  function el(tag, cls, text) {
    var e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /* ---------------- startup screen ---------------- */
  var bootDone = false;
  function bootSeen() { try { return localStorage.getItem(BOOT_KEY) === "1"; } catch (e) { return true; } }
  function markBootSeen() { try { localStorage.setItem(BOOT_KEY, "1"); } catch (e) {} }
  function deepLinked() {
    if (location.hash && location.hash.length > 1) return true;
    var keys = ["maker", "q", "country", "mech", "mat", "price", "sort", "year", "list", "type", "fav"];
    for (var i = 0; i < keys.length; i++) if (params.has(keys[i])) return true;
    return false;
  }
  function maybeBoot(force) {
    if (bootDone || !isHome || !isTerminal() || paperView() || reducedMotion() || deepLinked() || (!force && bootSeen())) return;
    bootDone = true;
    var started = Date.now();
    loadMakers().then(function (makers) {
      if (!makers.length || !isTerminal() || Date.now() - started > 2500) return;
      markBootSeen();
      var countries = {};
      makers.forEach(function (m) { countries[codeOf(m)] = true; });
      var ov = el("div", "tp-boot");
      ov.setAttribute("aria-hidden", "true");
      ov.appendChild(el("div", "tp-boot-path", "~/machined-pens $ ./maker-map"));
      var big = el("div", "tp-boot-title", "Machined Pens Maker Map");
      big.appendChild(el("span", "tp-cur"));
      ov.appendChild(big);
      ov.appendChild(el("div", "tp-boot-rule"));
      function line(label, n) {
        var d = el("div", "tp-boot-line");
        d.appendChild(el("span", "tp-g", "[ ok ]"));
        d.appendChild(doc.createTextNode(" " + label));
        if (n != null) d.appendChild(el("span", "tp-a", " " + n));
        ov.appendChild(d);
      }
      line("loading makers .........", makers.length);
      line("loading countries ......", Object.keys(countries).length);
      line("drawing map");
      var bar = el("div", "tp-boot-bar"); bar.appendChild(el("i")); ov.appendChild(bar);
      var ready = el("div", "tp-boot-ready");
      ready.appendChild(el("span", "tp-g", "ready."));
      ready.appendChild(doc.createTextNode(" type "));
      ready.appendChild(el("span", "tp-y", "help"));
      ready.appendChild(doc.createTextNode(" for commands"));
      ov.appendChild(ready);
      ov.appendChild(el("div", "tp-boot-skip", "[ tap to skip ]"));
      doc.body.appendChild(ov);
      var closed = false;
      function close() {
        if (closed) return;
        closed = true;
        ov.remove();
        doc.removeEventListener("keydown", close, true);
      }
      ov.addEventListener("pointerdown", close);
      ov.addEventListener("click", close);
      doc.addEventListener("keydown", close, true);
      setTimeout(close, 1400);
    }).catch(function () { /* never block the page */ });
  }

  /* ---------------- prompt panel ---------------- */
  var panel = null, out = null, input = null, makers = null, history = [], hIdx = -1;

  function scrollOut() { out.scrollTop = out.scrollHeight; }
  function addLine(cls) {
    var d = el("div", "tp-line" + (cls ? " " + cls : ""));
    out.appendChild(d);
    return d;
  }
  function text(cls, s) { return el("span", cls, s); }
  function echo(cmdText) {
    var d = addLine("tp-echo");
    d.appendChild(text("tp-a", "> "));
    d.appendChild(text("tp-cmd", cmdText));
  }
  function link(href, label, cls, external) {
    var a = el("a", cls, label);
    a.href = href;
    if (external) a.rel = "noopener";
    return a;
  }
  function action(href, label, cls, external) {
    var s = el("span", "tp-act " + cls);
    s.appendChild(text("tp-bk", "["));
    s.appendChild(link(href, label, "tp-act-link", external));
    s.appendChild(text("tp-bk", "]"));
    return s;
  }

  function printCard(m) {
    var card = el("div", "tp-card");
    card.appendChild(el("div", "tp-card-name", m.name + (m.status_label ? " (" + m.status_label + ")" : "")));
    var kv = el("div", "tp-kv");
    function row(k, v) {
      if (!v) return;
      kv.appendChild(text("tp-k", k));
      kv.appendChild(text("tp-v", v));
    }
    row("location", place(m));
    row("since", m.est_year ? String(m.est_year) : "");
    row("action", words(m.mechanisms));
    row("material", words(m.materials));
    card.appendChild(kv);
    var acts = el("div", "tp-acts");
    acts.appendChild(action("/makers/" + encodeURIComponent(m.slug) + "/", "open page", "tp-primary", false));
    if (m.website && /^https?:\/\//i.test(m.website)) acts.appendChild(action(m.website, "shop", "tp-link", true));
    card.appendChild(acts);
    out.appendChild(card);
  }

  function makerList(list) {
    list.forEach(function (m) {
      var d = addLine();
      d.appendChild(text("tp-a", "\u25cf "));
      var b = el("button", "tp-maker-btn", m.name);
      b.type = "button";
      b.addEventListener("click", function () { echo("open " + m.name); printCard(m); scrollOut(); });
      d.appendChild(b);
      var loc = [m.city, m.region].filter(Boolean).join(", ");
      if (loc) d.appendChild(text("tp-dim", " \u00b7 " + loc));
    });
  }

  function helpLines() {
    [["help", "", "list commands"],
     ["ls", "[country]", "list countries, or makers in one"],
     ["open", "<maker>", "show a maker card"],
     ["cat", "<maker>", "maker dossier"],
     ["grep", "<term>", "find makers by material, mechanism, place"],
     ["stock", "[maker]", "what is in stock now"],
     ["tail", "stock", "latest stock changes"],
     ["random", "", "surprise maker"],
     ["color", "[green|amber|ice]", "phosphor color"],
     ["fullscreen", "", "full-screen shell (fs)"],
     ["exit", "", "leave full-screen"],
     ["clear", "", "clear this output (Ctrl+L)"],
     ["reboot", "", "replay the startup screen"],
     ["neofetch", "", "system info"],
     ["whoami", "", "who are you?"]].forEach(function (r) {
      var d = addLine("tp-help");
      d.appendChild(text("tp-y", r[0]));
      if (r[1]) { d.appendChild(doc.createTextNode(" ")); d.appendChild(text("tp-dim", r[1])); }
      d.appendChild(el("span", "tp-help-desc", r[2]));
    });
    addLine("tp-dim").textContent = "keys: Tab complete \u00b7 \u2191\u2193 history \u00b7 Ctrl+L clear \u00b7 / jump to prompt \u00b7 Esc exit full-screen";
  }

  /* ---- stock data (public Stock Watch JSON) ---- */
  var stockPromise = null;
  function loadStock() {
    if (!stockPromise) {
      stockPromise = fetch("/data/restocks.json", { credentials: "same-origin" }).then(function (r) {
        if (!r.ok) throw new Error("restocks.json " + r.status);
        return r.json();
      }).catch(function (e) { stockPromise = null; throw e; });
    }
    return stockPromise;
  }
  function stockCountFor(slug, items) {
    return items.filter(function (it) { return it.slug === slug; }).length;
  }
  function penLink(url, label) {
    if (url && /^https?:\/\//i.test(url)) return link(url, label, "tp-pen-link", true);
    return doc.createTextNode(label);
  }

  function resolveMaker(arg, verb) {
    var hits = findMakers(arg, makers || [], window.Fuse);
    if (!hits.length) { addLine().textContent = "no maker found for \"" + arg + "\". try ls to see countries, or grep " + arg; return null; }
    if (hits.length === 1 || norm(hits[0].name) === norm(arg) || norm(hits[0].slug) === norm(arg)) return hits[0];
    addLine("tp-dim").textContent = hits.length + " makers match \"" + arg + "\":";
    hits.forEach(function (m) {
      var d = addLine();
      d.appendChild(text("tp-a", "\u25cf "));
      var b = el("button", "tp-maker-btn", m.name);
      b.type = "button";
      b.addEventListener("click", function () { run(verb + " " + m.name); });
      d.appendChild(b);
    });
    return null;
  }

  function dossier(m) {
    var rows = [];
    function row(k, v) { if (v) rows.push([k, v]); }
    row("location", place(m));
    row("since", m.est_year ? String(m.est_year) : "");
    row("action", words(m.mechanisms));
    row("material", words(m.materials));
    row("type", words(m.pen_types));
    if (m.status_label) row("status", m.status_label);
    var box = el("div", "tp-dossier");
    var title = m.name + (m.status_label ? " (" + m.status_label + ")" : "");
    var width = Math.max(title.length + 4, 30);
    rows.forEach(function (r) { width = Math.max(width, r[0].length + String(r[1]).length + 5); });
    width = Math.min(width, 60);
    var top = "+-- " + title + " ";
    box.appendChild(el("div", "tp-a", top + new Array(Math.max(2, width - top.length + 1)).join("-") + "+"));
    function dline(k, vNode) {
      var d = el("div", "tp-dline");
      d.appendChild(text("tp-a", "| "));
      d.appendChild(text("tp-k", (k + "          ").slice(0, 10)));
      d.appendChild(vNode);
      box.appendChild(d);
    }
    rows.forEach(function (r) { dline(r[0], text("tp-v", String(r[1]))); });
    box.dataset.width = String(width);
    var stockSpan = text("tp-v", "...");
    dline("in stock", stockSpan);
    dline("page", link("/makers/" + encodeURIComponent(m.slug) + "/", "/makers/" + m.slug + "/", "tp-pen-link", false));
    if (m.website && /^https?:\/\//i.test(m.website)) dline("shop", link(m.website, m.website.replace(/^https?:\/\/(www\.)?/, ""), "tp-pen-link", true));
    box.appendChild(el("div", "tp-a", "+" + new Array(width).join("-") + "+"));
    out.appendChild(box);
    loadStock().then(function (R) {
      var items = stockItems(R, makers || []);
      var watched = Object.keys(R.stock_now || {}).some(function (id) { var w = R.stock_now[id]; return w && !w.retailer && w.maker_slug === m.slug; });
      stockSpan.textContent = watched ? String(stockCountFor(m.slug, items)) + " at their shop" : "not tracked";
    }).catch(function () { stockSpan.textContent = "unavailable"; });
  }

  function printStock(arg) {
    addLine("tp-dim").textContent = "checking stock...";
    var pending = out.lastChild;
    loadStock().then(function (R) {
      pending.remove();
      var items = stockItems(R, makers || []);
      if (arg) {
        var m = resolveMaker(arg, "stock");
        if (!m) return scrollOut();
        var mine = items.filter(function (it) { return it.slug === m.slug; });
        var watched = Object.keys(R.stock_now || {}).some(function (id) { var w = R.stock_now[id]; return w && !w.retailer && w.maker_slug === m.slug; });
        if (!watched) addLine().textContent = m.name + ": stock is not tracked for this maker";
        else if (!mine.length) addLine().textContent = m.name + ": nothing in stock at their shop right now";
        else {
          addLine("tp-dim").textContent = m.name + ": " + mine.length + " in stock at their shop";
          mine.slice(0, 25).forEach(function (it) {
            var d = addLine("tp-stock-row");
            d.appendChild(text("tp-g", "IN  "));
            d.appendChild(penLink(it.url, it.full || it.name));
            var pr = priceText(it.price);
            if (pr) d.appendChild(text("tp-dim", "  " + pr));
            if (it.preorder) d.appendChild(text("tp-y", "  preorder"));
          });
          if (mine.length > 25) addLine("tp-dim").textContent = "... " + (mine.length - 25) + " more on their shop";
        }
      } else {
        var groups = stockByMaker(items);
        addLine("tp-dim").textContent = items.length + " pens in stock at " + groups.length + " makers' shops";
        groups.forEach(function (g) {
          var d = addLine();
          d.appendChild(text("tp-g", "IN  "));
          var b = el("button", "tp-maker-btn", g.maker);
          b.type = "button";
          b.addEventListener("click", function () { run("stock " + g.maker); });
          d.appendChild(b);
          d.appendChild(text("tp-dim", "  " + g.items.length));
        });
        addLine("tp-dim").textContent = "try: stock autmog";
      }
      var l = addLine("tp-dim");
      l.appendChild(doc.createTextNode("full list: "));
      l.appendChild(action("/stock-watch/", "stock watch", "tp-link", false));
      scrollOut();
    }).catch(function () {
      pending.remove();
      addLine().textContent = "stock data could not load. try the Stock Watch page";
      scrollOut();
    });
  }

  function printTail(arg) {
    if (arg && norm(arg) !== "stock") { addLine().textContent = "usage: tail stock"; return scrollOut(); }
    addLine("tp-dim").textContent = "reading latest changes...";
    var pending = out.lastChild;
    loadStock().then(function (R) {
      pending.remove();
      var evs = tailEvents(R, makers || [], 14);
      if (!evs.length) { addLine().textContent = "no recent changes"; return scrollOut(); }
      addLine("tp-dim").textContent = "// latest stock changes at makers' shops \u00b7 newest first";
      evs.forEach(function (e) {
        var d = addLine("tp-tail-row");
        var t = new Date(e.at);
        var ts = isNaN(t.getTime()) ? "" : t.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
        d.appendChild(text("tp-dim", ts + "  "));
        var st = e.type === "sold_out" ? "SOLD OUT" : "IN";
        d.appendChild(text(e.type === "sold_out" ? "tp-a" : "tp-g", st + (st === "IN" ? "      " : "") + "  "));
        d.appendChild(text("tp-a", e.maker));
        d.appendChild(doc.createTextNode("  "));
        d.appendChild(penLink(e.url, e.name));
      });
      scrollOut();
    }).catch(function () {
      pending.remove();
      addLine().textContent = "stock data could not load";
      scrollOut();
    });
  }

  /* ---- phosphor color ---- */
  function currentColor() {
    var c = html.getAttribute("data-term-color");
    return COLORS.indexOf(c) >= 0 ? c : "green";
  }
  function applyColor(c) {
    if (COLORS.indexOf(c) < 0) c = "green";
    html.setAttribute("data-term-color", c);
    try { localStorage.setItem(COLOR_KEY, c); } catch (e) {}
    updateBar();
  }
  function restoreColor() {
    var c = null;
    try { c = localStorage.getItem(COLOR_KEY); } catch (e) {}
    html.setAttribute("data-term-color", COLORS.indexOf(c) >= 0 ? c : "green");
  }

  /* ---- fullscreen ---- */
  var fsReturn = null, fsScroll = 0;
  function isFs() { return doc.body.classList.contains("term-fullscreen"); }
  function enterFs() {
    if (isFs() || !panel) return;
    fsScroll = window.scrollY;
    fsReturn = doc.activeElement;
    doc.body.classList.add("term-fullscreen");
    var fb = panel.querySelector(".tp-fs-btn"); if (fb) fb.textContent = "[exit]";
    addLine("tp-dim").textContent = "full-screen shell. type exit or press Esc to go back";
    scrollOut();
    updateBar();
    try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
  }
  function leaveFs() {
    if (!isFs()) return;
    doc.body.classList.remove("term-fullscreen");
    var fb2 = panel && panel.querySelector(".tp-fs-btn"); if (fb2) fb2.textContent = "[fullscreen]";
    window.scrollTo(0, fsScroll);
    updateBar();
    if (fsReturn && fsReturn.focus && fsReturn !== input) { try { fsReturn.focus({ preventScroll: true }); } catch (e) {} }
  }

  function run(line) {
    var p = parse(line);
    if (!p.cmd) return;
    echo(p.raw);
    var c = p.cmd, arg = p.arg;
    var jokeKey = norm(p.raw);
    if (jokeKey === "sudo buy pen" || jokeKey === "sudo buy pens") {
      var j = addLine(); j.appendChild(text("tp-p", "permission denied:")); j.appendChild(doc.createTextNode(" ask your wallet"));
      return scrollOut();
    }
    if (/^sudo buy /.test(jokeKey)) {
      var want = p.raw.replace(/^\s*sudo\s+buy\s+/i, "");
      var jm = makers ? findMakers(want, makers, window.Fuse) : [];
      var jn = jm.length === 1 ? jm[0].name : want;
      var jj = addLine(); jj.appendChild(text("tp-p", "permission denied:"));
      jj.appendChild(doc.createTextNode(" " + jn + " is not sold by sudo. try [shop] on its card: open " + jn));
      return scrollOut();
    }
    if (c === "sudo") { addLine("tp-p").textContent = "nice try. this terminal only takes pen commands. try help"; return scrollOut(); }
    if (c === "exit" || c === "quit") {
      if (isFs()) { leaveFs(); addLine("tp-dim").textContent = "back to the page"; }
      else addLine("tp-dim").textContent = "there is no exit, only more pens";
      return scrollOut();
    }
    if (c === "help" || c === "?") { helpLines(); return scrollOut(); }
    if (c === "clear" || c === "cls") { out.textContent = ""; return; }
    if (c === "color") {
      var want = norm(arg);
      if (!want) {
        var cl = addLine();
        cl.appendChild(doc.createTextNode("phosphor color: "));
        cl.appendChild(text("tp-a", currentColor()));
        addLine("tp-dim").textContent = "options: color green \u00b7 color amber \u00b7 color ice";
      } else if (COLORS.indexOf(want) >= 0) {
        applyColor(want);
        addLine().textContent = "phosphor color: " + want;
      } else {
        addLine().textContent = "unknown color \"" + arg + "\". options: green, amber, ice";
      }
      return scrollOut();
    }
    if (c === "fullscreen" || c === "fs") {
      if (isFs()) addLine("tp-dim").textContent = "already full-screen. type exit to go back";
      else enterFs();
      return scrollOut();
    }
    if (c === "whoami") {
      addLine().textContent = "pen hunter";
      addLine("tp-dim").textContent = "clearance: window shopping";
      return scrollOut();
    }
    if (c === "reboot") {
      try { localStorage.removeItem(BOOT_KEY); } catch (e) {}
      bootDone = false;
      if (isFs()) leaveFs();
      maybeBoot(true);
      return;
    }
    if (!makers) { addLine("tp-dim").textContent = "maker list still loading, try again in a moment"; return scrollOut(); }
    if (c === "neofetch") { neofetch(); return scrollOut(); }
    if (c === "stock" || c === "stockwatch") { printStock(arg); return; }
    if (c === "tail") { printTail(arg); return; }
    if (c === "grep") {
      if (!arg) { addLine().textContent = "usage: grep <term>, e.g. grep zirc"; return scrollOut(); }
      var gm = grepMakers(arg, makers);
      if (!gm.length) { addLine().textContent = "no makers match \"" + arg + "\""; return scrollOut(); }
      addLine("tp-dim").textContent = gm.length + (gm.length === 1 ? " maker matches \"" : " makers match \"") + arg + "\"";
      gm.forEach(function (m) {
        var d = addLine();
        d.appendChild(text("tp-a", "\u25cf "));
        d.appendChild(link("/makers/" + encodeURIComponent(m.slug) + "/", m.name, "tp-pen-link", false));
        var tags = words((m.mechanisms || []).concat(m.materials || []));
        var loc = [m.city, m.region].filter(Boolean).join(", ");
        d.appendChild(text("tp-dim", (loc ? " \u00b7 " + loc : "") + (tags ? " \u00b7 " + tags : "")));
      });
      return scrollOut();
    }
    if (c === "cat") {
      if (!arg) { addLine().textContent = "which maker? try: cat autmog"; return scrollOut(); }
      var cm = resolveMaker(arg, "cat");
      if (cm) dossier(cm);
      return scrollOut();
    }
    if (c === "ls" || c === "list") {
      if (!arg) {
        var cs = countriesWithCounts(makers);
        addLine("tp-dim").textContent = makers.length + " makers in " + cs.length + " countries";
        cs.forEach(function (x) {
          var l = addLine();
          var b = el("button", "tp-maker-btn", x.name);
          b.type = "button";
          b.addEventListener("click", function () { run("ls " + x.name); });
          l.appendChild(b);
          l.appendChild(text("tp-dim", "  " + x.n));
        });
        addLine("tp-dim").textContent = "try: ls canada";
      } else {
        var code = findCountry(arg, makers);
        if (!code) {
          addLine().textContent = "no makers on the map in \"" + arg + "\". type ls to see the countries";
        } else {
          var ms = makers.filter(function (m) { return codeOf(m) === code; })
            .sort(function (a, b) { return a.name.localeCompare(b.name); });
          addLine("tp-dim").textContent = ms.length + (ms.length === 1 ? " maker in " : " makers in ") + countryName(code);
          makerList(ms);
        }
      }
      return scrollOut();
    }
    if (c === "random" || c === "open" || c === "show") {
      if (c === "random" && !arg) {
        printCard(makers[Math.floor(Math.random() * makers.length)]);
        return scrollOut();
      }
      if (!arg) { addLine().textContent = "which maker? try: open autmog"; return scrollOut(); }
      var hits = findMakers(arg, makers, window.Fuse);
      if (!hits.length) {
        addLine().textContent = "no maker found for \"" + arg + "\". try ls to see countries, or random";
      } else if (hits.length === 1 || norm(hits[0].name) === norm(arg)) {
        printCard(hits[0]);
      } else {
        addLine("tp-dim").textContent = hits.length + " makers match \"" + arg + "\":";
        makerList(hits);
      }
      return scrollOut();
    }
    var u = addLine();
    u.textContent = "command not found: " + c + ". type help for commands";
    var sug = closestCommand(c);
    if (sug) {
      var s2 = addLine("tp-dim");
      s2.appendChild(doc.createTextNode("did you mean "));
      s2.appendChild(text("tp-y", sug));
      s2.appendChild(doc.createTextNode("?"));
    }
    scrollOut();
  }

  function neofetch() {
    var countries = {};
    makers.forEach(function (m) { countries[codeOf(m)] = true; });
    var art = [
      "      ______",
      "   __|      |___",
      "  |  |      |   |==>",
      "   --|______|---",
      "        ||",
      "      [====]",
      "        ||"
    ];
    var info = [
      ["maker", "pen hunter"],
      ["os", "Maker Map terminal"],
      ["makers", String(makers.length)],
      ["countries", String(Object.keys(countries).length)],
      ["in stock", "..."],
      ["phosphor", currentColor()],
      ["shell", "terminal-play"]
    ];
    var wrap = el("div", "tp-neo");
    var pre = el("pre", "tp-neo-art", art.join("\n"));
    pre.setAttribute("aria-hidden", "true");
    wrap.appendChild(pre);
    var kv = el("div", "tp-kv");
    var stockV = null;
    info.forEach(function (r) {
      kv.appendChild(text("tp-a", r[0]));
      var v = text("tp-v", r[1]);
      if (r[0] === "in stock") stockV = v;
      kv.appendChild(v);
    });
    wrap.appendChild(kv);
    out.appendChild(wrap);
    loadStock().then(function (R) {
      var items = stockItems(R, makers);
      stockV.textContent = items.length + " at makers' shops";
      updateBar(items.length);
    }).catch(function () { stockV.textContent = "unavailable"; });
  }

  /* ---------------- tmux-style status bar + CRT overlay ---------------- */
  var bar = null, barStock = null, barColor = null, barFs = null, crt = null, stockTotal = null;
  function buildChrome() {
    if (!isHome || paperView()) return;
    if (!crt) {
      crt = el("div", "tp-crt");
      crt.setAttribute("aria-hidden", "true");
      doc.body.appendChild(crt);
    }
    if (bar) return;
    bar = el("div", "tp-bar");
    bar.id = "tp-bar";
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Terminal status");
    bar.appendChild(el("span", "tp-bar-name", "[MAKER-MAP]"));
    var counts = el("span", "tp-bar-counts");
    barStock = el("span", "tp-bar-stock", "");
    counts.appendChild(barStock);
    bar.appendChild(counts);
    barColor = el("span", "tp-bar-color", "");
    bar.appendChild(barColor);
    var hints = el("span", "tp-bar-hints");
    hints.appendChild(text("tp-bar-hint", "/ prompt \u00b7 "));
    barFs = el("button", "tp-bar-btn", "[fullscreen]");
    barFs.type = "button";
    barFs.addEventListener("pointerdown", function (e) { e.preventDefault(); });
    barFs.addEventListener("click", function () {
      if (isFs()) leaveFs(); else { if (!panel) return; enterFs(); }
    });
    hints.appendChild(barFs);
    var hb = el("button", "tp-bar-btn tp-bar-help", "[help]");
    hb.type = "button";
    hb.addEventListener("pointerdown", function (e) { e.preventDefault(); });
    hb.addEventListener("click", function () { if (!panel) return; run("help"); scrollOut(); panel.scrollIntoView({ block: "nearest" }); });
    hints.appendChild(doc.createTextNode(" \u00b7 "));
    hints.appendChild(hb);
    bar.appendChild(hints);
    doc.body.appendChild(bar);
    doc.body.classList.add("tp-has-bar");
    loadMakers().then(function (m) {
      makers = makers || m;
      barStock.textContent = m.length + " makers";
      return loadStock().then(function (R) {
        stockTotal = stockItems(R, m).length;
        updateBar();
      });
    }).catch(function () {});
    window.addEventListener("resize", function () { updateBar(); });
    updateBar();
  }
  function updateBar(n) {
    if (!bar) return;
    if (n != null) stockTotal = n;
    var base = makers ? makers.length + " makers" : "";
    barStock.textContent = base + (stockTotal != null ? (base ? " \u00b7 " : "") + stockTotal + " in stock" : "");
    barColor.textContent = currentColor();
    var narrow = false;
    try { narrow = window.innerWidth <= 420; } catch (e) {}
    barFs.textContent = isFs() ? "[exit]" : (narrow ? "[full]" : "[fullscreen]");
  }

  function syncChrome() {
    if (isTerminal()) {
      restoreColor();
      buildChrome();
    } else {
      if (isFs()) leaveFs();
    }
  }

  function buildPanel() {
    if (panel || !isHome || paperView()) return;
    var mw = doc.getElementById("map-wrap");
    if (!mw) return;
    panel = el("section", "tp-panel");
    panel.id = "tp-panel";
    panel.setAttribute("aria-label", "Terminal commands");
    var head = el("div", "tp-head");
    var lab = el("span", "tp-label", "// terminal \u00b7 tap a command");
    lab.appendChild(el("span", "tp-label-more", " or type one"));
    head.appendChild(lab);
    var fsb = el("button", "tp-fs-btn", "[fullscreen]");
    fsb.type = "button";
    fsb.addEventListener("pointerdown", function (e) { e.preventDefault(); });
    fsb.addEventListener("click", function () { if (isFs()) leaveFs(); else enterFs(); fsb.textContent = isFs() ? "[exit]" : "[fullscreen]"; });
    head.appendChild(fsb);
    panel.appendChild(head);
    out = el("div", "tp-out");
    out.setAttribute("role", "log");
    out.setAttribute("aria-live", "polite");
    out.setAttribute("aria-label", "Terminal output");
    var hello = addLine("tp-dim");
    hello.textContent = "type help to see commands";
    panel.appendChild(out);

    var form = el("form", "tp-form");
    form.setAttribute("autocomplete", "off");
    form.appendChild(text("tp-a tp-prompt", ">"));
    input = el("input", "tp-input");
    input.type = "text";
    input.id = "tp-input";
    input.setAttribute("aria-label", "Terminal command");
    input.setAttribute("autocapitalize", "off");
    input.setAttribute("autocorrect", "off");
    input.setAttribute("spellcheck", "false");
    input.setAttribute("enterkeyhint", "go");
    input.setAttribute("placeholder", "\u00a0\u00a0help");
    form.appendChild(input);
    // Blinking block cursor that follows the typed text.
    var wrap = el("span", "tp-input-wrap");
    form.insertBefore(wrap, input);
    wrap.appendChild(input);
    var mirror = el("span", "tp-mirror");
    mirror.setAttribute("aria-hidden", "true");
    var block = el("span", "tp-block", "\u2588");
    block.setAttribute("aria-hidden", "true");
    wrap.appendChild(mirror);
    wrap.appendChild(block);
    var syncBlock = function () {
      mirror.textContent = input.value;
      block.style.left = mirror.offsetWidth + "px";
      wrap.classList.toggle("tp-ph", !input.value);
    };
    input.addEventListener("input", syncBlock);
    input.addEventListener("keyup", syncBlock);
    input.addEventListener("focus", function () { wrap.classList.add("tp-focus"); syncBlock(); });
    input.addEventListener("blur", function () { wrap.classList.remove("tp-focus"); });
    setTimeout(syncBlock, 0);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var v = input.value;
      if (v.trim()) { history.push(v); }
      hIdx = history.length;
      input.value = "";
      run(v);
    });
    input.addEventListener("keydown", function (e) {
      if (e.key === "Tab" && !e.shiftKey) {
        e.preventDefault();
        var res = completeInput(input.value, makers || []);
        input.value = res.value;
        if (res.matches.length > 1) {
          var d = addLine("tp-dim tp-matches");
          d.textContent = res.matches.slice(0, 24).join("   ") + (res.matches.length > 24 ? "   ..." : "");
          scrollOut();
        }
        try { input.setSelectionRange(input.value.length, input.value.length); } catch (x) {}
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === "l" || e.key === "L")) {
        e.preventDefault();
        out.textContent = "";
        return;
      }
      if (e.key === "Escape" && isFs()) { e.preventDefault(); leaveFs(); return; }
      if (e.key === "ArrowUp") {
        if (!history.length) return;
        e.preventDefault();
        hIdx = Math.max(0, hIdx - 1);
        input.value = history[hIdx] || "";
      } else if (e.key === "ArrowDown") {
        if (!history.length) return;
        e.preventDefault();
        hIdx = Math.min(history.length, hIdx + 1);
        input.value = hIdx >= history.length ? "" : history[hIdx];
      }
    });
    panel.appendChild(form);

    var chips = el("div", "tp-chips");
    chips.setAttribute("role", "group");
    chips.setAttribute("aria-label", "Quick commands");
    ["help", "ls", "stock", "random", "open autmog"].forEach(function (cmd) {
      var b = el("button", "tp-chip");
      b.type = "button";
      b.appendChild(text("tp-bk", "["));
      b.appendChild(doc.createTextNode(cmd));
      b.appendChild(text("tp-bk", "]"));
      // Keep focus where it is, so tapping a chip never opens the phone keyboard.
      b.addEventListener("pointerdown", function (e) { e.preventDefault(); });
      b.addEventListener("mousedown", function (e) { e.preventDefault(); });
      b.addEventListener("click", function () {
        run(cmd);
      });
      chips.appendChild(b);
    });
    panel.appendChild(chips);
    mw.parentNode.insertBefore(panel, mw.nextSibling);
    loadMakers().then(function (m) { makers = m; }).catch(function () {
      makers = [];
    });
  }

  function sync() {
    try {
      if (isTerminal()) {
        buildPanel();
        maybeBoot();
      }
      syncChrome();
    } catch (e) { /* never break the page */ }
  }

  doc.addEventListener("keydown", function (e) {
    if (!isTerminal() || !panel) return;
    if (e.key === "Escape" && isFs()) { leaveFs(); return; }
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (doc.querySelector(".tp-boot")) return;
    e.preventDefault();
    try { input.focus({ preventScroll: true }); } catch (x) { input.focus(); }
    panel.scrollIntoView({ block: "center" });
  });

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", sync); else sync();
  if (window.MutationObserver) {
    new MutationObserver(sync).observe(html, { attributes: true, attributeFilter: ["data-family"] });
  }
  void isSW;
})(typeof globalThis !== "undefined" ? globalThis : this);
