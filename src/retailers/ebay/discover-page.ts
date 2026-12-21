import type { RetailerListDiscoveryResult } from '../shared/types';

/**
 * Read-only list discovery for eBay watchlist/cart pages.
 * Self-contained for chrome.scripting.executeScript({ func }) and direct calls on a parsed
 * DOMParser document. Never clicks, mutates, paginates automatically or bypasses
 * authentication/CAPTCHA; returns visible items only.
 */
export function discoverEbayListInPage(
  providedDocument?: Document,
  providedPageUrl?: string,
): RetailerListDiscoveryResult {
  const rootDocument: Document = providedDocument ?? document;
  const pageUrl: string = providedPageUrl ?? location.href;
  const MAX_ITEMS = 200;
  const EBAY_MARKETS = [
    'ebay.co.uk',
    'ebay.com.au',
    'ebay.com.be',
    'ebay.com.tr',
    'ebay.com.hk',
    'ebay.com.sg',
    'ebay.com.my',
    'ebay.com.mx',
    'ebay.com.br',
    'ebay.com.ar',
    'ebay.com',
    'ebay.de',
    'ebay.fr',
    'ebay.it',
    'ebay.es',
    'ebay.ca',
    'ebay.at',
    'ebay.ch',
    'ebay.ie',
    'ebay.nl',
    'ebay.pl',
    'ebay.ph',
    'ebay.co.jp',
    'ebay.co.kr',
    'ebay.in',
  ];
  const result: RetailerListDiscoveryResult = {
    retailer: 'ebay',
    pageType: 'unknown',
    items: [],
  };

  const clean = (value: unknown, maxLength = 500): string => {
    if (typeof value !== 'string') return '';
    return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
  };

  const ebayMarketFor = (hostname: string): string => {
    const host = hostname.toLowerCase().replace(/\.$/, '');
    for (const market of EBAY_MARKETS) {
      if (host === market || host.endsWith(`.${market}`)) return market;
    }
    return '';
  };

  const resolveUrl = (value: string | null | undefined, restrictHost = true): string => {
    if (!value) return '';
    try {
      const url = new URL(value, pageUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      if (url.username || url.password) return '';
      if (restrictHost && !ebayMarketFor(url.hostname)) return '';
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
        /\/itm\/(?:[^/]+\/)?(\d{10,15})(?:[/?]|$)/i,
        /\/p\/(\d{8,15})(?:[/?]|$)/i,
      ];
      for (const pattern of patterns) {
        const match = url.pathname.match(pattern);
        if (match?.[1]) return match[1];
      }
      const query = url.searchParams.get('itemId') ?? url.searchParams.get('item_id');
      if (query && /^\d{8,15}$/.test(query)) return query;
    } catch {
      // Ignore malformed href.
    }
    return '';
  };

  let market = '';
  try {
    const page = new URL(pageUrl);
    market = ebayMarketFor(page.hostname);
    if (!market) return result;
    const host = page.hostname.toLowerCase();
    const path = page.pathname.toLowerCase();
    if (
      host.startsWith('watchlist.') ||
      path.includes('watchlist') ||
      path.includes('/myebay/watch') ||
      path.includes('/sch/watching')
    ) {
      result.pageType = 'watchlist';
    } else if (
      host.startsWith('cart.') ||
      path === '/cart' ||
      path.startsWith('/cart/') ||
      path.includes('/buy/cart')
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
        'header, nav, footer, aside, [role="complementary"], [role="banner"], [role="contentinfo"], #gh, #gh-f, #glbfooter, [id*="recommend" i], [class*="recommend" i], [class*="similar" i], [class*="sponsor" i], [class*="carousel" i], [class*="advert" i], [data-testid*="recommend" i], [data-testid*="sponsor" i]',
      ),
    );

  const scope =
    rootDocument.querySelector('main') ??
    rootDocument.querySelector('#MainContent') ??
    rootDocument.body ??
    rootDocument.documentElement;
  const seen = new Set<string>();
  const listType = result.pageType === 'watchlist' ? 'watchlist' : 'cart';

  const findContainer = (link: Element): Element | null => {
    const direct = link.closest(
      '[data-item-id], [data-listing-id], [class*="watchlist" i], [class*="item-card" i], [class*="cart-item" i], li, article',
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
      container.querySelector('[class*="title" i], h2, h3, h4')?.textContent,
      link.textContent,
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
      'img[data-src], img[data-lazy-src], img[src*="ebayimg.com"], img[src]',
    );
    if (!image) return undefined;
    const raw =
      image.getAttribute('data-src') ||
      image.getAttribute('data-lazy-src') ||
      image.getAttribute('src') ||
      '';
    const resolved = resolveUrl(raw, false);
    if (!resolved) return undefined;
    return resolved.replace(/\/(s-l\d+|s-thumbnail|s-l64|s-l140|s-l225|s-l300|s-l400|s-l500)\./i, '/s-l1600.');
  };

  const priceForContainer = (container: Element): string | undefined => {
    for (const selector of [
      '.s-card__price',
      '[class*="price" i] .ux-textspans',
      '[class*="price" i]',
      '[data-testid*="price" i]',
    ]) {
      const element = container.querySelector(selector);
      const text = clean(element?.getAttribute('content') ?? element?.textContent ?? '', 120);
      if (text && /\d/.test(text)) return text;
    }
    return undefined;
  };

  let linkCount = 0;
  for (const rawLink of Array.from(scope.querySelectorAll('a[href*="/itm/"], a[href*="/p/"]'))) {
    if (linkCount >= 800 || result.items.length >= MAX_ITEMS) break;
    linkCount += 1;
    const link = rawLink;
    if (isExcludedRegion(link)) continue;
    const productId = idFromHref(link.getAttribute('href'));
    if (!productId) continue;
    const key = `${listType}:${productId}`;
    if (seen.has(key)) continue;
    const container = findContainer(link);
    if (!container || isExcludedRegion(container)) continue;
    const title = titleForContainer(container, link);
    if (!title) continue;
    const rawResolved = resolveUrl(link.getAttribute('href'));
    if (!rawResolved) continue;
    let itemUrl = rawResolved;
    try {
      const parsed = new URL(rawResolved);
      const canonical = new URL(`https://www.${market}/itm/${productId}`);
      if (parsed.pathname.includes('/p/')) itemUrl = rawResolved;
      else itemUrl = canonical.href;
    } catch {
      itemUrl = rawResolved;
    }
    const imageUrl = imageForContainer(container);
    const priceText = priceForContainer(container);
    seen.add(key);
    result.items.push({
      retailer: 'ebay',
      retailerProductId: productId,
      title,
      url: itemUrl,
      ...(imageUrl ? { imageUrl } : {}),
      ...(priceText ? { priceText } : {}),
      listType,
      position: result.items.length,
    });
  }

  const nextSelectors = [
    'a[rel="next"]',
    '.pagination__next a',
    'a.pagination__next',
    'a[aria-label="Next" i]',
    'a[aria-label="Next page" i]',
    'a[title="Next" i]',
    '[class*="pagination" i] a[class*="next" i]',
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
