importScripts("./version.js", "./product-assets.js");
const CACHE = `paillasse-${self.PAILLASSE_VERSION}-${self.PAILLASSE_BUILD_ID || "dev"}`;
const CORE = [
  "./", "./index.html", "./styles.css", "./app.js", "./product.json",
  "./manifest.webmanifest", "./version.js", "./product-assets.js",
  "./src/product-config.js", "./src/storage/indexeddb.js",
  "./src/documents/block-model.js", "./src/documents/repository.js",
  "./block-editor-ui.js", "./chat-ui.js", "./collaboration.js", "./assets/ric-logo.png",
  ...(self.PAILLASSE_PRODUCT_ASSETS || []).map(path => "./" + path)
];

self.addEventListener("install", event => event.waitUntil(
  caches.open(CACHE).then(cache => cache.addAll(CORE.map(path =>
    new Request(new URL(path, self.registration.scope), { cache: "reload" })
  ))).then(() => self.skipWaiting())
));

self.addEventListener("activate", event => event.waitUntil(
  caches.keys()
    .then(keys => Promise.all(keys.filter(key => key.startsWith("paillasse-") && key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim())
));

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== location.origin || request.method !== "GET") return;
  // Never cache authenticated or explicitly no-store requests (provider catalogs, gateways, private data).
  if (request.mode !== "navigate" &&
      (request.headers.has("Authorization") || request.credentials === "include" || request.cache === "no-store")) return;
  if (!url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).then(response => {
      if (!response.ok) return response;
      return caches.open(CACHE).then(cache => cache.put(request, response.clone())).then(() => response);
    }).catch(() => caches.match(request).then(cached => cached || caches.match(new URL("./index.html", self.registration.scope).href))));
    return;
  }
  event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(response => {
    if (!response.ok) return response;
    return caches.open(CACHE).then(cache => cache.put(request, response.clone())).then(() => response);
  })));
});
