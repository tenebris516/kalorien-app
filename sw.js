// Offline-Cache. Bei Änderungen an der App die Versionsnummer erhöhen.
const CACHE = 'gesundheit-v27';
const FILES = ['./', './index.html', './style.css', './crypto.js', './passkey.js', './off.js', './sync.js', './calib.js', './running.js', './stabi.js', './reminder.js', './celebrate.js', './app.js', './vendor/barcode-detector-3.2.6.js', './vendor/zxing_reader.wasm', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
// Netz zuerst (damit Updates ankommen), sonst Cache (offline). Nur eigene Dateien.
// cache: 'no-cache' = beim Server nachfragen statt alte Kopie aus dem Browser-Cache nehmen,
// sonst können nach einem Update alte und neue Dateien gemischt geladen werden.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).origin !== self.location.origin) return;
  const fresh = fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' })
    .then((r) => (r.redirected ? fetch(e.request) : r)); // Weiterleitungen (z. B. Ordner ohne /) normal laden
  e.respondWith(
    fresh.then((r) => { if (!r.ok || r.type !== 'basic') return r; const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('./index.html')))
  );
});
// Push-Erinnerung vom eigenen Worker. iOS verlangt, dass jede Nachricht sichtbar angezeigt wird.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json() || {}; } catch (err) { /* ohne lesbaren Inhalt: Standardtext */ }
  const txt = (v, alt) => (typeof v === 'string' && v ? v.slice(0, 120) : alt);
  e.waitUntil(self.registration.showNotification(txt(d.title, 'Gesundheit'), { body: txt(d.body, 'Erinnerung'), icon: './icon-192.png', tag: 'stabi' }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    if (!cs.length) return self.clients.openWindow('./#sport');
    cs[0].postMessage('open-sport');
    return cs[0].focus();
  }));
});
