import type { CustodariumDatabase } from './db';
import { NotFoundError, ValidationError, withUnwrappedErrors } from './errors';
import type { SpecificationRecord } from './schema';
import { createId } from '../utils/ids';

export interface SpecificationInput {
  id?: string;
  productId: string;
  section: string;
  name: string;
  value: string;
  unit?: string;
  displayOrder?: number;
}

export type SpecificationChanges = Partial<
  Pick<SpecificationRecord, 'section' | 'name' | 'value' | 'unit' | 'displayOrder'>
>;

function validateSpecification(record: SpecificationRecord): void {
  if (!record.section.trim()) throw new ValidationError('section is required.');
  if (!record.name.trim()) throw new ValidationError('name is required.');
  if (!record.value.trim()) throw new ValidationError('value is required.');
  if (!Number.isInteger(record.displayOrder) || record.displayOrder < 0) {
    throw new ValidationError('displayOrder must be a non-negative integer.');
  }
}

export async function createSpecification(
  db: CustodariumDatabase,
  input: SpecificationInput,
): Promise<SpecificationRecord> {
  return withUnwrappedErrors(db.transaction('rw', db.products, db.specifications, async () => {
    if (!(await db.products.get(input.productId))) {
      throw new NotFoundError('Product', input.productId);
    }
    const record: SpecificationRecord = {
      id: input.id ?? createId(),
      productId: input.productId,
      section: input.section.trim(),
      name: input.name.trim(),
      value: input.value.trim(),
      unit: input.unit?.trim(),
      displayOrder: input.displayOrder ?? 0,
    };
    validateSpecification(record);
    await db.specifications.add(record);
    return record;
  }));
}

export async function listSpecifications(
  db: CustodariumDatabase,
  productId: string,
): Promise<SpecificationRecord[]> {
  return db.specifications.where('productId').equals(productId).sortBy('displayOrder');
}

export async function updateSpecification(
  db: CustodariumDatabase,
  id: string,
  changes: SpecificationChanges,
): Promise<SpecificationRecord> {
  const existing = await db.specifications.get(id);
  if (!existing) {
    throw new NotFoundError('Specification', id);
  }
  const next: SpecificationRecord = {
    ...existing,
    ...changes,
    id: existing.id,
    productId: existing.productId,
  };
  if (changes.section !== undefined) next.section = changes.section.trim();
  if (changes.name !== undefined) next.name = changes.name.trim();
  if (changes.value !== undefined) next.value = changes.value.trim();
  if (changes.unit !== undefined) next.unit = changes.unit?.trim();
  validateSpecification(next);
  await db.specifications.put(next);
  return next;
}

export async function deleteSpecification(
  db: CustodariumDatabase,
  id: string,
): Promise<boolean> {
  const existing = await db.specifications.get(id);
  if (!existing) return false;
  await db.specifications.delete(id);
  return true;
}
