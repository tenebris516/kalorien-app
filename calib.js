// Persönliche Anpassung: vergleicht den berechneten Tagesverbrauch mit dem Verbrauch, der sich aus
// gegessenen kcal und Gewichtstrend ergibt. Reine Rechnung ohne Zugriff auf Speicher oder Oberfläche.
// Verglichen wird mit dem, was gegessen wurde, nicht mit dem Ziel: Ein verfehltes Defizit löst also keine Anpassung aus.
(() => {
  'use strict';
  const SKIP = 7;             // erste Tage nach Beginn auslassen (Wasser/Glykogen)
  const WINDOW = 28;          // ausgewerteter Zeitraum in Tagen
  const MIN_WEIGHTS = 5;      // Gewichtseinträge in jeder der vier Wochen (Vorgabe Marvin)
  const MIN_DAYS = 24;        // vollständige Tage mit Garmin-Daten (eigene Festlegung)
  const TOLERANCE = 0.10;     // ±10 % des Tagesverbrauchs: keine Anpassung (Vorgabe Marvin)
  const SHARE = 0.5;          // nur die halbe Abweichung übernehmen (eigene Festlegung)
  const MAX_STEP = 0.10;      // höchstens 10 % des Tagesverbrauchs pro Runde (eigene Festlegung)
  const KCAL_PER_KG = 7700;   // Faustregel

  // Steigung der Ausgleichsgeraden (kleinste Quadrate) in kg pro Tag
  function slope(pts) {
    const n = pts.length, mx = pts.reduce((s, p) => s + p[0], 0) / n, my = pts.reduce((s, p) => s + p[1], 0) / n;
    let sxy = 0, sxx = 0;
    for (const [x, y] of pts) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; }
    return sxx ? sxy / sxx : 0;
  }

  // days: genau WINDOW Einträge in Reihenfolge, je { kg, done, eaten, burn } (kg/burn null = fehlt).
  // burn = berechneter Verbrauch des Tages inkl. bisheriger Anpassung und Bewegung.
  function evaluate(days) {
    const weeks = [0, 1, 2, 3].map((w) => days.slice(w * 7, w * 7 + 7).filter((d) => d.kg != null).length);
    const done = days.filter((d) => d.done), valid = done.filter((d) => d.burn != null);
    const base = { weeks, done: done.length, valid: valid.length };
    if (weeks.some((n) => n < MIN_WEIGHTS) || valid.length < MIN_DAYS) return { ...base, status: 'incomplete' };
    const avg = (k) => valid.reduce((s, d) => s + d[k], 0) / valid.length;
    const pts = []; days.forEach((d, i) => { if (d.kg != null) pts.push([i, d.kg]); });
    const perDay = slope(pts), eaten = avg('eaten'), calculated = avg('burn');
    const measured = eaten - perDay * KCAL_PER_KG, diff = measured - calculated;
    const res = { ...base, eaten, calculated, measured, diff, change: perDay * WINDOW, expected: (eaten - calculated) / KCAL_PER_KG * WINDOW };
    if (Math.abs(diff) <= calculated * TOLERANCE) return { ...res, status: 'ok', step: 0 };
    const max = calculated * MAX_STEP;
    return { ...res, status: 'adjust', step: Math.round(Math.max(-max, Math.min(max, diff * SHARE)) / 10) * 10 };
  }

  window.Calib = Object.freeze({ SKIP, WINDOW, MIN_WEIGHTS, MIN_DAYS, evaluate });
})();
