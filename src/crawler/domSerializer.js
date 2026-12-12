/**
 * Evaluates inside the live Playwright page to serialize the complete DOM tree
 * including Open Shadow DOM trees (`<template shadowrootmode="open">`) and
 * constructable `adoptedStyleSheets` on both `document` and every shadow root.
 */
export async function serializeFullDom(page) {
  try {
    const result = await page.evaluate(() => {
      const root = document.documentElement;
      if (!root) {
        return { html: '', shadowRootCount: 0, adoptedSheetCount: 0 };
      }

      const VOID_TAGS = new Set([
        'area', 'base', 'br', 'col', 'embed', 'hr', 'img',
        'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'
      ]);
      const RAW_TEXT_TAGS = new Set([
        'script', 'style', 'textarea', 'title', 'noscript', 'xmp'
      ]);

      let shadowRootCount = 0;
      let adoptedSheetCount = 0;

      const escapeAttr = (val) =>
        String(val)
          .replace(/&/g, '&amp;')
          .replace(/"/g, '&quot;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');

      const escapeText = (val) =>
        String(val)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');

      const sanitizeStyleBody = (cssText) =>
        String(cssText || '').replace(/<\/style/gi, '<\\/style');

      const extractAdoptedCss = (sheets) => {
        if (!sheets || !sheets.length) return [];
        const blocks = [];
        for (let i = 0; i < sheets.length; i++) {
          const sheet = sheets[i];
          if (!sheet) continue;
          try {
            const rules = sheet.cssRules ? Array.from(sheet.cssRules) : [];
            const cssText = rules.map((r) => r.cssText).join('\n');
            if (cssText.trim()) {
              blocks.push(cssText);
              adoptedSheetCount++;
            }
          } catch {
            // SecurityError on cross-origin constructable sheet fallback
            try {
              if (sheet.href) {
                blocks.push(`@import url(${JSON.stringify(sheet.href)});`);
                adoptedSheetCount++;
              }
            } catch {}
          }
        }
        return blocks;
      };

      const docAdoptedBlocks = extractAdoptedCss(document.adoptedStyleSheets);
      let docAdoptedInjected = false;

      const serializeChildren = (parentNode, rawTextParent = false) => {
        if (!parentNode || !parentNode.childNodes) return '';
        let out = '';
        const children = parentNode.childNodes;
        for (let i = 0; i < children.length; i++) {
          out += serializeNode(children[i], rawTextParent);
        }
        return out;
      };

      const serializeNode = (node, rawTextParent = false) => {
        if (!node) return '';
        const type = node.nodeType;

        // Text node
        if (type === 3) {
          return rawTextParent ? String(node.nodeValue || '') : escapeText(node.nodeValue || '');
        }

        // Comment node
        if (type === 8) {
          const safeComment = String(node.nodeValue || '').replace(/-->/g, '--&gt;');
          return `<!--${safeComment}-->`;
        }

        // Only serialize Elements (1)
        if (type !== 1) return '';

        const tag = (node.localName || node.tagName || 'div').toLowerCase();
        let attrsStr = '';
        const attrs = node.attributes;
        if (attrs && attrs.length > 0) {
          for (let i = 0; i < attrs.length; i++) {
            const attr = attrs[i];
            if (!attr || !attr.name) continue;
            attrsStr += attr.value === ''
              ? ` ${attr.name}`
              : ` ${attr.name}="${escapeAttr(attr.value)}"`;
          }
        }

        if (VOID_TAGS.has(tag)) {
          return `<${tag}${attrsStr}>`;
        }

        let inner = '';

        // Declarative Shadow DOM serialization (handles nested Shadow DOMs recursively)
        if (node.shadowRoot) {
          shadowRootCount++;
          const shadowAdoptedBlocks = extractAdoptedCss(node.shadowRoot.adoptedStyleSheets);
          const delegatesAttr = node.shadowRoot.delegatesFocus ? ' shadowrootdelegatesfocus' : '';
          inner += `<template shadowrootmode="open"${delegatesAttr}>`;
          for (const cssBlock of shadowAdoptedBlocks) {
            inner += `<style data-copyit-adopted-styles="shadow">${sanitizeStyleBody(cssBlock)}</style>`;
          }
          inner += serializeChildren(node.shadowRoot, false);
          inner += '</template>';
        }

        const isRawText = RAW_TEXT_TAGS.has(tag);
        if (tag === 'template' && node.content) {
          inner += serializeChildren(node.content, false);
        } else {
          inner += serializeChildren(node, isRawText);
        }

        // Inject document.adoptedStyleSheets at the end of <head> to preserve cascade
        if (tag === 'head' && docAdoptedBlocks.length > 0 && !docAdoptedInjected) {
          docAdoptedInjected = true;
          for (const cssBlock of docAdoptedBlocks) {
            inner += `<style data-copyit-adopted-styles="document">${sanitizeStyleBody(cssBlock)}</style>`;
          }
        }

        // If HTML has no <head>, inject document adoptedStyleSheets at top of <html>
        if (tag === 'html' && docAdoptedBlocks.length > 0 && !docAdoptedInjected) {
          docAdoptedInjected = true;
          const styleTags = docAdoptedBlocks
            .map((cssBlock) => `<style data-copyit-adopted-styles="document">${sanitizeStyleBody(cssBlock)}</style>`)
            .join('');
          inner = `<head>${styleTags}</head>${inner}`;
        }

        return `<${tag}${attrsStr}>${inner}</${tag}>`;
      };

      let doctype = '<!DOCTYPE html>';
      if (document.doctype && document.doctype.name) {
        const pub = document.doctype.publicId ? ` PUBLIC "${escapeAttr(document.doctype.publicId)}"` : '';
        const sys = document.doctype.systemId ? ` "${escapeAttr(document.doctype.systemId)}"` : '';
        doctype = `<!DOCTYPE ${document.doctype.name}${pub}${sys}>`;
      }

      const html = `${doctype}\n${serializeNode(root, false)}`;
      return { html, shadowRootCount, adoptedSheetCount };
    });

    if (result && typeof result.html === 'string' && result.html.length > 0) {
      return result;
    }
  } catch {
    // Fallback to standard Playwright content if evaluate fails during navigation
  }

  const fallbackHtml = await page.content().catch(() => '');
  return {
    html: fallbackHtml || '',
    shadowRootCount: 0,
    adoptedSheetCount: 0
  };
}
