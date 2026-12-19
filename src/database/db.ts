import Dexie, { type Table } from 'dexie';
import { createId, nowIso } from '../utils/ids';
import {
  DEFAULT_SETTINGS,
  STORE_NAMES,
  type AssetRecord,
  type FolderRecord,
  type ImportJobRecord,
  type MetadataRecord,
  type NoteRecord,
  type ProductAssetRecord,
  type ProductFolderRecord,
  type ProductLinkRecord,
  type ProductRecord,
  type ProductTagRecord,
  type SettingRecord,
  type SpecificationRecord,
  type StoreName,
  type TagRecord,
  type ThumbnailRecord,
} from './schema';

export const DATABASE_NAME = 'custodarium';
export const CURRENT_SCHEMA_VERSION = 1;

export const SCHEMA_V1: Record<StoreName, string> = {
  products:
    'id, retailer, [retailer+retailerProductId], [retailer+retailerProductId+retailerVariantId], status, favouriteKey, archivedKey, [status+updatedAt], capturedAt, updatedAt, deletedAt',
  specifications: 'id, productId, [productId+displayOrder], [productId+section]',
  assets: 'id, &sha256, createdAt',
  product_assets:
    'id, productId, assetId, [productId+type], [productId+displayOrder], [productId+isPrimaryKey]',
  thumbnails: 'assetId',
  folders: 'id, parentId, [parentId+displayOrder], updatedAt',
  product_folders: '[productId+folderId], productId, folderId, addedAt',
  product_links: 'id, productIdA, productIdB, [productIdA+productIdB], relationshipType, createdAt',
  notes: 'id, productId, [productId+updatedAt]',
  tags: 'id, &name, createdAt',
  product_tags: '[productId+tagId], productId, tagId',
  import_jobs: 'id, retailer, status, [status+updatedAt], createdAt, updatedAt',
  settings: 'key, updatedAt',
  metadata: 'libraryId, schemaVersion',
};

export class CustodariumDatabase extends Dexie {
  products!: Table<ProductRecord, string>;
  specifications!: Table<SpecificationRecord, string>;
  assets!: Table<AssetRecord, string>;
  product_assets!: Table<ProductAssetRecord, string>;
  thumbnails!: Table<ThumbnailRecord, string>;
  folders!: Table<FolderRecord, string>;
  product_folders!: Table<ProductFolderRecord, [string, string]>;
  product_links!: Table<ProductLinkRecord, string>;
  notes!: Table<NoteRecord, string>;
  tags!: Table<TagRecord, string>;
  product_tags!: Table<ProductTagRecord, [string, string]>;
  import_jobs!: Table<ImportJobRecord, string>;
  settings!: Table<SettingRecord, string>;
  metadata!: Table<MetadataRecord, string>;

  constructor(name: string = DATABASE_NAME) {
    super(name);
    this.version(1).stores(SCHEMA_V1);
  }
}

export async function ensureDatabaseInitialized(
  db: CustodariumDatabase,
  applicationVersion: string,
): Promise<MetadataRecord> {
  return db.transaction('rw', db.metadata, db.settings, async () => {
    const existing = await db.metadata.toCollection().first();
    const now = nowIso();

    if (existing && existing.schemaVersion > CURRENT_SCHEMA_VERSION) {
      throw new Error(
        `Database schema version ${existing.schemaVersion} is newer than supported version ${CURRENT_SCHEMA_VERSION}.`,
      );
    }

    let metadata: MetadataRecord;
    if (!existing) {
      metadata = {
        libraryId: createId(),
        schemaVersion: CURRENT_SCHEMA_VERSION,
        applicationVersion,
        createdAt: now,
        migrationStatus: 'ok',
      };
      await db.metadata.add(metadata);
    } else {
      metadata = {
        ...existing,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        applicationVersion,
        migrationStatus: 'ok',
      };
      await db.metadata.put(metadata);
    }

    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      const existingSetting = await db.settings.get(key);
      if (!existingSetting) {
        await db.settings.add({ key, value, updatedAt: now });
      }
    }

    return metadata;
  });
}

export async function openDatabase(
  applicationVersion: string,
  name: string = DATABASE_NAME,
): Promise<CustodariumDatabase> {
  const db = new CustodariumDatabase(name);
  try {
    await db.open();
    await ensureDatabaseInitialized(db, applicationVersion);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function expectedStores(): readonly string[] {
  return STORE_NAMES;
}
