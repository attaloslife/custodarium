import type { CustodariumDatabase } from './db';
import {
  DuplicateError,
  NotFoundError,
  ValidationError,
  withUnwrappedErrors,
} from './errors';
import type { ProductLinkRecord, ProductLinkRelationship } from './schema';
import { createId, nowIso } from '../utils/ids';

export async function linkProducts(
  db: CustodariumDatabase,
  productIdA: string,
  productIdB: string,
  relationshipType: ProductLinkRelationship = 'same_product',
): Promise<ProductLinkRecord> {
  if (productIdA === productIdB) {
    throw new ValidationError('A product cannot be linked to itself.');
  }
  const [canonicalA, canonicalB] = [productIdA, productIdB].sort() as [string, string];

  return withUnwrappedErrors(db.transaction('rw', db.products, db.product_links, async () => {
    if (!(await db.products.get(productIdA))) throw new NotFoundError('Product', productIdA);
    if (!(await db.products.get(productIdB))) throw new NotFoundError('Product', productIdB);
    const existing = await db.product_links
      .where('[productIdA+productIdB]')
      .equals([canonicalA, canonicalB])
      .filter((link) => link.relationshipType === relationshipType)
      .first();
    if (existing) {
      throw new DuplicateError('These products are already linked with this relationship.');
    }
    const record: ProductLinkRecord = {
      id: createId(),
      productIdA: canonicalA,
      productIdB: canonicalB,
      relationshipType,
      createdAt: nowIso(),
    };
    await db.product_links.add(record);
    return record;
  }));
}

export async function listProductLinks(
  db: CustodariumDatabase,
  productId: string,
): Promise<ProductLinkRecord[]> {
  return db.product_links
    .filter((link) => link.productIdA === productId || link.productIdB === productId)
    .toArray();
}

export async function deleteProductLink(
  db: CustodariumDatabase,
  linkId: string,
): Promise<boolean> {
  const existing = await db.product_links.get(linkId);
  if (!existing) return false;
  await db.product_links.delete(linkId);
  return true;
}
