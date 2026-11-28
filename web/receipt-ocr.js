// Lettore scontrini nel telefono: gratis, senza Claude e senza mandare la foto a nessuno.
// Usa Tesseract.js (file in vendor/tesseract, scaricati solo la prima volta che serve).
(function (root) {
  'use strict';

  // ---------- Lettura del testo dalla foto ----------
  let workerP = null;
  let onProgress = null;
  function loadScript(src) {
    return new Promise((res, rej) => {
      if (root.Tesseract) return res();
      const s = document.createElement('script'); s.src = src; s.onload = () => res(); s.onerror = () => rej(new Error('script')); document.head.appendChild(s);
    });
  }
  function getWorker() {
    if (!workerP) workerP = (async () => {
      const base = new URL('vendor/tesseract/', location.href).href;
      await loadScript(base + 'tesseract.min.js');
      const w = await root.Tesseract.createWorker('ita', 1, {
        workerPath: base + 'worker.min.js', corePath: base + 'core', langPath: base + 'lang',
        logger: m => { if (onProgress) try { onProgress(m); } catch (e) {} },
      });
      await w.setParameters({ preserve_interword_spaces: '1', user_defined_dpi: '300' });
      return w;
    })().catch(e => { workerP = null; throw e; });
    return workerP;
  }
  // Foto in bianco e nero, più contrastata e di dimensione giusta: il lettore sbaglia meno
  async function prepare(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
      const w0 = img.naturalWidth || 1, h0 = img.naturalHeight || 1;
      const k = Math.min(2.2, 1800 / Math.max(w0, h0) * (Math.max(w0, h0) / Math.min(w0, h0) > 2 ? 1.4 : 1));
      const c = document.createElement('canvas'); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
      const g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
      const im = g.getImageData(0, 0, c.width, c.height); const d = im.data;
      const hist = new Uint32Array(256);
      for (let i = 0; i < d.length; i += 4) { const v = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0; d[i] = v; hist[v]++; }
      const n = d.length / 4; let lo = 0, hi = 255, acc = 0;
      for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > n * 0.02) { lo = v; break; } }
      acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > n * 0.02) { hi = v; break; } }
      const span = Math.max(30, hi - lo);
      for (let i = 0; i < d.length; i += 4) { const v = Math.max(0, Math.min(255, (d[i] - lo) * 255 / span)); d[i] = d[i + 1] = d[i + 2] = v; }
      g.putImageData(im, 0, 0);
      return c;
    } finally { URL.revokeObjectURL(url); }
  }
  async function read(file, progress) {
    onProgress = progress || null;
    const w = await getWorker();
    const src = await prepare(file).catch(() => file);
    const r = await w.recognize(src);
    onProgress = null;
    return (r && r.data && r.data.text) || '';
  }

  // ---------- Dal testo ai dati della spesa ----------
  const AMT = /(?:^|[^\d,.])(\d{1,3}(?:[.'\s]\d{3})*|\d+)\s?[,.]\s?(\d{2})(?![\d])/g;
  function amounts(line) {
    const out = []; let m; AMT.lastIndex = 0;
    while ((m = AMT.exec(line))) { const v = parseFloat(m[1].replace(/[.'\s]/g, '') + '.' + m[2]); if (isFinite(v) && v > 0 && v < 100000) out.push(v); }
    return out;
  }
  const up = s => s.toUpperCase().replace(/0(?=[A-Z])/g, 'O');
  function findTotal(lines) {
    const NOT = /IVA|IMPOSTA|SUBTOT|SUB TOT|SCONT|IMPONIBILE|PARZIALE|NETTO|PEZZI|ARTICOL|N\.?\s?PZ|PUNTI|RESTO|RISPARMI/;
    let best = null;
    lines.forEach((l, i) => {
      const U = up(l); let score = 0;
      if (/TOTALE\s*(COMPLESSIVO|EURO|EUR|DA PAGARE|DOCUMENTO)/.test(U)) score = 5;
      else if (/\bTOTALE\b|\bTOTAL\b|\bTOT\b\.?/.test(U)) score = 4;
      else if (/IMPORTO PAGATO|DA PAGARE|PAGATO|PAGAMENTO ELETTRONICO|IMPORTO/.test(U)) score = 2;
      if (!score || (NOT.test(U) && score < 5)) return;
      let a = amounts(l); if (!a.length && lines[i + 1]) a = amounts(lines[i + 1]);
      if (!a.length) return;
      const v = a[a.length - 1];
      if (!best || score > best.score) best = { v, score };
    });
    if (best) return best.v;
    // Nessuna scritta "totale": prendo l'importo più alto, escluse le righe di contanti dati e resto
    let max = 0;
    lines.forEach(l => { const U = up(l); if (/CONTANT|RESTO|RICEVUT|IVA|P\.?\s?IVA|TEL|CODICE|C\.F/.test(U)) return; amounts(l).forEach(v => { if (v > max && v < 10000) max = v; }); });
    return max || null;
  }
  function findDate(text, today) {
    const re = /(\d{1,2})\s?[\/\-.]\s?(\d{1,2})\s?[\/\-.]\s?(\d{4}|\d{2})(?!\d)/g; let m;
    while ((m = re.exec(text))) {
      let [, d, mo, y] = m; d = +d; mo = +mo; y = +y; if (y < 100) y += 2000;
      if (d < 1 || d > 31 || mo < 1 || mo > 12 || y < 2000) continue;
      const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (!today || iso <= today) return iso;
    }
    return null;
  }
  const SKIP = /DOCUMENTO|COMMERCIALE|SCONTRINO|FISCALE|NON FISCALE|P\.?\s?IVA|PARTITA|C\.?\s?F\.?\b|CODICE|\bVIA\b|VIALE|PIAZZA|CORSO|\bTEL|FAX|WWW|HTTP|@|CASSA|CASSIERE|OPERATORE|\bRT\b|MATRICOLA|BENVENUT|GRAZIE|ARRIVEDERCI|DESCRIZIONE|PREZZO|VENDITA|EURO\b|\bEUR\b|\bCAP\b|\d{5}/;
  const LEGAL = /\b(S\.?\s?R\.?\s?L\.?\s?S?|S\.?\s?P\.?\s?A\.?|S\.?\s?N\.?\s?C\.?|S\.?\s?A\.?\s?S\.?|S\.?\s?S\.?|SOC\.?\s?COOP\.?|COOP\.?\s?A\s?R\.?\s?L\.?|DI [A-Z]+ [A-Z]+ & C\.?|& C\.?|E C\.)\s*$/i;
  const titleCase = s => s.toLowerCase().replace(/(^|[\s'’\-])([a-zà-ù])/g, (m, a, b) => a + b.toUpperCase());
  function findShop(lines, known) {
    const T = ' ' + lines.join(' ').toLowerCase().replace(/[^a-z0-9à-ù]+/g, ' ') + ' ';
    const hit = (known || []).filter(n => n && n.replace(/[^a-z0-9à-ù]/gi, '').length >= 3)
      .map(n => [n, ' ' + n.toLowerCase().replace(/[^a-z0-9à-ù]+/g, ' ').trim() + ' '])
      .filter(([, k]) => T.includes(k)).sort((a, b) => b[1].length - a[1].length)[0];
    if (hit) return hit[0];
    for (const l of lines.slice(0, 8)) {
      const U = up(l); if (SKIP.test(U)) continue;
      const letters = (l.match(/[A-Za-zÀ-ù]/g) || []).length;
      if (letters < 3 || letters / l.replace(/\s/g, '').length < 0.6) continue;
      let n = l.replace(/[^A-Za-zÀ-ù0-9'’&.\- ]/g, ' ').replace(/\s+/g, ' ').trim();
      for (let k = 0; k < 2; k++) n = n.replace(LEGAL, '').trim();
      n = n.replace(/[.\-&]+$/, '').trim();
      if (n.length >= 3) return titleCase(n).slice(0, 60);
    }
    return '';
  }
  function parse(text, opts) {
    opts = opts || {};
    const lines = String(text || '').split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim()).filter(l => l.length > 1);
    const U = up(lines.join('\n'));
    const totale = findTotal(lines);
    if (!totale) return { ok: false, text };
    const card = (U.match(/[*X#]{3,}\s?(\d{4})\b/) || [])[1] || null;
    const pagamento = /ELETTRONIC|CARTA|BANCOMAT|\bPOS\b|VISA|MASTERCARD|MAESTRO|APPLE ?PAY|GOOGLE ?PAY|CONTACTLESS|AUTORIZZ/.test(U) || card ? 'carta' : /CONTANT/.test(U) ? 'contanti' : null;
    return { ok: true, negozio: findShop(lines, opts.known), totale, data: findDate(lines.join('\n'), opts.today), pagamento, carta: card, categoria: null, text };
  }

  root.ReceiptOCR = { read, parse };
  if (typeof module !== 'undefined') module.exports = { parse };
})(typeof window !== 'undefined' ? window : globalThis);
