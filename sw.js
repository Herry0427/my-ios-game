"use strict";

// Keep the retired URL available so installed farm workers can update and exit.
self.addEventListener("install", function (event) {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", function (event) {
  event.waitUntil((async function () {
    var keys = await caches.keys();
    await Promise.all(keys.filter(function (key) {
      return key.indexOf("student-evolution-farm-") === 0;
    }).map(function (key) {
      return caches.delete(key);
    }));
    await self.registration.unregister();
    var scope = new URL(self.registration.scope);
    var windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    await Promise.all(windows.filter(function (client) {
      var url = new URL(client.url);
      return url.origin === scope.origin && url.pathname.indexOf(scope.pathname) === 0;
    }).map(function (client) {
      var url = new URL(client.url);
      url.searchParams.set("_legacy_farm_removed", String(Date.now()));
      return client.navigate(url.href);
    }));
  })());
});
