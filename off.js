// Open Food Facts (nur lesen) und Barcode-Scanner.
// - Es werden nur Barcode bzw. Suchbegriff an world.openfoodfacts.org gesendet, ohne Cookies und ohne Referrer.
// - Antworten gelten als nicht vertrauenswürdig: nur erwartete Felder, Zahlen geprüft, Texte gekürzt.
// - Barcode-Erkennung läuft lokal (eingebaute BarcodeDetector-API oder mitgelieferte ZXing-WebAssembly).
(() => {
  'use strict';
  const BASE = 'https://world.openfoodfacts.org';
  const FIELDS = 'code,product_name,product_name_de,generic_name_de,brands,quantity,nutriments';
  const CODE_RE = /^\d{8,14}$/;
  const SEARCH_GAP_MS = 6500; // Open Food Facts erlaubt 10 Suchen pro Minute
  let lastSearch = 0;

  const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
  const nz = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n < 100000 ? Math.round(n * 10) / 10 : null; };

  function mapProduct(p) {
    if (!p || typeof p !== 'object') return null;
    const n = p.nutriments && typeof p.nutriments === 'object' ? p.nutriments : {};
    let kcal = nz(n['energy-kcal_100g']);
    if (kcal == null && nz(n.energy_100g) != null) kcal = Math.round(nz(n.energy_100g) / 4.184); // kJ -> kcal
    const name = str(p.product_name_de, 150) || str(p.product_name, 150) || str(p.generic_name_de, 150);
    const brand = str(p.brands, 60).split(',')[0].trim();
    const qty = str(p.quantity, 30);
    const full = [name, brand && !name.toLowerCase().includes(brand.toLowerCase()) ? brand : '', qty].filter(Boolean).join(', ');
    return {
      code: CODE_RE.test(String(p.code)) ? String(p.code) : null,
      name: full.slice(0, 200),
      base: '100g', // OFF liefert Nährwerte als *_100g; ob die Packung pro 100 ml angibt, ist nicht sicher erkennbar
      kcal, p: nz(n.proteins_100g), f: nz(n.fat_100g), c: nz(n.carbohydrates_100g),
    };
  }

  async function getJson(url) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 12000);
    try {
      const r = await fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: ctl.signal, headers: { Accept: 'application/json' } });
      if (r.status === 404) return null;
      if (r.status === 429 || r.status === 503) throw new Error('busy');
      if (!r.ok) throw new Error('http');
      const text = await r.text();
      if (text.length > 3_000_000) throw new Error('big');
      return JSON.parse(text);
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('timeout');
      if (['busy', 'http', 'big'].includes(e.message)) throw e;
      throw new Error(navigator.onLine === false ? 'offline' : 'network');
    } finally { clearTimeout(t); }
  }

  async function byBarcode(code) {
    if (!CODE_RE.test(code)) throw new Error('code');
    const d = await getJson(`${BASE}/api/v2/product/${code}.json?fields=${FIELDS}`);
    if (!d || d.status !== 1 || !d.product) return null;
    const m = mapProduct({ ...d.product, code });
    return m && m.name ? m : null;
  }

  function searchWait() { return Math.max(0, lastSearch + SEARCH_GAP_MS - Date.now()); }
  async function search(q) {
    q = str(q, 100); if (q.length < 2) throw new Error('short');
    if (searchWait() > 0) throw new Error('wait');
    lastSearch = Date.now();
    const u = `${BASE}/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=25&fields=${FIELDS}`;
    const d = await getJson(u);
    const list = d && Array.isArray(d.products) ? d.products.slice(0, 25) : [];
    return list.map(mapProduct).filter((p) => p && p.name);
  }

  // ---------- Scanner ----------
  let stream = null, timer = null, detector = null;
  async function getDetector() {
    if (detector) return detector;
    const formats = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
    if ('BarcodeDetector' in window) {
      try { const f = await window.BarcodeDetector.getSupportedFormats(); if (formats.some((x) => f.includes(x))) { detector = new window.BarcodeDetector({ formats }); return detector; } } catch (e) {}
    }
    const api = window.BarcodeDetectionAPI;
    api.prepareZXingModule({ overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? new URL('vendor/zxing_reader.wasm', location.href).href : prefix + path) }, fireImmediately: true });
    detector = new api.BarcodeDetector({ formats });
    return detector;
  }
  async function start(video, onCode, onStatus) {
    stop();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('nocam');
    const det = await getDetector();
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    video.srcObject = stream; await video.play();
    onStatus('Halte den Barcode in den Rahmen.');
    let busy = false, last = '', hits = 0;
    timer = setInterval(async () => {
      if (busy || !stream || video.readyState < 2) return;
      busy = true;
      try {
        const res = await det.detect(video);
        const code = res && res[0] && String(res[0].rawValue || '');
        if (CODE_RE.test(code)) {
          hits = code === last ? hits + 1 : 1; last = code;
          if (hits >= 2) { stop(); onCode(code); } // zweimal gleich gelesen = sicherer
        }
      } catch (e) {} finally { busy = false; }
    }, 200);
  }
  function stop() {
    clearInterval(timer); timer = null;
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  }

  window.Off = Object.freeze({ byBarcode, search, searchWait, CODE_RE });
  window.Scanner = Object.freeze({ start, stop });
})();
