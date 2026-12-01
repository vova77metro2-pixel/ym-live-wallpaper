'use strict';
// Разбор scene.pkg от Wallpaper Engine.
//
//   node tools/pkg-extract.js <scene.pkg> [папка_вывода] [--no-tex] [--bundle]
//
// По умолчанию:
//   • распаковывает ВСЕ файлы из пакета как есть;
//   • каждую .tex конвертирует в png/jpg (максимальный мип не шире 2048);
//   • печатает структуру сцены (слои/частицы/звуки) и статистику bundle.
// С --bundle дополнительно пишет bundle.json + assets/ в формате, который
// понимает loader/wescene.js.
//
// Формат pkg (верно для PKGV0004..0009):
//   [4] длина версии, [N] "PKGV0009",
//   [4] число файлов,
//   по файлу: [4] имя?, [4] длина имени, [N] имя, [4] смещение, [4] размер,
//   далее блок данных (смещения от его начала).
// (В прошлой версии здесь читалась несуществующая "длина записи" — из-за
//  этого находился ровно один файл.)

const fs = require('fs');
const path = require('path');
const wepkg = require('../loader/wepkg');

const args = process.argv.slice(2);
const PKG = args.find((a) => !a.startsWith('--'));
const OUT = args.find((a, i) => !a.startsWith('--') && i > 0) ||
  path.join(process.env.TEMP || '.', 'pkg-extract');
const NO_TEX = args.includes('--no-tex');
const BUNDLE = args.includes('--bundle');

if (!PKG || !fs.existsSync(PKG)) {
  console.error('Укажи путь к scene.pkg:\n  node tools/pkg-extract.js "<путь>" [папка] [--bundle] [--no-tex]');
  process.exit(1);
}

const buf = fs.readFileSync(PKG);
const pkg = wepkg.parsePkg(buf);

console.log('Файл:      ' + PKG);
console.log('Формат:    ' + pkg.version);
console.log('Размер:    ' + (buf.length / 1048576).toFixed(2) + ' МБ');
console.log('Файлов:    ' + pkg.entries.length);
console.log('Таблица:   ' + pkg.dataStart + ' байт');
console.log('Данные:    ' + (buf.length - pkg.dataStart) + ' байт');

// Проверка целостности: сумма (offset+size) должна биться с блоком данных
let maxEnd = 0;
for (const e of pkg.entries) maxEnd = Math.max(maxEnd, e.offset + e.size);
console.log('Целостность: ' + (maxEnd === buf.length - pkg.dataStart ? 'OK' : 'РАСХОЖДЕНИЕ ' + maxEnd + ' != ' + (buf.length - pkg.dataStart)));

// ---------- распаковка ----------
fs.mkdirSync(OUT, { recursive: true });
let ok = 0, texOk = 0, texFail = 0;
const images = [];
for (const e of pkg.entries) {
  const rel = e.name.replace(/\\/g, '/').replace(/^\/+/, '');
  const target = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const data = pkg.read(e.name);
  fs.writeFileSync(target, data);
  ok++;

  if (!NO_TEX && /\.tex$/i.test(rel)) {
    try {
      const img = wepkg.texToImage(data, 2048);
      if (img) {
        const outName = rel.replace(/\.tex$/i, '.' + img.kind);
        const imgPath = path.join(OUT, '_images', outName);
        fs.mkdirSync(path.dirname(imgPath), { recursive: true });
        fs.writeFileSync(imgPath, img.data);
        images.push({ src: rel, out: path.relative(OUT, imgPath), w: img.width, h: img.height, kind: img.kind });
        texOk++;
      } else texFail++;
    } catch (err) {
      texFail++;
      console.log('  [!] tex ' + rel + ': ' + err.message);
    }
  }
}
console.log('\nРаспаковано файлов: ' + ok);
if (!NO_TEX) console.log('Текстур в png/jpg: ' + texOk + (texFail ? (', не удалось: ' + texFail) : ''));
for (const im of images) console.log('  ' + im.src + ' -> ' + im.out + ' (' + im.w + 'x' + im.h + ', ' + im.kind + ')');

// ---------- по типам ----------
const byExt = {};
for (const e of pkg.entries) {
  const ext = (path.extname(e.name) || 'noext').toLowerCase();
  byExt[ext] = (byExt[ext] || 0) + 1;
}
console.log('\nПо типам:');
for (const [ext, n] of Object.entries(byExt).sort((a, b) => b[1] - a[1])) {
  console.log('  ' + ext.padEnd(8) + String(n).padStart(4));
}

// ---------- структура сцены ----------
const sceneName = pkg.find(/^scene\.json$/i) || pkg.find(/scene\.json$/i);
if (sceneName) {
  console.log('\nСцена: ' + sceneName + ' (' + pkg.read(sceneName).length + ' байт)');
  let projJson = null;
  const projPath = path.join(path.dirname(PKG), 'project.json');
  try { projJson = JSON.parse(fs.readFileSync(projPath, 'utf8')); } catch (e) {}
  if (projJson) console.log('Тип обоев: ' + projJson.type + ' | ' + projJson.title);

  try {
    const { bundle, assets } = wepkg.buildSceneBundle(pkg, projJson, { maxTexture: 2048 });
    console.log('Слои: ' + bundle.stats.objectsTotal + ' объектов -> ' +
      'картинок ' + bundle.stats.images + ', частиц ' + bundle.stats.particles +
      ', текста ' + bundle.stats.texts + ', заливок ' + bundle.stats.solids +
      ', звуков ' + bundle.stats.sounds);
    console.log('Ассеты bundle: ' + assets.length + ' (' + Math.round(assets.reduce((s, a) => s + a.data.length, 0) / 1024) + ' КБ)');
    console.log('Аудио-реактивность: ' + (bundle.audio.supported ? 'да' : 'нет') +
      (bundle.audio.barsEnabled ? ', бары включены' : '') +
      (bundle.audio.lateralStereo ? ', lateral stereo' : '') +
      (bundle.audio.splash ? ', splash' : ''));
    if (BUNDLE) {
      const bdir = path.join(OUT, '_bundle');
      fs.rmSync(bdir, { recursive: true, force: true });
      fs.mkdirSync(path.join(bdir, 'assets'), { recursive: true });
      for (const a of assets) fs.writeFileSync(path.join(bdir, a.name), a.data);
      fs.writeFileSync(path.join(bdir, 'bundle.json'), JSON.stringify(bundle, null, 1));
      console.log('Bundle: ' + path.join(bdir, 'bundle.json'));
    }
  } catch (err) {
    console.log('Не удалось собрать bundle: ' + err.message);
  }
} else {
  console.log('\nscene.json внутри пакета не найден (это может быть видео/обои другого типа)');
  const video = pkg.find(/\.(mp4|webm|mov)$/i);
  if (video) console.log('Зато есть видео: ' + video);
}

console.log('\nПапка: ' + OUT);
