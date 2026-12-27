/* Same theme keys as the Maker Map, so a saved look carries over. */
(function () {
  var KEY = "maker-map-theme", MODE_KEY = "maker-map-mode";
  var THEMES = [
    { id: "default", label: "Default",
      light: { color: "#f5ecdc", sw: { bg: "#f5ecdc", fg: "#a8390c", glyph: "Aa" } },
      dark: { color: "#0d0d0d", sw: { bg: "#0d0d0d", fg: "#ff7a1a", glyph: "Aa" } } },
    { id: "terminal", label: "Terminal", fun: true,
      light: { color: "#f5efdf", sw: { bg: "#f5efdf", fg: "#a84300", glyph: ">_" } },
      dark: { color: "#141414", sw: { bg: "#141414", fg: "#ff8a1f", glyph: ">_" } } },
    { id: "notebook", label: "Notebook", fun: true,
      light: { color: "#f3efe3", sw: { bg: "#fbf9f1", fg: "#1b2352", glyph: "Nb" } },
      dark: { color: "#0a0a0a", sw: { bg: "#0a0a0a", fg: "#ff8f3a", glyph: "Nb" } } },
    { id: "coffee", label: "Coffee", fun: true, fonts: ["/vendor/fraunces-latin-600-normal.woff2?v=20261209b"],
      light: { color: "#efe6d6", sw: { bg: "#e6d3b3", fg: "#3a2114", glyph: "Cf" } },
      dark: { color: "#0f0a07", sw: { bg: "#3a2a1e", fg: "#e7ab5c", glyph: "Cf" } } }
  ];
  var MODES = [{ id: "auto", label: "Auto" }, { id: "light", label: "Light" }, { id: "dark", label: "Dark" }];
  var root = document.documentElement;
  function find(id) { for (var i = 0; i < THEMES.length; i++) if (THEMES[i].id === id) return THEMES[i]; return null; }
  function isMode(m) { return m === "light" || m === "dark"; }
  function savedTheme() { try { var s = localStorage.getItem(KEY); if (find(s)) return s; } catch (e) {} return null; }
  function savedMode() { try { var s = localStorage.getItem(MODE_KEY); if (isMode(s)) return s; } catch (e) {} return null; }
  function systemMode() {
    try { if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) return "dark"; } catch (e) {}
    return "light";
  }
  function urlChoice() {
    var out = { theme: null, mode: null };
    try {
      var m = (new URLSearchParams(location.search).get("mode") || "").toLowerCase();
      if (!m) return out;
      if (isMode(m)) { out.theme = "default"; out.mode = m; return out; }
      var parts = m.split(/[-_ ]/);
      if (find(parts[0])) out.theme = parts[0];
      if (parts.length > 1 && isMode(parts[1])) out.mode = parts[1];
    } catch (e) {}
    return out;
  }
  function current() {
    var u = urlChoice();
    return { theme: u.theme || savedTheme() || "default", mode: u.mode || savedMode() || systemMode() };
  }
  function choice() {
    var u = urlChoice();
    return { theme: u.theme || savedTheme() || "default", mode: u.mode || savedMode() || "auto" };
  }
  var menu, btn;
  function apply() {
    var c = current(), def = find(c.theme) || THEMES[0], look = def[c.mode];
    root.setAttribute("data-theme", def.id === "default" ? c.mode : def.id);
    root.setAttribute("data-family", def.id);
    root.setAttribute("data-mode", c.mode);
    root.style.colorScheme = c.mode;
    if (def.fun) root.setAttribute("data-fun", "1"); else root.removeAttribute("data-fun");
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", look.color);
    markMenu();
  }
  function markMenu() {
    if (!menu) return;
    var ch = choice(), mode = current().mode;
    var items = menu.querySelectorAll("[data-theme-choice], [data-mode-choice]");
    for (var i = 0; i < items.length; i++) {
      var el = items[i], on;
      if (el.hasAttribute("data-theme-choice")) {
        on = el.getAttribute("data-theme-choice") === ch.theme;
        var sw = el.querySelector(".theme-sw"), s = find(el.getAttribute("data-theme-choice"))[mode].sw;
        if (sw) { sw.style.background = s.bg; sw.style.color = s.fg; }
      } else on = el.getAttribute("data-mode-choice") === ch.mode;
      el.setAttribute("aria-checked", on ? "true" : "false");
    }
  }
  function buildMenu() {
    var html = '<div class="theme-group" role="group"><span class="theme-lab">Theme</span>';
    THEMES.forEach(function (t) {
      html += '<button type="button" class="theme-opt" role="menuitemradio" aria-checked="false" data-theme-choice="' + t.id + '">' +
        '<span class="theme-sw" aria-hidden="true">' + t.light.sw.glyph + '</span>' +
        '<span class="theme-opt-label">' + t.label + '</span><span class="theme-opt-check" aria-hidden="true"></span></button>';
    });
    html += '</div><div class="theme-sep" role="separator"></div><div class="theme-group" role="group"><span class="theme-lab">Mode</span><div class="mode-row">';
    MODES.forEach(function (m) {
      html += '<button type="button" class="mode-opt" role="menuitemradio" aria-checked="false" data-mode-choice="' + m.id + '"><span class="mode-opt-label">' + m.label + "</span></button>";
    });
    html += "</div></div>";
    menu.innerHTML = html;
  }
  apply();
  document.addEventListener("DOMContentLoaded", function () {
    btn = document.getElementById("theme-toggle");
    menu = document.getElementById("theme-menu");
    if (!btn || !menu) return;
    buildMenu();
    apply();
    btn.addEventListener("click", function () {
      menu.hidden = !menu.hidden;
      btn.setAttribute("aria-expanded", menu.hidden ? "false" : "true");
    });
    menu.addEventListener("click", function (e) {
      var t = e.target.closest ? e.target.closest("[data-theme-choice], [data-mode-choice]") : null;
      if (!t) return;
      try {
        if (t.hasAttribute("data-theme-choice")) localStorage.setItem(KEY, t.getAttribute("data-theme-choice"));
        else {
          var id = t.getAttribute("data-mode-choice");
          if (id === "auto") localStorage.removeItem(MODE_KEY); else localStorage.setItem(MODE_KEY, id);
        }
      } catch (err) {}
      apply();
    });
    document.addEventListener("click", function (e) {
      if (!menu.hidden && !e.target.closest("#theme-picker")) {
        menu.hidden = true;
        btn.setAttribute("aria-expanded", "false");
      }
    });
  });
})();
