// Verschlüsselung der lokalen Daten mit der Web Crypto API des Browsers.
// Schlüssel: PBKDF2-HMAC-SHA256 (600.000 Durchläufe, zufälliges Salt) aus dem Passwort.
// Daten: AES-256-GCM mit neuem zufälligem IV bei jedem Speichern.
// Das Passwort und der Schlüssel werden nie gespeichert; der Schlüssel liegt nur im Arbeitsspeicher.
(() => {
  'use strict';
  const ITER = 600000;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = (buf) => { let s = ''; new Uint8Array(buf).forEach((b) => { s += String.fromCharCode(b); }); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  async function deriveKey(password, salt, iter) {
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  // Ein "Tresor" ist ein JSON-Objekt: { app, v, kdf, iter, salt, iv, ct } (alles Base64, nichts im Klartext)
  async function newKey(password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    return { key: await deriveKey(password, salt, ITER), salt: b64(salt), iter: ITER };
  }
  async function seal(k, obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k.key, enc.encode(JSON.stringify(obj)));
    return { app: 'gesundheit', v: 1, kdf: 'PBKDF2-SHA256', iter: k.iter, salt: k.salt, iv: b64(iv), ct: b64(ct) };
  }
  function isVault(x) {
    return !!x && typeof x === 'object' && x.app === 'gesundheit' && x.v === 1 && typeof x.salt === 'string' &&
      typeof x.iv === 'string' && typeof x.ct === 'string' && Number.isInteger(x.iter) && x.iter >= 100000 && x.iter <= 10000000;
  }
  // Wirft einen Fehler bei falschem Passwort oder manipulierten Daten (GCM prüft die Integrität).
  async function open(vault, password) {
    if (!isVault(vault)) throw new Error('format');
    const k = { key: await deriveKey(password, unb64(vault.salt), vault.iter), salt: vault.salt, iter: vault.iter };
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(vault.iv) }, k.key, unb64(vault.ct));
    return { k, data: JSON.parse(dec.decode(pt)) };
  }

  window.Vault = Object.freeze({ newKey, seal, open, isVault });
})();
