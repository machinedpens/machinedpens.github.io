var PUSH_WORKER_URL = ""; // base URL of the deployed push-worker, e.g. "https://stock-watch-push.<account>.workers.dev" (no trailing slash). Empty = server not deployed yet.

(function () {
  "use strict";

  // ---------- CONSTANTS ----------
  var FAV_KEY = "machinedpens-maker-map-favorites";
  var PREFS_KEY = "machinedpens-push-prefs";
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
    }

    function updateCount() {
      var n = selectedMakers.length;
      countP.textContent = n + (n === 1 ? " maker selected" : " makers selected");
    }

    function updateActions() {
      actions.innerHTML = "";
      var canAct = selectedMakers.length > 0;
      if (isSubscribed) {
        // Save button
        var saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "alerts-btn alerts-btn-primary";
        saveBtn.textContent = "Save";
        saveBtn.disabled = !canAct;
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
        onBtn.disabled = !canAct;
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
    btn.disabled = true;
    var originalText = btn.textContent;
    btn.textContent = "Working...";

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
      btn.textContent = originalText;
      btn.disabled = false;
      return;
    }

    // Permission is the first await. The service worker and VAPID key were
    // fetched when the page loaded, so this tap does not wait on the network
    // before the browser is allowed to show the prompt.
    prefetchPushSetup();
    Notification.requestPermission()
      .then(function (perm) {
        if (perm !== "granted") {
          if (perm === "denied") {
            statusP.textContent =
              "Alerts are blocked for this site. Turn them on in your browser or phone settings, then come back.";
          } else {
            statusP.textContent = "Alerts were not allowed.";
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
          if (existing && sameApplicationServerKey(existing, appServerKey)) return existing;
          var drop = existing ? existing.unsubscribe() : Promise.resolve();
          return drop.then(function () {
            return reg.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: appServerKey
            });
          });
        }).then(function (sub) {
          currentSubscription = sub;
          var body = {
            subscription: sub.toJSON(),
            makers: selectedMakers.slice(),
            retailers: retailersEnabled
          };
          return fetch(PUSH_WORKER_URL + "/subscribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
          }).then(function (res) {
            if (!res.ok) throw new Error("Subscribe failed: " + res.status);
            return sub;
          });
        });
      })
      .then(function (sub) {
        currentSubscription = sub;
        isSubscribed = true;
        var prefs = {
          makers: selectedMakers.slice(),
          retailers: retailersEnabled,
          synced: Date.now()
        };
        savePrefs(prefs);
        syncFavorites(selectedMakers);
        // Re-render as subscribed first, then set status
        if (sheet) {
          var body = sheet.querySelector(".alerts-body");
          if (body) {
            decideAndRender(statusP, body);
          }
        }
        var makerText = selectedMakers.length === 1 ? "1 maker" : selectedMakers.length + " makers";
        statusP.textContent = "Alerts are on for " + makerText + ".";
        updateBell();
      })
      .catch(function (err) {
        if (err.message !== "Permission not granted") {
          statusP.textContent = "Couldn't turn on alerts: " + err.message;
        }
      })
      .finally(function () {
        btn.textContent = originalText;
        btn.disabled = false;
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
    btn.disabled = true;
    var originalText = btn.textContent;
    btn.textContent = "Saving...";
    var body = {
      subscription: currentSubscription.toJSON(),
      makers: selectedMakers.slice(),
      retailers: retailersEnabled
    };
    fetch(PUSH_WORKER_URL + "/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    })
      .then(function (res) {
        if (!res.ok) throw new Error("Save failed: " + res.status);
        var prefs = {
          makers: selectedMakers.slice(),
          retailers: retailersEnabled,
          synced: Date.now()
        };
        savePrefs(prefs);
        syncFavorites(selectedMakers);
        statusP.textContent = "Saved.";
      })
      .catch(function (err) {
        statusP.textContent = "Couldn't save: " + err.message;
      })
      .finally(function () {
        btn.textContent = originalText;
        btn.disabled = false;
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
          // Quietly resync
          var body = {
            subscription: sub.toJSON(),
            makers: prefs.makers,
            retailers: prefs.retailers !== false
          };
          return fetch(PUSH_WORKER_URL + "/subscribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
          }).then(function (res) {
            if (res.ok) {
              prefs.synced = Date.now();
              savePrefs(prefs);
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
