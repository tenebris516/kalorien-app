// Push-Erinnerung ans Stabi-Training (Web Push). Geht auf dem iPhone nur in der App vom Home-Bildschirm.
// Den Versand übernimmt der eigene Worker. Er bekommt nur die Push-Adresse dieses Geräts und die Wochentage.
(() => {
  'use strict';
  const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  // Öffentlicher Schlüssel des Workers: P-256-Punkt, 65 Byte als base64url
  const validKey = (k) => typeof k === 'string' && /^[A-Za-z0-9_-]{87}$/.test(k);

  // Aktive Anmeldung dieses Geräts oder null
  async function current() {
    if (!supported() || Notification.permission !== 'granted') return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? reg.pushManager.getSubscription() : null;
  }
  async function subscribe(publicKey) {
    const reg = await navigator.serviceWorker.ready, k = bytes(publicKey);
    const old = await reg.pushManager.getSubscription();
    if (old) {
      if (old.options.applicationServerKey && same(new Uint8Array(old.options.applicationServerKey), k)) return old;
      await old.unsubscribe(); // gehört zu einem früheren Schlüssel
    }
    return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: k });
  }
  // Danach lehnt Apple weitere Mitteilungen ab, und der Worker löscht die Adresse beim nächsten Versuch.
  async function drop() { try { const s = await current(); if (s) await s.unsubscribe(); } catch (e) { /* nichts angemeldet */ } }
  const payload = (sub, days) => { const j = sub.toJSON(); return { endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth }, days: [...days].sort() }; };
  const clean = (o) => {
    const r = o && typeof o === 'object' ? o : {};
    return { on: r.on === true, sig: typeof r.sig === 'string' ? r.sig.slice(0, 1200) : '', at: typeof r.at === 'number' && isFinite(r.at) ? r.at : 0 };
  };
  window.Reminder = Object.freeze({ supported, validKey, current, subscribe, drop, payload, clean });
})();
