(function () {
  "use strict";

  // ---------- STILL guard ----------
  var STILL = /[?&]still=1\b/.test(location.search);

  // ---------- slug helper ----------
  function slug(text) {
    if (!text) return "item";
    var s = String(text).toLowerCase();
    // NFKD + strip combining marks
    if (s.normalize) {
      s = s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
    }
    // replace non a-z0-9 runs with "-"
    s = s.replace(/[^a-z0-9]+/g, "-");
    // trim leading/trailing "-"
    s = s.replace(/^-+|-+$/g, "");
    // cut to 60, trim again
    if (s.length > 60) s = s.substring(0, 60).replace(/-+$/, "");
    return s || "item";
  }

  // ---------- queue + retry ----------
  var queue = [];
  var timer = null;
  var startTime = 0;
  var MAX_QUEUE = 20;
  var RETRY_MS = 250;
  var MAX_WAIT_MS = 10000;

  function flushQueue() {
    if (!window.goatcounter || !window.goatcounter.count) return false;
    var gc = window.goatcounter.count;
    while (queue.length) {
      var ev = queue.shift();
      try { gc(ev); } catch (e) {}
    }
    return true;
  }

  function scheduleFlush() {
    if (timer) return;
    startTime = Date.now();
    timer = setInterval(function () {
      if (flushQueue()) {
        clearInterval(timer);
        timer = null;
      } else if (Date.now() - startTime > MAX_WAIT_MS) {
        clearInterval(timer);
        timer = null;
        queue.length = 0; // drop
      }
    }, RETRY_MS);
  }

  // ---------- public track ----------
  function track(path, title) {
    if (STILL) return;
    var ev = { path: path, title: title, event: true };
    if (window.goatcounter && window.goatcounter.count) {
      try { window.goatcounter.count(ev); } catch (e) {}
    } else {
      if (queue.length < MAX_QUEUE) queue.push(ev);
      scheduleFlush();
    }
  }

  // ---------- push-open from src=push ----------
  function handlePushOpen() {
    try {
      var params = new URLSearchParams(location.search);
      if (params.get("src") === "push") {
        var maker = params.get("maker") || "unknown";
        track("push-open/" + slug(maker), "Opened from alert");
        // strip src, maker, product; keep rest + hash
        params.delete("src");
        params.delete("maker");
        params.delete("product");
        var newSearch = params.toString();
        var newUrl = location.pathname + (newSearch ? "?" + newSearch : "") + location.hash;
        history.replaceState(null, "", newUrl);
      }
    } catch (e) {}
  }

  // ---------- theme / mode picker ----------
  function onThemeModeClick(e) {
    if (!e.target || !e.target.closest) return;
    var t = e.target.closest("[data-theme-choice]");
    if (t) {
      track("theme/" + t.getAttribute("data-theme-choice"), "Theme " + t.getAttribute("data-theme-choice"));
      return;
    }
    var m = e.target.closest("[data-mode-choice]");
    if (m) {
      track("mode/" + m.getAttribute("data-mode-choice"), "Mode " + m.getAttribute("data-mode-choice"));
    }
  }

  // ---------- maker / retailer page outbound links ----------
  function onOutboundClick(e) {
    if (!e.target || !e.target.closest) return;
    // auxclick with button=1 (middle) also counts
    if (e.type === "auxclick" && e.button !== 1) return;

    var a = e.target.closest("a");
    if (!a || !a.href) return;

    // same-origin or substack -> ignore
    var href = a.href;
    if (href.indexOf("http") !== 0) return; // relative link
    try {
      var url = new URL(href);
      if (url.origin === location.origin) return;
      if (url.hostname.indexOf("substack.com") !== -1) return;
    } catch (e) { return; }

    // determine page-slug from URL path: /makers/<slug>/ or /retailers/<slug>/
    var pageSlug = "unknown";
    var m = location.pathname.match(/^\/(makers|retailers)\/([^/]+)\//);
    if (m) pageSlug = m[2];

    var path = null;
    var title = (a.textContent || "").trim();

    // product links inside .maker-stock-list, plus static restock links on maker/retailer pages
    if (a.closest(".maker-stock-list") || (a.classList.contains("restock-link") && (location.pathname.indexOf("/retailers/") === 0 || location.pathname.indexOf("/makers/") === 0) && !a.hasAttribute("data-shop"))) {
      var prodSlug = a.getAttribute("data-product") || slug(a.getAttribute("title") || title);
      title = a.getAttribute("title") || title;
      path = "out/" + pageSlug + "/" + prodSlug;
    }
    // Website / Pen collection link
    else if (a.classList.contains("maker-link")) {
      path = "out/" + pageSlug + "/website";
    }
    // drop buttons
    else if (a.classList.contains("drop-btn") || a.classList.contains("drop-src")) {
      var dropSlug = a.getAttribute("data-product") || slug(title);
      path = "out/" + pageSlug + "/" + dropSlug;
    }

    if (path) track(path, title);
  }

  // ---------- init ----------
  handlePushOpen();

  // Load the "we moved" note for installed apps (skipped in screenshot mode).
  if (!STILL) {
    var moveNote = document.createElement("script");
    moveNote.src = "/move-note.js";
    moveNote.defer = true;
    (document.head || document.documentElement).appendChild(moveNote);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      document.addEventListener("click", onThemeModeClick);
      document.addEventListener("click", onOutboundClick);
      document.addEventListener("auxclick", onOutboundClick);
    });
  } else {
    document.addEventListener("click", onThemeModeClick);
    document.addEventListener("click", onOutboundClick);
    document.addEventListener("auxclick", onOutboundClick);
  }

  // expose
  window.MPTrack = { track: track, slug: slug };
})();
