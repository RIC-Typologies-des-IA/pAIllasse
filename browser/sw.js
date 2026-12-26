importScripts("./version.js");
const CACHE = "paillasse-shell-" + self.PAILLASSE_VERSION;
const FILES = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.bundle.js",
  "./collaboration.bundle.js",
  "./presentation-demo.html",
  "./presentation-demo.bundle.js",
  "./src/product-config.js",
  "./src/storage/indexeddb.js",
  "./src/storage/legacy-icare-migration.js",
  "./src/storage/initialize.js",
  "./src/inference/contracts.js",
  "./src/inference/routing.js",
  "./src/inference/provider-registry.js",
  "./src/inference/http.js",
  "./src/inference/providers/openai-compatible.js",
  "./src/inference/providers/anthropic.js",
  "./src/inference/providers/lemonade.js",
  "./src/inference/providers/http-scoring.js",
  "./src/inference/providers/index.js",
  "./src/experiments/engine.js",
  "./src/workflows/engine.js",
  "./src/documents/text-anchors.js",
  "./src/workspace/engine.js",
  "./src/workspace/legacy-icare-backup.js",
  "./product.json",
  "./product.schema.json",
  "./manifest.webmanifest",
  "./version.js",
  "./ric-logo.png",
  "./ric-logo.svg"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => key.startsWith("paillasse-shell-") && key !== CACHE)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  const scope = new URL(self.registration.scope);
  if (!url.pathname.startsWith(scope.pathname)) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).then(response => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(request, copy));
        }
        return response;
      }).catch(() => caches.match(request).then(cached => cached || caches.match("./index.html")))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(cached => cached || fetch(request).then(response => {
      if (!response.ok) return response;
      const copy = response.clone();
      caches.open(CACHE).then(cache => cache.put(request, copy));
      return response;
    }))
  );
});
