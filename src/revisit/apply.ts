import type {
  CustodariumDatabase,
  ProductAssetRecord,
  ProductChanges,
  ProductRecord,
  SpecificationRecord,
} from '../database';
import {
  NotFoundError,
  ValidationError,
  assertWithinStorageBudget,
  getStorageBudgetBytes,
  measureLibraryFileBytes,
  withUnwrappedErrors,
} from '../database';
import { computeCompleteness } from '../capture/normalize';
import { MAX_SNAPSHOT_HTML_LENGTH } from '../snapshots/sanitize';
import { sha256Hex } from '../utils/hash';
import { createId, nowIso } from '../utils/ids';
import { REVISIT_FIELD_KEYS, type RevisitChange } from './diff';

export interface ApplyRevisitOptions {
  snapshotHtml?: string | null;
  snapshotSourceUrl?: string;
}

export interface ApplyRevisitResult {
  product: ProductRecord;
  appliedChangeIds: string[];
  appliedCount: number;
  addedSpecificationIds: string[];
  updatedSpecificationIds: string[];
  snapshotSaved: boolean;
}

function validateProduct(next: ProductRecord): void {
  if (!next.name.trim()) throw new ValidationError('name is required.');
  if (!next.retailer.trim()) throw new ValidationError('retailer is required.');
  if (!next.sourceUrl.trim()) throw new ValidationError('sourceUrl is required.');
  for (const [field, value] of [
    ['ratingCount', next.ratingCount],
    ['reviewCount', next.reviewCount],
  ] as const) {
    if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
      throw new ValidationError(`${field} must be a non-negative integer.`);
    }
  }
}

export async function applyRevisitChanges(
  db: CustodariumDatabase,
  productId: string,
  changes: RevisitChange[],
  options: ApplyRevisitOptions = {},
): Promise<ApplyRevisitResult> {
  const snapshotHtml =
    typeof options.snapshotHtml === 'string' ? options.snapshotHtml.trim() : '';
  if (changes.length === 0 && !snapshotHtml) {
    const existing = await db.products.get(productId);
    if (!existing) throw new NotFoundError('Product', productId);
    return {
      product: existing,
      appliedChangeIds: [],
      appliedCount: 0,
      addedSpecificationIds: [],
      updatedSpecificationIds: [],
      snapshotSaved: false,
    };
  }
  if (snapshotHtml.length > MAX_SNAPSHOT_HTML_LENGTH) {
    throw new ValidationError('Snapshot exceeds the maximum stored size.');
  }
  let preparedSnapshot: { blob: Blob; sha256: string } | null = null;
  if (snapshotHtml) {
    const blob = new Blob([snapshotHtml], { type: 'text/html' });
    preparedSnapshot = { blob, sha256: await sha256Hex(blob) };
  }

  return withUnwrappedErrors(
    db.transaction(
      'rw',
      [
        db.products,
        db.specifications,
        db.product_assets,
        db.assets,
        db.thumbnails,
        db.settings,
      ],
      async () => {
        const existing = await db.products.get(productId);
        if (!existing) throw new NotFoundError('Product', productId);
        const now = nowIso();
        const patch: ProductChanges = {};
        for (const change of changes) {
          if (change.kind !== 'field') continue;
          for (const key of REVISIT_FIELD_KEYS) {
            if (Object.prototype.hasOwnProperty.call(change.patch, key)) {
              (patch as Record<string, unknown>)[key] = (
                change.patch as Record<string, unknown>
              )[key];
            }
          }
        }

        const next: ProductRecord = {
          ...existing,
          ...patch,
          id: existing.id,
          capturedAt: existing.capturedAt,
          updatedAt: now,
          lastVerifiedAt: now,
        };
        if (patch.name !== undefined) next.name = next.name.trim();
        if (patch.retailer !== undefined) next.retailer = next.retailer.trim();
        if (patch.sourceUrl !== undefined) next.sourceUrl = next.sourceUrl.trim();
        validateProduct(next);

        const hasPrimaryImage =
          (await db.product_assets
            .where('[productId+type]')
            .equals([productId, 'image'])
            .count()) > 0;
        next.completeness = computeCompleteness(next, hasPrimaryImage);

        const addedSpecificationIds: string[] = [];
        const updatedSpecificationIds: string[] = [];
        const existingSpecs = await db.specifications
          .where('productId')
          .equals(productId)
          .toArray();
        let nextDisplayOrder =
          existingSpecs.reduce((maximum, spec) => Math.max(maximum, spec.displayOrder), -1) + 1;

        for (const change of changes) {
          if (change.kind === 'spec-add') {
            const section = change.section.trim();
            const name = change.name.trim();
            const value = change.value.trim();
            if (!section || !name || !value) {
              throw new ValidationError('Specification section, name and value are required.');
            }
            const unit = change.unit?.trim();
            const record: SpecificationRecord = {
              id: createId(),
              productId,
              section,
              name,
              value,
              ...(unit ? { unit } : {}),
              displayOrder: nextDisplayOrder,
            };
            nextDisplayOrder += 1;
            await db.specifications.add(record);
            addedSpecificationIds.push(record.id);
          } else if (change.kind === 'spec-update') {
            const current = await db.specifications.get(change.specId);
            if (!current || current.productId !== productId) {
              throw new NotFoundError('Specification', change.specId);
            }
            const value = change.value.trim();
            if (!value) throw new ValidationError('Specification value is required.');
            const nextUnit = change.unit?.trim() || current.unit?.trim() || undefined;
            const updated: SpecificationRecord = {
              ...current,
              value,
              ...(nextUnit ? { unit: nextUnit } : {}),
            };
            if (!nextUnit) delete updated.unit;
            await db.specifications.put(updated);
            updatedSpecificationIds.push(updated.id);
          }
        }

        let snapshotSaved = false;
        if (preparedSnapshot) {
          let asset = await db.assets
            .where('sha256')
            .equals(preparedSnapshot.sha256)
            .first();
          if (!asset) {
            const budgetBytes = await getStorageBudgetBytes(db);
            const usedBytes = await measureLibraryFileBytes(db);
            assertWithinStorageBudget({
              usedBytes,
              budgetBytes,
              additionalBytes: preparedSnapshot.blob.size,
              blockAtLimit: false,
            });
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
          const existingLinks = await db.product_assets
            .where('productId')
            .equals(productId)
            .toArray();
          const displayOrder =
            existingLinks.reduce((maximum, link) => Math.max(maximum, link.displayOrder), -1) + 1;
          const link: ProductAssetRecord = {
            id: createId(),
            productId,
            assetId: asset.id,
            type: 'snapshot',
            fileName: `snapshot-${now.replace(/[:.]/g, '-')}.html`,
            sourceUrl: options.snapshotSourceUrl?.trim() || next.sourceUrl,
            isPrimary: false,
            isPrimaryKey: 0,
            displayOrder,
            capturedAt: now,
          };
          await db.product_assets.add(link);
          snapshotSaved = true;
          next.completeness = computeCompleteness(next, hasPrimaryImage);
        }

        await db.products.put(next);
        return {
          product: next,
          appliedChangeIds: changes.map((change) => change.id),
          appliedCount: changes.length,
          addedSpecificationIds,
          updatedSpecificationIds,
          snapshotSaved,
        };
      },
    ),
  );
}
