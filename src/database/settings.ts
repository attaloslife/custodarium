import type { CustodariumDatabase } from './db';
import { NotFoundError, ValidationError, withUnwrappedErrors } from './errors';
import type { MetadataRecord, MigrationStatus, SettingRecord } from './schema';
import { nowIso } from '../utils/ids';

export async function getSetting(
  db: CustodariumDatabase,
  key: string,
): Promise<SettingRecord | undefined> {
  return db.settings.get(key);
}

export async function setSetting(
  db: CustodariumDatabase,
  key: string,
  value: unknown,
): Promise<SettingRecord> {
  if (!key.trim()) throw new ValidationError('Setting key is required.');
  const record: SettingRecord = { key, value, updatedAt: nowIso() };
  await db.settings.put(record);
  return record;
}

export async function listSettings(db: CustodariumDatabase): Promise<SettingRecord[]> {
  return db.settings.toArray();
}

export async function deleteSetting(db: CustodariumDatabase, key: string): Promise<boolean> {
  const existing = await db.settings.get(key);
  if (!existing) return false;
  await db.settings.delete(key);
  return true;
}

export async function getMetadata(
  db: CustodariumDatabase,
): Promise<MetadataRecord | undefined> {
  return db.metadata.toCollection().first();
}

export interface MetadataChanges {
  lastBackupAt?: string;
  migrationStatus?: MigrationStatus;
  applicationVersion?: string;
}

export async function updateMetadata(
  db: CustodariumDatabase,
  changes: MetadataChanges,
): Promise<MetadataRecord> {
  return withUnwrappedErrors(db.transaction('rw', db.metadata, async () => {
    const existing = await db.metadata.toCollection().first();
    if (!existing) {
      throw new NotFoundError('Metadata', 'library');
    }
    const next: MetadataRecord = {
      ...existing,
      ...changes,
      libraryId: existing.libraryId,
      createdAt: existing.createdAt,
    };
    await db.metadata.put(next);
    return next;
  }));
}
