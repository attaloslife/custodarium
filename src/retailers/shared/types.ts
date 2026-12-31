import type { ExtractedCandidate } from '../../capture/types';

export type RetailerId = 'universal' | 'amazon' | 'aliexpress' | 'ebay';

export type RetailerPageType =
  | 'product'
  | 'wishlist'
  | 'cart'
  | 'watchlist'
  | 'search'
  | 'unknown';

export type RetailerListType =
  | 'wishlist'
  | 'cart'
  | 'saved-for-later'
  | 'watchlist'
  | 'list';

export type AmazonPageType = 'product' | 'wishlist' | 'cart' | 'search' | 'unknown';

export type AmazonListType = 'wishlist' | 'cart' | 'saved-for-later';

export interface RetailerCapabilities {
  productCapture: boolean;
  listDiscovery: RetailerListType[];
}

export interface RetailerDiscoveredItem {
  retailer: string;
  retailerProductId: string;
  title: string;
  url: string;
  imageUrl?: string;
  priceText?: string;
  ratingValue?: string;
  ratingScale?: string;
  ratingCount?: string;
  listType: RetailerListType;
  position: number;
}

export interface RetailerListDiscoveryResult {
  retailer: string;
  pageType: RetailerPageType;
  items: RetailerDiscoveredItem[];
  nextPageUrl?: string;
}

export interface ListDiscoveryAdapterDescriptor {
  id: RetailerId;
  name: string;
  pageType: 'wishlist' | 'cart' | 'watchlist';
  /**
   * True when this retailer's list pages render additional cards lazily as the
   * page scrolls. The popup then runs a bounded, user-initiated scroll scan and
   * merges discovery snapshots instead of only reading the initially rendered DOM.
   */
  lazyLoadedItems?: boolean;
  discover: (
    providedDocument?: Document,
    providedPageUrl?: string,
  ) => RetailerListDiscoveryResult;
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
