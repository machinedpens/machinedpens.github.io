(function () {
  "use strict";

  var HOSTS = ["machinedpenshq.com", "www.machinedpenshq.com"];
  var KEY = "mp-moved-note-dismissed";
  var TEXT = "We moved to machinedpenshq.com. Re-add the app to your home screen to keep your favorites.";

  // Installed home-screen app (standalone / fullscreen / minimal-ui, or iOS).
  function isStandalone() {
    try {
      if (window.navigator && window.navigator.standalone === true) return true;
      if (window.matchMedia) {
        if (matchMedia("(display-mode: standalone)").matches) return true;
        if (matchMedia("(display-mode: fullscreen)").matches) return true;
        if (matchMedia("(display-mode: minimal-ui)").matches) return true;
      }
    } catch (e) {}
    return false;
  }

  function dismissed() {
    try { return localStorage.getItem(KEY) === "1"; } catch (e) { return false; }
  }

  function remember() {
    try { localStorage.setItem(KEY, "1"); } catch (e) {}
  }

  // Screenshot modes never show the note.
  function skip() {
    try {
      var q = location.search || "";
      if (/[?&]still=1\b/.test(q)) return true;
      if (/[?&]print=1\b/.test(q)) return true;
    } catch (e) {}
    return false;
  }

  function injectStyle() {
    if (document.getElementById("mp-moved-note-style")) return;
    var style = document.createElement("style");
    style.id = "mp-moved-note-style";
    style.textContent =
      "#mp-moved-note{position:relative;box-sizing:border-box;width:100%;background:#f3ddc0;color:#1b1612;border-bottom:1px solid #e0b56a;font-size:14px;line-height:1.35;text-align:center;padding:10px 44px 10px 12px;}" +
      "#mp-moved-note .mp-moved-note-x{position:absolute;top:50%;right:8px;transform:translateY(-50%);width:28px;height:28px;padding:0;border:0;border-radius:6px;background:transparent;color:inherit;font-size:16px;line-height:1;cursor:pointer;}" +
      "#mp-moved-note .mp-moved-note-x:hover{background:rgba(0,0,0,0.08);}" +
      ":root[data-mode=\"dark\"] #mp-moved-note{background:#3a2a18;color:#f6e8d0;border-bottom-color:#8a6230;}" +
      ":root[data-mode=\"dark\"] #mp-moved-note .mp-moved-note-x:hover{background:rgba(255,255,255,0.12);}" +
      "@media (max-width:480px){#mp-moved-note{font-size:13px;padding:8px 40px 8px 10px;}}";
    (document.head || document.documentElement).appendChild(style);
  }

  function show() {
    if (document.getElementById("mp-moved-note")) return;
    var body = document.body;
    if (!body) return;
    injectStyle();
    var bar = document.createElement("div");
    bar.id = "mp-moved-note";
    bar.setAttribute("role", "status");
    var span = document.createElement("span");
    span.textContent = TEXT;
    bar.appendChild(span);
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mp-moved-note-x";
    btn.setAttribute("aria-label", "Dismiss");
    btn.textContent = "x";
    btn.addEventListener("click", function () {
      remember();
      if (bar.parentNode) bar.parentNode.removeChild(bar);
    });
    bar.appendChild(btn);
    body.insertBefore(bar, body.firstChild);
  }

  function run() {
    if (skip()) return;
    if (HOSTS.indexOf(location.hostname) === -1) return;
    if (!isStandalone()) return;
    if (dismissed()) return;
    show();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", run);
  } else {
    run();
  }
})();
