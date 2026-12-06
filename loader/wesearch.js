// YM Live Wallpaper — онлайн-поиск обоев в Мастерской Steam.
//
// Страница поиска Workshop отдаёт HTML, в котором лежит JSON с результатами
// (тот же, что использует сайт). Здесь мы декодируем экранированную строку,
// вытаскиваем массив results и разбираем его как обычный JSON.
//
// Поиск ничего не скачивает: пользователь открывает страницу обоев в Steam,
// подписывается там, после чего мод подхватит их в локальном списке.
'use strict';

const https = require('https');

const APPID = '431960';
const CACHE_TTL = 5 * 60 * 1000;
const cache = new Map();

function httpsGetText(url, timeoutMs) {
  return new Promise((resolve) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) YM-LiveWallpaper',
        'Accept-Language': 'ru,en;q=0.8',
        Accept: 'text/html,application/xhtml+xml'
      },
      timeout: timeoutMs || 15000
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ error: e.message }));
  });
}

// Экранированная JSON-строка внутри страницы -> обычный текст
function decodeEmbeddedJson(html) {
  return String(html || '')
    .replace(/\\"/g, '"')
    .replace(/\\n/g, ' ')
    .replace(/\\r/g, ' ')
    .replace(/\\t/g, ' ')
    .replace(/\\\//g, '/');
}

// Достаём сбалансированный JSON-массив, начиная с marker (например '"results":')
function extractJsonArray(text, marker) {
  const at = text.indexOf(marker);
  if (at < 0) return null;
  const start = text.indexOf('[', at + marker.length - 1);
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function numero(text, key) {
  const m = new RegExp('"' + key + '":(\\d+)').exec(text);
  return m ? Number(m[1]) : 0;
}

function itemType(tags) {
  const t = tags.map((x) => String(x).toLowerCase());
  if (t.includes('video')) return 'video';
  if (t.includes('scene')) return 'scene';
  if (t.includes('web')) return 'web';
  if (t.includes('application')) return 'application';
  return '';
}

// 18+ в Workshop помечается тегом Mature / Questionable либо content_descriptorids
function itemNsfw(tags, descriptors) {
  const t = tags.map((x) => String(x).toLowerCase());
  if (t.some((x) => /^(mature|questionable|adult|nsfw|hentai)$/.test(x))) return true;
  // 1 = "Some Nudity or Sexual Content", 3 = "Adult Only Sexual Content"
  return (descriptors || []).some((d) => d === 1 || d === 3 || d === 4);
}

function parseWorkshopSearchPage(html, page) {
  const text = decodeEmbeddedJson(html);
  const arrText = extractJsonArray(text, '"results":');
  let results = [];
  if (arrText) {
    try { results = JSON.parse(arrText); } catch (e) { results = []; }
  }
  const items = results.map((r) => {
    const tags = (r.tags || []).map((t) => (typeof t === 'string' ? t : t.tag)).filter(Boolean);
    return {
      id: String(r.publishedfileid || ''),
      title: String(r.title || ''),
      preview: String(r.preview_url || ''),
      desc: String(r.short_description || '').replace(/\s+/g, ' ').slice(0, 240),
      subs: Number(r.subscriptions || 0),
      favorited: Number(r.favorited || 0),
      size: Number(r.file_size || 0),
      tags,
      type: itemType(tags),
      nsfw: itemNsfw(tags, r.content_descriptorids || []),
      online: true
    };
  }).filter((x) => x.id);

  return {
    items,
    total: numero(text, 'total_count'),
    totalPages: Math.min(500, numero(text, 'total_pages')),
    page: numero(text, 'current_page') || page || 1
  };
}

async function searchWorkshopOnline(query, page, opts) {
  const q = String(query || '').trim();
  const p = Math.max(1, Number(page) || 1);
  if (!q) return { ok: true, query: '', items: [], total: 0, totalPages: 0, page: 1 };
  const includeNsfw = !!(opts && opts.includeNsfw);
  const key = q.toLowerCase() + '|' + p;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.data;

  const url = 'https://steamcommunity.com/workshop/browse/?appid=' + APPID +
    '&searchtext=' + encodeURIComponent(q) +
    '&browsesort=textsearch&section=readytouseitems&numperpage=30&p=' + p;
  const res = await httpsGetText(url);
  if (res.error) return { ok: false, error: 'нет связи со Steam: ' + res.error, query: q, page: p, items: [] };
  if (res.status !== 200) return { ok: false, error: 'Steam вернул ' + res.status, query: q, page: p, items: [] };

  const parsed = parseWorkshopSearchPage(res.body, p);
  const data = {
    ok: true,
    query: q,
    page: parsed.page,
    total: parsed.total,
    totalPages: parsed.totalPages,
    items: parsed.items,
    nsfwCount: parsed.items.filter((i) => i.nsfw).length,
    includeNsfw
  };
  cache.set(key, { at: Date.now(), data });
  return data;
}

module.exports = { searchWorkshopOnline, parseWorkshopSearchPage, httpsGetText };
