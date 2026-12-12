const { execFile } = require('child_process');

const TOOL_WINDOW_HINTS = {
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

/**
 * Returns { processName, title } of the current foreground Windows application.
 */
async function getForegroundWindowInfo() {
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
  if (!hint) return false;
  const fg = await getForegroundWindowInfo();
  if (!fg) return false;

  const pname = String(fg.processName || '').toLowerCase();
  const title = String(fg.title || '').toLowerCase();

  if (hint.titleKeywords.some((k) => title.includes(k.toLowerCase()))) {
    return true;
  }
  if (toolId === 'antigravity' && pname === 'antigravity') return true;
  if (toolId === 'dsh' && pname.includes('dsh')) return true;
  if (toolId === 'codex' && pname === 'codex') return true;
  return false;
}

/**
 * Attempts to bring the target AI tool window to the foreground.
 */
async function focusToolWindow(toolId) {
  const hint = TOOL_WINDOW_HINTS[toolId];
  if (!hint) return false;

  const titlePatterns = hint.titleKeywords.map((k) => `'${k.replace(/'/g, "''")}'`).join(',');
  const procPatterns = hint.processNames.map((p) => `'${p.replace(/'/g, "''")}'`).join(',');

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
$target = $all | Where-Object {
  $mwt = $_.MainWindowTitle
  ($titles | Where-Object { $mwt -like "*$_*" }).Count -gt 0
} | Select-Object -First 1
if (-not $target) {
  $target = $all | Where-Object { $procs -contains $_.ProcessName } | Select-Object -First 1
}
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

/**
 * Strips Windows 11 DWM non-client ghost titlebar from a transparent frameless Electron window.
 * Converts the window to pure WS_POPUP + disables DWM NC rendering while keeping full glass (-1 margins).
 * @param {Buffer} nativeHandleBuffer Result of BrowserWindow.getNativeWindowHandle()
 */
async function stripWin11GhostFrame(nativeHandleBuffer) {
  if (process.platform !== 'win32' || !Buffer.isBuffer(nativeHandleBuffer)) return false;
  let hwndVal = 0n;
  if (nativeHandleBuffer.length >= 8) {
    hwndVal = nativeHandleBuffer.readBigUInt64LE(0);
  } else if (nativeHandleBuffer.length >= 4) {
    hwndVal = BigInt(nativeHandleBuffer.readUInt32LE(0));
  }
  if (hwndVal <= 0n) return false;

  const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class ArkDwmFix {
  [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int X, int Y, int cx, int cy, uint flags);
  [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr hWnd, int attr, ref int val, int size);
  [DllImport("dwmapi.dll")] public static extern int DwmExtendFrameIntoClientArea(IntPtr hWnd, ref MARGINS m);
  [StructLayout(LayoutKind.Sequential)] public struct MARGINS { public int cxL, cxR, cyT, cyB; }
  public static void Apply(long raw) {
    IntPtr h = new IntPtr(raw);
    int policy = 1; // DWMNCRP_DISABLED
    DwmSetWindowAttribute(h, 2, ref policy, 4);
    var m = new MARGINS { cxL = -1, cxR = -1, cyT = -1, cyB = -1 };
    DwmExtendFrameIntoClientArea(h, ref m);
    SetWindowLong(h, -16, unchecked((int)0x94000000)); // WS_POPUP | WS_VISIBLE | WS_CLIPSIBLINGS
    SetWindowPos(h, IntPtr.Zero, 0, 0, 0, 0, 0x0037); // NOMOVE|NOSIZE|NOZORDER|NOACTIVATE|FRAMECHANGED
  }
}
"@
[ArkDwmFix]::Apply(${hwndVal.toString()}L)
"OK"
`;
  const res = await runPowerShell(ps);
  return res === 'OK';
}

module.exports = { getForegroundWindowInfo, isToolFocused, focusToolWindow, stripWin11GhostFrame };
