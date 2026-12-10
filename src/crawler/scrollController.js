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

/**
 * Extracts live rendered computed-style design architecture from the page before
 * Playwright closes: surface polarity & luminance, card/button/input geometry,
 * spatial grids, section rhythm, decorative gradients/blur/crosshairs, and typography tracking.
 */
export async function collectComputedDesignSystem(page) {
  return page
    .evaluate(() => {
      const parseRgb = (raw) => {
        if (!raw || typeof raw !== 'string') return null;
        const m = raw.match(/rgba?\(\s*(\d+(?:\.\d+)?)\s*[, ]\s*(\d+(?:\.\d+)?)\s*[, ]\s*(\d+(?:\.\d+)?)(?:\s*[,/]\s*(\d+(?:\.\d+)?))?\s*\)/i);
        if (!m) return null;
        return {
          r: Math.round(Number(m[1])),
          g: Math.round(Number(m[2])),
          b: Math.round(Number(m[3])),
          a: m[4] !== undefined ? Number(m[4]) : 1
        };
      };

      const toHex = (rgb) => {
        if (!rgb) return null;
        const h = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
        return `#${h(rgb.r)}${h(rgb.g)}${h(rgb.b)}`;
      };

      const luminance = (rgb) => {
        if (!rgb) return 1;
        return (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
      };

      const isTransparent = (rgb) => !rgb || rgb.a === 0;

      const formatColor = (raw) => {
        const rgb = parseRgb(raw);
        if (!rgb) return null;
        const hex = toHex(rgb);
        const rgbStr = rgb.a < 1 ? `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${Number(rgb.a.toFixed(2))})` : `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
        return { hex, rgb: rgbStr, parsed: rgb };
      };

      const getOpaqueBg = (nodes) => {
        for (const el of nodes) {
          if (!el) continue;
          const st = getComputedStyle(el);
          const col = formatColor(st.backgroundColor);
          if (col && col.parsed.a > 0.15) return col;
        }
        return null;
      };

      const topCounted = (arr, limit = 5) => {
        const counts = new Map();
        for (const v of arr) {
          if (!v) continue;
          counts.set(v, (counts.get(v) || 0) + 1);
        }
        return Array.from(counts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, limit)
          .map(([value, count]) => ({ value, count }));
      };

      const isVisible = (el) => {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const st = getComputedStyle(el);
        return st.display !== 'none' && st.visibility !== 'hidden';
      };

      // 1. Surface Polarity & Layer Stack
      const htmlEl = document.documentElement;
      const bodyEl = document.body;
      const mainEl = document.querySelector('main');
      const canvasBg =
        getOpaqueBg([mainEl, bodyEl, htmlEl]) || {
          hex: '#ffffff',
          rgb: 'rgb(255, 255, 255)',
          parsed: { r: 255, g: 255, b: 255, a: 1 }
        };
      const canvasLum = luminance(canvasBg.parsed);
      const defaultTheme = canvasLum < 0.45 ? 'Dark' : 'Light';

      const cardCandidates = Array.from(
        document.querySelectorAll(
          '[class*="card"], article, main section > div > div, [class*="bento"] > *, [class*="grid"] > div, [class*="panel"], [class*="tile"]'
        )
      )
        .filter((el) => {
          if (!isVisible(el)) return false;
          const r = el.getBoundingClientRect();
          return r.width >= 120 && r.height >= 80 && r.width < window.innerWidth * 0.96;
        })
        .slice(0, 60);

      const getBoxShadowHairline = (st) => {
        const bs = st.boxShadow;
        if (!bs || bs === 'none') return null;
        // Match visible 1px spread rings (skip transparent Tailwind reset rings like rgba(0, 0, 0, 0))
        const rings = bs.split(/,(?![^(]*\))/);
        for (const ring of rings) {
          if (/(?:^|\s)0px\s+0px\s+0px\s+1px/i.test(ring) || (/inset/i.test(ring) && /\b1px\b/.test(ring))) {
            const m = ring.match(/rgba?\([^)]+\)/i);
            const col = m ? formatColor(m[0]) : null;
            if (col && col.parsed.a > 0.02) {
              return `1px box-shadow ${col.hex} (${col.rgb})`;
            }
          }
        }
        return null;
      };

      const getElementBorderInfo = (st) => {
        for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
          const w = parseFloat(st[`border${side}Width`] || '0');
          if (w > 0 && w <= 4) {
            const col = formatColor(st[`border${side}Color`]);
            if (col && col.parsed.a > 0.02) {
              return `${w}px ${st[`border${side}Style`] || 'solid'} ${col.hex} (${col.rgb})`;
            }
          }
        }
        return getBoxShadowHairline(st);
      };

      const cardBgs = [];
      const cardBorders = [];
      for (const el of cardCandidates) {
        const st = getComputedStyle(el);
        const bg = formatColor(st.backgroundColor);
        if (bg && bg.parsed.a > 0.05) {
          const lumDiff = Math.abs(luminance(bg.parsed) - canvasLum);
          // Only record card surface when it shares polarity with the canvas (avoid lone contrast footer CTA banners)
          if (bg.hex !== canvasBg.hex && lumDiff < 0.35) {
            cardBgs.push(`${bg.hex} (${bg.rgb})`);
          }
        }
        const borderInfo = getElementBorderInfo(st);
        if (borderInfo) {
          cardBorders.push(borderInfo);
        }
      }

      const elevatedNodes = Array.from(
        document.querySelectorAll('header, nav, [role="dialog"], [class*="popover"], [class*="modal"], [class*="sticky"], [class*="glass"]')
      ).filter(isVisible).slice(0, 25);

      const elevatedBgs = [];
      const backdropFilters = [];
      for (const el of elevatedNodes) {
        const st = getComputedStyle(el);
        const bg = formatColor(st.backgroundColor);
        if (bg && bg.parsed.a > 0.04) {
          elevatedBgs.push(`${bg.hex} (${bg.rgb})`);
        }
        const bf = st.backdropFilter && st.backdropFilter !== 'none' ? st.backdropFilter : st.webkitBackdropFilter;
        if (bf && bf !== 'none') backdropFilters.push(bf);
      }

      // All visible border hairlines fallback (borders + 1px box-shadow rings across main/header/sections)
      const borderCandidates = [...cardBorders];
      if (borderCandidates.length < 8) {
        for (const el of Array.from(document.querySelectorAll('main div, main section, main a, header, nav, footer, button, input')).filter(isVisible).slice(0, 220)) {
          const st = getComputedStyle(el);
          const info = getElementBorderInfo(st);
          if (info) {
            borderCandidates.push(info);
          }
        }
      }

      const primaryHeadingEl = document.querySelector('h1, main h2, header h1') || bodyEl;
      const primaryTextCol = formatColor(getComputedStyle(primaryHeadingEl).color) || formatColor(getComputedStyle(bodyEl).color);

      const mutedNodes = Array.from(
        document.querySelectorAll('main p, section p, footer a, [class*="muted"], [class*="subtitle"], [class*="desc"], small')
      ).filter(isVisible).slice(0, 20);
      const secondaryColors = mutedNodes
        .map((el) => formatColor(getComputedStyle(el).color))
        .filter((c) => c && (!primaryTextCol || c.hex !== primaryTextCol.hex))
        .map((c) => `${c.hex} (${c.rgb})`);

      // 2. Geometric Shape & Border Architecture by Element Category
      const measureBucket = (nodes) => {
        const radii = [];
        const borders = [];
        const shadows = [];
        for (const el of nodes.filter(isVisible).slice(0, 50)) {
          const st = getComputedStyle(el);
          radii.push(st.borderRadius || '0px');
          const bInfo = getElementBorderInfo(st);
          if (bInfo) {
            borders.push(bInfo);
          } else {
            borders.push('none (0px)');
          }
          shadows.push(st.boxShadow && st.boxShadow !== 'none' ? st.boxShadow : 'none');
        }
        return {
          radii: topCounted(radii, 4),
          borders: topCounted(borders, 4),
          shadows: topCounted(shadows, 3)
        };
      };

      const buttons = Array.from(
        document.querySelectorAll('button, a[class*="btn"], a[class*="button"], [role="button"], main a[class*="rounded"], header a[class*="rounded"], [class*="pill"], [class*="badge"]')
      );
      const inputs = Array.from(document.querySelectorAll('input:not([type="hidden"]), select, textarea'));

      const shapeArchitecture = {
        containers: measureBucket(cardCandidates),
        buttons: measureBucket(buttons),
        inputs: measureBucket(inputs)
      };

      // 3. Spatial Grid, Layout Ratios & Decorative Layering
      const maxWidths = [];
      const grids = [];
      const sectionPaddings = [];
      const decorativeGradients = [];
      const crosshairsAndHairlines = [];

      for (const el of Array.from(document.querySelectorAll('main > div, section, section > div, .container, [class*="container"], [class*="wrapper"], header > div')).filter(isVisible).slice(0, 60)) {
        const st = getComputedStyle(el);
        if (st.maxWidth && st.maxWidth !== 'none' && parseFloat(st.maxWidth) >= 600) {
          maxWidths.push(st.maxWidth);
        }
        if ((st.display === 'grid' || st.display === 'inline-grid') && st.gridTemplateColumns && st.gridTemplateColumns !== 'none') {
          const cols = st.gridTemplateColumns.split(/\s+/).length;
          grids.push(`${cols}-col (${st.gridTemplateColumns.slice(0, 80)}${st.gridTemplateColumns.length > 80 ? '...' : ''}) / gap: ${st.gap || st.columnGap || '0px'}`);
        }
      }

      for (const sec of Array.from(document.querySelectorAll('main > section, section, [class*="hero"], footer')).filter(isVisible).slice(0, 20)) {
        const st = getComputedStyle(sec);
        const pt = parseFloat(st.paddingTop || '0');
        const pb = parseFloat(st.paddingBottom || '0');
        if (pt > 0 || pb > 0) {
          sectionPaddings.push(`${Math.round(pt)}px top / ${Math.round(pb)}px bottom`);
        }
        for (const pseudo of [null, '::before', '::after']) {
          try {
            const pSt = pseudo ? getComputedStyle(sec, pseudo) : st;
            if (pSt.backgroundImage && /(?:radial|conic|linear)-gradient/i.test(pSt.backgroundImage)) {
              decorativeGradients.push(`${sec.tagName.toLowerCase()}${pseudo || ''}: ${pSt.backgroundImage.slice(0, 220)}`);
            }
          } catch {}
        }
      }

      for (const el of Array.from(document.querySelectorAll('main div, main span, [class*="hero"], [class*="glow"], [class*="gradient"], [style*="gradient"], [class*="grid"], [class*="crosshair"], [class*="plus"], [data-grid]')).filter(isVisible).slice(0, 180)) {
        const st = getComputedStyle(el);
        for (const pseudo of [null, '::before', '::after']) {
          try {
            const pSt = pseudo ? getComputedStyle(el, pseudo) : st;
            if (pSt.backgroundImage && /(?:radial|conic|linear)-gradient/i.test(pSt.backgroundImage)) {
              const cls = (el.className || '').toString().trim().split(/\s+/)[0];
              const tagLabel = cls ? `.${cls}` : el.tagName.toLowerCase();
              decorativeGradients.push(`${tagLabel}${pseudo || ''}: ${pSt.backgroundImage.slice(0, 220)}`);
            }
          } catch {}
        }
        if (
          (el.className && /crosshair|plus|hairline|grid/i.test(String(el.className))) ||
          (el.querySelectorAll && el.querySelectorAll('svg line, svg path').length > 0 && el.getBoundingClientRect().width <= 40)
        ) {
          crosshairsAndHairlines.push(`.${String(el.className || '').trim().split(/\s+/)[0] || el.tagName.toLowerCase()} (${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)})`);
        }
      }

      // Live Typography Metrics
      const typographyRoles = [];
      const typeSelectors = [
        ['Hero H1', 'h1'],
        ['Section H2', 'main h2, h2'],
        ['Subheading H3', 'main h3, h3'],
        ['Body Copy', 'main p, p, body'],
        ['Button / CTA', 'button, a[class*="btn"], a[class*="button"]']
      ];
      for (const [role, sel] of typeSelectors) {
        const target = Array.from(document.querySelectorAll(sel)).find(isVisible);
        if (!target) continue;
        const st = getComputedStyle(target);
        typographyRoles.push({
          role,
          fontFamily: st.fontFamily.split(',').slice(0, 2).join(', ').replace(/['"]/g, ''),
          fontSize: st.fontSize,
          lineHeight: st.lineHeight,
          fontWeight: st.fontWeight,
          letterSpacing: st.letterSpacing
        });
      }

      return {
        defaultTheme,
        canvasLuminance: Number(canvasLum.toFixed(3)),
        layerStack: {
          canvasBackground: `${canvasBg.hex} (${canvasBg.rgb})`,
          cardSurface: topCounted(cardBgs, 2)[0]?.value || `${canvasBg.hex} (flush on canvas)`,
          elevatedSurface: topCounted(elevatedBgs, 2)[0]?.value || topCounted(cardBgs, 2)[0]?.value || `${canvasBg.hex}`,
          primaryText: primaryTextCol ? `${primaryTextCol.hex} (${primaryTextCol.rgb})` : 'unknown',
          secondaryText: topCounted(secondaryColors, 2)[0]?.value || (defaultTheme === 'Dark' ? '#a1a1aa' : '#52525b'),
          hairlineBorder: topCounted(borderCandidates, 2)[0]?.value || 'none'
        },
        shapeArchitecture,
        spatialLayout: {
          containerMaxWidths: topCounted(maxWidths, 4),
          gridPatterns: topCounted(grids, 4),
          sectionPaddings: topCounted(sectionPaddings, 4),
          backdropFilters: topCounted(backdropFilters, 3),
          decorativeGradients: Array.from(new Set(decorativeGradients)).slice(0, 6),
          crosshairsAndHairlines: Array.from(new Set(crosshairsAndHairlines)).slice(0, 6)
        },
        typographyRoles
      };
    })
    .catch(() => null);
}
