(() => {
  'use strict';
  const VAULT_KEY = 'gesundheit.vault.v1';
  const LEGACY_FOOD = 'kalorien.v1', LEGACY_WEIGHT = 'gewicht.v1';
  const LOCK_AFTER_MS = 5 * 60 * 1000;
  const MIN_PW = 8;
  const MEALS = [
    { id: 'breakfast', name: 'Frühstück', ico: '🍳' },
    { id: 'lunch', name: 'Mittagessen', ico: '🥗' },
    { id: 'dinner', name: 'Abendessen', ico: '🍽️' },
    { id: 'snack', name: 'Snack', ico: '🍓' },
  ];
  const $ = (id) => document.getElementById(id);
  const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => (b % 36).toString(36)).join('');

  // ================= Hilfsfunktionen =================
  const num = (v) => { if (v === null || v === undefined) return 0; const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : 0; };
  const numOrNull = (v) => { const s = String(v ?? '').trim().replace(',', '.'); if (!s) return null; if (!/^\d+(\.\d+)?$/.test(s)) return NaN; return Number(s); };
  const r1 = (n) => Math.round(n * 10) / 10;
  const fmt = (n) => r1(n).toLocaleString('de-CH');
  const fmt0 = (n) => Math.round(n).toLocaleString('de-CH');
  const fmt1 = (n) => r1(n).toLocaleString('de-CH', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  function isoDate(d) { const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 10); }
  const toD = (iso) => new Date(iso + 'T12:00:00');
  function addDays(iso, n) { const d = toD(iso); d.setDate(d.getDate() + n); return isoDate(d); }
  const today = () => isoDate(new Date());
  const mondayOf = (iso) => addDays(iso, -((toD(iso).getDay() + 6) % 7));
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const validDate = (s) => typeof s === 'string' && DATE_RE.test(s) && isoDate(toD(s)) === s;

  // Sicherheitsabfrage vor jedem Löschen ("Bist du sicher?")
  let confirmAction = null;
  function confirmDelete(text, action, yes = 'Löschen') { $('confirmText').textContent = text; $('confirmYes').textContent = yes; confirmAction = action; $('confirmDlg').showModal(); }
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2400); }

  // ================= Datenmodell + strenge Prüfung =================
  const UNITS = ['g', 'ml', 'Stk', 'Portion'], BASES = ['100g', '100ml', 'Stk', 'Portion'], MEAL_IDS = MEALS.map((m) => m.id);
  const cleanId = (v) => (typeof v === 'string' && /^[a-z0-9]{1,40}$/.test(v) ? v : uid());
  const cleanStr = (v, max) => (typeof v === 'string' ? v : '').slice(0, max);
  const cleanNum = (v, max = 1e6) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return isFinite(n) && n >= 0 && n <= max ? n : null; };
  const oneOf = (v, list, def) => (list.includes(v) ? v : def);
  function cleanEntry(e) {
    if (!e || typeof e !== 'object') return null;
    const name = cleanStr(e.name, 200).trim(); if (!name) return null;
    const out = { id: cleanId(e.id), name, amount: cleanNum(e.amount), unit: oneOf(e.unit, UNITS, 'g'),
      kcal: cleanNum(e.kcal, 20000) ?? 0, p: cleanNum(e.p, 5000), f: cleanNum(e.f, 5000), c: cleanNum(e.c, 5000), meal: oneOf(e.meal, MEAL_IDS, 'snack') };
    if (typeof e.foodId === 'string') out.foodId = cleanId(e.foodId);
    return out;
  }
  function cleanFood(f) {
    if (!f || typeof f !== 'object') return null;
    const name = cleanStr(f.name, 200).trim(); if (!name) return null;
    const out = { id: cleanId(f.id), name, base: oneOf(f.base, BASES, '100g'), kcal: cleanNum(f.kcal, 20000) ?? 0, p: cleanNum(f.p, 5000), f: cleanNum(f.f, 5000), c: cleanNum(f.c, 5000) };
    const lq = cleanNum(f.lastQty, 100000); if (lq) out.lastQty = lq;
    if (typeof f.barcode === 'string' && /^\d{8,14}$/.test(f.barcode)) out.barcode = f.barcode;
    if (f.src === 'off') out.src = 'off';
    return out;
  }
  const ACTIVITY = [1, 1.2, 1.375, 1.55, 1.725, 1.9], DEFICITS = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];
  const inRange = (v, lo, hi) => typeof v === 'number' && isFinite(v) && v >= lo && v <= hi;
  function sanitize(d) {
    const out = { v: 1, days: {}, foods: [], goals: { kcal: null, p: null, f: null, c: null }, weights: {}, heightCm: null, goalKg: null,
      profile: { sex: null, birth: null, activity: 1.2, deficit: 500, mode: 'manual' },
    conn: { token: null, garminWeight: true }, sport: { acts: [], daily: {}, sleep: {}, lastSync: null, lastFootbar: null, runFrom: null, runTo: null, runTypes: {} },
      done: {}, calib: { from: null, adj: [] }, stabi: Stabi.clean(null, uid, validDate), remind: Reminder.clean(null) };
    if (!d || typeof d !== 'object') return out;
    if (d.days && typeof d.days === 'object') {
      for (const [day, list] of Object.entries(d.days)) {
        if (!validDate(day) || !Array.isArray(list)) continue;
        const clean = list.slice(0, 500).map(cleanEntry).filter(Boolean);
        if (clean.length) out.days[day] = clean;
      }
    }
    if (Array.isArray(d.foods)) out.foods = d.foods.slice(0, 5000).map(cleanFood).filter(Boolean);
    if (d.goals && typeof d.goals === 'object') for (const k of ['kcal', 'p', 'f', 'c']) out.goals[k] = cleanNum(d.goals[k], 20000);
    if (d.weights && typeof d.weights === 'object') {
      let n = 0;
      for (const [day, kg] of Object.entries(d.weights)) {
        if (n >= 20000) break;
        const v = Number(kg); if (validDate(day) && inRange(v, 20, 400)) { out.weights[day] = Math.round(v * 100) / 100; n++; }
      }
    }
    const pr = d.profile && typeof d.profile === 'object' ? d.profile : {};
    out.profile = { sex: oneOf(pr.sex, ['m', 'f'], null), birth: validDate(pr.birth) && pr.birth < today() ? pr.birth : null,
      activity: oneOf(Number(pr.activity), ACTIVITY, 1.2), deficit: oneOf(Number(pr.deficit), DEFICITS, 500), mode: oneOf(pr.mode, ['auto', 'manual'], 'manual') };
    const h = Number(d.heightCm); if (d.heightCm != null && inRange(h, 100, 250)) out.heightCm = r1(h);
    const g = Number(d.goalKg); if (d.goalKg != null && inRange(g, 20, 400)) out.goalKg = r1(g);
    // Verbindungen (Zugangscode zum eigenen Server-Teil) und synchronisierte Sportdaten
    const cn = d.conn && typeof d.conn === 'object' ? d.conn : {};
    out.conn = { token: typeof cn.token === 'string' && Sync.TOKEN_RE.test(cn.token) ? cn.token : null, garminWeight: cn.garminWeight !== false };
    const sp = d.sport && typeof d.sport === 'object' ? d.sport : {};
    const acts = Array.isArray(sp.acts) ? sp.acts.slice(0, 3000).map(Sync.cleanStored).filter(Boolean) : [];
    const byDate = (obj, fn) => { const o = {}; if (obj && typeof obj === 'object') for (const v of Object.values(obj).slice(0, 2000)) { const c = fn(v); if (c) o[c.date] = c; } return o; };
    out.sport = { acts, daily: byDate(sp.daily, Sync.cleanDay), sleep: byDate(sp.sleep, Sync.cleanNight),
      lastSync: typeof sp.lastSync === 'string' && !isNaN(Date.parse(sp.lastSync)) ? sp.lastSync.slice(0, 30) : null,
      lastFootbar: typeof sp.lastFootbar === 'string' && !isNaN(Date.parse(sp.lastFootbar)) ? sp.lastFootbar.slice(0, 30) : null,
      // Zeitraum, für den Garmin-Aktivitäten lückenlos geladen sind
      runFrom: validDate(sp.runFrom) ? sp.runFrom : null, runTo: validDate(sp.runTo) ? sp.runTo : null, runTypes: {} };
    // Von Hand gewählte Lauftypen, getrennt von den Garmin-Daten, damit ein Abruf sie nie überschreibt
    if (sp.runTypes && typeof sp.runTypes === 'object') for (const [id, ty] of Object.entries(sp.runTypes).slice(0, 5000)) if (/^g\d{1,16}$/.test(id) && Object.hasOwn(Running.TYPES, ty)) out.sport.runTypes[id] = ty;
    out.stabi = Stabi.clean(d.stabi, uid, validDate);
    out.remind = Reminder.clean(d.remind);
    // Abgeschlossene Tage (nur mit Einträgen) und persönliche Anpassung (Verlauf: ab wann wie viele kcal)
    if (d.done && typeof d.done === 'object') for (const day of Object.keys(d.done)) if (d.done[day] === true && out.days[day]) out.done[day] = true;
    const ca = d.calib && typeof d.calib === 'object' ? d.calib : {};
    out.calib = { from: validDate(ca.from) ? ca.from : null,
      adj: (Array.isArray(ca.adj) ? ca.adj.slice(-500) : []).filter((a) => a && validDate(a.from) && inRange(a.kcal, -3000, 3000))
        .map((a) => ({ from: a.from, kcal: Math.round(a.kcal) })).sort((a, b) => a.from.localeCompare(b.from)) };
    return out;
  }
  // Übernahme der unverschlüsselten Daten der früheren Versionen (falls auf diesem Gerät vorhanden)
  function readLegacy() {
    let food = null, weight = null;
    try { food = JSON.parse(localStorage.getItem(LEGACY_FOOD)); } catch (e) {}
    try { weight = JSON.parse(localStorage.getItem(LEGACY_WEIGHT)); } catch (e) {}
    if (!food && !weight) return null;
    return sanitize({ ...(food || {}), weights: weight && weight.entries, heightCm: weight && weight.heightCm, goalKg: weight && weight.goalKg });
  }

  // ================= Tresor (verschlüsselter Speicher) =================
  let db = null, key = null, saving = Promise.resolve();
  function storedVault() { try { const v = JSON.parse(localStorage.getItem(VAULT_KEY)); return Vault.isVault(v) ? v : null; } catch (e) { return null; } }
  function save() {
    if (!key || !db) return saving;
    const snapshot = JSON.parse(JSON.stringify(db)), k = key;
    saving = saving.then(async () => {
      try { localStorage.setItem(VAULT_KEY, JSON.stringify(await Vault.seal(k, snapshot))); }
      catch (e) { toast('Speichern fehlgeschlagen'); }
    });
    return saving;
  }

  // ================= Sperrbildschirm =================
  let failCount = 0, lockedUntil = 0;
  function showLock(autoFace) {
    const hasVault = !!storedVault();
    $('app').classList.add('hidden'); $('lock').classList.remove('hidden');
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    $('pw1').value = ''; $('pw2').value = ''; $('lockErr').textContent = '';
    $('pw2').classList.toggle('hidden', hasVault);
    $('pw1').autocomplete = hasVault ? 'current-password' : 'new-password';
    $('lockBtn').textContent = hasVault ? 'Entsperren' : 'Passwort festlegen';
    $('lockText').textContent = hasVault ? 'Bitte Passwort eingeben.' : 'Lege ein Passwort fest. Damit werden deine Daten auf diesem Gerät verschlüsselt.';
    $('lockHint').textContent = hasVault ? '' : `Mindestens ${MIN_PW} Zeichen. Wenn du es vergisst, sind die Daten nicht wiederherstellbar, nur über ein Backup mit dem dazu gehörenden Passwort.`;
    $('resetAllBtn').classList.toggle('hidden', !hasVault);
    const pk = Vault.hasPasskey(storedVault());
    $('faceBtn').classList.toggle('hidden', !pk);
    if (pk) $('lockText').textContent = 'Mit Face ID oder Passwort entsperren.';
    if (pk && autoFace) unlockFace();
  }
  function lock(ev, autoFace) {
    if (key && key.raw) key.raw.fill(0); // Datenschlüssel im Speicher überschreiben
    key = null; db = null;
    ['meals', 'calibAsk', 'openDays', 'calibBody', 'doneSum', 'dayRows', 'actList', 'dayList', 'runCompare', 'runWarn', 'runDist', 'runLong', 'runEff', 'runPace', 'runHr', 'runTable', 'runPick', 'runPickBody', 'stabiCard', 'stabiWeek', 'stabiLog', 'remState'].forEach((id) => $(id).replaceChildren()); // keine Daten im sichtbaren DOM lassen
    showLock(autoFace);
  }
  function afterUnlock() {
    failCount = 0;
    $('pw1').value = ''; $('pw2').value = ''; $('lockErr').textContent = '';
    $('lock').classList.add('hidden'); $('app').classList.remove('hidden');
    current = today(); showPage(openSport ? 'pageSport' : 'pageDiary'); openSport = false; renderAll(); setTimeout(autoSync, 300); syncRemind();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }
  let faceBusy = false;
  async function unlockFace() {
    const vault = storedVault();
    if (faceBusy || key || !Vault.hasPasskey(vault)) return;
    faceBusy = true; $('lockErr').textContent = '';
    try {
      const prf = await Passkey.getPrf(vault.pk.cred, vault.pk.prfSalt);
      const r = await Vault.openWithPrf(vault, prf); prf.fill(0);
      key = r.k; db = sanitize(r.data); afterUnlock();
    } catch (e) {
      if (e && e.name === 'NotAllowedError') $('lockErr').textContent = 'Face ID abgebrochen. Tippe auf „Mit Face ID entsperren“ oder nutze dein Passwort.';
      else $('lockErr').textContent = 'Face ID hat nicht funktioniert. Bitte Passwort verwenden.';
    } finally { faceBusy = false; }
  }
  $('faceBtn').addEventListener('click', unlockFace);
  $('lockForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const pw = $('pw1').value, vault = storedVault();
    $('lockErr').textContent = '';
    if (Date.now() < lockedUntil) { $('lockErr').textContent = `Zu viele Fehlversuche. Bitte ${Math.ceil((lockedUntil - Date.now()) / 1000)} s warten.`; return; }
    $('lockBtn').disabled = true;
    try {
      if (vault) {
        try {
          const r = await Vault.open(vault, pw);
          key = r.k; db = sanitize(r.data); failCount = 0;
          if (r.upgraded) await save(); // altes Speicherformat auf neues umstellen
        } catch (e) {
          failCount++;
          if (failCount >= 5) lockedUntil = Date.now() + Math.min(300, 15 * 2 ** (failCount - 5)) * 1000;
          $('lockErr').textContent = 'Falsches Passwort.'; return;
        }
      } else {
        if (pw.length < MIN_PW) { $('lockErr').textContent = `Bitte mindestens ${MIN_PW} Zeichen.`; return; }
        if (pw !== $('pw2').value) { $('lockErr').textContent = 'Die Passwörter stimmen nicht überein.'; return; }
        key = await Vault.newKey(pw);
        db = readLegacy() || sanitize(null);
        await save();
        localStorage.removeItem(LEGACY_FOOD); localStorage.removeItem(LEGACY_WEIGHT);
      }
      afterUnlock();
    } finally { $('lockBtn').disabled = false; }
  });
  $('resetAllBtn').addEventListener('click', () => {
    if (!confirm('Alle Daten auf diesem Gerät endgültig löschen und neu beginnen? Das kann nicht rückgängig gemacht werden.')) return;
    Reminder.drop(); localStorage.removeItem(VAULT_KEY); showLock(); toast('Alle Daten gelöscht');
  });
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (key && hiddenAt && Date.now() - hiddenAt > LOCK_AFTER_MS) { lock(null, true); return; }
    if (key) { renderAll(); autoSync(); syncRemind(); }
  });

  $('confirmNo').addEventListener('click', () => { confirmAction = null; $('confirmDlg').close(); });
  $('confirmYes').addEventListener('click', () => { const a = confirmAction; confirmAction = null; $('confirmDlg').close(); if (a) a(); });

  // ================= Navigation =================
  let current = today();
  function showPage(id) {
    document.querySelectorAll('.page').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.page === id));
    if (id === 'pageStats') renderStats();
    if (id === 'pageSettings') fillSettings();
    if (id === 'pageSport') renderSport();
    if (id === 'pageDiary' && db) renderDiary();
    window.scrollTo(0, 0);
  }
  document.querySelector('.tabbar').addEventListener('click', (e) => { const b = e.target.closest('button[data-page]'); if (b) showPage(b.dataset.page); });
  $('prevDay').addEventListener('click', () => { current = addDays(current, -1); renderDiary(); });
  $('nextDay').addEventListener('click', () => { current = addDays(current, 1); renderDiary(); });

  // ================= Ziele =================
  // Grundumsatz nach Mifflin-St Jeor (1990): 10×kg + 6,25×cm − 5×Alter + 5 (Mann) bzw. − 161 (Frau)
  function ageOn(birth, iso) { const b = toD(birth), d = toD(iso); let a = d.getFullYear() - b.getFullYear(); if (d.getMonth() < b.getMonth() || (d.getMonth() === b.getMonth() && d.getDate() < b.getDate())) a--; return a; }
  // Persönliche Anpassung in kcal, die an diesem Tag galt (vergangene Tage behalten ihren Wert)
  const adjFor = (iso) => db.calib.adj.reduce((v, a) => (a.from <= iso ? a.kcal : v), 0);
  function calcFor(iso) {
    const p = db.profile, kg = lastWeightUpTo(iso);
    const missing = [];
    if (!p.sex) missing.push('Geschlecht'); if (!p.birth) missing.push('Geburtsdatum'); if (!db.heightCm) missing.push('Größe'); if (kg == null) missing.push('Gewichtseintrag');
    if (missing.length) return { missing };
    const age = ageOn(p.birth, iso);
    const bmr = 10 * kg + 6.25 * db.heightCm - 5 * age + (p.sex === 'm' ? 5 : -161);
    const base = bmr * p.activity, adj = adjFor(iso), tdee = base + adj;
    return { kg, age, bmr, base, adj, tdee, goal: Math.round(tdee - p.deficit) };
  }
  function kcalGoalFor(iso) {
    if (db.profile.mode === 'auto') { const c = calcFor(iso); return c.goal && c.goal > 0 ? c.goal : null; }
    return db.goals.kcal;
  }
  const proteinGoal = () => (db.goalKg != null ? Math.round(db.goalKg * 1.6) : null);
  // Tagesstatus für den Kalender: 'ok' (Ziel eingehalten), 'over' (darüber) oder null
  function dayStatus(iso) {
    const list = db.days[iso]; if (!list || !list.length) return null;
    const g = kcalGoalFor(iso); if (!g) return null;
    return totals(list).kcal <= g + burnBonus(iso).total ? 'ok' : 'over';
  }

  // ================= Kalender =================
  let calMonth = null;
  function renderCal() {
    const first = toD(calMonth + '-01'), t = today();
    $('calTitle').textContent = first.toLocaleDateString('de-CH', { month: 'long', year: 'numeric' });
    const lead = (first.getDay() + 6) % 7;
    const last = new Date(first); last.setMonth(last.getMonth() + 1); last.setDate(0);
    let html = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((w) => `<div class="wd">${w}</div>`).join('');
    html += '<div></div>'.repeat(lead);
    for (let i = 1; i <= last.getDate(); i++) {
      const iso = `${calMonth}-${String(i).padStart(2, '0')}`, st = dayStatus(iso);
      const cls = [st, iso === current ? 'sel' : '', iso === t ? 'today' : '', iso > t ? 'future' : ''].filter(Boolean).join(' ');
      html += `<button type="button" data-day="${iso}" class="${cls}">${i}</button>`;
    }
    $('calGrid').innerHTML = html;
  }
  function shiftMonth(n) { const d = toD(calMonth + '-01'); d.setMonth(d.getMonth() + n); calMonth = isoDate(d).slice(0, 7); renderCal(); }
  $('dayPill').addEventListener('click', () => { calMonth = current.slice(0, 7); renderCal(); $('calDlg').showModal(); });
  $('calPrev').addEventListener('click', () => shiftMonth(-1));
  $('calNext').addEventListener('click', () => shiftMonth(1));
  $('calClose').addEventListener('click', () => $('calDlg').close());
  $('calToday').addEventListener('click', () => { current = today(); $('calDlg').close(); renderDiary(); });
  $('calGrid').addEventListener('click', (e) => { const b = e.target.closest('button[data-day]'); if (!b || !validDate(b.dataset.day)) return; current = b.dataset.day; $('calDlg').close(); renderDiary(); });

  // ================= Tagebuch =================
  const dayEntries = (iso) => db.days[iso] || [];
  function setDayEntries(iso, arr) { if (arr.length) db.days[iso] = arr; else { delete db.days[iso]; delete db.done[iso]; } save(); }
  const totals = (list) => list.reduce((t, e) => ({ kcal: t.kcal + num(e.kcal), p: t.p + num(e.p), f: t.f + num(e.f), c: t.c + num(e.c) }), { kcal: 0, p: 0, f: 0, c: 0 });

  const SVG = 'http://www.w3.org/2000/svg';
  function el(name, attrs, text) { const e = document.createElementNS(SVG, name); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; return e; }
  function arcPath(cx, cy, r, a0, a1) {
    const p = (a) => [cx + r * Math.cos((a - 90) * Math.PI / 180), cy + r * Math.sin((a - 90) * Math.PI / 180)];
    const [x0, y0] = p(a0), [x1, y1] = p(a1);
    return `M${x0.toFixed(2)},${y0.toFixed(2)} A${r},${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`;
  }

  function renderRing(eaten, goal) {
    const svg = $('ring'); svg.replaceChildren();
    const START = -135, SWEEP = 270;
    svg.appendChild(el('path', { d: arcPath(150, 150, 128, START, START + SWEEP), fill: 'none', stroke: '#26262a', 'stroke-width': 22, 'stroke-linecap': 'round' }));
    svg.appendChild(el('path', { d: arcPath(150, 150, 100, START, START + SWEEP), fill: 'none', stroke: '#3a3a40', 'stroke-width': 3, 'stroke-dasharray': '8 9' }));
    const frac = goal ? Math.min(1, eaten / goal) : 0;
    if (frac > 0.002) {
      svg.appendChild(el('path', { d: arcPath(150, 150, 128, START, START + SWEEP * frac), fill: 'none', stroke: goal && eaten > goal ? '#e5534b' : '#5ac86e', 'stroke-width': 22, 'stroke-linecap': 'round' }));
    }
  }
  function setBar(elm, v, goal, total) { elm.style.width = (goal ? Math.min(100, v / goal * 100) : (total ? v / total * 100 : 0)) + '%'; elm.parentElement.classList.toggle('over', !!goal && v > goal); }

  function renderDiary() {
    const t = today(), d = toD(current);
    const wd = d.toLocaleDateString('de-CH', { weekday: 'long' });
    const rel = current === t ? 'Heute' : current === addDays(t, -1) ? 'Gestern' : current === addDays(t, 1) ? 'Morgen' : null;
    $('dayLabel').textContent = rel ? `${rel}: ${wd}` : d.toLocaleDateString('de-CH', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });

    const entries = dayEntries(current), sum = totals(entries), g = { kcal: kcalGoalFor(current), p: proteinGoal(), f: null, c: null };
    // Verbrannte Aktivitäts-kcal (Garmin + vorsichtige Footbar-Schätzung) kommen als Bonus zum Ziel dazu.
    const bonus = burnBonus(current);
    if (g.kcal) g.kcal += bonus.total;
    renderRing(sum.kcal, g.kcal);
    if (g.kcal) {
      const left = g.kcal - sum.kcal;
      $('ringNum').textContent = fmt0(Math.abs(left));
      $('ringLbl').textContent = left >= 0 ? 'kcal verfügbar' : 'kcal über Ziel';
    } else { $('ringNum').textContent = fmt0(sum.kcal); $('ringLbl').textContent = 'kcal gegessen'; }
    $('stEaten').textContent = fmt0(sum.kcal);
    $('stProtein').textContent = fmt(sum.p) + ' g';
    const ps = entries.length ? proteinStatus(sum.p) : null;
    ['ok', 'warn', 'bad'].forEach((c) => { $('stProtein').classList.toggle('st-' + c, ps === c); $('dayBarP').classList.toggle('st-' + c, ps === c); });
    $('stGoal').textContent = g.kcal ? fmt0(g.kcal) : '–';
    $('stGoal').nextElementSibling.textContent = g.kcal && bonus.total ? 'Ziel inkl. Bonus' : 'Ziel';
    $('dayC').textContent = fmt(sum.c) + (g.c ? ` / ${fmt(g.c)} g` : ' g');
    $('dayP').textContent = fmt(sum.p) + (g.p ? ` / ${fmt(g.p)} g` : ' g');
    $('dayF').textContent = fmt(sum.f) + (g.f ? ` / ${fmt(g.f)} g` : ' g');
    const tg = sum.c + sum.p + sum.f; setBar($('dayBarC'), sum.c, null, tg); setBar($('dayBarP'), sum.p, g.p, tg); $('dayBarP').parentElement.classList.remove('over'); setBar($('dayBarF'), sum.f, null, tg);

    renderBurn(current);
    renderDone(); renderCalibAsk();

    const prev = dayEntries(addDays(current, -1)), week = dayEntries(addDays(current, -7));
    const wdName = toD(current).toLocaleDateString('de-CH', { weekday: 'long' });
    $('meals').innerHTML = MEALS.map((m) => {
      const list = entries.filter((e) => e.meal === m.id), s = totals(list), pm = prev.filter((e) => e.meal === m.id), wm = week.filter((e) => e.meal === m.id);
      const body = list.length ? `
        <div class="macros">
          <div><div class="mlbl">Kohlenhydrate</div><div class="track"><i class="c" data-v="${s.c}" data-g="${s.c + s.p + s.f}"></i></div><div class="mval">${fmt(s.c)} g</div></div>
          <div><div class="mlbl">Protein</div><div class="track"><i class="p" data-v="${s.p}" data-g="${s.c + s.p + s.f}"></i></div><div class="mval">${fmt(s.p)} g</div></div>
          <div><div class="mlbl">Fett</div><div class="track"><i class="f" data-v="${s.f}" data-g="${s.c + s.p + s.f}"></i></div><div class="mval">${fmt(s.f)} g</div></div>
        </div>
        ${list.map((e) => `<div class="item" data-id="${esc(e.id)}"><span class="nm">${esc(e.name)}${e.amount ? ', ' + esc(fmt(e.amount) + (e.unit === 'Stk' ? ' Stk' : e.unit === 'Portion' ? ' Port.' : e.unit)) : ''}</span><span class="dots"></span><span class="kc">${fmt0(num(e.kcal))}</span></div>`).join('')}` : '';
      return `<div class="meal">
        <div class="meal-head">
          <div class="meal-ico">${m.ico}${list.length ? '<span class="done">✓</span>' : ''}</div>
          <div class="meal-title">${m.name}${list.length ? ` <small>${fmt0(s.kcal)} kcal</small>` : ''}</div>
          <button class="circle green" data-add="${m.id}" aria-label="${m.name} hinzufügen">+</button>
        </div>${body}
        ${pm.length || wm.length ? `<div class="meal-actions">${pm.length ? `<button class="btn" data-copymeal="${m.id}" data-off="1">Vom Vortag (${pm.length})</button>` : '<span></span>'}${wm.length ? `<button class="btn" data-copymeal="${m.id}" data-off="7">Wie letzten ${wdName} (${wm.length})</button>` : '<span></span>'}</div>` : ''}
      </div>`;
    }).join('');
    // Balken in Mahlzeiten: Anteil der Gramm an der Mahlzeit (Breite per CSSOM, CSP-konform)
    $('meals').querySelectorAll('.track i').forEach((i) => { const v = Number(i.dataset.v), gg = Number(i.dataset.g); i.style.width = (gg ? v / gg * 100 : 0) + '%'; });
    $('copyDayBtn').disabled = !prev.length;
    $('copyDayBtn').textContent = prev.length ? `Ganzen Vortag kopieren (${prev.length})` : 'Vortag ist leer';
    $('copyWeekBtn').disabled = !week.length;
    $('copyWeekBtn').textContent = week.length ? `Ganzen Tag wie letzten ${wdName} kopieren (${week.length})` : `Letzter ${wdName} ist leer`;
    renderWeightCard();
  }

  // offset 1 = Vortag, 7 = gleicher Wochentag der Vorwoche
  function copyFromPrev(mealId, offset = 1) {
    const prev = dayEntries(addDays(current, -offset)).filter((e) => !mealId || e.meal === mealId);
    if (!prev.length) return;
    setDayEntries(current, [...dayEntries(current), ...prev.map((e) => ({ ...e, id: uid() }))]);
    renderDiary(); toast(`${prev.length} Einträge kopiert`);
  }
  $('copyDayBtn').addEventListener('click', () => copyFromPrev(null, 1));
  $('copyWeekBtn').addEventListener('click', () => copyFromPrev(null, 7));
  $('meals').addEventListener('click', (ev) => {
    const add = ev.target.closest('[data-add]'); if (add) return openEntry(add.dataset.add);
    const cm = ev.target.closest('[data-copymeal]'); if (cm) return copyFromPrev(cm.dataset.copymeal, cm.dataset.off === '7' ? 7 : 1);
    const it = ev.target.closest('.item'); if (it) { const e = dayEntries(current).find((x) => x.id === it.dataset.id); if (e) openEntry(e.meal, e); }
  });

  // ----- Tag abschliessen (auch nachträglich) -----
  const fmtDay = (iso) => toD(iso).toLocaleDateString('de-CH', { weekday: 'short', day: '2-digit', month: '2-digit' });
  function renderDone() {
    const done = !!db.done[current], has = dayEntries(current).length > 0, future = current > today();
    $('doneBtn').disabled = !has || future;
    $('doneBtn').classList.toggle('primary', has && !future && !done);
    $('doneBtn').textContent = done ? '✓ Tag vollständig (antippen zum Öffnen)' : has ? 'Tag als vollständig abschliessen' : 'Noch nichts eingetragen';
    const bal = done ? dayBalance(current) : null;
    $('doneSum').textContent = bal ? `Insgesamt gespart: ${signed(bal.total)} kcal (geplant ${fmt0(bal.planned)})` : '';
    const open = Object.keys(db.days).filter((d) => d < today() && d >= addDays(today(), -42) && !db.done[d] && d !== current).sort();
    $('openDays').innerHTML = open.length ? `<p class="muted small">Noch nicht abgeschlossen:</p><div class="chips">${open.map((d) => `<button type="button" class="btn" data-day="${esc(d)}">${esc(fmtDay(d))}</button>`).join('')}</div>` : '';
  }
  $('doneBtn').addEventListener('click', () => {
    if (!dayEntries(current).length || current > today()) return;
    if (db.done[current]) { delete db.done[current]; save(); renderDiary(); toast('Tag wieder offen'); return; }
    askDone(current);
  });
  // Tagesbilanz: zusätzlich = verfügbare − gegessene kcal (kann negativ sein), insgesamt = geplant + zusätzlich.
  // Nur bei berechnetem Ziel möglich, sonst ist der Verbrauch nicht bekannt.
  function dayBalance(iso) {
    const goal = db.profile.mode === 'auto' ? goalInclFor(iso) : null; if (!goal) return null;
    const planned = db.profile.deficit, extra = Math.round(goal - totals(dayEntries(iso)).kcal), total = planned + extra;
    return { planned, extra, total, level: total >= planned ? 'great' : total >= 0 ? 'ok' : 'low' };
  }
  const DAY_TEXT = {
    great: ['🎉', 'Stark, Ziel erreicht!', 'Du hast mindestens so viel eingespart wie geplant. Weiter so!'],
    ok: ['🙂', 'Das Ergebnis ist ok', 'Es war etwas weniger Einsparung als geplant. Versuch, am nächsten Tag wieder etwas mehr einzusparen.'],
    low: ['😔', 'Heute hat es nicht geklappt', 'Kopf hoch, ein einzelner Tag entscheidet nichts. Morgen ist ein neuer Tag, und du machst positiv weiter.'],
  };
  // Zuerst Nachfrage mit Bilanz, erst nach „Ja“ wird abgeschlossen und das Ergebnis gefeiert (oder getröstet).
  let dayPending = null;
  function dayView(ico, title, text, asking) {
    $('dayIco').textContent = ico; $('dayTitle').textContent = title; $('dayText').textContent = text;
    $('dayAsk').classList.toggle('hidden', !asking); $('dayOk').classList.toggle('hidden', asking);
  }
  function renderDayRows(iso, b) {
    const row = (a, v, cls) => `<div class="${cls || ''}"><span>${a}</span><b class="${v < 0 ? 'neg' : 'pos'}">${signed(v)} kcal</b></div>`;
    $('dayRows').innerHTML = b ? row('Geplant gespart', b.planned) + row('Zusätzlich gespart', b.extra) + row('Insgesamt gespart', b.total, 'sum') : '';
    $('dayNote').textContent = !b ? '' : burnBonus(iso).active == null ? 'Für diesen Tag fehlen noch Garmin-Daten. Die Bilanz kann sich noch ändern.'
      : iso < today() ? '' : 'Garmin-Stand der letzten Synchronisation. Die Bilanz kann sich heute noch ändern.';
  }
  function askDone(iso) {
    dayPending = iso;
    dayView('📝', 'Hast du alles eingetragen?', `${fmtDay(iso)}: ${fmt0(totals(dayEntries(iso)).kcal)} kcal gegessen.`, true);
    renderDayRows(iso, dayBalance(iso));
    $('dayDlg').showModal();
  }
  $('dayYes').addEventListener('click', () => {
    const iso = dayPending; if (!iso || !db) return;
    dayPending = null;
    const b = dayBalance(iso), past = iso < today();
    db.done[iso] = true; save(); renderDiary();
    if (!b) { $('dayDlg').close(); Celebrate.sound('ok'); toast('Tag abgeschlossen'); return; }
    renderDayRows(iso, b); // eine Synchronisation kann die Werte inzwischen geändert haben
    const [ico, title, text] = DAY_TEXT[b.level];
    if (b.level === 'low' && past) dayView(ico, 'An diesem Tag hat es nicht geklappt', 'Kopf hoch, ein einzelner Tag entscheidet nichts. Jeder Tag ist ein neuer Anfang, und du machst positiv weiter.', false);
    else dayView(ico, title, text, false);
    Celebrate.sound(b.level);
    if (b.level === 'great') Celebrate.confetti($('confetti'));
  });
  $('dayNo').addEventListener('click', () => $('dayDlg').close());
  $('dayOk').addEventListener('click', () => $('dayDlg').close());
  $('dayDlg').addEventListener('close', () => { dayPending = null; Celebrate.stop($('confetti')); });
  $('openDays').addEventListener('click', (e) => { const b = e.target.closest('button[data-day]'); if (!b || !validDate(b.dataset.day)) return; current = b.dataset.day; renderDiary(); window.scrollTo(0, 0); });

  // ----- Persönliche Anpassung (Rechnung in calib.js) -----
  // Beginn = erster abgeschlossener Tag + 7 Tage. Danach zählen immer die letzten 28 Tage bis gestern.
  // Nach jeder Entscheidung beginnt ein neuer Zeitraum.
  function calibState() {
    if (db.profile.mode !== 'auto') return { status: 'manual' };
    const first = Object.keys(db.done).sort()[0];
    if (!first) return { status: 'none' };
    let start = addDays(first, Calib.SKIP);
    if (db.calib.from && db.calib.from > start) start = db.calib.from;
    const due = addDays(start, Calib.WINDOW), t = today();
    if (t < due) return { status: 'waiting', start, due };
    const from = addDays(t, -Calib.WINDOW);
    const missing = calcFor(t).missing; if (missing) return { status: 'profile', missing };
    const days = Array.from({ length: Calib.WINDOW }, (_, i) => {
      const iso = addDays(from, i), c = calcFor(iso), b = burnBonus(iso);
      return { kg: db.weights[iso] ?? null, done: !!db.done[iso], eaten: totals(dayEntries(iso)).kcal, burn: b.active != null && !c.missing ? c.tdee + b.total : null };
    });
    return { from, to: addDays(t, -1), ...Calib.evaluate(days) };
  }
  const signed = (n) => (n < 0 ? '−' : n > 0 ? '+' : '') + fmt0(Math.abs(n));
  const signedKg = (n) => (n < 0 ? '−' : '+') + fmt1(Math.abs(n));
  function calibRows(s) {
    const row = (a, b) => `<div><span>${a}</span><b>${b}</b></div>`;
    return `<div class="burn">${row('Gegessen (Ø pro Tag)', fmt0(s.eaten) + ' kcal')}${row('Verbrauch berechnet', fmt0(s.calculated) + ' kcal')}${row('Verbrauch laut Waage', fmt0(s.measured) + ' kcal')}${row('Gewicht erwartet', signedKg(s.expected) + ' kg')}${row('Gewicht gemessen (Trend)', signedKg(s.change) + ' kg')}</div>`;
  }
  function renderCalibAsk() {
    const s = calibState(), show = s.status === 'ok' || s.status === 'adjust';
    $('calibAsk').classList.toggle('hidden', !show);
    if (!show) { $('calibAsk').replaceChildren(); return; }
    const pct = fmt0(Math.abs(s.diff) / s.calculated * 100);
    const range = `<p class="muted small">Ausgewertet: ${esc(fmtDay(s.from))} bis ${esc(fmtDay(s.to))}, ${s.valid} Tage.</p>`;
    if (s.status === 'ok') {
      // Lob nur, wenn das Gewicht wirklich gesunken ist. Innerhalb von 10 % heisst sonst nur, dass die Rechnung stimmt.
      const title = r1(s.change) < 0 ? 'Super, die Abnahme läuft wie geplant' : 'Die Berechnung passt';
      $('calibAsk').innerHTML = `<h2>${title}</h2>${range}${calibRows(s)}<p class="small">Abweichung ${pct} %, also innerhalb von 10 %. Es wird nichts geändert.</p>
        <button type="button" class="btn primary wide" data-calib="no">Verstanden</button>`;
      return;
    }
    const goal = calcFor(today()).goal;
    $('calibAsk').innerHTML = `<h2>Verfügbare Kalorien neu berechnen?</h2>${range}${calibRows(s)}
      <p class="small">Abweichung ${pct} %. Vorschlag: ${signed(s.step)} kcal pro Tag. Dein Tagesziel ohne Bewegung ändert sich von ${fmt0(goal)} auf <b>${fmt0(goal + s.step)} kcal</b>.</p>
      <p class="muted small">Das ist eine Schätzung, deshalb wird höchstens die halbe Abweichung übernommen.${s.diff < 0 ? ' Hast du Essen nicht eingetragen, lehne ab: Das sieht hier aus wie ein niedrigerer Verbrauch.' : ''} Nach weiteren 28 Tagen wird erneut geprüft.</p>
      <div class="actions"><button type="button" class="btn" data-calib="no">Ablehnen</button><button type="button" class="btn primary" data-calib="yes">Übernehmen</button></div>`;
  }
  function setAdj(kcal) {
    const t = today();
    db.calib.adj = [...db.calib.adj.filter((a) => a.from < t), { from: t, kcal }];
    db.calib.from = t;
  }
  $('calibAsk').addEventListener('click', (e) => {
    const b = e.target.closest('[data-calib]'); if (!b) return;
    const s = calibState();
    if (b.dataset.calib === 'yes' && s.status === 'adjust') { setAdj(Math.max(-3000, Math.min(3000, adjFor(today()) + s.step))); toast('Tagesziel angepasst'); }
    else db.calib.from = today();
    save(); renderDiary(); window.scrollTo(0, 0);
  });
  // Stand unter „Ergebnisse“
  function renderCalibInfo() {
    const s = calibState(), adj = adjFor(today()), p = (t) => `<p class="small">${t}</p>`;
    let html = '';
    if (s.status === 'manual') html = p('Nur verfügbar, wenn das Kalorienziel unter Einstellungen auf „Berechnen“ steht.');
    else if (s.status === 'none') html = p('Startet, sobald du im Tagebuch den ersten Tag als vollständig abschliesst. Das geht auch nachträglich.');
    else if (s.status === 'waiting') html = p(`Der Zeitraum beginnt am <b>${esc(toD(s.start).toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric' }))}</b>. Nächste Prüfung: <b>${esc(toD(s.due).toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric' }))}</b>.`);
    else if (s.status === 'profile') html = p('Für die Berechnung fehlt: ' + esc(s.missing.join(', ')) + '.');
    else if (s.status === 'incomplete') {
      html = p(`Noch keine Auswertung möglich (letzte ${Calib.WINDOW} Tage):`)
        + p(`${s.valid >= Calib.MIN_DAYS ? '✓' : '✗'} Vollständige Tage mit Garmin-Daten: ${s.valid} von mindestens ${Calib.MIN_DAYS}${s.done > s.valid ? ` (${s.done - s.valid} abgeschlossene ohne Garmin-Daten)` : ''}`)
        + p(`${s.weeks.every((n) => n >= Calib.MIN_WEIGHTS) ? '✓' : '✗'} Gewichtseinträge pro Woche: ${s.weeks.join(', ')} (mindestens je ${Calib.MIN_WEIGHTS})`);
    } else html = p('Auswertung ist bereit, siehe Tagebuch.');
    $('calibBody').innerHTML = html + p(`Aktuelle Anpassung: <b>${adj ? signed(adj) + ' kcal' : 'keine'}</b>`);
  }

  // ----- Gewicht im Tagebuch -----
  function lastWeightUpTo(iso) { const ds = Object.keys(db.weights).filter((d) => d <= iso).sort(); return ds.length ? db.weights[ds[ds.length - 1]] : null; }
  const bmi = (kg) => (db.heightCm && kg ? kg / ((db.heightCm / 100) ** 2) : null);
  function bmiCat(b) { if (b == null) return ''; if (b < 18.5) return 'Untergewicht'; if (b < 25) return 'Normalgewicht'; if (b < 30) return 'Übergewicht (Präadipositas)'; if (b < 35) return 'Adipositas Grad I'; if (b < 40) return 'Adipositas Grad II'; return 'Adipositas Grad III'; }
  function renderWeightCard() {
    const has = current in db.weights, v = has ? db.weights[current] : lastWeightUpTo(current);
    $('wInput').value = v == null ? '' : fmt1(v).replace(/'/g, '');
    const b = has ? bmi(v) : null;
    $('wInfo').textContent = has ? `Gespeichert für diesen Tag${b ? ` · BMI ${fmt1(b)} (${bmiCat(b)})` : ''}` : (v == null ? 'Noch kein Gewicht erfasst' : 'Vorschlag: letzter Wert, noch nicht gespeichert');
    $('wSave').textContent = has ? 'Gewicht aktualisieren' : 'Gewicht speichern';
  }
  function stepWeight(d) { const v = numOrNull($('wInput').value); const base = Number.isFinite(v) && v ? v : 75; $('wInput').value = fmt1(Math.max(20, base + d)).replace(/'/g, ''); }
  $('wMinus').addEventListener('click', () => stepWeight(-0.1));
  $('wPlus').addEventListener('click', () => stepWeight(0.1));
  $('wSave').addEventListener('click', () => {
    const v = numOrNull($('wInput').value);
    if (!inRange(v, 20, 400)) { toast('Bitte ein Gewicht zwischen 20 und 400 kg eingeben'); return; }
    if (current > today()) { toast('Datum liegt in der Zukunft'); return; }
    db.weights[current] = Math.round(v * 100) / 100; save(); renderWeightCard(); renderCalibAsk(); toast('Gewicht gespeichert');
  });

  // ================= Eintrag-Dialog =================
  let editId = null, editMeal = 'breakfast', mode = 'pick';
  const mealOptions = (sel) => MEALS.map((m) => `<option value="${m.id}"${m.id === sel ? ' selected' : ''}>${m.name}</option>`).join('');
  const baseLabel = (b) => ({ '100g': '100 g', '100ml': '100 ml', Stk: 'Stück', Portion: 'Portion' }[b] || '');
  function setMode(m) {
    mode = m;
    document.querySelectorAll('#entryModeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
    $('pickPane').classList.toggle('hidden', m !== 'pick'); $('manualPane').classList.toggle('hidden', m !== 'manual');
    $('eSave').classList.toggle('hidden', m !== 'manual');
  }
  function history() {
    const seen = new Map();
    Object.keys(db.days).sort().reverse().forEach((day) => db.days[day].slice().reverse().forEach((e) => {
      const k = [e.name.toLowerCase(), e.amount, e.unit, e.kcal, e.p, e.f, e.c].join('|'); if (!seen.has(k)) seen.set(k, e);
    }));
    return [...seen.values()];
  }
  function pickItems(q) {
    q = q.trim().toLowerCase();
    return [...db.foods.map((f) => ({ type: 'food', item: f })), ...history().map((e) => ({ type: 'hist', item: e }))]
      .filter((x) => !q || x.item.name.toLowerCase().includes(q)).slice(0, 80);
  }
  function renderPick() {
    const items = pickItems($('pickSearch').value);
    $('pickList').innerHTML = items.length ? items.map((x, i) => {
      const it = x.item;
      const meta = x.type === 'food'
        ? `${it.barcode ? '▮▯ ' : ''}${it.src === 'off' ? 'Aus Open Food Facts' : 'Mein Lebensmittel'} · pro ${esc(baseLabel(it.base))}: ${fmt0(it.kcal)} kcal · P ${fmt(num(it.p))} · F ${fmt(num(it.f))} · KH ${fmt(num(it.c))}`
        : `Verlauf · ${it.amount ? esc(fmt(it.amount) + ' ' + it.unit) + ' · ' : ''}P ${fmt(num(it.p))} · F ${fmt(num(it.f))} · KH ${fmt(num(it.c))}`;
      return `<div class="pick" data-idx="${i}"><div><div>${esc(it.name)}</div><div class="meta">${meta}</div></div><div>${x.type === 'hist' ? fmt0(num(it.kcal)) + ' kcal' : '›'}</div></div>`;
    }).join('') : '<p class="muted small">Noch nichts gespeichert. Wechsle zu „Manuell“.</p>';
    $('pickList')._items = items;
  }
  function openEntry(mealId, entry) {
    editId = entry ? entry.id : null; editMeal = mealId;
    $('entryTitle').textContent = entry ? 'Eintrag bearbeiten' : MEALS.find((m) => m.id === mealId).name + ' hinzufügen';
    $('entryModeSeg').classList.toggle('hidden', !!entry); $('eDelete').classList.toggle('hidden', !entry);
    $('eMeal').innerHTML = mealOptions(mealId);
    $('eName').value = entry ? entry.name : ''; $('eAmount').value = entry && entry.amount != null ? entry.amount : '';
    $('eUnit').value = entry ? entry.unit : 'g'; $('eKcal').value = entry ? entry.kcal : '';
    $('eP').value = entry && entry.p != null ? entry.p : ''; $('eF').value = entry && entry.f != null ? entry.f : ''; $('eC').value = entry && entry.c != null ? entry.c : '';
    $('eSaveFood').checked = false; $('pickSearch').value = '';
    // Grundlage, um Nährwerte bei geänderter Menge automatisch neu zu berechnen
    const food = entry && entry.foodId ? db.foods.find((f) => f.id === entry.foodId) : null;
    scaleBase = entry && (food || (entry.amount > 0)) ? { food, amount: entry.amount, kcal: entry.kcal, p: entry.p, f: entry.f, c: entry.c } : null;
    $('eScaleHint').textContent = scaleBase ? (food ? `Ändere die Menge, die Nährwerte werden aus „${food.name}“ neu berechnet.` : 'Ändere die Menge, die Nährwerte werden anteilig neu berechnet.') : '';
    $('eScaleHint').classList.toggle('hidden', !scaleBase);
    setMode(entry ? 'manual' : (pickItems('').length ? 'pick' : 'manual'));
    renderPick(); $('entryDlg').showModal();
  }
  let scaleBase = null;
  $('eAmount').addEventListener('input', () => {
    if (!scaleBase) return;
    const q = numOrNull($('eAmount').value); if (!q || Number.isNaN(q)) return;
    let k, src = scaleBase;
    if (scaleBase.food) { k = qtyFactor(scaleBase.food, q); src = scaleBase.food; }
    else k = q / scaleBase.amount;
    const n = (v) => (v == null ? '' : String(r1(num(v) * k)));
    $('eKcal').value = String(Math.round(num(src.kcal) * k)); $('eP').value = n(src.p); $('eF').value = n(src.f); $('eC').value = n(src.c);
  });
  function addEntry(e) { const ce = cleanEntry({ ...e, id: uid() }); if (!ce) return; setDayEntries(current, [...dayEntries(current), ce]); renderDiary(); toast('Hinzugefügt'); }
  $('pickList').addEventListener('click', (ev) => {
    const row = ev.target.closest('.pick'); if (!row) return;
    const x = $('pickList')._items[Number(row.dataset.idx)]; if (!x) return;
    $('entryDlg').close();
    if (x.type === 'hist') addEntry({ ...x.item, meal: editMeal }); else openQty(x.item);
  });
  $('pickSearch').addEventListener('input', renderPick);
  $('entryModeSeg').addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) setMode(b.dataset.mode); });
  $('eCancel').addEventListener('click', () => $('entryDlg').close());
  $('eDelete').addEventListener('click', () => {
    const id = editId, e = dayEntries(current).find((x) => x.id === id); if (!e) return;
    confirmDelete(`„${e.name}“ wird aus diesem Tag gelöscht.`, () => { setDayEntries(current, dayEntries(current).filter((x) => x.id !== id)); $('entryDlg').close(); renderDiary(); toast('Gelöscht'); });
  });
  $('entryForm').addEventListener('submit', (ev) => {
    ev.preventDefault(); if (mode !== 'manual') return;
    const vals = ['eAmount', 'eKcal', 'eP', 'eF', 'eC'].map((id) => numOrNull($(id).value));
    if (vals.some((v) => Number.isNaN(v))) { toast('Bitte nur Zahlen eingeben'); return; }
    if (!$('eName').value.trim()) { toast('Bitte einen Namen eingeben'); return; }
    if (vals[1] == null) { toast('Bitte kcal eingeben'); return; }
    const e = cleanEntry({ name: $('eName').value, amount: vals[0], unit: $('eUnit').value, kcal: vals[1], p: vals[2], f: vals[3], c: vals[4], meal: $('eMeal').value, id: editId || uid() });
    if (!e) return;
    if (editId) { setDayEntries(current, dayEntries(current).map((x) => (x.id === editId ? e : x))); renderDiary(); toast('Gespeichert'); }
    else { setDayEntries(current, [...dayEntries(current), e]); renderDiary(); toast('Hinzugefügt'); }
    if ($('eSaveFood').checked) {
      const f = cleanFood({ name: e.name + (e.amount ? ` (${fmt(e.amount)} ${e.unit})` : ''), base: 'Portion', kcal: e.kcal, p: e.p, f: e.f, c: e.c });
      if (f) { db.foods.push(f); save(); }
    }
    $('entryDlg').close();
  });

  // ----- Menge -----
  let qtyFood = null;
  const per100 = (f) => f.base === '100g' || f.base === '100ml';
  const qtyFactor = (f, q) => (per100(f) ? q / 100 : q);
  const unitOf = (f) => (f.base === '100g' ? 'g' : f.base === '100ml' ? 'ml' : f.base);
  function openQty(food) {
    qtyFood = food;
    $('qtyTitle').textContent = food.name;
    $('qtyInfo').textContent = `pro ${baseLabel(food.base)}: ${fmt0(food.kcal)} kcal · P ${fmt(num(food.p))} g · F ${fmt(num(food.f))} g · KH ${fmt(num(food.c))} g`;
    const u = unitOf(food);
    $('qtyLbl').textContent = `Menge in ${u === 'Stk' ? 'Stück' : u === 'Portion' ? 'Portionen' : u}`;
    $('qtyVal').value = food.lastQty || (per100(food) ? 100 : 1);
    $('qtyMeal').innerHTML = mealOptions(editMeal); updateQty(); $('qtyDlg').showModal();
  }
  function updateQty() { const k = qtyFactor(qtyFood, num($('qtyVal').value)); $('qtyPreview').textContent = `= ${fmt0(qtyFood.kcal * k)} kcal · P ${fmt(num(qtyFood.p) * k)} g · F ${fmt(num(qtyFood.f) * k)} g · KH ${fmt(num(qtyFood.c) * k)} g`; }
  $('qtyVal').addEventListener('input', updateQty);
  $('qtyCancel').addEventListener('click', () => $('qtyDlg').close());
  $('qtyForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const q = numOrNull($('qtyVal').value); if (!q || Number.isNaN(q)) { toast('Bitte eine Menge eingeben'); return; }
    const k = qtyFactor(qtyFood, q), n = (v) => (v == null ? null : r1(num(v) * k));
    addEntry({ name: qtyFood.name, amount: q, unit: unitOf(qtyFood), kcal: Math.round(qtyFood.kcal * k), p: n(qtyFood.p), f: n(qtyFood.f), c: n(qtyFood.c), meal: $('qtyMeal').value, foodId: qtyFood.id });
    const f = db.foods.find((x) => x.id === qtyFood.id); if (f) { f.lastQty = q; save(); }
    $('qtyDlg').close();
  });

  // ----- Barcode / Open Food Facts -----
  const offErr = (e) => ({ offline: 'Keine Internetverbindung.', timeout: 'Open Food Facts antwortet nicht. Bitte später erneut versuchen.', busy: 'Open Food Facts ist gerade ausgelastet. Bitte kurz warten.', wait: `Bitte noch ${Math.ceil(Off.searchWait() / 1000)} s warten (max. 10 Suchen pro Minute).`, short: 'Bitte mindestens 2 Zeichen eingeben.' }[e.message] || 'Abfrage fehlgeschlagen.');
  let pendingCode = null;
  $('scanBtn').addEventListener('click', async () => {
    $('entryDlg').close(); $('scanManual').value = ''; $('scanStatus').textContent = 'Kamera wird gestartet …';
    $('scanDlg').showModal();
    try { await Scanner.start($('scanVideo'), (code) => { $('scanDlg').close(); handleCode(code); }, (m) => { $('scanStatus').textContent = m; }); }
    catch (e) { $('scanStatus').textContent = e && e.name === 'NotAllowedError' ? 'Kein Kamerazugriff. Du kannst den Barcode unten eintippen oder den Zugriff in den iPhone-Einstellungen erlauben.' : 'Kamera nicht verfügbar. Du kannst den Barcode unten eintippen.'; }
  });
  $('scanDlg').addEventListener('close', () => Scanner.stop());
  $('scanCancel').addEventListener('click', () => $('scanDlg').close());
  $('scanForm').addEventListener('submit', (e) => {
    e.preventDefault(); const code = $('scanManual').value.trim();
    if (!Off.CODE_RE.test(code)) { $('scanStatus').textContent = 'Ein Barcode hat 8 bis 14 Ziffern.'; return; }
    $('scanDlg').close(); handleCode(code);
  });
  async function handleCode(code) {
    const own = db.foods.find((f) => f.barcode === code);
    if (own) { openQty(own); return; }
    toast('Suche bei Open Food Facts …');
    let p = null;
    try { p = await Off.byBarcode(code); } catch (e) { openProd({ barcode: code }, `${offErr(e)} Du kannst die Werte von der Packung eintragen und das Produkt mit diesem Barcode speichern.`); return; }
    if (p) useOff(p, code);
    else openProd({ barcode: code }, 'Nicht bei Open Food Facts gefunden. Suche ein ähnliches Produkt („Ähnliches suchen“) oder trage die Werte von der Packung ein. Es wird mit diesem Barcode in deinen Lebensmitteln gespeichert.');
  }
  // Genutzte Open-Food-Facts-Produkte landen automatisch in der eigenen Datenbank
  function saveOwn(p) {
    const existing = p.barcode ? db.foods.find((x) => x.barcode === p.barcode) : null;
    const f = cleanFood({ ...p, id: existing ? existing.id : uid(), barcode: p.barcode || undefined, lastQty: existing && existing.lastQty });
    if (!f) return null;
    if (existing) { Object.assign(existing, f); save(); return existing; }
    db.foods.push(f); save(); return f;
  }
  function useOff(p, code) {
    if (p.kcal == null) { openProd({ ...p, barcode: code, src: 'off' }, 'Bei Open Food Facts gefunden, aber ohne Kalorienangabe. Bitte Werte von der Packung ergänzen.'); return; }
    const f = saveOwn({ ...p, barcode: code || undefined, src: 'off' });
    if (!f) return;
    toast('In meine Lebensmittel übernommen'); openQty(f);
  }
  function openProd(p, info) {
    pendingCode = p.barcode || null;
    $('prodTitle').textContent = p.name ? 'Produkt übernehmen' : 'Neues Produkt';
    $('prodInfo').textContent = info || '';
    $('pName').value = p.name || ''; $('pBase').value = p.base || '100g'; $('pCode').value = p.barcode || '';
    $('pKcal').value = p.kcal ?? ''; $('pP').value = p.p ?? ''; $('pF').value = p.f ?? ''; $('pC').value = p.c ?? '';
    $('prodForm').dataset.src = p.src || '';
    $('prodDlg').showModal();
  }
  $('prodCancel').addEventListener('click', () => $('prodDlg').close());
  $('prodSearch').addEventListener('click', () => { pendingCode = $('pCode').value.trim() || null; $('prodDlg').close(); openOff($('pName').value); });
  $('prodForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const vals = ['pKcal', 'pP', 'pF', 'pC'].map((id) => numOrNull($(id).value));
    if (vals.some((v) => Number.isNaN(v))) { toast('Bitte nur Zahlen eingeben'); return; }
    const code = $('pCode').value.trim();
    if (code && !Off.CODE_RE.test(code)) { toast('Barcode: 8 bis 14 Ziffern'); return; }
    if (!$('pName').value.trim() || vals[0] == null) { toast('Bitte Name und kcal eingeben'); return; }
    const existing = code ? db.foods.find((x) => x.barcode === code) : null;
    const f = cleanFood({ id: existing ? existing.id : uid(), name: $('pName').value, base: $('pBase').value, kcal: vals[0], p: vals[1], f: vals[2], c: vals[3], barcode: code || undefined, src: $('prodForm').dataset.src });
    if (!f) return;
    if (existing) Object.assign(existing, f); else db.foods.push(f);
    save(); $('prodDlg').close(); toast('In meinen Lebensmitteln gespeichert'); openQty(existing || f);
  });
  function openOff(q) {
    $('entryDlg').close();
    $('offQuery').value = q || ''; $('offList').replaceChildren(); $('offStatus').textContent = '';
    $('offHint').textContent = pendingCode ? `Gefundenes Produkt wird mit deinem Barcode ${pendingCode} gespeichert.` : 'Treffer werden in „Meine Lebensmittel“ übernommen.';
    $('offDlg').showModal();
  }
  $('offBtn').addEventListener('click', () => { pendingCode = null; openOff($('pickSearch').value); });
  $('offClose').addEventListener('click', () => $('offDlg').close());
  let offResults = [];
  $('offForm').addEventListener('submit', async (e) => {
    e.preventDefault(); $('offStatus').textContent = 'Suche …'; $('offList').replaceChildren();
    try { offResults = await Off.search($('offQuery').value); }
    catch (err) { $('offStatus').textContent = offErr(err); return; }
    $('offStatus').textContent = offResults.length ? `${offResults.length} Treffer von Open Food Facts` : 'Keine Treffer. Versuche einen anderen Begriff.';
    $('offList').innerHTML = offResults.map((p, i) => `<div class="pick" data-i="${i}"><div><div>${esc(p.name)}</div><div class="meta">pro ${esc(baseLabel(p.base))}: ${p.kcal == null ? '? ' : fmt0(p.kcal)} kcal · P ${p.p == null ? '?' : fmt(p.p)} · F ${p.f == null ? '?' : fmt(p.f)} · KH ${p.c == null ? '?' : fmt(p.c)}</div></div><div>›</div></div>`).join('');
  });
  $('offList').addEventListener('click', (e) => {
    const r = e.target.closest('.pick[data-i]'); if (!r) return;
    const p = offResults[Number(r.dataset.i)]; if (!p) return;
    $('offDlg').close();
    const code = pendingCode || p.code || '';
    pendingCode = null;
    useOff(p, code);
  });

  // ----- Lebensmittel -----
  function renderFoods() {
    const list = db.foods.slice().sort((a, b) => a.name.localeCompare(b.name, 'de'));
    $('foodList').innerHTML = list.length ? list.map((f) => `<div class="pick" data-id="${esc(f.id)}"><div><div>${esc(f.name)}</div><div class="meta">pro ${esc(baseLabel(f.base))}: ${fmt0(f.kcal)} kcal · P ${fmt(num(f.p))} · F ${fmt(num(f.f))} · KH ${fmt(num(f.c))}${f.barcode ? ' · ▮▯ ' + esc(f.barcode) : ''}</div></div><button type="button" class="trash" data-del="${esc(f.id)}" aria-label="${esc(f.name)} löschen">🗑</button></div>`).join('')
      : '<p class="muted small">Noch keine Lebensmittel gespeichert.</p>';
  }
  function resetFoodForm(f) {
    $('fId').value = f ? f.id : ''; $('fName').value = f ? f.name : ''; $('fCode').value = f && f.barcode ? f.barcode : ''; $('fBase').value = f ? f.base : '100g';
    $('fKcal').value = f ? f.kcal : ''; $('fP').value = f && f.p != null ? f.p : ''; $('fF').value = f && f.f != null ? f.f : ''; $('fC').value = f && f.c != null ? f.c : '';
    $('fDelete').classList.toggle('hidden', !f);
  }
  $('foodsBtn').addEventListener('click', () => { resetFoodForm(); renderFoods(); $('foodsDlg').showModal(); });
  $('foodsClose').addEventListener('click', () => $('foodsDlg').close());
  $('fReset').addEventListener('click', () => resetFoodForm());
  // Sicherheitsabfrage vor dem Löschen
  function askDelete(id) {
    const f = db.foods.find((x) => x.id === id); if (!f) return;
    confirmDelete(`„${f.name}“ wird aus deinen Lebensmitteln gelöscht. Bereits eingetragene Mahlzeiten bleiben erhalten.`, () => {
      if (!db.foods.some((x) => x.id === id)) return;
      db.foods = db.foods.filter((x) => x.id !== id); save();
      if ($('fId').value === id) resetFoodForm();
      renderFoods(); toast('Gelöscht');
    });
  }
  $('foodList').addEventListener('click', (ev) => { const d = ev.target.closest('[data-del]'); if (d) { askDelete(d.dataset.del); return; } const r = ev.target.closest('.pick'); if (r) resetFoodForm(db.foods.find((f) => f.id === r.dataset.id)); });
  $('fDelete').addEventListener('click', () => askDelete($('fId').value));
  $('foodForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const vals = ['fKcal', 'fP', 'fF', 'fC'].map((id) => numOrNull($(id).value));
    if (vals.some((v) => Number.isNaN(v))) { toast('Bitte nur Zahlen eingeben'); return; }
    const code = $('fCode').value.trim();
    if (code && !Off.CODE_RE.test(code)) { toast('Barcode: 8 bis 14 Ziffern'); return; }
    if (code && db.foods.some((x) => x.barcode === code && x.id !== $('fId').value)) { toast('Dieser Barcode ist schon einem anderen Lebensmittel zugeordnet'); return; }
    const f = cleanFood({ id: $('fId').value || uid(), name: $('fName').value, base: $('fBase').value, kcal: vals[0], p: vals[1], f: vals[2], c: vals[3], barcode: code || undefined });
    if (!f || vals[0] == null) { toast('Bitte Name und kcal eingeben'); return; }
    if (!code) { const old = db.foods.find((x) => x.id === f.id); if (old) delete old.barcode; }
    const i = db.foods.findIndex((x) => x.id === f.id);
    if (i >= 0) db.foods[i] = { ...db.foods[i], ...f }; else db.foods.push(f);
    save(); resetFoodForm(); renderFoods(); toast('Lebensmittel gespeichert');
  });

  // ================= Ergebnisse =================
  const ranges = { protein: 'week', kcal: 'week', macro: 'week', weight: 'week', bmi: 'week' };
  document.querySelectorAll('.seg[data-chart]').forEach((seg) => seg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-r]'); if (!b) return;
    ranges[seg.dataset.chart] = b.dataset.r;
    seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    renderStats();
  }));
  // Liefert Zeitachse: Woche = Mo–So der aktuellen Woche, Monat = letzte 30 Tage, Jahr = letzte 12 Monate (Monatsmittel)
  function buckets(r) {
    const t = today();
    if (r === 'week') { const m = mondayOf(t); return Array.from({ length: 7 }, (_, i) => { const d = addDays(m, i); return { label: toD(d).toLocaleDateString('de-CH', { weekday: 'short' }).slice(0, 2), days: [d] }; }); }
    if (r === 'month') return Array.from({ length: 30 }, (_, i) => { const d = addDays(t, i - 29); return { label: i % 7 === 1 ? toD(d).toLocaleDateString('de-CH', { day: 'numeric', month: 'short' }) : '', days: [d] }; });
    const out = [], base = toD(t); base.setDate(1);
    for (let i = 11; i >= 0; i--) {
      const s = new Date(base); s.setMonth(s.getMonth() - i);
      const e = new Date(s); e.setMonth(e.getMonth() + 1); e.setDate(0);
      const days = []; for (let d = isoDate(s); d <= isoDate(e); d = addDays(d, 1)) days.push(d);
      out.push({ label: i % 2 === 0 ? s.toLocaleDateString('de-CH', { month: 'short' }).slice(0, 3) : '', days });
    }
    return out;
  }
  function chartFrame(svg) { svg.replaceChildren(); const W = Math.max(280, svg.clientWidth || 320), H = 230; svg.setAttribute('viewBox', `0 0 ${W} ${H}`); return { W, H, pl: 40, pr: 8, pt: 16, pb: 24 }; }
  function yAxis(svg, f, lo, hi, y, fmtFn) {
    for (let i = 0; i <= 4; i++) { const v = lo + (hi - lo) * i / 4, yy = y(v);
      svg.appendChild(el('line', { x1: f.pl, x2: f.W - f.pr, y1: yy, y2: yy, stroke: '#2e2e33', 'stroke-width': 1 }));
      svg.appendChild(el('text', { x: f.pl - 5, y: yy + 4, 'text-anchor': 'end' }, fmtFn(v))); }
  }
  function goalLine(svg, f, yy, text) {
    svg.appendChild(el('line', { x1: f.pl, x2: f.W - f.pr, y1: yy, y2: yy, stroke: '#d9d9dc', 'stroke-width': 1.5, 'stroke-dasharray': '6 5' }));
    svg.appendChild(el('text', { x: f.W - f.pr, y: yy - 6, 'text-anchor': 'end' }, text));
  }
  // Tagesziel inkl. Verbrauch = Ziel + in Aktivität verbrannte kcal (Garmin / Footbar-Schätzung)
  const goalInclFor = (iso) => { const g = kcalGoalFor(iso); return g ? g + burnBonus(iso).total : null; };
  function renderKcal() {
    const svg = $('chartKcal'), f = chartFrame(svg), bs = buckets(ranges.kcal);
    const vals = bs.map((b) => { const ds = b.days.filter((d) => db.days[d]); return ds.length ? { eat: mean(ds.map((d) => totals(db.days[d]).kcal)), goal: ds.every((d) => goalInclFor(d)) ? mean(ds.map(goalInclFor)) : null } : null; });
    const goal = kcalGoalFor(today());
    const hi = Math.ceil(Math.max(1000, goal || 0, ...vals.filter(Boolean).flatMap((v) => [v.eat, v.goal || 0])) * 1.1 / 1000) * 1000;
    const y = (v) => f.pt + (1 - v / hi) * (f.H - f.pt - f.pb);
    yAxis(svg, f, 0, hi, y, fmt0);
    const slot = (f.W - f.pl - f.pr) / bs.length, bw = Math.max(3, Math.min(34, slot * 0.6));
    bs.forEach((b, i) => {
      const cx = f.pl + slot * (i + 0.5), v = vals[i];
      svg.appendChild(el('rect', { x: cx - bw / 2, y: f.pt, width: bw, height: f.H - f.pt - f.pb, rx: bw / 2, fill: '#26262a' }));
      if (v && v.eat) {
        const yy = y(v.eat);
        const col = v.goal == null ? '#4a6cf7' : v.eat <= v.goal ? '#5ac86e' : '#e5534b';
        svg.appendChild(el('rect', { x: cx - bw / 2, y: yy, width: bw, height: Math.max(bw, f.H - f.pb - yy), rx: bw / 2, fill: col }));
      }
      // Markierung: Tagesziel inkl. Verbrauch
      if (v && v.goal) svg.appendChild(el('line', { x1: cx - bw / 2 - 4, x2: cx + bw / 2 + 4, y1: y(v.goal), y2: y(v.goal), stroke: '#f2f2f4', 'stroke-width': 3, 'stroke-linecap': 'round' }));
      if (b.label) svg.appendChild(el('text', { x: cx, y: f.H - 6, 'text-anchor': 'middle' }, b.label));
    });
    if (goal) goalLine(svg, f, y(goal), `Ziel ${fmt0(goal)}`);
    const all = bs.flatMap((b) => b.days).filter((d) => db.days[d]);
    $('kcalAvg').textContent = all.length ? fmt0(mean(all.map((d) => totals(db.days[d]).kcal))) : '–';
    $('kcalDays').textContent = all.length;
    const t = today(), gi = goalInclFor(t);
    $('kcalGoalBase').textContent = goal ? fmt0(goal) : '–';
    $('kcalGoalIncl').textContent = gi ? fmt0(gi) : '–';
  }
  // Protein-Status: grün ab Ziel (Zielgewicht × 1,6), gelb ab Zielgewicht × 1,0, darunter rot
  function proteinStatus(g) {
    if (db.goalKg == null) return null;
    return g >= proteinGoal() ? 'ok' : g >= db.goalKg ? 'warn' : 'bad';
  }
  const STATUS_COL = { ok: '#5ac86e', warn: '#f2c94c', bad: '#e5534b' };
  function renderProtein() {
    const svg = $('chartProtein'), f = chartFrame(svg), bs = buckets(ranges.protein);
    if (db.goalKg == null) { svg.appendChild(el('text', { x: f.W / 2, y: f.H / 2, 'text-anchor': 'middle' }, 'Bitte unter Einstellungen ein Zielgewicht eintragen')); $('protInfo').textContent = ''; return; }
    const goal = proteinGoal(), min = db.goalKg;
    const vals = bs.map((b) => { const ds = b.days.filter((d) => db.days[d]); return ds.length ? mean(ds.map((d) => totals(db.days[d]).p)) : null; });
    const hi = Math.ceil(Math.max(goal, ...vals.filter((v) => v != null)) * 1.15 / 50) * 50;
    const y = (v) => f.pt + (1 - v / hi) * (f.H - f.pt - f.pb);
    yAxis(svg, f, 0, hi, y, fmt0);
    const slot = (f.W - f.pl - f.pr) / bs.length, bw = Math.max(3, Math.min(34, slot * 0.6));
    bs.forEach((b, i) => {
      const cx = f.pl + slot * (i + 0.5), v = vals[i];
      svg.appendChild(el('rect', { x: cx - bw / 2, y: f.pt, width: bw, height: f.H - f.pt - f.pb, rx: bw / 2, fill: '#26262a' }));
      if (v) { const yy = y(v); svg.appendChild(el('rect', { x: cx - bw / 2, y: yy, width: bw, height: Math.max(bw, f.H - f.pb - yy), rx: bw / 2, fill: STATUS_COL[proteinStatus(v)] })); }
      if (b.label) svg.appendChild(el('text', { x: cx, y: f.H - 6, 'text-anchor': 'middle' }, b.label));
    });
    goalLine(svg, f, y(goal), `Ziel ${fmt0(goal)} g`);
    svg.appendChild(el('line', { x1: f.pl, x2: f.W - f.pr, y1: y(min), y2: y(min), stroke: '#e5534b', 'stroke-width': 1, 'stroke-dasharray': '2 4' }));
    const days = bs.flatMap((b) => b.days).filter((d) => db.days[d]);
    const cnt = { ok: 0, warn: 0, bad: 0 }; days.forEach((d) => { cnt[proteinStatus(totals(db.days[d]).p)]++; });
    $('protInfo').textContent = days.length ? `Ziel erreicht an ${cnt.ok} von ${days.length} Tagen · knapp darunter: ${cnt.warn} · zu wenig: ${cnt.bad}. Grün ab ${fmt0(goal)} g (Zielgewicht × 1,6), gelb ab ${fmt0(min)} g (× 1,0), darunter rot.` : 'Keine Einträge in diesem Zeitraum.';
  }
  function renderMacro() {
    const days = buckets(ranges.macro).flatMap((b) => b.days).filter((d) => db.days[d]);
    const t = totals(days.flatMap((d) => db.days[d]));
    const e = { c: t.c * 4, p: t.p * 4, f: t.f * 9 }, sum = e.c + e.p + e.f;
    const svg = $('donut'); svg.replaceChildren();
    svg.appendChild(el('circle', { cx: 110, cy: 110, r: 96, fill: 'none', stroke: '#26262a', 'stroke-width': 10 }));
    const parts = [['f', '#d9d9dc', 'Fett'], ['p', '#4a6cf7', 'Protein'], ['c', '#5ac86e', 'Kohlenhydrate']];
    let a = 0;
    if (sum > 0) parts.forEach(([k, col]) => {
      const sweep = e[k] / sum * 360; if (sweep < 0.5) { return; }
      const gap = sweep > 8 ? 3 : 0;
      svg.appendChild(el('path', { d: sweep >= 359.5 ? arcPath(110, 110, 96, 0, 359.9) : arcPath(110, 110, 96, a + gap, a + sweep - gap), fill: 'none', stroke: col, 'stroke-width': 10, 'stroke-linecap': 'round' }));
      a += sweep;
    });
    const lg = $('donutLegend'); lg.replaceChildren();
    if (!sum) { const d = document.createElement('div'); d.textContent = 'Keine Daten'; d.className = 'muted'; lg.appendChild(d); return; }
    parts.forEach(([k, col, name]) => {
      const row = document.createElement('div'); const dot = document.createElement('i'); dot.style.background = col;
      const tx = document.createElement('span'); tx.textContent = `${Math.round(e[k] / sum * 100)}% ${name}`;
      row.append(dot, tx); lg.appendChild(row);
    });
    const small = document.createElement('div'); small.className = 'muted small';
    small.textContent = `Ø ${fmt(t.p / days.length)} g P · ${fmt(t.f / days.length)} g F · ${fmt(t.c / days.length)} g KH`;
    lg.appendChild(small);
  }
  function lineChart(svgId, r, valueOf, goalVal, goalText, fmtFn, minSpan) {
    const svg = $(svgId), f = chartFrame(svg), bs = buckets(r);
    const vals = bs.map((b) => mean(b.days.filter((d) => d in db.weights).map((d) => valueOf(db.weights[d]))));
    const pts = vals.map((v, i) => [i, v]).filter(([, v]) => v != null && Number.isFinite(v));
    if (!pts.length) { svg.appendChild(el('text', { x: f.W / 2, y: f.H / 2, 'text-anchor': 'middle' }, 'Keine Einträge in diesem Zeitraum')); return; }
    const all = pts.map(([, v]) => v); if (goalVal != null) all.push(goalVal);
    let lo = Math.min(...all), hi = Math.max(...all); const pad = Math.max(minSpan, (hi - lo) * 0.15); lo -= pad; hi += pad;
    const slot = (f.W - f.pl - f.pr) / bs.length, x = (i) => f.pl + slot * (i + 0.5), y = (v) => f.pt + (1 - (v - lo) / (hi - lo)) * (f.H - f.pt - f.pb);
    yAxis(svg, f, lo, hi, y, fmtFn);
    bs.forEach((b, i) => { if (b.label) svg.appendChild(el('text', { x: x(i), y: f.H - 6, 'text-anchor': 'middle' }, b.label)); });
    const line = pts.map(([i, v], k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
    const area = line + `L${x(pts[pts.length - 1][0]).toFixed(1)},${f.H - f.pb}L${x(pts[0][0]).toFixed(1)},${f.H - f.pb}Z`;
    svg.appendChild(el('path', { d: area, fill: 'rgba(90,200,110,.16)' }));
    svg.appendChild(el('path', { d: line, fill: 'none', stroke: '#5ac86e', 'stroke-width': 3, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    pts.forEach(([i, v]) => svg.appendChild(el('circle', { cx: x(i), cy: y(v), r: 3.5, fill: '#5ac86e' })));
    if (goalVal != null) goalLine(svg, f, y(goalVal), goalText);
  }
  function weightMeans() {
    const t = today(), wk = mondayOf(t), pwk = addDays(wk, -7), mk = t.slice(0, 7);
    const pm = toD(t); pm.setDate(1); pm.setMonth(pm.getMonth() - 1); const pmk = isoDate(pm).slice(0, 7);
    const ds = Object.keys(db.weights);
    const m = (pred) => mean(ds.filter(pred).map((d) => db.weights[d]));
    const set = (id, v) => { $(id).textContent = v == null ? '–' : fmt1(v) + ' kg'; };
    set('wWeek', m((d) => d >= wk && d <= addDays(wk, 6))); set('wPrevWeek', m((d) => d >= pwk && d < wk));
    set('wMonth', m((d) => d.slice(0, 7) === mk)); set('wPrevMonth', m((d) => d.slice(0, 7) === pmk));
  }
  function renderStats() {
    if (!db) return;
    renderKcal(); renderProtein(); renderMacro(); renderCalibInfo();
    lineChart('chartWeight', ranges.weight, (kg) => kg, db.goalKg, db.goalKg != null ? `Zielgewicht (${fmt1(db.goalKg)} kg)` : '', fmt1, 0.5);
    weightMeans();
    if (db.heightCm) {
      const gb = db.goalKg != null ? bmi(db.goalKg) : null;
      lineChart('chartBmi', ranges.bmi, (kg) => bmi(kg), gb, gb != null ? `Ziel-BMI (${fmt1(gb)})` : '', fmt1, 0.3);
      const lw = lastWeightUpTo(today()), b = bmi(lw);
      $('bmiInfo').textContent = b ? `Aktuell ${fmt1(b)}: ${bmiCat(b)} (Einteilung nach WHO für Erwachsene). BMI = Gewicht ÷ Größe².` : 'Noch kein Gewicht erfasst.';
    } else { chartFrame($('chartBmi')); $('bmiInfo').textContent = 'Für den BMI bitte unter Einstellungen deine Größe eintragen.'; }
  }
  function renderAll() { renderDiary(); if (!$('pageStats').classList.contains('hidden')) renderStats(); }
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (db && !$('pageStats').classList.contains('hidden')) renderStats(); }, 150); });

  // ----- Gewichtsliste -----
  function renderWList() {
    const ds = Object.keys(db.weights).sort().reverse();
    $('wList').innerHTML = ds.length ? ds.map((d) => `<div class="pick" data-day="${esc(d)}"><div>${esc(toD(d).toLocaleDateString('de-CH', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }))}</div><div>${fmt1(db.weights[d])} kg <span class="muted">· löschen</span></div></div>`).join('')
      : '<p class="muted small">Noch keine Einträge.</p>';
  }
  $('wListBtn').addEventListener('click', () => { renderWList(); $('wListDlg').showModal(); });
  $('wListClose').addEventListener('click', () => $('wListDlg').close());
  $('wList').addEventListener('click', (e) => {
    const r = e.target.closest('.pick[data-day]'); if (!r || !(r.dataset.day in db.weights)) return;
    if (!confirm(`Gewicht vom ${toD(r.dataset.day).toLocaleDateString('de-CH')} löschen?`)) return;
    delete db.weights[r.dataset.day]; save(); renderWList(); renderStats(); renderWeightCard();
  });

  // ================= Einstellungen =================
  let kcalMode = 'manual';
  function setKcalMode(m) {
    kcalMode = m;
    $('kcalModeSeg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.m === m));
    $('autoPane').classList.toggle('hidden', m !== 'auto'); $('manualKcalPane').classList.toggle('hidden', m !== 'manual');
    renderCalcBox();
  }
  $('kcalModeSeg').addEventListener('click', (e) => { const b = e.target.closest('button[data-m]'); if (b) setKcalMode(b.dataset.m); });
  // Vorschau der Berechnung mit den (noch nicht gespeicherten) Formularwerten
  function formProfile() {
    const h = numOrNull($('gHeight').value), gw = numOrNull($('gWeight').value);
    return { sex: oneOf($('pSex').value, ['m', 'f'], null), birth: validDate($('pBirth').value) ? $('pBirth').value : null,
      activity: oneOf(Number($('pAct').value), ACTIVITY, 1.2), deficit: oneOf(Number($('pDef').value), DEFICITS, 500),
      heightCm: inRange(h, 100, 250) ? h : null, goalKg: inRange(gw, 20, 400) ? gw : null };
  }
  function renderCalcBox() {
    $('calibReset').disabled = !adjFor(today());
    const f = formProfile();
    $('defVal').textContent = f.deficit;
    $('proteinInfo').textContent = f.goalKg != null ? `Proteinziel: Zielgewicht ${fmt1(f.goalKg)} kg × 1,6 = ${Math.round(f.goalKg * 1.6)} g pro Tag. Für Fett und Kohlenhydrate gibt es kein Ziel.` : 'Proteinziel: trage ein Zielgewicht ein (Zielgewicht × 1,6 g).';
    const saved = { profile: db.profile, heightCm: db.heightCm };
    db.profile = { ...db.profile, ...f, mode: 'auto' }; db.heightCm = f.heightCm;
    const c = calcFor(today());
    db.profile = saved.profile; db.heightCm = saved.heightCm;
    const box = $('calcBox');
    if (c.missing) { box.textContent = 'Für die Berechnung fehlt: ' + c.missing.join(', ') + '.'; return; }
    const row = (a, b, cls) => `<div class="row ${cls || ''}"><span>${a}</span><span>${b}</span></div>`;
    box.innerHTML = row(`Grundumsatz (${fmt1(c.kg)} kg, ${c.age} J.)`, fmt0(c.bmr) + ' kcal')
      + row(`× Aktivität ${f.activity === 1 ? '1,0' : String(f.activity).replace('.', ',')}`, fmt0(c.base) + ' kcal')
      + (c.adj ? row('Persönliche Anpassung', signed(c.adj) + ' kcal') : '')
      + row('− Einsparung', f.deficit + ' kcal')
      + row('Tagesziel', fmt0(c.goal) + ' kcal', 'total')
      + '<div class="note">Grundumsatz nach der Mifflin-St-Jeor-Formel (1990). Das ist eine Schätzung; der echte Bedarf kann abweichen. Wie Arise genau rechnet, ist mir nicht bekannt.</div>';
  }
  $('calibReset').addEventListener('click', () => {
    if (!adjFor(today())) return;
    confirmDelete('Die persönliche Anpassung wird entfernt. Dein Tagesziel wird wieder nur aus der Formel berechnet, und der 28-Tage-Zeitraum beginnt neu.', () => { setAdj(0); save(); renderCalcBox(); renderDiary(); toast('Auf Standard zurückgesetzt'); }, 'Zurücksetzen');
  });
  ['pSex', 'pBirth', 'pAct', 'pDef', 'gHeight', 'gWeight'].forEach((id) => $(id).addEventListener('input', renderCalcBox));
  function fillSettings() {
    renderFaceInfo();
    const s = (v) => (v == null ? '' : String(v)), p = db.profile;
    $('pSex').value = p.sex || ''; $('pBirth').value = p.birth || ''; $('pBirth').max = today();
    $('pAct').value = String(p.activity); $('pDef').value = String(p.deficit);
    $('gKcal').value = s(db.goals.kcal); $('gHeight').value = s(db.heightCm); $('gWeight').value = s(db.goalKg);
    setKcalMode(p.mode);
    fillConn(); fillStabi(); fillRemind();
    $('storageInfo').textContent = '';
    if (navigator.storage && navigator.storage.persisted) navigator.storage.persisted().then((x) => { $('storageInfo').textContent = x ? 'Der Browser hat den Speicher als dauerhaft markiert.' : 'Der Browser hat den Speicher nicht als dauerhaft markiert. Bitte regelmäßig ein Backup exportieren.'; }).catch(() => {});
  }
  $('goalsForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = ['gKcal', 'gHeight', 'gWeight'].map((id) => numOrNull($(id).value));
    if (v.some((x) => Number.isNaN(x))) { toast('Bitte nur Zahlen eingeben'); return; }
    if (v[1] != null && !inRange(v[1], 100, 250)) { toast('Größe bitte in cm (100–250)'); return; }
    if (v[2] != null && !inRange(v[2], 20, 400)) { toast('Zielgewicht zwischen 20 und 400 kg'); return; }
    const f = formProfile();
    db.goals = { ...db.goals, kcal: cleanNum(v[0], 20000) };
    db.heightCm = v[1] == null ? null : r1(v[1]); db.goalKg = v[2] == null ? null : r1(v[2]);
    db.profile = { sex: f.sex, birth: f.birth, activity: f.activity, deficit: f.deficit, mode: kcalMode };
    save(); renderDiary(); renderCalcBox(); toast('Gespeichert');
  });
  $('lockNowBtn').addEventListener('click', () => lock());
  // ----- Face ID -----
  async function renderFaceInfo() {
    const on = !!(key && key.pk);
    $('faceSetupBtn').textContent = on ? 'Face ID entfernen' : 'Face ID einrichten';
    if (on) { $('faceInfo').textContent = 'Face ID ist eingerichtet. Beim Öffnen fragt die App automatisch danach; das Passwort funktioniert weiterhin.'; return; }
    $('faceInfo').textContent = (await Passkey.supported()) ? 'Entsperren per Face ID über einen Passkey im iCloud-Schlüsselbund. Dein Passwort bleibt als Ersatz bestehen.' : 'Auf diesem Gerät/Browser ist kein Face ID / Passkey verfügbar.';
  }
  $('faceSetupBtn').addEventListener('click', async () => {
    if (!key) return;
    if (key.pk) {
      confirmDelete('Face ID wird für diese App entfernt. Du entsperrst dann nur noch mit dem Passwort. Den Passkey selbst kannst du zusätzlich in der Passwörter-App löschen.', async () => { Vault.clearPasskey(key); await save(); renderFaceInfo(); toast('Face ID entfernt'); });
      return;
    }
    $('faceSetupBtn').disabled = true;
    try {
      const r = await Passkey.register();
      await Vault.setPasskey(key, r.prf, r.credId, r.salt); r.prf.fill(0);
      await save(); toast('Face ID eingerichtet');
    } catch (e) {
      toast(e && e.message === 'noprf' ? 'Dein Gerät unterstützt Face ID für diese App nicht (PRF fehlt).' : e && e.name === 'NotAllowedError' ? 'Abgebrochen' : 'Face ID konnte nicht eingerichtet werden');
    } finally { $('faceSetupBtn').disabled = false; renderFaceInfo(); }
  });
  $('wipeBtn').addEventListener('click', () => {
    if (!confirm('Alle Daten auf diesem Gerät endgültig löschen? Das kann nicht rückgängig gemacht werden.')) return;
    if (!confirm('Wirklich? Ohne Backup sind die Daten danach weg.')) return;
    Reminder.drop(); localStorage.removeItem(VAULT_KEY); lock(); toast('Alle Daten gelöscht');
  });

  // ----- Passwort-Dialog (Ändern / Import) -----
  let pwMode = null, pwVault = null;
  function openPw(m, vault) {
    pwMode = m; pwVault = vault || null;
    $('pwTitle').textContent = m === 'change' ? 'Passwort ändern' : 'Backup importieren';
    $('pwText').textContent = m === 'change' ? `Mindestens ${MIN_PW} Zeichen.` : 'Passwort eingeben, das beim Export des Backups galt. Die Daten in der App werden durch das Backup ersetzt.';
    $('pwOldWrap').firstChild.textContent = m === 'change' ? 'Aktuelles Passwort' : 'Passwort des Backups';
    $('pwNewWrap').classList.toggle('hidden', m !== 'change'); $('pwNew2Wrap').classList.toggle('hidden', m !== 'change');
    ['pwOld', 'pwNew', 'pwNew2'].forEach((id) => { $(id).value = ''; }); $('pwErr').textContent = '';
    $('pwDlg').showModal();
  }
  $('pwCancel').addEventListener('click', () => $('pwDlg').close());
  $('pwDlg').addEventListener('close', () => { ['pwOld', 'pwNew', 'pwNew2'].forEach((id) => { $(id).value = ''; }); pwVault = null; });
  $('pwForm').addEventListener('submit', async (e) => {
    e.preventDefault(); $('pwErr').textContent = ''; $('pwOk').disabled = true;
    try {
      if (pwMode === 'change') {
        try { await Vault.open(storedVault(), $('pwOld').value); } catch (err) { $('pwErr').textContent = 'Aktuelles Passwort ist falsch.'; return; }
        if ($('pwNew').value.length < MIN_PW) { $('pwErr').textContent = `Neues Passwort: mindestens ${MIN_PW} Zeichen.`; return; }
        if ($('pwNew').value !== $('pwNew2').value) { $('pwErr').textContent = 'Die neuen Passwörter stimmen nicht überein.'; return; }
        await Vault.setPassword(key, $('pwNew').value); await save();
        $('pwDlg').close(); toast('Passwort geändert. Ältere Backups brauchen weiter das alte Passwort.'); renderFaceInfo();
      } else {
        let r; try { r = await Vault.open(pwVault, $('pwOld').value); } catch (err) { $('pwErr').textContent = 'Passwort falsch oder Datei beschädigt.'; return; }
        db = sanitize(r.data); await save(); $('pwDlg').close(); renderAll(); fillSettings(); toast('Backup importiert');
      }
    } finally { $('pwOk').disabled = false; }
  });
  $('changePwBtn').addEventListener('click', () => openPw('change'));

  // ----- Backup -----
  $('exportBtn').addEventListener('click', async () => {
    await save();
    const vault = storedVault(); if (!vault) return;
    const name = `gesundheit-backup-${today()}.json`;
    const file = new File([JSON.stringify(vault)], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return; } catch (err) { if (err.name === 'AbortError') return; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
  $('importBtn').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', async () => {
    const f = $('importFile').files[0]; $('importFile').value = '';
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) { toast('Datei ist zu groß'); return; }
    let parsed; try { parsed = JSON.parse(await f.text()); } catch (err) { toast('Keine gültige Backup-Datei'); return; }
    if (!Vault.isVault(parsed)) { toast('Keine verschlüsselte Backup-Datei dieser App'); return; }
    openPw('import', parsed);
  });

  // ================= Sport & Verbindungen (Garmin, Footbar über eigenen Server-Teil) =================
  const FB_DETAIL_PER_SYNC = 8; // Footbar-Gratistarif: 100 Anfragen pro Woche
  const ERR_TEXT = {
    no_token: 'Noch kein Zugangscode eingerichtet (Einstellungen → Verbindungen).',
    unauthorized: 'Zugangscode wird abgelehnt. Ist er in Cloudflare als Secret APP_TOKEN hinterlegt?',
    forbidden: 'Server lehnt die Adresse der App ab.',
    network: 'Server nicht erreichbar (offline?).', timeout: 'Server antwortet nicht.',
    push_not_configured: 'Mitteilungen sind auf dem Server noch nicht eingerichtet.', push_not_active: 'Auf dem Server ist keine Erinnerung aktiv. Bitte aus- und wieder einschalten.',
    push_expired: 'Die Push-Adresse ist abgelaufen. Bitte aus- und wieder einschalten.', push_failed: 'Apple hat die Mitteilung nicht angenommen.',
    garmin_key_missing: 'Garmin-Key fehlt in Cloudflare.', garmin_token_failed: 'Garmin lehnt den Key ab (abgelaufen oder gelöscht?).',
    garmin_token_format_unknown: 'Garmin-Antwort hat ein unerwartetes Format.', garmin_rate_limited: 'Garmin: zu viele Anfragen, später erneut versuchen.',
    footbar_not_configured: 'Footbar-Zugang fehlt in Cloudflare.', footbar_not_connected: 'Footbar ist noch nicht verbunden.',
    footbar_rate_limited: 'Footbar-Limit erreicht (Gratistarif: 100 Anfragen pro Woche).',
  };
  const errText = (r) => ERR_TEXT[r.error] || `Fehler (${r.error || r.status || 'unbekannt'})`;
  const hasToken = () => !!(db && db.conn.token);
  const ACT_NAMES = { running: 'Laufen', cycling: 'Radfahren', walking: 'Gehen', hiking: 'Wandern', strength_training: 'Krafttraining',
    swimming: 'Schwimmen', lap_swimming: 'Schwimmen', soccer: 'Fußball', football: 'Fußball', indoor_cardio: 'Cardio', training: 'Training', match: 'Spiel' };
  const actIcon = (a) => (a.src === 'footbar' || /soccer|football/.test(a.type) ? '⚽' : /cycl/.test(a.type) ? '🚴' : /swim/.test(a.type) ? '🏊' : /strength/.test(a.type) ? '🏋️' : /walk|hik/.test(a.type) ? '🚶' : '🏃');
  const fmtDur = (s) => { if (s == null) return ''; const m = Math.round(s / 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
  const fmtKm = (m) => (m == null ? '' : `${(m / 1000).toLocaleString('de-CH', { maximumFractionDigits: 2 })} km`);

  // ----- Verbrannte Kalorien -----
  // Footbar liefert keine Kalorien. Vorsichtige Schätzung (eher zu niedrig):
  // MET-Wert 7,0 = "Soccer, casual, general" (2024 Adult Compendium, Code 15610), der niedrigste Fußball-Wert
  // außer Walking Football. 1 MET ≈ 1 kcal pro kg und Stunde (Compendium). Abgezogen wird 1 MET (Ruhe),
  // weil der Grundumsatz schon bei Garmin enthalten ist. Zeit: das Kürzere aus Spielzeit und Dauer. Abgerundet.
  const MET_SOCCER_LOW = 7.0;
  function footbarKcal(a) {
    const kg = lastWeightUpTo(a.date); if (kg == null) return null;
    const secs = [a.playing, a.dur].filter((x) => typeof x === 'number' && x > 0);
    if (!secs.length) return null;
    return Math.floor((MET_SOCCER_LOW - 1) * kg * (Math.min(...secs) / 3600));
  }
  const toMin = (hm) => (/^\d{2}:\d{2}$/.test(hm) ? Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3)) : null);
  // Hat Garmin das Training schon als Aktivität erfasst? Im Zweifel ja (dann wird nichts addiert).
  function coveredByGarmin(fb) {
    const fs = toMin(fb.time), fe = fs == null ? null : fs + (fb.dur || 0) / 60;
    return db.sport.acts.some((g) => {
      if (g.src !== 'garmin' || g.date !== fb.date) return false;
      const gs = toMin(g.time);
      if (fs == null || gs == null) return /soccer|football/.test(g.type);
      const ge = gs + (g.dur || 0) / 60;
      return gs < fe && fs < ge;
    });
  }
  // Bonus = in Aktivität verbrannte kcal (Grundumsatz zählt nicht, der steckt schon im Ziel).
  function burnBonus(iso) {
    const g = db.sport.daily[iso];
    const active = g && g.kcalActive != null ? g.kcalActive : null;
    const fb = db.sport.acts.filter((a) => a.src === 'footbar' && a.date === iso).map((a) => {
      const est = footbarKcal(a);
      return { est, covered: est != null && !!g && coveredByGarmin(a) };
    });
    const total = (active || 0) + fb.reduce((x, f) => x + (f.est != null && !f.covered ? f.est : 0), 0);
    return { has: !!g || fb.length > 0, active, fb, total };
  }
  function renderBurn(iso) {
    const b = burnBonus(iso);
    if (!b.has) {
      $('burnBody').innerHTML = `<p class="muted small">${hasToken() ? 'Keine Garmin-Daten für diesen Tag.' : 'Garmin ist noch nicht verbunden (Einstellungen → Verbindungen).'}</p>`;
      return;
    }
    const rows = [];
    if (b.active != null) rows.push(['Aktivität (Garmin)', fmt0(b.active)]);
    for (const f of b.fb) {
      if (f.est == null) rows.push(['Fußball (Footbar)', 'kein Gewicht für Schätzung']);
      else if (f.covered) rows.push(['Fußball (Footbar)', `≈ ${fmt0(f.est)}, schon bei Garmin`]);
      else rows.push(['Fußball (Footbar, Schätzung)', '≈ ' + fmt0(f.est)]);
    }
    const p = db.profile;
    // × 1,2 deckt Verdauung und leichten Alltag ab, Bewegung kommt von Garmin dazu. Höhere Faktoren enthalten schon Sport.
    const hint = p.mode === 'auto' && p.activity > 1.2 && b.active != null
      ? `<p class="muted small warn">Achtung: Dein Aktivitätsfaktor × ${String(p.activity).replace('.', ',')} enthält schon Sport. Zusammen mit dem Bonus würde er doppelt zählen. Besser unter Einstellungen „sitzend“ (× 1,2) wählen.</p>` : '';
    $('burnBody').innerHTML = `<div class="burn">${rows.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}
      <div class="sum"><span>Bonus für heute</span><b class="pos">+${fmt0(b.total)} kcal</b></div></div>
      <p class="muted small">Wird zu deinem Ziel addiert. ${iso === today() ? 'Garmin-Werte für heute: Stand der letzten Synchronisation. ' : ''}Fußball-Schätzung bewusst vorsichtig (eher zu niedrig).</p>${hint}`;
  }

  function renderSport() {
    if (!db) return;
    renderStabi();
    const sp = db.sport, t = today(), mon = mondayOf(t);
    $('syncInfo').textContent = !hasToken() ? 'Zuerst unter Einstellungen → Verbindungen einen Zugangscode einrichten.'
      : sp.lastSync ? `Zuletzt synchronisiert: ${new Date(sp.lastSync).toLocaleString('de-CH', { dateStyle: 'short', timeStyle: 'short' })}` : 'Noch nicht synchronisiert.';
    const week = sp.acts.filter((a) => a.date >= mon && a.date <= t);
    $('spCount').textContent = String(week.length);
    $('spTime').textContent = week.length ? fmtDur(week.reduce((x, a) => x + (a.dur || 0), 0)) : '–';
    const dist = week.reduce((x, a) => x + (a.dist || 0), 0);
    $('spDist').textContent = dist ? fmtKm(dist) : '–';
    const act = Object.values(sp.daily).filter((d) => d.date >= mon && d.date <= t && d.kcalActive != null);
    $('spKcal').textContent = act.length ? fmt0(act.reduce((x, d) => x + d.kcalActive, 0)) : '–';
    renderRuns();
    const acts = sp.acts.slice().sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)).slice(0, 40);
    $('actList').innerHTML = acts.length ? acts.map((a) => {
      const title = a.src === 'footbar' ? `Footbar: ${ACT_NAMES[a.type] || 'Fußball'}` : (a.name || ACT_NAMES[a.type] || 'Aktivität');
      const meta = [toD(a.date).toLocaleDateString('de-CH', { weekday: 'short', day: '2-digit', month: '2-digit' }) + (a.time ? ' ' + a.time : ''),
        fmtDur(a.dur), a.dist ? fmtKm(a.dist) : '', a.kcal ? `${fmt0(a.kcal)} kcal` : '', a.hr ? `Ø ${fmt0(a.hr)} bpm` : '',
        a.sprints != null ? `${fmt0(a.sprints)} Sprints` : '', a.sprintSpeed ? `max ${fmt(a.sprintSpeed * 3.6)} km/h` : '',
        a.balls != null ? `${fmt0(a.balls)} Ballkontakte` : '', a.load != null ? `Load ${fmt0(a.load)}` : '',
        a.src === 'footbar' && footbarKcal(a) != null ? `≈ ${fmt0(footbarKcal(a))} kcal (Schätzung)` : ''].filter(Boolean).join(' · ');
      return `<div class="pick static"><div><div>${actIcon(a)} ${esc(title)}</div><div class="meta">${esc(meta)}</div></div></div>`;
    }).join('') : '<p class="muted small">Noch keine Aktivitäten.</p>';
    const days = []; for (let i = 0; i < 7; i++) days.push(addDays(t, -i));
    const rows = days.map((d) => ({ d, s: sp.sleep[d], g: sp.daily[d] })).filter((x) => x.s || x.g);
    $('dayList').innerHTML = rows.length ? rows.map(({ d, s, g }) => {
      const meta = [s && s.sleep != null ? `Schlaf ${fmtDur(s.sleep)}` : '', s && s.deep != null ? `Tief ${fmtDur(s.deep)}` : '',
        g && g.steps != null ? `${fmt0(g.steps)} Schritte` : '', g && g.restHr != null ? `Ruhepuls ${fmt0(g.restHr)}` : '',
        g && g.stress != null ? `Stress ${fmt0(g.stress)}` : '', g && g.bbMax != null ? `Body Battery max ${fmt0(g.bbMax)}` : ''].filter(Boolean).join(' · ');
      return `<div class="pick static"><div><div>${esc(toD(d).toLocaleDateString('de-CH', { weekday: 'long', day: '2-digit', month: '2-digit' }))}</div><div class="meta">${esc(meta)}</div></div></div>`;
    }).join('') : '<p class="muted small">Noch keine Tageswerte.</p>';
  }

  // ----- Lauf-Dashboard -----
  let runRange = 'week', runFilter = '', runSel = null, runPickId = null;
  const RUN_COL = '#4a6cf7', RUN_COL_SEL = '#f2f2f4';
  const dm = (iso, y) => toD(iso).toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', ...(y ? { year: '2-digit' } : {}) });
  const km1 = (m) => fmt1(m / 1000);
  // Letzte 12 Wochen (Mo–So) bzw. 12 Kalendermonate, der letzte Zeitraum läuft noch.
  function runBuckets() {
    const t = today(), out = [];
    for (let i = 11; i >= 0; i--) {
      if (runRange === 'week') {
        const a = addDays(mondayOf(t), -7 * i), b = addDays(a, 6);
        out.push({ a, b, label: i % 3 === 2 ? dm(a) : '', name: `${dm(a)}–${dm(b)}` });
      } else {
        const s = toD(t); s.setDate(1); s.setMonth(s.getMonth() - i);
        const e = new Date(s); e.setMonth(e.getMonth() + 1); e.setDate(0);
        out.push({ a: isoDate(s), b: isoDate(e), label: i % 2 === 0 ? s.toLocaleDateString('de-CH', { month: 'short' }).slice(0, 3) : '', name: s.toLocaleDateString('de-CH', { month: 'short', year: 'numeric' }) });
      }
    }
    return out;
  }
  // Unterschied in Worten. Nur beim Tempo gilt eine Richtung als besser; Puls und Distanz bleiben neutral.
  const delta = (v, f) => (v > 0 ? '+' : v < 0 ? '−' : '±') + f(Math.abs(v));
  function paceDiff(now, before) {
    const d = Math.round(now) - Math.round(before);
    return d === 0 ? 'gleich' : `<span class="${d < 0 ? 'pos' : ''}">${Math.abs(d)} s ${d < 0 ? 'schneller' : 'langsamer'}</span>`;
  }
  const hrDiff = (now, before) => (now == null || before == null ? '–' : `${delta(Math.round(now) - Math.round(before), fmt0)} bpm`);
  const runTypeOf = (r) => db.sport.runTypes[r.id] || null;
  const mpbText = (v) => (v == null ? '–' : v.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const mpbDiff = (now, before) => (now == null || before == null ? '–' : delta(Math.round(now * 100) - Math.round(before * 100), (v) => mpbText(v / 100)));
  const hrText = (v) => (v == null ? '–' : fmt0(v));

  function runChart(id, bs, sel, valueOf, fmtFn, kind) {
    const svg = $(id), f = chartFrame(svg);
    f.H = 150; svg.setAttribute('viewBox', `0 0 ${f.W} ${f.H}`);
    const pts = bs.map((b, i) => [i, b.s ? valueOf(b.s) : null]).filter(([, v]) => v != null);
    if (!pts.length) { svg.appendChild(el('text', { x: f.W / 2, y: f.H / 2, 'text-anchor': 'middle' }, 'Keine Werte in diesem Zeitraum')); return; }
    const vs = pts.map(([, v]) => v), bar = kind === 'bar';
    // Achse auf 4 gleiche, ganze Schritte runden, damit die Beschriftung stimmt.
    const pad = bar ? 0 : 4, lo = bar ? 0 : Math.floor(Math.min(...vs) - pad), st = Math.max(1, Math.ceil((Math.max(...vs) + pad - lo) / 4)), hi = lo + 4 * st;
    const h = f.H - f.pt - f.pb, slot = (f.W - f.pl - f.pr) / bs.length, x = (i) => f.pl + slot * (i + 0.5);
    const y = (v) => { const p = (v - lo) / (hi - lo); return f.pt + (kind === 'pace' ? p : 1 - p) * h; };
    yAxis(svg, f, lo, hi, y, fmtFn);
    bs.forEach((b, i) => { if (b.label) svg.appendChild(el('text', { x: x(i), y: f.H - 6, 'text-anchor': 'middle' }, b.label)); });
    if (bar) {
      const bw = Math.min(24, slot * 0.6);
      pts.forEach(([i, v]) => { const yy = Math.min(y(v), y(0) - 2), r = Math.min(4, y(0) - yy);
        svg.appendChild(el('path', { d: `M${x(i) - bw / 2},${y(0)}V${yy + r}q0,${-r} ${r},${-r}H${x(i) + bw / 2 - r}q${r},0 ${r},${r}V${y(0)}Z`, fill: i === sel ? RUN_COL_SEL : RUN_COL })); });
    } else {
      svg.appendChild(el('path', { d: pts.map(([i, v], k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(''), fill: 'none', stroke: RUN_COL, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
      pts.forEach(([i, v]) => svg.appendChild(el('circle', { cx: x(i), cy: y(v), r: i === sel ? 6 : 4, fill: i === sel ? RUN_COL_SEL : RUN_COL, stroke: '#161618', 'stroke-width': 2 })));
    }
    svg.onclick = (e) => {
      const r = svg.getBoundingClientRect(), i = Math.floor(((e.clientX - r.left) / r.width * f.W - f.pl) / slot);
      if (bs[i] && bs[i].s) { runSel = bs[i].a; renderRuns(); }
    };
  }

  // Hinweis zum Wochenumfang: immer über alle Läufe, unabhängig vom Lauftyp-Filter.
  function renderRunLoad(all) {
    const t = today(), w = Running.weekLoad(all, (n) => addDays(mondayOf(t), -7 * n)), box = $('runWarn');
    box.className = w.warn ? 'run-warn' : 'muted small';
    if (!all.length) box.textContent = '';
    else if (!db.sport.runFrom || db.sport.runFrom > w.from) box.textContent = 'Wochenumfang: Für den Vergleich fehlen noch Läufe der letzten 4 Wochen.';
    else if (w.pct == null) box.textContent = `Diese Woche ${km1(w.dist)} km. In den 4 Wochen davor gibt es keinen Lauf zum Vergleichen.`;
    else {
      const diff = `${fmt0(Math.abs(w.pct))} % ${w.pct >= 0 ? 'über' : 'unter'} dem Wochenschnitt der 4 Wochen davor (${km1(w.avg)} km)`;
      box.textContent = w.warn ? `⚠️ Diese Woche ${km1(w.dist)} km, das sind ${diff}. Hinweis ab mehr als ${Running.WARN_PCT} %.` : `Diese Woche ${km1(w.dist)} km, bisher ${diff}.`;
    }
  }

  function renderRuns() {
    const all = Running.runsOf(db.sport.acts), runs = runFilter ? all.filter((r) => runTypeOf(r) === runFilter) : all, bs = runBuckets(), t = today();
    renderRunLoad(all);
    const open = runFilter ? all.filter((r) => r.date >= bs[0].a && !runTypeOf(r)).length : 0;
    for (const b of bs) b.s = Running.summary(runs.filter((r) => r.date >= b.a && r.date <= b.b));
    const filled = bs.map((b, i) => i).filter((i) => bs[i].s);
    $('runBody').classList.toggle('hidden', !filled.length);
    $('runMoreBtn').classList.toggle('hidden', !hasToken());
    const from = db.sport.runFrom;
    $('runInfo').textContent = (filled.length ? '' : all.length ? `Keine Läufe${runFilter ? ` vom Typ „${Running.TYPES[runFilter]}“` : ''} in diesem Zeitraum. ` : 'Noch keine Läufe mit Distanz und Zeit von Garmin. ')
      + (from ? `Garmin-Läufe geladen ab ${toD(from).toLocaleDateString('de-CH')}.` : 'Ältere Läufe werden beim nächsten Synchronisieren geladen.');
    if (open) $('runInfo').textContent += ` ${open === 1 ? '1 Lauf' : `${open} Läufe`} in diesem Zeitraum ohne Lauftyp, hier nicht enthalten.`;
    if (filled.length) {
      let sel = filled.find((i) => bs[i].a === runSel); if (sel == null) sel = filled[filled.length - 1];
      const prev = filled.filter((i) => i < sel).pop(), A = bs[sel], P = prev == null ? null : bs[prev];
      const running = A.b >= t && A.a <= t;
      const row = (k, now, before, diff) => `<tr><td>${k}</td><td>${now}</td><td>${before}</td><td>${diff}</td></tr>`;
      $('runCompare').innerHTML = `<table class="run-t"><tr><th></th><th>${esc(A.name)}${running ? ' (läuft)' : ''}</th><th>${P ? esc(P.name) : 'davor'}</th><th>Unterschied</th></tr>
        ${row('Läufe', A.s.n, P ? P.s.n : '–', P ? delta(A.s.n - P.s.n, fmt0) : '–')}
        ${row('Distanz', `${km1(A.s.dist)} km`, P ? `${km1(P.s.dist)} km` : '–', P ? `${delta(r1(A.s.dist / 1000) - r1(P.s.dist / 1000), fmt1)} km` : '–')}
        ${row('Längster', `${km1(A.s.longest)} km`, P ? `${km1(P.s.longest)} km` : '–', P ? `${delta(r1(A.s.longest / 1000) - r1(P.s.longest / 1000), fmt1)} km` : '–')}
        ${row('m/Schlag', mpbText(A.s.mpb), P ? mpbText(P.s.mpb) : '–', P ? mpbDiff(A.s.mpb, P.s.mpb) : '–')}
        ${row('Tempo', Running.fmtPace(A.s.pace), P ? Running.fmtPace(P.s.pace) : '–', P ? paceDiff(A.s.pace, P.s.pace) : '–')}
        ${row('Ø Puls', hrText(A.s.hr), P ? hrText(P.s.hr) : '–', P ? hrDiff(A.s.hr, P.s.hr) : '–')}</table>`;
      runChart('runDist', bs, sel, (s) => s.dist / 1000, fmt0, 'bar');
      runChart('runLong', bs, sel, (s) => s.longest / 1000, fmt0, 'bar');
      runChart('runEff', bs, sel, (s) => (s.mpb == null ? null : s.mpb * 100), (v) => mpbText(v / 100), 'line');
      runChart('runPace', bs, sel, (s) => s.pace, Running.fmtPace, 'pace');
      runChart('runHr', bs, sel, (s) => s.hr, fmt0, 'line');
      $('runTable').innerHTML = `<table class="run-t"><tr><th>Zeitraum</th><th>km</th><th>längster</th><th>min/km</th><th>Puls</th><th>m/Schlag</th></tr>${filled.slice().reverse().map((i) => { const { name, s } = bs[i];
        return `<tr><td>${esc(name)}<small>${s.n === 1 ? '1 Lauf' : `${s.n} Läufe`}</small></td><td>${km1(s.dist)}</td><td>${km1(s.longest)}</td><td>${Running.fmtPace(s.pace)}</td><td>${hrText(s.hr)}</td><td>${mpbText(s.mpb)}</td></tr>`; }).join('')}</table>`;
    }
    renderRunPick(all);
  }

  function renderRunPick(runs) {
    $('runPickCard').classList.toggle('hidden', !runs.length); if (!runs.length) return;
    const run = runs.find((r) => r.id === runPickId) || runs[0], sel = $('runPick');
    sel.replaceChildren(...runs.map((r) => { const o = document.createElement('option'); o.value = r.id; o.textContent = `${dm(r.date, true)} · ${km1(r.dist)} km · ${r.name || 'Laufen'}`; return o; }));
    sel.value = run.id;
    const ty = runTypeOf(run), ts = $('runType');
    ts.replaceChildren(...[['', 'nicht festgelegt'], ...Object.entries(Running.TYPES)].map(([v, n]) => { const o = document.createElement('option'); o.value = v; o.textContent = n; return o; }));
    ts.value = ty || '';
    const open = runs.filter((r) => !runTypeOf(r) && r.id !== run.id).length;
    $('runNextBtn').classList.toggle('hidden', !open);
    $('runNextBtn').textContent = `Nächster Lauf ohne Typ (${open})`;
    const prev = Running.similarBefore(runs, run, runTypeOf), one = Running.summary([run]), avg = Running.summary(prev);
    const row = (r, cls) => { const s = Running.summary([r]); return `<tr class="${cls}"><td>${dm(r.date, true)}<small>${fmtDur(r.dur)}${runTypeOf(r) ? ` · ${Running.TYPES[runTypeOf(r)]}` : ''}</small></td><td>${km1(r.dist)}</td><td>${Running.fmtPace(s.pace)}</td><td>${hrText(s.hr)}</td><td>${mpbText(s.mpb)}</td></tr>`; };
    $('runPickBody').innerHTML = `<table class="run-t"><tr><th>Datum</th><th>km</th><th>min/km</th><th>Puls</th><th>m/Schlag</th></tr>${row(run, 'sel')}${prev.map((r) => row(r, '')).join('')}</table>`
      + (avg ? `<p>Gegenüber ${prev.length === 1 ? 'der vorherigen ähnlichen Einheit' : `dem Schnitt der letzten ${prev.length} ähnlichen Einheiten`}: Tempo <b>${paceDiff(one.pace, avg.pace)}</b>${one.hr != null && avg.hr != null ? `, Puls <b>${hrDiff(one.hr, avg.hr)}</b>, Meter pro Herzschlag <b>${mpbDiff(one.mpb, avg.mpb)}</b>` : ''}.</p>`
        : `<p>Davor gibt es keinen geladenen Lauf mit ähnlicher Distanz${ty ? ` vom Typ „${Running.TYPES[ty]}“` : ''}.</p>`)
      + `<p class="muted small">${ty ? 'Verglichen wird nur mit Läufen vom gleichen Typ.' : 'Ohne Lauftyp wird mit allen Läufen verglichen.'} Ähnlich = Distanz höchstens 1 km kürzer oder länger, höchstens 3 Einheiten vor dem gewählten Lauf. Strecke, Höhenmeter und Wetter sind nicht berücksichtigt.</p>`;
  }
  $('runSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-r]'); if (!b || !db) return;
    runRange = b.dataset.r; runSel = null;
    $('runSeg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    renderRuns();
  });
  $('runTypeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-t]'); if (!b || !db) return;
    runFilter = b.dataset.t; runSel = null;
    $('runTypeSeg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    renderRuns();
  });
  $('runType').addEventListener('change', () => {
    if (!db) return;
    const id = $('runPick').value, ty = $('runType').value;
    runPickId = id; // Auswahl behalten, auch wenn es der vorausgewählte neueste Lauf ist
    if (Object.hasOwn(Running.TYPES, ty)) db.sport.runTypes[id] = ty; else delete db.sport.runTypes[id];
    save(); renderRuns();
  });
  $('runNextBtn').addEventListener('click', () => {
    if (!db) return;
    const runs = Running.runsOf(db.sport.acts), i = runs.findIndex((r) => r.id === $('runPick').value);
    const next = [...runs.slice(i + 1), ...runs.slice(0, Math.max(0, i))].find((r) => !runTypeOf(r));
    if (next) { runPickId = next.id; renderRunPick(runs); }
  });
  $('runPick').addEventListener('change', () => { if (db) { runPickId = $('runPick').value; renderRunPick(Running.runsOf(db.sport.acts)); } });
  $('runMoreBtn').addEventListener('click', () => runSync({ footbar: false, older: true }));

  // Der Server-Teil liefert höchstens 50 Aktivitäten pro Abruf. Kommt so viel zurück, Zeitraum halbieren.
  const ACT_LIMIT = 50;
  async function fetchActs(start, end, token) {
    const r = await Sync.call(`/garmin/activities?start=${start}&end=${end}`, token);
    if (!r.ok || !Array.isArray(r.data)) return { r, list: null };
    if (r.data.length < ACT_LIMIT || start === end) return { r, list: r.data.slice(0, 200).map(Sync.garminActivity) };
    const mid = addDays(start, Math.floor((toD(end) - toD(start)) / 86400000 / 2));
    const a = await fetchActs(start, mid, token); if (!a.list) return a;
    const b = await fetchActs(addDays(mid, 1), end, token); if (!b.list) return b;
    return { r, list: [...a.list, ...b.list] };
  }
  // Lädt rückwärts in 30-Tage-Schritten bis zum Zieldatum. Bei einem Fehler geht es beim nächsten Mal dort weiter.
  async function loadOlder(target, token, status) {
    const own = db; // nach Sperren und Entsperren ist db ein neues Objekt, dann abbrechen
    while (db === own && own.sport.runFrom > target) {
      const end = addDays(db.sport.runFrom, -1), s = addDays(end, -29), start = s < target ? target : s;
      status(`Garmin: ältere Aktivitäten ab ${toD(start).toLocaleDateString('de-CH')} …`);
      const { r, list } = await fetchActs(start, end, token);
      if (db !== own) return null;
      if (!list) return r;
      mergeActs(list); db.sport.runFrom = start; save(); // Zwischenstand behalten
    }
    return null;
  }

  function mergeActs(list) {
    const map = new Map(db.sport.acts.map((a) => [a.id, a]));
    for (const a of list) if (a) map.set(a.id, a);
    db.sport.acts = [...map.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3000);
  }

  let syncing = false;
  async function runSync(opts) {
    const { footbar = true, auto = false, older = false } = opts && typeof opts === 'object' && !(opts instanceof Event) ? opts : {};
    if (syncing || !db) return;
    if (!hasToken()) { if (!auto) toast(ERR_TEXT.no_token); return; }
    syncing = true; $('syncBtn').disabled = $('runMoreBtn').disabled = true;
    const own = db, token = db.conn.token, t = today(), msgs = [];
    const status = (m) => { $('syncStatus').textContent = m; };
    try {
      const from = (days) => addDays(t, -(days - 1));
      // Garmin
      status('Garmin: Aktivitäten …');
      // Letzte 30 Tage; war der letzte erfolgreiche Abruf länger her, ab dort (höchstens 1 Jahr), damit keine Lücke entsteht.
      const to = db.sport.runTo, start = to && to < from(30) ? (to < from(365) ? from(365) : to) : from(30);
      let { r, list: acts } = await fetchActs(start, t, token);
      if (db !== own) return;
      if (acts) {
        mergeActs(acts);
        if (!db.sport.runFrom || (to && to < start)) db.sport.runFrom = start;
        db.sport.runTo = t;
        status('Garmin: Tageswerte …');
        const d = await Sync.call(`/garmin/daily?start=${from(30)}&end=${t}`, token);
        if (d.ok && d.data && Array.isArray(d.data.data)) for (const x of d.data.data.slice(0, 400)) { const c = Sync.garminDaily(x); if (c) db.sport.daily[c.date] = c; }
        status('Garmin: Schlaf …');
        const s = await Sync.call(`/garmin/sleep?start=${from(30)}&end=${t}`, token);
        if (s.ok && Array.isArray(s.data)) for (const x of s.data.slice(0, 40)) { const c = Sync.garminSleep(x); if (c) db.sport.sleep[c.date] = c; }
        if (db.conn.garminWeight) {
          status('Garmin: Gewicht …');
          const w = await Sync.call(`/garmin/weight?start=${from(90)}&end=${t}`, token);
          let added = 0;
          if (w.ok) for (const x of Sync.garminWeights(w.data)) if (db.weights[x.date] == null && x.kg >= 20 && x.kg <= 400) { db.weights[x.date] = x.kg; added++; }
          if (added) msgs.push(added === 1 ? '1 Gewichtswert übernommen' : `${added} Gewichtswerte übernommen`);
        }
        // Für das Lauf-Dashboard: einmalig 12 Kalendermonate, per Knopf jeweils ein weiteres Jahr zurück.
        const y = toD(t); y.setDate(1); y.setMonth(y.getMonth() - 11);
        const nRuns = Running.runsOf(db.sport.acts).length;
        const err = await loadOlder(older && db.sport.runFrom <= isoDate(y) ? addDays(db.sport.runFrom, -365) : isoDate(y), token, status);
        if (db !== own) return;
        msgs.push('Garmin ok');
        if (err) msgs.push('Ältere Läufe unvollständig: ' + errText(err));
        else if (older) { const n = Running.runsOf(db.sport.acts).length - nRuns; msgs.push(n === 0 ? 'Keine älteren Läufe gefunden' : n === 1 ? '1 älterer Lauf geladen' : `${n} ältere Läufe geladen`); }
      } else msgs.push('Garmin: ' + errText(r));
      db.sport.lastSync = new Date().toISOString();
      // Footbar (Gratistarif: 100 Anfragen pro Woche, deshalb automatisch nur alle 12 Stunden)
      if (footbar) {
        status('Footbar: Sessions …');
        const since = !db.sport.lastFootbar ? from(90) : from(14);
        r = await Sync.call(`/footbar/sessions?since=${since}`, token);
        if (r.ok && r.data && Array.isArray(r.data.sessions)) {
          const known = new Map(db.sport.acts.filter((a) => a.src === 'footbar').map((a) => [a.fid, a]));
          const list = r.data.sessions.slice(0, 60);
          let details = 0;
          const out = [];
          for (const s of list) {
            const base = Sync.footbarSession(s, null); if (!base) continue;
            const old = known.get(base.fid);
            if (old && old.detail) { // Details schon vorhanden: nur Zusammenfassung aktualisieren, keine Anfrage verbrauchen
              out.push({ ...old, date: base.date, time: base.time, type: base.type, dur: base.dur ?? old.dur, load: base.load ?? old.load, rpe: base.rpe ?? old.rpe });
              continue;
            }
            if (details < FB_DETAIL_PER_SYNC) {
              status(`Footbar: Details ${details + 1} …`);
              const dr = await Sync.call(`/footbar/session?id=${encodeURIComponent(base.fid)}`, token);
              details++;
              const det = dr.ok && dr.data ? (Array.isArray(dr.data.results) ? dr.data.results[0] : dr.data) : null;
              out.push(Sync.footbarSession(s, det) || base);
              if (dr.status === 429) break;
            } else out.push(base);
          }
          mergeActs(out);
          db.sport.lastFootbar = new Date().toISOString();
          msgs.push('Footbar ok');
        } else msgs.push('Footbar: ' + errText(r));
      }
      if (!db) return; // während der Synchronisation gesperrt
      await save();
      status((auto ? 'Automatisch: ' : '') + msgs.join(' · '));
    } finally {
      syncing = false; $('syncBtn').disabled = $('runMoreBtn').disabled = false;
      if (db && !$('pageSport').classList.contains('hidden')) renderSport();
      if (db && !$('pageDiary').classList.contains('hidden')) renderDiary();
    }
  }
  $('syncBtn').addEventListener('click', () => runSync({ footbar: true }));

  // Automatisch: Garmin beim Öffnen (höchstens alle 15 Min.) und alle 4 Std. bei offener App,
  // Footbar dabei höchstens alle 12 Std. Manuell über „Synchronisieren“ jederzeit.
  const AUTO_MIN_GAP = 15 * 60 * 1000, AUTO_EVERY = 4 * 3600 * 1000, FOOTBAR_EVERY = 12 * 3600 * 1000;
  function autoSync() {
    if (!db || syncing || !hasToken() || !navigator.onLine) return;
    const now = Date.now(), last = db.sport.lastSync ? Date.parse(db.sport.lastSync) : 0;
    if (now - last < AUTO_MIN_GAP) return;
    const lastFb = db.sport.lastFootbar ? Date.parse(db.sport.lastFootbar) : 0;
    runSync({ auto: true, footbar: now - lastFb >= FOOTBAR_EVERY });
  }
  setInterval(() => { if (db && !document.hidden) { const last = db.sport.lastSync ? Date.parse(db.sport.lastSync) : 0; if (Date.now() - last >= AUTO_EVERY) autoSync(); } }, 10 * 60 * 1000);

  // ----- Einstellungen: Verbindungen -----
  function fillConn() {
    $('connToken').textContent = hasToken() ? 'Zugangscode: eingerichtet' : 'Zugangscode: noch nicht eingerichtet';
    $('connTokenBtn').textContent = hasToken() ? 'Neuen Zugangscode erzeugen' : 'Zugangscode erzeugen';
    $('connGarminWeight').checked = db.conn.garminWeight;
    $('connResult').textContent = '';
  }
  $('connTokenBtn').addEventListener('click', () => {
    if (hasToken() && !confirm('Neuen Zugangscode erzeugen? Danach muss er in Cloudflare ebenfalls ersetzt werden, sonst klappt die Verbindung nicht mehr.')) return;
    db.conn.token = Sync.newToken(); save(); fillConn();
    $('tokenOut').value = db.conn.token; $('tokenDlg').showModal();
  });
  $('tokenCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('tokenOut').value); toast('Kopiert'); } catch (e) { $('tokenOut').select(); toast('Bitte markieren und kopieren'); }
  });
  $('tokenDlg').addEventListener('close', () => { $('tokenOut').value = ''; });
  $('tokenDone').addEventListener('click', () => $('tokenDlg').close());
  $('connGarminWeight').addEventListener('change', () => { db.conn.garminWeight = $('connGarminWeight').checked; save(); });
  $('connTestBtn').addEventListener('click', async () => {
    if (!hasToken()) { $('connResult').textContent = ERR_TEXT.no_token; return; }
    $('connTestBtn').disabled = true; $('connResult').textContent = 'Teste …';
    try {
      const g = await Sync.call('/garmin/status', db.conn.token);
      const f = await Sync.call('/footbar/status', db.conn.token);
      const gd = g.data || {};
      const gt = g.ok && g.data ? (gd.connected ? 'Garmin: verbunden ✓' : 'Garmin: ' + errText({ error: gd.error }) +
        (Number.isInteger(gd.status) ? ` (HTTP ${gd.status}${typeof gd.detail === 'string' && gd.detail ? ': ' + gd.detail.slice(0, 160) : ''})` : '')) : 'Garmin: ' + errText(g);
      const fl = f.data && Number.isInteger(f.data.clientIdLength) ? ` (Client-ID: ${f.data.clientIdLength} Zeichen)` : '';
      const ft = f.ok && f.data ? (f.data.connected ? 'Footbar: verbunden ✓' : f.data.configured ? 'Footbar: bereit, bitte „Mit Footbar verbinden“' + fl : 'Footbar: ' + ERR_TEXT.footbar_not_configured) : 'Footbar: ' + errText(f);
      $('connResult').textContent = `${gt}\n${ft}`;
    } finally { $('connTestBtn').disabled = false; }
  });
  $('connFootbarBtn').addEventListener('click', async () => {
    if (!hasToken()) { $('connResult').textContent = ERR_TEXT.no_token; return; }
    const r = await Sync.call('/footbar/connect', db.conn.token, 'POST');
    const url = r.ok && r.data && typeof r.data.authorizeUrl === 'string' ? r.data.authorizeUrl : '';
    if (!url.startsWith(Sync.FOOTBAR_AUTH_PREFIX)) { $('connResult').textContent = 'Footbar: ' + (r.ok ? 'Unerwartete Antwort vom Server, Anmeldung nicht geöffnet.' : errText(r)); return; }
    $('connResult').textContent = 'Footbar-Anmeldung geöffnet. Danach hierher zurückkehren und „Verbindung testen“ tippen.';
    window.open(url, '_blank', 'noopener,noreferrer');
  });
  $('connFootbarOff').addEventListener('click', async () => {
    if (!hasToken() || !confirm('Footbar-Verbindung trennen? Die gespeicherten Sessions in der App bleiben erhalten.')) return;
    const r = await Sync.call('/footbar/disconnect', db.conn.token, 'POST');
    $('connResult').textContent = r.ok ? 'Footbar getrennt.' : 'Footbar: ' + errText(r);
  });

  // ================= Stabi-Training =================
  // Eigener Bereich in db.stabi: keine Kalorien, kein Einfluss auf Tagesziel, Garmin-Summen oder Laufstatistik.
  const fmtSecs = (s) => (s < 60 ? `${Math.round(s)} s` : fmtDur(s));
  const longDay = (iso) => toD(iso).toLocaleDateString('de-CH', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
  const stabiStatus = (s) => (s.status === 'full' ? 'vollständig' : 'teilweise');
  const sessions = (n) => (n === 1 ? '1 Einheit' : `${n} Einheiten`);
  // Der Zwischenstand gilt nur am selben Tag. Ein laufendes Training über Mitternacht bleibt erhalten.
  function stabiDraft() {
    const s = db.stabi;
    if (s.draft && s.draft.date !== today() && !$('stabiDlg').open) { s.draft = null; save(); }
    return s.draft;
  }
  function renderStabi() {
    if (!db) return;
    const s = db.stabi, t = today(), due = s.days.includes(toD(t).getDay()), draft = stabiDraft(), last = s.log.filter((x) => x.date === t).pop();
    const box = $('stabiCard'); box.classList.toggle('compact', !due);
    const text = draft ? `Angefangen: ${Stabi.count(draft.steps, 'done')} von ${draft.steps.length} Übungen erledigt`
      : last ? `<span class="stabi-ok">✓ Erledigt</span>${last.status === 'part' ? ' (teilweise)' : ''} · ${esc(longDay(last.date))} · ${esc(fmtSecs(last.secs))}`
        : s.exercises.length ? (due ? `${s.exercises.length} Übungen` : 'Jederzeit startbar') : 'Noch keine Übungen angelegt (Einstellungen → Stabi-Training).';
    const label = draft ? 'Fortsetzen' : last ? 'Nochmals starten' : 'Starten';
    box.innerHTML = `<div><h2>${due ? 'Heute: ' : ''}Stabi-Training</h2><p class="muted">${text}</p></div>
      <button type="button" class="btn ${due && (draft || !last) ? 'primary' : ''}" id="stabiStart"${draft || s.exercises.length ? '' : ' disabled'}>${label}</button>`;
    renderStabiLog();
  }
  function renderStabiLog() {
    const mon = mondayOf(today()), ws = Stabi.weeks(db.stabi.log, mondayOf), now = ws.find((w) => w.monday === mon);
    $('stabiWeek').textContent = `Diese Woche: ${sessions(now ? now.list.length : 0)}`;
    $('stabiLog').innerHTML = ws.length ? ws.map((w) => (w.monday === mon ? '' : `<h3 class="run-h">${dm(w.monday)}–${dm(addDays(w.monday, 6), true)}: ${sessions(w.list.length)}</h3>`) + w.list.map((x) => {
      const skip = Stabi.count(x.steps, 'skip');
      const meta = [fmtSecs(x.secs), x.rounds === 1 ? '1 Durchgang' : `${x.rounds} Durchgänge`, `${Stabi.count(x.steps, 'done')} von ${x.steps.length} erledigt`, skip ? `${skip} übersprungen` : ''].filter(Boolean).join(' · ');
      return `<div class="pick" data-id="${esc(x.id)}" role="button" tabindex="0"><div><div>${esc(longDay(x.date))} · <span class="${x.status === 'full' ? 'stabi-ok' : 'warn'}">${stabiStatus(x)}</span></div><div class="meta">${esc(meta)}</div>${x.note ? `<div class="meta stabi-note">${esc(x.note)}</div>` : ''}</div><div>›</div></div>`;
    }).join('')).join('') : '<p class="muted small">Noch keine Einheiten.</p>';
  }

  // ----- Training -----
  // Ansichten: 'start' (Durchgänge wählen), 'run' (Übung), 'end' (Abschluss)
  let stView = 'start', stSince = null, stTimer = null, stEndAt = 0, stRing = false, wake = null;
  // Bildschirm anlassen. Das iPhone hebt die Sperre auf, sobald die App verlassen wird, darum beim Zurückkommen neu anfordern.
  async function keepAwake(on) {
    if (!on) { const w = wake; wake = null; if (w) w.release().catch(() => {}); return; }
    if (wake && !wake.released) return;
    let ok = false;
    try { if (navigator.wakeLock) { const w = await navigator.wakeLock.request('screen'); if ($('stabiDlg').open) { wake = w; ok = true; } else w.release().catch(() => {}); } } catch (e) { /* z. B. Stromsparmodus */ }
    $('stabiAwake').textContent = ok || !$('stabiDlg').open ? '' : 'Der Bildschirm lässt sich gerade nicht anhalten und kann von selbst ausgehen.';
  }
  const stStep = () => db.stabi.draft.steps[db.stabi.draft.pos];
  const stLeft = () => { const d = db.stabi.draft; return d.left || (d.left = [stStep().amount, stStep().amount]); };
  // Trainingszeit: läuft nur, solange das Training offen und die App sichtbar ist.
  function stClock(run) {
    const d = db && db.stabi.draft, now = Date.now();
    if (d && stSince != null) d.secs += Math.max(0, now - stSince) / 1000;
    stSince = run && d ? now : null;
  }
  function stPause() {
    if (stTimer == null) return;
    clearInterval(stTimer); stTimer = null;
    if (db && db.stabi.draft && stStep()) { const d = db.stabi.draft; stLeft()[d.side] = Math.max(0, (stEndAt - Date.now()) / 1000); }
  }
  // Zwischenstand sichern, auch wenn die App gleich geschlossen wird
  function stHold(run) { if (!db) { clearInterval(stTimer); stTimer = null; stSince = null; return; } stPause(); stClock(run); if (db.stabi.draft) save(); }

  function openStabi() {
    if (!db) return;
    const d = stabiDraft(); if (!d && !db.stabi.exercises.length) return;
    stView = d ? (d.pos < d.steps.length ? 'run' : 'end') : 'start'; stRing = false;
    $('stabiDlg').showModal(); stClock(stView !== 'start'); keepAwake(true); renderTraining();
  }
  function renderTraining() {
    const d = db.stabi.draft;
    ['start', 'run', 'end'].forEach((v) => $('stabi-' + v).classList.toggle('hidden', v !== stView));
    if (stView === 'start') {
      $('stabiRounds').querySelectorAll('button').forEach((b) => { const on = Number(b.dataset.n) === db.stabi.rounds; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
      $('stabiPlan').innerHTML = db.stabi.exercises.map((e, i) => `<div class="pick static"><div><div>${i + 1}. ${esc(e.name)}</div><div class="meta">${esc(Stabi.amountText(e))}</div></div></div>`).join('');
    } else if (stView === 'run') {
      const s = stStep(), list = d.steps.filter((x) => x.round === s.round), nr = d.steps.slice(0, d.pos + 1).filter((x) => x.round === s.round).length;
      $('stabiProg').textContent = `Übung ${nr} von ${list.length}, Durchgang ${s.round} von ${d.rounds}`;
      $('stabiBar').style.width = `${d.pos / d.steps.length * 100}%`;
      $('stabiName').textContent = s.name; $('stabiAmount').textContent = Stabi.amountText(s); $('stabiHint').textContent = s.hint;
      $('stabiState').textContent = s.state === 'open' ? '' : `Bisher: ${Stabi.STATES[s.state]}`;
      $('stabiBack').disabled = d.pos === 0;
      renderTimer();
    } else {
      const c = (st) => Stabi.count(d.steps, st), open = c('open');
      $('stabiEndTitle').textContent = open ? 'Training vorzeitig abschließen?' : 'Geschafft!';
      $('stabiEndText').textContent = `${c('done')} von ${d.steps.length} Übungen erledigt, ${c('skip')} übersprungen${open ? `, ${open} noch offen` : ''}. Wird als „${Stabi.statusOf(d.steps) === 'full' ? 'vollständig' : 'teilweise'}“ gespeichert.`;
      $('stabiNote').value = d.note;
      $('stabiFinish').disabled = !c('done');
      $('stabiResume').textContent = d.pos < d.steps.length ? 'Weiter trainieren' : 'Zurück';
    }
    $('stabiDlg').scrollTop = 0;
  }
  function renderTimer() {
    const d = db.stabi.draft, s = stStep(), on = s.kind === 'time';
    $('stabiTimer').classList.toggle('hidden', !on); if (!on) { $('stabiDone').classList.add('primary'); return; }
    const left = stLeft(), running = stTimer != null, v = running ? Math.max(0, (stEndAt - Date.now()) / 1000) : left[d.side], fin = left.every((x, i) => x <= 0 || (i === 1 && !s.side));
    $('stabiSides').classList.toggle('hidden', !s.side);
    $('stabiSides').querySelectorAll('button').forEach((b, i) => { b.classList.toggle('on', i === d.side); b.setAttribute('aria-pressed', i === d.side); b.textContent = (i ? 'Rechts' : 'Links') + (left[i] <= 0 ? ' ✓' : ''); });
    $('stabiSecs').textContent = String(Math.ceil(v));
    $('stabiTimeBar').style.width = `${(1 - v / s.amount) * 100}%`;
    $('stabiTimer').classList.toggle('ring', stRing);
    $('stabiGo').textContent = running ? 'Pause' : v <= 0 ? 'Nochmals' : v < s.amount ? 'Weiter' : s.side ? `${d.side ? 'Rechts' : 'Links'} starten` : 'Start';
    $('stabiGo').classList.toggle('primary', !fin); $('stabiDone').classList.toggle('primary', fin);
    $('stabiTimeMsg').textContent = fin ? 'Zeit ist um.' : stRing && s.side ? `${d.side ? 'Links' : 'Rechts'} fertig. Jetzt Seite wechseln.` : '';
  }
  function stTick() {
    if (!db || !db.stabi.draft) { clearInterval(stTimer); stTimer = null; return; }
    if (Date.now() < stEndAt) { renderTimer(); return; }
    const d = db.stabi.draft, s = stStep(), left = stLeft();
    clearInterval(stTimer); stTimer = null; left[d.side] = 0; stRing = true;
    if (s.side && left[1 - d.side] > 0) d.side = 1 - d.side;
    Celebrate.sound('timer'); if (navigator.vibrate) navigator.vibrate([300, 100, 300]);
    stClock(true); save(); renderTimer();
  }
  $('stabiGo').addEventListener('click', () => {
    if (!db) return;
    const d = db.stabi.draft;
    if (stTimer != null) { stHold(true); renderTimer(); return; }
    Celebrate.sound('unlock'); // Ton beim Tippen freischalten, damit das Signal am Ende erlaubt ist
    stRing = false; const left = stLeft(); if (left[d.side] <= 0) left[d.side] = stStep().amount;
    stEndAt = Date.now() + left[d.side] * 1000; stTimer = setInterval(stTick, 100); renderTimer();
  });
  $('stabiSides').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-s]'); if (!b || !db) return;
    stHold(true); stRing = false; db.stabi.draft.side = b.dataset.s === '1' ? 1 : 0; renderTimer(); save();
  });
  function stMove(state) {
    if (!db || !db.stabi.draft) return;
    const d = db.stabi.draft; stPause(); stClock(true); stRing = false;
    if (state) { stStep().state = state; Stabi.goTo(d, d.pos + 1); } else Stabi.goTo(d, d.pos - 1);
    stView = d.pos < d.steps.length ? 'run' : 'end';
    save(); renderTraining();
  }
  $('stabiDone').addEventListener('click', () => stMove('done'));
  $('stabiSkip').addEventListener('click', () => stMove('skip'));
  $('stabiBack').addEventListener('click', () => stMove(null));
  $('stabiEarly').addEventListener('click', () => { stHold(true); stView = 'end'; renderTraining(); });
  $('stabiResume').addEventListener('click', () => { const d = db.stabi.draft; if (d.pos >= d.steps.length) { stMove(null); return; } stView = 'run'; renderTraining(); });
  $('stabiNote').addEventListener('input', () => { if (db && db.stabi.draft) db.stabi.draft.note = $('stabiNote').value; });
  $('stabiNote').addEventListener('change', () => { if (db && db.stabi.draft) save(); });
  $('stabiRounds').addEventListener('click', (e) => { const b = e.target.closest('button[data-n]'); if (!b || !db) return; db.stabi.rounds = Number(b.dataset.n); save(); renderTraining(); });
  $('stabiBegin').addEventListener('click', () => {
    if (!db || db.stabi.draft) return;
    db.stabi.draft = Stabi.newDraft(db.stabi.exercises, db.stabi.rounds, today());
    stView = 'run'; stClock(true); save(); renderTraining();
  });
  $('stabiFinish').addEventListener('click', () => {
    if (!db || !db.stabi.draft) return;
    stClock(false);
    const s = Stabi.toSession(db.stabi.draft, uid());
    db.stabi.log.push(s); db.stabi.draft = null; save();
    Celebrate.sound('great'); $('stabiDlg').close(); toast(`Gespeichert: ${stabiStatus(s)}, ${fmtSecs(s.secs)}`);
  });
  $('stabiDrop').addEventListener('click', () => confirmDelete('Das angefangene Training wird verworfen und nicht im Verlauf gespeichert.', () => {
    if (!db) return;
    stPause(); stClock(false); db.stabi.draft = null; save(); $('stabiDlg').close(); toast('Training verworfen');
  }, 'Verwerfen'));
  $('stabiClose').addEventListener('click', () => $('stabiDlg').close());
  // Gilt für jedes Schließen, auch durch die automatische Sperre
  $('stabiDlg').addEventListener('close', () => { stHold(false); keepAwake(false); ['stabiPlan', 'stabiName', 'stabiHint', 'stabiEndText'].forEach((id) => $(id).replaceChildren()); $('stabiNote').value = ''; if (db) renderStabi(); });
  document.addEventListener('visibilitychange', () => {
    if (!db) return;
    if (!$('stabiDlg').open) { if (!document.hidden) renderStabi(); return; }
    if (document.hidden) { stHold(false); return; }
    if (stView !== 'start') stClock(true);
    keepAwake(true); if (stView === 'run') renderTimer();
  });
  window.addEventListener('pagehide', () => { if (db && $('stabiDlg').open) stHold(false); });
  $('stabiCard').addEventListener('click', (e) => { if (e.target.closest('#stabiStart')) openStabi(); });

  // ----- Verlauf bearbeiten -----
  let slEdit = null; // Kopie der Einheit, erst beim Speichern übernommen
  function renderSlSteps() {
    $('slSteps').innerHTML = slEdit.steps.map((s, i) => `<label>${slEdit.rounds > 1 ? `Durchgang ${s.round}: ` : ''}${esc(s.name)}<select data-i="${i}">${Object.entries(Stabi.STATES).map(([k, n]) => `<option value="${k}"${k === s.state ? ' selected' : ''}>${n}</option>`).join('')}</select></label>`).join('');
    renderSlStatus();
  }
  const renderSlStatus = () => { $('slStatus').textContent = `Status: ${Stabi.statusOf(slEdit.steps) === 'full' ? 'vollständig' : 'teilweise'} (ergibt sich aus den Übungen)`; };
  function openStabiLog(id) {
    const s = db.stabi.log.find((x) => x.id === id); if (!s) return;
    slEdit = JSON.parse(JSON.stringify(s));
    $('slDate').value = s.date; $('slDate').max = today(); $('slMin').value = String(r1(s.secs / 60)); $('slRounds').value = String(s.rounds); $('slNote').value = s.note; $('slErr').textContent = '';
    renderSlSteps(); $('stabiLogDlg').showModal();
  }
  $('stabiLog').addEventListener('click', (e) => { const r = e.target.closest('.pick[data-id]'); if (r && db) openStabiLog(r.dataset.id); });
  $('stabiLog').addEventListener('keydown', (e) => { const r = e.target.closest('.pick[data-id]'); if (r && db && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openStabiLog(r.dataset.id); } });
  $('slSteps').addEventListener('change', (e) => { const i = Number(e.target.dataset.i); if (slEdit && slEdit.steps[i]) { slEdit.steps[i].state = e.target.value; renderSlStatus(); } });
  $('slRounds').addEventListener('change', () => { slEdit.rounds = Number($('slRounds').value); slEdit.steps = Stabi.withRounds(slEdit.steps, slEdit.rounds); renderSlSteps(); });
  $('slCancel').addEventListener('click', () => $('stabiLogDlg').close());
  $('stabiLogDlg').addEventListener('close', () => { slEdit = null; $('slSteps').replaceChildren(); $('slNote').value = ''; });
  $('slForm').addEventListener('submit', (e) => {
    e.preventDefault(); if (!db || !slEdit) return;
    const min = numOrNull($('slMin').value), date = $('slDate').value, old = db.stabi.log.find((x) => x.id === slEdit.id); if (!old) return;
    if (!validDate(date) || date > today()) { $('slErr').textContent = 'Bitte ein gültiges Datum bis heute wählen.'; return; }
    if (min == null || Number.isNaN(min) || min > 1440) { $('slErr').textContent = 'Dauer bitte in Minuten (0 bis 1440).'; return; }
    // Sekunden nur ändern, wenn die angezeigten Minuten geändert wurden
    const secs = min === r1(old.secs / 60) ? old.secs : Math.round(min * 60);
    Object.assign(old, { date, secs, rounds: slEdit.rounds, steps: slEdit.steps, status: Stabi.statusOf(slEdit.steps), note: $('slNote').value.trim() });
    save(); $('stabiLogDlg').close(); renderStabi(); toast('Gespeichert');
  });
  $('slDelete').addEventListener('click', () => {
    if (!slEdit) return; const id = slEdit.id;
    confirmDelete(`Die Stabi-Einheit vom ${longDay(slEdit.date)} wird gelöscht.`, () => { if (!db) return; db.stabi.log = db.stabi.log.filter((x) => x.id !== id); save(); $('stabiLogDlg').close(); renderStabi(); toast('Gelöscht'); });
  });

  // ----- Einstellungen: Trainingstage und Übungen -----
  function fillStabi() { $('stabiDays').querySelectorAll('button').forEach((b) => { const on = db.stabi.days.includes(Number(b.dataset.d)); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); }
  $('stabiDays').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-d]'); if (!b || !db) return;
    const d = Number(b.dataset.d), s = db.stabi; s.days = s.days.includes(d) ? s.days.filter((x) => x !== d) : [...s.days, d];
    save(); fillStabi(); clearTimeout(remTimer); remTimer = setTimeout(syncRemind, 800);
  });
  function renderExList() {
    const list = db.stabi.exercises;
    $('exList').innerHTML = list.length ? list.map((x, i) => `<div class="pick ex" data-id="${esc(x.id)}"><div class="ex-t"><div>${i + 1}. ${esc(x.name)}</div><div class="meta">${esc(Stabi.amountText(x))}${x.hint ? ' · ' + esc(x.hint) : ''}</div></div><button type="button" class="trash" data-mv="-1" aria-label="${esc(x.name)} nach oben"${i ? '' : ' disabled'}>↑</button><button type="button" class="trash" data-mv="1" aria-label="${esc(x.name)} nach unten"${i < list.length - 1 ? '' : ' disabled'}>↓</button></div>`).join('') : '<p class="muted small">Keine Übungen.</p>';
  }
  function exForm(x) {
    $('exId').value = x ? x.id : ''; $('exName').value = x ? x.name : ''; $('exKind').value = x ? x.kind : 'time'; $('exAmount').value = x ? x.amount : '';
    $('exSide').checked = !!x && x.side; $('exHint').value = x ? x.hint : ''; $('exErr').textContent = ''; $('exDelete').classList.toggle('hidden', !x);
    $('exSave').textContent = x ? 'Speichern' : 'Hinzufügen';
    exLabel();
  }
  const exLabel = () => { $('exAmountLbl').textContent = $('exKind').value === 'time' ? 'Sekunden' : 'Wiederholungen'; };
  $('exKind').addEventListener('change', exLabel);
  $('exBtn').addEventListener('click', () => { exForm(); renderExList(); $('exDlg').showModal(); });
  $('exClose').addEventListener('click', () => $('exDlg').close());
  $('exDlg').addEventListener('close', () => $('exList').replaceChildren());
  $('exNew').addEventListener('click', () => exForm());
  $('exList').addEventListener('click', (e) => {
    const r = e.target.closest('.pick[data-id]'); if (!r || !db) return;
    const list = db.stabi.exercises, i = list.findIndex((x) => x.id === r.dataset.id), m = e.target.closest('[data-mv]'); if (i < 0) return;
    if (!m) { exForm(list[i]); $('exDlg').querySelector('.dlg').scrollTop = 0; return; }
    const j = i + Number(m.dataset.mv); if (!list[j]) return;
    [list[i], list[j]] = [list[j], list[i]]; save(); renderExList();
  });
  $('exForm').addEventListener('submit', (e) => {
    e.preventDefault(); if (!db) return;
    const amount = numOrNull($('exAmount').value), list = db.stabi.exercises, i = list.findIndex((x) => x.id === $('exId').value);
    if (!$('exName').value.trim()) { $('exErr').textContent = 'Bitte einen Namen eingeben.'; return; }
    if (!Number.isInteger(amount) || amount < 1 || amount > Stabi.MAX_AMOUNT) { $('exErr').textContent = `Bitte eine ganze Zahl von 1 bis ${Stabi.MAX_AMOUNT} eingeben.`; return; }
    if (i < 0 && list.length >= Stabi.MAX_EX) { $('exErr').textContent = `Höchstens ${Stabi.MAX_EX} Übungen.`; return; }
    const x = Stabi.cleanExercise({ id: i < 0 ? uid() : list[i].id, name: $('exName').value, kind: $('exKind').value, amount, side: $('exSide').checked, hint: $('exHint').value }, uid);
    if (i < 0) list.push(x); else list[i] = x;
    save(); exForm(); renderExList();
  });
  $('exDelete').addEventListener('click', () => {
    const x = db.stabi.exercises.find((y) => y.id === $('exId').value); if (!x) return;
    confirmDelete(`„${x.name}“ wird aus dem Programm gelöscht. Der Verlauf bleibt erhalten.`, () => { if (!db) return; db.stabi.exercises = db.stabi.exercises.filter((y) => y.id !== x.id); save(); exForm(); renderExList(); });
  });

  // ================= Push-Erinnerung ans Stabi-Training =================
  const DAY_NAMES = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const REM_EVERY = 24 * 60 * 60 * 1000;
  let remTimer = null, remKey = null, remChain = Promise.resolve(), openSport = location.hash === '#sport';
  if (openSport) window.history.replaceState(null, '', location.pathname);
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data !== 'open-sport') return;
    if (db && !document.querySelector('dialog[open]')) showPage('pageSport'); else if (!db) openSport = true;
  });

  async function fillRemind(msg) {
    if (!db) return;
    const own = db, set = (text, btn, test) => {
      if (db !== own) return;
      $('remState').textContent = msg || text; $('remBtn').textContent = btn || ''; $('remBtn').classList.toggle('hidden', !btn); $('remTest').classList.toggle('hidden', !test);
    };
    if (!Reminder.supported()) { set('Mitteilungen gehen auf dem iPhone nur, wenn du die App vom Home-Bildschirm öffnest.'); return; }
    if (!hasToken()) { set(ERR_TEXT.no_token); return; }
    const sub = await Reminder.current().catch(() => null);
    if (db !== own) return;
    const days = [1, 2, 3, 4, 5, 6, 0].filter((d) => db.stabi.days.includes(d)).map((d) => DAY_NAMES[d]).join(', ');
    if (db.remind.on && sub && !db.remind.sig.endsWith(`|${[...db.stabi.days].sort()}`)) set('Trainingstage noch nicht an den Server übertragen. Das wird beim nächsten Öffnen wiederholt.', 'Erinnerung ausschalten');
    else if (db.remind.on && sub) set(days ? `Aktiv: ${days} um 19:00 Uhr` : 'Aktiv, aber kein Trainingstag ausgewählt.', 'Erinnerung ausschalten', true);
    else if (db.remind.on) set('Auf diesem Gerät nicht mehr aktiv. Bitte neu einschalten.', 'Erinnerung einschalten');
    else set('Ausgeschaltet', 'Erinnerung einschalten');
    // Schlüssel vorab holen, damit das Einschalten direkt auf den Fingertipp folgt
    if (!sub && !remKey) fetchRemKey();
  }
  async function fetchRemKey() {
    const r = await Sync.call('/push/status', db.conn.token);
    if (r.ok && r.data && Reminder.validKey(r.data.publicKey)) remKey = r.data.publicKey;
    return r;
  }
  // Tage und Push-Adresse an den Server geben: nach jeder Änderung und sonst höchstens einmal am Tag.
  // Schlägt es fehl (z. B. offline), wird es beim nächsten Öffnen wiederholt.
  function syncRemind() {
    remChain = remChain.then(async () => {
      const own = db; if (!own || !own.remind.on || !hasToken()) return null;
      const sub = await Reminder.current(); if (!sub || db !== own) return null;
      const body = Reminder.payload(sub, own.stabi.days), sig = `${body.endpoint}|${body.days}`, age = Date.now() - own.remind.at;
      if (own.remind.sig === sig && age >= 0 && age < REM_EVERY) return null;
      const r = await Sync.call('/push/subscribe', own.conn.token, 'POST', body);
      if (db !== own) return r;
      if (r.ok) { own.remind.sig = sig; own.remind.at = Date.now(); save(); }
      fillRemind(r.ok ? '' : `Trainingstage noch nicht an den Server übertragen: ${errText(r)}`);
      return r;
    }).catch(() => null);
    return remChain;
  }
  $('remBtn').addEventListener('click', async () => {
    const own = db; if (!own) return;
    $('remBtn').disabled = true;
    try {
      if (own.remind.on && await Reminder.current()) {
        own.remind = Reminder.clean(null); save();
        await remChain;
        await Sync.call('/push/unsubscribe', own.conn.token, 'POST');
        await Reminder.drop(); // wirkt auch, wenn der Server gerade nicht erreichbar ist
        fillRemind(); return;
      }
      if (await Notification.requestPermission() !== 'granted') { fillRemind('Mitteilungen sind nicht erlaubt. Du kannst sie in den iPhone-Einstellungen unter Mitteilungen → Gesundheit erlauben.'); return; }
      if (!remKey) { const r = await fetchRemKey(); if (!remKey) { fillRemind(errText(r)); return; } }
      await Reminder.subscribe(remKey);
      if (db !== own) return;
      own.remind = { on: true, sig: '', at: 0 }; save();
      const r = await syncRemind();
      if (r && r.ok) toast('Erinnerung eingeschaltet');
    } catch (e) { fillRemind('Einschalten hat nicht geklappt. Bitte nochmals versuchen.'); } finally { $('remBtn').disabled = false; }
  });
  $('remTest').addEventListener('click', async () => {
    if (!db) return;
    $('remTest').disabled = true;
    try { const r = await Sync.call('/push/test', db.conn.token, 'POST'); if (db) fillRemind(r.ok ? 'Test-Mitteilung verschickt. Sie sollte gleich erscheinen.' : errText(r)); } finally { $('remTest').disabled = false; }
  });

  // ================= Start =================
  if (!window.crypto || !crypto.subtle) {
    $('lockText').textContent = 'Dieser Browser unterstützt die nötige Verschlüsselung nicht (HTTPS erforderlich).';
    $('lockForm').classList.add('hidden');
  } else showLock(true);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
