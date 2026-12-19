// Face ID über einen Passkey (WebAuthn) mit PRF-Erweiterung.
// Der Passkey liegt im iCloud-Schlüsselbund und gibt nach erfolgreicher Face-ID-Prüfung ein geheimes,
// gerätegebundenes PRF-Ergebnis heraus. Daraus wird der Schlüssel abgeleitet, der den Datenschlüssel einpackt.
// Es gibt keinen Server: Challenge und Signatur werden nicht ausgewertet; die Sicherheit beruht allein darauf,
// dass nur der Passkey nach Face ID das PRF-Ergebnis liefern kann.
(() => {
  'use strict';
  const { b64, unb64, rnd } = window.Vault;

  async function supported() {
    try {
      return !!(window.PublicKeyCredential && PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable &&
        await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
    } catch (e) { return false; }
  }

  const prfOf = (cred) => {
    const ext = cred && cred.getClientExtensionResults ? cred.getClientExtensionResults() : {};
    const first = ext.prf && ext.prf.results && ext.prf.results.first;
    return first ? new Uint8Array(first) : null;
  };

  async function getPrf(credB64, saltB64) {
    const cred = await navigator.credentials.get({ publicKey: {
      challenge: rnd(32), rpId: location.hostname, timeout: 60000, userVerification: 'required',
      allowCredentials: [{ type: 'public-key', id: unb64(credB64) }],
      extensions: { prf: { eval: { first: unb64(saltB64) } } },
    } });
    const prf = prfOf(cred);
    if (!prf || prf.length < 32) throw new Error('noprf');
    return prf;
  }

  // Neuen Passkey anlegen und das PRF-Ergebnis holen
  async function register() {
    const salt = rnd(32);
    const cred = await navigator.credentials.create({ publicKey: {
      rp: { name: 'Gesundheit', id: location.hostname },
      user: { id: rnd(16), name: 'Gesundheit-App', displayName: 'Gesundheit-App' },
      challenge: rnd(32), timeout: 60000, attestation: 'none',
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' },
      extensions: { prf: { eval: { first: salt } } },
    } });
    const ext = cred.getClientExtensionResults ? cred.getClientExtensionResults() : {};
    if (!ext.prf || ext.prf.enabled === false) throw new Error('noprf');
    const credId = b64(cred.rawId), saltB64 = b64(salt);
    // Manche Geräte liefern das Ergebnis schon beim Anlegen, sonst einmal abfragen
    const prf = prfOf(cred) || await getPrf(credId, saltB64);
    return { prf, credId, salt: saltB64 };
  }

  window.Passkey = Object.freeze({ supported, register, getPrf });
})();
