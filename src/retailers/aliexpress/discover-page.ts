import type { RetailerListDiscoveryResult } from '../shared/types';

/**
 * Read-only list discovery for AliExpress wishlist/cart pages.
 * Self-contained for chrome.scripting.executeScript({ func }) and direct calls on a parsed
 * DOMParser document. Never clicks, navigates, mutates or bypasses authentication/CAPTCHA;
 * returns the cards currently rendered in the DOM. For lazily loaded lists the popup runs a
 * separate bounded, user-initiated scroll step (see src/bulk/lazy-scroll-page.ts) and merges
 * successive snapshots.
 */
export function discoverAliExpressListInPage(
  providedDocument?: Document,
  providedPageUrl?: string,
): RetailerListDiscoveryResult {
  const rootDocument: Document = providedDocument ?? document;
  const pageUrl: string = providedPageUrl ?? location.href;
  const MAX_ITEMS = 1000;
  const result: RetailerListDiscoveryResult = {
    retailer: 'aliexpress',
    pageType: 'unknown',
    items: [],
  };

  const clean = (value: unknown, maxLength = 500): string => {
    if (typeof value === 'string') return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return '';
  };

  const resolveUrl = (value: string | null | undefined, restrictHost = true): string => {
    if (!value) return '';
    try {
      const url = new URL(value, pageUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      if (url.username || url.password) return '';
      if (restrictHost) {
        const host = url.hostname.toLowerCase();
        if (!/^(?:[^.]+\.)*aliexpress\.(?:com|us)$/i.test(host)) return '';
      }
      return url.href.slice(0, 2048);
    } catch {
      return '';
    }
  };

  const idFromHref = (value: string | null | undefined): string => {
    const resolved = resolveUrl(value, false);
    if (!resolved) return '';
    try {
      const url = new URL(resolved);
      const patterns = [
        /\/item\/(?:[^/]+\/)?(\d{5,20})(?:\.html)?(?:[/?]|$)/i,
        /\/i\/(\d{5,20})(?:\.html)?(?:[/?]|$)/i,
      ];
      for (const pattern of patterns) {
        const match = url.pathname.match(pattern);
        if (match?.[1]) return match[1];
      }
      for (const key of ['productId', 'product_id', 'itemId', 'item_id']) {
        const query = url.searchParams.get(key);
        if (query && /^\d{5,20}$/.test(query)) return query;
      }
    } catch {
      // Ignore malformed href.
    }
    return '';
  };

  try {
    const page = new URL(pageUrl);
    if (!/^(?:[^.]+\.)*aliexpress\.(?:com|us)$/i.test(page.hostname)) return result;
    const host = page.hostname.toLowerCase();
    const path = page.pathname.toLowerCase();
    const hash = page.hash.toLowerCase();
    const looksLikeWishlist =
      !path.startsWith('/w/') &&
      !page.searchParams.has('SearchText') &&
      (host.startsWith('wishlist.') ||
        path.includes('wishlist') ||
        path.includes('/wish-list') ||
        path.includes('/wish-manage') ||
        path.includes('/wish_manage') ||
        /(?:^|\/)wish(?:\/|\.|$)/.test(path) ||
        hash.includes('wishlist') ||
        hash.includes('wish-manage'));
    if (looksLikeWishlist) {
      result.pageType = 'wishlist';
    } else if (
      host.startsWith('cart.') ||
      path.includes('/cart') ||
      path.includes('/shoppingcart') ||
      hash.includes('/cart')
    ) {
      result.pageType = 'cart';
    } else {
      return result;
    }
  } catch {
    return result;
  }

  const isExcludedRegion = (element: Element | null): boolean =>
    Boolean(
      element?.closest(
        'header, nav, footer, aside, [role="complementary"], [role="banner"], [role="contentinfo"], [id*="header" i], [id*="footer" i], [id*="nav" i], [class*="recommend" i], [class*="similar" i], [class*="sponsor" i], [class*="carousel" i], [class*="advert" i], [data-testid*="recommend" i], [data-testid*="sponsor" i]',
      ),
    );

  // Collect the document plus bounded open shadow roots and same-origin iframes.
  const roots: Array<Document | ShadowRoot> = [];
  const addRoot = (root: Document | ShadowRoot, depth: number): void => {
    if (depth > 3 || roots.length >= 20 || roots.includes(root)) return;
    roots.push(root);
    let elementCount = 0;
    let all: Element[] = [];
    try {
      all = Array.from(root.querySelectorAll('*'));
    } catch {
      all = [];
    }
    for (const element of all) {
      if (elementCount >= 5000 || roots.length >= 20) break;
      elementCount += 1;
      const shadow = (element as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot;
      if (shadow) addRoot(shadow, depth + 1);
      if (element.tagName.toLowerCase() === 'iframe' && depth < 2) {
        try {
          const frameDocument = (element as HTMLIFrameElement).contentDocument;
          if (frameDocument && frameDocument.body) addRoot(frameDocument, depth + 1);
        } catch {
          // Cross-origin iframe is not accessible; ignore.
        }
      }
    }
  };
  addRoot(rootDocument, 0);

  const queryAll = (selector: string, limit: number): Element[] => {
    const output: Element[] = [];
    for (const root of roots) {
      if (output.length >= limit) break;
      try {
        for (const element of Array.from(root.querySelectorAll(selector))) {
          output.push(element);
          if (output.length >= limit) break;
        }
      } catch {
        // Ignore unsupported selector in an older root.
      }
    }
    return output;
  };

  const seen = new Set<string>();
  const listType = result.pageType === 'wishlist' ? 'wishlist' : 'cart';
  const PRICE_PATTERN =
    /(?:US\s*\$|C\s*\$|CA\s*\$|A\s*\$|AU\s*\$|R\s*\$|[\u0024\u20ac\u00a3\u00a5\u20ba\u20bd\u20b9\u20a9\u20b4]|\b(?:USD|EUR|GBP|TRY|CAD|AUD|BRL|RUB|JPY|INR|PLN|SEK|KRW)\b)\s*\d[\d.,']*|\d[\d.,']*\s*(?:USD|EUR|GBP|TRY|CAD|AUD|BRL|RUB|JPY|INR|PLN|SEK|KRW)\b/i;
  const PRODUCT_LINK_SELECTOR =
    'a[href*="/item/"], a[href*="/i/"], a[href*="productId="], a[href*="product_id="], a[href*="itemId="], a[href*="item_id="]';

  const titleForContainer = (container: Element, link: Element | null): string => {
    const candidates = [
      link?.getAttribute('title'),
      link?.getAttribute('aria-label'),
      link?.textContent,
      container.querySelector('[class*="title" i], h2, h3, h4, h5')?.textContent,
      container.querySelector('img[alt]')?.getAttribute('alt'),
      container.getAttribute('aria-label'),
      container.getAttribute('title'),
    ];
    for (const candidate of candidates) {
      const text = clean(candidate, 500);
      if (text.length >= 2 && !/^(view|open|details|select|add to cart|buy now)$/i.test(text)) {
        return text;
      }
    }
    // AliExpress often uses per-build obfuscated class names; fall back to the longest
    // usable text node inside the product card.
    try {
      const ownerDocument = container.ownerDocument ?? rootDocument;
      const walker = ownerDocument.createTreeWalker(container, 4);
      let node = walker.nextNode();
      let best = '';
      let count = 0;
      while (node && count < 180) {
        count += 1;
        const parentTag = (node.parentNode as Element | null)?.tagName?.toLowerCase() ?? '';
        if (parentTag === 'script' || parentTag === 'style' || parentTag === 'noscript') {
          node = walker.nextNode();
          continue;
        }
        const text = clean(node.nodeValue, 500);
        if (
          text.length > best.length &&
          text.length >= 4 &&
          !PRICE_PATTERN.test(text) &&
          !/^(add to cart|buy now|remove|move to cart|delete|find similar|view similar|sold out|free shipping)$/i.test(
            text,
          ) &&
          !/^[\d\s.,%-]+$/.test(text) &&
          !/^(us\s*\$|[\u0024\u20ac\u00a3\u00a5])/i.test(text)
        ) {
          best = text;
        }
        node = walker.nextNode();
      }
      if (best) return best;
    } catch {
      // Ignore walker errors and return empty.
    }
    return '';
  };

  const extractBackgroundImageUrl = (element: Element | null): string => {
    if (!element) return '';
    const style = element.getAttribute('style') ?? '';
    const match = style.match(/background-image\s*:\s*url\((['"]?)(.*?)\1\)/i);
    if (match?.[2]) return match[2];
    try {
      const view = element.ownerDocument?.defaultView;
      const computed = view?.getComputedStyle(element).backgroundImage ?? '';
      const computedMatch = computed.match(/url\((['"]?)(.*?)\1\)/i);
      if (computedMatch?.[2]) return computedMatch[2];
    } catch {
      // Computed styles may be unavailable in a parsed DOMParser document.
    }
    return '';
  };

  const isNoiseImage = (rawUrl: string, alt: string, className: string): boolean => {
    const text = `${alt} ${className} ${rawUrl}`;
    if (/\b(choice|badge|logo|icon|flag|avatar|sprite|wish_go_back|add to cart)\b/i.test(text)) {
      return true;
    }
    return /(?:^|[\/_.-])(choice|badge|icon|logo|flag)(?:[\/_.-]|$)/i.test(rawUrl);
  };

  const imageForContainer = (container: Element): string | undefined => {
    // Current wishlist cards put the real product image in a background-image picture div;
    // a separate small <img> may be a Choice/badge/icon asset.
    const pictureHost = container.querySelector(
      '[class*="pictureUrl" i], [class*="productCardImg" i] [style*="background-image" i]',
    );
    let raw = extractBackgroundImageUrl(pictureHost);
    if (!raw) {
      for (const image of Array.from(
        container.querySelectorAll(
          'img[data-src], img[data-lazy-src], img[data-original], img[src], img[srcset], source[srcset]',
        ),
      ).slice(0, 20)) {
        const alt = image.getAttribute('alt') ?? '';
        const className = typeof image.className === 'string' ? image.className : '';
        const width = Number(image.getAttribute('width') ?? 0);
        const height = Number(image.getAttribute('height') ?? 0);
        if (isNoiseImage('', alt, className)) continue;
        if ((width > 0 && width < 60) || (height > 0 && height < 60)) continue;
        const srcset = image.getAttribute('srcset') ?? '';
        const srcsetUrl =
          srcset
            .split(',')
            .map((part) => part.trim().split(/\s+/)[0] ?? '')
            .filter(Boolean)
            .pop() ?? '';
        const candidate =
          image.getAttribute('data-src') ||
          image.getAttribute('data-lazy-src') ||
          image.getAttribute('data-original') ||
          image.getAttribute('src') ||
          srcsetUrl;
        if (!candidate) continue;
        const resolvedCandidate = resolveUrl(candidate, false);
        if (!resolvedCandidate) continue;
        if (isNoiseImage(resolvedCandidate, alt, className)) continue;
        raw = candidate;
        break;
      }
    }
    if (!raw) {
      const backgroundHost =
        container.querySelector(
          '[class*="productCardImg" i] [style*="background-image" i], [style*="background-image" i]',
        ) ?? container;
      raw = extractBackgroundImageUrl(backgroundHost);
      if (raw && isNoiseImage(resolveUrl(raw, false), '', '')) raw = '';
    }
    const resolved = resolveUrl(raw, false);
    if (!resolved) return undefined;
    return resolved.replace(/(\.(?:jpe?g|png|webp|avif))_[^/]+$/i, '$1');
  };

  const priceForContainer = (container: Element): string | undefined => {
    for (const selector of [
      '[class*="price--price--" i]',
      '[class*="formatPriceInfo" i]',
      '[class*="price--current" i]',
      '[class*="current-price" i]',
      '[class*="sale-price" i]',
      '[class*="price" i]:not([class*="priceCut" i])',
    ]) {
      const element = container.querySelector(selector);
      const text = clean(element?.getAttribute('content') ?? element?.textContent ?? '', 120);
      if (text && /\d/.test(text) && !/off since/i.test(text)) return text;
    }
    const textMatch = clean(container.textContent, 800).match(PRICE_PATTERN);
    return textMatch?.[0] ? clean(textMatch[0], 120) : undefined;
  };

  const productIdFromContainer = (container: Element): string => {
    for (const attribute of [
      'data-product-id',
      'data-productid',
      'data-item-id',
      'data-itemid',
      'data-goods-id',
      'data-goodsid',
      'data-id',
    ]) {
      const value = container.getAttribute(attribute) ?? '';
      if (/^\d{5,20}$/.test(value)) return value;
    }
    return '';
  };

  const ratingForContainer = (
    container: Element,
  ): { ratingValue: string; ratingScale: string; ratingCount?: string } | null => {
    const candidates = [
      ...Array.from(
        container.querySelectorAll(
          '[aria-label*="star" i], [aria-label*="rating" i], [title*="out of" i], [data-rating], [class*="rating" i], [class*="star" i]',
        ),
      ).slice(0, 12),
      container,
    ];
    for (const element of candidates) {
      const text = clean(
        [
          element.getAttribute('aria-label'),
          element.getAttribute('title'),
          element.getAttribute('data-rating'),
          element.textContent,
        ]
          .filter(Boolean)
          .join(' '),
        240,
      );
      if (!text) continue;
      let match = text.match(
        /(\d+(?:[.,]\d+)?)\s*(?:\/\s*(\d+(?:[.,]\d+)?)|out of\s*(\d+(?:[.,]\d+)?))/i,
      );
      let value = match?.[1]?.replace(',', '.') ?? '';
      let scale = (match?.[2] ?? match?.[3] ?? '').replace(',', '.');
      if (!value || !scale) {
        match = text.match(/(\d+(?:[.,]\d+)?)\s*stars?/i);
        if (match?.[1]) {
          value = match[1].replace(',', '.');
          scale = '5';
        }
      }
      if (!value || !scale || Number(value) <= 0 || Number(value) > Number(scale)) continue;
      const containerText = clean(container.textContent, 800);
      const countMatch =
        containerText.match(
          /([\d.,]+)\s*(?:reviews?|ratings?|bewertungen|yorum(?:lar)?|de[gğ]erlendirme\w*|avis|valoraciones|recensioni)/i,
        ) || containerText.match(/\(([\d.,]+)\)/);
      const ratingCount = countMatch?.[1]?.replace(/[^\d]/g, '').slice(0, 18) ?? '';
      return {
        ratingValue: value.slice(0, 40),
        ratingScale: scale.slice(0, 40),
        ...(ratingCount ? { ratingCount } : {}),
      };
    }
    return null;
  };

  const addItem = (
    container: Element,
    link: Element | null,
    productId: string,
    urlOverride?: string,
  ): void => {
    if (result.items.length >= MAX_ITEMS) return;
    const key = `${listType}:${productId}`;
    if (seen.has(key)) return;
    const title = titleForContainer(container, link);
    if (!title) return;
    const url = urlOverride || resolveUrl(link?.getAttribute('href')) || '';
    if (!url) return;
    const imageUrl = imageForContainer(container);
    const priceText = priceForContainer(container);
    const rating = ratingForContainer(container);
    seen.add(key);
    result.items.push({
      retailer: 'aliexpress',
      retailerProductId: productId,
      title,
      url,
      ...(imageUrl ? { imageUrl } : {}),
      ...(priceText ? { priceText } : {}),
      ...(rating ?? {}),
      listType,
      position: result.items.length,
    });
  };

  const findContainer = (link: Element): Element | null => {
    let node: Element | null = link.parentElement;
    let fallback: Element | null = null;
    const rootNode = link.getRootNode() as Document | ShadowRoot;
    const rootElement =
      rootNode.nodeType === 9
        ? (rootNode as Document).body
        : ((rootNode as ShadowRoot).host ?? rootDocument.body);
    for (let depth = 0; depth < 12 && node && node !== rootElement; depth += 1) {
      if (node === rootDocument.body || node === rootDocument.documentElement) break;
      if (isExcludedRegion(node)) break;
      const links = Array.from(node.querySelectorAll(PRODUCT_LINK_SELECTOR));
      const ids = new Set<string>();
      for (const candidate of links.slice(0, 20)) {
        const id = idFromHref(candidate.getAttribute('href'));
        if (id) ids.add(id);
      }
      if (ids.size > 1) break;
      if (node.querySelector('img') || node.querySelector('picture')) {
        fallback = fallback ?? node;
      }
      const title = titleForContainer(node, link);
      if (title && (node.querySelector('img') || node.querySelector('picture') || depth <= 3)) {
        return node;
      }
      node = node.parentElement;
    }
    return fallback ?? link.parentElement;
  };

  // Pass 1: product cards exposing a numeric product id even when anchors/layout change.
  for (const container of queryAll(
    '[data-product-id], [data-productid], [data-item-id], [data-itemid], [data-goods-id], [data-goodsid], [data-id]',
    1000,
  )) {
    if (result.items.length >= MAX_ITEMS) break;
    if (isExcludedRegion(container)) continue;
    const productId = productIdFromContainer(container);
    if (!productId) continue;
    const link = container.querySelector(PRODUCT_LINK_SELECTOR);
    const url = link ? resolveUrl(link.getAttribute('href')) : '';
    const fallbackUrl = resolveUrl(`/item/${productId}.html`);
    addItem(container, link, productId, url || fallbackUrl);
  }

  // Pass 2: bounded product-link scan across the rendered DOM (obfuscated classes supported).
  for (const link of queryAll(PRODUCT_LINK_SELECTOR, 1600)) {
    if (result.items.length >= MAX_ITEMS) break;
    if (isExcludedRegion(link)) continue;
    const productId = idFromHref(link.getAttribute('href'));
    if (!productId) continue;
    const key = `${listType}:${productId}`;
    if (seen.has(key)) continue;
    const container = findContainer(link);
    if (!container || isExcludedRegion(container)) continue;
    addItem(container, link, productId);
  }

  // Pass 2b: current wish-manage detail cards (productCardV2 + operator sibling data-id).
  for (const card of queryAll(
    '[class*="productCardV2--productCard--" i], [class*="productCard" i], [class*="product-card" i]',
    1000,
  )) {
    if (result.items.length >= MAX_ITEMS) break;
    if (isExcludedRegion(card)) continue;
    let productId = productIdFromContainer(card);
    if (!productId) {
      const idScope =
        card.closest('[class*="editItemWrap" i], [class*="productCardWrap" i]') ??
        card.parentElement;
      const idHosts = [card, idScope, card.nextElementSibling].filter(
        (entry): entry is Element => Boolean(entry),
      );
      for (const host of idHosts) {
        for (const candidate of [
          host,
          ...Array.from(host.querySelectorAll('[data-id], [id^="product_"], [id^="item_"]')).slice(
            0,
            12,
          ),
        ]) {
          const values = [
            candidate.getAttribute('data-id'),
            candidate.getAttribute('id'),
          ].filter((value): value is string => Boolean(value));
          for (const value of values) {
            const match = value.match(/(?:^|[_-])(\d{5,20})$/);
            if (match?.[1]) {
              productId = match[1];
              break;
            }
          }
          if (productId) break;
        }
        if (productId) break;
      }
    }
    if (!productId) continue;
    const url = resolveUrl(`/item/${productId}.html`);
    if (!url) continue;
    addItem(card, null, productId, url);
  }

  // Pass 3: last-resort fallback from bounded embedded script JSON (new wish-manage pages
  // can render cards inside complex micro-frontend containers). Only runs if DOM gave zero.
  if (result.items.length === 0) {
    let combined = '';
    let scriptChars = 0;
    for (const script of Array.from(rootDocument.querySelectorAll('script'))) {
      if (scriptChars >= 800000 || result.items.length >= MAX_ITEMS) break;
      if (script.getAttribute('src')) continue;
      const text = script.textContent ?? '';
      if (!text || text.length > 512000) continue;
      if (!/productId|product_id|wishlist|wishList|goodsList|productList|itemList|favList/i.test(text)) {
        continue;
      }
      const slice = text.slice(0, 800000 - scriptChars);
      combined += `\n${slice}`;
      scriptChars += slice.length;
    }
    if (combined) {
      const decodeJsonString = (raw: string): string => {
        try {
          return JSON.parse(`"${raw.replace(/\r?\n/g, '\\n')}"`) as string;
        } catch {
          return raw
            .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) =>
              String.fromCharCode(Number.parseInt(hex, 16)),
            )
            .replace(/\\"/g, '"')
            .replace(/\\\//g, '/')
            .replace(/\\n/g, ' ')
            .replace(/\\\\/g, '\\');
        }
      };
      const productIdRegex = /"(?:productId|product_id|itemId|item_id)"\s*:\s*"?(\d{5,20})"?/g;
      let idMatch: RegExpExecArray | null = null;
      let examined = 0;
      while (
        (idMatch = productIdRegex.exec(combined)) &&
        examined < 220 &&
        result.items.length < MAX_ITEMS
      ) {
        examined += 1;
        const productId = idMatch[1];
        if (!productId) continue;
        const key = `${listType}:${productId}`;
        if (seen.has(key)) continue;
        const windowStart = Math.max(0, idMatch.index - 400);
        const windowEnd = Math.min(combined.length, idMatch.index + idMatch[0].length + 1600);
        const context = combined.slice(windowStart, windowEnd);
        const titleMatch = context.match(
          /"(?:displayTitle|productTitle|subject|title|goodsName|name)"\s*:\s*"((?:[^"\\]|\\.){2,500})"/,
        );
        if (!titleMatch?.[1]) continue;
        const title = clean(decodeJsonString(titleMatch[1]), 500);
        if (!title || /^(aliexpress|wishlist|wish list|online shopping)$/i.test(title)) continue;
        const priceMatch = context.match(
          /"(?:formattedPrice|priceText|salePrice|price)"\s*:\s*(?:"([^"]{1,80})"|\{[^{}]{0,220}"(?:amount|value|formattedPrice)"\s*:\s*"?([0-9.,]+)"?)/,
        );
        const priceRaw = priceMatch?.[1] ?? priceMatch?.[2] ?? '';
        const imageMatch = context.match(
          /"(?:imgUrl|imageUrl|imagePath|image|mainImage|picUrl)"\s*:\s*"((?:https?:)?\/\/[^"]+|\/\/[^"]+)"/,
        );
        const imageRaw = imageMatch?.[1] ? decodeJsonString(imageMatch[1]).replace(/\\\//g, '/') : '';
        const url =
          resolveUrl(`/item/${productId}.html`) || `${new URL(pageUrl).origin}/item/${productId}.html`;
        if (!url) continue;
        const imageUrl = imageRaw ? resolveUrl(imageRaw, false) : '';
        seen.add(key);
        result.items.push({
          retailer: 'aliexpress',
          retailerProductId: productId,
          title,
          url,
          ...(imageUrl
            ? { imageUrl: imageUrl.replace(/(\.(?:jpe?g|png|webp|avif))_[^/]+$/i, '$1') }
            : {}),
          ...(priceRaw ? { priceText: clean(priceRaw, 120) } : {}),
          listType,
          position: result.items.length,
        });
      }
    }
  }

  const nextSelectors = [
    'a[rel="next"]',
    'a[aria-label="Next" i]',
    'a[aria-label="Next page" i]',
    'a[title="Next" i]',
    '.pagination a[class*="next" i]',
    '[class*="pagination"] [class*="next" i]',
    'li.a-last a[href]',
  ];
  for (const selector of nextSelectors) {
    const nextLink = queryAll(selector, 1)[0] ?? null;
    const nextUrl = resolveUrl(nextLink?.getAttribute('href') ?? '');
    if (nextUrl && nextUrl !== pageUrl) {
      result.nextPageUrl = nextUrl;
      break;
    }
  }
  return result;
}
