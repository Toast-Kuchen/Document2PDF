// Service Worker: legt alle Dateien beim Installieren im Cache ab und liefert sie danach offline aus.
// Bei Änderungen an der App die Versionsnummer erhöhen.
const CACHE = 'scanner-v1';
const ASSETS = ['./', './index.html', './manifest.json', './app.css', './app.js', './vision.js', './pdf.js',
  './icon-192.png', './icon-512.png', './apple-touch-icon.png'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(k => Promise.all(k.filter(n => n !== CACHE).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request).catch(() =>
    e.request.mode === 'navigate' ? caches.match('./index.html') : Response.error())));
});
self.addEventListener('message', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE), miss = [];
  for (const a of ASSETS) if (!(await c.match(a))) miss.push(a);
  e.source.postMessage({ ready: miss.length === 0, miss });
})()));
