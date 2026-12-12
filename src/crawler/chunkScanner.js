import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import * as cheerio from 'cheerio';
import { isBlockedTelemetryUrl, normalizeUrl } from '../utils/urlUtils.js';

const TARGET_EXT_RE = /\.(?:mjs|js|css|woff2|svg|png|webp|json)(?:[?#]|$)/i;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*(['"`])([^'"`\n\r\\]{2,260})\1\s*\)/g;
const STATIC_IMPORT_RE = /(?:^|[;\s{}(),])(?:import|export)\s+(?:[^'"]*?\s+from\s+)?(['"])([^'"\n\r\\]{2,260})\1/g;
const QUOTED_CHUNK_RE = /(['"`])((?:https?:\/\/|\/\/|\/|\.\.?\/|(?:assets|chunks|static|build|_next|_app|_nuxt|js|css|fonts|images|media)\/)[^'"`\n\r\\]{2,260}\.(?:mjs|js|css|woff2|svg|png|webp|json)(?:\?[^'"`\n\r\\]*)?)\1/g;

const MAX_BUNDLE_SCAN_BYTES = 5 * 1024 * 1024;
const MAX_CHUNKS_PER_CRAWL = 250;

/**
 * Evaluates in the live Playwright page to extract `<link rel="modulepreload">`,
 * Vite/Webpack/Remix manifests (`window.__remixManifest`, `window.__BUILD_MANIFEST`),
 * and URLs inside open Shadow DOMs.
 */
export async function discoverRuntimeManifestUrls(page) {
  return page
    .evaluate(() => {
      const urls = new Set();

      const addCandidate = (val) => {
        if (!val || typeof val !== 'string') return;
        const trimmed = val.trim();
        if (
          !trimmed ||
          trimmed.startsWith('data:') ||
          trimmed.startsWith('blob:') ||
          trimmed.startsWith('#') ||
          trimmed.startsWith('javascript:')
        ) {
          return;
        }
        try {
          urls.add(new URL(trimmed, window.location.href).toString());
        } catch {}
      };

      const walkObjectForAssetStrings = (obj, depth = 0, seen = new Set()) => {
        if (!obj || depth > 6) return;
        if (typeof obj === 'string') {
          if (/\.(?:mjs|js|css|woff2|svg|png|webp|json)(?:[?#]|$)/i.test(obj) || obj.startsWith('/')) {
            addCandidate(obj);
          }
          return;
        }
        if (typeof obj !== 'object') return;
        if (seen.has(obj)) return;
        seen.add(obj);

        if (Array.isArray(obj)) {
          for (let i = 0; i < Math.min(obj.length, 300); i++) {
            walkObjectForAssetStrings(obj[i], depth + 1, seen);
          }
          return;
        }
        const keys = Object.keys(obj);
        for (let i = 0; i < Math.min(keys.length, 300); i++) {
          walkObjectForAssetStrings(obj[keys[i]], depth + 1, seen);
        }
      };

      // 1. Explicit modulepreload & preload links
      for (const link of document.querySelectorAll('link[rel~="modulepreload"], link[rel~="preload"], link[rel~="prefetch"]')) {
        const href = link.getAttribute('href');
        if (href) addCandidate(href);
        const imgSrcset = link.getAttribute('imagesrcset');
        if (imgSrcset) {
          for (const part of imgSrcset.split(',')) {
            const candidate = part.trim().split(/\s+/)[0];
            if (candidate) addCandidate(candidate);
          }
        }
      }

      // 2. Framework chunk manifests on window
      try {
        if (window.__remixManifest) walkObjectForAssetStrings(window.__remixManifest);
      } catch {}
      try {
        if (window.__BUILD_MANIFEST) walkObjectForAssetStrings(window.__BUILD_MANIFEST);
      } catch {}
      try {
        if (window.__VITE_PRELOAD__) walkObjectForAssetStrings(window.__VITE_PRELOAD__);
      } catch {}

      // 3. Also walk open Shadow DOM trees for stylesheets, images, and scripts
      const walkRoot = (root) => {
        if (!root || !root.querySelectorAll) return;
        for (const el of root.querySelectorAll('*')) {
          if (el.hasAttribute('src')) addCandidate(el.getAttribute('src'));
          if (el.tagName && el.tagName.toLowerCase() === 'link' && el.hasAttribute('href')) {
            addCandidate(el.getAttribute('href'));
          }
          if (el.shadowRoot) {
            for (const sheet of el.shadowRoot.adoptedStyleSheets || []) {
              if (sheet && sheet.href) addCandidate(sheet.href);
            }
            walkRoot(el.shadowRoot);
          }
        }
      };
      walkRoot(document);

      return Array.from(urls);
    })
    .catch(() => []);
}

function resolveChunkCandidate(rawCandidate, bundleUrl, siteBaseUrl) {
  if (!rawCandidate || typeof rawCandidate !== 'string') return null;
  const trimmed = rawCandidate.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:') || trimmed.startsWith('#')) {
    return null;
  }

  // Relative "./" or "../" ALWAYS resolves against the importing bundle URL first
  if (trimmed.startsWith('./') || trimmed.startsWith('../')) {
    return normalizeUrl(trimmed, bundleUrl || siteBaseUrl);
  }

  // Vite __vite__mapDeps strings like "assets/Chunk-abc.js" live relative to the origin root
  if (!trimmed.startsWith('/') && !/^(?:https?:)?\/\//i.test(trimmed)) {
    const rootResolved = normalizeUrl(`/${trimmed}`, siteBaseUrl || bundleUrl);
    if (rootResolved) return rootResolved;
  }

  return normalizeUrl(trimmed, bundleUrl || siteBaseUrl);
}

function extractUrlsFromJsSource(code, sourceUrl, siteBaseUrl) {
  const found = [];
  if (!code || typeof code !== 'string') return found;

  let m;
  DYNAMIC_IMPORT_RE.lastIndex = 0;
  while ((m = DYNAMIC_IMPORT_RE.exec(code)) !== null) {
    const resolved = resolveChunkCandidate(m[2], sourceUrl, siteBaseUrl);
    if (resolved) found.push(resolved);
  }

  STATIC_IMPORT_RE.lastIndex = 0;
  while ((m = STATIC_IMPORT_RE.exec(code)) !== null) {
    const candidate = m[2];
    if (candidate && (candidate.startsWith('.') || candidate.startsWith('/') || TARGET_EXT_RE.test(candidate))) {
      const resolved = resolveChunkCandidate(candidate, sourceUrl, siteBaseUrl);
      if (resolved) found.push(resolved);
    }
  }

  QUOTED_CHUNK_RE.lastIndex = 0;
  while ((m = QUOTED_CHUNK_RE.exec(code)) !== null) {
    const resolved = resolveChunkCandidate(m[2], sourceUrl, siteBaseUrl);
    if (resolved) found.push(resolved);
  }

  return found;
}

function extractUrlsFromHtml(html, htmlBaseUrl) {
  const found = [];
  if (!html || typeof html !== 'string') return found;

  try {
    const $ = cheerio.load(html, { decodeEntities: false });
    $('link[rel~="modulepreload"], link[rel~="preload"], script[src]').each((_, el) => {
      const candidate = $(el).attr('href') || $(el).attr('src');
      const resolved = normalizeUrl(candidate, htmlBaseUrl);
      if (resolved) found.push(resolved);
    });

    $('script:not([src])').each((_, el) => {
      const code = $(el).html() || '';
      if (!code.trim()) return;
      for (const u of extractUrlsFromJsSource(code, htmlBaseUrl, htmlBaseUrl)) {
        found.push(u);
      }
    });
  } catch {
    // Fallback regex extraction if cheerio fails
    let m;
    QUOTED_CHUNK_RE.lastIndex = 0;
    while ((m = QUOTED_CHUNK_RE.exec(html)) !== null) {
      const resolved = resolveChunkCandidate(m[2], htmlBaseUrl, htmlBaseUrl);
      if (resolved) found.push(resolved);
    }
  }

  return found;
}

/**
 * Recursively parses captured HTML documents and downloaded `.js`/`.mjs` bundles for
 * modulepreloads, Remix/Vite/Webpack chunk manifests, and dynamic `import()` URLs,
 * fetching missing chunks into `_assets/` across up to 3 discovery passes.
 */
export async function prefetchParsedChunksAndManifests({
  siteDir,
  htmlContents = [],
  baseUrl,
  interceptor,
  onLog
}) {
  const manifest = interceptor.getManifest();
  const scannedLocalPaths = new Set();
  const attemptedUrls = new Set();
  let totalQueued = 0;

  for (let pass = 1; pass <= 3; pass++) {
    const toDownload = [];

    const enqueue = (candidateUrl, referer) => {
      if (!candidateUrl || totalQueued >= MAX_CHUNKS_PER_CRAWL) return;
      const normalized = normalizeUrl(candidateUrl, referer || baseUrl);
      if (!normalized || manifest.has(normalized) || attemptedUrls.has(normalized)) return;
      if (isBlockedTelemetryUrl(normalized)) return;
      attemptedUrls.add(normalized);
      toDownload.push({ url: normalized, referer: referer || baseUrl });
      totalQueued++;
    };

    if (pass === 1) {
      for (const item of htmlContents) {
        const html = typeof item === 'string' ? item : item?.html;
        const pageUrl = (typeof item === 'object' && item?.url) || baseUrl;
        for (const foundUrl of extractUrlsFromHtml(html, pageUrl)) {
          enqueue(foundUrl, pageUrl);
        }
      }
    }

    for (const entry of manifest.values()) {
      const ext = path.extname(entry.localPath || '').toLowerCase();
      if (ext !== '.js' && ext !== '.mjs') continue;
      if (scannedLocalPaths.has(entry.localPath)) continue;
      scannedLocalPaths.add(entry.localPath);

      if ((entry.bytes || 0) > MAX_BUNDLE_SCAN_BYTES) continue;
      const absPath = path.join(siteDir, entry.localPath);
      if (!fs.existsSync(absPath)) continue;

      try {
        const code = await fsp.readFile(absPath, 'utf8');
        const extracted = extractUrlsFromJsSource(code, entry.url, baseUrl);
        for (const foundUrl of extracted) {
          enqueue(foundUrl, entry.url);
        }
      } catch {
        // Ignore unreadable bundle
      }
    }

    if (toDownload.length === 0) break;

    onLog?.(`Chunk scanner pass ${pass}: prefetching ${toDownload.length} modulepreload/dynamic chunk(s)...`);
    await interceptor.downloadDiscoveredUrls(toDownload, baseUrl);
    await interceptor.waitForInFlight();
  }

  return totalQueued;
}
