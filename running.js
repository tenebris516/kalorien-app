// Lauf-Auswertung: reine Berechnungen ohne Anzeige und ohne Netzwerk.
// Tempo = Dauer ÷ Distanz (Sekunden pro km), über mehrere Läufe aus den Summen gerechnet.
// Puls über mehrere Läufe = nach Dauer gewichtetes Mittel, nur aus Läufen mit Pulswert.
// Meter pro Herzschlag = Distanz ÷ (Minuten × Ø Puls), ebenfalls nur aus Läufen mit Pulswert.
(() => {
  'use strict';
  const SIMILAR_M = 1000, MAX_PREV = 3;
  const WARN_PCT = 20, WARN_WEEKS = 4; // Hinweis ab mehr als 20 % über dem Schnitt der 4 Wochen davor (Vorgabe Marvin)
  const TYPES = Object.freeze({ easy: 'locker', long: 'lang', tempo: 'Tempo' });
  const stamp = (a) => a.date + ' ' + (a.time || '');

  // Alle Lauf-Arten von Garmin (running, trail_running, treadmill_running, virtual_run …), neueste zuerst.
  function runsOf(acts) {
    return acts.filter((a) => a.src === 'garmin' && /(^|_)run(ning)?($|_)/.test(a.type) && a.dist > 0 && a.dur > 0)
      .sort((a, b) => stamp(b).localeCompare(stamp(a)) || b.id.localeCompare(a.id));
  }
  function summary(runs) {
    if (!runs.length) return null;
    const sum = (list, f) => list.reduce((x, a) => x + f(a), 0);
    const dist = sum(runs, (a) => a.dist), dur = sum(runs, (a) => a.dur), withHr = runs.filter((a) => a.hr > 0);
    const beats = sum(withHr, (a) => a.hr * a.dur / 60);
    return { n: runs.length, dist, dur, pace: dur / (dist / 1000), longest: Math.max(...runs.map((a) => a.dist)),
      hr: withHr.length ? beats * 60 / sum(withHr, (a) => a.dur) : null,
      mpb: withHr.length ? sum(withHr, (a) => a.dist) / beats : null };
  }
  // Die letzten Einheiten vor dem gewählten Lauf mit ähnlicher Distanz (± 1 km). Hat der Lauf einen Typ, nur gleicher Typ.
  function similarBefore(runs, run, typeOf = () => null) {
    const ty = typeOf(run);
    const i = runs.findIndex((a) => a.id === run.id);
    return i < 0 ? [] : runs.slice(i + 1).filter((a) => Math.abs(a.dist - run.dist) <= SIMILAR_M && (!ty || typeOf(a) === ty)).slice(0, MAX_PREV);
  }
  // Umfang der laufenden Woche gegen den Schnitt der 4 ganzen Wochen davor (Wochen ohne Lauf zählen als 0 km).
  // monday(n) liefert den Montag vor n Wochen. Ohne Läufe in den 4 Wochen gibt es keinen Prozentwert.
  function weekLoad(runs, monday) {
    const now = monday(0), from = monday(WARN_WEEKS);
    const sum = (list) => list.reduce((x, a) => x + a.dist, 0);
    const dist = sum(runs.filter((a) => a.date >= now)), avg = sum(runs.filter((a) => a.date >= from && a.date < now)) / WARN_WEEKS;
    const pct = avg > 0 ? (dist / avg - 1) * 100 : null;
    return { from, dist, avg, pct, warn: pct != null && pct > WARN_PCT + 1e-9 };
  }
  function fmtPace(s) { if (s == null || !Number.isFinite(s)) return '–'; const t = Math.round(s); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; }

  window.Running = Object.freeze({ TYPES, WARN_PCT, runsOf, summary, similarBefore, weekLoad, fmtPace });
})();
