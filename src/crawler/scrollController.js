/**
 * Waits for network activity to settle within a bounded window so WebSockets
 * or analytics heartbeats never stall the capture pipeline forever.
 */
export async function waitForNetworkSettle(getPendingCount, { quietMs = 1200, maxWaitMs = 12000 } = {}) {
  const start = Date.now();
  let quietSince = getPendingCount() === 0 ? Date.now() : null;

  while (Date.now() - start < maxWaitMs) {
    const pending = getPendingCount();
    if (pending === 0) {
      if (!quietSince) quietSince = Date.now();
      if (Date.now() - quietSince >= quietMs) {
        return;
      }
    } else {
      quietSince = null;
    }
    await sleep(200);
  }
}

/**
 * Performs a fine-grained 200px scroll pass across both `window` and custom scrollable
 * containers (Lenis, Locomotive Scroll, overflow-y wrappers) so every IntersectionObserver,
 * GSAP ScrollTrigger axis, and lazy-loaded section triggers reliably.
 */
export async function performScrollPass(page, getPendingCount, { stepDelayMs = 450, onLog } = {}) {
  try {
    await page.evaluate(() => document.fonts?.ready);
  } catch {
    // Ignore font readiness errors
  }

  const metrics = await page.evaluate(() => {
    const docHeight = Math.max(
      document.body?.scrollHeight || 0,
      document.documentElement?.scrollHeight || 0
    );
    return { docHeight };
  });

  const stepSize = 200;
  const maxSteps = 160; // Up to 32,000px vertical travel in 200px steps
  let currentY = 0;
  let stepCount = 0;

  onLog?.(`Starting 200px scroll pass (docHeight: ${metrics.docHeight}px)`);

  while (stepCount < maxSteps) {
    stepCount++;
    currentY += stepSize;

    const reachedEnd = await page.evaluate(
      ({ targetY, deltaY }) => {
        window.scrollTo({ top: targetY, behavior: 'smooth' });
        window.dispatchEvent(new WheelEvent('wheel', { deltaY, deltaMode: 0, bubbles: true, cancelable: true }));
        window.dispatchEvent(new Event('scroll', { bubbles: true }));

        // Also scroll any inner smooth-scroll containers and check if any still have remaining travel
        let innerPending = false;
        const containers = document.querySelectorAll('main, [data-scroll-container], .lenis, #smooth-wrapper, div');
        for (const el of containers) {
          if (el.scrollHeight > el.clientHeight + 80) {
            const style = getComputedStyle(el);
            if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
              el.scrollTop = Math.min(el.scrollHeight, el.scrollTop + deltaY);
              el.dispatchEvent(new Event('scroll', { bubbles: true }));
              if (el.scrollTop + el.clientHeight < el.scrollHeight - 10) {
                innerPending = true;
              }
            }
          }
        }

        const latestHeight = Math.max(
          document.body?.scrollHeight || 0,
          document.documentElement?.scrollHeight || 0
        );
        const windowAtEnd = window.scrollY + window.innerHeight >= latestHeight - 10;
        return windowAtEnd && !innerPending;
      },
      { targetY: currentY, deltaY: stepSize }
    );

    await sleep(stepDelayMs);

    if (getPendingCount() > 0) {
      await waitForNetworkSettle(getPendingCount, { quietMs: 500, maxWaitMs: 3000 });
    }

    if (reachedEnd) {
      break;
    }
  }

  // Return cleanly to top before hover sweep (reset both window and inner scroll containers)
  await page.evaluate(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    window.dispatchEvent(new Event('scroll', { bubbles: true }));
    const containers = document.querySelectorAll('main, [data-scroll-container], .lenis, #smooth-wrapper, div');
    for (const el of containers) {
      if (el.scrollTop > 0) {
        const style = getComputedStyle(el);
        if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
          el.scrollTop = 0;
          el.dispatchEvent(new Event('scroll', { bubbles: true }));
        }
      }
    }
  });
  await sleep(350);
}

/**
 * Post-scroll interaction sweep: hovers over <nav> links, header buttons, and
 * interactive menu triggers to force lazy-loaded dropdown/modal JS chunks & assets.
 */
export async function performHoverSweep(page, getPendingCount, { onLog } = {}) {
  const targets = await page.evaluate(() => {
    const selectors = [
      'nav a',
      'nav button',
      'header a',
      'header button',
      '[role="menuitem"]',
      '[aria-haspopup]',
      '[data-hover]'
    ];
    const seen = new Set();
    const results = [];

    for (const el of document.querySelectorAll(selectors.join(','))) {
      if (seen.has(el)) continue;
      seen.add(el);

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (rect.top < -50 || rect.top > window.innerHeight * 2) continue;

      results.push({
        x: Math.round(rect.left + rect.width / 2),
        y: Math.round(rect.top + rect.height / 2),
        label: (el.textContent || '').trim().slice(0, 30)
      });

      if (results.length >= 35) break;
    }
    return results;
  });

  if (targets.length === 0) return;
  onLog?.(`Sweeping ${targets.length} nav/interactive hover targets for lazy chunks...`);

  // Dispatch both real Playwright mouse moves (in viewport) and DOM hover events
  await page.evaluate(() => {
    const selectors = 'nav a, nav button, header a, header button, [role="menuitem"], [aria-haspopup], [data-hover]';
    const els = Array.from(document.querySelectorAll(selectors)).slice(0, 35);
    for (const el of els) {
      el.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }));
      el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    }
  });

  const vp = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
  for (const pt of targets) {
    if (pt.y >= 0 && pt.y <= vp.height && pt.x >= 0 && pt.x <= vp.width) {
      await page.mouse.move(pt.x, pt.y).catch(() => {});
      await sleep(90);
    }
  }

  // Move mouse away and clear hover state so menus close cleanly
  await page.mouse.move(0, 0).catch(() => {});
  await page.evaluate(() => {
    const selectors = 'nav a, nav button, header a, header button, [role="menuitem"], [aria-haspopup], [data-hover]';
    for (const el of Array.from(document.querySelectorAll(selectors)).slice(0, 35)) {
      el.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
      el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    }
  });

  if (getPendingCount() > 0) {
    await waitForNetworkSettle(getPendingCount, { quietMs: 800, maxWaitMs: 5000 });
  }
}

/**
 * Inspects the live DOM after scrolling & hovers to collect any lazy attributes,
 * srcset candidates, importmaps, inline CSS urls, or hooked runtime URLs.
 */
export async function collectDomDiscoveredUrls(page) {
  return page.evaluate(() => {
    const urls = new Set(Array.from(window.__COPYIT_DISCOVERED_URLS__ || []));

    const addCandidate = (val) => {
      if (!val || typeof val !== 'string') return;
      const trimmed = val.trim();
      if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:') || trimmed.startsWith('#')) return;
      try {
        urls.add(new URL(trimmed, window.location.href).toString());
      } catch {}
    };

    const parseSrcset = (srcset) => {
      if (!srcset) return;
      for (const entry of srcset.split(',')) {
        const part = entry.trim().split(/\s+/)[0];
        if (part) addCandidate(part);
      }
    };

    const skipLinkRels = new Set(['canonical', 'alternate', 'preconnect', 'dns-prefetch', 'author', 'license', 'help']);
    const attrNames = [
      'src',
      'href',
      'poster',
      'data-src',
      'data-lazy',
      'data-poster',
      'data-bg',
      'data-background',
      'data-original',
      'url',
      'ios-src',
      'environment-image',
      'skybox-image'
    ];
    for (const el of document.querySelectorAll('*')) {
      const tag = el.tagName.toLowerCase();
      for (const attr of attrNames) {
        if (el.hasAttribute(attr)) {
          if (attr === 'href' && tag === 'a') continue;
          if (attr === 'href' && tag === 'link') {
            const rel = (el.getAttribute('rel') || '').toLowerCase();
            if (rel.split(/\s+/).some((r) => skipLinkRels.has(r))) continue;
          }
          addCandidate(el.getAttribute(attr));
        }
      }
      if (el.hasAttribute('srcset')) parseSrcset(el.getAttribute('srcset'));
      if (el.hasAttribute('data-srcset')) parseSrcset(el.getAttribute('data-srcset'));

      const inlineStyle = el.getAttribute('style');
      if (inlineStyle && inlineStyle.includes('url(')) {
        const matches = inlineStyle.match(/url\((['"]?)([^'")]+)\1\)/gi);
        if (matches) {
          for (const m of matches) {
            const inner = m.replace(/^url\((['"]?)/i, '').replace(/(['"]?)\)$/, '');
            addCandidate(inner);
          }
        }
      }
    }

    for (const script of document.querySelectorAll('script[type="importmap"]')) {
      try {
        const json = JSON.parse(script.textContent || '{}');
        if (json.imports) {
          Object.values(json.imports).forEach(addCandidate);
        }
      } catch {}
    }

    return Array.from(urls);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
