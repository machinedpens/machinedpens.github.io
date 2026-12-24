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

  // KW_SEND_TO_SERVER stays false in the preview: the server does not store keywords yet.
  var KW_SEND_TO_SERVER = false;
  function subscribeRequest(sub, makers, retailers, accessCode) {
    var payload = sub && sub.toJSON ? sub.toJSON() : sub;
    var body = {
        subscription: payload,
        makers: makers,
        retailers: retailers,
        retailerSources: selectedRetailerSources.filter(function (s) { return privateSlugs().indexOf(s) !== -1 || !privateLoaded; }),
        accessCode: accessCode
    };
    if (KW_SEND_TO_SERVER && KW_ENABLED) body.keywords = currentKeywordsMap();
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

  // ---------- KEYWORD ALERTS (preview) ----------
  // Per chosen maker: optional keywords. No keywords = "All pens" (today's behaviour).
  // Saved on this device under prefs.keywords = { slug: [words] }. The preview does
  // not send them to the server yet; see specs/keyword-alerts.md.
  var KM = window.MPKeywordMatch || null;
  var KW_ENABLED = !!KM;
  var makerKeywords = {};   // slug -> [words]
  var kwLoaded = false;
  var kwOpenSlug = null;    // maker whose keyword editor is open
  var kwDrafts = {};        // slug -> text typed but not added yet
  var kwNotes = {};         // slug -> short message under the editor
  var kwData = null;        // { events: [], names: { slug: [names] } }
  var kwDataPromise = null;

  function loadKeywords() {
    if (kwLoaded || !KW_ENABLED) return;
    kwLoaded = true;
    var prefs = loadPrefs();
    var k = prefs && prefs.keywords;
    if (k && typeof k === "object" && !Array.isArray(k)) {
      for (var slug in k) {
        if (!Object.prototype.hasOwnProperty.call(k, slug)) continue;
        var list = KM.cleanList(k[slug]);
        if (list.length) makerKeywords[slug] = list;
      }
    }
  }

  function currentKeywordsMap() {
    var out = {};
    for (var i = 0; i < selectedMakers.length; i++) {
      var slug = selectedMakers[i];
      if (makerKeywords[slug] && makerKeywords[slug].length) out[slug] = makerKeywords[slug].slice();
    }
    return out;
  }

  function saveKeywordsLocal() {
    var prefs = loadPrefs() || {};
    prefs.keywords = currentKeywordsMap();
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) {}
  }

  function makerNameOf(slug) {
    for (var i = 0; i < makersList.length; i++) {
      if (makersList[i].slug === slug) return makersList[i].name || slug;
    }
    return slug;
  }

  function possessive(name) {
    return /s$/i.test(name) ? name + "'" : name + "'s";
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
      var names = {};
      var addName = function (slug, n) {
        if (!slug || !n) return;
        (names[slug] = names[slug] || []).push(String(n));
      };
      events.forEach(function (e) { addName(e.maker_slug, KM.eventName(e)); });
      var stock = restocks && restocks.stock_now;
      if (stock && typeof stock === "object") {
        for (var wid in stock) {
          if (!Object.prototype.hasOwnProperty.call(stock, wid)) continue;
          var w = stock[wid];
          if (!w || !Array.isArray(w.items)) continue;
          w.items.forEach(function (it) { addName(w.maker_slug, it && it.name); });
        }
      }
      kwData = { events: events, names: names, ok: !!(archive || restocks) };
      return kwData;
    });
    return kwDataPromise;
  }

  function keywordsOf(slug) {
    return makerKeywords[slug] || [];
  }

  function setKeywords(slug, list) {
    if (list && list.length) makerKeywords[slug] = list.slice();
    else delete makerKeywords[slug];
    saveKeywordsLocal();
  }

  function updateRowSummary(slug) {
    if (!sheet) return;
    var el = sheet.querySelector('.alerts-kw-sum[data-slug="' + slug + '"]');
    if (!el) return;
    var kws = keywordsOf(slug);
    el.textContent = kws.length ? KM.summary(kws, 2) : "";
    el.hidden = !kws.length;
  }

  function matchLineText(slug, kws, draft) {
    var name = makerNameOf(slug);
    if (!kwData || !kwData.ok) return "";
    var words = kws.slice();
    var typing = KM.cleanKeyword(draft || "");
    if (typing && KM.normalize(typing).length >= KM.MIN_LEN) {
      var r = KM.addKeyword(words, typing);
      if (!r.error) words = r.keywords;
    }
    if (!words.length) return "";
    var st = KM.matchStats(kwData.events, slug, words);
    if (!st.total) return "No recent " + name + " alerts to compare yet.";
    var of = "of " + possessive(name) + " last " + st.total + (st.total === 1 ? " alert" : " alerts");
    if (st.matched === 0) return "None " + of + " would match. Check the spelling, or try another word.";
    return st.matched + " " + of + " would match.";
  }

  function buildKeywordBlock(slug) {
    var wrap = document.createElement("div");
    wrap.className = "alerts-kw";
    wrap.setAttribute("data-slug", slug);
    renderKeywordBlock(wrap, slug);
    return wrap;
  }

  function renderKeywordBlock(wrap, slug, focusSel) {
    var name = makerNameOf(slug);
    var kws = keywordsOf(slug);
    var open = kwOpenSlug === slug;
    wrap.innerHTML = "";

    // Compact row: "All pens" or chips, plus "Add keywords" / "Edit".
    var bar = document.createElement("div");
    bar.className = "alerts-kw-bar";
    if (!kws.length) {
      var all = document.createElement("span");
      all.className = "alerts-kw-all";
      all.textContent = "All pens";
      bar.appendChild(all);
    } else {
      var chips = document.createElement("div");
      chips.className = "alerts-kw-chips";
      chips.setAttribute("role", "list");
      chips.setAttribute("aria-label", "Keywords for " + name);
      kws.forEach(function (word, idx) {
        var chip = document.createElement("span");
        chip.className = "alerts-kw-chip";
        chip.setAttribute("role", "listitem");
        var t = document.createElement("span");
        t.className = "alerts-kw-chip-text";
        t.textContent = word;
        chip.appendChild(t);
        var x = document.createElement("button");
        x.type = "button";
        x.className = "alerts-kw-x";
        x.setAttribute("aria-label", "Remove keyword " + word);
        x.setAttribute("data-kw-index", String(idx));
        x.textContent = "\u00D7";
        x.addEventListener("click", function () {
          var next = keywordsOf(slug).slice();
          next.splice(idx, 1);
          setKeywords(slug, next);
          kwNotes[slug] = next.length ? "" : "No keywords left, so you'll get alerts for all " + name + " pens again.";
          renderKeywordBlock(wrap, slug, next.length ? ".alerts-kw-toggle" : ".alerts-kw-toggle");
          updateRowSummary(slug);
          announce(kwNotes[slug] || ("Removed " + word + "."));
        });
        chip.appendChild(x);
        chips.appendChild(chip);
      });
      bar.appendChild(chips);
    }
    var toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "alerts-kw-toggle";
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    toggle.textContent = open ? "Done" : (kws.length ? "Edit" : "Add keywords");
    toggle.setAttribute("aria-label", (open ? "Done editing keywords for " : (kws.length ? "Edit keywords for " : "Add keywords for ")) + name);
    toggle.addEventListener("click", function () {
      if (open) {
        kwOpenSlug = null;
        kwNotes[slug] = "";
        renderKeywordBlock(wrap, slug, ".alerts-kw-toggle");
      } else {
        var prev = kwOpenSlug;
        kwOpenSlug = slug;
        if (prev && prev !== slug && sheet) {
          var pw = sheet.querySelector('.alerts-kw[data-slug="' + prev + '"]');
          if (pw) renderKeywordBlock(pw, prev);
        }
        renderKeywordBlock(wrap, slug, ".alerts-kw-input");
        loadKeywordData().then(function () {
          if (wrap.isConnected && kwOpenSlug === slug) refreshKeywordLive(wrap, slug);
        });
      }
      updateFocusable();
    });
    bar.appendChild(toggle);
    wrap.appendChild(bar);

    if (open) {
      var ed = document.createElement("div");
      ed.className = "alerts-kw-editor";

      var form = document.createElement("div");
      form.className = "alerts-kw-form";
      var input = document.createElement("input");
      input.type = "text";
      input.className = "alerts-kw-input";
      input.placeholder = "Word in the pen name";
      input.setAttribute("aria-label", "Keyword for " + name);
      input.setAttribute("autocomplete", "off");
      input.setAttribute("autocapitalize", "none");
      input.setAttribute("enterkeyhint", "done");
      input.spellcheck = false;
      input.maxLength = KM.MAX_LEN + 5;
      input.value = kwDrafts[slug] || "";
      var addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "alerts-kw-add";
      addBtn.textContent = "Add";
      addBtn.setAttribute("aria-label", "Add keyword for " + name);
      form.appendChild(input);
      form.appendChild(addBtn);
      ed.appendChild(form);

      var tryAdd = function (raw, fromSuggestion) {
        var res = KM.addKeyword(keywordsOf(slug), raw);
        if (res.error === "empty") { input.focus(); return; }
        if (res.error) {
          kwNotes[slug] =
            res.error === "short" ? "Use at least " + KM.MIN_LEN + " letters." :
            res.error === "long" ? "Use " + KM.MAX_LEN + " characters or fewer." :
            res.error === "duplicate" ? "\u201C" + KM.cleanKeyword(raw) + "\u201D is already added." :
            "Up to " + KM.MAX_KEYWORDS + " keywords per maker.";
          var noteEl = wrap.querySelector(".alerts-kw-note");
          if (noteEl) { noteEl.textContent = kwNotes[slug]; noteEl.hidden = false; }
          announce(kwNotes[slug]);
          if (!fromSuggestion) input.focus();
          return;
        }
        setKeywords(slug, res.keywords);
        kwDrafts[slug] = "";
        kwNotes[slug] = "";
        renderKeywordBlock(wrap, slug, fromSuggestion ? ".alerts-kw-input" : ".alerts-kw-input");
        updateRowSummary(slug);
        announce("Added " + KM.cleanKeyword(raw) + ".");
      };
      addBtn.addEventListener("click", function () { tryAdd(input.value, false); });
      input.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); tryAdd(input.value, false); }
      });
      input.addEventListener("input", function () {
        kwDrafts[slug] = input.value;
        refreshKeywordLive(wrap, slug);
      });
      input.addEventListener("focus", function () { keepVisible(input); });

      var sug = document.createElement("div");
      sug.className = "alerts-kw-sugs";
      ed.appendChild(sug);

      var live = document.createElement("p");
      live.className = "alerts-kw-live";
      live.setAttribute("aria-live", "polite");
      ed.appendChild(live);

      var hint = document.createElement("p");
      hint.className = "alerts-kw-hint";
      hint.textContent = "Any word matches. Capitals, spaces and hyphens don't matter.";
      ed.appendChild(hint);

      wrap.appendChild(ed);
    }

    var note = document.createElement("p");
    note.className = "alerts-kw-note";
    note.setAttribute("role", "status");
    note.textContent = kwNotes[slug] || "";
    note.hidden = !kwNotes[slug];
    wrap.appendChild(note);

    if (open) refreshKeywordLive(wrap, slug);

    if (focusSel) {
      var f = wrap.querySelector(focusSel);
      if (f) {
        try { f.focus({ preventScroll: true }); } catch (e) { f.focus(); }
        if (focusSel === ".alerts-kw-input") keepVisible(f);
      }
    }
  }

  function refreshKeywordLive(wrap, slug) {
    var name = makerNameOf(slug);
    var kws = keywordsOf(slug);
    var input = wrap.querySelector(".alerts-kw-input");
    var draft = input ? input.value : "";
    var sug = wrap.querySelector(".alerts-kw-sugs");
    if (sug) {
      sug.innerHTML = "";
      if (kwData && kws.length < KM.MAX_KEYWORDS) {
        var recent = KM.recentAlerts(kwData.events, slug, KM.RECENT_ALERTS).map(KM.eventName);
        var list = KM.suggestKeywords(kwData.names[slug] || [], name, slug, kws, 5, recent);
        if (list.length) {
          var lbl = document.createElement("span");
          lbl.className = "alerts-kw-sug-label";
          lbl.textContent = "Suggestions";
          sug.appendChild(lbl);
          list.forEach(function (word) {
            var b = document.createElement("button");
            b.type = "button";
            b.className = "alerts-kw-sug";
            b.textContent = "+ " + word;
            b.setAttribute("aria-label", "Add keyword " + word);
            // Keep focus in the input so the phone keyboard stays open.
            b.addEventListener("mousedown", function (e) { e.preventDefault(); });
            b.addEventListener("click", function () {
              var res = KM.addKeyword(keywordsOf(slug), word);
              if (res.error) return;
              setKeywords(slug, res.keywords);
              kwNotes[slug] = "";
              renderKeywordBlock(wrap, slug, input && document.activeElement === input ? ".alerts-kw-input" : null);
              updateRowSummary(slug);
              announce("Added " + word + ".");
              updateFocusable();
            });
            sug.appendChild(b);
          });
        }
      }
    }
    var live = wrap.querySelector(".alerts-kw-live");
    if (live) {
      var text = matchLineText(slug, kws, draft);
      live.textContent = text;
      live.hidden = !text;
      live.classList.toggle("is-none", /^None /.test(text));
    }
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

  // Keep the keyword input (and its match line) above the on-screen keyboard.
  // Scrolls the maker list and the sheet by hand. Never moves the page behind the sheet.
  function scrollWithin(box, el, topPad, bottomPad) {
    if (!box || !el) return;
    var r = el.getBoundingClientRect();
    var b = box.getBoundingClientRect();
    if (r.bottom > b.bottom - bottomPad) box.scrollTop += r.bottom - (b.bottom - bottomPad);
    else if (r.top < b.top + topPad) box.scrollTop -= (b.top + topPad - r.top);
  }

  function keepVisible(el) {
    setTimeout(function () {
      if (!el || !el.isConnected || !sheet) return;
      var item = el.closest ? el.closest('.alerts-item') : null;
      var list = el.closest ? el.closest('.alerts-list') : null;
      var block = el.closest ? el.closest('.alerts-kw') : null;
      var row = item ? item.querySelector('.alerts-row') : null;
      // Show the maker's own row above the editor when it fits.
      if (list && row && block) {
        var lr = list.getBoundingClientRect();
        var need = block.getBoundingClientRect().bottom - row.getBoundingClientRect().top;
        if (need <= lr.height - 8) scrollWithin(list, row, 4, 0);
        scrollWithin(list, block, 48, 6);
        // Short list (small phone): keep the input and the match line in view, even if suggestions scroll.
        var liveEl = block.querySelector('.alerts-kw-live:not([hidden])') || block.querySelector('.alerts-kw-hint');
        if (liveEl && item.getBoundingClientRect().height > lr.height - 8) {
          var lb = liveEl.getBoundingClientRect().bottom;
          var ib = el.getBoundingClientRect().top;
          if (lb - ib <= lr.height - 12) {
            var over = lb - (list.getBoundingClientRect().bottom - 6);
            if (over > 0) list.scrollTop += over;
          }
        }
        // The input itself always stays in view.
        var ir = el.getBoundingClientRect();
        var lnow = list.getBoundingClientRect();
        if (ir.top < lnow.top + 4) list.scrollTop -= (lnow.top + 4 - ir.top);
      }
      var vv = window.visualViewport;
      if (vv && sheet) {
        var viewBottom = vv.offsetTop + vv.height;
        var target = block || el;
        var rect = target.getBoundingClientRect();
        if (rect.bottom > viewBottom - 12) sheet.scrollTop += rect.bottom - (viewBottom - 12);
      }
    }, 250);
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", function () {
      var a = document.activeElement;
      if (a && a.classList && a.classList.contains("alerts-kw-input")) keepVisible(a);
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
        if (KW_ENABLED) {
          var sum = document.createElement("span");
          sum.className = "alerts-kw-sum";
          sum.setAttribute("data-slug", maker.slug);
          var kws0 = keywordsOf(maker.slug);
          sum.textContent = kws0.length ? KM.summary(kws0, 2) : "";
          sum.hidden = !kws0.length || !checkbox.checked;
          row.appendChild(sum);
        }
        if (RETAILER_ONLY.indexOf(maker.slug) !== -1) {
          var hint = document.createElement("span");
          hint.className = "alerts-hint";
          hint.textContent = "via retailers";
          row.appendChild(hint);
        }
        item.appendChild(row);
        if (KW_ENABLED && checkbox.checked) item.appendChild(buildKeywordBlock(maker.slug));
        list.appendChild(item);
      });
      updateCount();
      updateLimitState();
    }

    function syncKeywordBlock(item, slug, checked) {
      var block = item.querySelector(".alerts-kw");
      if (checked && !block) item.appendChild(buildKeywordBlock(slug));
      if (!checked && block) {
        block.remove();
        if (kwOpenSlug === slug) kwOpenSlug = null;
      }
      var sum = item.querySelector(".alerts-kw-sum");
      if (sum) sum.hidden = !checked || !keywordsOf(slug).length;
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
