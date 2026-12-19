import type { CustodariumDatabase } from './db';
import {
  DuplicateError,
  GalleryLimitError,
  NotFoundError,
  ValidationError,
  withUnwrappedErrors,
} from './errors';
import {
  MAX_GALLERY_IMAGES,
  type AssetRecord,
  type ProductAssetRecord,
  type ProductAssetType,
  type ThumbnailRecord,
} from './schema';
import { sha256Hex } from '../utils/hash';
import { createId, nowIso } from '../utils/ids';

export interface StoreAssetResult {
  asset: AssetRecord;
  deduplicated: boolean;
}

export async function storeAsset(
  db: CustodariumDatabase,
  blob: Blob,
  options: { width?: number; height?: number; mimeType?: string } = {},
): Promise<StoreAssetResult> {
  if (!(blob instanceof Blob) || blob.size === 0) {
    throw new ValidationError('Original asset Blob must be non-empty.');
  }
  for (const [field, value] of [
    ['width', options.width],
    ['height', options.height],
  ] as const) {
    if (value !== undefined && (!Number.isInteger(value) || value <= 0)) {
      throw new ValidationError(`${field} must be a positive integer.`);
    }
  }

  const sha256 = await sha256Hex(blob);
  return withUnwrappedErrors(db.transaction('rw', db.assets, async () => {
    const existing = await db.assets.where('sha256').equals(sha256).first();
    if (existing) {
      return { asset: existing, deduplicated: true };
    }

    const asset: AssetRecord = {
      id: createId(),
      sha256,
      mimeType: options.mimeType ?? (blob.type || 'application/octet-stream'),
      fileSize: blob.size,
      width: options.width,
      height: options.height,
      originalBlob: blob,
      createdAt: nowIso(),
    };
    await db.assets.add(asset);
    return { asset, deduplicated: false };
  }));
}

export async function getAsset(
  db: CustodariumDatabase,
  id: string,
): Promise<AssetRecord | undefined> {
  return db.assets.get(id);
}

export async function getAssetBySha256(
  db: CustodariumDatabase,
  sha256: string,
): Promise<AssetRecord | undefined> {
  return db.assets.where('sha256').equals(sha256).first();
}

export interface ThumbnailInput {
  blob: Blob;
  width: number;
  height: number;
  mimeType?: string;
}

export async function setThumbnail(
  db: CustodariumDatabase,
  assetId: string,
  input: ThumbnailInput,
): Promise<ThumbnailRecord> {
  if (!Number.isInteger(input.width) || input.width <= 0) {
    throw new ValidationError('Thumbnail width must be a positive integer.');
  }
  if (!Number.isInteger(input.height) || input.height <= 0) {
    throw new ValidationError('Thumbnail height must be a positive integer.');
  }
  return withUnwrappedErrors(db.transaction('rw', db.assets, db.thumbnails, async () => {
    if (!(await db.assets.get(assetId))) {
      throw new NotFoundError('Asset', assetId);
    }
    const thumbnail: ThumbnailRecord = {
      assetId,
      width: input.width,
      height: input.height,
      mimeType: input.mimeType ?? (input.blob.type || 'image/webp'),
      blob: input.blob,
    };
    await db.thumbnails.put(thumbnail);
    return thumbnail;
  }));
}

export async function getThumbnail(
  db: CustodariumDatabase,
  assetId: string,
): Promise<ThumbnailRecord | undefined> {
  return db.thumbnails.get(assetId);
}

export async function deleteThumbnail(
  db: CustodariumDatabase,
  assetId: string,
): Promise<boolean> {
  const existing = await db.thumbnails.get(assetId);
  if (!existing) return false;
  await db.thumbnails.delete(assetId);
  return true;
}

export interface AttachAssetInput {
  productId: string;
  assetId: string;
  type: ProductAssetType;
  fileName?: string;
  sourceUrl?: string;
  isPrimary?: boolean;
  displayOrder?: number;
  capturedAt?: string;
}

export async function attachAssetToProduct(
  db: CustodariumDatabase,
  input: AttachAssetInput,
): Promise<ProductAssetRecord> {
  return withUnwrappedErrors(db.transaction('rw', db.products, db.assets, db.product_assets, async () => {
    if (!(await db.products.get(input.productId))) {
      throw new NotFoundError('Product', input.productId);
    }
    if (!(await db.assets.get(input.assetId))) {
      throw new NotFoundError('Asset', input.assetId);
    }
    if (
      input.displayOrder !== undefined &&
      (!Number.isInteger(input.displayOrder) || input.displayOrder < 0)
    ) {
      throw new ValidationError('displayOrder must be a non-negative integer.');
    }

    const existingLinks = await db.product_assets
      .where('productId')
      .equals(input.productId)
      .toArray();
    if (
      existingLinks.some(
        (link) => link.assetId === input.assetId && link.type === input.type,
      )
    ) {
      throw new DuplicateError('Asset is already attached to this product with this type.');
    }

    const existingImages =
      input.type === 'image'
        ? existingLinks.filter((link) => link.type === 'image')
        : [];
    if (input.type === 'image' && existingImages.length >= MAX_GALLERY_IMAGES) {
      throw new GalleryLimitError(MAX_GALLERY_IMAGES);
    }

    const isPrimary = input.type === 'image' ? existingImages.length === 0 || Boolean(input.isPrimary) : false;
    if (isPrimary && existingImages.length > 0) {
      const demoted = existingImages.map((link) => ({
        ...link,
        isPrimary: false,
        isPrimaryKey: 0 as const,
      }));
      await db.product_assets.bulkPut(demoted);
    }

    const nextDisplayOrder =
      input.displayOrder ??
      existingLinks.reduce((maximum, link) => Math.max(maximum, link.displayOrder), -1) + 1;

    const link: ProductAssetRecord = {
      id: createId(),
      productId: input.productId,
      assetId: input.assetId,
      type: input.type,
      fileName: input.fileName,
      sourceUrl: input.sourceUrl,
      isPrimary,
      isPrimaryKey: isPrimary ? 1 : 0,
      displayOrder: nextDisplayOrder,
      capturedAt: input.capturedAt ?? nowIso(),
    };
    await db.product_assets.add(link);
    return link;
  }));
}

export async function setPrimaryProductImage(
  db: CustodariumDatabase,
  productId: string,
  productAssetId: string,
): Promise<ProductAssetRecord> {
  return withUnwrappedErrors(db.transaction('rw', db.product_assets, async () => {
    const target = await db.product_assets.get(productAssetId);
    if (!target || target.productId !== productId) {
      throw new NotFoundError('Product asset', productAssetId);
    }
    if (target.type !== 'image') {
      throw new ValidationError('Only gallery images can be marked as primary.');
    }
    const images = await db.product_assets
      .where('[productId+type]')
      .equals([productId, 'image'])
      .toArray();
    const updated = images.map((image) => {
      const primary = image.id === productAssetId;
      return { ...image, isPrimary: primary, isPrimaryKey: primary ? (1 as const) : (0 as const) };
    });
    await db.product_assets.bulkPut(updated);
    return updated.find((image) => image.id === productAssetId) as ProductAssetRecord;
  }));
}

export interface ProductAssetChanges {
  fileName?: string;
  sourceUrl?: string;
  displayOrder?: number;
}

export async function updateProductAsset(
  db: CustodariumDatabase,
  productAssetId: string,
  changes: ProductAssetChanges,
): Promise<ProductAssetRecord> {
  const existing = await db.product_assets.get(productAssetId);
  if (!existing) {
    throw new NotFoundError('Product asset', productAssetId);
  }
  if (
    changes.displayOrder !== undefined &&
    (!Number.isInteger(changes.displayOrder) || changes.displayOrder < 0)
  ) {
    throw new ValidationError('displayOrder must be a non-negative integer.');
  }
  const next: ProductAssetRecord = {
    ...existing,
    ...changes,
    id: existing.id,
    productId: existing.productId,
    assetId: existing.assetId,
    type: existing.type,
  };
  await db.product_assets.put(next);
  return next;
}

export async function listProductAssets(
  db: CustodariumDatabase,
  productId: string,
  type?: ProductAssetType,
): Promise<ProductAssetRecord[]> {
  const links = await db.product_assets.where('productId').equals(productId).toArray();
  return links
    .filter((link) => type === undefined || link.type === type)
    .sort((left, right) => left.displayOrder - right.displayOrder);
}

export interface RemoveProductAssetResult {
  removed: boolean;
  assetRemoved: boolean;
}

export async function removeProductAsset(
  db: CustodariumDatabase,
  productAssetId: string,
): Promise<RemoveProductAssetResult> {
  return withUnwrappedErrors(db.transaction('rw', db.assets, db.product_assets, db.thumbnails, async () => {
    const existing = await db.product_assets.get(productAssetId);
    if (!existing) {
      return { removed: false, assetRemoved: false };
    }
    await db.product_assets.delete(productAssetId);
    const remainingReferences = await db.product_assets
      .where('assetId')
      .equals(existing.assetId)
      .count();
    let assetRemoved = false;
    if (remainingReferences === 0) {
      await db.assets.delete(existing.assetId);
      await db.thumbnails.delete(existing.assetId);
      assetRemoved = true;
    }
    return { removed: true, assetRemoved };
  }));
}
