# Сборка установщика YM Live Wallpaper.
#
#   powershell -ExecutionPolicy Bypass -File tools\build-installer.ps1
#
# Собирает dist\YM-LiveWallpaper-Setup-v2 из отслеживаемых в репозитории файлов:
#   installer\*        — setup.ps1, uninstall.ps1, ПРОЧТИ МЕНЯ.txt, батники
#   loader\*.js        — код мода
#   tools\patch.js     — патчер, tools\unpatch.js — откат
#   README.md
#   node_modules\      — @electron/asar, resedit и их зависимости
#                        (без них на чужой машине "Cannot find module '@electron/asar'")
#   node.exe           — берётся из старой сборки dist или из PATH
#
# ВАЖНО: после сборки скрипт проверяет, что в установщике НЕТ медиафайлов
# (mp4/mov/webm/png/jpg/...) — личные видео/картинки не должны попадать
# в публичный архив. Если найдёт — падает.
#
# Затем папка пакуется в dist\YM-LiveWallpaper-Setup-v2.zip.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist\YM-LiveWallpaper-Setup-v2'
$zip = Join-Path $root 'dist\YM-LiveWallpaper-Setup-v2.zip'

function Write-Ok($t) { Write-Host "  [OK] $t" -ForegroundColor Green }
function Write-Err($t) { Write-Host "  [X] $t" -ForegroundColor Red }

Write-Host "Сборка установщика..." -ForegroundColor Cyan

# 1. Старую сборку не трогаем целиком: node.exe (100 МБ) не хочется качать заново
New-Item -ItemType Directory -Force -Path $dist | Out-Null
$nodeExe = Join-Path $dist 'node.exe'
if (-not (Test-Path $nodeExe)) {
  $fromPath = (Get-Command node.exe -ErrorAction SilentlyContinue)
  if ($fromPath) { $nodeExeSource = $fromPath.Source } else { $nodeExeSource = $null }
  if ($nodeExeSource) {
    Copy-Item $nodeExeSource $nodeExe -Force
    Write-Ok "node.exe взят из PATH: $nodeExeSource"
  } else {
    Write-Err "node.exe не найден — положите его в $dist вручную (нужен для установки без Node.js)"
    exit 1
  }
}

# 2. Код мода
$loaderDst = Join-Path $dist 'loader'
New-Item -ItemType Directory -Force -Path $loaderDst | Out-Null
Get-ChildItem (Join-Path $root 'loader') -Filter '*.js' | Copy-Item -Destination $loaderDst -Force
Copy-Item (Join-Path $root 'loader\package.json') $loaderDst -Force
Write-Ok "loader\*.js"

# 3. Скрипты установщика
Get-ChildItem (Join-Path $root 'installer') -File | Copy-Item -Destination $dist -Force
Write-Ok "installer\*"

# 4. Патчер/откат + README
Copy-Item (Join-Path $root 'tools\patch.js') (Join-Path $dist 'patch.js') -Force
Copy-Item (Join-Path $root 'tools\unpatch.js') (Join-Path $dist 'unpatch.js') -Force
Copy-Item (Join-Path $root 'README.md') (Join-Path $dist 'README.md') -Force
Write-Ok "patch.js / unpatch.js / README.md"

# 5. node_modules (только то, что нужно patch.js/unpatch.js)
$mods = @('@electron','balanced-match','brace-expansion','commander','concat-map','fs.realpath',
          'glob','inflight','inherits','minimatch','once','path-is-absolute','pe-library','resedit','wrappy')
$nmDst = Join-Path $dist 'node_modules'
New-Item -ItemType Directory -Force -Path $nmDst | Out-Null
foreach ($m in $mods) {
  $src = Join-Path $root "node_modules\$m"
  if (-not (Test-Path $src)) {
    Write-Err "нет зависимости node_modules\$m — выполните npm install"
    exit 1
  }
  $dstPath = Join-Path $nmDst $m
  if (Test-Path $dstPath) { Remove-Item $dstPath -Recurse -Force }
  Copy-Item $src $dstPath -Recurse -Force
}
Write-Ok "node_modules ($($mods.Count) пакетов)"

# 6. ПАМЯТКА: никаких личных медиафайлов
$media = Get-ChildItem $dist -Recurse -File |
  Where-Object { $_.Extension -match '^\.(mp4|mov|webm|avi|mkv|png|jpe?g|gif|bmp|webp|wav|mp3)$' }
if ($media) {
  Write-Err "в установщике найдены медиафайлы — личные файлы нельзя публиковать:"
  $media | ForEach-Object { Write-Host ("    " + $_.FullName) -ForegroundColor Red }
  Write-Host "  Удалите их (например, wallpapers\test.mp4) и повторите сборку." -ForegroundColor Yellow
  exit 1
}
Write-Ok "медиафайлов в установщике нет (проверка пройдена)"

# 7. ZIP
if (Test-Path $zip) { Remove-Item $zip -Force }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($dist, $zip, [System.IO.Compression.CompressionLevel]::Optimal, $false)
$size = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Ok "ZIP: $zip ($size МБ)"
Write-Host "Готово. Проверьте установку из ЧИСТОЙ папки вне репозитория." -ForegroundColor Cyan
