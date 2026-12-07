import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function focusPlaywrightWindowOnWindows() {
  if (process.platform !== 'win32') return Promise.resolve(false);
  const psScript = [
    'Add-Type -TypeDefinition @"',
    'using System;',
    'using System.Collections.Generic;',
    'using System.Runtime.InteropServices;',
    'public class CopyItWinFocus {',
    '  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);',
    '  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);',
    '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);',
    '  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);',
    '  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);',
    '  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);',
    '  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);',
    '  public static void FocusPids(HashSet<uint> pids) {',
    '    EnumWindows((hWnd, lParam) => {',
    '      if (!IsWindowVisible(hWnd)) return true;',
    '      uint pid = 0;',
    '      GetWindowThreadProcessId(hWnd, out pid);',
    '      if (pids.Contains(pid)) {',
    '        ShowWindow(hWnd, 3);',
    '        SetWindowPos(hWnd, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002);',
    '        SetWindowPos(hWnd, new IntPtr(-2), 0, 0, 0, 0, 0x0001 | 0x0002);',
    '        SetForegroundWindow(hWnd);',
    '      }',
    '      return true;',
    '    }, IntPtr.Zero);',
    '  }',
    '}',
    '"@',
    '$procs = Get-CimInstance Win32_Process -Filter "Name=\'chrome.exe\' OR Name=\'chromium.exe\'" -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -like "*ms-playwright*" }',
    '$set = New-Object "System.Collections.Generic.HashSet[uint32]"',
    'foreach ($p in $procs) { [void]$set.Add([uint32]$p.ProcessId) }',
    'if ($set.Count -gt 0) { [CopyItWinFocus]::FocusPids($set) }'
  ].join('\n');

  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-EncodedCommand', encoded], { timeout: 5000 }, (err) => {
      resolve(!err);
    });
  });
}

/**
 * Launches Chromium with hardware-aware WebGL flags and memory guardrails.
 * Uses D3D11 ANGLE on Windows and lets Linux/macOS use native GPU acceleration.
 * When `persistentProfileDir` is provided, uses a persistent browser profile so
 * dashboard logins, cookies, and localStorage survive across captures.
 */
export async function launchCaptureBrowser({ headful = false, persistentProfileDir = null } = {}) {
  const isWindows = process.platform === 'win32';

  const args = [
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--disable-dev-shm-usage',
    '--disable-background-networking',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-extensions',
    '--disable-blink-features=AutomationControlled',
    '--js-flags=--max-old-space-size=2048'
  ];

  if (headful) {
    args.push('--start-maximized');
  }

  if (isWindows) {
    args.push('--use-gl=angle', '--use-angle=d3d11');
  } else {
    args.push('--no-sandbox');
  }

  const contextOptions = {
    userAgent: DESKTOP_USER_AGENT,
    serviceWorkers: 'block',
    ignoreHTTPSErrors: true,
    bypassCSP: true
  };

  if (headful) {
    // Use the real maximized OS window size & native DPI so padding and breakpoints match desktop Chrome 1:1
    contextOptions.viewport = null;
  } else {
    contextOptions.viewport = { width: 1440, height: 900 };
    contextOptions.deviceScaleFactor = 1;
  }

  let browser = null;
  let context = null;
  let page = null;

  if (persistentProfileDir) {
    await fs.mkdir(persistentProfileDir, { recursive: true });
    context = await chromium.launchPersistentContext(persistentProfileDir, {
      headless: !headful,
      args,
      ...contextOptions
    });
    browser = context.browser();
    page = context.pages()[0] || (await context.newPage());
  } else {
    browser = await chromium.launch({
      headless: !headful,
      args
    });
    context = await browser.newContext(contextOptions);
    page = await context.newPage();
  }

  if (headful) {
    await page.bringToFront().catch(() => {});
  }

  let cdpSession = null;
  // Attach CDP to disable browser cache so every asset flows through network interception
  try {
    cdpSession = await context.newCDPSession(page);
    await cdpSession.send('Network.enable');
    await cdpSession.send('Network.setCacheDisabled', { cacheDisabled: true });
    if (headful) {
      await cdpSession.send('Page.bringToFront').catch(() => {});
    }
  } catch {
    // Non-fatal if CDP session fails on certain environments
  }

  const bringWindowToFront = async () => {
    await page.bringToFront().catch(() => {});
    if (cdpSession) {
      await cdpSession.send('Page.bringToFront').catch(() => {});
    }
    await focusPlaywrightWindowOnWindows();
  };

  if (headful) {
    await bringWindowToFront();
  }

  return { browser, context, page, userAgent: DESKTOP_USER_AGENT, bringWindowToFront };
}
