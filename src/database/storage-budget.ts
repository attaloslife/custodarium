import { formatBytes } from '../dashboard/storage';
import type { CustodariumDatabase } from './db';
import {
  DEFAULT_STORAGE_BUDGET_BYTES,
  isValidStorageBudgetBytes,
  type SettingRecord,
} from './schema';

export const STORAGE_BUDGET_SETTING_KEY = 'storageBudgetBytes';

export class StorageBudgetError extends Error {
  readonly usedBytes: number;
  readonly budgetBytes: number;
  readonly additionalBytes: number;

  constructor(usedBytes: number, budgetBytes: number, additionalBytes = 0) {
    super(storageBudgetErrorMessage(usedBytes, budgetBytes, additionalBytes));
    this.name = 'StorageBudgetError';
    this.usedBytes = usedBytes;
    this.budgetBytes = budgetBytes;
    this.additionalBytes = Math.max(0, additionalBytes);
  }
}

export function storageBudgetErrorMessage(
  usedBytes: number,
  budgetBytes: number,
  additionalBytes = 0,
): string {
  const additional = Math.max(0, additionalBytes);
  const budget = formatBytes(budgetBytes);
  const used = formatBytes(Math.max(0, usedBytes));
  let summary: string;
  if (usedBytes >= budgetBytes && additional === 0) {
    summary = `Storage limit reached: ${used} of ${budget} budget used.`;
  } else if (usedBytes >= budgetBytes) {
    summary = `Storage limit reached: ${used} of ${budget} budget used; this needs about ${formatBytes(
      usedBytes + additional,
    )}.`;
  } else {
    summary = `Saving or importing this would exceed the ${budget} storage limit (${used} of ${budget} budget used; about ${formatBytes(
      usedBytes + additional,
    )} after).`;
  }
  return `${summary} Increase the storage limit in the dashboard footer or delete files before saving or importing more. Existing data was not changed.`;
}

export function storageBudgetBytesFromSetting(
  record: Pick<SettingRecord, 'value'> | undefined | null,
): number {
  const value = record?.value;
  return isValidStorageBudgetBytes(value) ? value : DEFAULT_STORAGE_BUDGET_BYTES;
}

export function storageBudgetBytesFromSettings(
  settings: Array<Pick<SettingRecord, 'key' | 'value'>>,
): number {
  const record = settings.find((setting) => setting.key === STORAGE_BUDGET_SETTING_KEY);
  return storageBudgetBytesFromSetting(record);
}

export async function getStorageBudgetBytes(db: CustodariumDatabase): Promise<number> {
  return storageBudgetBytesFromSetting(await db.settings.get(STORAGE_BUDGET_SETTING_KEY));
}

export async function measureLibraryFileBytes(db: CustodariumDatabase): Promise<number> {
  const [assets, thumbnails] = await Promise.all([
    db.assets.toArray(),
    db.thumbnails.toArray(),
  ]);
  let total = 0;
  for (const asset of assets) {
    total += Math.max(0, asset.originalBlob?.size ?? asset.fileSize ?? 0);
  }
  for (const thumbnail of thumbnails) {
    total += Math.max(0, thumbnail.blob?.size ?? 0);
  }
  return total;
}

export function wouldExceedStorageBudget(
  usedBytes: number,
  budgetBytes: number,
  additionalBytes = 0,
  blockAtLimit = true,
): boolean {
  if (budgetBytes <= 0) return false;
  const additional = Math.max(0, additionalBytes);
  if (blockAtLimit && usedBytes >= budgetBytes) return true;
  return usedBytes + additional > budgetBytes;
}

export function assertWithinStorageBudget(options: {
  usedBytes: number;
  budgetBytes: number;
  additionalBytes?: number;
  blockAtLimit?: boolean;
}): void {
  const { usedBytes, budgetBytes } = options;
  const additionalBytes = Math.max(0, options.additionalBytes ?? 0);
  const blockAtLimit = options.blockAtLimit ?? true;
  if (
    wouldExceedStorageBudget(
      usedBytes,
      budgetBytes,
      additionalBytes,
      blockAtLimit,
    )
  ) {
    throw new StorageBudgetError(usedBytes, budgetBytes, additionalBytes);
  }
}

export interface StorageBudgetSnapshot {
  budgetBytes: number;
  usedBytes: number;
}

export async function getStorageBudgetSnapshot(
  db: CustodariumDatabase,
): Promise<StorageBudgetSnapshot> {
  const [budgetBytes, usedBytes] = await Promise.all([
    getStorageBudgetBytes(db),
    measureLibraryFileBytes(db),
  ]);
  return { budgetBytes, usedBytes };
}

export async function assertNewStorageWriteAllowed(db: CustodariumDatabase): Promise<void> {
  const { budgetBytes, usedBytes } = await getStorageBudgetSnapshot(db);
  assertWithinStorageBudget({ usedBytes, budgetBytes, blockAtLimit: true });
}
