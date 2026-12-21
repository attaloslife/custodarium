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
    if (typeof value !== 'string') return '';
    return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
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
    if (host.startsWith('wishlist.') || path.includes('/wishlist') || path.includes('/my-wishlist')) {
      result.pageType = 'wishlist';
    } else if (
      host.startsWith('cart.') ||
      path.includes('/cart') ||
      path.includes('/shoppingcart')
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

  const scope = rootDocument.querySelector('main') ?? rootDocument.body ?? rootDocument.documentElement;
  const seen = new Set<string>();
  const listType = result.pageType === 'wishlist' ? 'wishlist' : 'cart';

  const findContainer = (link: Element): Element | null => {
    const direct = link.closest(
      '[data-product-id], [data-item-id], [data-id], [class*="wishlist-item" i], [class*="cart-item" i], [class*="product-card" i], [class*="product-item" i], li, article',
    );
    if (direct && direct !== scope && !isExcludedRegion(direct)) return direct;
    let candidate: Element | null = link.parentElement;
    for (let depth = 0; depth < 6 && candidate && candidate !== scope; depth += 1) {
      if (
        candidate.querySelector('img') &&
        (candidate.querySelector('[class*="price" i]') ||
          candidate.querySelector('button') ||
          candidate.matches('li, article'))
      ) {
        return candidate;
      }
      candidate = candidate.parentElement;
    }
    return link.parentElement;
  };

  const titleForContainer = (container: Element, link: Element): string => {
    const candidates = [
      link.getAttribute('title'),
      link.textContent,
      container.querySelector('[class*="title" i], h2, h3, h4')?.textContent,
      container.querySelector('img[alt]')?.getAttribute('alt'),
    ];
    for (const candidate of candidates) {
      const text = clean(candidate, 500);
      if (text.length >= 2 && !/^(view|open|details|select)$/i.test(text)) return text;
    }
    return '';
  };

  const imageForContainer = (container: Element): string | undefined => {
    const image = container.querySelector(
      'img[data-src], img[data-lazy-src], img[data-original], img[src], img[srcset]',
    );
    if (!image) return undefined;
    const raw =
      image.getAttribute('data-src') ||
      image.getAttribute('data-lazy-src') ||
      image.getAttribute('data-original') ||
      image.getAttribute('src') ||
      '';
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
    return undefined;
  };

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
    const title = titleForContainer(container, link);
    if (!title) continue;
    const url = resolveUrl(link.getAttribute('href')) || '';
    if (!url) continue;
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
