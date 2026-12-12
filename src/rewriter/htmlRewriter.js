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

export function applyStaticPreviewStrip($) {
  // Strip modulepreload & script preload links
  $('link[rel~="modulepreload"]').remove();
  $('link[rel~="preload"][as="script"]').remove();
  $('link[rel~="prefetch"][as="script"]').remove();

  // Strip executable framework runtime scripts (<script>, <script type="module">, <script src>)
  // while preserving structured non-executable data scripts (ld+json, json)
  $('script').each((_, el) => {
    const rawType = ($(el).attr('type') || '').trim().toLowerCase();
    const isExecutable =
      !rawType ||
      rawType === 'text/javascript' ||
      rawType === 'application/javascript' ||
      rawType === 'module' ||
      rawType === 'importmap' ||
      rawType === 'speculationrules';
    if (isExecutable) {
      $(el).remove();
    }
  });

  // Unlock loading curtain classes / fullscreen static preloaders that rely on JS to dismiss
  $('html, body').removeClass('is-loading is-landing lenis-stopped');
  $('.app-loader, #__nuxt-loader, .preloader, .page-loader').remove();
}

export function stripRuntimeScriptsForStaticPreview(htmlContent) {
  if (!htmlContent || typeof htmlContent !== 'string') return htmlContent || '';
  const $ = cheerio.load(htmlContent, { decodeEntities: false });
  applyStaticPreviewStrip($);
  return $.html();
}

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
  routeStaticMap = null,
  staticPreview = false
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
    let baseHostname = '';
    try {
      baseHostname = new URL(baseUrl).hostname;
    } catch {}
    const fromDir = path.posix.dirname(fromHtmlRel || 'index.html');

    $('a[href]').each((_, el) => {
      const rawHref = ($(el).attr('href') || '').trim();
      if (!rawHref || rawHref.startsWith('#') || /^(?:javascript|mailto|tel|data|blob):/i.test(rawHref)) return;
      try {
        const parsed = new URL(rawHref, baseUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
        if (baseHostname && parsed.hostname !== baseHostname) return;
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

  // Rewrite inline executable <script> / <script type="module"> asset & dynamic import() paths
  const inlineAssetMap = new Map();
  let parsedBaseOrigin = '';
  try {
    parsedBaseOrigin = new URL(baseUrl).origin;
  } catch {}
  for (const entry of manifest.values()) {
    const localRef = `${assetPrefix}${entry.localPath}`;
    if (entry.url) inlineAssetMap.set(entry.url, localRef);
    try {
      const u = new URL(entry.url);
      if (u.origin === parsedBaseOrigin && u.pathname && u.pathname !== '/') {
        const hasExt = /\.[a-zA-Z0-9]{1,8}$/.test(u.pathname);
        if (hasExt) {
          const withQuery = u.pathname + u.search;
          if (!inlineAssetMap.has(withQuery)) inlineAssetMap.set(withQuery, localRef);
          if (!inlineAssetMap.has(u.pathname)) inlineAssetMap.set(u.pathname, localRef);
        }
      }
    } catch {}
  }

  const hasIntroLoaderInDom =
    $('.app-loader, #__nuxt-loader, .preloader, .page-loader').length > 0;
  if (!hasIntroLoaderInDom) {
    $('html, body').removeClass('is-loading is-landing lenis-stopped');
  }

  const INLINE_QUOTED_ASSET_RE =
    /(['"`])((?:https?:\/\/|\/\/|\/)[^'"`\n\r\\]{2,240}\.[a-zA-Z0-9]{1,8}(?:\?[^'"`\n\r\\]*)?)\1/g;

  $('script:not([src])').each((_, el) => {
    const rawType = ($(el).attr('type') || '').trim().toLowerCase();
    if (
      rawType &&
      rawType !== 'text/javascript' &&
      rawType !== 'application/javascript' &&
      rawType !== 'module'
    ) {
      return;
    }
    let code = $(el).html();
    if (!code || !code.trim()) return;

    let changed = false;
    if (!hasIntroLoaderInDom && /classList\.add\(\s*['"]is-loading['"]\s*\)/.test(code)) {
      code = code.replace(/classList\.add\(\s*(['"])is-loading\1\s*\)/g, "classList.remove($1is-loading$1)");
      changed = true;
    }

    const nextCode = code
      .replace(INLINE_QUOTED_ASSET_RE, (full, quote, candidate) => {
        const hit = inlineAssetMap.get(candidate) || mapUrl(candidate);
        if (!hit) return full;
        changed = true;
        return `${quote}${hit}${quote}`;
      })
      .replace(/url\((['"]?)([^'")]+)\1\)/gi, (full, q, rawU) => {
        const hit = inlineAssetMap.get(rawU) || mapUrl(rawU);
        if (!hit) return full;
        changed = true;
        return `url(${q}${hit}${q})`;
      });

    if (changed) {
      $(el).html(nextCode);
    }
  });

  if (staticPreview) {
    applyStaticPreviewStrip($);
    return $.html();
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
