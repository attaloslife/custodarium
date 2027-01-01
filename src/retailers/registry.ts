import type { ExtractedCandidate } from '../capture/types';
import { detectAmazonPageType, isAmazonHost } from './amazon/detect';
import { discoverAmazonListInPage } from './amazon/discover-page';
import { extractAmazonProduct } from './amazon/extract-page';
import {
  aliexpressRetailerHost,
  detectAliExpressPageType,
  isAliExpressHost,
} from './aliexpress/detect';
import { discoverAliExpressListInPage } from './aliexpress/discover-page';
import { extractAliExpressProduct } from './aliexpress/extract-page';
import { detectEbayPageType, getEbayMarket, isEbayHost } from './ebay/detect';
import { discoverEbayListInPage } from './ebay/discover-page';
import { extractEbayProduct } from './ebay/extract-page';
import type {
  CaptureAdapterDescriptor,
  ListDiscoveryAdapterDescriptor,
  RetailerId,
} from './shared/types';
import { extractPageProduct } from './universal/extract-page';

export function selectRetailerIdForUrl(url: string | undefined): RetailerId {
  if (!url) return 'universal';
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'universal';
    if (isAmazonHost(parsed.hostname)) {
      const pageType = detectAmazonPageType(parsed);
      return pageType === 'product' || pageType === 'unknown' ? 'amazon' : 'universal';
    }
    if (isAliExpressHost(parsed.hostname)) {
      const pageType = detectAliExpressPageType(parsed);
      return pageType === 'product' || pageType === 'unknown' ? 'aliexpress' : 'universal';
    }
    if (isEbayHost(parsed.hostname)) {
      const pageType = detectEbayPageType(parsed);
      return pageType === 'product' || pageType === 'unknown' ? 'ebay' : 'universal';
    }
    return 'universal';
  } catch {
    return 'universal';
  }
}

export function captureAdapterForUrl(url: string | undefined): CaptureAdapterDescriptor {
  const retailerId = selectRetailerIdForUrl(url);
  if (retailerId === 'amazon') {
    return {
      id: 'amazon',
      name: 'Amazon',
      capabilities: { productCapture: true, listDiscovery: ['wishlist', 'cart', 'saved-for-later'] },
      extract: extractAmazonProduct as () => ExtractedCandidate,
    };
  }
  if (retailerId === 'aliexpress') {
    return {
      id: 'aliexpress',
      name: 'AliExpress',
      capabilities: { productCapture: true, listDiscovery: ['wishlist', 'cart'] },
      extract: extractAliExpressProduct as () => ExtractedCandidate,
    };
  }
  if (retailerId === 'ebay') {
    return {
      id: 'ebay',
      name: 'eBay',
      capabilities: { productCapture: true, listDiscovery: ['watchlist', 'cart'] },
      extract: extractEbayProduct as () => ExtractedCandidate,
    };
  }
  return {
    id: 'universal',
    name: 'Universal',
    capabilities: { productCapture: true, listDiscovery: [] },
    extract: extractPageProduct as () => ExtractedCandidate,
  };
}

export function listDiscoveryAdapterForUrl(
  url: string | undefined,
): ListDiscoveryAdapterDescriptor | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (isAmazonHost(parsed.hostname)) {
      const pageType = detectAmazonPageType(parsed);
      if (pageType !== 'wishlist' && pageType !== 'cart') return null;
      return {
        id: 'amazon',
        name: 'Amazon',
        pageType,
        lazyLoadedItems: true,
        discover: discoverAmazonListInPage,
      };
    }
    if (isAliExpressHost(parsed.hostname)) {
      const pageType = detectAliExpressPageType(parsed);
      if (pageType !== 'wishlist' && pageType !== 'cart') return null;
      return {
        id: 'aliexpress',
        name: 'AliExpress',
        pageType,
        lazyLoadedItems: true,
        discover: discoverAliExpressListInPage,
      };
    }
    if (isEbayHost(parsed.hostname)) {
      const pageType = detectEbayPageType(parsed);
      if (pageType !== 'watchlist' && pageType !== 'cart') return null;
      return {
        id: 'ebay',
        name: 'eBay',
        pageType,
        discover: discoverEbayListInPage,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function canonicalRetailerNameForUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (!parsed) return undefined;
    if (isAliExpressHost(parsed.hostname)) return aliexpressRetailerHost(parsed.hostname);
    if (isEbayHost(parsed.hostname)) return getEbayMarket(parsed.hostname) ?? undefined;
    return undefined;
  } catch {
    return undefined;
  }
}
