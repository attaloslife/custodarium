import type { CustodariumDatabase } from './db';
import {
  DuplicateError,
  NotFoundError,
  ValidationError,
  withUnwrappedErrors,
} from './errors';
import type { FolderRecord, ProductFolderRecord } from './schema';
import { createId, nowIso } from '../utils/ids';

export interface FolderInput {
  id?: string;
  parentId?: string | null;
  name: string;
  colour?: string;
  icon?: string;
  displayOrder?: number;
}

export interface FolderChanges {
  parentId?: string | null;
  name?: string;
  colour?: string;
  icon?: string;
  displayOrder?: number;
}

function validateFolderFields(record: Pick<FolderRecord, 'name' | 'displayOrder'>): void {
  if (!record.name.trim()) throw new ValidationError('Folder name is required.');
  if (!Number.isInteger(record.displayOrder) || record.displayOrder < 0) {
    throw new ValidationError('displayOrder must be a non-negative integer.');
  }
}

async function nextSiblingOrder(
  db: CustodariumDatabase,
  parentId: string | null,
): Promise<number> {
  const folders = await db.folders.toArray();
  const siblings = folders.filter((folder) => folder.parentId === parentId);
  return siblings.reduce((maximum, folder) => Math.max(maximum, folder.displayOrder), -1) + 1;
}

export async function createFolder(
  db: CustodariumDatabase,
  input: FolderInput,
): Promise<FolderRecord> {
  return withUnwrappedErrors(db.transaction('rw', db.folders, async () => {
    const parentId = input.parentId ?? null;
    if (parentId !== null && !(await db.folders.get(parentId))) {
      throw new NotFoundError('Folder', parentId);
    }
    const id = input.id ?? createId();
    if (await db.folders.get(id)) {
      throw new DuplicateError(`Folder already exists: ${id}`);
    }
    const now = nowIso();
    const record: FolderRecord = {
      id,
      parentId,
      name: input.name.trim(),
      colour: input.colour,
      icon: input.icon,
      displayOrder: input.displayOrder ?? (await nextSiblingOrder(db, parentId)),
      createdAt: now,
      updatedAt: now,
    };
    validateFolderFields(record);
    await db.folders.add(record);
    return record;
  }));
}

export async function getFolder(
  db: CustodariumDatabase,
  id: string,
): Promise<FolderRecord | undefined> {
  return db.folders.get(id);
}

export async function listFolders(db: CustodariumDatabase): Promise<FolderRecord[]> {
  const folders = await db.folders.toArray();
  const byParent = new Map<string | null, FolderRecord[]>();
  for (const folder of folders) {
    const siblings = byParent.get(folder.parentId) ?? [];
    siblings.push(folder);
    byParent.set(folder.parentId, siblings);
  }
  for (const siblings of byParent.values()) {
    siblings.sort(
      (left, right) =>
        left.displayOrder - right.displayOrder ||
        left.name.localeCompare(right.name) ||
        left.createdAt.localeCompare(right.createdAt),
    );
  }

  const ordered: FolderRecord[] = [];
  const visited = new Set<string>();
  const visit = (parentId: string | null) => {
    for (const folder of byParent.get(parentId) ?? []) {
      if (visited.has(folder.id)) continue;
      visited.add(folder.id);
      ordered.push(folder);
      visit(folder.id);
    }
  };
  visit(null);
  for (const folder of folders) {
    if (!visited.has(folder.id)) ordered.push(folder);
  }
  return ordered;
}

export async function updateFolder(
  db: CustodariumDatabase,
  id: string,
  changes: FolderChanges,
): Promise<FolderRecord> {
  return withUnwrappedErrors(db.transaction('rw', db.folders, async () => {
    const existing = await db.folders.get(id);
    if (!existing) {
      throw new NotFoundError('Folder', id);
    }

    if (changes.parentId !== undefined && changes.parentId !== existing.parentId) {
      if (changes.parentId === id) {
        throw new ValidationError('A folder cannot be its own parent.');
      }
      if (changes.parentId !== null) {
        if (!(await db.folders.get(changes.parentId))) {
          throw new NotFoundError('Folder', changes.parentId);
        }
        let ancestorId: string | null = changes.parentId;
        const visited = new Set<string>();
        while (ancestorId !== null) {
          if (ancestorId === id) {
            throw new ValidationError('Moving a folder into its own descendant is not allowed.');
          }
          if (visited.has(ancestorId)) {
            throw new ValidationError('Folder hierarchy contains a cycle.');
          }
          visited.add(ancestorId);
          const ancestor: FolderRecord | undefined = await db.folders.get(ancestorId);
          ancestorId = ancestor?.parentId ?? null;
        }
      }
    }

    const next: FolderRecord = {
      ...existing,
      ...changes,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: nowIso(),
    };
    if (changes.name !== undefined) next.name = changes.name.trim();
    validateFolderFields(next);
    await db.folders.put(next);
    return next;
  }));
}

export interface DeleteFolderResult {
  removed: boolean;
  movedChildIds: string[];
}

export async function deleteFolder(
  db: CustodariumDatabase,
  id: string,
): Promise<DeleteFolderResult> {
  return db.transaction('rw', db.folders, db.product_folders, async () => {
    const existing = await db.folders.get(id);
    if (!existing) {
      return { removed: false, movedChildIds: [] };
    }

    const children = await db.folders.where('parentId').equals(id).toArray();
    const now = nowIso();
    for (const child of children) {
      await db.folders.put({
        ...child,
        parentId: existing.parentId,
        updatedAt: now,
      });
    }
    await db.product_folders.where('folderId').equals(id).delete();
    await db.folders.delete(id);
    return { removed: true, movedChildIds: children.map((child) => child.id) };
  });
}

export async function addProductToFolder(
  db: CustodariumDatabase,
  productId: string,
  folderId: string,
): Promise<ProductFolderRecord> {
  return withUnwrappedErrors(db.transaction('rw', db.products, db.folders, db.product_folders, async () => {
    if (!(await db.products.get(productId))) throw new NotFoundError('Product', productId);
    if (!(await db.folders.get(folderId))) throw new NotFoundError('Folder', folderId);
    const existing = await db.product_folders.get([productId, folderId]);
    if (existing) {
      throw new DuplicateError('Product is already in this folder.');
    }
    const record: ProductFolderRecord = { productId, folderId, addedAt: nowIso() };
    await db.product_folders.add(record);
    return record;
  }));
}

export async function moveProductToFolder(
  db: CustodariumDatabase,
  productId: string,
  folderId: string | null,
): Promise<{ moved: boolean; folderId: string | null }> {
  return withUnwrappedErrors(
    db.transaction('rw', db.products, db.folders, db.product_folders, async () => {
      if (!(await db.products.get(productId))) throw new NotFoundError('Product', productId);
      if (folderId !== null && !(await db.folders.get(folderId))) {
        throw new NotFoundError('Folder', folderId);
      }
      const existing = await db.product_folders.where('productId').equals(productId).toArray();
      const alreadyOnlyTarget =
        folderId === null
          ? existing.length === 0
          : existing.length === 1 && existing[0]?.folderId === folderId;
      if (alreadyOnlyTarget) {
        return { moved: false, folderId };
      }
      if (existing.length > 0) {
        await db.product_folders.where('productId').equals(productId).delete();
      }
      if (folderId !== null) {
        await db.product_folders.add({
          productId,
          folderId,
          addedAt: nowIso(),
        });
      }
      return { moved: true, folderId };
    }),
  );
}

export async function removeProductFromFolder(
  db: CustodariumDatabase,
  productId: string,
  folderId: string,
): Promise<boolean> {
  const existing = await db.product_folders.get([productId, folderId]);
  if (!existing) return false;
  await db.product_folders.delete([productId, folderId]);
  return true;
}

export async function listFoldersForProduct(
  db: CustodariumDatabase,
  productId: string,
): Promise<FolderRecord[]> {
  const memberships = await db.product_folders.where('productId').equals(productId).toArray();
  const folders = await Promise.all(
    memberships.map((membership) => db.folders.get(membership.folderId)),
  );
  return folders.filter((folder): folder is FolderRecord => folder !== undefined);
}
