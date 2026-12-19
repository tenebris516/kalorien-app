// Verschlüsselung der lokalen Daten mit der Web Crypto API des Browsers.
//
// Aufbau (Format v2):
// - Die Daten sind mit einem zufälligen Datenschlüssel (AES-256-GCM, neuer IV bei jedem Speichern) verschlüsselt.
// - Der Datenschlüssel liegt nur "eingepackt" im Speicher:
//     pw: eingepackt mit einem Schlüssel aus dem Passwort (PBKDF2-HMAC-SHA256, 600.000 Durchläufe, zufälliges Salt)
//     pk: optional eingepackt mit einem Schlüssel aus Face ID / Passkey (WebAuthn-PRF-Ergebnis -> HKDF-SHA256)
// - Passwort, PRF-Ergebnis und Datenschlüssel werden nie gespeichert; der Datenschlüssel liegt nur im Arbeitsspeicher.
// Format v1 (Daten direkt mit dem Passwortschlüssel verschlüsselt) wird beim Entsperren gelesen und auf v2 umgestellt.
(() => {
  'use strict';
  const ITER = 600000;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = (buf) => { let s = ''; new Uint8Array(buf).forEach((b) => { s += String.fromCharCode(b); }); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
  const isB64 = (s, max = 30000000) => typeof s === 'string' && s.length <= max && /^[A-Za-z0-9+/]*={0,2}$/.test(s);

  async function pwKek(password, salt, iter) {
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function prfKek(prf, salt) {
    const base = await crypto.subtle.importKey('raw', prf, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('gesundheit-app passkey v1') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function aesEnc(key, bytes) { const iv = rnd(12); return { iv: b64(iv), ct: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes)) }; }
  async function aesDec(key, blk) { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blk.iv) }, key, unb64(blk.ct))); }
  // Datenschlüssel nur als Rohbytes im Speicher halten, damit er neu eingepackt werden kann (Passwortwechsel, Face ID).
  const importDek = (raw) => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);

  async function wrapPw(raw, password) {
    const salt = rnd(16);
    return { kdf: 'PBKDF2-SHA256', iter: ITER, salt: b64(salt), ...(await aesEnc(await pwKek(password, salt, ITER), raw)) };
  }
  async function makeK(raw, pw, pk) { return { raw, dek: await importDek(raw), pw, pk: pk || null }; }

  // Neues Schlüsselset mit Passwort
  async function newKey(password) { const raw = rnd(32); return makeK(raw, await wrapPw(raw, password)); }
  // Passwort ändern: Datenschlüssel bleibt, Face ID bleibt gültig
  async function setPassword(k, password) { k.pw = await wrapPw(k.raw, password); return k; }
  // Face ID hinzufügen / entfernen
  async function setPasskey(k, prf, credId, prfSalt) {
    const hk = rnd(16);
    k.pk = { cred: credId, prfSalt, hkdfSalt: b64(hk), ...(await aesEnc(await prfKek(prf, hk), k.raw)) };
    return k;
  }
  function clearPasskey(k) { k.pk = null; return k; }

  async function seal(k, obj) {
    const body = await aesEnc(k.dek, enc.encode(JSON.stringify(obj)));
    const out = { app: 'gesundheit', v: 2, pw: k.pw, iv: body.iv, ct: body.ct };
    if (k.pk) out.pk = k.pk;
    return out;
  }

  const okBlk = (b) => !!b && typeof b === 'object' && isB64(b.iv, 64) && isB64(b.ct);
  function isVault(x) {
    if (!x || typeof x !== 'object' || x.app !== 'gesundheit') return false;
    if (x.v === 1) return isB64(x.salt, 64) && okBlk(x) && Number.isInteger(x.iter) && x.iter >= 100000 && x.iter <= 10000000;
    if (x.v !== 2 || !okBlk(x) || !okBlk(x.pw) || !isB64(x.pw.salt, 64) || !Number.isInteger(x.pw.iter) || x.pw.iter < 100000 || x.pw.iter > 10000000) return false;
    if (x.pk != null && !(okBlk(x.pk) && isB64(x.pk.cred, 2000) && isB64(x.pk.prfSalt, 64) && isB64(x.pk.hkdfSalt, 64))) return false;
    return true;
  }
  const hasPasskey = (x) => isVault(x) && x.v === 2 && !!x.pk;

  // Mit Passwort öffnen. Wirft einen Fehler bei falschem Passwort oder manipulierten Daten (GCM prüft die Integrität).
  async function open(vault, password) {
    if (!isVault(vault)) throw new Error('format');
    if (vault.v === 1) { // altes Format -> neuer Datenschlüssel
      const key = await pwKek(password, unb64(vault.salt), vault.iter);
      const data = JSON.parse(dec.decode(await aesDec(key, vault)));
      return { k: await newKey(password), data, upgraded: true };
    }
    const raw = await aesDec(await pwKek(password, unb64(vault.pw.salt), vault.pw.iter), vault.pw);
    const k = await makeK(raw, vault.pw, vault.pk);
    return { k, data: JSON.parse(dec.decode(await aesDec(k.dek, vault))) };
  }
  // Mit Face ID (PRF-Ergebnis) öffnen
  async function openWithPrf(vault, prf) {
    if (!hasPasskey(vault)) throw new Error('format');
    const raw = await aesDec(await prfKek(prf, unb64(vault.pk.hkdfSalt)), vault.pk);
    const k = await makeK(raw, vault.pw, vault.pk);
    return { k, data: JSON.parse(dec.decode(await aesDec(k.dek, vault))) };
  }

  window.Vault = Object.freeze({ newKey, setPassword, setPasskey, clearPasskey, seal, open, openWithPrf, isVault, hasPasskey, b64, unb64, rnd });
})();
