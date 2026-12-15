var PUSH_WORKER_URL = "https://stock-watch-push.machinedpens.workers.dev"; // deployed push-worker base URL, no trailing slash. Empty = server not deployed yet.

(function () {
  "use strict";

  // ---------- CONSTANTS ----------
  var FAV_KEY = "machinedpens-maker-map-favorites";
  var PREFS_KEY = "machinedpens-push-prefs";
  var ACCESS_CODE_KEY = "machinedpens-push-access-code";
  function mpTrack(p, t) { try { if (window.MPTrack) window.MPTrack.track(p, t); } catch (e) {} }
  var FAV_MAX = 5;
  var RETAILER_ONLY = [
    "blackside-customs",
    "dmitry-streltsov",
    "hidetoshi-nakayama",
    "maverick-customs",
    "sergey-rogovets",
    "hypercut-mfg"
  ];

  // ---------- FEATURE DETECTION ----------
  function isIOS() {
    var ua = navigator.userAgent || "";
    if (/iPhone|iPad|iPod/.test(ua)) return true;
    // iPadOS 13+ reports as MacIntel with touch points
    return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  }

  function isStandalone() {
    if (navigator.standalone === true) return true;
    try {
      return window.matchMedia("(display-mode: standalone)").matches;
    } catch (e) {
      return false;
    }
  }

  function pushSupported() {
    return (
      "serviceWorker" in navigator &&
      "PushManager" in window &&
      "Notification" in window
    );
  }

  // ---------- HELPERS ----------
  function b64urlToUint8Array(str) {
    var padding = "=".repeat((4 - (str.length % 4)) % 4);
    var base64 = (str + padding).replace(/-/g, "+").replace(/_/g, "/");
    var raw = atob(base64);
    var arr = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) {
      arr[i] = raw.charCodeAt(i);
    }
    return arr;
  }

  // Filled before the tap so "Turn on alerts" can call requestPermission()
  // as the first await. Safari drops the prompt if anything is awaited first.
  var vapidKeyPromise = null;
  var swRegPromise = null;

  function canAttemptPush() {
    return pushSupported() && !(isIOS() && !isStandalone());
  }

  function sameApplicationServerKey(existing, nextBytes) {
    try {
      var raw = existing && existing.options && existing.options.applicationServerKey;
      if (!raw) return true;
      var cur = new Uint8Array(raw);
      if (cur.length !== nextBytes.length) return false;
      for (var i = 0; i < cur.length; i++) {
        if (cur[i] !== nextBytes[i]) return false;
      }
      return true;
    } catch (e) {
      return true;
    }
  }

  function prefetchPushSetup() {
    if (!PUSH_WORKER_URL || !canAttemptPush()) return;
    if (!swRegPromise) {
      swRegPromise = navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .catch(function (err) {
          swRegPromise = null;
          throw err;
        });
    }
    if (!vapidKeyPromise) {
      vapidKeyPromise = fetch(PUSH_WORKER_URL + "/vapid-public-key", { cache: "no-store" })
        .then(function (res) {
          if (!res.ok) throw new Error("VAPID key fetch failed");
          return res.json();
        })
        .then(function (data) {
          if (!data || !data.key) throw new Error("No VAPID key");
          return data.key;
        })
        .catch(function (err) {
          vapidKeyPromise = null;
          throw err;
        });
    }
  }

  function savePrefs(prefs) {
    if (prefs && typeof prefs === "object") prefs.retailerSources = selectedRetailerSources.slice();
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (e) {
      // ignore
    }
  }

  function loadPrefs() {
    try {
      var raw = localStorage.getItem(PREFS_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  // ---------- ACCESS (TIER) INFO ----------
  // The server returns an `access` object ({tier, maxMakers, expires}) with each
  // successful save. It is kept in the prefs namespace under the key "access".
  function loadAccess() {
    var prefs = loadPrefs();
    var a = prefs && prefs.access;
    return a && typeof a === "object" && typeof a.tier === "string" ? a : null;
  }

  function makersLimit(accessObj) {
    if (
      accessObj &&
      typeof accessObj.maxMakers === "number" &&
      accessObj.maxMakers > 0
    ) {
      return accessObj.maxMakers;
    }
    return 0;
  }

  function expiryDate(sec) {
    var d = new Date(sec * 1000);
    var mo = String(d.getMonth() + 1);
    var day = String(d.getDate());
    if (mo.length < 2) mo = "0" + mo;
    if (day.length < 2) day = "0" + day;
    return d.getFullYear() + "-" + mo + "-" + day;
  }

  function tierLine(access) {
    var names = { "public": "Public", "friend": "Friend", "admin": "Admin" };
    var line =
      "Tier: " +
      (names[access.tier] || access.tier) +
      ", up to " +
      access.maxMakers +
      " makers";
    if (access.expires === 0) {
      line += ", no expiry";
    } else if (access.expires > 0) {
      line += ", key expires " + expiryDate(access.expires);
    }
    return line;
  }

  // Expiry nudge (Step 10): computed from the stored access object only,
  // with no network call. Empty unless the key expires within 3 days or
  // has already passed.
  function expiryNudge(access) {
    if (!access || typeof access.expires !== "number" || access.expires <= 0) {
      return "";
    }
    var now = Math.floor(Date.now() / 1000);
    if (access.expires <= now) {
      return "Your access key has expired. Enter the new key and press Save.";
    }
    if (access.expires - now <= 3 * 86400) {
      return "Your access key expires soon. Enter the new key and press Save.";
    }
    return "";
  }

  function tooManyMakersMessage(accessObj) {
    var n = makersLimit(accessObj) || makersLimit(loadAccess());
    if (n > 0) return "This key allows up to " + n + " makers.";
    return "That's more makers than this key allows.";
  }

  function loadAccessCode() {
    try {
      var raw = localStorage.getItem(ACCESS_CODE_KEY);
      return typeof raw === "string" ? raw : "";
    } catch (e) {
      return "";
    }
  }

  function saveAccessCode(code) {
    try {
      localStorage.setItem(ACCESS_CODE_KEY, code);
    } catch (e) {
      // ignore
    }
    loadPrivateSources(code);
  }

  // ---------- KEY-SCOPED PRIVATE RETAILERS ----------
  // Nothing about these is in the site files: the Worker returns them only for a
  // key that unlocks them. Other scripts (restocks.js) listen for the
  // "mp:private-sources" event to show the restricted rows.
  var privateSources = [];
  var privateLoaded = false;
  var selectedRetailerSources = (function () {
    try {
      var raw = localStorage.getItem(PREFS_KEY);
      var p = raw ? JSON.parse(raw) : null;
      return p && Array.isArray(p.retailerSources) ? p.retailerSources.filter(function (x) { return typeof x === "string"; }) : [];
    } catch (e) { return []; }
  })();
  function privateSlugs() { return privateSources.map(function (s) { return s.slug; }); }
  function loadPrivateSources(code) {
    if (!PUSH_WORKER_URL || !code) return;
    fetch(PUSH_WORKER_URL + "/private/sources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessCode: code }),
      cache: "no-store"
    }).then(function (res) { return res.ok ? res.json() : null; }).then(function (data) {
      var list = data && Array.isArray(data.sources) ? data.sources : [];
      privateSources = list;
      privateLoaded = true;
      window.MPPrivateSources = list;
      try { window.dispatchEvent(new CustomEvent("mp:private-sources", { detail: list })); } catch (e) {}
      var typing = accessCodeInput && accessCodeInput.isConnected && accessCodeInput.value;
      if (sheet && lastStatusP && currentState === "picker" && !typing) {
        var b = sheet.querySelector(".alerts-body");
        if (b) decideAndRender(lastStatusP, b);
      }
    }).catch(function () {});
  }

  function clearAccessCode() {
    try {
      localStorage.removeItem(ACCESS_CODE_KEY);
    } catch (e) {
      // ignore
    }
  }

  function accessCodeFromForm() {
    if (accessCodeInput && accessCodeInput.isConnected) {
      return String(accessCodeInput.value || "").trim();
    }
    return String(loadAccessCode() || "").trim();
  }

  function subscribeRequest(sub, makers, retailers, accessCode) {
    var payload = sub && sub.toJSON ? sub.toJSON() : sub;
    return fetch(PUSH_WORKER_URL + "/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subscription: payload,
        makers: makers,
        retailers: retailers,
        retailerSources: selectedRetailerSources.filter(function (s) { return privateSlugs().indexOf(s) !== -1 || !privateLoaded; }),
        accessCode: accessCode
      })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.ok) return { ok: true, access: (data && data.access) || null };
        return {
          ok: false,
          status: res.status,
          error: (data && data.error) || "",
          access: (data && data.access) || null
        };
      });
    }).catch(function () { return { ok: false, status: 0, error: "network" }; });
  }

  function accessFailureMessage(error) {
    if (error === "bad_access_code") return "That key isn't valid or has expired.";
    if (error === "too_many_attempts") return "Too many tries from this network. Wait about an hour and try again.";
    if (error === "access_code_not_configured") return "Alerts aren't accepting sign-ups right now.";
    if (error === "network") return "Couldn't reach the alerts server. Check your connection and try again.";
    return "";
  }

  function clearFormError() {
    formError = ""; rejectedCode = "";
    if (formErrorEl) { formErrorEl.textContent = ""; formErrorEl.hidden = true; }
    if (accessCodeInput) accessCodeInput.removeAttribute("aria-invalid");
  }
  function showFormError(statusP, message, isCodeProblem) {
    formError = message;
    if (formErrorEl && formErrorEl.isConnected) {
      statusP.textContent = "";               // no stale/duplicate message at the top
      formErrorEl.textContent = message;
      formErrorEl.hidden = false;
      if (isCodeProblem && accessCodeInput) accessCodeInput.setAttribute("aria-invalid", "true");
      if (formErrorEl.scrollIntoView) formErrorEl.scrollIntoView({ block: "nearest" });
    } else {
      statusP.textContent = message;
      if (statusP.scrollIntoView) statusP.scrollIntoView({ block: "nearest" });
    }
  }

  function promptForAccessCode(statusP, message, typedCode) {
    if (!changingKey) clearAccessCode(); // a refused new key keeps the saved one
    formError = message;
    rejectedCode = typedCode || "";
    if (sheet) {
      var body = sheet.querySelector(".alerts-body");
      if (body) decideAndRender(statusP, body);
    }
    if (accessCodeInput) {
      accessCodeInput.focus();
      accessCodeInput.select();
    }
    showFormError(statusP, message, true);
  }

  function loadFavs() {
    try {
      var raw = localStorage.getItem(FAV_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      return [];
    }
  }

  function saveFavs(favs) {
    try {
      localStorage.setItem(FAV_KEY, JSON.stringify(favs));
    } catch (e) {
      // ignore
    }
  }

  function syncFavorites(selected) {
    var currentFavs = loadFavs();
    var selectedSet = new Set(selected);
    // Keep current favorites that are still selected, in their original order
    var newFavs = currentFavs.filter(function (slug) {
      return selectedSet.has(slug);
    });
    // Add other selected slugs in tick order
    for (var i = 0; i < selected.length; i++) {
      var slug = selected[i];
      if (!selectedSet.has(slug)) continue; // already added
      if (newFavs.indexOf(slug) === -1) {
        newFavs.push(slug);
      }
    }
    // Truncate to FAV_MAX
    if (newFavs.length > FAV_MAX) {
      newFavs = newFavs.slice(0, FAV_MAX);
    }
    saveFavs(newFavs);
  }

  function applyInitialSelection(makers) {
    if (selectionReady) return;
    var prefs = loadPrefs();
    if (prefs && prefs.makers) {
      var validSlugs = new Set(makers.map(function (m) { return m.slug; }));
      selectedMakers = prefs.makers.filter(function (slug) { return validSlugs.has(slug); });
      retailersEnabled = prefs.retailers !== false;
    } else {
      var favs = loadFavs();
      var validSlugs = new Set(makers.map(function (m) { return m.slug; }));
      selectedMakers = favs.filter(function (slug) { return validSlugs.has(slug); });
      retailersEnabled = true;
    }
    selectionReady = true;
  }

  // ---------- MAKERS ----------
  var makersCache = null;
  var makersPromise = null;

  function fetchMakers() {
    if (makersPromise) return makersPromise;
    makersPromise = fetch("/makers.json")
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (data) {
        // Accept either an array or an object with a makers array
        var list = Array.isArray(data) ? data : (data && Array.isArray(data.makers) ? data.makers : null);
        if (!list) throw new Error("Invalid makers data");
        // Filter out entries without a string slug
        var filtered = list.filter(function (m) {
          return m && typeof m.slug === "string";
        });
        makersCache = filtered
          .slice()
          .sort(function (a, b) {
            return (a.name || "").localeCompare(b.name || "", undefined, {
              sensitivity: "base"
            });
          });
        return makersCache;
      })
      .catch(function (err) {
        makersCache = null;
        throw err;
      });
    return makersPromise;
  }

  // ---------- SHEET MANAGEMENT ----------
  var toggleBtn = document.getElementById("alerts-toggle");
  var sheet = null;
  var backdrop = null;
  var previouslyFocused = null;
  var focusableElements = [];
  var firstFocusable = null;
  var lastFocusable = null;
  var currentState = null; // 'unsupported' | 'ios-guide' | 'denied' | 'picker'
  var selectedMakers = [];
  var retailersEnabled = true;
  var isSubscribed = false;
  var currentSubscription = null;
  var accessCodeInput = null;
  var formError = "";        // message shown in the inline error
  var formErrorEl = null;    // current <p class="alerts-form-error">
  var changingKey = false;  // "Change key" shows the key field even when a key is saved
  var lastStatusP = null;
  var rejectedCode = "";     // last refused code, to prefill the field
  var makersList = [];
  var selectionReady = false;
  var detectPromise = null;

  function trapFocus(e) {
    if (e.key !== "Tab") return;
    if (e.shiftKey) {
      if (document.activeElement === firstFocusable) {
        e.preventDefault();
        lastFocusable.focus();
      }
    } else {
      if (document.activeElement === lastFocusable) {
        e.preventDefault();
        firstFocusable.focus();
      }
    }
  }

  function updateFocusable() {
    if (!sheet) return;
    focusableElements = Array.from(
      sheet.querySelectorAll(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      )
    ).filter(function (el) {
      return el.offsetWidth > 0 || el.offsetHeight > 0;
    });
    firstFocusable = focusableElements[0];
    lastFocusable = focusableElements[focusableElements.length - 1];
  }

  function openSheet() {
    if (!toggleBtn || sheet) return;
    previouslyFocused = document.activeElement;
    buildSheet();
    document.documentElement.classList.add("alerts-open");
    document.addEventListener("keydown", trapFocus);
    updateFocusable();
    if (firstFocusable) firstFocusable.focus();
    toggleBtn.setAttribute("aria-expanded", "true");
  }

  function closeSheet() {
    if (!sheet) return;
    formError = ""; rejectedCode = ""; formErrorEl = null; changingKey = false;
    document.documentElement.classList.remove("alerts-open");
    document.removeEventListener("keydown", trapFocus);
    if (sheet._closeOnEscape) {
      document.removeEventListener("keydown", sheet._closeOnEscape);
      sheet._closeOnEscape = null;
    }
    if (backdrop) {
      backdrop.remove();
      backdrop = null;
    }
    if (sheet) {
      sheet.remove();
      sheet = null;
    }
    toggleBtn.setAttribute("aria-expanded", "false");
    if (previouslyFocused) {
      previouslyFocused.focus();
      previouslyFocused = null;
    }
  }

  function buildSheet() {
    backdrop = document.createElement("div");
    backdrop.className = "alerts-backdrop";
    backdrop.addEventListener("click", closeSheet);
    document.body.appendChild(backdrop);

    sheet = document.createElement("div");
    sheet.className = "alerts-sheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-labelledby", "alerts-title");
    document.body.appendChild(sheet);

    // Header
    var head = document.createElement("div");
    head.className = "alerts-head";
    var title = document.createElement("h2");
    title.id = "alerts-title";
    title.textContent = "Stock Watch alerts";
    head.appendChild(title);
    var closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "alerts-close";
    closeBtn.setAttribute("aria-label", "Close");
    closeBtn.textContent = "\u00D7"; // ×
    closeBtn.addEventListener("click", closeSheet);
    head.appendChild(closeBtn);
    sheet.appendChild(head);

    // Status
    var statusP = document.createElement("p");
    statusP.className = "alerts-status";
    statusP.setAttribute("aria-live", "polite");
    sheet.appendChild(statusP);

    // Body container
    var body = document.createElement("div");
    body.className = "alerts-body";
    sheet.appendChild(body);

    // Escape key closes
    sheet._closeOnEscape = function (e) {
      if (e.key === "Escape") closeSheet();
    };
    document.addEventListener("keydown", sheet._closeOnEscape);

    // Wait for subscription detection to finish before rendering
    Promise.resolve(detectPromise).then(function () {
      // Sheet might have been closed while waiting
      if (!sheet) return;
      decideAndRender(statusP, body);
    });
  }

  function decideAndRender(statusP, body) {
    lastStatusP = statusP;
    // Clear body
    body.innerHTML = "";

    // State 1: Not supported and not iOS
    if (!pushSupported() && !isIOS()) {
      currentState = "unsupported";
      statusP.textContent =
        "Alerts aren't supported in this browser. Try Chrome, Edge, Firefox, or Safari on a recent iPhone.";
      updateBell();
      return;
    }

    // State 2: iOS and not standalone
    if (isIOS() && !isStandalone()) {
      currentState = "ios-guide";
      statusP.textContent = "";
      var ol = document.createElement("ol");
      ol.className = "alerts-steps";
      var step1 = document.createElement("li");
      step1.textContent =
        "Tap the Share button in Safari, then Add to Home Screen.";
      var step2 = document.createElement("li");
      step2.textContent =
        "Open Stock Watch from your Home Screen and tap the bell to turn on alerts.";
      ol.appendChild(step1);
      ol.appendChild(step2);
      body.appendChild(ol);
      var note = document.createElement("p");
      note.className = "alerts-note";
      note.textContent = "Needs iOS 16.4 or newer.";
      body.appendChild(note);
      updateBell();
      return;
    }

    // State 2b: Push not supported (and not iOS, since that was handled above)
    if (!pushSupported()) {
      currentState = "unsupported";
      statusP.textContent =
        "Alerts aren't supported in this browser. Try Chrome, Edge, Firefox, or Safari on a recent iPhone.";
      updateBell();
      return;
    }

    // State 3: Permission denied
    if (Notification.permission === "denied") {
      currentState = "denied";
      statusP.textContent =
        "Alerts are blocked for this site. Turn them on in your browser or phone settings, then come back.";
      updateBell();
      return;
    }

    // State 4: Picker (default, granted-not-subscribed, or subscribed)
    if (makersList.length === 0) {
      statusP.textContent = "Loading makers...";
      fetchMakers()
        .then(function (makers) {
          makersList = makers;
          applyInitialSelection(makers);
          if (!sheet) return;
          decideAndRender(statusP, body);
        })
        .catch(function () {
          if (!sheet) return;
          statusP.textContent = "Couldn't load the maker list. Try again.";
          var retryBtn = document.createElement("button");
          retryBtn.type = "button";
          retryBtn.className = "alerts-btn";
          retryBtn.textContent = "Try again";
          retryBtn.addEventListener("click", function () {
            makersPromise = null;
            decideAndRender(statusP, body);
          });
          body.appendChild(retryBtn);
        });
      updateBell();
      return;
    }
    currentState = "picker";
    statusP.textContent = "";
    renderPicker(body, statusP);
    updateBell();
  }

  function renderPicker(body, statusP) {
    // Search input
    var searchWrap = document.createElement("div");
    searchWrap.className = "alerts-search-wrap";
    var search = document.createElement("input");
    search.type = "search";
    search.placeholder = "Search makers";
    search.setAttribute("aria-label", "Search makers");
    search.className = "alerts-search";
    searchWrap.appendChild(search);
    body.appendChild(searchWrap);

    // List
    var list = document.createElement("ul");
    list.className = "alerts-list";
    list.setAttribute("role", "list");
    body.appendChild(list);

    // Count
    var countP = document.createElement("p");
    countP.className = "alerts-count";
    body.appendChild(countP);

    // Tier info from the last successful save
    var access = loadAccess();
    if (access) {
      var tierP = document.createElement("p");
      tierP.className = "alerts-note";
      tierP.textContent = tierLine(access) + " ";
      if (!changingKey) {
        var changeBtn = document.createElement("button");
        changeBtn.type = "button";
        changeBtn.className = "alerts-change-key";
        changeBtn.textContent = "Change key";
        changeBtn.style.cssText = "background:none;border:0;padding:0;color:inherit;text-decoration:underline;cursor:pointer;font:inherit";
        changeBtn.addEventListener("click", function () {
          changingKey = true;
          var b = sheet && sheet.querySelector(".alerts-body");
          if (b) decideAndRender(lastStatusP || statusP, b);
          if (accessCodeInput) { accessCodeInput.value = ""; accessCodeInput.focus(); }
        });
        tierP.appendChild(changeBtn);
      }
      body.appendChild(tierP);
    }

    // Expiry nudge (Step 10): from the stored access object, no network call.
    var nudge = expiryNudge(access);
    if (nudge) {
      var nudgeP = document.createElement("p");
      nudgeP.className = "alerts-form-error";
      nudgeP.textContent = nudge;
      body.appendChild(nudgeP);
    }

    // Retailer checkbox
    var optLabel = document.createElement("label");
    optLabel.className = "alerts-opt";
    var retailerCheck = document.createElement("input");
    retailerCheck.type = "checkbox";
    retailerCheck.checked = retailersEnabled;
    retailerCheck.addEventListener("change", function () {
      retailersEnabled = retailerCheck.checked;
    });
    optLabel.appendChild(retailerCheck);
    var optText = document.createTextNode(" Notify me on retailer drops too");
    optLabel.appendChild(optText);
    var optNote = document.createElement("span");
    optNote.className = "alerts-note";
    optNote.textContent =
      " Fellhoelter at DLT, Monkey Edge and other shops, not just the maker's own store.";
    optLabel.appendChild(optNote);
    body.appendChild(optLabel);

    if (privateSources.length) {
      var privWrap = document.createElement("div");
      privWrap.className = "alerts-private";
      var privHead = document.createElement("p");
      privHead.className = "alerts-note";
      privHead.textContent = "Restricted retailers (your key only):";
      privWrap.appendChild(privHead);
      privateSources.forEach(function (src) {
        var l = document.createElement("label");
        l.className = "alerts-opt";
        var cb = document.createElement("input");
        cb.type = "checkbox";
        cb.value = src.slug;
        cb.checked = selectedRetailerSources.indexOf(src.slug) !== -1;
        cb.addEventListener("change", function () {
          var i = selectedRetailerSources.indexOf(src.slug);
          if (cb.checked && i === -1) selectedRetailerSources.push(src.slug);
          if (!cb.checked && i !== -1) selectedRetailerSources.splice(i, 1);
          updateActions();
        });
        l.appendChild(cb);
        l.appendChild(document.createTextNode(" " + src.name));
        var hint = document.createElement("span");
        hint.className = "alerts-hint";
        hint.textContent = "restricted";
        l.appendChild(hint);
        privWrap.appendChild(l);
      });
      body.appendChild(privWrap);
    }

    // Shown until a code has been accepted. A saved code is reused for later maker changes.
    accessCodeInput = null;
    formErrorEl = null;
    if (!loadAccessCode() || changingKey) {
      var codeLabel = document.createElement("label");
      codeLabel.className = "alerts-code";
      var codeName = document.createElement("span");
      codeName.className = "alerts-code-name";
      codeName.textContent = "Access key";
      accessCodeInput = document.createElement("input");
      accessCodeInput.type = "password";
      accessCodeInput.className = "alerts-code-input";
      accessCodeInput.autocomplete = "off";
      accessCodeInput.spellcheck = false;
      if (rejectedCode) accessCodeInput.value = rejectedCode;
      var codeNote = document.createElement("span");
      codeNote.id = "alerts-code-note";
      codeNote.className = "alerts-note";
      codeNote.textContent = "Alerts are for subscribers — enter the access key.";
      accessCodeInput.setAttribute("aria-describedby", "alerts-code-note alerts-form-error");
      if (formError) accessCodeInput.setAttribute("aria-invalid", "true");
      codeLabel.appendChild(codeName);
      codeLabel.appendChild(accessCodeInput);
      body.appendChild(codeLabel);
      body.appendChild(codeNote);
    }

    formErrorEl = document.createElement("p");
    formErrorEl.className = "alerts-form-error";
    formErrorEl.id = "alerts-form-error";
    formErrorEl.setAttribute("role", "alert");
    formErrorEl.textContent = formError;
    formErrorEl.hidden = !formError;
    body.appendChild(formErrorEl);

    // Actions
    var actions = document.createElement("div");
    actions.className = "alerts-actions";
    body.appendChild(actions);

    // Populate list
    function populateList(filter) {
      list.innerHTML = "";
      var filtered = makersList.filter(function (m) {
        var name = (m.name || "").toLowerCase();
        var slug = (m.slug || "").toLowerCase();
        var f = (filter || "").toLowerCase();
        return name.indexOf(f) !== -1 || slug.indexOf(f) !== -1;
      });
      filtered.forEach(function (maker) {
        var row = document.createElement("label");
        row.className = "alerts-row";
        var checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.value = maker.slug;
        checkbox.checked = selectedMakers.indexOf(maker.slug) !== -1;
        checkbox.addEventListener("change", function () {
          if (checkbox.checked) {
            if (selectedMakers.indexOf(maker.slug) === -1) {
              selectedMakers.push(maker.slug);
            }
          } else {
            var idx = selectedMakers.indexOf(maker.slug);
            if (idx !== -1) selectedMakers.splice(idx, 1);
          }
          updateCount();
          updateLimitState();
          updateActions();
        });
        row.appendChild(checkbox);
        var nameSpan = document.createElement("span");
        nameSpan.textContent = maker.name;
        row.appendChild(nameSpan);
        if (RETAILER_ONLY.indexOf(maker.slug) !== -1) {
          var hint = document.createElement("span");
          hint.className = "alerts-hint";
          hint.textContent = "via retailers";
          row.appendChild(hint);
        }
        list.appendChild(row);
      });
      updateCount();
      updateLimitState();
    }

    function updateCount() {
      var n = selectedMakers.length;
      var text = n + (n === 1 ? " maker selected" : " makers selected");
      var limit = makersLimit(loadAccess());
      if (limit > 0 && n >= limit) {
        text += " — this key allows up to " + limit;
      }
      countP.textContent = text;
    }

    // Client-side maker limit: at the limit further ticks are disabled, and an
    // over-limit (legacy) list keeps its makers but cannot add more.
    function updateLimitState() {
      var limit = makersLimit(loadAccess());
      var boxes = list.querySelectorAll("input[type=checkbox]");
      for (var i = 0; i < boxes.length; i++) {
        var cb = boxes[i];
        cb.disabled =
          limit > 0 &&
          selectedMakers.length >= limit &&
          selectedMakers.indexOf(cb.value) === -1;
      }
    }

    function updateActions() {
      actions.innerHTML = "";
      var canAct = selectedMakers.length > 0 || selectedRetailerSources.length > 0;
      var codeReady = !accessCodeInput || String(accessCodeInput.value || "").trim().length > 0;
      if (isSubscribed) {
        // Save button
        var saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "alerts-btn alerts-btn-primary";
        saveBtn.textContent = "Save";
        saveBtn.disabled = !canAct || !codeReady;
        saveBtn.addEventListener("click", function () {
          doSave(statusP, saveBtn);
        });
        actions.appendChild(saveBtn);

        // Test alert button
        var testBtn = document.createElement("button");
        testBtn.type = "button";
        testBtn.className = "alerts-btn";
        testBtn.textContent = "Send test alert";
        testBtn.disabled = !canAct || !currentSubscription;
        testBtn.addEventListener("click", function () {
          doTestAlert(statusP, testBtn);
        });
        actions.appendChild(testBtn);

        // Turn off button
        var offBtn = document.createElement("button");
        offBtn.type = "button";
        offBtn.className = "alerts-btn alerts-btn-danger";
        offBtn.textContent = "Turn off alerts";
        offBtn.addEventListener("click", function () {
          doTurnOff(statusP, offBtn);
        });
        actions.appendChild(offBtn);
      } else {
        // Turn on button
        var onBtn = document.createElement("button");
        onBtn.type = "button";
        onBtn.className = "alerts-btn alerts-btn-primary";
        onBtn.textContent = "Turn on alerts";
        onBtn.disabled = !canAct || !codeReady;
        onBtn.addEventListener("click", function () {
          doTurnOn(statusP, onBtn);
        });
        actions.appendChild(onBtn);

        if (!canAct) {
          var hint = document.createElement("span");
          hint.className = "alerts-note";
          hint.textContent = "Pick at least one maker.";
          actions.appendChild(hint);
        }
      }
    }

    search.addEventListener("input", function () {
      populateList(search.value);
    });
    if (accessCodeInput) {
      accessCodeInput.addEventListener("input", function () {
        clearFormError();
        updateActions();
      });
    }

    // Initial population
    populateList("");
    updateActions();
  }

  function updateBell() {
    if (!toggleBtn) return;
    if (isSubscribed) {
      toggleBtn.classList.add("is-on");
      toggleBtn.setAttribute("title", "Alerts on");
      toggleBtn.setAttribute("aria-haspopup", "dialog");
    } else {
      toggleBtn.classList.remove("is-on");
      toggleBtn.removeAttribute("title");
      toggleBtn.setAttribute("aria-haspopup", "dialog");
    }
  }

  // ---------- ACTIONS ----------
  function doTurnOn(statusP, btn) {
    // If no push worker URL, save locally and return
    if (!PUSH_WORKER_URL) {
      var prefs = {
        makers: selectedMakers.slice(),
        retailers: retailersEnabled,
        synced: 0
      };
      savePrefs(prefs);
      syncFavorites(selectedMakers);
      statusP.textContent =
        "Push server deploying soon. Your picks are saved on this device and alerts will start once it's live.";
      return;
    }

    var code = accessCodeFromForm();
    if (!code) {
      showFormError(statusP, "Enter the access key.", true);
      return;
    }
    clearFormError();

    btn.disabled = true;
    var originalText = btn.textContent;
    btn.textContent = "Working...";

    // Permission is the first await. The service worker and VAPID key were
    // fetched when the page loaded, so this tap does not wait on the network
    // before the browser is allowed to show the prompt.
    prefetchPushSetup();
    Notification.requestPermission()
      .then(function (perm) {
        if (perm !== "granted") {
          if (perm === "denied") {
            showFormError(statusP, "Alerts are blocked for this site. Turn them on in your browser or phone settings, then come back.", false);
          } else {
            showFormError(statusP, "Alerts were not allowed.", false);
          }
          throw new Error("Permission not granted");
        }
        return swRegPromise.then(function () {
          return navigator.serviceWorker.ready;
        }).then(function (reg) {
          return vapidKeyPromise.then(function (key) {
            return { reg: reg, key: key };
          });
        });
      })
      .then(function (ready) {
        var reg = ready.reg;
        var appServerKey = b64urlToUint8Array(ready.key);
        return reg.pushManager.getSubscription().then(function (existing) {
          if (existing && sameApplicationServerKey(existing, appServerKey)) {
            return { sub: existing, fresh: false };
          }
          var drop = existing ? existing.unsubscribe() : Promise.resolve();
          return drop.then(function () {
            return reg.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: appServerKey
            });
          }).then(function (sub) {
            return { sub: sub, fresh: true };
          });
        }).then(function (got) {
          return subscribeRequest(got.sub, selectedMakers.slice(), retailersEnabled, code).then(function (result) {
            if (result.ok) return { sub: got.sub, access: result.access || null };
            // Turn on is only offered when this device is not subscribed, so a refused
            // code must drop the browser subscription or the bell looks on next visit.
            var remove = Promise.resolve();
            if (got.sub && got.sub.unsubscribe) {
              try {
                remove = Promise.resolve(got.sub.unsubscribe()).catch(function () {});
              } catch (e) {
                remove = Promise.resolve();
              }
            }
            return remove.then(function () {
              var err = new Error(result.error || ("Subscribe failed: " + result.status));
              err.accessError = result.error || "";
              err.access = result.access || null;
              err.dropped = true;
              throw err;
            });
          });
        });
      })
      .then(function (got) {
        var sub = got.sub;
        currentSubscription = sub;
        isSubscribed = true;
        saveAccessCode(code);
        var prefs = {
          makers: selectedMakers.slice(),
          retailers: retailersEnabled,
          synced: Date.now(),
          access: got.access || null
        };
        savePrefs(prefs);
        syncFavorites(selectedMakers);
        // Re-render as subscribed first, then set status. The saved code hides the field.
        formError = "";
        rejectedCode = "";
        changingKey = false;
        if (sheet) {
          var body = sheet.querySelector(".alerts-body");
          if (body) {
            decideAndRender(statusP, body);
          }
        }
        var makerText = selectedMakers.length === 1 ? "1 maker" : selectedMakers.length + " makers";
        statusP.textContent = "Alerts are on for " + makerText + ".";
        mpTrack("push-on", "Alerts turned on");
        updateBell();
      })
      .catch(function (err) {
        if (err.dropped) {
          currentSubscription = null;
          isSubscribed = false;
          updateBell();
        }
        if (err.accessError === "bad_access_code") {
          mpTrack("push-bad-code", "Wrong access code");
          promptForAccessCode(statusP, accessFailureMessage("bad_access_code"), code);
          return;
        }
        if (err.accessError === "too_many_makers") {
          showFormError(statusP, tooManyMakersMessage(err.access), false);
          return;
        }
        var friendly = accessFailureMessage(err.accessError);
        if (!friendly && err.name === "TypeError" && /fetch|network|load failed/i.test(err.message)) {
          friendly = accessFailureMessage("network");
        }
        if (friendly) {
          showFormError(statusP, friendly, err.accessError === "too_many_attempts");
          return;
        }
        if (err.message !== "Permission not granted") {
          showFormError(statusP, "Couldn't turn on alerts: " + err.message, false);
        }
      })
      .finally(function () {
        if (btn.isConnected) {
          btn.textContent = originalText;
          btn.disabled = false;
        }
      });
  }

  function doSave(statusP, btn) {
    if (!currentSubscription || !PUSH_WORKER_URL) {
      // Save locally only
      var prefs = {
        makers: selectedMakers.slice(),
        retailers: retailersEnabled,
        synced: Date.now()
      };
      savePrefs(prefs);
      syncFavorites(selectedMakers);
      statusP.textContent = "Saved.";
      return;
    }
    var code = accessCodeFromForm();
    if (!code) {
      showFormError(statusP, "Enter the access key.", true);
      return;
    }
    clearFormError();
    btn.disabled = true;
    var originalText = btn.textContent;
    btn.textContent = "Saving...";
    var fieldWasShowing = !!(accessCodeInput && accessCodeInput.isConnected);
    subscribeRequest(currentSubscription, selectedMakers.slice(), retailersEnabled, code)
      .then(function (result) {
        if (!result.ok) {
          if (result.error === "bad_access_code") {
            // Keep the browser subscription. The server still has the previous makers.
            mpTrack("push-bad-code", "Wrong access code");
            promptForAccessCode(statusP, accessFailureMessage("bad_access_code"), code);
            return;
          }
          if (result.error === "too_many_makers") {
            showFormError(statusP, tooManyMakersMessage(result.access), false);
            return;
          }
          var friendly = accessFailureMessage(result.error);
          if (friendly) {
            showFormError(statusP, friendly, false);
            return;
          }
          throw new Error("Save failed: " + result.status);
        }
        saveAccessCode(code);
        var prefs = {
          makers: selectedMakers.slice(),
          retailers: retailersEnabled,
          synced: Date.now(),
          access: result.access || null
        };
        savePrefs(prefs);
        syncFavorites(selectedMakers);
        formError = "";
        rejectedCode = "";
        changingKey = false;
        if (fieldWasShowing && sheet) {
          var body = sheet.querySelector(".alerts-body");
          if (body) decideAndRender(statusP, body);
        }
        statusP.textContent = "Saved.";
        mpTrack("push-save/" + selectedMakers.length, "Alert picks saved");
      })
      .catch(function (err) {
        showFormError(statusP, "Couldn't save: " + err.message, false);
      })
      .finally(function () {
        if (btn.isConnected) {
          btn.textContent = originalText;
          btn.disabled = false;
        }
      });
  }

  function doTestAlert(statusP, btn) {
    if (!currentSubscription || !PUSH_WORKER_URL) {
      statusP.textContent = "No active subscription.";
      return;
    }
    btn.disabled = true;
    var originalText = btn.textContent;
    btn.textContent = "Sending...";
    fetch(PUSH_WORKER_URL + "/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: currentSubscription.endpoint })
    })
      .then(function (res) {
        if (!res.ok) throw new Error("Test failed: " + res.status);
        statusP.textContent =
          "Test alert sent. It should arrive in a few seconds.";
      })
      .catch(function (err) {
        statusP.textContent = "Couldn't send test: " + err.message;
      })
      .finally(function () {
        btn.textContent = originalText;
        btn.disabled = false;
      });
  }

  function doTurnOff(statusP, btn) {
    btn.disabled = true;
    var originalText = btn.textContent;
    btn.textContent = "Turning off...";
    var endpoint = currentSubscription ? currentSubscription.endpoint : null;
    var sub = currentSubscription;
    // Tell the worker first, then drop the browser subscription. A failed
    // server call still turns alerts off on this device.
    var serverPromise = Promise.resolve();
    if (endpoint && PUSH_WORKER_URL) {
      serverPromise = fetch(PUSH_WORKER_URL + "/unsubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: endpoint })
      }).catch(function () {
        // ignore
      });
    }
    serverPromise
      .then(function () {
        return sub ? sub.unsubscribe() : Promise.resolve();
      })
      .then(function () {
        currentSubscription = null;
        isSubscribed = false;
        // Clear synced flag but keep picks
        var prefs = loadPrefs();
        if (prefs) {
          prefs.synced = 0;
          savePrefs(prefs);
        }
        // Re-render as not subscribed first, then set status
        if (sheet) {
          var body = sheet.querySelector(".alerts-body");
          if (body) {
            decideAndRender(statusP, body);
          }
        }
        statusP.textContent = "Alerts are off.";
        mpTrack("push-off", "Alerts turned off");
        updateBell();
      })
      .catch(function (err) {
        statusP.textContent = "Couldn't turn off: " + err.message;
      })
      .finally(function () {
        btn.textContent = originalText;
        btn.disabled = false;
      });
  }

  // ---------- SUBSCRIPTION DETECTION ----------
  function detectSubscription() {
    if (!pushSupported() || Notification.permission !== "granted") {
      return Promise.resolve();
    }
    return navigator.serviceWorker
      .getRegistration("/")
      .then(function (reg) {
        if (!reg) return;
        return reg.pushManager.getSubscription().then(function (sub) {
          if (!sub) return;
          currentSubscription = sub;
          isSubscribed = true;
          updateBell();
        });
      })
      .catch(function () {
        // ignore all errors
      });
  }

  // ---------- BACKGROUND RE-SYNC ----------
  function backgroundResync() {
    if (!PUSH_WORKER_URL) {
      return;
    }
    var code = loadAccessCode();
    if (!code) return;
    var prefs = loadPrefs();
    if (!prefs || !prefs.makers || !prefs.makers.length) return;
    // Check if synced older than 24h
    var now = Date.now();
    var synced = prefs.synced || 0;
    if (now - synced < 24 * 60 * 60 * 1000) return;
    // Get registration and subscription (detectSubscription already ran, but we need the sub)
    navigator.serviceWorker
      .getRegistration("/")
      .then(function (reg) {
        if (!reg) return;
        return reg.pushManager.getSubscription().then(function (sub) {
          if (!sub) return;
          return subscribeRequest(sub, prefs.makers, prefs.retailers !== false, code).then(function (result) {
            if (result.ok) {
              prefs.synced = Date.now();
              if (result.access) prefs.access = result.access;
              savePrefs(prefs);
              return;
            }
            // A rotated code must be cleared so the next visit asks again, without
            // dropping the browser subscription the server is still pushing to.
            if (result.error === "bad_access_code") {
              clearAccessCode();
              formError = accessFailureMessage("bad_access_code");
              if (sheet) {
                var statusP = sheet.querySelector(".alerts-status");
                var body = sheet.querySelector(".alerts-body");
                if (statusP && body) {
                  decideAndRender(statusP, body);
                  showFormError(statusP, formError, true);
                }
              }
            }
          });
        });
      })
      .catch(function () {
        // ignore all errors
      });
  }

  // ---------- INIT ----------
  function init() {
    if (!toggleBtn) return; // no bell on page, do nothing

    // Detect existing subscription (runs regardless of PUSH_WORKER_URL or prefs age)
    detectPromise = detectSubscription();
    prefetchPushSetup();

    var savedCode = loadAccessCode();
    if (savedCode) loadPrivateSources(savedCode);

    // Load makers first
    fetchMakers()
      .then(function (makers) {
        makersList = makers;
        applyInitialSelection(makers);
      })
      .catch(function () {
        // leave makersList empty and selectionReady unchanged; sheet will retry
      });

    // Toggle button
    toggleBtn.addEventListener("click", function () {
      if (sheet) {
        closeSheet();
      } else {
        openSheet();
      }
    });

    // Background resync (only if PUSH_WORKER_URL is set)
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", backgroundResync);
    } else {
      backgroundResync();
    }
  }

  // Start
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
