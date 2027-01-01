// Verbindung zum eigenen Server-Teil (Cloudflare Worker), der Garmin und Footbar abfragt.
// Die App selbst kennt keine Garmin- oder Footbar-Schlüssel. Sie schickt nur den eigenen
// Zugangscode an den Worker. Alle Antworten gelten als nicht vertrauenswürdig: Es werden nur
// erwartete Felder übernommen, Zahlen geprüft und Texte begrenzt (Anzeige immer escaped).
(() => {
  'use strict';
  const WORKER = 'https://gesundheit-worker.marvin-haensli.workers.dev';
  const FOOTBAR_AUTH_PREFIX = 'https://api.footbar.com/oauth/authorize/';
  const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  function newToken() {
    const b = crypto.getRandomValues(new Uint8Array(32));
    let s = ''; b.forEach((x) => { s += String.fromCharCode(x); });
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  async function call(path, token, method = 'GET', body = null) {
    if (!TOKEN_RE.test(token || '')) return { ok: false, status: 0, error: 'no_token' };
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 25000);
    try {
      const res = await fetch(WORKER + path, {
        method, signal: ctl.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      let data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      return { ok: res.ok, status: res.status, data, error: data && typeof data.error === 'string' ? data.error.slice(0, 60) : null };
    } catch (e) {
      return { ok: false, status: 0, error: e.name === 'AbortError' ? 'timeout' : 'network' };
    } finally { clearTimeout(t); }
  }

  // ---------- Prüfen und Zuschneiden ----------
  const n = (v, max = 1e7) => { const x = Number(v); return Number.isFinite(x) && x >= 0 && x <= max ? x : null; };
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const date = (v) => { const s = str(v, 30).slice(0, 10); return DATE_RE.test(s) ? s : null; };
  const time = (v) => { const m = /\d{2}:\d{2}/.exec(str(v, 30).slice(10)); return m ? m[0] : ''; };
  const key = (v) => str(v, 40).replace(/[^a-z0-9_]/gi, '');

  function garminActivity(a) {
    if (!a || typeof a !== 'object') return null;
    const id = n(a.activityId, 1e15), d = date(a.startTimeLocal);
    if (id == null || !d) return null;
    return { id: 'g' + id, src: 'garmin', date: d, time: time(a.startTimeLocal), name: str(a.activityName, 80),
      type: key(a.activityType && a.activityType.typeKey), dur: n(a.duration, 1e6), dist: n(a.distance, 1e7),
      kcal: n(a.calories, 50000), hr: n(a.averageHR, 300), maxHr: n(a.maxHR, 300) };
  }
  function footbarSession(s, det) {
    if (!s || typeof s !== 'object') return null;
    const id = str(String(s.id ?? ''), 64);
    // Zeitangabe mit Zeitzone (z. B. ...Z) in lokale Zeit umrechnen, sonst wie geliefert übernehmen.
    const raw = str(s.start_date, 40), dt = /T.*(Z|[+-]\d{2}:?\d{2})$/.test(raw) ? new Date(raw) : null;
    const local = dt && !isNaN(dt) ? new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().replace('T', ' ') : raw.replace('T', ' ');
    const d = date(local);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !d) return null;
    const x = det && typeof det === 'object' ? det : {};
    return { id: 'f' + id, fid: id, src: 'footbar', date: d, time: time(local),
      type: key(s.match_type) || 'football', dur: n(s.duration ?? x.duration, 1e6), load: n(s.footbar_load ?? x.footbar_load, 1e5),
      rpe: n(s.rpe ?? x.rpe, 10), detail: !!det, dist: n(x.distance, 1e6), playing: n(x.playing_time, 1e6),
      sprints: n(x.sprint_count, 1e4), sprintSpeed: n(x.sprint_speed, 20), balls: n(x.balls_played, 1e4),
      passes: n(x.pass_count, 1e4), shots: n(x.shot_count, 1e4) };
  }
  function garminDaily(d) {
    if (!d || typeof d !== 'object') return null;
    const day = date(d.calendarDate); if (!day) return null;
    const m = d.movement || {}, c = d.calories || {}, h = d.heartRate || {}, s = d.stress || {}, b = d.bodyBattery || {};
    return { date: day, steps: n(m.steps && m.steps.value, 1e6), kcalTotal: n(c.burnedTotal, 50000), kcalActive: n(c.burnedActive, 50000), kcalRest: n(c.burnedResting, 50000),
      restHr: n(h.restingValue, 300), stress: n(s.avgLevel, 100), bbMax: n(b.maxValue, 100) };
  }
  function garminSleep(s) {
    if (!s || typeof s !== 'object') return null;
    const day = date(s.calendarDate); if (!day) return null;
    return { date: day, sleep: n(s.sleepTimeSeconds, 86400), deep: n(s.deepSleepSeconds, 86400), light: n(s.lightSleepSeconds, 86400),
      rem: n(s.remSleepSeconds, 86400), awake: n(s.awakeSleepSeconds, 86400) };
  }
  function garminWeights(r) {
    const out = [];
    const list = r && Array.isArray(r.dailyWeightSummaries) ? r.dailyWeightSummaries : [];
    for (const w of list.slice(0, 400)) {
      const d = date(w && w.summaryDate), lw = w && w.latestWeight;
      // Garmin liefert das Gewicht in Kilogramm (laut API-Doku: "Weight measurement in kilograms").
      const kg = lw ? n(lw.weight, 400) : null;
      if (d && kg != null && kg >= 20) out.push({ date: d, kg: Math.round(kg * 100) / 100 });
    }
    return out;
  }

  // Gespeicherte Einträge beim Laden erneut prüfen (gleiche Regeln wie beim Abruf).
  function cleanStored(a) {
    if (!a || typeof a !== 'object' || !date(a.date) || typeof a.id !== 'string' || !/^[gf][A-Za-z0-9_-]{1,64}$/.test(a.id)) return null;
    const o = { id: a.id, src: a.src === 'footbar' ? 'footbar' : 'garmin', date: date(a.date), time: /^\d{2}:\d{2}$/.test(a.time) ? a.time : '',
      name: str(a.name, 80), type: key(a.type), dur: n(a.dur, 1e6), dist: n(a.dist, 1e7), kcal: n(a.kcal, 50000), hr: n(a.hr, 300), maxHr: n(a.maxHr, 300) };
    if (o.src === 'footbar') Object.assign(o, { fid: str(a.fid, 64), load: n(a.load, 1e5), rpe: n(a.rpe, 10), detail: a.detail === true,
      playing: n(a.playing, 1e6), sprints: n(a.sprints, 1e4), sprintSpeed: n(a.sprintSpeed, 20), balls: n(a.balls, 1e4), passes: n(a.passes, 1e4), shots: n(a.shots, 1e4) });
    return o;
  }

  function cleanDay(o) {
    if (!o || typeof o !== 'object' || !date(o.date)) return null;
    return { date: date(o.date), steps: n(o.steps, 1e6), kcalTotal: n(o.kcalTotal, 50000), kcalActive: n(o.kcalActive, 50000), kcalRest: n(o.kcalRest, 50000),
      restHr: n(o.restHr, 300), stress: n(o.stress, 100), bbMax: n(o.bbMax, 100) };
  }
  function cleanNight(o) {
    if (!o || typeof o !== 'object' || !date(o.date)) return null;
    return { date: date(o.date), sleep: n(o.sleep, 86400), deep: n(o.deep, 86400), light: n(o.light, 86400), rem: n(o.rem, 86400), awake: n(o.awake, 86400) };
  }

  window.Sync = Object.freeze({ WORKER, FOOTBAR_AUTH_PREFIX, TOKEN_RE, newToken, call,
    garminActivity, footbarSession, garminDaily, garminSleep, garminWeights, cleanStored, cleanDay, cleanNight });
})();
