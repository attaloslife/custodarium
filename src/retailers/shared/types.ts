import type { ExtractedCandidate } from '../../capture/types';

export type RetailerId = 'universal' | 'amazon' | 'aliexpress' | 'ebay';

export type AmazonPageType = 'product' | 'wishlist' | 'cart' | 'search' | 'unknown';

export type AmazonListType = 'wishlist' | 'cart' | 'saved-for-later';

export interface RetailerCapabilities {
  productCapture: boolean;
  listDiscovery: AmazonListType[];
}

export interface AmazonMarket {
  domain: string;
  currency: string;
  language: string;
}

export interface AmazonDiscoveredItem {
  retailer: 'amazon';
  retailerProductId: string;
  title: string;
  url: string;
  imageUrl?: string;
  priceText?: string;
  listType: AmazonListType;
  position: number;
}

export interface AmazonListDiscoveryResult {
  retailer: 'amazon';
  pageType: AmazonPageType;
  items: AmazonDiscoveredItem[];
  nextPageUrl?: string;
}

export interface CaptureAdapterDescriptor {
  id: RetailerId;
  name: string;
  capabilities: RetailerCapabilities;
  extract: () => ExtractedCandidate;
}
