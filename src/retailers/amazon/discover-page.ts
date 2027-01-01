import type { AmazonListDiscoveryResult, AmazonListType } from '../shared/types';

/**
 * Read-only list discovery for Amazon wishlist/cart pages.
 * Self-contained for chrome.scripting.executeScript({ func }) and direct calls on a parsed
 * DOMParser document. Never clicks, mutates, paginates automatically or bypasses
 * authentication/CAPTCHA; returns visible items only.
 */
export function discoverAmazonListInPage(
  providedDocument?: Document,
  providedPageUrl?: string,
): AmazonListDiscoveryResult {
  const rootDocument: Document = providedDocument ?? document;
  const pageUrl: string = providedPageUrl ?? location.href;
  const MAX_ITEMS = 1000;
  const MAX_CONTAINERS = 1500;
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
      const url = new URL(value, pageUrl);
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
      const url = new URL(value, pageUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      if (url.username || url.password) return '';
      if (!/^(?:[^.]+\.)*amazon\./i.test(url.hostname)) return '';
      return url.href.slice(0, 2048);
    } catch {
      return '';
    }
  };

  try {
    const page = new URL(pageUrl);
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
  const EXCLUDED_ITEM_PATTERN =
    /\b(amazon\s+visa|visa\s+card|amex|american\s+express|monthly\s+payments?|credit\s+card|amazon\s+business\s+card|payment\s+plan|kreditkarte|ratenzahlung|finanzierung)\b/i;
  const SPONSORED_TEXT_PATTERN = /\b(sponsored|gesponsert|anzeige)\b/i;
  const isExcludedRegion = (element: Element | null): boolean =>
    Boolean(
      element?.closest(
        'header, nav, footer, aside, [role="complementary"], #navbar, #nav-main, #nav-hamburger-menu, #nav-assist, #navFooter, #rhf, [id*="nav-assist" i], [id*="recommend" i], [class*="recommend" i], [id*="similar" i], [class*="similar" i], [id*="sims" i], [data-cel-widget*="sims" i], [id*="sponsor" i], [class*="sponsor" i], [data-cel-widget*="sponsor" i], [data-component-type*="sponsored" i], [data-testid*="recommend" i], [class*="carousel" i], [data-a-carousel-options]',
      ),
    );

  const isPromotionalItem = (
    container: Element,
    title: string,
    asin: string,
  ): boolean => {
    if (EXCLUDED_ITEM_PATTERN.test(title) || EXCLUDED_ITEM_PATTERN.test(asin)) return true;
    if (
      container.querySelector(
        '.puis-sponsored-label-text, .s-sponsored-label-text, [aria-label*="Sponsored" i], [data-component-type*="sponsored" i]',
      )
    ) {
      return true;
    }
    const leadingText = clean(container.textContent, 80);
    return SPONSORED_TEXT_PATTERN.test(leadingText);
  };

  const asinFromHref = (href: string | null | undefined): string => {
    const resolved = resolveUrl(href);
    if (!resolved) return '';
    try {
      const url = new URL(resolved);
      const patterns = [
        /\/dp\/([A-Z0-9]{10})(?:[/?]|$)/i,
        /\/gp\/product\/([A-Z0-9]{10})(?:[/?]|$)/i,
        /\/gp\/aw\/d\/([A-Z0-9]{10})(?:[/?]|$)/i,
        /\/product\/([A-Z0-9]{10})(?:[/?]|$)/i,
      ];
      for (const pattern of patterns) {
        const match = url.pathname.match(pattern);
        if (match?.[1]) return match[1].toUpperCase();
      }
      const query = url.searchParams.get('asin') ?? url.searchParams.get('ASIN');
      if (isAsin(query)) return query.toUpperCase();
    } catch {
      // Ignore malformed href.
    }
    return '';
  };

  const SAVED_FOR_LATER_SELECTOR = [
    '#savedCartViewForm',
    '#save-for-later',
    '#saved-for-later',
    '#sc-saved-cart',
    '#sc-saved-cart-list',
    '[id*="saved-cart" i]',
    '[id*="savedcart" i]',
    '[id*="saved-for-later" i]',
    '[id*="save-for-later" i]',
    '[data-name*="saved" i]',
    '[data-name*="später" i]',
    '[data-testid*="saved" i]',
    '[class*="saved-cart" i]',
    '[class*="saved-for-later" i]',
    '[class*="save-for-later" i]',
    '[data-cel-widget*="saved" i]',
    '[aria-label*="saved for later" i]',
  ].join(', ');
  const ACTIVE_CART_SELECTOR = [
    '#activeCartViewForm',
    '#sc-active-cart',
    '[id*="active-cart" i]',
    '[id*="activecart" i]',
    '[class*="active-cart" i]',
    '[data-name="Active Items"]',
    '[data-name*="active" i]',
  ].join(', ');
  const SAVED_HEADING_PATTERN =
    /\b(saved for later|save for later|gespeichert f(?:ü|ue)r sp(?:ä|ae)ter|f(?:ü|ue)r sp(?:ä|ae)ter gespeichert|enregistr(?:é|e) pour plus tard|guardado para m(?:á|a)s tarde|salvato per dopo|daha sonra i(?:ç|c)in kaydedilenler|daha sonra kaydedilenler|opgeslagen voor later|zapisz na p(?:ó|o)?(?:ź|z)niej|zapisane na p(?:ó|o)?(?:ź|z)niej|sparat f(?:ö|o)r senare)\b/i;

  const listTypeForContainer = (container: Element): AmazonListType => {
    if (result.pageType === 'wishlist') return 'wishlist';
    if (container.closest(SAVED_FOR_LATER_SELECTOR)) return 'saved-for-later';
    if (container.closest(ACTIVE_CART_SELECTOR)) return 'cart';
    // Localized/unfamiliar markup fallback: look for a nearby Saved-for-Later heading
    // without crossing into a shared ancestor that also wraps the active cart.
    let ancestor: Element | null = container.parentElement;
    for (let depth = 0; ancestor && ancestor !== rootDocument.body && depth < 8; depth += 1) {
      if (ancestor.matches(ACTIVE_CART_SELECTOR)) break;
      if (ancestor.querySelector(ACTIVE_CART_SELECTOR)) break;
      const headingText = clean(
        Array.from(
          ancestor.querySelectorAll(
            ':scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > div > h1, :scope > div > h2, :scope > div > h3, :scope > header',
          ),
        )
          .slice(0, 4)
          .map((heading) => heading.textContent ?? '')
          .join(' '),
        160,
      );
      if (SAVED_HEADING_PATTERN.test(headingText)) return 'saved-for-later';
      ancestor = ancestor.parentElement;
    }
    return 'cart';
  };

  const titleForContainer = (container: Element, link: Element | null): string => {
    const candidates = [
      link?.textContent,
      link?.getAttribute('title'),
      container.querySelector('a[id^="itemName"], a.a-link-normal span')?.textContent,
      container.querySelector('img[alt]')?.getAttribute('alt'),
      container.querySelector('h2, h3, .a-size-base-plus, .a-size-medium')?.textContent,
    ];
    for (const candidate of candidates) {
      const text = clean(candidate, 500);
      if (text && text.length >= 2) return text;
    }
    return '';
  };

  const imageForContainer = (container: Element): string | undefined => {
    const imageEl = container.querySelector(
      'img[data-old-hires], img[data-a-dynamic-image], img[data-src], img[src]',
    );
    return (
      resolveHttpUrl(imageEl?.getAttribute('data-old-hires')) ||
      resolveHttpUrl(imageEl?.getAttribute('data-src')) ||
      resolveHttpUrl(imageEl?.getAttribute('src')) ||
      undefined
    );
  };

  const priceForContainer = (container: Element): string | undefined =>
    clean(
      container.querySelector('.a-price .a-offscreen, .a-offscreen, [data-price]')?.textContent ??
        container.querySelector('.a-price')?.textContent ??
        '',
      120,
    ) || undefined;

  const addFoundItem = (
    container: Element,
    asin: string,
    link: Element | null,
  ): void => {
    if (result.items.length >= MAX_ITEMS) return;
    const listType = listTypeForContainer(container);
    const key = `${listType}:${asin}`;
    if (seen.has(key)) return;
    const title = titleForContainer(container, link);
    if (!title || isPromotionalItem(container, title, asin)) return;
    const href = resolveUrl(link?.getAttribute('href'));
    const imageUrl = imageForContainer(container);
    const priceText = priceForContainer(container);
    seen.add(key);
    result.items.push({
      retailer: 'amazon',
      retailerProductId: asin,
      title,
      url: href || resolveUrl(`${new URL(pageUrl).origin}/dp/${asin}`),
      ...(imageUrl ? { imageUrl } : {}),
      ...(priceText ? { priceText } : {}),
      listType,
      position: result.items.length,
    });
  };

  // Pass 1: cart/wishlist containers exposing data-asin.
  const candidates = Array.from(rootDocument.querySelectorAll('[data-asin]')).slice(0, MAX_CONTAINERS);
  for (const container of candidates) {
    if (result.items.length >= MAX_ITEMS) break;
    if (isExcludedRegion(container)) continue;
    const asinRaw = container.getAttribute('data-asin');
    if (!isAsin(asinRaw)) continue;
    const asin = asinRaw.toUpperCase();
    const link = container.querySelector(
      'a[href*="/dp/"], a[href*="/gp/product/"], a[href*="/gp/aw/d/"], a[href*="/product/"]',
    );
    if (!link && !container.matches('.sc-list-item, [data-name="Active Items"] [data-asin]')) {
      continue;
    }
    addFoundItem(container, asin, link);
  }

  // Pass 1b: Saved-for-Later sections whose items omit data-asin or use different markup.
  if (result.pageType === 'cart') {
    const savedRoots = Array.from(
      rootDocument.querySelectorAll(SAVED_FOR_LATER_SELECTOR),
    ).slice(0, 40);
    for (const savedRoot of savedRoots) {
      if (result.items.length >= MAX_ITEMS) break;
      if (isExcludedRegion(savedRoot)) continue;
      const savedLinks = Array.from(
        savedRoot.querySelectorAll(
          'a[id^="itemName"], a[href*="/dp/"], a[href*="/gp/product/"], a[href*="/gp/aw/d/"], a[href*="/product/"]',
        ),
      ).slice(0, 1000);
      for (const link of savedLinks) {
        if (result.items.length >= MAX_ITEMS) break;
        const asin = asinFromHref(link.getAttribute('href'));
        if (!asin) continue;
        const container =
          link.closest(
            '.sc-list-item, [data-asin], li, [data-id], [data-itemid], [id^="item_"], [data-reposition-action-params]',
          ) ?? link.parentElement;
        if (!container) continue;
        addFoundItem(container, asin, link);
      }
    }
  }

  // Pass 2: wishlist-style item containers without data-asin (item id / title links).
  // When the classic list container exists, scope strictly to it to avoid side promo widgets.
  const wishlistListRoot = rootDocument.querySelector('#g-items');
  const itemContainerSelector =
    '[data-id], [data-itemid], [id^="item_"], .g-item-sortable, [data-reposition-action-params], [data-testid*="wishlist-item" i]';
  const itemContainers = (
    wishlistListRoot
      ? Array.from(wishlistListRoot.querySelectorAll(itemContainerSelector))
      : Array.from(rootDocument.querySelectorAll(itemContainerSelector))
  ).slice(0, MAX_CONTAINERS);
  for (const container of itemContainers) {
    if (result.items.length >= MAX_ITEMS) break;
    if (isExcludedRegion(container)) continue;
    const link =
      container.querySelector('a[id^="itemName"], a[href*="/dp/"], a[href*="/gp/product/"]') ??
      container.querySelector('a[href*="/gp/aw/d/"], a[href*="/product/"]');
    if (!link) continue;
    const asin = asinFromHref(link.getAttribute('href'));
    if (!asin) continue;
    addFoundItem(container, asin, link);
  }

  // Pass 3: conservative fallback product links in main content, only when no structured
  // items were found (e.g. private/lazy-rendered wishlists with unfamiliar markup).
  const productLinks = result.items.length === 0
    ? Array.from(
        rootDocument.querySelectorAll(
          'a[href*="/dp/"], a[href*="/gp/product/"], a[href*="/gp/aw/d/"], a[href*="/product/"]',
        ),
      ).slice(0, 1600)
    : [];
  for (const link of productLinks) {
    if (result.items.length >= MAX_ITEMS) break;
    if (isExcludedRegion(link)) continue;
    const asin = asinFromHref(link.getAttribute('href'));
    if (!asin) continue;
    let container = link.closest(
      '[data-asin], [data-id], [data-itemid], [id^="item_"], .g-item-sortable, [data-reposition-action-params], [data-testid*="wishlist-item" i], li',
    );
    if (!container || container === rootDocument.body) {
      let candidate: Element | null = link.parentElement;
      container = null;
      for (let depth = 0; depth < 6 && candidate && candidate !== rootDocument.body; depth += 1) {
        if (
          candidate.querySelector('img') &&
          (candidate.querySelector('.a-price') || candidate.querySelector('.a-offscreen') || candidate.matches('[data-id], [data-itemid], li'))
        ) {
          container = candidate;
          break;
        }
        candidate = candidate.parentElement;
      }
    }
    if (!container) {
      container = link.parentElement;
    }
    if (!container) continue;
    addFoundItem(container, asin, link);
  }

  const nextLink = rootDocument.querySelector('a[rel="next"], li.a-last a[href]');
  const nextPageUrl = resolveUrl(nextLink?.getAttribute('href')) || undefined;
  if (nextPageUrl) result.nextPageUrl = nextPageUrl;
  return result;
}
