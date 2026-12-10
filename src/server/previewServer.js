import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { getMimeForFile } from '../utils/mimeTypes.js';

const manifestCache = new Map(); // siteDir -> { mtimeMs, map, byBasename }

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

/**
 * Serves captured cloned sites locally at `/preview/:jobId/` with accurate
 * MIME types for WebGL (.glb, .gltf, .wasm, .ktx2), fonts, and strict 404s
 * for missing asset/module requests (never falling back to index.html).
 */
export function createPreviewRouter(jobQueue) {
  const router = express.Router();

  // Ensure trailing slash on /preview/:jobId so relative ./_assets/ paths resolve cleanly
  router.get('/:jobId', (req, res, next) => {
    if (!req.originalUrl.endsWith('/')) {
      return res.redirect(302, `${req.originalUrl}/`);
    }
    return next();
  });

  router.use('/:jobId', (req, res) => {
    const job = jobQueue.getJob(req.params.jobId);
    if (!job) {
      return res.status(404).send('Preview job not found or expired.');
    }

    let reqPath = decodeURIComponent(req.path || '/');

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
      // Try manifest lookup before giving up on asset/chunk paths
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

          // Never return index.html (text/html) for missing .js/.mjs/.wasm/asset paths
          if (hasExtension || isAssetNamespace) {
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

    res.setHeader('Content-Type', getMimeForFile(targetPath));
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return res.sendFile(targetPath);
  });

  return router;
}
