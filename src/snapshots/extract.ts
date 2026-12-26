/**
 * Self-contained page function executed through scripting.executeScript in the
 * extension's isolated world. It builds a bounded, inert static HTML snapshot
 * locally so no scripts, forms, images, media, iframes, event handlers, styles
 * or remote loads remain. Keep this function free of imports/closures because it
 * is serialized for injection.
 */
export function extractPageSnapshot(
  capturedAt?: string,
  pageUrl?: string,
  pageTitle?: string,
): string {
  const MAX_LENGTH = 250000;
  const DROP = new Set([
    'HEAD',
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'TEMPLATE',
    'IFRAME',
    'OBJECT',
    'EMBED',
    'SVG',
    'MATH',
    'FORM',
    'INPUT',
    'BUTTON',
    'TEXTAREA',
    'SELECT',
    'OPTION',
    'LINK',
    'META',
    'BASE',
    'VIDEO',
    'AUDIO',
    'SOURCE',
    'TRACK',
    'CANVAS',
    'IMG',
    'PICTURE',
    'FRAME',
    'FRAMESET',
    'APPLET',
    'MARQUEE',
    'PORTAL',
    'NAV',
    'FOOTER',
    'ASIDE',
  ]);
  const ALLOWED: Record<string, string> = {
    ARTICLE: 'article',
    SECTION: 'section',
    HEADER: 'header',
    MAIN: 'main',
    DIV: 'div',
    P: 'p',
    BR: 'br',
    HR: 'hr',
    SPAN: 'span',
    H1: 'h2',
    H2: 'h2',
    H3: 'h3',
    H4: 'h4',
    H5: 'h4',
    H6: 'h4',
    STRONG: 'strong',
    B: 'strong',
    EM: 'em',
    I: 'em',
    U: 'u',
    S: 's',
    STRIKE: 's',
    DEL: 's',
    UL: 'ul',
    OL: 'ol',
    LI: 'li',
    DL: 'dl',
    DT: 'dt',
    DD: 'dd',
    TABLE: 'table',
    THEAD: 'thead',
    TBODY: 'tbody',
    TFOOT: 'tfoot',
    TR: 'tr',
    TH: 'th',
    TD: 'td',
    CAPTION: 'caption',
    BLOCKQUOTE: 'blockquote',
    PRE: 'pre',
    CODE: 'code',
    A: 'a',
  };
  const safeHref = (raw: string): string => {
    const href = raw.trim();
    if (!href || /[\u0000-\u001f\u007f]/.test(href)) return '';
    return /^https?:\/\//i.test(href) ? href : '';
  };

  const timestamp = capturedAt || new Date().toISOString();
  const url =
    pageUrl ||
    (typeof location !== 'undefined' && location.href ? location.href : '');
  const title =
    pageTitle ||
    (typeof document !== 'undefined' && document.title ? document.title : 'Saved page snapshot');

  const container = document.createElement('article');
  const heading = document.createElement('h2');
  heading.textContent = title.trim() || 'Saved page snapshot';
  container.appendChild(heading);
  const meta = document.createElement('p');
  meta.appendChild(document.createTextNode('Captured '));
  const time = document.createElement('time');
  time.textContent = timestamp;
  meta.appendChild(time);
  const safeUrl = safeHref(url);
  if (safeUrl) {
    meta.appendChild(document.createTextNode(' - '));
    const link = document.createElement('a');
    link.setAttribute('href', safeUrl);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
    link.textContent = 'Original source';
    meta.appendChild(link);
  }
  container.appendChild(meta);

  if (typeof document === 'undefined' || !document.body) {
    return container.outerHTML.slice(0, MAX_LENGTH);
  }

  const source =
    document.querySelector('main, article, [role="main"]') || document.body;
  let clone: Node;
  try {
    clone = source.cloneNode(true);
  } catch {
    return container.outerHTML.slice(0, MAX_LENGTH);
  }
  let remaining = Math.max(0, MAX_LENGTH - container.outerHTML.length);
  const appendText = (text: string, parent: Node): void => {
    if (remaining <= 0 || !text) return;
    const clipped = text.length > remaining ? text.slice(0, remaining) : text;
    remaining -= clipped.length;
    parent.appendChild(document.createTextNode(clipped));
  };
  const cleanNode = (node: Node, parent: Node): void => {
    if (remaining <= 0) return;
    if (node.nodeType === 3) {
      appendText(node.nodeValue || '', parent);
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const tag = element.tagName.toUpperCase();
    if (DROP.has(tag)) return;
    if (element.getAttribute('hidden') !== null || element.getAttribute('aria-hidden') === 'true') {
      return;
    }
    const safeTag = ALLOWED[tag];
    if (!safeTag) {
      for (const child of Array.from(element.childNodes)) {
        if (remaining <= 0) break;
        cleanNode(child, parent);
      }
      return;
    }
    if (remaining < 8) return;
    remaining -= 4;
    if (safeTag === 'a') {
      const href = safeHref(element.getAttribute('href') || '');
      if (!href) {
        for (const child of Array.from(element.childNodes)) {
          if (remaining <= 0) break;
          cleanNode(child, parent);
        }
        return;
      }
      const clean = document.createElement('a');
      clean.setAttribute('href', href);
      clean.setAttribute('target', '_blank');
      clean.setAttribute('rel', 'noopener noreferrer');
      remaining -= 64;
      for (const child of Array.from(element.childNodes)) {
        if (remaining <= 0) break;
        cleanNode(child, clean);
      }
      parent.appendChild(clean);
      return;
    }
    const clean = document.createElement(safeTag);
    for (const child of Array.from(element.childNodes)) {
      if (remaining <= 0) break;
      cleanNode(child, clean);
    }
    parent.appendChild(clean);
  };
  const content = document.createElement('div');
  for (const child of Array.from(clone.childNodes)) {
    if (remaining <= 0) break;
    cleanNode(child, content);
  }
  for (const child of Array.from(content.childNodes)) {
    container.appendChild(child);
  }
  return container.outerHTML.slice(0, MAX_LENGTH);
}
