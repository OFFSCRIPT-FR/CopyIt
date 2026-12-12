import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  buildLocalAssetPath,
  canonicalLookupKey,
  isBlockedTelemetryUrl,
  normalizeUrl
} from '../utils/urlUtils.js';

const MAX_SINGLE_ASSET_BYTES = 250 * 1024 * 1024; // 250 MB safety cap per asset

function normalizePathname(p) {
  const clean = (p || '/').replace(/\/+$/, '');
  return clean || '/';
}

/**
 * Intercepts all Playwright network responses and streams assets directly to disk
 * so Chromium/Node RAM stays low even on heavy 3D/WebGL/video pages.
 */
export function createNetworkInterceptor({
  page,
  context,
  siteDir,
  targetUrl,
  userAgent,
  deferRootLock = false,
  onLog,
  onProgress
}) {
  let rootLockDeferred = Boolean(deferRootLock);
  const manifest = new Map(); // canonicalUrl -> { url, localPath, contentType, resourceType, bytes }
  const usedLocalPaths = new Set();
  const inFlightWrites = new Set();
  const streamingUrls = new Set();
  const pendingNetworkRequests = new Set();

  let targetPathname = (() => {
    try {
      return normalizePathname(new URL(targetUrl).pathname);
    } catch {
      return '/';
    }
  })();

  function setTargetUrl(nextUrl) {
    try {
      targetPathname = normalizePathname(new URL(nextUrl).pathname);
    } catch {
      targetPathname = '/';
    }
  }

  let mainDocument = {
    url: null,
    html: null,
    status: null,
    locked: false
  };
  const navHtmlByUrl = new Map(); // canonicalUrl -> raw SSR HTML received during session
  let totalBytes = 0;

  async function ensureParentDir(absFilePath) {
    await fsp.mkdir(path.dirname(absFilePath), { recursive: true });
  }

  function trackPromise(promise) {
    inFlightWrites.add(promise);
    promise.finally(() => inFlightWrites.delete(promise));
    return promise;
  }

  function recordAsset(canonicalUrl, localPath, contentType, resourceType, bytes) {
    manifest.set(canonicalUrl, {
      url: canonicalUrl,
      localPath,
      contentType,
      resourceType,
      bytes
    });
    totalBytes += bytes;
    onProgress?.({
      assetCount: manifest.size,
      totalBytes
    });
  }

  /**
   * Streams an asset directly via Node fetch (using browser cookies + referer)
   * when dealing with 206 Range media or evicted Chromium response buffers.
   */
  async function streamDownloadToDisk(targetAssetUrl, resourceType = 'other', referer = '', timeoutMs = 45_000) {
    const canonicalUrl = canonicalLookupKey(targetAssetUrl);
    if (manifest.has(canonicalUrl) || streamingUrls.has(canonicalUrl)) {
      return;
    }
    if (isBlockedTelemetryUrl(canonicalUrl)) {
      return;
    }

    streamingUrls.add(canonicalUrl);
    const task = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        let cookieHeader = '';
        try {
          const cookies = await context.cookies(canonicalUrl);
          if (cookies.length > 0) {
            cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
          }
        } catch {
          // Ignore cookie lookup failures
        }

        const headers = {
          'User-Agent': userAgent
        };
        if (referer) headers['Referer'] = referer;
        if (cookieHeader) headers['Cookie'] = cookieHeader;

        const res = await fetch(canonicalUrl, {
          headers,
          redirect: 'follow',
          signal: controller.signal
        });

        if (!res.ok || !res.body) {
          return;
        }

        const contentLength = Number(res.headers.get('content-length') || 0);
        if (contentLength > MAX_SINGLE_ASSET_BYTES) {
          onLog?.(`Skipped oversized asset (${Math.round(contentLength / 1024 / 1024)} MB): ${canonicalUrl}`);
          return;
        }

        const contentType = res.headers.get('content-type') || '';
        const localPath = buildLocalAssetPath(canonicalUrl, contentType, resourceType, usedLocalPaths);
        const absPath = path.join(siteDir, localPath);
        await ensureParentDir(absPath);

        let downloaded = 0;
        const nodeStream = Readable.fromWeb(res.body);
        nodeStream.on('data', (chunk) => {
          downloaded += chunk.length;
          if (downloaded > MAX_SINGLE_ASSET_BYTES) {
            nodeStream.destroy(new Error('Asset exceeded max size limit'));
          }
        });

        await pipeline(nodeStream, fs.createWriteStream(absPath));
        recordAsset(canonicalUrl, localPath, contentType, resourceType, downloaded);
      } catch (err) {
        onLog?.(`Stream fallback failed for ${canonicalUrl}: ${err.message}`);
      } finally {
        clearTimeout(timeout);
        streamingUrls.delete(canonicalUrl);
      }
    })();

    return trackPromise(task);
  }

  function isPrefetchRequest(request) {
    const reqHeaders = request.headers();
    const purpose = (reqHeaders['purpose'] || reqHeaders['sec-purpose'] || '').toLowerCase();
    return (
      purpose.includes('prefetch') ||
      Boolean(reqHeaders['next-router-prefetch']) ||
      Boolean(reqHeaders['x-middleware-prefetch'])
    );
  }

  async function attach() {
    // Abort known analytics/tracking beacons before they consume bandwidth/RAM
    await page.route('**/*', async (route) => {
      const url = route.request().url();
      if (isBlockedTelemetryUrl(url)) {
        return route.abort().catch(() => {});
      }
      return route.continue().catch(() => {});
    });

    page.on('request', (req) => {
      if (!isBlockedTelemetryUrl(req.url())) {
        pendingNetworkRequests.add(req);
      }
    });

    page.on('requestfinished', (req) => pendingNetworkRequests.delete(req));
    page.on('requestfailed', (req) => pendingNetworkRequests.delete(req));

    page.on('response', (response) => {
      const request = response.request();
      const rawUrl = response.url();
      const canonicalUrl = normalizeUrl(rawUrl);
      if (!canonicalUrl || isBlockedTelemetryUrl(canonicalUrl)) {
        return;
      }

      const status = response.status();
      if (
        status < 200 ||
        status >= 400 ||
        status === 204 ||
        status === 301 ||
        status === 302 ||
        status === 307 ||
        status === 308
      ) {
        return;
      }

      const resourceType = request.resourceType();
      const headers = response.headers();
      const contentType = headers['content-type'] || '';
      const method = request.method().toUpperCase();

      if (method !== 'GET' && method !== 'HEAD') {
        return;
      }

      const isHtmlContent = contentType.toLowerCase().includes('text/html');
      const isMainNavDoc =
        resourceType === 'document' &&
        request.frame() === page.mainFrame() &&
        request.isNavigationRequest() &&
        !isPrefetchRequest(request);

      // Lock rawRootHtml strictly to the first 200 OK HTML document matching target pathname
      if (!rootLockDeferred && isMainNavDoc && isHtmlContent && status === 200 && !mainDocument.locked) {
        let respPathname = '/';
        try {
          respPathname = normalizePathname(new URL(canonicalUrl).pathname);
        } catch {}

        // Also allow root redirect targets (e.g. target `/` redirected to `/en` on initial load)
        const chainRedirectedFromTarget = (() => {
          let cur = request;
          while (cur) {
            try {
              if (normalizePathname(new URL(cur.url()).pathname) === targetPathname) return true;
            } catch {}
            cur = cur.redirectedFrom();
          }
          return false;
        })();

        if (respPathname === targetPathname || chainRedirectedFromTarget) {
          mainDocument.locked = true;
          const docTask = (async () => {
            try {
              const text = await response.text();
              if (text && text.length > 0 && navHtmlByUrl.size < 20) {
                navHtmlByUrl.set(canonicalUrl, text);
              }
              mainDocument = {
                url: canonicalUrl,
                html: text,
                status,
                locked: true
              };
              onLog?.(`Locked root HTML (${(Buffer.byteLength(text) / 1024).toFixed(1)} KB): ${canonicalUrl}`);
            } catch (err) {
              mainDocument.locked = false;
              onLog?.(`Warning reading root document: ${err.message}`);
            }
          })();
          trackPromise(docTask);
          return;
        }
      }

      // Record raw navigation HTML even when rootLockDeferred is active (e.g. Visible Browser manual trigger)
      if (isMainNavDoc && isHtmlContent && status === 200 && navHtmlByUrl.size < 20) {
        const navRecordTask = (async () => {
          try {
            const text = await response.text();
            if (text && text.length > 0) {
              navHtmlByUrl.set(canonicalUrl, text);
            }
          } catch {}
        })();
        trackPromise(navRecordTask);
      }

      // Skip saving non-root navigation HTML or already-captured URLs unless it's a subpage/prefetch asset
      if (manifest.has(canonicalUrl)) {
        return;
      }

      // Streaming media / 206 Partial Content: download full file via Node stream to avoid partial chunks
      if (
        status === 206 ||
        resourceType === 'media' ||
        contentType.startsWith('video/') ||
        contentType.startsWith('audio/')
      ) {
        streamDownloadToDisk(canonicalUrl, resourceType, page.url());
        return;
      }

      const writeTask = (async () => {
        try {
          const buffer = await response.body();
          if (!buffer || buffer.length === 0) return;

          if (buffer.length > MAX_SINGLE_ASSET_BYTES) {
            onLog?.(`Skipped oversized buffer (${Math.round(buffer.length / 1024 / 1024)} MB): ${canonicalUrl}`);
            return;
          }

          if (manifest.has(canonicalUrl)) return;

          const localPath = buildLocalAssetPath(canonicalUrl, contentType, resourceType, usedLocalPaths);
          const absPath = path.join(siteDir, localPath);
          await ensureParentDir(absPath);
          await fsp.writeFile(absPath, buffer);
          recordAsset(canonicalUrl, localPath, contentType, resourceType, buffer.length);
        } catch {
          // If Chromium evicted the buffer before .body() ran, stream it via Node fetch
          await streamDownloadToDisk(canonicalUrl, resourceType, page.url());
        }
      })();

      trackPromise(writeTask);
    });
  }

  /**
   * Allows unlocking mainDocument if the user manually solved a Cloudflare/login gate
   * in Headful mode and navigated to the actual target URL before clicking Start Capture Now.
   */
  function resetRootLockIfEmptyOrDifferent(currentUrl) {
    if (!mainDocument.html) {
      mainDocument.locked = false;
      return;
    }
    try {
      const currentPath = normalizePathname(new URL(currentUrl).pathname);
      const capturedPath = normalizePathname(new URL(mainDocument.url).pathname);
      if (currentPath !== capturedPath) {
        mainDocument.locked = false;
      }
    } catch {}
  }

  async function waitForInFlight(maxWaitMs = 15_000) {
    const deadline = Date.now() + maxWaitMs;
    while (inFlightWrites.size > 0) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        onLog?.(
          `Timed out waiting for ${inFlightWrites.size} pending asset write(s); continuing capture.`
        );
        break;
      }

      let timer;
      const timedOut = await Promise.race([
        Promise.allSettled([...inFlightWrites]).then(() => false),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(true), remainingMs);
        })
      ]);
      clearTimeout(timer);

      if (timedOut) {
        onLog?.(
          `Timed out waiting for ${inFlightWrites.size} pending asset write(s); continuing capture.`
        );
        break;
      }
    }
  }

  async function downloadDiscoveredUrls(urls, referer) {
    const queue = [];
    const seen = new Set();
    for (const rawItem of urls) {
      const rawUrl = typeof rawItem === 'object' && rawItem !== null ? rawItem.url : rawItem;
      const itemReferer = (typeof rawItem === 'object' && rawItem !== null && rawItem.referer) || referer;
      const normalized = normalizeUrl(rawUrl, itemReferer);
      if (
        !normalized ||
        seen.has(normalized) ||
        manifest.has(normalized) ||
        streamingUrls.has(normalized) ||
        isBlockedTelemetryUrl(normalized)
      ) {
        continue;
      }
      seen.add(normalized);
      queue.push({ url: normalized, referer: itemReferer });
    }

    const concurrency = 6;
    let index = 0;
    const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (index < queue.length) {
        const target = queue[index++];
        await streamDownloadToDisk(target.url, 'other', target.referer, 20_000);
      }
    });
    await Promise.allSettled(workers);
  }

  function clearMainDocument() {
    rootLockDeferred = false;
    mainDocument = {
      url: null,
      html: null,
      status: null,
      locked: false
    };
  }

  return {
    attach,
    waitForInFlight,
    downloadDiscoveredUrls,
    resetRootLockIfEmptyOrDifferent,
    clearMainDocument,
    setTargetUrl,
    getPendingRequestCount: () => pendingNetworkRequests.size,
    getMainDocument: () => mainDocument,
    getCapturedHtmlForUrl: (lookupUrl) => {
      const key = canonicalLookupKey(lookupUrl);
      if (navHtmlByUrl.has(key)) return navHtmlByUrl.get(key);
      // Fallback match ignoring trailing slash difference
      const cleanNoSlash = key.replace(/\/+$/, '');
      for (const [k, v] of navHtmlByUrl.entries()) {
        if (k.replace(/\/+$/, '') === cleanNoSlash) return v;
      }
      return null;
    },
    getManifest: () => manifest,
    getStats: () => ({ assetCount: manifest.size, totalBytes })
  };
}
