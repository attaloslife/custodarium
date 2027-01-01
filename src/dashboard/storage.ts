import type { CustodariumDatabase } from '../database';
import {
  DEFAULT_STORAGE_BUDGET_BYTES,
  UNLIMITED_STORAGE_BUDGET_BYTES,
} from '../database/schema';

export const BACKUP_REMINDER =
  'Local-only data: clearing browser data or removing the extension deletes this library. Export a full archive from Archives to keep a backup.';

export type StorageLevel = 'unknown' | 'ok' | 'warning' | 'critical';

export interface LibraryStorageStats {
  originalBytes: number;
  thumbnailBytes: number;
  totalBytes: number;
  activeBytes: number;
  trashBytes: number;
  orphanBytes: number;
  fileCount: number;
  linkedFileCount: number;
  thumbnailCount: number;
}

export async function measureLibraryStorage(
  db: CustodariumDatabase,
): Promise<LibraryStorageStats> {
  const [assets, thumbnails, productAssets, productIds, activeProductIds] =
    await Promise.all([
      db.assets.toArray(),
      db.thumbnails.toArray(),
      db.product_assets.toArray(),
      db.products.toCollection().primaryKeys() as Promise<string[]>,
      db.products.where('status').equals('active').primaryKeys() as Promise<string[]>,
    ]);
  const allProducts = new Set(productIds);
  const activeProducts = new Set(activeProductIds);
  const assetIds = new Set(assets.map((asset) => asset.id));
  const activeAssetIds = new Set<string>();
  const trashedAssetIds = new Set<string>();
  let linkedFileCount = 0;
  for (const link of productAssets) {
    if (!allProducts.has(link.productId)) continue;
    if (assetIds.has(link.assetId)) linkedFileCount += 1;
    if (activeProducts.has(link.productId)) activeAssetIds.add(link.assetId);
    else trashedAssetIds.add(link.assetId);
  }

  const categoryByAsset = new Map<string, 'active' | 'trash' | 'orphan'>();
  let originalBytes = 0;
  let activeBytes = 0;
  let trashBytes = 0;
  let orphanBytes = 0;
  for (const asset of assets) {
    const size = Math.max(0, asset.originalBlob?.size ?? asset.fileSize ?? 0);
    originalBytes += size;
    const category = activeAssetIds.has(asset.id)
      ? 'active'
      : trashedAssetIds.has(asset.id)
        ? 'trash'
        : 'orphan';
    categoryByAsset.set(asset.id, category);
    if (category === 'active') activeBytes += size;
    else if (category === 'trash') trashBytes += size;
    else orphanBytes += size;
  }

  let thumbnailBytes = 0;
  for (const thumbnail of thumbnails) {
    const size = Math.max(0, thumbnail.blob?.size ?? 0);
    thumbnailBytes += size;
    const category = categoryByAsset.get(thumbnail.assetId) ?? 'orphan';
    if (category === 'active') activeBytes += size;
    else if (category === 'trash') trashBytes += size;
    else orphanBytes += size;
  }

  return {
    originalBytes,
    thumbnailBytes,
    totalBytes: originalBytes + thumbnailBytes,
    activeBytes,
    trashBytes,
    orphanBytes,
    fileCount: assets.length,
    linkedFileCount,
    thumbnailCount: thumbnails.length,
  };
}

export interface StorageSummary {
  status: StorageStatus;
  text: string;
  title: string;
  library: LibraryStorageStats | null;
}

export function computeStorageBudgetStatus(
  usedBytes: number | null,
  budgetBytes: number,
): StorageStatus {
  if (!Number.isFinite(budgetBytes) || budgetBytes < 0) {
    return {
      usage: usedBytes,
      quota: budgetBytes,
      percent: null,
      level: 'unknown',
      label: 'Storage information unavailable',
    };
  }
  if (budgetBytes === UNLIMITED_STORAGE_BUDGET_BYTES) {
    return {
      usage: usedBytes,
      quota: null,
      percent: null,
      level: 'ok',
      label: '',
    };
  }
  if (usedBytes === null || !Number.isFinite(usedBytes) || usedBytes < 0) {
    return {
      usage: usedBytes,
      quota: budgetBytes,
      percent: null,
      level: 'unknown',
      label: 'Storage information unavailable',
    };
  }
  const percent = (usedBytes / budgetBytes) * 100;
  if (usedBytes >= budgetBytes) {
    return {
      usage: usedBytes,
      quota: budgetBytes,
      percent,
      level: 'critical',
      label:
        'Storage limit reached - increase the limit or delete files before saving more.',
    };
  }
  if (percent >= 95) {
    return {
      usage: usedBytes,
      quota: budgetBytes,
      percent,
      level: 'critical',
      label: `Storage is over 95% of the ${formatBytes(budgetBytes)} budget - increase the limit or delete files soon.`,
    };
  }
  if (percent >= 80) {
    return {
      usage: usedBytes,
      quota: budgetBytes,
      percent,
      level: 'warning',
      label: `Storage is over 80% of the ${formatBytes(budgetBytes)} budget.`,
    };
  }
  return { usage: usedBytes, quota: budgetBytes, percent, level: 'ok', label: '' };
}

export function describeStorage(
  browserUsage: number | null,
  quota: number | null,
  library: LibraryStorageStats | null,
  budgetBytes: number = DEFAULT_STORAGE_BUDGET_BYTES,
): StorageSummary {
  const hasBrowserUsage = browserUsage !== null && Number.isFinite(browserUsage);
  const status = library
    ? computeStorageBudgetStatus(library.totalBytes, budgetBytes)
    : computeStorageStatus(
        hasBrowserUsage ? (browserUsage as number) : null,
        quota,
      );
  const percentText =
    status.percent !== null
      ? `${status.percent < 1 ? status.percent.toFixed(2) : status.percent.toFixed(1)}%`
      : '';
  const warningSuffix = status.label ? ` - ${status.label}` : '';
  const title = library
    ? `Library size is the exact total of saved original-quality files, documents and thumbnails (product metadata is not counted). The storage budget is ${budgetBytes === UNLIMITED_STORAGE_BUDGET_BYTES ? 'Unlimited' : formatBytes(budgetBytes)} (default ${formatBytes(DEFAULT_STORAGE_BUDGET_BYTES)}); new saves and imports are blocked once it is reached, but existing files are never deleted and remain readable and exportable. Linked files counts product file links; identical original files are stored once (SHA-256) and can be shared across products, so unique files can be fewer than linked files. Thumbnails are stored once per unique image asset. Items in Trash keep their files until permanently deleted. Browser-reported storage is the browser estimate for this extension origin and can include IndexedDB overhead or space not yet compacted after deletions. Original files are intentionally not recompressed.`
    : 'Includes original-quality images/documents, local thumbnails and browser IndexedDB overhead. Original files are intentionally not recompressed.';

  if (library) {
    const detailParts = [
      `${library.linkedFileCount} linked file${library.linkedFileCount === 1 ? '' : 's'}`,
      `${library.fileCount} unique file${library.fileCount === 1 ? '' : 's'}`,
      `${library.thumbnailCount} thumbnail${library.thumbnailCount === 1 ? '' : 's'}`,
    ];
    if (library.trashBytes > 0) {
      detailParts.push(`includes ${formatBytes(library.trashBytes)} in Trash`);
    }
    if (library.orphanBytes > 0) {
      detailParts.push(`includes ${formatBytes(library.orphanBytes)} unreferenced`);
    }
    const libraryText =
      budgetBytes === UNLIMITED_STORAGE_BUDGET_BYTES
        ? `Local library: ${formatBytes(library.totalBytes)} used (Unlimited budget) (${detailParts.join(', ')})`
        : `Local library: ${formatBytes(library.totalBytes)} used of ${formatBytes(budgetBytes)} budget${
            percentText ? ` (${percentText})` : ''
          } (${detailParts.join(', ')})`;
    const browserRatio =
      hasBrowserUsage && quota !== null ? ((browserUsage as number) / quota) * 100 : null;
    const browserPercentText =
      browserRatio !== null
        ? `${browserRatio < 1 ? browserRatio.toFixed(2) : browserRatio.toFixed(1)}%`
        : '';
    const browserText =
      hasBrowserUsage && quota !== null
        ? `Browser-reported storage: ${formatBytes(browserUsage)} used of ${formatBytes(quota)}${browserPercentText ? ` (${browserPercentText})` : ''}`
        : 'Browser storage quota unavailable';
    return {
      status,
      library,
      title,
      text: `${libraryText} · ${browserText}${warningSuffix}`,
    };
  }

  const fallbackText =
    hasBrowserUsage && quota !== null
      ? `Local storage: ${formatBytes(browserUsage)} used of ${formatBytes(quota)}${
          percentText ? ` (${percentText})` : ''
        }${warningSuffix}`
      : 'Local storage information unavailable';
  return { status, library: null, title, text: fallbackText };
}

export interface StorageStatus {
  usage: number | null;
  quota: number | null;
  percent: number | null;
  level: StorageLevel;
  label: string;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const precision = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(precision)} ${units[unitIndex]}`;
}

export function computeStorageStatus(
  usage: number | null,
  quota: number | null,
): StorageStatus {
  if (
    usage === null ||
    quota === null ||
    !Number.isFinite(usage) ||
    !Number.isFinite(quota) ||
    usage < 0 ||
    quota <= 0
  ) {
    return {
      usage,
      quota,
      percent: null,
      level: 'unknown',
      label: 'Storage information unavailable',
    };
  }
  const ratio = usage / quota;
  const percent = Math.min(100, Math.max(0, ratio * 100));
  if (ratio >= 0.95) {
    return {
      usage,
      quota,
      percent,
      level: 'critical',
      label: 'Storage almost full — free space or export data soon.',
    };
  }
  if (ratio >= 0.8) {
    return {
      usage,
      quota,
      percent,
      level: 'warning',
      label: 'Storage is over 80% full.',
    };
  }
  return { usage, quota, percent, level: 'ok', label: '' };
}
