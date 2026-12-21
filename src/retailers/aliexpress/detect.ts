import type { RetailerPageType } from '../shared/types';

export type AliExpressPageType = RetailerPageType;

const ALIEXPRESS_HOST_PATTERN = /^(?:[^.]+\.)*aliexpress\.(?:com|us)$/i;
const PRODUCT_ID_PATTERNS = [
  /\/item\/(?:[^/]+\/)?(\d{5,20})(?:\.html)?(?:[/?]|$)/i,
  /\/i\/(\d{5,20})(?:\.html)?(?:[/?]|$)/i,
];

export function normalizeAliExpressHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, '');
}

export function isAliExpressHost(hostname: string): boolean {
  return ALIEXPRESS_HOST_PATTERN.test(normalizeAliExpressHostname(hostname));
}

export function aliexpressRetailerHost(hostname: string): string {
  const host = normalizeAliExpressHostname(hostname);
  return host === 'aliexpress.us' || host.endsWith('.aliexpress.us')
    ? 'aliexpress.us'
    : 'aliexpress.com';
}

export function parseAliExpressUrl(input: string | URL): URL | null {
  try {
    const url = input instanceof URL ? input : new URL(input);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    if (!isAliExpressHost(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

export function extractAliExpressProductId(input: string | URL): string | null {
  const url = parseAliExpressUrl(input);
  if (!url) return null;
  for (const pattern of PRODUCT_ID_PATTERNS) {
    const match = url.pathname.match(pattern);
    if (match?.[1]) return match[1];
  }
  const queryId = url.searchParams.get('productId') ?? url.searchParams.get('product_id');
  if (queryId && /^\d{5,20}$/.test(queryId)) return queryId;
  return null;
}

export function detectAliExpressPageType(input: string | URL): AliExpressPageType {
  const url = parseAliExpressUrl(input);
  if (!url) return 'unknown';
  const host = normalizeAliExpressHostname(url.hostname);
  const path = url.pathname.toLowerCase();
  const hash = url.hash.toLowerCase();
  const looksLikeWishlist =
    !path.startsWith('/w/') &&
    !url.searchParams.has('SearchText') &&
    (host.startsWith('wishlist.') ||
      path.includes('wishlist') ||
      path.includes('/wish-list') ||
      path.includes('/wish-manage') ||
      path.includes('/wish_manage') ||
      /(?:^|\/)wish(?:\/|\.|$)/.test(path) ||
      hash.includes('wishlist') ||
      hash.includes('wish-manage'));
  if (looksLikeWishlist) {
    return 'wishlist';
  }
  if (
    host.startsWith('cart.') ||
    path.includes('/cart') ||
    path.includes('/shoppingcart')
  ) {
    return 'cart';
  }
  if (path.startsWith('/w/') || path.includes('/wholesale') || url.searchParams.has('SearchText')) {
    return 'search';
  }
  if (extractAliExpressProductId(url) || path.includes('/item/') || path.includes('/i/')) {
    return 'product';
  }
  return 'unknown';
}

export function isAliExpressListUrl(input: string): boolean {
  const url = parseAliExpressUrl(input);
  if (!url) return false;
  const pageType = detectAliExpressPageType(url);
  return pageType === 'wishlist' || pageType === 'cart';
}

export function isAliExpressProductUrl(input: string): boolean {
  const url = parseAliExpressUrl(input);
  if (!url) return false;
  return detectAliExpressPageType(url) === 'product';
}

export function normalizeAliExpressUrl(input: string): string {
  const url = parseAliExpressUrl(input);
  if (!url) return input;
  const productId = extractAliExpressProductId(url);
  if (!productId) {
    try {
      const fallback = new URL(url.href);
      fallback.hash = '';
      for (const key of Array.from(fallback.searchParams.keys())) {
        if (/^(utm_.*|spm|scm|aff_.*|gps-id|pdp_npi|gatewayAdapt)$/i.test(key)) {
          fallback.searchParams.delete(key);
        }
      }
      return fallback.href.slice(0, 2048);
    } catch {
      return input;
    }
  }
  const retailerHost = aliexpressRetailerHost(url.hostname);
  const canonical = new URL(
    `https://www.${retailerHost === 'aliexpress.us' ? 'aliexpress.us' : 'aliexpress.com'}/item/${productId}.html`,
  );
  for (const key of ['skuId', 'sku_id']) {
    const value = url.searchParams.get(key);
    if (value && /^[A-Za-z0-9_-]{1,80}$/.test(value)) canonical.searchParams.set(key, value);
  }
  return canonical.href.slice(0, 2048);
}
