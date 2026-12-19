import type { AmazonListDiscoveryResult, AmazonListType } from '../shared/types';

/**
 * Read-only list discovery for Amazon wishlist/cart pages.
 * Self-contained for chrome.scripting.executeScript({ func }). Never clicks, mutates,
 * paginates automatically or bypasses authentication/CAPTCHA; returns visible items only.
 */
export function discoverAmazonListInPage(): AmazonListDiscoveryResult {
  const MAX_ITEMS = 200;
  const MAX_CONTAINERS = 500;
  const result: AmazonListDiscoveryResult = {
    retailer: 'amazon',
    pageType: 'unknown',
    items: [],
  };

  const clean = (value: unknown, maxLength = 500): string => {
    if (typeof value !== 'string') return '';
    return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
  };

  const resolveHttpUrl = (value: string | null | undefined): string => {
    if (!value) return '';
    try {
      const url = new URL(value, location.href);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      if (url.username || url.password) return '';
      return url.href.slice(0, 2048);
    } catch {
      return '';
    }
  };

  const resolveUrl = (value: string | null | undefined): string => {
    if (!value) return '';
    try {
      const url = new URL(value, location.href);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      if (url.username || url.password) return '';
      if (!/^(?:[^.]+\.)*amazon\./i.test(url.hostname)) return '';
      return url.href.slice(0, 2048);
    } catch {
      return '';
    }
  };

  try {
    const page = new URL(location.href);
    if (!/^(?:[^.]+\.)*amazon\./i.test(page.hostname)) {
      return result;
    }
    const path = page.pathname.toLowerCase();
    if (path.includes('/wishlist') || path.includes('/registry') || page.searchParams.get('listType') === 'wishlist') {
      result.pageType = 'wishlist';
    } else if (path.includes('/cart')) {
      result.pageType = 'cart';
    } else {
      return result;
    }
  } catch {
    return result;
  }

  const isAsin = (value: string | null): value is string => Boolean(value && /^[A-Z0-9]{10}$/i.test(value));
  const seen = new Set<string>();

  const candidates = Array.from(document.querySelectorAll('[data-asin]')).slice(0, MAX_CONTAINERS);
  for (const container of candidates) {
    if (result.items.length >= MAX_ITEMS) break;
    const asinRaw = container.getAttribute('data-asin');
    if (!isAsin(asinRaw)) continue;
    const asin = asinRaw.toUpperCase();

    const link = container.querySelector('a[href*="/dp/"], a[href*="/gp/product/"]');
    const href = resolveUrl(link?.getAttribute('href'));
    if (!link && !container.matches('.sc-list-item, [data-name="Active Items"] [data-asin]')) {
      continue;
    }
    const title = clean(
      link?.textContent ||
        container.querySelector('img[alt]')?.getAttribute('alt') ||
        container.querySelector('h2, .a-size-base-plus, .a-size-medium')?.textContent ||
        '',
      500,
    );
    if (!title) continue;

    const imageEl = container.querySelector('img[data-old-hires], img[data-a-dynamic-image], img[src]');
    const imageUrl =
      resolveHttpUrl(imageEl?.getAttribute('data-old-hires')) ||
      resolveHttpUrl(imageEl?.getAttribute('src')) ||
      undefined;
    const priceText =
      clean(container.querySelector('.a-price .a-offscreen, .a-offscreen')?.textContent ?? '', 120) ||
      undefined;

    let listType: AmazonListType = result.pageType === 'wishlist' ? 'wishlist' : 'cart';
    const ancestorText = clean(
      container.closest('[data-name="Saved for Later"], #saved-for-later, [id*="saved-for-later" i]')
        ? 'saved-for-later'
        : '',
      50,
    );
    if (ancestorText === 'saved-for-later') listType = 'saved-for-later';

    const key = `${listType}:${asin}`;
    if (seen.has(key)) continue;
    seen.add(key);

    result.items.push({
      retailer: 'amazon',
      retailerProductId: asin,
      title,
      url: href || resolveUrl(`${location.origin}/dp/${asin}`),
      ...(imageUrl ? { imageUrl } : {}),
      ...(priceText ? { priceText } : {}),
      listType,
      position: result.items.length,
    });
  }

  const nextLink = document.querySelector('a[rel="next"], li.a-last a[href]');
  const nextPageUrl = resolveUrl(nextLink?.getAttribute('href')) || undefined;
  if (nextPageUrl) result.nextPageUrl = nextPageUrl;
  return result;
}
