import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { stripRuntimeScriptsForStaticPreview } from '../rewriter/htmlRewriter.js';
import { EXT_TO_MIME, getMimeForFile } from '../utils/mimeTypes.js';
import { buildLocalAssetPath, isBlockedTelemetryUrl, normalizeUrl } from '../utils/urlUtils.js';

const DEFAULT_PROXY_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_PROXY_ASSET_BYTES = 50 * 1024 * 1024;

const manifestCache = new Map(); // siteDir -> { mtimeMs, map, byBasename }
const originMapCache = new Map(); // siteDir -> { mtimeMs, data }
const inFlightProxyFetches = new Map(); // key -> Promise<{ buffer, contentType } | null>

function loadManifestLookup(siteDir) {
  const manifestPath = path.join(siteDir, '_clone', 'manifest.json');
  if (!fs.existsSync(manifestPath)) return null;

  try {
    const stat = fs.statSync(manifestPath);
    const cached = manifestCache.get(siteDir);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cached;
    }

    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const byBasename = new Map();
    const basenameCounts = new Map();

    for (const [key, localPath] of Object.entries(raw)) {
      if (typeof localPath !== 'string') continue;
      const base = path.posix.basename(key.split('?')[0]);
      if (!base) continue;
      basenameCounts.set(base, (basenameCounts.get(base) || 0) + 1);
      if (!byBasename.has(base)) byBasename.set(base, localPath);
    }

    // Only allow basename fallback when unique so common names like index.js never collide
    for (const [base, count] of basenameCounts.entries()) {
      if (count > 1) byBasename.delete(base);
    }

    const entry = { mtimeMs: stat.mtimeMs, map: raw, byBasename };
    manifestCache.set(siteDir, entry);
    return entry;
  } catch {
    return null;
  }
}

function loadOriginMetadata(siteDir, job) {
  const originMapPath = path.join(siteDir, '_clone', 'origin-map.json');
  if (fs.existsSync(originMapPath)) {
    try {
      const stat = fs.statSync(originMapPath);
      const cached = originMapCache.get(siteDir);
      if (cached && cached.mtimeMs === stat.mtimeMs) {
        return cached.data;
      }
      const parsed = JSON.parse(fs.readFileSync(originMapPath, 'utf8'));
      originMapCache.set(siteDir, { mtimeMs: stat.mtimeMs, data: parsed });
      return parsed;
    } catch {}
  }

  // Legacy clone fallback: extract ORIGINAL_BASE_URL from runtime-interceptor.js or job.targetUrl
  const shimPath = path.join(siteDir, '_clone', 'runtime-interceptor.js');
  let baseUrl = job?.targetUrl || '';
  if (!baseUrl && fs.existsSync(shimPath)) {
    try {
      const head = fs.readFileSync(shimPath, 'utf8').slice(0, 4096);
      const m = head.match(/var ORIGINAL_BASE_URL\s*=\s*("[^"]+")/);
      if (m) baseUrl = JSON.parse(m[1]);
    } catch {}
  }

  let origin = '';
  const hostProtocols = {};
  if (baseUrl) {
    try {
      const u = new URL(baseUrl);
      origin = u.origin;
      hostProtocols[u.hostname] = u.protocol;
    } catch {}
  }
  return { baseUrl, origin, hostProtocols, localPathToUrl: {} };
}

function resolveFromManifest(siteDir, reqPath) {
  const lookup = loadManifestLookup(siteDir);
  if (!lookup) return null;

  const clean = reqPath.split('?')[0];
  const candidates = [clean, clean.replace(/^\/+/, '')];

  // If browser requested /_assets/<host>/path/file.js, strip /_assets/<host> to check original path
  const assetsMatch = clean.match(/^\/_assets\/[^/]+(\/.*)$/);
  if (assetsMatch) {
    candidates.push(assetsMatch[1], assetsMatch[1].replace(/^\/+/, ''));
  }

  for (const c of candidates) {
    const mapped = lookup.map[c];
    if (mapped) {
      const abs = path.resolve(siteDir, mapped);
      if (abs.startsWith(path.resolve(siteDir)) && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        return abs;
      }
    }
  }

  const base = path.posix.basename(clean);
  if (base && path.posix.extname(base)) {
    const mappedByBase = lookup.byBasename.get(base);
    if (mappedByBase) {
      const abs = path.resolve(siteDir, mappedByBase);
      if (abs.startsWith(path.resolve(siteDir)) && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        return abs;
      }
    }
  }

  return null;
}

function buildUpstreamCandidates({ siteDir, reqPath, queryStr, refererHeader, job }) {
  const meta = loadOriginMetadata(siteDir, job);
  const candidates = [];
  const seen = new Set();

  const pushCandidate = (raw) => {
    const norm = normalizeUrl(raw);
    if (!norm || seen.has(norm) || isBlockedTelemetryUrl(norm)) return;
    seen.add(norm);
    candidates.push(norm);
  };

  // Case 1: /_assets/<host>/path/file.ext
  const assetsMatch = reqPath.match(/^\/_assets\/([^/]+)(\/.*)?$/);
  if (assetsMatch) {
    const host = assetsMatch[1];
    const restPath = assetsMatch[2] || '/';
    const mappedOrigin = meta.hostOrigins?.[host];
    if (mappedOrigin) {
      pushCandidate(`${mappedOrigin}${restPath}${queryStr}`);
    }
    const proto = meta.hostProtocols?.[host] || 'https:';
    pushCandidate(`${proto}//${host}${restPath}${queryStr}`);
    if (proto !== 'https:') pushCandidate(`https://${host}${restPath}${queryStr}`);
  }

  // Case 2: Root-relative missing asset/chunk (e.g. /assets/chunk.js, /_next/static/...)
  if (!reqPath.startsWith('/_assets/') && !reqPath.startsWith('/_clone/') && meta.baseUrl) {
    try {
      pushCandidate(new URL(`${reqPath}${queryStr}`, meta.baseUrl).toString());
    } catch {}
  }

  // Case 3: Referer host fallback if an external CDN script requested a root-relative path
  if (refererHeader) {
    try {
      const refUrl = new URL(refererHeader);
      const refAssetsMatch = decodeURIComponent(refUrl.pathname).match(/\/_assets\/([^/]+)(\/.*)?$/);
      if (refAssetsMatch) {
        const refHost = refAssetsMatch[1];
        const proto = meta.hostProtocols?.[refHost] || 'https:';
        if (!reqPath.startsWith('/_assets/') && !reqPath.startsWith('/_clone/')) {
          pushCandidate(`${proto}//${refHost}${reqPath}${queryStr}`);
        }
      }
    } catch {}
  }

  return { candidates, origin: meta.origin || '' };
}

async function persistProxiedAsset({ siteDir, reqPath, upstreamUrl, buffer, contentType, targetPath }) {
  const rootResolved = path.resolve(siteDir);
  let saveAbs = null;
  let relLocalPath = null;

  if (reqPath.startsWith('/_assets/') && targetPath.startsWith(rootResolved)) {
    saveAbs = targetPath;
    relLocalPath = path.relative(rootResolved, targetPath).split(path.sep).join('/');
  } else {
    relLocalPath = buildLocalAssetPath(upstreamUrl, contentType || '', '', null);
    saveAbs = path.resolve(rootResolved, relLocalPath);
  }

  if (!saveAbs.startsWith(rootResolved)) return null;

  await fsp.mkdir(path.dirname(saveAbs), { recursive: true });
  await fsp.writeFile(saveAbs, buffer);

  // Append newly discovered asset to _clone/manifest.json so subsequent offline loads find it on disk
  const manifestPath = path.join(rootResolved, '_clone', 'manifest.json');
  try {
    let manifestObj = {};
    if (fs.existsSync(manifestPath)) {
      manifestObj = JSON.parse(await fsp.readFile(manifestPath, 'utf8'));
    }
    const cleanReqPath = reqPath.split('?')[0];
    manifestObj[upstreamUrl] = relLocalPath;
    if (cleanReqPath && !cleanReqPath.startsWith('/_assets/') && !cleanReqPath.startsWith('/_clone/')) {
      manifestObj[cleanReqPath] = relLocalPath;
      manifestObj[cleanReqPath.replace(/^\/+/, '')] = relLocalPath;
    }
    await fsp.writeFile(manifestPath, JSON.stringify(manifestObj, null, 2), 'utf8');
    manifestCache.delete(siteDir);
  } catch {
    // Non-fatal manifest update error; file is still cached on disk
  }

  return saveAbs;
}

async function fetchMissingAssetViaProxy({ siteDir, reqPath, queryStr, refererHeader, targetPath, job }) {
  const { candidates, origin } = buildUpstreamCandidates({
    siteDir,
    reqPath,
    queryStr,
    refererHeader,
    job
  });
  if (candidates.length === 0) return null;

  const dedupeKey = `${path.resolve(siteDir)}::${candidates[0]}`;
  if (inFlightProxyFetches.has(dedupeKey)) {
    return inFlightProxyFetches.get(dedupeKey);
  }

  const task = (async () => {
    for (const upstreamUrl of candidates) {
      try {
        const res = await fetch(upstreamUrl, {
          method: 'GET',
          headers: {
            'User-Agent': DEFAULT_PROXY_UA,
            ...(origin ? { Referer: origin } : {})
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(15_000)
        });
        if (!res.ok) continue;

        const contentLength = Number(res.headers.get('content-length') || 0);
        if (contentLength > MAX_PROXY_ASSET_BYTES) continue;

        const arrayBuf = await res.arrayBuffer();
        const buffer = Buffer.from(arrayBuf);
        if (buffer.length === 0 || buffer.length > MAX_PROXY_ASSET_BYTES) continue;

        const upstreamType = (res.headers.get('content-type') || '').trim();
        const savedPath = await persistProxiedAsset({
          siteDir,
          reqPath,
          upstreamUrl,
          buffer,
          contentType: upstreamType,
          targetPath
        });

        const ext = path.posix.extname(reqPath.split('?')[0]).toLowerCase();
        const resolvedMime =
          (upstreamType && !upstreamType.startsWith('application/octet-stream') ? upstreamType : '') ||
          EXT_TO_MIME[ext] ||
          (savedPath ? getMimeForFile(savedPath) : 'application/octet-stream');

        return { buffer, contentType: resolvedMime };
      } catch {
        // Try next candidate
      }
    }
    return null;
  })().finally(() => {
    inFlightProxyFetches.delete(dedupeKey);
  });

  inFlightProxyFetches.set(dedupeKey, task);
  return task;
}

/**
 * Serves captured cloned sites locally at `/preview/:jobId/` with accurate
 * MIME types, Safe Static Preview mode by default (strip runtime framework scripts
 * to prevent offline ErrorBoundaries while keeping Declarative Shadow DOM &
 * adoptedStyleSheets), and on-demand upstream proxy caching for missing chunks/assets.
 */
export function createPreviewRouter(jobQueue) {
  const router = express.Router();

  // Ensure trailing slash on /preview/:jobId so relative ./_assets/ paths resolve cleanly
  router.get('/:jobId', (req, res, next) => {
    const qIdx = req.originalUrl.indexOf('?');
    const basePart = qIdx === -1 ? req.originalUrl : req.originalUrl.slice(0, qIdx);
    const queryPart = qIdx === -1 ? '' : req.originalUrl.slice(qIdx);
    if (!basePart.endsWith('/')) {
      return res.redirect(302, `${basePart}/${queryPart}`);
    }
    return next();
  });

  router.use('/:jobId', async (req, res) => {
    const job = jobQueue.getJob(req.params.jobId);
    if (!job) {
      return res.status(404).send('Preview job not found or expired.');
    }

    let reqPath = '/';
    try {
      reqPath = decodeURIComponent(req.path || '/');
    } catch {
      reqPath = req.path || '/';
    }

    const qIdx = (req.originalUrl || '').indexOf('?');
    const queryStr = qIdx === -1 ? '' : req.originalUrl.slice(qIdx);

    // Anchor /_assets/ or /_clone/ even if client-side pushState or Vite relative URLs nested them
    const assetsIdx = reqPath.lastIndexOf('/_assets/');
    if (assetsIdx !== -1) {
      reqPath = reqPath.slice(assetsIdx);
    } else {
      const cloneIdx = reqPath.lastIndexOf('/_clone/');
      if (cloneIdx !== -1) {
        reqPath = reqPath.slice(cloneIdx);
      }
    }

    const rootResolved = path.resolve(job.siteDir);
    const safeRel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
    let targetPath = path.resolve(job.siteDir, safeRel);

    if (!targetPath.startsWith(rootResolved)) {
      return res.status(403).send('Forbidden');
    }

    const existsAsFile = fs.existsSync(targetPath) && fs.statSync(targetPath).isFile();

    if (!existsAsFile) {
      // Try manifest lookup before proxying or giving up on asset/chunk paths
      const manifestFallback = resolveFromManifest(job.siteDir, reqPath);
      if (manifestFallback) {
        targetPath = manifestFallback;
      } else {
        const isDirectoryWithIndex =
          fs.existsSync(targetPath) &&
          fs.statSync(targetPath).isDirectory() &&
          fs.existsSync(path.join(targetPath, 'index.html'));

        if (isDirectoryWithIndex) {
          targetPath = path.join(targetPath, 'index.html');
        } else {
          const hasExtension = Boolean(path.posix.extname(reqPath));
          const isAssetNamespace = reqPath.startsWith('/_assets/') || reqPath.startsWith('/_clone/');

          if (hasExtension || isAssetNamespace) {
            // On-demand live proxy fallback: fetch missing lazy chunk/asset from original remote origin,
            // cache it under _assets/ on disk, and stream back with exact Content-Type
            const proxied = await fetchMissingAssetViaProxy({
              siteDir: job.siteDir,
              reqPath,
              queryStr,
              refererHeader: req.headers.referer || '',
              targetPath,
              job
            });
            if (proxied) {
              res.setHeader('Content-Type', proxied.contentType);
              res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
              res.setHeader('X-CopyIt-Proxy-Cache', 'fetched');
              return res.send(proxied.buffer);
            }
            return res.status(404).type('text/plain').send(`Not Found: ${reqPath}`);
          }

          // Extensionless SPA route fallback
          targetPath = path.join(rootResolved, 'index.html');
        }
      }
    }

    if (!fs.existsSync(targetPath)) {
      return res.status(404).type('text/plain').send('Cloned index.html not ready yet.');
    }

    const targetExt = path.extname(targetPath).toLowerCase();
    const isHtmlDoc = targetExt === '.html' || targetExt === '.htm';

    if (isHtmlDoc) {
      const explicitStatic = req.query?.staticPreview;
      const liveParam = req.query?.live;
      let useStaticPreview =
        job?.options?.staticPreview !== undefined ? Boolean(job.options.staticPreview) : true;
      if (liveParam === '1' || liveParam === 'true' || explicitStatic === '0' || explicitStatic === 'false') {
        useStaticPreview = false;
      } else if (explicitStatic === '1' || explicitStatic === 'true') {
        useStaticPreview = true;
      }

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

      if (useStaticPreview) {
        const relFromRoot = path.relative(rootResolved, targetPath);
        const staticPreviewPath = path.resolve(path.dirname(rootResolved), '.preview-static', relFromRoot);
        res.setHeader('X-CopyIt-Preview-Mode', 'static');
        if (fs.existsSync(staticPreviewPath) && fs.statSync(staticPreviewPath).isFile()) {
          return res.sendFile(staticPreviewPath);
        }
        try {
          const rawHtml = await fsp.readFile(targetPath, 'utf8');
          const safeHtml = stripRuntimeScriptsForStaticPreview(rawHtml);
          return res.send(safeHtml);
        } catch {
          return res.sendFile(targetPath);
        }
      }

      res.setHeader('X-CopyIt-Preview-Mode', 'live');
    }

    res.setHeader('Content-Type', getMimeForFile(targetPath));
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return res.sendFile(targetPath);
  });

  return router;
}
