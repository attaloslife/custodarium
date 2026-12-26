import Dexie from 'dexie';
import { strFromU8, unzipSync } from 'fflate';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it } from 'vitest';
import {
  attachAssetToProduct,
  createNote,
  createProduct,
  openDatabase,
  storeAsset,
  type CustodariumDatabase,
} from '../src/database';
import { buildLibraryArchiveBlob } from '../src/archive/export';
import { importLibraryArchive } from '../src/archive/import';
import { sha256Hex } from '../src/utils/hash';

const dom = new JSDOM('<!doctype html><html><body></body></html>');
(globalThis as unknown as { document: Document; Node: typeof Node }).document =
  dom.window.document;
(globalThis as unknown as { document: Document; Node: typeof Node }).Node =
  dom.window.Node as unknown as typeof Node;

const databases: CustodariumDatabase[] = [];
let counter = 0;

async function freshDatabase(): Promise<CustodariumDatabase> {
  counter += 1;
  const db = await openDatabase('0.7.0-test', `custodarium-archive-sanitize-${counter}`);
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

describe('archive rich text and snapshot sanitisation', () => {
  it('sanitises exported and imported HTML notes', async () => {
    const source = await freshDatabase();
    const product = await createProduct(source, {
      id: 'product-1',
      name: 'Sanitise note',
      retailer: 'example',
      sourceUrl: 'https://example.test/note',
    });
    await createNote(source, {
      id: 'note-html',
      productId: product.id,
      format: 'html',
      content:
        '<p onclick="alert(1)">Hello <strong>world</strong><script>alert(2)</script>' +
        '<img src="x" onerror="alert(3)">' +
        '<a href="javascript:alert(4)">bad</a>' +
        '<a href="https://example.test/safe" rel="opener">safe</a></p>',
    });

    const { blob } = await buildLibraryArchiveBlob(source, {
      applicationVersion: '0.7.0-test',
    });
    const target = await freshDatabase();
    await importLibraryArchive(target, blob, { mode: 'merge' });

    const imported = await target.notes.get('note-html');
    expect(imported?.format).toBe('html');
    const content = imported?.content ?? '';
    expect(content).toContain('<strong>world</strong>');
    expect(content).toContain('https://example.test/safe');
    expect(content).not.toContain('<script');
    expect(content).not.toContain('onclick');
    expect(content).not.toContain('<img');
    expect(content).not.toContain('javascript:');
    expect(content).not.toContain('rel="opener"');
  });

  it('sanitises stored HTML snapshots on export before hashing and packing', async () => {
    const source = await freshDatabase();
    const product = await createProduct(source, {
      id: 'product-export-snapshot',
      name: 'Export snapshot product',
      retailer: 'example',
      sourceUrl: 'https://example.test/export-snapshot',
    });
    const dirtyHtml =
      '<article><h2>Export snapshot</h2><script>evil()</script>' +
      '<p onclick="alert(1)">Readable <strong>text</strong> ' +
      '<a href="javascript:alert(2)">bad link</a> ' +
      '<a href="https://example.test/ok">good link</a></p>' +
      '<img src="x" onerror="alert(3)" /></article>';
    const stored = await storeAsset(
      source,
      new Blob([dirtyHtml], { type: 'text/html' }),
      { mimeType: 'text/html' },
    );
    await attachAssetToProduct(source, {
      productId: product.id,
      assetId: stored.asset.id,
      type: 'snapshot',
      fileName: 'snapshot.html',
    });

    const { blob } = await buildLibraryArchiveBlob(source, {
      applicationVersion: '0.9.0-test',
    });
    const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const snapshotPaths = Object.keys(entries).filter((path) =>
      path.startsWith('assets/snapshots/'),
    );
    expect(snapshotPaths).toHaveLength(1);
    const snapshotPath = snapshotPaths[0]!;
    const exported = strFromU8(entries[snapshotPath]!);
    expect(exported).toContain('<h2>Export snapshot</h2>');
    expect(exported).toContain('<strong>text</strong>');
    expect(exported).toContain('https://example.test/ok');
    expect(exported).not.toContain('<script');
    expect(exported).not.toContain('onclick');
    expect(exported).not.toContain('javascript:');
    expect(exported).not.toContain('<img');
    const pathSha = snapshotPath.match(/assets\/snapshots\/([a-f0-9]{64})\.html$/)?.[1];
    expect(pathSha).toBeDefined();
    expect(await sha256Hex(new Blob([exported], { type: 'text/html' }))).toBe(pathSha);
    expect(snapshotPath).not.toContain(stored.asset.sha256);
    const exportedAssets = JSON.parse(strFromU8(entries['data/assets.json']!)) as Array<{
      sha256: string;
      fileSize: number;
    }>;
    expect(exportedAssets[0]?.sha256).toBe(pathSha);
    expect(exportedAssets[0]?.fileSize).toBe(new Blob([exported]).size);
  });

  it('sanitises imported HTML snapshots and stores them under their new digest', async () => {
    const source = await freshDatabase();
    const product = await createProduct(source, {
      id: 'product-1',
      name: 'Snapshot product',
      retailer: 'example',
      sourceUrl: 'https://example.test/snapshot',
    });
    const dirtyHtml =
      '<!doctype html><html><body><h1>Snapshot</h1>' +
      '<script>window.evil = true</script>' +
      '<p onclick="alert(1)">Readable <b>text</b></p>' +
      '<a href="javascript:alert(2)">bad link</a>' +
      '<a href="https://example.test/ok">good link</a></body></html>';
    const snapshotAsset = await storeAsset(
      source,
      new Blob([new TextEncoder().encode(dirtyHtml)], { type: 'text/html' }),
      { mimeType: 'text/html' },
    );
    await attachAssetToProduct(source, {
      productId: product.id,
      assetId: snapshotAsset.asset.id,
      type: 'snapshot',
      fileName: 'snapshot.html',
    });
    const { blob } = await buildLibraryArchiveBlob(source, {
      applicationVersion: '0.7.0-test',
    });

    const target = await freshDatabase();
    const result = await importLibraryArchive(target, blob, { mode: 'merge' });
    expect(result.counts.assetsAdded).toBe(1);
    expect(result.counts.productAssetsAdded).toBe(1);

    const link = await target.product_assets.toCollection().first();
    expect(link?.type).toBe('snapshot');
    const asset = link ? await target.assets.get(link.assetId) : undefined;
    expect(asset).toBeDefined();
    expect(asset?.sha256).not.toBe(snapshotAsset.asset.sha256);
    expect(asset?.sha256).toBe(await sha256Hex(asset!.originalBlob));
    expect(asset?.fileSize).toBe(asset?.originalBlob.size);
    const stored = await asset!.originalBlob.text();
    expect(stored).toContain('<h2>Snapshot</h2>');
    expect(stored).toContain('<strong>text</strong>');
    expect(stored).toContain('https://example.test/ok');
    expect(stored).not.toContain('<script');
    expect(stored).not.toContain('onclick');
    expect(stored).not.toContain('javascript:');
    expect(stored).not.toContain('<html');
  });
});
