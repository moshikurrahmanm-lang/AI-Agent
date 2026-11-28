import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CONFIG_PATH = path.join(__dirname, "config.json");

function loadConfig() {
  let fileCfg = {};
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      fileCfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
    }
  } catch (err) {
    console.error("[Mayra PC Agent] Failed to read config.json:", err.message);
  }

  const serverUrl = (process.env.MAYRA_SERVER_URL || fileCfg.serverUrl || "")
    .trim()
    .replace(/\/+$/, "");
  const bridgeToken = (process.env.MAYRA_BRIDGE_TOKEN || fileCfg.bridgeToken || "").trim();
  return { serverUrl, bridgeToken };
}

const { serverUrl, bridgeToken } = loadConfig();

if (!serverUrl || !bridgeToken) {
  console.error(
    "[Mayra PC Agent] Missing serverUrl or bridgeToken in config.json.\n" +
      "Please download the fresh PC Desktop Agent (.zip) from Mayra's Apps Center.",
  );
  process.exit(1);
}

const PLATFORM = process.platform; // 'win32' | 'darwin' | 'linux'
const HOSTNAME = os.hostname();

const PROTECTED_PROCESSES = new Set([
  "explorer",
  "svchost",
  "csrss",
  "wininit",
  "lsass",
  "dwm",
  "system",
  "registry",
  "smss",
  "services",
  "winlogon",
  "fontdrvhost",
  "sihost",
  "ctfmon",
  "finder",
  "windowserver",
  "launchd",
  "systemd",
  "xorg",
  "gnome-shell",
]);

const APP_ALIASES = {
  chrome: ["google chrome", "chrome"],
  edge: ["microsoft edge", "msedge", "edge"],
  firefox: ["mozilla firefox", "firefox"],
  vscode: ["visual studio code", "code", "vs code"],
  "vs code": ["visual studio code", "code"],
  notepad: ["notepad"],
  calc: ["calculator", "calc"],
  calculator: ["calculator", "calc"],
  paint: ["paint", "mspaint"],
  word: ["microsoft word", "word", "winword"],
  excel: ["microsoft excel", "excel"],
  powerpoint: ["microsoft powerpoint", "powerpoint", "powerpnt"],
  explorer: ["file explorer", "explorer"],
  "file explorer": ["file explorer", "explorer"],
  terminal: ["windows terminal", "terminal", "wt", "command prompt", "cmd", "powershell"],
  cmd: ["command prompt", "cmd"],
  powershell: ["windows powershell", "powershell"],
  vlc: ["vlc media player", "vlc"],
  spotify: ["spotify"],
  whatsapp: ["whatsapp"],
  messenger: ["messenger"],
  telegram: ["telegram desktop", "telegram"],
  discord: ["discord"],
  zoom: ["zoom", "zoom workplace"],
  settings: ["settings", "system settings"],
  obs: ["obs studio", "obs64", "obs"],
  steam: ["steam"],
};

function slugify(input) {
  return String(input || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

let discoveredCatalog = [];
let latestDesktopTelemetry = null;

function detectMediaWindows(windows) {
  const hints = [];
  for (const w of windows) {
    const title = String(w.title || "").trim();
    const proc = String(w.processName || "").toLowerCase();
    if (!title) continue;
    if (
      proc.includes("vlc") ||
      proc.includes("photos") ||
      proc.includes("wmplayer") ||
      proc.includes("video") ||
      proc.includes("potplayer") ||
      proc.includes("mpv") ||
      proc.includes("spotify") ||
      /youtube|vimeo|netflix|twitch|mp4|mkv|avi|webm|\.png|\.jpg|\.jpeg|\.webp|\.gif|photos/i.test(
        title,
      )
    ) {
      hints.push(`${w.processName}: ${title}`.slice(0, 120));
    }
  }
  return hints.slice(0, 10);
}

// Fixed Windows PowerShell script (all inputs passed strictly via env vars when acting)
const WIN_DISCOVER_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
[StructLayout(LayoutKind.Sequential)]
public struct MAYRA_RECT { public int Left; public int Top; public int Right; public int Bottom; }
public class MayraWinApi {
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out MAYRA_RECT lpRect);
}
"@

$cursor = [System.Windows.Forms.Cursor]::Position
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$fgHwnd = [MayraWinApi]::GetForegroundWindow()
$fgTitle = ''
$fgProc = ''

$runningMap = @{}
$taskbarWindows = New-Object System.Collections.ArrayList

Get-Process | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | ForEach-Object {
  $pName = $_.ProcessName.ToLower()
  $isMin = [MayraWinApi]::IsIconic($_.MainWindowHandle)
  $isActive = ($_.MainWindowHandle -eq $fgHwnd)
  $rect = New-Object MAYRA_RECT
  $hasRect = [MayraWinApi]::GetWindowRect($_.MainWindowHandle, [ref]$rect)

  if ($isActive) {
    $fgTitle = $_.MainWindowTitle
    $fgProc = $_.ProcessName
  }

  if ($_.MainWindowTitle) {
    $winEntry = @{
      title = $_.MainWindowTitle
      processName = $_.ProcessName
      minimized = $isMin
      active = $isActive
    }
    if ($hasRect) {
      $winEntry.bounds = @{
        x = $rect.Left
        y = $rect.Top
        w = ($rect.Right - $rect.Left)
        h = ($rect.Bottom - $rect.Top)
      }
    }
    $null = $taskbarWindows.Add($winEntry)
  }

  if (-not $runningMap.ContainsKey($pName)) {
    $runningMap[$pName] = @{
      exeName = $_.ProcessName
      title = $_.MainWindowTitle
      minimized = $isMin
      pids = @($_.Id)
    }
  } else {
    $runningMap[$pName].pids += $_.Id
    if (-not $isMin) { $runningMap[$pName].minimized = $false }
    if ($_.MainWindowTitle -and -not $runningMap[$pName].title) {
      $runningMap[$pName].title = $_.MainWindowTitle
    }
  }
}

$apps = New-Object System.Collections.ArrayList

# 1. Start Apps (UWP, Store, Classic shortcuts registered in Windows Start)
Get-StartApps | ForEach-Object {
  if ($_.Name -and $_.AppID) {
    $null = $apps.Add(@{
      name = $_.Name
      appUserModelId = $_.AppID
      source = 'startapps'
    })
  }
}

# 2. Start Menu .lnk shortcuts
$wsh = New-Object -ComObject WScript.Shell
$menuDirs = @(
  "$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs",
  "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs"
)
foreach ($dir in $menuDirs) {
  if (Test-Path $dir) {
    Get-ChildItem -Path $dir -Filter *.lnk -Recurse | Select-Object -First 200 | ForEach-Object {
      try {
        $sc = $wsh.CreateShortcut($_.FullName)
        if ($sc.TargetPath -and ($sc.TargetPath -match '\\.exe$')) {
          $baseName = [System.IO.Path]::GetFileNameWithoutExtension($_.Name)
          $exeBase = [System.IO.Path]::GetFileNameWithoutExtension($sc.TargetPath)
          $null = $apps.Add(@{
            name = $baseName
            launchPath = $sc.TargetPath
            exeName = $exeBase
            source = 'shortcut'
          })
        }
      } catch {}
    }
  }
}

# 3. Registry installed programs with executable icon
$regPaths = @(
  'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
)
foreach ($rp in $regPaths) {
  Get-ItemProperty $rp | Where-Object { $_.DisplayName -and $_.DisplayIcon } | Select-Object -First 150 | ForEach-Object {
    $icon = ($_.DisplayIcon -split ',')[0].Trim('"').Trim()
    if ($icon -match '\\.exe$' -and (Test-Path $icon)) {
      $exeBase = [System.IO.Path]::GetFileNameWithoutExtension($icon)
      $null = $apps.Add(@{
        name = $_.DisplayName.Trim()
        launchPath = $icon
        exeName = $exeBase
        source = 'registry'
      })
    }
  }
}

$output = @{
  running = $runningMap
  apps = $apps
  desktop = @{
    mouseX = $cursor.X
    mouseY = $cursor.Y
    screenWidth = $bounds.Width
    screenHeight = $bounds.Height
    activeWindowTitle = $fgTitle
    activeProcessName = $fgProc
    taskbarWindows = $taskbarWindows
  }
}
$output | ConvertTo-Json -Depth 5 -Compress
`;

const WIN_CAPTURE_SCREEN_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
if ($bounds.Width -le 0 -or $bounds.Height -le 0) {
  $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
}

$bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Left, $bounds.Top, 0, 0, $bounds.Size)

# Draw clear visible cursor marker at real OS cursor coordinates
$cursor = [System.Windows.Forms.Cursor]::Position
$cx = $cursor.X - $bounds.Left
$cy = $cursor.Y - $bounds.Top
$penOuter = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(230, 255, 50, 130), 4)
$penInner = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(245, 255, 255, 255), 2)
$g.DrawEllipse($penOuter, $cx - 14, $cy - 14, 28, 28)
$g.DrawEllipse($penInner, $cx - 8, $cy - 8, 16, 16)
$penOuter.Dispose()
$penInner.Dispose()
$g.Dispose()

$maxW = 1280
$outW = $bounds.Width
$outH = $bounds.Height
$finalBmp = $bmp
if ($bounds.Width -gt $maxW) {
  $outW = $maxW
  $outH = [int][Math]::Round($bounds.Height * ($maxW / $bounds.Width))
  $finalBmp = New-Object System.Drawing.Bitmap($outW, $outH)
  $sg = [System.Drawing.Graphics]::FromImage($finalBmp)
  $sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $sg.DrawImage($bmp, 0, 0, $outW, $outH)
  $sg.Dispose()
  $bmp.Dispose()
}

$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
$encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
$encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, 62L)

$ms = New-Object System.IO.MemoryStream
$finalBmp.Save($ms, $codec, $encParams)
$finalBmp.Dispose()
$b64 = [Convert]::ToBase64String($ms.ToArray())
$ms.Dispose()

@{
  width = $outW
  height = $outH
  mouseX = $cursor.X
  mouseY = $cursor.Y
  screenWidth = $bounds.Width
  screenHeight = $bounds.Height
  base64 = $b64
} | ConvertTo-Json -Compress
`;

const WIN_INPUT_CONTROL_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class MayraInputApi {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint cButtons, UIntPtr dwExtraInfo);
}
"@

$action = $env:MAYRA_INPUT_ACTION
if ($action -eq 'click') {
  $x = [int]$env:MAYRA_MOUSE_X
  $y = [int]$env:MAYRA_MOUSE_Y
  $btn = $env:MAYRA_MOUSE_BTN
  [MayraInputApi]::SetCursorPos($x, $y) | Out-Null
  Start-Sleep -Milliseconds 60
  if ($btn -eq 'right') {
    [MayraInputApi]::mouse_event(0x0008, 0, 0, 0, [UIntPtr]::Zero)
    [MayraInputApi]::mouse_event(0x0010, 0, 0, 0, [UIntPtr]::Zero)
  } elseif ($btn -eq 'double') {
    [MayraInputApi]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    [MayraInputApi]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 50
    [MayraInputApi]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    [MayraInputApi]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  } else {
    [MayraInputApi]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    [MayraInputApi]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  }
  Write-Output "clicked:$x,$y"
  exit 0
}

if ($action -eq 'type_and_key') {
  $text = $env:MAYRA_TYPE_TEXT
  $pressEnter = $env:MAYRA_PRESS_ENTER
  $keyName = $env:MAYRA_KEY_NAME
  if ($text) {
    $escaped = $text -replace '([+^%~(){}\\[\\]])', '{$1}'
    [System.Windows.Forms.SendKeys]::SendWait($escaped)
  }
  if ($pressEnter -eq 'true') {
    [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
  } elseif ($keyName) {
    switch ($keyName.ToLower()) {
      'enter' { [System.Windows.Forms.SendKeys]::SendWait('{ENTER}') }
      'tab' { [System.Windows.Forms.SendKeys]::SendWait('{TAB}') }
      'escape' { [System.Windows.Forms.SendKeys]::SendWait('{ESC}') }
      'esc' { [System.Windows.Forms.SendKeys]::SendWait('{ESC}') }
      'backspace' { [System.Windows.Forms.SendKeys]::SendWait('{BACKSPACE}') }
      'space' { [System.Windows.Forms.SendKeys]::SendWait(' ') }
      default { [System.Windows.Forms.SendKeys]::SendWait($keyName) }
    }
  }
  Write-Output "sent_keys"
  exit 0
}
`;

const WIN_WINDOW_OP_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class MayraWinCtrl {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@

$op = $env:MAYRA_OP
$exeTarget = ($env:MAYRA_EXE_NAME + '').ToLower()
$nameTarget = ($env:MAYRA_APP_NAME + '').ToLower()
$launchPath = $env:MAYRA_LAUNCH_PATH
$aumid = $env:MAYRA_AUMID

$procs = Get-Process | Where-Object {
  $_.MainWindowHandle -ne [IntPtr]::Zero -and (
    ($exeTarget -and $_.ProcessName.ToLower() -eq $exeTarget) -or
    ($nameTarget -and $_.MainWindowTitle.ToLower().Contains($nameTarget)) -or
    ($nameTarget -and $_.ProcessName.ToLower().Contains($nameTarget))
  )
}

if ($op -eq 'minimize') {
  foreach ($p in $procs) {
    [MayraWinCtrl]::ShowWindow($p.MainWindowHandle, 6) | Out-Null
  }
  Write-Output "minimized:$($procs.Count)"
  exit 0
}

if ($op -eq 'close') {
  foreach ($p in $procs) {
    $closed = $p.CloseMainWindow()
    if (-not $closed) {
      Stop-Process -Id $p.Id -ErrorAction SilentlyContinue
    }
  }
  if ($procs.Count -eq 0 -and $exeTarget) {
    Get-Process -Name $exeTarget -ErrorAction SilentlyContinue | Stop-Process -ErrorAction SilentlyContinue
  }
  Write-Output "closed:$($procs.Count)"
  exit 0
}

if ($op -eq 'open' -or $op -eq 'restore') {
  if ($procs.Count -gt 0) {
    foreach ($p in $procs) {
      [MayraWinCtrl]::ShowWindow($p.MainWindowHandle, 9) | Out-Null
      [MayraWinCtrl]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
    }
    Write-Output "restored:$($procs.Count)"
    exit 0
  }
  if ($launchPath -and (Test-Path $launchPath)) {
    Start-Process -FilePath $launchPath
    Write-Output "launched:path"
    exit 0
  }
  if ($aumid) {
    Start-Process -FilePath "explorer.exe" -ArgumentList "shell:AppsFolder\\$aumid"
    Write-Output "launched:aumid"
    exit 0
  }
  Write-Output "not_found"
  exit 1
}
`;

async function discoverWindowsApps() {
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", WIN_DISCOVER_SCRIPT],
    { shell: false, timeout: 15000, maxBuffer: 4 * 1024 * 1024 },
  );
  if (!stdout || !stdout.trim()) return [];
  const parsed = JSON.parse(stdout.trim());
  const runningMap = parsed.running || {};
  const rawApps = Array.isArray(parsed.apps) ? parsed.apps : [];
  if (parsed.desktop && typeof parsed.desktop === "object") {
    const rawWin = Array.isArray(parsed.desktop.taskbarWindows)
      ? parsed.desktop.taskbarWindows.slice(0, 40)
      : [];
    latestDesktopTelemetry = {
      mouseX: Number(parsed.desktop.mouseX) || 0,
      mouseY: Number(parsed.desktop.mouseY) || 0,
      screenWidth: Number(parsed.desktop.screenWidth) || 0,
      screenHeight: Number(parsed.desktop.screenHeight) || 0,
      activeWindowTitle: String(parsed.desktop.activeWindowTitle || ""),
      activeProcessName: String(parsed.desktop.activeProcessName || ""),
      taskbarWindows: rawWin,
      mediaDetected: detectMediaWindows(rawWin),
    };
  }

  const deduped = new Map();

  for (const item of rawApps) {
    const cleanName = String(item.name || "").trim();
    if (!cleanName || cleanName.length < 2) continue;
    const key = cleanName.toLowerCase();
    const existing = deduped.get(key) || {
      name: cleanName,
      exeName: undefined,
      launchPath: undefined,
      appUserModelId: undefined,
    };
    if (!existing.exeName && item.exeName) existing.exeName = String(item.exeName);
    if (!existing.launchPath && item.launchPath) existing.launchPath = String(item.launchPath);
    if (!existing.appUserModelId && item.appUserModelId) {
      existing.appUserModelId = String(item.appUserModelId);
    }
    deduped.set(key, existing);
  }

  // Also ensure any currently running GUI window not in Start Menu appears
  for (const [procKey, procInfo] of Object.entries(runningMap)) {
    const exeName = String(procInfo.exeName || procKey);
    if (PROTECTED_PROCESSES.has(exeName.toLowerCase()) && exeName.toLowerCase() !== "explorer") {
      continue;
    }
    const alreadyExists = Array.from(deduped.values()).some(
      (a) =>
        (a.exeName && a.exeName.toLowerCase() === exeName.toLowerCase()) ||
        a.name.toLowerCase() === exeName.toLowerCase(),
    );
    if (!alreadyExists) {
      deduped.set(exeName.toLowerCase(), {
        name: procInfo.title ? `${exeName} (${String(procInfo.title).slice(0, 32)})` : exeName,
        exeName,
        launchPath: undefined,
        appUserModelId: undefined,
      });
    }
  }

  const catalog = [];
  for (const app of deduped.values()) {
    const slug = slugify(app.name);
    if (!slug) continue;
    const exeKey = (app.exeName || "").toLowerCase();
    const nameKey = app.name.toLowerCase();
    let runMatch = exeKey ? runningMap[exeKey] : undefined;
    if (!runMatch) {
      for (const [pk, info] of Object.entries(runningMap)) {
        if (
          nameKey === pk ||
          (info.title && String(info.title).toLowerCase().includes(nameKey))
        ) {
          runMatch = info;
          if (!app.exeName) app.exeName = info.exeName;
          break;
        }
      }
    }

    catalog.push({
      id: `pc:${slug}`,
      name: app.name,
      exeName: app.exeName,
      launchPath: app.launchPath,
      appUserModelId: app.appUserModelId,
      status: runMatch ? (runMatch.minimized ? "minimized" : "open") : "installed",
      windowTitle: runMatch?.title ? String(runMatch.title).slice(0, 120) : undefined,
      platform: "windows",
    });
  }

  catalog.sort((a, b) => {
    const rank = (s) => (s === "open" ? 0 : s === "minimized" ? 1 : 2);
    return rank(a.status) - rank(b.status) || a.name.localeCompare(b.name);
  });
  return catalog.slice(0, 300);
}

async function discoverMacApps() {
  const dirs = ["/Applications", path.join(os.homedir(), "Applications")];
  const appNames = new Set();
  for (const d of dirs) {
    try {
      if (!fs.existsSync(d)) continue;
      for (const entry of fs.readdirSync(d)) {
        if (entry.endsWith(".app")) {
          appNames.add(entry.replace(/\.app$/i, ""));
        }
      }
    } catch {
      // ignore unreadable dirs
    }
  }

  let runningSet = new Set();
  try {
    const { stdout } = await execFileAsync(
      "osascript",
      ["-e", 'tell application "System Events" to get name of (processes where background only is false)'],
      { shell: false, timeout: 6000 },
    );
    runningSet = new Set(
      stdout
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    );
  } catch {
    // ignore osascript failure
  }

  return Array.from(appNames)
    .sort()
    .slice(0, 300)
    .map((name) => ({
      id: `pc:${slugify(name)}`,
      name,
      exeName: name,
      status: runningSet.has(name.toLowerCase()) ? "open" : "installed",
      platform: "macos",
    }));
}

async function discoverLinuxApps() {
  const dirs = [
    "/usr/share/applications",
    path.join(os.homedir(), ".local/share/applications"),
  ];
  const entries = new Map();

  for (const d of dirs) {
    try {
      if (!fs.existsSync(d)) continue;
      for (const file of fs.readdirSync(d)) {
        if (!file.endsWith(".desktop")) continue;
        const desktopId = file.replace(/\.desktop$/i, "");
        const content = fs.readFileSync(path.join(d, file), "utf8");
        if (/NoDisplay\s*=\s*true/i.test(content)) continue;
        const nameMatch = content.match(/^Name=(.+)$/m);
        const execMatch = content.match(/^Exec=(.+)$/m);
        if (!nameMatch) continue;
        const name = nameMatch[1].trim();
        const exeToken = execMatch
          ? path.basename(execMatch[1].trim().split(/\s+/)[0].replace(/^["']|["']$/g, ""))
          : desktopId;
        entries.set(name.toLowerCase(), {
          id: `pc:${slugify(name)}`,
          name,
          desktopId,
          exeName: exeToken,
          platform: "linux",
        });
      }
    } catch {
      // ignore
    }
  }

  let psLower = "";
  try {
    const { stdout } = await execFileAsync("ps", ["-eo", "comm="], { shell: false, timeout: 4000 });
    psLower = stdout.toLowerCase();
  } catch {
    // ignore
  }

  return Array.from(entries.values())
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 300)
    .map((app) => ({
      ...app,
      status: app.exeName && psLower.includes(app.exeName.toLowerCase()) ? "open" : "installed",
    }));
}

async function discoverInstalledApps() {
  if (PLATFORM === "win32") return discoverWindowsApps();
  if (PLATFORM === "darwin") return discoverMacApps();
  return discoverLinuxApps();
}

function resolveCatalogApp(appIdOrName, payloadAppName) {
  const candidates = [payloadAppName, appIdOrName]
    .filter((v) => typeof v === "string" && v.trim())
    .map((v) => v.trim());

  for (const raw of candidates) {
    const lower = raw.toLowerCase();
    const stripped = lower.replace(/^pc:/, "");

    // 1. Exact ID or exact name match
    const exact = discoveredCatalog.find(
      (a) =>
        a.id.toLowerCase() === lower ||
        a.name.toLowerCase() === stripped ||
        (a.exeName && a.exeName.toLowerCase() === stripped),
    );
    if (exact) return exact;

    // 2. Alias expansion match
    const aliases = APP_ALIASES[stripped] || [stripped];
    for (const alias of aliases) {
      const byAlias = discoveredCatalog.find(
        (a) =>
          a.name.toLowerCase() === alias ||
          a.name.toLowerCase().includes(alias) ||
          (a.exeName && a.exeName.toLowerCase() === alias),
      );
      if (byAlias) return byAlias;
    }

    // 3. Partial substring match
    const partial = discoveredCatalog.find(
      (a) =>
        a.name.toLowerCase().includes(stripped) ||
        stripped.includes(a.name.toLowerCase()),
    );
    if (partial) return partial;
  }
  return null;
}

async function captureAndUploadScreen() {
  try {
    let frameBase64 = "";
    let width = 1280;
    let height = 720;

    if (PLATFORM === "win32") {
      const { stdout } = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", WIN_CAPTURE_SCREEN_SCRIPT],
        { shell: false, timeout: 10000, maxBuffer: 8 * 1024 * 1024 },
      );
      if (stdout && stdout.trim()) {
        const parsed = JSON.parse(stdout.trim());
        frameBase64 = String(parsed.base64 || "");
        width = Number(parsed.width) || 1280;
        height = Number(parsed.height) || 720;
        if (latestDesktopTelemetry) {
          latestDesktopTelemetry.mouseX = Number(parsed.mouseX) || latestDesktopTelemetry.mouseX;
          latestDesktopTelemetry.mouseY = Number(parsed.mouseY) || latestDesktopTelemetry.mouseY;
        }
      }
    } else if (PLATFORM === "darwin") {
      const tmpFile = path.join(os.tmpdir(), `mayra-screen-${crypto.randomUUID()}.jpg`);
      try {
        await execFileAsync("screencapture", ["-x", "-t", "jpg", tmpFile], {
          shell: false,
          timeout: 8000,
        });
        await execFileAsync("sips", ["-Z", "1280", tmpFile], {
          shell: false,
          timeout: 5000,
        }).catch(() => {});
        if (fs.existsSync(tmpFile)) {
          frameBase64 = fs.readFileSync(tmpFile).toString("base64");
        }
      } finally {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      }
    } else {
      const tmpFile = path.join(os.tmpdir(), `mayra-screen-${crypto.randomUUID()}.jpg`);
      try {
        await execFileAsync("scrot", ["-q", "65", tmpFile], { shell: false, timeout: 6000 }).catch(
          async () => {
            await execFileAsync("import", ["-window", "root", "-quality", "65", tmpFile], {
              shell: false,
              timeout: 6000,
            });
          },
        );
        if (fs.existsSync(tmpFile)) {
          frameBase64 = fs.readFileSync(tmpFile).toString("base64");
        }
      } finally {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      }
    }

    if (!frameBase64) return;
    await fetch(`${serverUrl}/api/apps/pc-screen`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Mayra-Bridge-Token": bridgeToken,
      },
      body: JSON.stringify({
        frameBase64,
        mimeType: "image/jpeg",
        width,
        height,
        desktop: latestDesktopTelemetry,
      }),
    });
  } catch {
    // quiet retry on next cycle
  }
}

async function executePcCommand(cmd) {
  if (cmd.operation === "capture_screen") {
    await captureAndUploadScreen();
    return;
  }

  if (cmd.operation === "pc_mouse_click") {
    const x = Math.max(0, Math.round(Number(cmd.payload?.x) || 0));
    const y = Math.max(0, Math.round(Number(cmd.payload?.y) || 0));
    const btn =
      cmd.payload?.button === "right" || cmd.payload?.button === "double"
        ? cmd.payload.button
        : "left";
    console.log(`[Mayra PC Agent] OS Mouse ${btn} click at (${x}, ${y})`);
    if (PLATFORM === "win32") {
      await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", WIN_INPUT_CONTROL_SCRIPT],
        {
          shell: false,
          timeout: 8000,
          env: {
            ...process.env,
            MAYRA_INPUT_ACTION: "click",
            MAYRA_MOUSE_X: String(x),
            MAYRA_MOUSE_Y: String(y),
            MAYRA_MOUSE_BTN: btn,
          },
        },
      );
    } else if (PLATFORM === "linux") {
      await execFileAsync("xdotool", ["mousemove", String(x), String(y), "click", btn === "right" ? "3" : "1"], {
        shell: false,
        timeout: 5000,
      }).catch(() => {});
    }
    return;
  }

  if (cmd.operation === "pc_type_and_key") {
    const text = typeof cmd.payload?.text === "string" ? cmd.payload.text.slice(0, 1000) : "";
    const pressEnter = Boolean(cmd.payload?.pressEnter);
    const key = typeof cmd.payload?.key === "string" ? cmd.payload.key.slice(0, 32) : "";
    console.log(`[Mayra PC Agent] OS Keyboard input (enter=${pressEnter}, key=${key})`);
    if (PLATFORM === "win32") {
      await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", WIN_INPUT_CONTROL_SCRIPT],
        {
          shell: false,
          timeout: 8000,
          env: {
            ...process.env,
            MAYRA_INPUT_ACTION: "type_and_key",
            MAYRA_TYPE_TEXT: text,
            MAYRA_PRESS_ENTER: pressEnter ? "true" : "false",
            MAYRA_KEY_NAME: key,
          },
        },
      );
    } else if (PLATFORM === "darwin") {
      if (text) {
        await execFileAsync(
          "osascript",
          ["-e", 'on run argv\ntell application "System Events" to keystroke (item 1 of argv)\nend run', text],
          { shell: false, timeout: 5000 },
        ).catch(() => {});
      }
      if (pressEnter || key.toLowerCase() === "enter") {
        await execFileAsync(
          "osascript",
          ["-e", 'tell application "System Events" to key code 36'],
          { shell: false, timeout: 5000 },
        ).catch(() => {});
      }
    } else if (PLATFORM === "linux") {
      if (text) {
        await execFileAsync("xdotool", ["type", "--", text], { shell: false, timeout: 5000 }).catch(
          () => {},
        );
      }
      if (pressEnter || key.toLowerCase() === "enter") {
        await execFileAsync("xdotool", ["key", "Return"], { shell: false, timeout: 5000 }).catch(
          () => {},
        );
      }
    }
    return;
  }

  const allowedOps = new Set(["open", "close", "minimize", "restore", "inspect"]);
  const op = allowedOps.has(cmd.operation) ? cmd.operation : "open";
  const target = resolveCatalogApp(cmd.appId, cmd.payload?.appName);

  if (!target) {
    console.warn(`[Mayra PC Agent] App not found in installed catalog: ${cmd.appId}`);
    return;
  }

  if (op === "inspect") {
    console.log(`[Mayra PC Agent] Inspected ${target.name}: status=${target.status}`);
    return;
  }

  if (op === "close" && target.exeName && PROTECTED_PROCESSES.has(target.exeName.toLowerCase())) {
    console.warn(`[Mayra PC Agent] Refused to close protected system process: ${target.exeName}`);
    return;
  }

  console.log(`[Mayra PC Agent] Executing '${op}' on '${target.name}' (${target.id})`);

  if (PLATFORM === "win32") {
    await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", WIN_WINDOW_OP_SCRIPT],
      {
        shell: false,
        timeout: 12000,
        env: {
          ...process.env,
          MAYRA_OP: op,
          MAYRA_APP_NAME: target.name,
          MAYRA_EXE_NAME: target.exeName || "",
          MAYRA_LAUNCH_PATH: target.launchPath || "",
          MAYRA_AUMID: target.appUserModelId || "",
        },
      },
    );
    return;
  }

  if (PLATFORM === "darwin") {
    if (op === "open" || op === "restore") {
      await execFileAsync("open", ["-a", target.name], { shell: false, timeout: 8000 });
    } else if (op === "close") {
      await execFileAsync(
        "osascript",
        ["-e", "on run argv\ntell application (item 1 of argv) to quit\nend run", target.name],
        { shell: false, timeout: 8000 },
      );
    } else if (op === "minimize") {
      await execFileAsync(
        "osascript",
        [
          "-e",
          'on run argv\ntell application "System Events" to tell process (item 1 of argv) to set value of attribute "AXMinimized" of window 1 to true\nend run',
          target.name,
        ],
        { shell: false, timeout: 8000 },
      );
    }
    return;
  }

  // Linux
  if (op === "open" || op === "restore") {
    if (target.desktopId) {
      const child = spawn("gtk-launch", [target.desktopId], {
        shell: false,
        detached: true,
        stdio: "ignore",
      });
      child.unref();
    }
  } else if (op === "minimize" && target.name) {
    await execFileAsync("xdotool", ["search", "--name", target.name, "windowminimize"], {
      shell: false,
      timeout: 5000,
    }).catch(() => {});
  } else if (op === "close" && target.exeName) {
    await execFileAsync("pkill", ["-TERM", "-x", target.exeName], {
      shell: false,
      timeout: 5000,
    }).catch(() => {});
  }
}

async function syncCatalog() {
  try {
    discoveredCatalog = await discoverInstalledApps();
    const publicApps = discoveredCatalog.map(({ id, name, status, exeName, windowTitle, platform }) => ({
      id,
      name,
      status,
      exeName,
      windowTitle,
      platform,
    }));

    const res = await fetch(`${serverUrl}/api/apps/pc-sync`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Mayra-Bridge-Token": bridgeToken,
      },
      body: JSON.stringify({
        connected: true,
        hostname: HOSTNAME,
        platform: PLATFORM,
        apps: publicApps,
        desktop: latestDesktopTelemetry,
      }),
    });

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.commands) && data.commands.length > 0) {
        for (const cmd of data.commands) {
          await executePcCommand(cmd);
        }
      }
    }
  } catch (err) {
    console.error("[Mayra PC Agent] Sync error:", err.message);
  }
}

async function pollCommands() {
  try {
    const res = await fetch(`${serverUrl}/api/apps/commands?runtime=pc&consume=true`, {
      headers: { "X-Mayra-Bridge-Token": bridgeToken },
    });
    if (!res.ok) return;
    const data = await res.json();
    if (Array.isArray(data?.commands) && data.commands.length > 0) {
      for (const cmd of data.commands) {
        await executePcCommand(cmd);
      }
      await syncCatalog();
    }
  } catch {
    // quiet polling retry
  }
}

console.log(`
========================================================
  Mayra PC Desktop Agent Connected
  Host     : ${HOSTNAME} (${PLATFORM})
  Server   : ${serverUrl}
========================================================
Scanning installed PC apps, taskbar, mouse & display...
`);

await syncCatalog();
await captureAndUploadScreen();
console.log(`[Mayra PC Agent] Discovered ${discoveredCatalog.length} installed/running apps + live Display Vision.`);

setInterval(syncCatalog, 4500);
setInterval(captureAndUploadScreen, 3500);
setInterval(pollCommands, 1000);
