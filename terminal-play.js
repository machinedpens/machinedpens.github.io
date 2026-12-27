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
  var COMMANDS = ["help", "ls", "open", "stock", "random", "clear"];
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

  /* ---------------- browser only below ---------------- */
  if (typeof window === "undefined" || typeof document === "undefined") {
    if (typeof module !== "undefined" && module.exports) {
      module.exports = { parse: parse, norm: norm, findCountry: findCountry, countriesWithCounts: countriesWithCounts,
        findMakers: findMakers, closestCommand: closestCommand, onMapMakers: onMapMakers, place: place,
        ownShopInStock: ownShopInStock };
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
  function maybeBoot() {
    if (bootDone || !isHome || !isTerminal() || paperView() || reducedMotion() || deepLinked() || bootSeen()) return;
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
      b.addEventListener("click", function () {
        var start = out.children.length;
        echo("open " + m.name); printCard(m); scrollOut();
        streamFrom(start);
        var cards = out.querySelectorAll(".tp-card-name");
        if (cards.length) decodeNode(cards[cards.length - 1]);
        pingMaker(m);
      });
      d.appendChild(b);
      var loc = [m.city, m.region].filter(Boolean).join(", ");
      if (loc) d.appendChild(text("tp-dim", " \u00b7 " + loc));
    });
  }

  function helpLines() {
    [["help", "", "list commands"],
     ["ls", "[country]", "list countries, or makers in one"],
     ["open", "<maker>", "show a maker"],
     ["stock", "", "go to Stock Watch"],
     ["random", "", "surprise maker"],
     ["clear", "", "clear this output"]].forEach(function (r) {
      var d = addLine("tp-help");
      var c = text("tp-y", r[0]);
      d.appendChild(c);
      if (r[1]) { d.appendChild(doc.createTextNode(" ")); d.appendChild(text("tp-dim", r[1])); }
      d.appendChild(el("span", "tp-help-desc", r[2]));
    });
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
    if (c === "sudo") { addLine("tp-p").textContent = "nice try. this terminal only takes pen commands. try help"; return scrollOut(); }
    if (jokeKey === "exit" || jokeKey === "quit") { addLine("tp-dim").textContent = "there is no exit, only more pens"; return scrollOut(); }
    if (c === "help" || c === "?") { helpLines(); return scrollOut(); }
    if (c === "clear" || c === "cls") { out.textContent = ""; return; }
    if (c === "stock" || c === "stockwatch") {
      var d = addLine();
      d.appendChild(doc.createTextNode("opening Stock Watch... "));
      d.appendChild(action("/stock-watch/", "stock watch", "tp-link", false));
      scrollOut();
      location.href = "/stock-watch/";
      return;
    }
    if (!makers) { addLine("tp-dim").textContent = "maker list still loading, try again in a moment"; return scrollOut(); }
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
    if (c === "random" || c === "open" || c === "cat" || c === "show") {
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

  var runCore = run;
  run = function (line) {
    var start = out ? out.children.length : 0;
    runCore(line);
    if (!out) return;
    streamFrom(start);
    var p = parse(line);
    if ((p.cmd === "open" || p.cmd === "cat" || p.cmd === "show" || p.cmd === "random") && makers) {
      var cards = out.querySelectorAll(".tp-card-name");
      if (cards.length) decodeNode(cards[cards.length - 1]);
      var hit = null;
      if (p.cmd === "random" && !p.arg) {
        var last = cards.length ? cards[cards.length - 1] : null;
        if (last) hit = makers.filter(function (m) { return last.textContent.indexOf(m.name) === 0; })[0];
      } else if (p.arg) {
        var hits = findMakers(p.arg, makers, window.Fuse);
        if (hits.length === 1 || (hits.length && norm(hits[0].name) === norm(p.arg))) hit = hits[0];
      }
      if (hit && cards.length) pingMaker(hit);
    }
  };

  function buildPanel() {
    if (panel || !isHome || paperView()) return;
    var mw = doc.getElementById("map-wrap");
    if (!mw) return;
    panel = el("section", "tp-panel");
    panel.id = "tp-panel";
    panel.setAttribute("aria-label", "Terminal commands");
    panel.appendChild(el("div", "tp-label", "// terminal \u00b7 tap a command or type one"));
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
    input.setAttribute("placeholder", "help");
    form.appendChild(input);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var v = input.value;
      if (v.trim()) { history.push(v); }
      hIdx = history.length;
      input.value = "";
      run(v);
    });
    input.addEventListener("keydown", function (e) {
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
        if (cmd === "stock") { echo("stock"); location.href = "/stock-watch/"; return; }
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


  /* ---------------- Terminal animations (motion only; palette and layout unchanged) ---------------- */
  var animOff = function () { return !isTerminal() || paperView() || reducedMotion(); };

  // 1. CRT power-on snap: a ~300ms beam flash, then the overlay is removed entirely.
  var crtTimer = null;
  function crtOn() {
    if (animOff() || !doc.body) return;
    var old = doc.querySelector(".term-crt-on");
    if (old) old.remove();
    var fx = el("div", "term-crt-on");
    fx.setAttribute("aria-hidden", "true");
    doc.body.appendChild(fx);
    clearTimeout(crtTimer);
    crtTimer = setTimeout(function () { fx.remove(); }, 380);
  }

  // 2a. Serial typewriter: newly printed output lines stream in with a short stagger.
  function streamFrom(startIdx) {
    if (!out || animOff()) return;
    var kids = out.children, n = 0;
    for (var i = startIdx; i < kids.length; i++, n++) {
      var k = kids[i];
      k.classList.remove("tp-stream");
      void k.offsetWidth;
      k.style.animationDelay = Math.min(n, 20) * 26 + "ms";
      k.classList.add("tp-stream");
    }
  }

  // 2b. ASCII decode for headings: scramble through glyphs, then lock into the real text.
  var GLYPHS = "#/_-=:.";
  function decodeNode(node) {
    if (!node || animOff()) return;
    if (node.__tpDecode) { clearTimeout(node.__tpDecode.t); node.__tpDecode.node.nodeValue = node.__tpDecode.real; node.__tpDecode = null; }
    var tn = null;
    for (var ci = 0; ci < node.childNodes.length; ci++) {
      if (node.childNodes[ci].nodeType === 3 && node.childNodes[ci].nodeValue.trim()) { tn = node.childNodes[ci]; break; }
    }
    if (!tn) return;
    var real = tn.nodeValue;
    if (!real) return;
    node.setAttribute("aria-label", real);
    var started = Date.now(), dur = 220;
    var state = { node: tn, real: real, t: null };
    node.__tpDecode = state;
    var tick = function () {
      var p = (Date.now() - started) / dur;
      if (p >= 1 || animOff() || tn.nodeValue === null) {
        tn.nodeValue = real;
        node.__tpDecode = null;
        return;
      }
      var lock = Math.floor(real.length * p), s = "";
      for (var i = 0; i < real.length; i++) {
        var ch = real.charAt(i);
        s += (i < lock || ch === " ") ? ch : GLYPHS.charAt(Math.floor(Math.random() * GLYPHS.length));
      }
      tn.nodeValue = s;
      state.t = setTimeout(tick, 30);
    };
    tick();
  }

  // 3. Map radar pings and in-stock pulse.
  function pinFor(m) {
    if (!m) return null;
    var pins = doc.querySelectorAll("#map g.pin"), name = String(m.name || "");
    for (var i = 0; i < pins.length; i++) {
      var a = pins[i].getAttribute("aria-label") || "";
      if (a === name || a.indexOf(name + ",") === 0) return pins[i];
    }
    return null;
  }
  function radarPing(pin) {
    if (!pin || animOff()) return;
    var dot = pin.querySelector(".body") || pin;
    var r = dot.getBoundingClientRect();
    if (!r.width && !r.height) return;
    var ring = el("span", "term-radar-ping");
    ring.setAttribute("aria-hidden", "true");
    ring.style.left = (r.left + r.width / 2) + "px";
    ring.style.top = (r.top + r.height / 2) + "px";
    doc.body.appendChild(ring);
    setTimeout(function () { ring.remove(); }, 1000);
  }
  function pingMaker(m) {
    // wait a frame so the map has settled after any selection change
    setTimeout(function () { radarPing(pinFor(m)); }, 60);
  }

  var stockPromise = null;
  function loadStock() {
    if (!stockPromise) {
      stockPromise = fetch("/data/restocks.json", { credentials: "same-origin" }).then(function (r) {
        if (!r.ok) throw new Error("restocks " + r.status);
        return r.json();
      });
    }
    return stockPromise;
  }
  // Slugs of map makers that currently have pens in stock at their own shop (no retailer listings).
  function ownShopInStock(restocks, list) {
    var onMap = {};
    (list || []).forEach(function (m) { onMap[m.slug] = 1; });
    var out2 = {};
    var sn = (restocks && restocks.stock_now) || {};
    Object.keys(sn).forEach(function (id) {
      var w = sn[id];
      if (!w || w.retailer || "private" in w || !w.maker_slug || !onMap[w.maker_slug]) return;
      var n = typeof w.in_stock === "number" ? w.in_stock : (w.items || []).length;
      if (n > 0) out2[w.maker_slug] = 1;
    });
    return out2;
  }
  var pulseDone = false;
  function markInStockPins() {
    if (pulseDone || !isHome || !isTerminal() || paperView()) return;
    pulseDone = true;
    Promise.all([loadMakers(), loadStock()]).then(function (res) {
      var list = res[0], have = ownShopInStock(res[1], list);
      var byName = {};
      list.forEach(function (m) { if (have[m.slug]) byName[m.name] = 1; });
      var apply = function () {
        doc.querySelectorAll("#map g.pin").forEach(function (p) {
          var a = p.getAttribute("aria-label") || "";
          var name = a.split(",")[0];
          p.classList.toggle("term-in-stock", !!byName[name] || !!byName[a]);
        });
      };
      apply();
      var map = doc.getElementById("map");
      if (map && window.MutationObserver) {
        var t = null;
        new MutationObserver(function () { clearTimeout(t); t = setTimeout(apply, 150); }).observe(map, { childList: true, subtree: true });
      }
    }).catch(function () { /* animation only */ });
  }

  function addBrackets() {
    var name = doc.getElementById("card-name");
    if (!isHome || !name || name.querySelector(".term-bk-l")) return;
    var l = el("span", "term-bk-l", "[");
    l.setAttribute("aria-hidden", "true");
    var r = el("span", "term-bk-r", "] ");
    r.setAttribute("aria-hidden", "true");
    r.appendChild(el("span", "term-bk-cur", "\u2588"));
    name.insertBefore(l, name.firstChild);
    name.appendChild(r);
    if (window.MutationObserver && !name.__tpBkWatch) {
      name.__tpBkWatch = true;
      // The card rewrites its title each time it opens; put the brackets back.
      new MutationObserver(function () { if (isTerminal() && !name.querySelector(".term-bk-l")) addBrackets(); })
        .observe(name, { childList: true });
    }
  }

  function hookMap() {
    if (!isHome || doc.__tpMapHook) return;
    doc.__tpMapHook = true;
    var fromPin = function (e) {
      if (!isTerminal() || !e.target || !e.target.closest) return;
      var pin = e.target.closest("#map g.pin");
      if (!pin) return;
      if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
      radarPing(pin);
      var card = doc.getElementById("card-name");
      setTimeout(function () { decodeNode(card); }, 0);
    };
    doc.addEventListener("click", fromPin, true);
    doc.addEventListener("keydown", fromPin, true);
  }

  // 4. Stock Watch: cascade the Latest rows and mark the newest drop with a blinking dot.
  var swAnimated = false;
  function stockWatchStream() {
    if (!isSW || !isTerminal() || paperView()) return;
    var feed = doc.getElementById("sw-feed");
    if (!feed) return;
    var run2 = function () {
      if (swAnimated || animOff()) return;
      var rows = Array.prototype.filter.call(feed.querySelectorAll(".pen-card"), function (r) {
        return r.getClientRects().length > 0;
      });
      if (!rows.length) return;
      swAnimated = true;
      rows.forEach(function (r, i) {
        if (i >= 20) return;
        r.style.animationDelay = i * 22 + "ms";
        r.classList.add("term-sw-in");
      });
      rows[0].classList.add("term-sw-newest");
    };
    run2();
    if (!swAnimated && window.MutationObserver) {
      var mo = new MutationObserver(function () { run2(); if (swAnimated) mo.disconnect(); });
      mo.observe(feed, { childList: true, subtree: true });
    }
  }

  var wasTerminal = isTerminal();
  function animSync() {
    try {
      var now = isTerminal();
      if (now && !wasTerminal) crtOn();
      wasTerminal = now;
      if (!now) {
        doc.querySelectorAll(".term-crt-on, .term-radar-ping").forEach(function (n) { n.remove(); });
        return;
      }
      hookMap();
      addBrackets();
      markInStockPins();
      stockWatchStream();
    } catch (e) { /* never break the page */ }
  }

  function sync() {
    try {
      if (isTerminal()) {
        buildPanel();
        maybeBoot();
      }
    } catch (e) { /* never break the page */ }
  }

  function syncAll() { sync(); animSync(); }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", function () { syncAll(); if (isTerminal()) crtOn(); });
  else { syncAll(); if (isTerminal()) crtOn(); }
  if (window.MutationObserver) {
    new MutationObserver(syncAll).observe(html, { attributes: true, attributeFilter: ["data-family"] });
  }
  void isSW;
})(typeof globalThis !== "undefined" ? globalThis : this);
