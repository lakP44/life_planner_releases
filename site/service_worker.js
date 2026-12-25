// The publish script writes the release tag here and in js/version.js.
const APP_VERSION = "v2.1.1";
const scope = new URL(self.registration.scope);
const cachePrefix = `life-planner:${scope.pathname}:`;
const cacheName = `${cachePrefix}${APP_VERSION}`;
const indexUrl = new URL("index.html", scope).href;
const offlineUrls = [
  "index.html", "privacy.html", "css/style.css", "js/activity_dialog.js", "js/app.js", "js/clock.js", "js/config.js", "js/csv_handler.js",
  "js/day_change.js", "js/display.js", "js/drive_sync.js", "js/examples.js", "js/notification.js", "js/schedule.js",
  "js/schedule_editor.js", "js/sharing.js", "js/storage.js", "js/timer_worker.js", "js/ui.js", "js/users.js", "js/version.js",
  "manifest.webmanifest", "assets/icons/icon.svg", "assets/icons/icon-192.png", "assets/icons/icon-512.png",
  "assets/icons/icon-maskable-512.png",
].map(file => new URL(file, scope).href);

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(offlineUrls.map(url => new Request(url, { cache: "reload" })));
    // Releases up to v1.0.1 numbered their caches and cannot ask people to update, so replace them at once.
    const keys = await caches.keys();
    if (keys.some(key => key.startsWith(cachePrefix) && /^\d+$/.test(key.slice(cachePrefix.length)))) await self.skipWaiting();
  })());
});

self.addEventListener("message", event => {
  if (event.data === "skip-waiting") void self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(cachePrefix) && key !== cacheName).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  url.search = "";
  const offlineUrl = url.href === scope.href ? indexUrl : url.href;
  if (!offlineUrls.includes(offlineUrl)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return (await cache.match(offlineUrl)) ?? fetch(event.request);
  })());
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find(window => window.url.startsWith(scope.href));
    if (existing) await existing.focus();
    else await self.clients.openWindow(scope.href);
  })());
});
