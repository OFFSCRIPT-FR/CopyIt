import fsp from 'node:fs/promises';
import path from 'node:path';
import { routePathToStaticHtmlRel } from '../crawler/routeCrawler.js';
import { rewriteJsAndGltfAssets } from './assetRewriter.js';
import { rewriteAllCssFiles } from './cssRewriter.js';
import { rewriteHtml } from './htmlRewriter.js';
import { writeRuntimeShim } from './runtimeShim.js';

/**
 * Orchestrates post-capture rewriting across the runtime shim, CSS, GLTF/JS, and HTML
 * (supporting both single-page and multi-page route crawls).
 */
export async function rewriteCapturedSite({
  siteDir,
  htmlContent,
  baseUrl,
  pages = null,
  manifest,
  onStatus,
  onLog
}) {
  onStatus?.('rewriting', 'Generating offline runtime interceptor & rewriting asset links...');

  const shimPath = await writeRuntimeShim({
    siteDir,
    originalBaseUrl: baseUrl,
    manifest
  });

  const cssCount = await rewriteAllCssFiles({ siteDir, manifest, onLog });
  const assetCount = await rewriteJsAndGltfAssets({ siteDir, baseUrl, manifest, onLog });

  const pageList = Array.isArray(pages) && pages.length > 0
    ? pages
    : [{ url: baseUrl, routePath: '/', htmlContent }];

  // Build routePath -> static relative path map (e.g. '/pricing' -> 'pricing/index.html')
  const routeStaticMap = new Map();
  pageList.forEach((p, idx) => {
    const staticRel = idx === 0 ? 'index.html' : routePathToStaticHtmlRel(p.routePath);
    p._staticRel = staticRel;
    if (p.routePath) routeStaticMap.set(p.routePath, staticRel);
    if (idx === 0) routeStaticMap.set('/', 'index.html');
  });

  const previewStaticRoot = path.join(path.dirname(siteDir), '.preview-static');

  for (const pageItem of pageList) {
    const relHtml = pageItem._staticRel || 'index.html';
    const depth = relHtml === 'index.html' ? 0 : relHtml.split('/').length - 1;
    const prefix = depth > 0 ? '../'.repeat(depth) : './';
    const pageShimPath = `${prefix}_clone/runtime-interceptor.js`;

    const rewritten = rewriteHtml({
      htmlContent: pageItem.htmlContent,
      baseUrl: pageItem.url || baseUrl,
      manifest,
      shimPath: pageShimPath || shimPath,
      assetPrefix: prefix,
      fromHtmlRel: relHtml,
      routeStaticMap,
      staticPreview: false
    });

    const absOut = path.join(siteDir, relHtml);
    await fsp.mkdir(path.dirname(absOut), { recursive: true });
    await fsp.writeFile(absOut, rewritten, 'utf8');

    // Generate Safe Static / Hybrid Preview HTML from the richest serialized DOM
    // (preserving Declarative Shadow DOM & adoptedStyleSheets with runtime scripts stripped)
    const staticSourceHtml = pageItem.hydratedHtml || pageItem.htmlContent;
    if (staticSourceHtml) {
      const staticPreviewHtml = rewriteHtml({
        htmlContent: staticSourceHtml,
        baseUrl: pageItem.url || baseUrl,
        manifest,
        shimPath: pageShimPath || shimPath,
        assetPrefix: prefix,
        fromHtmlRel: relHtml,
        routeStaticMap,
        staticPreview: true
      });
      const absPreviewOut = path.join(previewStaticRoot, relHtml);
      await fsp.mkdir(path.dirname(absPreviewOut), { recursive: true });
      await fsp.writeFile(absPreviewOut, staticPreviewHtml, 'utf8');
    }
  }

  onLog?.(
    `Rewriting complete: ${cssCount} CSS files, ${assetCount} JS/GLTF files, plus ${pageList.length} HTML page(s).`
  );
}
