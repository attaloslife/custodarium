import type { CustodariumDatabase, ProductRecord } from '../database';
import { isAliExpressHost } from '../retailers/aliexpress/detect';
import { isAmazonHost } from '../retailers/amazon/detect';
import type { BulkImportItem } from './types';

function isAmazonRetailer(value: string): boolean {
  const normalized = value.toLowerCase().replace(/^www\./, '');
  if (normalized === 'amazon') return true;
  return isAmazonHost(normalized);
}

export async function findListItemDuplicate(
  db: CustodariumDatabase,
  item: Pick<BulkImportItem, 'retailer' | 'retailerProductId' | 'url'>,
): Promise<ProductRecord | undefined> {
  const products = await db.products.toArray();
  const itemHost = item.retailer.toLowerCase().replace(/^www\./, '');
  const itemIsGenericAmazon = itemHost === 'amazon';
  for (const product of products) {
    if (product.status === 'trashed') continue;
    const productHost = product.retailer.toLowerCase().replace(/^www\./, '');
    const sameMarketplace = itemIsGenericAmazon
      ? isAmazonRetailer(productHost)
      : productHost === itemHost;
    if (!sameMarketplace) continue;
    if (
      item.retailerProductId &&
      product.retailerProductId &&
      product.retailerProductId.toUpperCase() === item.retailerProductId.toUpperCase()
    ) {
      return product;
    }
    try {
      const itemUrl = new URL(item.url);
      const productUrl = new URL(product.canonicalUrl || product.sourceUrl);
      const itemKey = itemUrl.pathname.replace(/\/+$/, '');
      const productKey = productUrl.pathname.replace(/\/+$/, '');
      const sameUrlHost =
        itemUrl.hostname.replace(/^www\./, '') === productUrl.hostname.replace(/^www\./, '') ||
        (isAliExpressHost(itemUrl.hostname) && isAliExpressHost(productUrl.hostname));
      if (sameUrlHost && itemKey === productKey) {
        return product;
      }
    } catch {
      // Ignore malformed URLs.
    }
  }
  return undefined;
}
