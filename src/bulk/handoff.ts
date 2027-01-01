import { createId } from '../utils/ids';
import type { RetailerListDiscoveryResult } from '../retailers/shared/types';
import type { BulkImportHandoff, BulkImportItem } from './types';

const STORAGE_PREFIX = 'custodarium.import.';
const MAX_ITEMS = 1000;

function cleanString(value: unknown, maxLength: number): string {
  return typeof value === 'string'
    ? value.replace(/\s+/g, ' ').trim().slice(0, maxLength)
    : '';
}

function sanitizeUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    if (url.username || url.password) return '';
    return url.href.slice(0, 2048);
  } catch {
    return '';
  }
}

export function sanitizeBulkItems(value: unknown): BulkImportItem[] {
  if (!Array.isArray(value)) return [];
  const items: BulkImportItem[] = [];
  const seenIds = new Set<string>();
  for (const entry of value.slice(0, MAX_ITEMS)) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const url = sanitizeUrl(record.url);
    if (!url) continue;
    const rawId = cleanString(record.id, 80);
    const id = rawId && !seenIds.has(rawId) ? rawId : createId();
    seenIds.add(id);
    const status = record.status;
    items.push({
      id,
      retailer: cleanString(record.retailer, 200) || 'unknown',
      retailerProductId: cleanString(record.retailerProductId, 200) || undefined,
      title: cleanString(record.title, 600) || url,
      url,
      priceText: cleanString(record.priceText, 120) || undefined,
      imageUrl: sanitizeUrl(record.imageUrl) || undefined,
      selectedImageUrl: sanitizeUrl(record.selectedImageUrl) || undefined,
      ratingValue:
        cleanString(record.ratingValue, 40) &&
        /^\d+(?:\.\d+)?$/.test(cleanString(record.ratingValue, 40))
          ? cleanString(record.ratingValue, 40)
          : undefined,
      ratingScale:
        cleanString(record.ratingScale, 40) &&
        /^\d+(?:\.\d+)?$/.test(cleanString(record.ratingScale, 40))
          ? cleanString(record.ratingScale, 40)
          : undefined,
      ratingCount:
        cleanString(record.ratingCount, 40) && /^\d+$/.test(cleanString(record.ratingCount, 40))
          ? cleanString(record.ratingCount, 40)
          : undefined,
      listType: cleanString(record.listType, 80) || undefined,
      status:
        status === 'pending' ||
        status === 'running' ||
        status === 'succeeded' ||
        status === 'failed' ||
        status === 'skipped'
          ? status
          : 'pending',
      attempts:
        typeof record.attempts === 'number' &&
        Number.isInteger(record.attempts) &&
        record.attempts >= 0
          ? record.attempts
          : 0,
      error: cleanString(record.error, 500) || undefined,
      productId: cleanString(record.productId, 200) || undefined,
      startedAt: typeof record.startedAt === 'string' ? record.startedAt : undefined,
      finishedAt: typeof record.finishedAt === 'string' ? record.finishedAt : undefined,
    });
  }
  return items;
}

export function sanitizeImportHandoff(value: unknown): BulkImportHandoff {
  if (!value || typeof value !== 'object') {
    return { sourceType: 'pasted-urls', sourceUrl: '', items: [] };
  }
  const record = value as Record<string, unknown>;
  const nextPageUrl = sanitizeUrl(record.nextPageUrl);
  const sourceTabId =
    typeof record.sourceTabId === 'number' &&
    Number.isInteger(record.sourceTabId) &&
    record.sourceTabId >= 0
      ? record.sourceTabId
      : undefined;
  return {
    sourceType: cleanString(record.sourceType, 80) || 'pasted-urls',
    sourceUrl: sanitizeUrl(record.sourceUrl),
    items: sanitizeBulkItems(record.items),
    ...(nextPageUrl ? { nextPageUrl } : {}),
    ...(sourceTabId !== undefined ? { sourceTabId } : {}),
  };
}

export function storeImportHandoff(handoff: BulkImportHandoff): string {
  const key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  localStorage.setItem(
    `${STORAGE_PREFIX}${key}`,
    JSON.stringify(sanitizeImportHandoff(handoff)),
  );
  return key;
}

export function loadImportHandoff(key: string): BulkImportHandoff | null {
  if (!/^[a-z0-9-]{1,80}$/i.test(key)) return null;
  const raw = localStorage.getItem(`${STORAGE_PREFIX}${key}`);
  if (!raw) return null;
  try {
    return sanitizeImportHandoff(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function removeImportHandoff(key: string): void {
  if (!/^[a-z0-9-]{1,80}$/i.test(key)) return;
  localStorage.removeItem(`${STORAGE_PREFIX}${key}`);
}

export function discoveryToHandoff(
  discovery: RetailerListDiscoveryResult,
  sourceUrl: string,
  sourceTabId?: number | null,
): BulkImportHandoff {
  let sourceHost = '';
  try {
    sourceHost = new URL(sourceUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    sourceHost = 'amazon';
  }
  const items: BulkImportItem[] = discovery.items.map((item) => {
    let retailer = sourceHost;
    try {
      retailer = new URL(item.url).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      // Keep source host fallback.
    }
    return {
      id: createId(),
      retailer: retailer || 'amazon',
      retailerProductId: item.retailerProductId,
      title: item.title,
      url: item.url,
      priceText: item.priceText,
      imageUrl: item.imageUrl,
      ratingValue: item.ratingValue,
      ratingScale: item.ratingScale,
      ratingCount: item.ratingCount,
      listType: item.listType,
      status: 'pending',
      attempts: 0,
    };
  });
  const sourceType =
    discovery.pageType === 'wishlist'
      ? 'wishlist'
      : discovery.pageType === 'watchlist'
        ? 'watchlist'
        : 'cart';
  return {
    sourceType,
    sourceUrl,
    items,
    ...(discovery.nextPageUrl ? { nextPageUrl: discovery.nextPageUrl } : {}),
    ...(typeof sourceTabId === 'number' && Number.isInteger(sourceTabId) && sourceTabId >= 0
      ? { sourceTabId }
      : {}),
  };
}

export function mergeBulkItems(
  existing: BulkImportItem[],
  incoming: BulkImportItem[],
): BulkImportItem[] {
  const seen = new Set(
    existing.map((item) => `${item.retailerProductId ?? ''}|${item.url}`),
  );
  const merged = [...existing];
  for (const item of incoming) {
    const key = `${item.retailerProductId ?? ''}|${item.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged.slice(0, MAX_ITEMS);
}
