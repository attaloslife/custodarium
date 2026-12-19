import type { CustodariumDatabase } from './db';
import { NotFoundError, ValidationError, withUnwrappedErrors } from './errors';
import type { NoteFormat, NoteRecord } from './schema';
import { createId, nowIso } from '../utils/ids';

export interface NoteInput {
  id?: string;
  productId: string;
  content: string;
  format?: NoteFormat;
}

function validateNote(format: NoteFormat, content: string): void {
  if (format !== 'html' && format !== 'plain') {
    throw new ValidationError('Note format must be "html" or "plain".');
  }
  if (typeof content !== 'string') {
    throw new ValidationError('Note content must be a string.');
  }
}

export async function createNote(
  db: CustodariumDatabase,
  input: NoteInput,
): Promise<NoteRecord> {
  const format = input.format ?? 'html';
  validateNote(format, input.content);
  return withUnwrappedErrors(db.transaction('rw', db.products, db.notes, async () => {
    if (!(await db.products.get(input.productId))) {
      throw new NotFoundError('Product', input.productId);
    }
    const now = nowIso();
    const record: NoteRecord = {
      id: input.id ?? createId(),
      productId: input.productId,
      content: input.content,
      format,
      createdAt: now,
      updatedAt: now,
    };
    await db.notes.add(record);
    return record;
  }));
}

export async function listNotesByProduct(
  db: CustodariumDatabase,
  productId: string,
): Promise<NoteRecord[]> {
  return db.notes.where('productId').equals(productId).sortBy('updatedAt');
}

export async function updateNote(
  db: CustodariumDatabase,
  id: string,
  changes: { content?: string; format?: NoteFormat },
): Promise<NoteRecord> {
  const existing = await db.notes.get(id);
  if (!existing) throw new NotFoundError('Note', id);
  const next: NoteRecord = {
    ...existing,
    ...changes,
    id: existing.id,
    productId: existing.productId,
    createdAt: existing.createdAt,
    updatedAt: nowIso(),
  };
  validateNote(next.format, next.content);
  await db.notes.put(next);
  return next;
}

export async function deleteNote(db: CustodariumDatabase, id: string): Promise<boolean> {
  const existing = await db.notes.get(id);
  if (!existing) return false;
  await db.notes.delete(id);
  return true;
}
