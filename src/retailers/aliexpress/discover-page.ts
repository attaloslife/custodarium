import type { RetailerListDiscoveryResult } from '../shared/types';

/**
 * Read-only list discovery for AliExpress wishlist/cart pages.
 * Self-contained for chrome.scripting.executeScript({ func }) and direct calls on a parsed
 * DOMParser document. Never clicks, mutates, paginates automatically or bypasses
 * authentication/CAPTCHA; returns visible items only.
 */
export function discoverAliExpressListInPage(
  providedDocument?: Document,
  providedPageUrl?: string,
): RetailerListDiscoveryResult {
  const rootDocument: Document = providedDocument ?? document;
  const pageUrl: string = providedPageUrl ?? location.href;
  const MAX_ITEMS = 200;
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
      const query = url.searchParams.get('productId') ?? url.searchParams.get('product_id');
      if (query && /^\d{5,20}$/.test(query)) return query;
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

  const scope = rootDocument.body ?? rootDocument.documentElement;
  const seen = new Set<string>();
  const listType = result.pageType === 'wishlist' ? 'wishlist' : 'cart';
  const PRICE_PATTERN =
    /(?:US\s*\$|C\s*\$|CA\s*\$|A\s*\$|AU\s*\$|R\s*\$|[\u0024\u20ac\u00a3\u00a5\u20ba\u20bd\u20b9\u20a9\u20b4]|\b(?:USD|EUR|GBP|TRY|CAD|AUD|BRL|RUB|JPY|INR|PLN|SEK|KRW)\b)\s*\d[\d.,']*|\d[\d.,']*\s*(?:USD|EUR|GBP|TRY|CAD|AUD|BRL|RUB|JPY|INR|PLN|SEK|KRW)\b/i;

  const findContainer = (link: Element): Element | null => {
    const direct = link.closest(
      '[data-product-id], [data-item-id], [data-itemid], [data-id], [class*="wishlist-item" i], [class*="cart-item" i], [class*="product-card" i], [class*="product-item" i], li, article',
    );
    if (direct && direct !== scope && !isExcludedRegion(direct)) return direct;
    let candidate: Element | null = link.parentElement;
    for (let depth = 0; depth < 8 && candidate && candidate !== scope; depth += 1) {
      const text = candidate.textContent ?? '';
      if (
        candidate.querySelector('img') &&
        (PRICE_PATTERN.test(text) ||
          Boolean(candidate.querySelector('[class*="price" i]')) ||
          Boolean(candidate.querySelector('button')) ||
          candidate.matches('li, article'))
      ) {
        return candidate;
      }
      candidate = candidate.parentElement;
    }
    return link.parentElement;
  };

  const titleForContainer = (container: Element, link: Element | null): string => {
    const candidates = [
      link?.getAttribute('title'),
      link?.getAttribute('aria-label'),
      link?.textContent,
      container.querySelector('[class*="title" i], h2, h3, h4, h5')?.textContent,
      container.querySelector('img[alt]')?.getAttribute('alt'),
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
      const walker = rootDocument.createTreeWalker(container, 4);
      let node = walker.nextNode();
      let best = '';
      let count = 0;
      while (node && count < 150) {
        count += 1;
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

  const imageForContainer = (container: Element): string | undefined => {
    const image = container.querySelector(
      'img[data-src], img[data-lazy-src], img[data-original], img[src], img[srcset]',
    );
    if (!image) return undefined;
    const srcset = image.getAttribute('srcset') ?? '';
    const srcsetUrl = srcset
      .split(',')
      .map((part) => part.trim().split(/\s+/)[0] ?? '')
      .filter(Boolean)
      .pop() ?? '';
    const raw =
      image.getAttribute('data-src') ||
      image.getAttribute('data-lazy-src') ||
      image.getAttribute('data-original') ||
      image.getAttribute('src') ||
      srcsetUrl;
    const resolved = resolveUrl(raw, false);
    if (!resolved) return undefined;
    return resolved.replace(/(\.(?:jpe?g|png|webp|avif))_[^/]+$/i, '$1');
  };

  const priceForContainer = (container: Element): string | undefined => {
    for (const selector of [
      '[class*="price--current" i]',
      '[class*="current-price" i]',
      '[class*="sale-price" i]',
      '[class*="price" i]',
    ]) {
      const element = container.querySelector(selector);
      const text = clean(element?.getAttribute('content') ?? element?.textContent ?? '', 120);
      if (text && /\d/.test(text)) return text;
    }
    const textMatch = clean(container.textContent, 800).match(PRICE_PATTERN);
    return textMatch?.[0] ? clean(textMatch[0], 120) : undefined;
  };

  const productIdFromContainer = (container: Element): string => {
    for (const attribute of ['data-product-id', 'data-item-id', 'data-itemid', 'data-id']) {
      const value = container.getAttribute(attribute) ?? '';
      if (/^\d{5,20}$/.test(value)) return value;
    }
    return '';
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
    seen.add(key);
    result.items.push({
      retailer: 'aliexpress',
      retailerProductId: productId,
      title,
      url,
      ...(imageUrl ? { imageUrl } : {}),
      ...(priceText ? { priceText } : {}),
      listType,
      position: result.items.length,
    });
  };

  // Pass 1: product cards exposing a numeric product id even when anchors/layout change.
  for (const container of Array.from(
    scope.querySelectorAll('[data-product-id], [data-item-id], [data-itemid], [data-id]'),
  ).slice(0, 500)) {
    if (result.items.length >= MAX_ITEMS) break;
    if (isExcludedRegion(container)) continue;
    const productId = productIdFromContainer(container);
    if (!productId) continue;
    const link = container.querySelector('a[href*="/item/"], a[href*="/i/"]');
    const url = link ? resolveUrl(link.getAttribute('href')) : '';
    const fallbackUrl = resolveUrl(`/item/${productId}.html`);
    addItem(container, link, productId, url || fallbackUrl);
  }

  // Pass 2: bounded product-link scan across main content (obfuscated classes supported).
  let linkCount = 0;
  for (const link of Array.from(
    scope.querySelectorAll('a[href*="/item/"], a[href*="/i/"]'),
  )) {
    if (linkCount >= 800 || result.items.length >= MAX_ITEMS) break;
    linkCount += 1;
    if (isExcludedRegion(link)) continue;
    const productId = idFromHref(link.getAttribute('href'));
    if (!productId) continue;
    const key = `${listType}:${productId}`;
    if (seen.has(key)) continue;
    const container = findContainer(link);
    if (!container || isExcludedRegion(container)) continue;
    addItem(container, link, productId);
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
    let nextLink: Element | null = null;
    try {
      nextLink = rootDocument.querySelector(selector);
    } catch {
      nextLink = null;
    }
    const nextUrl = resolveUrl(nextLink?.getAttribute('href') ?? '');
    if (nextUrl && nextUrl !== pageUrl) {
      result.nextPageUrl = nextUrl;
      break;
    }
  }
  return result;
}
