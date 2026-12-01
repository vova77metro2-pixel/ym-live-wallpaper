'use strict';
// Импорт обоев Wallpaper Engine в мод (без запуска Яндекс Музыки).
//
//   node tools/we-import.js --list
//   node tools/we-import.js <id из Steam Workshop | путь к папке | путь к .pkg>
//   node tools/we-import.js --scene <id>          # сделать сцену активной
//   node tools/we-import.js --dir <папка профиля> # другой каталог мода
//
// Куда кладёт: %APPDATA%\ym-live-wallpaper\scenes\<id>\
// Активную сцену читает main-процесс при загрузке приложения.

const fs = require('fs');
const path = require('path');
const weimport = require('../loader/weimport');

const APPDATA = process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming');
let modDir = path.join(APPDATA, 'ym-live-wallpaper');

const argv = process.argv.slice(2);
const dirIdx = argv.indexOf('--dir');
if (dirIdx >= 0) { modDir = argv[dirIdx + 1]; argv.splice(dirIdx, 2); }

if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
  console.log('Использование:\n' +
    '  node tools/we-import.js --list\n' +
    '  node tools/we-import.js <id | папка обоев | scene.pkg>\n' +
    '  node tools/we-import.js --scene <id>\n' +
    '  node tools/we-import.js --activate <id>\n' +
    '  (--dir <каталог> — другой каталог мода)');
  process.exit(0);
}

function writeConfig(patch) {
  const cfgPath = path.join(modDir, 'config.json');
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); } catch (e) {}
  Object.assign(cfg, patch);
  fs.mkdirSync(modDir, { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  console.log('config.json: ' + JSON.stringify(patch));
}

if (argv[0] === '--list') {
  const res = weimport.listWorkshopItems(modDir);
  console.log('Steam Workshop: ' + (res.workshopDir || 'НЕ НАЙДЕН'));
  const byType = {};
  for (const it of res.items) byType[it.type || '?'] = (byType[it.type || '?'] || 0) + 1;
  console.log('Обоев: ' + res.items.length + ' ' + JSON.stringify(byType));
  for (const it of res.items.slice(0, 200)) {
    console.log('  ' + it.id.padEnd(12) + ' ' + String(it.type || '?').padEnd(6) + ' ' +
      (it.installed ? '[установлено] ' : '') + it.title);
  }
  process.exit(0);
}

const activateIdx = argv.indexOf('--activate');
if (argv[0] === '--scene' || activateIdx >= 0) {
  const id = argv[0] === '--scene' ? argv[1] : argv[activateIdx + 1];
  const dir = path.join(modDir, 'scenes', String(id).replace(/[^\w\-]+/g, '_'));
  if (!fs.existsSync(path.join(dir, 'bundle.json'))) {
    console.error('Сцена не импортирована: ' + dir);
    process.exit(1);
  }
  writeConfig({ wallpaperType: 'scene', sceneId: path.basename(dir) });
  console.log('Активная сцена: ' + path.basename(dir));
  process.exit(0);
}

const target = argv[0];
let item;
if (fs.existsSync(target)) {
  if (fs.statSync(target).isDirectory()) {
    item = { dir: target, id: path.basename(target), title: '' };
    try { item.title = JSON.parse(fs.readFileSync(path.join(target, 'project.json'), 'utf8')).title || ''; } catch (e) {}
  } else {
    // путь к .pkg
    try {
      const res = weimport.importScene(target, path.dirname(target), modDir, { maxTexture: 2048 });
      console.log('Импортирована сцена: ' + res.title + ' -> ' + res.dir);
      console.log('  картинок: ' + (res.stats.images || 0) + ', частиц: ' + (res.stats.particles || 0) +
        ', звуков: ' + (res.stats.sounds || 0) + ', размер: ' + Math.round(res.bytes / 1024) + ' КБ');
      writeConfig({ wallpaperType: 'scene', sceneId: res.id });
      process.exit(0);
    } catch (e) {
      console.error('Ошибка импорта: ' + e.message);
      process.exit(1);
    }
  }
} else {
  const res = weimport.listWorkshopItems(modDir);
  item = res.items.find((i) => i.id === String(target));
  if (!item) {
    console.error('Обои с id ' + target + ' не найдены. Запустите --list');
    process.exit(1);
  }
}

const t0 = Date.now();
try {
  const res = weimport.importItem(item, modDir, { maxTexture: 2048 });
  if (res.kind === 'video') {
    console.log('Это видео-обои: ' + res.file);
    console.log('Включите их в панели мода (вкладка «Сцены WE») — там видео обрабатывается как обычные обои.');
    process.exit(0);
  }
  console.log('Импортирована сцена: ' + res.title + ' -> ' + res.dir);
  console.log('  картинок: ' + (res.stats.images || 0) + ', частиц: ' + (res.stats.particles || 0) +
    ', текста: ' + (res.stats.texts || 0) + ', звуков: ' + (res.stats.sounds || 0));
  console.log('  размер: ' + Math.round(res.bytes / 1024) + ' КБ, время: ' + ((Date.now() - t0) / 1000).toFixed(1) + ' с');
  writeConfig({ wallpaperType: 'scene', sceneId: res.id });
} catch (e) {
  console.error('Ошибка импорта: ' + e.message);
  process.exit(1);
}
