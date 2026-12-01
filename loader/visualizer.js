// YM Live Wallpaper — аудио-визуализатор в духе Wallpaper Engine.
//
// Захват звука:
//   • «система»  — getDisplayMedia с loopback-звуком (обработчик стоит в main);
//                  видео-дорожка сразу останавливается, остаётся только звук;
//   • «музыка»   — captureStream() с <audio>/<video> плеера Яндекс Музыки
//                  (звук не перехватывается, воспроизведение не ломается).
//
// Рисование: 10 независимых стилей одновременно, Canvas 2D поверх обоев,
// под интерфейсом. Настройки: цвет (палитра/авто/hex), толщина,
// чувствительность, сглаживание, скорость, отражение, затухание, положение,
// размер, прозрачность, поворот, слой, размытие.
'use strict';

const log = (typeof window !== 'undefined' && window.__ymwpLog) || function () {};
const { ipcRenderer } = require('electron');

const CANVAS_ID = 'ymwp-visualizer';
const BARS = 64;

const PALETTES = [
  { name: 'Яндекс', colors: ['#ffcc00', '#ffdb4d', '#ff9900', '#ffd633', '#ffffff'] },
  { name: 'Неон', colors: ['#00e5ff', '#00ffa3', '#7a5cff', '#ff2fd0'] },
  { name: 'Огонь', colors: ['#ff2d00', '#ff7b00', '#ffcc00', '#ff3b30'] },
  { name: 'Лёд', colors: ['#9be7ff', '#5ac8fa', '#0a84ff', '#e8f6ff'] },
  { name: 'Закат', colors: ['#ff6b6b', '#ffa36b', '#ffd76b', '#c86bff'] },
  { name: 'Кислота', colors: ['#c6ff00', '#00ff7b', '#00e5ff', '#eaff00'] },
  { name: 'Радуга', colors: ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#0a84ff', '#bf5af2'] },
  { name: 'Моно', colors: ['#ffffff', '#d0d0d0', '#9a9a9a', '#f2f2f2'] }
];

const state = {
  canvas: null,
  ctx: null,
  buf: null,      // offscreen-буфер (для отражения)
  bctx: null,
  settings: null,
  mode: null,
  stream: null,
  audioCtx: null,
  analyser: null,
  gain0: null,
  freq: null,
  stereoL: null,
  stereoR: null,
  splitter: null,
  raf: 0,
  last: 0,
  peaks: new Float32Array(BARS),
  values: new Float32Array(BARS),
  smooth: new Float32Array(BARS),
  particles: [],
  rings: [],
  splash: 0,
  splashColor: '#fff',
  phase: 0,
  hue: 200,
  err: null,
  startedAt: 0
};

// ------------------------------------------------------ захват звука -----

// Страница Яндекс Музыки не создаёт <audio>/<video>: звук идёт через Web Audio.
// Поэтому для режима «только Яндекс Музыка» в мир страницы внедряется
// маленький скрипт-«отвод»: он перехватывает создание AudioContext и узлы
// графа, вешает на них анализатор и складывает уровни в data-атрибут
// <html>. Атрибут виден из изолированного мира preload, в отличие от
// window-объектов страницы.
const PAGE_TAP_SRC = `(function(){
  if (window.__ymwpTapInstalled) return;
  window.__ymwpTapInstalled = true;
  var tap = { analyser: null, gain: null, ctx: null, freq: null };
  function enabled() {
    try { return document.documentElement && document.documentElement.getAttribute('data-ymwp-tap-enabled') === '1'; }
    catch (e) { return false; }
  }
  function attach(ctx) {
    if (tap.ctx || !ctx || typeof ctx.createAnalyser !== 'function') return;
    try {
      var an = ctx.createAnalyser();
      an.fftSize = 2048;
      an.smoothingTimeConstant = 0.7;
      var g = ctx.createGain();
      g.gain.value = 0;
      an.connect(g);
      g.connect(ctx.destination);
      tap.ctx = ctx; tap.analyser = an; tap.gain = g;
      tap.freq = new Uint8Array(an.frequencyBinCount);
      document.documentElement.setAttribute('data-ymwp-tap', '1');
    } catch (e) {}
  }
  ['AudioContext', 'webkitAudioContext'].forEach(function(name) {
    var Orig = window[name];
    if (!Orig) return;
    function Patched() {
      var ctx = new (Function.prototype.bind.apply(Orig, [null].concat([].slice.call(arguments))))();
      attach(ctx);
      return ctx;
    }
    Patched.prototype = Orig.prototype;
    window[name] = Patched;
  });
  try {
    var proto = (window.AudioNode || {}).prototype;
    var origConnect = proto && proto.connect;
    if (origConnect) {
      proto.connect = function(dest) {
        var r = origConnect.apply(this, arguments);
        try {
          if (enabled() && tap.analyser && this.context === tap.ctx &&
              this !== tap.analyser && this !== tap.gain && dest !== tap.gain && dest !== tap.analyser) {
            origConnect.call(this, tap.analyser);
          }
        } catch (e) {}
        return r;
      };
    }
  } catch (e) {}
  function publish() {
    try {
      var an = tap.analyser;
      if (an && enabled()) {
        if (!tap.freq || tap.freq.length !== an.frequencyBinCount) tap.freq = new Uint8Array(an.frequencyBinCount);
        an.getByteFrequencyData(tap.freq);
        var f = tap.freq, n = f.length;
        var bE = Math.max(2, Math.round(n * 0.04)), mE = Math.round(n * 0.25);
        var bass = 0, mid = 0, high = 0, i;
        for (i = 0; i < bE; i++) bass += f[i];
        for (i = bE; i < mE; i++) mid += f[i];
        for (i = mE; i < n; i++) high += f[i];
        bass = bass / (bE * 255); mid = mid / ((mE - bE) * 255); high = high / ((n - mE) * 255);
        var out = [bass, mid, high];
        for (var b = 0; b < 64; b++) {
          var from = Math.floor(Math.pow(b / 64, 1.7) * n * 0.72);
          var to = Math.max(from + 1, Math.floor(Math.pow((b + 1) / 64, 1.7) * n * 0.72));
          var sum = 0;
          for (i = from; i < to; i++) sum += f[i];
          out.push(Math.min(1, sum / ((to - from) * 255) * 1.5));
        }
        document.documentElement.setAttribute('data-ymwp-levels',
          out.map(function(v) { return Math.round(v * 100) / 100; }).join(','));
      }
    } catch (e) {}
    requestAnimationFrame(publish);
  }
  requestAnimationFrame(publish);
})();`;

let tapInstalled = false;
function injectPageTap() {
  const root = document.documentElement;
  if (!root) return false;
  if (root.getAttribute('data-ymwp-tap-installed') === '1') { tapInstalled = true; return true; }
  try {
    const s = document.createElement('script');
    s.textContent = PAGE_TAP_SRC;
    (document.head || root).appendChild(s);
    root.setAttribute('data-ymwp-tap-installed', '1');
    tapInstalled = true;
    log('visualizer: отвод звука страницы внедрён');
    return true;
  } catch (e) {
    log('visualizer: отвод звука не внедрился: ' + e.message);
    return false;
  }
}

// Ставим перехват как можно раньше — до скриптов страницы, чтобы поймать
// создание AudioContext приложения.
function initAudioTap() {
  if (injectPageTap()) return;
  document.addEventListener('DOMContentLoaded', () => { injectPageTap(); }, { once: true });
  try {
    const mo = new MutationObserver(() => {
      if (injectPageTap()) mo.disconnect();
    });
    mo.observe(document, { childList: true, subtree: true });
    setTimeout(() => { try { mo.disconnect(); } catch (e) {} }, 15000);
  } catch (e) {}
}

function setTapEnabled(on) {
  try {
    if (on) document.documentElement.setAttribute('data-ymwp-tap-enabled', '1');
    else document.documentElement.removeAttribute('data-ymwp-tap-enabled');
  } catch (e) {}
}

function tapReady() {
  try { return document.documentElement.getAttribute('data-ymwp-tap') === '1'; } catch (e) { return false; }
}

function readPageTapLevels() {
  const raw = document.documentElement && document.documentElement.getAttribute('data-ymwp-levels');
  if (!raw) return null;
  const parts = raw.split(',');
  if (parts.length < 67) return null;
  const bass = Number(parts[0]) || 0;
  const mid = Number(parts[1]) || 0;
  const high = Number(parts[2]) || 0;
  const bars = new Float32Array(BARS);
  for (let i = 0; i < BARS; i++) bars[i] = Number(parts[3 + i]) || 0;
  const sensitivity = (state.settings.sensitivity || 50) / 50;
  const lvl = (bass * 0.55 + mid * 0.3 + high * 0.15);
  return {
    bass: Math.min(1, bass * 1.35 * sensitivity),
    mid: Math.min(1, mid * 1.6 * sensitivity),
    high: Math.min(1, high * 2.2 * sensitivity),
    level: Math.min(1, lvl * 1.3 * sensitivity),
    bars
  };
}

function ensureAudioContext() {
  if (state.audioCtx) return state.audioCtx;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  try {
    state.audioCtx = new Ctx();
  } catch (e) {
    state.err = 'AudioContext: ' + e.message;
    return null;
  }
  return state.audioCtx;
}

function hookStream(stream) {
  const ctx = ensureAudioContext();
  if (!ctx) return false;
  try {
    // старая цепочка
    if (state.gain0) { try { state.gain0.disconnect(); } catch (e) {} }
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.75;
    analyser.minDecibels = -90;
    analyser.maxDecibels = -10;
    src.connect(analyser);

    // L/R для lateral stereo
    try {
      const split = ctx.createChannelSplitter(2);
      const aL = ctx.createAnalyser(); aL.fftSize = 1024; aL.smoothingTimeConstant = 0.75;
      const aR = ctx.createAnalyser(); aR.fftSize = 1024; aR.smoothingTimeConstant = 0.75;
      src.connect(split);
      split.connect(aL, 0);
      split.connect(aR, 1);
      state.splitter = split;
      state.stereoL = aL;
      state.stereoR = aR;
    } catch (e) { state.splitter = null; }

    // analyser тянет граф, но в колонки ничего не выводим (шума не будет)
    const gain = ctx.createGain();
    gain.gain.value = 0;
    analyser.connect(gain);
    gain.connect(ctx.destination);
    state.gain0 = gain;
    state.analyser = analyser;
    state.freq = new Uint8Array(analyser.frequencyBinCount);
    state.err = null;
    return true;
  } catch (e) {
    state.err = 'analyser: ' + e.message;
    return false;
  }
}

function stopStream() {
  if (state.stream) {
    try { state.stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
    state.stream = null;
  }
  if (state.analyser) { try { state.analyser.disconnect(); } catch (e) {} }
  state.analyser = null;
  state.stereoL = state.stereoR = null;
}

function isOurMedia(el) {
  return el && (el.id === 'ym-live-wallpaper' || el.id === CANVAS_ID);
}

// «Только Яндекс Музыка»: звук берём из Web Audio самой страницы
// (captureStream с медиаэлемента не годится — у плеера нет <audio>).
function startAppCapture() {
  const els = [...document.querySelectorAll('audio,video')].filter((el) => !isOurMedia(el));
  const playing = els.find((e) => !e.paused && !e.ended);
  if (playing) {
    const cap = playing.captureStream || playing.mozCaptureStream;
    if (cap) {
      try {
        const stream = cap.call(playing);
        if (stream && stream.getAudioTracks().length) {
          state.stream = stream;
          if (hookStream(stream)) {
            log('visualizer: захват из медиаэлемента плеера');
            return true;
          }
        }
      } catch (e) {
        log('visualizer: captureStream не сработал: ' + e.message);
      }
    }
  }
  // основной путь для Яндекс Музыки — отвод звука страницы
  injectPageTap();
  setTapEnabled(true);
  state.pageTap = true;
  state.stream = null;
  state.analyser = null;
  if (tapReady() || readPageTapLevels()) {
    if (!state.tapEnabledLogged) { state.tapEnabledLogged = true; log('visualizer: отвод звука страницы включён'); }
    state.err = null;
  } else {
    state.err = 'отвод включён, но плеер ещё не запускал звук — нажми «играть»';
  }
  return true;
}

// «Системный звук»: loopback всего, что играет на ПК
async function startSystemCapture() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    state.err = 'getDisplayMedia недоступен';
    return false;
  }
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
    // видео не нужно — сразу гасим, чтобы не жрало ресурсы
    for (const t of stream.getVideoTracks()) { try { t.stop(); } catch (e) {} }
    if (!stream.getAudioTracks().length) {
      state.err = 'система не отдала звук (нет loopback-устройства)';
      return false;
    }
    state.stream = stream;
    const ok = hookStream(stream);
    if (ok) log('visualizer: захват системного звука');
    return ok;
  } catch (e) {
    state.err = 'getDisplayMedia: ' + e.message;
    log('visualizer: getDisplayMedia ошибка: ' + e.message);
    return false;
  }
}

function resumeAudio() {
  if (state.audioCtx && state.audioCtx.state === 'suspended') {
    state.audioCtx.resume().catch(() => {});
  }
}

// ------------------------------------------------------ данные ----------

function readLevels() {
  const s = state;
  if (s.pageTap) {
    const tap = readPageTapLevels();
    if (tap) {
      if (!s.tapLogged) { s.tapLogged = true; log('visualizer: уровни из Web Audio страницы пошли'); }
      return tap;
    }
  }
  if (!s.analyser) return null;
  s.analyser.getByteFrequencyData(s.freq);
  const n = s.freq.length;
  const sensitivity = (s.settings.sensitivity || 50) / 50;
  // частотные полосы: бас/середина/верх
  let bass = 0, mid = 0, high = 0;
  const bassEnd = Math.max(2, Math.round(n * 0.04));
  const midEnd = Math.round(n * 0.25);
  for (let i = 0; i < bassEnd; i++) bass += s.freq[i];
  for (let i = bassEnd; i < midEnd; i++) mid += s.freq[i];
  for (let i = midEnd; i < n; i++) high += s.freq[i];
  bass = Math.min(1, (bass / (bassEnd * 255)) * 1.35 * sensitivity);
  mid = Math.min(1, (mid / ((midEnd - bassEnd) * 255)) * 1.6 * sensitivity);
  high = Math.min(1, (high / ((n - midEnd) * 255)) * 2.2 * sensitivity);

  // 64 значения для баров
  const bars = new Float32Array(BARS);
  for (let i = 0; i < BARS; i++) {
    // логарифмическая раскладка: больше деталей в НЧ
    const from = Math.floor(Math.pow(i / BARS, 1.7) * n * 0.72);
    const to = Math.max(from + 1, Math.floor(Math.pow((i + 1) / BARS, 1.7) * n * 0.72));
    let sum = 0;
    for (let j = from; j < to; j++) sum += s.freq[j];
    let v = (sum / ((to - from) * 255)) * sensitivity * 1.5;
    v = Math.max(0, Math.min(1, v));
    bars[i] = v;
  }
  let level = (bass * 0.55 + mid * 0.3 + high * 0.15);
  return { bass, mid, high, level, bars };
}

function avg(arr) {
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return s / (arr.length || 1);
}

// ------------------------------------------------------ цвет ------------

function hsl(h, s, l, a) {
  return 'hsla(' + ((h % 360) + 360) % 360 + ',' + s + '%,' + l + '%,' + (a === undefined ? 1 : a) + ')';
}

function styleColor(i, n, levels, alpha) {
  const S = state.settings;
  const mode = S.colorMode || 'palette';
  if (mode === 'custom' && S.customColor) {
    return hexA(S.customColor, alpha);
  }
  if (mode === 'auto') {
    // «авто из музыки»: оттенок зависит от баланса НЧ/СЧ/ВЧ и плывёт со временем
    const h = state.hue;
    return hsl(h + (i / n) * 60, 85, 55 + Math.round((levels ? levels.level : 0.3) * 20), alpha);
  }
  const pal = PALETTES[Math.max(0, Math.min(PALETTES.length - 1, S.paletteIndex || 0))].colors;
  const base = pal[i % pal.length];
  return hexA(base, alpha);
}

function hexA(hex, a) {
  const h = String(hex || '#ffcc00').replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  return 'rgba(' + r + ',' + g + ',' + b + ',' + (a === undefined ? 1 : a) + ')';
}

// ------------------------------------------------------ стили -----------

function anchorOf(w, h, S) {
  const posName = S.position || 'bottom';
  let ax = w / 2, ay = h / 2;
  if (posName === 'top') ay = h * 0.18;
  else if (posName === 'bottom') ay = h * 0.82;
  else if (posName === 'center') ay = h / 2;
  else {
    ax = w * ((S.posX === undefined ? 50 : S.posX) / 100);
    ay = h * ((S.posY === undefined ? 80 : S.posY) / 100);
  }
  return { ax, ay };
}

function baseTransform(ctx, w, h) {
  const S = state.settings;
  const scale = (S.size || 100) / 100;
  const a = anchorOf(w, h, S);
  ctx.translate(a.ax, a.ay);
  if (S.rotation) ctx.rotate((S.rotation * Math.PI) / 180);
  ctx.scale(scale, scale);
  return { ax: a.ax, ay: a.ay, scale };
}

function drawBars(ctx, w, h, L, S) {
  const n = BARS;
  const gap = Math.max(0, (S.thickness || 6) * 0.35);
  const total = w * 0.9;
  const bw = Math.max(1, total / n - gap);
  const maxH = h * 0.32;
  const variant = S.barsVariant || 'classic';
  const decay = 1 - Math.max(0, Math.min(0.99, (S.decay || 30) / 100));

  for (let i = 0; i < n; i++) {
    const target = L.bars[i];
    state.smooth[i] += (target - state.smooth[i]) * (0.35 + (S.smoothing || 50) / 200);
    let v = state.smooth[i];
    // пики
    if (v > state.peaks[i]) state.peaks[i] = v;
    else state.peaks[i] *= decay;
    const bh = Math.max(1, v * maxH);
    const x = -total / 2 + i * (bw + gap);
    ctx.fillStyle = styleColor(i, n, L, 0.95);
    if (variant === 'rounded') {
      const r = Math.min(bw / 2, 6);
      roundRect(ctx, x, -bh, bw, bh, r);
      ctx.fill();
    } else {
      ctx.fillRect(x, -bh, bw, bh);
    }
    if (variant === 'mirrored') {
      ctx.globalAlpha = 0.55;
      ctx.fillRect(x, 0, bw, bh * 0.85);
      ctx.globalAlpha = 1;
    }
    // «шапка» пика
    const ph = Math.max(1, state.peaks[i] * maxH);
    ctx.fillStyle = styleColor(i, n, L, 0.9);
    ctx.fillRect(x, -ph - 2, bw, Math.max(1.5, (S.thickness || 6) * 0.28));
  }
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawLateral(ctx, w, h, L, S) {
  // левый/правый канал раздельно: если есть стерео-анализаторы — берём их
  let lv = L.bars, rv = L.bars;
  if (state.stereoL && state.stereoR) {
    const a = new Uint8Array(state.stereoL.frequencyBinCount);
    const b = new Uint8Array(state.stereoR.frequencyBinCount);
    state.stereoL.getByteFrequencyData(a);
    state.stereoR.getByteFrequencyData(b);
    const map = (arr) => {
      const out = new Float32Array(BARS);
      for (let i = 0; i < BARS; i++) {
        const from = Math.floor((i / BARS) * arr.length * 0.7);
        const to = Math.max(from + 1, Math.floor(((i + 1) / BARS) * arr.length * 0.7));
        let sum = 0;
        for (let j = from; j < to; j++) sum += arr[j];
        out[i] = Math.min(1, (sum / ((to - from) * 255)) * ((S.sensitivity || 50) / 50) * 1.6);
      }
      return out;
    };
    lv = map(a); rv = map(b);
  }
  const total = w * 0.9;
  const half = total / 2 - 6;
  const bw = Math.max(1, half / (BARS / 2) - 3);
  const maxH = h * 0.22;
  for (let i = 0; i < BARS / 2; i++) {
    const li = Math.round(i * 2), ri = Math.round(i * 2) + 1;
    const xl = -total / 2 + i * (bw + 3);
    const xr = 6 + i * (bw + 3);
    ctx.fillStyle = styleColor(i, BARS / 2, L, 0.9);
    ctx.fillRect(xl, -lv[li] * maxH, bw, lv[li] * maxH);
    ctx.fillStyle = styleColor(i + 2, BARS / 2, L, 0.9);
    ctx.fillRect(xr, -rv[ri] * maxH, bw, rv[ri] * maxH);
  }
}

function drawSplash(ctx, w, h, L, S) {
  const bass = L.bass;
  if (bass > 0.55 && state.splash < bass * 0.9) {
    state.splash = Math.min(1.1, bass * 1.15);
    state.splashColor = styleColor(0, 1, L, 1);
  }
  state.splash *= 0.93;
  if (state.splash < 0.02) return;
  const r = Math.max(w, h) * 0.55 * state.splash;
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  g.addColorStop(0, hexA('#ffffff', 0.55 * state.splash));
  g.addColorStop(0.4, state.splashColor.replace('1)', (0.35 * state.splash) + ')'));
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
}

function drawWaves(ctx, w, h, L, S) {
  const amp = h * 0.1 * (0.4 + L.level) * ((S.size || 100) / 100);
  const color = styleColor(0, 1, L, 0.9);
  for (let layer = 0; layer < 3; layer++) {
    ctx.beginPath();
    ctx.strokeStyle = styleColor(layer, 3, L, 0.75 - layer * 0.18);
    ctx.lineWidth = Math.max(1, (S.thickness || 6) * (1 - layer * 0.22));
    const speed = (S.speed || 1);
    for (let x = -w / 2; x <= w / 2; x += 6) {
      const k = (x + w / 2) / w;
      const bin = Math.min(BARS - 1, Math.floor(k * BARS));
      const a = amp * (0.35 + 0.65 * state.smooth[bin]);
      const y = Math.sin(k * Math.PI * 4 + state.phase * speed * (1 + layer * 0.3)) * a;
      if (x === -w / 2) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

function drawParticles(ctx, w, h, L, S) {
  const S2 = S;
  const color = styleColor(0, 1, L, 1);
  if (L.bass > 0.5 && Math.random() < L.bass) {
    for (let i = 0; i < 3; i++) {
      state.particles.push({
        x: (Math.random() - 0.5) * w * 0.5,
        y: h * 0.1,
        vx: (Math.random() - 0.5) * 90,
        vy: -60 - Math.random() * 160 - L.bass * 160,
        life: 1,
        size: Math.max(1, (S2.thickness || 6) * 0.35 * (0.5 + Math.random())),
        color: styleColor(Math.floor(Math.random() * 5), 5, L, 0.9)
      });
    }
  }
  if (state.particles.length > 900) state.particles.splice(0, state.particles.length - 900);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i];
    p.x += p.vx * 0.016;
    p.y += p.vy * 0.016;
    p.vy += 24 * 0.016;
    p.life -= 0.012 * (S2.speed || 1);
    if (p.life <= 0) { state.particles.splice(i, 1); continue; }
    ctx.globalAlpha = Math.max(0, p.life) * 0.9;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

function drawRadial(ctx, w, h, L, S) {
  const n = BARS;
  const R = Math.min(w, h) * 0.22;
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + state.phase * 0.2;
    const v = state.smooth[i];
    const len = R * 0.4 + R * 1.6 * v;
    ctx.strokeStyle = styleColor(i, n, L, 0.85);
    ctx.lineWidth = Math.max(1, (S.thickness || 6) * 0.7);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * R * 0.55, Math.sin(a) * R * 0.55);
    ctx.lineTo(Math.cos(a) * (R * 0.55 + len), Math.sin(a) * (R * 0.55 + len));
    ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
}

function drawRings(ctx, w, h, L, S) {
  if (L.bass > 0.45) {
    state.rings.push({ r: Math.min(w, h) * 0.06, a: 1, c: styleColor(1, 2, L, 1), w: Math.max(1, (S.thickness || 6) * 0.6) });
  }
  if (state.rings.length > 40) state.rings.splice(0, state.rings.length - 40);
  for (let i = state.rings.length - 1; i >= 0; i--) {
    const r = state.rings[i];
    r.r += (120 + L.level * 260) * 0.016 * (S.speed || 1);
    r.a -= 0.014;
    if (r.a <= 0) { state.rings.splice(i, 1); continue; }
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = r.c.replace('1)', r.a.toFixed(2) + ')');
    ctx.lineWidth = r.w;
    ctx.beginPath();
    ctx.arc(0, 0, r.r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
}

function drawBarsBottom(ctx, w, h, L, S) {
  // толстые полосы от самого низа экрана
  const n = BARS;
  const total = w;
  const bw = total / n - 2;
  const maxH = h * 0.3;
  for (let i = 0; i < n; i++) {
    const v = state.smooth[i];
    const bh = Math.max(2, v * maxH * ((S.size || 100) / 100));
    ctx.fillStyle = styleColor(i, n, L, 0.92);
    ctx.fillRect(-total / 2 + i * (bw + 2), 0, bw, bh);
  }
}

function drawGrid(ctx, w, h, L, S) {
  const cols = 24, rows = 12;
  const cw = (w * 0.9) / cols, ch = (h * 0.6) / rows;
  const x0 = -(w * 0.9) / 2, y0 = -(h * 0.6) / 2;
  ctx.globalCompositeOperation = 'lighter';
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const bin = Math.min(BARS - 1, Math.floor((c / cols) * BARS));
      const v = state.smooth[bin];
      const size = Math.max(1, Math.min(cw, ch) * (0.18 + v * 1.3));
      const px = x0 + c * cw + cw / 2;
      const py = y0 + r * ch + ch / 2;
      ctx.fillStyle = styleColor(c + r, cols, L, 0.25 + v * 0.75);
      ctx.fillRect(px - size / 2, py - size / 2, size, size);
    }
  }
  ctx.globalCompositeOperation = 'source-over';
}

function drawSpectrumCircle(ctx, w, h, L, S) {
  const n = BARS;
  const R = Math.min(w, h) * 0.16;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2 + state.phase * 0.15;
    const v = state.smooth[i];
    const len = R * 0.15 + v * R * 1.15;
    const x1 = Math.cos(a) * R, y1 = Math.sin(a) * R;
    const x2 = Math.cos(a) * (R + len), y2 = Math.sin(a) * (R + len);
    ctx.strokeStyle = styleColor(i, n, L, 0.9);
    ctx.lineWidth = Math.max(1.2, (S.thickness || 6) * 0.6);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  // внутреннее кольцо пульсирует от баса
  ctx.strokeStyle = styleColor(0, 1, L, 0.5);
  ctx.lineWidth = Math.max(1, (S.thickness || 6) * 0.4);
  ctx.beginPath();
  ctx.arc(0, 0, R * (0.86 + L.bass * 0.12), 0, Math.PI * 2);
  ctx.stroke();
}

const STYLES = [
  ['bars', 'Audio Bars', drawBars],
  ['lateral', 'Lateral Stereo', drawLateral],
  ['splash', 'Splash', drawSplash],
  ['waves', 'Waves', drawWaves],
  ['particles', 'Particles', drawParticles],
  ['radial', 'Radial', drawRadial],
  ['rings', 'Rings', drawRings],
  ['barsBottom', 'Bars Bottom', drawBarsBottom],
  ['grid', 'Grid', drawGrid],
  ['spectrumCircle', 'Spectrum Circle', drawSpectrumCircle]
];
const STYLE_KEYS = STYLES.map((s) => s[0]);

function styleEnabled(key) {
  const S = state.settings || {};
  const v = S['vis_' + key];
  return v === undefined ? (key === 'bars') : !!v;
}

// ------------------------------------------------------ кадр ------------

function frame(ts) {
  if (!state.canvas) return;
  state.raf = requestAnimationFrame(frame);
  const now = ts || performance.now();
  let dt = (now - (state.last || now)) / 1000;
  state.last = now;
  if (!Number.isFinite(dt) || dt < 0) dt = 0;
  dt = Math.min(dt, 0.05);
  state.phase += dt * (state.settings.speed || 1);

  const S = state.settings;
  const levels = readLevels();
  if (!levels) {
    // нет звука — гасим содержимое
    const c = state.ctx, cv = state.canvas;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, cv.width, cv.height);
    return;
  }

  // авто-цвет медленно плывёт от баланса частот
  if (S.colorMode === 'auto') {
    state.hue += ((levels.bass * 220 + levels.mid * 90 + levels.high * 20) - state.hue) * 0.02;
  }

  const cv = state.canvas;
  const w = cv.width, h = cv.height;
  const ctx = state.ctx;
  const buf = state.buf, bctx = state.bctx;
  if (buf.width !== w || buf.height !== h) { buf.width = w; buf.height = h; }

  bctx.setTransform(1, 0, 0, 1, 0, 0);
  bctx.clearRect(0, 0, w, h);
  bctx.save();
  baseTransform(bctx, w, h);
  for (const [key, , fn] of STYLES) {
    if (!styleEnabled(key)) continue;
    bctx.save();
    try { fn(bctx, w, h, levels, S); } catch (e) { log('visualizer: стиль ' + key + ' упал: ' + e.message); }
    bctx.restore();
  }
  bctx.restore();

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.globalAlpha = Math.max(0, Math.min(1, (S.opacity === undefined ? 100 : S.opacity) / 100));
  if (S.reflection) {
    // зеркальное отражение относительно «якоря» (там, где стоят бары)
    const a = anchorOf(w, h, S);
    ctx.save();
    ctx.globalAlpha *= 0.32;
    ctx.translate(0, 2 * a.ay);
    ctx.scale(1, -1);
    ctx.drawImage(buf, 0, 0);
    ctx.restore();
  }
  ctx.drawImage(buf, 0, 0);
  ctx.globalAlpha = 1;
}

// ------------------------------------------------------ API -------------

function ensureCanvas() {
  if (state.canvas && state.canvas.parentElement) return state.canvas;
  const canvas = document.createElement('canvas');
  canvas.id = CANVAS_ID;
  canvas.style.cssText = 'position:fixed!important;inset:0!important;width:100vw!important;' +
    'height:100vh!important;pointer-events:none!important;display:block!important;' +
    'transform:translateZ(0);';
  // z-index 0 — над обоями, под интерфейсом
  canvas.style.setProperty('z-index', '0', 'important');
  const video = document.getElementById('ym-live-wallpaper');
  const scene = document.getElementById('ymwp-scene-canvas');
  const anchor = scene || video;
  if (anchor && anchor.parentElement) anchor.parentElement.insertBefore(canvas, anchor.nextSibling);
  else document.body.prepend(canvas);

  const buf = document.createElement('canvas');
  state.canvas = canvas;
  state.ctx = canvas.getContext('2d', { alpha: true });
  state.buf = buf;
  state.bctx = buf.getContext('2d', { alpha: true });
  resize();
  window.addEventListener('resize', resize);
  return canvas;
}

function resize() {
  if (!state.canvas) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round((window.innerWidth || 1) * dpr));
  const h = Math.max(1, Math.round((window.innerHeight || 1) * dpr));
  if (state.canvas.width !== w || state.canvas.height !== h) {
    state.canvas.width = w; state.canvas.height = h;
    state.buf.width = w; state.buf.height = h;
  }
}

function applySettings(s) {
  if (!state.settings) state.settings = {};
  const prevMode = state.settings.captureMode;
  state.settings = Object.assign({}, s);
  if (state.settings.smoothing !== undefined && state.analyser) {
    state.analyser.smoothingTimeConstant = Math.max(0, Math.min(0.95, (state.settings.smoothing || 50) / 100));
  }
  const on = (state.settings.enabled !== false) &&
    (state.settings.captureMode && state.settings.captureMode !== 'off');
  if (on) {
    if (state.settings.captureMode !== 'app') { state.pageTap = false; setTapEnabled(false); }
    ensureCanvas();
    canvasLook();
    if (state.canvas) state.canvas.style.display = 'block';
    if (!state.raf) { state.last = performance.now(); state.raf = requestAnimationFrame(frame); }
    // смена режима захвата
    if (prevMode !== state.settings.captureMode) {
      stopStream();
      attemptCapture(true);
    } else if (!state.analyser) {
      // первая попытка могла не сработать (нужен жест пользователя) —
      // пробуем ещё раз, но не чаще раза в 4 секунды
      attemptCapture(false);
    }
    if (state.settings.captureMode === 'app' && !state.analyser) attemptCapture(false);
    resumeAudio();
  } else {
    if (state.canvas) state.canvas.style.display = 'none';
    stopStream();
    state.pageTap = false;
    setTapEnabled(false);
    try { document.documentElement.removeAttribute('data-ymwp-levels'); } catch (e) {}
    if (state.raf) { cancelAnimationFrame(state.raf); state.raf = 0; }
  }
}

function attemptCapture(fresh) {
  const now = Date.now();
  if (!fresh && now - (state.lastAttempt || 0) < 4000) return;
  state.lastAttempt = now;
  const mode = state.settings.captureMode;
  if (mode === 'system') {
    startSystemCapture().then((ok) => {
      if (ok) return;
      log('visualizer: системный звук не запустился: ' + state.err);
      // резервный старый путь loopback через getUserMedia
      startLegacyLoopback();
    });
  } else if (mode === 'app') {
    if (!startAppCapture()) log('visualizer: захват из плеера не удался: ' + state.err);
  }
}

// Резервный путь для системного звука: старые chromeMediaSource-констрейнты
// (работают без диалога выбора экрана; в новых Chromium может быть отключено).
async function startLegacyLoopback() {
  try {
    const sources = await ipcRenderer.invoke('ymwp:capture-sources').catch(() => null);
    if (!sources || !sources.ok || !sources.sources || !sources.sources.length) {
      log('visualizer: нет источников для loopback');
      return false;
    }
    const id = sources.sources[0].id;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'desktop' } },
      video: {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: id,
          maxWidth: 320, maxHeight: 180, maxFrameRate: 1
        }
      }
    });
    for (const t of stream.getVideoTracks()) { try { t.stop(); } catch (e) {} }
    if (!stream.getAudioTracks().length) return false;
    state.stream = stream;
    const ok = hookStream(stream);
    if (ok) log('visualizer: loopback через getUserMedia (legacy)');
    return ok;
  } catch (e) {
    log('visualizer: legacy loopback не сработал: ' + e.message);
    return false;
  }
}

function canvasLook() {
  if (!state.canvas) return;
  const S = state.settings;
  const blur = Math.max(0, Math.min(40, S.visualBlur || 0));
  state.canvas.style.filter = blur > 0 ? 'blur(' + blur + 'px)' : '';
  // слой: «вместо видео» — гасим обои
  const video = document.getElementById('ym-live-wallpaper');
  const scene = document.getElementById('ymwp-scene-canvas');
  const instead = S.layerMode === 'instead';
  for (const el of [video, scene]) {
    if (!el) continue;
    el.style.opacity = instead ? '0' : '';
  }
  const z = instead ? '0' : '0';
  state.canvas.style.setProperty('z-index', z, 'important');
}

function start(s) {
  applySettings(s || {});
}

function stop() {
  if (state.raf) { cancelAnimationFrame(state.raf); state.raf = 0; }
  stopStream();
}

function destroy() {
  stop();
  if (state.canvas && state.canvas.parentElement) state.canvas.parentElement.removeChild(state.canvas);
  state.canvas = null;
}

function status() {
  return {
    mode: (state.settings && state.settings.captureMode) || 'off',
    running: !!(state.analyser || (state.pageTap && tapReady())),
    error: state.err,
    hasStereo: !!state.stereoL
  };
}

// Периодическая попытка поднять захват: плеер Яндекса создаёт <audio>
// не сразу, а системному звуку нужен жест пользователя.
setInterval(() => {
  try {
    const S = state.settings;
    if (!S || S.enabled === false) return;
    if (!S.captureMode || S.captureMode === 'off') return;
    if (state.analyser || (state.pageTap && (tapReady() || readPageTapLevels()))) {
      // элемент плеера могли пересоздать (SPA) — переподцепляемся
      if (S.captureMode === 'app' && state.stream) {
        const tracks = state.stream.getAudioTracks();
        if (!tracks.length || tracks.some((t) => t.readyState === 'ended')) {
          stopStream();
          attemptCapture(true);
        }
      }
      return;
    }
    attemptCapture(false);
  } catch (e) {}
}, 5000);

module.exports = {
  initAudioTap,
  start,
  stop,
  applySettings,
  destroy,
  status,
  STYLES: STYLES.map(([k, label]) => ({ key: k, label })),
  STYLE_KEYS,
  PALETTES: PALETTES.map((p) => p.name)
};
