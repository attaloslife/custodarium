import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  CustodariumDatabase,
  DEFAULT_SETTINGS,
  DuplicateError,
  GalleryLimitError,
  NotFoundError,
  SCHEMA_V1,
  STORE_NAMES,
  ValidationError,
  addProductToFolder,
  addTagToProduct,
  attachAssetToProduct,
  cleanupOrphanedData,
  createFolder,
  createImportJob,
  createNote,
  createProduct,
  createSpecification,
  createTag,
  deleteFolder,
  deleteNote,
  deleteProductLink,
  deleteProductPermanently,
  deleteSpecification,
  deleteTag,
  deleteThumbnail,
  ensureDatabaseInitialized,
  getAsset,
  getFolder,
  getMetadata,
  getProduct,
  getProductByIdentity,
  getSetting,
  getThumbnail,
  linkProducts,
  listFolders,
  listFoldersForProduct,
  listImportJobs,
  listNotesByProduct,
  listProductAssets,
  listProductLinks,
  listProducts,
  listSettings,
  listSpecifications,
  listTags,
  listTagsForProduct,
  moveProductToFolder,
  openDatabase,
  removeProductAsset,
  removeProductFromFolder,
  removeTagFromProduct,
  restoreProduct,
  setPrimaryProductImage,
  setSetting,
  setThumbnail,
  storeAsset,
  trashProduct,
  updateFolder,
  updateImportJob,
  updateMetadata,
  updateNote,
  updateProduct,
  updateSpecification,
  updateTag,
} from '../src/database';
import { measureLibraryStorage } from '../src/dashboard/storage';
import { sha256Hex } from '../src/utils/hash';

const testDatabases: CustodariumDatabase[] = [];
let databaseCounter = 0;

async function freshDatabase(): Promise<CustodariumDatabase> {
  databaseCounter += 1;
  const db = await openDatabase('0.1.0-test', `custodarium-test-${databaseCounter}`);
  testDatabases.push(db);
  return db;
}

afterEach(async () => {
  while (testDatabases.length > 0) {
    const db = testDatabases.pop();
    if (!db) continue;
    const name = db.name;
    db.close();
    await Dexie.delete(name);
  }
});

function blobFrom(text: string, type = 'image/png'): Blob {
  return new Blob([new TextEncoder().encode(text)], { type });
}

function productInput(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Test Multimeter',
    retailer: 'example-retailer',
    sourceUrl: 'https://example.test/product/1',
    ...overrides,
  };
}

describe('database schema and initialization', () => {
  it('creates all fourteen approved stores with expected indexes', async () => {
    const db = await freshDatabase();
    const tableNames = db.tables.map((table) => table.name).sort();
    expect(tableNames).toEqual([...STORE_NAMES].sort());
    expect(db.tables).toHaveLength(14);

    const productIndexNames = db.products.schema.indexes.map((index) => index.name);
    expect(productIndexNames).toEqual(
      expect.arrayContaining([
        'retailer',
        'favouriteKey',
        'archivedKey',
        'status',
        'deletedAt',
        '[retailer+retailerProductId]',
        '[status+updatedAt]',
      ]),
    );

    const assetShaIndex = db.assets.schema.indexes.find((index) => index.name === 'sha256');
    expect(assetShaIndex?.unique).toBe(true);
    expect(db.assets.schema.indexes.map((index) => index.name)).toContain('createdAt');
  });

  it('seeds metadata and default settings, then preserves them across reopen', async () => {
    const db = await freshDatabase();
    const metadata = await getMetadata(db);
    expect(metadata).toBeDefined();
    expect(metadata?.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(metadata?.applicationVersion).toBe('0.1.0-test');
    expect(metadata?.migrationStatus).toBe('ok');
    expect(metadata?.libraryId).toMatch(/^[0-9a-f-]{36}$/);

    const settings = await listSettings(db);
    expect(settings).toHaveLength(Object.keys(DEFAULT_SETTINGS).length);
    expect((await getSetting(db, 'language'))?.value).toBe('en');
    expect((await getSetting(db, 'maxGalleryImages'))?.value).toBe(3);
    expect((await getSetting(db, 'theme'))?.value).toBe('system');

    await setSetting(db, 'theme', 'dark');
    const name = db.name;
    const libraryId = metadata?.libraryId;
    db.close();

    const reopened = await openDatabase('0.1.1-test', name);
    testDatabases.push(reopened);
    expect((await getMetadata(reopened))?.libraryId).toBe(libraryId);
    expect((await getMetadata(reopened))?.applicationVersion).toBe('0.1.1-test');
    expect((await getSetting(reopened, 'theme'))?.value).toBe('dark');
  });

  it('rejects opening a database with a newer schema version', async () => {
    const db = await freshDatabase();
    const metadata = await getMetadata(db);
    if (!metadata) throw new Error('Metadata missing');
    await db.metadata.put({ ...metadata, schemaVersion: CURRENT_SCHEMA_VERSION + 5 });
    const name = db.name;
    db.close();
    testDatabases.pop();

    await expect(openDatabase('0.1.0-test', name)).rejects.toThrow(
      /newer than supported version/,
    );
    await Dexie.delete(name);
  });

  it('preserves data through a Dexie version upgrade', async () => {
    databaseCounter += 1;
    const name = `custodarium-migration-test-${databaseCounter}`;
    const v1 = new CustodariumDatabase(name);
    testDatabases.push(v1);
    await v1.open();
    await ensureDatabaseInitialized(v1, '0.1.0-test');
    const product = await createProduct(v1, productInput());
    await setSetting(v1, 'migration-check', 'before');
    v1.close();
    testDatabases.pop();

    class MigratedDatabase extends CustodariumDatabase {
      constructor() {
        super(name);
        this.version(2)
          .stores({ ...SCHEMA_V1, migration_probe: 'id' })
          .upgrade(async (transaction) => {
            await transaction.table('settings').put({
              key: 'migration-check',
              value: 'after',
              updatedAt: new Date().toISOString(),
            });
          });
      }
    }

    const v2 = new MigratedDatabase();
    testDatabases.push(v2);
    await v2.open();
    expect(v2.tables.map((table) => table.name)).toContain('migration_probe');
    expect((await getProduct(v2, product.id))?.name).toBe('Test Multimeter');
    expect((await getSetting(v2, 'migration-check'))?.value).toBe('after');
  });
});

describe('products CRUD and indexes', () => {
  it('creates, reads, updates, trashes and restores products', async () => {
    const db = await freshDatabase();
    const created = await createProduct(
      db,
      productInput({
        id: 'product-1',
        brand: 'Acme',
        price: { amount: '19.99', currency: 'EUR' },
        rating: { value: '4.5', scale: 5, source: 'retailer' },
        ratingCount: 12,
        reviewCount: 4,
      }),
    );
    expect(created.id).toBe('product-1');
    expect(created.status).toBe('active');
    expect(created.favourite).toBe(false);
    expect(created.favouriteKey).toBe(0);
    expect(created.archivedKey).toBe(0);
    expect(created.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(created.price).toEqual({ amount: '19.99', currency: 'EUR' });

    expect((await getProduct(db, 'product-1'))?.brand).toBe('Acme');

    const updated = await updateProduct(db, 'product-1', {
      name: 'Updated Multimeter',
      favourite: true,
      archived: true,
    });
    expect(updated.name).toBe('Updated Multimeter');
    expect(updated.favouriteKey).toBe(1);
    expect(updated.archivedKey).toBe(1);

    const trashed = await trashProduct(db, 'product-1');
    expect(trashed.status).toBe('trashed');
    expect(trashed.deletedAt).toBeDefined();

    const restored = await restoreProduct(db, 'product-1');
    expect(restored.status).toBe('active');
    expect('deletedAt' in restored).toBe(false);

    await expect(updateProduct(db, 'missing', { name: 'x' })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(createProduct(db, productInput({ id: 'product-1' }))).rejects.toBeInstanceOf(
      DuplicateError,
    );
    await expect(createProduct(db, productInput({ name: '   ' }))).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it('filters products by indexed fields and folder/tag membership', async () => {
    const db = await freshDatabase();
    const first = await createProduct(
      db,
      productInput({ id: 'p1', retailer: 'amazon', name: 'A' }),
    );
    const second = await createProduct(
      db,
      productInput({ id: 'p2', retailer: 'ebay', name: 'B', favourite: true }),
    );
    const third = await createProduct(
      db,
      productInput({ id: 'p3', retailer: 'amazon', name: 'C', archived: true }),
    );

    expect((await listProducts(db)).map((p) => p.id).sort()).toEqual(['p1', 'p2', 'p3']);
    expect((await listProducts(db, { retailer: 'amazon' })).map((p) => p.id).sort()).toEqual([
      'p1',
      'p3',
    ]);
    expect((await listProducts(db, { favourite: true })).map((p) => p.id)).toEqual(['p2']);
    expect((await listProducts(db, { archived: true })).map((p) => p.id)).toEqual(['p3']);

    const folder = await createFolder(db, { name: 'Tools' });
    await addProductToFolder(db, first.id, folder.id);
    await addProductToFolder(db, third.id, folder.id);
    expect((await listProducts(db, { folderId: folder.id })).map((p) => p.id).sort()).toEqual([
      'p1',
      'p3',
    ]);

    const tag = await createTag(db, { name: 'meter' });
    await addTagToProduct(db, second.id, tag.id);
    expect((await listProducts(db, { tagId: tag.id })).map((p) => p.id)).toEqual(['p2']);
    expect(second.favourite).toBe(true);
  });

  it('finds a product by retailer identity including variant', async () => {
    const db = await freshDatabase();
    await createProduct(
      db,
      productInput({
        id: 'identity-1',
        retailer: 'amazon',
        retailerProductId: 'B0001',
        retailerVariantId: 'red',
      }),
    );
    expect((await getProductByIdentity(db, 'amazon', 'B0001', 'red'))?.id).toBe('identity-1');
    expect(await getProductByIdentity(db, 'amazon', 'B0001', 'blue')).toBeUndefined();
  });
});

describe('specifications CRUD', () => {
  it('creates, orders, updates and deletes specifications', async () => {
    const db = await freshDatabase();
    const product = await createProduct(db, productInput({ id: 'spec-product' }));
    const second = await createSpecification(db, {
      productId: product.id,
      section: 'Electrical',
      name: 'Voltage',
      value: '600',
      unit: 'V',
      displayOrder: 2,
    });
    const first = await createSpecification(db, {
      productId: product.id,
      section: 'General',
      name: 'Weight',
      value: '250',
      unit: 'g',
      displayOrder: 0,
    });
    await createSpecification(db, {
      productId: product.id,
      section: 'General',
      name: 'Length',
      value: '100',
      unit: 'mm',
      displayOrder: 1,
    });

    expect((await listSpecifications(db, product.id)).map((s) => s.name)).toEqual([
      'Weight',
      'Length',
      'Voltage',
    ]);
    const updated = await updateSpecification(db, second.id, { value: '1000' });
    expect(updated.value).toBe('1000');
    expect(await deleteSpecification(db, first.id)).toBe(true);
    expect(await deleteSpecification(db, first.id)).toBe(false);
    await expect(
      createSpecification(db, {
        productId: 'missing-product',
        section: 'x',
        name: 'y',
        value: 'z',
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('assets, deduplication and reference-safe deletion', () => {
  it('deduplicates identical original bytes and preserves exact Blob content', async () => {
    const db = await freshDatabase();
    const firstBlob = blobFrom('same-original-image');
    const first = await storeAsset(db, firstBlob, { width: 800, height: 600 });
    expect(first.deduplicated).toBe(false);
    expect(first.asset.sha256).toBe(await sha256Hex(firstBlob));
    expect(first.asset.fileSize).toBe(firstBlob.size);
    expect(first.asset.mimeType).toBe('image/png');
    expect(first.asset.width).toBe(800);

    const second = await storeAsset(db, blobFrom('same-original-image'));
    expect(second.deduplicated).toBe(true);
    expect(second.asset.id).toBe(first.asset.id);
    expect(await db.assets.count()).toBe(1);

    const stored = await getAsset(db, first.asset.id);
    expect(stored).toBeDefined();
    const restoredText = new TextDecoder().decode(await stored?.originalBlob.arrayBuffer());
    expect(restoredText).toBe('same-original-image');

    await expect(storeAsset(db, new Blob([]))).rejects.toBeInstanceOf(ValidationError);
  });

  it('enforces primary image and three-image gallery limits', async () => {
    const db = await freshDatabase();
    const product = await createProduct(db, productInput({ id: 'gallery-product' }));
    const assetIds: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const { asset } = await storeAsset(db, blobFrom(`image-${index}`));
      assetIds.push(asset.id);
      const link = await attachAssetToProduct(db, {
        productId: product.id,
        assetId: asset.id,
        type: 'image',
        fileName: `image-${index}.png`,
      });
      expect(link.isPrimary).toBe(index === 0);
    }

    const fourth = await storeAsset(db, blobFrom('image-fourth'));
    await expect(
      attachAssetToProduct(db, {
        productId: product.id,
        assetId: fourth.asset.id,
        type: 'image',
      }),
    ).rejects.toBeInstanceOf(GalleryLimitError);

    const document = await storeAsset(db, blobFrom('manual-pdf', 'application/pdf'));
    const documentLink = await attachAssetToProduct(db, {
      productId: product.id,
      assetId: document.asset.id,
      type: 'document',
      fileName: 'manual.pdf',
    });
    expect(documentLink.isPrimary).toBe(false);
    expect(documentLink.isPrimaryKey).toBe(0);

    const images = await listProductAssets(db, product.id, 'image');
    expect(images).toHaveLength(3);
    const promoted = await setPrimaryProductImage(db, product.id, images[2]!.id);
    expect(promoted.isPrimary).toBe(true);
    const afterPromotion = await listProductAssets(db, product.id, 'image');
    expect(afterPromotion.filter((image) => image.isPrimary)).toHaveLength(1);
    expect(afterPromotion.find((image) => image.id === images[0]!.id)?.isPrimary).toBe(false);

    await expect(
      attachAssetToProduct(db, {
        productId: product.id,
        assetId: assetIds[0]!,
        type: 'image',
      }),
    ).rejects.toBeInstanceOf(DuplicateError);
  });

  it('removes linked assets only when the last reference is removed', async () => {
    const db = await freshDatabase();
    const first = await createProduct(db, productInput({ id: 'ref-a' }));
    const second = await createProduct(db, productInput({ id: 'ref-b' }));
    const { asset } = await storeAsset(db, blobFrom('shared-image'));
    await setThumbnail(db, asset.id, {
      blob: blobFrom('thumb', 'image/webp'),
      width: 160,
      height: 120,
    });
    expect((await getThumbnail(db, asset.id))?.width).toBe(160);

    const linkA = await attachAssetToProduct(db, {
      productId: first.id,
      assetId: asset.id,
      type: 'image',
    });
    const linkB = await attachAssetToProduct(db, {
      productId: second.id,
      assetId: asset.id,
      type: 'image',
    });

    expect(await removeProductAsset(db, linkA.id)).toEqual({
      removed: true,
      assetRemoved: false,
    });
    expect(await getAsset(db, asset.id)).toBeDefined();
    expect(await getThumbnail(db, asset.id)).toBeDefined();

    expect(await removeProductAsset(db, linkB.id)).toEqual({
      removed: true,
      assetRemoved: true,
    });
    expect(await getAsset(db, asset.id)).toBeUndefined();
    expect(await getThumbnail(db, asset.id)).toBeUndefined();
    expect(await removeProductAsset(db, linkB.id)).toEqual({
      removed: false,
      assetRemoved: false,
    });
    expect(await deleteThumbnail(db, asset.id)).toBe(false);
  });

  it('permanently deletes a product and releases only unreferenced assets', async () => {
    const db = await freshDatabase();
    const doomed = await createProduct(db, productInput({ id: 'doomed' }));
    const survivor = await createProduct(db, productInput({ id: 'survivor' }));
    const unique = await storeAsset(db, blobFrom('unique-image'));
    const shared = await storeAsset(db, blobFrom('shared-document', 'application/pdf'));
    await setThumbnail(db, unique.asset.id, {
      blob: blobFrom('unique-thumb', 'image/webp'),
      width: 64,
      height: 64,
    });

    await attachAssetToProduct(db, {
      productId: doomed.id,
      assetId: unique.asset.id,
      type: 'image',
    });
    await attachAssetToProduct(db, {
      productId: doomed.id,
      assetId: shared.asset.id,
      type: 'document',
    });
    await attachAssetToProduct(db, {
      productId: survivor.id,
      assetId: shared.asset.id,
      type: 'document',
    });

    const folder = await createFolder(db, { name: 'To delete from' });
    const tag = await createTag(db, { name: 'temporary' });
    await addProductToFolder(db, doomed.id, folder.id);
    await addTagToProduct(db, doomed.id, tag.id);
    const note = await createNote(db, { productId: doomed.id, content: '<p>note</p>' });
    await createSpecification(db, {
      productId: doomed.id,
      section: 'General',
      name: 'Size',
      value: 'M',
    });
    const link = await linkProducts(db, doomed.id, survivor.id);

    const result = await deleteProductPermanently(db, doomed.id);
    expect(result.removedAssetIds).toEqual([unique.asset.id]);
    expect(result.retainedSharedAssetIds).toEqual([shared.asset.id]);

    expect(await getProduct(db, doomed.id)).toBeUndefined();
    expect(await getProduct(db, survivor.id)).toBeDefined();
    expect(await getAsset(db, unique.asset.id)).toBeUndefined();
    expect(await getThumbnail(db, unique.asset.id)).toBeUndefined();
    expect(await getAsset(db, shared.asset.id)).toBeDefined();
    expect(await listSpecifications(db, doomed.id)).toEqual([]);
    expect(await listNotesByProduct(db, doomed.id)).toEqual([]);
    expect(await listFoldersForProduct(db, doomed.id)).toEqual([]);
    expect(await listTagsForProduct(db, doomed.id)).toEqual([]);
    expect(await listProductLinks(db, survivor.id)).toEqual([]);
    expect(await db.notes.get(note.id)).toBeUndefined();
    expect(await db.product_links.get(link.id)).toBeUndefined();
    expect(await db.product_assets.where('productId').equals(doomed.id).count()).toBe(0);
  });
});

describe('folders, memberships and hierarchy safety', () => {
  it('creates, moves, renames and deletes folders without cycles', async () => {
    const db = await freshDatabase();
    const root = await createFolder(db, { name: 'Root' });
    const child = await createFolder(db, { parentId: root.id, name: 'Child' });
    const grandchild = await createFolder(db, { parentId: child.id, name: 'Grandchild' });
    expect((await listFolders(db)).map((folder) => folder.name)).toEqual([
      'Root',
      'Child',
      'Grandchild',
    ]);

    const renamed = await updateFolder(db, child.id, { name: 'Renamed child' });
    expect(renamed.name).toBe('Renamed child');

    await expect(updateFolder(db, root.id, { parentId: grandchild.id })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(updateFolder(db, root.id, { parentId: root.id })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(updateFolder(db, root.id, { parentId: 'missing' })).rejects.toBeInstanceOf(
      NotFoundError,
    );

    const product = await createProduct(db, productInput({ id: 'folder-product' }));
    await addProductToFolder(db, product.id, child.id);
    await expect(addProductToFolder(db, product.id, child.id)).rejects.toBeInstanceOf(
      DuplicateError,
    );
    expect((await listProducts(db, { folderId: child.id })).map((p) => p.id)).toEqual([
      'folder-product',
    ]);
    expect(await removeProductFromFolder(db, product.id, child.id)).toBe(true);
    expect(await removeProductFromFolder(db, product.id, child.id)).toBe(false);
    await addProductToFolder(db, product.id, child.id);

    const deleted = await deleteFolder(db, child.id);
    expect(deleted).toEqual({ removed: true, movedChildIds: [grandchild.id] });
    expect(await getFolder(db, child.id)).toBeUndefined();
    expect((await getFolder(db, grandchild.id))?.parentId).toBe(root.id);
    expect(await listFoldersForProduct(db, product.id)).toEqual([]);
  });

  it('moves a product to exactly one folder, replacing any previous memberships', async () => {
    const db = await freshDatabase();
    const parent = await createFolder(db, { name: 'Parent' });
    const child = await createFolder(db, { parentId: parent.id, name: 'Child' });
    const other = await createFolder(db, { name: 'Other' });
    const product = await createProduct(db, productInput({ id: 'move-product' }));
    await addProductToFolder(db, product.id, parent.id);
    await addProductToFolder(db, product.id, other.id);

    expect(await moveProductToFolder(db, product.id, child.id)).toEqual({
      moved: true,
      folderId: child.id,
    });
    expect(await db.product_folders.get([product.id, parent.id])).toBeUndefined();
    expect(await db.product_folders.get([product.id, other.id])).toBeUndefined();
    expect(await db.product_folders.get([product.id, child.id])).toBeDefined();
    expect(await db.product_folders.where('productId').equals(product.id).count()).toBe(1);
    expect((await listFoldersForProduct(db, product.id)).map((folder) => folder.id)).toEqual([
      child.id,
    ]);
    expect((await listProducts(db, { folderId: parent.id })).map((p) => p.id)).not.toContain(
      product.id,
    );
    expect((await listProducts(db, { folderId: other.id })).map((p) => p.id)).not.toContain(
      product.id,
    );
    expect((await listProducts(db, { folderId: child.id })).map((p) => p.id)).toEqual([
      product.id,
    ]);

    expect(await moveProductToFolder(db, product.id, child.id)).toEqual({
      moved: false,
      folderId: child.id,
    });
    expect(await moveProductToFolder(db, product.id, parent.id)).toEqual({
      moved: true,
      folderId: parent.id,
    });
    expect(await db.product_folders.get([product.id, child.id])).toBeUndefined();
    expect(await db.product_folders.get([product.id, parent.id])).toBeDefined();

    expect(await moveProductToFolder(db, product.id, null)).toEqual({
      moved: true,
      folderId: null,
    });
    expect(await db.product_folders.where('productId').equals(product.id).count()).toBe(0);
    expect(await moveProductToFolder(db, product.id, null)).toEqual({
      moved: false,
      folderId: null,
    });
    await expect(moveProductToFolder(db, product.id, 'missing-folder')).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe('tags and links', () => {
  it('manages tags, product tags and deletes memberships with tags', async () => {
    const db = await freshDatabase();
    const product = await createProduct(db, productInput({ id: 'tag-product' }));
    const tag = await createTag(db, { name: 'electronics', colour: '#123456' });
    await expect(createTag(db, { name: 'electronics' })).rejects.toBeInstanceOf(DuplicateError);
    await createTag(db, { name: 'tools' });
    expect((await listTags(db)).map((item) => item.name)).toEqual(['electronics', 'tools']);

    const second = await createTag(db, { name: 'second' });
    await expect(updateTag(db, second.id, { name: 'tools' })).rejects.toBeInstanceOf(
      DuplicateError,
    );

    await addTagToProduct(db, product.id, tag.id);
    await expect(addTagToProduct(db, product.id, tag.id)).rejects.toBeInstanceOf(
      DuplicateError,
    );
    expect((await listTagsForProduct(db, product.id)).map((item) => item.id)).toEqual([tag.id]);
    expect(await removeTagFromProduct(db, product.id, tag.id)).toBe(true);
    expect(await removeTagFromProduct(db, product.id, tag.id)).toBe(false);
    await addTagToProduct(db, product.id, tag.id);

    expect(await deleteTag(db, tag.id)).toBe(true);
    expect(await listTagsForProduct(db, product.id)).toEqual([]);
    expect(await deleteTag(db, tag.id)).toBe(false);
  });

  it('links products independently and rejects duplicate or self links', async () => {
    const db = await freshDatabase();
    const first = await createProduct(db, productInput({ id: 'link-a' }));
    const second = await createProduct(db, productInput({ id: 'link-b' }));

    const link = await linkProducts(db, second.id, first.id);
    expect(link.productIdA < link.productIdB).toBe(true);
    expect(link.relationshipType).toBe('same_product');
    expect((await listProductLinks(db, first.id)).map((item) => item.id)).toEqual([link.id]);
    expect((await listProductLinks(db, second.id)).map((item) => item.id)).toEqual([link.id]);

    await expect(linkProducts(db, first.id, second.id)).rejects.toBeInstanceOf(DuplicateError);
    await expect(linkProducts(db, first.id, first.id)).rejects.toBeInstanceOf(ValidationError);
    await expect(linkProducts(db, first.id, 'missing')).rejects.toBeInstanceOf(NotFoundError);
    expect(await deleteProductLink(db, link.id)).toBe(true);
    expect(await deleteProductLink(db, link.id)).toBe(false);
  });
});

describe('notes', () => {
  it('creates, updates, lists and deletes notes', async () => {
    const db = await freshDatabase();
    const product = await createProduct(db, productInput({ id: 'note-product' }));
    const note = await createNote(db, {
      productId: product.id,
      content: '<p>Remember this variant.</p>',
    });
    expect(note.format).toBe('html');
    expect(note.content).toContain('Remember');

    const updated = await updateNote(db, note.id, { content: 'Plain update', format: 'plain' });
    expect(updated.content).toBe('Plain update');
    expect(updated.format).toBe('plain');
    expect((await listNotesByProduct(db, product.id)).map((item) => item.id)).toEqual([note.id]);

    await expect(createNote(db, { productId: 'missing', content: 'x' })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(await deleteNote(db, note.id)).toBe(true);
    expect(await deleteNote(db, note.id)).toBe(false);
  });
});

describe('import jobs, settings and metadata', () => {
  it('persists import job CRUD and validates status/folder', async () => {
    const db = await freshDatabase();
    const folder = await createFolder(db, { name: 'Imports' });
    const job = await createImportJob(db, {
      retailer: 'amazon',
      sourceType: 'wishlist',
      destinationFolderId: folder.id,
      queue: [{ url: 'https://example.test/item/1' }],
    });
    expect(job.status).toBe('pending');
    expect(job.counts).toEqual({
      discovered: 0,
      processed: 0,
      succeeded: 0,
      failed: 0,
      skipped: 0,
    });

    const updated = await updateImportJob(db, job.id, {
      status: 'running',
      counts: { discovered: 2, processed: 1, succeeded: 1 },
    });
    expect(updated.status).toBe('running');
    expect(updated.counts.discovered).toBe(2);
    expect(updated.counts.succeeded).toBe(1);
    expect((await listImportJobs(db, 'running')).map((item) => item.id)).toEqual([job.id]);

    await expect(
      updateImportJob(db, job.id, { status: 'invalid' as never }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createImportJob(db, { sourceType: 'cart', destinationFolderId: 'missing' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('updates settings and metadata', async () => {
    const db = await freshDatabase();
    const setting = await setSetting(db, 'custom', { nested: [1, 2, 3] });
    expect(setting.value).toEqual({ nested: [1, 2, 3] });
    expect((await getSetting(db, 'custom'))?.value).toEqual({ nested: [1, 2, 3] });

    const backupAt = new Date().toISOString();
    const updated = await updateMetadata(db, {
      lastBackupAt: backupAt,
      migrationStatus: 'ok',
    });
    expect(updated.lastBackupAt).toBe(backupAt);
    expect((await getMetadata(db))?.libraryId).toBe(updated.libraryId);
  });

  it('cleans up orphaned blobs, thumbnails and broken relationship rows', async () => {
    const db = await freshDatabase();
    const now = '2026-01-01T00:00:00.000Z';
    const product = await createProduct(db, productInput());
    const keepAsset = await storeAsset(db, blobFrom('keep'));
    await setThumbnail(db, keepAsset.asset.id, {
      blob: blobFrom('keep-thumb', 'image/webp'),
      width: 32,
      height: 32,
    });
    await attachAssetToProduct(db, {
      productId: product.id,
      assetId: keepAsset.asset.id,
      type: 'image',
    });
    const orphanAsset = await storeAsset(db, blobFrom('orphan'));
    await setThumbnail(db, orphanAsset.asset.id, {
      blob: blobFrom('orphan-thumb', 'image/webp'),
      width: 32,
      height: 32,
    });
    await db.thumbnails.put({
      assetId: 'missing-asset',
      width: 16,
      height: 16,
      mimeType: 'image/webp',
      blob: blobFrom('ghost-thumb', 'image/webp'),
    });
    await db.product_assets.add({
      id: 'broken-link-1',
      productId: product.id,
      assetId: 'missing-asset',
      type: 'image',
      isPrimary: false,
      isPrimaryKey: 0,
      displayOrder: 1,
      capturedAt: now,
    });
    await db.product_assets.add({
      id: 'broken-link-2',
      productId: 'missing-product',
      assetId: keepAsset.asset.id,
      type: 'image',
      isPrimary: false,
      isPrimaryKey: 0,
      displayOrder: 2,
      capturedAt: now,
    });
    await db.specifications.add({
      id: 'orphan-spec',
      productId: 'missing-product',
      section: 'General',
      name: 'Size',
      value: 'L',
      displayOrder: 0,
    });
    await db.notes.add({
      id: 'orphan-note',
      productId: 'missing-product',
      content: 'orphan',
      format: 'plain',
      createdAt: now,
      updatedAt: now,
    });
    await db.product_folders.add({
      productId: 'missing-product',
      folderId: 'missing-folder',
      addedAt: now,
    });
    await db.product_tags.add({ productId: 'missing-product', tagId: 'missing-tag' });
    await db.product_links.add({
      id: 'orphan-link',
      productIdA: product.id,
      productIdB: 'missing-product',
      relationshipType: 'same_product',
      createdAt: now,
    });

    const result = await cleanupOrphanedData(db);
    expect(result).toEqual({
      removedAssets: 1,
      removedThumbnails: 2,
      removedProductAssetLinks: 2,
      removedMetadataRecords: 5,
    });
    expect(await getAsset(db, keepAsset.asset.id)).toBeDefined();
    expect(await getThumbnail(db, keepAsset.asset.id)).toBeDefined();
    expect(await getAsset(db, orphanAsset.asset.id)).toBeUndefined();
    expect(await getThumbnail(db, orphanAsset.asset.id)).toBeUndefined();
    expect(await db.thumbnails.get('missing-asset')).toBeUndefined();
    expect(await db.product_assets.get('broken-link-1')).toBeUndefined();
    expect(await db.product_assets.get('broken-link-2')).toBeUndefined();
    expect(await db.specifications.get('orphan-spec')).toBeUndefined();
    expect(await db.notes.get('orphan-note')).toBeUndefined();
    expect(await db.product_folders.count()).toBe(0);
    expect(await db.product_tags.count()).toBe(0);
    expect(await db.product_links.count()).toBe(0);
    expect(await getProduct(db, product.id)).toBeDefined();

    expect(await cleanupOrphanedData(db)).toEqual({
      removedAssets: 0,
      removedThumbnails: 0,
      removedProductAssetLinks: 0,
      removedMetadataRecords: 0,
    });
  });

  it('measures exact library file bytes with active and trashed breakdown', async () => {
    const db = await freshDatabase();
    const active = await createProduct(db, productInput({ id: 'active-product' }));
    const trashed = await createProduct(db, productInput({ id: 'trashed-product' }));
    await trashProduct(db, trashed.id);
    const activeAsset = await db.assets.add({
      id: 'active-asset',
      sha256: 'a'.repeat(64),
      mimeType: 'image/png',
      fileSize: 100,
      originalBlob: new Blob([new Uint8Array(100)], { type: 'image/png' }),
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const trashedAsset = await db.assets.add({
      id: 'trashed-asset',
      sha256: 'b'.repeat(64),
      mimeType: 'image/png',
      fileSize: 200,
      originalBlob: new Blob([new Uint8Array(200)], { type: 'image/png' }),
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    expect(activeAsset).toBeDefined();
    expect(trashedAsset).toBeDefined();
    await db.thumbnails.put({
      assetId: 'active-asset',
      width: 16,
      height: 16,
      mimeType: 'image/webp',
      blob: new Blob([new Uint8Array(10)], { type: 'image/webp' }),
    });
    await db.thumbnails.put({
      assetId: 'trashed-asset',
      width: 16,
      height: 16,
      mimeType: 'image/webp',
      blob: new Blob([new Uint8Array(20)], { type: 'image/webp' }),
    });
    await attachAssetToProduct(db, {
      productId: active.id,
      assetId: 'active-asset',
      type: 'image',
    });
    await attachAssetToProduct(db, {
      productId: trashed.id,
      assetId: 'trashed-asset',
      type: 'image',
    });

    expect(await measureLibraryStorage(db)).toEqual({
      originalBytes: 300,
      thumbnailBytes: 30,
      totalBytes: 330,
      activeBytes: 110,
      trashBytes: 220,
      orphanBytes: 0,
      fileCount: 2,
      linkedFileCount: 2,
      thumbnailCount: 2,
    });
  });

  it('counts linked product files separately from unique deduplicated assets', async () => {
    const db = await freshDatabase();
    const first = await createProduct(db, productInput({ id: 'linked-first' }));
    const second = await createProduct(db, productInput({ id: 'linked-second' }));
    const shared = await storeAsset(db, blobFrom('shared-image'));
    await setThumbnail(db, shared.asset.id, {
      blob: blobFrom('shared-thumb', 'image/webp'),
      width: 32,
      height: 32,
    });
    await attachAssetToProduct(db, {
      productId: first.id,
      assetId: shared.asset.id,
      type: 'image',
    });
    await attachAssetToProduct(db, {
      productId: second.id,
      assetId: shared.asset.id,
      type: 'image',
    });

    const stats = await measureLibraryStorage(db);
    expect(stats.fileCount).toBe(1);
    expect(stats.linkedFileCount).toBe(2);
    expect(stats.thumbnailCount).toBe(1);
  });
});
