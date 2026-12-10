import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import * as cheerio from 'cheerio';
import postcss from 'postcss';
import { routePathToAppSegments, routePathToStaticHtmlRel } from '../crawler/routeCrawler.js';
import { rewriteHtml } from '../rewriter/htmlRewriter.js';

const VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr'
]);

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg', '.avif', '.gif', '.ico']);
const FONT_EXTS = new Set(['.woff2', '.woff', '.ttf', '.otf', '.eot']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.ogv', '.mov']);
const THREE_D_WASM_EXTS = new Set(['.glb', '.gltf', '.bin', '.ktx2', '.wasm', '.glsl', '.vert', '.frag', '.splinecode', '.lottie']);
const SCRIPT_EXTS = new Set(['.js', '.mjs', '.cjs']);
const CSS_EXTS = new Set(['.css']);

const HTML_TO_JSX_ATTRS = {
  class: 'className',
  for: 'htmlFor',
  tabindex: 'tabIndex',
  readonly: 'readOnly',
  maxlength: 'maxLength',
  minlength: 'minLength',
  colspan: 'colSpan',
  rowspan: 'rowSpan',
  crossorigin: 'crossOrigin',
  autocomplete: 'autoComplete',
  autofocus: 'autoFocus',
  autoplay: 'autoPlay',
  playsinline: 'playsInline',
  srcset: 'srcSet',
  frameborder: 'frameBorder',
  allowfullscreen: 'allowFullScreen',
  contenteditable: 'contentEditable',
  spellcheck: 'spellCheck',
  enctype: 'encType',
  novalidate: 'noValidate',
  datetime: 'dateTime',
  usemap: 'useMap',
  charset: 'charSet',
  accesskey: 'accessKey',
  enterkeyhint: 'enterKeyHint',
  inputmode: 'inputMode',
  fetchpriority: 'fetchPriority',
  imagesrcset: 'imageSrcSet',
  imagesizes: 'imageSizes',
  ismap: 'isMap',
  srcdoc: 'srcDoc',
  referrerpolicy: 'referrerPolicy',
  inputmode: 'inputMode',
  autocapitalize: 'autoCapitalize',
  disablepictureinpicture: 'disablePictureInPicture',
  disableremoteplayback: 'disableRemotePlayback',
  popovertarget: 'popoverTarget',
  popovertargetaction: 'popoverTargetAction',
  // SVG attributes
  viewbox: 'viewBox',
  preserveaspectratio: 'preserveAspectRatio',
  'dominant-baseline': 'dominantBaseline',
  'text-anchor': 'textAnchor',
  'font-size': 'fontSize',
  'font-family': 'fontFamily',
  'font-weight': 'fontWeight',
  'font-style': 'fontStyle',
  'letter-spacing': 'letterSpacing',
  'word-spacing': 'wordSpacing',
  'alignment-baseline': 'alignmentBaseline',
  'baseline-shift': 'baselineShift',
  'marker-start': 'markerStart',
  'marker-mid': 'markerMid',
  'marker-end': 'markerEnd',
  'shape-rendering': 'shapeRendering',
  'text-rendering': 'textRendering',
  'image-rendering': 'imageRendering',
  'pointer-events': 'pointerEvents',
  'paint-order': 'paintOrder',
  'vector-effect': 'vectorEffect',
  'stroke-width': 'strokeWidth',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
  'stroke-dasharray': 'strokeDasharray',
  'stroke-dashoffset': 'strokeDashoffset',
  'stroke-miterlimit': 'strokeMiterlimit',
  'stroke-opacity': 'strokeOpacity',
  'fill-rule': 'fillRule',
  'fill-opacity': 'fillOpacity',
  'clip-rule': 'clipRule',
  'clip-path': 'clipPath',
  'stop-color': 'stopColor',
  'stop-opacity': 'stopOpacity',
  gradientunits: 'gradientUnits',
  gradienttransform: 'gradientTransform',
  patternunits: 'patternUnits',
  patterntransform: 'patternTransform',
  patterncontentunits: 'patternContentUnits',
  maskunits: 'maskUnits',
  maskcontentunits: 'maskContentUnits',
  'mask-type': 'maskType',
  filterunits: 'filterUnits',
  filterres: 'filterRes',
  primitiveunits: 'primitiveUnits',
  clippathunits: 'clipPathUnits',
  edgemode: 'edgeMode',
  kernelmatrix: 'kernelMatrix',
  kernelunitlength: 'kernelUnitLength',
  basefrequency: 'baseFrequency',
  numoctaves: 'numOctaves',
  surfacescale: 'surfaceScale',
  specularconstant: 'specularConstant',
  specularexponent: 'specularExponent',
  diffuseconstant: 'diffuseConstant',
  pointsatx: 'pointsAtX',
  pointsaty: 'pointsAtY',
  pointsatz: 'pointsAtZ',
  limitingconeangle: 'limitingConeAngle',
  targetx: 'targetX',
  targety: 'targetY',
  markerunits: 'markerUnits',
  markerwidth: 'markerWidth',
  markerheight: 'markerHeight',
  refx: 'refX',
  refy: 'refY',
  spreadmethod: 'spreadMethod',
  textlength: 'textLength',
  lengthadjust: 'lengthAdjust',
  startoffset: 'startOffset',
  repeatcount: 'repeatCount',
  repeatdur: 'repeatDur',
  attributename: 'attributeName',
  attributetype: 'attributeType',
  calcmode: 'calcMode',
  keytimes: 'keyTimes',
  keysplines: 'keySplines',
  tablevalues: 'tableValues',
  stitchtiles: 'stitchTiles',
  preservealpha: 'preserveAlpha',
  xchannelselector: 'xChannelSelector',
  ychannelselector: 'yChannelSelector',
  'xmlns:xlink': 'xmlnsXlink',
  'xlink:href': 'xlinkHref',
  'xml:space': 'xmlSpace',
  'color-interpolation-filters': 'colorInterpolationFilters',
  'flood-opacity': 'floodOpacity',
  'flood-color': 'floodColor',
  stddeviation: 'stdDeviation',
  pathlength: 'pathLength'
};

const SVG_TAG_CASE_MAP = {
  clippath: 'clipPath',
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
  textpath: 'textPath',
  foreignobject: 'foreignObject',
  feblend: 'feBlend',
  fecolormatrix: 'feColorMatrix',
  fecomponenttransfer: 'feComponentTransfer',
  fecomposite: 'feComposite',
  feconvolvematrix: 'feConvolveMatrix',
  fediffuselighting: 'feDiffuseLighting',
  fedisplacementmap: 'feDisplacementMap',
  fedistantlight: 'feDistantLight',
  fedropshadow: 'feDropShadow',
  feflood: 'feFlood',
  fefunca: 'feFuncA',
  fefuncb: 'feFuncB',
  fefuncg: 'feFuncG',
  fefuncr: 'feFuncR',
  fegaussianblur: 'feGaussianBlur',
  feimage: 'feImage',
  femerge: 'feMerge',
  femergenode: 'feMergeNode',
  femorphology: 'feMorphology',
  feoffset: 'feOffset',
  fepointlight: 'fePointLight',
  fespecularlighting: 'feSpecularLighting',
  fespotlight: 'feSpotLight',
  fetile: 'feTile',
  feturbulence: 'feTurbulence',
  animatemotion: 'animateMotion',
  animatetransform: 'animateTransform'
};

const SKIPPED_BODY_TAGS = new Set([
  'script',
  'noscript',
  'link',
  'meta',
  'next-route-announcer',
  'nextjs-portal'
]);

const CUSTOM_ATTR_ALLOWLIST = new Set([
  'transition',
  'command',
  'commandfor',
  'closedby'
]);

const SKIPPED_SCRIPT_PATTERNS = [
  'googletagmanager.com',
  'google-analytics.com',
  'gtag(',
  'datalayer',
  'fbq(',
  'hotjar',
  'clarity.ms',
  'sentry',
  'plausible',
  'cast_sender',
  '/_next/static/',
  '/_app/immutable/',
  '__sveltekit_',
  '/_nuxt/',
  'window.__nuxt',
  'transcend-cdn.com',
  'airgap.js',
  'window.airgap',
  '__tcfapi',
  '/_vercel/speed-insights',
  '/_vercel/insights',
  '/cdn-cgi/',
  'challenge-platform',
  'turbopack'
];

const EXECUTABLE_SCRIPT_TYPES = new Set([
  '',
  'text/javascript',
  'application/javascript',
  'application/ecmascript',
  'text/ecmascript',
  'module'
]);

function isShaderScriptNode(node) {
  const tag = (node?.name || '').toLowerCase();
  if (tag !== 'script' && node?.type !== 'script') return false;
  const type = String(node?.attribs?.type || '').trim().toLowerCase();
  return type.startsWith('x-shader/') || type === 'text/glsl' || type === 'application/x-glsl';
}

function isSkippedScriptForNextApp(src, type, inlineCode) {
  const t = (type || '').trim().toLowerCase();
  if (!EXECUTABLE_SCRIPT_TYPES.has(t)) return true;
  const combined = `${src || ''}\n${inlineCode || ''}`.toLowerCase();
  return SKIPPED_SCRIPT_PATTERNS.some((p) => combined.includes(p));
}

function cleanAssetFileName(localPath, usedNames) {
  const ext = path.posix.extname(localPath).toLowerCase();
  const rawBase = path.posix.basename(localPath, ext);
  // Strip optional -<10hex> deduplication hash when clean name is free
  const stripped = rawBase.replace(/-[0-9a-f]{10}$/i, '').replace(/[^a-zA-Z0-9._-]/g, '_') || 'asset';
  let candidate = `${stripped}${ext}`;
  let idx = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${stripped}-${idx++}${ext}`;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Copies captured images -> `public/images/` and fonts -> `public/fonts/`
 * and returns a lookup map from `_assets/...` to `/images/...`, `/fonts/...`, or `/_assets/...`.
 */
async function walkFilesRecursive(dir, baseDir = dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  const results = [];
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await walkFilesRecursive(abs, baseDir)));
    } else if (entry.isFile()) {
      results.push({
        absPath: abs,
        relPath: path.relative(baseDir, abs).split(path.sep).join('/')
      });
    }
  }
  return results;
}

function normalizeManifestEntries(manifest, siteDir) {
  const entries = [];
  const seenKey = new Set();

  const pushEntry = (url, localPath) => {
    const localRel = String(localPath || '').replace(/^\.\//, '').replace(/^\/+/, '').replace(/\\/g, '/');
    if (!localRel) return;
    const key = `${localRel}::${url || ''}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);
    entries.push({ url: url || '', localRel });
  };

  if (manifest instanceof Map) {
    for (const [k, v] of manifest.entries()) {
      if (typeof v === 'string') {
        pushEntry(k, v);
      } else if (v && typeof v === 'object') {
        pushEntry(v.url || k, v.localPath);
      }
    }
  } else if (manifest && typeof manifest === 'object') {
    for (const [k, v] of Object.entries(manifest)) {
      if (typeof v === 'string') {
        pushEntry(k, v);
      } else if (v && typeof v === 'object') {
        pushEntry(v.url || k, v.localPath);
      }
    }
  }

  // Fallback / merge from finalized _clone/manifest.json on disk
  const manifestJsonPath = path.join(siteDir, '_clone', 'manifest.json');
  if (fs.existsSync(manifestJsonPath)) {
    try {
      const diskManifest = JSON.parse(fs.readFileSync(manifestJsonPath, 'utf8'));
      if (diskManifest && typeof diskManifest === 'object') {
        for (const [k, v] of Object.entries(diskManifest)) {
          if (typeof v === 'string') {
            pushEntry(k, v);
          } else if (v && typeof v === 'object') {
            pushEntry(v.url || k, v.localPath);
          }
        }
      }
    } catch {}
  }

  return entries;
}

async function organizeNextPublicAssets({ siteDir, nextDir, manifest }) {
  const imagesDir = path.join(nextDir, 'public', 'images');
  const fontsDir = path.join(nextDir, 'public', 'fonts');
  const videosDir = path.join(nextDir, 'public', 'videos');
  await fsp.mkdir(imagesDir, { recursive: true });
  await fsp.mkdir(fontsDir, { recursive: true });
  await fsp.mkdir(videosDir, { recursive: true });

  const localPathToPublic = new Map();
  const urlToPublic = new Map();
  const usedImageNames = new Set();
  const usedFontNames = new Set();
  const usedVideoNames = new Set();

  const inventory = {
    images: [],
    fonts: [],
    videos: [],
    threeDAndWasm: [],
    scripts: [],
    stylesheets: []
  };

  const processedLocalRels = new Set();
  const normalizedEntries = normalizeManifestEntries(manifest, siteDir);

  // Also discover any files inside siteDir/_assets that might not be in manifest
  const diskAssetFiles = await walkFilesRecursive(path.join(siteDir, '_assets'), siteDir);
  for (const f of diskAssetFiles) {
    normalizedEntries.push({ url: '', localRel: f.relPath });
  }

  for (const entry of normalizedEntries) {
    const localRel = entry.localRel;
    if (!localRel) continue;

    const absSource = path.join(siteDir, localRel);
    if (!fs.existsSync(absSource)) continue;

    if (processedLocalRels.has(localRel)) {
      if (entry.url && localPathToPublic.has(localRel)) {
        urlToPublic.set(entry.url, localPathToPublic.get(localRel));
      }
      continue;
    }
    processedLocalRels.add(localRel);

    const st = await fsp.stat(absSource).catch(() => null);
    const bytes = st?.size || 0;
    let publicRef = `/${localRel}`;
    const ext = path.posix.extname(localRel).toLowerCase();

    if (IMAGE_EXTS.has(ext)) {
      const cleanName = cleanAssetFileName(localRel, usedImageNames);
      await fsp.copyFile(absSource, path.join(imagesDir, cleanName));
      publicRef = `/images/${cleanName}`;
      localPathToPublic.set(localRel, publicRef);
      inventory.images.push({ publicPath: publicRef, staticPath: localRel, bytes });
    } else if (FONT_EXTS.has(ext)) {
      const cleanName = cleanAssetFileName(localRel, usedFontNames);
      await fsp.copyFile(absSource, path.join(fontsDir, cleanName));
      publicRef = `/fonts/${cleanName}`;
      localPathToPublic.set(localRel, publicRef);
      inventory.fonts.push({ publicPath: publicRef, staticPath: localRel, bytes });
    } else if (VIDEO_EXTS.has(ext)) {
      const cleanName = cleanAssetFileName(localRel, usedVideoNames);
      await fsp.copyFile(absSource, path.join(videosDir, cleanName));
      publicRef = `/videos/${cleanName}`;
      localPathToPublic.set(localRel, publicRef);
      inventory.videos.push({ publicPath: publicRef, staticPath: localRel, bytes });
    } else {
      localPathToPublic.set(localRel, publicRef);
      if (THREE_D_WASM_EXTS.has(ext)) {
        inventory.threeDAndWasm.push({ publicPath: publicRef, staticPath: localRel, ext, bytes });
      } else if (SCRIPT_EXTS.has(ext)) {
        inventory.scripts.push({ publicPath: publicRef, staticPath: localRel, bytes });
      } else if (CSS_EXTS.has(ext)) {
        inventory.stylesheets.push({ publicPath: publicRef, staticPath: localRel, bytes });
      }
    }

    if (entry.url) {
      urlToPublic.set(entry.url, publicRef);
    }
  }

  return {
    localPathToPublic,
    urlToPublic,
    imageCount: inventory.images.length,
    fontCount: inventory.fonts.length,
    videoCount: inventory.videos.length,
    threeDCount: inventory.threeDAndWasm.length,
    scriptCount: inventory.scripts.length,
    stylesheetCount: inventory.stylesheets.length,
    assetInventory: inventory
  };
}

function resolvePublicAssetRef(rawVal, localPathToPublic, fromCssLocalPath = null, inCss = false, urlToPublic = null) {
  if (!rawVal || typeof rawVal !== 'string') return rawVal;
  const trimmed = rawVal.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:') || trimmed.startsWith('#')) {
    return rawVal;
  }

  if (urlToPublic && urlToPublic.has(trimmed)) {
    return urlToPublic.get(trimmed);
  }

  // Resolve relative CSS paths (e.g., ../fonts/font.woff2 inside _assets/host/css/app.css)
  if (fromCssLocalPath && !trimmed.startsWith('./_assets/') && !trimmed.startsWith('/_assets/') && !/^https?:\/\//i.test(trimmed)) {
    const cssDir = path.posix.dirname(fromCssLocalPath);
    const normalized = path.posix.normalize(path.posix.join(cssDir, trimmed.split('?')[0].split('#')[0]));
    if (localPathToPublic.has(normalized)) {
      return localPathToPublic.get(normalized);
    }
    // Never return relative ./ or ../ to app/globals.css — Webpack treats relative URLs as module imports
    const rootClean = normalized.replace(/^(\.\.\/|\.\/)+/, '').replace(/^\/+/, '');
    return `/${rootClean}`;
  }

  const assetsIdx = trimmed.lastIndexOf('_assets/');
  if (assetsIdx !== -1) {
    const rel = trimmed.slice(assetsIdx).split('?')[0].split('#')[0];
    if (localPathToPublic.has(rel)) {
      return localPathToPublic.get(rel);
    }
    return `/${rel}`;
  }

  const cloneIdx = trimmed.lastIndexOf('_clone/');
  if (cloneIdx !== -1) {
    return `/${trimmed.slice(cloneIdx)}`;
  }

  // Ensure inline <style> relative URLs in globals.css also start with '/' so Webpack skips bundling them
  if (inCss && !trimmed.startsWith('/') && !/^https?:\/\//i.test(trimmed)) {
    return `/${trimmed.replace(/^(\.\.\/|\.\/)+/, '')}`;
  }

  return rawVal;
}

function rewriteSrcsetPublic(srcset, localPathToPublic) {
  return srcset
    .split(',')
    .map((entry) => {
      const trimmed = entry.trim();
      if (!trimmed) return entry;
      const parts = trimmed.split(/\s+/);
      parts[0] = resolvePublicAssetRef(parts[0], localPathToPublic);
      return parts.join(' ');
    })
    .join(', ');
}

function cssPropToCamelCase(prop) {
  const trimmed = prop.trim();
  if (trimmed.startsWith('--')) return trimmed;
  return trimmed
    .toLowerCase()
    .replace(/^-ms-/, 'ms-')
    .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function parseInlineStyleObject(styleStr, localPathToPublic) {
  const result = {};
  if (!styleStr || typeof styleStr !== 'string') return result;

  const declarations = [];
  let current = '';
  let quote = null;
  let parenDepth = 0;

  for (let i = 0; i < styleStr.length; i++) {
    const ch = styleStr[i];
    if (quote) {
      current += ch;
      if (ch === quote && styleStr[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === '(') {
      parenDepth++;
      current += ch;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      current += ch;
    } else if (ch === ';' && parenDepth === 0) {
      if (current.trim()) declarations.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) declarations.push(current.trim());

  for (const decl of declarations) {
    const colonIdx = decl.indexOf(':');
    if (colonIdx <= 0) continue;
    const rawProp = decl.slice(0, colonIdx).trim();
    const rawVal = decl.slice(colonIdx + 1).trim();
    if (!rawProp || !rawVal) continue;
    const key = cssPropToCamelCase(rawProp);
    const val = rawVal.replace(/url\((['"]?)([^'")]+)\1\)/gi, (_, q, u) => {
      return `url(${q}${resolvePublicAssetRef(u, localPathToPublic)}${q})`;
    });
    result[key] = val;
  }

  return result;
}

function escapeJsxText(text) {
  return text.replace(/[{}<>]/g, (ch) => {
    if (ch === '{') return "{'{'}";
    if (ch === '}') return "{'}'}";
    if (ch === '<') return '&lt;';
    return '&gt;';
  });
}

function isValidJsxAttrName(name) {
  return /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(name);
}

const BOOLEAN_ATTRS = new Set([
  'disabled',
  'checked',
  'muted',
  'loop',
  'controls',
  'autoplay',
  'playsinline',
  'hidden',
  'required',
  'readonly',
  'allowfullscreen',
  'novalidate',
  'open',
  'selected',
  'multiple',
  'itemscope',
  'inert',
  'disablepictureinpicture',
  'disableremoteplayback'
]);

const NUMERIC_JSX_ATTRS = new Set([
  'tabIndex',
  'colSpan',
  'rowSpan',
  'maxLength',
  'minLength',
  'aria-valuenow',
  'aria-valuemin',
  'aria-valuemax',
  'aria-level',
  'aria-posinset',
  'aria-setsize',
  'aria-rowcount',
  'aria-colcount',
  'aria-rowindex',
  'aria-colindex',
  'aria-rowspan',
  'aria-colspan',
  'rows',
  'cols',
  'start',
  'span',
  'size',
  'results',
  'high',
  'low',
  'optimum'
]);

function toSvgCamelCaseAttr(lowerKey) {
  if (HTML_TO_JSX_ATTRS[lowerKey]) return HTML_TO_JSX_ATTRS[lowerKey];
  if (lowerKey.startsWith('data-') || lowerKey.startsWith('aria-') || lowerKey.includes(':')) return lowerKey;
  if (!lowerKey.includes('-')) return lowerKey;
  return lowerKey.replace(/-([a-z0-9])/g, (_, ch) => ch.toUpperCase());
}

function resolveInternalRouteHref(rawHref, baseUrl, capturedRouteSet) {
  if (!rawHref || typeof rawHref !== 'string' || !capturedRouteSet || capturedRouteSet.size <= 1) {
    return null;
  }
  const trimmed = rawHref.trim();
  if (!trimmed || trimmed.startsWith('#') || /^(?:javascript|mailto|tel|data|blob):/i.test(trimmed)) {
    return null;
  }

  // Handle already-static-rewritten hrefs like ./pricing/index.html or ../index.html
  if (/^\.{1,2}\/.*index\.html(?:#.*)?$/i.test(trimmed) || trimmed === './index.html') {
    const [pathPart, hashPart] = trimmed.split('#');
    const cleanRel = pathPart
      .replace(/^(\.\.\/|\.\/)+/, '')
      .replace(/\/?index\.html$/i, '');
    const routeCandidate = cleanRel ? `/${cleanRel}` : '/';
    if (capturedRouteSet.has(routeCandidate)) {
      return hashPart ? `${routeCandidate}#${hashPart}` : routeCandidate;
    }
  }

  try {
    const base = baseUrl ? new URL(baseUrl) : null;
    const parsed = base ? new URL(trimmed, base) : new URL(trimmed);
    if (base && parsed.origin !== base.origin) return null;
    const cleanPath = (parsed.pathname || '/').replace(/\/index\.html$/i, '').replace(/\/+$/, '') || '/';
    if (capturedRouteSet.has(cleanPath)) {
      return parsed.hash ? `${cleanPath}${parsed.hash}` : cleanPath;
    }
  } catch {}
  return null;
}

function serializeAttributes(attribs, tagName, localPathToPublic, contextState, depth = 3, inSvg = false, hrefOverride = null) {
  const parts = [];
  const customSpread = {};
  for (const [rawKey, rawVal] of Object.entries(attribs || {})) {
    const lowerKey = rawKey.toLowerCase();
    if (lowerKey.startsWith('on') && lowerKey.length > 2) continue;

    if (lowerKey === 'style') {
      const styleObj = parseInlineStyleObject(rawVal, localPathToPublic);
      // Reveal top-level component roots that were SSR-hidden (opacity: 0 / visibility: hidden) waiting for hydration/preloaders
      if (depth === 3 && contextState?.revealHiddenRoot) {
        if (styleObj.opacity === '0') styleObj.opacity = '1';
        if (styleObj.visibility === 'hidden') styleObj.visibility = 'visible';
      }
      const keys = Object.keys(styleObj);
      if (keys.length > 0) {
        const hasCssVars = keys.some((k) => k.startsWith('--'));
        if (hasCssVars) {
          if (contextState) contextState.needsCssPropertiesType = true;
          parts.push(`style={${JSON.stringify(styleObj)} as CSSProperties}`);
        } else {
          parts.push(`style={${JSON.stringify(styleObj)}}`);
        }
      }
      continue;
    }

    const isFormControl = tagName === 'input' || tagName === 'textarea' || tagName === 'select';
    let jsxKey = HTML_TO_JSX_ATTRS[lowerKey] || (inSvg ? toSvgCamelCaseAttr(lowerKey) : rawKey);
    if (isFormControl && lowerKey === 'value') {
      jsxKey = 'defaultValue';
    } else if (isFormControl && lowerKey === 'checked') {
      jsxKey = 'defaultChecked';
    }
    if (!isValidJsxAttrName(jsxKey)) continue;

    let value = rawVal;
    if (lowerKey === 'href' && hrefOverride !== null) {
      value = hrefOverride;
    } else if (
      lowerKey === 'src' ||
      lowerKey === 'href' ||
      lowerKey === 'poster' ||
      lowerKey === 'data-src' ||
      lowerKey === 'url' ||
      lowerKey === 'ios-src' ||
      lowerKey === 'environment-image' ||
      lowerKey === 'skybox-image' ||
      lowerKey === 'data-poster' ||
      lowerKey === 'data-url'
    ) {
      if (typeof value === 'string' && value.trim() === '' && lowerKey !== 'href') {
        continue;
      }
      value = resolvePublicAssetRef(value, localPathToPublic, null, false, contextState?.urlToPublic || null);
      if (lowerKey === 'src' && typeof value === 'string' && value.trim() === '') {
        continue;
      }
    } else if (lowerKey === 'srcset' || lowerKey === 'data-srcset' || lowerKey === 'imagesrcset') {
      if (typeof value === 'string' && value.trim() === '') {
        continue;
      }
      value = rewriteSrcsetPublic(value, localPathToPublic);
    }

    if (CUSTOM_ATTR_ALLOWLIST.has(lowerKey)) {
      customSpread[jsxKey] = value;
      continue;
    }

    if (BOOLEAN_ATTRS.has(lowerKey) && (value === '' || value === 'true' || String(value).toLowerCase() === lowerKey)) {
      parts.push(jsxKey);
    } else if (NUMERIC_JSX_ATTRS.has(jsxKey) && /^-?\d+$/.test(String(value).trim())) {
      parts.push(`${jsxKey}={${Number(value)}}`);
    } else if (typeof value === 'string' && !value.includes('"') && !value.includes('\n') && !value.includes('\r')) {
      parts.push(`${jsxKey}="${value}"`);
    } else {
      parts.push(`${jsxKey}={${JSON.stringify(value)}}`);
    }
  }
  if (Object.keys(customSpread).length > 0) {
    parts.push(`{...(${JSON.stringify(customSpread)} as Record<string, string>)}`);
  }
  return parts.length > 0 ? ' ' + parts.join(' ') : '';
}

/**
 * Formats HTML DOM nodes into clean, 2-space-indented TypeScript JSX.
 */
function convertNodeToFormattedJsx($, node, localPathToPublic, depth = 3, contextState = null, inSvg = false) {
  if (!node) return '';
  const indent = '  '.repeat(depth);

  if (node.type === 'text') {
    const collapsed = (node.data || '').replace(/\s+/g, ' ').trim();
    if (!collapsed) return '';
    return `${indent}${escapeJsxText(collapsed)}`;
  }

  if (node.type === 'comment') return '';
  if (node.type !== 'tag' && node.type !== 'script' && node.type !== 'style') return '';

  const rawTagName = (node.name || '').toLowerCase();
  if (!rawTagName || !/^[a-z][a-z0-9-]*$/i.test(rawTagName)) return '';
  if (rawTagName === 'script') {
    if (!isShaderScriptNode(node)) return '';
    const attrs = serializeAttributes(node.attribs, rawTagName, localPathToPublic, contextState, depth, false);
    const shaderCode = $(node).html() || '';
    return `${indent}<script${attrs} dangerouslySetInnerHTML={{ __html: ${JSON.stringify(shaderCode)} }} />`;
  }
  if (SKIPPED_BODY_TAGS.has(rawTagName)) return '';

  const nextInSvg = inSvg || rawTagName === 'svg';
  let tagName = nextInSvg ? SVG_TAG_CASE_MAP[rawTagName] || rawTagName : rawTagName;
  let hrefOverride = null;
  if (rawTagName === 'a' && !nextInSvg && node.attribs?.href && contextState?.capturedRouteSet?.size > 1) {
    const internalRoute = resolveInternalRouteHref(
      node.attribs.href,
      contextState.baseUrl,
      contextState.capturedRouteSet
    );
    if (internalRoute) {
      tagName = 'Link';
      hrefOverride = internalRoute;
      contextState.usesNextLink = true;
    }
  }
  const attrs = serializeAttributes(node.attribs, rawTagName, localPathToPublic, contextState, depth, nextInSvg, hrefOverride);

  if (rawTagName === 'style') {
    const css = $(node).html() || '';
    return `${indent}<style${attrs} dangerouslySetInnerHTML={{ __html: ${JSON.stringify(css)} }} />`;
  }

  if (VOID_ELEMENTS.has(rawTagName)) {
    return `${indent}<${tagName}${attrs} />`;
  }

  if (rawTagName === 'textarea') {
    const textContent = $(node).text() || '';
    const hasValueAttr = node.attribs && Object.keys(node.attribs).some((k) => k.toLowerCase() === 'value');
    return `${indent}<textarea${attrs}${!hasValueAttr && textContent ? ` defaultValue={${JSON.stringify(textContent)}}` : ''} />`;
  }

  const meaningfulChildren = (node.children || []).filter((c) => {
    if (c.type === 'comment') return false;
    if (c.type === 'text') return Boolean((c.data || '').trim());
    if (c.type === 'script') return isShaderScriptNode(c);
    if (c.type === 'tag') {
      const t = (c.name || '').toLowerCase();
      if (t === 'script') return isShaderScriptNode(c);
      return !SKIPPED_BODY_TAGS.has(t);
    }
    return c.type === 'style';
  });

  if (meaningfulChildren.length === 0) {
    return `${indent}<${tagName}${attrs} />`;
  }

  // Keep short inline-text elements on one clean line
  if (meaningfulChildren.length === 1 && meaningfulChildren[0].type === 'text') {
    const text = escapeJsxText((meaningfulChildren[0].data || '').replace(/\s+/g, ' ').trim());
    if (text.length <= 100) {
      return `${indent}<${tagName}${attrs}>${text}</${tagName}>`;
    }
  }

  const renderedChildren = meaningfulChildren
    .map((child) => convertNodeToFormattedJsx($, child, localPathToPublic, depth + 1, contextState, nextInSvg))
    .filter(Boolean)
    .join('\n');

  if (!renderedChildren) {
    return `${indent}<${tagName}${attrs} />`;
  }

  return `${indent}<${tagName}${attrs}>\n${renderedChildren}\n${indent}</${tagName}>`;
}

function isTransparentWrapper($, node) {
  if (!node || node.type !== 'tag') return false;
  const tag = (node.name || '').toLowerCase();
  if (tag !== 'div') return false;
  const attribs = node.attribs || {};
  for (const [k, v] of Object.entries(attribs)) {
    const lk = k.toLowerCase();
    if (lk === 'style') {
      const compact = String(v || '').replace(/\s+/g, '').replace(/;$/, '').toLowerCase();
      if (compact && compact !== 'display:contents') return false;
      continue;
    }
    if (v !== '' || lk === 'class' || lk === 'id' || lk === 'role' || lk.startsWith('data-') || lk.startsWith('aria-')) {
      if (lk === 'id' && !v) continue;
      if (lk === 'class' && !String(v || '').trim()) continue;
      return false;
    }
  }
  return true;
}

/**
 * Splits `<body>` into semantic TypeScript components while preserving styled
 * container wrappers (e.g. `mx-auto w-[80%]`, `#__next`, `<main class="...">`, `display:flex` shells)
 * inside `app/page.tsx` so page widths, centering, and outer padding remain exact.
 */
function extractPageTree($) {
  const body = $('body');
  if (body.length === 0) return [];

  const isSkippable = (n) => {
    if (!n) return true;
    if (n.type === 'comment') return true;
    if (n.type === 'text') return !(n.data || '').trim();
    if (n.type === 'script') return !isShaderScriptNode(n);
    if (n.type === 'tag') {
      const t = (n.name || '').toLowerCase();
      if (t === 'script') return !isShaderScriptNode(n);
      return SKIPPED_BODY_TAGS.has(t);
    }
    return false;
  };

  function buildSubtree(node, depth = 0) {
    if (isSkippable(node) || (node.type !== 'tag' && !isShaderScriptNode(node))) return [];
    const tag = (node.name || '').toLowerCase();
    if (depth > 8) return [{ kind: 'component', node }];

    const rawChildren = ($(node).children().toArray() || []).filter(
      (n) => !isSkippable(n) && (n.type === 'tag' || isShaderScriptNode(n))
    );

    if (isTransparentWrapper($, node)) {
      if (rawChildren.length === 0) return [];
      return rawChildren.flatMap((c) => buildSubtree(c, depth + 1));
    }

    if ((tag === 'div' || tag === 'main') && !node.attribs?.role && rawChildren.length > 0) {
      const childItems = rawChildren.flatMap((c) => buildSubtree(c, depth + 1));
      const hasNestedWrapper = childItems.some((item) => item.kind === 'wrapper');
      const hasPageLandmarkChild = childItems.some(
        (item) =>
          item.kind === 'component' &&
          ['header', 'section', 'article', 'footer', 'main'].includes(
            (item.node?.name || '').toLowerCase()
          )
      );
      const isAppRootShell = /^(?:__next|app|root)$/i.test(node.attribs?.id || '');
      if (hasNestedWrapper || hasPageLandmarkChild || tag === 'main' || (isAppRootShell && childItems.length >= 2)) {
        if (childItems.length >= 2 || hasNestedWrapper || tag === 'main') {
          return [{ kind: 'wrapper', node, children: childItems }];
        }
      }
    }

    return [{ kind: 'component', node }];
  }

  const topNodes = (body.children().toArray() || []).filter(
    (n) => !isSkippable(n) && (n.type === 'tag' || isShaderScriptNode(n))
  );
  return topNodes.flatMap((n) => buildSubtree(n, 0));
}

function toPascalCase(raw) {
  const words = String(raw || '')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4);
  if (words.length === 0) return '';
  const joined = words
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join('');
  return /^[A-Za-z]/.test(joined) ? joined : `Section${joined}`;
}

function deriveSemanticComponentName($, node, state, usedNames) {
  const tag = (node.name || 'section').toLowerCase();
  let base = '';
  const ariaLabel = node.attribs?.['aria-label'] || '';
  const idAttr = node.attribs?.id || '';
  const hasH1 = $(node).find('h1').length > 0;
  const textLen = $(node).text().trim().length;
  const ariaHidden = String(node.attribs?.['aria-hidden'] || '').toLowerCase() === 'true';
  const styleRaw = String(node.attribs?.style || '');
  const isVisuallyHidden =
    ariaHidden ||
    /\bsr-only\b|\bvisually-hidden\b/i.test(node.attribs?.class || '') ||
    (/clip\s*:\s*rect\(\s*0/i.test(styleRaw) && /width\s*:\s*1px/i.test(styleRaw));
  const isTinyOrUtility =
    tag === 'aside' ||
    tag === 'iframe' ||
    tag === 'script' ||
    isVisuallyHidden ||
    (tag === 'div' && $(node).find('nav').length > 0 && !hasH1 && textLen < 600) ||
    /announcement|cookie|consent|chat|banner/i.test(`${ariaLabel} ${idAttr} ${node.attribs?.class || ''}`) ||
    (textLen === 0 && $(node).find('img, svg, canvas, video, h1, h2').length === 0);

  if (tag === 'header') {
    base = 'Header';
    state.hasHeader = true;
  } else if (tag === 'nav' && !state.hasHeader && /main|primary|site/i.test(ariaLabel)) {
    base = 'Header';
    state.hasHeader = true;
  } else if (tag === 'div' && $(node).find('nav').length > 0 && !hasH1 && textLen < 600 && !state.hasHeader) {
    base = 'Navbar';
    state.hasHeader = true;
  } else if (tag === 'footer') {
    base = 'Footer';
  } else if (!state.hasHero && tag !== 'nav' && !isVisuallyHidden && (hasH1 || !isTinyOrUtility)) {
    base = 'Hero';
    state.hasHero = true;
  } else {
    const headingText = $(node).find('h1, h2, h3').first().text().trim();

    if (idAttr && !/^(radix|headlessui|section-\d+|comp-)/i.test(idAttr)) {
      base = toPascalCase(idAttr);
    }
    if (!base && ariaLabel) {
      base = toPascalCase(ariaLabel);
    }
    if (!base && headingText && headingText.length <= 48) {
      base = toPascalCase(headingText);
    }
    if (!base) {
      base = tag === 'nav' ? 'Navigation' : `Section${state.sectionIndex++}`;
    }
  }

  let candidate = base;
  let counter = 2;
  while (usedNames.has(candidate)) {
    candidate = `${base}${counter++}`;
  }
  usedNames.add(candidate);
  return candidate;
}

/**
 * Formats CSS AST nodes cleanly with 2-space indentation while preserving
 * nested rules, nested at-rules (CSS Nesting), and cascade order.
 */
function formatCssNode(node, indent = '') {
  if (node.type === 'rule') {
    const parts = [];
    node.each((child) => {
      if (child.type === 'decl') {
        parts.push(`${indent}  ${child.prop}: ${child.value}${child.important ? ' !important' : ''};`);
      } else if (child.type === 'rule' || child.type === 'atrule') {
        const nested = formatCssNode(child, `${indent}  `);
        if (nested) parts.push(nested);
      }
    });
    if (parts.length === 0) return '';
    return `${indent}${node.selector.replace(/\s+/g, ' ').trim()} {\n${parts.join('\n')}\n${indent}}`;
  }

  if (node.type === 'atrule') {
    const params = node.params ? ` ${node.params.replace(/\s+/g, ' ').trim()}` : '';
    if (!node.nodes) {
      return `${indent}@${node.name}${params};`;
    }
    if (node.nodes.length === 0) {
      return `${indent}@${node.name}${params} {}`;
    }
    const hasOnlyDecls = node.nodes.every((c) => c.type === 'decl');
    const parts = [];
    node.each((child) => {
      if (child.type === 'decl') {
        parts.push(`${indent}  ${child.prop}: ${child.value}${child.important ? ' !important' : ''};`);
      } else if (child.type === 'rule' || child.type === 'atrule') {
        const nested = formatCssNode(child, `${indent}  `);
        if (nested) parts.push(nested);
      }
    });
    if (parts.length === 0) {
      return node.name?.toLowerCase() === 'layer' ? `${indent}@${node.name}${params} {}` : '';
    }
    return `${indent}@${node.name}${params} {\n${parts.join(hasOnlyDecls ? '\n' : '\n\n')}\n${indent}}`;
  }

  return '';
}

async function buildFormattedGlobalsCss({ $, fallbackDoc = null, siteDir, manifest, localPathToPublic, urlToPublic = null }) {
  const cssSources = [];
  const seenCssPaths = new Set();
  const seenInlineCss = new Set();
  let totalBytes = 0;

  // 1. Collect inline <style> and <link rel="stylesheet"> in exact DOM document order
  // so @layer declarations, resets, and overrides retain original cascade priority.
  const docs = fallbackDoc && fallbackDoc !== $ ? [fallbackDoc, $] : [$];
  for (const doc of docs) {
    doc('head style, head link[rel="stylesheet"], body style, body link[rel="stylesheet"]').each((_, el) => {
      const tag = (el.tagName || '').toLowerCase();
      if (tag === 'style') {
        const raw = doc(el).html() || '';
        const trimmed = raw.trim();
        if (trimmed && !seenInlineCss.has(trimmed)) {
          seenInlineCss.add(trimmed);
          cssSources.push({ kind: 'inline', css: raw, localPath: null });
        }
        return;
      }

      const href = (doc(el).attr('href') || '').trim();
      if (!href) return;
      const relPath = href.split('?')[0].split('#')[0].replace(/^\.\//, '').replace(/^\/+/, '');
      if (!relPath || seenCssPaths.has(relPath)) return;
      seenCssPaths.add(relPath);
      cssSources.push({ kind: 'file', localPath: relPath });
    });
  }

  // Read DOM-ordered stylesheet files
  const loadedSources = [];
  for (const src of cssSources) {
    if (src.kind === 'inline') {
      totalBytes += src.css.length;
      loadedSources.push({ css: src.css, localPath: null });
      continue;
    }
    try {
      const raw = await fsp.readFile(path.join(siteDir, src.localPath), 'utf8');
      totalBytes += raw.length;
      loadedSources.push({ css: raw, localPath: src.localPath });
    } catch {}
  }

  // 2. Append any captured CSS files from manifest or disk not directly linked in HTML (e.g. dynamic chunks)
  const extraCssEntries = normalizeManifestEntries(manifest, siteDir);
  const diskCssFiles = await walkFilesRecursive(path.join(siteDir, '_assets'), siteDir);
  for (const f of diskCssFiles) {
    if (f.relPath.toLowerCase().endsWith('.css')) {
      extraCssEntries.push({ url: '', localRel: f.relPath });
    }
  }
  for (const entry of extraCssEntries) {
    if (totalBytes > 8 * 1024 * 1024) break;
    const relPath = entry.localRel;
    if (!relPath || !relPath.toLowerCase().endsWith('.css') || seenCssPaths.has(relPath)) continue;
    try {
      const raw = await fsp.readFile(path.join(siteDir, relPath), 'utf8');
      seenCssPaths.add(relPath);
      totalBytes += raw.length;
      loadedSources.push({ css: raw, localPath: relPath });
    } catch {}
  }

  const importBlocks = [];
  const orderedBlocks = [];

  const cssVars = new Map();
  const colors = new Set();
  const colorRoles = new Map(); // hex -> Set(varName or prop)
  const fonts = new Set();
  const borderRadii = new Set();
  const fontFaces = [];
  const seenFontFaces = new Set();
  const keyframes = [];
  const seenKeyframes = new Set();
  const easings = new Set();
  const transitionRules = [];
  const seenTransitionSelectors = new Set();
  const layoutSnippets = [];
  const seenLayoutSelectors = new Set();
  const typographyScale = [];
  const seenTypeSelectors = new Set();

  const GENERIC_FONT_KEYWORDS = new Set([
    'inherit',
    'initial',
    'unset',
    'revert',
    'none',
    'sans-serif',
    'serif',
    'monospace',
    'cursive',
    'fantasy',
    'system-ui',
    '-apple-system',
    'blinkmacsystemfont',
    'ui-sans-serif',
    'ui-serif',
    'ui-monospace'
  ]);

  const inspectRuleForArchitecture = (node) => {
    if (node.type === 'atrule') {
      const atName = (node.name || '').toLowerCase();
      if (atName === 'font-face' && fontFaces.length < 14) {
        const formatted = formatCssNode(node);
        if (formatted && !seenFontFaces.has(formatted)) {
          seenFontFaces.add(formatted);
          fontFaces.push(formatted);
        }
      } else if ((atName === 'keyframes' || atName === '-webkit-keyframes') && keyframes.length < 14) {
        const kfName = (node.params || '').trim();
        if (kfName && !seenKeyframes.has(kfName)) {
          const formatted = formatCssNode(node);
          if (formatted && formatted.length <= 1400) {
            seenKeyframes.add(kfName);
            keyframes.push(formatted);
          }
        }
      } else if (node.nodes && node.nodes.length > 0) {
        node.each((child) => inspectRuleForArchitecture(child));
      }
      return;
    }

    if (node.type !== 'rule') return;
    const selector = (node.selector || '').trim();
    if (!selector || selector.length > 140) return;

    const decls = [];
    let isLayout = false;
    let isMotionRule = false;
    let fontSize = '';
    let lineHeight = '';
    let fontWeight = '';
    let letterSpacing = '';

    node.each((child) => {
      if (child.type !== 'decl') return;
      const prop = (child.prop || '').toLowerCase();
      const val = (child.value || '').trim();
      decls.push({ prop, val });

      if (
        (prop === 'display' && /^(grid|inline-grid|flex|inline-flex)$/i.test(val)) ||
        prop === 'grid-template-columns' ||
        prop === 'max-width' ||
        (prop === 'position' && /^sticky$/i.test(val)) ||
        prop === 'backdrop-filter' ||
        prop === '-webkit-backdrop-filter' ||
        (prop.startsWith('background') && /(linear-gradient|radial-gradient|conic-gradient)/i.test(val)) ||
        (prop === 'box-shadow' && val !== 'none')
      ) {
        isLayout = true;
      }

      if (
        (prop === 'transition' && val !== 'none') ||
        (prop === 'animation' && val !== 'none') ||
        prop === 'animation-timing-function' ||
        prop === 'transition-timing-function' ||
        prop === 'will-change'
      ) {
        isMotionRule = true;
      }

      if (prop === 'font-size' && !fontSize) fontSize = val;
      if (prop === 'line-height' && !lineHeight) lineHeight = val;
      if (prop === 'font-weight' && !fontWeight) fontWeight = val;
      if (prop === 'letter-spacing' && !letterSpacing) letterSpacing = val;
    });

    if (isLayout && layoutSnippets.length < 14 && !seenLayoutSelectors.has(selector) && decls.length >= 2 && decls.length <= 16) {
      const formatted = formatCssNode(node);
      if (formatted && formatted.length <= 650) {
        seenLayoutSelectors.add(selector);
        layoutSnippets.push(formatted);
      }
    }

    if (isMotionRule && transitionRules.length < 16 && !seenTransitionSelectors.has(selector) && decls.length <= 12) {
      const motionDecls = decls
        .filter((d) => /^(transition|animation|transform|opacity|will-change|filter)/i.test(d.prop))
        .map((d) => `  ${d.prop}: ${d.val};`)
        .join('\n');
      if (motionDecls) {
        seenTransitionSelectors.add(selector);
        transitionRules.push(`${selector} {\n${motionDecls}\n}`);
      }
    }

    if (fontSize && (lineHeight || fontWeight) && typographyScale.length < 12 && !seenTypeSelectors.has(selector)) {
      seenTypeSelectors.add(selector);
      typographyScale.push({ selector, fontSize, lineHeight: lineHeight || '—', fontWeight: fontWeight || '—', letterSpacing: letterSpacing || '—' });
    }
  };

  for (const src of loadedSources) {
    const rewrittenCss = src.css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (_, q, u) => {
      const mapped = resolvePublicAssetRef(u, localPathToPublic, src.localPath, true, urlToPublic);
      return `url(${q}${mapped}${q})`;
    });

    try {
      const ast = postcss.parse(rewrittenCss);
      ast.each((node) => {
        if (node.type === 'atrule' && node.name.toLowerCase() === 'charset') {
          return;
        }

        if (node.type === 'atrule' && node.name.toLowerCase() === 'import') {
          const formattedImport = formatCssNode(node);
          if (formattedImport) importBlocks.push(formattedImport);
          return;
        }

        inspectRuleForArchitecture(node);

        node.walkDecls?.((d) => {
          if (d.prop.startsWith('--') && cssVars.size < 60 && !d.prop.startsWith('--tw-')) {
            if (node.type === 'rule' && /(^|,)\s*(:root|:host)\s*(,|$)/.test(node.selector)) {
              cssVars.set(d.prop, d.value.trim());
            }
          }
          if (d.prop === 'font-family') {
            for (const part of d.value.split(',')) {
              const fam = part.replace(/['"]/g, '').trim();
              if (
                fam &&
                !fam.includes('var(') &&
                !GENERIC_FONT_KEYWORDS.has(fam.toLowerCase()) &&
                fonts.size < 20
              ) {
                fonts.add(fam);
                break;
              }
            }
          }
          if (d.prop === 'border-radius') {
            const rad = d.value.trim();
            if (rad && rad !== '0' && rad !== '0px' && !rad.includes('inherit') && borderRadii.size < 12) {
              borderRadii.add(rad);
            }
          }
          const easingMatches = d.value.match(/(?:cubic-bezier|steps|linear)\([^)]+\)/gi);
          if (easingMatches) {
            for (const ez of easingMatches) {
              if (easings.size < 16) easings.add(ez.trim());
            }
          }
          const hexMatches = d.value.match(/#[0-9a-fA-F]{3,8}\b/g);
          if (hexMatches) {
            for (const h of hexMatches) {
              const norm = h.toLowerCase();
              if (norm.length === 4 || norm.length === 7) {
                if (colors.size < 28) colors.add(norm);
                if (!colorRoles.has(norm)) colorRoles.set(norm, new Set());
                if (colorRoles.get(norm).size < 3) {
                  colorRoles.get(norm).add(d.prop);
                }
              }
            }
          }
        });

        const formatted = formatCssNode(node);
        if (formatted) orderedBlocks.push(formatted);
      });
    } catch {
      if (rewrittenCss.trim()) orderedBlocks.push(rewrittenCss.trim());
    }
  }

  const sections = [];
  if (importBlocks.length > 0) {
    sections.push(`/* === External Imports === */\n\n${importBlocks.join('\n')}`);
  }
  if (orderedBlocks.length > 0) {
    sections.push(`/* === Site Styles (Cascade Order Preserved) === */\n\n${orderedBlocks.join('\n\n')}`);
  }

  const globalsCss =
    sections.join('\n\n') ||
    `/* === Base Styles === */\n\nhtml,\nbody {\n  margin: 0;\n  padding: 0;\n}\n`;

  const colorRoleList = Array.from(colorRoles.entries()).map(([hex, props]) => ({
    hex,
    roles: Array.from(props)
  }));

  return {
    globalsCss: `${globalsCss}\n`,
    cssVars: Array.from(cssVars.entries()),
    colors: Array.from(colors),
    colorRoles: colorRoleList,
    fonts: Array.from(fonts),
    borderRadii: Array.from(borderRadii),
    fontFaces,
    keyframes,
    easings: Array.from(easings),
    transitionRules,
    layoutSnippets,
    typographyScale
  };
}

function detectStack({ htmlContent, manifest, assetInventory = null }) {
  const stack = new Set();
  const lowerHtml = String(htmlContent || '').toLowerCase();
  const manifestUrls = manifest instanceof Map
    ? Array.from(manifest.keys()).map((u) => String(u).toLowerCase())
    : manifest && typeof manifest === 'object'
      ? Object.keys(manifest).map((u) => String(u).toLowerCase())
      : [];
  const diskPaths = assetInventory
    ? [
        ...assetInventory.threeDAndWasm.map((a) => a.staticPath.toLowerCase()),
        ...assetInventory.scripts.map((a) => a.staticPath.toLowerCase())
      ]
    : [];
  const allStrings = [lowerHtml, ...manifestUrls, ...diskPaths].join('\n');

  if (allStrings.includes('three') || manifestUrls.some((u) => /\.(glb|gltf|ktx2|bin)(\?|$)/.test(u)) || diskPaths.some((p) => /\.(glb|gltf|ktx2|bin)$/.test(p))) {
    stack.add('Three.js / WebGL 3D');
  }
  if (allStrings.includes('spline-viewer') || allStrings.includes('splinetool') || manifestUrls.some((u) => /\.splinecode(\?|$)/.test(u))) {
    stack.add('Spline 3D');
  }
  if (manifestUrls.some((u) => /\.(glsl|vert|frag)(\?|$)/.test(u)) || diskPaths.some((p) => /\.(glsl|vert|frag)$/.test(p)) || lowerHtml.includes('<canvas') || lowerHtml.includes('x-shader/')) {
    stack.add('Custom WebGL / GLSL Shaders');
  }
  if (allStrings.includes('draco') || allStrings.includes('basis') || manifestUrls.some((u) => u.includes('.wasm')) || diskPaths.some((p) => p.endsWith('.wasm'))) {
    stack.add('WebAssembly (Draco / Basis / Physics WASM)');
  }
  if (allStrings.includes('gsap') || allStrings.includes('scrolltrigger')) {
    stack.add('GSAP / ScrollTrigger');
  }
  if (allStrings.includes('lenis')) {
    stack.add('Lenis Smooth Scroll');
  }
  if (allStrings.includes('locomotive')) {
    stack.add('Locomotive Scroll');
  }
  if (allStrings.includes('framer')) {
    stack.add('Framer / Framer Motion');
  }
  if (allStrings.includes('lottie') || manifestUrls.some((u) => /\.lottie(\?|$)/.test(u))) {
    stack.add('Lottie Animations');
  }
  if (allStrings.includes('_next/') || allStrings.includes('__next_f') || allStrings.includes('__next_data__')) {
    stack.add('Next.js');
  }
  if (allStrings.includes('sveltekit') || allStrings.includes('_app/immutable/')) {
    stack.add('SvelteKit');
  }
  if (allStrings.includes('__vite') || manifestUrls.some((u) => /\/assets\/index-/.test(u))) {
    stack.add('Vite');
  }
  if (lowerHtml.includes('--tw-') || allStrings.includes('tailwindcss')) {
    stack.add('Tailwind CSS');
  }

  return Array.from(stack);
}

function buildTourMarkdown({ targetUrl, stack, cssInfo, components, imageCount, fontCount }) {
  const compTable = components
    .map((c) => `| \`components/${c.name}.tsx\` | \`<${c.tag}>\` | ${c.summary} |`)
    .join('\n');

  const colorBadges = cssInfo.colors.length > 0
    ? cssInfo.colors.map((c) => `- \`${c}\``).join('\n')
    : '- *(Extracted inline/dynamic colors — inspect `app/globals.css`)*';

  const tokenRows = cssInfo.cssVars.length > 0
    ? cssInfo.cssVars.map(([k, v]) => `| \`${k}\` | \`${v.replace(/\|/g, '\\|')}\` |`).join('\n')
    : '| *(none defined in `:root`)* | — |';

  const fontList = cssInfo.fonts.length > 0
    ? cssInfo.fonts.map((f) => `- \`${f}\``).join('\n')
    : '- System default sans-serif';

  return `# Project Tour

**Source URL:** ${targetUrl}

## Folder Structure

\`\`\`text
2-nextjs-app/
├── app/
│   ├── page.tsx          # Entry page composing all split components + runtime scripts
│   ├── layout.tsx        # Root layout loading globals.css & _clone/runtime-interceptor.js
│   └── globals.css       # Formatted :root tokens, @font-face rules, and captured styles
├── components/
${components.map((c) => `│   ├── ${c.name}.tsx`).join('\n')}
├── public/
│   ├── images/           # ${imageCount} extracted image assets
│   ├── fonts/            # ${fontCount} extracted font files
│   ├── _assets/          # Captured JS bundles, WebGL (.glb/.gltf/.ktx2/.wasm), and media
│   └── _clone/           # Offline runtime interceptor & worker shims
├── package.json
├── tsconfig.json
├── next.config.mjs       # reactStrictMode: false (prevents WebGL double-mount)
├── TOUR.md
├── CLAUDE.md
└── README.md
\`\`\`

## Detected Stack

${stack.length > 0 ? stack.map((s) => `- ${s}`).join('\n') : '- HTML / CSS / JavaScript'}

## Color Palette & Design Tokens

### Extracted Hex Colors
${colorBadges}

### \`:root\` CSS Variables
| Token | Value |
| --- | --- |
${tokenRows}

## Typography

${fontList}

All captured font files are stored in \`public/fonts/\` and wired at the top of \`app/globals.css\`.

## Component Breakdown

| Component | Root Tag | Role / Selector |
| --- | --- | --- |
${compTable}
`;
}

function buildClaudeMarkdown({ targetUrl, stack, components }) {
  return `# AI Coding Agent Guide (CLAUDE.md)

**Target Site:** ${targetUrl}
**Detected Stack:** ${stack.length > 0 ? stack.join(', ') : 'HTML / CSS / JS'}

## Reference Architecture

You are working inside \`2-nextjs-app/\`. A 100% pixel-exact static backup of the original site lives alongside this folder in \`../1-exact-static/\`.

- **Visual & Behavioral Reference:** Open \`../1-exact-static/index.html\` (via \`start.bat\` / \`start.sh\`) or inspect \`../1-exact-static/_clone/manifest.json\` whenever you need to verify exact layout, WebGL shaders, or scroll timings.
- **Asset Locations:**
  - Images: \`public/images/\` (referenced as \`/images/...\`)
  - Fonts: \`public/fonts/\` (referenced as \`/fonts/...\`)
  - WebGL / WASM / Video / Bundles: \`public/_assets/\`

## Step-by-Step Refactoring Workflow

1. **Keep the Offline Runtime Safe Initially:**
   - \`app/layout.tsx\` loads \`/_clone/runtime-interceptor.js\` with \`strategy="beforeInteractive"\`. Keep this until you finish migrating all legacy scripts in \`app/page.tsx\`.
   - \`next.config.mjs\` sets \`reactStrictMode: false\` so Three.js / WebGL canvases do not initialize twice during development.

2. **Clean Up Components Incrementally (\`components/*.tsx\`):**
${components.map((c) => `   - \`components/${c.name}.tsx\``).join('\n')}
   - Replace repetitive inline \`style={{ ... }}\` props or hashed vendor class names with clean Tailwind CSS classes or CSS Modules referencing the \`:root\` variables in \`app/globals.css\`.
   - Extract repeated cards/nav items into typed React arrays and props.

3. **Modernize Animations & 3D WebGL:**
   - **GSAP / Lenis:** Replace minified \`<Script strategy="afterInteractive" />\` animations in \`app/page.tsx\` with \`useEffect\` / \`useGSAP()\` inside \`'use client'\` components, ensuring \`ScrollTrigger\` and \`Lenis\` instances clean up on unmount.
   - **Three.js / WebGL:** Move canvas setup into dedicated \`'use client'\` components using \`@react-three/fiber\` + \`@react-three/drei\` (or a \`useRef\` + \`THREE.WebGLRenderer\` hook), pointing loaders at \`/_assets/...\` or \`/images/...\`.
   - Remove legacy \`<Script strategy="afterInteractive" />\` tags from \`app/page.tsx\` once native React implementations replace them.

4. **Optional Vue / Svelte Migration:**
   - Copy \`public/images/\`, \`public/fonts/\`, \`public/_assets/\`, and \`public/_clone/\` to the target framework's \`public/\` or \`static/\` directory, convert \`components/*.tsx\` JSX props (\`className\` → \`class\`, \`htmlFor\` → \`for\`) into Vue SFCs or Svelte components, and port \`app/globals.css\`.
`;
}

function formatBytesShort(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function inferComponentLayoutPattern(compName, tag, summary, jsxBody) {
  const lowerName = String(compName || '').toLowerCase();
  const lowerJsx = String(jsxBody || '').toLowerCase();
  if (lowerName === 'header' || tag === 'header' || tag === 'nav') {
    return lowerJsx.includes('sticky') || lowerJsx.includes('fixed')
      ? 'Sticky / Fixed Top Navigation Bar'
      : 'Top Navigation Bar';
  }
  if (lowerName === 'footer' || tag === 'footer') {
    return 'Multi-Column Site Footer';
  }
  if (lowerName === 'hero') {
    if (lowerJsx.includes('<video') || lowerJsx.includes('<canvas')) {
      return 'Hero Showcase with Embedded Media / Interactive Canvas';
    }
    if (lowerJsx.includes('grid') || lowerJsx.includes('split')) {
      return '2-Column / Split Hero Section';
    }
    return 'Centered Above-the-Fold Hero Showcase';
  }
  if (lowerJsx.includes('<canvas')) return 'Interactive WebGL / Canvas Section';
  if (lowerJsx.includes('<video')) return 'Video Showcase Section';
  if (lowerJsx.includes('bento') || lowerJsx.includes('grid')) return 'Grid / Bento Feature Showcase';
  if (lowerJsx.includes('carousel') || lowerJsx.includes('marquee')) return 'Horizontal Carousel / Marquee Strip';
  if (lowerJsx.includes('faq') || lowerJsx.includes('accordion')) return 'Accordion / FAQ Section';
  if (lowerJsx.includes('pricing')) return 'Pricing / Plan Comparison Grid';
  return `Semantic Content Section (${summary || `<${tag}>`})`;
}

function extractReadableSnippet(code, matchIndex, radius = 160) {
  const start = Math.max(0, matchIndex - 60);
  const end = Math.min(code.length, matchIndex + radius);
  let slice = code.slice(start, end).trim();
  // If minified single-line, format lightly around braces/semicolons for readability
  if (!slice.includes('\n') && slice.length > 100) {
    slice = slice
      .replace(/\{/g, '{\n  ')
      .replace(/;\s*/g, ';\n  ')
      .replace(/\}/g, '\n}')
      .replace(/\n\s*\n/g, '\n');
  }
  return slice.slice(0, 380).trim();
}

async function extractMotionMechanics({ siteDir, collectedScripts = [], assetInventory = null }) {
  const findings = [];
  const seenKeys = new Set();

  const patterns = [
    { kind: 'IntersectionObserver', regex: /new\s+IntersectionObserver\s*\(/ },
    { kind: 'GSAP / ScrollTrigger', regex: /\b(?:gsap\.(?:to|from|fromTo|timeline)|ScrollTrigger\.create)\s*\(/ },
    { kind: 'Lenis Smooth Scroll', regex: /new\s+Lenis\s*\(/ },
    { kind: 'Three.js / WebGL', regex: /new\s+(?:THREE\.)?(?:WebGLRenderer|ShaderMaterial|PerspectiveCamera)\s*\(/ },
    { kind: 'requestAnimationFrame Loop', regex: /\brequestAnimationFrame\s*\(/ }
  ];

  const scanText = (sourceLabel, code) => {
    if (!code || findings.length >= 10) return;
    for (const pat of patterns) {
      if (findings.length >= 10) break;
      const key = `${pat.kind}::${sourceLabel}`;
      if (seenKeys.has(key)) continue;
      const match = pat.regex.exec(code);
      if (match) {
        seenKeys.add(key);
        findings.push({
          kind: pat.kind,
          source: sourceLabel,
          snippet: extractReadableSnippet(code, match.index)
        });
      }
    }
  };

  // 1. Scan inline scripts captured from HTML
  let inlineIdx = 0;
  for (const s of collectedScripts) {
    if (s.inlineCode) {
      inlineIdx++;
      scanText(`inline-script-${inlineIdx}`, s.inlineCode);
    }
  }

  // 2. Scan captured JS files (bounded to keep export fast)
  const scriptFiles = assetInventory?.scripts || [];
  let scannedBytes = 0;
  for (const sf of scriptFiles) {
    if (findings.length >= 10 || scannedBytes > 4 * 1024 * 1024) break;
    if (sf.bytes > 1.2 * 1024 * 1024) continue;
    try {
      const abs = path.join(siteDir, sf.staticPath);
      const raw = await fsp.readFile(abs, 'utf8');
      scannedBytes += raw.length;
      scanText(sf.publicPath, raw);
    } catch {}
  }

  return findings;
}

function omitSharedComponentsFromTree(items, sharedNamesSet) {
  if (!sharedNamesSet || sharedNamesSet.size === 0) return items;
  const out = [];
  for (const item of items) {
    if (item.kind === 'component') {
      if (!sharedNamesSet.has(item.compName)) out.push(item);
    } else if (item.kind === 'wrapper') {
      const children = omitSharedComponentsFromTree(item.children, sharedNamesSet);
      if (children.length > 0) {
        out.push({ ...item, children });
      }
    }
  }
  return out;
}

function parseHexLuminance(hex) {
  if (!hex || typeof hex !== 'string') return null;
  const clean = hex.trim().replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return { r, g, b, lum: (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 };
}

function buildEffectiveDesignProfile(computedDesignSystem, cssInfo) {
  const varsMap = new Map(cssInfo.cssVars || []);
  const findVarHex = (patterns) => {
    for (const pat of patterns) {
      for (const [k, v] of varsMap.entries()) {
        if (pat.test(k)) {
          const hexM = String(v).match(/#[0-9a-f]{3,6}\b/i);
          if (hexM) return hexM[0].toLowerCase();
        }
      }
    }
    return null;
  };

  if (computedDesignSystem && computedDesignSystem.defaultTheme && computedDesignSystem.layerStack) {
    return computedDesignSystem;
  }

  // Heuristic fallback when invoked offline without live Playwright telemetry
  const bgHex =
    findVarHex([/^--(?:bg|background|ds-background-100|canvas)$/i, /--.*background/i]) ||
    cssInfo.colorRoles?.find((c) => c.roles.some((r) => /background/i.test(r)))?.hex ||
    '#000000';
  const parsedBg = parseHexLuminance(bgHex);
  const defaultTheme = parsedBg && parsedBg.lum < 0.45 ? 'Dark' : 'Light';
  const canvasBackground = parsedBg
    ? `${bgHex} (rgb(${parsedBg.r}, ${parsedBg.g}, ${parsedBg.b}))`
    : bgHex;

  const primaryHex =
    findVarHex([/^--(?:fg|foreground|ds-gray-1000|text-primary)$/i]) ||
    (defaultTheme === 'Dark' ? '#ededed' : '#171717');
  const secondaryHex =
    findVarHex([/^--(?:fg-muted|muted|ds-gray-900|text-secondary)$/i]) ||
    (defaultTheme === 'Dark' ? '#a1a1a1' : '#666666');
  const borderHex =
    findVarHex([/^--(?:border|hairline|ds-gray-alpha-400|border-subtle)$/i]) ||
    (defaultTheme === 'Dark' ? '#262626' : '#e5e5e5');
  const cardHex =
    findVarHex([/^--(?:surface|card|ds-background-200)$/i]) || bgHex;

  return {
    defaultTheme,
    canvasLuminance: parsedBg ? Number(parsedBg.lum.toFixed(3)) : 0,
    layerStack: {
      canvasBackground,
      cardSurface: cardHex,
      elevatedSurface: findVarHex([/^--(?:glass|popover|elevated)$/i]) || cardHex,
      primaryText: primaryHex,
      secondaryText: secondaryHex,
      hairlineBorder: `1px solid ${borderHex}`
    },
    shapeArchitecture: {
      containers: {
        radii: [{ value: cssInfo.borderRadii?.[0] || '0px', count: 1 }],
        borders: [{ value: `1px solid ${borderHex}`, count: 1 }],
        shadows: [{ value: 'none', count: 1 }]
      },
      buttons: {
        radii: [{ value: cssInfo.borderRadii?.find((r) => /999|50%|6px|8px/i.test(r)) || '6px', count: 1 }],
        borders: [{ value: `1px solid ${borderHex}`, count: 1 }],
        shadows: [{ value: 'none', count: 1 }]
      },
      inputs: {
        radii: [{ value: '6px', count: 1 }],
        borders: [{ value: `1px solid ${borderHex}`, count: 1 }],
        shadows: [{ value: 'none', count: 1 }]
      }
    },
    spatialLayout: {
      containerMaxWidths: [],
      gridPatterns: [],
      sectionPaddings: [],
      backdropFilters: [],
      decorativeGradients: [],
      crosshairsAndHairlines: []
    },
    typographyRoles: (cssInfo.typographyScale || []).slice(0, 5).map((t) => ({
      role: t.selector,
      fontFamily: cssInfo.fonts?.[0] || 'sans-serif',
      fontSize: t.fontSize,
      lineHeight: t.lineHeight,
      fontWeight: t.fontWeight,
      letterSpacing: t.letterSpacing
    }))
  };
}

function sanitizeDomSnippetHtml($, el, maxLines = 22) {
  if (!el || $(el).length === 0) return '';
  const $clone = $(el).first().clone();
  $clone.find('script, style, noscript, iframe').remove();
  $clone.find('*').addBack().each((_, node) => {
    const attribs = node.attribs || {};
    for (const k of Object.keys(attribs)) {
      const lk = k.toLowerCase();
      if (
        lk.startsWith('data-v-') ||
        lk.startsWith('data-n-') ||
        lk === 'nonce' ||
        lk === 'integrity' ||
        lk === 'srcset' ||
        lk.startsWith('on')
      ) {
        $(node).removeAttr(k);
        continue;
      }
      const val = String(attribs[k] || '');
      if (lk === 'style' && val.length > 140) {
        $(node).removeAttr(k);
      } else if ((lk === 'src' || lk === 'href') && val.startsWith('data:') && val.length > 80) {
        $(node).attr(k, 'data:...');
      }
    }
  });
  // Simplify long SVGs so anatomy stays compact and focused on layout
  $clone.find('svg').each((_, svgNode) => {
    if ($(svgNode).html()?.length > 220) {
      const cls = $(svgNode).attr('class') ? ` class="${$(svgNode).attr('class')}"` : '';
      const vb = $(svgNode).attr('viewBox') ? ` viewBox="${$(svgNode).attr('viewBox')}"` : '';
      $(svgNode).replaceWith(`<svg${cls}${vb} aria-hidden="true"><!-- icon --></svg>`);
    }
  });

  const raw = $.html($clone)
    .replace(/>\s+</g, '>\n<')
    .trim();
  const lines = raw.split('\n').map((l) => l.trimEnd()).filter(Boolean);
  if (lines.length <= maxLines) return lines.join('\n');
  return `${lines.slice(0, maxLines).join('\n')}\n<!-- ... (${lines.length - maxLines} lines trimmed) -->`;
}

function findMatchingCssForAnatomy($el, cssInfo) {
  const classes = String($el.attr('class') || '')
    .split(/\s+/)
    .map((c) => c.trim())
    .filter((c) => c && c.length > 2);
  const matches = [];
  const allRules = [...(cssInfo.layoutSnippets || []), ...(cssInfo.transitionRules || [])];
  for (const rule of allRules) {
    if (classes.some((c) => rule.includes(`.${c}`))) {
      matches.push(rule);
    }
    if (matches.length >= 2) break;
  }
  return matches.join('\n\n');
}

function extractSanitizedAnatomySnippets($, cssInfo) {
  const results = [];

  // 1. Navbar
  const $nav = $('header').first().length ? $('header').first() : $('nav').first();
  if ($nav.length) {
    const html = sanitizeDomSnippetHtml($, $nav, 20);
    if (html) {
      results.push({ title: 'Navbar / Sticky Header', html, css: findMatchingCssForAnatomy($nav, cssInfo) });
    }
  }

  // 2. Hero Block
  let $hero = $('[class*="hero"]').first();
  if (!$hero.length) {
    const $h1 = $('main h1, h1').first();
    if ($h1.length) {
      $hero = $h1.closest('section').length ? $h1.closest('section') : $h1.parent();
    }
  }
  if ($hero.length) {
    const html = sanitizeDomSnippetHtml($, $hero, 22);
    if (html) {
      results.push({ title: 'Hero Block', html, css: findMatchingCssForAnatomy($hero, cssInfo) });
    }
  }

  // 3. Primary Card / Grid Cell
  const $card = $('main [class*="card"], main article, main [class*="grid"] > div, main [class*="bento"] > div').first();
  if ($card.length) {
    const html = sanitizeDomSnippetHtml($, $card, 18);
    if (html) {
      results.push({ title: 'Primary Card / Grid Cell', html, css: findMatchingCssForAnatomy($card, cssInfo) });
    }
  }

  // 4. Interactive Control / Primary CTA
  const $cta = $('main a[class*="btn"], main a[class*="button"], main button, header a[class*="btn"], header button').first();
  if ($cta.length) {
    const html = sanitizeDomSnippetHtml($, $cta, 12);
    if (html) {
      results.push({ title: 'Interactive Control / Primary CTA', html, css: findMatchingCssForAnatomy($cta, cssInfo) });
    }
  }

  return results;
}

function buildSkillMarkdown({
  targetUrl,
  pageTitle,
  host,
  stack,
  cssInfo,
  components,
  imageCount,
  fontCount,
  videoCount,
  threeDCount = 0,
  scriptCount = 0,
  stylesheetCount = 0,
  assetInventory = null,
  motionMechanics = [],
  routeBlueprints = [],
  designProfile = null,
  anatomySnippets = []
}) {
  const slug = String(host || 'site')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'cloned-site';

  const profile = designProfile || buildEffectiveDesignProfile(null, cssInfo);
  const ls = profile.layerStack || {};
  const shape = profile.shapeArchitecture || {};
  const spatial = profile.spatialLayout || {};

  // Determine dominant Shape Grammar & Anti-Patterns dynamically
  const cardTopRadius = shape.containers?.radii?.[0]?.value || '0px';
  const cardTopBorder = shape.containers?.borders?.[0]?.value || 'none';
  const cardTopShadow = shape.containers?.shadows?.[0]?.value || 'none';
  const btnTopRadius = shape.buttons?.radii?.[0]?.value || '6px';
  const btnTopBorder = shape.buttons?.borders?.[0]?.value || 'none';
  const btnTopShadow = shape.buttons?.shadows?.[0]?.value || 'none';
  const inputTopRadius = shape.inputs?.radii?.[0]?.value || '6px';
  const inputTopBorder = shape.inputs?.borders?.[0]?.value || 'none';
  const inputTopShadow = shape.inputs?.shadows?.[0]?.value || 'none';

  const isSharpGrid = parseFloat(cardTopRadius) <= 2 && cardTopBorder !== 'none (0px)' && cardTopBorder !== 'none';
  const isPillBtn = btnTopRadius.includes('999') || parseFloat(btnTopRadius) >= 24;
  const shapeGrammarSummary = isSharpGrid
    ? `Flush \`${cardTopRadius}\` architectural grid cells separated by shared \`${cardTopBorder}\` hairline borders, paired with ${isPillBtn ? 'high-contrast `9999px` pill CTAs' : `\`${btnTopRadius}\` action controls`}.`
    : `Containers use \`${cardTopRadius}\` corners (${cardTopBorder !== 'none (0px)' ? `\`${cardTopBorder}\` borders` : 'borderless surfaces'}${cardTopShadow !== 'none' ? ` with elevation shadow` : ', flat elevation'}), paired with \`${btnTopRadius}\` buttons and \`${inputTopRadius}\` inputs.`;

  const antiPatterns = [];
  if (profile.defaultTheme === 'Dark') {
    antiPatterns.push(`**Do NOT invert to a light/white canvas** or use generic Tailwind \`bg-slate-900\` / \`bg-gray-900\` guesswork when the measured canvas is \`${ls.canvasBackground}\`.`);
  } else {
    antiPatterns.push(`**Do NOT default to a dark mode shell**—this site renders in \`Light\` polarity on \`${ls.canvasBackground}\`.`);
  }
  if (parseFloat(cardTopRadius) <= 2) {
    antiPatterns.push(`**Do NOT apply generic \`rounded-xl\` / \`rounded-2xl\` cards**—containers measure \`${cardTopRadius}\` with crisp architectural corners.`);
  }
  if (cardTopShadow === 'none') {
    antiPatterns.push(`**Do NOT add heavy drop shadows** (\`shadow-lg\` / \`shadow-xl\`) to structural cards; separation comes from \`${ls.hairlineBorder}\` borders and surface contrast.`);
  }

  // Color palette with usage roles
  const colorRoles = cssInfo.colorRoles?.length > 0
    ? cssInfo.colorRoles.slice(0, 24).map((c) => `- \`${c.hex}\` — used in ${c.roles.map((r) => `\`${r}\``).join(', ')}`).join('\n')
    : cssInfo.colors.length > 0
      ? cssInfo.colors.map((c) => `- \`${c}\``).join('\n')
      : '- *(Inspect `2-nextjs-app/app/globals.css` for dynamic/inline color tokens)*';

  const rootVars = cssInfo.cssVars.length > 0
    ? cssInfo.cssVars
        .slice(0, 45)
        .map(([k, v]) => `  ${k}: ${v};`)
        .join('\n')
    : '  /* Define primary tokens extracted from app/globals.css */';

  const fontLines = cssInfo.fonts.length > 0
    ? cssInfo.fonts.map((f) => `- \`${f}\``).join('\n')
    : '- System UI / sans-serif';

  const fontFaceBlock = cssInfo.fontFaces?.length > 0
    ? `### Extracted \`@font-face\` Rules\n\`\`\`css\n${cssInfo.fontFaces.slice(0, 6).join('\n\n')}\n\`\`\``
    : '*(No external `@font-face` declarations extracted; using system or CSS-imported font stack.)*';

  const typeRows = (profile.typographyRoles?.length > 0 ? profile.typographyRoles : []).map(
    (t) => `| ${t.role} | \`${t.fontFamily}\` | \`${t.fontSize}\` | \`${t.lineHeight}\` | \`${t.fontWeight}\` | \`${t.letterSpacing}\` |`
  );
  const typeScaleBlock = typeRows.length > 0
    ? `### Computed Typography & Tracking Scale\n| Role | Font Family | Size | Line Height | Weight | Letter Spacing |\n| --- | --- | --- | --- | --- | --- |\n${typeRows.join('\n')}`
    : cssInfo.typographyScale?.length > 0
      ? `### Typography Scale\n| Selector | Font Size | Line Height | Weight | Letter Spacing |\n| --- | --- | --- | --- | --- |\n${cssInfo.typographyScale
          .map((t) => `| \`${t.selector.replace(/\|/g, '\\|')}\` | \`${t.fontSize}\` | \`${t.lineHeight}\` | \`${t.fontWeight}\` | \`${t.letterSpacing}\` |`)
          .join('\n')}`
      : '';

  const maxWidthSummary = spatial.containerMaxWidths?.length > 0
    ? spatial.containerMaxWidths.map((m) => `\`${m.value}\``).join(', ')
    : 'Full-bleed / CSS-variable controlled';
  const gridSummary = spatial.gridPatterns?.length > 0
    ? spatial.gridPatterns.map((g) => `- \`${g.value}\``).join('\n')
    : '- Responsive flex/grid flow (see layout CSS snippets below)';
  const sectionPadSummary = spatial.sectionPaddings?.length > 0
    ? spatial.sectionPaddings.map((p) => `\`${p.value}\``).join(' · ')
    : 'Fluid responsive spacing';
  const decorativeItems = [
    ...(spatial.backdropFilters || []).map((b) => `- **Glass / Backdrop Blur:** \`backdrop-filter: ${b.value}\``),
    ...(spatial.decorativeGradients || []).map((g) => `- **Gradient / Hero Glow:** \`${g}\``),
    ...(spatial.crosshairsAndHairlines || []).map((c) => `- **Grid Hairline / Crosshair Detail:** \`${c}\``)
  ];
  const decorativeBlock = decorativeItems.length > 0
    ? decorativeItems.join('\n')
    : '- Clean flat surface hierarchy (minimal decorative gradients)';

  const layoutSnippetsBlock = cssInfo.layoutSnippets?.length > 0
    ? `### Extracted Layout, Glass & Surface CSS\n\`\`\`css\n${cssInfo.layoutSnippets.slice(0, 10).join('\n\n')}\n\`\`\``
    : '*(Inspect `2-nextjs-app/app/globals.css` for full layout CSS rules.)*';

  // Asset inventory lists
  const imagePaths = assetInventory?.images?.slice(0, 20) || [];
  const fontPaths = assetInventory?.fonts || [];
  const videoPaths = assetInventory?.videos || [];
  const threeDPaths = assetInventory?.threeDAndWasm || [];

  const imageListMd = imagePaths.length > 0
    ? imagePaths.map((img) => `- \`${img.publicPath}\` (${formatBytesShort(img.bytes)}) ← \`1-exact-static/${img.staticPath}\``).join('\n')
      + (imageCount > imagePaths.length ? `\n- *...and ${imageCount - imagePaths.length} more images in \`2-nextjs-app/public/images/\`*` : '')
    : '- *(No raster/SVG images extracted into `public/images/`)*';

  const fontFilesMd = fontPaths.length > 0
    ? fontPaths.map((f) => `- \`${f.publicPath}\` (${formatBytesShort(f.bytes)}) ← \`1-exact-static/${f.staticPath}\``).join('\n')
    : '- *(No local font files in `public/fonts/`)*';

  const media3dMd = [...videoPaths, ...threeDPaths].length > 0
    ? [...videoPaths, ...threeDPaths]
        .slice(0, 16)
        .map((m) => `- \`${m.publicPath}\` (${formatBytesShort(m.bytes)})`)
        .join('\n')
    : '- *(No video, Lottie, GLB/GLTF, or WASM binaries captured)*';

  const motionLibs = stack.filter((s) =>
    /Three\.js|Spline|WebGL|WebAssembly|GSAP|Lenis|Locomotive|Framer|Lottie/i.test(s)
  );
  const keyframesMd = cssInfo.keyframes?.length > 0
    ? `### Extracted \`@keyframes\` Blocks\n\`\`\`css\n${cssInfo.keyframes.slice(0, 8).join('\n\n')}\n\`\`\``
    : '*(No CSS `@keyframes` blocks found in captured stylesheets.)*';
  const easingsMd = cssInfo.easings?.length > 0
    ? `### Extracted Easing Curves & Timing Functions\n${cssInfo.easings.map((e) => `- \`${e}\``).join('\n')}`
    : '- Standard CSS transitions (`ease`, `ease-out`)';
  const transitionsMd = cssInfo.transitionRules?.length > 0
    ? `### Extracted Transition & Animation Rules\n\`\`\`css\n${cssInfo.transitionRules.slice(0, 10).join('\n\n')}\n\`\`\``
    : '';
  const jsMotionMd = motionMechanics.length > 0
    ? `### Extracted JS Scroll, Observer & 3D Setup\n${motionMechanics
        .map((m) => `#### ${m.kind} (\`${m.source}\`)\n\`\`\`js\n${m.snippet}\n\`\`\``)
        .join('\n\n')}`
    : '';

  const anatomyMd = anatomySnippets.length > 0
    ? anatomySnippets
        .map((s) => {
          const cssPart = s.css ? `\n\`\`\`css\n${s.css}\n\`\`\`` : '';
          return `### ${s.title}\n\`\`\`html\n${s.html}\n\`\`\`${cssPart}`;
        })
        .join('\n\n')
    : '*(Inspect `2-nextjs-app/components/*.tsx` for extracted JSX component structures.)*';

  const sectionBlueprints = components
    .map((c, idx) => {
      const snippetBlock = c.jsxSnippet ? `\n\`\`\`tsx\n${c.jsxSnippet}\n\`\`\`` : '';
      return `### ${idx + 1}. \`<${c.name} />\` — ${c.layoutPattern || c.summary}
- **Root Tag & Selector:** \`<${c.tag}>\` (\`${c.summary}\`)
- **Component File:** \`2-nextjs-app/components/${c.name}.tsx\`${snippetBlock}`;
    })
    .join('\n\n');

  const routesMapBlock = routeBlueprints.length > 1
    ? `\n### Captured Routes & App Router Map (${routeBlueprints.length} routes)\n| Route | Title | Static File | Next.js App Router | Components |\n| --- | --- | --- | --- | --- |\n${routeBlueprints
        .map(
          (r) =>
            `| \`${r.routePath}\` | ${String(r.title || r.routePath).replace(/\|/g, '\\|')} | \`1-exact-static/${r.staticFile}\` | \`2-nextjs-app/${r.nextPageFile}\` | ${r.components.map((c) => `\`${c.name}\``).join(', ') || 'Shared layout'} |`
        )
        .join('\n')}\n`
    : '';

  const subRouteBlueprintsBlock = routeBlueprints.length > 1
    ? '\n\n' +
      routeBlueprints
        .slice(1)
        .map((r) => {
          const compsMd = r.components.length > 0
            ? r.components
                .map((c) => {
                  const snip = c.jsxSnippet ? `\n\`\`\`tsx\n${c.jsxSnippet}\n\`\`\`` : '';
                  return `#### \`<${c.name} />\` — ${c.layoutPattern || c.summary}\n- **File:** \`2-nextjs-app/${c.fileRel}\`${snip}`;
                })
                .join('\n\n')
            : '*(Uses shared layout shell)*';
          return `### Sub-Route: \`${r.routePath}\` (${r.title || r.routePath})\n- **App Router File:** \`2-nextjs-app/${r.nextPageFile}\`\n\n${compsMd}`;
        })
        .join('\n\n')
    : '';

  const primaryType = profile.typographyRoles?.[0];
  const trackingNote = primaryType?.letterSpacing && primaryType.letterSpacing !== 'normal'
    ? `\`${primaryType.fontFamily}\` with tight heading tracking (\`${primaryType.letterSpacing}\` on H1 at \`${primaryType.fontSize}\`)`
    : `\`${cssInfo.fonts?.[0] || primaryType?.fontFamily || 'System UI'}\``;

  return `---
name: ${slug}-design-system
description: Computed architecture, surface polarity (${profile.defaultTheme}), shape grammar, spatial layout, component anatomy, and AI agent generation contract for ${pageTitle} (${targetUrl}).
---

# ${pageTitle} — Architectural Design & Motion Skill

Use this blueprint when building components, landing pages, or motion sequences modeled on **${host}** (\`${targetUrl}\`).

## 1. Architecture & Asset Map

- **Source Domain:** \`${host}\` (\`${targetUrl}\`)
- **Default Theme:** \`${profile.defaultTheme}\` (canvas luminance \`${profile.canvasLuminance}\`)
- **Detected Technologies:** ${stack.length > 0 ? stack.join(', ') : 'Semantic HTML / CSS / JavaScript'}
- **Captured Assets:** ${imageCount} images, ${fontCount} fonts, ${videoCount} videos${threeDCount > 0 ? `, ${threeDCount} 3D/WASM/Lottie` : ''}${scriptCount > 0 ? `, ${scriptCount} JS bundles` : ''}${stylesheetCount > 0 ? `, ${stylesheetCount} stylesheets` : ''}
- **Directory Mapping:**
  - \`1-exact-static/\` — Pixel-exact offline mirror (\`index.html\`, \`_assets/\`, \`_clone/manifest.json\`).
  - \`2-nextjs-app/\` — Next.js App Router scaffold (\`app/globals.css\`, \`components/*.tsx\`, \`public/images/\`, \`public/fonts/\`, \`public/videos/\`, \`public/_assets/\`).
${routesMapBlock}

### Images (\`2-nextjs-app/public/images/\` — ${imageCount} files)
${imageListMd}

### Custom Fonts (\`2-nextjs-app/public/fonts/\` — ${fontCount} files)
${fontFilesMd}

${fontFaceBlock}

### Videos, 3D & WASM Assets (${videoCount + threeDCount} files)
${media3dMd}

## 2. Computed Surface Polarity & Layer Stack

- **Default Theme:** **${profile.defaultTheme}** (\`${ls.canvasBackground}\`)

| Layer | Rendered Value (Hex / RGB) | Role |
| --- | --- | --- |
| **Canvas Background** | \`${ls.canvasBackground}\` | Root viewport & main canvas ground |
| **Card Surface** | \`${ls.cardSurface}\` | Structural cards & bento cells |
| **Elevated Surface** | \`${ls.elevatedSurface}\` | Sticky header, dialogs & popovers |
| **Primary Text** | \`${ls.primaryText}\` | Hero headlines & high-contrast copy |
| **Secondary Text** | \`${ls.secondaryText}\` | Muted descriptions, captions & metadata |
| **Hairline Border** | \`${ls.hairlineBorder}\` | Dividers, grid cell seams & outlines |

### Brand Color Palette & Roles
${colorRoles}

### Core \`:root\` CSS Variables
\`\`\`css
:root {
${rootVars}
}
\`\`\`

### Font Families
${fontLines}

${typeScaleBlock}

## 3. Geometric Shape & Border Architecture

- **Shape Grammar:** ${shapeGrammarSummary}

| Element Category | Dominant Radius | Border Treatment | Elevation / Box Shadow |
| --- | --- | --- | --- |
| **Containers / Cards / Grid Cells** | \`${cardTopRadius}\` | \`${cardTopBorder}\` | \`${cardTopShadow}\` |
| **Buttons / Pills / Badges** | \`${btnTopRadius}\` | \`${btnTopBorder}\` | \`${btnTopShadow}\` |
| **Inputs / Controls** | \`${inputTopRadius}\` | \`${inputTopBorder}\` | \`${inputTopShadow}\` |

### Anti-Patterns / Do Not
${antiPatterns.map((a) => `- ${a}`).join('\n')}

## 4. Spatial Grid, Layout Ratios & Decorative Layering

- **Container Max-Width:** ${maxWidthSummary}
- **Section Padding Rhythm:** ${sectionPadSummary}

### Grid Patterns
${gridSummary}

### Decorative CSS Layering
${decorativeBlock}

${layoutSnippetsBlock}

### Motion, Animation & Interaction Mechanics
- **Motion & 3D Stack:** ${motionLibs.length > 0 ? motionLibs.join(', ') : 'CSS transitions, transforms & scroll reveals'}

${easingsMd}

${keyframesMd}

${transitionsMd}

${jsMotionMd}

## 5. Sanitized Component Anatomy Snippets

${anatomyMd}

### Full Section Blueprint
${sectionBlueprints}${subRouteBlueprintsBlock}

## 6. Agent Generation Contract

Every downstream coding agent reading this blueprint (including via \`get_site_skill\`) MUST adhere to these exact constraints:
1. **Default Theme Polarity:** Build in **${profile.defaultTheme}** mode by default with canvas background \`${ls.canvasBackground}\`, primary text \`${ls.primaryText}\`, secondary text \`${ls.secondaryText}\`, and hairline dividers \`${ls.hairlineBorder}\`.
2. **Radius & Border Discipline:** Keep structural containers/grid cells at \`${cardTopRadius}\` (\`${cardTopBorder}\`, shadow \`${cardTopShadow}\`), buttons at \`${btnTopRadius}\`, and inputs at \`${inputTopRadius}\`. Follow every rule in Section 3's **Anti-Patterns / Do Not**.
3. **Typography & Tracking:** Use ${trackingNote} with the exact size/line-height scale in Section 2 and font files from \`2-nextjs-app/public/fonts/\`.
4. **Layout Geometry & Decoratives:** Constrain main sections to ${maxWidthSummary}, preserve the section rhythm (${sectionPadSummary}), and carry over any extracted radial/conic gradients, backdrop blur, or 1px hairline details in Section 4.
5. **Motion & Canvas Safety:** Reuse Section 4's exact \`cubic-bezier(...)\` curves and \`@keyframes\`; keep \`reactStrictMode: false\` whenever mounting Three.js or WebGL canvases.
`;
}

function buildNextReadme({ targetUrl }) {
  return `# Cloned Next.js App

Generated from **${targetUrl}** by CopyIt.

## Run Locally

\`\`\`bash
npm install
npm run dev
\`\`\`

Then open **http://localhost:3000**.

## Key Files

- \`app/layout.tsx\` — Root layout, metadata, \`globals.css\`, and pre-hydration runtime interceptor
- \`app/page.tsx\` — Home page composing all split components
- \`app/globals.css\` — Formatted \`:root\` tokens, \`@font-face\` declarations, and site styles
- \`components/\` — Split TypeScript JSX components (\`Header.tsx\`, \`Hero.tsx\`, sections, \`Footer.tsx\`)
- \`TOUR.md\` — Architecture, palette, typography, and component walkthrough
- \`CLAUDE.md\` — AI agent refactoring instructions
`;
}

/**
 * Generates the Livery-style Next.js TypeScript project inside `2-nextjs-app/`
 * (`app/`, `components/`, `public/images/`, `public/fonts/`, `TOUR.md`, `CLAUDE.md`, `README.md`)
 * plus `AGENT_INSTRUCTIONS.md` at the archive root.
 */
export async function generateFrameworkExports({
  jobDir,
  siteDir,
  targetUrl,
  hydratedHtml = '',
  pages = null,
  manifest,
  computedDesignSystem = null,
  onStatus,
  onLog
}) {
  onStatus?.('scaffolding_nextjs', 'Scaffolding clean Next.js TypeScript project (app/, components/, public/images & fonts)...');

  const nextDir = path.join(jobDir, '2-nextjs-app');
  const appDir = path.join(nextDir, 'app');
  const componentsDir = path.join(nextDir, 'components');
  await fsp.mkdir(appDir, { recursive: true });
  await fsp.mkdir(componentsDir, { recursive: true });

  const {
    localPathToPublic,
    urlToPublic,
    imageCount,
    fontCount,
    videoCount,
    threeDCount,
    scriptCount,
    stylesheetCount,
    assetInventory
  } = await organizeNextPublicAssets({
    siteDir,
    nextDir,
    manifest
  });

  const staticHtml = await fsp.readFile(path.join(siteDir, 'index.html'), 'utf8');
  const $ = cheerio.load(staticHtml, { decodeEntities: false });

  // Collect head importmaps, head shaders, and executable scripts in exact DOM order
  const importMaps = [];
  const headShaderScripts = [];
  const collectedScripts = [];
  const rawInlineModules = [];
  let nuxtConfigInline = '';
  let nuxtDataJson = '';
  let nuxtDataSrc = '';
  let nuxtEntryUrl = '';
  let skippedNextRuntime = false;
  $('head script, body script').each((_, el) => {
    const rawSrc = $(el).attr('src');
    if (rawSrc && rawSrc.includes('runtime-interceptor.js')) return;
    const src = rawSrc ? resolvePublicAssetRef(rawSrc, localPathToPublic, null, false, urlToPublic) : null;
    const type = $(el).attr('type') || '';
    const inlineCode = !src ? $(el).html() || '' : '';
    const lowerType = type.trim().toLowerCase();

    if ($(el).attr('id') === '__NUXT_DATA__' || $(el).attr('data-nuxt-data')) {
      nuxtDataJson = inlineCode || '[]';
      const rawDataSrc = $(el).attr('data-src');
      if (rawDataSrc) {
        nuxtDataSrc = resolvePublicAssetRef(rawDataSrc, localPathToPublic, null, false, urlToPublic);
      }
      return;
    }

    if (lowerType === 'importmap' && inlineCode.trim()) {
      try {
        const parsedMap = JSON.parse(inlineCode);
        if (parsedMap.imports && typeof parsedMap.imports === 'object') {
          for (const [k, v] of Object.entries(parsedMap.imports)) {
            if (typeof v === 'string') {
              const resolved = resolvePublicAssetRef(v, localPathToPublic, null, false, urlToPublic);
              parsedMap.imports[k] = resolved;
              if (k === '#entry' && resolved.includes('/_nuxt/')) {
                nuxtEntryUrl = resolved;
              }
            }
          }
        }
        importMaps.push(JSON.stringify(parsedMap));
      } catch {}
      return;
    }

    if (isShaderScriptNode(el) && $(el).closest('head').length > 0 && inlineCode.trim()) {
      headShaderScripts.push({
        id: $(el).attr('id') || undefined,
        type,
        code: inlineCode
      });
      return;
    }

    if (!src && inlineCode.includes('window.__NUXT__')) {
      nuxtConfigInline = inlineCode;
    }
    if (!src && lowerType === 'module' && (inlineCode.includes('/_nuxt/') || inlineCode.includes('#entry'))) {
      rawInlineModules.push(
        inlineCode
          .replace(/(["'`(])\.\/_assets\//g, '$1/_assets/')
          .replace(/(["'`(])\.\/_clone\//g, '$1/_clone/')
      );
    }
    if (src && src.includes('/_nuxt/') && !nuxtEntryUrl) {
      nuxtEntryUrl = src;
    }

    if (
      (src && (src.includes('/_next/static/') || src.includes('/_app/immutable/') || src.includes('/_nuxt/'))) ||
      (!src && (inlineCode.includes('/_nuxt/') || inlineCode.includes('window.__nuxt')))
    ) {
      skippedNextRuntime = true;
    }
    if (isSkippedScriptForNextApp(src, type, inlineCode)) return;
    if (src || inlineCode.trim()) {
      collectedScripts.push({ src, type, inlineCode });
    }
  });

  // When source is a Next.js app (whose _next runtime chunks are skipped in 2-nextjs-app),
  // prefer the post-scroll hydrated DOM only when static SSR HTML lacks rendered body content
  // or misses dynamically mounted <video>/media (avoiding runtime mid-animation states on SSR pages).
  let $componentDom = $;
  if (skippedNextRuntime && hydratedHtml && hydratedHtml.trim().length > 200) {
    try {
      const rewrittenHydrated = rewriteHtml({
        htmlContent: hydratedHtml,
        baseUrl: targetUrl,
        manifest,
        shimPath: './_clone/runtime-interceptor.js'
      });
      const $hydrated = cheerio.load(rewrittenHydrated, { decodeEntities: false });
      const staticMediaCount = $('body img, body video, body svg').length;
      const staticVideoCount = $('body video').length;
      const hydratedVideoCount = $hydrated('body video').length;
      const staticIsMinimalShell =
        $('body').text().trim().length < 250 &&
        $('body section, body article, body header, body main, body h1, body img, body video').length < 10;

      if (
        staticIsMinimalShell ||
        hydratedVideoCount > staticVideoCount ||
        (staticMediaCount === 0 && $hydrated('body img, body video, body svg').length > 0)
      ) {
        $componentDom = $hydrated;
      }
    } catch {
      $componentDom = $;
    }
  }

  const pageTitle = ($componentDom('head title').first().text() || $('head title').first().text() || 'Cloned Site').trim();
  const pageDescription = (
    $componentDom('head meta[name="description"]').attr('content') ||
    $('head meta[name="description"]').attr('content') ||
    ''
  ).trim();
  const htmlLang = $componentDom('html').attr('lang') || $('html').attr('lang') || 'en';
  const htmlClass = $componentDom('html').attr('class') || '';
  const bodyClass = $componentDom('body').attr('class') || '';
  const bodyStyle = parseInlineStyleObject($componentDom('body').attr('style') || '', localPathToPublic);

  const cssInfo = await buildFormattedGlobalsCss({
    $: $componentDom,
    fallbackDoc: $,
    siteDir,
    manifest,
    localPathToPublic,
    urlToPublic
  });
  await fsp.writeFile(path.join(appDir, 'globals.css'), cssInfo.globalsCss, 'utf8');

  // Collect icon/manifest links for layout head (stylesheets are consolidated in app/globals.css)
  const headLinks = [];
  $('head link[href]').each((_, el) => {
    const rel = ($(el).attr('rel') || '').toLowerCase();
    const href = resolvePublicAssetRef($(el).attr('href'), localPathToPublic);
    if (!href) return;
    if (rel.includes('icon') || rel === 'manifest') {
      headLinks.push({ rel, href });
    }
  });

  // Split body into semantic TypeScript components while keeping layout wrappers in app/page.tsx
  const capturedPagesList = Array.isArray(pages) && pages.length > 0
    ? pages
    : [{ url: targetUrl, routePath: '/', label: 'Home', title: pageTitle }];
  const capturedRouteSet = new Set(capturedPagesList.map((p) => p.routePath || '/'));
  const isMultiRoute = capturedPagesList.length > 1;

  const pageTree = extractPageTree($componentDom);
  const usedNames = new Set(['RuntimeBoot']);
  const namingState = { hasHeader: false, hasHero: false, sectionIndex: 1 };
  const components = [];
  const pageContextState = {
    needsCssPropertiesType: false,
    revealHiddenRoot: skippedNextRuntime,
    urlToPublic,
    capturedRouteSet,
    baseUrl: targetUrl
  };

  async function processTreeNode(item) {
    if (item.kind === 'wrapper') {
      const renderedChildren = [];
      for (const child of item.children) {
        const built = await processTreeNode(child);
        if (built) renderedChildren.push(built);
      }
      if (renderedChildren.length === 0) return null;
      return { kind: 'wrapper', node: item.node, children: renderedChildren };
    }

    const node = item.node;
    const compName = deriveSemanticComponentName($componentDom, node, namingState, usedNames);
    const contextState = {
      needsCssPropertiesType: false,
      needsNextLink: false,
      usesNextLink: false,
      revealHiddenRoot: skippedNextRuntime,
      urlToPublic,
      capturedRouteSet,
      baseUrl: targetUrl
    };
    const jsxBody = convertNodeToFormattedJsx($componentDom, node, localPathToPublic, 3, contextState).trimEnd();
    if (!jsxBody) return null;

    const linkImport = contextState.usesNextLink ? "import Link from 'next/link';\n" : '';
    const typeImport = contextState.needsCssPropertiesType ? "import type { CSSProperties } from 'react';\n" : '';
    const headerImports = [linkImport, typeImport].filter(Boolean).join('');
    const importSpacing = headerImports ? `${headerImports}\n` : '';
    const compSource = `'use client';

${importSpacing}export default function ${compName}() {
  return (
    <>
${jsxBody}
    </>
  );
}
`;
    await fsp.writeFile(path.join(componentsDir, `${compName}.tsx`), compSource, 'utf8');
    const summary = node.attribs?.id
      ? `#${node.attribs.id}`
      : node.attribs?.class
        ? `.${String(node.attribs.class).split(/\s+/)[0]}`
        : 'Semantic section';
    const tag = (node.name || 'div').toLowerCase();
    const jsxLines = jsxBody.split('\n').slice(0, 18);
    let jsxSnippet = jsxLines.join('\n').trim();
    if (jsxSnippet.length > 950) {
      jsxSnippet = `${jsxSnippet.slice(0, 950)}\n  {/* ... */}`;
    } else if (jsxBody.split('\n').length > 18) {
      jsxSnippet = `${jsxSnippet}\n  {/* ... */}`;
    }

    components.push({
      name: compName,
      tag,
      summary,
      layoutPattern: inferComponentLayoutPattern(compName, tag, summary, jsxBody),
      jsxSnippet
    });
    return { kind: 'component', compName };
  }

  const renderedTree = [];
  for (const rootItem of pageTree) {
    const built = await processTreeNode(rootItem);
    if (built) renderedTree.push(built);
  }

  // Fallback for pure WebGL canvas-only sites with minimal initial HTML
  if (components.length === 0) {
    const fallbackCode = `'use client';

export default function Hero() {
  return (
    <main className="copyit-webgl-shell" style={{ width: '100%', minHeight: '100vh' }} />
  );
}
`;
    await fsp.writeFile(path.join(componentsDir, 'Hero.tsx'), fallbackCode, 'utf8');
    components.push({ name: 'Hero', tag: 'main', summary: 'WebGL / dynamic JS mount shell' });
    renderedTree.push({ kind: 'component', compName: 'Hero' });
  }

  function renderPageTreeJsx(items, depth = 3) {
    const indent = '  '.repeat(depth);
    return items
      .map((item) => {
        if (item.kind === 'component') {
          return `${indent}<${item.compName} />`;
        }
        const rawTag = (item.node.name || 'div').toLowerCase();
        const attrs = serializeAttributes(item.node.attribs, rawTag, localPathToPublic, pageContextState, depth, false);
        const inner = renderPageTreeJsx(item.children, depth + 1);
        return `${indent}<${rawTag}${attrs}>\n${inner}\n${indent}</${rawTag}>`;
      })
      .join('\n');
  }

  const pkgJson = {
    name: 'cloned-nextjs-app',
    version: '1.0.0',
    private: true,
    scripts: {
      dev: 'next dev',
      build: 'next build',
      start: 'next start'
    },
    dependencies: {
      next: '^15.1.0',
      react: '^19.0.0',
      'react-dom': '^19.0.0'
    },
    devDependencies: {
      '@types/node': '^22.0.0',
      '@types/react': '^19.0.0',
      '@types/react-dom': '^19.0.0',
      typescript: '^5.7.0'
    }
  };

  const tsConfig = {
    compilerOptions: {
      target: 'ES2017',
      lib: ['dom', 'dom.iterable', 'esnext'],
      allowJs: true,
      skipLibCheck: true,
      strict: false,
      noEmit: true,
      esModuleInterop: true,
      module: 'esnext',
      moduleResolution: 'bundler',
      resolveJsonModule: true,
      isolatedModules: true,
      jsx: 'preserve',
      incremental: true,
      plugins: [{ name: 'next' }],
      paths: { '@/*': ['./*'] }
    },
    include: ['next-env.d.ts', '**/*.ts', '**/*.tsx', '.next/types/**/*.ts'],
    exclude: ['node_modules']
  };

  const nextConfig = `/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false,
  images: {
    unoptimized: true
  }
};

export default nextConfig;
`;

  const headLinkElements = headLinks
    .map((l) => `        <link rel=${JSON.stringify(l.rel)} href=${JSON.stringify(l.href)} />`)
    .join('\n');

  const importMapElements = importMaps
    .map((json) => `        <script type="importmap" dangerouslySetInnerHTML={{ __html: ${JSON.stringify(json)} }} />`)
    .join('\n');

  const headShaderElements = headShaderScripts
    .map(
      (s) =>
        `        <script${s.id ? ` id=${JSON.stringify(s.id)}` : ''} type=${JSON.stringify(s.type)} dangerouslySetInnerHTML={{ __html: ${JSON.stringify(s.code)} }} />`
    )
    .join('\n');

  const formatDataAttrs = (attribs) => {
    const attrs = [];
    for (const [k, v] of Object.entries(attribs || {})) {
      const lk = k.toLowerCase();
      if ((lk.startsWith('data-') || lk.startsWith('aria-')) && isValidJsxAttrName(lk)) {
        attrs.push(` ${lk}=${JSON.stringify(String(v ?? ''))}`);
      }
    }
    return attrs.join('');
  };

  const bodyStyleKeys = Object.keys(bodyStyle);
  const bodyHasCssVars = bodyStyleKeys.some((k) => k.startsWith('--'));
  const bodyStyleProp = bodyStyleKeys.length > 0
    ? ` style={${JSON.stringify(bodyStyle)}${bodyHasCssVars ? ' as CSSProperties' : ''}}`
    : '';
  const hasIntroLoaderInComponentDom =
    $componentDom('.app-loader, #__nuxt-loader, .preloader, .page-loader').length > 0;
  const cleanHtmlClass = hasIntroLoaderInComponentDom
    ? htmlClass
    : htmlClass.replace(/\b(?:is-loading|is-landing|lenis-stopped)\b/g, '').replace(/\s+/g, ' ').trim();
  const cleanBodyClass = hasIntroLoaderInComponentDom
    ? bodyClass
    : bodyClass.replace(/\b(?:is-loading|is-landing|lenis-stopped)\b/g, '').replace(/\s+/g, ' ').trim();
  const bodyClassProp = cleanBodyClass ? ` className=${JSON.stringify(cleanBodyClass)}` : '';
  const htmlClassProp = cleanHtmlClass ? ` className=${JSON.stringify(cleanHtmlClass)}` : '';
  const htmlDataProps = formatDataAttrs($componentDom('html').attr());
  const bodyDataProps = formatDataAttrs($componentDom('body').attr());
  const layoutReactTypes = bodyHasCssVars ? 'CSSProperties, ReactNode' : 'ReactNode';

  // Detect Nuxt SSR interactive runtime (#__nuxt + captured _nuxt entry + SSR payload)
  const isNuxtSsrRuntime =
    !isMultiRoute &&
    $('#__nuxt').length > 0 &&
    Boolean(nuxtEntryUrl) &&
    Boolean(nuxtDataJson);

  let ssrMarkupTs = '';
  let nuxtHasLoaderInSsr = false;
  if (isNuxtSsrRuntime) {
    const $ssrBody = $('body').clone();
    $ssrBody.find('script').remove();
    const ssrRawInner = ($ssrBody.html() || '')
      .replace(/(["'`(\s=])\.\/_assets\//g, '$1/_assets/')
      .replace(/(["'`(\s=])\.\/_clone\//g, '$1/_clone/');
    nuxtHasLoaderInSsr = $ssrBody.find('.app-loader, #__nuxt-loader, .preloader, .page-loader').length > 0;
    ssrMarkupTs = `// Auto-generated pristine SSR markup (preserves intro loader & framework hydration anchors)\nexport const NUXT_SSR_MARKUP = ${JSON.stringify(ssrRawInner)};\nexport const NUXT_SSR_DATA_JSON = ${JSON.stringify(nuxtDataJson)};\nexport const NUXT_SSR_DATA_SRC = ${JSON.stringify(nuxtDataSrc)};\nexport const NUXT_CONFIG_CODE = ${JSON.stringify(nuxtConfigInline)};\nexport const NUXT_ENTRY_URL = ${JSON.stringify(nuxtEntryUrl)};\nexport const NUXT_INLINE_MODULES = ${JSON.stringify(rawInlineModules)};\n`;
  }

  const prePaintHeadScript = isNuxtSsrRuntime
    ? `\n        <script dangerouslySetInnerHTML={{ __html: ${JSON.stringify(
        `matchMedia('(pointer: fine)').matches&&document.documentElement.classList.add('has-ruler');history.scrollRestoration='manual';${nuxtHasLoaderInSsr ? "document.documentElement.classList.add('is-loading');" : ''}`
      )} }} />`
    : '';

  const layoutHeadExtras = [headLinkElements, importMapElements, headShaderElements].filter(Boolean).join('\n');
  const layoutHeadBlock = `${layoutHeadExtras ? `\n${layoutHeadExtras}` : ''}${prePaintHeadScript}`;

  // Lift shared <Header /> and <Footer /> into app/layout.tsx when multi-page crawl is active
  const sharedHeaderComp = isMultiRoute ? components.find((c) => c.name === 'Header' || c.tag === 'header') : null;
  const sharedFooterComp = isMultiRoute ? components.find((c) => c.name === 'Footer' || c.tag === 'footer') : null;
  const sharedLayoutNames = new Set([sharedHeaderComp?.name, sharedFooterComp?.name].filter(Boolean));
  const homeTree = sharedLayoutNames.size > 0
    ? omitSharedComponentsFromTree(renderedTree, sharedLayoutNames)
    : renderedTree;
  const homePageComponents = components.filter((c) => !sharedLayoutNames.has(c.name));

  const sharedLayoutImports = [
    sharedHeaderComp ? `import ${sharedHeaderComp.name} from '../components/${sharedHeaderComp.name}';` : '',
    sharedFooterComp ? `import ${sharedFooterComp.name} from '../components/${sharedFooterComp.name}';` : ''
  ].filter(Boolean).join('\n');
  const sharedLayoutImportBlock = sharedLayoutImports ? `\n${sharedLayoutImports}` : '';
  const sharedHeaderTag = sharedHeaderComp ? `\n        <${sharedHeaderComp.name} />` : '';
  const sharedFooterTag = sharedFooterComp ? `\n        <${sharedFooterComp.name} />` : '';

  const layoutTsx = `import type { Metadata } from 'next';
import type { ${layoutReactTypes} } from 'react';
import Script from 'next/script';
import './globals.css';${sharedLayoutImportBlock}

export const metadata: Metadata = {
  title: ${JSON.stringify(pageTitle)},
  description: ${JSON.stringify(pageDescription)}
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang=${JSON.stringify(htmlLang)}${isNuxtSsrRuntime ? '' : htmlClassProp}${htmlDataProps} suppressHydrationWarning>
      <head>
        <Script src="/_clone/runtime-interceptor.js" strategy="beforeInteractive" />${layoutHeadBlock}
      </head>
      <body${bodyClassProp}${bodyStyleProp}${bodyDataProps} suppressHydrationWarning>${sharedHeaderTag}
        {children}${sharedFooterTag}
      </body>
    </html>
  );
}
`;

  const componentImports = homePageComponents
    .map((c) => `import ${c.name} from '../components/${c.name}';`)
    .join('\n');

  const componentRenders = renderPageTreeJsx(homeTree, 3);

  const bootScriptsPayload = collectedScripts
    .filter((s) => {
      if (hasIntroLoaderInComponentDom) return true;
      return !(s.inlineCode && /classList\.add\(\s*['"]is-loading['"]\s*\)/.test(s.inlineCode));
    })
    .map((s) => ({
      src: s.src || undefined,
      type: s.type || undefined,
      inlineCode: !s.src ? s.inlineCode : undefined
    }));

  const runtimeBootTsx = isNuxtSsrRuntime
    ? `'use client';

import { useEffect, useRef } from 'react';
import {
  NUXT_SSR_DATA_JSON,
  NUXT_SSR_DATA_SRC,
  NUXT_CONFIG_CODE,
  NUXT_ENTRY_URL,
  NUXT_INLINE_MODULES
} from '../lib/ssrMarkup';

declare global {
  interface Window {
    __COPYIT_NUXT_BOOTED__?: boolean;
  }
}

export default function RuntimeBoot() {
  const hasBootedRef = useRef(false);

  useEffect(() => {
    if (hasBootedRef.current || window.__COPYIT_NUXT_BOOTED__) return;
    hasBootedRef.current = true;
    window.__COPYIT_NUXT_BOOTED__ = true;

    if (!document.querySelector('.app-loader, #__nuxt-loader, .preloader, .page-loader')) {
      document.documentElement.classList.remove('is-loading', 'is-landing', 'lenis-stopped');
    }

    for (const img of document.querySelectorAll<HTMLImageElement>('img[data-src]')) {
      if (img.dataset.src) {
        img.src = img.dataset.src;
        img.removeAttribute('data-src');
      }
    }
    for (const el of document.querySelectorAll<HTMLElement>('[data-bg]')) {
      if (el.dataset.bg) {
        el.style.backgroundImage = \`url(\${el.dataset.bg})\`;
        el.removeAttribute('data-bg');
      }
    }

    if (NUXT_CONFIG_CODE) {
      const cfgScript = document.createElement('script');
      cfgScript.textContent = NUXT_CONFIG_CODE;
      document.body.appendChild(cfgScript);
    }

    if (!document.getElementById('__NUXT_DATA__')) {
      const payloadScript = document.createElement('script');
      payloadScript.type = 'application/json';
      payloadScript.id = '__NUXT_DATA__';
      payloadScript.setAttribute('data-nuxt-data', 'nuxt-app');
      payloadScript.setAttribute('data-ssr', 'true');
      if (NUXT_SSR_DATA_SRC) payloadScript.setAttribute('data-src', NUXT_SSR_DATA_SRC);
      payloadScript.textContent = NUXT_SSR_DATA_JSON;
      document.body.appendChild(payloadScript);
    }

    if (NUXT_INLINE_MODULES.length > 0) {
      for (const modCode of NUXT_INLINE_MODULES) {
        const modScript = document.createElement('script');
        modScript.type = 'module';
        modScript.textContent = modCode;
        document.body.appendChild(modScript);
      }
    } else if (NUXT_ENTRY_URL) {
      const entryScript = document.createElement('script');
      entryScript.type = 'module';
      entryScript.textContent = \`import(\${JSON.stringify(NUXT_ENTRY_URL)});\`;
      document.body.appendChild(entryScript);
    }
  }, []);

  return null;
}
`
    : `'use client';

import { useEffect, useRef } from 'react';

interface CapturedScriptSpec {
  src?: string;
  type?: string;
  inlineCode?: string;
}

const CAPTURED_SCRIPTS: CapturedScriptSpec[] = ${JSON.stringify(bootScriptsPayload, null, 2)};
const REVEAL_ENTRANCE_OBSERVERS = ${Boolean(skippedNextRuntime)};

function dispatchLifecycleEvents() {
  try {
    document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true, cancelable: true }));
    window.dispatchEvent(new Event('load'));
    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('resize'));
  } catch {
    // Ignore restricted dispatch errors
  }
}

export default function RuntimeBoot() {
  const hasBootedRef = useRef(false);

  useEffect(() => {
    if (hasBootedRef.current) return;
    hasBootedRef.current = true;

    let cancelled = false;
    const injectedNodes: HTMLScriptElement[] = [];
    let revealObserver: IntersectionObserver | null = null;
    let rafA = 0;
    let rafB = 0;

    const setupScrollRevealFallback = () => {
      if (!document.querySelector('.app-loader, #__nuxt-loader, .preloader, .page-loader')) {
        document.documentElement.classList.remove('is-loading', 'is-landing', 'lenis-stopped');
        document.body.classList.remove('is-loading', 'is-landing', 'lenis-stopped');
      }

      if (REVEAL_ENTRANCE_OBSERVERS) {
        const frozenNodes = document.querySelectorAll<HTMLElement>(
          '[data-reveal], .reveal-char, .reveal-word, [data-reveal-whole]'
        );
        for (const node of frozenNodes) {
          if (node.style.visibility === 'hidden') node.style.visibility = 'visible';
          const op = parseFloat(node.style.opacity || '1');
          if (!Number.isNaN(op) && op < 0.99) {
            node.style.opacity = '1';
            node.style.transform = 'none';
          }
        }
      }

      const tiles = Array.from(document.querySelectorAll<HTMLElement>('.JLSeqq_container'));
      if (tiles.length === 0) return;

      const isOnScreen = (rect: DOMRect) =>
        rect.bottom > 0 &&
        rect.top < window.innerHeight &&
        rect.right > 0 &&
        rect.left < window.innerWidth;

      const initialVisible: HTMLElement[] = [];
      const belowFold: HTMLElement[] = [];

      for (const tile of tiles) {
        const rect = tile.getBoundingClientRect();
        if (isOnScreen(rect)) {
          tile.classList.remove('JLSeqq_animatedIn');
          initialVisible.push(tile);
        } else if (REVEAL_ENTRANCE_OBSERVERS) {
          tile.classList.remove('JLSeqq_animatedIn');
          belowFold.push(tile);
        }
      }

      if (initialVisible.length > 0) {
        rafA = window.requestAnimationFrame(() => {
          rafB = window.requestAnimationFrame(() => {
            if (cancelled) return;
            for (const tile of initialVisible) {
              tile.classList.add('JLSeqq_animatedIn');
            }
          });
        });
      }

      if (belowFold.length > 0 && typeof IntersectionObserver !== 'undefined') {
        revealObserver = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) continue;
              const target = entry.target as HTMLElement;
              target.classList.add('JLSeqq_animatedIn');
              revealObserver?.unobserve(target);
            }
          },
          { threshold: 0.05, rootMargin: '0px 0px -20px 0px' }
        );
        for (const tile of belowFold) {
          revealObserver.observe(tile);
        }
      }
    };

    const loadCapturedScripts = async () => {
      for (const spec of CAPTURED_SCRIPTS) {
        if (cancelled) return;
        const scriptEl = document.createElement('script');
        if (spec.type) scriptEl.type = spec.type;

        if (spec.src) {
          scriptEl.src = spec.src;
          scriptEl.async = false;
          await new Promise<void>((resolve) => {
            scriptEl.addEventListener('load', () => resolve(), { once: true });
            scriptEl.addEventListener('error', () => resolve(), { once: true });
            document.body.appendChild(scriptEl);
            injectedNodes.push(scriptEl);
          });
        } else if (spec.inlineCode) {
          scriptEl.textContent = spec.inlineCode;
          document.body.appendChild(scriptEl);
          injectedNodes.push(scriptEl);
        }
      }

      if (!cancelled) {
        setupScrollRevealFallback();
        window.requestAnimationFrame(() => {
          if (!cancelled) dispatchLifecycleEvents();
        });
      }
    };

    void loadCapturedScripts();

    return () => {
      cancelled = true;
      if (rafA) window.cancelAnimationFrame(rafA);
      if (rafB) window.cancelAnimationFrame(rafB);
      revealObserver?.disconnect();
      for (const node of injectedNodes) {
        node.remove();
      }
    };
  }, []);

  return null;
}
`;

  const pageCssImportLine = pageContextState.needsCssPropertiesType ? "import type { CSSProperties } from 'react';\n" : '';
  const homeLinkImportLine = componentRenders.includes('<Link ') ? "import Link from 'next/link';\n" : '';

  const pageTsx = isNuxtSsrRuntime
    ? `'use client';

import { memo } from 'react';
import { NUXT_SSR_MARKUP } from '../lib/ssrMarkup';
import RuntimeBoot from '../components/RuntimeBoot';

const FrameworkSSRRoot = memo(
  function FrameworkSSRRoot() {
    return (
      <div
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: NUXT_SSR_MARKUP }}
      />
    );
  },
  () => true
);

export default function HomePage() {
  return (
    <>
      <FrameworkSSRRoot />
      <RuntimeBoot />
    </>
  );
}
`
    : `'use client';

${homeLinkImportLine}${pageCssImportLine}${componentImports ? `${componentImports}\n` : ''}import RuntimeBoot from '../components/RuntimeBoot';

export default function HomePage() {
  return (
    <>
${componentRenders}
      <RuntimeBoot />
    </>
  );
}
`;

  // Build additional Next.js App Router pages for multi-page crawls
  const routeBlueprints = [
    {
      routePath: capturedPagesList[0]?.routePath || '/',
      title: pageTitle,
      label: capturedPagesList[0]?.label || 'Home',
      staticFile: 'index.html',
      nextPageFile: 'app/page.tsx',
      components: components.map((c) => ({ ...c, fileRel: `components/${c.name}.tsx` }))
    }
  ];

  const subRouteWriteJobs = [];
  if (isMultiRoute) {
    for (const subPage of capturedPagesList.slice(1)) {
      const subStaticRel = routePathToStaticHtmlRel(subPage.routePath);
      const subSegments = routePathToAppSegments(subPage.routePath);
      if (subSegments.length === 0) continue;

      const subStaticAbs = path.join(siteDir, subStaticRel);
      let subRawHtml = subPage.htmlContent || '';
      if (fs.existsSync(subStaticAbs)) {
        subRawHtml = await fsp.readFile(subStaticAbs, 'utf8').catch(() => subRawHtml);
      }
      if (!subRawHtml || !subRawHtml.trim()) continue;

      const $sub = cheerio.load(subRawHtml, { decodeEntities: false });
      const subTitle = ($sub('head title').first().text() || subPage.title || subPage.routePath).trim();
      const subTree = extractPageTree($sub);
      const routeFolderName = subSegments.join('-');
      const subCompDir = path.join(componentsDir, routeFolderName);
      await fsp.mkdir(subCompDir, { recursive: true });

      const subUsedNames = new Set(['RuntimeBoot']);
      const subNamingState = { hasHeader: false, hasHero: false, sectionIndex: 1 };
      const subComponents = [];
      const subPageCtx = {
        needsCssPropertiesType: false,
        revealHiddenRoot: skippedNextRuntime,
        urlToPublic,
        capturedRouteSet,
        baseUrl: subPage.url || targetUrl
      };

      const processSubNode = async (item) => {
        if (item.kind === 'wrapper') {
          const kids = [];
          for (const ch of item.children) {
            const b = await processSubNode(ch);
            if (b) kids.push(b);
          }
          if (kids.length === 0) return null;
          return { kind: 'wrapper', node: item.node, children: kids };
        }

        const node = item.node;
        const rawTag = (node.name || 'div').toLowerCase();
        // Skip header/footer on sub-routes when lifted into shared app/layout.tsx
        if (sharedHeaderComp && rawTag === 'header') return null;
        if (sharedFooterComp && rawTag === 'footer') return null;

        const compName = deriveSemanticComponentName($sub, node, subNamingState, subUsedNames);
        if (sharedHeaderComp && compName === 'Header') return null;
        if (sharedFooterComp && compName === 'Footer') return null;

        const ctx = {
          needsCssPropertiesType: false,
          usesNextLink: false,
          revealHiddenRoot: skippedNextRuntime,
          urlToPublic,
          capturedRouteSet,
          baseUrl: subPage.url || targetUrl
        };
        const jsxBody = convertNodeToFormattedJsx($sub, node, localPathToPublic, 3, ctx).trimEnd();
        if (!jsxBody) return null;

        const linkImport = ctx.usesNextLink ? "import Link from 'next/link';\n" : '';
        const typeImport = ctx.needsCssPropertiesType ? "import type { CSSProperties } from 'react';\n" : '';
        const headerImports = [linkImport, typeImport].filter(Boolean).join('');
        const spacing = headerImports ? `${headerImports}\n` : '';
        const compSource = `'use client';

${spacing}export default function ${compName}() {
  return (
    <>
${jsxBody}
    </>
  );
}
`;
        await fsp.writeFile(path.join(subCompDir, `${compName}.tsx`), compSource, 'utf8');
        const summary = node.attribs?.id
          ? `#${node.attribs.id}`
          : node.attribs?.class
            ? `.${String(node.attribs.class).split(/\s+/)[0]}`
            : 'Semantic section';
        const jsxLines = jsxBody.split('\n').slice(0, 18);
        let jsxSnippet = jsxLines.join('\n').trim();
        if (jsxSnippet.length > 950) {
          jsxSnippet = `${jsxSnippet.slice(0, 950)}\n  {/* ... */}`;
        } else if (jsxBody.split('\n').length > 18) {
          jsxSnippet = `${jsxSnippet}\n  {/* ... */}`;
        }
        subComponents.push({
          name: compName,
          tag: rawTag,
          summary,
          fileRel: `components/${routeFolderName}/${compName}.tsx`,
          layoutPattern: inferComponentLayoutPattern(compName, rawTag, summary, jsxBody),
          jsxSnippet
        });
        return { kind: 'component', compName };
      };

      const subRenderedTree = [];
      for (const rootItem of subTree) {
        const built = await processSubNode(rootItem);
        if (built) subRenderedTree.push(built);
      }

      const relToRoot = '../'.repeat(subSegments.length + 1);
      const subCompImports = subComponents
        .map((c) => `import ${c.name} from '${relToRoot}components/${routeFolderName}/${c.name}';`)
        .join('\n');
      const subRenders = subRenderedTree
        .map((it) => {
          const renderSub = (item, depth = 3) => {
            const indent = '  '.repeat(depth);
            if (item.kind === 'component') return `${indent}<${item.compName} />`;
            const rt = (item.node.name || 'div').toLowerCase();
            const attrs = serializeAttributes(item.node.attribs, rt, localPathToPublic, subPageCtx, depth, false);
            const inner = item.children.map((ch) => renderSub(ch, depth + 1)).join('\n');
            return `${indent}<${rt}${attrs}>\n${inner}\n${indent}</${rt}>`;
          };
          return renderSub(it, 3);
        })
        .join('\n');

      const subCssType = subPageCtx.needsCssPropertiesType ? "import type { CSSProperties } from 'react';\n" : '';
      const subPageTsx = `'use client';

${subCssType}${subCompImports ? `${subCompImports}\n` : ''}import RuntimeBoot from '${relToRoot}components/RuntimeBoot';

export default function SubRoutePage() {
  return (
    <>
${subRenders || '      <main />'}
      <RuntimeBoot />
    </>
  );
}
`;

      const subAppDir = path.join(appDir, ...subSegments);
      await fsp.mkdir(subAppDir, { recursive: true });
      subRouteWriteJobs.push(fsp.writeFile(path.join(subAppDir, 'page.tsx'), subPageTsx, 'utf8'));

      const nextPageRel = `app/${subSegments.join('/')}/page.tsx`;
      routeBlueprints.push({
        routePath: subPage.routePath,
        title: subTitle,
        label: subPage.label || subPage.routePath,
        staticFile: subStaticRel,
        nextPageFile: nextPageRel,
        components: subComponents
      });
    }
  }

  const customElementsDts = `export {};

declare global {
  namespace JSX {
    interface IntrinsicElements {
      [elemName: \`\${string}-\${string}\`]: Record<string, any>;
    }
  }
}

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      [elemName: \`\${string}-\${string}\`]: Record<string, any>;
    }
  }
}
`;

  const stack = detectStack({ htmlContent: staticHtml, manifest, assetInventory });
  const motionMechanics = await extractMotionMechanics({ siteDir, collectedScripts, assetInventory });
  const host = (() => {
    try {
      return new URL(targetUrl).hostname.replace(/[^a-z0-9.-]/gi, '_');
    } catch {
      return 'site';
    }
  })();

  const tourMd = buildTourMarkdown({ targetUrl, stack, cssInfo, components, imageCount, fontCount });
  const claudeMd = buildClaudeMarkdown({ targetUrl, stack, components });
  const designProfile = buildEffectiveDesignProfile(computedDesignSystem, cssInfo);
  const anatomySnippets = extractSanitizedAnatomySnippets($componentDom, cssInfo);
  const skillMd = buildSkillMarkdown({
    targetUrl,
    pageTitle,
    host,
    stack,
    cssInfo,
    components,
    imageCount,
    fontCount,
    videoCount,
    threeDCount,
    scriptCount,
    stylesheetCount,
    assetInventory,
    motionMechanics,
    routeBlueprints,
    designProfile,
    anatomySnippets
  });
  const nextReadmeMd = buildNextReadme({ targetUrl });

  const rootAgentInstructions = `# CopyIt Dual-Folder Archive Guide

**Cloned Source:** ${targetUrl}

- \`1-exact-static/\` — 100% pixel-identical standalone static build (ready for \`start.bat\`, \`start.sh\`, or \`vercel --prod\`).
- \`2-nextjs-app/\` — Clean Next.js TypeScript App Router project (\`app/\`, \`components/\`, \`public/images/\`, \`public/fonts/\`).
- \`SKILL.md\` — Reusable AI Design & Motion Skill file containing extracted tokens, typography, colors, and architecture prompts.

Read [\`2-nextjs-app/TOUR.md\`](./2-nextjs-app/TOUR.md) for the design token & component tour, and [\`2-nextjs-app/CLAUDE.md\`](./2-nextjs-app/CLAUDE.md) for step-by-step AI refactoring instructions.
`;

  const instructionsPath = path.join(jobDir, 'AGENT_INSTRUCTIONS.md');
  const skillPath = path.join(jobDir, 'SKILL.md');
  const typesDir = path.join(nextDir, 'types');
  await fsp.mkdir(typesDir, { recursive: true });

  // Mirror _assets and _clone into 2-nextjs-app/public/ on disk so "Open in Editor" runs directly without unzipping
  const siteAssetsDir = path.join(siteDir, '_assets');
  const siteCloneDir = path.join(siteDir, '_clone');
  const copyJobs = [];
  if (fs.existsSync(siteAssetsDir)) {
    copyJobs.push(fsp.cp(siteAssetsDir, path.join(nextDir, 'public', '_assets'), { recursive: true }));
  }
  if (fs.existsSync(siteCloneDir)) {
    copyJobs.push(
      fsp.cp(siteCloneDir, path.join(nextDir, 'public', '_clone'), {
        recursive: true,
        filter: (src) => path.basename(src) !== 'serve.mjs'
      })
    );
  }

  const libDir = path.join(nextDir, 'lib');
  if (ssrMarkupTs) {
    await fsp.mkdir(libDir, { recursive: true });
  }

  await Promise.all([
    ...copyJobs,
    ...subRouteWriteJobs,
    ...(ssrMarkupTs ? [fsp.writeFile(path.join(libDir, 'ssrMarkup.ts'), ssrMarkupTs, 'utf8')] : []),
    fsp.writeFile(path.join(nextDir, 'package.json'), JSON.stringify(pkgJson, null, 2), 'utf8'),
    fsp.writeFile(path.join(nextDir, 'tsconfig.json'), JSON.stringify(tsConfig, null, 2), 'utf8'),
    fsp.writeFile(path.join(nextDir, 'next.config.mjs'), nextConfig, 'utf8'),
    fsp.writeFile(path.join(typesDir, 'custom-elements.d.ts'), customElementsDts, 'utf8'),
    fsp.writeFile(path.join(appDir, 'layout.tsx'), layoutTsx, 'utf8'),
    fsp.writeFile(path.join(appDir, 'page.tsx'), pageTsx, 'utf8'),
    fsp.writeFile(path.join(componentsDir, 'RuntimeBoot.tsx'), runtimeBootTsx, 'utf8'),
    fsp.writeFile(path.join(nextDir, 'TOUR.md'), tourMd, 'utf8'),
    fsp.writeFile(path.join(nextDir, 'CLAUDE.md'), claudeMd, 'utf8'),
    fsp.writeFile(path.join(nextDir, 'SKILL.md'), skillMd, 'utf8'),
    fsp.writeFile(path.join(nextDir, 'README.md'), nextReadmeMd, 'utf8'),
    fsp.writeFile(skillPath, skillMd, 'utf8'),
    fsp.writeFile(instructionsPath, rootAgentInstructions, 'utf8')
  ]);

  const capturedRoutesSummary = routeBlueprints.map((r) => ({
    routePath: r.routePath,
    title: r.title,
    label: r.label,
    staticFile: r.staticFile,
    nextPageFile: r.nextPageFile,
    componentCount: r.components.length
  }));

  onLog?.(
    `Next.js App Router scaffold ready (${capturedRoutesSummary.length} route(s), ${components.length} home TSX components, ${imageCount} images, ${fontCount} fonts, SKILL.md, TOUR.md, CLAUDE.md).`
  );

  return {
    nextDir,
    instructionsPath,
    skillPath,
    skillMarkdown: skillMd,
    componentCount: components.length,
    capturedRoutes: capturedRoutesSummary,
    title: pageTitle,
    host,
    detectedTech: stack,
    designTokens: {
      colors: cssInfo.colors,
      fonts: cssInfo.fonts,
      borderRadii: cssInfo.borderRadii,
      cssVars: cssInfo.cssVars.slice(0, 40)
    }
  };
}
