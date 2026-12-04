import fsp from 'node:fs/promises';
import path from 'node:path';
import { computeRelativePath, normalizeUrl } from '../utils/urlUtils.js';

// Matches quoted URL/path string literals with a slash and file extension,
// deliberately excluding "./" and "../" so native relative ES imports stay intact.
const QUOTED_ASSET_REGEX = /(['"`])((?:https?:\/\/|\/\/|\/|[a-zA-Z0-9_-]+\/)[^'"`\n\r\\]{3,240}\.[a-zA-Z0-9]{1,8}(?:\?[^'"`\n\r\\]*)?)\1/g;

/**
 * Safely rewrites explicit CDN URLs and captured Vite/Next relative asset paths
 * (e.g., "assets/chunk-xxx.js", "/assets/index-xxx.js") inside JS/JSON/GLTF files
 * in a single pass without breaking "./sibling.js" ES imports or minified syntax.
 */
export async function rewriteJsAndGltfAssets({ siteDir, baseUrl, manifest, onLog }) {
  let originalOrigin = '';
  try {
    originalOrigin = new URL(baseUrl).origin;
  } catch {}

  const stringReplacementMap = new Map();

  for (const entry of manifest.values()) {
    const localRef = `./${entry.localPath}`;
    stringReplacementMap.set(entry.url, localRef);

    const protocolRelative = entry.url.replace(/^https?:/, '');
    if (protocolRelative.startsWith('//')) {
      stringReplacementMap.set(protocolRelative, localRef);
    }

    try {
      const u = new URL(entry.url);
      if (u.origin === originalOrigin) {
        const pathWithQuery = u.pathname + u.search;
        const relNoSlash = pathWithQuery.replace(/^\/+/, '');
        if (!stringReplacementMap.has(pathWithQuery)) {
          stringReplacementMap.set(pathWithQuery, localRef);
        }
        if (relNoSlash && relNoSlash.includes('/') && !stringReplacementMap.has(relNoSlash)) {
          stringReplacementMap.set(relNoSlash, localRef);
        }
      }
    } catch {}
  }

  let rewrittenCount = 0;

  for (const entry of manifest.values()) {
    const ext = path.extname(entry.localPath).toLowerCase();
    const absPath = path.join(siteDir, entry.localPath);

    if (ext === '.gltf') {
      try {
        const raw = await fsp.readFile(absPath, 'utf8');
        const gltf = JSON.parse(raw);
        let modified = false;

        const rewriteUriField = (obj) => {
          if (!obj || typeof obj.uri !== 'string' || obj.uri.startsWith('data:')) return;
          const resolved = normalizeUrl(obj.uri, entry.url);
          if (!resolved) return;
          const hit = manifest.get(resolved);
          if (hit) {
            obj.uri = computeRelativePath(entry.localPath, hit.localPath);
            modified = true;
          }
        };

        if (Array.isArray(gltf.buffers)) gltf.buffers.forEach(rewriteUriField);
        if (Array.isArray(gltf.images)) gltf.images.forEach(rewriteUriField);

        if (modified) {
          await fsp.writeFile(absPath, JSON.stringify(gltf), 'utf8');
          rewrittenCount++;
        }
      } catch (err) {
        onLog?.(`GLTF rewrite skipped for ${entry.localPath}: ${err.message}`);
      }
      continue;
    }

    if (ext === '.js' || ext === '.mjs' || ext === '.json') {
      try {
        if (entry.bytes > 10 * 1024 * 1024) continue;

        const content = await fsp.readFile(absPath, 'utf8');
        let changed = false;

        const next = content.replace(QUOTED_ASSET_REGEX, (full, quote, candidate) => {
          const mapped = stringReplacementMap.get(candidate);
          if (!mapped) return full;
          changed = true;
          return `${quote}${mapped}${quote}`;
        });

        if (changed && next !== content) {
          await fsp.writeFile(absPath, next, 'utf8');
          rewrittenCount++;
        }
      } catch (err) {
        onLog?.(`JS/JSON rewrite skipped for ${entry.localPath}: ${err.message}`);
      }
    }
  }

  return rewrittenCount;
}
