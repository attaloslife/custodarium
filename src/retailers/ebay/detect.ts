import type { RetailerPageType } from '../shared/types';

export type EbayPageType = RetailerPageType;

export const EBAY_MARKETS: readonly string[] = [
  'ebay.com',
  'ebay.co.uk',
  'ebay.de',
  'ebay.fr',
  'ebay.it',
  'ebay.es',
  'ebay.ca',
  'ebay.com.au',
  'ebay.at',
  'ebay.ch',
  'ebay.ie',
  'ebay.nl',
  'ebay.pl',
  'ebay.com.be',
  'ebay.com.tr',
  'ebay.com.hk',
  'ebay.com.sg',
  'ebay.com.my',
  'ebay.ph',
  'ebay.co.jp',
  'ebay.co.kr',
  'ebay.in',
  'ebay.com.mx',
  'ebay.com.br',
  'ebay.com.ar',
];

export function normalizeEbayHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, '');
}

export function getEbayMarket(hostname: string): string | null {
  const host = normalizeEbayHostname(hostname);
  for (const market of EBAY_MARKETS) {
    if (host === market || host.endsWith(`.${market}`)) return market;
  }
  return null;
}

export function isEbayHost(hostname: string): boolean {
  return getEbayMarket(hostname) !== null;
}

export function isEbayProductHost(hostname: string): boolean {
  const host = normalizeEbayHostname(hostname);
  return getEbayMarket(host) !== null && !host.startsWith('cart.') && !host.startsWith('watchlist.');
}

export function parseEbayUrl(input: string | URL): URL | null {
  try {
    const url = input instanceof URL ? input : new URL(input);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    if (!isEbayHost(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

const ITEM_ID_PATTERNS = [
  /\/itm\/(?:[^/]+\/)?(\d{10,15})(?:[/?]|$)/i,
  /\/p\/(\d{8,15})(?:[/?]|$)/i,
];

export function extractEbayItemId(input: string | URL): string | null {
  const url = parseEbayUrl(input);
  if (!url) return null;
  for (const pattern of ITEM_ID_PATTERNS) {
    const match = url.pathname.match(pattern);
    if (match?.[1]) return match[1];
  }
  const queryId = url.searchParams.get('itemId') ?? url.searchParams.get('item_id');
  if (queryId && /^\d{8,15}$/.test(queryId)) return queryId;
  return null;
}

export function detectEbayPageType(input: string | URL): EbayPageType {
  const url = parseEbayUrl(input);
  if (!url) return 'unknown';
  const host = normalizeEbayHostname(url.hostname);
  const path = url.pathname.toLowerCase();
  if (
    host.startsWith('watchlist.') ||
    path.includes('watchlist') ||
    path.includes('/myebay/watch') ||
    path.includes('/sch/watching')
  ) {
    return 'watchlist';
  }
  if (
    host.startsWith('cart.') ||
    path === '/cart' ||
    path.startsWith('/cart/') ||
    path.includes('/buy/cart')
  ) {
    return 'cart';
  }
  if (
    extractEbayItemId(url) ||
    path.includes('/itm/') ||
    path.startsWith('/p/')
  ) {
    return 'product';
  }
  if (
    path.startsWith('/sch/') ||
    path.startsWith('/s/') ||
    url.searchParams.has('_nkw')
  ) {
    return 'search';
  }
  return 'unknown';
}

export function isEbayListUrl(input: string): boolean {
  const url = parseEbayUrl(input);
  if (!url) return false;
  const pageType = detectEbayPageType(url);
  return pageType === 'watchlist' || pageType === 'cart';
}

export function isEbayProductUrl(input: string): boolean {
  const url = parseEbayUrl(input);
  if (!url) return false;
  return detectEbayPageType(url) === 'product';
}

export function normalizeEbayUrl(input: string): string {
  const url = parseEbayUrl(input);
  if (!url) return input;
  const itemId = extractEbayItemId(url);
  if (!itemId) {
    try {
      const fallback = new URL(url.href);
      fallback.hash = '';
      for (const key of Array.from(fallback.searchParams.keys())) {
        if (/^(utm_.*|_trk.*|mkcid|mkrid|mkevt|siteid|campid|toolid|customid)$/i.test(key)) {
          fallback.searchParams.delete(key);
        }
      }
      return fallback.href.slice(0, 2048);
    } catch {
      return input;
    }
  }
  const market = getEbayMarket(url.hostname) ?? 'ebay.com';
  const canonical = new URL(`https://www.${market}/itm/${itemId}`);
  for (const key of ['var', 'hash']) {
    const value = url.searchParams.get(key);
    if (value && /^[A-Za-z0-9_-]{1,80}$/.test(value)) canonical.searchParams.set(key, value);
  }
  return canonical.href.slice(0, 2048);
}
