/* Christmas 2026 touches (temporary, removable in one go).
 * Snow behind the header (home + Stock Watch), string lights along the bottom
 * edge of the site header, Santa hats on the map pins, and a one-line greeting
 * (home + Stock Watch). On through the end of Sunday Dec 27, 2026 in the
 * visitor's local time; off from Dec 28 with nothing left behind.
 * Preview: ?xmas=on   Force off: ?xmas=off
 * To remove: delete this file and the "xmas.js" script tags (index.html,
 * stock-watch/, stock-watch/stats/, stock-watch/how-to/, changelog/, mogswipe/,
 * and tools/build-maker-pages.mjs, then rebuild the maker/retailer pages).
 */
(function () {
  "use strict";
  var END = new Date(2026, 11, 28, 0, 0, 0, 0).getTime(); // local midnight, start of Dec 28
  var START = new Date(2026, 11, 1, 0, 0, 0, 0).getTime();
  var params;
  try { params = new URLSearchParams(location.search); } catch (e) { params = { get: function () { return null; } }; }
  var force = (params.get("xmas") || "").toLowerCase();
  if (params.get("still") === "1" || params.get("print") === "1") return;
  var now = Date.now();
  var on = force === "on" ? true : force === "off" ? false : (now >= START && now < END);
  if (!on) return;

  var reduce = false;
  try { reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}

  var path = location.pathname.replace(/index\.html$/, "");
  var isHome = path === "/" || path === "";
  var isSW = /^\/stock-watch\/?$/.test(path);
  var isMog = /^\/mogswipe\/?$/.test(path);

  var css = [
    /* lights: absolute, so no layout shift */
    ".xmas-lights{position:absolute;left:0;right:0;bottom:0;height:9px;pointer-events:none;z-index:3;overflow:visible}",
    ".xmas-lights .xmas-wire{position:absolute;left:0;right:0;top:0;height:6px;border-bottom:1px solid rgba(60,90,60,.55);border-radius:0 0 50% 50%/0 0 100% 100%}",
    ":root[data-mode=\"dark\"] .xmas-lights .xmas-wire{border-bottom-color:rgba(200,210,190,.35)}",
    ".xmas-lights i{position:absolute;top:3px;width:5px;height:6px;margin-left:-2.5px;border-radius:45% 45% 50% 50%;background:var(--c);box-shadow:0 0 5px 1px var(--c)}",
    ".xmas-lights i::before{content:\"\";position:absolute;left:1.5px;top:-1.5px;width:2px;height:1.5px;background:#3b5a3b;border-radius:1px}",
    ".xmas-lights i:nth-of-type(4n+1){--c:#e5484d}.xmas-lights i:nth-of-type(4n+2){--c:#f2b632}.xmas-lights i:nth-of-type(4n+3){--c:#3fae5a}.xmas-lights i:nth-of-type(4n){--c:#4a8fe7}",
    ":root[data-mode=\"light\"] .xmas-lights i{box-shadow:0 0 3px 0 var(--c)}",
    "@media (prefers-reduced-motion: no-preference){.xmas-lights i{animation:xmas-tw 3.6s ease-in-out infinite}.xmas-lights i:nth-of-type(2n){animation-delay:-1.8s}.xmas-lights i:nth-of-type(3n){animation-delay:-.9s}}",
    "@keyframes xmas-tw{0%,100%{opacity:1}50%{opacity:.55}}",
    ".site-header.xmas-host,.top-bar.xmas-host{position:relative}",
    /* snow: clipped to the header, behind its content */
    ".xmas-snow{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:0}",
    ".xmas-snow i{position:absolute;top:-6px;width:var(--s);height:var(--s);border-radius:50%;background:var(--xmas-snow,#fff);opacity:0;animation:xmas-fall var(--d) linear infinite;animation-delay:var(--dl);will-change:transform}",
    ":root[data-mode=\"light\"] .xmas-snow i{--xmas-snow:#8fb3d9;box-shadow:0 0 0 1px rgba(70,110,160,.18)}",
    ":root[data-mode=\"dark\"] .xmas-snow i{opacity:0}",
    ".xmas-snow.xmas-paused i,.xmas-lights.xmas-paused i{animation-play-state:paused}",
    "@keyframes xmas-fall{0%{transform:translate3d(0,-6px,0);opacity:0}12%{opacity:.85}85%{opacity:.7}100%{transform:translate3d(var(--dx),var(--h),0);opacity:0}}",
    "@media (prefers-reduced-motion: reduce){.xmas-snow{display:none}.xmas-lights i{animation:none}}",
    /* greeting */
    ".xmas-greet{margin:6px 0 0;font-size:14px;line-height:1.3;font-weight:600;color:#b3262e;letter-spacing:.01em}",
    ":root[data-mode=\"dark\"] .xmas-greet{color:#ff8a80}",
    ".xmas-greet.xmas-greet-sw{flex-basis:100%;margin:2px 0 0;font-size:12.5px;text-align:center}",
    ".sw-c-row.xmas-wrap{flex-wrap:wrap}",
    /* hats */
    ".xmas-hat{pointer-events:none}",
    ".xmas-hat .xh-red{fill:#d7263d;stroke:#8e1424;stroke-width:.6;stroke-linejoin:round}",
    ".xmas-hat .xh-white{fill:#fff;stroke:#b9b3aa;stroke-width:.5}",
    "body.still .xmas-lights,body.still .xmas-snow,body.still .xmas-greet,body.still .xmas-hat,body.print .xmas-lights,body.print .xmas-snow,body.print .xmas-greet,body.print .xmas-hat{display:none!important}",
    "@media print{.xmas-lights,.xmas-snow,.xmas-greet,.xmas-hat{display:none!important}}"
  ].join("\n");

  var style = document.createElement("style");
  style.id = "xmas-css";
  style.textContent = css;
  (document.head || document.documentElement).appendChild(style);
  document.documentElement.setAttribute("data-xmas", "on");

  function lights(host) {
    if (!host || host.querySelector(":scope > .xmas-lights")) return;
    host.classList.add("xmas-host");
    var box = document.createElement("div");
    box.className = "xmas-lights";
    box.setAttribute("aria-hidden", "true");
    var wire = document.createElement("span");
    wire.className = "xmas-wire";
    box.appendChild(wire);
    var w = host.clientWidth || window.innerWidth;
    var n = Math.max(6, Math.min(40, Math.round(w / 34)));
    for (var i = 0; i < n; i++) {
      var b = document.createElement("i");
      b.style.left = (((i + 0.5) / n) * 100).toFixed(2) + "%";
      box.appendChild(b);
    }
    host.appendChild(box);
  }

  function snow(host) {
    if (reduce || !host || host.querySelector(":scope > .xmas-snow")) return;
    var box = document.createElement("div");
    box.className = "xmas-snow";
    box.setAttribute("aria-hidden", "true");
    var h = host.offsetHeight || 90;
    var n = 14;
    for (var i = 0; i < n; i++) {
      var f = document.createElement("i");
      var dur = 7 + Math.random() * 5;
      f.style.left = (Math.random() * 100).toFixed(1) + "%";
      f.style.setProperty("--s", (2 + Math.random() * 2).toFixed(1) + "px");
      f.style.setProperty("--d", dur.toFixed(1) + "s");
      f.style.setProperty("--dl", (-Math.random() * dur).toFixed(1) + "s");
      f.style.setProperty("--dx", (Math.random() * 16 - 8).toFixed(0) + "px");
      f.style.setProperty("--h", (h + 8) + "px");
      box.appendChild(f);
    }
    host.insertBefore(box, host.firstChild);
    // keep header content above the snow
    for (var c = host.firstElementChild; c; c = c.nextElementSibling) {
      if (c === box || c.classList.contains("xmas-lights")) continue;
      var cs = getComputedStyle(c);
      if (cs.position === "static") c.style.position = "relative";
      if (cs.zIndex === "auto") c.style.zIndex = "1";
      c.setAttribute("data-xmas-lift", "");
    }
  }

  function greet(header) {
    if (!header || header.querySelector(".xmas-greet")) return;
    var p = document.createElement("p");
    p.className = "xmas-greet";
    p.textContent = "Merry Christmas from Machined Pens Substack";
    if (isSW) {
      var row = header.querySelector(".sw-c-row");
      if (!row) return;
      p.className += " xmas-greet-sw";
      row.classList.add("xmas-wrap");
      row.appendChild(p);
    } else {
      var sub = header.querySelector(".subtitle");
      if (sub) sub.parentNode.insertBefore(p, sub.nextSibling);
      else header.appendChild(p);
    }
  }

  // Santa hat in pin-local units; r = radius the hat sits on.
  var SVGNS = "http://www.w3.org/2000/svg";
  function hatFor(pin, r, dy) {
    var g = document.createElementNS(SVGNS, "g");
    g.setAttribute("class", "xmas-hat");
    g.setAttribute("aria-hidden", "true");
    var s = r / 6; // design drawn for r = 6
    g.setAttribute("transform", "translate(0," + dy.toFixed(2) + ") rotate(-15) scale(" + s.toFixed(3) + ")");
    function el(tag, attrs, cls) {
      var e = document.createElementNS(SVGNS, tag);
      for (var k in attrs) e.setAttribute(k, attrs[k]);
      e.setAttribute("class", cls);
      g.appendChild(e);
      return e;
    }
    // Cone leaning to the right, brim across the bottom, pom-pom at the tip.
    el("path", { d: "M-5.6,0 C-5.2,-4.2 -2.4,-7.2 1.2,-7.6 C3.4,-7.9 5.4,-7.2 6.6,-6.2 C5.2,-4.4 4.9,-2.2 5.6,0 Z" }, "xh-red");
    el("rect", { x: -6.6, y: -1.3, width: 13.2, height: 2.6, rx: 1.3 }, "xh-white");
    el("circle", { cx: 7.1, cy: -6.4, r: 1.8 }, "xh-white");
    return g;
  }

  function hats() {
    if (!isHome) return;
    var pins = document.querySelectorAll("svg g.pin, svg g.country-pin");
    for (var i = 0; i < pins.length; i++) {
      var pin = pins[i];
      if (pin.querySelector(":scope > .xmas-hat")) continue;
      var dot = pin.querySelector(pin.classList.contains("country-pin") ? "circle.dot" : ".body circle.dot");
      var r = dot ? +dot.getAttribute("r") || 6 : 6;
      var top = r; // distance from pin centre to the top of the visible pin
      if (pin.classList.contains("pin")) {
        var ring = pin.querySelector(".body circle.ring");
        if (ring) top = Math.max(top, +ring.getAttribute("r") || 0);
        if (pin.classList.contains("fav")) top = Math.max(top, r * 1.9);
      }
      // Brim sits on the top of the pin, hat a little left of centre so the
      // upper-right drop badge stays visible.
      var hat = hatFor(pin, r * 0.95, -(top - r * 0.12));
      hat.setAttribute("transform", "translate(" + (-r * 0.25).toFixed(2) + ",0) " + hat.getAttribute("transform"));
      pin.appendChild(hat);
      // Country pins carry a text label that can sit above the pin (Hungary,
      // Australia on phones). If the hat would cover it, leave that pin bare.
      if (pin.classList.contains("country-pin")) {
        var lab = pin.querySelector("text.country-pin-label");
        try {
          if (lab && boxesOverlap(hat.getBBox(), lab.getBBox(), 1)) pin.removeChild(hat);
        } catch (e) {}
      }
    }
  }

  function boxesOverlap(a, b, pad) {
    return a.x - pad < b.x + b.width && a.x + a.width + pad > b.x &&
      a.y - pad < b.y + b.height && a.y + a.height + pad > b.y;
  }

  var mapObserver = null;
  function watchMap() {
    if (!isHome || mapObserver) return;
    var host = document.querySelector("main") || document.body;
    var pending = false;
    mapObserver = new MutationObserver(function () {
      if (pending) return;
      pending = true;
      requestAnimationFrame(function () { pending = false; hats(); });
    });
    mapObserver.observe(host, { childList: true, subtree: true });
    hats();
  }

  function setup() {
    var header = isMog ? document.querySelector("header.top-bar") : document.querySelector("header.site-header");
    if (!header) return;
    lights(header);
    if (isHome || isSW) snow(header);
    // Greeting: home and Stock Watch, plus pages with the same roomy header
    // (subtitle under the title). Stats is a compact one-row header, so no greeting there.
    if (isHome || isSW || (!isMog && header.querySelector(".subtitle"))) greet(header);
    watchMap();
    document.addEventListener("visibilitychange", function () {
      var els = document.querySelectorAll(".xmas-snow,.xmas-lights");
      for (var i = 0; i < els.length; i++) els[i].classList.toggle("xmas-paused", document.hidden);
    });
    // Switch off by itself if the page stays open past local midnight on Dec 28.
    if (force !== "on") {
      var left = END - Date.now();
      if (left > 0 && left < 2147483647) setTimeout(teardown, left + 1000);
    }
  }

  function teardown() {
    if (mapObserver) { mapObserver.disconnect(); mapObserver = null; }
    var rm = document.querySelectorAll(".xmas-lights,.xmas-snow,.xmas-greet,.xmas-hat");
    for (var i = 0; i < rm.length; i++) rm[i].parentNode.removeChild(rm[i]);
    var lifted = document.querySelectorAll("[data-xmas-lift]");
    for (var j = 0; j < lifted.length; j++) { lifted[j].style.position = ""; lifted[j].style.zIndex = ""; lifted[j].removeAttribute("data-xmas-lift"); }
    var hosts = document.querySelectorAll(".xmas-host,.xmas-wrap");
    for (var k = 0; k < hosts.length; k++) { hosts[k].classList.remove("xmas-host"); hosts[k].classList.remove("xmas-wrap"); }
    if (style.parentNode) style.parentNode.removeChild(style);
    document.documentElement.removeAttribute("data-xmas");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setup);
  else setup();
})();
