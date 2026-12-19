import type { ExtractedCandidate } from '../capture/types';
import { detectAmazonPageType, isAmazonHost } from './amazon/detect';
import { extractAmazonProduct } from './amazon/extract-page';
import type { CaptureAdapterDescriptor } from './shared/types';
import { extractPageProduct } from './universal/extract-page';

export function selectRetailerIdForUrl(url: string | undefined): 'amazon' | 'universal' {
  if (!url) return 'universal';
  try {
    const parsed = new URL(url);
    if (!isAmazonHost(parsed.hostname)) return 'universal';
    const pageType = detectAmazonPageType(parsed);
    return pageType === 'product' || pageType === 'unknown' ? 'amazon' : 'universal';
  } catch {
    return 'universal';
  }
}

export function captureAdapterForUrl(url: string | undefined): CaptureAdapterDescriptor {
  if (selectRetailerIdForUrl(url) === 'amazon') {
    return {
      id: 'amazon',
      name: 'Amazon',
      capabilities: { productCapture: true, listDiscovery: ['wishlist', 'cart', 'saved-for-later'] },
      extract: extractAmazonProduct as () => ExtractedCandidate,
    };
  }
  return {
    id: 'universal',
    name: 'Universal',
    capabilities: { productCapture: true, listDiscovery: [] },
    extract: extractPageProduct as () => ExtractedCandidate,
  };
}
