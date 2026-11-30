// Service Worker: speichert alle App-Dateien und liefert sie offline aus.
// Online wird immer die aktuelle Version geladen (Netzwerk zuerst), offline der gespeicherte Stand.
const CACHE = 'scanner-v2';
const ASSETS = ['./', './index.html', './manifest.json', './app.css', './app.js', './vision.js', './pdf.js',
  './icon-192.png', './icon-512.png', './apple-touch-icon.png'];

async function fill() {
  const c = await caches.open(CACHE);
  // einzeln laden, damit eine fehlende Datei nicht die ganze Installation verhindert
  await Promise.all(ASSETS.map(a => fetch(a, { cache: 'reload' }).then(r => r.ok && c.put(a, r)).catch(() => {})));
}
async function missing() {
  const c = await caches.open(CACHE), miss = [];
  for (const a of ASSETS) if (!(await c.match(a, { ignoreSearch: true }))) miss.push(a.replace('./', '') || 'Startseite');
  return miss;
}
self.addEventListener('install', e => e.waitUntil(fill().then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(k => Promise.all(k.filter(n => n !== CACHE).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      const r = await fetch(e.request, { cache: 'no-cache' });
      if (r.ok && !r.redirected) c.put(e.request.mode === 'navigate' ? './' : e.request, r.clone());
      return r;
    } catch {
      return (await c.match(e.request, { ignoreSearch: true })) ||
        (e.request.mode === 'navigate' && ((await c.match('./')) || (await c.match('./index.html')))) || Response.error();
    }
  })());
});
self.addEventListener('message', e => e.waitUntil((async () => {
  let miss = await missing();
  if (miss.length) { await fill(); miss = await missing(); }
  e.source.postMessage({ ready: miss.length === 0, miss });
})()));
