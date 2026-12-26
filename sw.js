/* TravelForge offline cache by A.R.J. Cache-first for the app shell; no network data is fetched. */
"use strict";
var CACHE = "travelforge-v10";
var ASSETS = [
  "./", "./index.html", "./arj-home.webp", "./arj-donate.webp", "./style.css", "./core.js", "./guide.js", "./app.js",
  "./manifest.webmanifest", "./locale-en.js"
];
/* Icons are optional: one missing binary must not fail the whole offline
   install (cache.addAll is all-or-nothing). */
var OPTIONAL = [
  "./icon.svg", "./icon-192.png", "./icon-512.png",
  "./icon-maskable-512.png", "./apple-touch-icon.png", "./favicon.ico"
];
self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(ASSETS).then(function () {
        return Promise.allSettled(OPTIONAL.map(function (asset) {
          return cache.add(asset);
        }));
      });
    }).then(function () { return self.skipWaiting(); })
  );
});
self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});
self.addEventListener("fetch", function (event) {
  if (event.request.method !== "GET") return;
  var url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then(function (cached) {
      var network = fetch(event.request).then(function (response) {
        if (response && response.ok) {
          var copy = response.clone();
          caches.open(CACHE).then(function (cache) { return cache.put(event.request, copy); })
            .catch(function () { /* cache write is best effort */ });
        }
        return response;
      }).catch(function () {
        /* Only page navigations fall back to the app shell; a missing asset
           must fail honestly instead of returning HTML in its place. */
        if (cached) return cached;
        if (event.request.mode === "navigate") return caches.match("./index.html");
        return Response.error();
      });
      return cached || network;
    })
  );
});
