import path from 'node:path';
import * as cheerio from 'cheerio';
import { isBlockedTelemetryUrl, normalizeUrl } from '../utils/urlUtils.js';
import { rewriteCssString } from './cssRewriter.js';

const URL_ATTRIBUTES = [
  'src',
  'poster',
  'data-src',
  'data-lazy',
  'data-poster',
  'data-bg',
  'data-background',
  'data-original'
];

/**
 * Rewrites HTML links, media, stylesheets, scripts, importmaps, and inline CSS
 * to relative local paths, removes CSP/SRI blockers, and injects the offline shim.
 */
export function rewriteHtml({
  htmlContent,
  baseUrl,
  manifest,
  shimPath,
  assetPrefix = './',
  fromHtmlRel = 'index.html',
  routeStaticMap = null
}) {
  const $ = cheerio.load(htmlContent, { decodeEntities: false });

  function mapUrl(rawUrl) {
    const resolved = normalizeUrl(rawUrl, baseUrl);
    if (!resolved) return null;
    const hit = manifest.get(resolved);
    if (hit) return `${assetPrefix}${hit.localPath}`;

    // Query-stripped fallback if HTML tag query differs slightly
    try {
      const u = new URL(resolved);
      if (u.search) {
        const noQueryHit = manifest.get(u.origin + u.pathname);
        if (noQueryHit) return `${assetPrefix}${noQueryHit.localPath}`;
      }
    } catch {}
    return null;
  }

  function rewriteSrcsetValue(srcsetValue) {
    return srcsetValue
      .split(',')
      .map((item) => {
        const trimmed = item.trim();
        if (!trimmed) return item;
        const parts = trimmed.split(/\s+/);
        const mapped = mapUrl(parts[0]);
        if (mapped) {
          parts[0] = mapped;
        }
        return parts.join(' ');
      })
      .join(', ');
  }

  // Strip strict security headers/attributes and external telemetry/preconnect tags
  $('meta[http-equiv="Content-Security-Policy"]').remove();
  $('meta[http-equiv="content-security-policy"]').remove();
  $('base').remove();
  $('link[rel="preconnect"], link[rel="dns-prefetch"]').remove();
  $('script[src]').each((_, el) => {
    const rawSrc = $(el).attr('src');
    const resolved = normalizeUrl(rawSrc, baseUrl);
    if (resolved && isBlockedTelemetryUrl(resolved)) {
      $(el).remove();
    }
  });
  $('[integrity]').removeAttr('integrity');
  $('[crossorigin]').removeAttr('crossorigin');
  $('[nonce]').removeAttr('nonce');

  // Rewrite standard URL attributes
  for (const attr of URL_ATTRIBUTES) {
    $(`[${attr}]`).each((_, el) => {
      const val = $(el).attr(attr);
      const mapped = mapUrl(val);
      if (mapped) {
        $(el).attr(attr, mapped);
      }
    });
  }

  // Rewrite <link href> and <use href> / <image href> (skip canonical/alternate metadata links)
  const skipLinkRels = new Set(['canonical', 'alternate', 'author', 'license', 'help']);
  $('link[href], image[href], use[href]').each((_, el) => {
    if (el.tagName?.toLowerCase() === 'link') {
      const rel = ($(el).attr('rel') || '').toLowerCase();
      if (rel.split(/\s+/).some((r) => skipLinkRels.has(r))) return;
    }
    const val = $(el).attr('href');
    const mapped = mapUrl(val);
    if (mapped) {
      $(el).attr('href', mapped);
    }
  });

  // Rewrite srcset / data-srcset / imagesrcset
  $('[srcset]').each((_, el) => {
    const val = $(el).attr('srcset');
    if (val) $(el).attr('srcset', rewriteSrcsetValue(val));
  });
  $('[data-srcset]').each((_, el) => {
    const val = $(el).attr('data-srcset');
    if (val) $(el).attr('data-srcset', rewriteSrcsetValue(val));
  });
  $('[imagesrcset]').each((_, el) => {
    const val = $(el).attr('imagesrcset');
    if (val) $(el).attr('imagesrcset', rewriteSrcsetValue(val));
  });

  // Rewrite <script type="importmap">
  $('script[type="importmap"]').each((_, el) => {
    try {
      const json = JSON.parse($(el).text() || '{}');
      if (json.imports && typeof json.imports === 'object') {
        for (const [pkg, target] of Object.entries(json.imports)) {
          const mapped = mapUrl(target);
          if (mapped) json.imports[pkg] = mapped;
        }
      }
      $(el).text(JSON.stringify(json, null, 2));
    } catch {
      // Leave malformed importmap untouched
    }
  });

  // Rewrite inline <style> blocks
  const styleFromLocalPath = fromHtmlRel && fromHtmlRel !== 'index.html' ? fromHtmlRel : null;
  $('style').each((_, el) => {
    const css = $(el).html();
    if (css && css.includes('url(')) {
      $(el).html(
        rewriteCssString(css, {
          originalUrl: baseUrl,
          fromLocalPath: styleFromLocalPath,
          manifest
        })
      );
    }
  });

  // Rewrite inline style="..." attributes
  $('[style]').each((_, el) => {
    const styleAttr = $(el).attr('style');
    if (styleAttr && styleAttr.includes('url(')) {
      $(el).attr(
        'style',
        rewriteCssString(styleAttr, {
          originalUrl: baseUrl,
          fromLocalPath: styleFromLocalPath,
          manifest
        })
      );
    }
  });

  // Rewrite internal <a href="..."> pointing to captured static sub-routes for offline navigation
  if (routeStaticMap && routeStaticMap.size > 0) {
    let baseOrigin = '';
    try {
      baseOrigin = new URL(baseUrl).origin;
    } catch {}
    const fromDir = path.posix.dirname(fromHtmlRel || 'index.html');

    $('a[href]').each((_, el) => {
      const rawHref = ($(el).attr('href') || '').trim();
      if (!rawHref || rawHref.startsWith('#') || /^(?:javascript|mailto|tel):/i.test(rawHref)) return;
      try {
        const parsed = new URL(rawHref, baseUrl);
        if (baseOrigin && parsed.origin !== baseOrigin) return;
        const cleanPath = (parsed.pathname || '/').replace(/\/+$/, '') || '/';
        const targetStaticRel = routeStaticMap.get(cleanPath);
        if (!targetStaticRel) return;
        let relHref = path.posix.relative(fromDir, targetStaticRel);
        if (!relHref) relHref = path.posix.basename(targetStaticRel);
        if (!relHref.startsWith('.')) relHref = `./${relHref}`;
        if (parsed.hash) relHref += parsed.hash;
        $(el).attr('href', relHref);
      } catch {}
    });
  }

  // Inject runtime interceptor shim as the VERY FIRST element inside <head>
  const shimTag = `<script src="${shimPath}"></script>`;
  if ($('head').length > 0) {
    $('head').prepend(shimTag);
  } else {
    $.root().prepend(`<head>${shimTag}</head>`);
  }

  return $.html();
}
