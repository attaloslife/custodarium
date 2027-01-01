import { sanitizeNoteHtml } from '../dashboard/sanitize';
import { sanitizeSnapshotHtml } from '../snapshots/sanitize';
import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_SETTINGS,
  MAX_GALLERY_IMAGES,
  STORAGE_BUDGET_SETTING_KEY,
  assertWithinStorageBudget,
  getStorageBudgetBytes,
  isValidStorageBudgetBytes,
  measureLibraryFileBytes,
  storageBudgetBytesFromSetting,
  type AssetRecord,
  type CustodariumDatabase,
  type FolderRecord,
  type MonetaryAmount,
  type NoteRecord,
  type ProductAssetRecord,
  type ProductAssetType,
  type ProductFolderRecord,
  type ProductLinkRecord,
  type ProductRecord,
  type ProductTagRecord,
  type SettingRecord,
  type SpecificationRecord,
  type TagRecord,
} from '../database';
import { sha256Hex } from '../utils/hash';
import { createId, nowIso } from '../utils/ids';
import {
  ArchiveError,
  ArchiveValidationError,
} from './errors';
import {
  ARCHIVE_DATA_PATHS,
  ARCHIVE_FORMAT,
  ARCHIVE_FORMAT_VERSION,
  CHECKSUMS_PATH,
  EXPORTABLE_SETTING_KEYS,
  MANIFEST_PATH,
  README_PATH,
  SETTINGS_PATH,
  type ArchiveAssetRecord,
  type ArchiveContents,
  DEFAULT_ARCHIVE_LIMITS,
  type ArchiveData,
  type ArchiveLimits,
  type ArchiveManifest,
  type ImportArchiveOptions,
  type ImportArchiveResult,
  type ImportCounts,
  type ImportMode,
} from './format';
import {
  archiveAssetPath,
  archiveAssetPathSha256,
  assetDirectoryForType,
  confusablePathKey,
  extensionForMimeType,
  isArchiveAssetPath,
  isSha256Hex,
  normalizeFolderNameKey,
  validateCanonicalEntryPath,
} from './paths';
import { readZipArchive, type ReadArchiveResult } from './zip-reader';

type JsonObject = Record<string, unknown>;

const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const DECIMAL_PATTERN = /^\d+(?:\.\d+)?$/;
const PRODUCT_ASSET_TYPES = new Set<ProductAssetType>([
  'image',
  'document',
  'snapshot',
  'attachment',
]);
const SAFE_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/bmp',
]);
const SNAPSHOT_HTML_MIME_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
]);

function baseMimeType(mimeType: string): string {
  return mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireObject(value: unknown, context: string): JsonObject {
  if (!isObject(value)) throw new ArchiveValidationError(`${context} must be an object.`);
  return value;
}

function requireArray(value: unknown, context: string): unknown[] {
  if (!Array.isArray(value)) throw new ArchiveValidationError(`${context} must be an array.`);
  return value;
}

function requireString(
  value: unknown,
  context: string,
  options: { nonEmpty?: boolean; maxLength?: number } = {},
): string {
  if (typeof value !== 'string') {
    throw new ArchiveValidationError(`${context} must be a string.`);
  }
  if (options.nonEmpty && value.trim().length === 0) {
    throw new ArchiveValidationError(`${context} is required.`);
  }
  if (value.length > (options.maxLength ?? 1_000_000)) {
    throw new ArchiveValidationError(`${context} is too long.`);
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    throw new ArchiveValidationError(`${context} contains control characters.`);
  }
  return value;
}

function optionalString(
  value: unknown,
  context: string,
  options: { nonEmpty?: boolean; maxLength?: number } = {},
): string | undefined {
  if (value === undefined) return undefined;
  return requireString(value, context, options);
}

function requireId(value: unknown, context: string): string {
  return requireString(value, context, { nonEmpty: true, maxLength: 512 });
}

function requireBoolean(value: unknown, context: string): boolean {
  if (typeof value !== 'boolean') {
    throw new ArchiveValidationError(`${context} must be a boolean.`);
  }
  return value;
}

function requireInteger(
  value: unknown,
  context: string,
  minimum = 0,
): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum) {
    throw new ArchiveValidationError(
      `${context} must be an integer >= ${minimum}.`,
    );
  }
  return value;
}

function optionalInteger(
  value: unknown,
  context: string,
  minimum = 0,
): number | undefined {
  if (value === undefined) return undefined;
  return requireInteger(value, context, minimum);
}

function requireIsoTimestamp(value: unknown, context: string): string {
  const text = requireString(value, context, { nonEmpty: true, maxLength: 64 });
  if (!ISO_TIMESTAMP_PATTERN.test(text) || Number.isNaN(Date.parse(text))) {
    throw new ArchiveValidationError(`${context} must be an ISO-8601 timestamp.`);
  }
  return text;
}

function optionalIsoTimestamp(value: unknown, context: string): string | undefined {
  if (value === undefined) return undefined;
  return requireIsoTimestamp(value, context);
}

function requireHttpUrl(value: unknown, context: string): string {
  const text = requireString(value, context, { nonEmpty: true, maxLength: 4096 });
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new ArchiveValidationError(`${context} must be a valid URL.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ArchiveValidationError(`${context} must use http or https.`);
  }
  if (parsed.username || parsed.password) {
    throw new ArchiveValidationError(`${context} must not contain credentials.`);
  }
  return text;
}

function optionalHttpUrl(value: unknown, context: string): string | undefined {
  if (value === undefined) return undefined;
  return requireHttpUrl(value, context);
}

function optionalStringMap(
  value: unknown,
  context: string,
): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  const object = requireObject(value, context);
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(object)) {
    if (!key.trim()) throw new ArchiveValidationError(`${context} contains an empty key.`);
    if (typeof entry !== 'string') {
      throw new ArchiveValidationError(`${context}.${key} must be a string.`);
    }
    result[key] = entry;
  }
  return result;
}

function optionalMonetaryAmount(
  value: unknown,
  context: string,
): MonetaryAmount | undefined {
  if (value === undefined) return undefined;
  const object = requireObject(value, context);
  const amount = requireString(object.amount, `${context}.amount`, { nonEmpty: true });
  if (!DECIMAL_PATTERN.test(amount)) {
    throw new ArchiveValidationError(`${context}.amount must be a decimal string.`);
  }
  const currency = requireString(object.currency, `${context}.currency`, { nonEmpty: true });
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new ArchiveValidationError(`${context}.currency must be a 3-letter code.`);
  }
  const result: MonetaryAmount = { amount, currency };
  for (const field of ['originalAmount', 'discountAmount'] as const) {
    const optional = optionalString(object[field], `${context}.${field}`, { nonEmpty: true });
    if (optional !== undefined) {
      if (!DECIMAL_PATTERN.test(optional)) {
        throw new ArchiveValidationError(`${context}.${field} must be a decimal string.`);
      }
      result[field] = optional;
    }
  }
  return result;
}

function validateProducts(value: unknown): ProductRecord[] {
  const array = requireArray(value, ARCHIVE_DATA_PATHS.products);
  const seenIds = new Set<string>();
  return array.map((entry, index) => {
    const context = `products[${index}]`;
    const raw = requireObject(entry, context);
    const id = requireId(raw.id, `${context}.id`);
    if (seenIds.has(id)) {
      throw new ArchiveValidationError(`Duplicate product id: ${id}`);
    }
    seenIds.add(id);
    const status = raw.status;
    if (status !== 'active' && status !== 'trashed') {
      throw new ArchiveValidationError(`${context}.status is invalid.`);
    }
    const favourite = requireBoolean(raw.favourite, `${context}.favourite`);
    const archived = requireBoolean(raw.archived, `${context}.archived`);
    const product: ProductRecord = {
      id,
      name: requireString(raw.name, `${context}.name`, { nonEmpty: true, maxLength: 4_000 }),
      retailer: requireString(raw.retailer, `${context}.retailer`, {
        nonEmpty: true,
        maxLength: 1_000,
      }),
      sourceUrl: requireHttpUrl(raw.sourceUrl, `${context}.sourceUrl`),
      status,
      favourite,
      favouriteKey: favourite ? 1 : 0,
      archived,
      archivedKey: archived ? 1 : 0,
      capturedAt: requireIsoTimestamp(raw.capturedAt, `${context}.capturedAt`),
      updatedAt: requireIsoTimestamp(raw.updatedAt, `${context}.updatedAt`),
    };
    const optionalFields = [
      'description',
      'brand',
      'manufacturer',
      'model',
      'partNumber',
      'sku',
      'retailerProductId',
      'seller',
      'retailerVariantId',
      'availability',
      'language',
    ] as const;
    for (const field of optionalFields) {
      const next = optionalString(raw[field], `${context}.${field}`, { maxLength: 1_000_000 });
      if (next !== undefined) product[field] = next;
    }
    const canonicalUrl = optionalHttpUrl(raw.canonicalUrl, `${context}.canonicalUrl`);
    if (canonicalUrl !== undefined) product.canonicalUrl = canonicalUrl;
    const identifiers = optionalStringMap(raw.identifiers, `${context}.identifiers`);
    if (identifiers !== undefined) product.identifiers = identifiers;
    const selectedVariation = optionalStringMap(
      raw.selectedVariation,
      `${context}.selectedVariation`,
    );
    if (selectedVariation !== undefined) product.selectedVariation = selectedVariation;
    const price = optionalMonetaryAmount(raw.price, `${context}.price`);
    if (price !== undefined) product.price = price;
    const shipping = optionalMonetaryAmount(raw.shipping, `${context}.shipping`);
    if (shipping !== undefined) product.shipping = shipping;
    if (raw.rating !== undefined) {
      const ratingRaw = requireObject(raw.rating, `${context}.rating`);
      const ratingValue = requireString(ratingRaw.value, `${context}.rating.value`, {
        nonEmpty: true,
      });
      if (!DECIMAL_PATTERN.test(ratingValue)) {
        throw new ArchiveValidationError(`${context}.rating.value must be a decimal string.`);
      }
      const scale = ratingRaw.scale;
      if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) {
        throw new ArchiveValidationError(`${context}.rating.scale must be positive.`);
      }
      const source = optionalString(ratingRaw.source, `${context}.rating.source`);
      product.rating = source !== undefined
        ? { value: ratingValue, scale, source }
        : { value: ratingValue, scale };
    }
    const ratingCount = optionalInteger(raw.ratingCount, `${context}.ratingCount`);
    if (ratingCount !== undefined) product.ratingCount = ratingCount;
    const reviewCount = optionalInteger(raw.reviewCount, `${context}.reviewCount`);
    if (reviewCount !== undefined) product.reviewCount = reviewCount;
    if (raw.completeness !== undefined) {
      const completenessRaw = requireObject(raw.completeness, `${context}.completeness`);
      const score = completenessRaw.score;
      if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) {
        throw new ArchiveValidationError(`${context}.completeness.score is invalid.`);
      }
      const missingFields = requireArray(
        completenessRaw.missingFields,
        `${context}.completeness.missingFields`,
      ).map((item, missingIndex) =>
        requireString(item, `${context}.completeness.missingFields[${missingIndex}]`),
      );
      product.completeness = { score, missingFields };
    }
    const lastVerifiedAt = optionalIsoTimestamp(
      raw.lastVerifiedAt,
      `${context}.lastVerifiedAt`,
    );
    if (lastVerifiedAt !== undefined) product.lastVerifiedAt = lastVerifiedAt;
    const deletedAt = optionalIsoTimestamp(raw.deletedAt, `${context}.deletedAt`);
    if (deletedAt !== undefined) product.deletedAt = deletedAt;
    return product;
  });
}

function validateSpecifications(value: unknown): SpecificationRecord[] {
  const array = requireArray(value, ARCHIVE_DATA_PATHS.specifications);
  const seenIds = new Set<string>();
  return array.map((entry, index) => {
    const context = `specifications[${index}]`;
    const raw = requireObject(entry, context);
    const id = requireId(raw.id, `${context}.id`);
    if (seenIds.has(id)) {
      throw new ArchiveValidationError(`Duplicate specification id: ${id}`);
    }
    seenIds.add(id);
    const unit = optionalString(raw.unit, `${context}.unit`, { maxLength: 200 });
    return {
      id,
      productId: requireId(raw.productId, `${context}.productId`),
      section: requireString(raw.section, `${context}.section`, { nonEmpty: true, maxLength: 500 }),
      name: requireString(raw.name, `${context}.name`, { nonEmpty: true, maxLength: 1_000 }),
      value: requireString(raw.value, `${context}.value`, { nonEmpty: true, maxLength: 100_000 }),
      ...(unit !== undefined ? { unit } : {}),
      displayOrder: requireInteger(raw.displayOrder, `${context}.displayOrder`),
    };
  });
}

function validateFolders(value: unknown): FolderRecord[] {
  const array = requireArray(value, ARCHIVE_DATA_PATHS.folders);
  const seenIds = new Set<string>();
  return array.map((entry, index) => {
    const context = `folders[${index}]`;
    const raw = requireObject(entry, context);
    const id = requireId(raw.id, `${context}.id`);
    if (seenIds.has(id)) throw new ArchiveValidationError(`Duplicate folder id: ${id}`);
    seenIds.add(id);
    let parentId: string | null = null;
    if (raw.parentId !== null && raw.parentId !== undefined) {
      parentId = requireId(raw.parentId, `${context}.parentId`);
      if (parentId === id) {
        throw new ArchiveValidationError(`Folder ${id} cannot be its own parent.`);
      }
    }
    const colour = optionalString(raw.colour, `${context}.colour`, { maxLength: 100 });
    const icon = optionalString(raw.icon, `${context}.icon`, { maxLength: 200 });
    return {
      id,
      parentId,
      name: requireString(raw.name, `${context}.name`, { nonEmpty: true, maxLength: 1_000 }),
      ...(colour !== undefined ? { colour } : {}),
      ...(icon !== undefined ? { icon } : {}),
      displayOrder: requireInteger(raw.displayOrder, `${context}.displayOrder`),
      createdAt: requireIsoTimestamp(raw.createdAt, `${context}.createdAt`),
      updatedAt: requireIsoTimestamp(raw.updatedAt, `${context}.updatedAt`),
    };
  });
}

function validateAssets(
  value: unknown,
  read: ReadArchiveResult,
): ArchiveAssetRecord[] {
  const array = requireArray(value, ARCHIVE_DATA_PATHS.assets);
  const seenIds = new Set<string>();
  const seenSha = new Set<string>();
  const seenPaths = new Set<string>();
  const assets = array.map((entry, index) => {
    const context = `assets[${index}]`;
    const raw = requireObject(entry, context);
    const id = requireId(raw.id, `${context}.id`);
    if (seenIds.has(id)) throw new ArchiveValidationError(`Duplicate asset id: ${id}`);
    seenIds.add(id);
    const sha256 = requireString(raw.sha256, `${context}.sha256`, { nonEmpty: true });
    if (!isSha256Hex(sha256)) {
      throw new ArchiveValidationError(`${context}.sha256 must be lowercase SHA-256 hex.`);
    }
    if (seenSha.has(sha256)) {
      throw new ArchiveValidationError(`Duplicate asset SHA-256: ${sha256}`);
    }
    seenSha.add(sha256);
    const path = requireString(raw.path, `${context}.path`, { nonEmpty: true, maxLength: 512 });
    const canonical = validateCanonicalEntryPath(path);
    if (canonical.isDirectory || !isArchiveAssetPath(path)) {
      throw new ArchiveValidationError(`${context}.path is not a canonical asset path.`);
    }
    const directory = path.split('/')[1];
    if (archiveAssetPathSha256(path) !== sha256) {
      throw new ArchiveValidationError(`${context}.path does not match its SHA-256.`);
    }
    const mimeType = requireString(raw.mimeType, `${context}.mimeType`, {
      nonEmpty: true,
      maxLength: 255,
    });
    if (!/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+(?:\s*;.*)?$/.test(mimeType)) {
      throw new ArchiveValidationError(`${context}.mimeType is invalid.`);
    }
    const expectedPath = `assets/${directory}/${sha256}.${extensionForMimeType(mimeType)}`;
    if (path !== expectedPath) {
      throw new ArchiveValidationError(
        `${context}.path does not follow canonical asset naming rules.`,
      );
    }
    const fileSize = requireInteger(raw.fileSize, `${context}.fileSize`, 1);
    const width = optionalInteger(raw.width, `${context}.width`, 1);
    const height = optionalInteger(raw.height, `${context}.height`, 1);
    const createdAt = requireIsoTimestamp(raw.createdAt, `${context}.createdAt`);
    const staged = read.assets.get(path);
    if (!staged) {
      throw new ArchiveValidationError(`Archive is missing asset file: ${path}`);
    }
    if (read.sizes.get(path) !== fileSize) {
      throw new ArchiveValidationError(
        `Asset file size does not match metadata for ${path}.`,
      );
    }
    if (read.hashes.get(path) !== sha256) {
      throw new ArchiveValidationError(
        `Asset content digest does not match metadata for ${path}.`,
      );
    }
    seenPaths.add(confusablePathKey(path));
    return {
      id,
      sha256,
      mimeType,
      fileSize,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      createdAt,
      path,
    };
  });

  for (const [path] of read.assets) {
    if (!seenPaths.has(confusablePathKey(path))) {
      throw new ArchiveValidationError(
        `Archive contains an undeclared asset file: ${path}`,
      );
    }
  }
  return assets;
}

function validateProductAssets(value: unknown): ProductAssetRecord[] {
  const array = requireArray(value, ARCHIVE_DATA_PATHS.productAssets);
  const seenIds = new Set<string>();
  const seenLinks = new Set<string>();
  const imagesByProduct = new Map<string, ProductAssetRecord[]>();
  return array.map((entry, index) => {
    const context = `productAssets[${index}]`;
    const raw = requireObject(entry, context);
    const id = requireId(raw.id, `${context}.id`);
    if (seenIds.has(id)) throw new ArchiveValidationError(`Duplicate product asset id: ${id}`);
    seenIds.add(id);
    const productId = requireId(raw.productId, `${context}.productId`);
    const assetId = requireId(raw.assetId, `${context}.assetId`);
    const type = raw.type;
    if (typeof type !== 'string' || !PRODUCT_ASSET_TYPES.has(type as ProductAssetType)) {
      throw new ArchiveValidationError(`${context}.type is invalid.`);
    }
    const productAssetType = type as ProductAssetType;
    const fileName = optionalString(raw.fileName, `${context}.fileName`, { maxLength: 1_000 });
    const sourceUrl = optionalHttpUrl(raw.sourceUrl, `${context}.sourceUrl`);
    const isPrimary = requireBoolean(raw.isPrimary, `${context}.isPrimary`);
    if (productAssetType !== 'image' && isPrimary) {
      throw new ArchiveValidationError(`${context} only image assets can be primary.`);
    }
    const displayOrder = requireInteger(raw.displayOrder, `${context}.displayOrder`);
    const capturedAt = requireIsoTimestamp(raw.capturedAt, `${context}.capturedAt`);
    const linkKey = `${productId}\u0000${assetId}\u0000${productAssetType}`;
    if (seenLinks.has(linkKey)) {
      throw new ArchiveValidationError(`${context} duplicates an existing product asset link.`);
    }
    seenLinks.add(linkKey);
    const record: ProductAssetRecord = {
      id,
      productId,
      assetId,
      type: productAssetType,
      ...(fileName !== undefined ? { fileName } : {}),
      ...(sourceUrl !== undefined ? { sourceUrl } : {}),
      isPrimary,
      isPrimaryKey: isPrimary ? 1 : 0,
      displayOrder,
      capturedAt,
    };
    if (productAssetType === 'image') {
      const images = imagesByProduct.get(productId) ?? [];
      images.push(record);
      imagesByProduct.set(productId, images);
    }
    return record;
  }).map((record) => record);
}

function validateProductFolders(value: unknown): ProductFolderRecord[] {
  const array = requireArray(value, ARCHIVE_DATA_PATHS.productFolders);
  const seen = new Set<string>();
  return array.map((entry, index) => {
    const context = `productFolders[${index}]`;
    const raw = requireObject(entry, context);
    const productId = requireId(raw.productId, `${context}.productId`);
    const folderId = requireId(raw.folderId, `${context}.folderId`);
    const key = `${productId}\u0000${folderId}`;
    if (seen.has(key)) {
      throw new ArchiveValidationError(`${context} duplicates an existing folder membership.`);
    }
    seen.add(key);
    return {
      productId,
      folderId,
      addedAt: requireIsoTimestamp(raw.addedAt, `${context}.addedAt`),
    };
  });
}

function validateProductLinks(value: unknown): ProductLinkRecord[] {
  const array = requireArray(value, ARCHIVE_DATA_PATHS.productLinks);
  const seenIds = new Set<string>();
  const seenPairs = new Set<string>();
  return array.map((entry, index) => {
    const context = `productLinks[${index}]`;
    const raw = requireObject(entry, context);
    const id = requireId(raw.id, `${context}.id`);
    if (seenIds.has(id)) throw new ArchiveValidationError(`Duplicate product link id: ${id}`);
    seenIds.add(id);
    const productIdA = requireId(raw.productIdA, `${context}.productIdA`);
    const productIdB = requireId(raw.productIdB, `${context}.productIdB`);
    if (productIdA === productIdB) {
      throw new ArchiveValidationError(`${context} links a product to itself.`);
    }
    if (raw.relationshipType !== 'same_product') {
      throw new ArchiveValidationError(`${context}.relationshipType is invalid.`);
    }
    const [canonicalA, canonicalB] = [productIdA, productIdB].sort() as [string, string];
    const pairKey = `${canonicalA}\u0000${canonicalB}`;
    if (seenPairs.has(pairKey)) {
      throw new ArchiveValidationError(`${context} duplicates an existing product link.`);
    }
    seenPairs.add(pairKey);
    return {
      id,
      productIdA: canonicalA,
      productIdB: canonicalB,
      relationshipType: 'same_product',
      createdAt: requireIsoTimestamp(raw.createdAt, `${context}.createdAt`),
    };
  });
}

function validateNotes(value: unknown): NoteRecord[] {
  const array = requireArray(value, ARCHIVE_DATA_PATHS.notes);
  const seenIds = new Set<string>();
  return array.map((entry, index) => {
    const context = `notes[${index}]`;
    const raw = requireObject(entry, context);
    const id = requireId(raw.id, `${context}.id`);
    if (seenIds.has(id)) throw new ArchiveValidationError(`Duplicate note id: ${id}`);
    seenIds.add(id);
    if (raw.format !== 'html' && raw.format !== 'plain') {
      throw new ArchiveValidationError(`${context}.format is invalid.`);
    }
    const content = requireString(raw.content, `${context}.content`, { maxLength: 200_000 });
    return {
      id,
      productId: requireId(raw.productId, `${context}.productId`),
      content: raw.format === 'html' ? sanitizeNoteHtml(content) : content,
      format: raw.format,
      createdAt: requireIsoTimestamp(raw.createdAt, `${context}.createdAt`),
      updatedAt: requireIsoTimestamp(raw.updatedAt, `${context}.updatedAt`),
    };
  });
}

function validateTags(value: unknown): TagRecord[] {
  const array = requireArray(value, ARCHIVE_DATA_PATHS.tags);
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  return array.map((entry, index) => {
    const context = `tags[${index}]`;
    const raw = requireObject(entry, context);
    const id = requireId(raw.id, `${context}.id`);
    const name = requireString(raw.name, `${context}.name`, {
      nonEmpty: true,
      maxLength: 500,
    });
    if (seenIds.has(id)) throw new ArchiveValidationError(`Duplicate tag id: ${id}`);
    if (seenNames.has(name)) throw new ArchiveValidationError(`Duplicate tag name: ${name}`);
    seenIds.add(id);
    seenNames.add(name);
    const colour = optionalString(raw.colour, `${context}.colour`, { maxLength: 100 });
    return {
      id,
      name,
      ...(colour !== undefined ? { colour } : {}),
      createdAt: requireIsoTimestamp(raw.createdAt, `${context}.createdAt`),
    };
  });
}

function validateProductTags(value: unknown): ProductTagRecord[] {
  const array = requireArray(value, ARCHIVE_DATA_PATHS.productTags);
  const seen = new Set<string>();
  return array.map((entry, index) => {
    const context = `productTags[${index}]`;
    const raw = requireObject(entry, context);
    const productId = requireId(raw.productId, `${context}.productId`);
    const tagId = requireId(raw.tagId, `${context}.tagId`);
    const key = `${productId}\u0000${tagId}`;
    if (seen.has(key)) throw new ArchiveValidationError(`${context} duplicates a tag link.`);
    seen.add(key);
    return { productId, tagId };
  });
}

function validateSettings(value: unknown): SettingRecord[] {
  const array = requireArray(value, SETTINGS_PATH);
  const allowedKeys = new Set<string>(EXPORTABLE_SETTING_KEYS);
  const seen = new Set<string>();
  return array.map((entry, index) => {
    const context = `settings[${index}]`;
    const raw = requireObject(entry, context);
    const key = requireString(raw.key, `${context}.key`, { nonEmpty: true, maxLength: 200 });
    if (!allowedKeys.has(key)) {
      throw new ArchiveValidationError(`Setting "${key}" is not exportable/importable.`);
    }
    if (seen.has(key)) throw new ArchiveValidationError(`Duplicate setting key: ${key}`);
    seen.add(key);
    const value = raw.value;
    const allowedValue =
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value));
    if (!allowedValue) {
      throw new ArchiveValidationError(`${context}.value is invalid.`);
    }
    if (['snapshotEnabled', 'revisitNotices'].includes(key) && typeof value !== 'boolean') {
      throw new ArchiveValidationError(`${context}.value must be a boolean.`);
    }
    if (
      ['defaultImageCount', 'maxGalleryImages', 'importConcurrency'].includes(key) &&
      (typeof value !== 'number' || !Number.isInteger(value) || value < 1)
    ) {
      throw new ArchiveValidationError(`${context}.value must be a positive integer.`);
    }
    if (key === STORAGE_BUDGET_SETTING_KEY && !isValidStorageBudgetBytes(value)) {
      throw new ArchiveValidationError(
        `${context}.value must be a non-negative safe integer (0 = unlimited).`,
      );
    }
    if (key === 'language' && typeof value !== 'string') {
      throw new ArchiveValidationError(`${context}.value must be a string.`);
    }
    if (key === 'theme' && !['system', 'light', 'dark'].includes(String(value))) {
      throw new ArchiveValidationError(`${context}.value is not a supported theme.`);
    }
    if (key === 'libraryView' && !['grid', 'table'].includes(String(value))) {
      throw new ArchiveValidationError(`${context}.value is not a supported library view.`);
    }
    if (key === 'maxGalleryImages' && (value as number) > MAX_GALLERY_IMAGES) {
      throw new ArchiveValidationError(
        `${context}.value cannot exceed ${MAX_GALLERY_IMAGES}.`,
      );
    }
    return {
      key,
      value,
      updatedAt: requireIsoTimestamp(raw.updatedAt, `${context}.updatedAt`),
    };
  });
}

function readJsonFile(read: ReadArchiveResult, path: string): unknown {
  const bytes = read.files.get(path);
  if (!bytes) {
    throw new ArchiveValidationError(`Archive is missing required file: ${path}`);
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new ArchiveValidationError(`Archive file ${path} is not valid UTF-8.`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ArchiveValidationError(`Archive file ${path} is not valid JSON.`);
  }
}

function parseManifest(read: ReadArchiveResult): ArchiveManifest {
  const raw = requireObject(readJsonFile(read, MANIFEST_PATH), 'manifest');
  if (raw.format !== ARCHIVE_FORMAT) {
    throw new ArchiveValidationError('Archive manifest format is not custodarium.');
  }
  if (raw.formatVersion !== ARCHIVE_FORMAT_VERSION) {
    throw new ArchiveValidationError(
      `Unsupported archive format version: ${String(raw.formatVersion)}`,
    );
  }
  const schemaVersion = requireInteger(raw.schemaVersion, 'manifest.schemaVersion', 1);
  if (schemaVersion > CURRENT_SCHEMA_VERSION) {
    throw new ArchiveValidationError(
      `Archive database schema version ${schemaVersion} is newer than supported version ${CURRENT_SCHEMA_VERSION}.`,
    );
  }
  if (raw.encoding !== 'UTF-8') {
    throw new ArchiveValidationError('Archive encoding must be UTF-8.');
  }
  if (raw.integrityAlgorithm !== 'SHA-256') {
    throw new ArchiveValidationError('Archive integrity algorithm must be SHA-256.');
  }
  const archiveType = raw.archiveType;
  if (archiveType !== 'full' && archiveType !== 'folders' && archiveType !== 'products') {
    throw new ArchiveValidationError('Archive type is invalid.');
  }
  const includesSettings = requireBoolean(raw.includesSettings, 'manifest.includesSettings');
  if (archiveType === 'full' && !includesSettings) {
    throw new ArchiveValidationError('Full archives must include settings.');
  }
  const contentsRaw = requireObject(raw.contents, 'manifest.contents');
  const countKeys: Array<keyof ArchiveContents> = [
    'products',
    'specifications',
    'folders',
    'assets',
    'productAssets',
    'productFolders',
    'productLinks',
    'notes',
    'tags',
    'productTags',
    'settings',
  ];
  const contents = {} as ArchiveContents;
  for (const key of countKeys) {
    contents[key] = requireInteger(contentsRaw[key], `manifest.contents.${key}`);
  }
  if (!includesSettings && contents.settings !== 0) {
    throw new ArchiveValidationError(
      'manifest.contents.settings must be 0 when settings are excluded.',
    );
  }
  return {
    format: ARCHIVE_FORMAT,
    formatVersion: ARCHIVE_FORMAT_VERSION,
    schemaVersion,
    applicationVersion: requireString(raw.applicationVersion, 'manifest.applicationVersion', {
      nonEmpty: true,
      maxLength: 200,
    }),
    archiveId: requireString(raw.archiveId, 'manifest.archiveId', {
      nonEmpty: true,
      maxLength: 512,
    }),
    libraryId: requireString(raw.libraryId, 'manifest.libraryId', {
      nonEmpty: true,
      maxLength: 512,
    }),
    archiveType,
    createdAt: requireIsoTimestamp(raw.createdAt, 'manifest.createdAt'),
    application: requireString(raw.application, 'manifest.application', {
      nonEmpty: true,
      maxLength: 200,
    }),
    publisher: requireString(raw.publisher, 'manifest.publisher', {
      nonEmpty: true,
      maxLength: 200,
    }),
    encoding: 'UTF-8',
    contents,
    includesSettings,
    integrityAlgorithm: 'SHA-256',
  };
}

function verifyChecksums(read: ReadArchiveResult): void {
  const raw = requireObject(readJsonFile(read, CHECKSUMS_PATH), CHECKSUMS_PATH);
  if (raw.algorithm !== 'SHA-256') {
    throw new ArchiveValidationError('Checksum algorithm must be SHA-256.');
  }
  const checksumObject = requireObject(raw.checksums, 'checksums.checksums');
  const expected = new Map<string, string>();
  for (const [path, digest] of Object.entries(checksumObject)) {
    const canonical = validateCanonicalEntryPath(path);
    if (canonical.isDirectory || path === CHECKSUMS_PATH) {
      throw new ArchiveValidationError(`Invalid checksum entry path: ${path}`);
    }
    if (typeof digest !== 'string' || !isSha256Hex(digest)) {
      throw new ArchiveValidationError(`Invalid SHA-256 checksum for ${path}.`);
    }
    if (!read.hashes.has(path)) {
      throw new ArchiveValidationError(`Checksummed entry is missing from archive: ${path}`);
    }
    const actual = read.hashes.get(path);
    if (actual !== digest) {
      throw new ArchiveValidationError(`Checksum mismatch for archive entry: ${path}`);
    }
    expected.set(path, digest);
  }
  for (const path of read.hashes.keys()) {
    if (path === CHECKSUMS_PATH) continue;
    if (!expected.has(path)) {
      throw new ArchiveValidationError(`Archive entry is not covered by checksums: ${path}`);
    }
  }
}

function verifyReferences(
  manifest: ArchiveManifest,
  data: ArchiveData,
  read: ReadArchiveResult,
): void {
  const productIds = new Set(data.products.map((product) => product.id));
  const folderIds = new Set(data.folders.map((folder) => folder.id));
  const assetById = new Map(data.assets.map((asset) => [asset.id, asset]));
  const tagIds = new Set(data.tags.map((tag) => tag.id));
  const assetDirectories = new Map<string, Set<string>>();
  for (const link of data.productAssets) {
    const directories = assetDirectories.get(link.assetId) ?? new Set<string>();
    directories.add(assetDirectoryForType(link.type));
    assetDirectories.set(link.assetId, directories);
  }
  const folderById = new Map(data.folders.map((folder) => [folder.id, folder]));

  for (const folder of data.folders) {
    if (folder.parentId !== null && !folderIds.has(folder.parentId)) {
      throw new ArchiveValidationError(
        `Folder ${folder.id} references missing parent ${folder.parentId}.`,
      );
    }
  }
  const folderVisitState = new Map<string, 'visiting' | 'done'>();
  for (const folder of data.folders) {
    if (folderVisitState.get(folder.id) === 'done') continue;
    const chain: string[] = [];
    let current: FolderRecord | undefined = folder;
    while (current) {
      const state = folderVisitState.get(current.id);
      if (state === 'visiting') {
        throw new ArchiveValidationError('Folder hierarchy contains a cycle.');
      }
      if (state === 'done') break;
      folderVisitState.set(current.id, 'visiting');
      chain.push(current.id);
      current =
        current.parentId !== null ? folderById.get(current.parentId) : undefined;
    }
    for (const id of chain) folderVisitState.set(id, 'done');
  }
  for (const spec of data.specifications) {
    if (!productIds.has(spec.productId)) {
      throw new ArchiveValidationError(
        `Specification ${spec.id} references missing product ${spec.productId}.`,
      );
    }
  }
  const imagesByProduct = new Map<string, ProductAssetRecord[]>();
  for (const link of data.productAssets) {
    if (!productIds.has(link.productId)) {
      throw new ArchiveValidationError(
        `Product asset ${link.id} references missing product ${link.productId}.`,
      );
    }
    const asset = assetById.get(link.assetId);
    if (!asset) {
      throw new ArchiveValidationError(
        `Product asset ${link.id} references missing asset ${link.assetId}.`,
      );
    }
    const baseMime = baseMimeType(asset.mimeType);
    const assetDirectory = asset.path.split('/')[1] ?? '';
    if (!assetDirectories.get(link.assetId)?.has(assetDirectory)) {
      throw new ArchiveValidationError(
        `Asset ${link.assetId} is stored in the wrong directory for its type.`,
      );
    }
    if (link.type === 'image' && !SAFE_IMAGE_MIME_TYPES.has(baseMime)) {
      throw new ArchiveValidationError(
        `Image asset ${link.id} uses an unsupported image MIME type.`,
      );
    }
    if (
      link.type === 'snapshot' &&
      !SAFE_IMAGE_MIME_TYPES.has(baseMime) &&
      !SNAPSHOT_HTML_MIME_TYPES.has(baseMime)
    ) {
      throw new ArchiveValidationError(
        `Snapshot asset ${link.id} uses an unsupported snapshot MIME type.`,
      );
    }
    if (link.type === 'image') {
      const images = imagesByProduct.get(link.productId) ?? [];
      images.push(link);
      imagesByProduct.set(link.productId, images);
    }
  }
  for (const [productId, images] of imagesByProduct) {
    if (images.length > MAX_GALLERY_IMAGES) {
      throw new ArchiveValidationError(
        `Product ${productId} exceeds the ${MAX_GALLERY_IMAGES}-image gallery limit.`,
      );
    }
    const primaryCount = images.filter((image) => image.isPrimary).length;
    if (primaryCount > 1) {
      throw new ArchiveValidationError(`Product ${productId} has more than one primary image.`);
    }
    if (images.length > 0 && primaryCount === 0) {
      throw new ArchiveValidationError(`Product ${productId} has no primary image.`);
    }
  }
  for (const membership of data.productFolders) {
    if (!productIds.has(membership.productId)) {
      throw new ArchiveValidationError(
        `Folder membership references missing product ${membership.productId}.`,
      );
    }
    if (!folderIds.has(membership.folderId)) {
      throw new ArchiveValidationError(
        `Folder membership references missing folder ${membership.folderId}.`,
      );
    }
  }
  for (const link of data.productLinks) {
    if (!productIds.has(link.productIdA) || !productIds.has(link.productIdB)) {
      throw new ArchiveValidationError(`Product link ${link.id} references a missing product.`);
    }
  }
  for (const note of data.notes) {
    if (!productIds.has(note.productId)) {
      throw new ArchiveValidationError(
        `Note ${note.id} references missing product ${note.productId}.`,
      );
    }
  }
  for (const membership of data.productTags) {
    if (!productIds.has(membership.productId)) {
      throw new ArchiveValidationError(
        `Tag membership references missing product ${membership.productId}.`,
      );
    }
    if (!tagIds.has(membership.tagId)) {
      throw new ArchiveValidationError(
        `Tag membership references missing tag ${membership.tagId}.`,
      );
    }
  }

  const actualContents: ArchiveContents = {
    products: data.products.length,
    specifications: data.specifications.length,
    folders: data.folders.length,
    assets: data.assets.length,
    productAssets: data.productAssets.length,
    productFolders: data.productFolders.length,
    productLinks: data.productLinks.length,
    notes: data.notes.length,
    tags: data.tags.length,
    productTags: data.productTags.length,
    settings: data.settings.length,
  };
  for (const key of Object.keys(actualContents) as Array<keyof ArchiveContents>) {
    if (manifest.contents[key] !== actualContents[key]) {
      throw new ArchiveValidationError(
        `Manifest count for ${key} does not match archive data.`,
      );
    }
  }
  for (const path of [
    MANIFEST_PATH,
    README_PATH,
    CHECKSUMS_PATH,
    ...Object.values(ARCHIVE_DATA_PATHS),
  ]) {
    if (!read.files.has(path)) {
      throw new ArchiveValidationError(`Archive is missing required file: ${path}`);
    }
  }
}

function parseArchiveData(
  manifest: ArchiveManifest,
  read: ReadArchiveResult,
): ArchiveData {
  const hasSettingsFile = read.files.has(SETTINGS_PATH);
  if (manifest.includesSettings !== hasSettingsFile) {
    throw new ArchiveValidationError(
      'Archive settings file does not match manifest.includesSettings.',
    );
  }
  const data: ArchiveData = {
    products: validateProducts(readJsonFile(read, ARCHIVE_DATA_PATHS.products)),
    specifications: validateSpecifications(
      readJsonFile(read, ARCHIVE_DATA_PATHS.specifications),
    ),
    folders: validateFolders(readJsonFile(read, ARCHIVE_DATA_PATHS.folders)),
    assets: validateAssets(readJsonFile(read, ARCHIVE_DATA_PATHS.assets), read),
    productAssets: validateProductAssets(
      readJsonFile(read, ARCHIVE_DATA_PATHS.productAssets),
    ),
    productFolders: validateProductFolders(
      readJsonFile(read, ARCHIVE_DATA_PATHS.productFolders),
    ),
    productLinks: validateProductLinks(readJsonFile(read, ARCHIVE_DATA_PATHS.productLinks)),
    notes: validateNotes(readJsonFile(read, ARCHIVE_DATA_PATHS.notes)),
    tags: validateTags(readJsonFile(read, ARCHIVE_DATA_PATHS.tags)),
    productTags: validateProductTags(readJsonFile(read, ARCHIVE_DATA_PATHS.productTags)),
    settings: manifest.includesSettings
      ? validateSettings(readJsonFile(read, SETTINGS_PATH))
      : [],
  };
  verifyReferences(manifest, data, read);
  return data;
}

function emptyCounts(): ImportCounts {
  return {
    productsAdded: 0,
    productsMatched: 0,
    assetsAdded: 0,
    assetsReused: 0,
    foldersAdded: 0,
    foldersMatched: 0,
    tagsAdded: 0,
    tagsMatched: 0,
    notesAdded: 0,
    specificationsAdded: 0,
    productAssetsAdded: 0,
    linksAdded: 0,
    membershipsAdded: 0,
    skipped: 0,
  };
}

function productIdentityKey(
  product: Pick<ProductRecord, 'retailer' | 'retailerProductId' | 'retailerVariantId'>,
): string | null {
  if (!product.retailerProductId) return null;
  return `${product.retailer}\u0000${product.retailerProductId}\u0000${
    product.retailerVariantId ?? ''
  }`;
}

async function prepareAssetBlobs(
  data: ArchiveData,
  read: ReadArchiveResult,
  limits?: Partial<ArchiveLimits>,
): Promise<Map<string, Blob>> {
  const maxSnapshotHtmlBytes =
    limits?.maxJsonEntryBytes ?? DEFAULT_ARCHIVE_LIMITS.maxJsonEntryBytes;
  const snapshotAssetIds = new Set(
    data.productAssets
      .filter((link) => link.type === 'snapshot')
      .map((link) => link.assetId),
  );
  const blobs = new Map<string, Blob>();
  const alias = new Map<string, string>();
  const keptAssets: ArchiveAssetRecord[] = [];
  const canonicalIdBySha = new Map<string, string>();
  for (const asset of data.assets) {
    const staged = read.assets.get(asset.path);
    if (!staged) {
      throw new ArchiveValidationError(`Archive is missing asset file: ${asset.path}`);
    }
    let blob: Blob = new Blob([staged], { type: asset.mimeType });
    if (
      snapshotAssetIds.has(asset.id) &&
      SNAPSHOT_HTML_MIME_TYPES.has(baseMimeType(asset.mimeType))
    ) {
      if (blob.size > maxSnapshotHtmlBytes) {
        throw new ArchiveValidationError(
          `HTML snapshot ${asset.id} exceeds the sanitisation size limit.`,
        );
      }
      const sanitized = sanitizeSnapshotHtml(await blob.text());
      const sanitizedBlob = new Blob([sanitized], { type: asset.mimeType });
      const digest = await sha256Hex(sanitizedBlob);
      asset.sha256 = digest;
      asset.fileSize = sanitizedBlob.size;
      asset.path = archiveAssetPath('snapshot', digest, asset.mimeType);
      blob = sanitizedBlob;
    }
    const existingId = canonicalIdBySha.get(asset.sha256);
    if (existingId) {
      alias.set(asset.id, existingId);
      continue;
    }
    canonicalIdBySha.set(asset.sha256, asset.id);
    blobs.set(asset.id, blob);
    keptAssets.push(asset);
  }
  if (alias.size > 0) {
    data.assets = keptAssets;
    for (const link of data.productAssets) {
      const canonicalId = alias.get(link.assetId);
      if (canonicalId) link.assetId = canonicalId;
    }
    const seenLinks = new Set<string>();
    data.productAssets = data.productAssets.filter((link) => {
      const key = `${link.productId}\u0000${link.assetId}\u0000${link.type}`;
      if (seenLinks.has(key)) return false;
      seenLinks.add(key);
      return true;
    });
  }
  return blobs;
}

function toAssetRecord(asset: ArchiveAssetRecord, blob: Blob, id = asset.id): AssetRecord {
  return {
    id,
    sha256: asset.sha256,
    mimeType: asset.mimeType,
    fileSize: asset.fileSize,
    ...(asset.width !== undefined ? { width: asset.width } : {}),
    ...(asset.height !== undefined ? { height: asset.height } : {}),
    originalBlob: blob,
    createdAt: asset.createdAt,
  };
}

async function applyReplaceImport(
  db: CustodariumDatabase,
  manifest: ArchiveManifest,
  data: ArchiveData,
  blobsByAssetId: Map<string, Blob>,
  options: ImportArchiveOptions,
): Promise<ImportArchiveResult> {
  if (manifest.archiveType !== 'full') {
    throw new ArchiveError(
      'IMPORT_MODE',
      'Replace import requires a full library archive. Use Merge for partial archives.',
    );
  }
  if (options.destinationFolderId) {
    throw new ArchiveError(
      'IMPORT_MODE',
      'Import into folder is only available in Merge mode.',
    );
  }
  const counts = emptyCounts();
  counts.productsAdded = data.products.length;
  counts.assetsAdded = data.assets.length;
  counts.foldersAdded = data.folders.length;
  counts.tagsAdded = data.tags.length;
  counts.notesAdded = data.notes.length;
  counts.specificationsAdded = data.specifications.length;
  counts.productAssetsAdded = data.productAssets.length;
  counts.linksAdded = data.productLinks.length;
  counts.membershipsAdded = data.productFolders.length + data.productTags.length;
  const applicationVersion =
    options.applicationVersion ?? manifest.applicationVersion;

  return db.transaction(
    'rw',
    [
      db.products,
      db.specifications,
      db.assets,
      db.product_assets,
      db.thumbnails,
      db.folders,
      db.product_folders,
      db.product_links,
      db.notes,
      db.tags,
      db.product_tags,
      db.import_jobs,
      db.settings,
      db.metadata,
    ],
    async () => {
      const existingBudgetBytes = await getStorageBudgetBytes(db);
      const incomingBudgetSetting = data.settings.find(
        (setting) => setting.key === STORAGE_BUDGET_SETTING_KEY,
      );
      const effectiveBudgetBytes = incomingBudgetSetting
        ? storageBudgetBytesFromSetting(incomingBudgetSetting)
        : existingBudgetBytes;
      let archiveBytes = 0;
      for (const blob of blobsByAssetId.values()) {
        archiveBytes += Math.max(0, blob.size);
      }
      assertWithinStorageBudget({
        usedBytes: 0,
        budgetBytes: effectiveBudgetBytes,
        additionalBytes: archiveBytes,
        blockAtLimit: false,
      });

      for (const table of [
        db.products,
        db.specifications,
        db.assets,
        db.product_assets,
        db.thumbnails,
        db.folders,
        db.product_folders,
        db.product_links,
        db.notes,
        db.tags,
        db.product_tags,
        db.import_jobs,
        db.settings,
        db.metadata,
      ]) {
        await table.clear();
      }

      if (data.products.length > 0) await db.products.bulkAdd(data.products);
      if (data.specifications.length > 0) {
        await db.specifications.bulkAdd(data.specifications);
      }
      if (data.folders.length > 0) await db.folders.bulkAdd(data.folders);
      if (data.productFolders.length > 0) {
        await db.product_folders.bulkAdd(data.productFolders);
      }
      if (data.productLinks.length > 0) {
        await db.product_links.bulkAdd(data.productLinks);
      }
      if (data.notes.length > 0) await db.notes.bulkAdd(data.notes);
      if (data.tags.length > 0) await db.tags.bulkAdd(data.tags);
      if (data.productTags.length > 0) {
        await db.product_tags.bulkAdd(data.productTags);
      }

      const assetRecords = data.assets.map((asset) => {
        const blob = blobsByAssetId.get(asset.id);
        if (!blob) throw new ArchiveValidationError(`Missing staged bytes for asset ${asset.id}.`);
        return toAssetRecord(asset, blob);
      });
      if (assetRecords.length > 0) await db.assets.bulkAdd(assetRecords);
      if (data.productAssets.length > 0) {
        await db.product_assets.bulkAdd(data.productAssets);
      }

      const now = nowIso();
      const settingsByKey = new Map(data.settings.map((setting) => [setting.key, setting]));
      for (const [key, defaultValue] of Object.entries(DEFAULT_SETTINGS)) {
        const incoming = settingsByKey.get(key);
        if (incoming) {
          await db.settings.put(incoming);
        } else if (key === STORAGE_BUDGET_SETTING_KEY) {
          await db.settings.put({
            key,
            value: existingBudgetBytes,
            updatedAt: now,
          });
        } else {
          await db.settings.put({ key, value: defaultValue, updatedAt: now });
        }
      }
      for (const setting of data.settings) {
        if (!(setting.key in DEFAULT_SETTINGS)) await db.settings.put(setting);
      }

      const metadata = {
        libraryId: manifest.libraryId,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        applicationVersion,
        createdAt: manifest.createdAt,
        migrationStatus: 'ok' as const,
      };
      await db.metadata.add(metadata);

      return {
        mode: 'replace',
        archiveType: manifest.archiveType,
        manifest,
        counts,
        destinationFolderId: null,
      };
    },
  );
}

async function applyMergeImport(
  db: CustodariumDatabase,
  manifest: ArchiveManifest,
  data: ArchiveData,
  blobsByAssetId: Map<string, Blob>,
  options: ImportArchiveOptions,
): Promise<ImportArchiveResult> {
  const counts = emptyCounts();
  const destinationFolderId = options.destinationFolderId?.trim() || null;

  return db.transaction(
    'rw',
    [
      db.products,
      db.specifications,
      db.assets,
      db.product_assets,
      db.thumbnails,
      db.folders,
      db.product_folders,
      db.product_links,
      db.notes,
      db.tags,
      db.product_tags,
      db.settings,
    ],
    async () => {
      if (destinationFolderId && !(await db.folders.get(destinationFolderId))) {
        throw new ArchiveError(
          'IMPORT_FOLDER',
          `Destination folder not found: ${destinationFolderId}`,
        );
      }

      const budgetBytes = await getStorageBudgetBytes(db);
      const usedBytes = await measureLibraryFileBytes(db);
      let additionalBytes = 0;
      for (const incoming of data.assets) {
        const existing = await db.assets.where('sha256').equals(incoming.sha256).first();
        if (existing) continue;
        const blob = blobsByAssetId.get(incoming.id);
        if (!blob) {
          throw new ArchiveValidationError(`Missing staged bytes for asset ${incoming.id}.`);
        }
        additionalBytes += blob.size;
      }
      assertWithinStorageBudget({
        usedBytes,
        budgetBytes,
        additionalBytes,
        blockAtLimit: true,
      });

      const existingProducts = await db.products.toArray();
      const existingProductById = new Map(existingProducts.map((p) => [p.id, p]));
      const existingProductByIdentity = new Map<string, ProductRecord>();
      for (const product of existingProducts) {
        const identity = productIdentityKey(product);
        if (identity && !existingProductByIdentity.has(identity)) {
          existingProductByIdentity.set(identity, product);
        }
      }

      const existingFolders = await db.folders.toArray();
      const existingFolderById = new Map(existingFolders.map((folder) => [folder.id, folder]));
      const existingFolderByName = new Map<string, string>();
      for (const folder of existingFolders) {
        const key = `${folder.parentId ?? ''}\u0000${normalizeFolderNameKey(folder.name)}`;
        if (!existingFolderByName.has(key)) existingFolderByName.set(key, folder.id);
      }

      const existingTags = await db.tags.toArray();
      const existingTagById = new Map(existingTags.map((tag) => [tag.id, tag]));
      const existingTagByName = new Map(existingTags.map((tag) => [tag.name, tag]));

      const productIdMap = new Map<string, string>();
      for (const incoming of data.products) {
        let existing = existingProductById.get(incoming.id);
        const incomingIdentity = productIdentityKey(incoming);
        if (existing) {
          const existingIdentity = productIdentityKey(existing);
          if (
            existingIdentity &&
            incomingIdentity &&
            existingIdentity !== incomingIdentity
          ) {
            // UUID collision between unrelated retailer records: keep both.
            existing = undefined;
          }
        }
        if (!existing && incomingIdentity) {
          existing = existingProductByIdentity.get(incomingIdentity);
        }
        if (existing) {
          productIdMap.set(incoming.id, existing.id);
          counts.productsMatched += 1;
        } else {
          let productId = incoming.id;
          if (await db.products.get(productId)) productId = createId();
          const created =
            productId === incoming.id ? incoming : { ...incoming, id: productId };
          await db.products.add(created);
          existingProductById.set(created.id, created);
          const createdIdentity = productIdentityKey(created);
          if (createdIdentity && !existingProductByIdentity.has(createdIdentity)) {
            existingProductByIdentity.set(createdIdentity, created);
          }
          productIdMap.set(incoming.id, created.id);
          counts.productsAdded += 1;
        }
      }

      const assetIdMap = new Map<string, string>();
      for (const incoming of data.assets) {
        const existing = await db.assets.where('sha256').equals(incoming.sha256).first();
        if (existing) {
          assetIdMap.set(incoming.id, existing.id);
          counts.assetsReused += 1;
          continue;
        }
        let assetId = incoming.id;
        if (await db.assets.get(assetId)) assetId = createId();
        const blob = blobsByAssetId.get(incoming.id);
        if (!blob) {
          throw new ArchiveValidationError(`Missing staged bytes for asset ${incoming.id}.`);
        }
        await db.assets.add(toAssetRecord(incoming, blob, assetId));
        assetIdMap.set(incoming.id, assetId);
        counts.assetsAdded += 1;
      }

      const folderById = new Map(data.folders.map((folder) => [folder.id, folder]));
      const resolvedFolderIds = new Map<string, string>();
      const resolveFolder = async (startId: string): Promise<void> => {
        if (resolvedFolderIds.has(startId)) return;
        const pending: string[] = [];
        let currentId: string | null = startId;
        while (currentId !== null && !resolvedFolderIds.has(currentId)) {
          const incoming = folderById.get(currentId);
          if (!incoming) {
            throw new ArchiveValidationError(
              `Folder ${currentId} references a missing parent.`,
            );
          }
          const existingById = existingFolderById.get(currentId);
          if (
            existingById &&
            normalizeFolderNameKey(existingById.name) ===
              normalizeFolderNameKey(incoming.name)
          ) {
            resolvedFolderIds.set(currentId, existingById.id);
            counts.foldersMatched += 1;
            break;
          }
          pending.push(currentId);
          currentId = incoming.parentId;
        }
        while (pending.length > 0) {
          const incomingId = pending.pop() as string;
          const incoming = folderById.get(incomingId) as FolderRecord;
          const parentId =
            incoming.parentId !== null
              ? (resolvedFolderIds.get(incoming.parentId) ?? null)
              : null;
          if (incoming.parentId !== null && parentId === null) {
            throw new ArchiveValidationError(
              `Folder ${incoming.id} parent could not be resolved.`,
            );
          }
          const conflictKey = `${parentId ?? ''}\u0000${normalizeFolderNameKey(incoming.name)}`;
          const existingNameMatch = existingFolderByName.get(conflictKey);
          if (existingNameMatch) {
            resolvedFolderIds.set(incomingId, existingNameMatch);
            counts.foldersMatched += 1;
            continue;
          }
          let folderId = incoming.id;
          if (existingFolderById.has(folderId)) {
            folderId = createId();
          }
          const created: FolderRecord = { ...incoming, id: folderId, parentId };
          await db.folders.add(created);
          existingFolderById.set(folderId, created);
          existingFolderByName.set(conflictKey, folderId);
          resolvedFolderIds.set(incomingId, folderId);
          counts.foldersAdded += 1;
        }
      };
      for (const folder of data.folders) {
        await resolveFolder(folder.id);
      }

      const linksByProduct = new Map<string, ProductAssetRecord[]>();
      const getProductAssetLinks = async (
        productId: string,
      ): Promise<ProductAssetRecord[]> => {
        const cached = linksByProduct.get(productId);
        if (cached) return cached;
        const loaded = await db.product_assets.where('productId').equals(productId).toArray();
        linksByProduct.set(productId, loaded);
        return loaded;
      };
      for (const incoming of data.productAssets) {
        const mappedProductId = productIdMap.get(incoming.productId);
        const mappedAssetId = assetIdMap.get(incoming.assetId);
        if (!mappedProductId || !mappedAssetId) {
          throw new ArchiveValidationError(
            `Product asset ${incoming.id} could not resolve its product/asset.`,
          );
        }
        const existingLinks = await getProductAssetLinks(mappedProductId);
        if (
          existingLinks.some(
            (link) =>
              link.assetId === mappedAssetId && link.type === incoming.type,
          )
        ) {
          counts.skipped += 1;
          continue;
        }
        let isPrimary = incoming.isPrimary;
        if (incoming.type === 'image') {
          const images = existingLinks.filter((link) => link.type === 'image');
          if (images.length >= MAX_GALLERY_IMAGES) {
            counts.skipped += 1;
            continue;
          }
          if (images.length === 0) {
            isPrimary = true;
          } else if (images.some((image) => image.isPrimary)) {
            isPrimary = false;
          }
        } else {
          isPrimary = false;
        }
        let linkId = incoming.id;
        if (await db.product_assets.get(linkId)) linkId = createId();
        const record: ProductAssetRecord = {
          ...incoming,
          id: linkId,
          productId: mappedProductId,
          assetId: mappedAssetId,
          isPrimary,
          isPrimaryKey: isPrimary ? 1 : 0,
        };
        await db.product_assets.add(record);
        existingLinks.push(record);
        counts.productAssetsAdded += 1;
      }

      const specsByProduct = new Map<string, SpecificationRecord[]>();
      const getProductSpecs = async (
        productId: string,
      ): Promise<SpecificationRecord[]> => {
        const cached = specsByProduct.get(productId);
        if (cached) return cached;
        const loaded = await db.specifications.where('productId').equals(productId).toArray();
        specsByProduct.set(productId, loaded);
        return loaded;
      };
      for (const incoming of data.specifications) {
        const mappedProductId = productIdMap.get(incoming.productId);
        if (!mappedProductId) continue;
        const existing = await getProductSpecs(mappedProductId);
        if (
          existing.some(
            (spec) =>
              spec.section === incoming.section &&
              spec.name === incoming.name &&
              spec.value === incoming.value &&
              (spec.unit ?? undefined) === (incoming.unit ?? undefined),
          )
        ) {
          counts.skipped += 1;
          continue;
        }
        let specId = incoming.id;
        if (await db.specifications.get(specId)) specId = createId();
        const record = { ...incoming, id: specId, productId: mappedProductId };
        await db.specifications.add(record);
        existing.push(record);
        counts.specificationsAdded += 1;
      }

      const notesByProduct = new Map<string, NoteRecord[]>();
      const getProductNotes = async (productId: string): Promise<NoteRecord[]> => {
        const cached = notesByProduct.get(productId);
        if (cached) return cached;
        const loaded = await db.notes.where('productId').equals(productId).toArray();
        notesByProduct.set(productId, loaded);
        return loaded;
      };
      for (const incoming of data.notes) {
        const mappedProductId = productIdMap.get(incoming.productId);
        if (!mappedProductId) continue;
        const existingById = await db.notes.get(incoming.id);
        if (
          existingById &&
          existingById.productId === mappedProductId &&
          existingById.format === incoming.format &&
          existingById.content === incoming.content
        ) {
          counts.skipped += 1;
          continue;
        }
        const existing = await getProductNotes(mappedProductId);
        if (
          existing.some(
            (note) =>
              note.format === incoming.format && note.content === incoming.content,
          )
        ) {
          counts.skipped += 1;
          continue;
        }
        let noteId = incoming.id;
        if (existingById || (await db.notes.get(noteId))) noteId = createId();
        const record: NoteRecord = {
          ...incoming,
          id: noteId,
          productId: mappedProductId,
        };
        await db.notes.add(record);
        existing.push(record);
        counts.notesAdded += 1;
      }

      for (const incoming of data.productFolders) {
        const mappedProductId = productIdMap.get(incoming.productId);
        const mappedFolderId = resolvedFolderIds.get(incoming.folderId);
        if (!mappedProductId || !mappedFolderId) continue;
        const key: [string, string] = [mappedProductId, mappedFolderId];
        if (await db.product_folders.get(key)) continue;
        const record: ProductFolderRecord = {
          productId: mappedProductId,
          folderId: mappedFolderId,
          addedAt: incoming.addedAt,
        };
        await db.product_folders.add(record);
        counts.membershipsAdded += 1;
      }
      if (destinationFolderId) {
        for (const incoming of data.products) {
          const mappedProductId = productIdMap.get(incoming.id);
          if (!mappedProductId) continue;
          const key: [string, string] = [mappedProductId, destinationFolderId];
          if (await db.product_folders.get(key)) continue;
          await db.product_folders.add({
            productId: mappedProductId,
            folderId: destinationFolderId,
            addedAt: nowIso(),
          });
          counts.membershipsAdded += 1;
        }
      }

      const tagIdMap = new Map<string, string>();
      for (const incoming of data.tags) {
        const existingById = existingTagById.get(incoming.id);
        const existingByName = existingTagByName.get(incoming.name);
        const existingId =
          existingByName?.id ??
          (existingById && existingById.name === incoming.name
            ? existingById.id
            : undefined);
        if (existingId) {
          tagIdMap.set(incoming.id, existingId);
          counts.tagsMatched += 1;
        } else {
          let tagId = incoming.id;
          if (existingById || (await db.tags.get(tagId))) tagId = createId();
          const created = { ...incoming, id: tagId };
          await db.tags.add(created);
          existingTagById.set(tagId, created);
          existingTagByName.set(created.name, created);
          tagIdMap.set(incoming.id, tagId);
          counts.tagsAdded += 1;
        }
      }
      for (const incoming of data.productTags) {
        const mappedProductId = productIdMap.get(incoming.productId);
        const mappedTagId = tagIdMap.get(incoming.tagId);
        if (!mappedProductId || !mappedTagId) continue;
        const key: [string, string] = [mappedProductId, mappedTagId];
        if (await db.product_tags.get(key)) continue;
        const record: ProductTagRecord = { productId: mappedProductId, tagId: mappedTagId };
        await db.product_tags.add(record);
        counts.membershipsAdded += 1;
      }

      for (const incoming of data.productLinks) {
        const mappedA = productIdMap.get(incoming.productIdA);
        const mappedB = productIdMap.get(incoming.productIdB);
        if (!mappedA || !mappedB || mappedA === mappedB) continue;
        const [productIdA, productIdB] = [mappedA, mappedB].sort() as [string, string];
        const existing = await db.product_links
          .where('[productIdA+productIdB]')
          .equals([productIdA, productIdB])
          .filter((link) => link.relationshipType === incoming.relationshipType)
          .first();
        if (existing) {
          counts.skipped += 1;
          continue;
        }
        let linkId = incoming.id;
        if (await db.product_links.get(linkId)) linkId = createId();
        const record: ProductLinkRecord = {
          ...incoming,
          id: linkId,
          productIdA,
          productIdB,
        };
        await db.product_links.add(record);
        counts.linksAdded += 1;
      }

      if (manifest.includesSettings) {
        for (const setting of data.settings) {
          if (await db.settings.get(setting.key)) continue;
          await db.settings.put(setting);
        }
      }

      return {
        mode: 'merge',
        archiveType: manifest.archiveType,
        manifest,
        counts,
        destinationFolderId,
      };
    },
  );
}

export async function importLibraryArchive(
  db: CustodariumDatabase,
  file: Blob,
  options: ImportArchiveOptions = {},
): Promise<ImportArchiveResult> {
  if (!(file instanceof Blob)) {
    throw new ArchiveError('IMPORT_FAILED', 'Choose a .custodarium archive file to import.');
  }
  const mode: ImportMode = options.mode ?? 'merge';
  const read = await readZipArchive(file, { limits: options.limits });
  try {
    const manifest = parseManifest(read);
    verifyChecksums(read);
    const data = parseArchiveData(manifest, read);
    const blobsByAssetId = await prepareAssetBlobs(data, read, options.limits);
    if (mode === 'replace') {
      return await applyReplaceImport(db, manifest, data, blobsByAssetId, options);
    }
    if (mode !== 'merge') {
      throw new ArchiveError('IMPORT_MODE', `Unsupported import mode: ${String(mode)}`);
    }
    return await applyMergeImport(db, manifest, data, blobsByAssetId, options);
  } finally {
    await read.cleanup();
  }
}

export function describeImportResult(result: ImportArchiveResult): string {
  const { counts } = result;
  if (result.mode === 'replace') {
    return `Replaced library with ${counts.productsAdded} product${
      counts.productsAdded === 1 ? '' : 's'
    } (${counts.assetsAdded} file${counts.assetsAdded === 1 ? '' : 's'}).`;
  }
  const parts: string[] = [
    `${counts.productsAdded} product${counts.productsAdded === 1 ? '' : 's'} added`,
  ];
  if (counts.productsMatched > 0) {
    parts.push(
      `${counts.productsMatched} existing product${
        counts.productsMatched === 1 ? '' : 's'
      } matched without overwrite`,
    );
  }
  if (counts.assetsReused > 0) {
    parts.push(
      `${counts.assetsReused} identical file${counts.assetsReused === 1 ? '' : 's'} reused`,
    );
  }
  return `Merged archive: ${parts.join(', ')}.`;
}

// Keep the raw SHA-256 helper referenced for external archive tooling interoperability checks.
export { sha256Hex };
