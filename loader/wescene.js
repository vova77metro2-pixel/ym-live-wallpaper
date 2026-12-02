// YM Live Wallpaper — рендер сцены Wallpaper Engine на canvas.
//
// Что поддерживается (это честный, но упрощённый рендер, а не движок WE):
//   • слои-картинки (шейдеры genericimage2/3/4) с позицией, размером, поворотом,
//     прозрачностью, цветом-множителем и параллаксом от мыши;
//   • частицы (genericparticle) — спрайты с жизнью/размером/цветом/скоростью/
//     гравитацией/затуханием; встроенные текстуры WE рисуются процедурно;
//   • звук сцены;
//   • статический текст (без скриптов WE);
//   • фон сцены (clearcolor).
// Не поддерживается: шейдерные эффекты WE (blur/waterwaves/shake/tint),
// 3D-модели .mdl, скрипты scene.json, Web-обои. Об этом пишется в лог.
'use strict';

const log = (typeof window !== 'undefined' && window.__ymwpLog) || function () {};
const { ipcRenderer } = require('electron');

const SCENE_ORIGIN = 'ymwp://scene/';
const SCENE_ID = 'ymwp-scene-canvas';

let st = null; // состояние рендера

// ------------------------------------------------------ утилиты ---------

function parseNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

function hexToRgb(c) {
  const r = Math.round(255 * (c[0] || 0));
  const g = Math.round(255 * (c[1] || 0));
  const b = Math.round(255 * (c[2] || 0));
  return [r, g, b];
}
function rgbCss(c, a) {
  const [r, g, b] = hexToRgb(c);
  return 'rgba(' + r + ',' + g + ',' + b + ',' + (a === undefined ? 1 : a) + ')';
}
function isWhite(c) {
  return Math.abs((c[0] || 0) - 1) < 0.01 && Math.abs((c[1] || 0) - 1) < 0.01 && Math.abs((c[2] || 0) - 1) < 0.01;
}

// Файлы сцены берём через IPC (байты), а НЕ fetch по ympw://:
// у страницы Яндекса строгий CSP, и fetch/img с кастомной схемы блокируются.
// Blob + createImageBitmap декодируются без сетевого запроса, CSP не мешает.
async function loadBytes(id, rel) {
  try {
    const res = await ipcRenderer.invoke('ymwp:scene-file', id, rel);
    if (!res || !res.ok) { log('scene: нет файла ' + rel + ' (' + (res && res.error) + ')'); return null; }
    return res.data;
  } catch (e) {
    log('scene: ipc файл ' + rel + ': ' + e.message);
    return null;
  }
}

async function loadBitmap(id, rel) {
  const bytes = await loadBytes(id, rel);
  if (!bytes) return null;
  try {
    const blob = new Blob([bytes]);
    return await createImageBitmap(blob);
  } catch (e) {
    log('scene: не декодировалась картинка ' + rel + ': ' + e.message);
    return null;
  }
}

// -------------------------------------------------- процедурные текстуры -
// Встроенные текстуры движка WE (particle/halo_2, particle/fog/fog1, ...)
// лежат внутри самого Wallpaper Engine, а не в pkg. Рисуем похожие сами.
const builtinCache = new Map();

function builtinTexture(name) {
  const kind = String(name || '').toLowerCase();
  const key = kind;
  if (builtinCache.has(key)) return builtinCache.get(key);

  const size = 192;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  g.clearRect(0, 0, size, size);
  const cx = size / 2, cy = size / 2;

  const radial = (stops, r) => {
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r || size / 2);
    for (const [p, a] of stops) gr.addColorStop(p, 'rgba(255,255,255,' + a + ')');
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);
  };

  if (/white|flat/.test(kind)) {
    g.fillStyle = '#fff'; g.fillRect(0, 0, size, size);
  } else if (/black/.test(kind)) {
    g.fillStyle = '#000'; g.fillRect(0, 0, size, size);
  } else if (/shaft|beam|ray/.test(kind)) {
    // световой столб: мягкий градиент, низкая пиковая непрозрачность
    const gr = g.createLinearGradient(0, 0, size, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.5, 'rgba(255,255,255,0.30)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, size, size);
    g.globalCompositeOperation = 'destination-in';
    const vg = g.createLinearGradient(0, 0, 0, size);
    vg.addColorStop(0, 'rgba(0,0,0,0.9)');
    vg.addColorStop(0.55, 'rgba(0,0,0,0.45)');
    vg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = vg; g.fillRect(0, 0, size, size);
    g.globalCompositeOperation = 'source-over';
  } else if (/halo|glow|light|flare|star|chromatic|dot|spark|bullet/.test(kind)) {
    radial([[0, 0.5], [0.1, 0.42], [0.35, 0.15], [0.7, 0.03], [1, 0]]);
  } else if (/fog|smoke|vapor|cloud|mist|dust|ash|snow|spray|steam/.test(kind)) {
    // одно цельное мягкое облако (раньше рисовали 9 пятен — на крупных
    // спрайтах это выглядело как куча мыльных пузырей)
    radial([[0, 0.5], [0.35, 0.3], [0.7, 0.09], [1, 0]]);
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2;
      const px = cx + Math.cos(a) * size * 0.1;
      const py = cy + Math.sin(a) * size * 0.1;
      const gr = g.createRadialGradient(px, py, 0, px, py, size * 0.4);
      gr.addColorStop(0, 'rgba(255,255,255,0.05)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, size, size);
    }
    g.globalCompositeOperation = 'destination-in';
    radial([[0, 0.85], [0.6, 0.5], [1, 0]]);
    g.globalCompositeOperation = 'source-over';
  } else if (/ring|circle|splash/.test(kind)) {
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = size * 0.06;
    g.beginPath(); g.arc(cx, cy, size * 0.34, 0, Math.PI * 2); g.stroke();
    const blur = g.createRadialGradient(cx, cy, size * 0.24, cx, cy, size * 0.46);
    blur.addColorStop(0, 'rgba(255,255,255,0)');
    blur.addColorStop(0.5, 'rgba(255,255,255,0.35)');
    blur.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = blur; g.fillRect(0, 0, size, size);
  } else if (/rain|drop/.test(kind)) {
    const gr = g.createLinearGradient(0, 0, 0, size);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.35, 'rgba(255,255,255,0.75)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(size * 0.44, 0, size * 0.12, size);
  } else if (/debris|fire|ember/.test(kind)) {
    radial([[0, 1], [0.4, 0.7], [1, 0]], size * 0.34);
  } else {
    radial([[0, 1], [0.5, 0.4], [1, 0]]);
  }
  builtinCache.set(key, cv);
  return cv;
}

// Тонированная копия текстуры (умножение на цвет слоя) с сохранением альфы.
const tintCache = new WeakMap();
function tinted(source, color) {
  if (!source || isWhite(color)) return source;
  let byColor = tintCache.get(source);
  if (!byColor) { byColor = new Map(); tintCache.set(source, byColor); }
  const key = color.slice(0, 3).map((v) => Math.round(v * 100)).join('_');
  if (byColor.has(key)) return byColor.get(key);
  const w = source.width || source.videoWidth || 192;
  const h = source.height || source.videoHeight || 192;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  g.drawImage(source, 0, 0, w, h);
  g.globalCompositeOperation = 'multiply';
  g.fillStyle = rgbCss(color, 1);
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(source, 0, 0, w, h);
  g.globalCompositeOperation = 'source-over';
  byColor.set(key, cv);
  return cv;
}

// ------------------------------------------------------ частицы ---------

function rnd(min, max) { return min + Math.random() * (max - min); }
function rndVec(min, max) {
  return [
    rnd(parseNum(min[0]), parseNum(max[0])),
    rnd(parseNum(min[1]), parseNum(max[1])),
    rnd(parseNum(min[2]), parseNum(max[2]))
  ];
}

class ParticleLayer {
  constructor(layer, image) {
    this.layer = layer;
    this.image = image;
    this.particles = [];
    this.time = 0;
    this.spawnAcc = 0;
    this.cfg = {
      life: [3, 6],
      size: [100, 200],
      alpha: [1, 1],
      color: [[1, 1, 1], [1, 1, 1]],
      rot: [0, 0],
      vel: [[0, 0, 0], [0, 0, 0]],
      angvel: [0, 0]
    };
    for (const p of layer.parts || []) {
      if (this.cfg[p.k] !== undefined) {
        if (p.k === 'color') this.cfg.color = [p.min, p.max];
        else if (p.k === 'vel') this.cfg.vel = [p.min, p.max];
        else this.cfg[p.k] = [p.min, p.max];
      }
    }
    this.ops = layer.ops || [];
    this.em = layer.emitter || { kind: 'sphere', distanceMin: 0, distanceMax: 100, directions: [0, 1, 0] };
    this.scale = layer.scale || [1, 1, 1];
    this.origin = layer.origin || [0, 0];
    this.angles = layer.angles || [0, 0, 0];
    this.blend = layer.blend === 'additive' ? 'lighter' : 'source-over';
    this.maxcount = Math.max(1, Math.min(800, layer.maxcount || 50));
    this.rate = Math.max(0.02, layer.rate || 1);
    this.speedScale = layer.speedScale || 1;
    this.sizeScale = layer.sizeScale || 1;
    this.lifetimeScale = layer.lifetimeScale || 1;
    this.starttime = layer.starttime || 0;
    this.alphaMul = layer.alphaMul === undefined ? 1 : layer.alphaMul;
    this.colorMul = layer.colorMul || [1, 1, 1];
    this.warmed = false;
  }

  spawn() {
    const c = this.cfg;
    const em = this.em;
    const life = rnd(c.life[0], c.life[1]) * this.lifetimeScale;
    // позиция эмиттера
    let ox = 0, oy = 0;
    const dist = rnd(em.distanceMin || 0, em.distanceMax || 0) * 0.5;
    if (em.kind === 'box') {
      ox = rnd(-dist, dist); oy = rnd(-dist, dist);
    } else {
      const a = Math.random() * Math.PI * 2;
      const r = dist * Math.sqrt(Math.random());
      ox = Math.cos(a) * r; oy = Math.sin(a) * r;
    }
    const vel = rndVec(c.vel[0], c.vel[1]);
    const size = rnd(c.size[0], c.size[1]) * this.sizeScale;
    const p = {
      x: ox, y: oy, vx: vel[0] * this.speedScale, vy: vel[1] * this.speedScale,
      life, age: 0,
      size: Math.max(0.5, size),
      size0: Math.max(0.5, size),
      alpha: Math.min(1, rnd(c.alpha[0], c.alpha[1]) * this.alphaMul),
      alpha0: Math.min(1, rnd(c.alpha[0], c.alpha[1]) * this.alphaMul),
      color: [
        Math.min(1, rnd(c.color[0][0], c.color[1][0]) * (this.colorMul[0] || 1)),
        Math.min(1, rnd(c.color[0][1], c.color[1][1]) * (this.colorMul[1] || 1)),
        Math.min(1, rnd(c.color[0][2], c.color[1][2]) * (this.colorMul[2] || 1))
      ],
      rot: rnd(c.rot[0], c.rot[1]),
      angvel: rnd(c.angvel[0], c.angvel[1])
    };
    this.particles.push(p);
  }

  update(dt) {
    this.time += dt;
    if (this.time < this.starttime) return;
    // rate — частиц в секунду (как в WE); множитель подобран визуально,
    // чтобы плотность совпадала с WE (WE считает rate иначе).
    if (!this.warmed) {
      this.warmed = true;
      const avgLife = (this.cfg.life[0] + this.cfg.life[1]) / 2;
      const pre = Math.min(this.maxcount, Math.max(1, Math.round(this.rate * 3 * avgLife)));
      for (let i = 0; i < pre; i++) {
        this.spawn();
        const p = this.particles[this.particles.length - 1];
        p.age = Math.random() * p.life; // «прогрев»: частицы в разных фазах
      }
    }
    this.spawnAcc += this.rate * dt * 3;
    while (this.spawnAcc >= 1 && this.particles.length < this.maxcount) {
      this.spawnAcc -= 1;
      this.spawn();
    }
    if (this.spawnAcc > 4) this.spawnAcc = 4;

    let gravity = [0, 0, 0];
    let fade = null, sizeChange = null, colorChange = null, angMove = null, oscpos = null;
    for (const op of this.ops) {
      if (op.k === 'move') gravity = op.gravity;
      else if (op.k === 'fade') fade = op;
      else if (op.k === 'sizechange') sizeChange = op;
      else if (op.k === 'colorchange') colorChange = op;
      else if (op.k === 'angmove') angMove = op;
      else if (op.k === 'oscpos') oscpos = op;
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.life) { this.particles.splice(i, 1); continue; }
      const t = p.age / p.life;

      // движение
      p.vx += gravity[0] * dt * this.speedScale;
      p.vy += gravity[1] * dt * this.speedScale;
      if (oscpos) {
        const w = oscpos.freq * Math.PI * 2;
        p.vx += Math.cos(p.age * w) * (oscpos.scale[0] || 0) * dt;
        p.vy += Math.sin(p.age * w) * (oscpos.scale[1] || 0) * dt;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (angMove) p.rot += angMove.speed * dt;
      p.rot += p.angvel * dt;

      // размер
      if (sizeChange) {
        const k = Math.min(1, sizeChange.time > 0 ? p.age / sizeChange.time : 1);
        p.size = p.size0 * (sizeChange.start + (sizeChange.end - sizeChange.start) * t);
      }
      // цвет
      if (colorChange) {
        const k = Math.min(1, colorChange.time > 0 ? p.age / colorChange.time : 1);
        p.color = [
          colorChange.start[0] + (colorChange.end[0] - colorChange.start[0]) * t,
          colorChange.start[1] + (colorChange.end[1] - colorChange.start[1]) * t,
          colorChange.start[2] + (colorChange.end[2] - colorChange.start[2]) * t
        ];
      }
      // прозрачность
      let a = p.alpha;
      if (fade) {
        const fin = Math.max(0.0001, fade.fadein || 0.001);
        const foutStart = fade.fadeout > 0 ? 1 - fade.fadeout : 0.65;
        if (p.age < fin * p.life) a *= p.age / (fin * p.life);
        else if (t > foutStart) a *= Math.max(0, 1 - (t - foutStart) / Math.max(0.0001, 1 - foutStart));
      } else {
        // без оператора — плавное появление/угасание
        a *= Math.min(1, t * 6) * Math.min(1, (1 - t) * 4);
      }
      p.drawAlpha = Math.max(0, Math.min(1, a));
    }
  }

  draw(ctx, view) {
    const img = this.image;
    if (!img) return;
    // Очень крупные спрайты (туман, световые столбы) приглушаем: у WE их
    // текстуры заметно прозрачнее, иначе сцена выбеливается.
    const vw = (view && view.w) || 3840;
    ctx.save();
    ctx.translate(this.origin[0], this.origin[1]);
    ctx.rotate(this.angles[2] || 0);
    ctx.scale(this.scale[0] || 1, this.scale[1] || 1);
    ctx.globalCompositeOperation = this.blend;
    for (const p of this.particles) {
      const s = p.size;
      ctx.save();
      ctx.translate(p.x, p.y);
      if (p.rot) ctx.rotate(p.rot);
      const bigCut = p.size > vw * 0.2 ? Math.max(0.22, (vw * 0.2) / p.size) : 1;
      ctx.globalAlpha = (isNaN(p.drawAlpha) ? p.alpha : p.drawAlpha) * 0.6 * bigCut;
      if (!isWhite(p.color)) {
        ctx.drawImage(tinted(img, p.color), -s / 2, -s / 2, s, s);
      } else {
        ctx.drawImage(img, -s / 2, -s / 2, s, s);
      }
      ctx.restore();
    }
    ctx.restore();
  }
}

// ------------------------------------------------------ рендер ----------

function contentBBox(bundle) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const l of bundle.layers) {
    if (l.kind !== 'image' && l.kind !== 'solid') continue;
    if (!l.size || !l.size[0]) continue;
    const sx = (l.scale && l.scale[0]) || 1;
    const sy = (l.scale && l.scale[1]) || 1;
    const w = Math.abs(l.size[0] * sx), h = Math.abs(l.size[1] * sy);
    minX = Math.min(minX, l.origin[0] - w / 2);
    minY = Math.min(minY, l.origin[1] - h / 2);
    maxX = Math.max(maxX, l.origin[0] + w / 2);
    maxY = Math.max(maxY, l.origin[1] + h / 2);
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

function applyLayout() {
  if (!st) return;
  const { canvas } = st;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  st.pxW = w; st.pxH = h; st.dpr = dpr;
}

// Видимость слоя: либо статическая, либо привязана к настройке сцены
// (user property из project.json). Так в сценах WE включаются/выключаются
// костюмы, линзы, часы и т.п.
function layerVisible(l) {
  if (!l) return false;
  if (!l.visibleUser) return !!l.visible;
  const raw = st && st.userProps ? st.userProps[l.visibleUser] : undefined;
  if (raw === undefined) return false;
  if (l.visibleMode === 'eq' && l.visibleCond !== null && l.visibleCond !== undefined && l.visibleCond !== '') {
    return String(raw) === String(l.visibleCond);
  }
  return !!raw;
}

function frame(ts) {
  if (!st) return;
  st.raf = requestAnimationFrame(frame);
  const now = ts || performance.now();
  let dt = (now - (st.last || now)) / 1000;
  st.last = now;
  if (!Number.isFinite(dt) || dt < 0) dt = 0;
  dt = Math.min(dt, 0.05);
  if (st.paused) return;
  if (!st.bundle) return;

  applyLayout();
  const ctx = st.ctx;
  const b = st.bundle;
  const cam = b.camera || {};
  const cw = st.pxW, ch = st.pxH;

  // «Мир»: прямоугольник ортопроекции сцены. Центр — центр этого прямоугольника.
  const viewW = cam.orthoW || 1920;
  const viewH = cam.orthoH || 1080;
  const viewCx = viewW / 2;
  const viewCy = viewH / 2;
  const zoom = (cam.zoom || 1) * (st.settings.zoom || 1);
  const scale = Math.max(cw / viewW, ch / viewH) * zoom;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (cam.clearEnabled !== false) {
    ctx.fillStyle = rgbCss(cam.clearColor || [0, 0, 0], 1);
    ctx.fillRect(0, 0, cw, ch);
  } else {
    ctx.clearRect(0, 0, cw, ch);
  }

  const mx = st.mouse.x - 0.5;
  const my = st.mouse.y - 0.5;
  const parallaxStrength = (cam.parallaxEnabled === false ? 0 : 1) *
    (cam.parallaxAmount || 0.22) * (st.settings.parallax / 100);

  const layerSet = [];
  for (const l of b.layers) {
    if (!layerVisible(l)) continue;
    if (l.kind === 'image' && !l.image && !l.builtin) continue;
    if (l.kind === 'solid') continue;
    layerSet.push(l);
  }
  const solids = b.layers.filter((l) => l.kind === 'solid' && l.visible);

  for (const l of b.layers) {
    if (!layerVisible(l)) continue;
    const p = l.parallax || [1, 1];
    const offX = -mx * p[0] * parallaxStrength * viewW * 0.16;
    const offY = -my * p[1] * parallaxStrength * viewH * 0.16;
    const tx = cw / 2 - (viewCx - offX) * scale;
    const ty = ch / 2 - (viewCy - offY) * scale;
    ctx.setTransform(scale, 0, 0, scale, tx, ty);

    if (l.kind === 'image') {
      const img = l.image ? st.images.get(l.image) : builtinTexture(l.builtin || 'util/white');
      if (!img) continue;
      const size = l.size || [0, 0];
      const sx = (l.scale && l.scale[0]) || 1;
      const sy = (l.scale && l.scale[1]) || 1;
      const dw = (size[0] || l.imgW || l.texW || 100) * sx;
      const dh = (size[1] || l.imgH || l.texH || 100) * sy;
      ctx.globalAlpha = Math.max(0, Math.min(1, (l.alpha == null ? 1 : l.alpha) * st.settings.opacity / 100));
      ctx.globalCompositeOperation = l.blend === 'additive' ? 'lighter' : 'source-over';
      ctx.save();
      ctx.translate(l.origin[0], l.origin[1]);
      if (l.angles && l.angles[2]) ctx.rotate(l.angles[2]);
      const src = (l.color && !isWhite(l.color)) ? tinted(img, l.color) : img;
      // Атлас текстуры всегда POT, картинка занимает его часть: режем по
      // логическому размеру imageWidth/imageHeight (иначе 16:9 растянется).
      const nw = img.naturalWidth || img.videoWidth || img.width || dw;
      const nh = img.naturalHeight || img.videoHeight || img.height || dh;
      let sw = nw, sh = nh;
      if (l.imgW > 0 && l.imgH > 0 && nh > 0) {
        const targetAspect = l.imgW / l.imgH;
        const texAspect = nw / nh;
        if (Math.abs(targetAspect - texAspect) > 0.02) {
          if (targetAspect > texAspect) { sw = nw; sh = Math.min(nh, nw / targetAspect); }
          else { sh = nh; sw = Math.min(nw, nh * targetAspect); }
        }
      }
      ctx.drawImage(src, 0, 0, sw, sh, -dw / 2, -dh / 2, dw, dh);
      ctx.restore();
    } else if (l.kind === 'solid') {
      const size = l.size || [0, 0];
      ctx.globalAlpha = Math.max(0, Math.min(1, (l.alpha == null ? 1 : l.alpha) * st.settings.opacity / 100));
      ctx.globalCompositeOperation = l.blend === 'additive' ? 'lighter' : 'source-over';
      ctx.fillStyle = rgbCss(l.color || [1, 1, 1], 1);
      ctx.fillRect(l.origin[0] - size[0] / 2, l.origin[1] - size[1] / 2, size[0], size[1]);
    } else if (l.kind === 'text') {
      const size = l.size || [0, 0];
      ctx.globalAlpha = Math.max(0, Math.min(1, (l.alpha == null ? 1 : l.alpha) * st.settings.opacity / 100));
      ctx.fillStyle = rgbCss(l.color || [1, 1, 1], 1);
      const fs = Math.max(4, l.pointsize || 32);
      const fam = l.font && st.fonts.get(l.font) ? st.fonts.get(l.font) : 'sans-serif';
      ctx.font = fs + 'px "' + fam + '", sans-serif';
      ctx.textAlign = l.halign === 'left' ? 'left' : l.halign === 'right' ? 'right' : 'center';
      ctx.textBaseline = l.valign === 'top' ? 'top' : l.valign === 'bottom' ? 'bottom' : 'middle';
      const lines = String(l.text).split('\n');
      const lh = fs * 1.15;
      const totalH = lh * lines.length;
      const x = l.halign === 'left' ? l.origin[0] - size[0] / 2
        : l.halign === 'right' ? l.origin[0] + size[0] / 2 : l.origin[0];
      let y = l.valign === 'top' ? l.origin[1] - size[1] / 2
        : l.valign === 'bottom' ? l.origin[1] + size[1] / 2 - totalH : l.origin[1] - totalH / 2;
      for (const line of lines) {
        const yy = l.valign === 'bottom' ? y + lh / 2 : y + lh / 2;
        ctx.fillText(line, x, yy);
        y += lh;
      }
      ctx.globalAlpha = 1;
    }
  }

  // частицы поверх своих слоёв (рисуем в порядке слоёв)
  for (const pl of st.particles) {
    const l = pl.layer;
    if (!layerVisible(l)) continue;
    if (!st.settings.particles) continue;
    const p = l.parallax || [1, 1];
    const offX = -mx * p[0] * parallaxStrength * viewW * 0.16;
    const offY = -my * p[1] * parallaxStrength * viewH * 0.16;
    const tx = cw / 2 - (viewCx - offX) * scale;
    const ty = ch / 2 - (viewCy - offY) * scale;
    ctx.setTransform(scale, 0, 0, scale, tx, ty);
    ctx.globalAlpha = st.settings.opacity / 100;
    ctx.globalCompositeOperation = 'source-over';
    pl.update(dt);
    pl.draw(ctx, { w: viewW });
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

// ------------------------------------------------------ API -------------

async function mount(id, opts) {
  unmount();
  const opts2 = opts || {};
  const base = SCENE_ORIGIN + encodeURIComponent(id) + '/';

  // Canvas вставляем СРАЗУ (даже если bundle не загрузится): иначе
  // MutationObserver в preload будет считать, что обоев нет, и запустит
  // бесконечный цикл повторной инъекции.
  const canvas = document.createElement('canvas');
  canvas.id = SCENE_ID;
  canvas.style.cssText = 'position:fixed!important;inset:0!important;width:100vw!important;' +
    'height:100vh!important;z-index:0!important;pointer-events:none!important;display:block!important;' +
    'transform:translateZ(0);';
  const video = document.getElementById('ym-live-wallpaper');
  if (video && video.parentElement) video.parentElement.insertBefore(canvas, video.nextSibling);
  else document.body.prepend(canvas);

  let bundle;
  try {
    const res = await ipcRenderer.invoke('ymwp:scene-bundle', id);
    if (!res || !res.ok) throw new Error(res && res.error || 'IPC error');
    bundle = res.bundle;
  } catch (e) {
    log('scene: не удалось получить bundle: ' + e.message);
    // фолбэк — превью сцены (preview.gif) как статичная картинка
    const prev = await loadBytes(id, 'preview.gif') || await loadBytes(id, 'preview.png');
    if (prev) {
      try {
        const bmp = await createImageBitmap(new Blob([prev]));
        const im = document.createElement('img');
        im.id = SCENE_ID;
        const blobUrl = URL.createObjectURL(new Blob([prev], { type: 'image/gif' }));
        im.src = blobUrl;                 // GIF останется анимированным
        im.style.cssText = 'position:fixed!important;inset:0!important;width:100vw!important;' +
          'height:100vh!important;object-fit:cover!important;z-index:0!important;' +
          'pointer-events:none!important;display:block!important;';
        if (canvas.parentElement) canvas.parentElement.replaceChild(im, canvas);
        log('scene: показываю превью вместо сцены');
        void bmp;
        return { ok: false, error: 'bundle: ' + e.message, fallback: 'preview' };
      } catch (e2) {
        log('scene: превью тоже не загрузилось: ' + e2.message);
      }
    }
    try { canvas.parentElement.removeChild(canvas); } catch (e3) {}
    return { ok: false, error: 'bundle: ' + e.message };
  }

  st = {
    id,
    canvas,
    ctx: canvas.getContext('2d', { alpha: true, desynchronized: true }),
    bundle,
    images: new Map(),
    fonts: new Map(),
    particles: [],
    mouse: { x: 0.5, y: 0.5 },
    settings: Object.assign({ parallax: 100, opacity: 100, zoom: 1, sound: 100, particles: true }, opts2.settings || {}),
    userProps: {},
    paused: false,
    sounds: [],
    raf: 0,
    last: 0
  };

  // настройки этой сцены: значения по умолчанию из project.json + то, что
  // пользователь менял в панели (scenes/<id>/user.json)
  try {
    const res = await ipcRenderer.invoke('ymwp:scene-user-get', id);
    if (res && res.ok && res.values) st.userProps = Object.assign({}, res.values);
  } catch (e) {}
  for (const p of bundle.properties || []) {
    if (p.type === 'group') continue;
    if (st.userProps[p.key] === undefined) st.userProps[p.key] = p.value;
  }

  // текстуры (через IPC -> Blob -> ImageBitmap, CSP страницы не мешает)
  const urls = new Set();
  for (const l of bundle.layers) if (l.image) urls.add(l.image);
  await Promise.all([...urls].map(async (u) => {
    const img = await loadBitmap(id, u);
    if (img) st.images.set(u, img);
  }));

  // шрифты
  if (bundle.fonts && bundle.fonts.length) {
    for (const f of bundle.fonts) {
      try {
        const bytes = await loadBytes(id, f.file);
        if (!bytes) continue;
        const name = 'ymwp-scene-' + String(f.file).replace(/[^\w]+/g, '_');
        const face = new FontFace(name, bytes);
        await face.load();
        document.fonts.add(face);
        st.fonts.set(f.file, name);
      } catch (e) { log('scene: шрифт не загрузился: ' + e.message); }
    }
  }

  // частицы
  for (const l of bundle.layers) {
    if (l.kind !== 'particle') continue;
    const img = l.image ? st.images.get(l.image) : builtinTexture(l.builtin || 'particle/halo');
    if (!img) continue;
    st.particles.push(new ParticleLayer(l, img));
  }

  // Звук сцены грузим лениво: ползунок «Звук сцены» может быть на нуле,
  // а включают его уже после монтирования — раньше дорожки грузились один раз
  // при старте, поэтому регулятор «не работал».
  st.soundLoaded = false;
  st.soundLoading = false;
  if (st.settings.sound > 0) await ensureSceneSounds();

  window.addEventListener('mousemove', onMouse, { passive: true });
  window.addEventListener('resize', applyLayout);
  applyLayout();
  st.last = performance.now();
  st.raf = requestAnimationFrame(frame);
  log('scene: смонтирована ' + id + ' (' + bundle.layers.length + ' слоёв, ' +
    st.particles.length + ' систем частиц, ' + st.images.size + ' текстур)');
  return { ok: true, stats: bundle.stats || {}, title: bundle.title || '' };
}

// Загрузка дорожек сцены (не больше 4: у некоторых сцен их полтора десятка,
// и все сразу звучат как каша). Вызывается и при монтировании, и когда
// пользователь впервые поднимает ползунок.
async function ensureSceneSounds() {
  if (!st || st.soundLoaded || st.soundLoading) return;
  st.soundLoading = true;
  try {
    const list = (st.bundle.sounds || []).filter((x) => x.visible && x.volume > 0.02).slice(0, 4);
    for (const s of list) {
      try {
        const bytes = await loadBytes(st.id, s.file);
        if (!bytes) continue;
        const mime = /\.wav$/i.test(s.file) ? 'audio/wav' : /\.ogg$/i.test(s.file) ? 'audio/ogg' : 'audio/mpeg';
        const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        const a = new Audio(url);
        a.loop = true;
        a.volume = 0;
        a.play().catch((e) => log('scene: звук не запустился: ' + e.message));
        st.sounds.push({ el: a, base: Math.max(0, Math.min(1, s.volume)), name: s.name || s.file });
      } catch (e) { log('scene: звук ' + s.file + ': ' + e.message); }
    }
    st.soundLoaded = true;
    log('scene: загружено звуков сцены: ' + st.sounds.length);
    applySceneSoundLevel();
    setTimeout(() => {
      if (!st) return;
      const info = st.sounds.map((s) => (s.name || 'sound') + ': paused=' + s.el.paused +
        ' t=' + (s.el.currentTime || 0).toFixed(1) + ' vol=' + s.el.volume.toFixed(2)).join(' | ');
      log('scene: состояние звука: ' + (info || '(нет дорожек)'));
    }, 2500);
  } finally {
    st.soundLoading = false;
  }
}

// Применение уровня громкости ко всем дорожкам на лету
function applySceneSoundLevel() {
  if (!st) return;
  const level = Math.max(0, Math.min(100, Number(st.settings.sound) || 0));
  for (const s of st.sounds) {
    try {
      const v = Math.max(0, Math.min(1, s.base * level / 100));
      s.el.volume = v;
      if (level > 0) { if (s.el.paused) s.el.play().catch(() => {}); }
      else if (!s.el.paused) s.el.pause();
    } catch (e) {}
  }
}

function onMouse(e) {
  if (!st) return;
  st.mouse.x = e.clientX / (window.innerWidth || 1);
  st.mouse.y = e.clientY / (window.innerHeight || 1);
}

function unmount() {
  if (!st) {
    // остатки (например, фолбэк-превью) тоже убираем
    for (const el of document.querySelectorAll('#' + SCENE_ID)) {
      if (el.parentElement) el.parentElement.removeChild(el);
    }
    return;
  }
  cancelAnimationFrame(st.raf);
  for (const s of st.sounds) {
    try { s.el.pause(); if (s.el.src) URL.revokeObjectURL(s.el.src); s.el.src = ''; } catch (e) {}
  }
  if (st.canvas && st.canvas.parentElement) st.canvas.parentElement.removeChild(st.canvas);
  window.removeEventListener('mousemove', onMouse);
  window.removeEventListener('resize', applyLayout);
  st = null;
  log('scene: размонтирована');
}

function applySettings(s) {
  if (!st || !s) return;
  if (s.sceneParallax !== undefined) st.settings.parallax = Number(s.sceneParallax);
  if (s.sceneOpacity !== undefined) st.settings.opacity = Number(s.sceneOpacity);
  if (s.sceneZoom !== undefined) st.settings.zoom = Number(s.sceneZoom) / 100;
  if (s.sceneSound !== undefined) {
    st.settings.sound = Number(s.sceneSound);
    if (st.settings.sound > 0) {
      ensureSceneSounds();          // первый раз — подгрузит дорожки
      applySceneSoundLevel();
    } else {
      applySceneSoundLevel();       // 0 — просто пауза
      log('scene: звук сцены выключен');
    }
  }
  if (s.sceneParticles !== undefined) st.settings.particles = !!s.sceneParticles;

  // Тот же набор фильтров, что применяется к видео-обоям, иначе сцена
  // выглядит ярче/контрастнее, чем ожидает пользователь.
  try {
    const dim = Number(s.dim === undefined ? 0.35 : s.dim);
    const parts = [
      'brightness(' + (1 - dim).toFixed(2) + ')',
      'saturate(' + Number(s.saturation === undefined ? 1 : s.saturation) + ')',
      'contrast(' + Number(s.contrast === undefined ? 1 : s.contrast) + ')',
      'brightness(' + Number(s.brightness === undefined ? 1 : s.brightness) + ')'
    ];
    if (Number(s.grayscale) > 0) parts.push('grayscale(' + Number(s.grayscale) + ')');
    if (Number(s.sepia) > 0) parts.push('sepia(' + Number(s.sepia) + ')');
    if (s.invert) parts.push('invert(1) hue-rotate(180deg)');
    if (st.canvas) st.canvas.style.filter = parts.join(' ');
  } catch (e) {}
}

// Применить настройки сцены, пришедшие из панели (без перезапуска)
function applyUserProps(values) {
  if (!st || !values) return;
  Object.assign(st.userProps, values);
  log('scene: настройки сцены обновлены (' + Object.keys(values).join(', ') + ')');
}

function getUserProps() {
  return st ? Object.assign({}, st.userProps) : {};
}

function isMounted() { return !!st; }
function currentId() { return st ? st.id : null; }

module.exports = { mount, unmount, applySettings, applyUserProps, getUserProps, isMounted, currentId };
