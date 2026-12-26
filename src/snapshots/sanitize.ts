export const MAX_SNAPSHOT_HTML_LENGTH = 250_000;

const DROP_CONTENT_TAGS = new Set([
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
]);

const ALLOWED_TAG_MAP: Record<string, string> = {
  ARTICLE: 'article',
  SECTION: 'section',
  HEADER: 'header',
  FOOTER: 'footer',
  MAIN: 'main',
  ASIDE: 'aside',
  NAV: 'nav',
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

function isSafeSnapshotHref(rawHref: string): boolean {
  const href = rawHref.trim();
  if (!href || /[\u0000-\u001f\u007f]/.test(href)) return false;
  return /^https?:\/\//i.test(href);
}

/**
 * Sanitises an HTML snapshot into inert static markup: no scripts, styles,
 * forms, media, images, embedded objects, event handlers, inline styles or
 * remote loads. Only basic structural tags and safe http(s) links remain.
 */
export function sanitizeSnapshotHtml(dirty: string, maxLength = MAX_SNAPSHOT_HTML_LENGTH): string {
  if (!dirty) return '';
  const input = dirty.slice(0, maxLength);
  const template = document.createElement('template');
  template.innerHTML = input;
  const output = document.createElement('div');
  let remaining = Math.max(0, maxLength);

  const appendText = (text: string, parent: Node): void => {
    if (remaining <= 0 || !text) return;
    const clipped = text.length > remaining ? text.slice(0, remaining) : text;
    remaining -= clipped.length;
    parent.appendChild(document.createTextNode(clipped));
  };

  const cleanNode = (node: Node, parent: Node): void => {
    if (remaining <= 0) return;
    if (node.nodeType === 3) {
      appendText(node.nodeValue ?? '', parent);
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const originalTag = element.tagName.toUpperCase();
    if (DROP_CONTENT_TAGS.has(originalTag)) return;
    const safeTag = ALLOWED_TAG_MAP[originalTag];
    if (!safeTag) {
      for (const child of Array.from(element.childNodes)) {
        if (remaining <= 0) break;
        cleanNode(child, parent);
      }
      return;
    }
    const tagOverhead = safeTag.length * 2 + 5;
    if (remaining < tagOverhead) return;
    remaining -= tagOverhead;
    if (safeTag === 'a') {
      const href = element.getAttribute('href') ?? '';
      if (!isSafeSnapshotHref(href)) {
        remaining += tagOverhead;
        for (const child of Array.from(element.childNodes)) {
          if (remaining <= 0) break;
          cleanNode(child, parent);
        }
        return;
      }
      const cleanElement = document.createElement('a');
      cleanElement.setAttribute('href', href.trim());
      cleanElement.setAttribute('target', '_blank');
      cleanElement.setAttribute('rel', 'noopener noreferrer');
      remaining -= href.trim().length + 60;
      for (const child of Array.from(element.childNodes)) {
        if (remaining <= 0) break;
        cleanNode(child, cleanElement);
      }
      parent.appendChild(cleanElement);
      return;
    }
    const cleanElement = document.createElement(safeTag);
    for (const child of Array.from(element.childNodes)) {
      if (remaining <= 0) break;
      cleanNode(child, cleanElement);
    }
    parent.appendChild(cleanElement);
  };

  for (const child of Array.from(template.content.childNodes)) {
    if (remaining <= 0) break;
    cleanNode(child, output);
  }
  return output.innerHTML;
}

export interface SnapshotDocumentInput {
  title: string;
  url: string;
  capturedAt: string;
  bodyHtml: string;
}

export function buildSnapshotDocument(input: SnapshotDocumentInput): string {
  const headerReserve = 1_500;
  const body = sanitizeSnapshotHtml(
    input.bodyHtml,
    Math.max(0, MAX_SNAPSHOT_HTML_LENGTH - headerReserve),
  );
  const container = document.createElement('article');
  const heading = document.createElement('h2');
  heading.textContent = input.title.trim() || 'Saved page snapshot';
  container.appendChild(heading);
  const meta = document.createElement('p');
  const label = document.createTextNode('Captured ');
  meta.appendChild(label);
  const time = document.createElement('time');
  time.textContent = input.capturedAt;
  meta.appendChild(time);
  if (/^https?:\/\//i.test(input.url.trim())) {
    meta.appendChild(document.createTextNode(' - '));
    const link = document.createElement('a');
    link.setAttribute('href', input.url.trim());
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
    link.textContent = 'Original source';
    meta.appendChild(link);
  }
  container.appendChild(meta);
  if (body) {
    const bodyHost = document.createElement('div');
    bodyHost.innerHTML = body;
    for (const child of Array.from(bodyHost.childNodes)) {
      container.appendChild(child);
    }
  }
  return container.outerHTML;
}
