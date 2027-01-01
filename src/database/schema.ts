export type Uuid = string;
export type IsoTimestamp = string;
export type DecimalString = string;
export type CurrencyCode = string;

export const STORE_NAMES = [
  'products',
  'specifications',
  'assets',
  'product_assets',
  'thumbnails',
  'folders',
  'product_folders',
  'product_links',
  'notes',
  'tags',
  'product_tags',
  'import_jobs',
  'settings',
  'metadata',
] as const;

export type StoreName = (typeof STORE_NAMES)[number];

export const MAX_GALLERY_IMAGES = 3;
export const DEFAULT_PRIMARY_IMAGES = 1;

export const GIBIBYTE = 1024 * 1024 * 1024;
export const DEFAULT_STORAGE_BUDGET_BYTES = GIBIBYTE;
export const UNLIMITED_STORAGE_BUDGET_BYTES = 0;
export const STORAGE_BUDGET_PRESET_GIB = [1, 2, 5, 10] as const;

export function isValidStorageBudgetBytes(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export interface MonetaryAmount {
  amount: DecimalString;
  currency: CurrencyCode;
  originalAmount?: DecimalString;
  discountAmount?: DecimalString;
}

export interface AggregateRating {
  value: DecimalString;
  scale: number;
  source?: string;
}

export interface ProductCompleteness {
  score: number;
  missingFields: string[];
}

export type ProductStatus = 'active' | 'trashed';

export interface ProductRecord {
  id: Uuid;
  name: string;
  description?: string;
  brand?: string;
  manufacturer?: string;
  model?: string;
  partNumber?: string;
  sku?: string;
  identifiers?: Record<string, string>;
  retailer: string;
  retailerProductId?: string;
  seller?: string;
  sourceUrl: string;
  canonicalUrl?: string;
  selectedVariation?: Record<string, string>;
  retailerVariantId?: string;
  price?: MonetaryAmount;
  shipping?: MonetaryAmount;
  rating?: AggregateRating;
  ratingCount?: number;
  reviewCount?: number;
  availability?: string;
  language?: string;
  status: ProductStatus;
  favourite: boolean;
  favouriteKey: 0 | 1;
  archived: boolean;
  archivedKey: 0 | 1;
  completeness?: ProductCompleteness;
  capturedAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
  lastVerifiedAt?: IsoTimestamp;
  deletedAt?: IsoTimestamp;
}

export interface SpecificationRecord {
  id: Uuid;
  productId: Uuid;
  section: string;
  name: string;
  value: string;
  unit?: string;
  displayOrder: number;
}

export interface AssetRecord {
  id: Uuid;
  sha256: string;
  mimeType: string;
  fileSize: number;
  width?: number;
  height?: number;
  originalBlob: Blob;
  createdAt: IsoTimestamp;
}

export type ProductAssetType = 'image' | 'document' | 'snapshot' | 'attachment';

export interface ProductAssetRecord {
  id: Uuid;
  productId: Uuid;
  assetId: Uuid;
  type: ProductAssetType;
  fileName?: string;
  sourceUrl?: string;
  isPrimary: boolean;
  isPrimaryKey: 0 | 1;
  displayOrder: number;
  capturedAt: IsoTimestamp;
}

export interface ThumbnailRecord {
  assetId: Uuid;
  width: number;
  height: number;
  mimeType: string;
  blob: Blob;
}

export interface FolderRecord {
  id: Uuid;
  parentId: Uuid | null;
  name: string;
  colour?: string;
  icon?: string;
  displayOrder: number;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface ProductFolderRecord {
  productId: Uuid;
  folderId: Uuid;
  addedAt: IsoTimestamp;
}

export type ProductLinkRelationship = 'same_product';

export interface ProductLinkRecord {
  id: Uuid;
  productIdA: Uuid;
  productIdB: Uuid;
  relationshipType: ProductLinkRelationship;
  createdAt: IsoTimestamp;
}

export type NoteFormat = 'html' | 'plain';

export interface NoteRecord {
  id: Uuid;
  productId: Uuid;
  content: string;
  format: NoteFormat;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface TagRecord {
  id: Uuid;
  name: string;
  colour?: string;
  createdAt: IsoTimestamp;
}

export interface ProductTagRecord {
  productId: Uuid;
  tagId: Uuid;
}

export type ImportJobStatus =
  | 'pending'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface ImportJobCounts {
  discovered: number;
  processed: number;
  succeeded: number;
  failed: number;
  skipped: number;
}

export interface ImportJobRecord {
  id: Uuid;
  retailer?: string;
  sourceType: string;
  sourceUrl?: string;
  destinationFolderId?: Uuid | null;
  status: ImportJobStatus;
  counts: ImportJobCounts;
  queue: unknown[];
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface SettingRecord {
  key: string;
  value: unknown;
  updatedAt: IsoTimestamp;
}

export type MigrationStatus = 'ok' | 'in_progress' | 'failed';

export interface MetadataRecord {
  libraryId: Uuid;
  schemaVersion: number;
  applicationVersion: string;
  createdAt: IsoTimestamp;
  lastBackupAt?: IsoTimestamp;
  migrationStatus: MigrationStatus;
}

export const DEFAULT_SETTINGS: Readonly<Record<string, unknown>> = {
  language: 'en',
  theme: 'system',
  libraryView: 'grid',
  defaultImageCount: DEFAULT_PRIMARY_IMAGES,
  maxGalleryImages: MAX_GALLERY_IMAGES,
  snapshotEnabled: false,
  importConcurrency: 3,
  revisitNotices: true,
  storageBudgetBytes: DEFAULT_STORAGE_BUDGET_BYTES,
};
