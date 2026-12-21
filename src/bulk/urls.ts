import {
  aliexpressRetailerHost,
  extractAliExpressProductId,
  isAliExpressHost,
} from '../retailers/aliexpress/detect';
import { extractAmazonAsin, isAmazonHost } from '../retailers/amazon/detect';
import { extractEbayItemId, getEbayMarket, isEbayHost } from '../retailers/ebay/detect';
import { createId } from '../utils/ids';
import type { BulkImportItem } from './types';

export function parsePastedUrls(text: string): BulkImportItem[] {
  const items: BulkImportItem[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const raw = line.trim();
    if (!raw) continue;
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
    if (url.username || url.password) continue;
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    let retailer = host;
    let productId: string | null = null;
    if (isAmazonHost(url.hostname)) {
      productId = extractAmazonAsin(url.href);
    } else if (isAliExpressHost(url.hostname)) {
      productId = extractAliExpressProductId(url);
      retailer = aliexpressRetailerHost(url.hostname);
    } else if (isEbayHost(url.hostname)) {
      productId = extractEbayItemId(url);
      retailer = getEbayMarket(url.hostname) ?? host;
    }
    items.push({
      id: createId(),
      retailer,
      retailerProductId: productId ?? undefined,
      title: url.href,
      url: url.href,
      status: 'pending',
      attempts: 0,
    });
  }
  return items;
}
