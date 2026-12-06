// YM Live Wallpaper — панель настроек интерфейса.
// Живёт в изолированном мире preload и рисует в DOM страницы.
// Настройки применяются сразу, без перезапуска приложения.
'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');

const LOG_PATH = path.join(os.tmpdir(), 'ymwp-settings.log');
function logstep(msg) {
  try { fs.appendFileSync(LOG_PATH, `[${new Date().toISOString()}] ${msg}\n`); } catch {}
}

const { ipcRenderer } = require('electron');

// Модули мода: визуализатор и рендер сцен Wallpaper Engine.
let visualizer = null;
let wescene = null;
try { visualizer = require('./visualizer.js'); } catch (e) { logstep('visualizer require failed: ' + e.message); }
try { wescene = require('./wescene.js'); } catch (e) { logstep('wescene require failed: ' + e.message); }

const MOD_DIR = path.join(
  process.env.APPDATA ||
  (process.platform === 'darwin'
    ? path.join(os.homedir(), 'Library', 'Application Support')
    : path.join(os.homedir(), '.config')),
  'ym-live-wallpaper'
);
const SETTINGS_PATH = path.join(MOD_DIR, 'settings.json');

const VIS_STYLE_KEYS = (visualizer && visualizer.STYLE_KEYS) || [
  'bars', 'lateral', 'splash', 'waves', 'particles',
  'radial', 'rings', 'barsBottom', 'grid', 'spectrumCircle'
];

// ---------- Схема ----------
// По умолчанию все подложки = 0, то есть панели полностью прозрачные.
// Это текущее рабочее состояние — настройки только ДОБАВЛЯЮТ эффекты.
const DEFAULTS = {
  // Обои
  dim: 0.35, brightness: 1, saturation: 1, contrast: 1,
  // Стиль
  uiScale: 100, panelOpacity: 0, panelBlur: 0, radius: 12,
  sidebarCompact: false, hideSidebar: false,
  // Шрифт
  fontScale: 100, fontWeight: 400, fontFamily: 'default',
  letterSpacing: 0, fontStyle: 'normal',
  // Плеер
  playerOpacity: 0, playerBlur: 0, hidePlayer: false,
  // Прочее
  hideSplash: true, textShadow: true, hideCovers: false, hideAccount: false, hideMainContent: false,
  vignette: 0, grain: 0,
  // Интерфейс
  iconScale: 100, rowGap: 0,
  grayscale: 0, sepia: 0, invert: false, hideScrollbars: false, smoothScroll: true,

  // --- Сцена Wallpaper Engine ---
  sceneParallax: 100, sceneOpacity: 100, sceneZoom: 100, sceneSound: 0, sceneParticles: true,

  // --- Аудио-визуализатор ---
  enabled: true,
  captureMode: 'off',            // off | system | app
  colorMode: 'palette',          // palette | auto | custom
  paletteIndex: 0,
  customColor: '#ffcc00',
  barsVariant: 'classic',        // classic | mirrored | rounded
  thickness: 6,
  sensitivity: 50,
  smoothing: 50,
  speed: 1,
  reflection: false,
  decay: 30,
  position: 'bottom',            // top | center | bottom | custom
  posX: 50, posY: 80,
  size: 100,
  opacity: 100,
  rotation: 0,
  layerMode: 'over',             // over | instead
  visualBlur: 0
};
// стили включены/выключены
for (const k of VIS_STYLE_KEYS) DEFAULTS['vis_' + k] = (k === 'bars');


const TABS = [
  {
    id: 'wallpaper', label: 'Обои', items: [
      { key: 'dim', type: 'range', min: 0, max: 0.9, step: 0.05, label: 'Затемнение', unit: '%', scale: 100 },
      { key: 'brightness', type: 'range', min: 0.3, max: 2, step: 0.05, label: 'Яркость', unit: '%', scale: 100 },
      { key: 'saturation', type: 'range', min: 0, max: 2, step: 0.05, label: 'Насыщенность', unit: '%', scale: 100 },
      { key: 'contrast', type: 'range', min: 0.5, max: 1.8, step: 0.05, label: 'Контраст', unit: '%', scale: 100 },
      { key: 'vignette', type: 'range', min: 0, max: 1, step: 0.05, label: 'Виньетка', unit: '%', scale: 100 },
      { key: 'grain', type: 'range', min: 0, max: 1, step: 0.05, label: 'Зерно', unit: '%', scale: 100 },
      { action: 'pick', label: 'Выбрать видео…' }
    ]
  },
  {
    id: 'style', label: 'Стиль', items: [
      { key: 'uiScale', type: 'range', min: 70, max: 150, step: 5, label: 'Масштаб интерфейса', unit: '%' },
      { key: 'panelOpacity', type: 'range', min: 0, max: 1, step: 0.05, label: 'Прозрачность панелей', unit: '%', scale: 100 },
      { key: 'panelBlur', type: 'range', min: 0, max: 40, step: 2, label: 'Размытие панелей', unit: ' px' },
      { key: 'radius', type: 'range', min: 0, max: 28, step: 2, label: 'Скругление карточек', unit: ' px' },
      { key: 'sidebarCompact', type: 'bool', label: 'Компактный сайдбар', hint: 'Только Поиск, Моя волна, Мне нравится' },
      { key: 'hideSidebar', type: 'bool', label: 'Скрыть сайдбар', hint: 'Виден только при наведении' },
      { key: 'hideAccount', type: 'bool', label: 'Убрать плашку аккаунта', hint: 'Прячет «Валера / Плюс» внизу сайдбара' },
      { key: 'hideMainContent', type: 'bool', label: 'Убрать контент главной', hint: 'Остаются только обои и панели — как в видео' },
      { key: 'hideCovers', type: 'bool', label: 'Убрать обложки', hint: 'Текст поверх обоев, без картинок' }
    ]
  },
  {
    id: 'font', label: 'Шрифт', items: [
      { key: 'fontScale', type: 'range', min: 80, max: 140, step: 5, label: 'Размер шрифта', unit: '%' },
      { key: 'fontWeight', type: 'range', min: 200, max: 900, step: 100, label: 'Толщина шрифта' },
      { key: 'letterSpacing', type: 'range', min: -2, max: 8, step: 0.5, label: 'Межбуквенное', unit: ' px' },
      {
        key: 'fontFamily', type: 'fontselect', label: 'Гарнитура',
        // Превью рисуется РЕАЛЬНЫМ шрифтом прямо в списке: слово "Моя волна"
        // и буквы "АаБбВв", чтобы выбор был наглядным.
        options: [
          { value: 'default', label: 'Как в Яндекс Музыке', css: '', weight: '' },

          // --- тонкие, светлые (стиль видео) ---
          { value: 'sev dl', label: 'Segoe UI Variable Display Light', css: '"Segoe UI Variable Display Light"', weight: 300 },
          { value: 'sev tl', label: 'Segoe UI Variable Text Light', css: '"Segoe UI Variable Text Light"', weight: 300 },
          { value: 'seg light', label: 'Segoe UI Light', css: '"Segoe UI Light"', weight: 300 },
          { value: 'seg semilight', label: 'Segoe UI Semilight', css: '"Segoe UI Semilight"', weight: 350 },
          { value: 'bahn light', label: 'Bahnschrift Light', css: '"Bahnschrift Light"', weight: 300 },
          { value: 'bahn semilight', label: 'Bahnschrift SemiLight', css: '"Bahnschrift SemiLight"', weight: 350 },
          { value: 'calibri light', label: 'Calibri Light', css: '"Calibri Light"', weight: 300 },
          { value: 'candara light', label: 'Candara Light', css: '"Candara Light"', weight: 300 },
          { value: 'corbel light', label: 'Corbel Light', css: '"Corbel Light"', weight: 300 },

          // --- обычные гротески ---
          { value: 'seg', label: 'Segoe UI', css: '"Segoe UI"', weight: 400 },
          { value: 'sev', label: 'Segoe UI Variable', css: '"Segoe UI Variable Display"', weight: 400 },
          { value: 'inter', label: 'Inter', css: '"Inter"', weight: 400 },
          { value: 'calibri', label: 'Calibri', css: 'Calibri', weight: 400 },
          { value: 'candara', label: 'Candara', css: 'Candara', weight: 400 },
          { value: 'corbel', label: 'Corbel', css: 'Corbel', weight: 400 },
          { value: 'trebuchet', label: 'Trebuchet MS', css: '"Trebuchet MS"', weight: 400 },
          { value: 'tahoma', label: 'Tahoma', css: 'Tahoma', weight: 400 },
          { value: 'verdana', label: 'Verdana', css: 'Verdana', weight: 400 },
          { value: 'bahn', label: 'Bahnschrift', css: 'Bahnschrift', weight: 400 },
          { value: 'gill', label: 'Gill Sans MT', css: '"Gill Sans MT"', weight: 400 },
          { value: 'century', label: 'Century Gothic', css: '"Century Gothic"', weight: 400 },
          { value: 'franklin', label: 'Franklin Gothic', css: '"Franklin Gothic Book"', weight: 400 },
          { value: 'yu', label: 'Yu Gothic UI', css: '"Yu Gothic UI"', weight: 400 },
          { value: 'leelawadee', label: 'Leelawadee UI', css: '"Leelawadee UI"', weight: 400 },

          // --- жирные ---
          { value: 'seg bold', label: 'Segoe UI Bold', css: '"Segoe UI"', weight: 700 },
          { value: 'seg black', label: 'Segoe UI Black', css: '"Segoe UI Black"', weight: 900 },
          { value: 'bahn semibold', label: 'Bahnschrift SemiBold', css: '"Bahnschrift SemiBold"', weight: 600 },
          { value: 'franklin heavy', label: 'Franklin Gothic Heavy', css: '"Franklin Gothic Heavy"', weight: 900 },
          { value: 'gill ultra', label: 'Gill Sans Ultra Bold', css: '"Gill Sans Ultra Bold"', weight: 900 },

          // --- узкие ---
          { value: 'bahn cond', label: 'Bahnschrift Condensed', css: '"Bahnschrift Condensed"', weight: 400 },
          { value: 'bahn light cond', label: 'Bahnschrift Light Condensed', css: '"Bahnschrift Light Condensed"', weight: 300 },
          { value: 'franklin cond', label: 'Franklin Gothic Condensed', css: '"Franklin Gothic Demi Cond"', weight: 400 },

          // --- курсив и рукописные ---
          { value: 'seg italic', label: 'Segoe UI Italic', css: '"Segoe UI"', weight: 400, style: 'italic' },
          { value: 'seg light italic', label: 'Segoe UI Light Italic', css: '"Segoe UI Light"', weight: 300, style: 'italic' },
          { value: 'segoe script', label: 'Segoe Script', css: '"Segoe Script"', weight: 400 },
          { value: 'segoe print', label: 'Segoe Print', css: '"Segoe Print"', weight: 400 },
          { value: 'eras light', label: 'Eras Light ITC', css: '"Eras Light ITC"', weight: 300 },

          // --- с засечками ---
          { value: 'georgia', label: 'Georgia', css: 'Georgia', weight: 400 },
          { value: 'cambria', label: 'Cambria', css: 'Cambria', weight: 400 },
          { value: 'palatino', label: 'Palatino Linotype', css: '"Palatino Linotype"', weight: 400 },
          { value: 'constantia', label: 'Constantia', css: 'Constantia', weight: 400 },
          { value: 'book antiqua', label: 'Book Antiqua', css: '"Book Antiqua"', weight: 400 },

          // --- моно ---
          { value: 'consolas', label: 'Consolas', css: 'Consolas', weight: 400 },
          { value: 'cascadia', label: 'Cascadia Mono', css: '"Cascadia Mono"', weight: 400 },
          { value: 'courier', label: 'Courier New', css: '"Courier New"', weight: 400 }
        ]
      },
      {
        key: 'fontStyle', type: 'select', label: 'Начертание', options: [
          { value: 'normal', label: 'Обычное' },
          { value: 'italic', label: 'Курсив' }
        ]
      }
    ]
  },
  {
    id: 'player', label: 'Плеер', items: [
      { key: 'playerOpacity', type: 'range', min: 0, max: 1, step: 0.05, label: 'Прозрачность плеера', unit: '%', scale: 100 },
      { key: 'playerBlur', type: 'range', min: 0, max: 40, step: 2, label: 'Размытие плеера', unit: ' px' },
      { key: 'hidePlayer', type: 'bool', label: 'Скрыть плеер', hint: 'Появится при наведении' }
    ]
  },
  {
    id: 'interface', label: 'Интерфейс', items: [
      { key: 'iconScale', type: 'range', min: 80, max: 130, step: 5, label: 'Размер иконок', unit: '%' },
      { key: 'rowGap', type: 'range', min: 0, max: 24, step: 2, label: 'Отступ между строками', unit: ' px' },
      { key: 'grayscale', type: 'range', min: 0, max: 1, step: 0.1, label: 'Обесцвечивание ОБОЕВ', unit: '%', scale: 100 },
      { key: 'sepia', type: 'range', min: 0, max: 1, step: 0.1, label: 'Сепия ОБОЕВ', unit: '%', scale: 100 },
      { key: 'invert', type: 'bool', label: 'Инверсия ОБОЕВ' },
      { key: 'hideScrollbars', type: 'bool', label: 'Скрыть полосы прокрутки' },
      { key: 'smoothScroll', type: 'bool', label: 'Плавная прокрутка' }
    ]
  },
  {
    id: 'misc', label: 'Прочее', items: [
      { key: 'hideSplash', type: 'bool', label: 'Прятать чёрный сплэш' },
      { key: 'textShadow', type: 'bool', label: 'Тень у текста' }
    ]
  },
  {
    id: 'vis', label: 'Визуализатор', items: [
      {
        key: 'captureMode', type: 'select', label: 'Захват звука',
        hint: 'Система — всё, что играет на ПК. Музыка — только плеер Яндекс Музыки.',
        options: [
          { value: 'off', label: 'Выключен' },
          { value: 'system', label: 'Системный звук (весь ПК)' },
          { value: 'app', label: 'Только Яндекс Музыка' }
        ]
      },
      { type: 'visstatus' },
      { type: 'styles' },
      {
        key: 'barsVariant', type: 'select', label: 'Вид Audio Bars',
        options: [
          { value: 'classic', label: 'Classic' },
          { value: 'mirrored', label: 'Mirrored' },
          { value: 'rounded', label: 'Rounded' }
        ]
      },
      {
        key: 'colorMode', type: 'select', label: 'Цвет',
        options: [
          { value: 'palette', label: 'Палитра (пресеты)' },
          { value: 'auto', label: 'Авто из музыки' },
          { value: 'custom', label: 'Свой цвет (hex)' }
        ]
      },
      {
        key: 'paletteIndex', type: 'select', label: 'Палитра',
        options: (visualizer ? visualizer.PALETTES : ['Яндекс', 'Неон', 'Огонь', 'Лёд', 'Закат', 'Кислота', 'Радуга', 'Моно'])
          .map((n, i) => ({ value: i, label: n }))
      },
      { key: 'customColor', type: 'color', label: 'Свой цвет' },
      { key: 'thickness', type: 'range', min: 1, max: 50, step: 1, label: 'Толщина', unit: ' px' },
      { key: 'sensitivity', type: 'range', min: 1, max: 100, step: 1, label: 'Чувствительность', unit: '%' },
      { key: 'smoothing', type: 'range', min: 0, max: 100, step: 1, label: 'Сглаживание', unit: '%' },
      { key: 'speed', type: 'range', min: 0.1, max: 3, step: 0.1, label: 'Скорость', unit: 'x' },
      { key: 'decay', type: 'range', min: 0, max: 100, step: 1, label: 'Затухание', unit: '%' },
      { key: 'reflection', type: 'bool', label: 'Отражение' },
      {
        key: 'position', type: 'select', label: 'Положение',
        options: [
          { value: 'top', label: 'Верх' },
          { value: 'center', label: 'Центр' },
          { value: 'bottom', label: 'Низ' },
          { value: 'custom', label: 'Свои координаты' }
        ]
      },
      { key: 'posX', type: 'range', min: 0, max: 100, step: 1, label: 'Положение X', unit: '%' },
      { key: 'posY', type: 'range', min: 0, max: 100, step: 1, label: 'Положение Y', unit: '%' },
      { key: 'size', type: 'range', min: 10, max: 200, step: 1, label: 'Размер', unit: '%' },
      { key: 'opacity', type: 'range', min: 0, max: 100, step: 1, label: 'Прозрачность', unit: '%' },
      { key: 'rotation', type: 'range', min: 0, max: 360, step: 1, label: 'Поворот', unit: '°' },
      { key: 'visualBlur', type: 'range', min: 0, max: 40, step: 1, label: 'Размытие', unit: ' px' },
      {
        key: 'layerMode', type: 'select', label: 'Слой',
        options: [
          { value: 'over', label: 'Поверх обоев (под интерфейсом)' },
          { value: 'instead', label: 'Вместо обоев' }
        ]
      }
    ]
  },
  {
    id: 'we', label: 'Сцены WE', items: [
      { type: 'we' }
    ]
  },
  {
    id: 'scene', label: 'Сцена', items: [
      { type: 'sceneprops' },
      { action: 'scene-reset', label: 'Сбросить настройки сцены' },
      { key: 'sceneParallax', type: 'range', min: 0, max: 200, step: 5, label: 'Параллакс от мыши', unit: '%' },
      { key: 'sceneZoom', type: 'range', min: 80, max: 140, step: 5, label: 'Масштаб сцены', unit: '%' },
      { key: 'sceneOpacity', type: 'range', min: 10, max: 100, step: 5, label: 'Яркость слоёв', unit: '%' },
      { key: 'sceneSound', type: 'range', min: 0, max: 100, step: 5, label: 'Звук сцены', unit: '%' },
      { key: 'sceneParticles', type: 'bool', label: 'Частицы сцены' }
    ]
  }
];

const KEYS = [];
for (const t of TABS) for (const it of t.items) if (it.key) KEYS.push(it.key);
for (const k of VIS_STYLE_KEYS) KEYS.push('vis_' + k);

function readSettings() {
  const out = { ...DEFAULTS };
  try {
    const raw = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8').replace(/^\uFEFF/, ''));
    for (const k of KEYS) if (raw[k] !== undefined) out[k] = raw[k];
  } catch {}
  return out;
}

function writeSettings(obj) {
  const clean = { ...DEFAULTS };
  for (const k of KEYS) if (obj && obj[k] !== undefined) clean[k] = obj[k];
  fs.mkdirSync(MOD_DIR, { recursive: true });
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(clean, null, 2));
  return clean;
}

// ---------- Применение настроек к странице ----------
function applyToDom(s) {
  const video = document.getElementById('ym-live-wallpaper');
  if (video) {
    // Все визуальные фильтры — ТОЛЬКО на видео. На <html> вешать нельзя:
    // это ломает цвет иконок и рисует чёрный вырез вместо сплэша.
    video.style.filter = [
      `brightness(${(1 - Number(s.dim)).toFixed(2)})`,
      `saturate(${Number(s.saturation)})`,
      `contrast(${Number(s.contrast)})`,
      `brightness(${Number(s.brightness)})`,
      Number(s.grayscale) > 0 ? `grayscale(${Number(s.grayscale)})` : '',
      Number(s.sepia) > 0 ? `sepia(${Number(s.sepia)})` : '',
      s.invert ? 'invert(1) hue-rotate(180deg)' : ''
    ].filter(Boolean).join(' ');
  }

  const root = document.documentElement;
  root.classList.toggle('ymwp-text-shadow', !!s.textShadow);

  root.classList.toggle('ymwp-compact-sidebar', !!s.sidebarCompact);
  root.classList.toggle('ymwp-hide-sidebar', !!s.hideSidebar);
  root.classList.toggle('ymwp-hide-player', !!s.hidePlayer);
  root.classList.toggle('ymwp-hide-covers', !!s.hideCovers);
  root.classList.toggle('ymwp-hide-account', !!s.hideAccount);
  root.classList.toggle('ymwp-hide-main', !!s.hideMainContent);

  // Гарнитура: css/вес/стиль берём из выбранной опции fontselect
  let family = '', optWeight = '', optStyle = '';
  const fontDef = findItem('fontFamily');
  if (fontDef && fontDef.options) {
    const opt = fontDef.options.find(o => o.value === s.fontFamily);
    if (opt) {
      family = opt.css || '';
      optWeight = opt.weight ? String(opt.weight) : '';
      optStyle = opt.style || '';
    }
  }
  // Итоговый вес/стиль: если у шрифта свой (например Segoe UI Black = 900),
  // используем его, иначе — значение из слайдеров.
  const finalWeight = Number(s.fontWeight);
  const finalStyle = s.fontStyle === 'italic' ? 'italic' : 'normal';
  const useOptWeight = optWeight && finalWeight === 400; // слайдер не трогали
  const weightCss = useOptWeight ? optWeight : String(finalWeight);
  const styleCss = optStyle || finalStyle;

  let st = document.getElementById('ymwp-settings-vars');
  if (!st) {
    st = document.createElement('style');
    st.id = 'ymwp-settings-vars';
    document.head.appendChild(st);
  }

  // Виньетка и зерно — отдельные слои над видео, но под интерфейсом
  let ov = document.getElementById('ymwp-overlay-layers');
  if (!ov) {
    ov = document.createElement('div');
    ov.id = 'ymwp-overlay-layers';
    ov.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:0;';
    document.body.appendChild(ov);
  }
  const vig = Number(s.vignette);
  const grain = Number(s.grain);
  ov.innerHTML =
    (vig > 0 ? `<div style="position:absolute;inset:0;background:radial-gradient(ellipse at center, transparent 35%, rgba(0,0,0,${vig}) 100%);"></div>` : '') +
    (grain > 0 ? `<div style="position:absolute;inset:0;opacity:${grain};background-image:url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%22120%22 height=%22120%22><filter id=%22n%22><feTurbulence type=%22fractalNoise%22 baseFrequency=%220.8%22/></filter><rect width=%22120%22 height=%22120%22 filter=%22url(%23n)%22 opacity=%220.5%22/></svg>');"></div>` : '');

  st.textContent = `
/* --- панели: заливка и размытие ТОЛЬКО если выкручены ---
   ВАЖНО: backdrop-filter даже с нулевыми значениями создаёт stacking
   context. Из-за этого цветные иконки Яндекса становились белыми.
   Поэтому правило вообще не выводится, пока пользователь не включил
   прозрачность/размытие панелей. */
${Number(s.panelOpacity) > 0 || Number(s.panelBlur) > 0 ? `
aside[class*="Navbar_root"]{
  background-color:rgba(10,12,16,${Number(s.panelOpacity)}) !important;
  ${Number(s.panelBlur) > 0 ? `backdrop-filter:blur(${Number(s.panelBlur)}px) saturate(120%);
  -webkit-backdrop-filter:blur(${Number(s.panelBlur)}px) saturate(120%);` : ''}
}` : ''}
${Number(s.playerOpacity) > 0 || Number(s.playerBlur) > 0 ? `
[class*="VibePlayerBar_root"],
[class*="PlayerBar_root"]{
  background-color:rgba(8,10,14,${Number(s.playerOpacity)}) !important;
  ${Number(s.playerBlur) > 0 ? `backdrop-filter:blur(${Number(s.playerBlur)}px) saturate(125%);
  -webkit-backdrop-filter:blur(${Number(s.playerBlur)}px) saturate(125%);` : ''}
}` : ''}
/* --- скругление карточек --- */
[class*="Card_root"]:not([class*="CardTitle"]),
[class*="EntityCard_root"]{
  border-radius:${Number(s.radius)}px;
}
/* --- масштаб и типографика --- */
html{ zoom:${(Number(s.uiScale) / 100).toFixed(2)}; }
html{ font-size:calc(16px * ${(Number(s.fontScale) / 100).toFixed(2)}); }
${family ? `
/* Применяем шрифт ко всему интерфейсу. Яндекс задаёт шрифты через свои
   правила и CSS-переменные, поэтому перекрываем и переменные, и свойства. */
:root{
  --ym-font-family:${family};
  --ym-font-family-text:${family};
}
body, body *, body *::before, body *::after{
  font-family:${family} !important;
  font-weight:${weightCss} !important;
  font-style:${styleCss} !important;
  letter-spacing:${Number(s.letterSpacing)}px !important;
}
/* Исключаем иконки: у них шрифт-глиф, смена ломает отображение */
[class*="Icon"] svg, svg, [class*="icon"]{
  font-family:inherit;
}
` : `
body, body *{
  font-weight:${weightCss} !important;
  font-style:${styleCss} !important;
  letter-spacing:${Number(s.letterSpacing)}px;
}
`}
/* --- компактный сайдбар: оставляем Поиск, Моя волна, плейлисты --- */
.ymwp-compact-sidebar [class*="NavbarDesktop_navigation"] li{ display:none; }
.ymwp-compact-sidebar [class*="NavbarDesktop_navigation"] li:nth-child(1),
.ymwp-compact-sidebar [class*="NavbarDesktop_navigation"] li:nth-child(2){ display:block; }
.ymwp-compact-sidebar [class*="PinsList_root"]{ display:block; }
/* --- скрыть сайдбар, показывать при наведении --- */
.ymwp-hide-sidebar aside[class*="Navbar_root"]{ opacity:0; transition:opacity .18s; }
.ymwp-hide-sidebar aside[class*="Navbar_root"]:hover{ opacity:1; }
/* --- скрыть плеер, показать при наведении --- */
.ymwp-hide-player [class*="VibePlayerBar_root"]{ opacity:0; transition:opacity .18s; }
.ymwp-hide-player [class*="VibePlayerBar_root"]:hover{ opacity:1; }
/* --- без обложек --- */
.ymwp-hide-covers [class*="Card_cover"],
.ymwp-hide-covers [class*="EntityCard_image"],
.ymwp-hide-covers [class*="CardImage"]{ display:none !important; }
/* --- убрать плашку аккаунта внизу сайдбара ---
   Классы Яндекса обфусцированы, поэтому ловим по нескольким признакам:
   UserProfile, Account, Footer, PinsList в конце навбара. */
.ymwp-hide-account [class*="UserProfile"],
.ymwp-hide-account [class*="Account"],
.ymwp-hide-account [class*="NavbarDesktop_user"],
.ymwp-hide-account [class*="NavbarDesktop_account"],
.ymwp-hide-account [class*="NavbarDesktop_bottom"],
.ymwp-hide-account [class*="NavbarDesktop_footer"],
.ymwp-hide-account [class*="UserInfo"],
.ymwp-hide-account [class*="ProfileCard"]{
  display:none !important;
}
/* --- тень текста --- */
.ymwp-text-shadow h1,.ymwp-text-shadow h2,.ymwp-text-shadow h3{
  text-shadow:0 1px 3px rgba(0,0,0,.55);
}


/* Настройка прозрачности текста — только для текстовых узлов.
   Раньше правило красило ВСЕ элементы через body *,
   из-за чего SVG-иконки (рисуются currentColor) становились белыми. */
${Number(s.textOpacity) < 100 ? `
h1,h2,h3,h4,h5,h6,p,span,a,button,li,label,div[class*="Text"]{
  color:rgba(255,255,255,${(Number(s.textOpacity) / 100).toFixed(2)}) !important;
}
` : ''}
[class*="Card_root"],[class*="EntityCard_root"]{ margin-bottom:${Number(s.rowGap)}px; }
${s.hideScrollbars ? '::-webkit-scrollbar{display:none !important;} html{scrollbar-width:none;}' : ''}
${s.smoothScroll ? 'html,body{scroll-behavior:smooth;}' : ''}
/* --- размер иконок --- */
[class*="Icon"]{ transform:scale(${(Number(s.iconScale) / 100).toFixed(2)}); }
/* --- сплэш-скрин --- */
${s.hideSplash ? `
[class*="SplashScreen"]{background:transparent !important;background-color:transparent !important;background-image:none !important;backdrop-filter:none !important;}
[class*="SplashScreen"] *{background:transparent !important;background-image:none !important;}
[class*="SplashScreen"]::before,[class*="SplashScreen"]::after{display:none !important;}
` : ''}
/* Корневой контейнер не должен рисовать чёрный градиент */
[class*="CommonLayout_root"],
[class*="DefaultLayout_root"]{
  background-color:transparent !important;
  background-image:none !important;
}
`;
  // Прячем карусель «Моя волна» точечно через JS.
  // Скрытие вынесено в hideCarousel() и дополнительно вызывается по
  // MutationObserver: SPA Яндекса пересоздаёт DOM при навигации, и без
  // повторного применения карусель возвращалась при переходе назад.
  try {
    hideCarousel(s.hideMainContent);
  } catch (e) { logstep('carousel hide failed: ' + e.message); }

  // --- визуализатор и сцена Wallpaper Engine ---
  try { if (wescene) wescene.applySettings(s); } catch (e) { logstep('wescene apply: ' + e.message); }
  try { if (visualizer) visualizer.applySettings(Object.assign({}, s, sceneAudioOverlay)); } catch (e) { logstep('visualizer apply: ' + e.message); }
  scheduleSceneAudioSync();

  logstep('applyToDom ok');
}

// Скрывает/показывает карусель. Проверяет, что элемент на главной:
// ищет предка с классом MainPage — на других страницах VibePage тоже
// встречается, поэтому одного класса недостаточно.
function hideCarousel(hide) {
  const isOnMainPage = (el) => {
    let n = el;
    while (n && n !== document.body) {
      if (n.className && typeof n.className === 'string' && /MainPage/.test(n.className)) return true;
      n = n.parentElement;
    }
    return false;
  };

  // Скрываем ТОЛЬКО саму карусель (WheelDesktop + её анимацию).
  // VibePage_root сюда НЕ входит: это корень всей страницы «Моя волна»,
  // вместе с ним скрывался и плеер VibePlayerBar.
  const candidates = document.querySelectorAll(
    '[class*="WheelDesktop"], [class*="VibeWidgetAnimation"]'
  );

  let hidden = 0;
  for (const el of candidates) {
    if (hide && isOnMainPage(el)) {
      el.style.setProperty('visibility', 'hidden', 'important');
      el.style.setProperty('opacity', '0', 'important');
      el.style.setProperty('pointer-events', 'none', 'important');
      hidden++;
    } else {
      el.style.removeProperty('visibility');
      el.style.removeProperty('opacity');
      el.style.removeProperty('pointer-events');
    }
  }
  return { hidden, total: candidates.length };
}

// ---------- Разметка ----------
function buildHtml(s, activeTab) {
  const tabBtns = TABS.map(t =>
    `<button class="ymwp-tab${t.id === activeTab ? ' is-active' : ''}" data-tab="${t.id}">${t.label}</button>`
  ).join('');

  const tab = TABS.find(t => t.id === activeTab) || TABS[0];
  const rows = tab.items.map(it => {
    if (it.action) {
      return `<button class="ymwp-pick" data-action="${it.action}">${it.label}</button>`;
    }
    if (it.type === 'visstatus') {
      return `<div class="ymwp-row ympw-status-row">
        <div class="ymwp-label">Состояние захвата</div>
        <div class="ymwp-status" data-visstatus>—</div>
        <button class="ymwp-mini" data-action="vis-test">Проверить звук</button>
      </div>`;
    }
    if (it.type === 'styles') {
      const items = (visualizer ? visualizer.STYLES : [
        { key: 'bars', label: 'Audio Bars' }, { key: 'lateral', label: 'Lateral Stereo' },
        { key: 'splash', label: 'Splash' }, { key: 'waves', label: 'Waves' },
        { key: 'particles', label: 'Particles' }, { key: 'radial', label: 'Radial' },
        { key: 'rings', label: 'Rings' }, { key: 'barsBottom', label: 'Bars Bottom' },
        { key: 'grid', label: 'Grid' }, { key: 'spectrumCircle', label: 'Spectrum Circle' }
      ]).map(st => `<label class="ymwp-chip${s['vis_' + st.key] ? ' is-on' : ''}">
          <input type="checkbox" data-key="vis_${st.key}" data-type="bool" ${s['vis_' + st.key] ? 'checked' : ''}>
          <span>${st.label}</span>
        </label>`).join('');
      return `<div class="ymwp-row ympw-styles-row">
        <div class="ymwp-row-top"><span>Стили (можно все сразу)</span><output>10</output></div>
        <div class="ymwp-chips">${items}</div>
      </div>`;
    }
    if (it.type === 'color') {
      const val = /^#[0-9a-f]{3,8}$/i.test(String(s[it.key])) ? String(s[it.key]) : '#ffcc00';
      return `<div class="ymwp-row ympw-toggle-row">
        <div class="ymwp-label">${it.label}</div>
        <div class="ymwp-color-wrap">
          <input type="color" data-key="${it.key}" data-type="color" value="${val}">
          <input type="text" class="ymwp-hex" data-key="${it.key}" data-type="text" value="${val}" maxlength="7">
        </div>
      </div>`;
    }
    if (it.type === 'sceneprops') {
      return `<div class="ymwp-sceneprops" data-sceneprops>
        <div class="ymwp-we-info">Смотрю настройки активной сцены…</div>
      </div>`;
    }
    if (it.type === 'we') {
      return `<div class="ymwp-we" data-welist>
        <div class="ymwp-we-head">
          <button class="ymwp-pick" data-action="we-refresh">Найти обои Wallpaper Engine</button>
          <button class="ymwp-mini" data-action="we-import-path">Импорт из .pkg / папки…</button>
        </div>
        <div class="ymwp-we-body"><div class="ymwp-we-info">Нажмите «Найти обои» — покажу установленные обои из Steam Workshop.</div></div>
      </div>`;
    }
    if (it.type === 'range') {
      const shown = it.scale ? Math.round(Number(s[it.key]) * it.scale) : s[it.key];
      return `<div class="ymwp-row">
        <div class="ymwp-row-top"><span>${it.label}</span><output>${shown}${it.unit || ''}</output></div>
        ${it.hint ? `<div class="ymwp-hint">${it.hint}</div>` : ''}
        <input type="range" data-key="${it.key}" data-type="range"
               min="${it.min}" max="${it.max}" step="${it.step}" value="${s[it.key]}">
      </div>`;
    }
    if (it.type === 'bool') {
      return `<label class="ymwp-row ympw-toggle-row">
        <div class="ymwp-label">${it.label}</div>
        <span class="ymwp-switch"><input type="checkbox" data-key="${it.key}" data-type="bool" ${s[it.key] ? 'checked' : ''}><span></span></span>
      </label>`;
    }
    if (it.type === 'fontselect') {
      // Кастомный список: нативный <select> на Windows рисует БЕЛЫЙ список,
      // который не стилизуется. Каждый пункт показывается СВОИМ шрифтом
      // на реальном тексте — видно, как будет выглядеть интерфейс.
      const cur = it.options.find(o => o.value === s[it.key]) || it.options[0];
      const curCss = cur.css ? `font-family:${cur.css};` : '';
      const curW = cur.weight ? `font-weight:${cur.weight};` : '';
      const curI = cur.style ? `font-style:${cur.style};` : '';

      const items = it.options.map(o => {
        const css = o.css ? `font-family:${o.css};` : '';
        const w = o.weight ? `font-weight:${o.weight};` : '';
        const st = o.style ? `font-style:${o.style};` : '';
        const active = o.value === s[it.key] ? ' is-active' : '';
        // Для "по умолчанию" превью системным шрифтом
        return `<button class="ymwp-font-item${active}" data-fontpick="${it.key}:${o.value}">
          <span class="ymwp-fi-main" style="${css}${w}${st}">Моя волна</span>
          <span class="ymwp-fi-sub" style="${css}${w}${st}">АаБбВвГг 0123</span>
          <span class="ymwp-fi-name">${o.label}</span>
        </button>`;
      }).join('');

      return `<div class="ymwp-row ympw-font-row">
        <div class="ymwp-label">${it.label}</div>
        <button class="ymwp-font-btn" data-fontopen="${it.key}" style="${curCss}${curW}${curI}">
          <span class="ymwp-fb-text">Моя волна · АаБб</span>
          <span class="ymwp-caret">▾</span>
        </button>
        <div class="ymwp-font-list" data-fontlist="${it.key}" style="display:none">${items}</div>
      </div>`;
    }
    if (it.type === 'select') {
      const opts = it.options.map(o =>
        `<option value="${o.value}"${String(s[it.key]) === String(o.value) ? ' selected' : ''}>${o.label}</option>`
      ).join('');
      return `<div class="ymwp-row">
        <div class="ymwp-label">${it.label}</div>
        ${it.hint ? `<div class="ymwp-hint">${it.hint}</div>` : ''}
        <select class="ymwp-select" data-key="${it.key}" data-type="select">${opts}</select>
      </div>`;
    }
    return '';
  }).join('');

  return `
<div class="ymwp-overlay" id="ymwp-overlay">
  <div class="ymwp-panel" role="dialog">
    <header>
      <div>
        <div class="ymwp-title">Настройки обоев</div>
        <div class="ymwp-ver">YM Live Wallpaper</div>
      </div>
      <button class="ymwp-x" data-action="close">✕</button>
    </header>
    <nav class="ymwp-tabs">${tabBtns}</nav>
    <div class="ymwp-body">${rows}</div>
    <footer>
      <button class="ymwp-btn ghost" data-action="reset">Сбросить</button>
      <button class="ymwp-btn" data-action="close">Готово</button>
    </footer>
  </div>
</div>`;
}

const PANEL_CSS = `
#ymwp-overlay{position:fixed;inset:0;z-index:2147483000;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.35);backdrop-filter:blur(6px);font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
#ymwp-overlay.open{display:flex}
.ymwp-panel{width:min(520px,95vw);max-height:82vh;display:flex;flex-direction:column;background:rgba(18,20,26,.94);backdrop-filter:blur(30px) saturate(130%);border:1px solid rgba(255,255,255,.1);border-radius:20px;box-shadow:0 30px 80px rgba(0,0,0,.55);color:#fff;overflow:hidden}
.ymwp-panel header{display:flex;justify-content:space-between;align-items:flex-start;padding:18px 20px 14px}
.ymwp-title{font-size:17px;font-weight:700}
.ymwp-ver{font-size:11px;opacity:.4;margin-top:2px}
.ymwp-x{background:rgba(255,255,255,.08);border:0;color:#fff;width:30px;height:30px;border-radius:9px;cursor:pointer;font-size:14px}
.ymwp-x:hover{background:rgba(255,255,255,.16)}
.ymwp-tabs{display:flex;gap:4px;padding:0 16px 12px;flex-wrap:wrap}
.ymwp-tab{background:transparent;border:0;color:rgba(255,255,255,.55);cursor:pointer;font-size:12.5px;padding:7px 12px;border-radius:9px;font-family:inherit}
.ymwp-tab:hover{background:rgba(255,255,255,.07);color:#fff}
.ymwp-tab.is-active{background:rgba(255,255,255,.13);color:#fff;font-weight:600}
.ymwp-body{padding:4px 20px 14px;overflow-y:auto;flex:1}
.ymwp-row{padding:11px 0;border-top:1px solid rgba(255,255,255,.06)}
.ymwp-row:first-child{border-top:0}
.ymwp-row-top{display:flex;justify-content:space-between;font-size:13.5px;margin-bottom:7px}
.ymwp-row-top output{opacity:.55;font-variant-numeric:tabular-nums;font-size:12.5px}
.ymwp-row input[type=range]{width:100%;accent-color:#ffcc00;cursor:pointer}
.ymwp-toggle-row{display:flex;justify-content:space-between;align-items:center;gap:14px}
.ymwp-label{font-size:13.5px}
.ymwp-switch{position:relative;width:40px;height:23px;flex-shrink:0}
.ymwp-switch input{opacity:0;width:0;height:0}
.ymwp-switch span{position:absolute;inset:0;background:rgba(255,255,255,.14);border-radius:999px;cursor:pointer;transition:background-color .16s}
.ymwp-switch span::before{content:'';position:absolute;left:3px;top:3px;width:17px;height:17px;border-radius:50%;background:#fff;transition:transform .16s}
.ymwp-switch input:checked + span{background:#ffcc00}
.ymwp-switch input:checked + span::before{transform:translateX(17px)}
.ymwp-select{width:100%;margin-top:6px;background:rgba(255,255,255,.08);color:#fff;border:1px solid rgba(255,255,255,.12);border-radius:9px;padding:8px 10px;font-size:13px;font-family:inherit}
.ymwp-pick{width:100%;margin:10px 0;background:rgba(255,255,255,.1);color:#fff;border:0;padding:11px;border-radius:11px;font-size:13.5px;cursor:pointer;font-family:inherit;font-weight:500}
.ymwp-pick:hover{background:rgba(255,255,255,.18)}
.ymwp-panel footer{display:flex;gap:10px;justify-content:flex-end;padding:14px 20px 18px;border-top:1px solid rgba(255,255,255,.07)}
.ymwp-btn{background:#ffcc00;color:#111;border:0;padding:9px 18px;border-radius:10px;font-size:13px;font-weight:600;cursor:pointer;font-family:inherit}
.ymwp-btn:hover{filter:brightness(1.08)}
.ymwp-btn.ghost{background:rgba(255,255,255,.08);color:#fff}
.ymwp-btn.ghost:hover{background:rgba(255,255,255,.15)}
/* кастомный список шрифтов — нативный <select> на Windows даёт белый дропдаун */
.ymwp-font-btn{width:100%;margin-top:6px;display:flex;justify-content:space-between;align-items:center;
  background:rgba(255,255,255,.08);color:#fff;border:1px solid rgba(255,255,255,.12);
  border-radius:9px;padding:11px 14px;font-size:16px;cursor:pointer;font-family:inherit}
.ymwp-font-btn:hover{background:rgba(255,255,255,.14)}
.ymwp-fb-text{font-size:16px}
.ymwp-caret{opacity:.5;font-size:11px;margin-left:8px}
/* список: высокий, прокручивается, каждый пункт — превью своего шрифта */
.ymwp-font-list{margin-top:6px;max-height:420px;overflow-y:auto;
  background:rgba(12,14,18,.98);border:1px solid rgba(255,255,255,.12);border-radius:12px;padding:6px}
.ymwp-font-list::-webkit-scrollbar{width:8px}
.ymwp-font-list::-webkit-scrollbar-thumb{background:rgba(255,255,255,.2);border-radius:4px}
.ymwp-font-item{display:grid;grid-template-columns:1fr;gap:1px;width:100%;
  background:transparent;border:0;color:#fff;text-align:left;
  padding:10px 12px;border-radius:9px;cursor:pointer;margin-bottom:2px;
  border-left:2px solid transparent}
.ymwp-font-item:hover{background:rgba(255,255,255,.1)}
.ymwp-font-item.is-active{background:rgba(255,204,0,.15);border-left-color:#ffcc00}
.ymwp-fi-main{font-size:22px;line-height:1.15;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ymwp-fi-sub{font-size:13px;opacity:.55;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ymwp-fi-name{font-size:10.5px;opacity:.4;display:block;margin-top:3px;
  font-family:system-ui,sans-serif;letter-spacing:.02em;text-transform:uppercase}
/* плавающая кнопка настроек в сайдбаре.
   ВАЖНО: все свойства с !important. Причина бага «первый запуск — белая
   шестерёнка»: Яндекс Музыка сразу после загрузки применяет свои правила
   (в т.ч. для кнопок и SVG: color/fill/stroke), и они перебивали наши
   стили до первого клика. Клик вызывал перерисовку DOM и стиль
   восстанавливался. !important фиксирует вид с первого кадра. */
#ymwp-gear{
  position:fixed;
  z-index:999999 !important;
  width:28px;height:28px;border-radius:8px;
  display:flex;align-items:center;justify-content:center;
  background:rgba(255,255,255,.07) !important;
  background-image:none !important;
  border:1px solid rgba(255,255,255,.1) !important;
  color:rgba(255,255,255,.65) !important;
  box-shadow:none !important;
  cursor:pointer;padding:0;
  opacity:1 !important;
  transition:background-color .15s, color .15s, transform .15s;
}
#ymwp-gear:hover{
  background:rgba(255,255,255,.16) !important;
  color:#fff !important;
  transform:rotate(25deg);
}
#ymwp-gear svg{
  stroke:currentColor !important;
  fill:none !important;
  color:inherit !important;
}
#ymwp-gear svg *{
  stroke:currentColor !important;
  fill:none !important;
}
/* ---------- вкладка «Визуализатор» ---------- */
.ymwp-hint{font-size:11px;opacity:.5;margin:-2px 0 6px;line-height:1.35}
.ymwp-status{font-size:12px;opacity:.75;padding:6px 0}
.ymwp-mini{background:rgba(255,255,255,.1);color:#fff;border:0;padding:6px 11px;border-radius:8px;
  font-size:12px;font-family:inherit;cursor:pointer;white-space:nowrap}
.ymwp-mini:hover{background:rgba(255,255,255,.2)}
.ymwp-mini:disabled{opacity:.5;cursor:default}
.ymwp-mini.is-primary{background:#ffcc00;color:#111;font-weight:600}
.ymwp-mini.is-primary:hover{filter:brightness(1.08);background:#ffcc00}
.ymwp-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}
.ymwp-chip{display:inline-flex;align-items:center;gap:5px;padding:6px 9px;border-radius:9px;
  background:rgba(255,255,255,.07);font-size:11.5px;cursor:pointer;border:1px solid transparent;user-select:none}
.ymwp-chip input{display:none}
.ymwp-chip.is-on{background:rgba(255,204,0,.18);border-color:rgba(255,204,0,.5);color:#fff}
.ymwp-color-wrap{display:flex;align-items:center;gap:8px}
.ymwp-color-wrap input[type=color]{width:34px;height:26px;border:0;background:none;padding:0;cursor:pointer}
.ymwp-hex{width:82px;background:rgba(255,255,255,.08);color:#fff;border:1px solid rgba(255,255,255,.12);
  border-radius:8px;padding:5px 8px;font-size:12px;font-family:ui-monospace,Consolas,monospace}
/* ---------- вкладка «Сцены WE» ---------- */
.ymwp-we-head{display:flex;gap:8px;margin:6px 0 10px;flex-wrap:wrap}
.ymwp-we-head .ymwp-pick{margin:0;flex:1;min-width:180px}
.ymwp-we-search{display:flex;gap:8px;align-items:center;margin-bottom:10px;flex-wrap:wrap}
.ymwp-search-input{flex:1;min-width:140px;background:rgba(255,255,255,.08);color:#fff;
  border:1px solid rgba(255,255,255,.12);border-radius:9px;padding:8px 11px;font-size:12.5px;font-family:inherit}
.ymwp-we-tabs{display:flex;gap:4px}
.ymwp-we-tabs .ymwp-tab{padding:6px 9px;font-size:11.5px}
.ymwp-we-section{margin-bottom:14px}
.ymwp-we-sect-title{font-size:11px;text-transform:uppercase;letter-spacing:.06em;opacity:.45;margin:8px 0 8px}
.ymwp-we-card{display:flex;align-items:center;gap:10px;padding:7px;border-radius:11px;
  background:rgba(255,255,255,.045);margin-bottom:6px}
.ymwp-we-card:hover{background:rgba(255,255,255,.08)}
.ymwp-thumb{width:74px;height:42px;object-fit:cover;border-radius:7px;flex-shrink:0;background:#000}
.ymwp-thumb-empty{display:flex;align-items:center;justify-content:center;font-size:11px;opacity:.5;
  background:rgba(255,255,255,.08)}
.ymwp-we-meta{flex:1;min-width:0}
.ymwp-we-title{font-size:12.5px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ymwp-we-sub{font-size:10.5px;opacity:.5;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ymwp-we-actions{display:flex;gap:5px;flex-shrink:0;flex-direction:column}
.ymwp-badge{font-size:9.5px;text-transform:uppercase;letter-spacing:.04em;padding:1px 5px;border-radius:5px;
  background:rgba(255,255,255,.12)}
.ymwp-badge.is-on{background:rgba(52,199,89,.28)}
.ymwp-badge.is-off{background:rgba(255,59,48,.28)}
.ymwp-we-info{font-size:11.5px;opacity:.6;line-height:1.4;padding:6px 2px}
.ymwp-we-note{margin-top:6px;padding:9px 10px;background:rgba(255,255,255,.04);border-radius:10px;opacity:.55}
.ymwp-we-nsfw{display:flex;align-items:center;gap:9px;font-size:12px;opacity:.8;margin:2px 0 10px;cursor:pointer;user-select:none}
.ymwp-we-libs{font-size:10px;opacity:.45;line-height:1.35;word-break:break-all}
.ymwp-badge.is-nsfw{background:rgba(255,59,48,.35)}
.ymwp-we-card.is-missing{opacity:.55}
.ymwp-we-hidden18{display:flex;align-items:center;gap:8px;padding:7px 10px;margin:6px 0;
  background:rgba(255,204,0,.1);border:1px solid rgba(255,204,0,.25);border-radius:9px;font-size:11.5px}
.ymwp-we-results{min-height:60px}
.ymwp-pager{display:flex;align-items:center;gap:4px;flex-wrap:wrap;padding:10px 2px 4px}
.ymwp-page{min-width:28px;height:28px;padding:0 7px;border-radius:8px;border:0;cursor:pointer;
  background:rgba(255,255,255,.08);color:#fff;font-size:12px;font-family:inherit}
.ymwp-page:hover:not(:disabled){background:rgba(255,255,255,.18)}
.ymwp-page.is-active{background:#ffcc00;color:#111;font-weight:600}
.ymwp-page:disabled{opacity:.3;cursor:default}
.ymwp-page-sep{opacity:.4;padding:0 2px;font-size:12px}
.ymwp-pager-info{margin-left:auto;font-size:11px;opacity:.5;white-space:nowrap}
/* ---------- настройки активной сцены ---------- */
.ymwp-sp-title{font-size:12px;font-weight:600;opacity:.85;margin:12px 0 4px;
  padding-bottom:6px;border-bottom:1px solid rgba(255,255,255,.08)}
.ymwp-sp-group{font-size:11px;text-transform:uppercase;letter-spacing:.06em;opacity:.45;
  margin:14px 0 4px}
.ymwp-sp-text{width:100%;background:rgba(255,255,255,.08);color:#fff;border:1px solid rgba(255,255,255,.12);
  border-radius:9px;padding:8px 10px;font-size:12.5px;font-family:inherit;margin-top:6px}
.ymwp-row.is-disabled{opacity:.55}
#ymwp-toast{position:fixed;left:50%;bottom:38px;transform:translate(-50%,20px);z-index:2147483600;
  background:rgba(20,22,28,.96);color:#fff;border:1px solid rgba(255,255,255,.14);
  padding:11px 18px;border-radius:12px;font-size:13px;font-family:system-ui,"Segoe UI",sans-serif;
  box-shadow:0 16px 40px rgba(0,0,0,.5);opacity:0;pointer-events:none;transition:opacity .2s,transform .2s}
#ymwp-toast.show{opacity:1;transform:translate(-50%,0)}
`;

// ---------- Монтаж ----------
let mounted = false;
let currentTab = 'wallpaper';

function findItem(key) {
  for (const t of TABS) for (const it of t.items) if (it.key === key) return it;
  return null;
}

function renderInto(holder) {
  // Сохраняем состояние «открыта», иначе после смены вкладки createElement
  // создаёт overlay без класса .open и панель мгновенно прячется.
  const prev = document.getElementById('ymwp-overlay');
  const wasOpen = !!(prev && prev.classList.contains('open'));
  holder.innerHTML = buildHtml(readSettings(), currentTab);
  if (wasOpen) {
    const ov = document.getElementById('ymwp-overlay');
    if (ov) ov.classList.add('open');
  }
}

// Перерисовать, сохранив открытое состояние (для кликов внутри панели)
function reopen() {
  const holder = document.getElementById('ymwp-panel-root');
  if (holder) renderInto(holder);
}

function mount() {
  if (mounted || !document.body) return;  const css = document.createElement('style');
  css.id = 'ymwp-panel-css';
  css.textContent = PANEL_CSS;
  document.head.appendChild(css);

  let holder = document.getElementById('ymwp-panel-root');
  if (!holder) {
    holder = document.createElement('div');
    holder.id = 'ymwp-panel-root';
    document.body.appendChild(holder);
  }

  renderInto(holder);
  mounted = true;

  holder.addEventListener('click', (e) => {
    // сначала проверяем выбор шрифта — он внутри списка
    const fp = e.target.closest('[data-fontpick]');
    if (fp) {
      const raw = fp.getAttribute('data-fontpick');
      const idx = raw.indexOf(':');
      const key = raw.slice(0, idx);
      const val = raw.slice(idx + 1);
      const cur = readSettings();
      cur[key] = val;
      writeSettings(cur);
      applyToDom(cur);
      renderInto(holder);
      reopen(); // держим панель открытой
      return;
    }
    // раскрыть/закрыть список шрифтов
    const fo = e.target.closest('[data-fontopen]');
    if (fo) {
      const list = holder.querySelector(`[data-fontlist="${fo.getAttribute('data-fontopen')}"]`);
      if (list) list.style.display = list.style.display === 'none' ? 'block' : 'none';
      return;
    }

    const t = e.target.closest('[data-action],[data-tab],[data-we]');
    if (!t) return;
    const tabId = t.getAttribute('data-tab');
    if (tabId) {
      currentTab = tabId;
      renderInto(holder);
      if (tabId === 'we') setTimeout(loadWePanel, 30);
      if (tabId === 'vis') setTimeout(updateVisStatus, 60);
      if (tabId === 'scene') setTimeout(loadSceneProps, 30);
      return;
    }
    const weAction = t.getAttribute('data-we');
    if (weAction) return handleWeAction(weAction, t);
    const action = t.getAttribute('data-action');
    if (action === 'close') return close();
    if (action === 'reset') return resetAll();
    if (action === 'vis-test') return updateVisStatus(true);
    if (action === 'scene-reset') {
      const id = sceneState.id;
      if (!id) { showToast('Сцена не активна'); return; }
      ipcRenderer.invoke('ymwp:scene-user-reset', id).then(() => {
        showToast('Настройки сцены сброшены');
        ipcRenderer.invoke('ymwp:set-wallpaper', { type: 'scene', id });
        setTimeout(loadSceneProps, 1500);
        setTimeout(() => { syncSceneAudio(); }, 2000);
      });
      return;
    }
    if (action === 'we-refresh') { loadWePanel(true); return; }
    if (action === 'we-import-path') {
      t.disabled = true;
      const orig = t.textContent;
      t.textContent = 'Импорт…';
      ipcRenderer.invoke('ymwp:we-import-path').then((res) => {
        t.disabled = false;
        t.textContent = orig;
        if (res && res.ok) {
          showToast(res.kind === 'scene'
            ? 'Сцена установлена: ' + (res.title || res.id)
            : 'Видео-обои установлены');
          loadWePanel();
        } else if (res && res.error) showToast('Ошибка: ' + res.error);
      }).catch((err) => {
        t.disabled = false;
        t.textContent = orig;
        showToast('Ошибка: ' + err.message);
      });
      return;
    }
    if (action === 'pick') {
      // Показываем статус: большое видео пережимается в 1080p, это не мгновенно.
      const btn = e.target.closest('.ymwp-pick');
      if (btn) {
        btn.disabled = true;
        btn.dataset.orig = btn.textContent;
        btn.textContent = 'Готовлю видео…';
        btn.style.opacity = '0.6';
      }
      ipcRenderer.invoke('ymwp:pick-wallpaper')
        .then((res) => {
          if (btn) {
            btn.textContent = res ? 'Готово!' : (btn.dataset.orig || 'Выбрать видео…');
            setTimeout(() => {
              if (btn) { btn.disabled = false; btn.style.opacity = ''; btn.textContent = btn.dataset.orig || 'Выбрать видео…'; }
            }, 1500);
          }
        })
        .catch(() => {
          if (btn) { btn.disabled = false; btn.style.opacity = ''; btn.textContent = btn.dataset.orig || 'Выбрать видео…'; }
        });
      return;
    }
  });

  holder.addEventListener('input', (e) => {
    const el = e.target;
    const spKey = el.getAttribute && el.getAttribute('data-sp');
    if (spKey) {
      handleScenePropChange(el, spKey);
      if (el.getAttribute('data-sptype') === 'slider') {
        const row = el.closest('.ymwp-row');
        const out = row && row.querySelector('output');
        if (out) out.textContent = el.value;
      }
      return;
    }
    const key = el.getAttribute && el.getAttribute('data-key');
    if (!key) return;
    const type = el.getAttribute('data-type');
    const cur = readSettings();
    if (type === 'bool') cur[key] = !!el.checked;
    else if (type === 'range') cur[key] = Number(el.value);
    else if (type === 'color') {
      cur[key] = el.value;
      // синхронизируем hex-поле рядом
      const hex = el.parentElement && el.parentElement.querySelector('.ymwp-hex');
      if (hex) hex.value = el.value;
    } else if (type === 'text') {
      const v = String(el.value || '').trim();
      if (/^#?[0-9a-f]{6}$/i.test(v)) {
        const hex = '#' + v.replace('#', '');
        cur[key] = hex;
        const picker = el.parentElement && el.parentElement.querySelector('input[type=color]');
        if (picker) picker.value = hex;
      } else return; // не трогаем, пока не ввели корректный hex
    } else cur[key] = el.value;

    writeSettings(cur);
    applyToDom(cur);

    if (type === 'range') {
      const row = el.closest('.ymwp-row');
      const out = row && row.querySelector('output');
      if (out) {
        const meta = findItem(key);
        const shown = meta && meta.scale ? Math.round(Number(el.value) * meta.scale) : el.value;
        out.textContent = shown + ((meta && meta.unit) || '');
      }
    }
    // «выключен» у захвата — обновляем подпись статуса
    if (key === 'captureMode' || key === 'enabled') {
      setTimeout(updateVisStatus, 300);
    }
  });

  // Во время перетаскивания цветового пикера (input) — ок, вызовы частые, но лёгкие.
  holder.addEventListener('change', (e) => {
    const el = e.target;
    const spKeyC = el.getAttribute && el.getAttribute('data-sp');
    if (spKeyC) { handleScenePropChange(el, spKeyC); return; }
    if (el.hasAttribute && el.hasAttribute('data-wensfw')) {
      weState.hideNsfw = !!el.checked;
      weState.page = 1;
      renderWeResults();
      return;
    }
    const key = el.getAttribute && el.getAttribute('data-key');
    if (!key) return;
    if (el.getAttribute('data-type') === 'select') {
      const cur = readSettings();
      cur[key] = el.value;
      writeSettings(cur);
      applyToDom(cur);
      if (key === 'captureMode') setTimeout(updateVisStatus, 600);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
  });

  applyToDom(readSettings());
  startCarouselObserver();
  logstep('panel mounted');
}

// Автозапуск наблюдателя: он нужен сразу, даже если панель ни разу не
// открывали — иначе скрытие карусели теряется при навигации SPA.
(function bootObserver() {
  const tryStart = () => {
    if (!document.body) return false;
    startCarouselObserver();
    return true;
  };
  if (tryStart()) return;
  let tries = 0;
  const iv = setInterval(() => {
    tries++;
    if (tryStart() || tries > 100) clearInterval(iv);
  }, 300);
})();

// ---------- Кнопка настроек ----------
let gearObserver = null;

// ---------- Наблюдатель за SPA-навигацией ----------
// Яндекс пересоздаёт DOM при переходе между разделами. Без повторного
// применения скрытие карусели терялось: уходишь на другую вкладку и
// возвращаешься — карусель снова на месте. Следим за изменениями body
// и переприменяем настройки (с дебаунсом, чтобы не грузить CPU).
let carouselObserver = null;
let reapplyTimer = null;

function startCarouselObserver() {
  if (carouselObserver || !document.body) return;
  // Применяем СРАЗУ в следующем кадре, без debounce: задержка в 250 мс
  // была видна как «мелькание» карусели при переключении вкладок.
  let scheduled = false;
  const applyNow = () => {
    scheduled = false;
    try {
      const s = readSettings();
      hideCarousel(!!s.hideMainContent);
      const root = document.documentElement;
      root.classList.toggle('ymwp-hide-main', !!s.hideMainContent);
      root.classList.toggle('ymwp-hide-account', !!s.hideAccount);
      root.classList.toggle('ymwp-hide-covers', !!s.hideCovers);
    } catch (e) { logstep('reapply failed: ' + e.message); }
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(applyNow);
  };
  carouselObserver = new MutationObserver(schedule);
  carouselObserver.observe(document.body, { childList: true, subtree: true });
  logstep('carousel observer started');
}

function mountGearButton() {
  if (document.getElementById('ymwp-gear')) return;

  const btn = document.createElement('button');
  btn.id = 'ymwp-gear';
  btn.title = 'Настройки обоев';
  btn.setAttribute('aria-label', 'Настройки обоев');
  // Инлайн-стили тоже с !important: страховка от правил Яндекса, которые
  // перебивали оформление кнопки на первом запуске (белая шестерёнка).
  btn.style.setProperty('background', 'rgba(255,255,255,.07)', 'important');
  btn.style.setProperty('border', '1px solid rgba(255,255,255,.1)', 'important');
  btn.style.setProperty('color', 'rgba(255,255,255,.65)', 'important');
  btn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" ' +
    'style="stroke:currentColor!important;fill:none!important;color:inherit!important" ' +
    'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="12" cy="12" r="3"/>' +
    '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 ' +
    '1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 ' +
    '1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9 ' +
    'a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9 ' +
    'a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    open();
  });
  document.body.appendChild(btn);

  // Позиционируем кнопку ВНУТРИ сайдбара (position:absolute).
  // fixed не годился: сайдбар пересоздаётся при навигации, и кнопка
  // оказывалась вне видимой области.
  const place = () => {
    const nav = document.querySelector('aside[class*="Navbar_root"]');
    if (!nav) return;
    if (btn.parentElement !== nav) {
      try {
        if (getComputedStyle(nav).position === 'static') nav.style.position = 'relative';
      } catch {}
      nav.appendChild(btn);
      logstep('gear moved into aside');
    }
    btn.style.position = 'absolute';
    btn.style.right = '10px';
    btn.style.top = '10px';
    btn.style.left = 'auto';
    btn.style.zIndex = '100';
  };
  place();
  if (!gearObserver) {
    gearObserver = new MutationObserver(() => place());
    gearObserver.observe(document.body, { childList: true, subtree: true });
  }
  window.addEventListener('resize', place);
  setInterval(place, 1000);
  logstep('gear button mounted');
}

// ============ Настройки активной сцены (user properties из project.json) ============
// В Wallpaper Engine у каждой сцены свой набор настроек: аудио-бары, lateral
// stereo, splash, цвет баров, костюмы, часы, линзы и т.д. Здесь эти свойства
// показываются в панели, сохраняются отдельно для каждой сцены
// (scenes/<id>/user.json) и применяются к рендеру/визуализатору на лету.
const sceneState = { id: null, title: '', properties: [], values: {}, audio: {}, loading: false };
let sceneAudioOverlay = {};   // аудио-свойства сцены -> настройки визуализатора

// "0.52 0.05 0.03" (WE color) <-> "#hex"
function hexFromColorValue(v) {
  const parts = String(v == null ? '' : v).trim().split(/\s+/).map(Number);
  if (parts.length < 3 || parts.some((x) => !Number.isFinite(x))) return null;
  const to = (x) => Math.max(0, Math.min(255, Math.round(x * 255))).toString(16).padStart(2, '0');
  return '#' + to(parts[0]) + to(parts[1]) + to(parts[2]);
}
function colorValueFromHex(hex) {
  const h = String(hex || '').replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  const f = (i) => (parseInt(h.slice(i, i + 2), 16) / 255).toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  return f(0) + ' ' + f(2) + ' ' + f(4);
}
// Условие показа свойства ("countdownenabled.value==true")
function sceneConditionHolds(cond) {
  if (!cond) return true;
  const m = /^([\w.]+)\.value\s*==\s*(.+)$/.exec(String(cond).trim());
  if (!m) return true;
  const key = m[1].split('.').pop();
  const cur = sceneState.values[key];
  let expect = m[2].trim().replace(/^['"]|['"]$/g, '');
  if (/^true$/i.test(expect)) return !!cur;
  if (/^false$/i.test(expect)) return !cur;
  return String(cur) === expect;
}

// Аудио-свойства сцены -> стили визуализатора (как в WE: у каждой сцены свои)
const SCENE_STYLE_MAP = [
  [/lateral/i, 'vis_lateral'],
  [/splash/i, 'vis_splash'],
  [/wave/i, 'vis_waves'],
  [/particle/i, 'vis_particles'],
  [/ring/i, 'vis_rings'],
  [/radial/i, 'vis_radial'],
  [/grid/i, 'vis_grid'],
  [/bottom/i, 'vis_barsBottom'],
  [/circle|spectrum/i, 'vis_spectrumCircle'],
  [/bars/i, 'vis_bars']
];
function buildSceneAudioOverlay(props, values) {
  const overlay = {};
  let touched = false;
  for (const p of props || []) {
    if (!p.audio) continue;
    const v = values[p.key];
    if (p.type === 'bool') {
      let matched = false;
      for (const [re, key] of SCENE_STYLE_MAP) {
        if (re.test(p.key)) { overlay[key] = !!v; matched = true; touched = true; }
      }
      if (!matched) { /* неизвестное аудио-свойство — не трогаем */ }
    } else if (p.type === 'color') {
      const hex = hexFromColorValue(v);
      if (hex) { overlay.colorMode = 'custom'; overlay.customColor = hex; touched = true; }
    }
  }
  return touched ? overlay : {};
}

function applyVisualizerWithOverlay(base) {
  if (!visualizer) return;
  try {
    visualizer.applySettings(Object.assign({}, base || readSettings(), sceneAudioOverlay));
  } catch (e) { logstep('visualizer overlay: ' + e.message); }
}

async function fetchActiveScene() {
  try {
    const cfg = await ipcRenderer.invoke('ymwp:get-config');
    if (!cfg || cfg.wallpaperType !== 'scene' || !cfg.scene || !cfg.scene.id) return null;
    const res = await ipcRenderer.invoke('ymwp:scene-props', cfg.scene.id);
    if (!res || !res.ok) return null;
    return {
      id: cfg.scene.id, title: res.title || '',
      properties: res.properties || [], values: res.values || {}, audio: res.audio || {}
    };
  } catch (e) { logstep('fetchActiveScene: ' + e.message); return null; }
}

// Аудио-настройки активной сцены применяются к визуализатору даже если панель
// не открывали: у каждой сцены свои бары/splash/цвет.
let sceneAudioSyncTimer = 0;
function scheduleSceneAudioSync() {
  clearTimeout(sceneAudioSyncTimer);
  sceneAudioSyncTimer = setTimeout(() => { syncSceneAudio(); }, 500);
}
async function syncSceneAudio() {
  const sc = await fetchActiveScene();
  const next = sc ? buildSceneAudioOverlay(sc.properties, sc.values) : {};
  const changed = JSON.stringify(next) !== JSON.stringify(sceneAudioOverlay);
  sceneAudioOverlay = next;
  if (changed) applyVisualizerWithOverlay(readSettings());
}

async function loadSceneProps() {
  const box = document.querySelector('[data-sceneprops]');
  if (!box) return;
  if (sceneState.loading) return;
  sceneState.loading = true;
  try {
    const sc = await fetchActiveScene();
    if (!sc) {
      sceneState.id = null;
      sceneState.properties = [];
      sceneState.values = {};
      sceneAudioOverlay = {};
      box.innerHTML = '<div class="ymwp-we-info">Сейчас включены не сцена, а видео-обои. ' +
        'Выберите сцену во вкладке «Сцены WE» — её настройки появятся здесь.</div>';
      applyVisualizerWithOverlay(readSettings());
      sceneState.loading = false;
      return;
    }
    sceneState.id = sc.id;
    sceneState.title = sc.title;
    sceneState.properties = sc.properties;
    sceneState.values = sc.values;
    sceneState.audio = sc.audio;
    sceneAudioOverlay = buildSceneAudioOverlay(sc.properties, sc.values);
    renderSceneProps();
    applyVisualizerWithOverlay(readSettings());
    logstep('scene props loaded: ' + sc.id + ', свойств: ' + sc.properties.length);
  } catch (e) {
    logstep('loadSceneProps failed: ' + e.message);
    box.innerHTML = '<div class="ymwp-we-info">Ошибка: ' + esc(e.message) + '</div>';
  }
  sceneState.loading = false;
}

function renderSceneProps() {
  const box = document.querySelector('[data-sceneprops]');
  if (!box) return;
  if (!sceneState.id) { box.innerHTML = '<div class="ymwp-we-info">Сцена не активна.</div>'; return; }
  if (!sceneState.properties.length) {
    box.innerHTML = '<div class="ymwp-we-info">У этой сцены нет пользовательских настроек.</div>';
    return;
  }
  const rows = [];
  for (const p of sceneState.properties) {
    if (!sceneConditionHolds(p.condition)) continue;
    if (p.type === 'group') {
      rows.push(`<div class="ymwp-sp-group">${esc(p.label)}</div>`);
      continue;
    }
    const v = sceneState.values[p.key];
    const disabled = !p.supported;
    const badge = disabled ? '<span class="ymwp-badge is-off">не поддерживается</span>' : '';
    const hint = disabled
      ? '<div class="ymwp-hint">В сцене этим управляет скрипт — мод не исполняет скрипты сцен</div>'
      : '';
    if (p.type === 'bool') {
      rows.push(`<div class="ymwp-row${disabled ? ' is-disabled' : ''}">
        <label class="ymwp-toggle-row">
          <div class="ymwp-label">${esc(p.label)} ${badge}</div>
          <span class="ymwp-switch"><input type="checkbox" data-sp="${esc(p.key)}" data-sptype="bool" ${v ? 'checked' : ''}${disabled ? ' disabled' : ''}><span></span></span>
        </label>
        ${hint}
      </div>`);
    } else if (p.type === 'combo') {
      const opts = (p.options || []).map((o) =>
        `<option value="${esc(o.value)}"${String(v) === String(o.value) ? ' selected' : ''}>${esc(o.label)}</option>`
      ).join('');
      rows.push(`<div class="ymwp-row${disabled ? ' is-disabled' : ''}">
        <div class="ymwp-label">${esc(p.label)} ${badge}</div>
        ${hint}
        <select class="ymwp-select" data-sp="${esc(p.key)}" data-sptype="combo"${disabled ? ' disabled' : ''}>${opts}</select>
      </div>`);
    } else if (p.type === 'color') {
      const hex = hexFromColorValue(v) || '#ffffff';
      rows.push(`<div class="ymwp-row ympw-toggle-row${disabled ? ' is-disabled' : ''}">
        <div class="ymwp-label">${esc(p.label)} ${badge}</div>
        <div class="ymwp-color-wrap">
          <input type="color" data-sp="${esc(p.key)}" data-sptype="color" value="${hex}"${disabled ? ' disabled' : ''}>
          <input type="text" class="ymwp-hex" data-sp="${esc(p.key)}" data-sptype="colorhex" value="${hex}" maxlength="7"${disabled ? ' disabled' : ''}>
        </div>
        ${hint}
      </div>`);
    } else if (p.type === 'slider') {
      const min = p.min === undefined ? 0 : p.min;
      const max = p.max === undefined ? 100 : p.max;
      const step = p.step === undefined ? 0.1 : p.step;
      rows.push(`<div class="ymwp-row${disabled ? ' is-disabled' : ''}">
        <div class="ymwp-row-top"><span>${esc(p.label)} ${badge}</span><output>${v}</output></div>
        ${hint}
        <input type="range" data-sp="${esc(p.key)}" data-sptype="slider" min="${min}" max="${max}" step="${step}" value="${v}"${disabled ? ' disabled' : ''}>
      </div>`);
    } else if (p.type === 'textinput') {
      rows.push(`<div class="ymwp-row${disabled ? ' is-disabled' : ''}">
        <div class="ymwp-label">${esc(p.label)} ${badge}</div>
        ${hint}
        <input type="text" class="ymwp-sp-text" data-sp="${esc(p.key)}" data-sptype="text" value="${esc(v)}"${disabled ? ' disabled' : ''}>
      </div>`);
    }
  }
  const hasAudio = sceneState.properties.some((p) => p.audio);
  box.innerHTML =
    `<div class="ymwp-sp-title">Настройки сцены${sceneState.title ? ': ' + esc(sceneState.title) : ''}</div>` +
    (hasAudio ? '<div class="ymwp-hint" style="margin:2px 0 8px">Аудио-настройки сцены (бары, stereo, splash, цвет) ' +
      'применяются к визуализатору и запоминаются для этой сцены.</div>' : '') +
    (rows.length ? rows.join('') : '<div class="ymwp-we-info">Все настройки этой сцены управляются скриптами и не поддерживаются.</div>');
}

async function handleScenePropChange(el, key) {
  const type = el.getAttribute('data-sptype');
  let value;
  if (type === 'bool') value = !!el.checked;
  else if (type === 'slider') value = Number(el.value);
  else if (type === 'color') {
    value = colorValueFromHex(el.value);
    const hex = el.parentElement && el.parentElement.querySelector('.ymwp-hex');
    if (hex) hex.value = el.value;
  } else if (type === 'colorhex') {
    const hex = '#' + String(el.value || '').replace('#', '');
    if (!/^#[0-9a-f]{6}$/i.test(hex)) return;
    value = colorValueFromHex(hex);
    const picker = el.parentElement && el.parentElement.querySelector('input[type=color]');
    if (picker) picker.value = hex;
  } else value = String(el.value);

  sceneState.values[key] = value;
  try {
    await ipcRenderer.invoke('ymwp:scene-user-set', sceneState.id, key, value);
  } catch (e) { logstep('scene-user-set failed: ' + e.message); }

  // 1) видимость слоёв сцены (костюмы, линзы, часы и т.п.)
  try { if (wescene) wescene.applyUserProps({ [key]: value }); } catch (e) {}

  // 2) аудио-свойства сцены -> визуализатор
  const prop = sceneState.properties.find((p) => p.key === key);
  if (prop && prop.audio) {
    sceneAudioOverlay = buildSceneAudioOverlay(sceneState.properties, sceneState.values);
    applyVisualizerWithOverlay(readSettings());
  }
  // 3) если свойство влияет на видимость других (условия) — перерисовать список
  if (prop && sceneState.properties.some((p) => p.condition && p.condition.indexOf(key) >= 0)) {
    renderSceneProps();
  }
}

function open() {
  mount();
  const holder = document.getElementById('ymwp-panel-root');
  if (holder) renderInto(holder);
  const ov = document.getElementById('ymwp-overlay');
  if (ov) ov.classList.add('open');
  applyToDom(readSettings());
  if (currentTab === 'we') setTimeout(loadWePanel, 30);
  if (currentTab === 'vis') setTimeout(updateVisStatus, 120);
  if (currentTab === 'scene') setTimeout(loadSceneProps, 50);
  logstep('panel opened');
}

// ---------- вспомогательные: статус, тост ----------
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showToast(msg) {
  mount();
  let el = document.getElementById('ymwp-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'ymwp-toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 3200);
  logstep('toast: ' + msg);
}

function updateVisStatus(verbose) {
  const box = document.querySelector('[data-visstatus]');
  if (!box) return;
  if (!visualizer) { box.textContent = 'модуль визуализатора не загрузился'; return; }
  const st = visualizer.status();
  const names = { off: 'выключен', system: 'системный звук', app: 'Яндекс Музыка' };
  let text = (names[st.mode] || st.mode) + ' — ' + (st.running ? 'звук ловится' : 'нет сигнала');
  if (st.mode === 'off') text = 'выключен — включите захват в списке выше';
  else if (st.error) text += ' (' + st.error + ')';
  if (st.hasStereo) text += ', стерео L/R';
  box.textContent = text;
  if (verbose) showToast('Захват: ' + text);
}

// ---------- вкладка «Сцены WE» ----------
const weState = { loaded: false, loading: false, filter: '', tab: 'all', scenes: [], items: [], local: [], missing: [], we: null, libraries: [], hideNsfw: true, page: 1, pageSize: 12,
  online: { query: '', page: 1, loading: false, error: null, items: [], total: 0, totalPages: 0, reqId: 0 } };

function setWeBody(html) {
  const body = document.querySelector('.ymwp-we-body');
  if (body) body.innerHTML = html;
}

// ---------- онлайн-поиск по Мастерской Steam ----------
async function requestOnlineSearch(query, page) {
  const q = String(query || '').trim();
  if (q.length < 2) {
    weState.online = { query: '', page: 1, loading: false, error: null, items: [], total: 0, totalPages: 0, reqId: weState.online.reqId + 1 };
    return;
  }
  const reqId = weState.online.reqId + 1;
  weState.online.reqId = reqId;   // без этого guard отбрасывал собственный ответ
  weState.online.query = q;
  weState.online.page = Math.max(1, Number(page) || 1);
  weState.online.loading = true;
  weState.online.error = null;
  renderWeResults();
  try {
    const inv = ipcRenderer.invoke('ymwp:we-search-online', q, weState.online.page);
    const to = new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: 'нет ответа от Steam (25 с)' }), 25000));
    const res = await Promise.race([inv, to]);
    if (reqId !== weState.online.reqId) return; // пришёл устаревший ответ
    if (!res || !res.ok) {
      weState.online.loading = false;
      weState.online.error = (res && res.error) || 'не удалось получить ответ Steam';
      weState.online.items = [];
    } else {
      weState.online.loading = false;
      weState.online.items = res.items || [];
      weState.online.total = res.total || 0;
      weState.online.totalPages = res.totalPages || 0;
      weState.online.page = res.page || weState.online.page;
      weState.online.query = res.query || q;
    }
  } catch (e) {
    if (reqId !== weState.online.reqId) return;
    weState.online.loading = false;
    weState.online.error = e.message;
  }
  try {
    renderWeResults();
  } catch (err) {
    logstep('online render FAILED: ' + (err && err.stack || err));
    weState.online.loading = false;
    weState.online.error = 'ошибка отображения результатов: ' + err.message;
    try { renderWeResults(); } catch (e2) {
      logstep('online render FAILED 2: ' + (e2 && e2.stack || e2));
    }
  }
}

function onlineCard(it) {
  const localItem = (weState.items || []).find((x) => x.id === it.id)
    || (weState.local || []).find((x) => x.id === it.id);
  const thumb = it.preview
    ? `<img class="ymwp-thumb" src="${esc(it.preview)}" alt="" referrerpolicy="no-referrer" loading="lazy">`
    : '<div class="ymwp-thumb ympw-thumb-empty">WS</div>';
  const kind = it.type === 'scene' ? 'Сцена' : it.type === 'video' ? 'Видео' : it.type === 'web' ? 'Web' : 'Проект';
  const subs = it.subs ? ' · подписок: ' + (it.subs > 999 ? Math.round(it.subs / 1000) + 'k' : it.subs) : '';
  const badges = [
    `<span class="ymwp-badge">${kind}</span>`,
    it.nsfw ? '<span class="ymwp-badge is-nsfw">18+</span>' : '',
    '<span class="ymwp-badge">из Мастерской</span>',
    localItem ? '<span class="ymwp-badge is-on">уже скачано</span>' : ''
  ].filter(Boolean).join(' ');
  const action = localItem
    ? `<button class="ymwp-mini is-primary" data-we="install:${esc(it.id)}">Установить</button>`
    : `<button class="ymwp-mini is-primary" data-we="steam:${esc(it.id)}">Открыть в Steam</button>`;
  return `<div class="ymwp-we-card">
    ${thumb}
    <div class="ymwp-we-meta">
      <div class="ymwp-we-title">${esc(it.title || it.id)}</div>
      <div class="ymwp-we-sub">${badges}${esc(subs)}</div>
    </div>
    <div class="ymwp-we-actions">${action}</div>
  </div>`;
}

async function loadWePanel(force) {
  if (weState.loading) return;
  if (weState.loaded && !force) { renderWeList(); return; }
  weState.loading = true;
  setWeBody('<div class="ymwp-we-info">Смотрю Steam Workshop и импортированные сцены…</div>');
  try {
    const [scenes, list] = await Promise.all([
      ipcRenderer.invoke('ymwp:scenes-list'),
      ipcRenderer.invoke('ymwp:we-list')
    ]);
    weState.scenes = Array.isArray(scenes) ? scenes : [];
    weState.items = (list && list.ok && list.items) ? list.items : [];
    weState.local = (list && list.localProjects) || [];
    weState.missing = (list && list.missing) || [];
    weState.we = (list && list.we) || null;
    weState.libraries = (list && list.libraries) || [];
    weState.loaded = true;
    weState.workshopDir = (list && list.workshopDir) || '';
  } catch (e) {
    setWeBody('<div class="ymwp-we-info">Не удалось получить список: ' + esc(e.message) + '</div>');
    weState.loading = false;
    return;
  }
  weState.loading = false;
  renderWeList();
}

function sceneCard(s) {
  const st = s.stats || {};
  const bits = [];
  if (st.images) bits.push('картинок: ' + st.images);
  if (st.particles) bits.push('частиц: ' + st.particles);
  if (st.texts) bits.push('текста: ' + st.texts);
  if (st.sounds) bits.push('звуков: ' + st.sounds);
  const thumb = s.preview
    ? `<img class="ymwp-thumb" src="${esc(s.preview)}" alt="">`
    : `<div class="ymwp-thumb ympw-thumb-empty">WE</div>`;
  return `<div class="ymwp-we-card" data-card="${esc(s.id)}">
    ${thumb}
    <div class="ymwp-we-meta">
      <div class="ymwp-we-title">${esc(s.title || s.id)}</div>
      <div class="ymwp-we-sub">${esc(bits.join(' · ') || 'сцена')}</div>
    </div>
    <div class="ymwp-we-actions">
      <button class="ymwp-mini is-primary" data-we="activate:${esc(s.id)}">Включить</button>
      <button class="ymwp-mini" data-we="delete:${esc(s.id)}">Удалить</button>
    </div>
  </div>`;
}

function itemCard(it) {
  const isWeb = /web/i.test(it.type);
  const supported = /scene|video/i.test(it.type);
  const kind = isWeb ? 'Web' : (/scene/i.test(it.type) ? 'Сцена' : (/video/i.test(it.type) ? 'Видео' : 'Проект'));
  // Превью: у сцен из Workshop оно по id, у локальных проектов WE — тоже по id
  const thumb = it.preview
    ? `<img class="ymwp-thumb" src="ymwp://we-preview/${esc(it.id)}" alt="">`
    : `<div class="ymwp-thumb ympw-thumb-empty">WE</div>`;
  const active = it.installed;
  const badges = [
    `<span class="ymwp-badge">${kind}</span>`,
    it.inWE ? '<span class="ymwp-badge is-on">в Wallpaper Engine</span>' : '',
    it.local ? '<span class="ymwp-badge">локальные</span>' : '',
    active ? '<span class="ymwp-badge is-on">установлено</span>' : '',
    it.nsfw ? '<span class="ymwp-badge is-nsfw">18+</span>' : '',
    supported ? '' : '<span class="ymwp-badge is-off">не поддерживается</span>'
  ].filter(Boolean).join(' ');
  return `<div class="ymwp-we-card">
    ${thumb}
    <div class="ymwp-we-meta">
      <div class="ymwp-we-title">${esc(it.title || it.id)}</div>
      <div class="ymwp-we-sub">${badges}</div>
    </div>
    <div class="ymwp-we-actions">
      ${supported ? `<button class="ymwp-mini is-primary" data-we="install:${esc(it.id)}">${active ? 'Переустановить' : 'Установить'}</button>` : ''}
    </div>
  </div>`;
}

// ---------- отрисовка панели WE: оболочка + постраничные результаты ----------

// Нормализация строки для поиска: кириллица -> латиница + фонетические замены,
// чтобы «рикардо» находило «Ricardo», «майнкрафт» -> «minecraft» и т.п.
const TRANSLIT = {
  а:'a', б:'b', в:'v', г:'g', д:'d', е:'e', ё:'e', ж:'zh', з:'z', и:'i', й:'i',
  к:'k', л:'l', м:'m', н:'n', о:'o', п:'p', р:'r', с:'s', т:'t', у:'u', ф:'f',
  х:'h', ц:'ts', ч:'ch', ш:'sh', щ:'sch', ъ:'', ы:'i', ь:'', э:'e', ю:'yu', я:'ya',
  і:'i', ї:'i', є:'e', ґ:'g'
};
function normSearch(str) {
  const src = String(str || '').toLowerCase();
  let out = '';
  for (const ch of src) out += (TRANSLIT[ch] !== undefined ? TRANSLIT[ch] : ch);
  out = out
    .replace(/ph/g, 'f').replace(/th/g, 't').replace(/kh/g, 'h')
    .replace(/[cq]/g, 'k').replace(/w/g, 'v').replace(/x/g, 'ks')
    .replace(/y/g, 'i').replace(/j/g, 'i').replace(/z/g, 's')
    .replace(/oo/g, 'u').replace(/ee/g, 'i')
    .replace(/(.)\1+/g, '$1')
    .replace(/[^a-z0-9]+/g, '');
  return out;
}

// Словарь частых запросов: «паук» -> spider и т.п. (транслитерация тут не поможет)
const SEARCH_SYNONYMS = {
  'паук':['spider','spiderman'], 'человек-паук':['spider'], 'спайдермен':['spiderman','spider'],
  'майнкрафт':['minecraft'], 'фортнайт':['fortnite'], 'роблокс':['roblox'],
  'гта':['gta'], 'дора':['dora'], 'аниме':['anime'], 'вайфу':['waifu','anime'],
  'кот':['cat','kitty'], 'кошка':['cat','kitty'], 'собака':['dog'],
  'машина':['car','supra','nissan'], 'тачка':['car'], 'город':['city'],
  'лес':['forest','trees'], 'космос':['space','galaxy'], 'море':['sea','ocean'],
  'дождь':['rain'], 'снег':['snow'], 'огонь':['fire'], 'киберпанк':['cyberpunk'],
  'гора':['mountain'], 'горы':['mountain'], 'облака':['cloud','sky'],
  'неон':['neon'], 'черная дыра':['blackhole','black hole'], 'дыра':['hole'],
  'черный':['black'], 'черная':['black'], 'белый':['white'], 'красный':['red'],
  'синий':['blue'], 'зеленый':['green'], 'золотой':['gold','golden'], 'луна':['moon'],
  'солнце':['sun'], 'ночь':['night'], 'утро':['morning'], 'закат':['sunset'], 'зима':['winter']
};
function synonymVariants(token) {
  const t = String(token || '').toLowerCase();
  const out = [t];
  const direct = SEARCH_SYNONYMS[t];
  if (direct) { for (const v of direct) out.push(normSearch(v), v); }
  for (const [ru, en] of Object.entries(SEARCH_SYNONYMS)) {
    if (normSearch(ru) === normSearch(t)) { for (const v of en) out.push(normSearch(v), v); }
  }
  return out;
}

function consonantSkeleton(str) {
  return normSearch(str).replace(/[aeiou]/g, '');
}

function weFiltered() {
  const qRaw = weState.filter.trim();
  const q = normSearch(qRaw);
  const qWords = qRaw.toLowerCase().split(/\s+/).filter(Boolean);
  const tokens = qWords.map(normSearch).filter(Boolean);
  // вариант со синонимами: каждый токен заменяем на варианты, проверяем любой набор
  const variantsPerWord = qWords.map((w) => {
    const v = synonymVariants(w).map(normSearch).filter(Boolean);
    return [...new Set(v)];
  });
  const match = (it) => {
    if (!qRaw) return true;
    const hayRaw = [it.title, it.id, it.type, (it.tags || []).join(' ')].join(' ').toLowerCase();
    if (hayRaw.includes(qRaw.toLowerCase())) return true;      // прямой поиск
    const hay = normSearch([it.title, it.id, (it.tags || []).join(' ')].join(' '));
    if (!hay) return false;
    if (tokens.length && tokens.every((t) => hay.includes(t))) return true;
    if (variantsPerWord.length && variantsPerWord.every((vs) => vs.some((v) => hay.includes(v)))) return true;
    if (hay.includes(q)) return true;
    // последний шанс: сравнение по согласным (киберпанк -> kbrpnk = cyberpunk)
    const qc = consonantSkeleton(qRaw);
    if (qc.length >= 3 && consonantSkeleton(hay).includes(qc)) return true;
    return false;
  };
  const byType = (it) => {
    if (weState.tab === 'scenes' && !/scene/i.test(it.type)) return false;
    if (weState.tab === 'videos' && !/video/i.test(it.type)) return false;
    if (weState.tab === 'web' && !/web/i.test(it.type)) return false;
    return true;
  };
  const hideNsfw = weState.hideNsfw !== false;
  const ok = (it) => byType(it) && match(it) && (!hideNsfw || !it.nsfw);
  // сколько совпадений скрыто именно фильтром 18+ (для подсказки в поиске)
  const nsfwHidden = qRaw ? weState.items.filter((i) => byType(i) && match(i) && i.nsfw).length
    + weState.local.filter((i) => byType(i) && match(i) && i.nsfw).length : 0;

  const scenes = weState.scenes.filter((x) => {
    if (!qRaw) return true;
    const raw = String(x.title || '').toLowerCase();
    if (raw.includes(qRaw.toLowerCase())) return true;
    const hay = normSearch(String(x.title || '') + ' ' + String(x.id || ''));
    if (!hay) return false;
    if (tokens.length && tokens.every((t) => hay.includes(t))) return true;
    if (variantsPerWord.length && variantsPerWord.every((vs) => vs.some((v) => hay.includes(v)))) return true;
    if (hay.includes(q)) return true;
    const qc = consonantSkeleton(qRaw);
    return qc.length >= 3 && consonantSkeleton(hay).includes(qc);
  });
  const weItems = weState.items.filter((i) => i.inWE && ok(i));
  const localItems = weState.local.filter(ok);
  const workshopItems = weState.items.filter((i) => !i.inWE && !i.local && ok(i));
  return { scenes, weItems, localItems, workshopItems, q, qRaw, nsfwHidden };
}

function weTabsHtml() {
  return [['all', 'Все'], ['scenes', 'Сцены'], ['videos', 'Видео'], ['web', 'Web']]
    .map(([k, l]) => `<button class="ymwp-tab${weState.tab === k ? ' is-active' : ''}" data-we="tab:${k}">${l}</button>`)
    .join('');
}

// Оболочка панели: поиск, фильтры, переключатель 18+ (не перерисовывается при вводе,
// поэтому фокус в поле поиска не теряется)
function renderWeShell() {
  const weInfo = weState.we && weState.we.found
    ? `Wallpaper Engine найден: сейчас на мониторах ${weState.we.currentCount}, в истории ${weState.we.recentCount}`
    : 'Wallpaper Engine не найден (не установлен или не запускался) — показываю Steam Workshop';
  const libs = (weState.libraries || []).map((l) => esc(l.dir) + ' (' + l.count + ')').join('<br>');
  const html = `
    <div class="ymwp-we-search">
      <input type="text" class="ymwp-search-input" data-weinput placeholder="Поиск как в WE: например ricardo…"
             value="${esc(weState.filter)}" autocomplete="off" spellcheck="false">
      <div class="ymwp-we-tabs">${weTabsHtml()}</div>
      <button class="ymwp-mini" data-we="osearch">Искать в Мастерской Steam</button>
    </div>
    <label class="ymwp-we-nsfw">
      <span class="ymwp-switch"><input type="checkbox" data-wensfw ${weState.hideNsfw ? 'checked' : ''}><span></span></span>
      <span>Прятать 18+</span>
    </label>
    <div class="ymwp-we-info">${esc(weInfo)}${libs ? '<br><span class="ymwp-we-libs">' + libs + '</span>' : ''}</div>
    <div class="ymwp-we-results" data-weresults></div>
    <div class="ymwp-we-info ympw-we-note">
      Сцены WE рендерятся упрощённо: картинки/параллакс/частицы/звук. Шейдерные эффекты
      (blur, waterwaves, shake) и 3D-модели не поддерживаются — это ограничение движка WE.
      Свои обои, которых нет в списке, добавляйте кнопкой «Импорт из .pkg / папки…».
    </div>`;
  setWeBody(html);
}

// Одна страница результатов. Секции идут в порядке: мои сцены -> стоят в WE ->
// локальные проекты -> Steam Workshop; в поиске всё смешивается в один список.
function renderWeResults() {
  const box = document.querySelector('[data-weresults]');
  if (!box) return;
  const f = weFiltered();
  const searching = !!f.q;

  // строки: заголовок секции или карточка
  const rows = [];
  const pushSection = (title, list) => {
    if (!list.length) return;
    rows.push({ sec: title });
    for (const it of list) rows.push({ card: it });
  };
  const toItem = (sc) => ({
    id: sc.id, title: sc.title, type: 'scene', scene: true, installed: false,
    inWE: false, local: false, nsfw: false, modScene: true, preview: sc.preview,
    stats: sc.stats
  });

  if (searching) {
    // режим поиска: сначала результаты из Мастерской Steam (онлайн), затем локальные
    pushSection('Мои сцены в моде', f.scenes.map(toItem));
    pushSection('Стоят в Wallpaper Engine', f.weItems);
    pushSection('Мои проекты Wallpaper Engine', f.localItems);
    pushSection('Steam Workshop', f.workshopItems);
    if (!rows.length) {
      box.innerHTML = '<div class="ymwp-we-info">По запросу «' + esc(f.qRaw) +
        '» ничего не найдено.' +
        (weState.hideNsfw && f.nsfwHidden ? ' Но есть ' + f.nsfwHidden +
          ' совпадений, скрытых фильтром «Прятать 18+» — сними галочку, чтобы увидеть.' : '') +
        '</div>';
      return;
    }
  } else {
    pushSection('Мои сцены в моде (' + f.scenes.length + ')', f.scenes.map(toItem));
    pushSection('Стоят в Wallpaper Engine (' + f.weItems.length + ')', f.weItems);
    if (f.localItems.length) pushSection('Мои проекты Wallpaper Engine (' + f.localItems.length + ')', f.localItems);
    pushSection('Steam Workshop — обоев: ' + f.workshopItems.length + (weState.hideNsfw ? ' (18+ скрыты)' : ''), f.workshopItems);
    // «не найдено в библиотеках» показываем только в обычном режиме
    for (const m of weState.missing || []) {
      rows.push({ card: { id: m.id, title: m.title, type: '', missing: true } });
    }
    if (!rows.length) {
      box.innerHTML = '<div class="ymwp-we-info">Список пуст. Нажми «Найти обои Wallpaper Engine» ' +
        'или добавь обои кнопкой «Импорт из .pkg / папки…».</div>';
      return;
    }
  }

  // пагинация по карточкам
  const cards = rows.filter((r) => r.card).length;
  const pageSize = weState.pageSize || 12;
  const pages = Math.max(1, Math.ceil(cards / pageSize));
  if (weState.page > pages) weState.page = pages;
  if (weState.page < 1) weState.page = 1;
  const from = (weState.page - 1) * pageSize;
  const to = from + pageSize;

  // Рендерим только те секции, у которых на текущей странице есть карточки
  let cardIdx = 0;
  let html = '';
  let openSection = false;
  let curSec = null;
  let secOpenFor = null;
  for (const row of rows) {
    if (row.sec) { curSec = row.sec; continue; }
    const idx = cardIdx++;
    if (idx < from || idx >= to) continue;
    const it = row.card;
    if (secOpenFor !== curSec) {
      if (openSection) html += '</div>';
      html += '<div class="ymwp-we-section"><div class="ymwp-we-sect-title">' + esc(curSec || '') + '</div>';
      openSection = true;
      secOpenFor = curSec;
    }
    if (it.missing) {
      html += `<div class="ymwp-we-card is-missing">
        <div class="ymwp-thumb ympw-thumb-empty">?</div>
        <div class="ymwp-we-meta">
          <div class="ymwp-we-title">${esc(it.title)}</div>
          <div class="ymwp-we-sub"><span class="ymwp-badge is-off">папка обоев не найдена в библиотеках Steam</span></div>
        </div></div>`;
    } else if (it.modScene) {
      html += sceneCardFrom(it);
    } else {
      html += itemCard(it);
    }
  }
  if (openSection) html += '</div>';

  // подсказка: сколько совпадений скрыто фильтром 18+
  const shownCards = Math.min(pageSize, Math.max(0, cards - from));
  if (weState.hideNsfw && f.nsfwHidden > 0) {
    html = '<div class="ymwp-we-hidden18">Ещё ' + f.nsfwHidden + ' шт. скрыто фильтром «Прятать 18+». ' +
      '<button class="ymwp-mini" data-we="show18">Показать</button></div>' + html;
  }

  // навигация по страницам
  if (pages > 1) {
    const btn = (p, label, active) =>
      `<button class="ymwp-page${active ? ' is-active' : ''}" data-we="page:${p}">${label}</button>`;
    const nums = [];
    const addRange = (a, b) => { for (let p = a; p <= b; p++) nums.push(p); };
    if (pages <= 9) addRange(1, pages);
    else {
      addRange(1, Math.min(2, pages));
      const s1 = Math.max(2, weState.page - 1), e1 = Math.min(pages - 1, weState.page + 1);
      if (s1 > 3) nums.push('…');
      addRange(s1, e1);
      if (e1 < pages - 2) nums.push('…');
      addRange(Math.max(e1 + 1, pages - 1), pages);
    }
    html += `<div class="ymwp-pager">
      ${btn(weState.page - 1, '‹', false)}
      ${nums.map((p) => p === '…' ? '<span class="ymwp-page-sep">…</span>' : btn(p, String(p), p === weState.page)).join('')}
      ${btn(weState.page + 1, '›', false)}
      <span class="ymwp-pager-info">стр. ${weState.page} из ${pages} · ${cards} шт.${searching ? ' по запросу «' + esc(f.q) + '»' : ''}</span>
    </div>`;
    // кнопки на границах отключаем
    html = html.replace(`data-we="page:${weState.page - 1}">‹</button>`, weState.page > 1
      ? `data-we="page:${weState.page - 1}">‹</button>`
      : '<button class="ymwp-page" disabled>‹</button>');
    html = html.replace(`data-we="page:${weState.page + 1}">›</button>`, weState.page < pages
      ? `data-we="page:${weState.page + 1}">›</button>`
      : '<button class="ymwp-page" disabled>›</button>');
  }
  // ---------- блок онлайн-результатов из Мастерской Steam ----------
  let onlineHtml = '';
  if (searching) {
    const ol = weState.online || {};
    const sameQuery = String(ol.query || '').toLowerCase() === f.qRaw.toLowerCase();
    if (ol.loading && sameQuery) {
      onlineHtml = '<div class="ymwp-we-section"><div class="ymwp-we-sect-title">Мастерская Steam — онлайн-поиск</div>' +
        '<div class="ymwp-we-info">Ищу в Мастерской Steam…</div></div>';
    } else if (sameQuery && ol.error) {
      onlineHtml = '<div class="ymwp-we-section"><div class="ymwp-we-sect-title">Мастерская Steam — онлайн-поиск</div>' +
        '<div class="ymwp-we-info">Не удалось найти в онлайн-Мастерской: ' + esc(ol.error) +
        '<br><span class="ymwp-we-libs">Проверь интернет/VPN — steamcommunity.com должен открываться.</span></div></div>';
    } else if (sameQuery && (ol.items || []).length) {
      const vis = (ol.items || []).filter((i) => !(weState.hideNsfw && i.nsfw));
      const hidden = (ol.items || []).length - vis.length;
      const olPages = ol.totalPages || 1;
      const page = ol.page || 1;
      const obtn = (p, label, active) =>
        '<button class="ymwp-page' + (active ? ' is-active' : '') + '" data-we="opage:' + p + '">' + label + '</button>';
      let opager = '';
      if (olPages > 1) {
        const nums = [];
        if (olPages <= 9) { for (let p = 1; p <= olPages; p++) nums.push(p); }
        else {
          nums.push(1);
          const s1 = Math.max(2, page - 1), e1 = Math.min(olPages - 1, page + 1);
          if (s1 > 3) nums.push('…');
          for (let p = s1; p <= e1; p++) nums.push(p);
          if (e1 < olPages - 2) nums.push('…');
          nums.push(olPages);
        }
        opager = '<div class="ymwp-pager">' +
          (page > 1 ? obtn(page - 1, '‹', false) : '<button class="ymwp-page" disabled>‹</button>') +
          nums.map((p) => p === '…' ? '<span class="ymwp-page-sep">…</span>' : obtn(p, String(p), p === page)).join('') +
          (page < olPages ? obtn(page + 1, '›', false) : '<button class="ymwp-page" disabled>›</button>') +
          '<span class="ymwp-pager-info">стр. ' + page + ' из ' + olPages + ' · ' + ol.total + ' шт. в Мастерской</span></div>';
      }
      onlineHtml = '<div class="ymwp-we-section">' +
        '<div class="ymwp-we-sect-title">Мастерская Steam — онлайн-поиск' +
        (ol.total ? ' (найдено ' + ol.total + ')' : '') + '</div>' +
        '<div class="ymwp-we-info">Это ещё не скачано. Нажми «Открыть в Steam» → подпишись там,' +
        ' потом «Найти обои Wallpaper Engine» — появятся в локальном списке.</div>' +
        (weState.hideNsfw && hidden > 0
          ? '<div class="ymwp-we-hidden18">Ещё ' + hidden + ' шт. на этой странице скрыто фильтром «Прятать 18+». ' +
            '<button class="ymwp-mini" data-we="show18">Показать</button></div>'
          : '') +
        (vis.length ? vis.map(onlineCard).join('')
          : '<div class="ymwp-we-info">Все результаты на этой странице скрыты фильтром 18+.</div>') +
        opager + '</div>';
    } else if (sameQuery && !ol.loading) {
      onlineHtml = '<div class="ymwp-we-section"><div class="ymwp-we-sect-title">Мастерская Steam — онлайн-поиск</div>' +
        '<div class="ymwp-we-info">В Мастерской по запросу «' + esc(f.qRaw) + '» ничего не найдено.</div></div>';
    }
  }

  box.innerHTML = onlineHtml + html;
}

// карточка сцены, уже импортированной в мод
function sceneCardFrom(it) {
  const st = it.stats || {};
  const bits = [];
  if (st.images) bits.push('картинок: ' + st.images);
  if (st.particles) bits.push('частиц: ' + st.particles);
  if (st.texts) bits.push('текста: ' + st.texts);
  if (st.sounds) bits.push('звуков: ' + st.sounds);
  const thumb = it.preview
    ? `<img class="ymwp-thumb" src="${esc(it.preview)}" alt="">`
    : '<div class="ymwp-thumb ympw-thumb-empty">WE</div>';
  return `<div class="ymwp-we-card" data-card="${esc(it.id)}">
    ${thumb}
    <div class="ymwp-we-meta">
      <div class="ymwp-we-title">${esc(it.title || it.id)}</div>
      <div class="ymwp-we-sub">${esc(bits.join(' · ') || 'сцена')}</div>
    </div>
    <div class="ymwp-we-actions">
      <button class="ymwp-mini is-primary" data-we="activate:${esc(it.id)}">Включить</button>
      <button class="ymwp-mini" data-we="delete:${esc(it.id)}">Удалить</button>
    </div>
  </div>`;
}

function renderWeList() {
  renderWeShell();
  renderWeResults();
}

async function handleWeAction(action, el) {
  const idx = action.indexOf(':');
  const cmd = idx < 0 ? action : action.slice(0, idx);
  const arg = idx < 0 ? '' : action.slice(idx + 1);

  if (cmd === 'refresh') {
    loadWePanel(true);
    if ((weState.filter || '').trim().length >= 2) requestOnlineSearch(weState.filter, 1);
    return;
  }
  if (cmd === 'tab') { weState.tab = arg; weState.page = 1; renderWeShell(); renderWeResults(); return; }
  if (cmd === 'osearch') {
    const q = (weState.filter || '').trim();
    if (q.length < 2) { showToast('Введите хотя бы 2 буквы'); return; }
    requestOnlineSearch(q, 1);
    return;
  }
  if (cmd === 'opage') {
    requestOnlineSearch(weState.online.query || weState.filter, Number(arg) || 1);
    return;
  }
  if (cmd === 'steam') {
    const res = await ipcRenderer.invoke('ymwp:we-open-steam', arg);
    if (res && res.ok) showToast('Открыл обои в Steam — подпишись, потом обнови список');
    else showToast('Не удалось открыть Steam: ' + ((res && res.error) || ''));
    return;
  }
  if (cmd === 'show18') {
    weState.hideNsfw = false;
    weState.page = 1;
    renderWeShell();
    renderWeResults();
    return;
  }
  if (cmd === 'page') {
    weState.page = Math.max(1, Number(arg) || 1);
    renderWeResults();
    const box = document.querySelector('[data-weresults]');
    if (box) { try { box.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
    return;
  }
  if (cmd === 'activate') {
    const res = await ipcRenderer.invoke('ymwp:set-wallpaper', { type: 'scene', id: arg });
    if (res && res.ok) showToast('Сцена включена');
    else showToast('Не удалось включить сцену');
    setTimeout(() => { loadSceneProps(); syncSceneAudio(); }, 1200);
    return;
  }
  if (cmd === 'delete') {
    if (!confirm('Удалить импортированную сцену?')) return;
    const res = await ipcRenderer.invoke('ymwp:we-delete', arg);
    if (res && res.ok) { showToast('Сцена удалена'); loadWePanel(true); }
    else showToast('Не удалось удалить');
    return;
  }
  if (cmd === 'install') {
    if (el) { el.disabled = true; el.textContent = 'Импорт…'; }
    try {
      const res = await ipcRenderer.invoke('ymwp:we-import', arg);
      if (res && res.ok) {
        showToast(res.kind === 'scene'
          ? 'Сцена установлена: ' + (res.title || res.id)
          : 'Видео-обои установлены');
        weState.loaded = false;
        loadWePanel(true);
      } else {
        showToast('Ошибка: ' + ((res && res.error) || 'неизвестная'));
        if (el) { el.disabled = false; el.textContent = 'Установить'; }
      }
    } catch (e) {
      showToast('Ошибка: ' + e.message);
      if (el) { el.disabled = false; el.textContent = 'Установить'; }
    }
    return;
  }
}

// поиск в списке обоев (делегированный ввод)
let weSearchTimer = 0;
let weOnlineTimer = 0;
document.addEventListener('input', (e) => {
  const el = e.target;
  if (!el || !el.hasAttribute || !el.hasAttribute('data-weinput')) return;
  weState.filter = el.value || '';
  weState.page = 1;
  clearTimeout(weSearchTimer);
  clearTimeout(weOnlineTimer);
  weSearchTimer = setTimeout(() => { renderWeResults(); }, 120);
  // онлайн-поиск запускаем по кнопке «Искать в Мастерской Steam» или Enter,
  // чтобы не долбить Steam на каждую букву
  weOnlineTimer = setTimeout(() => {
    const q = (el.value || '').trim();
    if (!q && weState.online.query) {
      weState.online = { query: '', page: 1, loading: false, error: null, items: [], total: 0, totalPages: 0, reqId: weState.online.reqId + 1 };
      renderWeResults();
    }
  }, 250);
}, true);

// Enter в поиске — сразу применить
document.addEventListener('keydown', (e) => {
  const el = e.target;
  if (!el || !el.hasAttribute || !el.hasAttribute('data-weinput')) return;
  if (e.key === 'Enter') {
    clearTimeout(weSearchTimer);
    clearTimeout(weOnlineTimer);
    renderWeResults();
    const q = (el.value || '').trim();
    if (q.length >= 2) requestOnlineSearch(q, 1);
  }
}, true);


function close() {
  const ov = document.getElementById('ymwp-overlay');
  if (ov) ov.classList.remove('open');
}

function resetAll() {
  const s = writeSettings({ ...DEFAULTS });
  applyToDom(s);
  const holder = document.getElementById('ymwp-panel-root');
  if (holder) renderInto(holder);
}

module.exports = { open, close, resetAll, applyToDom, readSettings };

// ---------- аудио-настройки активной сцены при старте ----------
setTimeout(() => { try { scheduleSceneAudioSync(); } catch (e) {} }, 2500);
setTimeout(() => { try { scheduleSceneAudioSync(); } catch (e) {} }, 8000);

// ---------- живое применение settings.json ----------
// Правка файла руками (или из скрипта) подхватывается без перезапуска
// приложения: панель тоже пишет в этот файл, поэтому просто следим за mtime.
(function watchSettingsFile() {
  let last = 0;
  setInterval(() => {
    try {
      const st = fs.statSync(SETTINGS_PATH);
      if (st.mtimeMs !== last) {
        if (last !== 0) applyToDom(readSettings());
        last = st.mtimeMs;
      }
    } catch (e) {}
  }, 600);
})();

// ============ Автозапуск кнопки настроек ============
// Кнопка должна появляться сразу при загрузке страницы, а не после
// первого открытия панели. Ждём появления сайдбара и вставляем шестерёнку.
(function bootGear() {
  const tryMount = () => {
    if (!document.body) return false;
    if (document.getElementById('ymwp-gear')) return true;
    if (!document.querySelector('aside[class*="Navbar_root"]')) return false;
    mountGearButton();
    logstep('gear mounted');
    return true;
  };
  if (tryMount()) return;
  // сайдбар рисуется позже — пробуем несколько раз и по MutationObserver
  let tries = 0;
  const iv = setInterval(() => {
    tries++;
    if (tryMount() || tries > 120) clearInterval(iv);
  }, 500);
  document.addEventListener('DOMContentLoaded', tryMount);
  try {
    new MutationObserver(() => { if (tryMount()) {} })
      .observe(document.documentElement, { childList: true, subtree: true });
  } catch {}
})();