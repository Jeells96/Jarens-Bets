/*
 * Jaren's Bets service worker. It exists so notifications can arrive and so
 * the Home Screen icon can carry a badge.
 *
 * It deliberately caches no pages: picks, lines and grades change all day,
 * and a stale page would show numbers that are no longer true. The one thing
 * it keeps is a single number — how many alerts are unread — so the icon
 * badge can count up while The Board is closed.
 */

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) { event.waitUntil(self.clients.claim()); });

/* The badge counts alerts not yet opened or cleared in the bell's log. The
   page owns that number (it knows what has been read) and sends it here; a
   new push adds one until the page counts again. Tapping or swiping away a
   notification does not clear it — only opening the alert or clearing it in
   the log does. */
var STATE = 'jb-state';
function unreadReq() { return new Request(self.registration.scope + '__unread'); }
async function getUnread() {
  try { var c = await caches.open(STATE); var r = await c.match(unreadReq()); return r ? (parseInt(await r.text(), 10) || 0) : 0; }
  catch (e) { return 0; }
}
async function setUnread(n) {
  try { var c = await caches.open(STATE); await c.put(unreadReq(), new Response(String(n))); } catch (e) {}
  if (!self.navigator || !('setAppBadge' in self.navigator)) return;
  try { if (n > 0) await self.navigator.setAppBadge(n); else await self.navigator.clearAppBadge(); }
  catch (e) { /* a badge is a nicety; never lose the notification over one */ }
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
    await setUnread((await getUnread()) + 1);
    var wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    wins.forEach(function (c) { c.postMessage({ type: 'push', payload: p }); });
  })());
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var target = (event.notification.data && event.notification.data.url) || './index.html';
  event.waitUntil((async function () {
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

/* The page sends the true unread count whenever it changes. */
self.addEventListener('message', function (event) {
  var d = event.data || {};
  if (d.type === 'unread') event.waitUntil(setUnread(Math.max(0, parseInt(d.n, 10) || 0)));
});
