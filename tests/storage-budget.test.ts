import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Dexie from 'dexie';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_STORAGE_BUDGET_BYTES,
  GIBIBYTE,
  STORAGE_BUDGET_SETTING_KEY,
  StorageBudgetError,
  UNLIMITED_STORAGE_BUDGET_BYTES,
  assertNewStorageWriteAllowed,
  assertWithinStorageBudget,
  createProduct,
  getSetting,
  getStorageBudgetBytes,
  measureLibraryFileBytes,
  openDatabase,
  setSetting,
  storeAsset,
  attachAssetToProduct,
  type CustodariumDatabase,
} from '../src/database';
import { normalizeCandidate } from '../src/capture/normalize';
import { saveCapturedProduct } from '../src/capture/save';
import { createEmptyCandidate, type ExtractedCandidate } from '../src/capture/types';
import type { FetchedAsset } from '../src/capture/fetch-asset';
import { buildLibraryArchiveBlob } from '../src/archive/export';
import { importLibraryArchive } from '../src/archive/import';
import { SETTINGS_PATH } from '../src/archive/format';
import { sha256Hex } from '../src/utils/hash';

const databases: CustodariumDatabase[] = [];
let counter = 0;

async function freshDatabase(): Promise<CustodariumDatabase> {
  counter += 1;
  const db = await openDatabase('1.0.0-test', `custodarium-storage-budget-${counter}`);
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

function candidateWith(
  sourceUrl: string,
  imageUrl: string,
): ExtractedCandidate {
  const base = createEmptyCandidate(sourceUrl, 'Budget Test Product');
  return normalizeCandidate({
    ...base,
    name: 'Budget Test Product',
    retailer: 'example.test',
    retailerProductId: sourceUrl.split('/').pop() ?? sourceUrl,
    images: [{ url: imageUrl, alt: 'Product image', source: 'visible-dom' }],
    documents: [],
  });
}

function fixedFetchAsset(
  bytes: (url: string, kind: 'image' | 'document') => Uint8Array,
): (url: string, options: { kind: 'image' | 'document' }) => Promise<FetchedAsset> {
  return async (url, options) => {
    const payload = bytes(url, options.kind);
    return {
      blob: new Blob([payload as unknown as BlobPart], {
        type: options.kind === 'image' ? 'image/png' : 'application/pdf',
      }),
      mimeType: options.kind === 'image' ? 'image/png' : 'application/pdf',
      byteLength: payload.byteLength,
      fileName: url.split('/').pop() ?? 'file',
      finalUrl: url,
    };
  };
}

async function rebuildArchiveWithSettings(
  blob: Blob,
  mutate: (settings: Array<Record<string, unknown>>) => void,
): Promise<Blob> {
  const files: Record<string, Uint8Array> = {};
  for (const [path, bytes] of Object.entries(
    unzipSync(new Uint8Array(await blob.arrayBuffer())),
  )) {
    files[path] = bytes.slice();
  }
  const settings = JSON.parse(strFromU8(files[SETTINGS_PATH]!)) as Array<
    Record<string, unknown>
  >;
  mutate(settings);
  files[SETTINGS_PATH] = strToU8(`${JSON.stringify(settings, null, 2)}\n`);
  const checksums: Record<string, string> = {};
  for (const [path, bytes] of Object.entries(files)) {
    if (path.endsWith('/') || path === 'integrity/checksums.json') continue;
    checksums[path] = await sha256Hex(bytes);
  }
  files['integrity/checksums.json'] = strToU8(
    `${JSON.stringify({ algorithm: 'SHA-256', checksums }, null, 2)}\n`,
  );
  return new Blob([zipSync(files, { level: 6 })], { type: 'application/zip' });
}

describe('configurable storage budget', () => {
  it('seeds the 1 GiB default and reads valid settings with safe fallbacks', async () => {
    const db = await freshDatabase();
    expect(DEFAULT_STORAGE_BUDGET_BYTES).toBe(GIBIBYTE);
    expect((await getSetting(db, STORAGE_BUDGET_SETTING_KEY))?.value).toBe(GIBIBYTE);
    expect(await getStorageBudgetBytes(db)).toBe(GIBIBYTE);

    await setSetting(db, STORAGE_BUDGET_SETTING_KEY, 5 * GIBIBYTE);
    expect(await getStorageBudgetBytes(db)).toBe(5 * GIBIBYTE);
    await setSetting(db, STORAGE_BUDGET_SETTING_KEY, UNLIMITED_STORAGE_BUDGET_BYTES);
    expect(await getStorageBudgetBytes(db)).toBe(UNLIMITED_STORAGE_BUDGET_BYTES);
    await setSetting(db, STORAGE_BUDGET_SETTING_KEY, -1);
    expect(await getStorageBudgetBytes(db)).toBe(DEFAULT_STORAGE_BUDGET_BYTES);
    await setSetting(db, STORAGE_BUDGET_SETTING_KEY, 1.5);
    expect(await getStorageBudgetBytes(db)).toBe(DEFAULT_STORAGE_BUDGET_BYTES);
  });

  it('blocks at the limit and when projected bytes exceed the budget, but allows unlimited', () => {
    expect(() =>
      assertWithinStorageBudget({
        usedBytes: 5 * GIBIBYTE,
        budgetBytes: UNLIMITED_STORAGE_BUDGET_BYTES,
        additionalBytes: GIBIBYTE,
      }),
    ).not.toThrow();
    expect(() =>
      assertWithinStorageBudget({
        usedBytes: 90,
        budgetBytes: 100,
        additionalBytes: 10,
      }),
    ).not.toThrow();
    expect(() =>
      assertWithinStorageBudget({
        usedBytes: 90,
        budgetBytes: 100,
        additionalBytes: 11,
      }),
    ).toThrow(StorageBudgetError);
    expect(() =>
      assertWithinStorageBudget({
        usedBytes: 100,
        budgetBytes: 100,
        additionalBytes: 0,
      }),
    ).toThrow(StorageBudgetError);
    expect(() =>
      assertWithinStorageBudget({
        usedBytes: 100,
        budgetBytes: 100,
        additionalBytes: 0,
        blockAtLimit: false,
      }),
    ).not.toThrow();

    try {
      assertWithinStorageBudget({
        usedBytes: 90,
        budgetBytes: 100,
        additionalBytes: 20,
      });
      throw new Error('Expected budget error');
    } catch (error) {
      expect(error).toBeInstanceOf(StorageBudgetError);
      const message = (error as Error).message;
      expect(message).toContain('Increase the storage limit');
      expect(message).toContain('delete files');
      expect(message).toContain('Existing data was not changed');
    }
  });

  it('blocks capture before writing any files or products and keeps existing data usable', async () => {
    const db = await freshDatabase();
    const thumb = new Blob(['12345678'], { type: 'image/webp' });
    const candidate = candidateWith(
      'https://shop.example.test/p/budget-1',
      'https://cdn.example.test/budget-1.png',
    );
    const fetchAsset = fixedFetchAsset(() => new Uint8Array(64).fill(7));
    const thumbGenerator = async () => ({
      blob: thumb,
      width: 120,
      height: 90,
      mimeType: 'image/webp',
    });

    await setSetting(db, STORAGE_BUDGET_SETTING_KEY, 70);
    await expect(
      saveCapturedProduct(db, candidate, {
        selectedImageUrls: [candidate.images[0]!.url],
        primaryImageUrl: candidate.images[0]!.url,
        selectedDocumentUrls: [],
        fetchAsset,
        generateThumbnailImpl: thumbGenerator,
      }),
    ).rejects.toBeInstanceOf(StorageBudgetError);
    expect(await db.products.count()).toBe(0);
    expect(await db.assets.count()).toBe(0);
    expect(await db.thumbnails.count()).toBe(0);
    expect(await measureLibraryFileBytes(db)).toBe(0);

    await setSetting(db, STORAGE_BUDGET_SETTING_KEY, 72);
    const saved = await saveCapturedProduct(db, candidate, {
      selectedImageUrls: [candidate.images[0]!.url],
      primaryImageUrl: candidate.images[0]!.url,
      selectedDocumentUrls: [],
      fetchAsset,
      generateThumbnailImpl: thumbGenerator,
    });
    expect(saved.imageCount).toBe(1);
    expect(await measureLibraryFileBytes(db)).toBe(72);
    expect(await db.thumbnails.count()).toBe(1);

    // Lowering the budget below current usage only warns; existing data stays readable/exportable.
    await setSetting(db, STORAGE_BUDGET_SETTING_KEY, 50);
    await expect(assertNewStorageWriteAllowed(db)).rejects.toBeInstanceOf(
      StorageBudgetError,
    );
    const secondCandidate = candidateWith(
      'https://shop.example.test/p/budget-2',
      'https://cdn.example.test/budget-2.png',
    );
    await expect(
      saveCapturedProduct(db, secondCandidate, {
        selectedImageUrls: [secondCandidate.images[0]!.url],
        primaryImageUrl: secondCandidate.images[0]!.url,
        selectedDocumentUrls: [],
        fetchAsset,
        generateThumbnailImpl: thumbGenerator,
      }),
    ).rejects.toBeInstanceOf(StorageBudgetError);
    expect(await db.products.count()).toBe(1);
    expect(await db.assets.count()).toBe(1);

    const archive = await buildLibraryArchiveBlob(db, {
      applicationVersion: '1.0.0-test',
    });
    expect(archive.result.manifest.contents.products).toBe(1);
    expect(archive.result.manifest.contents.assets).toBe(1);

    // Raising the limit allows new saves again.
    await setSetting(db, STORAGE_BUDGET_SETTING_KEY, 1024);
    const thirdCandidate = candidateWith(
      'https://shop.example.test/p/budget-3',
      'https://cdn.example.test/budget-3.png',
    );
    const savedAgain = await saveCapturedProduct(db, thirdCandidate, {
      selectedImageUrls: [thirdCandidate.images[0]!.url],
      primaryImageUrl: thirdCandidate.images[0]!.url,
      selectedDocumentUrls: [],
      fetchAsset,
      generateThumbnailImpl: thumbGenerator,
    });
    expect(savedAgain.imageCount).toBe(1);
    expect(await db.products.count()).toBe(2);
  });

  it('does not double-count deduplicated files but still blocks metadata-only saves at the limit', async () => {
    const db = await freshDatabase();
    const sharedBytes = new Uint8Array(64).fill(3);
    const fetchAsset = fixedFetchAsset(() => sharedBytes);
    const first = candidateWith(
      'https://shop.example.test/p/dedupe-1',
      'https://cdn.example.test/dedupe-1.png',
    );
    const second = candidateWith(
      'https://shop.example.test/p/dedupe-2',
      'https://cdn.example.test/dedupe-2.png',
    );
    await setSetting(db, STORAGE_BUDGET_SETTING_KEY, 100);
    await saveCapturedProduct(db, first, {
      selectedImageUrls: [first.images[0]!.url],
      primaryImageUrl: first.images[0]!.url,
      selectedDocumentUrls: [],
      fetchAsset,
    });
    expect(await measureLibraryFileBytes(db)).toBe(64);
    const reused = await saveCapturedProduct(db, second, {
      selectedImageUrls: [second.images[0]!.url],
      primaryImageUrl: second.images[0]!.url,
      selectedDocumentUrls: [],
      fetchAsset,
    });
    expect(reused.deduplicatedAssetCount).toBe(1);
    expect(await db.assets.count()).toBe(1);
    expect(await measureLibraryFileBytes(db)).toBe(64);

    await setSetting(db, STORAGE_BUDGET_SETTING_KEY, 64);
    const metadataOnly = candidateWith(
      'https://shop.example.test/p/dedupe-3',
      'https://cdn.example.test/dedupe-3.png',
    );
    await expect(
      saveCapturedProduct(db, metadataOnly, {
        selectedImageUrls: [],
        selectedDocumentUrls: [],
        fetchAsset,
      }),
    ).rejects.toBeInstanceOf(StorageBudgetError);
    expect(await db.products.count()).toBe(2);
  });

  it('blocks snapshots that would exceed the budget without partially saving them', async () => {
    const db = await freshDatabase();
    const candidate = candidateWith(
      'https://shop.example.test/p/snapshot-budget',
      'https://cdn.example.test/snapshot-budget.png',
    );
    await setSetting(db, STORAGE_BUDGET_SETTING_KEY, 10);
    await expect(
      saveCapturedProduct(db, candidate, {
        selectedImageUrls: [],
        selectedDocumentUrls: [],
        snapshotHtml: '<html><body>too-large snapshot</body></html>',
        fetchAsset: fixedFetchAsset(() => new Uint8Array(1)),
      }),
    ).rejects.toBeInstanceOf(StorageBudgetError);
    expect(await db.products.count()).toBe(0);
    expect(await db.assets.count()).toBe(0);
  });

  it('preserves and validates the budget across full archive export/import and blocks oversized imports', async () => {
    const source = await freshDatabase();
    const product = await createProduct(source, {
      id: 'budget-product',
      name: 'Budget archive product',
      retailer: 'example',
      sourceUrl: 'https://example.test/budget-product',
    });
    const stored = await storeAsset(
      source,
      new Blob([new Uint8Array(100).fill(9)], { type: 'application/pdf' }),
      { mimeType: 'application/pdf' },
    );
    await attachAssetToProduct(source, {
      productId: product.id,
      assetId: stored.asset.id,
      type: 'document',
      fileName: 'budget.pdf',
    });
    await setSetting(source, STORAGE_BUDGET_SETTING_KEY, 5 * GIBIBYTE);
    const { blob: archive, result } = await buildLibraryArchiveBlob(source, {
      applicationVersion: '1.0.0-test',
    });
    const archiveBytes = new Uint8Array(await archive.arrayBuffer());
    const files = unzipSync(archiveBytes);
    const exportedSettings = JSON.parse(strFromU8(files[SETTINGS_PATH]!)) as Array<{
      key: string;
      value: unknown;
    }>;
    expect(
      exportedSettings.find((setting) => setting.key === STORAGE_BUDGET_SETTING_KEY)
        ?.value,
    ).toBe(5 * GIBIBYTE);

    const replaceTarget = await freshDatabase();
    await importLibraryArchive(replaceTarget, archive, { mode: 'replace' });
    expect(await getStorageBudgetBytes(replaceTarget)).toBe(5 * GIBIBYTE);
    expect(result.manifest.contents.settings).toBeGreaterThan(0);

    const mergeTarget = await freshDatabase();
    await setSetting(mergeTarget, STORAGE_BUDGET_SETTING_KEY, 2 * GIBIBYTE);
    await importLibraryArchive(mergeTarget, archive, { mode: 'merge' });
    expect(await getStorageBudgetBytes(mergeTarget)).toBe(2 * GIBIBYTE);

    const sampleArchive = readFileSync(
      resolve(
        process.cwd(),
        'tests',
        'fixtures',
        'archive',
        'sample-library.custodarium',
      ),
    );
    const legacyTarget = await freshDatabase();
    await setSetting(legacyTarget, STORAGE_BUDGET_SETTING_KEY, 3 * GIBIBYTE);
    await importLibraryArchive(
      legacyTarget,
      new Blob([sampleArchive], { type: 'application/zip' }),
      { mode: 'replace' },
    );
    expect(await getStorageBudgetBytes(legacyTarget)).toBe(3 * GIBIBYTE);

    const invalidValueArchive = await rebuildArchiveWithSettings(archive, (settings) => {
      const entry = settings.find(
        (setting) => setting.key === STORAGE_BUDGET_SETTING_KEY,
      );
      if (entry) entry.value = -5;
    });
    await expect(
      importLibraryArchive(await freshDatabase(), invalidValueArchive, {
        mode: 'replace',
      }),
    ).rejects.toThrow(/storageBudgetBytes|non-negative safe integer/);

    const blockedMergeTarget = await freshDatabase();
    await setSetting(blockedMergeTarget, STORAGE_BUDGET_SETTING_KEY, 50);
    await expect(
      importLibraryArchive(blockedMergeTarget, archive, { mode: 'merge' }),
    ).rejects.toBeInstanceOf(StorageBudgetError);
    expect(await blockedMergeTarget.products.count()).toBe(0);
    expect(await blockedMergeTarget.assets.count()).toBe(0);
    expect(await getStorageBudgetBytes(blockedMergeTarget)).toBe(50);

    await setSetting(blockedMergeTarget, STORAGE_BUDGET_SETTING_KEY, 200);
    const merged = await importLibraryArchive(blockedMergeTarget, archive, {
      mode: 'merge',
    });
    expect(merged.counts.productsAdded).toBe(1);
    expect(await blockedMergeTarget.assets.count()).toBe(1);
  });

  it('blocks replace import when the archive bytes exceed its own budget and leaves the library intact', async () => {
    const source = await freshDatabase();
    const product = await createProduct(source, {
      id: 'over-budget-source',
      name: 'Over budget source product',
      retailer: 'example',
      sourceUrl: 'https://example.test/over-budget-source',
    });
    const stored = await storeAsset(
      source,
      new Blob([new Uint8Array(100).fill(4)], { type: 'application/pdf' }),
      { mimeType: 'application/pdf' },
    );
    await attachAssetToProduct(source, {
      productId: product.id,
      assetId: stored.asset.id,
      type: 'document',
      fileName: 'over.pdf',
    });
    // Existing library can lower the budget and still export.
    await setSetting(source, STORAGE_BUDGET_SETTING_KEY, 50);
    const { blob } = await buildLibraryArchiveBlob(source, {
      applicationVersion: '1.0.0-test',
    });

    const target = await freshDatabase();
    await createProduct(target, {
      id: 'keep-me',
      name: 'Keep me',
      retailer: 'example',
      sourceUrl: 'https://example.test/keep-me',
    });
    await expect(importLibraryArchive(target, blob, { mode: 'replace' })).rejects.toBeInstanceOf(
      StorageBudgetError,
    );
    expect(await target.products.get('keep-me')).toBeDefined();
    expect(await target.products.count()).toBe(1);
  });
});
