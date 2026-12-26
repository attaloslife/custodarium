import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Dexie from 'dexie';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CustodariumDatabase,
  addProductToFolder,
  attachAssetToProduct,
  createFolder,
  createNote,
  createProduct,
  createSpecification,
  linkProducts,
  openDatabase,
  setSetting,
  storeAsset,
} from '../src/database';
import { buildLibraryArchiveBlob } from '../src/archive/export';
import { importLibraryArchive } from '../src/archive/import';
import {
  ARCHIVE_DATA_PATHS,
  CHECKSUMS_PATH,
  MANIFEST_PATH,
} from '../src/archive/format';
import { readZipArchive } from '../src/archive/zip-reader';
import { sha256Hex } from '../src/utils/hash';

const SAMPLE_ARCHIVE = join(
  process.cwd(),
  'tests',
  'fixtures',
  'archive',
  'sample-library.custodarium',
);

function detectBsdtar(): string | null {
  for (const candidate of ['bsdtar', 'tar']) {
    try {
      const version = execFileSync(candidate, ['--version'], { encoding: 'utf8' });
      if (version.toLowerCase().includes('bsdtar')) return candidate;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

const BSDTAR = detectBsdtar();

const databases: CustodariumDatabase[] = [];
let counter = 0;

async function freshDatabase(): Promise<CustodariumDatabase> {
  counter += 1;
  const db = await openDatabase('0.7.0-test', `custodarium-archive-interop-${counter}`);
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

async function seedInteropLibrary(db: CustodariumDatabase) {
  await setSetting(db, 'theme', 'dark');
  const folder = await createFolder(db, { id: 'interop-folder', name: 'Interop' });
  const product = await createProduct(db, {
    id: 'interop-product',
    name: 'Interop Multimeter',
    retailer: 'amazon',
    retailerProductId: 'INTEROP-1',
    sourceUrl: 'https://www.amazon.example/dp/INTEROP-1',
    price: { amount: '19.99', currency: 'EUR' },
    favourite: true,
  });
  const second = await createProduct(db, {
    id: 'interop-product-2',
    name: 'Interop Probe',
    retailer: 'ebay',
    retailerProductId: 'INTEROP-EBAY-1',
    sourceUrl: 'https://www.ebay.example/itm/INTEROP-EBAY-1',
  });
  await addProductToFolder(db, product.id, folder.id);
  await createSpecification(db, {
    productId: product.id,
    section: 'General',
    name: 'Length',
    value: '10',
    unit: 'cm',
  });
  await createNote(db, {
    productId: product.id,
    format: 'plain',
    content: 'Interoperability note',
  });
  await linkProducts(db, product.id, second.id, 'same_product');
  const imageBytes = new TextEncoder().encode('interop-original-image-bytes');
  const image = await storeAsset(
    db,
    new Blob([imageBytes], { type: 'image/png' }),
    { mimeType: 'image/png', width: 100, height: 80 },
  );
  await attachAssetToProduct(db, {
    productId: product.id,
    assetId: image.asset.id,
    type: 'image',
    isPrimary: true,
    fileName: 'interop.png',
  });
  const documentBytes = new TextEncoder().encode('%PDF-1.4 interop document');
  const document = await storeAsset(
    db,
    new Blob([documentBytes], { type: 'application/pdf' }),
    { mimeType: 'application/pdf' },
  );
  await attachAssetToProduct(db, {
    productId: second.id,
    assetId: document.asset.id,
    type: 'document',
    fileName: 'interop.pdf',
  });
  return { product, second, image, document, imageBytes, documentBytes };
}

const TOP_LEVEL_ARCHIVE_PATHS = [
  'manifest.json',
  'README.txt',
  'data',
  'settings',
  'integrity',
  'assets',
];

describe('portable archive interoperability', () => {
  it('imports the checked-in synthetic sample archive losslessly', async () => {
    const bytes = readFileSync(SAMPLE_ARCHIVE);
    const target = await freshDatabase();
    const result = await importLibraryArchive(
      target,
      new Blob([bytes], { type: 'application/zip' }),
      { mode: 'replace', applicationVersion: '0.7.0-test' },
    );
    expect(result.archiveType).toBe('full');
    expect(result.counts.productsAdded).toBe(2);
    expect(result.counts.foldersAdded).toBe(2);
    expect(result.counts.assetsAdded).toBe(2);
    expect(await target.products.count()).toBe(2);
    expect((await target.products.get('11111111-1111-4111-8111-111111111111'))?.name).toBe(
      'Sample Precision Multimeter',
    );
    const second = await target.products.get('22222222-2222-4222-8222-222222222222');
    expect(second?.archived).toBe(true);
    const folder = await target.folders.get('55555555-5555-4555-8555-555555555555');
    expect(folder?.parentId).toBe('44444444-4444-4444-8444-444444444444');
    expect(await target.product_links.count()).toBe(1);
    expect((await target.notes.toCollection().first())?.content).toBe(
      'Synthetic sample note for interoperability testing.',
    );
    expect((await target.settings.get('theme'))?.value).toBe('dark');
    expect((await target.metadata.toCollection().first())?.libraryId).toBe(
      'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    );

    const image = await target.assets.get('66666666-6666-4666-8666-666666666666');
    expect(image).toBeDefined();
    const expectedImageSha = await sha256Hex(
      new Blob([
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          'base64',
        ),
      ]),
    );
    expect(image?.sha256).toBe(expectedImageSha);
    expect(image?.fileSize).toBe(image?.originalBlob.size);
    expect(image?.width).toBe(1);
    expect(image?.height).toBe(1);
    const document = await target.assets.get('77777777-7777-4777-8777-777777777777');
    expect(await document!.originalBlob.text()).toContain('%PDF-1.4');
  });

  it('exports an archive that independent fflate extraction can read', async () => {
    const source = await freshDatabase();
    await seedInteropLibrary(source);
    const { blob } = await buildLibraryArchiveBlob(source, {
      applicationVersion: '0.7.0-test',
    });
    const zip = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const manifest = JSON.parse(strFromU8(zip[MANIFEST_PATH]!)) as {
      format: string;
      contents: { products: number; assets: number };
    };
    expect(manifest.format).toBe('custodarium');
    expect(manifest.contents.products).toBe(2);
    expect(manifest.contents.assets).toBe(2);
    expect(strFromU8(zip['README.txt']!)).toContain('Custodarium portable archive');
    const checksums = JSON.parse(strFromU8(zip[CHECKSUMS_PATH]!)) as {
      algorithm: string;
      checksums: Record<string, string>;
    };
    expect(checksums.algorithm).toBe('SHA-256');
    for (const [path, bytes] of Object.entries(zip)) {
      if (path === CHECKSUMS_PATH) continue;
      expect(checksums.checksums[path]).toBe(await sha256Hex(bytes));
    }
    expect(Object.keys(zip).some((path) => path.includes('thumbnail'))).toBe(false);
    expect(Object.keys(zip).some((path) => path.startsWith('import/'))).toBe(false);
    const assets = JSON.parse(strFromU8(zip[ARCHIVE_DATA_PATHS.assets]!)) as Array<{
      path: string;
      sha256: string;
    }>;
    expect(assets).toHaveLength(2);
    for (const asset of assets) {
      const bytes = zip[asset.path]!;
      expect(await sha256Hex(bytes)).toBe(asset.sha256);
    }
  });

  it('round-trips through bsdtar extraction and ZIP creation', async () => {
    if (!BSDTAR) return;
    const workspace = mkdtempSync(join(tmpdir(), 'custodarium-interop-'));
    try {
      const source = await freshDatabase();
      const seeded = await seedInteropLibrary(source);
      const { blob } = await buildLibraryArchiveBlob(source, {
        applicationVersion: '0.7.0-test',
      });
      const originalArchive = join(workspace, 'exported.custodarium');
      writeFileSync(originalArchive, Buffer.from(await blob.arrayBuffer()));

      const listed = execFileSync(BSDTAR, ['-tf', originalArchive], {
        encoding: 'utf8',
      })
        .split(/\r?\n/)
        .filter(Boolean);
      expect(listed).toContain('manifest.json');
      expect(listed).toContain(ARCHIVE_DATA_PATHS.products);
      expect(listed.some((path) => path.startsWith('assets/'))).toBe(true);

      const extractDir = join(workspace, 'extracted');
      mkdirSync(extractDir, { recursive: true });
      execFileSync(BSDTAR, ['-xf', originalArchive, '-C', extractDir], {
        stdio: 'ignore',
      });
      const extractedManifest = JSON.parse(
        readFileSync(join(extractDir, MANIFEST_PATH), 'utf8'),
      ) as { format: string };
      expect(extractedManifest.format).toBe('custodarium');
      const extractedProducts = JSON.parse(
        readFileSync(join(extractDir, ARCHIVE_DATA_PATHS.products), 'utf8'),
      ) as unknown[];
      expect(extractedProducts).toHaveLength(2);
      const extractedChecksums = JSON.parse(
        readFileSync(join(extractDir, CHECKSUMS_PATH), 'utf8'),
      ) as { checksums: Record<string, string> };
      for (const [path, digest] of Object.entries(extractedChecksums.checksums)) {
        const bytes = new Uint8Array(readFileSync(join(extractDir, path)));
        expect(await sha256Hex(bytes)).toBe(digest);
      }

      const repackedArchive = join(workspace, 'repacked.zip');
      execFileSync(
        BSDTAR,
        ['--format', 'zip', '-cf', repackedArchive, ...TOP_LEVEL_ARCHIVE_PATHS],
        { cwd: extractDir, stdio: 'ignore' },
      );
      const target = await freshDatabase();
      const imported = await importLibraryArchive(
        target,
        new Blob([readFileSync(repackedArchive)], { type: 'application/zip' }),
        { mode: 'merge', applicationVersion: '0.7.0-test' },
      );
      expect(imported.counts.productsAdded).toBe(2);
      expect(imported.counts.assetsAdded).toBe(2);
      expect(imported.counts.foldersAdded).toBe(1);
      expect(imported.counts.notesAdded).toBe(1);
      expect(imported.counts.specificationsAdded).toBe(1);
      expect(imported.counts.linksAdded).toBe(1);
      const targetImage = await target.assets
        .where('sha256')
        .equals(seeded.image.asset.sha256)
        .first();
      expect(targetImage).toBeDefined();
      expect(
        new Uint8Array(await targetImage!.originalBlob.arrayBuffer()),
      ).toEqual(seeded.imageBytes);
      const targetDocument = await target.assets
        .where('sha256')
        .equals(seeded.document.asset.sha256)
        .first();
      expect(targetDocument).toBeDefined();
      expect(
        new Uint8Array(await targetDocument!.originalBlob.arrayBuffer()),
      ).toEqual(seeded.documentBytes);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it('reads bsdtar-created sample archives with directory entries', async () => {
    if (!BSDTAR) return;
    const workspace = mkdtempSync(join(tmpdir(), 'custodarium-interop-sample-'));
    try {
      const extracted = join(workspace, 'extracted');
      mkdirSync(extracted, { recursive: true });
      execFileSync(
        BSDTAR,
        ['-xf', SAMPLE_ARCHIVE, '-C', extracted],
        { stdio: 'ignore' },
      );
      const archive = join(workspace, 'sample-repacked.zip');
      execFileSync(
        BSDTAR,
        ['--format', 'zip', '-cf', archive, ...TOP_LEVEL_ARCHIVE_PATHS],
        { cwd: extracted, stdio: 'ignore' },
      );
      const blob = new Blob([readFileSync(archive)], { type: 'application/zip' });
      const read = await readZipArchive(blob);
      try {
        expect(read.files.get(MANIFEST_PATH)).toBeDefined();
        expect([...read.assets.keys()].length).toBe(2);
      } finally {
        await read.cleanup();
      }
      const target = await freshDatabase();
      const result = await importLibraryArchive(target, blob, { mode: 'merge' });
      expect(result.counts.productsAdded).toBe(2);
      expect(result.counts.assetsAdded).toBe(2);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});
