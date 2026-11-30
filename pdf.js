// Minimaler PDF-Writer: bettet JPEG-Bilder (DCTDecode) direkt ein – eine A4-Seite pro Bild.
const A4 = [595.28, 841.89];

/** @param {{bytes:Uint8Array,w:number,h:number}[]} imgs @returns {Blob} */
export function makePdf(imgs, title = '') {
  const enc = new TextEncoder(), parts = [], offs = [];
  let len = 0;
  const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (id, s) => { offs[id] = len; put(`${id} 0 obj\n${s}\nendobj\n`); };
  const esc = s => s.replace(/[\\()]/g, '\\$&').replace(/[^\x20-\x7e]/g, '?');
  const N = imgs.length, info = 3 + 3 * N;

  put('%PDF-1.4\n%\u00e2\u00e3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${N} /Kids [${imgs.map((_, i) => `${3 + 3 * i} 0 R`).join(' ')}] >>`);
  imgs.forEach((im, i) => {
    const id = 3 + 3 * i, land = im.w > im.h; // automatische Hoch-/Querformat-Wahl
    const [PW, PH] = land ? [A4[1], A4[0]] : A4;
    const s = Math.min(PW / im.w, PH / im.h), dw = im.w * s, dh = im.h * s;
    const cs = `q ${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${((PW - dw) / 2).toFixed(2)} ${((PH - dh) / 2).toFixed(2)} cm /Im0 Do Q`;
    obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`);
    offs[id + 1] = len;
    put(`${id + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`);
    put(im.bytes); put('\nendstream\nendobj\n');
    obj(id + 2, `<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`);
  });
  obj(info, `<< /Title (${esc(title)}) /Producer (Dokumentenscanner PWA) >>`);
  const x = len;
  put(`xref\n0 ${info + 1}\n0000000000 65535 f \n${offs.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`);
  put(`trailer\n<< /Size ${info + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${x}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
