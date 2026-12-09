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
 * Extracts unique same-origin internal navigation routes from `<nav>` and `<header>`
 * (ignoring `#` hashes, query-only duplicates, external domains, and file downloads).
 */
export async function discoverNavRoutes({ page, baseUrl, maxRoutes = 4 }) {
  if (maxRoutes <= 0) return [];

  let baseParsed;
  try {
    baseParsed = new URL(baseUrl);
  } catch {
    return [];
  }

  const baseOrigin = baseParsed.origin;
  const baseRoutePath = normalizeRoutePath(baseUrl) || '/';

  const rawLinks = await page
    .evaluate(() => {
      const anchors = Array.from(document.querySelectorAll('header a[href], nav a[href]'));
      return anchors.map((a) => ({
        href: a.getAttribute('href') || '',
        text: (a.textContent || '').replace(/\s+/g, ' ').trim()
      }));
    })
    .catch(() => []);

  const seenPaths = new Set([baseRoutePath]);
  const discovered = [];

  for (const item of rawLinks) {
    if (discovered.length >= maxRoutes) break;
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

    if (resolved.origin !== baseOrigin) continue;
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;

    // Strip hash & query for route deduplication (ignores query-only duplicates)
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
    // Keep canonical route URL without hash; strip purely tracking query params if identical path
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
 * Sequentially crawls up to `maxPages - 1` discovered internal nav routes
 * within the same Playwright browser session & shared networkInterceptor manifest.
 */
export async function crawlDiscoveredRoutes({
  page,
  interceptor,
  primaryUrl,
  maxPages = 1,
  scrollStepDelayMs = 450,
  snapshotDomFallback = false,
  onStatus,
  onLog,
  throwIfAborted
}) {
  const limit = Math.max(1, Math.min(5, Number(maxPages) || 1));
  if (limit <= 1) return [];

  const routes = await discoverNavRoutes({
    page,
    baseUrl: primaryUrl,
    maxRoutes: limit - 1
  });

  if (routes.length === 0) {
    onLog?.('No additional internal <nav>/<header> routes discovered for multi-page crawl.');
    return [];
  }

  onLog?.(`Discovered ${routes.length} internal nav route(s) for multi-page crawl: ${routes.map((r) => r.routePath).join(', ')}`);
  const capturedRoutes = [];

  for (let i = 0; i < routes.length; i++) {
    throwIfAborted?.();
    const route = routes[i];
    const stepLabel = `${i + 2}/${routes.length + 1}`;
    onStatus?.('crawling_routes', `Crawling sub-route (${stepLabel}): ${route.routePath}...`);
    onLog?.(`Crawling sub-route (${stepLabel}): ${route.url}`);

    interceptor.clearMainDocument();
    interceptor.setTargetUrl(route.url);

    try {
      await page.goto(route.url, { waitUntil: 'domcontentloaded', timeout: 35_000 });
    } catch (err) {
      throwIfAborted?.();
      onLog?.(`Sub-route navigation note (${route.routePath}): ${err.message}`);
    }

    await page.waitForLoadState('load', { timeout: 12_000 }).catch(() => {});
    await waitForNetworkSettle(interceptor.getPendingRequestCount, { quietMs: 900, maxWaitMs: 8_000 });
    throwIfAborted?.();

    await performScrollPass(page, interceptor.getPendingRequestCount, {
      stepDelayMs: Math.min(350, Number(scrollStepDelayMs) || 350),
      onLog
    });
    throwIfAborted?.();

    const subDiscovered = await collectDomDiscoveredUrls(page);
    const subUrl = page.url() || route.url;
    await interceptor.downloadDiscoveredUrls(subDiscovered, subUrl);
    await waitForNetworkSettle(interceptor.getPendingRequestCount, { quietMs: 800, maxWaitMs: 6_000 });
    await interceptor.waitForInFlight();
    throwIfAborted?.();

    const subMainDoc = interceptor.getMainDocument();
    const subHydrated = await page.content().catch(() => '');
    let subHtml = subMainDoc.html || '';
    if (!subHtml || snapshotDomFallback) {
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
      onLog?.(`Captured sub-route ${route.routePath} (${(Buffer.byteLength(subHtml) / 1024).toFixed(1)} KB).`);
    } else {
      onLog?.(`Skipped empty sub-route ${route.routePath}.`);
    }
  }

  return capturedRoutes;
}
