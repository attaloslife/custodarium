import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CustodariumDatabase,
  addProductToFolder,
  addTagToProduct,
  attachAssetToProduct,
  createFolder,
  createNote,
  createProduct,
  createSpecification,
  createTag,
  linkProducts,
  openDatabase,
  setSetting,
  setThumbnail,
  storeAsset,
  updateProduct,
  type ProductRecord,
} from '../src/database';
import { buildLibraryArchiveBlob, writeLibraryArchive } from '../src/archive/export';
import { importLibraryArchive } from '../src/archive/import';
import { readZipArchive } from '../src/archive/zip-reader';
import {
  ARCHIVE_DATA_PATHS,
  CHECKSUMS_PATH,
  MANIFEST_PATH,
  SETTINGS_PATH,
  type ArchiveChecksums,
  type ArchiveManifest,
} from '../src/archive/format';
import { sha256Hex } from '../src/utils/hash';

const databases: CustodariumDatabase[] = [];
let counter = 0;

async function freshDatabase(): Promise<CustodariumDatabase> {
  counter += 1;
  const db = await openDatabase('0.7.0-test', `custodarium-archive-test-${counter}`);
  databases.push(db);
  return db;
}

afterEach(async () => {
  while (databases.length > 0) {
    const db = databases.pop();
    if (!db) continue;
    const name = db.name;
    db.close();
    await Dexie.delete(name);
  }
});

async function seedLibrary(db: CustodariumDatabase) {
  await setSetting(db, 'theme', 'dark');
  const root = await createFolder(db, { name: 'Electronics', id: 'folder-root' });
  const child = await createFolder(db, {
    name: 'Bench tools',
    id: 'folder-child',
    parentId: root.id,
  });

  const products: ProductRecord[] = [];
  const first = await createProduct(db, {
    id: 'product-amazon-1',
    name: 'Precision Multimeter',
    retailer: 'amazon',
    retailerProductId: 'B012345678',
    retailerVariantId: 'red',
    sourceUrl: 'https://www.amazon.example/dp/B012345678',
    brand: 'Acme',
    price: { amount: '129.99', currency: 'EUR', originalAmount: '149.99' },
    favourite: true,
    selectedVariation: { color: 'red' },
  });
  products.push(first);
  const second = await createProduct(db, {
    id: 'product-ebay-1',
    name: 'Precision Multimeter (eBay)',
    retailer: 'ebay',
    retailerProductId: 'EBAY-42',
    sourceUrl: 'https://www.ebay.example/itm/42',
  });
  products.push(second);
  const trashed = await createProduct(db, {
    id: 'product-trash-1',
    name: 'Old Probe',
    retailer: 'example',
    sourceUrl: 'https://example.test/probe',
    status: 'trashed',
  });
  products.push(trashed);
  await updateProduct(db, trashed.id, { status: 'trashed' });

  await createSpecification(db, {
    productId: first.id,
    section: 'Electrical',
    name: 'Voltage',
    value: '1000',
    unit: 'V',
  });
  await createNote(db, {
    productId: first.id,
    format: 'plain',
    content: 'Keep this note.',
  });
  await addProductToFolder(db, first.id, child.id);
  await addProductToFolder(db, second.id, root.id);
  const tag = await createTag(db, { name: 'favourite-tool' });
  await addTagToProduct(db, first.id, tag.id);
  await linkProducts(db, first.id, second.id, 'same_product');

  const imageBytes = new TextEncoder().encode('original-image-bytes');
  const imageAsset = await storeAsset(
    db,
    new Blob([imageBytes], { type: 'image/png' }),
    { width: 1200, height: 800, mimeType: 'image/png' },
  );
  await attachAssetToProduct(db, {
    productId: first.id,
    assetId: imageAsset.asset.id,
    type: 'image',
    isPrimary: true,
    fileName: 'front.png',
    sourceUrl: 'https://www.amazon.example/images/front.png',
  });
  await setThumbnail(db, imageAsset.asset.id, {
    blob: new Blob([new TextEncoder().encode('thumb')], { type: 'image/webp' }),
    width: 64,
    height: 64,
  });

  const documentBytes = new TextEncoder().encode('%PDF-1.4 synthetic datasheet');
  const documentAsset = await storeAsset(
    db,
    new Blob([documentBytes], { type: 'application/pdf' }),
    { mimeType: 'application/pdf' },
  );
  await attachAssetToProduct(db, {
    productId: second.id,
    assetId: documentAsset.asset.id,
    type: 'document',
    fileName: 'datasheet.pdf',
  });

  return { first, second, trashed, root, child, tag, imageAsset, documentAsset };
}

describe('portable archive core', () => {
  it('writes and reads a lossless full archive with checksums and canonical paths', async () => {
    const source = await freshDatabase();
    const seeded = await seedLibrary(source);
    const { blob, result } = await buildLibraryArchiveBlob(source, {
      applicationVersion: '0.7.0-test',
    });
    expect(result.archiveType).toBe('full');
    expect(result.manifest.format).toBe('custodarium');
    expect(result.manifest.formatVersion).toBe('1.0');
    expect(result.manifest.archiveType).toBe('full');
    expect(result.manifest.includesSettings).toBe(true);
    expect(result.manifest.contents.products).toBe(3);
    expect(result.manifest.contents.assets).toBe(2);

    const read = await readZipArchive(blob);
    try {
      const manifest = JSON.parse(
        new TextDecoder().decode(read.files.get(MANIFEST_PATH)),
      ) as ArchiveManifest;
      expect(manifest.contents.products).toBe(3);
      expect(manifest.contents.settings).toBeGreaterThan(0);
      const checksums = JSON.parse(
        new TextDecoder().decode(read.files.get(CHECKSUMS_PATH)),
      ) as ArchiveChecksums;
      expect(checksums.algorithm).toBe('SHA-256');
      expect(checksums.checksums[MANIFEST_PATH]).toMatch(/^[a-f0-9]{64}$/);
      expect(checksums.checksums[MANIFEST_PATH]).toBe(
        await sha256Hex(read.files.get(MANIFEST_PATH)!),
      );
      expect(Object.keys(checksums.checksums)).not.toContain(CHECKSUMS_PATH);
      expect(read.files.has(CHECKSUMS_PATH)).toBe(true);
      expect(read.files.has(SETTINGS_PATH)).toBe(true);
      const assets = JSON.parse(
        new TextDecoder().decode(read.files.get(ARCHIVE_DATA_PATHS.assets)),
      ) as Array<{ path: string; sha256: string }>;
      expect(assets).toHaveLength(2);
      for (const asset of assets) {
        expect(checksums.checksums[asset.path]).toBe(asset.sha256);
        expect(read.assets.has(asset.path)).toBe(true);
        expect(read.hashes.get(asset.path)).toBe(asset.sha256);
      }
      expect([...read.hashes.values()]).toContain(
        await sha256Hex(new TextEncoder().encode('original-image-bytes')),
      );
    } finally {
      await read.cleanup();
    }

    const metadata = await source.metadata.toCollection().first();
    expect(metadata?.lastBackupAt).toBeDefined();
    expect(seeded.imageAsset.asset.id).toBeTruthy();
  });

  it('imports a full archive in merge mode into an empty library without losing relationships', async () => {
    const source = await freshDatabase();
    await seedLibrary(source);
    const { blob } = await buildLibraryArchiveBlob(source, {
      applicationVersion: '0.7.0-test',
    });
    const target = await freshDatabase();
    const result = await importLibraryArchive(target, blob, {
      mode: 'merge',
      applicationVersion: '0.7.0-test',
    });
    expect(result.mode).toBe('merge');
    expect(result.counts.productsAdded).toBe(3);
    expect(result.counts.assetsAdded).toBe(2);
    expect(result.counts.foldersAdded).toBe(2);
    expect(result.counts.notesAdded).toBe(1);
    expect(result.counts.specificationsAdded).toBe(1);
    expect(result.counts.linksAdded).toBe(1);
    expect(result.counts.membershipsAdded).toBe(3);

    expect(await target.products.count()).toBe(3);
    expect(await target.assets.count()).toBe(2);
    expect(await target.thumbnails.count()).toBe(0);
    expect(await target.product_assets.count()).toBe(2);
    expect(await target.folders.count()).toBe(2);
    expect(await target.product_folders.count()).toBe(2);
    expect(await target.product_links.count()).toBe(1);
    expect(await target.notes.count()).toBe(1);
    expect(await target.tags.count()).toBe(1);
    expect(await target.product_tags.count()).toBe(1);
    expect(await target.specifications.count()).toBe(1);
    expect(await target.import_jobs.count()).toBe(0);

    const image = await target.assets
      .where('sha256')
      .equals(await sha256Hex(new TextEncoder().encode('original-image-bytes')))
      .first();
    expect(image).toBeDefined();
    expect(new TextDecoder().decode(await image!.originalBlob.arrayBuffer())).toBe(
      'original-image-bytes',
    );
    expect(image?.mimeType).toBe('image/png');
    expect(image?.width).toBe(1200);
    expect(image?.height).toBe(800);

    const importedProduct = await target.products.get('product-amazon-1');
    expect(importedProduct?.favourite).toBe(true);
    expect(importedProduct?.favouriteKey).toBe(1);
    expect(importedProduct?.price).toEqual({
      amount: '129.99',
      currency: 'EUR',
      originalAmount: '149.99',
    });
    expect(importedProduct?.selectedVariation).toEqual({ color: 'red' });
    expect((await target.products.get('product-trash-1'))?.status).toBe('trashed');
    // Merge keeps existing preferences; missing defaults are already present locally.
    expect((await target.settings.get('theme'))?.value).toBe('system');
  });

  it('exports full archives for selected folders and products without broken links or settings', async () => {
    const source = await freshDatabase();
    const seeded = await seedLibrary(source);
    const folderResult = await buildLibraryArchiveBlob(source, {
      archiveType: 'folders',
      folderIds: [seeded.child.id],
      applicationVersion: '0.7.0-test',
    });
    expect(folderResult.result.manifest.archiveType).toBe('folders');
    expect(folderResult.result.manifest.includesSettings).toBe(false);
    expect(folderResult.result.manifest.contents.products).toBe(1);
    expect(folderResult.result.manifest.contents.folders).toBe(2);
    expect(folderResult.result.manifest.contents.productLinks).toBe(0);
    expect(folderResult.result.manifest.contents.tags).toBe(1);
    expect(folderResult.result.manifest.contents.settings).toBe(0);
    expect(folderResult.result.manifest.applicationVersion).toBe('0.7.0-test');
    const readFolder = await readZipArchive(folderResult.blob);
    expect(readFolder.files.has(SETTINGS_PATH)).toBe(false);
    const folderManifest = JSON.parse(
      new TextDecoder().decode(readFolder.files.get(MANIFEST_PATH)),
    ) as ArchiveManifest;
    expect(folderManifest.contents.products).toBe(1);
    expect(folderManifest.contents.folders).toBe(2);
    await readFolder.cleanup();

    const productResult = await buildLibraryArchiveBlob(source, {
      archiveType: 'products',
      productIds: [seeded.second.id],
      applicationVersion: '0.7.0-test',
    });
    expect(productResult.result.manifest.archiveType).toBe('products');
    expect(productResult.result.manifest.includesSettings).toBe(false);
    expect(productResult.result.manifest.contents.products).toBe(1);
    expect(productResult.result.manifest.contents.specifications).toBe(0);
    expect(productResult.result.manifest.contents.notes).toBe(0);
    expect(productResult.result.manifest.contents.assets).toBe(1);
    expect(productResult.result.manifest.contents.productAssets).toBe(1);
    expect(productResult.result.manifest.contents.productLinks).toBe(0);
    expect(productResult.result.manifest.contents.folders).toBe(1);

    const target = await freshDatabase();
    const imported = await importLibraryArchive(target, productResult.blob, {
      mode: 'merge',
      applicationVersion: '0.7.0-test',
    });
    expect(imported.counts.productsAdded).toBe(1);
    expect(await target.products.get(seeded.second.id)).toBeDefined();
    expect(await target.product_assets.count()).toBe(1);
    expect(await target.thumbnails.count()).toBe(0);
  });

  it('merges into an existing library without overwriting known data and reuses identical assets', async () => {
    const source = await freshDatabase();
    await seedLibrary(source);
    const { blob } = await buildLibraryArchiveBlob(source, {
      applicationVersion: '0.7.0-test',
    });

    const target = await freshDatabase();
    const existing = await createProduct(target, {
      id: 'local-id',
      name: 'Locally renamed multimeter',
      retailer: 'amazon',
      retailerProductId: 'B012345678',
      retailerVariantId: 'red',
      sourceUrl: 'https://www.amazon.example/dp/B012345678',
      brand: 'Local brand',
    });
    await createNote(target, {
      productId: existing.id,
      format: 'plain',
      content: 'Local-only note.',
    });
    const localImage = await storeAsset(
      target,
      new Blob([new TextEncoder().encode('original-image-bytes')], {
        type: 'image/png',
      }),
      { mimeType: 'image/png' },
    );
    const localFolder = await createFolder(target, { name: 'Electronics' });
    const destination = await createFolder(target, { name: 'Imported' });

    const result = await importLibraryArchive(target, blob, {
      mode: 'merge',
      destinationFolderId: destination.id,
    });
    expect(result.counts.productsAdded).toBe(2);
    expect(result.counts.productsMatched).toBe(1);
    expect(result.counts.assetsReused).toBe(1);
    expect(result.counts.foldersMatched).toBe(1);
    expect(await target.products.count()).toBe(3);
    const matched = await target.products.get(existing.id);
    expect(matched?.name).toBe('Locally renamed multimeter');
    expect(matched?.brand).toBe('Local brand');
    expect(await target.assets.count()).toBe(2);
    expect(
      await target.assets.where('sha256').equals(localImage.asset.sha256).count(),
    ).toBe(1);
    // Existing local note remains and imported note is added to the matched product.
    expect(await target.notes.where('productId').equals(existing.id).count()).toBe(2);
    // Imported products are added to destination folder.
    expect(await target.product_folders.where('folderId').equals(destination.id).count()).toBe(3);
    expect((await target.folders.toArray()).filter((folder) => folder.name === 'Electronics')).toHaveLength(1);
    expect(localFolder.id).toBeTruthy();
  });

  it('replaces a library only with a full archive and keeps the metadata library id', async () => {
    const source = await freshDatabase();
    await seedLibrary(source);
    const { blob } = await buildLibraryArchiveBlob(source, {
      applicationVersion: '0.7.0-test',
    });
    const target = await freshDatabase();
    await createProduct(target, {
      id: 'old-product',
      name: 'Old product',
      retailer: 'example',
      sourceUrl: 'https://example.test/old',
    });
    const result = await importLibraryArchive(target, blob, {
      mode: 'replace',
      applicationVersion: '0.7.1-test',
    });
    expect(result.mode).toBe('replace');
    expect(await target.products.get('old-product')).toBeUndefined();
    expect(await target.products.count()).toBe(3);
    expect(await target.thumbnails.count()).toBe(0);
    const metadata = await target.metadata.toCollection().first();
    expect(metadata?.schemaVersion).toBe(1);
    expect(metadata?.applicationVersion).toBe('0.7.1-test');
    expect(metadata?.libraryId).toMatch(/^[0-9a-f-]{36}$/);
    expect((await target.settings.get('theme'))?.value).toBe('dark');
  });

  it('rejects replace mode for partial archives and reports scope errors', async () => {
    const source = await freshDatabase();
    const seeded = await seedLibrary(source);
    const folderArchive = await buildLibraryArchiveBlob(source, {
      archiveType: 'folders',
      folderIds: [seeded.child.id],
      applicationVersion: '0.7.0-test',
    });
    const target = await freshDatabase();
    await expect(
      importLibraryArchive(target, folderArchive.blob, { mode: 'replace' }),
    ).rejects.toThrow(/full library archive/);
    await expect(
      buildLibraryArchiveBlob(source, {
        archiveType: 'products',
        productIds: [],
        applicationVersion: '0.7.0-test',
      }),
    ).rejects.toThrow(/Choose at least one product/);
    await expect(
      buildLibraryArchiveBlob(source, {
        archiveType: 'folders',
        folderIds: ['missing'],
        applicationVersion: '0.7.0-test',
      }),
    ).rejects.toThrow(/Folder not found/);
  });

  it('round-trips a large incompressible document asset across streaming chunks', async () => {
    const source = await freshDatabase();
    const product = await createProduct(source, {
      id: 'large-document-product',
      name: 'Large document product',
      retailer: 'example',
      sourceUrl: 'https://example.test/large-document',
    });
    const bytes = new Uint8Array(2.5 * 1024 * 1024);
    let state = 0x12345678;
    for (let index = 0; index < bytes.length; index += 1) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      bytes[index] = state & 0xff;
    }
    const stored = await storeAsset(
      source,
      new Blob([bytes], { type: 'application/octet-stream' }),
      { mimeType: 'application/pdf' },
    );
    await attachAssetToProduct(source, {
      productId: product.id,
      assetId: stored.asset.id,
      type: 'document',
      fileName: 'large-datasheet.pdf',
    });
    const { blob } = await buildLibraryArchiveBlob(source, {
      applicationVersion: '0.9.5-test',
    });
    const read = await readZipArchive(blob);
    try {
      const assetPath = `assets/documents/${stored.asset.sha256}.pdf`;
      const restored = read.assets.get(assetPath);
      expect(restored).toBeDefined();
      expect(restored?.size).toBe(bytes.byteLength);
      expect(read.sizes.get(assetPath)).toBe(bytes.byteLength);
      expect(read.hashes.get(assetPath)).toBe(stored.asset.sha256);
      const restoredBytes = new Uint8Array(await restored!.arrayBuffer());
      expect(await sha256Hex(restoredBytes)).toBe(stored.asset.sha256);
      expect(restoredBytes[0]).toBe(bytes[0]);
      expect(restoredBytes[bytes.length - 1]).toBe(bytes[bytes.length - 1]);
    } finally {
      await read.cleanup();
    }
  });

  it('streams export through a custom sink', async () => {
    const source = await freshDatabase();
    await seedLibrary(source);
    const chunks: Uint8Array[] = [];
    const result = await writeLibraryArchive(
      source,
      { applicationVersion: '0.7.0-test', archiveType: 'full' },
      {
        async write(chunk) {
          chunks.push(chunk.slice());
        },
        async close() {
          // Closed.
        },
      },
    );
    expect(result.entryCount).toBeGreaterThan(10);
    expect(chunks.length).toBeGreaterThan(0);
    const blob = new Blob(chunks as unknown as BlobPart[], { type: 'application/zip' });
    const read = await readZipArchive(blob);
    expect(read.files.has(MANIFEST_PATH)).toBe(true);
    await read.cleanup();
  });
});
