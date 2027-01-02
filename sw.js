/**
 * Service Worker for Web Push ONLY.
 * This worker handles push notifications and notification clicks.
 * It does NOT cache any assets and has NO fetch handler,
 * so the site's ?v= cache-busting continues to work normally.
 */

const SW_VERSION = '20270101-domain';

self.addEventListener('install', function(event) {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', function(event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', function(event) {
  if (event.request.mode !== 'navigate') return;
  var url;
  try { url = new URL(event.request.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request, { cache: 'no-cache' }).catch(function() {
      return fetch(event.request);
    })
  );
});

self.addEventListener('push', function(event) {
  var payload = {
    title: 'Stock Watch',
    body: '',
    tag: '',
    url: '/stock-watch/'
  };

  if (event.data) {
    try {
      var parsed = event.data.json();
      payload = Object.assign(payload, parsed);
    } catch (e) {
      payload.body = event.data.text() || '';
    }
  }

  var title = payload.title || 'Stock Watch';
  var body = payload.body || '';
  var tag = payload.tag || '';
  var url = payload.url || '/stock-watch/';

  var options = {
    body: body,
    tag: tag,
    renotify: !!tag,
    icon: '/icons/icon-192.png?v=20270101logo',
    data: { url: url }
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function(event) {
  event.notification.close();

  var notificationData = event.notification.data || {};
  var urlString = notificationData.url || '/stock-watch/';
  var target;

  try {
    target = new URL(urlString, self.location.origin);
  } catch (e) {
    target = new URL('/stock-watch/', self.location.origin);
  }

  // Allow http: or https: targets; anything else falls back
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    target = new URL('/stock-watch/', self.location.origin);
  }

  // Old-domain links (machinedpens.github.io) and www redirect to the new domain.
  var onNewDomain = self.location.hostname === 'machinedpenshq.com' || self.location.hostname === 'www.machinedpenshq.com';
  if (onNewDomain && (target.hostname === 'machinedpens.github.io' || target.hostname === 'www.machinedpenshq.com')) {
    target = new URL(target.pathname + target.search + target.hash, 'https://machinedpenshq.com');
  }

  var isSameOrigin = target.origin === self.location.origin;

  // If external shop (single-item alerts, fast alerts), rewrite to same-origin deep link
  if (!isSameOrigin) {
    var deepLink = new URL('/stock-watch/', self.location.origin);
    deepLink.searchParams.set('pen', target.href);
    deepLink.searchParams.set('src', 'push');
    var nTag = event.notification.tag || '';
    if (nTag.indexOf('maker-') === 0) deepLink.searchParams.set('maker', nTag.slice(6));
    target = deepLink;
    isSameOrigin = true;
  } else {
    // Tag click-throughs from our own pages so the page can count "opened from alert".
    target.searchParams.set('src', 'push');
    var nTag = event.notification.tag || '';
    if (nTag.indexOf('maker-') === 0) target.searchParams.set('maker', nTag.slice(6));
  }

  event.waitUntil((async function() {
    var clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });

    // Prefer a client on /stock-watch, else first same-origin client
    var client = null;
    for (var i = 0; i < clients.length; i++) {
      var c = clients[i];
      if (c.url.indexOf(self.location.origin) === 0) {
        if (c.url.indexOf('/stock-watch') !== -1) { client = c; break; }
        if (!client) client = c;
      }
    }

    if (client) {
      var navigated = null;
      try {
        if ('navigate' in client) navigated = await client.navigate(target.href);
      } catch (e) {}
      if (navigated) return navigated.focus();
      // navigate unsupported, failed, or returned null (uncontrolled)
      client.postMessage({ type: 'sw-open-alert', url: target.href });
      return client.focus();
    }
    return self.clients.openWindow(target.href);
  })());
});
