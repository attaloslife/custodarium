import type { CustodariumDatabase } from './db';
import { NotFoundError, ValidationError, withUnwrappedErrors } from './errors';
import type {
  ImportJobCounts,
  ImportJobRecord,
  ImportJobStatus,
} from './schema';
import { createId, nowIso } from '../utils/ids';

const IMPORT_STATUSES: readonly ImportJobStatus[] = [
  'pending',
  'running',
  'paused',
  'completed',
  'failed',
  'cancelled',
];

const ZERO_COUNTS: ImportJobCounts = {
  discovered: 0,
  processed: 0,
  succeeded: 0,
  failed: 0,
  skipped: 0,
};

export interface ImportJobInput {
  id?: string;
  retailer?: string;
  sourceType: string;
  sourceUrl?: string;
  destinationFolderId?: string | null;
  queue?: unknown[];
  counts?: Partial<ImportJobCounts>;
}

export interface ImportJobChanges {
  retailer?: string;
  sourceUrl?: string;
  destinationFolderId?: string | null;
  status?: ImportJobStatus;
  counts?: Partial<ImportJobCounts>;
  queue?: unknown[];
}

function validateCounts(counts: ImportJobCounts): void {
  for (const value of Object.values(counts)) {
    if (!Number.isInteger(value) || value < 0) {
      throw new ValidationError('Import job counts must be non-negative integers.');
    }
  }
}

export async function createImportJob(
  db: CustodariumDatabase,
  input: ImportJobInput,
): Promise<ImportJobRecord> {
  if (!input.sourceType.trim()) {
    throw new ValidationError('sourceType is required.');
  }
  return withUnwrappedErrors(db.transaction('rw', db.folders, db.import_jobs, async () => {
    if (
      input.destinationFolderId !== undefined &&
      input.destinationFolderId !== null &&
      !(await db.folders.get(input.destinationFolderId))
    ) {
      throw new NotFoundError('Folder', input.destinationFolderId);
    }
    const counts: ImportJobCounts = { ...ZERO_COUNTS, ...input.counts };
    validateCounts(counts);
    const now = nowIso();
    const record: ImportJobRecord = {
      id: input.id ?? createId(),
      retailer: input.retailer,
      sourceType: input.sourceType.trim(),
      sourceUrl: input.sourceUrl,
      destinationFolderId: input.destinationFolderId ?? null,
      status: 'pending',
      counts,
      queue: input.queue ?? [],
      createdAt: now,
      updatedAt: now,
    };
    await db.import_jobs.add(record);
    return record;
  }));
}

export async function getImportJob(
  db: CustodariumDatabase,
  id: string,
): Promise<ImportJobRecord | undefined> {
  return db.import_jobs.get(id);
}

export async function listImportJobs(
  db: CustodariumDatabase,
  status?: ImportJobStatus,
): Promise<ImportJobRecord[]> {
  if (status !== undefined) {
    return db.import_jobs.where('status').equals(status).toArray();
  }
  return db.import_jobs.toArray();
}

export async function updateImportJob(
  db: CustodariumDatabase,
  id: string,
  changes: ImportJobChanges,
): Promise<ImportJobRecord> {
  return withUnwrappedErrors(db.transaction('rw', db.folders, db.import_jobs, async () => {
    const existing = await db.import_jobs.get(id);
    if (!existing) throw new NotFoundError('Import job', id);
    if (changes.status !== undefined && !IMPORT_STATUSES.includes(changes.status)) {
      throw new ValidationError(`Invalid import job status: ${changes.status}`);
    }
    if (
      changes.destinationFolderId !== undefined &&
      changes.destinationFolderId !== null &&
      !(await db.folders.get(changes.destinationFolderId))
    ) {
      throw new NotFoundError('Folder', changes.destinationFolderId);
    }
    const counts: ImportJobCounts = { ...existing.counts, ...changes.counts };
    validateCounts(counts);
    const next: ImportJobRecord = {
      ...existing,
      ...changes,
      id: existing.id,
      counts,
      queue: changes.queue ?? existing.queue,
      createdAt: existing.createdAt,
      updatedAt: nowIso(),
    };
    await db.import_jobs.put(next);
    return next;
  }));
}

export async function deleteImportJob(db: CustodariumDatabase, id: string): Promise<boolean> {
  const existing = await db.import_jobs.get(id);
  if (!existing) return false;
  await db.import_jobs.delete(id);
  return true;
}
