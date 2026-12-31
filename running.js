// Lauf-Auswertung: reine Berechnungen ohne Anzeige und ohne Netzwerk.
// Tempo = Dauer ÷ Distanz (Sekunden pro km), über mehrere Läufe aus den Summen gerechnet.
// Puls über mehrere Läufe = nach Dauer gewichtetes Mittel, nur aus Läufen mit Pulswert.
(() => {
  'use strict';
  const SIMILAR_M = 1000, MAX_PREV = 3;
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
    return { n: runs.length, dist, dur, pace: dur / (dist / 1000),
      hr: withHr.length ? sum(withHr, (a) => a.hr * a.dur) / sum(withHr, (a) => a.dur) : null };
  }
  // Die letzten Einheiten vor dem gewählten Lauf mit ähnlicher Distanz (± 1 km).
  function similarBefore(runs, run) {
    const i = runs.findIndex((a) => a.id === run.id);
    return i < 0 ? [] : runs.slice(i + 1).filter((a) => Math.abs(a.dist - run.dist) <= SIMILAR_M).slice(0, MAX_PREV);
  }
  function fmtPace(s) { if (s == null || !Number.isFinite(s)) return '–'; const t = Math.round(s); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; }

  window.Running = Object.freeze({ runsOf, summary, similarBefore, fmtPace });
})();
