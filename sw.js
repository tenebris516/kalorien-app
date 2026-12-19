// Offline-Cache. Bei Änderungen an der App die Versionsnummer erhöhen.
const CACHE = 'gesundheit-v12';
const FILES = ['./', './index.html', './style.css', './crypto.js', './off.js', './sync.js', './app.js', './vendor/barcode-detector-3.2.6.js', './vendor/zxing_reader.wasm', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
// Netz zuerst (damit Updates ankommen), sonst Cache (offline). Nur eigene Dateien.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request).then((r) => { if (!r.ok || r.type !== 'basic') return r; const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('./index.html')))
  );
});
