import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addProductToFolder,
  addTagToProduct,
  attachAssetToProduct,
  createFolder,
  createNote,
  createProduct,
  createSpecification,
  createTag,
  linkProducts,
  listProductAssets,
  listSpecifications,
  openDatabase,
  storeAsset,
  type CustodariumDatabase,
} from '../src/database';
import { createEmptyCandidate, type ExtractedCandidate } from '../src/capture/types';
import { saveCapturedProduct } from '../src/capture/save';
import { applyRevisitChanges, buildRevisitDiff } from '../src/revisit';

const databases: CustodariumDatabase[] = [];
let counter = 0;

async function freshDatabase(): Promise<CustodariumDatabase> {
  counter += 1;
  const db = await openDatabase('0.9.0-test', `custodarium-revisit-test-${counter}`);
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

function candidate(overrides: Partial<ExtractedCandidate> = {}): ExtractedCandidate {
  return {
    ...createEmptyCandidate('https://shop.example.test/p/drill?colour=red', 'Drill'),
    retailer: 'shop.example.test',
    name: 'Cordless Drill',
    description: 'Updated description',
    brand: 'Acme',
    manufacturer: 'Acme Works',
    model: 'D-100',
    partNumber: 'MPN-100',
    sku: 'SKU-100',
    retailerProductId: 'PID-100',
    retailerVariantId: 'red',
    priceAmount: '129.90',
    priceCurrency: 'EUR',
    seller: 'New seller',
    availability: 'instock',
    ratingValue: '4.6',
    ratingScale: '5',
    ratingCount: '123',
    reviewCount: '12',
    selectedVariation: { colour: 'Red', size: 'L' },
    identifiers: { ean: '999', upc: 'U1' },
    sources: { ratingValue: 'json-ld' },
    specifications: [
      { section: 'Battery', name: 'Voltage', value: '18', unit: 'V' },
      { section: 'Dimensions', name: 'Weight', value: '1', unit: '' },
    ],
    ...overrides,
  };
}

async function seedProduct(db: CustodariumDatabase) {
  const product = await createProduct(db, {
    id: 'product-1',
    name: 'Old Drill',
    description: 'Original description',
    brand: 'Acme',
    manufacturer: 'Acme Works',
    model: 'D-100',
    partNumber: 'MPN-100',
    sku: 'SKU-100',
    retailer: 'shop.example.test',
    sourceUrl: 'https://shop.example.test/p/drill?colour=red',
    canonicalUrl: 'https://shop.example.test/p/drill',
    seller: 'Old seller',
    availability: 'instock',
    retailerProductId: 'PID-100',
    retailerVariantId: 'red',
    price: { amount: '99.00', currency: 'EUR', discountAmount: '5.00' },
    shipping: { amount: '5.00', currency: 'EUR' },
    rating: { value: '4.0', scale: 5, source: 'old-source' },
    ratingCount: 10,
    reviewCount: 2,
    identifiers: { asin: 'A1', ean: '123' },
    selectedVariation: { colour: 'Red' },
  });
  const voltage = await createSpecification(db, {
    id: 'spec-voltage',
    productId: product.id,
    section: 'Battery',
    name: 'Voltage',
    value: '12',
    unit: 'V',
    displayOrder: 0,
  });
  const weight = await createSpecification(db, {
    id: 'spec-weight',
    productId: product.id,
    section: 'Dimensions',
    name: 'Weight',
    value: '1',
    unit: 'kg',
    displayOrder: 1,
  });
  const colour = await createSpecification(db, {
    id: 'spec-colour',
    productId: product.id,
    section: 'General',
    name: 'Colour',
    value: 'Red',
    displayOrder: 2,
  });
  return { product, voltage, weight, colour };
}

describe('revisit diff', () => {
  it('proposes only present changed values and never clears known data', async () => {
    const db = await freshDatabase();
    const { product, colour, weight } = await seedProduct(db);
    const specs = await listSpecifications(db, product.id);
    const diff = buildRevisitDiff(
      product,
      specs,
      candidate({
        name: 'Old Drill',
        description: 'Updated description',
        brand: '',
        manufacturer: '',
        shippingAmount: '',
        shippingCurrency: '',
        reviewCount: '',
        sourceUrl: product.sourceUrl,
        canonicalUrl: product.canonicalUrl,
        identifiers: { ean: '999', upc: 'U1' },
        selectedVariation: { colour: 'Red', size: 'L' },
        specifications: [
          { section: 'battery', name: 'VOLTAGE', value: '18', unit: 'V' },
          { section: 'Dimensions', name: 'Weight', value: '1', unit: '' },
          { section: 'Motor', name: 'Type', value: 'Brushless' },
        ],
      }),
    );

    const fieldChanges = diff.changes.filter((change) => change.kind === 'field');
    const fields = fieldChanges.map((change) => (change.kind === 'field' ? change.field : ''));
    expect(fields).not.toContain('name');
    expect(fields).not.toContain('brand');
    expect(fields).not.toContain('manufacturer');
    expect(fields).not.toContain('shipping');
    expect(fields).not.toContain('reviewCount');
    expect(fields).toEqual(
      expect.arrayContaining([
        'description',
        'seller',
        'price',
        'rating',
        'ratingCount',
        'identifiers',
        'selectedVariation',
      ]),
    );

    const priceChange = fieldChanges.find(
      (change) => change.kind === 'field' && change.field === 'price',
    );
    expect(priceChange?.kind === 'field' ? priceChange.patch.price : undefined).toEqual({
      amount: '129.90',
      currency: 'EUR',
      discountAmount: '5.00',
    });
    const identifiersChange = fieldChanges.find(
      (change) => change.kind === 'field' && change.field === 'identifiers',
    );
    expect(
      identifiersChange?.kind === 'field'
        ? identifiersChange.patch.identifiers
        : undefined,
    ).toEqual({ asin: 'A1', ean: '999', upc: 'U1' });
    const variationChange = fieldChanges.find(
      (change) => change.kind === 'field' && change.field === 'selectedVariation',
    );
    expect(
      variationChange?.kind === 'field'
        ? variationChange.patch.selectedVariation
        : undefined,
    ).toEqual({ colour: 'Red', size: 'L' });

    const voltageChange = diff.changes.find((change) => change.id === 'spec-update:spec-voltage');
    expect(voltageChange?.kind).toBe('spec-update');
    if (voltageChange?.kind === 'spec-update') {
      expect(voltageChange.specId).toBe('spec-voltage');
      expect(voltageChange.value).toBe('18');
      expect(voltageChange.newDisplay).toBe('18 V');
      expect(voltageChange.oldDisplay).toBe('12 V');
    }
    expect(diff.changes.some((change) => change.id === 'spec-add:motor|type')).toBe(true);
    expect(diff.changes.some((change) => change.kind === 'spec-update' && change.specId === weight.id)).toBe(
      false,
    );
    expect(diff.changes.some((change) => change.kind === 'spec-update' && change.specId === colour.id)).toBe(
      false,
    );

    const same = buildRevisitDiff(product, specs, {
      ...candidate({
        name: product.name,
        description: product.description ?? '',
        brand: product.brand ?? '',
        manufacturer: product.manufacturer ?? '',
        model: product.model ?? '',
        partNumber: product.partNumber ?? '',
        sku: product.sku ?? '',
        seller: product.seller ?? '',
        availability: product.availability ?? '',
        priceAmount: '99.00',
        priceCurrency: 'EUR',
        shippingAmount: '5.00',
        shippingCurrency: 'EUR',
        ratingValue: '4.0',
        ratingScale: '5',
        ratingCount: '10',
        reviewCount: '2',
        retailerProductId: 'PID-100',
        retailerVariantId: 'red',
        identifiers: { asin: 'A1', ean: '123' },
        selectedVariation: { colour: 'Red' },
        sources: { ratingValue: 'old-source' },
        specifications: [
          { section: 'Battery', name: 'Voltage', value: '12', unit: 'V' },
          { section: 'Dimensions', name: 'Weight', value: '1', unit: 'kg' },
        ],
      }),
      sourceUrl: product.sourceUrl,
      canonicalUrl: product.canonicalUrl ?? '',
    });
    expect(same.hasChanges).toBe(false);
  });
});

describe('apply revisit changes', () => {
  it('applies only selected safe changes and preserves notes, folders, tags, links and assets', async () => {
    const db = await freshDatabase();
    const { product, voltage, colour } = await seedProduct(db);
    const other = await createProduct(db, {
      id: 'product-2',
      name: 'Other product',
      retailer: 'other.test',
      sourceUrl: 'https://other.test/p/1',
    });
    const storedImage = await storeAsset(
      db,
      new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }),
      { mimeType: 'image/png', width: 10, height: 10 },
    );
    const imageLink = await attachAssetToProduct(db, {
      productId: product.id,
      assetId: storedImage.asset.id,
      type: 'image',
      fileName: 'drill.png',
      isPrimary: true,
    });
    const note = await createNote(db, {
      productId: product.id,
      content: '<p>My personal note</p>',
      format: 'html',
    });
    const folder = await createFolder(db, { name: 'Tools' });
    await addProductToFolder(db, product.id, folder.id);
    const tag = await createTag(db, { name: 'woodworking' });
    await addTagToProduct(db, product.id, tag.id);
    const link = await linkProducts(db, product.id, other.id);

    const specs = await listSpecifications(db, product.id);
    const diff = buildRevisitDiff(
      product,
      specs,
      candidate({
        sku: 'SKU-NEW',
        specifications: [
          { section: 'Battery', name: 'Voltage', value: '18', unit: 'V' },
          { section: 'Dimensions', name: 'Weight', value: '1', unit: '' },
          { section: 'Motor', name: 'Type', value: 'Brushless' },
        ],
      }),
    );
    const selected = diff.changes.filter(
      (change) =>
        change.id === 'field:name' ||
        change.id === 'field:description' ||
        change.id === 'field:seller' ||
        change.id === 'field:price' ||
        change.id === 'field:rating' ||
        change.id === 'field:ratingCount' ||
        change.id === 'field:identifiers' ||
        change.id === 'field:selectedVariation' ||
        change.id === 'spec-update:spec-voltage' ||
        change.id === 'spec-add:motor|type',
    );
    expect(selected.length).toBeGreaterThanOrEqual(5);

    // Apply only name + specification update first.
    const partialIds = new Set(['field:name', 'spec-update:spec-voltage']);
    const partial = await applyRevisitChanges(
      db,
      product.id,
      selected.filter((change) => partialIds.has(change.id)),
    );
    expect(partial.appliedCount).toBe(2);
    expect(partial.snapshotSaved).toBe(false);

    let updated = await db.products.get(product.id);
    expect(updated?.name).toBe('Cordless Drill');
    expect(updated?.description).toBe('Original description');
    expect(updated?.price?.amount).toBe('99.00');
    expect(updated?.shipping).toEqual({ amount: '5.00', currency: 'EUR' });
    expect(updated?.brand).toBe('Acme');
    expect(updated?.rating?.source).toBe('old-source');
    expect(updated?.lastVerifiedAt).toBeTruthy();

    const updatedSpecs = await listSpecifications(db, product.id);
    expect(updatedSpecs.find((spec) => spec.id === voltage.id)?.value).toBe('18');
    expect(updatedSpecs.some((spec) => spec.name === 'Type')).toBe(false);
    expect(updatedSpecs.find((spec) => spec.id === colour.id)?.value).toBe('Red');

    expect(await db.notes.get(note.id)).toBeDefined();
    expect(await db.product_folders.get([product.id, folder.id])).toBeDefined();
    expect(await db.product_tags.get([product.id, tag.id])).toBeDefined();
    expect(await db.product_links.get(link.id)).toBeDefined();
    expect(await db.assets.get(storedImage.asset.id)).toBeDefined();
    expect(await db.product_assets.get(imageLink.id)).toBeDefined();

    // Splice in a tampered protected-field patch; only allowlisted fields may apply.
    const tamperedChange = {
      id: 'field:tampered',
      kind: 'field' as const,
      field: 'name' as const,
      label: 'Tampered',
      oldDisplay: 'Old',
      newDisplay: 'New',
      patch: {
        status: 'trashed' as const,
        favourite: true,
        archived: true,
        name: 'Approved New Name',
      },
    };
    const rest = selected.filter((change) => !partialIds.has(change.id));
    const result = await applyRevisitChanges(
      db,
      product.id,
      [...rest, tamperedChange],
      {
        snapshotHtml: '<article><h2>Snapshot</h2><p>Inert snapshot</p></article>',
        snapshotSourceUrl: 'https://shop.example.test/p/drill?colour=red',
      },
    );
    expect(result.appliedCount).toBeGreaterThanOrEqual(4);
    expect(result.snapshotSaved).toBe(true);
    expect(result.addedSpecificationIds).toHaveLength(1);
    updated = await db.products.get(product.id);
    expect(updated?.status).toBe('active');
    expect(updated?.favourite).toBe(false);
    expect(updated?.archived).toBe(false);
    expect(updated?.name).toBe('Approved New Name');
    expect(updated?.price?.amount).toBe('129.90');
    expect(updated?.shipping).toEqual({ amount: '5.00', currency: 'EUR' });
    expect(updated?.rating).toEqual({ value: '4.6', scale: 5, source: 'json-ld' });
    expect(updated?.ratingCount).toBe(123);
    expect(updated?.identifiers).toEqual({ asin: 'A1', ean: '999', upc: 'U1' });
    expect(updated?.selectedVariation).toEqual({ colour: 'Red', size: 'L' });

    const allSpecs = await listSpecifications(db, product.id);
    expect(allSpecs.some((spec) => spec.name === 'Type' && spec.value === 'Brushless')).toBe(true);
    expect(allSpecs.some((spec) => spec.id === colour.id)).toBe(true);

    const snapshotLinks = await listProductAssets(db, product.id, 'snapshot');
    expect(snapshotLinks).toHaveLength(1);
    expect(snapshotLinks[0]?.fileName).toMatch(/^snapshot-.*\.html$/);
    const snapshotAsset = await db.assets.get(snapshotLinks[0]!.assetId);
    expect(snapshotAsset?.mimeType).toBe('text/html');
    expect(await snapshotAsset?.originalBlob.text()).toBe(
      '<article><h2>Snapshot</h2><p>Inert snapshot</p></article>',
    );
    expect(await db.assets.get(storedImage.asset.id)).toBeDefined();
    expect(await db.notes.get(note.id)).toBeDefined();
    expect(await db.product_folders.get([product.id, folder.id])).toBeDefined();
    expect(await db.product_tags.get([product.id, tag.id])).toBeDefined();
    expect(await db.product_links.get(link.id)).toBeDefined();
  });

  it('is a no-op with no changes and saves snapshots with new captures', async () => {
    const db = await freshDatabase();
    const { product } = await seedProduct(db);
    const noop = await applyRevisitChanges(db, product.id, []);
    expect(noop.appliedCount).toBe(0);
    expect(noop.product.updatedAt).toBe(product.updatedAt);

    const saved = await saveCapturedProduct(
      db,
      {
        ...createEmptyCandidate('https://shop.example.test/p/new-product', 'New'),
        retailer: 'shop.example.test',
        name: 'New Snapshot Product',
        retailerProductId: 'PID-NEW',
        sku: 'SKU-NEW',
      },
      {
        selectedImageUrls: [],
        selectedDocumentUrls: [],
        snapshotHtml: '<article><h2>Captured page</h2><p>Safe text</p></article>',
      },
    );
    expect(saved.snapshotSaved).toBe(true);
    expect(saved.product.name).toBe('New Snapshot Product');
    const links = await listProductAssets(db, saved.product.id, 'snapshot');
    expect(links).toHaveLength(1);
    const asset = await db.assets.get(links[0]!.assetId);
    expect(asset?.mimeType).toBe('text/html');
    expect(await asset?.originalBlob.text()).toContain('<h2>Captured page</h2>');

    const tooLarge = await saveCapturedProduct(
      db,
      {
        ...createEmptyCandidate('https://shop.example.test/p/too-large', 'Large'),
        retailer: 'shop.example.test',
        name: 'Large Snapshot Product',
        retailerProductId: 'PID-LARGE',
        sku: 'SKU-LARGE',
      },
      {
        selectedImageUrls: [],
        selectedDocumentUrls: [],
        snapshotHtml: 'x'.repeat(250_001),
      },
    );
    expect(tooLarge.snapshotSaved).toBe(false);
    expect(tooLarge.snapshotError).toContain('maximum');
    expect(tooLarge.product.name).toBe('Large Snapshot Product');
  });
});
