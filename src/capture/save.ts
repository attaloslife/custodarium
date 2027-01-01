import {
  MAX_GALLERY_IMAGES,
  NotFoundError,
  assertNewStorageWriteAllowed,
  assertWithinStorageBudget,
  createProduct,
  getStorageBudgetBytes,
  measureLibraryFileBytes,
  type CustodariumDatabase,
  type ProductAssetType,
  type ProductAssetRecord,
  type ProductRecord,
} from '../database';
import { generateThumbnail, type GeneratedThumbnail } from '../media/thumbnails';
import { MAX_SNAPSHOT_HTML_LENGTH } from '../snapshots/sanitize';
import { sha256Hex } from '../utils/hash';
import { createId, nowIso } from '../utils/ids';
import { findDuplicateProduct as findDuplicate } from './duplicates';
import {
  AssetFetchAggregateError,
  AssetFetchError,
  CaptureValidationError,
  DuplicateProductError,
  type AssetFetchFailure,
} from './errors';
import { fetchOriginalAsset, type FetchedAsset, type FetchAssetOptions } from './fetch-asset';
import { candidateToProductInput, normalizeCandidate } from './normalize';
import type { ExtractedCandidate } from './types';

export const MAX_DOCUMENTS_PER_CAPTURE = 20;

export interface CaptureSelectionOptions {
  selectedImageUrls: string[];
  primaryImageUrl?: string;
  selectedDocumentUrls: string[];
}

export interface SaveCaptureOptions extends CaptureSelectionOptions {
  fetchAsset?: (url: string, options: FetchAssetOptions) => Promise<FetchedAsset>;
  maxAssetBytes?: number;
  concurrency?: number;
  createImageBitmapImpl?: typeof createImageBitmap;
  generateThumbnailImpl?: typeof generateThumbnail;
  destinationFolderId?: string | null;
  snapshotHtml?: string;
}

export interface SavedCaptureResult {
  product: ProductRecord;
  imageCount: number;
  documentCount: number;
  specificationCount: number;
  totalAssetBytes: number;
  deduplicatedAssetCount: number;
  folderId: string | null;
  snapshotSaved: boolean;
  snapshotError?: string;
}

interface PreparedMedia {
  url: string;
  kind: 'image' | 'document';
  isPrimary: boolean;
  fileName: string;
  label: string;
  blob: Blob;
  mimeType: string;
  sha256: string;
  byteLength: number;
  width?: number;
  height?: number;
  thumbnail?: GeneratedThumbnail | null;
}

function dedupeUrls(urls: string[]): string[] {
  return [...new Set(urls.map((url) => url.trim()).filter(Boolean))];
}

export function validateSelection(
  candidate: ExtractedCandidate,
  options: CaptureSelectionOptions,
): {
  imageUrls: string[];
  primaryImageUrl: string;
  documentUrls: string[];
} {
  const imageUrls = dedupeUrls(options.selectedImageUrls);
  const documentUrls = dedupeUrls(options.selectedDocumentUrls);
  if (imageUrls.length > MAX_GALLERY_IMAGES) {
    throw new CaptureValidationError(
      `Select at most ${MAX_GALLERY_IMAGES} gallery images (including the primary image).`,
    );
  }
  if (documentUrls.length > MAX_DOCUMENTS_PER_CAPTURE) {
    throw new CaptureValidationError(
      `Select at most ${MAX_DOCUMENTS_PER_CAPTURE} documents per capture.`,
    );
  }
  const allowedImageUrls = new Set(candidate.images.map((image) => image.url));
  for (const url of imageUrls) {
    if (!isHttpUrl(url)) {
      throw new CaptureValidationError('Selected image URLs must be valid http(s) URLs.');
    }
    if (!allowedImageUrls.has(url)) {
      throw new CaptureValidationError('Selected image URL is not a valid candidate.');
    }
  }
  const allowedDocumentUrls = new Set(candidate.documents.map((document) => document.url));
  for (const url of documentUrls) {
    if (!isHttpUrl(url)) {
      throw new CaptureValidationError('Selected document URLs must be valid http(s) URLs.');
    }
    if (!allowedDocumentUrls.has(url)) {
      throw new CaptureValidationError('Selected document URL is not a valid candidate.');
    }
  }

  let primaryImageUrl = (options.primaryImageUrl ?? imageUrls[0] ?? '').trim();
  if (primaryImageUrl && !imageUrls.includes(primaryImageUrl)) {
    throw new CaptureValidationError('The primary image must be one of the selected images.');
  }
  if (!primaryImageUrl && imageUrls.length > 0) {
    primaryImageUrl = imageUrls[0] ?? '';
  }
  return { imageUrls, primaryImageUrl, documentUrls };
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
  } catch {
    return false;
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const current = nextIndex;
        nextIndex += 1;
        results[current] = await worker(items[current] as T, current);
      }
    }),
  );
  return results;
}

async function getImageDimensions(
  blob: Blob,
  createImageBitmapImpl: typeof createImageBitmap | undefined,
): Promise<{ width: number; height: number } | undefined> {
  if (!createImageBitmapImpl) return undefined;
  try {
    const bitmap = await createImageBitmapImpl(blob);
    const dimensions = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return dimensions;
  } catch {
    return undefined;
  }
}

export interface ResolvedSelection {
  selectedImageUrls: string[];
  primaryImageUrl: string;
  selectedDocumentUrls: string[];
  imageUrls: string[];
  documentUrls: string[];
}

export function resolveSelectionForPermissions(
  candidate: ExtractedCandidate,
  options: CaptureSelectionOptions,
): ResolvedSelection {
  const selection = validateSelection(candidate, options);
  return {
    selectedImageUrls: selection.imageUrls,
    primaryImageUrl: selection.primaryImageUrl,
    selectedDocumentUrls: selection.documentUrls,
    imageUrls: selection.imageUrls,
    documentUrls: selection.documentUrls,
  };
}

export function selectedMediaUrls(candidate: ExtractedCandidate, options: CaptureSelectionOptions): string[] {
  const selection = validateSelection(candidate, options);
  return [...selection.imageUrls, ...selection.documentUrls];
}

export async function saveCapturedProduct(
  db: CustodariumDatabase,
  rawCandidate: ExtractedCandidate,
  options: SaveCaptureOptions,
): Promise<SavedCaptureResult> {
  const selection = validateSelection(rawCandidate, options);

  const destinationFolderId = options.destinationFolderId?.trim() || null;
  if (destinationFolderId && !(await db.folders.get(destinationFolderId))) {
    throw new NotFoundError('Folder', destinationFolderId);
  }

  // Early duplicate check before any network permission/fetch work.
  const earlyDuplicate = await findDuplicate(db, rawCandidate);
  if (earlyDuplicate) throw new DuplicateProductError(earlyDuplicate);

  // Stop before downloading media when the budget is already exhausted.
  await assertNewStorageWriteAllowed(db);

  const imageUrlSet = new Set(selection.imageUrls);
  const fetchAsset = options.fetchAsset ?? fetchOriginalAsset;
  const fetchOptions = {
    maxBytes: options.maxAssetBytes,
    // fetchOriginalAsset receives kind per call.
  };

  const tasks: Array<{
    url: string;
    kind: 'image' | 'document';
    isPrimary: boolean;
    label: string;
  }> = [
    ...selection.imageUrls.map((url) => ({
      url,
      kind: 'image' as const,
      isPrimary: url === selection.primaryImageUrl,
      label: rawCandidate.images.find((image) => image.url === url)?.alt ?? '',
    })),
    ...selection.documentUrls.map((url) => ({
      url,
      kind: 'document' as const,
      isPrimary: false,
      label:
        rawCandidate.documents.find((document) => document.url === url)?.label ?? '',
    })),
  ];

  const failures: AssetFetchFailure[] = [];
  const fetched = await mapWithConcurrency(
    tasks,
    options.concurrency ?? 3,
    async (task) => {
      try {
        const result = await fetchAsset(task.url, {
          kind: task.kind,
          maxBytes: fetchOptions.maxBytes,
          fetchImpl: options.fetchAsset ? undefined : fetch,
        });
        return { task, result };
      } catch (error) {
        const message =
          error instanceof AssetFetchError
            ? error.message
            : error instanceof Error
              ? error.message
              : 'Unknown download error';
        failures.push({ url: task.url, kind: task.kind, message });
        return null;
      }
    },
  );

  if (failures.length > 0) {
    throw new AssetFetchAggregateError(failures);
  }

  const prepared: PreparedMedia[] = [];
  const thumbnailGenerator = options.generateThumbnailImpl ?? generateThumbnail;
  for (const entry of fetched) {
    if (!entry) continue;
    const { task, result } = entry;
    const sha256 = await sha256Hex(result.blob);
    const dimensions =
      task.kind === 'image'
        ? await getImageDimensions(result.blob, options.createImageBitmapImpl)
        : undefined;
    const thumbnail =
      task.kind === 'image'
        ? await thumbnailGenerator(result.blob, {
            createImageBitmapImpl: options.createImageBitmapImpl,
          }).catch(() => null)
        : null;
    prepared.push({
      url: task.url,
      kind: task.kind,
      isPrimary: task.kind === 'image' && task.isPrimary,
      fileName: result.fileName,
      label: task.label,
      blob: result.blob,
      mimeType: result.mimeType,
      sha256,
      byteLength: result.byteLength,
      width: dimensions?.width,
      height: dimensions?.height,
      thumbnail,
    });
  }

  const normalizedCandidate = normalizeCandidate(rawCandidate);
  const productInput = candidateToProductInput(
    rawCandidate,
    selection.imageUrls.length,
    selection.documentUrls.length,
  );

  const requestedSnapshot =
    typeof options.snapshotHtml === 'string' ? options.snapshotHtml.trim() : '';
  let preparedSnapshot: { blob: Blob; sha256: string } | null = null;
  let snapshotError: string | undefined;
  if (requestedSnapshot) {
    if (requestedSnapshot.length > MAX_SNAPSHOT_HTML_LENGTH) {
      snapshotError = 'The snapshot exceeded the maximum stored size.';
    } else {
      try {
        const blob = new Blob([requestedSnapshot], { type: 'text/html' });
        preparedSnapshot = { blob, sha256: await sha256Hex(blob) };
      } catch {
        snapshotError = 'The snapshot could not be prepared.';
      }
    }
  }

  try {
    return await db.transaction(
      'rw',
      [
        db.products,
        db.assets,
        db.product_assets,
        db.specifications,
        db.thumbnails,
        db.folders,
        db.product_folders,
        db.settings,
      ],
      async () => {
        const duplicate = await findDuplicate(db, rawCandidate);
        if (duplicate) throw new DuplicateProductError(duplicate);
        if (destinationFolderId && !(await db.folders.get(destinationFolderId))) {
          throw new NotFoundError('Folder', destinationFolderId);
        }

        const budgetBytes = await getStorageBudgetBytes(db);
        const usedBytes = await measureLibraryFileBytes(db);
        let additionalBytes = 0;
        const newAssetShas = new Set<string>();
        const countedThumbnailKeys = new Set<string>();
        for (const media of prepared) {
          const existingAsset = await db.assets
            .where('sha256')
            .equals(media.sha256)
            .first();
          if (!existingAsset) {
            if (!newAssetShas.has(media.sha256)) {
              newAssetShas.add(media.sha256);
              additionalBytes += media.blob.size;
            }
          }
          if (media.kind === 'image' && media.thumbnail) {
            const thumbnailKey = existingAsset
              ? `asset:${existingAsset.id}`
              : `new:${media.sha256}`;
            if (!countedThumbnailKeys.has(thumbnailKey)) {
              const hasThumbnail = existingAsset
                ? Boolean(await db.thumbnails.get(existingAsset.id))
                : false;
              if (!hasThumbnail) {
                additionalBytes += media.thumbnail.blob.size;
                countedThumbnailKeys.add(thumbnailKey);
              }
            }
          }
        }
        if (preparedSnapshot) {
          const existingSnapshot = await db.assets
            .where('sha256')
            .equals(preparedSnapshot.sha256)
            .first();
          if (!existingSnapshot && !newAssetShas.has(preparedSnapshot.sha256)) {
            additionalBytes += preparedSnapshot.blob.size;
          }
        }
        assertWithinStorageBudget({
          usedBytes,
          budgetBytes,
          additionalBytes,
          blockAtLimit: true,
        });

        const product = await createProduct(db, productInput);
        const now = nowIso();
        if (destinationFolderId) {
          await db.product_folders.add({
            productId: product.id,
            folderId: destinationFolderId,
            addedAt: now,
          });
        }
        let displayOrder = 0;
        let deduplicatedAssetCount = 0;
        let imageCount = 0;
        let documentCount = 0;
        let totalAssetBytes = 0;
        let specificationCount = 0;

        for (const spec of normalizedCandidate.specifications.slice(0, 100)) {
          await db.specifications.add({
            id: createId(),
            productId: product.id,
            section: spec.section,
            name: spec.name,
            value: spec.value,
            unit: spec.unit,
            displayOrder: specificationCount,
          });
          specificationCount += 1;
        }

        for (const media of prepared) {
          let asset = await db.assets.where('sha256').equals(media.sha256).first();
          if (asset) {
            deduplicatedAssetCount += 1;
          } else {
            asset = {
              id: createId(),
              sha256: media.sha256,
              mimeType: media.mimeType,
              fileSize: media.byteLength,
              width: media.width,
              height: media.height,
              originalBlob: media.blob,
              createdAt: now,
            };
            await db.assets.add(asset);
          }

          if (media.kind === 'image' && media.thumbnail) {
            const existingThumbnail = await db.thumbnails.get(asset.id);
            if (!existingThumbnail) {
              await db.thumbnails.put({
                assetId: asset.id,
                width: media.thumbnail.width,
                height: media.thumbnail.height,
                mimeType: media.thumbnail.mimeType,
                blob: media.thumbnail.blob,
              });
            }
          }

          const existingLinks = await db.product_assets
            .where('productId')
            .equals(product.id)
            .toArray();
          const imageCountSoFar = existingLinks.filter((link) => link.type === 'image').length;
          if (media.kind === 'image' && imageCountSoFar >= MAX_GALLERY_IMAGES) {
            throw new CaptureValidationError(
              `Gallery image limit reached (maximum ${MAX_GALLERY_IMAGES}).`,
            );
          }

          const isPrimary = media.isPrimary;
          if (isPrimary) {
            const demoted = existingLinks
              .filter((link) => link.type === 'image' && link.isPrimary)
              .map((link) => ({
                ...link,
                isPrimary: false,
                isPrimaryKey: 0 as const,
              }));
            if (demoted.length > 0) await db.product_assets.bulkPut(demoted);
          }

          const link: ProductAssetRecord = {
            id: createId(),
            productId: product.id,
            assetId: asset.id,
            type: media.kind as ProductAssetType,
            fileName: media.fileName,
            sourceUrl: media.url,
            isPrimary,
            isPrimaryKey: isPrimary ? 1 : 0,
            displayOrder,
            capturedAt: now,
          };
          await db.product_assets.add(link);
          displayOrder += 1;
          if (media.kind === 'image') imageCount += 1;
          else documentCount += 1;
          totalAssetBytes += media.byteLength;
        }

        if (imageUrlSet.size !== imageCount) {
          throw new CaptureValidationError('Selected image capture mismatch.');
        }

        let snapshotSaved = false;
        if (preparedSnapshot) {
          let asset = await db.assets.where('sha256').equals(preparedSnapshot.sha256).first();
          if (asset) {
            deduplicatedAssetCount += 1;
          } else {
            asset = {
              id: createId(),
              sha256: preparedSnapshot.sha256,
              mimeType: 'text/html',
              fileSize: preparedSnapshot.blob.size,
              originalBlob: preparedSnapshot.blob,
              createdAt: now,
            };
            await db.assets.add(asset);
          }
          const snapshotLink: ProductAssetRecord = {
            id: createId(),
            productId: product.id,
            assetId: asset.id,
            type: 'snapshot',
            fileName: `snapshot-${now.replace(/[:.]/g, '-')}.html`,
            sourceUrl: product.sourceUrl,
            isPrimary: false,
            isPrimaryKey: 0,
            displayOrder,
            capturedAt: now,
          };
          await db.product_assets.add(snapshotLink);
          totalAssetBytes += preparedSnapshot.blob.size;
          snapshotSaved = true;
        }

        return {
          product,
          imageCount,
          documentCount,
          specificationCount,
          totalAssetBytes,
          deduplicatedAssetCount,
          folderId: destinationFolderId,
          snapshotSaved,
          ...(snapshotError ? { snapshotError } : {}),
        };
      },
    );
  } catch (error) {
    // Unwrap Dexie errors while preserving domain errors.
    const inner = (error as { inner?: unknown } | null)?.inner;
    if (inner instanceof Error) throw inner;
    throw error;
  }
}

export function isMediaFetchError(error: unknown): error is AssetFetchAggregateError {
  return error instanceof AssetFetchAggregateError;
}
