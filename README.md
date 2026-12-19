# Gesundheit

Private Web App (PWA) fürs iPhone: Kalorien- und Makro-Tracker plus Gewicht/BMI.

- Tagebuch: Kalorienring, Mahlzeiten mit kcal, Protein, Fett, Kohlenhydraten, Vortag kopieren, Gewicht des Tages
- Ergebnisse: Kalorien pro Woche/Monat/Jahr, Makro-Verteilung, Gewicht und BMI mit Wochen- und Monatsmitteln
- Eigene Lebensmittel (pro 100 g / 100 ml / Stück / Portion) und Verlauf
- Offline nutzbar

## Sicherheit

- Keine Server, keine Konten, keine Passwörter oder Schlüssel im Code. Daten verlassen das Gerät nie.
- Alle Daten liegen nur lokal und sind verschlüsselt: AES-256-GCM, Schlüssel per PBKDF2-HMAC-SHA256 mit 600.000 Durchläufen aus dem Passwort des Nutzers. Das Passwort wird nicht gespeichert.
- Automatische Sperre nach 5 Minuten im Hintergrund; Wartezeit nach wiederholten Fehlversuchen.
- Backups sind ebenfalls verschlüsselt. Ohne Passwort sind Daten und Backups nicht wiederherstellbar.
- Content Security Policy: nur eigene Dateien, kein Inline-Script. Einzige erlaubte fremde Verbindung: `https://world.openfoodfacts.org` (nur lesen; gesendet werden nur Barcode oder Suchbegriff, ohne Cookies und Referrer). `wasm-unsafe-eval` ist nötig für die lokale Barcode-Erkennung.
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
