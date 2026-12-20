import { extractAmazonAsin, isAmazonHost } from '../retailers/amazon/detect';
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
    const asin = isAmazonHost(url.hostname) ? extractAmazonAsin(url.href) : null;
    items.push({
      id: createId(),
      retailer: host,
      retailerProductId: asin ?? undefined,
      title: url.href,
      url: url.href,
      status: 'pending',
      attempts: 0,
    });
  }
  return items;
}
