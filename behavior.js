(function () {
    "use strict";

    // ============================================================
    // Helpers
    // ============================================================

    function safeGetLocalStorage(key) {
        try {
            return localStorage.getItem(key);
        } catch (e) {
            return null;
        }
    }

    function safeSetLocalStorage(key, value) {
        try {
            if (value === null || value === undefined) {
                localStorage.removeItem(key);
            } else {
                localStorage.setItem(key, value);
            }
        } catch (e) {
            // ignore
        }
    }

    function safeGetSessionStorage(key) {
        try {
            return sessionStorage.getItem(key);
        } catch (e) {
            return null;
        }
    }

    function safeSetSessionStorage(key, value) {
        try {
            if (value === null || value === undefined) {
                sessionStorage.removeItem(key);
            } else {
                sessionStorage.setItem(key, value);
            }
        } catch (e) {
            // ignore
        }
    }

    function getQueryParam(name) {
        var match = new RegExp("[?&]" + name + "=([^&]*)").exec(window.location.search);
        return match ? decodeURIComponent(match[1]) : null;
    }

    function removeQueryParam(name) {
        var url = window.location.href;
        var regex = new RegExp("([?&])" + name + "=[^&]*");
        var newUrl = url.replace(regex, function (match, prefix) {
            return prefix === "?" ? "?" : "&";
        });
        // Clean up trailing ? or &
        newUrl = newUrl.replace(/[?&]$/, "");
        // Remove duplicate ??
        newUrl = newUrl.replace(/\?\?/, "?");
        // Remove ?&
        newUrl = newUrl.replace(/\?&/, "?");
        if (newUrl !== url) {
            try {
                window.history.replaceState({}, "", newUrl);
            } catch (e) {
                // ignore
            }
        }
    }

    function todayString() {
        var d = new Date();
        var month = d.getMonth() + 1;
        var day = d.getDate();
        return d.getFullYear() + "-" + (month < 10 ? "0" : "") + month + "-" + (day < 10 ? "0" : "") + day;
    }

    function daysBetween(day1, day2) {
        // day1 and day2 are "YYYY-MM-DD" strings
        var parts1 = day1.split("-");
        var parts2 = day2.split("-");
        var d1 = Date.UTC(parseInt(parts1[0], 10), parseInt(parts1[1], 10) - 1, parseInt(parts1[2], 10));
        var d2 = Date.UTC(parseInt(parts2[0], 10), parseInt(parts2[1], 10) - 1, parseInt(parts2[2], 10));
        var diff = d2 - d1;
        return Math.round(diff / 86400000);
    }

    function generateId() {
        var arr = new Uint8Array(16);
        if (window.crypto && window.crypto.getRandomValues) {
            window.crypto.getRandomValues(arr);
        } else {
            for (var i = 0; i < 16; i++) {
                arr[i] = Math.floor(Math.random() * 256);
            }
        }
        var hex = "";
        for (var j = 0; j < 16; j++) {
            hex += (arr[j] < 16 ? "0" : "") + arr[j].toString(16);
        }
        return hex;
    }

    // ============================================================
    // Event queue for GoatCounter
    // ============================================================

    var eventQueue = [];
    var queueTimer = null;
    var queueStartTime = 0;
    var MAX_QUEUE_SIZE = 20;
    var MAX_QUEUE_TIME = 10000; // 10 seconds
    var RETRY_INTERVAL = 250;

    function sendEvent(path, title) {
        if (window.goatcounter && window.goatcounter.count) {
            try {
                window.goatcounter.count({
                    path: path,
                    title: title,
                    event: true
                });
            } catch (e) {
                // ignore
            }
        } else {
            if (eventQueue.length < MAX_QUEUE_SIZE) {
                eventQueue.push({ path: path, title: title });
                if (!queueTimer) {
                    queueStartTime = Date.now();
                    queueTimer = setInterval(processQueue, RETRY_INTERVAL);
                }
            }
        }
    }

    function processQueue() {
        if (window.goatcounter && window.goatcounter.count) {
            while (eventQueue.length > 0) {
                var ev = eventQueue.shift();
                try {
                    window.goatcounter.count({
                        path: ev.path,
                        title: ev.title,
                        event: true
                    });
                } catch (e) {
                    // ignore
                }
            }
            clearInterval(queueTimer);
            queueTimer = null;
        } else if (Date.now() - queueStartTime > MAX_QUEUE_TIME) {
            eventQueue = [];
            clearInterval(queueTimer);
            queueTimer = null;
        }
    }

    // ============================================================
    // 2. Owner opt-out (runs first, synchronously)
    // ============================================================

    var ownerParam = getQueryParam("mm-owner");
    if (ownerParam === "1") {
        safeSetLocalStorage("mm-owner", "1");
        safeSetLocalStorage("skipgc", "t");
        removeQueryParam("mm-owner");
    } else if (ownerParam === "0") {
        safeSetLocalStorage("mm-owner", null);
        safeSetLocalStorage("skipgc", null);
        removeQueryParam("mm-owner");
    }

    var isOwner = safeGetLocalStorage("mm-owner") === "1";
    if (isOwner) {
        safeSetLocalStorage("skipgc", "t");
    }

    // ============================================================
    // 0. Screenshot guard
    // ============================================================

    var stillParam = getQueryParam("still");
    if (stillParam === "1") {
        // Do nothing else after owner handling
        return;
    }

    // If owner, send NONE of the events in this file
    if (isOwner) {
        return;
    }

    // ============================================================
    // 3. Returning-visitor tracking
    // ============================================================

    var visitorKey = "mm-visitor";
    var visitorData = null;
    var storedVisitor = safeGetLocalStorage(visitorKey);
    var visitorLastDayBeforeUpdate = null;
    if (storedVisitor) {
        try {
            visitorData = JSON.parse(storedVisitor);
            visitorLastDayBeforeUpdate = visitorData.lastDay;
        } catch (e) {
            visitorData = null;
        }
    }

    var now = Date.now();
    var today = todayString();
    var isNewVisitor = false;

    if (!visitorData) {
        isNewVisitor = true;
        visitorData = {
            id: generateId(),
            first: now,
            last: now,
            lastDay: today,
            countedDay: ""
        };
        safeSetLocalStorage(visitorKey, JSON.stringify(visitorData));
        sendEvent("visitor/new", "New visitor");
    } else {
        var lastDay = visitorData.lastDay;
        if (lastDay && lastDay !== today) {
            var gap = daysBetween(lastDay, today);
            var eventName = "";
            if (gap === 1) {
                eventName = "visitor/returning/1-day";
            } else if (gap >= 2 && gap <= 7) {
                eventName = "visitor/returning/2-7-days";
            } else if (gap >= 8 && gap <= 30) {
                eventName = "visitor/returning/8-30-days";
            } else if (gap > 30) {
                eventName = "visitor/returning/30-plus-days";
            }
            if (eventName && visitorData.countedDay !== today) {
                sendEvent(eventName, "Returning visitor");
                visitorData.countedDay = today;
            }
        }
        // Always update last and lastDay
        visitorData.last = now;
        visitorData.lastDay = today;
        safeSetLocalStorage(visitorKey, JSON.stringify(visitorData));
    }

    // ============================================================
    // 4. Same-day repeat sessions on Stock Watch
    // ============================================================

    var isStockWatch = window.location.pathname.indexOf("/stock-watch") === 0;
    if (isStockWatch) {
        var sessionKey = "mm-sw-session";
        var activeKey = "mm-sw-active";

        var hasSession = safeGetSessionStorage(sessionKey) === "1";
        var lastActiveStr = safeGetLocalStorage(activeKey);
        var lastActive = lastActiveStr ? parseInt(lastActiveStr, 10) : 0;
        if (isNaN(lastActive)) lastActive = 0;
        var nowMs = Date.now();
        var isNewSession = !hasSession || (lastActive && (nowMs - lastActive > 30 * 60 * 1000));

        // Check if visitor record existed before this load (not new visitor)
        // and lastDay (before updating) equals today
        // and mm-sw-active exists and its day equals today
        var visitorExistedBefore = !isNewVisitor;
        var swActiveDay = lastActive ? todayStringFromTimestamp(lastActive) : null;

        if (isNewSession && visitorExistedBefore && visitorLastDayBeforeUpdate === today && swActiveDay === today) {
            sendEvent("visitor/return-same-day", "Stock Watch checked again same day");
        }

        // Set session and active
        safeSetSessionStorage(sessionKey, "1");
        safeSetLocalStorage(activeKey, String(nowMs));

        // Update on visibilitychange to visible and hidden
        function updateActive() {
            safeSetLocalStorage(activeKey, String(Date.now()));
        }

        if (document.addEventListener) {
            document.addEventListener("visibilitychange", function () {
                if (document.visibilityState === "visible") {
                    updateActive();
                }
            });
        } else if (document.attachEvent) {
            document.attachEvent("onvisibilitychange", function () {
                if (document.visibilityState === "visible") {
                    updateActive();
                }
            });
        }
    }

    function todayStringFromTimestamp(ts) {
        var d = new Date(ts);
        var month = d.getMonth() + 1;
        var day = d.getDate();
        return d.getFullYear() + "-" + (month < 10 ? "0" : "") + month + "-" + (day < 10 ? "0" : "") + day;
    }

    // ============================================================
    // 5. Alert funnel
    // ============================================================

    // 5a. Bell open
    if (document.addEventListener) {
        document.addEventListener("click", function (e) {
            var target = e.target;
            var bell = target.closest ? target.closest("#alerts-toggle") : null;
            if (!bell && target.parentNode) {
                // IE11 polyfill for closest
                var el = target;
                while (el && el !== document) {
                    if (el.id === "alerts-toggle") {
                        bell = el;
                        break;
                    }
                    el = el.parentNode;
                }
            }
            if (bell) {
                var expanded = bell.getAttribute("aria-expanded");
                if (expanded !== "true") {
                    sendEvent("push-bell-open", "Alerts bell opened");
                }
            }
        }, true); // capturing
    }

    // 5b. Notification permission
    if (window.Notification && window.Notification.requestPermission) {
        var originalRequestPermission = window.Notification.requestPermission.bind(window.Notification);
        window.Notification.requestPermission = function (callback) {
            if (typeof callback === "function") {
                var wrappedCallback = function (result) {
                    sendPermissionEvent(result);
                    callback(result);
                };
                return originalRequestPermission(wrappedCallback);
            }
            var promise = originalRequestPermission();
            if (promise && typeof promise.then === "function") {
                return promise.then(function (result) {
                    sendPermissionEvent(result);
                    return result;
                });
            }
            return promise;
        };
    }

    function sendPermissionEvent(result) {
        if (result === "granted") {
            sendEvent("push-permission/granted", "Alert permission granted");
        } else if (result === "denied") {
            sendEvent("push-permission/denied", "Alert permission denied");
        } else {
            sendEvent("push-permission/dismissed", "Alert permission dismissed");
        }
    }

    // 5c. Sign-up errors via MutationObserver
    var errorTextsSent = new WeakMap(); // element -> last text sent

    function classifyError(text) {
        var lower = text.toLowerCase();
        if (lower.indexOf("isn't valid") !== -1 || lower.indexOf("is not valid") !== -1) {
            return null; // skip, already tracked as push-bad-code
        }
        if (lower.indexOf("too many tries") !== -1) {
            return "too-many-attempts";
        }
        if (lower.indexOf("aren't accepting") !== -1 || lower.indexOf("are not accepting") !== -1) {
            return "not-accepting";
        }
        if (lower.indexOf("couldn't reach") !== -1 || lower.indexOf("could not reach") !== -1) {
            return "network";
        }
        if (lower.indexOf("blocked") !== -1) {
            return "blocked";
        }
        if (lower.indexOf("not allowed") !== -1) {
            return "not-allowed";
        }
        if (lower.indexOf("enter the access key") !== -1) {
            return "empty-key";
        }
        if (lower.indexOf("more than") !== -1 || lower.indexOf("up to") !== -1 || lower.indexOf("more makers") !== -1) {
            return "too-many-makers";
        }
        if (lower.indexOf("couldn't turn on alerts") === 0 || lower.indexOf("could not turn on alerts") === 0) {
            return "turn-on-failed";
        }
        return "other";
    }

    function checkErrorElement(el) {
        var text = (el.textContent || el.innerText || "").trim();
        if (!text) return;
        var kind = classifyError(text);
        if (!kind) return;
        var lastSent = errorTextsSent.get(el);
        if (lastSent === text) return;
        errorTextsSent.set(el, text);
        sendEvent("push-error/" + kind, "Alert sign-up error");
    }

    function startErrorObserver() {
        if (!window.MutationObserver) return;
        var observer = new MutationObserver(function (mutations) {
            mutations.forEach(function (mutation) {
                // Check added nodes
                for (var i = 0; i < mutation.addedNodes.length; i++) {
                    var node = mutation.addedNodes[i];
                    if (node.nodeType === 1) { // Element
                        if (node.matches && node.matches(".alerts-form-error")) {
                            checkErrorElement(node);
                        }
                        var errors = node.querySelectorAll ? node.querySelectorAll(".alerts-form-error") : [];
                        for (var j = 0; j < errors.length; j++) {
                            checkErrorElement(errors[j]);
                        }
                    }
                }
                // Check characterData changes on existing error elements
                if (mutation.type === "characterData") {
                    var target = mutation.target;
                    var el = target.parentNode;
                    if (el && el.classList && el.classList.contains("alerts-form-error")) {
                        checkErrorElement(el);
                    }
                }
            });
        });
        if (document.body) {
            observer.observe(document.body, {
                childList: true,
                subtree: true,
                characterData: true
            });
        }
    }

    if (document.body) {
        startErrorObserver();
    } else if (document.addEventListener) {
        document.addEventListener("DOMContentLoaded", startErrorObserver);
    } else if (document.attachEvent) {
        document.attachEvent("onreadystatechange", function () {
            if (document.readyState === "complete" || document.readyState === "interactive") {
                startErrorObserver();
            }
        });
    }

})();
