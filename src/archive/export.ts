import {
  getMetadata,
  updateMetadata,
  type CustodariumDatabase,
  type ProductAssetType,
} from '../database';
import { sanitizeNoteHtml } from '../dashboard/sanitize';
import { sanitizeSnapshotHtml } from '../snapshots/sanitize';
import { sha256Hex } from '../utils/hash';
import { createId, nowIso } from '../utils/ids';
import { ArchiveError, ArchiveValidationError } from './errors';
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
  type ArchiveChecksums,
  type ArchiveContents,
  type ArchiveData,
  type ArchiveManifest,
  type ArchiveType,
  type ExportArchiveOptions,
  type ExportArchiveResult,
} from './format';
import {
  archiveAssetPath,
  archiveAssetPathSha256,
  isSha256Hex,
} from './paths';
import { MemoryArchiveSink, ZipArchiveWriter, type ArchiveSink } from './zip-writer';

const TYPE_PRIORITY: ProductAssetType[] = ['image', 'snapshot', 'document', 'attachment'];
const SNAPSHOT_HTML_MIME_TYPES = new Set(['text/html', 'application/xhtml+xml']);

function baseMimeType(mimeType: string): string {
  return mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
}

function encodeJson(value: unknown): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`);
}

function sortById<T extends { id: string }>(items: T[]): T[] {
  return [...items].sort((left, right) => left.id.localeCompare(right.id));
}

function shouldCompressAsset(mimeType: string): boolean {
  const base = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  return (
    base.startsWith('text/') ||
    base === 'application/json' ||
    base === 'application/xml' ||
    base === 'application/xhtml+xml'
  );
}

function readmeText(manifest: ArchiveManifest): string {
  return [
    'Custodarium portable archive',
    '================================',
    `Format: ${manifest.format} ${manifest.formatVersion}`,
    `Archive type: ${manifest.archiveType}`,
    `Created: ${manifest.createdAt}`,
    `Created by: ${manifest.application} ${manifest.applicationVersion}`,
    `Schema version: ${manifest.schemaVersion}`,
    '',
    'This is an unencrypted standard ZIP/ZIP64 archive made of readable UTF-8 JSON',
    'records and original native binary asset files. Thumbnails, caches, import queues,',
    'credentials, cookies and diagnostics are intentionally excluded.',
    '',
    'The integrity/checksums.json file stores SHA-256 digests of every other uncompressed',
    'entry. SHA-256 proves consistency with this archive, not authenticity or origin.',
    '',
    'Keep archives private: they can reveal personal interests, notes and saved files.',
    '',
  ].join('\n');
}

interface SelectedLibrary {
  archiveType: ArchiveType;
  data: ArchiveData;
  assetBlobs: Map<string, Blob>;
}

async function selectLibrary(
  db: CustodariumDatabase,
  options: ExportArchiveOptions,
): Promise<SelectedLibrary> {
  const archiveType = options.archiveType ?? 'full';
  const [
    allProducts,
    allSpecifications,
    allFolders,
    allProductAssets,
    allProductFolders,
    allProductLinks,
    allNotes,
    allTags,
    allProductTags,
    allSettings,
  ] = await Promise.all([
    db.products.toArray(),
    db.specifications.toArray(),
    db.folders.toArray(),
    db.product_assets.toArray(),
    db.product_folders.toArray(),
    db.product_links.toArray(),
    db.notes.toArray(),
    db.tags.toArray(),
    db.product_tags.toArray(),
    db.settings.toArray(),
  ]);

  const productById = new Map(allProducts.map((product) => [product.id, product]));
  const folderById = new Map(allFolders.map((folder) => [folder.id, folder]));
  const childrenByParent = new Map<string | null, string[]>();
  for (const folder of allFolders) {
    const list = childrenByParent.get(folder.parentId) ?? [];
    list.push(folder.id);
    childrenByParent.set(folder.parentId, list);
  }

  let includedProductIds: Set<string>;
  let includedFolderIds: Set<string>;
  let includedTagIds: Set<string>;
  let includeSettings = false;

  if (archiveType === 'full') {
    includedProductIds = new Set(allProducts.map((product) => product.id));
    includedFolderIds = new Set(allFolders.map((folder) => folder.id));
    includedTagIds = new Set(allTags.map((tag) => tag.id));
    includeSettings = true;
  } else if (archiveType === 'folders') {
    const requested = [...new Set(options.folderIds ?? [])];
    if (requested.length === 0) {
      throw new ArchiveError('EXPORT_SCOPE', 'Choose at least one folder to export.');
    }
    for (const folderId of requested) {
      if (!folderById.has(folderId)) {
        throw new ArchiveError('EXPORT_SCOPE', `Folder not found: ${folderId}`);
      }
    }
    const targetFolderIds = new Set<string>();
    const queue = [...requested];
    while (queue.length > 0) {
      const folderId = queue.shift() as string;
      if (targetFolderIds.has(folderId)) continue;
      targetFolderIds.add(folderId);
      for (const childId of childrenByParent.get(folderId) ?? []) {
        if (!targetFolderIds.has(childId)) queue.push(childId);
      }
    }
    includedFolderIds = new Set(targetFolderIds);
    for (const folderId of [...targetFolderIds]) {
      let parentId = folderById.get(folderId)?.parentId ?? null;
      while (parentId && !includedFolderIds.has(parentId)) {
        includedFolderIds.add(parentId);
        parentId = folderById.get(parentId)?.parentId ?? null;
      }
    }
    includedProductIds = new Set(
      allProductFolders
        .filter(
          (membership) =>
            targetFolderIds.has(membership.folderId) && productById.has(membership.productId),
        )
        .map((membership) => membership.productId),
    );
    includedTagIds = new Set();
  } else {
    const requested = [...new Set(options.productIds ?? [])];
    if (requested.length === 0) {
      throw new ArchiveError('EXPORT_SCOPE', 'Choose at least one product to export.');
    }
    for (const productId of requested) {
      if (!productById.has(productId)) {
        throw new ArchiveError('EXPORT_SCOPE', `Product not found: ${productId}`);
      }
    }
    includedProductIds = new Set(requested);
    includedFolderIds = new Set();
    for (const membership of allProductFolders) {
      if (!includedProductIds.has(membership.productId)) continue;
      if (folderById.has(membership.folderId)) {
        includedFolderIds.add(membership.folderId);
      }
    }
    for (const folderId of [...includedFolderIds]) {
      let parentId = folderById.get(folderId)?.parentId ?? null;
      while (parentId && folderById.has(parentId) && !includedFolderIds.has(parentId)) {
        includedFolderIds.add(parentId);
        parentId = folderById.get(parentId)?.parentId ?? null;
      }
    }
    includedTagIds = new Set();
  }

  const products = sortById(allProducts.filter((product) => includedProductIds.has(product.id)));
  const specifications = allSpecifications
    .filter((specification) => includedProductIds.has(specification.productId))
    .sort(
      (left, right) =>
        left.productId.localeCompare(right.productId) ||
        left.displayOrder - right.displayOrder ||
        left.id.localeCompare(right.id),
    );
  const folders = sortById(allFolders.filter((folder) => includedFolderIds.has(folder.id)));
  const productFolders = allProductFolders
    .filter(
      (membership) =>
        includedProductIds.has(membership.productId) &&
        includedFolderIds.has(membership.folderId),
    )
    .sort(
      (left, right) =>
        left.productId.localeCompare(right.productId) ||
        left.folderId.localeCompare(right.folderId),
    );
  const productLinks = sortById(
    allProductLinks.filter(
      (link) =>
        includedProductIds.has(link.productIdA) &&
        includedProductIds.has(link.productIdB),
    ),
  );
  const notes = allNotes
    .filter((note) => includedProductIds.has(note.productId))
    .map((note) => ({
      ...note,
      content: note.format === 'html' ? sanitizeNoteHtml(note.content) : note.content,
    }))
    .sort(
      (left, right) =>
        left.productId.localeCompare(right.productId) ||
        left.id.localeCompare(right.id),
    );

  if (archiveType !== 'full') {
    for (const productTag of allProductTags) {
      if (includedProductIds.has(productTag.productId)) {
        includedTagIds.add(productTag.tagId);
      }
    }
  }
  const tags = allTags
    .filter((tag) => includedTagIds.has(tag.id))
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
  const productTags = allProductTags
    .filter(
      (membership) =>
        includedProductIds.has(membership.productId) &&
        includedTagIds.has(membership.tagId),
    )
    .sort(
      (left, right) =>
        left.productId.localeCompare(right.productId) ||
        left.tagId.localeCompare(right.tagId),
    );

  const selectedAssetLinks = allProductAssets
    .filter((link) => includedProductIds.has(link.productId))
    .sort(
      (left, right) =>
        left.productId.localeCompare(right.productId) ||
        left.displayOrder - right.displayOrder ||
        left.id.localeCompare(right.id),
    );

  const typesByAssetId = new Map<string, Set<ProductAssetType>>();
  for (const link of selectedAssetLinks) {
    const types = typesByAssetId.get(link.assetId) ?? new Set<ProductAssetType>();
    types.add(link.type);
    typesByAssetId.set(link.assetId, types);
  }

  const assets: ArchiveAssetRecord[] = [];
  const assetBlobs = new Map<string, Blob>();
  const assetPathBySha = new Map<string, string>();
  const canonicalAssetIdBySha = new Map<string, string>();
  const assetAlias = new Map<string, string>();
  for (const [assetId, types] of typesByAssetId) {
    const asset = await db.assets.get(assetId);
    if (!asset) {
      throw new ArchiveValidationError(
        `Library references a missing asset (${assetId}); export aborted.`,
      );
    }
    if (!isSha256Hex(asset.sha256)) {
      throw new ArchiveValidationError(
        `Stored asset ${assetId} has an invalid SHA-256 value.`,
      );
    }
    if (!(asset.originalBlob instanceof Blob) || asset.originalBlob.size === 0) {
      throw new ArchiveValidationError(
        `Stored asset ${assetId} has no original binary content.`,
      );
    }
    const chosenType =
      TYPE_PRIORITY.find((type) => types.has(type)) ?? 'document';
    let blob: Blob = asset.originalBlob;
    let sha256 = asset.sha256;
    let sanitizedSnapshot = false;
    if (types.has('snapshot') && SNAPSHOT_HTML_MIME_TYPES.has(baseMimeType(asset.mimeType))) {
      const sanitized = sanitizeSnapshotHtml(await asset.originalBlob.text());
      blob = new Blob([sanitized], { type: asset.mimeType });
      sha256 = await sha256Hex(blob);
      sanitizedSnapshot = true;
    }
    const path = archiveAssetPath(chosenType, sha256, asset.mimeType);
    const pathHash = archiveAssetPathSha256(path);
    if (pathHash !== sha256) {
      throw new ArchiveValidationError(`Asset path hash mismatch for ${assetId}.`);
    }
    const existingAssetId = canonicalAssetIdBySha.get(sha256);
    if (existingAssetId) {
      if (sanitizedSnapshot) {
        assetAlias.set(asset.id, existingAssetId);
        continue;
      }
      throw new ArchiveValidationError(
        `Duplicate asset SHA-256 in selected library: ${sha256}`,
      );
    }
    if (assetPathBySha.has(sha256)) {
      throw new ArchiveValidationError(
        `Duplicate asset SHA-256 in selected library: ${sha256}`,
      );
    }
    canonicalAssetIdBySha.set(sha256, asset.id);
    assetPathBySha.set(sha256, path);
    assets.push({
      id: asset.id,
      sha256,
      mimeType: asset.mimeType,
      fileSize: blob.size,
      width: asset.width,
      height: asset.height,
      createdAt: asset.createdAt,
      path,
    });
    assetBlobs.set(asset.id, blob);
  }
  assets.sort((left, right) => left.path.localeCompare(right.path));

  let finalAssetLinks = selectedAssetLinks;
  if (assetAlias.size > 0) {
    const seenLinks = new Set<string>();
    finalAssetLinks = selectedAssetLinks
      .map((link) => {
        const canonicalId = assetAlias.get(link.assetId);
        return canonicalId ? { ...link, assetId: canonicalId } : link;
      })
      .filter((link) => {
        const key = `${link.productId}\u0000${link.assetId}\u0000${link.type}`;
        if (seenLinks.has(key)) return false;
        seenLinks.add(key);
        return true;
      });
  }

  const exportableKeys = new Set<string>(EXPORTABLE_SETTING_KEYS);
  const settings = includeSettings
    ? allSettings
        .filter((setting) => exportableKeys.has(setting.key))
        .sort((left, right) => left.key.localeCompare(right.key))
    : [];

  return {
    archiveType,
    assetBlobs,
    data: {
      products,
      specifications,
      folders,
      assets,
      productAssets: finalAssetLinks,
      productFolders,
      productLinks,
      notes,
      tags,
      productTags,
      settings,
    },
  };
}

function buildContents(data: ArchiveData): ArchiveContents {
  return {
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
}

export async function writeLibraryArchive(
  db: CustodariumDatabase,
  options: ExportArchiveOptions,
  sink: ArchiveSink,
): Promise<ExportArchiveResult> {
  if (!options.applicationVersion?.trim()) {
    throw new ArchiveError('EXPORT_OPTIONS', 'Application version is required for archives.');
  }
  const metadata = await getMetadata(db);
  if (!metadata) {
    throw new ArchiveError('EXPORT_FAILED', 'Library metadata is unavailable.');
  }
  const selected = await selectLibrary(db, options);
  const { data, archiveType } = selected;
  const includesSettings = archiveType === 'full';
  const createdAt = nowIso();
  const manifest: ArchiveManifest = {
    format: ARCHIVE_FORMAT,
    formatVersion: ARCHIVE_FORMAT_VERSION,
    schemaVersion: metadata.schemaVersion,
    applicationVersion: options.applicationVersion,
    archiveId: createId(),
    libraryId: metadata.libraryId,
    archiveType,
    createdAt,
    application: 'Custodarium',
    publisher: 'Custodarium',
    encoding: 'UTF-8',
    contents: buildContents(data),
    includesSettings,
    integrityAlgorithm: 'SHA-256',
  };

  const writer = new ZipArchiveWriter(sink);
  const checksums: Record<string, string> = {};
  const addBytes = async (
    path: string,
    bytes: Uint8Array,
    compress = true,
  ): Promise<void> => {
    checksums[path] = await sha256Hex(bytes);
    await writer.addBytes(path, bytes, compress);
  };
  const addJson = async (path: string, value: unknown): Promise<void> => {
    await addBytes(path, encodeJson(value), true);
  };

  try {
    await addJson(MANIFEST_PATH, manifest);
    await addBytes(README_PATH, new TextEncoder().encode(readmeText(manifest)), true);
    await addJson(ARCHIVE_DATA_PATHS.products, data.products);
    await addJson(ARCHIVE_DATA_PATHS.specifications, data.specifications);
    await addJson(ARCHIVE_DATA_PATHS.folders, data.folders);
    await addJson(ARCHIVE_DATA_PATHS.assets, data.assets);
    await addJson(ARCHIVE_DATA_PATHS.productAssets, data.productAssets);
    await addJson(ARCHIVE_DATA_PATHS.productFolders, data.productFolders);
    await addJson(ARCHIVE_DATA_PATHS.productLinks, data.productLinks);
    await addJson(ARCHIVE_DATA_PATHS.notes, data.notes);
    await addJson(ARCHIVE_DATA_PATHS.tags, data.tags);
    await addJson(ARCHIVE_DATA_PATHS.productTags, data.productTags);
    if (includesSettings) {
      await addJson(SETTINGS_PATH, data.settings);
    }

    let totalAssetBytes = 0;
    for (const asset of data.assets) {
      const blob = selected.assetBlobs.get(asset.id);
      if (!blob) {
        throw new ArchiveValidationError(`Missing original bytes for asset ${asset.id}.`);
      }
      if (blob.size !== asset.fileSize) {
        throw new ArchiveValidationError(
          `Stored asset ${asset.id} size changed while exporting.`,
        );
      }
      totalAssetBytes += blob.size;
      checksums[asset.path] = asset.sha256;
      await writer.addBlob(
        asset.path,
        blob,
        shouldCompressAsset(asset.mimeType),
        asset.sha256,
      );
    }

    const checksumPayload: ArchiveChecksums = {
      algorithm: 'SHA-256',
      checksums,
    };
    await addJson(CHECKSUMS_PATH, checksumPayload);
    await writer.finish();

    if (archiveType === 'full' && options.updateBackupTimestamp !== false) {
      await updateMetadata(db, { lastBackupAt: nowIso() });
    }

    return {
      archiveType,
      manifest,
      entryCount: Object.keys(checksums).length + 1,
      assetCount: data.assets.length,
      totalAssetBytes,
    };
  } catch (error) {
    try {
      await sink.close();
    } catch {
      // Ignore sink cleanup failures.
    }
    throw error;
  }
}

export async function buildLibraryArchiveBlob(
  db: CustodariumDatabase,
  options: ExportArchiveOptions,
): Promise<{ blob: Blob; result: ExportArchiveResult }> {
  const sink = new MemoryArchiveSink();
  const result = await writeLibraryArchive(db, options, sink);
  return { blob: sink.toBlob('application/zip'), result };
}
