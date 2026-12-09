// Minimal service worker for the Pristine Kosher worker app (PWA).
// Goal: make the worker page installable and resilient — NOT to cache data.
// Job data must always be fresh, so we never cache API calls; we only cache
// the page shell so it opens even on a flaky connection.

const SHELL_CACHE = "pk-worker-shell-v1";
const SHELL = ["/worker.html", "/auth-gate.js", "/manifest.json",
  "/icons/pk-app-192.png", "/icons/pk-app-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);

  // NEVER cache API / data / auth calls — always go to the network so jobs,
  // payments, and logins are live. (Supabase, Stripe, Google, anything cross-origin.)
  if (url.origin !== self.location.origin) return;            // let the browser handle it
  if (url.pathname.includes("/rest/") || url.pathname.includes("/functions/") ||
      url.pathname.includes("/auth/")) return;

  // For same-origin page/asset GETs: network-first, fall back to cache when offline.
  if (req.method === "GET") {
    e.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(SHELL_CACHE).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      }).catch(() => caches.match(req).then((m) => m || caches.match("/worker.html")))
    );
  }
});
