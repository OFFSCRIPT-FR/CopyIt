import { launchCaptureBrowser } from './browserLauncher.js';
import { discoverRuntimeManifestUrls, prefetchParsedChunksAndManifests } from './chunkScanner.js';
import { serializeFullDom } from './domSerializer.js';
import { INIT_TRACKING_SCRIPT } from './initHooks.js';
import { createNetworkInterceptor } from './networkInterceptor.js';
import { crawlDiscoveredRoutes, normalizeRoutePath } from './routeCrawler.js';
import {
  collectComputedDesignSystem,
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

function hasSubstantialSsrBody(html) {
  if (!html || typeof html !== 'string') return false;
  const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const bodyHtml = bodyMatch ? bodyMatch[1] : html;
  const visibleText = bodyHtml
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const structureCount = (bodyHtml.match(/<(?:header|main|section|article|footer|nav|h1|h2|div\s+class="app-loader)/gi) || []).length;
  return visibleText.length >= 200 || structureCount >= 5;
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
  onRegisterFocusBrowser,
  signal
}) {
  const {
    headful = false,
    waitForManualStart = false,
    scrollStepDelayMs = 450,
    timeoutMs = 180_000,
    snapshotDomFallback = false,
    crawlMode = 'single',
    maxPages = 1,
    persistentProfileDir = null,
    viewportWidth = 1440,
    viewportHeight = 900,
    shadowDomDeepCapture = true,
    networkIdleTimeoutMs = 1400,
    preferredBrowser = null
  } = options;

  const effectiveCrawlMode = crawlMode === 'full' || Number(maxPages) > 1 ? 'full' : 'single';
  const effectiveMaxPages = effectiveCrawlMode === 'full'
    ? Math.max(2, Math.min(500, Number(maxPages) || 100))
    : 1;

  let browser;
  let context;
  let abortedReason = null;
  let manualTriggerUsed = false;
  let deadlineTimer = null;
  let hardStopTimer = null;
  const abortListeners = new Set();

  function startCaptureTimers() {
    if (deadlineTimer) clearTimeout(deadlineTimer);
    if (hardStopTimer) clearTimeout(hardStopTimer);
    deadlineTimer = setTimeout(() => {
      onLog?.('Capture timeout reached; finishing up captured assets...');
    }, timeoutMs);
    hardStopTimer = setTimeout(() => {
      triggerAbort(`Capture exceeded maximum runtime limit (${Math.round((timeoutMs + 30_000) / 1000)}s).`);
    }, timeoutMs + 30_000);
  }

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

  // Only start the capture timeout immediately if we are not waiting for manual login/trigger
  if (!(headful && waitForManualStart)) {
    startCaptureTimers();
  }

  try {
    throwIfAborted();
    onStatus?.('launching_browser', headful ? 'Launching visible Chromium window...' : 'Launching headless Chromium...');
    const launched = await launchCaptureBrowser({
      headful,
      persistentProfileDir,
      viewportWidth,
      viewportHeight,
      preferredBrowser
    });
    browser = launched.browser;
    context = launched.context;
    const { page, userAgent, bringWindowToFront } = launched;
    onRegisterFocusBrowser?.(bringWindowToFront);
    throwIfAborted();

    await context.addInitScript(INIT_TRACKING_SCRIPT);

    const interceptor = createNetworkInterceptor({
      page,
      context,
      siteDir,
      targetUrl,
      userAgent,
      deferRootLock: Boolean(headful && waitForManualStart),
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
      await bringWindowToFront?.();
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
      manualTriggerUsed = true;
      // Discard any pre-login/redirect HTML (e.g., /login) so we capture the live logged-in dashboard
      interceptor.clearMainDocument();
      startCaptureTimers();
      onLog?.('Manual capture trigger received. Proceeding with live authenticated DOM & asset capture...');
    }

    onStatus?.('settling', 'Waiting for initial scripts, fonts, and WebGL assets...');
    await page.waitForLoadState('load', { timeout: 20_000 }).catch(() => {});
    await waitForNetworkSettle(interceptor.getPendingRequestCount, {
      quietMs: Math.max(400, Number(networkIdleTimeoutMs) || 1400),
      maxWaitMs: 12_000
    });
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

    onStatus?.('sweeping_dom', 'Scanning live DOM, modulepreloads, & chunk manifests...');
    const [discoveredUrls, runtimeManifestUrls] = await Promise.all([
      collectDomDiscoveredUrls(page),
      discoverRuntimeManifestUrls(page)
    ]);
    const finalUrl = page.url() || targetUrl;
    await interceptor.downloadDiscoveredUrls([...discoveredUrls, ...runtimeManifestUrls], finalUrl);
    throwIfAborted();

    // Final settle for late WebGL textures / shaders / media streams
    await waitForNetworkSettle(interceptor.getPendingRequestCount, { quietMs: 1200, maxWaitMs: 10_000 });
    await interceptor.waitForInFlight();
    throwIfAborted();

    const mainDoc = interceptor.getMainDocument();
    const rawNavForFinalUrl = interceptor.getCapturedHtmlForUrl?.(finalUrl) || '';
    let htmlContent = mainDoc.html || rawNavForFinalUrl || '';
    const serializedDom =
      shadowDomDeepCapture !== false
        ? await serializeFullDom(page)
        : {
            html: await page.content().catch(() => ''),
            shadowRootCount: 0,
            adoptedSheetCount: 0
          };
    const hydratedHtml = serializedDom.html || '';

    if (serializedDom.shadowRootCount > 0 || serializedDom.adoptedSheetCount > 0) {
      onLog?.(
        `Serialized ${serializedDom.shadowRootCount} open shadow root(s) & ${serializedDom.adoptedSheetCount} adoptedStyleSheet(s) cleanly.`
      );
    }

    // Never let prefetches overwrite locked root HTML; when Snapshot Scrolled DOM is requested,
    // when Shadow DOM / adoptedStyleSheets are active, or when manual trigger landed on a CSR view,
    // use the serialized live DOM. Preserve pristine SSR HTML (including intro loaders) when rich.
    const hasShadowOrAdopted = serializedDom.shadowRootCount > 0 || serializedDom.adoptedSheetCount > 0;
    if (
      !htmlContent ||
      snapshotDomFallback ||
      hasShadowOrAdopted ||
      (manualTriggerUsed && !hasSubstantialSsrBody(htmlContent))
    ) {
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
    const primaryTitle = await page.title().catch(() => '');
    const primaryRoutePath = normalizeRoutePath(resolvedBaseUrl) || '/';
    const computedDesignSystem = await collectComputedDesignSystem(page);

    // Full-site same-hostname route crawl (when crawlMode === 'full' or maxPages > 1)
    const subPages = await crawlDiscoveredRoutes({
      page,
      interceptor,
      primaryUrl: resolvedBaseUrl,
      crawlMode: effectiveCrawlMode,
      maxPages: effectiveMaxPages,
      scrollStepDelayMs,
      snapshotDomFallback,
      onStatus,
      onLog,
      throwIfAborted
    });

    const pages = [
      {
        url: resolvedBaseUrl,
        routePath: primaryRoutePath,
        label: 'Home',
        title: primaryTitle || 'Home',
        htmlContent,
        hydratedHtml
      },
      ...subPages
    ];

    // Parse captured HTML & JS bundles for modulepreloads, manifests, and dynamic import() chunks
    await prefetchParsedChunksAndManifests({
      siteDir,
      htmlContents: pages.map((p) => ({ url: p.url || resolvedBaseUrl, html: p.hydratedHtml || p.htmlContent })),
      baseUrl: resolvedBaseUrl,
      interceptor,
      onLog
    });
    throwIfAborted();

    const finalStats = interceptor.getStats();

    onLog?.(
      `Browser capture complete (${pages.length} page${pages.length === 1 ? '' : 's'}). Captured ${finalStats.assetCount} assets (${(
        finalStats.totalBytes /
        (1024 * 1024)
      ).toFixed(2)} MB). Closing browser to free RAM...`
    );

    return {
      htmlContent,
      hydratedHtml,
      baseUrl: resolvedBaseUrl,
      pages,
      manifest: interceptor.getManifest(),
      stats: finalStats,
      computedDesignSystem
    };
  } finally {
    if (deadlineTimer) clearTimeout(deadlineTimer);
    if (hardStopTimer) clearTimeout(hardStopTimer);
    signal?.removeEventListener('abort', onExternalAbort);
    if (context) await context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
  }
}
