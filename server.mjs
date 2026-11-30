// Kleiner lokaler Testserver ohne Abhängigkeiten: node server.mjs [port]
import http from 'node:http'; import fs from 'node:fs/promises'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.dirname(fileURLToPath(import.meta.url)), port = +process.argv[2] || 8080;
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/manifest+json', '.png': 'image/png', '.md': 'text/markdown' };
http.createServer(async (q, r) => {
  let p = path.normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
  if (!p || p.endsWith('/')) p += 'index.html';
  const f = path.join(root, p);
  if (!f.startsWith(root)) { r.writeHead(403).end(); return; }
  try { const b = await fs.readFile(f); r.writeHead(200, { 'Content-Type': (T[path.extname(f)] || 'application/octet-stream') + '; charset=utf-8', 'Cache-Control': 'no-cache' }).end(b); }
  catch { r.writeHead(404).end('Nicht gefunden'); }
}).listen(port, () => console.log(`Scanner läuft auf http://localhost:${port}`));
