const { execFile } = require('child_process');

// Shared terminal and editor hosts need an explicit title for DND or focus.
const terminalHosts = [
  'Code', 'Code - Insiders', 'Visual Studio Code', 'Code - Insiders Helper', 'code-insiders',
  'Cursor', 'WindowsTerminal', 'OpenConsole', 'cmd', 'pwsh', 'powershell', 'conhost',
  'Terminal', 'iTerm2', 'iTerm', 'WezTerm', 'wezterm-gui', 'kitty', 'Alacritty', 'Ghostty',
  'gnome-terminal', 'gnome-terminal-server', 'gnome-terminal-', 'kgx', 'konsole', 'xterm', 'xfce4-terminal',
];

function isCodeWindow(hint, name, title) {
  const matches = host => host.toLowerCase() === String(name).toLowerCase();
  return hint.processNames.some(matches) || (terminalHosts.some(matches) &&
    new RegExp('\\b' + hint.titlePattern + '\\b', 'i').test(title));
}

const TOOL_WINDOW_HINTS = {
  claude: { processNames: [], titleKeywords: ['Claude Code'], titlePattern: 'Claude Code' },
  minimax: { processNames: ['MiniMax Code', 'MiniMaxCode', 'mcode'], titleKeywords: ['MiniMax Code'],
    titlePattern: '(MiniMax ?Code|mcode)' },
  kimi: { processNames: ['Kimi Code', 'KimiCode', 'kimi'], titleKeywords: ['Kimi Code'],
    titlePattern: 'Kimi( ?Code)?' },
  mimo: { processNames: ['MiMo Code', 'mimocode', 'MiMo Desktop', 'Xiaomi MiMo', 'Xiaomi MiMo AI'], titleKeywords: ['MiMo Code'],
    titlePattern: 'MiMo( ?Code| Desktop)?' },
  antigravity: {
    processNames: ['Antigravity'],
    titleKeywords: ['Antigravity'],
  },
  codex: {
    processNames: ['Codex', 'WindowsTerminal', 'pwsh', 'powershell', 'cmd', 'Code', 'Cursor'],
    titleKeywords: ['Codex'],
  },
  dsh: {
    processNames: ['DSH NEXT', 'dsh-desktop-next', 'dsh', 'Electron'],
    titleKeywords: ['DSH'],
  },
};

function runPowerShell(script) {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 4000 },
      (err, stdout) => {
        if (err) return resolve('');
        resolve((stdout || '').trim());
      },
    );
  });
}

// A successful activation can have empty stdout. Reserve null for command failures.
function runDesktopCommand(command, ...args) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 4000 }, (err, stdout) => {
      resolve(err ? null : stdout.trim());
    });
  }).catch(() => null);
}

function hasX11() {
  return process.platform === 'linux' && process.env.DISPLAY &&
    !process.env.WAYLAND_DISPLAY && process.env.XDG_SESSION_TYPE?.toLowerCase() !== 'wayland';
}

async function getForegroundWindowInfo() {
  if (process.platform === 'win32') return getWindowsForeground();
  if (process.platform === 'darwin') {
    const raw = await runDesktopCommand('osascript', '-e', `
      tell application "System Events"
        set activeApp to first application process whose frontmost is true
        set windowTitle to ""
        try
          set windowTitle to name of front window of activeApp
        end try
        return (name of activeApp) & linefeed & windowTitle
      end tell`);
    if (!raw) return null;
    const [processName, ...lines] = raw.split(/\r?\n/);
    return { processName, title: lines.join('\n') };
  }
  if (!hasX11()) return null;
  const id = await runDesktopCommand('xdotool', 'getactivewindow');
  if (!/^\d+$/.test(id)) return null;
  const [title, pid] = await Promise.all([
    runDesktopCommand('xdotool', 'getwindowname', id),
    runDesktopCommand('xdotool', 'getwindowpid', id),
  ]);
  const processName = /^\d+$/.test(pid) ? await runDesktopCommand('ps', '-p', pid, '-o', 'comm=') : '';
  return title || processName ? { processName: processName || '', title: title || '' } : null;
}

async function activateDesktopTool(keyword) {
  if (process.platform === 'darwin') {
    const result = await runDesktopCommand('osascript', '-e', `
      on run argv
        set needle to item 1 of argv
        tell application "System Events"
          repeat with candidate in (application processes whose background only is false)
            try
              if (name of candidate contains needle) or (exists (windows of candidate whose name contains needle)) then
                set frontmost of candidate to true
                return "OK"
              end if
            end try
          end repeat
        end tell
      end run`, keyword);
    return result === 'OK';
  }
  if (!hasX11()) return false;
  if (await runDesktopCommand('wmctrl', '-a', keyword) !== null) return true;
  for (const field of ['--name', '--class']) {
    const ids = await runDesktopCommand('xdotool', 'search', '--onlyvisible', field, keyword);
    const id = ids?.split(/\s+/).find(value => /^\d+$/.test(value));
    if (id && await runDesktopCommand('xdotool', 'windowactivate', id) !== null) return true;
  }
  return false;
}

async function getWindowsForeground() {
  const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WinFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
}
"@
$h = [WinFg]::GetForegroundWindow()
if ($h -eq [IntPtr]::Zero) { return }
$sb = New-Object System.Text.StringBuilder 256
[void][WinFg]::GetWindowText($h, $sb, 256)
$pidOut = [uint32]0
[void][WinFg]::GetWindowThreadProcessId($h, [ref]$pidOut)
$p = Get-Process -Id $pidOut -ErrorAction SilentlyContinue
@{ processName = $p.ProcessName; title = $sb.ToString() } | ConvertTo-Json -Compress
`;
  const raw = await runPowerShell(ps);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function isToolFocused(toolId) {
  const hint = TOOL_WINDOW_HINTS[toolId];
  if (!Object.hasOwn(TOOL_WINDOW_HINTS, toolId)) return false;
  const fg = await getForegroundWindowInfo();
  if (!fg) return false;

  const pname = String(fg.processName || '').toLowerCase();
  const title = String(fg.title || '').toLowerCase();
  if (hint.titlePattern) return isCodeWindow(hint, pname, title);

  if (hint.titleKeywords.some((k) => title.includes(k.toLowerCase()))) {
    return true;
  }
  if (toolId === 'antigravity' && pname === 'antigravity') return true;
  if (toolId === 'dsh' && pname.includes('dsh')) return true;
  if (toolId === 'codex' && pname === 'codex') return true;
  return false;
}

async function activateCodeDesktop(hint) {
  if (process.platform === 'darwin') {
    const result = await runDesktopCommand('osascript', '-e', `
      on run hosts
        set keyword to item 1 of hosts
        set hosts to rest of hosts
        tell application "System Events"
          set matchesFound to 0
          repeat with candidate in (application processes whose background only is false)
            if hosts contains (name of candidate as text) then
              repeat with targetWindow in (windows of candidate whose name contains keyword)
                set matchesFound to matchesFound + 1
                set chosenApp to contents of candidate
                set chosenWindow to contents of targetWindow
              end repeat
            end if
          end repeat
          if matchesFound is 1 then
            perform action "AXRaise" of chosenWindow
            set frontmost of chosenApp to true
            return "OK"
          end if
        end tell
      end run`, hint.titleKeywords[0], ...terminalHosts, ...hint.processNames);
    return result === 'OK';
  }
  if (!hasX11()) return false;
  const raw = await runDesktopCommand('xdotool', 'search', '--onlyvisible', '--name', hint.titlePattern);
  const ids = raw?.split(/\s+/).filter(id => /^\d+$/.test(id)) || [];
  const matches = [];
  for (const id of ids) {
    const pid = await runDesktopCommand('xdotool', 'getwindowpid', id);
    if (!/^\d+$/.test(pid)) continue;
    const name = await runDesktopCommand('ps', '-p', pid, '-o', 'comm=');
    const title = await runDesktopCommand('xdotool', 'getwindowname', id);
    if (isCodeWindow(hint, name, title)) matches.push(id);
  }
  return matches.length === 1 && await runDesktopCommand('xdotool', 'windowactivate', matches[0]) !== null;
}

async function focusToolWindow(toolId) {
  const hint = TOOL_WINDOW_HINTS[toolId];
  if (!Object.hasOwn(TOOL_WINDOW_HINTS, toolId)) return false;

  if (process.platform !== 'win32') {
    return hint.titlePattern ? activateCodeDesktop(hint) : activateDesktopTool(hint.titleKeywords[0]);
  }

  const titlePatterns = hint.titleKeywords.map((k) => `'${k.replace(/'/g, "''")}'`).join(',');
  const procPatterns = hint.processNames.map((p) => `'${p.replace(/'/g, "''")}'`).join(',');
  const hosts = terminalHosts.map(host => `'${host}'`).join(',');

  const cleanPs = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinActivate {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
"@
$titles = @(${titlePatterns})
$procs = @(${procPatterns})
$all = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero }
${hint.titlePattern ? `
$terminals = @(${hosts})
$candidates = @($all | Where-Object {
  $procs -contains $_.ProcessName -or ($terminals -contains $_.ProcessName -and $_.MainWindowTitle -match '\\b${hint.titlePattern}\\b')
})
if ($candidates.Count -ne 1) { return }
$target = $candidates[0]
` : `
$target = $all | Where-Object {
  $mwt = $_.MainWindowTitle
  ($titles | Where-Object { $mwt -like "*$_*" }).Count -gt 0
} | Select-Object -First 1
if (-not $target) {
  $target = $all | Where-Object { $procs -contains $_.ProcessName } | Select-Object -First 1
}
`}
if ($target) {
  if ([WinActivate]::IsIconic($target.MainWindowHandle)) {
    [void][WinActivate]::ShowWindowAsync($target.MainWindowHandle, 9)
  }
  [void][WinActivate]::SetForegroundWindow($target.MainWindowHandle)
  "OK"
}
`;
  const res = await runPowerShell(cleanPs);
  return res === 'OK';
}

module.exports = { getForegroundWindowInfo, isToolFocused, focusToolWindow };
