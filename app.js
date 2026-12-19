(() => {
  'use strict';
  const KEY = 'kalorien.v1';
  const MEALS = [
    { id: 'breakfast', name: 'Frühstück' },
    { id: 'lunch', name: 'Mittagessen' },
    { id: 'dinner', name: 'Abendessen' },
    { id: 'snack', name: 'Snacks' },
  ];
  const $ = (id) => document.getElementById(id);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  // ---------- Daten ----------
  // Alle Daten (aus Speicher oder Import) werden streng geprüft und in feste Typen umgewandelt.
  const UNITS = ['g', 'ml', 'Stk', 'Portion'];
  const BASES = ['100g', '100ml', 'Stk', 'Portion'];
  const MEAL_IDS = MEALS.map((m) => m.id);
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const cleanId = (v) => (typeof v === 'string' && /^[a-z0-9]{1,40}$/.test(v) ? v : uid());
  const cleanStr = (v, max) => (typeof v === 'string' ? v : '').slice(0, max);
  const cleanNum = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return isFinite(n) && n >= 0 && n < 1e6 ? n : null; };
  const oneOf = (v, list, def) => (list.includes(v) ? v : def);
  function cleanEntry(e) {
    if (!e || typeof e !== 'object') return null;
    const name = cleanStr(e.name, 200).trim(); if (!name) return null;
    return { id: cleanId(e.id), name, amount: cleanNum(e.amount), unit: oneOf(e.unit, UNITS, 'g'),
      kcal: cleanNum(e.kcal) ?? 0, p: cleanNum(e.p), f: cleanNum(e.f), c: cleanNum(e.c),
      meal: oneOf(e.meal, MEAL_IDS, 'snack'), ...(typeof e.foodId === 'string' ? { foodId: cleanId(e.foodId) } : {}) };
  }
  function cleanFood(f) {
    if (!f || typeof f !== 'object') return null;
    const name = cleanStr(f.name, 200).trim(); if (!name) return null;
    return { id: cleanId(f.id), name, base: oneOf(f.base, BASES, '100g'), kcal: cleanNum(f.kcal) ?? 0,
      p: cleanNum(f.p), f: cleanNum(f.f), c: cleanNum(f.c), ...(cleanNum(f.lastQty) ? { lastQty: cleanNum(f.lastQty) } : {}) };
  }
  function sanitize(d) {
    const out = { version: 1, days: {}, foods: [], goals: { kcal: null, p: null, f: null, c: null } };
    if (!d || typeof d !== 'object') return out;
    if (d.days && typeof d.days === 'object') {
      for (const [day, list] of Object.entries(d.days)) {
        if (!DATE_RE.test(day) || !Array.isArray(list)) continue;
        const clean = list.slice(0, 500).map(cleanEntry).filter(Boolean);
        if (clean.length) out.days[day] = clean;
      }
    }
    if (Array.isArray(d.foods)) out.foods = d.foods.slice(0, 5000).map(cleanFood).filter(Boolean);
    if (d.goals && typeof d.goals === 'object') for (const k of ['kcal', 'p', 'f', 'c']) out.goals[k] = cleanNum(d.goals[k]);
    return out;
  }
  function load() {
    try { return sanitize(JSON.parse(localStorage.getItem(KEY))); } catch (e) { return sanitize(null); }
  }
  let db = load();
  function save() { localStorage.setItem(KEY, JSON.stringify(db)); }

  const num = (v) => { if (v === null || v === undefined) return 0; const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : 0; };
  const numOrNull = (v) => { const s = String(v ?? '').trim(); if (!s) return null; const n = parseFloat(s.replace(',', '.')); return isFinite(n) ? n : null; };
  const r1 = (n) => Math.round(n * 10) / 10;
  const fmt = (n) => r1(n).toLocaleString('de-DE');
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  function isoDate(d) { const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 10); }
  function addDays(iso, n) { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoDate(d); }
  const today = () => isoDate(new Date());
  let current = today();

  function dayEntries(iso) { return db.days[iso] || []; }
  function setDayEntries(iso, arr) { if (arr.length) db.days[iso] = arr; else delete db.days[iso]; save(); }

  function totals(entries) {
    return entries.reduce((t, e) => ({ kcal: t.kcal + num(e.kcal), p: t.p + num(e.p), f: t.f + num(e.f), c: t.c + num(e.c) }),
      { kcal: 0, p: 0, f: 0, c: 0 });
  }

  // ---------- Anzeige ----------
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2200); }

  function setBar(el, value, goal) {
    const pct = goal ? Math.min(100, (value / goal) * 100) : 0;
    el.style.width = pct + '%';
    const wrap = el.parentElement; wrap.classList.toggle('over', !!goal && value > goal);
  }

  function render() {
    const t = today();
    const d = new Date(current + 'T12:00:00');
    const rel = current === t ? 'Heute' : current === addDays(t, -1) ? 'Gestern' : current === addDays(t, 1) ? 'Morgen'
      : d.toLocaleDateString('de-DE', { weekday: 'long' });
    $('dayTitle').firstChild.textContent = rel;
    $('dayDate').textContent = d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });

    const entries = dayEntries(current);
    const sum = totals(entries);
    const g = db.goals || {};
    $('sumKcal').textContent = fmt(Math.round(sum.kcal));
    $('restKcal').textContent = g.kcal ? (g.kcal - sum.kcal >= 0 ? `noch ${fmt(Math.round(g.kcal - sum.kcal))} von ${fmt(g.kcal)}` : `${fmt(Math.round(sum.kcal - g.kcal))} über Ziel ${fmt(g.kcal)}`) : 'kein Ziel gesetzt';
    setBar($('barKcal').firstElementChild, sum.kcal, g.kcal);
    $('sumP').textContent = fmt(sum.p) + (g.p ? ` / ${fmt(g.p)} g` : ' g');
    $('sumF').textContent = fmt(sum.f) + (g.f ? ` / ${fmt(g.f)} g` : ' g');
    $('sumC').textContent = fmt(sum.c) + (g.c ? ` / ${fmt(g.c)} g` : ' g');
    setBar($('barP'), sum.p, g.p); setBar($('barF'), sum.f, g.f); setBar($('barC'), sum.c, g.c);

    const prevHas = dayEntries(addDays(current, -1));
    const html = MEALS.map((m) => {
      const list = entries.filter((e) => e.meal === m.id);
      const s = totals(list);
      const prevMeal = prevHas.filter((e) => e.meal === m.id);
      return `<section class="card meal" data-meal="${m.id}">
        <div class="head"><div><h2>${m.name}</h2>
          <div class="sub">${fmt(Math.round(s.kcal))} kcal · P ${fmt(s.p)} g · F ${fmt(s.f)} g · KH ${fmt(s.c)} g</div></div>
          <button class="ghost" data-add="${m.id}" aria-label="${m.name} hinzufügen">＋ Hinzufügen</button></div>
        ${list.map((e) => `<div class="entry" data-id="${esc(e.id)}">
            <div><div class="name">${esc(e.name)}</div>
            <div class="meta">${e.amount ? esc(fmt(e.amount) + ' ' + (e.unit || '')) + ' · ' : ''}P ${fmt(num(e.p))} · F ${fmt(num(e.f))} · KH ${fmt(num(e.c))}</div></div>
            <div class="kc">${fmt(Math.round(num(e.kcal)))} kcal</div></div>`).join('')}
        ${prevMeal.length ? `<div class="actions"><button data-copymeal="${m.id}">${m.name} vom Vortag kopieren (${prevMeal.length})</button></div>` : ''}
      </section>`;
    }).join('');
    $('meals').innerHTML = html;
    $('copyDayBtn').disabled = !prevHas.length;
    $('copyDayBtn').textContent = prevHas.length ? `Ganzen Vortag kopieren (${prevHas.length})` : 'Vortag ist leer';
    $('todayBtn').classList.toggle('hidden', current === t);
  }

  // ---------- Kopieren ----------
  function copyFromPrev(mealId) {
    const prev = dayEntries(addDays(current, -1)).filter((e) => !mealId || e.meal === mealId);
    if (!prev.length) return;
    const copies = prev.map((e) => ({ ...e, id: uid() }));
    setDayEntries(current, [...dayEntries(current), ...copies]);
    render();
    toast(`${copies.length} Einträge kopiert`);
  }

  // ---------- Eintrag-Dialog ----------
  let editId = null, editMeal = 'breakfast', mode = 'pick';
  function mealOptions(sel) { return MEALS.map((m) => `<option value="${m.id}"${m.id === sel ? ' selected' : ''}>${m.name}</option>`).join(''); }

  function setMode(m) {
    mode = m;
    document.querySelectorAll('#entryModeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
    $('pickPane').classList.toggle('hidden', m !== 'pick');
    $('manualPane').classList.toggle('hidden', m !== 'manual');
    $('eSave').classList.toggle('hidden', m !== 'manual');
    ['eName', 'eKcal'].forEach((id) => { $(id).required = m === 'manual'; });
  }

  function openEntry(mealId, entry) {
    editId = entry ? entry.id : null; editMeal = entry ? entry.meal : mealId;
    $('entryTitle').textContent = entry ? 'Eintrag bearbeiten' : MEALS.find((m) => m.id === mealId).name + ' – hinzufügen';
    $('entryModeSeg').classList.toggle('hidden', !!entry);
    $('eDelete').classList.toggle('hidden', !entry);
    $('eMeal').innerHTML = mealOptions(editMeal);
    $('eName').value = entry ? entry.name : '';
    $('eAmount').value = entry && entry.amount ? entry.amount : '';
    $('eUnit').value = entry && entry.unit ? entry.unit : 'g';
    $('eKcal').value = entry ? entry.kcal : '';
    $('eP').value = entry && entry.p != null ? entry.p : '';
    $('eF').value = entry && entry.f != null ? entry.f : '';
    $('eC').value = entry && entry.c != null ? entry.c : '';
    $('eSaveFood').checked = false;
    $('per100Hint').classList.add('hidden');
    $('pickSearch').value = '';
    setMode(entry ? 'manual' : (pickItems('').length ? 'pick' : 'manual'));
    renderPick();
    $('entryDlg').showModal();
  }

  // Verlauf: letzte eindeutige Einträge (nach Name + Werten), neueste zuerst
  function history() {
    const seen = new Map();
    Object.keys(db.days).sort().reverse().forEach((day) => {
      db.days[day].slice().reverse().forEach((e) => {
        const k = [e.name.toLowerCase(), e.amount, e.unit, e.kcal, e.p, e.f, e.c].join('|');
        if (!seen.has(k)) seen.set(k, e);
      });
    });
    return [...seen.values()];
  }

  function pickItems(q) {
    q = q.trim().toLowerCase();
    const foods = db.foods.map((f) => ({ type: 'food', item: f }));
    const hist = history().map((e) => ({ type: 'hist', item: e }));
    return [...foods, ...hist].filter((x) => !q || x.item.name.toLowerCase().includes(q)).slice(0, 60);
  }

  function renderPick() {
    const items = pickItems($('pickSearch').value);
    $('pickList').innerHTML = items.length ? items.map((x, i) => {
      const it = x.item;
      const meta = x.type === 'food'
        ? `Mein Lebensmittel · pro ${esc(baseLabel(it.base))}: ${fmt(it.kcal)} kcal · P ${fmt(num(it.p))} · F ${fmt(num(it.f))} · KH ${fmt(num(it.c))}`
        : `Verlauf · ${it.amount ? esc(fmt(it.amount) + ' ' + (it.unit || '')) + ' · ' : ''}P ${fmt(num(it.p))} · F ${fmt(num(it.f))} · KH ${fmt(num(it.c))}`;
      return `<div class="pick" data-idx="${i}"><div><div>${esc(it.name)}</div><div class="meta">${meta}</div></div>
        <div class="kc">${x.type === 'hist' ? fmt(Math.round(num(it.kcal))) + ' kcal' : '›'}</div></div>`;
    }).join('') : '<p class="hint">Noch nichts gespeichert. Wechsle zu „Manuell“.</p>';
    $('pickList')._items = items;
  }

  function baseLabel(b) { return { '100g': '100 g', '100ml': '100 ml', 'Stk': 'Stück', 'Portion': 'Portion' }[b] || b; }

  function addEntry(e) {
    setDayEntries(current, [...dayEntries(current), { id: uid(), ...e }]);
    render();
    toast('Hinzugefügt');
  }

  $('pickList').addEventListener('click', (ev) => {
    const row = ev.target.closest('.pick'); if (!row) return;
    const x = $('pickList')._items[+row.dataset.idx];
    if (x.type === 'hist') {
      const { id, ...rest } = x.item;
      addEntry({ ...rest, meal: editMeal });
      $('entryDlg').close();
    } else {
      $('entryDlg').close();
      openQty(x.item);
    }
  });
  $('pickSearch').addEventListener('input', renderPick);
  $('entryModeSeg').addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) setMode(b.dataset.mode); });
  $('eCancel').addEventListener('click', () => $('entryDlg').close());
  $('eDelete').addEventListener('click', () => {
    setDayEntries(current, dayEntries(current).filter((e) => e.id !== editId));
    $('entryDlg').close(); render(); toast('Gelöscht');
  });
  $('entryForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (mode !== 'manual') return;
    const e = {
      name: $('eName').value.trim(), amount: numOrNull($('eAmount').value), unit: $('eUnit').value,
      kcal: num($('eKcal').value), p: numOrNull($('eP').value), f: numOrNull($('eF').value), c: numOrNull($('eC').value),
      meal: $('eMeal').value,
    };
    if (!e.name) return;
    const ce = cleanEntry(e); if (!ce) return; delete ce.id; Object.assign(e, ce);
    if (editId) {
      setDayEntries(current, dayEntries(current).map((x) => (x.id === editId ? { ...x, ...e } : x)));
      render(); toast('Gespeichert');
    } else {
      addEntry(e);
    }
    if ($('eSaveFood').checked) {
      // als Portion speichern (Werte gelten für die eingegebene Menge)
      db.foods.push({ id: uid(), name: e.name + (e.amount ? ` (${fmt(e.amount)} ${e.unit})` : ''), base: 'Portion', kcal: e.kcal, p: e.p, f: e.f, c: e.c });
      save();
    }
    $('entryDlg').close();
  });

  // ---------- Menge für Lebensmittel ----------
  let qtyFood = null;
  function qtyFactor(food, q) { return (food.base === '100g' || food.base === '100ml') ? q / 100 : q; }
  function openQty(food) {
    qtyFood = food;
    $('qtyTitle').textContent = food.name;
    $('qtyInfo').textContent = `pro ${baseLabel(food.base)}: ${fmt(food.kcal)} kcal · P ${fmt(num(food.p))} g · F ${fmt(num(food.f))} g · KH ${fmt(num(food.c))} g`;
    const unit = food.base === '100g' ? 'g' : food.base === '100ml' ? 'ml' : food.base;
    $('qtyLbl').textContent = `Menge in ${unit === 'Stk' ? 'Stück' : unit === 'Portion' ? 'Portionen' : unit}`;
    $('qtyVal').value = (food.base === '100g' || food.base === '100ml') ? (food.lastQty || 100) : (food.lastQty || 1);
    $('qtyMeal').innerHTML = mealOptions(editMeal);
    updateQty();
    $('qtyDlg').showModal();
  }
  function updateQty() {
    const k = qtyFactor(qtyFood, num($('qtyVal').value));
    $('qtyPreview').textContent = `= ${fmt(Math.round(qtyFood.kcal * k))} kcal · P ${fmt(num(qtyFood.p) * k)} g · F ${fmt(num(qtyFood.f) * k)} g · KH ${fmt(num(qtyFood.c) * k)} g`;
  }
  $('qtyVal').addEventListener('input', updateQty);
  $('qtyCancel').addEventListener('click', () => $('qtyDlg').close());
  $('qtyForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const q = num($('qtyVal').value); if (q <= 0) return;
    const k = qtyFactor(qtyFood, q);
    const unit = qtyFood.base === '100g' ? 'g' : qtyFood.base === '100ml' ? 'ml' : qtyFood.base;
    const n = (v) => (v == null ? null : r1(num(v) * k));
    addEntry({ name: qtyFood.name, amount: q, unit, kcal: Math.round(qtyFood.kcal * k), p: n(qtyFood.p), f: n(qtyFood.f), c: n(qtyFood.c), meal: $('qtyMeal').value, foodId: qtyFood.id });
    const f = db.foods.find((x) => x.id === qtyFood.id); if (f) { f.lastQty = q; save(); }
    $('qtyDlg').close();
  });

  // ---------- Meine Lebensmittel ----------
  function renderFoods() {
    const list = db.foods.slice().sort((a, b) => a.name.localeCompare(b.name, 'de'));
    $('foodList').innerHTML = list.length ? list.map((f) => `<div class="pick" data-id="${esc(f.id)}"><div><div>${esc(f.name)}</div>
      <div class="meta">pro ${esc(baseLabel(f.base))}: ${fmt(f.kcal)} kcal · P ${fmt(num(f.p))} · F ${fmt(num(f.f))} · KH ${fmt(num(f.c))}</div></div><div>›</div></div>`).join('')
      : '<p class="hint">Noch keine Lebensmittel gespeichert.</p>';
  }
  function resetFoodForm(f) {
    $('fId').value = f ? f.id : ''; $('fName').value = f ? f.name : ''; $('fBase').value = f ? f.base : '100g';
    $('fKcal').value = f ? f.kcal : ''; $('fP').value = f && f.p != null ? f.p : ''; $('fF').value = f && f.f != null ? f.f : ''; $('fC').value = f && f.c != null ? f.c : '';
    $('fDelete').classList.toggle('hidden', !f);
  }
  $('foodsBtn').addEventListener('click', () => { resetFoodForm(); renderFoods(); $('foodsDlg').showModal(); });
  $('foodsClose').addEventListener('click', () => $('foodsDlg').close());
  $('fReset').addEventListener('click', () => resetFoodForm());
  $('foodList').addEventListener('click', (ev) => { const r = ev.target.closest('.pick'); if (r) resetFoodForm(db.foods.find((f) => f.id === r.dataset.id)); });
  $('fDelete').addEventListener('click', () => { db.foods = db.foods.filter((f) => f.id !== $('fId').value); save(); resetFoodForm(); renderFoods(); toast('Gelöscht'); });
  $('foodForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = { id: $('fId').value || uid(), name: $('fName').value.trim(), base: $('fBase').value,
      kcal: num($('fKcal').value), p: numOrNull($('fP').value), f: numOrNull($('fF').value), c: numOrNull($('fC').value) };
    const cf = cleanFood(f); if (!cf) return; Object.assign(f, cf);
    const i = db.foods.findIndex((x) => x.id === f.id);
    if (i >= 0) db.foods[i] = { ...db.foods[i], ...f }; else db.foods.push(f);
    save(); resetFoodForm(); renderFoods(); toast('Lebensmittel gespeichert');
  });

  // ---------- Ziele & Backup ----------
  $('settingsBtn').addEventListener('click', async () => {
    const g = db.goals || {};
    $('gKcal').value = g.kcal ?? ''; $('gP').value = g.p ?? ''; $('gF').value = g.f ?? ''; $('gC').value = g.c ?? '';
    $('storageInfo').textContent = '';
    $('settingsDlg').showModal();
    if (navigator.storage && navigator.storage.persisted) {
      try { const p = await navigator.storage.persisted(); $('storageInfo').textContent = p ? 'Speicher ist als dauerhaft markiert.' : 'Speicher ist nicht als dauerhaft markiert. Regelmäßig exportieren!'; } catch (e) {}
    }
  });
  $('settingsCancel').addEventListener('click', () => $('settingsDlg').close());
  $('settingsForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    db.goals = { kcal: numOrNull($('gKcal').value), p: numOrNull($('gP').value), f: numOrNull($('gF').value), c: numOrNull($('gC').value) };
    save(); render(); $('settingsDlg').close(); toast('Ziele gespeichert');
  });
  $('exportBtn').addEventListener('click', async () => {
    const json = JSON.stringify(db, null, 1);
    const name = `kalorien-backup-${today()}.json`;
    const file = new File([json], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  $('importBtn').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', async () => {
    const f = $('importFile').files[0]; if (!f) return;
    if (f.size > 10 * 1024 * 1024) { toast('Datei ist zu groß'); $('importFile').value = ''; return; }
    try {
      const d = JSON.parse(await f.text());
      if (!d || typeof d !== 'object' || typeof d.days !== 'object') throw new Error('format');
      db = sanitize(d); save(); render();
      $('settingsDlg').close(); toast('Daten importiert');
    } catch (e) { toast('Datei konnte nicht gelesen werden'); }
    $('importFile').value = '';
  });

  // ---------- Navigation ----------
  $('prevDay').addEventListener('click', () => { current = addDays(current, -1); render(); });
  $('nextDay').addEventListener('click', () => { current = addDays(current, 1); render(); });
  $('todayBtn').addEventListener('click', () => { current = today(); render(); });
  $('copyDayBtn').addEventListener('click', () => copyFromPrev(null));
  $('meals').addEventListener('click', (ev) => {
    const add = ev.target.closest('[data-add]'); if (add) return openEntry(add.dataset.add);
    const cm = ev.target.closest('[data-copymeal]'); if (cm) return copyFromPrev(cm.dataset.copymeal);
    const en = ev.target.closest('.entry'); if (en) return openEntry(null, dayEntries(current).find((e) => e.id === en.dataset.id));
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

  render();

  // Offline-Fähigkeit + dauerhafter Speicher (soweit vom Browser gewährt)
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
})();
