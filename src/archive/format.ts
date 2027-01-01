import type {
  AssetRecord,
  FolderRecord,
  NoteRecord,
  ProductAssetRecord,
  ProductFolderRecord,
  ProductLinkRecord,
  ProductRecord,
  ProductTagRecord,
  SettingRecord,
  SpecificationRecord,
  TagRecord,
} from '../database/schema';

export const ARCHIVE_FORMAT = 'custodarium';
export const ARCHIVE_FORMAT_VERSION = '1.0';
export const ARCHIVE_EXTENSION = '.custodarium';

export const MANIFEST_PATH = 'manifest.json';
export const README_PATH = 'README.txt';
export const CHECKSUMS_PATH = 'integrity/checksums.json';
export const SETTINGS_PATH = 'settings/preferences.json';

export const ARCHIVE_DATA_PATHS = {
  products: 'data/products.json',
  specifications: 'data/specifications.json',
  folders: 'data/folders.json',
  assets: 'data/assets.json',
  productAssets: 'data/product_assets.json',
  productFolders: 'data/product_folders.json',
  productLinks: 'data/product_links.json',
  notes: 'data/notes.json',
  tags: 'data/tags.json',
  productTags: 'data/product_tags.json',
} as const;

export const EXPORTABLE_SETTING_KEYS = [
  'language',
  'theme',
  'libraryView',
  'defaultImageCount',
  'maxGalleryImages',
  'snapshotEnabled',
  'importConcurrency',
  'revisitNotices',
  'storageBudgetBytes',
] as const;

export type ExportableSettingKey = (typeof EXPORTABLE_SETTING_KEYS)[number];

export type ArchiveType = 'full' | 'folders' | 'products';

export interface ArchiveContents {
  products: number;
  specifications: number;
  folders: number;
  assets: number;
  productAssets: number;
  productFolders: number;
  productLinks: number;
  notes: number;
  tags: number;
  productTags: number;
  settings: number;
}

export interface ArchiveManifest {
  format: typeof ARCHIVE_FORMAT;
  formatVersion: string;
  schemaVersion: number;
  applicationVersion: string;
  archiveId: string;
  libraryId: string;
  archiveType: ArchiveType;
  createdAt: string;
  application: string;
  publisher: string;
  encoding: 'UTF-8';
  contents: ArchiveContents;
  includesSettings: boolean;
  integrityAlgorithm: 'SHA-256';
}

export interface ArchiveAssetRecord extends Omit<AssetRecord, 'originalBlob'> {
  path: string;
}

export interface ArchiveData {
  products: ProductRecord[];
  specifications: SpecificationRecord[];
  folders: FolderRecord[];
  assets: ArchiveAssetRecord[];
  productAssets: ProductAssetRecord[];
  productFolders: ProductFolderRecord[];
  productLinks: ProductLinkRecord[];
  notes: NoteRecord[];
  tags: TagRecord[];
  productTags: ProductTagRecord[];
  settings: SettingRecord[];
}

export interface ArchiveChecksums {
  algorithm: 'SHA-256';
  checksums: Record<string, string>;
}

export interface ExportArchiveOptions {
  archiveType?: ArchiveType;
  folderIds?: string[];
  productIds?: string[];
  applicationVersion: string;
  updateBackupTimestamp?: boolean;
}

export interface ExportArchiveResult {
  archiveType: ArchiveType;
  manifest: ArchiveManifest;
  entryCount: number;
  assetCount: number;
  totalAssetBytes: number;
}

export const MERGE_IMPORT_MODE = 'merge' as const;
export const REPLACE_IMPORT_MODE = 'replace' as const;

export type ImportMode = typeof MERGE_IMPORT_MODE | typeof REPLACE_IMPORT_MODE;

export interface ImportArchiveOptions {
  mode?: ImportMode;
  destinationFolderId?: string | null;
  applicationVersion?: string;
  limits?: Partial<ArchiveLimits>;
}

export interface ArchiveLimits {
  maxEntries: number;
  maxJsonEntryBytes: number;
  maxAssetEntryBytes: number;
  maxTotalUncompressedBytes: number;
  maxPathLength: number;
}

export const DEFAULT_ARCHIVE_LIMITS: Readonly<ArchiveLimits> = {
  maxEntries: 100_000,
  maxJsonEntryBytes: 64 * 1024 * 1024,
  maxAssetEntryBytes: 1024 * 1024 * 1024,
  maxTotalUncompressedBytes: 16 * 1024 * 1024 * 1024,
  maxPathLength: 512,
};

export interface ImportCounts {
  productsAdded: number;
  productsMatched: number;
  assetsAdded: number;
  assetsReused: number;
  foldersAdded: number;
  foldersMatched: number;
  tagsAdded: number;
  tagsMatched: number;
  notesAdded: number;
  specificationsAdded: number;
  productAssetsAdded: number;
  linksAdded: number;
  membershipsAdded: number;
  skipped: number;
}

export interface ImportArchiveResult {
  mode: ImportMode;
  archiveType: ArchiveType;
  manifest: ArchiveManifest;
  counts: ImportCounts;
  destinationFolderId: string | null;
}
