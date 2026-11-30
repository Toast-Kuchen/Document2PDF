import { detectQuad, outSize, warp, applyFilter, isConvex } from './vision.js';
import { makePdf } from './pdf.js';

const $ = s => document.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ACC = '#3d6bff';
let doc = null, view = 'home', stream = null, loop = 0, pending = null, queue = [], ret = 'doc', curPage = 0, pickMode = 'import', lastPdf = null;

/* ---------- Hilfen ---------- */
const cv = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const free = c => { c.width = c.height = 0; };
const toBlob = (c, q) => new Promise((r, e) => c.toBlob(b => (b ? r(b) : e(new Error('Bild konnte nicht kodiert werden'))), 'image/jpeg', q));
const full = p => [[0, 0], [p.w, 0], [p.w, p.h], [0, p.h]];
const copyQ = q => q.map(a => [...a]);
function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), 3500); }
function busy(t) { $('#busy').hidden = !t; $('#busy p').textContent = t || ''; }
async function load(blob) { const i = new Image(); i.src = URL.createObjectURL(blob); await i.decode(); return i; }
const bitmap = async p => (p._img ||= await load(p.blob || new Blob([p.buf], { type: 'image/jpeg' })));
function invalidate(p) { for (const k of ['thumb', 'prev']) if (p[k]) { URL.revokeObjectURL(p[k]); p[k] = null; } }

window.addEventListener('error', e => toast('Fehler: ' + e.message));
window.addEventListener('unhandledrejection', e => toast('Fehler: ' + (e.reason?.message || e.reason)));

/* ---------- Speicher (IndexedDB, nur lokal) ---------- */
const dbP = new Promise((res, rej) => {
  const r = indexedDB.open('scanner', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('docs', { keyPath: 'id' });
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const timeout = (ms, what) => new Promise((_, rej) => setTimeout(() => rej(new Error(what + ' antwortet nicht')), ms));
async function idb(mode, fn) {
  const db = await Promise.race([dbP, timeout(4000, 'Der lokale Speicher')]);
  return new Promise((res, rej) => {
    const t = db.transaction('docs', mode), req = fn(t.objectStore('docs'));
    t.oncomplete = () => res(req.result); t.onerror = () => rej(t.error);
  });
}
// Speichert im Hintergrund – die Oberfläche wartet nie darauf.
let saving = Promise.resolve(), saveWarned = false;
function persist() {
  if (!doc) return saving;
  const d = doc;
  saving = saving.then(async () => {
    const pages = [];
    for (const { id, blob, buf, w, h, quad, auto, filter, rot } of d.pages)
      pages.push({ id, buf: buf || (await blob.arrayBuffer()), w, h, quad, auto, filter, rot });
    await Promise.race([idb('readwrite', s => s.put({ id: d.id, name: d.name, updated: Date.now(), pages })), timeout(15000, 'Der lokale Speicher')]);
  }).catch(e => { if (!saveWarned) { saveWarned = true; toast('Lokales Speichern nicht möglich (' + e.message + '). Scans gehen beim Schließen verloren – PDF trotzdem erstellbar.'); } });
  return saving;
}
const fromDb = p => ({ ...p, blob: p.blob || new Blob([p.buf], { type: 'image/jpeg' }) });
function newDoc() {
  const d = new Date();
  doc = { id: uid(), name: `Scan ${d.toLocaleDateString('de-DE')} ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`, pages: [] };
}

/* ---------- Bildpipeline ---------- */
async function normalize(file) {
  let i;
  try { i = await load(file); } catch { throw new Error(`„${file.name || 'Bild'}“ kann nicht geöffnet werden (Format nicht unterstützt).`); }
  const s = Math.min(1, 3000 / Math.max(i.naturalWidth, i.naturalHeight));
  const w = Math.round(i.naturalWidth * s), h = Math.round(i.naturalHeight * s), c = cv(w, h);
  c.getContext('2d').drawImage(i, 0, 0, w, h); URL.revokeObjectURL(i.src);
  const sm = 360 / Math.max(w, h), sw = Math.round(w * sm), sh = Math.round(h * sm), c2 = cv(sw, sh), x2 = c2.getContext('2d');
  x2.drawImage(c, 0, 0, sw, sh);
  const q = detectQuad(x2.getImageData(0, 0, sw, sh).data, sw, sh);
  const blob = await toBlob(c, 0.95); free(c); free(c2);
  return { id: uid(), blob, w, h, auto: q && q.map(([x, y]) => [x / sm, y / sm]), rot: 0 };
}
async function render(p, max) {
  const img = await bitmap(p), s = Math.min(1, (max * 1.4) / Math.max(p.w, p.h));
  const sw = Math.round(p.w * s), sh = Math.round(p.h * s), sc = cv(sw, sh), sx = sc.getContext('2d');
  sx.drawImage(img, 0, 0, sw, sh);
  const src = sx.getImageData(0, 0, sw, sh).data; free(sc);
  const q = p.quad.map(([x, y]) => [x * s, y * s]), [W, H] = outSize(q, max);
  const d = applyFilter(warp(src, sw, sh, q, W, H), W, H, p.filter);
  const c = cv(W, H); c.getContext('2d').putImageData(new ImageData(d, W, H), 0, 0);
  if (!p.rot) return c;
  const r = p.rot % 180 ? cv(H, W) : cv(W, H), g = r.getContext('2d');
  g.translate(r.width / 2, r.height / 2); g.rotate((p.rot * Math.PI) / 180); g.drawImage(c, -W / 2, -H / 2); free(c);
  return r;
}
async function url(p, key, max) {
  if (!p[key]) { const c = await render(p, max); p[key] = URL.createObjectURL(await toBlob(c, 0.85)); free(c); }
  return p[key];
}
function poly(g, pts, lw) {
  g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath();
  g.fillStyle = 'rgba(61,107,255,.18)'; g.fill(); g.lineWidth = lw; g.strokeStyle = ACC; g.stroke();
}

/* ---------- Navigation ---------- */
const TITLES = { home: 'Scanner', cam: 'Scannen', crop: 'Ecken anpassen', doc: 'Dokument', page: 'Seite bearbeiten' };
function show(v) {
  view = v;
  document.querySelectorAll('main > section').forEach(s => (s.hidden = s.id !== 'v-' + v));
  $('#back').hidden = v === 'home'; $('#title').textContent = TITLES[v];
  if (v !== 'cam') stopCam();
}
$('#back').onclick = () => {
  if (view === 'crop') { if (pending && !pending.isNew) pending.page.quad = pending.orig; pending = null; queue = []; return back(); }
  if (view === 'page' || (view === 'cam' && doc?.pages.length)) return openDoc();
  home();
};
function back() { ret === 'cam' ? startCam() : ret === 'page' ? openPage(curPage) : doc?.pages.length ? openDoc() : home(); }

/* ---------- Start ---------- */
async function home() {
  show('home');
  let list = [];
  try { list = (await idb('readonly', s => s.getAll())).sort((a, b) => b.updated - a.updated); } catch {}
  const ul = $('#docs'); ul.innerHTML = ''; $('#no-docs').hidden = list.length > 0;
  for (const d of list) {
    const li = document.createElement('li');
    li.innerHTML = '<button class="open"><b></b><small></small></button><button class="del" aria-label="Scan löschen">✕</button>';
    li.querySelector('b').textContent = d.name;
    li.querySelector('small').textContent = `${d.pages.length} ${d.pages.length === 1 ? 'Seite' : 'Seiten'}, ${new Date(d.updated).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}`;
    li.querySelector('.open').onclick = () => { doc = { ...d, pages: d.pages.map(fromDb) }; openDoc(); };
    li.querySelector('.del').onclick = async () => {
      if (!confirm(`„${d.name}“ endgültig löschen?`)) return;
      await idb('readwrite', s => s.delete(d.id)); if (doc?.id === d.id) doc = null; home();
    };
    ul.append(li);
  }
}
$('#h-scan').onclick = () => { newDoc(); startCam(); };
$('#h-import').onclick = () => { newDoc(); pick('import'); };

/* ---------- Dateiauswahl ---------- */
function pick(mode, camera) { pickMode = mode; const f = camera ? $('#file-cam') : $('#file'); f.value = ''; f.click(); }
async function onFiles(files) {
  files = [...files]; if (!files.length) return;
  const scan = pickMode === 'scan';
  for (let k = 0; k < files.length; k++) {
    busy(`Bild ${k + 1} von ${files.length} wird geladen …`);
    try {
      const p = await normalize(files[k]);
      if (scan) { p.quad = copyQ(p.auto || full(p)); p.filter = 'auto'; queue.push(p); }
      else { p.quad = full(p); p.filter = 'color'; doc.pages.push(p); }
    } catch (e) { toast(e.message); }
  }
  busy();
  if (scan) { ret = view === 'cam' && stream ? 'cam' : 'doc'; nextCrop(); } else { persist(); openDoc(); }
}
$('#file').onchange = e => onFiles(e.target.files);
$('#file-cam').onchange = e => onFiles(e.target.files);

/* ---------- Kamera ---------- */
async function startCam() {
  show('cam'); $('#c-err').hidden = true; updDone();
  if (!navigator.mediaDevices?.getUserMedia) return camErr('Dieser Browser erlaubt keinen direkten Kamerazugriff (HTTPS erforderlich). Nutze „Systemkamera“ oder „Fotos“.');
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
    if (view !== 'cam') return stopCam();
    const v = $('#video'); v.srcObject = stream; await v.play();
    loop = setInterval(live, 350);
  } catch (e) {
    camErr(e.name === 'NotAllowedError' ? 'Kamerazugriff wurde verweigert. Erlaube ihn in den iOS-Einstellungen unter Safari › Kamera oder nutze „Systemkamera“ bzw. „Fotos“.'
      : e.name === 'NotFoundError' || e.name === 'OverconstrainedError' ? 'Keine Kamera gefunden. Nutze „Fotos“, um Bilder auszuwählen.'
      : 'Die Kamera konnte nicht gestartet werden (' + e.message + ').');
  }
}
function camErr(t) { const el = $('#c-err'); el.textContent = t; el.hidden = false; }
function stopCam() { clearInterval(loop); stream?.getTracks().forEach(t => t.stop()); stream = null; const o = $('#overlay'); o.getContext('2d').clearRect(0, 0, o.width, o.height); }
function updDone() { $('#c-done').textContent = `Fertig (${doc?.pages.length || 0})`; }
function live() {
  const v = $('#video'); if (!v.videoWidth) return;
  const s = 320 / Math.max(v.videoWidth, v.videoHeight), w = Math.round(v.videoWidth * s), h = Math.round(v.videoHeight * s);
  const c = cv(w, h), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(v, 0, 0, w, h);
  const q = detectQuad(x.getImageData(0, 0, w, h).data, w, h); free(c);
  const o = $('#overlay'), dpr = devicePixelRatio || 1; o.width = o.clientWidth * dpr; o.height = o.clientHeight * dpr;
  const g = o.getContext('2d'); g.clearRect(0, 0, o.width, o.height);
  if (!q) return;
  const k = Math.min(o.width / w, o.height / h), ox = (o.width - w * k) / 2, oy = (o.height - h * k) / 2;
  poly(g, q.map(([a, b]) => [ox + a * k, oy + b * k]), 3 * dpr);
}
$('#c-shot').onclick = async () => {
  const v = $('#video'); if (!v.videoWidth) return;
  const c = cv(v.videoWidth, v.videoHeight); c.getContext('2d').drawImage(v, 0, 0);
  $('#c-flash').classList.remove('go'); void $('#c-flash').offsetWidth; $('#c-flash').classList.add('go');
  const b = await toBlob(c, 0.95); free(c);
  pickMode = 'scan'; onFiles([new File([b], 'kamera.jpg', { type: 'image/jpeg' })]);
};
$('#c-gal').onclick = () => pick('scan');
$('#c-sys').onclick = () => pick('scan', true);
$('#c-done').onclick = () => (doc.pages.length ? openDoc() : home());

/* ---------- Ecken anpassen ---------- */
let geo = null, drag = -1, grab = [0, 0];
function nextCrop() {
  if (!queue.length) return back();
  pending = { page: queue.shift(), isNew: true }; show('crop'); requestAnimationFrame(drawCrop);
}
async function drawCrop() {
  if (!pending) return;
  const p = pending.page, img = await bitmap(p), c = $('#crop'), dpr = devicePixelRatio || 1;
  const W = c.clientWidth, H = c.clientHeight; c.width = W * dpr; c.height = H * dpr;
  const k = Math.min((W - 40) / p.w, (H - 40) / p.h); geo = { k, ox: (W - p.w * k) / 2, oy: (H - p.h * k) / 2 };
  const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  g.drawImage(img, geo.ox, geo.oy, p.w * k, p.h * k);
  const pts = p.quad.map(([x, y]) => [geo.ox + x * k, geo.oy + y * k]);
  poly(g, pts, 2.5);
  pts.forEach(([x, y], i) => { g.beginPath(); g.arc(x, y, i === drag ? 16 : 12, 0, 7); g.fillStyle = 'rgba(255,255,255,.55)'; g.fill(); g.lineWidth = 3; g.strokeStyle = ACC; g.stroke(); });
  if (drag >= 0) { // Lupe, damit der Finger die Ecke nicht verdeckt
    const [qx, qy] = p.quad[drag], L = 120, z = 3, R = L / (k * z), lx = pts[drag][0] < W / 2 ? W - L - 12 : 12;
    g.save(); g.beginPath(); g.arc(lx + L / 2, 12 + L / 2, L / 2, 0, 7); g.clip(); g.fillStyle = '#000'; g.fillRect(lx, 12, L, L);
    g.drawImage(img, qx - R / 2, qy - R / 2, R, R, lx, 12, L, L);
    g.strokeStyle = ACC; g.lineWidth = 1.5; g.beginPath(); g.moveTo(lx + L / 2, 12); g.lineTo(lx + L / 2, 12 + L); g.moveTo(lx, 12 + L / 2); g.lineTo(lx + L, 12 + L / 2); g.stroke();
    g.restore(); g.beginPath(); g.arc(lx + L / 2, 12 + L / 2, L / 2, 0, 7); g.lineWidth = 3; g.stroke();
  }
}
const cc = $('#crop');
cc.onpointerdown = e => {
  if (!geo) return; const p = pending.page; let bd = 1e9;
  p.quad.forEach(([x, y], i) => { const d = Math.hypot(geo.ox + x * geo.k - e.offsetX, geo.oy + y * geo.k - e.offsetY); if (d < bd) { bd = d; drag = i; } });
  if (bd > 56) { drag = -1; return; }
  grab = [p.quad[drag][0] - (e.offsetX - geo.ox) / geo.k, p.quad[drag][1] - (e.offsetY - geo.oy) / geo.k];
  cc.setPointerCapture(e.pointerId); drawCrop();
};
cc.onpointermove = e => {
  if (drag < 0) return; const p = pending.page;
  p.quad[drag] = [clamp((e.offsetX - geo.ox) / geo.k + grab[0], 0, p.w), clamp((e.offsetY - geo.oy) / geo.k + grab[1], 0, p.h)];
  drawCrop();
};
cc.onpointerup = cc.onpointercancel = () => { drag = -1; drawCrop(); };
$('#k-auto').onclick = () => { const p = pending.page; if (!p.auto) toast('Kein Dokument erkannt – bitte Ecken manuell setzen.'); p.quad = copyQ(p.auto || full(p)); drawCrop(); };
$('#k-full').onclick = () => { pending.page.quad = full(pending.page); drawCrop(); };
$('#k-ok').onclick = async () => {
  const p = pending.page;
  if (!isConvex(p.quad)) return toast('Die Ecken bilden kein gültiges Viereck. Bitte korrigieren.');
  const isNew = pending.isNew; invalidate(p); if (isNew) doc.pages.push(p);
  pending = null; persist();
  toast(isNew ? `Seite ${doc.pages.length} übernommen` : 'Zuschnitt übernommen');
  nextCrop();
};
window.addEventListener('resize', () => view === 'crop' && drawCrop());

/* ---------- Dokument ---------- */
async function openDoc() {
  show('doc'); $('#d-name').value = doc.name; $('#d-empty').hidden = doc.pages.length > 0; $('#d-pdf').disabled = !doc.pages.length;
  const g = $('#pages'); g.innerHTML = '';
  const els = doc.pages.map((p, i) => {
    const b = document.createElement('button'); b.className = 'thumb';
    b.innerHTML = `<img alt="Seite ${i + 1}"><span>${i + 1}</span>`; b.onclick = () => openPage(i); g.append(b); return b;
  });
  for (let i = 0; i < els.length; i++) { if (view !== 'doc') return; els[i].querySelector('img').src = await url(doc.pages[i], 'thumb', 360); }
}
$('#d-name').oninput = e => { doc.name = e.target.value; };
$('#d-name').onchange = () => persist();
$('#d-scan').onclick = () => startCam();
$('#d-import').onclick = () => pick('import');

/* ---------- Seite ---------- */
async function openPage(i) {
  curPage = i; show('page'); const p = doc.pages[i];
  $('#p-info').textContent = `Seite ${i + 1} von ${doc.pages.length}`;
  $('#p-left').disabled = i === 0; $('#p-right').disabled = i === doc.pages.length - 1;
  document.querySelectorAll('#filters button').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === p.filter));
  $('#p-img').src = ''; $('#p-wait').hidden = false;
  const u = await url(p, 'prev', 1400); if (view === 'page' && curPage === i) { $('#p-img').src = u; $('#p-wait').hidden = true; }
}
function changed(p) { invalidate(p); persist(); openPage(curPage); }
document.querySelectorAll('#filters button').forEach(b => (b.onclick = () => { const p = doc.pages[curPage]; p.filter = b.dataset.f; changed(p); }));
$('#p-rot').onclick = () => { const p = doc.pages[curPage]; p.rot = (p.rot + 90) % 360; changed(p); };
$('#p-crop').onclick = () => { const p = doc.pages[curPage]; ret = 'page'; pending = { page: p, isNew: false, orig: copyQ(p.quad) }; show('crop'); requestAnimationFrame(drawCrop); };
function move(d) { const a = doc.pages, i = curPage; [a[i], a[i + d]] = [a[i + d], a[i]]; curPage += d; persist(); openPage(curPage); }
$('#p-left').onclick = () => move(-1);
$('#p-right').onclick = () => move(1);
$('#p-del').onclick = async () => {
  if (!confirm('Diese Seite entfernen?')) return;
  invalidate(doc.pages[curPage]); doc.pages.splice(curPage, 1); persist(); openDoc();
};

/* ---------- PDF ---------- */
const safeName = s => (s.trim() || 'Scan').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 120);
$('#d-pdf').onclick = async () => {
  if (!doc.pages.length) return;
  const hi = $('#d-q').value === 'hi', imgs = [];
  try {
    for (let i = 0; i < doc.pages.length; i++) {
      busy(`Seite ${i + 1} von ${doc.pages.length} wird verarbeitet …`);
      const c = await render(doc.pages[i], hi ? 2480 : 1654); // ≈ 300 bzw. 200 dpi auf A4
      const b = await toBlob(c, hi ? 0.9 : 0.72);
      imgs.push({ bytes: new Uint8Array(await b.arrayBuffer()), w: c.width, h: c.height }); free(c);
    }
    const pdf = makePdf(imgs, doc.name);
    lastPdf = new File([pdf], safeName(doc.name) + '.pdf', { type: 'application/pdf' });
    $('#s-info').textContent = `${lastPdf.name}, ${(pdf.size / 1048576).toFixed(1).replace('.', ',')} MB`;
    $('#s-share').hidden = !(navigator.canShare && navigator.canShare({ files: [lastPdf] }));
    $('#share').showModal();
  } catch (e) { toast('PDF konnte nicht erstellt werden: ' + e.message); }
  finally { busy(); }
};
$('#s-share').onclick = async () => {
  try { await navigator.share({ files: [lastPdf], title: lastPdf.name }); $('#share').close(); }
  catch (e) { if (e.name !== 'AbortError') toast('Teilen nicht möglich – nutze „Öffnen“.'); }
};
$('#s-dl').onclick = () => {
  const u = URL.createObjectURL(lastPdf);
  // synchron im Klick öffnen, sonst blockiert Safari den neuen Tab
  if (!window.open(u, '_blank')) {
    const a = Object.assign(document.createElement('a'), { href: u, target: '_blank' });
    document.body.append(a); a.click(); a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(u), 300000);
};
$('#s-close').onclick = () => $('#share').close();

/* ---------- Offline-Status ----------
   Die App-Dateien (≈60 KB) werden einmal im Browser-Speicher abgelegt. Beim Start prüft die App nur,
   ob sie noch da sind – iOS kann Website-Speicher löschen (z. B. Privatmodus, Speichermangel, lange Nichtnutzung). */
const APP_FILES = ['./', 'index.html', 'manifest.json', 'app.css', 'app.js', 'vision.js', 'pdf.js', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
let swInfo = 'Der Offline-Speicher wird noch geprüft.';
function status(t, ok, info) { const s = $('#status'); s.textContent = t; s.dataset.ok = ok; if (info) swInfo = info; }
$('#status').onclick = async () => { if ($('#status').dataset.ok !== 'yes' && confirm(swInfo + '\n\nJetzt erneut versuchen?')) checkOffline(true); else if ($('#status').dataset.ok === 'yes') alert(swInfo); };
async function missingFiles() {
  const miss = [];
  for (const f of APP_FILES) if (!(await caches.match(new URL(f, location.href).href, { ignoreSearch: true }))) miss.push(f === './' ? 'Startseite' : f);
  return miss;
}
async function checkOffline(force) {
  const reg = await navigator.serviceWorker.ready;
  let miss = await missingFiles();
  if (miss.length || force) {
    if (!navigator.onLine) return status('Offline nicht gesichert', 'no', 'Die App-Dateien sind auf diesem Gerät nicht (mehr) gespeichert und es besteht keine Internetverbindung. Sobald du online bist, werden sie automatisch gesichert.');
    status('Offline: sichere …', 'no', 'Die App-Dateien werden einmalig für den Offline-Betrieb gesichert.');
    await new Promise(res => {
      const ch = new MessageChannel(); ch.port1.onmessage = res; setTimeout(res, 15000);
      reg.active?.postMessage('fill', [ch.port2]);
    });
    miss = await missingFiles();
  }
  const app = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (!miss.length) return status('Offline bereit', 'yes', 'Alle App-Dateien sind auf diesem Gerät gespeichert. Die App startet und arbeitet auch ohne Internet.' + (app ? '' : '\n\nFür dauerhaften Offline-Betrieb die App über Teilen › „Zum Home-Bildschirm“ installieren.'));
  status('Offline nicht gesichert', 'no', 'Safari hat das Speichern der App-Dateien abgelehnt (' + miss.length + ' von ' + APP_FILES.length + ' fehlen). Häufigste Ursachen: privater Surfmodus, „Alle Cookies blockieren“ in den Safari-Einstellungen oder voller Gerätespeicher. Scannen und PDF funktionieren online trotzdem.');
}
if ('serviceWorker' in navigator && 'caches' in window && isSecureContext) {
  navigator.storage?.persist?.().catch(() => {}); // bittet iOS, den Speicher nicht automatisch zu löschen
  navigator.serviceWorker.register('./sw.js').then(() => checkOffline())
    .catch(e => status('Offline nicht verfügbar', 'no', 'Der Offline-Dienst konnte nicht starten: ' + e.message));
} else status('Offline nicht verfügbar', 'no', 'Offline-Betrieb braucht HTTPS und einen Browser mit Service-Worker-Unterstützung (Safari ab iOS 11.3, nicht im privaten Modus).');

home();
