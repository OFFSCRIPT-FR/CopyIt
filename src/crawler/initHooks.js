/**
 * Browser-side script injected before any page scripts execute.
 * Passively records dynamically requested URLs (Workers, fetch, XHR, FontFace,
 * Image/Audio/Script src) without breaking page behavior so post-scroll
 * discovery captures shaders, WebGL bins, fonts, and worker scripts.
 */
export const INIT_TRACKING_SCRIPT = `
(() => {
  if (window.__COPYIT_HOOKED__) return;
  window.__COPYIT_HOOKED__ = true;

  const discovered = new Set();
  window.__COPYIT_DISCOVERED_URLS__ = discovered;

  const record = (raw) => {
    if (!raw || typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:') || trimmed.startsWith('javascript:')) return;
    try {
      discovered.add(new URL(trimmed, window.location.href).toString());
    } catch {}
  };

  // Hide webdriver flag lightly for smoother rendering on bot-sensitive CDNs
  try {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  } catch {}

  const OriginalWorker = window.Worker;
  if (OriginalWorker) {
    window.Worker = function(scriptURL, options) {
      if (typeof scriptURL === 'string' || scriptURL instanceof URL) {
        record(String(scriptURL));
      }
      return new OriginalWorker(scriptURL, options);
    };
    window.Worker.prototype = OriginalWorker.prototype;
  }

  const originalFetch = window.fetch;
  if (originalFetch) {
    window.fetch = function(input, init) {
      if (typeof input === 'string' || input instanceof URL) {
        record(String(input));
      } else if (input && typeof input.url === 'string') {
        record(input.url);
      }
      return originalFetch.apply(this, arguments);
    };
  }

  const originalXhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url) {
    if (typeof url === 'string' || url instanceof URL) {
      record(String(url));
    }
    return originalXhrOpen.apply(this, arguments);
  };

  const OriginalFontFace = window.FontFace;
  if (OriginalFontFace) {
    window.FontFace = function(family, source, descriptors) {
      if (typeof source === 'string') {
        const matches = source.match(/url\\((['"]?)([^'"\\)]+)\\1\\)/gi);
        if (matches) {
          for (const m of matches) {
            const inner = m.replace(/^url\\((['"]?)/i, '').replace(/(['"]?)\\)$/, '');
            record(inner);
          }
        }
      }
      return new OriginalFontFace(family, source, descriptors);
    };
    window.FontFace.prototype = OriginalFontFace.prototype;
  }

  // Track dynamic Image / Audio src assignments (common in WebGL texture & sound engines)
  function trackSrcSetter(proto) {
    if (!proto) return;
    const desc = Object.getOwnPropertyDescriptor(proto, 'src');
    if (!desc || !desc.set || !desc.get) return;
    Object.defineProperty(proto, 'src', {
      configurable: true,
      enumerable: desc.enumerable,
      get() { return desc.get.call(this); },
      set(val) {
        if (typeof val === 'string') record(val);
        return desc.set.call(this, val);
      }
    });
  }
  trackSrcSetter(HTMLImageElement.prototype);
  trackSrcSetter(HTMLAudioElement.prototype);
})();
`;
