import type { ImportJobRecord } from '../database';

export type BulkImportItemStatus =
  | 'pending'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'skipped';

export interface BulkImportItem {
  id: string;
  retailer: string;
  retailerProductId?: string;
  title: string;
  url: string;
  priceText?: string;
  imageUrl?: string;
  selectedImageUrl?: string;
  ratingValue?: string;
  ratingScale?: string;
  ratingCount?: string;
  listType?: string;
  status: BulkImportItemStatus;
  attempts: number;
  error?: string;
  productId?: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface BulkImportHandoff {
  sourceType: string;
  sourceUrl: string;
  items: BulkImportItem[];
  nextPageUrl?: string;
  sourceTabId?: number;
}

export function parseJobQueue(job: ImportJobRecord): BulkImportItem[] {
  if (!Array.isArray(job.queue)) return [];
  const items: BulkImportItem[] = [];
  const seenIds = new Set<string>();
  for (const raw of job.queue) {
    if (!raw || typeof raw !== 'object') continue;
    const record = raw as Record<string, unknown>;
    const id = typeof record.id === 'string' && record.id ? record.id : '';
    const url = typeof record.url === 'string' && /^https?:\/\//i.test(record.url) ? record.url : '';
    if (!id || !url || seenIds.has(id)) continue;
    seenIds.add(id);
    const status = record.status;
    const validStatus: BulkImportItemStatus =
      status === 'running' ||
      status === 'succeeded' ||
      status === 'failed' ||
      status === 'skipped'
        ? status
        : 'pending';
    const title =
      typeof record.title === 'string' && record.title.trim()
        ? record.title.trim().slice(0, 600)
        : url;
    items.push({
      id,
      retailer:
        typeof record.retailer === 'string' && record.retailer.trim()
          ? record.retailer.trim().slice(0, 200)
          : 'unknown',
      retailerProductId:
        typeof record.retailerProductId === 'string' && record.retailerProductId.trim()
          ? record.retailerProductId.trim().slice(0, 200)
          : undefined,
      title,
      url: url.slice(0, 2048),
      priceText:
        typeof record.priceText === 'string' ? record.priceText.slice(0, 120) : undefined,
      imageUrl:
        typeof record.imageUrl === 'string' && /^https?:\/\//i.test(record.imageUrl)
          ? record.imageUrl.slice(0, 2048)
          : undefined,
      selectedImageUrl:
        typeof record.selectedImageUrl === 'string' &&
        /^https?:\/\//i.test(record.selectedImageUrl) &&
        !/^https?:\/\/[^/]*@/i.test(record.selectedImageUrl)
          ? record.selectedImageUrl.slice(0, 2048)
          : undefined,
      ratingValue:
        typeof record.ratingValue === 'string' && /^\d+(?:\.\d+)?$/.test(record.ratingValue)
          ? record.ratingValue.slice(0, 40)
          : undefined,
      ratingScale:
        typeof record.ratingScale === 'string' && /^\d+(?:\.\d+)?$/.test(record.ratingScale)
          ? record.ratingScale.slice(0, 40)
          : undefined,
      ratingCount:
        typeof record.ratingCount === 'string' && /^\d+$/.test(record.ratingCount)
          ? record.ratingCount.slice(0, 40)
          : undefined,
      listType:
        typeof record.listType === 'string' ? record.listType.slice(0, 80) : undefined,
      status: validStatus,
      attempts:
        typeof record.attempts === 'number' && Number.isInteger(record.attempts) && record.attempts >= 0
          ? record.attempts
          : 0,
      error: typeof record.error === 'string' ? record.error.slice(0, 500) : undefined,
      productId:
        typeof record.productId === 'string' ? record.productId.slice(0, 200) : undefined,
      startedAt: typeof record.startedAt === 'string' ? record.startedAt : undefined,
      finishedAt: typeof record.finishedAt === 'string' ? record.finishedAt : undefined,
    });
  }
  return items;
}

export function resetFailedItems(queue: BulkImportItem[]): BulkImportItem[] {
  return queue.map((item) =>
    item.status === 'failed'
      ? {
          ...item,
          status: 'pending' as const,
          attempts: 0,
          error: undefined,
          startedAt: undefined,
          finishedAt: undefined,
        }
      : { ...item },
  );
}
