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

// ВСЕ папки workshop всех библиотек Steam (у многих несколько дисков,
// и часть обоев лежит только во второй библиотеке).
function workshopDirs() {
  const out = [];
  const seen = new Set();
  for (const root of steamRoots()) {
    const dir = path.join(root, 'steamapps', 'workshop', 'content', APPID_WALLPAPER_ENGINE);
    if (!fs.existsSync(dir)) continue;
    const key = path.resolve(dir).toLowerCase();   // Windows: без учёта регистра
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(dir);
  }
  return out;
}

// ---------- сам Wallpaper Engine: что там реально стоит ----------
// WE хранит текущие и недавние обои в config.json:
//   general.wallpaperconfig.selectedwallpapers  (сейчас на мониторах)
//   general.wallpaperconfigrecent[]             (история)
// Оттуда берём id обоев, которые пользователь действительно ставил —
// их и показываем первыми, а не всю свалку Workshop.
function weInstallDirs() {
  const out = [];
  const seen = new Set();
  for (const root of steamRoots()) {
    const dir = path.join(root, 'steamapps', 'common', 'wallpaper_engine');
    if (!fs.existsSync(dir)) continue;
    const key = path.resolve(dir).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(dir);
  }
  return out;
}

function wallpaperIdFromPath(file) {
  const p = String(file || '').replace(/\\/g, '/');
  const m = new RegExp('/workshop/content/' + APPID_WALLPAPER_ENGINE + '/(\\d+)').exec(p);
  if (m) return m[1];
  const mp = /\/projects\/(?:myprojects|defaultprojects)\/([^/]+)/.exec(p);
  if (mp) return 'local-' + mp[1];
  return null;
}

function readWeConfig() {
  const res = { found: false, configPath: null, currentIds: [], recentIds: [], titles: {} };
  for (const weDir of weInstallDirs()) {
    const cfgPath = path.join(weDir, 'config.json');
    let cfg;
    try { cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); } catch (e) { continue; }
    res.found = true;
    res.configPath = cfgPath;
    const users = Object.keys(cfg).filter((k) => !k.startsWith('?'));
    for (const u of users) {
      const g = cfg[u] && cfg[u].general;
      if (!g) continue;
      const grab = (sel) => {
        if (!sel || typeof sel !== 'object') return;
        for (const mon of Object.values(sel)) {
          if (!mon || !mon.file) continue;
          const id = wallpaperIdFromPath(mon.file);
          if (id && !res.currentIds.includes(id)) res.currentIds.push(id);
        }
      };
      grab(g.wallpaperconfig && g.wallpaperconfig.selectedwallpapers);
      for (const rec of g.wallpaperconfigrecent || []) {
        const files = (rec.config && rec.config.selectedwallpapers) || {};
        for (const mon of Object.values(files)) {
          if (!mon || !mon.file) continue;
          const id = wallpaperIdFromPath(mon.file);
          if (id) {
            if (!res.recentIds.includes(id)) res.recentIds.push(id);
            if (rec.title && !res.titles[id]) res.titles[id] = rec.title;
          }
        }
      }
    }
    break; // конфиг первого найденного WE достаточно
  }
  return res;
}

function projectPreview(dir, pj) {
  const prevName = (pj && pj.preview) || 'preview.gif';
  for (const cand of [prevName, 'preview.gif', 'preview.jpg', 'preview.png', 'preview.webp']) {
    if (!cand) continue;
    const p = path.join(dir, cand);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function projectPkg(dir) {
  try {
    const pkgFile = fs.readdirSync(dir).find((f) => /\.pkg$/i.test(f));
    return pkgFile ? path.join(dir, pkgFile) : null;
  } catch (e) { return null; }
}

// 18+ определяем по contentrating из project.json (так же, как WE)
// Некоторые локальные проекты WE не пишут type — определяем по файлам
function inferType(dir, pj) {
  const t = String((pj && pj.type) || '').toLowerCase();
  if (t) return t;
  const file = String((pj && pj.file) || '');
  if (/\.(mp4|webm|mov)$/i.test(file)) return 'video';
  try {
    for (const f of fs.readdirSync(dir)) {
      if (/\.pkg$/i.test(f)) return 'scene';
      if (/\.(mp4|webm|mov)$/i.test(f)) return 'video';
      if (/^scene\.json$/i.test(f)) return 'scene';
    }
  } catch (e) {}
  return '';
}

function isNsfw(pj) {
  const r = String((pj && pj.contentrating) || '').toLowerCase();
  return r === 'mature' || r === 'questionable';
}

function listWorkshopItems(modDir) {
  const dirs = workshopDirs();
  const weCfg = readWeConfig();
  const installedScenes = new Set();
  try {
    for (const d of fs.readdirSync(path.join(modDir || '.', 'scenes'))) installedScenes.add(d);
  } catch (e) {}

  const byId = new Map();
  const libraries = [];
  for (const wdir of dirs) {
    let entries = [];
    try { entries = fs.readdirSync(wdir, { withFileTypes: true }).filter((e) => e.isDirectory()); } catch (e) {}
    libraries.push({ dir: wdir, count: entries.length });
    for (const e of entries) {
      if (byId.has(e.name)) continue;              // дубль из другой библиотеки
      const dir = path.join(wdir, e.name);
      const pj = readProject(dir);
      if (!pj) continue;
      const type = inferType(dir, pj);
      byId.set(e.name, {
        id: e.name,
        title: pj.title || e.name,
        type,
        file: pj.file || '',
        dir,
        pkg: projectPkg(dir),
        preview: projectPreview(dir, pj),
        installed: type === 'video' ? null : installedScenes.has(e.name),
        nsfw: isNsfw(pj),
        rating: pj.contentrating || '',
        tags: Array.isArray(pj.tags) ? pj.tags.slice(0, 3) : [],
        local: false,
        library: wdir,
        inWE: false,
        weOrder: 9999,
        size: 0
      });
    }
  }

  // Локальные проекты самого WE (projects\myprojects, defaultprojects):
  // сюда попадают обои, сделанные/импортированные вручную — их нет в Workshop.
  const localItems = [];
  for (const weDir of weInstallDirs()) {
    for (const sub of ['myprojects', 'defaultprojects']) {
      const base = path.join(weDir, 'projects', sub);
      let entries = [];
      try { entries = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()); } catch (e) { continue; }
      for (const e of entries) {
        const dir = path.join(base, e.name);
        const pj = readProject(dir);
        if (!pj) continue;
        const type = inferType(dir, pj);
        const id = 'local-' + e.name;
        if (byId.has(id)) continue;
        const item = {
          id,
          title: pj.title || e.name,
          type,
          file: pj.file || '',
          dir,
          pkg: projectPkg(dir),
          preview: projectPreview(dir, pj),
          installed: false,
          nsfw: isNsfw(pj),
          rating: pj.contentrating || '',
          tags: Array.isArray(pj.tags) ? pj.tags.slice(0, 3) : [],
          local: true,
          localKind: sub,
          library: base,
          inWE: false,
          weOrder: 9999,
          size: 0
        };
        byId.set(id, item);
        localItems.push(item);
      }
    }
  }

  // Помечаем обои, которые реально стоят/стояли в WE — они первые в списке
  weCfg.currentIds.forEach((id, i) => {
    const it = byId.get(id);
    if (it) { it.inWE = true; it.weCurrent = true; it.weOrder = -100 + i; }
  });
  weCfg.recentIds.forEach((id, i) => {
    const it = byId.get(id);
    if (it && !it.inWE) { it.inWE = true; it.weOrder = i; }
  });
  // Если что-то стоит в WE, но папки нет среди найденных — покажем как «не найдено»
  const missing = [];
  for (const id of [...weCfg.currentIds, ...weCfg.recentIds]) {
    if (byId.has(id)) continue;
    if (missing.some((m) => m.id === id)) continue;
    missing.push({ id, title: weCfg.titles[id] || ('обои ' + id), missing: true });
  }

  const items = [...byId.values()].sort((a, b) => {
    if (a.inWE !== b.inWE) return a.inWE ? -1 : 1;
    if (a.inWE && b.inWE) return a.weOrder - b.weOrder;
    return String(a.title).localeCompare(String(b.title));
  });

  return {
    workshopDirs: dirs,
    workshopDir: dirs[0] || null,
    libraries,
    we: {
      found: weCfg.found,
      configPath: weCfg.configPath,
      currentCount: weCfg.currentIds.length,
      recentCount: weCfg.recentIds.length
    },
    localProjects: localItems,
    missing,
    items
  };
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
  workshopDirs,
  weInstallDirs,
  readWeConfig,
  listWorkshopItems,
  importItem,
  importScene,
  deleteScene,
  readProject,
  dirSize,
  APPID_WALLPAPER_ENGINE
};
