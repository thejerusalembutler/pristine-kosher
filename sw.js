// Minimal service worker for the Pristine Kosher apps (PWA).
// Serves BOTH installable apps: "PK Jobs" (worker.html) and "PK Admin"
// (admin.html). Goal: make them installable and resilient — NOT to cache data.
// Job/office data must always be fresh, so we never cache API calls; we only
// cache the page shell so each app opens even on a flaky connection.

const SHELL_CACHE = "pk-shell-v3";
const SHELL = ["/worker.html", "/admin.html", "/auth-gate.js",
  "/manifest.json", "/admin.manifest.json",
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
      }).catch(() => caches.match(req).then((m) =>
        m || caches.match(url.pathname.includes("admin") ? "/admin.html" : "/worker.html")))
    );
  }
});

// ---- Web Push: incoming-text alerts for the admin app ----
// A push arrives (sent by the push-notify function) with a JSON payload
// {title, body, url}. Show it as a notification; tapping it focuses an open
// admin tab or opens the admin app at the Messages view.
self.addEventListener("push", (e) => {
  let data = { title: "Pristine Kosher", body: "New message", url: "/admin.html#messages" };
  try { if (e.data) data = Object.assign(data, e.data.json()); } catch (_) { /* keep defaults */ }
  e.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/icons/pk-app-192.png",
      badge: "/icons/pk-app-192.png",
      tag: "pk-incoming-text",         // collapse rapid-fire alerts into one
      renotify: true,
      data: { url: data.url || "/admin.html#messages" },
    })
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const target = (e.notification.data && e.notification.data.url) || "/admin.html#messages";
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    // Focus an already-open admin tab if there is one.
    for (const c of all) {
      if (c.url.includes("admin") && "focus" in c) { c.navigate(target).catch(() => {}); return c.focus(); }
    }
    // Otherwise open a new one.
    if (self.clients.openWindow) return self.clients.openWindow(target);
  })());
});
