# Gesundheit

Private Web App (PWA) fürs iPhone: Kalorien- und Makro-Tracker plus Gewicht/BMI.

- Tagebuch: Kalorienring, Mahlzeiten mit kcal, Protein, Fett, Kohlenhydraten, Vortag kopieren, Gewicht des Tages
- Ergebnisse: Kalorien pro Woche/Monat/Jahr, Makro-Verteilung, Gewicht und BMI mit Wochen- und Monatsmitteln
- Sport: Garmin und Footbar, Lauf-Dashboard (`running.js`): Distanz, längster Lauf, Tempo, Ø Puls und Meter pro Herzschlag pro Woche/Monat, Lauftyp (locker, lang, Tempo) von Hand, Vergleich einer Einheit mit den letzten 3 Läufen ähnlicher Distanz (± 1 km) und gleichen Typs, Hinweis ab 20 % über dem Wochenschnitt der letzten 4 Wochen
- Stabi-Training (`stabi.js`) im Bereich Sport: Programm an festen Tagen, Ablauf Übung für Übung mit Countdown, Zwischenstand am selben Tag, Verlauf pro Woche. Ohne Kalorien und getrennt von Garmin und Laufstatistik.
- Erinnerung (`reminder.js`): Push-Mitteilung um 19:00 Uhr an den Stabi-Tagen, verschickt vom eigenen Worker
- Eigene Lebensmittel (pro 100 g / 100 ml / Stück / Portion) und Verlauf
- Offline nutzbar
- Persönliche Anpassung (`calib.js`): vergleicht über 28 Tage gegessene kcal und Gewichtstrend mit dem berechneten Verbrauch und schlägt ab 10 % Abweichung eine Korrektur vor

## Sicherheit

- Keine Passwörter oder Schlüssel im Code. Ernährungs- und Gewichtsdaten verlassen das Gerät nie.
- Sport (Garmin, Footbar) läuft über den eigenen Server-Teil im privaten Repo `gesundheit-worker` (Cloudflare Worker). Garmin- und Footbar-Schlüssel liegen nur dort als Cloudflare-Secrets. Die App schickt nur einen zufälligen Zugangscode (256 Bit), der verschlüsselt im Tresor liegt und in Cloudflare als Secret `APP_TOKEN` hinterlegt ist. Der Worker nimmt nur Anfragen von der GitHub-Pages-Adresse der App an und speichert keine Gesundheitsdaten.
- Für die Erinnerung bekommt der Worker nur die Push-Adresse des Geräts und die gewählten Wochentage (dort verschlüsselt gespeichert), nicht, ob trainiert wurde. Beim Ausschalten oder Löschen aller Daten wird die Push-Anmeldung aufgehoben.
- Antworten des Workers werden wie fremde Daten behandelt (nur erwartete Felder, Zahlen geprüft, Texte escaped). Die Footbar-Anmeldung wird nur geöffnet, wenn die Adresse mit `https://api.footbar.com/oauth/authorize/` beginnt.
- Alle Daten liegen nur lokal und sind mit einem zufälligen Datenschlüssel verschlüsselt (AES-256-GCM). Dieser ist eingepackt mit einem Schlüssel aus dem Passwort (PBKDF2-HMAC-SHA256, 600.000 Durchläufe) und optional mit einem Schlüssel aus Face ID (Passkey mit WebAuthn-PRF, HKDF-SHA256). Passwort, PRF-Ergebnis und Datenschlüssel werden nie gespeichert.
- Automatische Sperre nach 5 Minuten im Hintergrund; Wartezeit nach wiederholten Fehlversuchen.
- Backups sind ebenfalls verschlüsselt. Ohne Passwort sind Daten und Backups nicht wiederherstellbar.
- Content Security Policy: nur eigene Dateien, kein Inline-Script. Erlaubte fremde Verbindungen: `https://world.openfoodfacts.org` und der eigene Worker `https://gesundheit-worker.marvin-haensli.workers.dev` (nur lesen; gesendet werden nur Barcode oder Suchbegriff, ohne Cookies und Referrer). `wasm-unsafe-eval` ist nötig für die lokale Barcode-Erkennung.
- Antworten von Open Food Facts werden als nicht vertrauenswürdig behandelt (nur erwartete Felder, Zahlen geprüft, Texte escaped).
- Alle geladenen und importierten Daten werden geprüft und typisiert; Texte werden vor der Anzeige escaped.

## Lebensmittel und Barcodes

- Scan sucht zuerst in den eigenen Lebensmitteln (offline), dann bei Open Food Facts.
- Unbekannte Barcodes können mit einem ähnlichen Produkt oder eigenen Werten verknüpft und lokal gespeichert werden.
- Daten von Open Food Facts: Open Database License (ODbL), ohne Gewähr.

## Fremdcode

- `vendor/barcode-detector-3.2.6.js` (npm `barcode-detector`, MIT) und `vendor/zxing_reader.wasm` (npm `zxing-wasm` 3.1.9, MIT; basiert auf ZXing-C++, Apache-2.0). SHA-256 der wasm-Datei: `98354cd653ca45dd875673c34ab4b0e995672f3eda758d6ab79a1ed8b77811f1` (entspricht dem im Paket hinterlegten Wert). Lizenzen liegen im Ordner `vendor/`.

## Updates

Nach Änderungen an Dateien die Cache-Version in `sw.js` erhöhen.
