import type { CustodariumDatabase } from './db';
import {
  DuplicateError,
  NotFoundError,
  ValidationError,
  withUnwrappedErrors,
} from './errors';
import type { ProductRecord, ProductStatus } from './schema';
import { createId, nowIso } from '../utils/ids';

export type ProductInput = Omit<
  Partial<ProductRecord>,
  | 'id'
  | 'status'
  | 'favourite'
  | 'favouriteKey'
  | 'archived'
  | 'archivedKey'
  | 'capturedAt'
  | 'updatedAt'
> & {
  id?: string;
  name: string;
  retailer: string;
  sourceUrl: string;
  status?: ProductStatus;
  favourite?: boolean;
  archived?: boolean;
};

export type ProductChanges = Partial<
  Omit<ProductRecord, 'id' | 'capturedAt' | 'updatedAt' | 'favouriteKey' | 'archivedKey'>
>;

export interface ProductQuery {
  retailer?: string;
  status?: ProductStatus;
  favourite?: boolean;
  archived?: boolean;
  folderId?: string;
  tagId?: string;
}

export interface DeleteProductResult {
  productId: string;
  removedAssetIds: string[];
  retainedSharedAssetIds: string[];
}

function requireText(value: string | undefined, field: string): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    throw new ValidationError(`${field} is required.`);
  }
  return trimmed;
}

function validateProductFields(record: {
  name: string;
  retailer: string;
  sourceUrl: string;
  ratingCount?: number;
  reviewCount?: number;
}): void {
  requireText(record.name, 'name');
  requireText(record.retailer, 'retailer');
  requireText(record.sourceUrl, 'sourceUrl');
  for (const [field, value] of [
    ['ratingCount', record.ratingCount],
    ['reviewCount', record.reviewCount],
  ] as const) {
    if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
      throw new ValidationError(`${field} must be a non-negative integer.`);
    }
  }
}

export async function createProduct(
  db: CustodariumDatabase,
  input: ProductInput,
): Promise<ProductRecord> {
  validateProductFields(input);
  const id = input.id ?? createId();
  if (await db.products.get(id)) {
    throw new DuplicateError(`Product already exists: ${id}`);
  }

  const now = nowIso();
  const favourite = input.favourite ?? false;
  const archived = input.archived ?? false;
  const status = input.status ?? 'active';
  const record: ProductRecord = {
    ...input,
    id,
    name: input.name.trim(),
    retailer: input.retailer.trim(),
    sourceUrl: input.sourceUrl.trim(),
    status,
    favourite,
    favouriteKey: favourite ? 1 : 0,
    archived,
    archivedKey: archived ? 1 : 0,
    capturedAt: now,
    updatedAt: now,
    ...(status === 'trashed' ? { deletedAt: input.deletedAt ?? now } : {}),
  };

  await db.products.add(record);
  return record;
}

export async function getProduct(
  db: CustodariumDatabase,
  id: string,
): Promise<ProductRecord | undefined> {
  return db.products.get(id);
}

export async function updateProduct(
  db: CustodariumDatabase,
  id: string,
  changes: ProductChanges,
): Promise<ProductRecord> {
  return withUnwrappedErrors(db.transaction('rw', db.products, async () => {
    const existing = await db.products.get(id);
    if (!existing) {
      throw new NotFoundError('Product', id);
    }

    const next: ProductRecord = {
      ...existing,
      ...changes,
      id: existing.id,
      capturedAt: existing.capturedAt,
      updatedAt: nowIso(),
    };
    validateProductFields(next);

    if (changes.name !== undefined) next.name = changes.name.trim();
    if (changes.retailer !== undefined) next.retailer = changes.retailer.trim();
    if (changes.sourceUrl !== undefined) next.sourceUrl = changes.sourceUrl.trim();
    if (changes.favourite !== undefined) next.favouriteKey = next.favourite ? 1 : 0;
    if (changes.archived !== undefined) next.archivedKey = next.archived ? 1 : 0;
    if (changes.status === 'trashed' && !next.deletedAt) {
      next.deletedAt = next.updatedAt;
    }
    if (changes.status === 'active' && existing.status === 'trashed') {
      delete next.deletedAt;
    }

    await db.products.put(next);
    return next;
  }));
}

export async function trashProduct(
  db: CustodariumDatabase,
  id: string,
): Promise<ProductRecord> {
  return updateProduct(db, id, { status: 'trashed', deletedAt: nowIso() });
}

export async function restoreProduct(
  db: CustodariumDatabase,
  id: string,
): Promise<ProductRecord> {
  return withUnwrappedErrors(db.transaction('rw', db.products, async () => {
    const existing = await db.products.get(id);
    if (!existing) {
      throw new NotFoundError('Product', id);
    }
    const { deletedAt: _deletedAt, ...rest } = existing;
    const next: ProductRecord = {
      ...rest,
      status: 'active',
      updatedAt: nowIso(),
    };
    await db.products.put(next);
    return next;
  }));
}

export async function listProducts(
  db: CustodariumDatabase,
  query: ProductQuery = {},
): Promise<ProductRecord[]> {
  let collection = db.products.toCollection();
  if (query.retailer !== undefined) {
    collection = db.products.where('retailer').equals(query.retailer);
  } else if (query.status !== undefined) {
    collection = db.products.where('status').equals(query.status);
  } else if (query.favourite !== undefined) {
    collection = db.products.where('favouriteKey').equals(query.favourite ? 1 : 0);
  } else if (query.archived !== undefined) {
    collection = db.products.where('archivedKey').equals(query.archived ? 1 : 0);
  }

  let folderProductIds: Set<string> | null = null;
  if (query.folderId !== undefined) {
    const memberships = await db.product_folders.where('folderId').equals(query.folderId).toArray();
    folderProductIds = new Set(memberships.map((membership) => membership.productId));
  }

  let tagProductIds: Set<string> | null = null;
  if (query.tagId !== undefined) {
    const memberships = await db.product_tags.where('tagId').equals(query.tagId).toArray();
    tagProductIds = new Set(memberships.map((membership) => membership.productId));
  }

  return collection
    .filter((product) => {
      if (query.retailer !== undefined && product.retailer !== query.retailer) return false;
      if (query.status !== undefined && product.status !== query.status) return false;
      if (query.favourite !== undefined && product.favourite !== query.favourite) return false;
      if (query.archived !== undefined && product.archived !== query.archived) return false;
      if (folderProductIds && !folderProductIds.has(product.id)) return false;
      if (tagProductIds && !tagProductIds.has(product.id)) return false;
      return true;
    })
    .toArray();
}

export async function getProductByIdentity(
  db: CustodariumDatabase,
  retailer: string,
  retailerProductId: string,
  retailerVariantId?: string,
): Promise<ProductRecord | undefined> {
  return db.products
    .where('retailer')
    .equals(retailer)
    .filter(
      (product) =>
        product.retailerProductId === retailerProductId &&
        product.retailerVariantId === retailerVariantId,
    )
    .first();
}

export async function deleteProductPermanently(
  db: CustodariumDatabase,
  productId: string,
): Promise<DeleteProductResult> {
  return withUnwrappedErrors(db.transaction(
    'rw',
    [
      db.products,
      db.specifications,
      db.assets,
      db.product_assets,
      db.thumbnails,
      db.product_folders,
      db.product_tags,
      db.notes,
      db.product_links,
    ],
    async () => {
      const product = await db.products.get(productId);
      if (!product) {
        throw new NotFoundError('Product', productId);
      }

      const links = await db.product_assets.where('productId').equals(productId).toArray();
      const candidateAssetIds = [...new Set(links.map((link) => link.assetId))];

      await db.products.delete(productId);
      await db.specifications.where('productId').equals(productId).delete();
      await db.product_assets.where('productId').equals(productId).delete();
      await db.product_folders.where('productId').equals(productId).delete();
      await db.product_tags.where('productId').equals(productId).delete();
      await db.notes.where('productId').equals(productId).delete();

      const linksA = await db.product_links.where('productIdA').equals(productId).toArray();
      const linksB = await db.product_links.where('productIdB').equals(productId).toArray();
      const linkIds = [...new Set([...linksA, ...linksB].map((link) => link.id))];
      if (linkIds.length > 0) {
        await db.product_links.bulkDelete(linkIds);
      }

      const removedAssetIds: string[] = [];
      const retainedSharedAssetIds: string[] = [];
      for (const assetId of candidateAssetIds) {
        const remainingReferences = await db.product_assets
          .where('assetId')
          .equals(assetId)
          .count();
        if (remainingReferences === 0) {
          await db.assets.delete(assetId);
          await db.thumbnails.delete(assetId);
          removedAssetIds.push(assetId);
        } else {
          retainedSharedAssetIds.push(assetId);
        }
      }

      return { productId, removedAssetIds, retainedSharedAssetIds };
    },
  ));
}
