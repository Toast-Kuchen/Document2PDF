// Service Worker: legt die App-Dateien einmalig im Cache ab und startet die App daraus – online wie offline.
// Ist man online, wird die gespeicherte Kopie im Hintergrund aktualisiert (nur bei Änderungen relevant).
const CACHE = 'scanner-v3';
const ASSETS = ['./', './index.html', './manifest.json', './app.css', './app.js', './vision.js', './pdf.js',
  './icon-192.png', './icon-512.png', './apple-touch-icon.png'];

async function fill() {
  const c = await caches.open(CACHE);
  await Promise.all(ASSETS.map(a => fetch(a, { cache: 'reload' }).then(r => (r.ok ? c.put(a, r) : null)).catch(() => {})));
}
self.addEventListener('install', e => e.waitUntil(fill().then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(k => Promise.all(k.filter(n => n !== CACHE).map(n => caches.delete(n)))).then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== 'GET' || u.origin !== location.origin) return;
  const key = req.mode === 'navigate' ? './' : req;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(key, { ignoreSearch: true });
    const net = fetch(req, { cache: 'no-cache' }).then(r => { if (r.ok && !r.redirected) c.put(key, r.clone()); return r; });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; } // sofort aus dem Speicher, im Hintergrund aktualisieren
    try { return await net; } catch { return (await c.match('./index.html')) || Response.error(); }
  })());
});

self.addEventListener('message', e => {
  if (e.data === 'fill') e.waitUntil(fill().then(() => e.ports[0]?.postMessage('done')));
});
