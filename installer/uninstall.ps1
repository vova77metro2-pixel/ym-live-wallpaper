# Удаление мода YM Live Wallpaper.
# Возвращает Яндекс Музыку в исходное состояние из бэкапов:
#   resources\original.asar  ->  app.asar
#   Яндекс Музыка.exe.original  ->  Яндекс Музыка.exe
#   app-update.yml.bak  ->  app-update.yml (возврат автообновления)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  YM Live Wallpaper — удаление" -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan
Write-Host ""

$candidates = @(
  (Join-Path $env:LOCALAPPDATA 'Programs\YandexMusic'),
  (Join-Path $env:LOCALAPPDATA 'YandexMusic'),
  (Join-Path $env:LOCALAPPDATA 'Programs\yandex-music')
)
$appDir = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $appDir) {
  Write-Host "Яндекс Музыка не найдена — удалять нечего." -ForegroundColor Yellow
  Read-Host "Enter для выхода"; exit 0
}

Write-Host "[1/3] Закрываю Яндекс Музыку..."
for ($i = 0; $i -lt 10; $i++) {
  $procs = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*YandexMusic*' }
  if (-not $procs) { break }
  $procs | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 500
}

Write-Host "[2/3] Возвращаю исходные файлы..."
$resDir = Join-Path $appDir 'resources'
$origAsar = Join-Path $resDir 'original.asar'
$appAsar = Join-Path $resDir 'app.asar'
if (Test-Path $origAsar) {
  Copy-Item $origAsar $appAsar -Force
  Write-Host "  app.asar восстановлен" -ForegroundColor Green
} else {
  Write-Host "  original.asar не найден — пропуск" -ForegroundColor Yellow
}

$exe = Get-ChildItem $appDir -Filter '*.exe' -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -notmatch 'uninstall|elevate|update' -and $_.Length -gt 1000000 } |
  Select-Object -First 1
if ($exe) {
  $exeBackup = "$($exe.FullName).original"
  if (Test-Path $exeBackup) {
    Copy-Item $exeBackup $exe.FullName -Force
    Write-Host "  exe восстановлен" -ForegroundColor Green
  } else {
    Write-Host "  бэкап exe не найден — пропуск" -ForegroundColor Yellow
  }
}

$ymlBak = Join-Path $resDir 'app-update.yml.bak'
if (Test-Path $ymlBak) {
  Copy-Item $ymlBak (Join-Path $resDir 'app-update.yml') -Force
  Write-Host "  автообновление возвращено" -ForegroundColor Green
}

Write-Host "[3/3] Готово."
Write-Host ""
Write-Host "Мод удалён, Яндекс Музыка в исходном виде." -ForegroundColor Green
Write-Host "Настройки остались в: $env:APPDATA\ym-live-wallpaper\" -ForegroundColor Yellow
Write-Host "(удалите папку вручную, если они больше не нужны)"
Write-Host ""
Read-Host "Нажмите Enter для выхода"
