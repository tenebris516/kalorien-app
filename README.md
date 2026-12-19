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
- Content Security Policy: nur eigene Dateien, keine Verbindungen zu fremden Servern, kein Inline-Script.
- Alle geladenen und importierten Daten werden geprüft und typisiert; Texte werden vor der Anzeige escaped.

## Updates

Nach Änderungen an Dateien die Cache-Version in `sw.js` erhöhen.
