import { chromium } from 'playwright';

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * Launches Chromium with hardware-aware WebGL flags and memory guardrails.
 * Uses D3D11 ANGLE on Windows and lets Linux/macOS use native GPU acceleration.
 */
export async function launchCaptureBrowser({ headful = false } = {}) {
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

  const browser = await chromium.launch({
    headless: !headful,
    args
  });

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

  const context = await browser.newContext(contextOptions);

  const page = await context.newPage();

  // Attach CDP to disable browser cache so every asset flows through network interception
  try {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  } catch {
    // Non-fatal if CDP session fails on certain environments
  }

  return { browser, context, page, userAgent: DESKTOP_USER_AGENT };
}
