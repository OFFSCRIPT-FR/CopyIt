import fsp from 'node:fs/promises';
import path from 'node:path';
import { rewriteJsAndGltfAssets } from './assetRewriter.js';
import { rewriteAllCssFiles } from './cssRewriter.js';
import { rewriteHtml } from './htmlRewriter.js';
import { writeRuntimeShim } from './runtimeShim.js';

/**
 * Orchestrates post-capture rewriting across the runtime shim, CSS, GLTF/JS, and HTML.
 */
export async function rewriteCapturedSite({ siteDir, htmlContent, baseUrl, manifest, onStatus, onLog }) {
  onStatus?.('rewriting', 'Generating offline runtime interceptor & rewriting asset links...');

  const shimPath = await writeRuntimeShim({
    siteDir,
    originalBaseUrl: baseUrl,
    manifest
  });

  const cssCount = await rewriteAllCssFiles({ siteDir, manifest, onLog });
  const assetCount = await rewriteJsAndGltfAssets({ siteDir, baseUrl, manifest, onLog });

  const finalHtml = rewriteHtml({
    htmlContent,
    baseUrl,
    manifest,
    shimPath
  });

  await fsp.writeFile(path.join(siteDir, 'index.html'), finalHtml, 'utf8');
  onLog?.(`Rewriting complete: ${cssCount} CSS files, ${assetCount} JS/GLTF files, plus index.html.`);
}
