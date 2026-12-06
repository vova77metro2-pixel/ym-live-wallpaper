'use strict';
// Клик/прокрутка по окну Яндекс Музыки (для тестов мода).
//   node tools/ymclick.js <x> <y> [double]
//   node tools/ymclick.js scroll <дельта> [x] [y]
// Координаты — относительно окна. Окно поднимается на передний план.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const isScroll = process.argv[2] === 'scroll';
const isHotkey = process.argv[2] === 'hotkey';
const isType = process.argv[2] === 'type';
const typeText = isType ? String(process.argv[3] || '') : '';
const wheelDelta = isScroll ? Number(process.argv[3] || 0) : 0;
let x = isScroll ? Number(process.argv[4] || 640) : Number(process.argv[2] || 0);
let y = isScroll ? Number(process.argv[5] || 400) : Number(process.argv[3] || 0);
if (!Number.isFinite(x)) x = 0;
if (!Number.isFinite(y)) y = 0;
const dbl = !isScroll && process.argv[4] === 'double';

const ps = `
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class Clk {
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr p);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public struct RECT { public int Left, Top, Right, Bottom; }
  public delegate bool EnumWindowsProc(IntPtr h, IntPtr p);
  static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
  static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
  const uint SWP_NOMOVE = 0x0002, SWP_NOSIZE = 0x0001, SWP_SHOWWINDOW = 0x0040;
  public static List<IntPtr> FindYM() {
    var found = new List<IntPtr>(); var pids = new HashSet<uint>();
    foreach (var p in System.Diagnostics.Process.GetProcesses()) {
      try { if (p.ProcessName.IndexOf("Музыка", StringComparison.OrdinalIgnoreCase) >= 0 ||
                p.ProcessName.IndexOf("YandexMusic", StringComparison.OrdinalIgnoreCase) >= 0) pids.Add((uint)p.Id); } catch {}
    }
    EnumWindows((h, p) => {
      if (!IsWindowVisible(h)) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pids.Contains(pid)) found.Add(h);
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static void Focus(IntPtr h) {
    ShowWindow(h, 9);
    SetWindowPos(h, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
    SetForegroundWindow(h); System.Threading.Thread.Sleep(500);
    SetWindowPos(h, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
    SetForegroundWindow(h); System.Threading.Thread.Sleep(400);
  }
  public static void Click(int x, int y, bool dbl) {
    SetCursorPos(x, y); System.Threading.Thread.Sleep(120);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
    if (dbl) { System.Threading.Thread.Sleep(60); mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero); mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero); }
  }
  public static void Hotkey() {
    keybd_event(0x11, 0, 0, UIntPtr.Zero); // CTRL down
    keybd_event(0x12, 0, 0, UIntPtr.Zero); // ALT down
    keybd_event(0x57, 0, 0, UIntPtr.Zero); // W down
    System.Threading.Thread.Sleep(80);
    keybd_event(0x57, 0, 2, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    keybd_event(0x11, 0, 2, UIntPtr.Zero);
  }
  public static void Wheel(int x, int y, int delta) {
    SetCursorPos(x, y); System.Threading.Thread.Sleep(120);
    mouse_event(0x0800, 0, 0, unchecked((uint)delta), UIntPtr.Zero);
  }
}
"@
$wins = [Clk]::FindYM()
if ($wins.Count -eq 0) { Write-Output "NO_WINDOW"; exit 1 }
$h = $wins[0]
if (-not ${isType ? '$true' : '$false'}) { [Clk]::Focus($h) }
$r = New-Object Clk+RECT
[Clk]::GetWindowRect($h, [ref]$r) | Out-Null
$px = $r.Left + ${x}
$py = $r.Top + ${y}
${isType ? ('Add-Type -AssemblyName System.Windows.Forms; $t=' + JSON.stringify(typeText) + '; foreach($ch in $t.ToCharArray()){ [System.Windows.Forms.SendKeys]::SendWait([string]$ch); Start-Sleep -Milliseconds 45 }') : isHotkey ? '[Clk]::Hotkey()' : (isScroll
  ? '[Clk]::Wheel($px, $py, ' + wheelDelta + ')'
  : '[Clk]::Click($px, $py, ' + (dbl ? '$true' : '$false') + ')')}
Write-Output "OK: action at ${'$'}px,${'$'}py"
`;

const tmp = path.join(os.tmpdir(), 'ymwp-click.ps1');
fs.writeFileSync(tmp, '\uFEFF' + ps, 'utf8');
try {
  const out = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', tmp], {
    encoding: 'utf8', timeout: 30000
  }).trim();
  console.log(out);
} catch (e) {
  console.log('FAIL ' + (e.stdout || e.message));
  process.exit(1);
}
