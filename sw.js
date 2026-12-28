/*
 * Jaren's Bets service worker. It exists so notifications can arrive and so
 * the Home Screen icon can carry a badge.
 *
 * It deliberately caches nothing: picks, lines and grades change all day, and
 * a stale page would show numbers that are no longer true.
 */

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) { event.waitUntil(self.clients.claim()); });

/* The badge is the number of notifications still waiting, counted fresh each
   time, so it can never drift from what is actually on the phone. */
async function paintBadge() {
  if (!self.navigator || !('setAppBadge' in self.navigator)) return;
  try {
    var waiting = await self.registration.getNotifications();
    if (waiting.length) await self.navigator.setAppBadge(waiting.length);
    else await self.navigator.clearAppBadge();
  } catch (e) { /* a badge is a nicety; never lose the notification over one */ }
}

self.addEventListener('push', function (event) {
  var p = {};
  try { p = event.data ? event.data.json() : {}; } catch (e) { p = {}; }
  var title = p.title || 'Jaren\u2019s Bets';
  var options = {
    body: p.body || 'Something new on The Board.',
    icon: p.icon || 'icon-512.png',
    badge: 'icon-512.png',
    // Messages of one kind replace each other rather than stacking up.
    tag: p.tag || 'jarensbets',
    renotify: true,
    data: { url: p.url || './index.html' }
  };
  event.waitUntil((async function () {
    await self.registration.showNotification(title, options);
    // At least 1: some phones report no waiting list even with one showing.
    if (self.navigator && 'setAppBadge' in self.navigator) {
      try {
        var waiting = await self.registration.getNotifications();
        await self.navigator.setAppBadge(Math.max(1, waiting.length));
      } catch (e) {}
    }
    var wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    wins.forEach(function (c) { c.postMessage({ type: 'push', payload: p }); });
  })());
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var target = (event.notification.data && event.notification.data.url) || './index.html';
  event.waitUntil((async function () {
    await paintBadge();
    var url = new URL(target, self.registration.scope).href;
    var wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (var i = 0; i < wins.length; i++) {
      var c = wins[i];
      if (c.url.indexOf(self.registration.scope) === 0 && 'focus' in c) {
        c.postMessage({ type: 'open', url: url });
        return c.focus();
      }
    }
    return self.clients.openWindow(url);
  })());
});

self.addEventListener('notificationclose', function (event) { event.waitUntil(paintBadge()); });

/* The app asks for this when it comes to the front: it has been seen. */
self.addEventListener('message', function (event) {
  if (!event.data || event.data.type !== 'seen') return;
  event.waitUntil((async function () {
    try {
      var waiting = await self.registration.getNotifications();
      waiting.forEach(function (n) { n.close(); });
    } catch (e) {}
    await paintBadge();
  })());
});
