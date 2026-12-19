import type { CustodariumDatabase } from './db';
import {
  DuplicateError,
  NotFoundError,
  ValidationError,
  withUnwrappedErrors,
} from './errors';
import type { ProductTagRecord, TagRecord } from './schema';
import { createId, nowIso } from '../utils/ids';

export interface TagInput {
  id?: string;
  name: string;
  colour?: string;
}

export interface TagChanges {
  name?: string;
  colour?: string;
}

export async function createTag(
  db: CustodariumDatabase,
  input: TagInput,
): Promise<TagRecord> {
  const name = input.name.trim();
  if (!name) throw new ValidationError('Tag name is required.');
  if (await db.tags.where('name').equals(name).first()) {
    throw new DuplicateError(`Tag already exists: ${name}`);
  }
  const id = input.id ?? createId();
  if (await db.tags.get(id)) {
    throw new DuplicateError(`Tag id already exists: ${id}`);
  }
  const record: TagRecord = {
    id,
    name,
    colour: input.colour,
    createdAt: nowIso(),
  };
  await db.tags.add(record);
  return record;
}

export async function getTag(
  db: CustodariumDatabase,
  id: string,
): Promise<TagRecord | undefined> {
  return db.tags.get(id);
}

export async function listTags(db: CustodariumDatabase): Promise<TagRecord[]> {
  return db.tags.orderBy('name').toArray();
}

export async function updateTag(
  db: CustodariumDatabase,
  id: string,
  changes: TagChanges,
): Promise<TagRecord> {
  return withUnwrappedErrors(db.transaction('rw', db.tags, async () => {
    const existing = await db.tags.get(id);
    if (!existing) throw new NotFoundError('Tag', id);
    const next: TagRecord = { ...existing, ...changes, id: existing.id };
    if (changes.name !== undefined) {
      next.name = changes.name.trim();
      if (!next.name) throw new ValidationError('Tag name is required.');
      const duplicate = await db.tags.where('name').equals(next.name).first();
      if (duplicate && duplicate.id !== id) {
        throw new DuplicateError(`Tag already exists: ${next.name}`);
      }
    }
    await db.tags.put(next);
    return next;
  }));
}

export async function deleteTag(db: CustodariumDatabase, id: string): Promise<boolean> {
  return db.transaction('rw', db.tags, db.product_tags, async () => {
    const existing = await db.tags.get(id);
    if (!existing) return false;
    await db.product_tags.where('tagId').equals(id).delete();
    await db.tags.delete(id);
    return true;
  });
}

export async function addTagToProduct(
  db: CustodariumDatabase,
  productId: string,
  tagId: string,
): Promise<ProductTagRecord> {
  return withUnwrappedErrors(db.transaction('rw', db.products, db.tags, db.product_tags, async () => {
    if (!(await db.products.get(productId))) throw new NotFoundError('Product', productId);
    if (!(await db.tags.get(tagId))) throw new NotFoundError('Tag', tagId);
    if (await db.product_tags.get([productId, tagId])) {
      throw new DuplicateError('Tag is already assigned to this product.');
    }
    const record: ProductTagRecord = { productId, tagId };
    await db.product_tags.add(record);
    return record;
  }));
}

export async function removeTagFromProduct(
  db: CustodariumDatabase,
  productId: string,
  tagId: string,
): Promise<boolean> {
  const existing = await db.product_tags.get([productId, tagId]);
  if (!existing) return false;
  await db.product_tags.delete([productId, tagId]);
  return true;
}

export async function listTagsForProduct(
  db: CustodariumDatabase,
  productId: string,
): Promise<TagRecord[]> {
  const memberships = await db.product_tags.where('productId').equals(productId).toArray();
  const tags = await Promise.all(memberships.map((membership) => db.tags.get(membership.tagId)));
  return tags.filter((tag): tag is TagRecord => tag !== undefined);
}
