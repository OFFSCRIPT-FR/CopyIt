import fsp from 'node:fs/promises';
import path from 'node:path';

const TELEMETRY_PATTERNS = [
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
  'nr-data.net'
];

/**
 * Builds the comprehensive manifest mapping every captured asset by:
 * 1. Canonical full URL (https://...)
 * 2. Root-relative pathname + search (/assets/...)
 * 3. Relative pathname + search (assets/...)
 * Same-origin entries take priority for pathname keys to avoid CDN collisions.
 */
function buildUnifiedManifestMap(manifest, originalBaseUrl) {
  const map = {};
  let originalOrigin = '';
  try {
    originalOrigin = new URL(originalBaseUrl).origin;
  } catch {}

  const entries = Array.from(manifest.values());

  // Pass 1: register all canonical full URLs + same-origin pathname variants
  for (const entry of entries) {
    map[entry.url] = entry.localPath;
    try {
      const u = new URL(entry.url);
      if (u.search && !map[u.origin + u.pathname]) {
        map[u.origin + u.pathname] = entry.localPath;
      }
      if (u.origin === originalOrigin) {
        const pathWithQuery = u.pathname + u.search;
        const relNoSlash = pathWithQuery.replace(/^\/+/, '');
        map[pathWithQuery] = entry.localPath;
        if (relNoSlash) map[relNoSlash] = entry.localPath;
        if (u.search) {
          map[u.pathname] = map[u.pathname] || entry.localPath;
          const relPlain = u.pathname.replace(/^\/+/, '');
          if (relPlain) map[relPlain] = map[relPlain] || entry.localPath;
        }
      }
    } catch {}
  }

  // Pass 2: fill in cross-origin pathname variants only if not already claimed by same-origin
  for (const entry of entries) {
    try {
      const u = new URL(entry.url);
      if (u.origin !== originalOrigin) {
        const pathWithQuery = u.pathname + u.search;
        const relNoSlash = pathWithQuery.replace(/^\/+/, '');
        if (!map[pathWithQuery]) map[pathWithQuery] = entry.localPath;
        if (relNoSlash && !map[relNoSlash]) map[relNoSlash] = entry.localPath;
        if (u.search) {
          if (!map[u.pathname]) map[u.pathname] = entry.localPath;
          const relPlain = u.pathname.replace(/^\/+/, '');
          if (relPlain && !map[relPlain]) map[relPlain] = entry.localPath;
        }
      }
    } catch {}
  }

  return map;
}

/**
 * Generates shared resolver & fetch/XHR/Worker shim logic used by both the window
 * (`_clone/runtime-interceptor.js`) and Web Workers (`_clone/worker-shim.js` / `.mjs`),
 * plus writes `_clone/manifest.json`.
 */
export async function writeRuntimeShim({ siteDir, originalBaseUrl, manifest }) {
  const cloneDir = path.join(siteDir, '_clone');
  await fsp.mkdir(cloneDir, { recursive: true });

  const urlMap = buildUnifiedManifestMap(manifest, originalBaseUrl);
  const manifestJson = JSON.stringify(urlMap, null, 2);

  const hostProtocols = {};
  const hostOrigins = {};
  const localPathToUrl = {};
  let parsedOrigin = '';
  try {
    const baseParsed = new URL(originalBaseUrl);
    parsedOrigin = baseParsed.origin;
    hostProtocols[baseParsed.hostname] = baseParsed.protocol;
    hostOrigins[baseParsed.hostname] = baseParsed.origin;
  } catch {}
  for (const entry of manifest.values()) {
    if (entry.localPath && entry.url) {
      localPathToUrl[entry.localPath] = entry.url;
    }
    try {
      const u = new URL(entry.url);
      if (u.hostname && !hostProtocols[u.hostname]) {
        hostProtocols[u.hostname] = u.protocol;
      }
      if (u.hostname && !hostOrigins[u.hostname]) {
        hostOrigins[u.hostname] = u.origin;
      }
    } catch {}
  }

  const originMapJson = JSON.stringify(
    {
      baseUrl: originalBaseUrl,
      origin: parsedOrigin,
      hostProtocols,
      hostOrigins,
      localPathToUrl
    },
    null,
    2
  );

  await Promise.all([
    fsp.writeFile(path.join(cloneDir, 'manifest.json'), manifestJson, 'utf8'),
    fsp.writeFile(path.join(cloneDir, 'origin-map.json'), originMapJson, 'utf8')
  ]);

  const serializedMap = JSON.stringify(urlMap).replace(/<\/script/gi, '<\\/script');
  const serializedBase = JSON.stringify(originalBaseUrl);
  const serializedTelemetry = JSON.stringify(TELEMETRY_PATTERNS);

  const sharedCore = `
  var ORIGINAL_BASE_URL = ${serializedBase};
  var ORIGINAL_ORIGIN = new URL(ORIGINAL_BASE_URL).origin;
  var MANIFEST = ${serializedMap};
  var TELEMETRY_PATTERNS = ${serializedTelemetry};

  function isTelemetryUrl(url) {
    if (!url || typeof url !== 'string') return false;
    var lower = url.toLowerCase();
    for (var i = 0; i < TELEMETRY_PATTERNS.length; i++) {
      if (lower.indexOf(TELEMETRY_PATTERNS[i]) !== -1) return true;
    }
    return false;
  }

  function toCloneUrl(localPath, rootUrl) {
    var clean = String(localPath).replace(/^\\.\\//, '').replace(/^\\//, '');
    if (rootUrl && /^https?:\\/\\//i.test(rootUrl)) {
      return new URL(clean, rootUrl).toString();
    }
    return '/' + clean;
  }

  function resolveAbsoluteOriginRoot(scope) {
    if (scope && typeof scope.__COPYIT_BASE__ === 'string' && /^https?:\\/\\//i.test(scope.__COPYIT_BASE__)) {
      return scope.__COPYIT_BASE__;
    }
    try {
      if (scope && scope.location && typeof scope.location.href === 'string') {
        var href = scope.location.href;
        if (href.indexOf('blob:') === 0) {
          href = href.slice(5);
        }
        if (/^https?:\\/\\//i.test(href)) {
          return new URL(href).origin + '/';
        }
      }
    } catch (_) {}
    return 'http://127.0.0.1/';
  }

  function ensureWorkerAbsoluteUrl(urlOrPath, rootUrl) {
    if (!urlOrPath || typeof urlOrPath !== 'string') return urlOrPath;
    if (/^(https?:|data:|blob:)/i.test(urlOrPath)) return urlOrPath;
    if (rootUrl && /^https?:\\/\\//i.test(rootUrl)) {
      try {
        return new URL(urlOrPath, rootUrl).toString();
      } catch (_) {}
    }
    return urlOrPath;
  }

  function createResolver(rootUrl) {
    return function resolveMappedUrl(rawInput) {
      if (!rawInput || typeof rawInput !== 'string') return rawInput;
      var trimmed = rawInput.trim();
      if (!trimmed) return rawInput;

      var lower = trimmed.toLowerCase();
      if (
        lower.indexOf('data:') === 0 ||
        lower.indexOf('blob:') === 0 ||
        lower.indexOf('javascript:') === 0 ||
        lower.indexOf('#') === 0
      ) {
        return rawInput;
      }

      // Already pointing into _assets/ or _clone/ (use lastIndexOf to collapse nested Vite relative _assets/.../_assets/...)
      var assetsIdx = trimmed.lastIndexOf('_assets/');
      if (assetsIdx !== -1) {
        return toCloneUrl(trimmed.slice(assetsIdx), rootUrl);
      }
      var cloneIdx = trimmed.lastIndexOf('_clone/');
      if (cloneIdx !== -1) {
        return toCloneUrl(trimmed.slice(cloneIdx), rootUrl);
      }

      var candidates = [];

      // 1. Direct exact string / relative key lookup (/assets/... or assets/...)
      var noHashRaw = trimmed.split('#')[0];
      candidates.push(noHashRaw);
      if (noHashRaw.charAt(0) !== '/' && noHashRaw.indexOf('http') !== 0) {
        candidates.push('/' + noHashRaw.replace(/^\\.\\//, ''));
        candidates.push(noHashRaw.replace(/^\\.\\//, ''));
      }

      // 2. Resolve against ORIGINAL_BASE_URL / ORIGINAL_ORIGIN (exact first, then query-stripped fallback)
      try {
        var uOrig = new URL(trimmed, ORIGINAL_BASE_URL);
        uOrig.hash = '';
        candidates.push(uOrig.toString());
        candidates.push(uOrig.pathname + uOrig.search);
        candidates.push((uOrig.pathname + uOrig.search).replace(/^\\/+/, ''));
        if (uOrig.search) {
          candidates.push(uOrig.origin + uOrig.pathname);
          candidates.push(uOrig.pathname);
          candidates.push(uOrig.pathname.replace(/^\\/+/, ''));
        }
      } catch (_) {}

      // 3. Resolve against current runtime location (handles concatenated localhost/paths)
      try {
        var locHref = typeof self !== 'undefined' && self.location ? self.location.href : rootUrl;
        if (locHref.indexOf('blob:') !== 0) {
          var uLoc = new URL(trimmed, locHref);
          uLoc.hash = '';
          candidates.push(uLoc.toString());
          var cloneRootObj = new URL(rootUrl);
          if (uLoc.origin === cloneRootObj.origin) {
            var relPath = uLoc.pathname;
            if (cloneRootObj.pathname !== '/' && relPath.indexOf(cloneRootObj.pathname) === 0) {
              relPath = '/' + relPath.slice(cloneRootObj.pathname.length);
            }
            candidates.push(ORIGINAL_ORIGIN + relPath + uLoc.search);
            candidates.push(relPath + uLoc.search);
            candidates.push((relPath + uLoc.search).replace(/^\\/+/, ''));
          }
        }
      } catch (_) {}

      for (var i = 0; i < candidates.length; i++) {
        var hit = MANIFEST[candidates[i]];
        if (hit) {
          return toCloneUrl(hit, rootUrl);
        }
      }

      return rawInput;
    };
  }

  function installNetworkShims(scope, rootUrl, resolveMappedUrl) {
    // Wrap fetch() with manifest lookup + safe 200 OK fallback for offline telemetry/external failures
    var nativeFetch = scope.fetch;
    if (nativeFetch) {
      scope.fetch = function (input, init) {
        var rawUrl = '';
        try {
          if (typeof input === 'string' || input instanceof URL) {
            rawUrl = String(input);
            if (isTelemetryUrl(rawUrl)) {
              return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
            }
            var mapped = resolveMappedUrl(rawUrl);
            mapped = ensureWorkerAbsoluteUrl(mapped, rootUrl);
            if (mapped !== rawUrl) input = mapped;
          } else if (input && typeof input === 'object' && typeof input.url === 'string') {
            rawUrl = input.url;
            if (isTelemetryUrl(rawUrl)) {
              return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
            }
            var mappedReqUrl = ensureWorkerAbsoluteUrl(resolveMappedUrl(rawUrl), rootUrl);
            if (mappedReqUrl !== rawUrl) {
              input = new Request(mappedReqUrl, input);
            }
          }
        } catch (_) {}

        return nativeFetch.call(this, input, init).catch(function (err) {
          if (isTelemetryUrl(rawUrl) || (rawUrl && rawUrl.indexOf(rootUrl) !== 0)) {
            if (scope.console && scope.console.warn) {
              scope.console.warn('[CopyIt] Offline empty 200 fallback for:', rawUrl || '(request)');
            }
            return new Response('', { status: 200 });
          }
          throw err;
        });
      };
    }

    // Wrap XMLHttpRequest (used heavily by Three.js FileLoader, GLTFLoader, and custom WebGL engines)
    if (scope.XMLHttpRequest) {
      var nativeXhrOpen = scope.XMLHttpRequest.prototype.open;
      var nativeXhrSend = scope.XMLHttpRequest.prototype.send;

      scope.XMLHttpRequest.prototype.open = function (method, url) {
        this.__copyitTelemetry = false;
        try {
          if (typeof url === 'string' || url instanceof URL) {
            var raw = String(url);
            if (isTelemetryUrl(raw)) {
              this.__copyitTelemetry = true;
              var tArgs = Array.prototype.slice.call(arguments);
              tArgs[0] = 'GET';
              tArgs[1] = 'data:application/json,{}';
              return nativeXhrOpen.apply(this, tArgs);
            }
            var mapped = ensureWorkerAbsoluteUrl(resolveMappedUrl(raw), rootUrl);
            var args = Array.prototype.slice.call(arguments);
            args[1] = mapped;
            return nativeXhrOpen.apply(this, args);
          }
        } catch (_) {}
        return nativeXhrOpen.apply(this, arguments);
      };

      scope.XMLHttpRequest.prototype.send = function () {
        if (this.__copyitTelemetry) {
          return nativeXhrSend.call(this);
        }
        return nativeXhrSend.apply(this, arguments);
      };
    }
  }
`;

  // Classic worker shim (loaded via importScripts)
  const workerClassicShim = `/* CopyIt Classic Worker Offline Interceptor */
(function (scope) {
  if (scope.__COPYIT_WORKER_SHIM__) return;
  scope.__COPYIT_WORKER_SHIM__ = true;
  ${sharedCore}
  var rootUrl = resolveAbsoluteOriginRoot(scope);
  scope.__COPYIT_BASE__ = rootUrl;
  var resolveMappedUrl = createResolver(rootUrl);
  scope.__COPYIT_RESOLVE__ = resolveMappedUrl;
  installNetworkShims(scope, rootUrl, resolveMappedUrl);

  if (typeof scope.importScripts === 'function') {
    var nativeImportScripts = scope.importScripts;
    scope.importScripts = function () {
      var mappedArgs = [];
      for (var i = 0; i < arguments.length; i++) {
        var resolved = resolveMappedUrl(String(arguments[i]));
        mappedArgs.push(ensureWorkerAbsoluteUrl(resolved, rootUrl));
      }
      return nativeImportScripts.apply(scope, mappedArgs);
    };
  }
})(self);
`;

  // ES Module worker shim (loaded via static import before worker entrypoint)
  const workerModuleShim = `/* CopyIt Module Worker Offline Interceptor */
const scope = self;
if (!scope.__COPYIT_WORKER_SHIM__) {
  scope.__COPYIT_WORKER_SHIM__ = true;
  ${sharedCore}
  const rootUrl = new URL('../', import.meta.url).toString();
  scope.__COPYIT_BASE__ = rootUrl;
  const resolveMappedUrl = createResolver(rootUrl);
  scope.__COPYIT_RESOLVE__ = resolveMappedUrl;
  installNetworkShims(scope, rootUrl, resolveMappedUrl);
}
`;

  // Main window runtime interceptor
  const windowShimSource = `/* CopyIt Offline Runtime Interceptor */
(function () {
  if (window.__COPYIT_SHIM_ACTIVE__) return;
  window.__COPYIT_SHIM_ACTIVE__ = true;

  ${sharedCore}

  // Anchor permanently to the root of the cloned site regardless of SPA pushState route changes
  var CLONE_ROOT_URL = (function () {
    try {
      if (document.currentScript && document.currentScript.src) {
        return new URL('../', document.currentScript.src).toString();
      }
    } catch (_) {}
    return new URL('./', window.location.href).toString();
  })();

  window.__COPYIT_BASE__ = CLONE_ROOT_URL;
  window.__COPYIT_ORIGINAL_BASE__ = ORIGINAL_BASE_URL;
  window.__COPYIT_MANIFEST__ = MANIFEST;

  // Build reverse lookup (local _assets/... path -> original root-relative or absolute URL)
  // so Turbopack/Webpack getAttribute("src") / getAttribute("href") resolves chunk IDs cleanly
  var REVERSE_MANIFEST = {};
  (function () {
    var keys = Object.keys(MANIFEST);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k.indexOf('http://') !== 0 && k.indexOf('https://') !== 0) continue;
      var localRel = String(MANIFEST[k]).replace(/^\\.\\//, '').replace(/^\\//, '');
      if (!REVERSE_MANIFEST[localRel]) {
        REVERSE_MANIFEST[localRel] = k.indexOf(ORIGINAL_ORIGIN) === 0
          ? (k.slice(ORIGINAL_ORIGIN.length) || '/')
          : k;
      }
    }
  })();

  var resolveMappedUrl = createResolver(CLONE_ROOT_URL);
  window.__COPYIT_RESOLVE__ = resolveMappedUrl;

  installNetworkShims(window, CLONE_ROOT_URL, resolveMappedUrl);

  // Intercept window.Worker so both remote/relative workers AND blob: workers run with offline shims
  var NativeWorker = window.Worker;
  if (NativeWorker) {
    window.Worker = function (scriptURL, options) {
      var rawScript = (typeof scriptURL === 'string' || scriptURL instanceof URL) ? String(scriptURL) : scriptURL;
      var resolvedScript = typeof rawScript === 'string' ? resolveMappedUrl(rawScript) : rawScript;
      var isModule = Boolean(options && options.type === 'module');

      if (typeof resolvedScript === 'string') {
        try {
          var shimUrl = toCloneUrl(isModule ? '_clone/worker-shim.mjs' : '_clone/worker-shim.js', CLONE_ROOT_URL);
          var bootCode = isModule
            ? 'import ' + JSON.stringify(shimUrl) + ';\\nimport ' + JSON.stringify(resolvedScript) + ';'
            : 'self.__COPYIT_BASE__ = ' + JSON.stringify(CLONE_ROOT_URL) + ';\\nimportScripts(' + JSON.stringify(shimUrl) + ');\\nimportScripts(' + JSON.stringify(resolvedScript) + ');';
          var bootBlob = new Blob([bootCode], { type: 'application/javascript' });
          var bootUrl = URL.createObjectURL(bootBlob);
          var w = new NativeWorker(bootUrl, options);
          setTimeout(function () { try { URL.revokeObjectURL(bootUrl); } catch (_) {} }, 15000);
          return w;
        } catch (_) {}
      }

      return new NativeWorker(resolvedScript, options);
    };
    window.Worker.prototype = NativeWorker.prototype;
  }

  // Intercept FontFace() dynamic CSS font loading
  var NativeFontFace = window.FontFace;
  if (NativeFontFace) {
    window.FontFace = function (family, source, descriptors) {
      if (typeof source === 'string') {
        source = source.replace(/url\\((['"]?)([^'"\\)]+)\\1\\)/gi, function (_, q, url) {
          return 'url(' + q + resolveMappedUrl(url) + q + ')';
        });
      }
      return new NativeFontFace(family, source, descriptors);
    };
    window.FontFace.prototype = NativeFontFace.prototype;
  }

  // Intercept dynamic src/href property assignments on DOM elements (stub telemetry scripts safely)
  function wrapSrcProperty(proto, propName, isScriptOrLink) {
    if (!proto) return;
    var desc = Object.getOwnPropertyDescriptor(proto, propName);
    if (!desc || !desc.set || !desc.get) return;
    Object.defineProperty(proto, propName, {
      configurable: true,
      enumerable: desc.enumerable,
      get: function () {
        return desc.get.call(this);
      },
      set: function (val) {
        if (typeof val === 'string') {
          if (isScriptOrLink && isTelemetryUrl(val)) {
            return desc.set.call(this, 'data:text/javascript,');
          }
          val = resolveMappedUrl(val);
        }
        return desc.set.call(this, val);
      }
    });
  }

  wrapSrcProperty(HTMLImageElement.prototype, 'src', false);
  wrapSrcProperty(HTMLMediaElement.prototype, 'src', false);
  wrapSrcProperty(HTMLSourceElement.prototype, 'src', false);
  wrapSrcProperty(HTMLScriptElement.prototype, 'src', true);
  wrapSrcProperty(HTMLLinkElement.prototype, 'href', true);

  // Restore original root-relative/canonical src/href when Turbopack/Webpack calls getAttribute()
  var nativeGetAttribute = Element.prototype.getAttribute;
  if (nativeGetAttribute) {
    Element.prototype.getAttribute = function (name) {
      var val = nativeGetAttribute.call(this, name);
      try {
        if (typeof val === 'string' && typeof name === 'string') {
          var attr = name.toLowerCase();
          var tag = this.tagName ? this.tagName.toLowerCase() : '';
          if ((tag === 'script' && attr === 'src') || (tag === 'link' && attr === 'href')) {
            var assetsIdx = val.lastIndexOf('_assets/');
            if (assetsIdx !== -1) {
              var localRel = val.slice(assetsIdx).split(/[?#]/)[0];
              if (REVERSE_MANIFEST[localRel]) {
                return REVERSE_MANIFEST[localRel];
              }
              return val.slice(assetsIdx).replace(/^_assets\\/[^/]+/, '');
            }
          }
        }
      } catch (_) {}
      return val;
    };
  }

  function rewriteCssUrls(css) {
    if (!css || typeof css !== 'string' || css.indexOf('url(') === -1) return css;
    return css.replace(/url\\((['"]?)([^'"\\)]+)\\1\\)/gi, function (_, q, u) {
      return 'url(' + q + resolveMappedUrl(u) + q + ')';
    });
  }

  // Intercept Element.prototype.setAttribute for React/Next.js/Vite dynamic <link>/<script>/<img>/style creation
  var nativeSetAttribute = Element.prototype.setAttribute;
  if (nativeSetAttribute) {
    Element.prototype.setAttribute = function (name, value) {
      try {
        if (typeof name === 'string' && typeof value === 'string') {
          var attr = name.toLowerCase();
          var tag = this.tagName ? this.tagName.toLowerCase() : '';
          if ((tag === 'script' || tag === 'link') && (attr === 'src' || attr === 'href') && isTelemetryUrl(value)) {
            value = 'data:text/javascript,';
          } else if (attr === 'src' || attr === 'poster' || (attr === 'href' && tag !== 'a')) {
            value = resolveMappedUrl(value);
          } else if (attr === 'style') {
            value = rewriteCssUrls(value);
          } else if (attr === 'srcset' || attr === 'imagesrcset') {
            value = value.split(',').map(function (entry) {
              var parts = entry.trim().split(/\\s+/);
              if (parts[0]) parts[0] = resolveMappedUrl(parts[0]);
              return parts.join(' ');
            }).join(', ');
          }
        }
      } catch (_) {}
      return nativeSetAttribute.call(this, name, value);
    };
  }

  if (typeof CSSStyleDeclaration !== 'undefined' && CSSStyleDeclaration.prototype) {
    var nativeSetProperty = CSSStyleDeclaration.prototype.setProperty;
    if (nativeSetProperty) {
      CSSStyleDeclaration.prototype.setProperty = function (prop, val, priority) {
        if (typeof val === 'string') val = rewriteCssUrls(val);
        return nativeSetProperty.call(this, prop, val, priority);
      };
    }
    var cssTextDesc = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, 'cssText');
    if (cssTextDesc && cssTextDesc.set && cssTextDesc.get) {
      Object.defineProperty(CSSStyleDeclaration.prototype, 'cssText', {
        configurable: true,
        enumerable: cssTextDesc.enumerable,
        get: function () { return cssTextDesc.get.call(this); },
        set: function (val) { return cssTextDesc.set.call(this, rewriteCssUrls(val)); }
      });
    }
    [['backgroundImage', 'background-image'], ['background', 'background']].forEach(function (pair) {
      var camel = pair[0];
      var kebab = pair[1];
      var existing = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, camel);
      Object.defineProperty(CSSStyleDeclaration.prototype, camel, {
        configurable: true,
        enumerable: true,
        get: function () {
          return existing && existing.get ? existing.get.call(this) : this.getPropertyValue(kebab);
        },
        set: function (val) {
          var next = typeof val === 'string' ? rewriteCssUrls(val) : val;
          if (existing && existing.set) return existing.set.call(this, next);
          return nativeSetProperty.call(this, kebab, next);
        }
      });
    });
  }

  var textContentDesc = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
  if (textContentDesc && textContentDesc.set && textContentDesc.get) {
    Object.defineProperty(Node.prototype, 'textContent', {
      configurable: true,
      enumerable: textContentDesc.enumerable,
      get: function () { return textContentDesc.get.call(this); },
      set: function (val) {
        if (typeof val === 'string' && this && this.nodeType === 1 && this.tagName === 'STYLE') {
          val = rewriteCssUrls(val);
        }
        return textContentDesc.set.call(this, val);
      }
    });
  }

  // Guard history.pushState / replaceState so cross-origin URLs normalize cleanly without breaking assets
  var cloneRootPathname = new URL(CLONE_ROOT_URL).pathname.replace(/\\/+$/, '');
  function wrapHistory(fnName) {
    var orig = history[fnName];
    if (!orig) return;
    history[fnName] = function (state, title, url) {
      try {
        if (typeof url === 'string' && url.indexOf(ORIGINAL_ORIGIN) === 0) {
          url = url.slice(ORIGINAL_ORIGIN.length) || '/';
        }
        if (typeof url === 'string' && url.charAt(0) === '/' && cloneRootPathname && url.indexOf(cloneRootPathname + '/') !== 0) {
          url = cloneRootPathname + url;
        }
        return orig.call(this, state, title, url);
      } catch (_) {
        return undefined;
      }
    };
  }
  wrapHistory('pushState');
  wrapHistory('replaceState');
})();
`;

  await Promise.all([
    fsp.writeFile(path.join(cloneDir, 'worker-shim.js'), workerClassicShim, 'utf8'),
    fsp.writeFile(path.join(cloneDir, 'worker-shim.mjs'), workerModuleShim, 'utf8'),
    fsp.writeFile(path.join(cloneDir, 'runtime-interceptor.js'), windowShimSource, 'utf8')
  ]);

  return './_clone/runtime-interceptor.js';
}
