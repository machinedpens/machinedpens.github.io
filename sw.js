/**
 * Service Worker for Web Push ONLY.
 * This worker handles push notifications and notification clicks.
 * It does NOT cache any assets and has NO fetch handler,
 * so the site's ?v= cache-busting continues to work normally.
 */

self.addEventListener('install', function(event) {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', function(event) {
  event.waitUntil(self.clients.claim());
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
    icon: '/icons/icon-192.png',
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

  // Tag click-throughs from our own pages so the page can count "opened from alert".
  if (target.origin === self.location.origin) {
    target.searchParams.set('src', 'push');
    var nTag = event.notification.tag || '';
    if (nTag.indexOf('maker-') === 0) target.searchParams.set('maker', nTag.slice(6));
  }

  var isSameOrigin = target.origin === self.location.origin;

  event.waitUntil((async function() {
    var clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });

    if (isSameOrigin) {
      for (var i = 0; i < clients.length; i++) {
        var client = clients[i];
        if (client.url.indexOf(self.location.origin) === 0) {
          try {
            await client.navigate(target.href);
          } catch (e) {
            // ignore navigation failures
          }
          return client.focus();
        }
      }
      return self.clients.openWindow(target.href);
    } else {
      // Cross-origin (external shop): always open a new window
      return self.clients.openWindow(target.href);
    }
  })());
});
