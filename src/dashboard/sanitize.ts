const MAX_NOTE_INPUT_LENGTH = 100_000;

const DROP_CONTENT_TAGS = new Set([
  'SCRIPT',
  'STYLE',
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
  'TEMPLATE',
  'NOSCRIPT',
  'VIDEO',
  'AUDIO',
  'SOURCE',
  'CANVAS',
  'IMG',
  'PICTURE',
  'FRAME',
  'FRAMESET',
]);

const ALLOWED_TAG_MAP: Record<string, string> = {
  P: 'p',
  BR: 'br',
  DIV: 'p',
  STRONG: 'strong',
  B: 'strong',
  EM: 'em',
  I: 'em',
  U: 'u',
  S: 's',
  STRIKE: 's',
  DEL: 's',
  H1: 'h2',
  H2: 'h2',
  H3: 'h3',
  H4: 'h4',
  H5: 'h4',
  H6: 'h4',
  UL: 'ul',
  OL: 'ol',
  LI: 'li',
  A: 'a',
  BLOCKQUOTE: 'blockquote',
};

function isSafeLinkHref(rawHref: string): boolean {
  const href = rawHref.trim();
  if (!href || /[\u0000-\u001f\u007f]/.test(href)) return false;
  return /^(https?:|mailto:|tel:)/i.test(href);
}

export function sanitizeNoteHtml(dirty: string): string {
  if (!dirty) return '';
  const input = dirty.slice(0, MAX_NOTE_INPUT_LENGTH);
  const template = document.createElement('template');
  template.innerHTML = input;
  const output = document.createElement('div');

  const cleanNode = (node: Node, parent: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      parent.appendChild(document.createTextNode(node.nodeValue ?? ''));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    const originalTag = element.tagName.toUpperCase();
    if (DROP_CONTENT_TAGS.has(originalTag)) return;
    const safeTag = ALLOWED_TAG_MAP[originalTag];
    if (!safeTag) {
      for (const child of Array.from(element.childNodes)) {
        cleanNode(child, parent);
      }
      return;
    }
    const cleanElement = document.createElement(safeTag);
    if (safeTag === 'a') {
      const href = element.getAttribute('href') ?? '';
      if (!isSafeLinkHref(href)) return;
      cleanElement.setAttribute('href', href.trim());
      cleanElement.setAttribute('target', '_blank');
      cleanElement.setAttribute('rel', 'noopener noreferrer');
    }
    for (const child of Array.from(element.childNodes)) {
      cleanNode(child, cleanElement);
    }
    parent.appendChild(cleanElement);
  };

  for (const child of Array.from(template.content.childNodes)) {
    cleanNode(child, output);
  }
  return output.innerHTML;
}

export function htmlToPlainText(html: string): string {
  if (!html) return '';
  const template = document.createElement('template');
  template.innerHTML = html.slice(0, MAX_NOTE_INPUT_LENGTH);
  return (template.content.textContent ?? '').replace(/\s+/g, ' ').trim();
}
