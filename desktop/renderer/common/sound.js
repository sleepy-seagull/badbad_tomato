/* ============================================================
 * WebAudio 音效合成（从 prototype.html Sound 移植，无外部资源依赖）
 * 依赖：window.BADBAD_STATE.config.sound（由各页面 onState 维护）
 * ============================================================ */
(function (root, factory) {
  root.Sound = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const G = typeof self !== 'undefined' ? self : globalThis; // 工厂作用域内取全局（wrapper 的 root 参数在此不可见）
  let ctx = null;

  function ensureCtx() {
    if (!ctx) {
      try { ctx = new (G.AudioContext || G.webkitAudioContext)(); } catch (e) { return null; }
    }
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function enabled() {
    const s = G.BADBAD_STATE;
    return !s || !s.config || s.config.sound !== false;
  }

  function tone(freq, start, dur, type, vol) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type || 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, ctx.currentTime + start);
    g.gain.linearRampToValueAtTime(vol, ctx.currentTime + start + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
    o.connect(g).connect(ctx.destination);
    o.start(ctx.currentTime + start);
    o.stop(ctx.currentTime + start + dur + 0.05);
  }

  const LIB = {
    start: () => { tone(523, 0, 0.09, 'sine', 0.18); tone(784, 0.1, 0.12, 'sine', 0.18); },
    workDone: () => { tone(587, 0, 0.1, 'sine', 0.22); tone(784, 0.11, 0.14, 'sine', 0.22); tone(988, 0.24, 0.2, 'sine', 0.2); },
    breakDone: () => { tone(784, 0, 0.1, 'sine', 0.2); tone(587, 0.12, 0.16, 'sine', 0.2); },
    levelUp: () => {
      [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, 0.14, 'triangle', 0.2));
    },
    reserveGain: () => { tone(880, 0, 0.08, 'sine', 0.15); tone(1175, 0.08, 0.1, 'sine', 0.15); },
    explode: () => {
      // 低频轰 + 噪声
      tone(90, 0, 0.4, 'sawtooth', 0.3);
      tone(60, 0.05, 0.5, 'square', 0.2);
      try {
        const bs = ctx.sampleRate * 0.4;
        const buf = ctx.createBuffer(1, bs, ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < bs; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / bs, 2);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const g = ctx.createGain(); g.gain.value = 0.25;
        src.connect(g).connect(ctx.destination); src.start();
      } catch (e) {}
    },
    evilSpawn: () => { tone(200, 0, 0.12, 'square', 0.12); tone(150, 0.1, 0.18, 'square', 0.1); },
    evilTrash: () => { tone(300, 0, 0.08, 'square', 0.13); tone(180, 0.08, 0.14, 'square', 0.12); tone(110, 0.18, 0.14, 'sine', 0.16); },
    evilFree: () => { tone(180, 0, 0.08, 'square', 0.12); tone(300, 0.08, 0.1, 'square', 0.12); tone(450, 0.16, 0.14, 'square', 0.12); }
  };

  function play(name) {
    if (!enabled() || !LIB[name]) return;
    if (!ensureCtx()) return;
    try { LIB[name](); } catch (e) {}
  }

  return { play, ensureCtx };
});
