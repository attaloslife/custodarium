import type {
  AmazonListType,
  AmazonMarket,
  AmazonPageType,
  RetailerCapabilities,
} from '../shared/types';

export const AMAZON_MARKETS: readonly AmazonMarket[] = [
  { domain: 'amazon.com', currency: 'USD', language: 'en' },
  { domain: 'amazon.de', currency: 'EUR', language: 'de' },
  { domain: 'amazon.co.uk', currency: 'GBP', language: 'en' },
  { domain: 'amazon.fr', currency: 'EUR', language: 'fr' },
  { domain: 'amazon.it', currency: 'EUR', language: 'it' },
  { domain: 'amazon.es', currency: 'EUR', language: 'es' },
  { domain: 'amazon.com.tr', currency: 'TRY', language: 'tr' },
  { domain: 'amazon.ca', currency: 'CAD', language: 'en' },
  { domain: 'amazon.co.jp', currency: 'JPY', language: 'ja' },
  { domain: 'amazon.com.au', currency: 'AUD', language: 'en' },
  { domain: 'amazon.nl', currency: 'EUR', language: 'nl' },
  { domain: 'amazon.pl', currency: 'PLN', language: 'pl' },
  { domain: 'amazon.com.be', currency: 'EUR', language: 'fr' },
  { domain: 'amazon.se', currency: 'SEK', language: 'sv' },
];

const VARIANT_QUERY_PARAMS = ['th', 'psc', 'smid', 'm'];

export function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, '');
}

export function getAmazonMarket(hostname: string): AmazonMarket | null {
  const host = normalizeHostname(hostname);
  for (const market of AMAZON_MARKETS) {
    if (host === market.domain || host.endsWith(`.${market.domain}`)) {
      return market;
    }
  }
  return null;
}

export function isAmazonHost(hostname: string): boolean {
  return getAmazonMarket(hostname) !== null;
}

export function parseAmazonUrl(input: string | URL): URL | null {
  try {
    const url = input instanceof URL ? input : new URL(input);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    if (!isAmazonHost(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

export function isAmazonProductUrl(input: string): boolean {
  const url = parseAmazonUrl(input);
  if (!url) return false;
  return detectAmazonPageType(url) === 'product';
}

export function isAmazonListUrl(input: string): boolean {
  const url = parseAmazonUrl(input);
  if (!url) return false;
  const pageType = detectAmazonPageType(url);
  return pageType === 'wishlist' || pageType === 'cart';
}

export function extractAmazonAsin(input: string): string | null {
  const trimmed = input.trim();
  if (/^[A-Z0-9]{10}$/i.test(trimmed)) return trimmed.toUpperCase();
  const url = parseAmazonUrl(input);
  if (!url) return null;
  const patterns = [
    /\/dp\/([A-Z0-9]{10})(?:[/?]|$)/i,
    /\/gp\/product\/([A-Z0-9]{10})(?:[/?]|$)/i,
    /\/gp\/aw\/d\/([A-Z0-9]{10})(?:[/?]|$)/i,
    /\/product\/([A-Z0-9]{10})(?:[/?]|$)/i,
    /\/gp\/offer-listing\/([A-Z0-9]{10})(?:[/?]|$)/i,
  ];
  for (const pattern of patterns) {
    const match = url.pathname.match(pattern);
    if (match?.[1]) return match[1].toUpperCase();
  }
  const queryAsin = url.searchParams.get('asin') ?? url.searchParams.get('ASIN');
  if (queryAsin && /^[A-Z0-9]{10}$/i.test(queryAsin)) return queryAsin.toUpperCase();
  return null;
}

export function detectAmazonPageType(input: string | URL): AmazonPageType {
  const url = parseAmazonUrl(input);
  if (!url) return 'unknown';
  const path = url.pathname.toLowerCase();
  if (
    path.includes('/gp/cart') ||
    path.includes('/gp/aws/cart') ||
    path === '/cart' ||
    path.startsWith('/cart/')
  ) {
    return 'cart';
  }
  if (
    path.includes('/wishlist') ||
    path.includes('/registry') ||
    url.searchParams.get('listType')?.toLowerCase() === 'wishlist'
  ) {
    return 'wishlist';
  }
  if (
    extractAmazonAsin(url.href) ||
    /\/(?:dp|gp\/product|gp\/aw\/d|product|gp\/offer-listing)\/[A-Z0-9]{10}/i.test(url.pathname)
  ) {
    return 'product';
  }
  if (path === '/s' || path.startsWith('/s/') || url.searchParams.has('k')) {
    return 'search';
  }
  return 'unknown';
}

export function normalizeAmazonUrl(input: string): string {
  const url = parseAmazonUrl(input);
  if (!url) return input;
  const asin = extractAmazonAsin(url.href);
  const host = normalizeHostname(url.hostname);
  const path = asin ? `/dp/${asin}` : url.pathname.replace(/\/+$/, '') || '/';
  const canonical = `${url.protocol}//${host}${path}`;
  const params = new URLSearchParams();
  for (const key of VARIANT_QUERY_PARAMS) {
    const value = url.searchParams.get(key);
    if (value) params.set(key, value);
  }
  const query = params.toString();
  return query ? `${canonical}?${query}` : canonical;
}

export function getAmazonCapabilities(): RetailerCapabilities {
  return {
    productCapture: true,
    listDiscovery: ['wishlist', 'cart', 'saved-for-later'] as AmazonListType[],
  };
}
