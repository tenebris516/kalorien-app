// Kleine Belohnung beim Tagesabschluss: Töne (direkt erzeugt, keine Audiodatei) und Konfetti.
(() => {
  'use strict';
  let ctx = null;
  // [Frequenz in Hz, Start in s, Dauer in s]
  const TUNES = {
    great: [[523.25, 0, 0.14], [659.25, 0.12, 0.14], [783.99, 0.24, 0.14], [1046.5, 0.36, 0.45]],
    ok: [[659.25, 0, 0.14], [783.99, 0.13, 0.3]],
    timer: [[880, 0, 0.18], [880, 0.28, 0.18], [1174.66, 0.56, 0.5]],
    low: [[440, 0, 0.2], [523.25, 0.2, 0.4]],
  };
  // Muss direkt aus einem Tippen aufgerufen werden, sonst blockiert der Browser den Ton.
  function sound(kind) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      ctx = ctx || new AC();
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      const t0 = ctx.currentTime + 0.03;
      for (const [freq, at, dur] of TUNES[kind] || []) {
        const osc = ctx.createOscillator(), gain = ctx.createGain(), t = t0 + at;
        osc.type = 'triangle'; osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        osc.connect(gain).connect(ctx.destination); osc.start(t); osc.stop(t + dur + 0.02);
      }
    } catch (e) { /* ohne Ton weiter */ }
  }

  const COLORS = ['#5ac86e', '#4a6cf7', '#f2c94c', '#e5534b', '#f2f2f4'];
  let raf = 0;
  function stop(canvas) { cancelAnimationFrame(raf); raf = 0; const g = canvas.getContext('2d'); g.clearRect(0, 0, canvas.width, canvas.height); }
  function confetti(canvas) {
    stop(canvas);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const W = canvas.clientWidth, H = canvas.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1), g = canvas.getContext('2d');
    canvas.width = W * dpr; canvas.height = H * dpr;
    const rnd = (a, b) => a + Math.random() * (b - a);
    const bits = Array.from({ length: 110 }, (_, i) => ({ x: rnd(0, W), y: rnd(-H * 0.6, -10), vx: rnd(-30, 30), vy: rnd(120, 260), w: rnd(5, 9), h: rnd(8, 14), a: rnd(0, 6), va: rnd(-6, 6), c: COLORS[i % COLORS.length] }));
    const DURATION = 3500, start = performance.now(); let last = start;
    const frame = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000), age = now - start; last = now;
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      if (age >= DURATION) { raf = 0; return; }
      g.globalAlpha = Math.min(1, (DURATION - age) / 800);
      for (const b of bits) {
        b.x += b.vx * dt; b.y += b.vy * dt; b.a += b.va * dt;
        g.save(); g.translate(b.x, b.y); g.rotate(b.a); g.fillStyle = b.c; g.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); g.restore();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  }

  window.Celebrate = Object.freeze({ sound, confetti, stop });
})();
