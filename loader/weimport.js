// YM Live Wallpaper — импорт обоев Wallpaper Engine (Steam Workshop).
//
// Поддержано:
//   • scene  — scene.pkg распаковывается в flat-bundle (JSON + png/jpg/аудио),
//              рендер делает loader/wescene.js. Полный порт 3D-движка WE
//              невозможен; слои-картинки, параллакс, частицы, звук и текст —
//              работают.
//   • video  — mp4/webm из папки мастерской (дальше обычный путь обоев-видео).
//   • Web    — не поддерживается (нужен браузерный эмулятор API WE).
'use strict';

const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const wepkg = require('./wepkg');

const APPID_WALLPAPER_ENGINE = '431960';

// ---------- поиск библиотек Steam ----------
function steamRoots() {
  const roots = new Set();
  const add = (p) => { if (p && fs.existsSync(p)) roots.add(path.resolve(p)); };

  // 1. реестр
  try {
    const r = cp.spawnSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], {
      windowsHide: true, timeout: 5000, encoding: 'utf8'
    });
    if (r && r.stdout) {
      const m = /SteamPath\s+REG_SZ\s+(.+)$/mi.exec(r.stdout);
      if (m) add(m[1].trim());
    }
  } catch (e) {}
  try {
    const r = cp.spawnSync('reg', ['query', 'HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', '/v', 'InstallPath'], {
      windowsHide: true, timeout: 5000, encoding: 'utf8'
    });
    if (r && r.stdout) {
      const m = /InstallPath\s+REG_SZ\s+(.+)$/mi.exec(r.stdout);
      if (m) add(m[1].trim());
    }
  } catch (e) {}

  // 2. типовые пути
  const pf = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const pf64 = process.env.ProgramFiles || 'C:\\Program Files';
  add(path.join(pf, 'Steam'));
  add(path.join(pf64, 'Steam'));
  for (const d of 'CDEFGH') {
    add(d + ':\\Steam');
    add(d + ':\\SteamLibrary');
    add(d + ':\\Games\\Steam');
    add(d + ':\\Games\\SteamLibrary');
  }

  // 3. libraryfolders.vdf — дополнительные диски
  const extra = [];
  for (const root of [...roots]) {
    const vdf = path.join(root, 'steamapps', 'libraryfolders.vdf');
    if (!fs.existsSync(vdf)) continue;
    try {
      const txt = fs.readFileSync(vdf, 'utf8');
      const re = /"path"\s+"([^"]+)"/g;
      let m;
      while ((m = re.exec(txt))) {
        const p = m[1].replace(/\\\\/g, '\\');
        if (fs.existsSync(p)) extra.push(p);
      }
    } catch (e) {}
  }
  extra.forEach(add);
  return [...roots];
}

function workshopDir() {
  for (const root of steamRoots()) {
    const dir = path.join(root, 'steamapps', 'workshop', 'content', APPID_WALLPAPER_ENGINE);
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

// ---------- список установленных обоев ----------
function readProject(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8'));
  } catch (e) {
    return null;
  }
}

function dirSize(dir) {
  let total = 0;
  const walk = (d) => {
    let list;
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of list) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { try { total += fs.statSync(p).size; } catch (err) {} }
    }
  };
  walk(dir);
  return total;
}

function listWorkshopItems(modDir) {
  const wdir = workshopDir();
  const out = { workshopDir: wdir, items: [] };
  if (!wdir) return out;
  const installedScenes = new Set();
  try {
    for (const d of fs.readdirSync(path.join(modDir || '.', 'scenes'))) installedScenes.add(d);
  } catch (e) {}

  let dirs = [];
  try { dirs = fs.readdirSync(wdir, { withFileTypes: true }).filter((e) => e.isDirectory()); } catch (e) {}
  for (const e of dirs) {
    const dir = path.join(wdir, e.name);
    const pj = readProject(dir);
    if (!pj) continue;
    const type = String(pj.type || '').toLowerCase();
    let preview = null;
    const prevName = pj.preview || 'preview.gif';
    for (const cand of [prevName, 'preview.gif', 'preview.jpg', 'preview.png']) {
      if (!cand) continue;
      const p = path.join(dir, cand);
      if (fs.existsSync(p)) { preview = p; break; }
    }
    let pkgPath = null;
    try {
      const pkgFile = fs.readdirSync(dir).find((f) => /\.pkg$/i.test(f));
      if (pkgFile) pkgPath = path.join(dir, pkgFile);
    } catch (err) {}
    out.items.push({
      id: e.name,
      title: pj.title || e.name,
      type,
      file: pj.file || '',
      dir,
      pkg: pkgPath,
      preview,
      installed: type === 'video' ? null : installedScenes.has(e.name),
      size: 0
    });
  }
  // размеры считаем лениво (дорого) — только по запросу
  out.items.sort((a, b) => String(a.title).localeCompare(String(b.title)));
  return out;
}

// ---------- импорт ----------
function safeId(id) {
  return String(id || '').replace(/[^\w\-]+/g, '_').slice(0, 64) || 'scene';
}

function copyPreview(itemDir, pj, pkg, destDir) {
  const candidates = [];
  if (pj && pj.preview) candidates.push(path.join(itemDir, pj.preview));
  candidates.push(path.join(itemDir, 'preview.gif'));
  candidates.push(path.join(itemDir, 'preview.jpg'));
  candidates.push(path.join(itemDir, 'preview.png'));
  for (const c of candidates) {
    try {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) {
        const ext = path.extname(c).toLowerCase();
        const target = path.join(destDir, 'preview' + ext);
        fs.copyFileSync(c, target);
        return 'preview' + ext;
      }
    } catch (e) {}
  }
  // превью может лежать внутри pkg
  if (pkg) {
    for (const re of [/^preview\.(gif|jpg|jpeg|png)$/i, /preview\.(gif|jpg|jpeg|png)$/i]) {
      const name = pkg.find(re);
      if (!name) continue;
      const data = pkg.read(name);
      if (!data) continue;
      const ext = path.extname(name).toLowerCase();
      const target = path.join(destDir, 'preview' + ext);
      fs.writeFileSync(target, data);
      return 'preview' + ext;
    }
  }
  return null;
}

// Импорт сцены: pkg -> {id}/bundle.json + assets + preview
function importScene(pkgPath, itemDir, modDir, opts) {
  opts = opts || {};
  const buf = fs.readFileSync(pkgPath);
  const pkg = wepkg.parsePkg(buf);
  const pj = itemDir ? readProject(itemDir) : null;
  const id = safeId((pj && pj.workshopid) || (itemDir && path.basename(itemDir)) || 'scene');
  const outDir = path.join(modDir, 'scenes', id);
  const tmpDir = outDir + '.tmp';

  const { bundle, assets } = wepkg.buildSceneBundle(pkg, pj, { maxTexture: opts.maxTexture || 2048 });

  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmpDir, 'assets'), { recursive: true });
  for (const a of assets) {
    fs.writeFileSync(path.join(tmpDir, a.name), a.data);
  }
  bundle.id = id;
  bundle.importedAt = Date.now();
  bundle.sourcePkg = pkgPath;
  if (itemDir) bundle.sourceDir = itemDir;
  const previewName = itemDir ? copyPreview(itemDir, pj, pkg, tmpDir) : copyPreview('', pj, pkg, tmpDir);
  bundle.preview = previewName;
  fs.writeFileSync(path.join(tmpDir, 'bundle.json'), JSON.stringify(bundle, null, 1));

  // атомарная замена
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.renameSync(tmpDir, outDir);

  return {
    kind: 'scene',
    id,
    dir: outDir,
    title: bundle.title,
    preview: previewName ? path.join(outDir, previewName) : null,
    stats: bundle.stats,
    bytes: dirSize(outDir)
  };
}

// Импорт любого элемента мастерской.
// Возвращает {kind:'scene'...} либо {kind:'video', file} — видео дальше
// обрабатывается штатным путём (prepareWallpaper в index.js).
function importItem(item, modDir, opts) {
  if (!item || !item.dir) throw new Error('Нет папки обоев');
  const pj = readProject(item.dir);
  if (!pj) throw new Error('В папке нет project.json — это не обои Wallpaper Engine');
  const type = String(pj.type || '').toLowerCase();
  if (type === 'video') {
    const file = path.join(item.dir, pj.file || '');
    if (!fs.existsSync(file)) {
      // иногда в project.json указано имя без расширения / с другим регистром
      const candidates = fs.readdirSync(item.dir).filter((f) => /\.(mp4|webm|mov)$/i.test(f));
      if (!candidates.length) throw new Error('В папке нет видеофайла');
      return { kind: 'video', file: path.join(item.dir, candidates[0]), title: pj.title || '' };
    }
    return { kind: 'video', file, title: pj.title || '' };
  }
  if (type === 'scene') {
    const pkgPath = item.pkg || (() => {
      const f = fs.readdirSync(item.dir).find((n) => /\.pkg$/i.test(n));
      return f ? path.join(item.dir, f) : null;
    })();
    if (!pkgPath) throw new Error('В папке нет .pkg');
    const res = importScene(pkgPath, item.dir, modDir, opts);
    res.title = res.title || pj.title || '';
    return res;
  }
  throw new Error('Тип обоев "' + (pj.type || '?') + '" не поддерживается (' +
    (type === 'web' ? 'Web-обои — это HTML/JS с API Wallpaper Engine, их нельзя просто встроить' : 'неизвестный тип') + ')');
}

function deleteScene(id, modDir) {
  const dir = path.join(modDir, 'scenes', safeId(id));
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

module.exports = {
  steamRoots,
  workshopDir,
  listWorkshopItems,
  importItem,
  importScene,
  deleteScene,
  readProject,
  dirSize,
  APPID_WALLPAPER_ENGINE
};
