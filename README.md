# Kalorien

Privater Kalorien- und Makro-Tracker als Web App (PWA) fürs iPhone.

- Mahlzeiten mit kcal, Protein, Fett und Kohlenhydraten erfassen
- Tages- und Mahlzeitensummen, optionale Tagesziele
- Vortag (ganz oder einzelne Mahlzeit) kopieren
- Eigene Lebensmittel (pro 100 g / 100 ml / Stück / Portion) und Verlauf
- Offline nutzbar, Daten nur lokal auf dem Gerät (localStorage), Export/Import als JSON

## Sicherheit

- Keine Server, keine Konten, keine Passwörter oder API-Schlüssel im Code.
- Content Security Policy: Die App lädt nur eigene Dateien und baut keine Verbindungen zu fremden Servern auf.
- Gespeicherte und importierte Daten werden beim Laden geprüft und typisiert; alle Texte werden vor der Anzeige escaped.

## Updates

Nach Änderungen an Dateien die Cache-Version in `sw.js` erhöhen.
