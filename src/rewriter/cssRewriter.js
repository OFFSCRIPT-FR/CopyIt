import fsp from 'node:fs/promises';
import path from 'node:path';
import postcss from 'postcss';
import { computeRelativePath, normalizeUrl } from '../utils/urlUtils.js';

const CSS_URL_REGEX = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
const CSS_IMPORT_STRING_REGEX = /@import\s+(['"])([^'"]+)\1/gi;

/**
 * Rewrites url(...) and @import references inside a CSS string.
 */
export function rewriteCssString(cssText, { originalUrl, fromLocalPath, manifest }) {
  function mapCssReference(rawRef) {
    const trimmed = String(rawRef || '').trim();
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:') || trimmed.startsWith('#')) {
      return rawRef;
    }

    const resolved = normalizeUrl(trimmed, originalUrl);
    if (!resolved) return rawRef;

    const hit = manifest.get(resolved);
    if (!hit) return rawRef;

    return fromLocalPath
      ? computeRelativePath(fromLocalPath, hit.localPath)
      : `./${hit.localPath}`;
  }

  function replaceUrlsInValue(val) {
    return val.replace(CSS_URL_REGEX, (_, quote, innerUrl) => {
      const mapped = mapCssReference(innerUrl);
      const q = quote || '"';
      return `url(${q}${mapped}${q})`;
    });
  }

  try {
    const root = postcss.parse(cssText);

    root.walkDecls((decl) => {
      if (decl.value && decl.value.toLowerCase().includes('url(')) {
        decl.value = replaceUrlsInValue(decl.value);
      }
    });

    root.walkAtRules('import', (rule) => {
      if (!rule.params) return;
      if (rule.params.toLowerCase().includes('url(')) {
        rule.params = replaceUrlsInValue(rule.params);
      } else {
        rule.params = rule.params.replace(/^(['"])([^'"]+)\1/, (_, q, inner) => {
          return `${q}${mapCssReference(inner)}${q}`;
        });
      }
    });

    return root.toString();
  } catch {
    // Regex fallback if vendor CSS contains non-standard syntax that breaks PostCSS
    let output = replaceUrlsInValue(cssText);
    output = output.replace(CSS_IMPORT_STRING_REGEX, (_, q, inner) => `@import ${q}${mapCssReference(inner)}${q}`);
    return output;
  }
}

/**
 * Rewrites all captured CSS files on disk.
 */
export async function rewriteAllCssFiles({ siteDir, manifest, onLog }) {
  let rewrittenCount = 0;

  for (const entry of manifest.values()) {
    const ext = path.extname(entry.localPath).toLowerCase();
    const isCss = ext === '.css' || String(entry.contentType).toLowerCase().includes('text/css');
    if (!isCss) continue;

    const absPath = path.join(siteDir, entry.localPath);
    try {
      const rawCss = await fsp.readFile(absPath, 'utf8');
      const rewritten = rewriteCssString(rawCss, {
        originalUrl: entry.url,
        fromLocalPath: entry.localPath,
        manifest
      });
      await fsp.writeFile(absPath, rewritten, 'utf8');
      rewrittenCount++;
    } catch (err) {
      onLog?.(`CSS rewrite skipped for ${entry.localPath}: ${err.message}`);
    }
  }

  return rewrittenCount;
}
