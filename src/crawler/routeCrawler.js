import { discoverRuntimeManifestUrls } from './chunkScanner.js';
import { serializeFullDom } from './domSerializer.js';
import {
  collectDomDiscoveredUrls,
  performScrollPass,
  waitForNetworkSettle
} from './scrollController.js';

const IGNORED_EXTS = new Set([
  '.pdf', '.zip', '.tar', '.gz', '.rar', '.7z',
  '.png', '.jpg', '.jpeg', '.webp', '.svg', '.avif', '.gif', '.ico',
  '.mp4', '.webm', '.ogv', '.mov', '.mp3', '.wav', '.ogg',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.json', '.xml', '.csv', '.txt', '.rss', '.atom',
  '.exe', '.dmg', '.pkg', '.deb', '.apk', '.msi', '.doc', '.docx', '.xls', '.xlsx'
]);

const SKIPPED_ROUTE_PATTERNS = [
  /\/logout(?:\/|$)/i,
  /\/sign-?out(?:\/|$)/i,
  /\/api\//i,
  /\/cdn-cgi\//i,
  /\/_next\//i
];

export function normalizeRoutePath(rawUrl, baseUrl = null) {
  try {
    const parsed = baseUrl ? new URL(rawUrl, baseUrl) : new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const clean = (parsed.pathname || '/').replace(/\/+$/, '');
    return clean || '/';
  } catch {
    return null;
  }
}

export function routePathToStaticHtmlRel(routePath) {
  const clean = String(routePath || '/').replace(/^\/+|\/+$/g, '');
  if (!clean) return 'index.html';
  const segments = clean
    .split('/')
    .filter(Boolean)
    .map((seg) => seg.replace(/[<>:"\\|?*\x00-\x1F]/g, '_'));
  return segments.length > 0 ? `${segments.join('/')}/index.html` : 'index.html';
}

export function routePathToAppSegments(routePath) {
  const clean = String(routePath || '/').replace(/^\/+|\/+$/g, '');
  if (!clean) return [];
  return clean
    .split('/')
    .filter(Boolean)
    .map((seg) =>
      seg
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'page'
    );
}

/**
 * Extracts all reachable internal `<a href>` links on the current page matching
 * the exact root hostname (`new URL(link).hostname === rootHostname`), normalizing
 * trailing slashes and ignoring `#` hashes, `mailto:`, `tel:`, and external domains.
 * Prioritizes header/nav links before body links.
 */
export async function discoverSameDomainLinks({ page, baseUrl, rootHostname, seenPaths }) {
  const rawLinks = await page
    .evaluate(() => {
      const prioritize = [];
      const secondary = [];
      for (const a of Array.from(document.querySelectorAll('a[href]'))) {
        const entry = {
          href: a.getAttribute('href') || '',
          text: (a.textContent || '').replace(/\s+/g, ' ').trim()
        };
        if (a.closest('header, nav')) {
          prioritize.push(entry);
        } else {
          secondary.push(entry);
        }
      }
      return [...prioritize, ...secondary];
    })
    .catch(() => []);

  const discovered = [];

  for (const item of rawLinks) {
    const rawHref = String(item.href || '').trim();
    if (!rawHref || rawHref.startsWith('#') || /^(?:javascript|mailto|tel|data|blob):/i.test(rawHref)) {
      continue;
    }

    let resolved;
    try {
      resolved = new URL(rawHref, baseUrl);
    } catch {
      continue;
    }

    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
    if (resolved.hostname !== rootHostname) continue;

    // Normalize trailing slashes and strip hash/query duplicates
    const routePath = normalizeRoutePath(resolved.toString());
    if (!routePath || seenPaths.has(routePath)) continue;
    if (SKIPPED_ROUTE_PATTERNS.some((re) => re.test(routePath))) continue;

    const lastSeg = routePath.split('/').pop() || '';
    const dotIdx = lastSeg.lastIndexOf('.');
    if (dotIdx !== -1) {
      const ext = lastSeg.slice(dotIdx).toLowerCase();
      if (IGNORED_EXTS.has(ext) || (ext && ext !== '.html' && ext !== '.htm')) {
        continue;
      }
    }

    seenPaths.add(routePath);
    resolved.hash = '';
    discovered.push({
      url: resolved.toString(),
      routePath,
      label: item.text || routePath
    });
  }

  return discovered;
}

/**
 * Sequentially crawls all reachable same-hostname pages via BFS up to the
 * `maxPages` safety cap (defaulting to 100 in Full Site mode), sharing a single
 * networkInterceptor manifest across all discovered pages.
 */
export async function crawlDiscoveredRoutes({
  page,
  interceptor,
  primaryUrl,
  crawlMode = 'single',
  maxPages = 1,
  scrollStepDelayMs = 450,
  snapshotDomFallback = false,
  onStatus,
  onLog,
  throwIfAborted
}) {
  const isFullSite = crawlMode === 'full' || Number(maxPages) > 1;
  if (!isFullSite) return [];

  const limit = Math.max(2, Math.min(500, Number(maxPages) || 100));
  const subRouteCap = limit - 1;

  let rootHostname = '';
  try {
    rootHostname = new URL(primaryUrl).hostname;
  } catch {
    return [];
  }
  const primaryRoutePath = normalizeRoutePath(primaryUrl) || '/';
  const seenPaths = new Set([primaryRoutePath]);

  const queue = await discoverSameDomainLinks({
    page,
    baseUrl: primaryUrl,
    rootHostname,
    seenPaths
  });

  if (queue.length === 0) {
    onLog?.(`No additional internal pages discovered on ${rootHostname} for Full Site crawl.`);
    return [];
  }

  onLog?.(
    `Full Site BFS initialized on ${rootHostname} (safety cap: ${limit} pages). Initial queue: ${queue.length} route(s).`
  );

  const capturedRoutes = [];

  for (let i = 0; i < queue.length && capturedRoutes.length < subRouteCap; i++) {
    throwIfAborted?.();
    const route = queue[i];
    const discoveredTotal = Math.min(limit, queue.length + 1);
    const stepLabel = `${capturedRoutes.length + 2}/${discoveredTotal}`;
    onStatus?.('crawling_routes', `Crawling site route (${stepLabel}): ${route.routePath}...`);
    onLog?.(`Crawling route (${stepLabel}): ${route.url}`);

    interceptor.clearMainDocument();
    interceptor.setTargetUrl(route.url);

    try {
      await page.goto(route.url, { waitUntil: 'domcontentloaded', timeout: 35_000 });
    } catch (err) {
      throwIfAborted?.();
      onLog?.(`Sub-route navigation note (${route.routePath}): ${err.message}`);
    }

    await page.waitForLoadState('load', { timeout: 12_000 }).catch(() => {});
    await waitForNetworkSettle(interceptor.getPendingRequestCount, { quietMs: 850, maxWaitMs: 7_000 });
    throwIfAborted?.();

    // Faster incremental scroll pass on sub-pages when crawling larger sites
    const subScrollDelay = limit > 10 ? Math.min(200, Number(scrollStepDelayMs) || 200) : Math.min(350, Number(scrollStepDelayMs) || 350);
    await performScrollPass(page, interceptor.getPendingRequestCount, {
      stepDelayMs: subScrollDelay,
      onLog
    });
    throwIfAborted?.();

    const [subDiscovered, runtimeUrls] = await Promise.all([
      collectDomDiscoveredUrls(page),
      discoverRuntimeManifestUrls(page)
    ]);
    const subUrl = page.url() || route.url;
    await interceptor.downloadDiscoveredUrls([...subDiscovered, ...runtimeUrls], subUrl);
    await waitForNetworkSettle(interceptor.getPendingRequestCount, { quietMs: 700, maxWaitMs: 5_000 });
    await interceptor.waitForInFlight();
    throwIfAborted?.();

    // Enqueue newly discovered same-hostname routes from this sub-page (BFS)
    if (seenPaths.size < limit) {
      const newlyFound = await discoverSameDomainLinks({
        page,
        baseUrl: subUrl,
        rootHostname,
        seenPaths
      });
      for (const nextRoute of newlyFound) {
        if (queue.length >= subRouteCap) break;
        queue.push(nextRoute);
      }
    }

    const subMainDoc = interceptor.getMainDocument();
    const rawSubForUrl = interceptor.getCapturedHtmlForUrl?.(subUrl) || '';
    const serializedSub = await serializeFullDom(page);
    const subHydrated = serializedSub.html || '';
    const hasShadowOrAdopted = serializedSub.shadowRootCount > 0 || serializedSub.adoptedSheetCount > 0;
    let subHtml = subMainDoc.html || rawSubForUrl || '';
    if (!subHtml || snapshotDomFallback || hasShadowOrAdopted) {
      if (subHydrated) subHtml = subHydrated;
    }

    if (subHtml && subHtml.trim().length > 100) {
      const subTitle = await page.title().catch(() => '');
      capturedRoutes.push({
        url: subMainDoc.url || subUrl,
        routePath: route.routePath,
        label: route.label,
        title: subTitle || route.label || route.routePath,
        htmlContent: subHtml,
        hydratedHtml: subHydrated
      });
      onLog?.(`Captured route ${route.routePath} (${(Buffer.byteLength(subHtml) / 1024).toFixed(1)} KB).`);
    } else {
      onLog?.(`Skipped empty route ${route.routePath}.`);
    }
  }

  return capturedRoutes;
}
