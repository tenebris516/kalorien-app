// Stabi-Training: Programm, Ablauf und Verlauf als reine Berechnungen, ohne Anzeige und ohne Netzwerk.
// Bewusst ohne Kalorien und getrennt von db.sport, damit nichts doppelt mit Garmin gezählt wird
// und die Laufstatistik unberührt bleibt.
(() => {
  'use strict';
  const MAX_EX = 50, MAX_ROUNDS = 3, MAX_LOG = 5000, MAX_AMOUNT = 999, MAX_SECS = 86400;
  const DEFAULT_DAYS = [3, 5]; // wie Date.getDay(): 0 = Sonntag, 3 = Mittwoch, 5 = Freitag
  const DEFAULT_EX = [
    ['Unterarmstütz', 'time', 30, false, 'Körper gerade, Becken nicht durchhängen lassen'],
    ['Seitstütz', 'time', 20, true, 'Hüfte oben halten'],
    ['Dead Bug', 'reps', 8, true, 'Unterer Rücken bleibt am Boden'],
    ['Vierfüßlerstand, Arm und Bein diagonal strecken', 'reps', 8, true, 'Becken ruhig halten'],
    ['Einbeinige Glute Bridge', 'reps', 8, true, 'Becken gerade halten'],
    ['Liegestütze', 'reps', 8, false, 'Rumpf angespannt'],
    ['Einbeiniges Wadenheben', 'reps', 12, true, 'Langsam hoch und runter'],
    ['Einbeinstand', 'time', 30, true, 'Becken gerade, ruhig stehen'],
  ].map(([name, kind, amount, side, hint], i) => ({ id: 'std' + (i + 1), name, kind, amount, side, hint }));
  const STATES = Object.freeze({ done: 'erledigt', skip: 'übersprungen', open: 'nicht gemacht' });

  // ---------- Prüfung gespeicherter und importierter Daten ----------
  const str = (v, max) => (typeof v === 'string' ? v : '').slice(0, max);
  const int = (v, lo, hi, def) => (Number.isInteger(v) && v >= lo && v <= hi ? v : def);
  const secs = (v) => (typeof v === 'number' && v >= 0 ? Math.min(MAX_SECS, v) : 0);
  const state = (v) => (Object.hasOwn(STATES, v) ? v : 'open');
  const cleanId = (v, uid) => (typeof v === 'string' && /^[a-z0-9]{1,40}$/.test(v) ? v : uid());
  function cleanMove(e) {
    if (!e || typeof e !== 'object') return null;
    const name = str(e.name, 100).trim(), amount = int(e.amount, 1, MAX_AMOUNT, null);
    if (!name || amount == null) return null;
    return { name, kind: e.kind === 'time' ? 'time' : 'reps', amount, side: e.side === true, hint: str(e.hint, 300).trim() };
  }
  const cleanExercise = (e, uid) => { const m = cleanMove(e); return m && { id: cleanId(e.id, uid), ...m }; };
  function cleanSession(s, uid, validDate) {
    if (!s || typeof s !== 'object' || !validDate(s.date) || !Array.isArray(s.steps)) return null;
    const rounds = int(s.rounds, 1, MAX_ROUNDS, 1);
    const steps = s.steps.slice(0, MAX_EX * MAX_ROUNDS).filter((x) => x && typeof x === 'object' && str(x.name, 100).trim())
      .map((x) => ({ name: str(x.name, 100).trim(), round: int(x.round, 1, rounds, 1), state: state(x.state) }));
    if (!steps.length) return null;
    return { id: cleanId(s.id, uid), date: s.date, secs: Math.round(secs(s.secs)), rounds, steps, status: s.status === 'full' ? 'full' : 'part', note: str(s.note, 1000) };
  }
  function cleanDraft(d, validDate) {
    if (!d || typeof d !== 'object' || !validDate(d.date) || !Array.isArray(d.steps)) return null;
    const rounds = int(d.rounds, 1, MAX_ROUNDS, 1);
    const steps = d.steps.slice(0, MAX_EX * MAX_ROUNDS).map((x) => { const m = cleanMove(x); return m && { ...m, round: int(x.round, 1, rounds, 1), state: state(x.state) }; }).filter(Boolean);
    if (!steps.length) return null;
    const out = { date: d.date, rounds, steps, pos: int(d.pos, 0, steps.length, 0), secs: secs(d.secs), note: str(d.note, 1000), side: d.side === 1 ? 1 : 0, left: null };
    const cur = steps[out.pos];
    if (cur && cur.kind === 'time' && Array.isArray(d.left) && d.left.length === 2 && d.left.every((x) => typeof x === 'number' && x >= 0 && x <= cur.amount)) out.left = d.left.slice();
    if (!cur || !cur.side) out.side = 0;
    return out;
  }
  function clean(s, uid, validDate) {
    const x = s && typeof s === 'object' ? s : {};
    return {
      days: Array.isArray(x.days) ? [...new Set(x.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))] : DEFAULT_DAYS.slice(),
      rounds: int(x.rounds, 1, MAX_ROUNDS, 2),
      exercises: Array.isArray(x.exercises) ? x.exercises.slice(0, MAX_EX).map((e) => cleanExercise(e, uid)).filter(Boolean) : DEFAULT_EX.map((e) => ({ ...e })),
      log: (Array.isArray(x.log) ? x.log.slice(-MAX_LOG) : []).map((e) => cleanSession(e, uid, validDate)).filter(Boolean),
      draft: cleanDraft(x.draft, validDate),
    };
  }

  // ---------- Ablauf ----------
  // Der Zwischenstand enthält eine Kopie der Übungen. Änderungen am Programm wirken erst beim nächsten Training.
  function newDraft(exercises, rounds, date) {
    const steps = [];
    for (let r = 1; r <= rounds; r++) for (const { name, kind, amount, side, hint } of exercises) steps.push({ name, kind, amount, side, hint, round: r, state: 'open' });
    return { date, rounds, steps, pos: 0, secs: 0, note: '', side: 0, left: null };
  }
  function goTo(d, pos) { d.pos = Math.max(0, Math.min(d.steps.length, pos)); d.side = 0; d.left = null; }
  const count = (steps, st) => steps.filter((s) => s.state === st).length;
  // Vollständig = bis zum Ende durchgegangen, übersprungene Übungen sind erlaubt (Entscheid Marvin). Vorher abgeschlossen = teilweise.
  const statusOf = (steps) => (count(steps, 'open') === 0 && count(steps, 'done') > 0 ? 'full' : 'part');
  function toSession(d, id) {
    return { id, date: d.date, secs: Math.round(d.secs), rounds: d.rounds, steps: d.steps.map(({ name, round, state: st }) => ({ name, round, state: st })), status: statusOf(d.steps), note: d.note.trim() };
  }
  // Durchgänge einer gespeicherten Einheit ändern: weniger = hinten abschneiden, mehr = Übungen aus Durchgang 1 als „nicht gemacht“ ergänzen.
  function withRounds(steps, rounds) {
    const out = steps.filter((s) => s.round <= rounds).map((s) => ({ ...s })), first = steps.filter((s) => s.round === 1);
    for (let r = 2; r <= rounds; r++) if (!out.some((s) => s.round === r)) for (const s of first) out.push({ name: s.name, round: r, state: 'open' });
    return out;
  }
  const amountText = (e) => `${e.amount} ${e.kind === 'time' ? 'Sek.' : 'Wdh.'}${e.side ? ' pro Seite' : ''}`;
  // Einheiten nach Wochen gruppiert, neueste zuerst
  function weeks(log, mondayOf) {
    const map = new Map();
    for (const s of log.slice().reverse().sort((a, b) => b.date.localeCompare(a.date))) { const m = mondayOf(s.date); if (!map.has(m)) map.set(m, []); map.get(m).push(s); }
    return [...map].map(([monday, list]) => ({ monday, list }));
  }

  window.Stabi = Object.freeze({ STATES, MAX_EX, MAX_AMOUNT, clean, cleanExercise, newDraft, goTo, count, statusOf, toSession, withRounds, amountText, weeks });
})();
