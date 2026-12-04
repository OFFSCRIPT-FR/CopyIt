import { launchCaptureBrowser } from './browserLauncher.js';
import { INIT_TRACKING_SCRIPT } from './initHooks.js';
import { createNetworkInterceptor } from './networkInterceptor.js';
import {
  collectDomDiscoveredUrls,
  performHoverSweep,
  performScrollPass,
  waitForNetworkSettle
} from './scrollController.js';

function createAbortError(message = 'Capture cancelled.') {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

/**
 * Runs the complete browser capture phase for a target URL.
 * Supports Headful mode where the user can solve Cloudflare/logins manually
 * and click "Start Capture Now" in the UI before scrolling & asset sweep begin.
 */
export async function captureWebsite({
  targetUrl,
  siteDir,
  options = {},
  onStatus,
  onLog,
  onProgress,
  waitForManualTrigger,
  signal
}) {
  const {
    headful = false,
    waitForManualStart = false,
    scrollStepDelayMs = 450,
    timeoutMs = 180_000,
    snapshotDomFallback = false
  } = options;

  let browser;
  let context;
  let abortedReason = null;
  const abortListeners = new Set();

  function triggerAbort(reason) {
    if (abortedReason) return;
    abortedReason = reason || 'Capture cancelled.';
    onLog?.(`Stopping browser capture: ${abortedReason}`);
    for (const fn of abortListeners) {
      try {
        fn(abortedReason);
      } catch {
        // ignore
      }
    }
    if (context) context.close().catch(() => {});
    if (browser) browser.close().catch(() => {});
  }

  function throwIfAborted() {
    if (signal?.aborted) {
      triggerAbort(signal.reason?.message || 'Capture cancelled by user.');
    }
    if (abortedReason) {
      throw createAbortError(abortedReason);
    }
  }

  const onExternalAbort = () => {
    triggerAbort(signal?.reason?.message || 'Capture cancelled by user.');
  };
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  const deadlineTimer = setTimeout(() => {
    onLog?.('Capture timeout reached; finishing up captured assets...');
  }, timeoutMs);

  const hardStopTimer = setTimeout(() => {
    triggerAbort(`Capture exceeded maximum runtime limit (${Math.round((timeoutMs + 30_000) / 1000)}s).`);
  }, timeoutMs + 30_000);

  try {
    throwIfAborted();
    onStatus?.('launching_browser', headful ? 'Launching visible Chromium window...' : 'Launching headless Chromium...');
    const launched = await launchCaptureBrowser({ headful });
    browser = launched.browser;
    context = launched.context;
    const { page, userAgent } = launched;
    throwIfAborted();

    await context.addInitScript(INIT_TRACKING_SCRIPT);

    const interceptor = createNetworkInterceptor({
      page,
      context,
      siteDir,
      targetUrl,
      userAgent,
      onLog,
      onProgress
    });
    await interceptor.attach();

    onStatus?.('navigating', `Navigating to ${targetUrl}...`);
    try {
      const navResponse = await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      if (navResponse && navResponse.status() >= 400 && !headful) {
        onLog?.(`Warning: initial HTTP status ${navResponse.status()} for ${targetUrl}`);
      }
    } catch (err) {
      throwIfAborted();
      const msg = String(err?.message || err);
      const isTimeout = msg.includes('Timeout') || msg.includes('timeout');
      if (!isTimeout || !interceptor.getMainDocument().html) {
        throw new Error(`Navigation failed for ${targetUrl}: ${msg}`);
      }
      onLog?.(`Initial navigation timeout (continuing with received document): ${msg}`);
    }
    throwIfAborted();

    // If Visible Browser + manual trigger is enabled, pause here while interceptor stays live
    if (headful && waitForManualStart && typeof waitForManualTrigger === 'function') {
      onStatus?.(
        'awaiting_manual_start',
        'Visible browser is open. Solve any CAPTCHA/login or wait for intro animations, then click "Start Capture Now".'
      );
      await new Promise((resolve, reject) => {
        let settled = false;
        const finish = (fn, arg) => {
          if (settled) return;
          settled = true;
          abortListeners.delete(onAbort);
          page.off('close', onPageClose);
          browser.off('disconnected', onBrowserDisconnect);
          fn(arg);
        };
        const onAbort = (reason) => finish(reject, createAbortError(reason));
        const onPageClose = () =>
          finish(reject, createAbortError('Capture cancelled because the browser tab was closed.'));
        const onBrowserDisconnect = () =>
          finish(reject, createAbortError('Capture cancelled because the browser window was closed.'));

        abortListeners.add(onAbort);
        page.on('close', onPageClose);
        browser.on('disconnected', onBrowserDisconnect);

        if (signal?.aborted || abortedReason) {
          onAbort(abortedReason || signal?.reason?.message || 'Capture cancelled by user.');
          return;
        }

        Promise.resolve(waitForManualTrigger()).then(
          () => finish(resolve),
          (err) => finish(reject, err)
        );
      });
      throwIfAborted();
      interceptor.resetRootLockIfEmptyOrDifferent(page.url());
      onLog?.('Manual capture trigger received. Proceeding with asset & scroll capture...');
    }

    onStatus?.('settling', 'Waiting for initial scripts, fonts, and WebGL assets...');
    await page.waitForLoadState('load', { timeout: 20_000 }).catch(() => {});
    await waitForNetworkSettle(interceptor.getPendingRequestCount, { quietMs: 1400, maxWaitMs: 12_000 });
    throwIfAborted();

    onStatus?.('scrolling', 'Running 200px smooth-scroll & lazy-load capture pass...');
    await performScrollPass(page, interceptor.getPendingRequestCount, {
      stepDelayMs: scrollStepDelayMs,
      onLog
    });
    throwIfAborted();

    onStatus?.('hover_sweep', 'Triggering navigation hovers & interactive dropdown chunks...');
    await performHoverSweep(page, interceptor.getPendingRequestCount, { onLog });
    throwIfAborted();

    onStatus?.('sweeping_dom', 'Scanning live DOM & hooked workers for deferred assets...');
    const discoveredUrls = await collectDomDiscoveredUrls(page);
    const finalUrl = page.url() || targetUrl;
    await interceptor.downloadDiscoveredUrls(discoveredUrls, finalUrl);
    throwIfAborted();

    // Final settle for late WebGL textures / shaders / media streams
    await waitForNetworkSettle(interceptor.getPendingRequestCount, { quietMs: 1200, maxWaitMs: 10_000 });
    await interceptor.waitForInFlight();
    throwIfAborted();

    const mainDoc = interceptor.getMainDocument();
    let htmlContent = mainDoc.html || '';
    const hydratedHtml = await page.content().catch(() => '');

    // Never let prefetches overwrite locked root HTML; only fall back to page.content()
    // if no root document HTML was captured or Snapshot Scrolled DOM was explicitly requested.
    if (!htmlContent || snapshotDomFallback) {
      if (hydratedHtml) {
        htmlContent = hydratedHtml;
      }
    }

    const stats = interceptor.getStats();
    if (!htmlContent || htmlContent.trim().length === 0) {
      throw new Error(`Capture failed for ${targetUrl}: empty HTML document received.`);
    }
    if (stats.assetCount === 0 && htmlContent.trim().length < 800) {
      throw new Error(`Capture failed for ${targetUrl}: 0 assets captured from target site.`);
    }

    const resolvedBaseUrl = mainDoc.url || finalUrl;

    onLog?.(
      `Browser capture complete. Captured ${stats.assetCount} assets (${(
        stats.totalBytes /
        (1024 * 1024)
      ).toFixed(2)} MB). Closing browser to free RAM...`
    );

    return {
      htmlContent,
      hydratedHtml,
      baseUrl: resolvedBaseUrl,
      manifest: interceptor.getManifest(),
      stats
    };
  } finally {
    clearTimeout(deadlineTimer);
    clearTimeout(hardStopTimer);
    signal?.removeEventListener('abort', onExternalAbort);
    if (context) await context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
  }
}
