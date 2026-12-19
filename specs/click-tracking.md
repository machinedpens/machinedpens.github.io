# Implementation Spec: GoatCounter Event Tracking for Machined Pens Maker Map

## Overview
Add a shared `track.js` module (ES5, IIFE, `"use strict"`) that exposes `window.MPTrack = { track, slug }` and auto-instruments common UI interactions. Wire new events in `restocks.js`, `push-ui.js`, `mogswipe/mogswipe.js`, and the service worker `sw.js`. Add the GoatCounter snippet to `drops-restocks/index.html`. Bump cache-bust version to `20261214e` on all changed assets. Keep diffs minimal for `push-ui.js` and `sw.js` (other branch edits them).

---

## 1. New Shared File: `track.js`

### Location & Loading
- **File:** `/track.js` (repo root)
- **Loaded on:** `index.html`, `stock-watch/index.html`, `changelog/index.html`, `mogswipe/index.html`, and every generated `makers/<slug>/index.html` and `retailers/<slug>/index.html` (via `tools/build-maker-pages.mjs` template).
- **Tag:** `<script src="/track.js?v=20261214e" defer></script>` placed **immediately before** the existing inline GoatCounter snippet.
- **Snippet guard:** The existing inline snippet already skips when `?still=1`; `track.js` reads `location.search` for the same guard.

### API
```js
window.MPTrack = {
  track: function(path, title) { ... },
  slug: function(text) { ... }
};
```

### Code Sketch (`track.js`)
```js
(function () {
  "use strict";

  // ---------- STILL guard ----------
  var STILL = /\?still=1(&|$)/.test(location.search);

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

    // product links inside .maker-stock-list
    if (a.closest(".maker-stock-list")) {
      var prodSlug = a.getAttribute("data-product") || slug(title);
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
```

---

## 2. Exact Event List Table

| Event Path | Title | Trigger | File |
|------------|-------|---------|------|
| `push-open/<maker-slug>` | Opened from alert | Page load with `?src=push&maker=<slug>` (track.js auto) | `track.js` |
| `theme/<id>` | Theme \<id\> | Click `[data-theme-choice="<id>"]` in header | `track.js` |
| `mode/<id>` | Mode \<id\> | Click `[data-mode-choice="<id>"]` in header | `track.js` |
| `out/<page-slug>/<product-slug>` | (link text) | Click product link in `.maker-stock-list` on maker/retailer page | `track.js` |
| `out/<page-slug>/website` | (link text) | Click `a.maker-link` with external href | `track.js` |
| `out/<page-slug>/<drop-slug>` | (link text) | Click `a.drop-btn` / `a.drop-src` with external href | `track.js` |
| `out/<shop-slug>/<product-slug>` | (product name) | Click `a.restock-link` (In stock) or `a.sw-name` (Recent) | `restocks.js` |
| `stock-fav/on` \| `stock-fav/off` | Stock Watch favorites | Toggle `#sw-fav-toggle` (page) or `[data-sw-fav-sheet]` (sheet) | `restocks.js` |
| `stock-search` | Stock Watch search | `#sw-q` input debounced ~1000 ms, non-empty trimmed value | `restocks.js` |
| `stock-refresh` | Tap to refresh | Click/Enter/Space on `[data-sw-checked]` (manual only) | `restocks.js` |
| `push-on` | Alerts turned on | `doTurnOn` success (status "Alerts are on for ...") | `push-ui.js` |
| `push-save/<N>` | Alert picks saved | `doSave` success (status "Saved."), N = selectedMakers.length | `push-ui.js` |
| `push-bad-code` | Wrong access code | `bad_access_code` branch in `doTurnOn` or `doSave` | `push-ui.js` |
| `push-off` | Alerts turned off | `doTurnOff` success (status "Alerts are off.") | `push-ui.js` |
| `mogswipe/like/<pen-slug>` | (pen name) | Swipe right/like in `swipeCard` | `mogswipe/mogswipe.js` |
| `mogswipe/nope/<pen-slug>` | (pen name) | Swipe left/nope in `swipeCard` | `mogswipe/mogswipe.js` |
| `mogswipe/wall-share` | MogSwipe wall shared | `shareCompareLink()` resolves (not AbortError) | `mogswipe/mogswipe.js` |
| `mogswipe/taste-share` | MogSwipe taste shared | `shareTaste()` shares/downloads | `mogswipe/mogswipe.js` |

---

## 3. Numbered Implementation Steps (One Aider Round Each)

### Step 1 — Create `/track.js` with the code sketch above
**Files:** `track.js` (new)

---

### Step 2 — Add `<script src="/track.js?v=20261214e" defer></script>` before the inline GoatCounter snippet on the 4 static HTML pages
**Files:**  
- `index.html`  
- `stock-watch/index.html`  
- `changelog/index.html`  
- `mogswipe/index.html`

---

### Step 3 — Update `tools/build-maker-pages.mjs` template to inject the track.js script tag (same position) and bump `STOCK_ASSET_V` to `20261214e`; then regenerate maker/retailer pages
**Files:**  
- `tools/build-maker-pages.mjs`  
- (regenerated) `makers/*/index.html`, `retailers/*/index.html`

---

### Step 4 — Add GoatCounter inline snippet (guarded by `?still=1`) to `drops-restocks/index.html` before `</body>`; verify `changelog/index.html` already has it
**Files:**  
- `drops-restocks/index.html`  
- `changelog/index.html` (verify only)

---

### Step 5 — `restocks.js`: add `data-shop` and `data-product` attributes when rendering links; add delegated click/auxclick listener for outbound product links; add favorites toggle, search debounce, and manual refresh tracking
**Files:** `restocks.js`  
**Notes:**  
- Use `window.MPTrack && MPTrack.track(...)` guarded.  
- For shop-slug logic: nearest `li.restock-shop[id]` → use its `maker_slug` if known else the id; on maker/retailer Recent lists use page slug from URL.  
- Search: debounce ~1000 ms, only fire if trimmed value non-empty, never send query text.  
- Refresh: only on manual tap/Enter/Space on `[data-sw-checked]`, not auto-refresh.

---

### Step 6 — `push-ui.js`: add tiny local helper `function mpTrack(p,t){try{if(window.MPTrack)MPTrack.track(p,t)}catch(e){}}` and one-line calls in the four success/error paths (keep diffs minimal)
**Files:** `push-ui.js`  
**Calls:**  
- `doTurnOn` success → `mpTrack("push-on", "Alerts turned on")`  
- `doSave` success → `mpTrack("push-save/" + selectedMakers.length, "Alert picks saved")`  
- `bad_access_code` branches in `doTurnOn` and `doSave` → `mpTrack("push-bad-code", "Wrong access code")`  
- `doTurnOff` success → `mpTrack("push-off", "Alerts turned off")`

---

### Step 7 — `sw.js`: in `notificationclick`, before navigating, if target is same-origin, append `?src=push` (+ `&maker=<slug>` if `tag` starts with `maker-`); preserve `#hash`; cross-origin targets unchanged (minimal diff)
**Files:** `sw.js`

---

### Step 8 — `mogswipe/mogswipe.js`: in `swipeCard`, after swipe recorded, call `MPTrack.track("mogswipe/like/" + penSlug, penName)` or `mogswipe/nope/...`; in `shareCompareLink`, on share/copy success (not AbortError) call `MPTrack.track("mogswipe/wall-share", "MogSwipe wall shared")`; in `shareTaste`, on share/download call `MPTrack.track("mogswipe/taste-share", "MogSwipe taste shared")`
**Files:** `mogswipe/mogswipe.js`

---

### Step 9 — Bump cache-bust version to `20261214e` on all changed asset references
**Files:**  
- `index.html` (restocks.js, restocks.css)  
- `stock-watch/index.html` (restocks.js, restocks.css, push-ui.js)  
- `mogswipe/index.html` (mogswipe.js)  
- `tools/build-maker-pages.mjs` (STOCK_ASSET_V constant)  
- Regenerate maker/retailer pages after `build-maker-pages.mjs` change

---

### Step 10 — Add `tools/tracking.test.mjs` with node tests for `slug()` and push-open URL building (test by reading `track.js` source or exporting helpers via a small conditional)
**Files:** `tools/tracking.test.mjs` (new)  
**Run:** `node --test tools/tracking.test.mjs` must pass.

---

### Step 11 — Run full test suite to ensure no regressions
**Command:** `node --test tools/*.test.mjs tools/test-stock-watch.mjs tools/test-push.mjs tools/tracking.test.mjs`

---

## 4. Test / Verification Checklist

- [ ] `track.js` loads on all required pages (Network tab, no console errors).  
- [ ] `window.MPTrack.track` and `.slug` exist and are functions.  
- [ ] `?still=1` suppresses all events (open any page with `?still=1`, click tracked elements, nothing sent to GoatCounter).  
- [ ] Queue/retry works: simulate slow `count.js` (or block it), fire events, verify they flush when GC loads or drop after 10 s.  
- [ ] `slug()`: `"Hello World!" → "hello-world"`, `"Café" → "cafe"`, `"a--b" → "a-b"`, `"---" → "item"`, long string cut to 60.  
- [ ] Push-open: visit `/makers/acme/?src=push&maker=acme&product=xyz#top` → event `push-open/acme` fired, URL rewritten to `/makers/acme/#top`.  
- [ ] Theme/mode picker clicks fire `theme/<id>` / `mode/<id>`.  
- [ ] Maker page outbound links: product link → `out/<maker>/<product-slug>`, website link → `out/<maker>/website`, drop link → `out/<maker>/<drop-slug>`; internal links and substack links do not fire.  
- [ ] Stock Watch: product link click → `out/<shop-slug>/<product-slug>`; favorites toggle → `stock-fav/on|off`; search debounce → `stock-search`; manual refresh → `stock-refresh`.  
- [ ] Push UI: turn on → `push-on`; save picks (3 makers) → `push-save/3`; bad code → `push-bad-code`; turn off → `push-off`.  
- [ ] Service worker: notification with `tag="maker-acme"` targeting same-origin URL adds `src=push&maker=acme`; cross-origin target unchanged.  
- [ ] MogSwipe: like/nope → `mogswipe/like|nope/<pen-slug>`; wall share → `mogswipe/wall-share`; taste share → `mogswipe/taste-share`.  
- [ ] `drops-restocks/index.html` has GoatCounter snippet (guarded by `?still=1`).  
- [ ] All existing tests pass.  
- [ ] New `tools/tracking.test.mjs` passes.  
- [ ] Cache-bust version `20261214e` appears on all changed asset URLs in HTML.