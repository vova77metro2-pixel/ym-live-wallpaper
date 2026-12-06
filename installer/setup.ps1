# YM Live Wallpaper v2.1.0 — установка
# Живые обои (видео + Wallpaper Engine), визуализатор, настройка интерфейса
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

function Write-Head($t) { Write-Host ""; Write-Host $t -ForegroundColor Cyan }
function Write-Ok($t)   { Write-Host "  [OK] $t" -ForegroundColor Green }
function Write-Warn($t) { Write-Host "  [!]  $t" -ForegroundColor Yellow }
function Write-Err($t)  { Write-Host "  [X]  $t" -ForegroundColor Red }

Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  YM Live Wallpaper v2.1.0" -ForegroundColor Cyan
Write-Host "  Живые обои: видео + Wallpaper Engine" -ForegroundColor Cyan
Write-Host "  Визуализатор + настройка интерфейса" -ForegroundColor Cyan
Write-Host "  для Яндекс Музыки" -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan

# ---------- 1. Проверка, что Яндекс Музыка установлена ----------
Write-Head "[1/5] Ищу Яндекс Музыку..."
$candidates = @(
  (Join-Path $env:LOCALAPPDATA 'Programs\YandexMusic'),
  (Join-Path $env:LOCALAPPDATA 'YandexMusic'),
  (Join-Path $env:LOCALAPPDATA 'Programs\yandex-music')
)
$appDir = $candidates | Where-Object { Test-Path (Join-Path $_ 'resources\app.asar') } | Select-Object -First 1
if (-not $appDir) {
  Write-Err "Яндекс Музыка не найдена."
  Write-Host ""
  Write-Host "  Скачайте и установите её: https://music.yandex.ru/download/" -ForegroundColor Yellow
  Write-Host "  Потом запустите этот установщик снова." -ForegroundColor Yellow
  Write-Host ""
  Read-Host "Нажмите Enter для выхода"
  exit 1
}
Write-Ok "Найдена: $appDir"

# ---------- 2. Закрываем приложение ----------
Write-Head "[2/5] Закрываю Яндекс Музыку..."
$killed = $false
for ($i = 0; $i -lt 10; $i++) {
  $procs = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*YandexMusic*' }
  if (-not $procs) { break }
  $procs | Stop-Process -Force -ErrorAction SilentlyContinue
  $killed = $true
  Start-Sleep -Milliseconds 500
}
$left = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*YandexMusic*' }
if ($left) {
  Write-Err "Не удалось закрыть приложение. Закройте его вручную (и в трее) и запустите снова."
  Read-Host "Нажмите Enter для выхода"
  exit 1
}
if ($killed) { Write-Ok "Приложение закрыто" } else { Write-Ok "Приложение не было запущено" }

# ---------- 3. Применяем патч ----------
Write-Head "[3/5] Устанавливаю мод..."
$nodeExe = Join-Path $root 'node.exe'
if (-not (Test-Path $nodeExe)) { $nodeExe = 'node' }
& $nodeExe (Join-Path $root 'patch.js') (Join-Path $appDir 'resources')
if ($LASTEXITCODE -ne 0) {
  Write-Err "Патч не применился."
  Write-Host "  Частые причины:" -ForegroundColor Yellow
  Write-Host "   - антивирус держит файлы: подождите 20 секунд и повторите" -ForegroundColor Yellow
  Write-Host "   - архив распакован не полностью (нет папки node_modules)." -ForegroundColor Yellow
  Write-Host "     Распакуйте ZIP заново целиком (правый клик -> Извлечь все)." -ForegroundColor Yellow
  Write-Host "   - если в тексте ошибки 'Cannot find module' — именно это." -ForegroundColor Yellow
  Read-Host "Нажмите Enter для выхода"
  exit 1
}
Write-Ok "Мод установлен"

# ---------- 4. Отключаем автообновление ----------
Write-Head "[4/5] Отключаю автообновление..."
$resDir = Join-Path $appDir 'resources'
$yml = Join-Path $resDir 'app-update.yml'
if (Test-Path $yml) {
  if (-not (Test-Path "$yml.bak")) { Copy-Item $yml "$yml.bak" -Force }
  @"
# YM Live Wallpaper: автообновление отключено модом.
provider: generic
url: http://127.0.0.1:1/disabled
useMultipleRangeRequest: false
updaterCacheDirName: yandexmusic-updater
"@ | Out-File $yml -Encoding utf8
  Write-Ok "Фид обновлений перенаправлен в никуда"
}
$updCache = Join-Path $env:LOCALAPPDATA 'yandexmusic-updater\pending'
if (Test-Path $updCache) {
  Remove-Item "$updCache\*" -Recurse -Force -ErrorAction SilentlyContinue
  Write-Ok "Очищены скачанные обновления"
}

# ---------- 5. Папки для обоев ----------
Write-Head "[5/5] Готовлю папки для обоев..."
$wall = Join-Path $env:APPDATA 'ym-live-wallpaper\wallpapers'
New-Item -ItemType Directory -Force -Path $wall | Out-Null
$scenes = Join-Path $env:APPDATA 'ym-live-wallpaper\scenes'
New-Item -ItemType Directory -Force -Path $scenes | Out-Null
Write-Ok $wall
Write-Ok $scenes

Write-Host ""
Write-Host "============================================" -ForegroundColor Green
Write-Host "  ГОТОВО!" -ForegroundColor Green
Write-Host "============================================" -ForegroundColor Green
Write-Host ""
Write-Host "  Запустите Яндекс Музыку." -ForegroundColor White
Write-Host ""
Write-Host "  Настройки обоев:" -ForegroundColor White
Write-Host "    - шестерёнка в левом верхнем углу сайдбара" -ForegroundColor Yellow
Write-Host "    - или Ctrl+Alt+W" -ForegroundColor Yellow
Write-Host ""
Write-Host "  Обои из Wallpaper Engine:" -ForegroundColor White
Write-Host "    панель -> Сцены WE -> 'Найти обои Wallpaper Engine'" -ForegroundColor Yellow
Write-Host ""
Write-Host "  Аудио-визуализатор:" -ForegroundColor White
Write-Host "    панель -> Визуализатор -> Захват звука" -ForegroundColor Yellow
Write-Host ""
Write-Host "  Свои видео (.mp4) кладите в:" -ForegroundColor White
Write-Host "    $wall" -ForegroundColor Yellow
Write-Host "  или панель -> Обои -> Выбрать видео..." -ForegroundColor Yellow
Write-Host ""
Write-Host "  Автообновление отключено: мод не слетит." -ForegroundColor White
$scenes = Join-Path $env:APPDATA 'ym-live-wallpaper\scenes'
New-Item -ItemType Directory -Force -Path $scenes | Out-Null
Write-Host "  Импортированные сцены WE: $scenes" -ForegroundColor DarkGray
Write-Host ""
Read-Host "Нажмите Enter для выхода"
