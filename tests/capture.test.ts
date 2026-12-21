import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CustodariumDatabase,
  createFolder,
  getThumbnail,
  listProductAssets,
  listProducts,
  listSpecifications,
  openDatabase,
  type ProductRecord,
} from '../src/database';
import {
  findDuplicateProduct,
  isDuplicateProduct,
} from '../src/capture/duplicates';
import {
  AssetFetchError,
  CaptureValidationError,
  DuplicateProductError,
  AssetFetchAggregateError,
} from '../src/capture/errors';
import { fetchOriginalAsset, MAX_ASSET_BYTES, type FetchedAsset } from '../src/capture/fetch-asset';
import {
  candidateToProductInput,
  computeCompleteness,
  normalizeCandidate,
} from '../src/capture/normalize';
import { originPatternsForUrls } from '../src/capture/origins';
import {
  saveCapturedProduct,
  selectedMediaUrls,
  validateSelection,
} from '../src/capture/save';
import { createEmptyCandidate, type ExtractedCandidate } from '../src/capture/types';

const testDatabases: CustodariumDatabase[] = [];
let counter = 0;

async function freshDatabase(): Promise<CustodariumDatabase> {
  counter += 1;
  const db = await openDatabase('0.2.0-test', `custodarium-capture-test-${counter}`);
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

function sampleCandidate(overrides: Partial<ExtractedCandidate> = {}): ExtractedCandidate {
  return {
    ...createEmptyCandidate('https://shop.example.test/p/drill?color=red', 'Drill'),
    name: 'Cordless Drill',
    description: 'Compact drill',
    brand: 'Acme',
    manufacturer: 'Acme Works',
    model: 'D-100',
    partNumber: 'MPN-100',
    sku: 'SKU-100',
    retailerProductId: 'PID-100',
    retailerVariantId: 'red',
    identifiers: { gtin13: '4006381333931' },
    priceAmount: '129.90',
    priceCurrency: 'EUR',
    seller: 'Acme Store',
    availability: 'instock',
    ratingValue: '4.6',
    ratingScale: '5',
    ratingCount: '123',
    reviewCount: '12',
    selectedVariation: { color: 'red' },
    images: [
      { url: 'https://cdn.example.test/img/main.png', alt: 'Main', source: 'json-ld' },
      { url: 'https://cdn2.example.test/img/side.png', alt: 'Side', source: 'open-graph' },
      { url: 'https://cdn.example.test/img/detail.png', alt: 'Detail', source: 'visible-dom' },
    ],
    documents: [
      { url: 'https://docs.example.test/manual.pdf', label: 'Manual', source: 'visible-dom' },
      { url: 'https://docs.example.test/specs.pdf', label: 'Specs', source: 'visible-dom' },
    ],
    sources: { name: 'json-ld', primaryImage: 'json-ld' },
    ...overrides,
  };
}

describe('capture normalization and completeness', () => {
  it('normalizes values and rejects missing or inconsistent fields', () => {
    const normalized = normalizeCandidate(
      sampleCandidate({
        name: '  Cordless   Drill  ',
        priceAmount: '129,90',
        priceCurrency: 'eur',
        selectedVariation: { color: ' red ', empty: '  ' },
        identifiers: { gtin13: '4006381333931', blank: '' },
      }),
    );
    expect(normalized.name).toBe('Cordless Drill');
    expect(normalized.priceAmount).toBe('129.90');
    expect(normalized.priceCurrency).toBe('EUR');
    expect(normalized.selectedVariation).toEqual({ color: 'red' });
    expect(normalized.identifiers).toEqual({ gtin13: '4006381333931' });

    expect(() => normalizeCandidate(sampleCandidate({ name: '   ' }))).toThrow(
      CaptureValidationError,
    );
    expect(() =>
      normalizeCandidate(sampleCandidate({ sourceUrl: 'javascript:alert(1)' })),
    ).toThrow(CaptureValidationError);
    // Missing/invalid currency or amount leaves price absent instead of failing capture/import.
    const missingCurrency = normalizeCandidate(
      sampleCandidate({ priceAmount: '10', priceCurrency: '' }),
    );
    expect(missingCurrency.priceAmount).toBe('');
    expect(missingCurrency.priceCurrency).toBe('');
    const invalidPrice = normalizeCandidate(
      sampleCandidate({ priceAmount: 'ten', priceCurrency: 'EUR' }),
    );
    expect(invalidPrice.priceAmount).toBe('');
    expect(invalidPrice.priceCurrency).toBe('');
    const invalidShipping = normalizeCandidate(
      sampleCandidate({ shippingAmount: '5', shippingCurrency: '' }),
    );
    expect(invalidShipping.shippingAmount).toBe('');
    expect(invalidShipping.shippingCurrency).toBe('');
  });

  it('maps to product input without inventing absent fields', () => {
    const input = candidateToProductInput(sampleCandidate(), 1, 0);
    expect(input.name).toBe('Cordless Drill');
    expect(input.price).toEqual({ amount: '129.90', currency: 'EUR' });
    expect(input.rating).toEqual({ value: '4.6', scale: 5, source: 'capture' });
    expect(input.ratingCount).toBe(123);
    expect(input.selectedVariation).toEqual({ color: 'red' });
    expect(input.completeness?.missingFields).not.toContain('primaryImage');

    const sparse = normalizeCandidate(
      sampleCandidate({
        description: '',
        brand: '',
        manufacturer: '',
        model: '',
        partNumber: '',
        sku: '',
        priceAmount: '',
        priceCurrency: '',
        seller: '',
        availability: '',
        selectedVariation: {},
        identifiers: {},
        ratingValue: '',
        ratingScale: '',
        ratingCount: '',
        reviewCount: '',
      }),
    );
    const sparseInput = candidateToProductInput(sparse, 0, 0);
    expect(sparseInput.description).toBeUndefined();
    expect(sparseInput.price).toBeUndefined();
    expect(sparseInput.rating).toBeUndefined();
    expect(sparseInput.completeness?.missingFields).toEqual(
      expect.arrayContaining([
        'description',
        'brand',
        'price',
        'selectedVariation',
        'primaryImage',
      ]),
    );
    expect(sparseInput.completeness?.score).toBeLessThan(1);
    expect(
      computeCompleteness(
        {
          name: 'Cordless Drill',
          brand: 'Acme',
          manufacturer: 'Acme Works',
          model: 'D-100',
          partNumber: 'MPN-100',
          sku: 'SKU-100',
          description: 'x',
          seller: 'y',
          availability: 'z',
          price: { amount: '1', currency: 'EUR' },
          selectedVariation: { size: 'm' },
        },
        true,
      ).missingFields,
    ).toEqual([]);
  });
});

describe('duplicate detection', () => {
  it('detects same identity/variation but keeps variants independent', async () => {
    const db = await freshDatabase();
    const input = candidateToProductInput(sampleCandidate(), 0, 0);
    const now = new Date().toISOString();
    const existing: ProductRecord = {
      ...(input as ProductRecord),
      id: 'existing-product',
      name: 'Existing Drill',
      status: 'active',
      favourite: false,
      favouriteKey: 0,
      archived: false,
      archivedKey: 0,
      capturedAt: now,
      updatedAt: now,
    };
    await db.products.add(existing);

    const candidate = sampleCandidate();
    expect(isDuplicateProduct(existing, candidate)).toBe(true);
    expect((await findDuplicateProduct(db, candidate))?.id).toBe('existing-product');

    expect(
      isDuplicateProduct(existing, sampleCandidate({ retailerVariantId: 'blue', selectedVariation: { color: 'blue' } })),
    ).toBe(false);
    expect(
      isDuplicateProduct(existing, sampleCandidate({ retailer: 'other.example.test' })),
    ).toBe(false);
    expect(
      isDuplicateProduct(
        existing,
        sampleCandidate({
          retailerProductId: '',
          sku: '',
          canonicalUrl: 'https://shop.example.test/p/other',
          sourceUrl: 'https://shop.example.test/p/other',
        }),
      ),
    ).toBe(false);

    const urlOnly = candidateToProductInput(
      sampleCandidate({
        retailerProductId: '',
        sku: '',
        canonicalUrl: 'https://shop.example.test/p/url-only',
        sourceUrl: 'https://shop.example.test/p/url-only',
      }),
      0,
      0,
    );
    const urlRecord: ProductRecord = {
      ...existing,
      ...(urlOnly as ProductRecord),
      id: 'url-product',
    };
    expect(
      isDuplicateProduct(
        urlRecord,
        sampleCandidate({
          retailerProductId: '',
          sku: '',
          canonicalUrl: 'https://shop.example.test/p/url-only',
          sourceUrl: 'https://shop.example.test/p/url-only',
        }),
      ),
    ).toBe(true);
  });
});

describe('media permissions and asset fetching', () => {
  it('derives narrow http(s) origin patterns only', () => {
    expect(
      originPatternsForUrls([
        'https://cdn.example.test/a.jpg',
        'https://cdn.example.test/b.jpg',
        'http://cdn.example.test/c.pdf',
        'https://user:pass@secret.example.test/d.jpg',
        'javascript:alert(1)',
        'file:///etc/passwd',
        'not a url',
      ]),
    ).toEqual(['http://cdn.example.test/*', 'https://cdn.example.test/*']);
  });

  it('fetches original bytes with mime/type validation and bounded size', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/missing')) {
        return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain' } });
      }
      if (url.endsWith('/network')) throw new TypeError('network down');
      if (url.endsWith('/html')) {
        return new Response('<html></html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
      }
      if (url.endsWith('/svg')) {
        return new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } });
      }
      if (url.endsWith('/large')) {
        const big = new Uint8Array(MAX_ASSET_BYTES + 1);
        return new Response(big, { headers: { 'content-type': 'image/png' } });
      }
      if (url.endsWith('/bigstream')) {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(16));
            controller.enqueue(new Uint8Array(16));
            controller.close();
          },
        });
        return new Response(stream, { headers: { 'content-type': 'image/png' } });
      }
      return new Response(bytes, { headers: { 'content-type': 'image/png; charset=binary' } });
    };

    const result = await fetchOriginalAsset('https://cdn.example.test/path/main.png?x=1', {
      kind: 'image',
      fetchImpl,
    });
    expect(result.mimeType).toBe('image/png');
    expect(result.byteLength).toBe(5);
    expect(result.fileName).toBe('main.png');
    expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(bytes);

    await expect(
      fetchOriginalAsset('https://cdn.example.test/missing', { kind: 'image', fetchImpl }),
    ).rejects.toMatchObject({ name: 'AssetFetchError', url: 'https://cdn.example.test/missing' });
    await expect(
      fetchOriginalAsset('https://cdn.example.test/network', { kind: 'image', fetchImpl }),
    ).rejects.toBeInstanceOf(AssetFetchError);
    await expect(
      fetchOriginalAsset('https://cdn.example.test/html', { kind: 'document', fetchImpl }),
    ).rejects.toThrow(/Unsupported media type/);
    await expect(
      fetchOriginalAsset('https://cdn.example.test/svg', { kind: 'image', fetchImpl }),
    ).rejects.toThrow(/Unsupported media type/);
    await expect(
      fetchOriginalAsset('https://cdn.example.test/image.png', { kind: 'document', fetchImpl }),
    ).rejects.toThrow(/supported document type/);
    await expect(
      fetchOriginalAsset('https://cdn.example.test/large', { kind: 'image', fetchImpl }),
    ).rejects.toThrow(/larger than|exceeds/);
    await expect(
      fetchOriginalAsset('https://cdn.example.test/bigstream', {
        kind: 'image',
        fetchImpl,
        maxBytes: 20,
      }),
    ).rejects.toThrow(/exceeds/);
    await expect(
      fetchOriginalAsset('https://cdn.example.test/file.png', { kind: 'image', fetchImpl }),
    ).resolves.toBeDefined();
    await expect(
      fetchOriginalAsset('file:///local/image.png', { kind: 'image', fetchImpl }),
    ).rejects.toThrow(/http\(s\)/);
  });
});

describe('capture selection and saving', () => {
  function fakeFetchAsset(overrides: Record<string, FetchedAsset | Error> = {}) {
    return async (url: string, options: { kind: 'image' | 'document' }): Promise<FetchedAsset> => {
      if (url in overrides) {
        const value = overrides[url];
        if (value instanceof Error) throw value;
        if (value) return value;
      }
      const payload = new TextEncoder().encode(
        `${options.kind}:${url.split('/').pop() ?? 'file'}`,
      );
      return {
        blob: new Blob([payload], {
          type: options.kind === 'image' ? 'image/png' : 'application/pdf',
        }),
        mimeType: options.kind === 'image' ? 'image/png' : 'application/pdf',
        byteLength: payload.byteLength,
        fileName: url.split('/').pop() ?? options.kind,
        finalUrl: url,
      };
    };
  }

  it('validates the one-primary and maximum-three gallery selection', () => {
    const candidate = sampleCandidate({
      images: [
        ...sampleCandidate().images,
        { url: 'https://cdn.example.test/img/fourth.png', alt: '', source: 'manual' },
      ],
    });
    expect(
      validateSelection(candidate, {
        selectedImageUrls: candidate.images.slice(0, 3).map((image) => image.url),
        primaryImageUrl: candidate.images[1]?.url,
        selectedDocumentUrls: [candidate.documents[0]!.url],
      }),
    ).toEqual({
      imageUrls: candidate.images.slice(0, 3).map((image) => image.url),
      primaryImageUrl: candidate.images[1]?.url,
      documentUrls: [candidate.documents[0]!.url],
    });
    expect(() =>
      validateSelection(candidate, {
        selectedImageUrls: candidate.images.map((image) => image.url),
        selectedDocumentUrls: [],
      }),
    ).toThrow(CaptureValidationError);
    expect(() =>
      validateSelection(candidate, {
        selectedImageUrls: [candidate.images[0]!.url],
        primaryImageUrl: candidate.images[1]!.url,
        selectedDocumentUrls: [],
      }),
    ).toThrow(/primary image/);
    expect(() =>
      validateSelection(candidate, {
        selectedImageUrls: [],
        selectedDocumentUrls: ['https://evil.example.test/not-a-candidate.pdf'],
      }),
    ).toThrow(/not a valid candidate/);
    expect(
      selectedMediaUrls(candidate, {
        selectedImageUrls: [candidate.images[0]!.url],
        selectedDocumentUrls: [candidate.documents[0]!.url],
      }),
    ).toEqual([candidate.images[0]!.url, candidate.documents[0]!.url]);
  });

  it('saves product, selected original images and separate documents locally', async () => {
    const db = await freshDatabase();
    const candidate = sampleCandidate();
    const selection = {
      selectedImageUrls: [candidate.images[1]!.url, candidate.images[0]!.url],
      primaryImageUrl: candidate.images[1]!.url,
      selectedDocumentUrls: [candidate.documents[0]!.url],
    };
    const result = await saveCapturedProduct(db, candidate, {
      ...selection,
      fetchAsset: fakeFetchAsset(),
    });

    expect(result.imageCount).toBe(2);
    expect(result.documentCount).toBe(1);
    expect(result.product.name).toBe('Cordless Drill');
    expect(result.product.price).toEqual({ amount: '129.90', currency: 'EUR' });
    expect(result.product.selectedVariation).toEqual({ color: 'red' });
    expect(result.product.retailerProductId).toBe('PID-100');
    expect(result.product.completeness?.missingFields).not.toContain('primaryImage');

    const images = await listProductAssets(db, result.product.id, 'image');
    expect(images).toHaveLength(2);
    expect(images.filter((link) => link.isPrimary)).toHaveLength(1);
    expect(images.find((link) => link.isPrimary)?.assetId).toBeDefined();
    expect(images[0]?.isPrimary).toBe(true);
    expect(images[0]?.displayOrder).toBe(0);
    expect(images[1]?.displayOrder).toBe(1);
    const primaryAsset = await db.assets.get(images[0]!.assetId);
    expect(new TextDecoder().decode(await primaryAsset?.originalBlob.arrayBuffer())).toBe(
      'image:side.png',
    );

    const documents = await listProductAssets(db, result.product.id, 'document');
    expect(documents).toHaveLength(1);
    expect(documents[0]?.isPrimary).toBe(false);
    const documentAsset = await db.assets.get(documents[0]!.assetId);
    expect(new TextDecoder().decode(await documentAsset?.originalBlob.arrayBuffer())).toBe(
      'document:manual.pdf',
    );

    expect(await db.assets.count()).toBe(3);
    await expect(
      saveCapturedProduct(db, candidate, { ...selection, fetchAsset: fakeFetchAsset() }),
    ).rejects.toBeInstanceOf(DuplicateProductError);
    expect(await db.products.count()).toBe(1);
  });

  it('deduplicates identical original media across products without merging records', async () => {
    const db = await freshDatabase();
    const sharedBlob = new TextEncoder().encode('identical-image-bytes');
    const fetchAsset = async (url: string, options: { kind: 'image' | 'document' }): Promise<FetchedAsset> => {
      const payload =
        options.kind === 'image' && url.endsWith('main.png')
          ? sharedBlob
          : new TextEncoder().encode(`${options.kind}:${url}`);
      return {
        blob: new Blob([payload], { type: options.kind === 'image' ? 'image/png' : 'application/pdf' }),
        mimeType: options.kind === 'image' ? 'image/png' : 'application/pdf',
        byteLength: payload.byteLength,
        fileName: url.split('/').pop() ?? 'file',
        finalUrl: url,
      };
    };

    const first = await saveCapturedProduct(db, sampleCandidate(), {
      selectedImageUrls: ['https://cdn.example.test/img/main.png'],
      primaryImageUrl: 'https://cdn.example.test/img/main.png',
      selectedDocumentUrls: [],
      fetchAsset,
    });
    const secondCandidate = sampleCandidate({
      name: 'Second Drill',
      retailerProductId: 'PID-200',
      sku: 'SKU-200',
      sourceUrl: 'https://shop.example.test/p/drill-2',
      canonicalUrl: 'https://shop.example.test/p/drill-2',
    });
    const second = await saveCapturedProduct(db, secondCandidate, {
      selectedImageUrls: ['https://cdn.example.test/img/main.png'],
      primaryImageUrl: 'https://cdn.example.test/img/main.png',
      selectedDocumentUrls: [],
      fetchAsset,
    });

    expect(second.deduplicatedAssetCount).toBe(1);
    expect(await db.assets.count()).toBe(1);
    expect(await db.products.count()).toBe(2);
    const links = await db.product_assets.toArray();
    expect(links.map((link) => link.productId).sort()).toEqual(
      [first.product.id, second.product.id].sort(),
    );
  });

  it('aborts without partial writes when a selected media item fails', async () => {
    const db = await freshDatabase();
    const candidate = sampleCandidate();
    const fetchAsset = fakeFetchAsset({
      'https://cdn2.example.test/img/side.png': new AssetFetchError(
        'https://cdn2.example.test/img/side.png',
        'image',
        'Server responded with HTTP 404.',
      ),
    });
    await expect(
      saveCapturedProduct(db, candidate, {
        selectedImageUrls: candidate.images.map((image) => image.url),
        primaryImageUrl: candidate.images[0]!.url,
        selectedDocumentUrls: [candidate.documents[0]!.url],
        fetchAsset,
      }),
    ).rejects.toBeInstanceOf(AssetFetchAggregateError);

    expect(await db.products.count()).toBe(0);
    expect(await db.assets.count()).toBe(0);
    expect(await db.product_assets.count()).toBe(0);
  });

  it('sanitises and saves extracted specifications with the product', async () => {
    const normalized = normalizeCandidate(
      sampleCandidate({
        specifications: [
          { section: '  Technical  ', name: ' Weight ', value: ' 141 ', unit: ' g ' },
          { section: '', name: 'Battery Life', value: '70 Days' },
          { section: 'Technical', name: '   ', value: 'ignored' },
        ],
      }),
    );
    expect(normalized.specifications).toEqual([
      { section: 'Technical', name: 'Weight', value: '141', unit: 'g' },
      { section: 'Specifications', name: 'Battery Life', value: '70 Days', unit: undefined },
    ]);

    const db = await freshDatabase();
    const result = await saveCapturedProduct(
      db,
      sampleCandidate({
        specifications: [
          { section: 'Technical details', name: 'Weight', value: '141 g' },
          { section: 'Additional details', name: 'ASIN', value: 'B0PARENT01' },
        ],
      }),
      {
        selectedImageUrls: [],
        selectedDocumentUrls: [],
        fetchAsset: fakeFetchAsset(),
      },
    );
    expect(result.specificationCount).toBe(2);
    const stored = await listSpecifications(db, result.product.id);
    expect(stored.map((spec) => `${spec.section}:${spec.name}=${spec.value}`)).toEqual([
      'Technical details:Weight=141 g',
      'Additional details:ASIN=B0PARENT01',
    ]);

    const duplicate = await saveCapturedProduct(
      db,
      sampleCandidate({
        retailerProductId: 'PID-300',
        sku: 'SKU-300',
        sourceUrl: 'https://shop.example.test/p/other',
        canonicalUrl: 'https://shop.example.test/p/other',
      }),
      { selectedImageUrls: [], selectedDocumentUrls: [], fetchAsset: fakeFetchAsset() },
    );
    expect(await listSpecifications(db, duplicate.product.id)).toEqual([]);
  });

  it('saves into a destination folder and stores image thumbnails before the transaction', async () => {
    const db = await freshDatabase();
    const folder = await createFolder(db, { name: 'Tools' });
    const candidate = sampleCandidate();
    const thumbBlob = new Blob(['thumb-bytes'], { type: 'image/webp' });
    const result = await saveCapturedProduct(db, candidate, {
      selectedImageUrls: [candidate.images[0]!.url, candidate.images[1]!.url],
      primaryImageUrl: candidate.images[0]!.url,
      selectedDocumentUrls: [candidate.documents[0]!.url],
      destinationFolderId: folder.id,
      fetchAsset: fakeFetchAsset(),
      generateThumbnailImpl: async () => ({
        blob: thumbBlob,
        width: 120,
        height: 90,
        mimeType: 'image/webp',
      }),
    });

    expect(result.folderId).toBe(folder.id);
    expect(await db.product_folders.get([result.product.id, folder.id])).toBeDefined();
    expect((await listProducts(db, { folderId: folder.id })).map((p) => p.id)).toEqual([
      result.product.id,
    ]);

    const images = await listProductAssets(db, result.product.id, 'image');
    expect(images).toHaveLength(2);
    for (const image of images) {
      const thumbnail = await getThumbnail(db, image.assetId);
      expect(thumbnail).toBeDefined();
      expect(thumbnail?.width).toBe(120);
      expect(thumbnail?.height).toBe(90);
      expect(thumbnail?.mimeType).toBe('image/webp');
      expect(thumbnail?.blob.size).toBe(thumbBlob.size);
    }
    const documents = await listProductAssets(db, result.product.id, 'document');
    expect(await getThumbnail(db, documents[0]!.assetId)).toBeUndefined();

    const countBefore = await db.products.count();
    await expect(
      saveCapturedProduct(
        db,
        sampleCandidate({
          retailerProductId: 'PID-INVALID-FOLDER',
          sku: 'SKU-INVALID-FOLDER',
          sourceUrl: 'https://shop.example.test/p/invalid-folder',
          canonicalUrl: 'https://shop.example.test/p/invalid-folder',
        }),
        {
          selectedImageUrls: [],
          selectedDocumentUrls: [],
          destinationFolderId: 'missing-folder',
          fetchAsset: fakeFetchAsset(),
        },
      ),
    ).rejects.toThrow(/Folder not found/);
    expect(await db.products.count()).toBe(countBefore);
  });

  it('allows metadata-only capture when no media is selected', async () => {
    const db = await freshDatabase();
    const result = await saveCapturedProduct(db, sampleCandidate(), {
      selectedImageUrls: [],
      selectedDocumentUrls: [],
      fetchAsset: fakeFetchAsset(),
    });
    expect(result.imageCount).toBe(0);
    expect(result.documentCount).toBe(0);
    expect(result.product.completeness?.missingFields).toContain('primaryImage');
    expect((await listProductAssets(db, result.product.id)).length).toBe(0);
  });

  it('does not overwrite an existing record on a duplicate save', async () => {
    const db = await freshDatabase();
    const candidate = sampleCandidate();
    const first = await saveCapturedProduct(db, candidate, {
      selectedImageUrls: [],
      selectedDocumentUrls: [],
      fetchAsset: fakeFetchAsset(),
    });
    const changed = sampleCandidate({ name: 'Renamed Drill Attempt', priceAmount: '1.00' });
    await expect(
      saveCapturedProduct(db, changed, {
        selectedImageUrls: [],
        selectedDocumentUrls: [],
        fetchAsset: fakeFetchAsset(),
      }),
    ).rejects.toBeInstanceOf(DuplicateProductError);
    const stored = await db.products.get(first.product.id);
    expect(stored?.name).toBe('Cordless Drill');
    expect(stored?.price?.amount).toBe('129.90');
  });
});
