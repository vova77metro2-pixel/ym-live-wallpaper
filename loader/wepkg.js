// YM Live Wallpaper — разбор файлов Wallpaper Engine.
//
// 1) .pkg (PKGV0004..0009) — архив сцены:
//      [4] длина строки версии, [N] "PKGV0009",
//      [4] число файлов,
//      по файлу: [4] длина имени, [N] имя, [4] смещение, [4] размер,
//      блок данных — сразу после таблицы, смещения от его начала.
//    (Раньше здесь ошибочно читалась "длина записи" — из-за этого находился
//     ровно один файл. Поля recLen в формате нет: после версии сразу count.)
//
// 2) .tex (TEXV0005/TEXI0001/TEXB0003) — текстура:
//      [9] "TEXV0005\0", [9] "TEXI0001\0",
//      int format, int flags, int width, int height,
//      int imageWidth, int imageHeight, int unknown,
//      [9] "TEXB0003\0", int a, int b, int mipCount,
//      по мипу: int w, int h, int compressed, int rawSize, int size, data[size].
//    Данные мипа бывают JPEG (ff d8 ff), PNG (89 50 4e 47),
//    LZ4-блоком от RGBA (compressed=1) или сырым RGBA.
//
// 3) scene.json + materials/*.json + particles/*.json — из них собирается
//    плоский "bundle" для рендера в браузере (см. buildSceneBundle).
'use strict';

const zlib = require('zlib');

// ---------------------------------------------------------------- pkg ----

function parsePkg(buf) {
  let pos = 0;
  const verLen = buf.readUInt32LE(pos); pos += 4;
  const version = buf.toString('ascii', pos, pos + verLen); pos += verLen;
  if (!version.startsWith('PKGV')) throw new Error('Это не .pkg Wallpaper Engine: ' + version);
  // PKGV0004..0009 читаются одинаково: число файлов + таблица
  const count = buf.readUInt32LE(pos); pos += 4;
  const entries = [];
  for (let i = 0; i < count; i++) {
    const nameLen = buf.readUInt32LE(pos); pos += 4;
    if (nameLen <= 0 || nameLen > 4096 || pos + nameLen + 8 > buf.length) {
      throw new Error('Битая таблица файлов на записи ' + i);
    }
    const name = buf.toString('utf8', pos, pos + nameLen); pos += nameLen;
    const offset = buf.readUInt32LE(pos); pos += 4;
    const size = buf.readUInt32LE(pos); pos += 4;
    entries.push({ name, offset, size });
  }
  const dataStart = pos;
  const map = new Map();
  for (const e of entries) {
    const from = dataStart + e.offset;
    const to = from + e.size;
    map.set(e.name, buf.subarray(from, Math.min(to, buf.length)));
  }
  return {
    version,
    entries,
    dataStart,
    size: buf.length,
    names: () => [...map.keys()],
    has: (n) => map.has(n),
    read: (n) => map.get(n) || null,
    // Нормализация имени: в пакетах встречаются и "/" и "\"
    find(re) {
      for (const n of map.keys()) if (re.test(n)) return n;
      return null;
    }
  };
}

// ---------------------------------------------------------------- tex ----

function readCString(buf, pos) {
  // 8 значащих символов + нулевой байт
  const end = pos + 9;
  const s = buf.toString('ascii', pos, Math.min(end, buf.length)).replace(/\0+$/, '');
  return { value: s, next: pos + (s.length < 8 ? s.length + 1 : 9) };
}

// LZ4 block (не frame) — именно им WE пакует часть мипов в RGBA
function lz4Decode(src, expected) {
  const dst = Buffer.alloc(expected);
  let s = 0, d = 0;
  while (s < src.length && d < expected) {
    const token = src[s++];
    let lit = token >> 4;
    if (lit === 15) { let b; do { b = src[s++]; lit += b; } while (b === 255 && s < src.length); }
    if (d + lit > expected) lit = expected - d;
    for (let i = 0; i < lit; i++) dst[d++] = src[s++];
    if (s >= src.length || d >= expected) break;
    const off = src[s] | (src[s + 1] << 8); s += 2;
    if (!off || d - off < 0) return null;
    let ml = token & 15;
    if (ml === 15) { let b; do { b = src[s++]; ml += b; } while (b === 255 && s < src.length); }
    ml += 4;
    if (d + ml > expected) ml = expected - d;
    for (let i = 0; i < ml; i++) { dst[d] = dst[d - off]; d++; }
  }
  return d === expected ? dst : null;
}

function crcTable() {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
}
const CRC = crcTable();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

// RGBA (сверху вниз, без выравнивания) -> PNG
function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // color type RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function decodeTex(buf) {
  if (buf.length < 64 || buf.toString('ascii', 0, 4) !== 'TEXV') {
    throw new Error('Не .tex: ' + buf.toString('ascii', 0, 8));
  }
  let pos = 0;
  const v = readCString(buf, pos); pos = v.next;            // TEXV0005
  const i = readCString(buf, pos); pos = i.next;            // TEXI0001
  const format = buf.readInt32LE(pos); pos += 4;
  const flags = buf.readInt32LE(pos); pos += 4;
  const width = buf.readInt32LE(pos); pos += 4;
  const height = buf.readInt32LE(pos); pos += 4;
  const imageWidth = buf.readInt32LE(pos); pos += 4;
  const imageHeight = buf.readInt32LE(pos); pos += 4;
  pos += 4;                                                 // unknown / avg color
  const container = readCString(buf, pos); pos = container.next; // TEXB0001..0003

  // Заголовок контейнера мипов различается по версиям:
  //   TEXB0002: [int a=1][int count]
  //   TEXB0003: [int a=1][int сжатие][int count]
  //   TEXB0004: [int a=1][int сжатие][int 0][int count]
  // Запись мипа: w, h, compressed, rawSize, size, data (в старых — без
  // compressed/rawSize). Пробуем все варианты и берём тот, что ровно
  // закрывает файл.
  const candidates = [];
  if (pos + 12 <= buf.length) {
    const vals = [];
    for (let k = 0; k < 4 && pos + (k + 1) * 4 <= buf.length; k++) vals.push(buf.readInt32LE(pos + k * 4));
    if (vals[0] === 1) {
      for (let idx = 1; idx < vals.length; idx++) {
        const count = vals[idx];
        if (count > 0 && count <= 32) candidates.push({ at: pos + (idx + 1) * 4, count });
      }
    }
  }

  let best = null;
  for (const cand of candidates) {
    for (const layout of ['full', 'short']) {
      const parsed = tryReadMips(buf, cand.at, cand.count, layout);
      if (!parsed) continue;
      const score = (parsed.end === buf.length ? 1000 : 0) + parsed.mips.length;
      if (!best || score > best.score) best = Object.assign({ score, container: container.value }, parsed, { layout });
    }
  }
  if (!best) {
    throw new Error('не разобрал таблицу мипов (' + container.value + ')');
  }
  return {
    format, flags, width, height, imageWidth, imageHeight,
    container: container.value, a: 1, b: best.layout === 'full' ? 0 : -1,
    mips: best.mips
  };
}

function tryReadMips(buf, start, count, layout) {
  if (!(count > 0 && count <= 32) || start < 0 || start > buf.length) return null;
  let pos = start;
  const mips = [];
  for (let m = 0; m < count; m++) {
    const ints = layout === 'full' ? 5 : 3;
    if (pos + ints * 4 > buf.length) return null;
    const w = buf.readInt32LE(pos); pos += 4;
    const h = buf.readInt32LE(pos); pos += 4;
    if (!(w > 0 && w <= 16384 && h > 0 && h <= 16384)) return null;
    let compressed = 0, rawSize = 0, size;
    if (layout === 'full') {
      compressed = buf.readInt32LE(pos); pos += 4;
      rawSize = buf.readInt32LE(pos); pos += 4;
      size = buf.readInt32LE(pos); pos += 4;
    } else {
      size = buf.readInt32LE(pos); pos += 4;
    }
    if (!(size > 0) || pos + size > buf.length) return null;
    if (!(compressed === 0 || compressed === 1)) return null;
    mips.push({ w, h, compressed, rawSize: rawSize || 0, size, data: buf.subarray(pos, pos + size) });
    pos += size;
  }
  if (!mips.length) return null;
  return { mips, end: pos };
}

// ---- декодеры блочных форматов (WE хранит их в «сырых» мипах) ----
function rgb565(v) {
  const r = ((v >> 11) & 0x1f) * 255 / 31;
  const g = ((v >> 5) & 0x3f) * 255 / 63;
  const b = (v & 0x1f) * 255 / 31;
  return [Math.round(r), Math.round(g), Math.round(b)];
}

function bc1Decode(src, w, h) {
  const out = Buffer.alloc(w * h * 4);
  const bw = Math.ceil(w / 4), bh = Math.ceil(h / 4);
  let p = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      if (p + 8 > src.length) return null;
      const c0 = src[p] | (src[p + 1] << 8);
      const c1 = src[p + 2] | (src[p + 3] << 8);
      const bits = src[p + 4] | (src[p + 5] << 8) | (src[p + 6] << 16) | (src[p + 7] << 24);
      p += 8;
      const A = rgb565(c0), B = rgb565(c1);
      const pal = [A, B];
      let alpha4 = [255, 255, 255, 255];
      if (c0 > c1) {
        pal.push([(2 * A[0] + B[0]) / 3 | 0, (2 * A[1] + B[1]) / 3 | 0, (2 * A[2] + B[2]) / 3 | 0]);
        pal.push([(A[0] + 2 * B[0]) / 3 | 0, (A[1] + 2 * B[1]) / 3 | 0, (A[2] + 2 * B[2]) / 3 | 0]);
      } else {
        pal.push([(A[0] + B[0]) / 2 | 0, (A[1] + B[1]) / 2 | 0, (A[2] + B[2]) / 2 | 0]);
        pal.push([0, 0, 0]);
        alpha4 = [255, 255, 255, 0];
      }
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          const px = bx * 4 + x, py = by * 4 + y;
          if (px >= w || py >= h) continue;
          const idx = (bits >>> (2 * (y * 4 + x))) & 3;
          const col = pal[idx];
          const o = (py * w + px) * 4;
          out[o] = col[0]; out[o + 1] = col[1]; out[o + 2] = col[2]; out[o + 3] = alpha4[idx];
        }
      }
    }
  }
  return out;
}

function bc3Decode(src, w, h) {
  const out = Buffer.alloc(w * h * 4);
  const bw = Math.ceil(w / 4), bh = Math.ceil(h / 4);
  let p = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      if (p + 16 > src.length) return null;
      const a0 = src[p], a1 = src[p + 1];
      let ab = 0n;
      for (let k = 0; k < 6; k++) ab |= BigInt(src[p + 2 + k]) << BigInt(8 * k);
      const c0 = src[p + 8] | (src[p + 9] << 8);
      const c1 = src[p + 10] | (src[p + 11] << 8);
      const bits = src[p + 12] | (src[p + 13] << 8) | (src[p + 14] << 16) | (src[p + 15] << 24);
      p += 16;

      const alphas = [a0, a1];
      if (a0 > a1) {
        for (let i = 0; i < 6; i++) alphas.push(((6 - i) * a0 + (i + 1) * a1) / 7 | 0);
      } else {
        for (let i = 0; i < 4; i++) alphas.push(((4 - i) * a0 + (i + 1) * a1) / 5 | 0);
        alphas.push(0); alphas.push(255);
      }
      const A = rgb565(c0), B = rgb565(c1);
      const pal = [
        A, B,
        [(2 * A[0] + B[0]) / 3 | 0, (2 * A[1] + B[1]) / 3 | 0, (2 * A[2] + B[2]) / 3 | 0],
        [(A[0] + 2 * B[0]) / 3 | 0, (A[1] + 2 * B[1]) / 3 | 0, (A[2] + 2 * B[2]) / 3 | 0]
      ];
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          const px = bx * 4 + x, py = by * 4 + y;
          if (px >= w || py >= h) continue;
          const ai = Number((ab >> BigInt(3 * (y * 4 + x))) & 7n);
          const ci = (bits >>> (2 * (y * 4 + x))) & 3;
          const col = pal[ci];
          const o = (py * w + px) * 4;
          out[o] = col[0]; out[o + 1] = col[1]; out[o + 2] = col[2];
          out[o + 3] = alphas[Math.min(7, ai)];
        }
      }
    }
  }
  return out;
}

// Превращает данные мипа в готовый файл изображения (png/jpg).
function mipToImage(buf, mip) {
  const d = mip.data;
  if (d.length > 8 && d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4e && d[3] === 0x47) {
    return { kind: 'png', data: d };
  }
  if (d.length > 3 && d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff) {
    return { kind: 'jpg', data: d };
  }
  const expected = mip.rawSize || 0;
  let raw = null;
  if (mip.compressed === 1 && expected > 0) raw = lz4Decode(d, expected);
  if (!raw && expected > 0 && d.length === expected) raw = d;
  if (!raw && mip.compressed === 0 && !expected) raw = d;   // старый контейнер: размер не указан
  if (!raw) return null;

  const px = mip.w * mip.h;
  const bpp = (expected > 0 ? expected : d.length) / px;
  let rgba = null;
  if (Math.abs(bpp - 4) < 0.05) rgba = raw.length === px * 4 ? raw : null;
  else if (Math.abs(bpp - 1) < 0.05) rgba = bc3Decode(raw, mip.w, mip.h);
  else if (Math.abs(bpp - 0.5) < 0.05) rgba = bc1Decode(raw, mip.w, mip.h);
  if (!rgba) return null;
  return { kind: 'png', data: encodePng(mip.w, mip.h, rgba), width: mip.w, height: mip.h };
}

// Выбирает мип не шире maxWidth (чтобы не тащить 4K-PNG в память рендера).
// imageWidth/imageHeight — логический размер картинки в атласе текстуры
// (атлас всегда POT, картинка может занимать только часть).
function texToImage(buf, maxWidth = 2048) {
  const tex = decodeTex(buf);
  const mips = tex.mips;
  if (!mips.length) return null;
  let idx = -1;
  for (let i = 0; i < mips.length; i++) {
    if (mips[i].w <= maxWidth) { idx = i; break; }
  }
  if (idx < 0) idx = mips.length - 1; // все больше maxWidth — берём самый маленький
  const meta = { imageWidth: tex.imageWidth, imageHeight: tex.imageHeight };
  // если выбранный мип не декодировался — пробуем следующие
  for (let i = idx; i < mips.length; i++) {
    const img = mipToImage(buf, mips[i]);
    if (img) return Object.assign(img, { width: img.width || mips[i].w, height: img.height || mips[i].h, mip: i }, meta);
  }
  for (let i = idx - 1; i >= 0; i--) {
    const img = mipToImage(buf, mips[i]);
    if (img) return Object.assign(img, { width: img.width || mips[i].w, height: img.height || mips[i].h, mip: i }, meta);
  }
  return null;
}

// --------------------------------------------------------- scene.json ----

function parseVec(s, def) {
  if (Array.isArray(s)) return s.map(Number);
  if (typeof s === 'number') return [s];
  if (typeof s !== 'string') return def || [0, 0, 0];
  const parts = s.trim().split(/\s+/).map(Number);
  while (parts.length < 3) parts.push(parts.length === 2 ? 0 : 0);
  return parts.map((v) => (Number.isFinite(v) ? v : 0));
}
function num(v, def) {
  const n = Number(v);
  return Number.isFinite(n) ? n : (def || 0);
}
function parseColor(s, def) {
  if (typeof s !== 'string') return def || [1, 1, 1];
  const p = s.trim().split(/\s+/).map(Number);
  while (p.length < 3) p.push(1);
  return p.map((v) => (Number.isFinite(v) ? v : 1));
}
// visible может быть true/false или объектом-привязкой к user property:
//   {user:'lensflareenabled', value:true}                 -> показывать, если свойство истинно
//   {user:{name:'suit', condition:'2'}, value:false}      -> показывать, если свойство == condition
//   {value:false}                                          -> статически скрыт
function parseVisible(v, propType) {
  const out = { visible: true, visibleUser: null, visibleCond: null, visibleMode: null };
  if (v === undefined || v === null) return out;
  if (typeof v === 'boolean') { out.visible = v; return out; }
  if (typeof v !== 'object') return out;
  out.visible = v.value !== false;
  // Явное условие: показывать, когда свойство равно condition
  if (v.user && typeof v.user === 'object' && v.user.name) {
    out.visibleUser = String(v.user.name);
    out.visibleCond = v.user.condition === undefined ? null : String(v.user.condition);
    out.visibleMode = out.visibleCond === null ? 'bool' : 'eq';
    return out;
  }
  // Строковая привязка: value — состояние слоя на момент сохранения сцены.
  // Для bool-свойства это «видим, когда включено», для combo/slider — равенство.
  if (typeof v.user === 'string' && v.user) {
    out.visibleUser = v.user;
    if (propType === 'combo' || propType === 'slider' || propType === 'textinput') {
      out.visibleCond = String(v.value);
      out.visibleMode = 'eq';
    } else {
      out.visibleMode = 'bool';
    }
  }
  return out;
}
// Убирает расширение и нормализует слэши
function normName(n) { return String(n || '').replace(/\\/g, '/'); }

// HTML из текста свойств сцены -> обычная подпись
function cleanLabel(html, fallback) {
  let s = String(html === undefined ? '' : html);
  s = s.replace(/<[^>]*>/g, ' ');
  s = s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  s = s.replace(/\s+/g, ' ').trim();
  return s || fallback || '';
}
// Условие видимости свойства, например "countdownenabled.value==true"
function conditionHolds(cond, values) {
  if (!cond) return true;
  const m = /^([\w.]+)\.value\s*==\s*(.+)$/.exec(String(cond).trim());
  if (!m) return true;
  const key = m[1].split('.').pop();
  let expect = m[2].trim();
  const cur = values[key];
  if (/^true$/i.test(expect)) return !!cur;
  if (/^false$/i.test(expect)) return !cur;
  expect = expect.replace(/^['"]|['"]$/g, '');
  return String(cur) === expect;
}

// Технические свойства, которые не имеет смысла показывать в панели
const HIDDEN_PROPS = /^(authorInformation|schemecolor|schemecolor_?|.*_texture|.*thumbnail)$/i;

// Встроенные текстуры движка WE, которых нет в pkg — рендер нарисует их сам.
const BUILTIN_PREFIX = /^(util\/|particle\/)/;

function buildSceneBundle(pkg, projectJson, opts) {
  opts = opts || {};
  const scene = JSON.parse(pkg.read('scene.json').toString('utf8'));
  const gen = scene.general || {};
  const projectProps = (projectJson && projectJson.general && projectJson.general.properties) || {};

  const assets = [];             // {name, ext, data}
  const assetByKey = new Map();  // исходный путь в pkg -> имя файла в bundle
  const usedNames = new Set();
  let assetSeq = 0;
  let assetBytes = 0;
  let totalPixels = 0;
  const maxAssetBytes = opts.maxAssetBytes || 32 * 1024 * 1024;
  // Ограничение на суммарный размер текстур: иначе 20 картинок по 2048²
  // съедают сотни мегабайт памяти в рендере.
  const maxPixels = opts.maxPixels || 16 * 1024 * 1024;
  const maxTexture = opts.maxTexture || 2048;

  function addAsset(ext, data, hint) {
    assetSeq++;
    assetBytes += data.length;
    const clean = String(hint || 'asset').replace(/[^\w\-.]+/g, '_').slice(0, 40);
    let name = 'assets/' + String(assetSeq).padStart(3, '0') + '-' + clean + '.' + ext;
    let k = 2;
    while (usedNames.has(name)) name = 'assets/' + String(assetSeq).padStart(3, '0') + '-' + clean + '-' + (k++) + '.' + ext;
    usedNames.add(name);
    assets.push({ name, ext, data });
    return name;
  }

  // Текстура по имени из material.textures[] -> имя файла внутри bundle или builtin-имя
  function resolveTexture(texName) {
    const t = normName(texName);
    if (!t) return null;
    if (BUILTIN_PREFIX.test(t) && !pkg.has('materials/' + t + '.tex') && !pkg.has(t + '.tex')) {
      return { builtin: t };
    }
    const candidates = [
      'materials/' + t + '.tex',
      t + '.tex',
      t,
      'materials/' + t
    ];
    for (const c of candidates) {
      const data = pkg.read(c);
      if (!data) continue;
      if (assetByKey.has(c)) return { file: assetByKey.get(c) };
      // бюджет: если 4K-текстура не влезает — берём мип поменьше
      let img = null;
      for (const mw of [maxTexture, 1536, 1024, 768, 512, 384, 256, 128]) {
        try { img = texToImage(data, mw); } catch (e) { img = null; }
        if (!img) continue;
        const px = (img.width || 0) * (img.height || 0);
        if (assetBytes + img.data.length <= maxAssetBytes &&
            totalPixels + px <= maxPixels) break;
        img = null;
      }
      if (!img) continue;
      totalPixels += (img.width || 0) * (img.height || 0);
      const file = addAsset(img.kind, img.data, t);
      assetByKey.set(c, file);
      return {
        file, width: img.width, height: img.height,
        imageWidth: img.imageWidth || img.width, imageHeight: img.imageHeight || img.height
      };
    }
    // текстуры нет в пакете и это не известный builtin — отдаём наружу,
    // рендер подставит процедурную заглушку по имени
    return { builtin: t };
  }

  function readMaterial(matPath) {
    if (!matPath) return null;
    const data = pkg.read(normName(matPath));
    if (!data) return null;
    try { return JSON.parse(data.toString('utf8')); } catch (e) { return null; }
  }

  function firstTexture(mat) {
    if (!mat || !mat.passes) return null;
    for (const pass of mat.passes) {
      const list = pass.textures || [];
      for (const t of list) { if (t) return { name: t, pass }; }
    }
    return null;
  }

  const layers = [];
  const sounds = [];
  const fonts = [];

  for (const o of scene.objects || []) {
    const common = {
      name: o.name || '',
      origin: parseVec(o.origin).slice(0, 2),
      scale: parseVec(o.scale, [1, 1, 1]),
      angles: parseVec(o.angles, [0, 0, 0]),
      parallax: parseVec(o.parallaxDepth, [1, 1, 1]).slice(0, 2),
      ...(() => {
        const pv = parseVisible(o.visible);
        const ptype = pv.visibleUser && projectProps[pv.visibleUser]
          ? String(projectProps[pv.visibleUser].type || '') : '';
        const v2 = parseVisible(o.visible, ptype);
        return { visible: v2.visible, visibleUser: v2.visibleUser, visibleCond: v2.visibleCond, visibleMode: v2.visibleMode };
      })(),
      alpha: num(o.alpha, 1),
      color: parseColor(o.color, [1, 1, 1])
    };

    // --- спрайт/картинка (models/*.json -> materials/*.json -> .tex) ---
    if (o.image && /\.json$/i.test(normName(o.image))) {
      const modelData = pkg.read(normName(o.image));
      let matPath = null;
      if (modelData) {
        try { matPath = JSON.parse(modelData.toString('utf8')).material; } catch (e) {}
      } else if (pkg.has('materials/' + o.image)) {
        matPath = 'materials/' + o.image;
      }
      const mat = readMaterial(matPath);
      if (!mat) continue;
      if (/composelayer/i.test(normName(o.image))) continue; // служебный слой эффектов
      const shader = ((mat.passes || [])[0] || {}).shader || '';
      if (!/genericimage/i.test(shader)) continue;
      const tex = firstTexture(mat);
      let img = tex ? resolveTexture(tex.name) : null;
      const blend = String((tex && tex.pass.blending) || 'translucent');
      const size = parseVec(o.size).slice(0, 2);
      layers.push(Object.assign({}, common, {
        kind: 'image',
        size,
        image: img ? (img.file || null) : null,
        builtin: img ? (img.builtin || null) : null,
        texW: img ? img.width || 0 : 0,
        texH: img ? img.height || 0 : 0,
        imgW: img ? img.imageWidth || img.width || 0 : 0,
        imgH: img ? img.imageHeight || img.height || 0 : 0,
        blend: /additive/i.test(blend) ? 'additive' : 'normal',
        parallax: parseVec(o.parallaxDepth, [1, 1, 1]).slice(0, 2)
      }));
      continue;
    }

    // --- сплошной цвет ---
    if (o.solid) {
      layers.push(Object.assign({}, common, {
        kind: 'solid',
        size: parseVec(o.size).slice(0, 2)
      }));
      continue;
    }

    // --- частицы ---
    if (o.particle) {
      const pData = pkg.read(normName(o.particle));
      if (!pData) continue;
      // «tactil»/interaction — в WE это частицы, которые запускаются кликом
      // или наведением курсора. У нас такого триггера нет, поэтому без него
      // они просто постоянно висят на экране (выглядит как мусор).
      const pkey = normName(o.name) + ' ' + normName(o.particle) + ' ' + normName((JSON.parse(pData.toString('utf8')).material) || '');
      if (/tactil|interaction|cursor|click/i.test(pkey)) continue;
      let pj;
      try { pj = JSON.parse(pData.toString('utf8')); } catch (e) { continue; }
      const mat = readMaterial(pj.material);
      const tex = firstTexture(mat);
      const blend = String((tex && tex.pass.blending) || 'translucent');
      let img = tex ? resolveTexture(tex.name) : null;
      const io = o.instanceoverride || {};
      const rate = num(io.rate, 1);
      // instanceoverride у слоя: множители прозрачности/цвета/размера
      const alphaMul = num(io.alpha, 1);
      const colorMul = parseColor(io.colorn, [1, 1, 1]);
      const parts = [];
      for (const it of pj.initializer || []) {
        if (/lifetimerandom/.test(it.name)) parts.push({ k: 'life', min: num(it.min, 1), max: num(it.max, 3) });
        else if (/sizerandom/.test(it.name)) parts.push({ k: 'size', min: num(it.min, 50), max: num(it.max, 100) });
        else if (/alpharandom/.test(it.name)) parts.push({ k: 'alpha', min: num(it.min, 0), max: num(it.max, 1) });
        else if (/colorrandom/.test(it.name)) parts.push({ k: 'color', min: parseColor(it.min), max: parseColor(it.max) });
        else if (/rotationrandom/.test(it.name)) parts.push({ k: 'rot', min: parseVec(it.min, [0])[0], max: parseVec(it.max, [0])[0] });
        else if (/velocityrandom/.test(it.name)) parts.push({ k: 'vel', min: parseVec(it.min, [0, 0, 0]), max: parseVec(it.max, [0, 0, 0]) });
        else if (/angularvelocityrandom/.test(it.name)) parts.push({ k: 'angvel', min: num(it.min, 0), max: num(it.max, 0) });
      }
      const ops = [];
      for (const op of pj.operator || []) {
        if (/^movement$/.test(op.name)) ops.push({ k: 'move', gravity: parseVec(op.gravity, [0, 0, 0]) });
        else if (/^gravity$/.test(op.name)) ops.push({ k: 'move', gravity: parseVec(op.gravity || op.value, [0, 0, 0]) });
        else if (/alphafade/.test(op.name)) ops.push({ k: 'fade', fadein: num(op.fadeintime, 0), fadeout: num(op.fadeouttime, 0), exponent: num(op.exponent, 1) });
        else if (/^alphachange/.test(op.name)) ops.push({ k: 'alphachange', start: num(op.start, 0), end: num(op.end, 1), time: num(op.time, 1) });
        else if (/sizechange/.test(op.name)) ops.push({ k: 'sizechange', start: num(op.start, 1), end: num(op.end, 0), time: num(op.time, 1) });
        else if (/colorchange/.test(op.name)) ops.push({ k: 'colorchange', start: parseColor(op.start, [1, 1, 1]), end: parseColor(op.end, [1, 1, 1]), time: num(op.time, 1) });
        else if (/angularmovement/.test(op.name)) ops.push({ k: 'angmove', speed: num(op.speed, 0) });
        else if (/oscillateposition/.test(op.name)) ops.push({ k: 'oscpos', freq: num(op.frequency, 1), scale: parseVec(op.scale, [10, 10, 0]) });
      }
      const emitter = (pj.emitter || [])[0] || {};
      const em = {
        kind: /box/.test(emitter.name || '') ? 'box' : 'sphere',
        distanceMin: num(emitter.distancemin, 0),
        distanceMax: num(emitter.distancemax, 100),
        directions: parseVec(emitter.directions, [0, 1, 0])
      };
      const maxcount = Math.min(600, Math.max(1, Math.round(num(pj.maxcount, 50) * num(io.count, 1))));
      layers.push(Object.assign({}, common, {
        kind: 'particle',
        blend: /additive/i.test(blend) ? 'additive' : 'normal',
        image: img ? (img.file || null) : null,
        builtin: img ? (img.builtin || null) : null,
        maxcount,
        alphaMul,
        colorMul,
        rate: Math.max(0.02, num(emitter.rate, 1) * rate),
        parts,
        ops,
        emitter: em,
        sizeScale: num(io.size, 1),
        speedScale: num(io.speed, 1),
        lifetimeScale: num(io.lifetime, 1),
        starttime: num(pj.starttime, 0)
      }));
      continue;
    }

    // --- звук сцены ---
    if (o.sound) {
      const sndPath = normName(o.sound);
      const data = pkg.read(sndPath);
      if (!data) continue;
      if (data.length > 12 * 1024 * 1024 || assetBytes + data.length > maxAssetBytes) continue;
      const ext = (sndPath.match(/\.(\w+)$/) || [, 'mp3'])[1].toLowerCase();
      const file = addAsset(ext, data, o.name || 'sound');
      sounds.push({
        file,
        name: o.name || '',
        volume: num(o.volume, 1),
        origin: common.origin,
        parallax: common.parallax,
        visible: common.visible
      });
      continue;
    }

    // --- текст (без скриптов: статический текст, если он задан строкой) ---
    if (o.text !== undefined) {
      let text = o.text;
      if (text && typeof text === 'object') text = text.value;
      if (typeof text !== 'string' || !text.trim()) continue;
      const fontName = normName(o.font);
      let fontFile = null;
      if (fontName) {
        const fdata = pkg.read(fontName) || pkg.read('fonts/' + fontName);
        if (fdata) {
          const fext = (fontName.match(/\.(\w+)$/) || [, 'ttf'])[1].toLowerCase().replace(/^\./, '');
          fontFile = addAsset(fext, fdata, fontName.split('/').pop());
          fonts.push({ file: fontFile, name: fontName });
        }
      }
      layers.push(Object.assign({}, common, {
        kind: 'text',
        size: parseVec(o.size).slice(0, 2),
        text: String(text),
        font: fontFile,
        pointsize: num(o.pointsize, 32),
        halign: String(o.horizontalalign || 'center'),
        valign: String(o.verticalalign || 'center'),
        color: parseColor(o.color, [1, 1, 1]),
        pointsizeScale: 1
      }));
    }
  }

  // --- пользовательские настройки сцены (панель WE из project.json) ---
  // Какие свойства реально влияют на картинку — видно по привязкам visible у слоёв.
  const usedByVisible = new Set();
  for (const o of scene.objects || []) {
    const v = parseVisible(o.visible);
    if (v.visibleUser) usedByVisible.add(v.visibleUser);
  }
  const AUDIO_KEYS = new Set([
    'audiobarscolor', 'backgroundaudiobarsenabled',
    'audiolateralstereoenabled', 'audiosplashbackgroundenabled'
  ]);
  const sceneProps = [];
  for (const [key, p] of Object.entries(projectProps)) {
    if (!p || typeof p !== 'object') continue;
    if (HIDDEN_PROPS.test(key)) continue;
    const type = String(p.type || '').toLowerCase();
    if (!/^(bool|color|slider|combo|textinput|group)$/.test(type)) continue;
    const audio = AUDIO_KEYS.has(key);
    const supported = audio || usedByVisible.has(key);
    const item = {
      key,
      label: cleanLabel(p.text, key),
      type,
      value: p.value,
      order: num(p.order, 999),
      audio,
      supported,
      condition: p.condition || null
    };
    if (p.min !== undefined) item.min = num(p.min, 0);
    if (p.max !== undefined) item.max = num(p.max, 1);
    if (p.step !== undefined) item.step = num(p.step, 0.1);
    if (Array.isArray(p.options)) {
      item.options = p.options.map((o) => ({ label: cleanLabel(o.label, String(o.value)), value: o.value }));
    }
    sceneProps.push(item);
  }
  sceneProps.sort((a, b) => (a.order - b.order) || a.label.localeCompare(b.label));

  // --- параметры аудио-реактивности из project.json ---
  function propValue(name, def) {
    const p = projectProps[name];
    if (!p) return def;
    return p.value;
  }
  const barsColor = parseColor(propValue('audiobarscolor', null), [1, 0.85, 0.2]);
  const audio = {
    supported: !!(projectJson && projectJson.general && projectJson.general.supportsaudioprocessing),
    barsEnabled: !!propValue('backgroundaudiobarsenabled', false),
    barsColor: barsColor,
    lateralStereo: !!propValue('audiolateralstereoenabled', false),
    splash: !!propValue('audiosplashbackgroundenabled', false)
  };

  const cam = scene.camera || {};
  const ortho = gen.orthogonalprojection || {};
  const bundle = {
    version: 2,
    title: (projectJson && projectJson.title) || '',
    id: String((projectJson && projectJson.workshopid) || ''),
    properties: sceneProps,
    camera: {
      clearColor: parseColor(gen.clearcolor, [0, 0, 0]),
      clearEnabled: gen.clearenabled !== false,
      orthoW: num(ortho.width, 1920),
      orthoH: num(ortho.height, 1080),
      zoom: num(gen.zoom, 1),
      fov: num(gen.fov, 50),
      parallaxEnabled: gen.cameraparallax !== false,
      parallaxAmount: num(gen.cameraparallaxamount, 0.22),
      center: parseVec(cam.center, [0, 0, 0]).slice(0, 2)
    },
    audio,
    layers,
    sounds,
    fonts,
    stats: {
      images: layers.filter((l) => l.kind === 'image').length,
      particles: layers.filter((l) => l.kind === 'particle').length,
      texts: layers.filter((l) => l.kind === 'text').length,
      solids: layers.filter((l) => l.kind === 'solid').length,
      sounds: sounds.length,
      assets: assets.length,
      objectsTotal: (scene.objects || []).length
    }
  };

  return { bundle, assets, fonts };
}

module.exports = {
  parsePkg,
  decodeTex,
  texToImage,
  encodePng,
  lz4Decode,
  buildSceneBundle
};
