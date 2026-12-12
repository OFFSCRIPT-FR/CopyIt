import { execFile } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function getBrowserCandidatePaths() {
  const localAppData = process.env.LOCALAPPDATA || '';
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

  if (process.platform === 'win32') {
    return {
      chrome: [
        path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        localAppData ? path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : ''
      ].filter(Boolean),
      msedge: [
        path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        localAppData ? path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : ''
      ].filter(Boolean),
      brave: [
        path.join(programFiles, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        path.join(programFilesX86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        localAppData ? path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') : ''
      ].filter(Boolean)
    };
  }

  if (process.platform === 'darwin') {
    return {
      chrome: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
      msedge: ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
      brave: ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser']
    };
  }

  return {
    chrome: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
    msedge: ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable'],
    brave: ['/usr/bin/brave-browser', '/usr/bin/brave']
  };
}

/**
 * Returns all locally installed Chromium-based browsers found on the user's machine.
 */
export function detectAllAvailableBrowsers() {
  const candidates = getBrowserCandidatePaths();
  const found = [];

  for (const exe of candidates.chrome || []) {
    if (exe && fsSync.existsSync(exe)) {
      found.push({ found: true, name: 'Google Chrome', channel: 'chrome', executablePath: exe });
      break;
    }
  }

  for (const exe of candidates.msedge || []) {
    if (exe && fsSync.existsSync(exe)) {
      found.push({ found: true, name: 'Microsoft Edge', channel: 'msedge', executablePath: exe });
      break;
    }
  }

  for (const exe of candidates.brave || []) {
    if (exe && fsSync.existsSync(exe)) {
      found.push({ found: true, name: 'Brave Browser', channel: 'brave', executablePath: exe });
      break;
    }
  }

  try {
    const pwExe = chromium.executablePath();
    if (pwExe && fsSync.existsSync(pwExe)) {
      found.push({ found: true, name: 'Playwright Chromium', channel: null, executablePath: pwExe });
    }
  } catch {}

  return found;
}

/**
 * Detects a local Chromium-based browser on the user's PC with zero Playwright download:
 * 1. Google Chrome (channel: 'chrome')
 * 2. Microsoft Edge (channel: 'msedge')
 * 3. Brave Browser (executablePath)
 * 4. Local Playwright Chromium (developer fallback)
 */
export function detectAvailableBrowser(preferred = null) {
  const all = detectAllAvailableBrowsers();
  if (all.length > 0) {
    let selected = null;
    if (preferred && (preferred.executablePath || preferred.channel || preferred.name)) {
      selected = all.find(
        (b) =>
          (preferred.executablePath && b.executablePath === preferred.executablePath) ||
          (preferred.channel && b.channel === preferred.channel) ||
          (preferred.name && b.name === preferred.name)
      );
    }
    const primary = selected || all[0];
    return {
      ...primary,
      launchChannel: primary.channel === 'brave' ? null : primary.channel
    };
  }

  return {
    found: false,
    name: null,
    channel: null,
    launchChannel: null,
    executablePath: null
  };
}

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
    '$procs = Get-CimInstance Win32_Process -Filter "Name=\'chrome.exe\' OR Name=\'msedge.exe\' OR Name=\'chromium.exe\'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like "*--remote-debugging-pipe*" -or $_.ExecutablePath -like "*ms-playwright*" }',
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
export async function launchCaptureBrowser({
  headful = false,
  persistentProfileDir = null,
  viewportWidth = 1440,
  viewportHeight = 900,
  preferredBrowser = null
} = {}) {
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
    contextOptions.viewport = {
      width: Math.max(360, Number(viewportWidth) || 1440),
      height: Math.max(480, Number(viewportHeight) || 900)
    };
    contextOptions.deviceScaleFactor = 1;
  }

  let browser = null;
  let context = null;
  let page = null;

  const detected = detectAvailableBrowser(preferredBrowser);
  if (!detected.found) {
    throw new Error('No Chromium browser found on this PC. Please install Google Chrome, Microsoft Edge, or Brave.');
  }

  const launchConfig = {
    headless: !headful,
    args
  };
  if (detected.launchChannel) {
    launchConfig.channel = detected.launchChannel;
  } else if (detected.executablePath) {
    launchConfig.executablePath = detected.executablePath;
  }

  if (persistentProfileDir) {
    await fs.mkdir(persistentProfileDir, { recursive: true });
    context = await chromium.launchPersistentContext(persistentProfileDir, {
      ...launchConfig,
      ...contextOptions
    });
    browser = context.browser();
    page = context.pages()[0] || (await context.newPage());
  } else {
    browser = await chromium.launch(launchConfig);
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
