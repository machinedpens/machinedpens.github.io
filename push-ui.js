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
    if (prefs && typeof prefs === "object" && followedRetailersKnown) prefs.followedRetailers = selectedFollowedRetailers.slice();
    // Keyword alerts: a save that does not mention keywords keeps the stored ones.
    if (prefs && typeof prefs === "object" && prefs.keywords === undefined) {
      var prevPrefs = loadPrefs();
      if (prevPrefs && prevPrefs.keywords && typeof prevPrefs.keywords === "object") prefs.keywords = prevPrefs.keywords;
    }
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
  // ---------- RETAILERS YOU FOLLOW (public retailers only) ----------
  var MAX_FOLLOWED_RETAILERS = 3;
  var publicRetailers = []; // [{id,label}] from /data/restocks.json, retailer watches only
  var followedRetailersKnown = false;
  var selectedFollowedRetailers = (function () {
    try {
      var raw = localStorage.getItem(PREFS_KEY);
      var p = raw ? JSON.parse(raw) : null;
      if (p && Array.isArray(p.followedRetailers)) {
        followedRetailersKnown = true;
        return p.followedRetailers.filter(function (x) { return typeof x === "string"; });
      }
    } catch (e) {}
    return [];
  })();
  var pendingRetailer = null;
  function loadPublicRetailers() {
    return fetch("/data/restocks.json").then(function (res) { return res.ok ? res.json() : null; }).then(function (d) {
      publicRetailers = ((d && d.watch) || []).filter(function (w) { return w && w.retailer === true && !w.private; })
        .map(function (w) { return { id: w.id, label: w.label || w.id }; })
        .sort(function (a, b) { return a.label.localeCompare(b.label); });
      var ids = publicRetailers.map(function (r) { return r.id; });
      selectedFollowedRetailers = selectedFollowedRetailers.filter(function (id) { return ids.indexOf(id) !== -1; });
      if (sheet && !sheet.querySelector(".alerts-retailers") && publicRetailers.length) { closeSheet(); openSheet(); }
    }).catch(function () {});
  }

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

  // Keyword words are sent with every save once the matching helper is loaded.
  var KW_SEND_TO_SERVER = true;
  // Words for the makers in this save, read from this device's stored prefs.
  // null = matching helper missing: send no keywords field, so the server keeps its stored words.
  function keywordsForSave(makers) {
    if (!KW_ENABLED) return null;
    loadKeywords();
    var out = {};
    var list = Array.isArray(makers) ? makers : [];
    for (var i = 0; i < list.length; i++) {
      var slug = list[i];
      if (makerRules[slug] && !KM.ruleIsAll(makerRules[slug])) {
        var r = ruleOf(slug);
        out[slug] = { only: r.only, skip: r.skip };
      }
    }
    return out;
  }
  function subscribeRequest(sub, makers, retailers, accessCode) {
    var payload = sub && sub.toJSON ? sub.toJSON() : sub;
    var body = {
        subscription: payload,
        makers: makers,
        retailers: retailers,
        retailerSources: selectedRetailerSources.filter(function (s) { return privateSlugs().indexOf(s) !== -1 || !privateLoaded; }),
        accessCode: accessCode
    };
    // Only send the followed-retailer list once this browser knows it, so older saved choices are kept.
    if (followedRetailersKnown) body.followedRetailers = selectedFollowedRetailers.slice(0, MAX_FOLLOWED_RETAILERS);
    if (KW_SEND_TO_SERVER) {
      var kw = keywordsForSave((makers || []).concat(body.retailerSources || []));
      if (kw) body.keywords = kw;
    }
    return fetch(PUSH_WORKER_URL + "/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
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

  // ---------- KEYWORD ALERTS (preview v2) ----------
  // Per chosen maker: "Only alert me for" words and "Skip" words, edited on the maker's own
  // screen inside the same sheet. No words = "All pens". Skip wins.
  // Kept on this device under prefs.keywords = { slug: { only: [...], skip: [...] } }.
  // The preview does not send them to the server yet; see specs/keyword-alerts.md.
  var KM = window.MPKeywordMatch || null;
  var KW_ENABLED = !!KM;
  var makerRules = {};      // slug -> { only: [], skip: [] }
  var kwLoaded = false;
  var makerScreen = null;   // { slug, draft, saved, adding, typed, note, pushed, listScroll }
  var listScrollTop = 0;
  var listSearchText = "";

  function loadKeywords() {
    if (kwLoaded || !KW_ENABLED) return;
    kwLoaded = true;
    var prefs = loadPrefs();
    var k = prefs && prefs.keywords;
    if (k && typeof k === "object" && !Array.isArray(k)) {
      for (var slug in k) {
        if (!Object.prototype.hasOwnProperty.call(k, slug)) continue;
        var rule = KM.readRule(k[slug]);
        if (!KM.ruleIsAll(rule)) makerRules[slug] = rule;
      }
    }
  }

  function ruleOf(slug) {
    return KM.readRule(makerRules[slug]);
  }

  function currentKeywordsMap() {
    var out = {};
    for (var i = 0; i < selectedMakers.length; i++) {
      var slug = selectedMakers[i];
      if (makerRules[slug] && !KM.ruleIsAll(makerRules[slug])) {
        var r = ruleOf(slug);
        out[slug] = { only: r.only, skip: r.skip };
      }
    }
    return out;
  }

  function allKeywordsMap() {
    var out = {};
    for (var slug in makerRules) {
      if (!Object.prototype.hasOwnProperty.call(makerRules, slug)) continue;
      if (makerRules[slug] && !KM.ruleIsAll(makerRules[slug])) {
        var r = ruleOf(slug);
        out[slug] = { only: r.only, skip: r.skip };
      }
    }
    return out;
  }

  function saveKeywordsLocal() {
    var prefs = loadPrefs() || {};
    prefs.keywords = allKeywordsMap();
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) {}
  }

  // Words are saved on the server as soon as the maker screen is left, so alerts follow
  // them right away. Only for people already getting alerts; otherwise Save or Turn on sends them.
  var kwSyncFailed = false;
  var kwSyncSeq = 0;
  function syncKeywordsToServer() {
    if (!KW_SEND_TO_SERVER || !KW_ENABLED) return;
    if (!isSubscribed || !currentSubscription) return;
    var code = loadAccessCode();
    if (!code) return;
    var prefs = loadPrefs() || {};
    var makers = Array.isArray(prefs.makers) ? prefs.makers.slice() : selectedMakers.slice();
    var seq = ++kwSyncSeq;
    subscribeRequest(currentSubscription, makers, prefs.retailers !== false, code).then(function (result) {
      if (seq !== kwSyncSeq) return;
      kwSyncFailed = !result.ok;
      if (result.ok) {
        var p2 = loadPrefs() || {};
        p2.synced = Date.now();
        if (result.access) p2.access = result.access;
        savePrefs(p2);
      }
      showKeywordSyncState();
    }).catch(function () {
      if (seq !== kwSyncSeq) return;
      kwSyncFailed = true;
      showKeywordSyncState();
    });
  }
  function showKeywordSyncState() {
    if (!sheet) return;
    var el = sheet.querySelector('.alerts-kw-sync');
    if (!kwSyncFailed) { if (el && el.parentNode) el.parentNode.removeChild(el); return; }
    if (!el) {
      el = document.createElement('p');
      el.className = 'alerts-kw-sync';
      el.setAttribute('role', 'alert');
      var body = sheet.querySelector('.alerts-body') || sheet;
      body.insertBefore(el, body.firstChild);
    }
    el.textContent = "Your words are saved on this phone, but couldn't be saved for alerts. Tap Save to try again.";
  }

  function makerNameOf(slug) {
    for (var i = 0; i < makersList.length; i++) {
      if (makersList[i].slug === slug) return makersList[i].name || slug;
    }
    return slug;
  }

  function loadKeywordData() {
    if (kwDataPromise) return kwDataPromise;
    var getJson = function (url) {
      return fetch(url).then(function (res) { return res.ok ? res.json() : null; }).catch(function () { return null; });
    };
    kwDataPromise = Promise.all([
      getJson("/data/maker-history-archive.json"),
      getJson("/data/restocks.json")
    ]).then(function (got) {
      var archive = got[0], restocks = got[1];
      var byId = {};
      var events = [];
      var addEvent = function (e) {
        if (!e || !e.id || byId[e.id]) return;
        byId[e.id] = 1;
        events.push(e);
      };
      if (archive && Array.isArray(archive.events)) archive.events.forEach(addEvent);
      if (restocks && Array.isArray(restocks.restocks)) restocks.restocks.forEach(addEvent);
      var names = {}, stock = {};
      var addName = function (map, slug, n) {
        if (!slug || !n) return;
        (map[slug] = map[slug] || []).push(String(n));
      };
      events.forEach(function (e) { addName(names, e.maker_slug, KM.eventName(e)); });
      var sn = restocks && restocks.stock_now;
      if (sn && typeof sn === "object") {
        for (var wid in sn) {
          if (!Object.prototype.hasOwnProperty.call(sn, wid)) continue;
          var w = sn[wid];
          if (!w || !Array.isArray(w.items)) continue;
          w.items.forEach(function (it) {
            addName(names, w.maker_slug, it && it.name);
            addName(stock, w.maker_slug, it && it.name);
          });
        }
      }
      kwData = { events: events, names: names, stock: stock, ok: !!(archive || restocks) };
      return kwData;
    });
    return kwDataPromise;
  }
  var kwData = null;
  var kwDataPromise = null;

  function shortDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return months[d.getMonth()] + " " + d.getDate();
  }

  // Shorten a pen name for the compact list: drop the maker's own name at the start.
  function shortPenName(name, makerName) {
    var n = String(name || "");
    var m = String(makerName || "");
    if (m && n.toLowerCase().indexOf(m.toLowerCase()) === 0) {
      n = n.slice(m.length).replace(/^\s*[-\u2013\u2014:]\s*/, "");
    }
    return n || String(name || "");
  }

  var BELL_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true"><path d="M6 17h12l-1.6-2.4V10.5a4.4 4.4 0 0 0-8.8 0v4.1L6 17z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 19.5a2.2 2.2 0 0 0 4 0" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

  function makeButton(cls, text, label) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    if (text) b.textContent = text;
    if (label) b.setAttribute("aria-label", label);
    return b;
  }

  // ----- maker list: one summary line per ticked maker -----
  function buildSummaryButton(slug) {
    loadKeywords();
    var name = makerNameOf(slug);
    var text = KM.ruleSummary(ruleOf(slug), 2);
    var b = makeButton("alerts-kw-link", "", "Choose pens for " + name + ": " + text);
    b.setAttribute("data-slug", slug);
    var t = document.createElement("span");
    t.className = "alerts-kw-link-text";
    t.textContent = text;
    var c = document.createElement("span");
    c.className = "alerts-kw-chev";
    c.setAttribute("aria-hidden", "true");
    c.textContent = "\u203A";
    b.appendChild(t);
    b.appendChild(c);
    b.addEventListener("click", function () { openMakerScreen(slug); });
    return b;
  }

  // ----- maker screen -----
  function sheetParts() {
    return {
      head: sheet.querySelector(".alerts-head"),
      title: sheet.querySelector("#alerts-title"),
      status: sheet.querySelector(".alerts-status"),
      body: sheet.querySelector(".alerts-body")
    };
  }

  function openMakerScreen(slug) {
    if (!sheet || makerScreen) return;
    loadKeywords();
    var list = sheet.querySelector(".alerts-list");
    listScrollTop = list ? list.scrollTop : 0;
    var search = sheet.querySelector(".alerts-search");
    listSearchText = search ? search.value : "";
    var saved = ruleOf(slug);
    makerScreen = {
      slug: slug,
      draft: KM.readRule(saved),
      saved: saved,
      adding: "",
      typed: "",
      note: "",
      pushed: false,
      sheetScroll: sheet.scrollTop
    };
    try {
      history.pushState({ mpMakerScreen: slug }, "");
      makerScreen.pushed = true;
    } catch (e) {}
    renderMakerScreen(true);
  }

  // Commit the draft (including a word typed but not added yet). Returns to the list.
  function finishMakerScreen(fromPop) {
    if (!makerScreen || !sheet) return;
    var ms = makerScreen;
    commitTyped(ms);
    var slug = ms.slug;
    if (KM.ruleIsAll(ms.draft)) delete makerRules[slug];
    else makerRules[slug] = KM.readRule(ms.draft);
    saveKeywordsLocal();
    syncKeywordsToServer();
    makerScreen = null;
    if (ms.pushed && !fromPop) {
      ms.skipNextPop = true;
      pendingSkipPop = true;
      try { history.back(); } catch (e) { pendingSkipPop = false; }
    }
    restoreList(slug);
  }
  var pendingSkipPop = false;

  window.addEventListener("popstate", function () {
    if (pendingSkipPop) { pendingSkipPop = false; return; }
    if (makerScreen && sheet) {
      makerScreen.pushed = false;
      finishMakerScreen(true);
    }
  });

  function restoreList(slug) {
    var p = sheetParts();
    p.title.textContent = "Stock Watch alerts";
    var back = p.head.querySelector(".alerts-back");
    if (back) back.remove();
    var done = p.head.querySelector(".alerts-done");
    if (done) done.remove();
    p.head.querySelector(".alerts-close").hidden = false;
    p.status.hidden = false;
    decideAndRender(p.status, p.body);
    var search = sheet.querySelector(".alerts-search");
    if (search && listSearchText) {
      search.value = listSearchText;
      search.dispatchEvent(new Event("input", { bubbles: true }));
    }
    var list = sheet.querySelector(".alerts-list");
    if (list) list.scrollTop = listScrollTop;
    sheet.scrollTop = 0;
    var link = sheet.querySelector('.alerts-kw-link[data-slug="' + slug + '"]');
    if (link) {
      try { link.focus({ preventScroll: true }); } catch (e) { link.focus(); }
      if (list) {
        var lr = list.getBoundingClientRect(), br = link.getBoundingClientRect();
        if (br.bottom > lr.bottom) list.scrollTop += br.bottom - lr.bottom + 4;
        if (br.top < lr.top) list.scrollTop -= lr.top - br.top + 4;
      }
    }
    updateFocusable();
  }

  function commitTyped(ms) {
    if (!ms.adding) return;
    var typed = KM.cleanKeyword(ms.typed);
    if (typed) addWordToDraft(ms, ms.adding, typed);
    ms.adding = "";
    ms.typed = "";
  }

  function addWordToDraft(ms, row, word) {
    var res = KM.addRuleWord(ms.draft, row, word);
    var name = makerNameOf(ms.slug);
    if (res.error) {
      ms.note =
        res.error === "short" ? "Use at least " + KM.MIN_LEN + " letters." :
        res.error === "long" ? "Use " + KM.MAX_LEN + " characters or fewer." :
        res.error === "duplicate" ? "\u201C" + KM.cleanKeyword(word) + "\u201D is already in this row." :
        "Up to " + KM.MAX_KEYWORDS + " words per row.";
      return false;
    }
    ms.draft = res.rule;
    ms.note = res.moved
      ? (row === "skip"
        ? "\u201C" + res.moved + "\u201D moved from Only alert me for to Skip."
        : "\u201C" + res.moved + "\u201D moved from Skip to Only alert me for.")
      : "";
    return true;
  }

  function renderMakerScreen(focusBack) {
    if (!makerScreen || !sheet) return;
    var ms = makerScreen;
    var slug = ms.slug;
    var name = makerNameOf(slug);
    var p = sheetParts();

    p.title.textContent = name;
    p.status.hidden = true;
    p.head.querySelector(".alerts-close").hidden = true;
    if (!p.head.querySelector(".alerts-back")) {
      var back = makeButton("alerts-back", "", "Back to makers");
      back.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" aria-hidden="true"><path d="M15 5l-7 7 7 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      back.addEventListener("click", function () { finishMakerScreen(false); });
      p.head.insertBefore(back, p.title);
      var done = makeButton("alerts-done", "Done", "Done, keep these words");
      done.addEventListener("click", function () { finishMakerScreen(false); });
      p.head.insertBefore(done, p.head.querySelector(".alerts-close"));
    }

    var body = p.body;
    body.innerHTML = "";
    var view = document.createElement("div");
    view.className = "alerts-mk";

    view.appendChild(buildRuleRow(ms, "only", "Only alert me for", "Any pen"));
    view.appendChild(buildRuleRow(ms, "skip", "Skip", "Nothing skipped"));

    var note = document.createElement("p");
    note.className = "alerts-mk-note";
    note.setAttribute("role", "status");
    note.textContent = ms.note || "";
    note.hidden = !ms.note;
    view.appendChild(note);

    var recent = document.createElement("div");
    recent.className = "alerts-mk-recent";
    view.appendChild(recent);
    body.appendChild(view);

    renderRecent(recent, ms);
    if (!kwData) {
      loadKeywordData().then(function () {
        if (makerScreen === ms && recent.isConnected) renderRecent(recent, ms);
      });
    }

    updateFocusable();
    if (focusBack) {
      var bb = p.head.querySelector(".alerts-back");
      if (bb) { try { bb.focus({ preventScroll: true }); } catch (e) { bb.focus(); } }
      sheet.scrollTop = 0;
    }
  }

  function buildRuleRow(ms, row, label, placeholder) {
    var name = makerNameOf(ms.slug);
    var words = ms.draft[row];
    var sec = document.createElement("section");
    sec.className = "alerts-mk-row alerts-mk-" + row;
    var h = document.createElement("h3");
    h.className = "alerts-mk-label";
    h.id = "alerts-mk-label-" + row;
    h.textContent = label;
    sec.appendChild(h);
    sec.setAttribute("aria-labelledby", h.id);

    var chips = document.createElement("div");
    chips.className = "alerts-mk-chips";
    if (!words.length && ms.adding !== row) {
      var ph = document.createElement("span");
      ph.className = "alerts-mk-placeholder";
      ph.textContent = placeholder;
      chips.appendChild(ph);
    }
    words.forEach(function (word) {
      var chip = document.createElement("span");
      chip.className = "alerts-mk-chip";
      var t = document.createElement("span");
      t.className = "alerts-mk-chip-text";
      t.textContent = (row === "skip" ? "\u2212 " : "") + word;
      chip.appendChild(t);
      var x = makeButton("alerts-mk-x", "\u00D7", (row === "skip" ? "Stop skipping " : "Remove ") + word);
      x.addEventListener("click", function () {
        ms.draft = KM.removeRuleWord(ms.draft, row, word);
        ms.note = "";
        renderMakerScreen(false);
        var again = sheet.querySelector(".alerts-mk-" + row + " .alerts-mk-add") || sheet.querySelector(".alerts-mk-" + row + " .alerts-mk-x");
        if (again) { try { again.focus({ preventScroll: true }); } catch (e) { again.focus(); } }
        announce("Removed " + word + ".");
      });
      chip.appendChild(x);
      chips.appendChild(chip);
    });

    if (ms.adding !== row && words.length < KM.MAX_KEYWORDS) {
      var add = makeButton("alerts-mk-add", "+ Add word", "Add a word to " + label + " for " + name);
      add.addEventListener("mousedown", function (e) { e.preventDefault(); });
      add.addEventListener("click", function () {
        commitTyped(ms);
        ms.adding = row;
        ms.typed = "";
        ms.note = "";
        renderMakerScreen(false);
        var inp = sheet.querySelector(".alerts-mk-input");
        if (inp) { inp.focus(); keepInputVisible(inp); }
      });
      chips.appendChild(add);
    }
    sec.appendChild(chips);

    if (ms.adding === row) {
      var form = document.createElement("div");
      form.className = "alerts-mk-form";
      var input = document.createElement("input");
      input.type = "text";
      input.className = "alerts-mk-input";
      input.placeholder = row === "skip" ? "Word in pens to skip" : "Word in pen names";
      input.setAttribute("aria-label", "Word to add to " + label + " for " + name);
      input.setAttribute("autocomplete", "off");
      input.setAttribute("autocapitalize", "none");
      input.setAttribute("enterkeyhint", "done");
      input.spellcheck = false;
      input.maxLength = KM.MAX_LEN + 5;
      input.value = ms.typed || "";
      var addBtn = makeButton("alerts-mk-go", "Add", "Add this word");
      var cancel = makeButton("alerts-mk-cancel", "Cancel", "Close without adding");
      form.appendChild(input);
      form.appendChild(addBtn);
      form.appendChild(cancel);
      sec.appendChild(form);

      var submit = function () {
        var typed = input.value;
        if (!KM.cleanKeyword(typed)) { input.focus(); return; }
        var ok = addWordToDraft(ms, row, typed);
        if (ok) { ms.typed = ""; announce("Added " + KM.cleanKeyword(typed) + "."); }
        else ms.typed = typed;
        renderMakerScreen(false);
        var inp = sheet.querySelector(".alerts-mk-input");
        if (inp) { try { inp.focus({ preventScroll: true }); } catch (e) { inp.focus(); } keepInputVisible(inp); }
      };
      addBtn.addEventListener("click", submit);
      input.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); submit(); }
      });
      input.addEventListener("input", function () {
        ms.typed = input.value;
        var rb = sheet.querySelector('.alerts-mk-recent');
        if (rb) renderRecent(rb, ms);
        if (ms.note) {
          ms.note = "";
          var n = sheet.querySelector(".alerts-mk-note");
          if (n) { n.hidden = true; n.textContent = ""; }
        }
      });
      input.addEventListener("focus", function () { keepInputVisible(input); });
      cancel.addEventListener("click", function () {
        ms.adding = "";
        ms.typed = "";
        ms.note = "";
        renderMakerScreen(false);
        var a = sheet.querySelector(".alerts-mk-" + row + " .alerts-mk-add");
        if (a) { try { a.focus({ preventScroll: true }); } catch (e) { a.focus(); } }
      });

      var sug = document.createElement("div");
      sug.className = "alerts-mk-sugs";
      sec.appendChild(sug);
      fillSuggestions(sug, ms, row);
    }
    return sec;
  }

  function fillSuggestions(sug, ms, row) {
    sug.innerHTML = "";
    if (!kwData) return;
    var slug = ms.slug;
    var recent = KM.recentAlerts(kwData.events, slug, KM.RECENT_ALERTS).map(KM.eventName);
    var pool = (kwData.names[slug] || []).concat(kwData.stock[slug] || []);
    var exclude = ms.draft[row].concat([]);
    var list = KM.suggestKeywords(pool, makerNameOf(slug), slug, exclude, 6, recent);
    // Skip suggestions: words that actually appear in this maker's recent pens come first.
    list = list.filter(function (w) { return true; }).slice(0, 5);
    list.forEach(function (word) {
      var b = makeButton("alerts-mk-sug", "+ " + word, "Add " + word);
      b.addEventListener("mousedown", function (e) { e.preventDefault(); });
      b.addEventListener("click", function () {
        if (addWordToDraft(ms, row, word)) announce("Added " + word + ".");
        ms.typed = "";
        renderMakerScreen(false);
        var inp = sheet.querySelector(".alerts-mk-input");
        if (inp) { try { inp.focus({ preventScroll: true }); } catch (err) { inp.focus(); } }
        else {
          var a = sheet.querySelector(".alerts-mk-" + row + " .alerts-mk-add");
          if (a) a.focus();
        }
      });
      sug.appendChild(b);
    });
  }

  function renderRecent(box, ms) {
    var slug = ms.slug;
    var name = makerNameOf(slug);
    box.innerHTML = "";
    var h = document.createElement("h3");
    h.className = "alerts-mk-label";
    h.textContent = "Recent " + name + " pens";
    box.appendChild(h);
    if (!kwData) {
      var l = document.createElement("p");
      l.className = "alerts-mk-count";
      l.textContent = "Loading\u2026";
      box.appendChild(l);
      return;
    }
    var rp = KM.recentPens(kwData.events, slug, kwData.stock[slug] || [], KM.RECENT_ALERTS);
    var count = document.createElement("p");
    count.className = "alerts-mk-count";
    count.setAttribute("aria-live", "polite");
    if (rp.source === "none" || !kwData.ok) {
      count.textContent = "No recent " + name + " pens to show yet.";
      box.appendChild(count);
      return;
    }
    // Include a word typed but not added yet, so the list previews it.
    var preview = KM.readRule(ms.draft);
    var typed = KM.cleanKeyword(ms.typed);
    if (ms.adding && typed) {
      var tr = KM.addRuleWord(preview, ms.adding, typed);
      if (!tr.error) preview = tr.rule;
    }
    var st = KM.ruleStats(rp.pens, preview);
    var n = rp.pens.length;
    count.textContent = rp.source === "alerts"
      ? "You'd get " + st.matched + " of the last " + n
      : "No recent " + name + " alerts yet. Showing pens in stock now: you'd get " + st.matched + " of " + n + ".";
    box.appendChild(count);

    var ul = document.createElement("ul");
    ul.className = "alerts-mk-pens";
    rp.pens.forEach(function (pen) {
      var ev = KM.evaluatePen(pen.name, preview);
      var li = document.createElement("li");
      li.className = "alerts-mk-pen" + (ev.alert ? " is-alert" : " is-faded");
      var icon = document.createElement("span");
      icon.className = "alerts-mk-bell";
      if (ev.alert) icon.innerHTML = BELL_SVG;
      li.appendChild(icon);
      var txt = document.createElement("span");
      txt.className = "alerts-mk-pen-text";
      var nm = document.createElement("span");
      nm.className = "alerts-mk-pen-name";
      nm.textContent = shortPenName(pen.name, name);
      txt.appendChild(nm);
      var sr = document.createElement("span");
      sr.className = "alerts-kw-sr";
      sr.textContent = ev.alert ? " (would alert)" : " (would not alert)";
      txt.appendChild(sr);
      if (ev.reason === "skip") {
        var why = document.createElement("span");
        why.className = "alerts-mk-why";
        why.textContent = "Skipped: " + ev.word;
        txt.appendChild(why);
      }
      li.appendChild(txt);
      if (pen.at) {
        var dt = document.createElement("span");
        dt.className = "alerts-mk-date";
        dt.textContent = shortDate(pen.at);
        li.appendChild(dt);
      }
      ul.appendChild(li);
    });
    box.appendChild(ul);
  }

  var kwLiveRegion = null;
  function announce(text) {
    if (!sheet || !text) return;
    if (!kwLiveRegion || !kwLiveRegion.isConnected) {
      kwLiveRegion = document.createElement("span");
      kwLiveRegion.className = "alerts-kw-sr";
      kwLiveRegion.setAttribute("aria-live", "polite");
      sheet.appendChild(kwLiveRegion);
    }
    kwLiveRegion.textContent = "";
    setTimeout(function () { if (kwLiveRegion) kwLiveRegion.textContent = text; }, 30);
  }

  // Keep the open input visible above the on-screen keyboard by scrolling the sheet only.
  function keepInputVisible(el) {
    setTimeout(function () {
      if (!el || !el.isConnected || !sheet) return;
      var vv = window.visualViewport;
      var viewBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
      var r = el.getBoundingClientRect();
      var sr = sheet.getBoundingClientRect();
      var limit = Math.min(viewBottom, sr.bottom) - 12;
      if (r.bottom > limit) sheet.scrollTop += r.bottom - limit;
      else if (r.top < sr.top + 64) sheet.scrollTop -= (sr.top + 64 - r.top);
    }, 250);
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", function () {
      var a = document.activeElement;
      if (a && a.classList && a.classList.contains("alerts-mk-input")) keepInputVisible(a);
    });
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
  var linkedKey = null;      // unsaved key from a ?key= link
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

  function applyPendingRetailer() {
    if (!pendingRetailer) return;
    var rid = pendingRetailer;
    loadPublicRetailers().then(function () {
      if (publicRetailers.some(function (r) { return r.id === rid; }) && selectedFollowedRetailers.indexOf(rid) === -1 && selectedFollowedRetailers.length < MAX_FOLLOWED_RETAILERS) {
        selectedFollowedRetailers.push(rid);
        followedRetailersKnown = true;
      }
      pendingRetailer = null;
      if (sheet) { closeSheet(); openSheet(); }
    });
  }

  function closeSheet() {
    if (!sheet) return;
    if (makerScreen) {
      var msClose = makerScreen;
      commitTyped(msClose);
      if (KM.ruleIsAll(msClose.draft)) delete makerRules[msClose.slug];
      else makerRules[msClose.slug] = KM.readRule(msClose.draft);
      saveKeywordsLocal();
      syncKeywordsToServer();
      makerScreen = null;
      if (msClose.pushed) { pendingSkipPop = true; try { history.back(); } catch (e) { pendingSkipPop = false; } }
    }
    formError = ""; rejectedCode = ""; formErrorEl = null; changingKey = false;
    if (linkedKey !== null && loadAccessCode()) changingKey = true;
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
      if (e.key === "Escape") {
        if (makerScreen) finishMakerScreen(false);
        else closeSheet();
      }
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
    if (kwSyncFailed) setTimeout(showKeywordSyncState, 0);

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
        (isIOS() ? "Alerts can't turn on here. If you added this app before Jan 1, 2027, delete it from your Home Screen, open machinedpenshq.com in Safari, tap Share, then Add to Home Screen, and turn on alerts in the new app." : "Alerts are blocked for this site. Turn them on in your browser or phone settings, then come back.");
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
          linkedKey = null;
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

    // Retailers section
    if (publicRetailers.length) {
      var rtWrap = document.createElement("div");
      rtWrap.className = "alerts-retailers";
      var rtHead = document.createElement("p");
      rtHead.className = "alerts-note";
      rtHead.textContent = "Retailers: get alerts when pens from makers on the map are new or back in stock at a retailer (up to " + MAX_FOLLOWED_RETAILERS + ").";
      rtWrap.appendChild(rtHead);
      publicRetailers.forEach(function (rt) {
        var l = document.createElement("label");
        l.className = "alerts-opt";
        var cb = document.createElement("input");
        cb.type = "checkbox";
        cb.value = rt.id;
        cb.checked = selectedFollowedRetailers.indexOf(rt.id) !== -1;
        cb.addEventListener("change", function () {
          var i = selectedFollowedRetailers.indexOf(rt.id);
          if (cb.checked && i === -1) {
            if (selectedFollowedRetailers.length >= MAX_FOLLOWED_RETAILERS) { cb.checked = false; return; }
            selectedFollowedRetailers.push(rt.id);
          }
          if (!cb.checked && i !== -1) selectedFollowedRetailers.splice(i, 1);
          followedRetailersKnown = true;
          updateActions();
        });
        l.appendChild(cb);
        l.appendChild(document.createTextNode(" " + rt.label));
        rtWrap.appendChild(l);
      });
      body.appendChild(rtWrap);
    }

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
    if (!loadAccessCode() || changingKey || linkedKey !== null) {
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
      else if (linkedKey !== null) accessCodeInput.value = linkedKey;
      var codeNote = document.createElement("span");
      codeNote.id = "alerts-code-note";
      codeNote.className = "alerts-note";
      codeNote.textContent = "Alerts are for subscribers — enter the access key.";
      var keyHelp = document.createElement("span");
      keyHelp.id = "alerts-key-help";
      keyHelp.className = "alerts-note";
      keyHelp.style.display = "block";
      keyHelp.style.margin = "2px 0";
      var keyLink = document.createElement("a");
      keyLink.href = "https://machinedpens.substack.com/subscribe";
      keyLink.target = "_blank";
      keyLink.rel = "noopener";
      keyLink.style.color = "inherit";
      keyLink.style.textDecoration = "underline";
      keyLink.textContent = "subscribe on Substack";
      keyLink.addEventListener("click", function () {
        mpTrack("push-key-help", "Access key help clicked");
      });
      keyHelp.appendChild(document.createTextNode("Get your free key \u2192 "));
      keyHelp.appendChild(keyLink);
      accessCodeInput.setAttribute("aria-describedby", "alerts-key-help alerts-code-note alerts-form-error");
      if (formError) accessCodeInput.setAttribute("aria-invalid", "true");
      codeLabel.appendChild(codeName);
      codeLabel.appendChild(accessCodeInput);
      body.appendChild(codeLabel);
      body.appendChild(keyHelp);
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
      loadKeywords();
      filtered.forEach(function (maker) {
        var item = document.createElement("li");
        item.className = "alerts-item";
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
          if (KW_ENABLED) syncKeywordBlock(item, maker.slug, checkbox.checked);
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
        item.appendChild(row);
        if (KW_ENABLED && checkbox.checked) item.appendChild(buildSummaryButton(maker.slug));
        list.appendChild(item);
      });
      updateCount();
      updateLimitState();
    }

    function syncKeywordBlock(item, slug, checked) {
      var link = item.querySelector(".alerts-kw-link");
      if (checked && !link) item.appendChild(buildSummaryButton(slug));
      if (!checked && link) link.remove();
      updateFocusable();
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
      var canAct = selectedMakers.length > 0 || selectedRetailerSources.length > 0 || selectedFollowedRetailers.length > 0;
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
        if (linkedKey !== null) linkedKey = accessCodeInput.value;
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
            showFormError(statusP, (isIOS() ? "Alerts can't turn on here. If you added this app before Jan 1, 2027, delete it from your Home Screen, open machinedpenshq.com in Safari, tap Share, then Add to Home Screen, and turn on alerts in the new app." : "Alerts are blocked for this site. Turn them on in your browser or phone settings, then come back."), false);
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
        linkedKey = null;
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
        linkedKey = null;
        if (fieldWasShowing && sheet) {
          var body = sheet.querySelector(".alerts-body");
          if (body) decideAndRender(statusP, body);
        }
        kwSyncFailed = false;
        showKeywordSyncState();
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

    if (window.MPKeyLink) {
      linkedKey = window.MPKeyLink;
      if (loadAccessCode()) changingKey = true;
    }
    delete window.MPKeyLink;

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

    loadPublicRetailers();

    // Retailer page button: open the alerts dialog with this retailer selected.
    var rtBtn = document.querySelector("[data-retailer-alert]");
    if (rtBtn) {
      rtBtn.addEventListener("click", function () {
        var rid = rtBtn.getAttribute("data-retailer-alert");
        pendingRetailer = rid;
        if (!sheet) openSheet();
        applyPendingRetailer();
      });
    }

    // Toggle button
    toggleBtn.addEventListener("click", function () {
      if (sheet) {
        closeSheet();
      } else {
        openSheet();
      }
    });

    if (linkedKey !== null) {
      openSheet();
      mpTrack("opened-key-link", "Opened key link");
    }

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
