/*
 * Emerald service worker: makes the installed app open fast and show a
 * friendly page when offline.
 *
 * Security rules:
 * - Only same-origin GET requests for the app's own code and images are cached.
 * - API calls (a different origin), sign-in requests and anything with
 *   credentials are never intercepted or cached, so no financial data or
 *   tokens are ever written to the cache.
 * - Page loads always try the network first, so a deploy takes effect
 *   immediately; the cached page is only used when offline.
 */
const VERSION = "emerald-v1";
const SHELL = ["/", "/emerald-favicon-192.png?v=4"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

function isCacheableAsset(url) {
  return /^\/assets\/[\w.-]+\.(js|css|woff2?|png|svg)$/.test(url.pathname) || /^\/(emerald-[\w-]+|apple-touch-icon|favicon)\.(png|svg|ico)$/.test(url.pathname);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // Leave the API, Cognito, Plaid, Google and every other origin alone.
  if (url.origin !== self.location.origin) return;
  if (request.headers.has("authorization")) return;

  if (request.mode === "navigate") {
    // Network first; fall back to the cached app shell only when offline.
    event.respondWith(fetch(request).catch(() => caches.match("/")));
    return;
  }

  if (isCacheableAsset(url)) {
    // Build files have content hashes in their names, so cached copies never go stale.
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok && response.type === "basic") {
              const copy = response.clone();
              void caches.open(VERSION).then((cache) => cache.put(request, copy));
            }
            return response;
          })
      )
    );
  }
});
