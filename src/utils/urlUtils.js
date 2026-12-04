import crypto from 'node:crypto';
import path from 'node:path';
import { inferExtension } from './mimeTypes.js';

const BLOCKED_TELEMETRY_HOSTS = [
  'google-analytics.com',
  'analytics.google.com',
  'googletagmanager.com',
  'doubleclick.net',
  'connect.facebook.net',
  'facebook.com/tr',
  'hotjar.com',
  'hotjar.io',
  'sentry.io',
  'ingest.sentry.io',
  'segment.io',
  'segment.com',
  'mixpanel.com',
  'clarity.ms',
  'plausible.io',
  'amplitude.com',
  'intercom.io',
  'crisp.chat',
  'datadoghq.com',
  'fullstory.com',
  'logrocket.com',
  'newrelic.com',
  'nr-data.net',
  'tiktok.com/i18n',
  'snapchat.com/scevent'
];

const IGNORED_PROTOCOLS = ['data:', 'blob:', 'javascript:', 'mailto:', 'tel:', 'about:', 'chrome-extension:'];

export function normalizeUrl(rawUrl, baseUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;

  const lower = trimmed.toLowerCase();
  if (IGNORED_PROTOCOLS.some((proto) => lower.startsWith(proto))) {
    return null;
  }

  try {
    const resolved = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null;
    }
    resolved.hash = '';
    return resolved.toString();
  } catch {
    return null;
  }
}

export function isBlockedTelemetryUrl(urlString) {
  const lower = String(urlString || '').toLowerCase();
  return BLOCKED_TELEMETRY_HOSTS.some((pattern) => lower.includes(pattern));
}

function sanitizeSegment(segment, maxLen = 48) {
  const cleaned = segment
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+$/, '_');
  if (!cleaned) return '_';
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

/**
 * Maps any HTTP(S) URL into a collision-free, Windows-safe relative path under `_assets/`.
 * Preserves exact original filenames (no hash suffix) when there is no query string and no
 * path collision, so native ES module `import "./chunk.js"` and `.gltf` relative URIs work on disk.
 */
export function buildLocalAssetPath(urlString, contentTypeHeader = '', resourceType = '', usedPaths = null) {
  const parsed = new URL(urlString);
  const hash = crypto.createHash('sha1').update(urlString).digest('hex').slice(0, 10);
  const host = sanitizeSegment(parsed.hostname, 50);
  const ext = inferExtension(parsed.pathname, contentTypeHeader, resourceType);

  const rawSegments = parsed.pathname
    .split('/')
    .filter(Boolean)
    .map((seg) => sanitizeSegment(decodeURIComponentSafe(seg), 64));

  // Keep folder depth bounded so Windows path lengths stay comfortably below MAX_PATH
  const dirSegments = rawSegments.slice(0, -1).slice(0, 6);
  const lastRaw = rawSegments.length > 0 ? rawSegments[rawSegments.length - 1] : '';
  const lastExt = path.posix.extname(lastRaw).toLowerCase();
  const baseName = sanitizeSegment(
    (lastRaw ? path.posix.basename(lastRaw, lastExt) : '') || 'asset',
    54
  );

  const hasQuery = Boolean(parsed.search && parsed.search.length > 1);
  const hasCleanFilename = Boolean(lastRaw && lastExt && lastExt === ext && !lastRaw.endsWith('.'));

  let candidate =
    !hasQuery && hasCleanFilename
      ? path.posix.join('_assets', host, ...dirSegments, `${baseName}${ext}`)
      : path.posix.join('_assets', host, ...dirSegments, `${baseName}-${hash}${ext}`);

  if (usedPaths) {
    if (usedPaths.has(candidate)) {
      candidate = path.posix.join('_assets', host, ...dirSegments, `${baseName}-${hash}${ext}`);
    }
    usedPaths.add(candidate);
  }

  return candidate;
}

function decodeURIComponentSafe(str) {
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

/**
 * Computes a POSIX relative path from one site-relative file path to another.
 * Example: ("_assets/site.com/css/app.css", "_assets/site.com/fonts/font.woff2") -> "../fonts/font.woff2"
 */
export function computeRelativePath(fromSiteRelativePath, toSiteRelativePath) {
  const fromDir = path.posix.dirname(fromSiteRelativePath);
  let rel = path.posix.relative(fromDir === '.' ? '' : fromDir, toSiteRelativePath);
  if (!rel.startsWith('.') && !rel.startsWith('/')) {
    rel = `./${rel}`;
  }
  return rel;
}

/**
 * Extracts a canonical URL key without hash so runtime lookup matches consistently.
 */
export function canonicalLookupKey(urlString) {
  try {
    const u = new URL(urlString);
    u.hash = '';
    return u.toString();
  } catch {
    return urlString;
  }
}
