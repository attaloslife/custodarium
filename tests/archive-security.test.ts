import Dexie from 'dexie';
import { deflateSync, strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CustodariumDatabase,
  addProductToFolder,
  attachAssetToProduct,
  createFolder,
  createNote,
  createProduct,
  createSpecification,
  createTag,
  linkProducts,
  openDatabase,
  storeAsset,
} from '../src/database';
import { buildLibraryArchiveBlob } from '../src/archive/export';
import { importLibraryArchive } from '../src/archive/import';
import { readZipArchive } from '../src/archive/zip-reader';
import { scanZipDirectory } from '../src/archive/zip-directory';
import { sha256Hex } from '../src/utils/hash';

const databases: CustodariumDatabase[] = [];
let counter = 0;

async function freshDatabase(): Promise<CustodariumDatabase> {
  counter += 1;
  const db = await openDatabase('0.7.0-test', `custodarium-archive-security-${counter}`);
  databases.push(db);
  return db;
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (databases.length > 0) {
    const db = databases.pop();
    if (!db) continue;
    const name = db.name;
    db.close();
    await Dexie.delete(name);
  }
});

async function createMinimalArchive(): Promise<{
  blob: Blob;
  files: Record<string, Uint8Array>;
  db: CustodariumDatabase;
}> {
  const db = await freshDatabase();
  await createProduct(db, {
    id: 'product-1',
    name: 'Test product',
    retailer: 'example',
    retailerProductId: 'SKU-1',
    sourceUrl: 'https://example.test/product/1',
  });
  const { blob } = await buildLibraryArchiveBlob(db, {
    applicationVersion: '0.7.0-test',
  });
  const files = copyFiles(unzipSync(new Uint8Array(await blob.arrayBuffer())));
  return { blob, files, db };
}

function copyFiles(files: Record<string, Uint8Array>): Record<string, Uint8Array> {
  const result: Record<string, Uint8Array> = {};
  for (const [path, bytes] of Object.entries(files)) {
    result[path] = bytes.slice();
  }
  return result;
}

function blobFromFiles(files: Record<string, Uint8Array>): Blob {
  const zippable: Record<string, Uint8Array> = {};
  for (const [path, bytes] of Object.entries(files)) {
    if (path.endsWith('/')) continue;
    zippable[path] = bytes;
  }
  return new Blob([zipSync(zippable, { level: 6 })], { type: 'application/zip' });
}

async function updateChecksums(
  files: Record<string, Uint8Array>,
): Promise<Record<string, Uint8Array>> {
  const checksums: Record<string, string> = {};
  for (const [path, bytes] of Object.entries(files)) {
    if (path.endsWith('/') || path === 'integrity/checksums.json') continue;
    checksums[path] = await sha256Hex(bytes);
  }
  files['integrity/checksums.json'] = strToU8(
    JSON.stringify({ algorithm: 'SHA-256', checksums }, null, 2) + '\n',
  );
  return files;
}

function readJsonFile(files: Record<string, Uint8Array>, path: string): any {
  return JSON.parse(strFromU8(files[path]!));
}

function writeJsonFile(
  files: Record<string, Uint8Array>,
  path: string,
  value: unknown,
): void {
  files[path] = strToU8(JSON.stringify(value, null, 2) + '\n');
}

interface RawZipEntry {
  name: string;
  data: Uint8Array;
  localName?: string;
  flags?: number;
  localFlags?: number;
  method?: number;
  localMethod?: number;
  versionNeeded?: number;
  attrs?: number;
  crc32?: number;
  compressedSize?: number;
  uncompressedSize?: number;
  localCompressedSize?: number;
  localUncompressedSize?: number;
}

function createRawZip(entries: RawZipEntry[]): Blob {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  const encoder = new TextEncoder();
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const localNameBytes = encoder.encode(entry.localName ?? entry.name);
    const flags = entry.flags ?? 0x0800;
    const localFlags = entry.localFlags ?? flags;
    const method = entry.method ?? 0;
    const localMethod = entry.localMethod ?? method;
    const versionNeeded = entry.versionNeeded ?? 20;
    const compressedSize = entry.compressedSize ?? entry.data.byteLength;
    const uncompressedSize = entry.uncompressedSize ?? entry.data.byteLength;
    const localCompressedSize = entry.localCompressedSize ?? compressedSize;
    const localUncompressedSize = entry.localUncompressedSize ?? uncompressedSize;
    const crc32 = entry.crc32 ?? 0;
    const attrs = entry.attrs ?? 0;

    const local = new Uint8Array(30 + localNameBytes.byteLength + entry.data.byteLength);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, versionNeeded, true);
    localView.setUint16(6, localFlags, true);
    localView.setUint16(8, localMethod, true);
    localView.setUint16(10, 0, true);
    localView.setUint16(12, 0, true);
    localView.setUint32(14, crc32, true);
    localView.setUint32(18, localCompressedSize, true);
    localView.setUint32(22, localUncompressedSize, true);
    localView.setUint16(26, localNameBytes.byteLength, true);
    localView.setUint16(28, 0, true);
    local.set(localNameBytes, 30);
    local.set(entry.data, 30 + localNameBytes.byteLength);
    localParts.push(local);

    const central = new Uint8Array(46 + nameBytes.byteLength);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, versionNeeded, true);
    centralView.setUint16(8, flags, true);
    centralView.setUint16(10, method, true);
    centralView.setUint16(12, 0, true);
    centralView.setUint16(14, 0, true);
    centralView.setUint32(16, crc32, true);
    centralView.setUint32(20, compressedSize, true);
    centralView.setUint32(24, uncompressedSize, true);
    centralView.setUint16(28, nameBytes.byteLength, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, attrs, true);
    centralView.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.byteLength;
  }
  const centralSize = centralParts.reduce((total, part) => total + part.byteLength, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(4, 0, true);
  eocdView.setUint16(6, 0, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, centralSize, true);
  eocdView.setUint32(16, offset, true);
  eocdView.setUint16(20, 0, true);
  const parts = [...localParts, ...centralParts, eocd].map(
    (part) => new Uint8Array(part),
  );
  return new Blob(parts, { type: 'application/zip' });
}

function createRawZip64(entries: Array<{ path: string; data: Uint8Array }>): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  const offsets: number[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.path);
    const localExtra = new Uint8Array(20);
    const localExtraView = new DataView(localExtra.buffer);
    localExtraView.setUint16(0, 0x0001, true);
    localExtraView.setUint16(2, 16, true);
    localExtraView.setUint32(4, entry.data.byteLength, true);
    localExtraView.setUint32(8, 0, true);
    localExtraView.setUint32(12, entry.data.byteLength, true);
    localExtraView.setUint32(16, 0, true);
    const local = new Uint8Array(30 + nameBytes.byteLength + localExtra.byteLength + entry.data.byteLength);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 45, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, 0, true);
    localView.setUint32(14, 0, true);
    localView.setUint32(18, 0xffffffff, true);
    localView.setUint32(22, 0xffffffff, true);
    localView.setUint16(26, nameBytes.byteLength, true);
    localView.setUint16(28, localExtra.byteLength, true);
    local.set(nameBytes, 30);
    local.set(localExtra, 30 + nameBytes.byteLength);
    local.set(entry.data, 30 + nameBytes.byteLength + localExtra.byteLength);
    localParts.push(local);
    offsets.push(offset);
    offset += local.byteLength;
  }
  const centralStart = offset;
  for (const [index, entry] of entries.entries()) {
    const nameBytes = encoder.encode(entry.path);
    const centralExtra = new Uint8Array(28);
    const centralExtraView = new DataView(centralExtra.buffer);
    centralExtraView.setUint16(0, 0x0001, true);
    centralExtraView.setUint16(2, 24, true);
    centralExtraView.setUint32(4, entry.data.byteLength, true);
    centralExtraView.setUint32(8, 0, true);
    centralExtraView.setUint32(12, entry.data.byteLength, true);
    centralExtraView.setUint32(16, 0, true);
    centralExtraView.setUint32(20, offsets[index]!, true);
    centralExtraView.setUint32(24, 0, true);
    const central = new Uint8Array(46 + nameBytes.byteLength + centralExtra.byteLength);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 45, true);
    centralView.setUint16(6, 45, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint32(16, 0, true);
    centralView.setUint32(20, 0xffffffff, true);
    centralView.setUint32(24, 0xffffffff, true);
    centralView.setUint16(28, nameBytes.byteLength, true);
    centralView.setUint16(30, centralExtra.byteLength, true);
    centralView.setUint32(42, 0xffffffff, true);
    central.set(nameBytes, 46);
    central.set(centralExtra, 46 + nameBytes.byteLength);
    centralParts.push(central);
  }
  const centralSize = centralParts.reduce((total, part) => total + part.byteLength, 0);
  const zip64EocdOffset = centralStart + centralSize;
  const zip64Eocd = new Uint8Array(56);
  const zip64View = new DataView(zip64Eocd.buffer);
  zip64View.setUint32(0, 0x06064b50, true);
  zip64View.setUint32(4, 44, true);
  zip64View.setUint16(12, 45, true);
  zip64View.setUint16(14, 45, true);
  zip64View.setUint32(24, entries.length, true);
  zip64View.setUint32(32, entries.length, true);
  zip64View.setUint32(40, centralSize, true);
  zip64View.setUint32(48, centralStart, true);
  const locator = new Uint8Array(20);
  const locatorView = new DataView(locator.buffer);
  locatorView.setUint32(0, 0x07064b50, true);
  locatorView.setUint32(8, zip64EocdOffset, true);
  locatorView.setUint32(16, 1, true);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, 0xffff, true);
  eocdView.setUint16(10, 0xffff, true);
  eocdView.setUint32(12, 0xffffffff, true);
  eocdView.setUint32(16, 0xffffffff, true);
  const parts = [...localParts, ...centralParts, zip64Eocd, locator, eocd].map(
    (part) => new Uint8Array(part),
  );
  return new Blob(parts, { type: 'application/zip' });
}

function manifestFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: 'custodarium',
    formatVersion: '1.0',
    schemaVersion: 1,
    applicationVersion: '0.7.0-test',
    archiveId: '00000000-0000-4000-8000-000000000001',
    libraryId: '00000000-0000-4000-8000-000000000002',
    archiveType: 'full',
    createdAt: '2026-12-26T12:00:00.000Z',
    application: 'Custodarium',
    publisher: 'Custodarium',
    encoding: 'UTF-8',
    contents: {
      products: 0,
      specifications: 0,
      folders: 0,
      assets: 0,
      productAssets: 0,
      productFolders: 0,
      productLinks: 0,
      notes: 0,
      tags: 0,
      productTags: 0,
      settings: 0,
    },
    includesSettings: false,
    integrityAlgorithm: 'SHA-256',
    ...overrides,
  };
}

function archiveWithManifest(manifest: Record<string, unknown>): Blob {
  return new Blob(
    [zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)) })],
    { type: 'application/zip' },
  );
}

describe('archive hostile ZIP handling', () => {
  it.each([
    '../escape.txt',
    '/absolute.txt',
    'data/../manifest.json',
    'data\\products.json',
    './manifest.json',
    'data//products.json',
    'assets/images/not-a-sha.png',
    'assets/images/abc.png/extra',
    'data/products.json\u0000',
  ])('rejects non-canonical or traversal path %s', async (path) => {
    const blob = createRawZip([
      { name: path, data: strToU8('malicious') },
      { name: 'manifest.json', data: strToU8(JSON.stringify(manifestFixture())) },
    ]);
    await expect(readZipArchive(blob)).rejects.toThrow(/unsafe|non-canonical|unexpected/);
  });

  it('rejects paths longer than the configured limit', async () => {
    const blob = createRawZip([
      {
        name: `assets/images/${'a'.repeat(600)}.png`,
        data: strToU8('x'),
      },
    ]);
    await expect(readZipArchive(blob, { limits: { maxPathLength: 200 } })).rejects.toThrow(
      /too long/,
    );
  });

  it('rejects duplicate entry paths and case-confusable names', async () => {
    const duplicate = createRawZip([
      { name: 'manifest.json', data: strToU8('one') },
      { name: 'manifest.json', data: strToU8('two') },
    ]);
    await expect(readZipArchive(duplicate)).rejects.toThrow(/duplicate or confusable/);

    const confusable = createRawZip([
      { name: 'manifest.json', data: strToU8('one') },
      { name: 'Manifest.json', data: strToU8('two') },
    ]);
    await expect(readZipArchive(confusable)).rejects.toThrow(/unexpected|confusable|non-canonical/);
  });

  it('rejects symlinks and special files', async () => {
    const symlink = createRawZip([
      {
        name: 'manifest.json',
        data: strToU8('target'),
        attrs: (0o120777 << 16) >>> 0,
      },
    ]);
    await expect(readZipArchive(symlink)).rejects.toThrow(/symlink/);

    const fifo = createRawZip([
      {
        name: 'manifest.json',
        data: new Uint8Array(0),
        attrs: (0o010644 << 16) >>> 0,
      },
    ]);
    await expect(readZipArchive(fifo)).rejects.toThrow(/special entry/);
  });

  it('rejects missing or mismatched directory entry paths', async () => {
    const blob = createRawZip([
      {
        name: 'data/',
        data: new Uint8Array(0),
        attrs: (0o100644 << 16) >>> 0,
      },
    ]);
    await expect(readZipArchive(blob)).rejects.toThrow(/directory|special/);
  });

  it('rejects encrypted entries and unsupported methods', async () => {
    const encrypted = createRawZip([
      { name: 'manifest.json', data: strToU8('x'), flags: 0x0801 },
    ]);
    await expect(readZipArchive(encrypted)).rejects.toThrow(/encrypted/);

    const localEncrypted = createRawZip([
      { name: 'manifest.json', data: strToU8('x'), flags: 0x0800, localFlags: 0x0801 },
    ]);
    await expect(readZipArchive(localEncrypted)).rejects.toThrow(/encrypted/);

    const unsupportedMethod = createRawZip([
      { name: 'manifest.json', data: strToU8('x'), method: 99, localMethod: 99 },
    ]);
    await expect(readZipArchive(unsupportedMethod)).rejects.toThrow(
      /unsupported compression method/,
    );
  });

  it('rejects unsupported ZIP and archive versions', async () => {
    const futureZip = createRawZip([
      { name: 'manifest.json', data: strToU8('x'), versionNeeded: 46 },
    ]);
    await expect(readZipArchive(futureZip)).rejects.toThrow(/Unsupported ZIP version/);

    await expect(
      importLibraryArchive(await freshDatabase(), archiveWithManifest(manifestFixture({
        formatVersion: '2.0',
      }))),
    ).rejects.toThrow(/Unsupported archive format version/);

    await expect(
      importLibraryArchive(await freshDatabase(), archiveWithManifest(manifestFixture({
        schemaVersion: 2,
      }))),
    ).rejects.toThrow(/newer than supported version/);

    await expect(
      importLibraryArchive(await freshDatabase(), archiveWithManifest(manifestFixture({
        format: 'other',
      }))),
    ).rejects.toThrow(/format is not custodarium/);
  });

  it('rejects conflicting local and central headers, truncated archives and trailing data', async () => {
    const mismatchName = createRawZip([
      {
        name: 'manifest.json',
        localName: 'data/products.json',
        data: strToU8('{}'),
      },
    ]);
    await expect(readZipArchive(mismatchName)).rejects.toThrow(/conflicting local names/);

    const mismatchMethod = createRawZip([
      {
        name: 'manifest.json',
        data: strToU8('x'),
        method: 8,
        localMethod: 0,
      },
    ]);
    await expect(readZipArchive(mismatchMethod)).rejects.toThrow(
      /conflicting compression methods/,
    );

    const mismatchFlags = createRawZip([
      {
        name: 'manifest.json',
        data: strToU8('{}'),
        flags: 0x0800,
        localFlags: 0x0000,
      },
    ]);
    await expect(readZipArchive(mismatchFlags)).rejects.toThrow(
      /conflicting local flags/,
    );

    const overlapping = createRawZip([
      {
        name: 'manifest.json',
        data: strToU8('{}'),
        compressedSize: 100,
      },
      {
        name: 'data/notes.json',
        data: new Uint8Array(200),
      },
    ]);
    await expect(readZipArchive(overlapping)).rejects.toThrow(
      /overlapping data ranges/,
    );

    const sizeMismatch = createRawZip([
      {
        name: 'manifest.json',
        data: strToU8('0123456789'),
        compressedSize: 10,
        uncompressedSize: 5,
      },
    ]);
    await expect(readZipArchive(sizeMismatch)).rejects.toThrow(
      /size does not match|size disagrees/,
    );

    const valid = archiveWithManifest(manifestFixture());
    const bytes = new Uint8Array(await valid.arrayBuffer());
    await expect(readZipArchive(new Blob([bytes.slice(0, bytes.length - 10)]))).rejects.toThrow(
      /end-of-central-directory|truncated/,
    );
    const trailing = new Uint8Array(bytes.length + 4);
    trailing.set(bytes);
    await expect(readZipArchive(new Blob([trailing]))).rejects.toThrow(
      /end-of-central-directory|truncated/,
    );
  });

  it('enforces declared and actual decompression limits (ZIP bomb defence)', async () => {
    const { blob } = await createMinimalArchive();
    await expect(
      importLibraryArchive(await freshDatabase(), blob, { limits: { maxEntries: 2 } }),
    ).rejects.toThrow(/more than 2 entries/);
    await expect(
      importLibraryArchive(await freshDatabase(), blob, {
        limits: { maxTotalUncompressedBytes: 10 },
      }),
    ).rejects.toThrow(/total uncompressed size limit|exceeds archive bounds/);
    await expect(
      importLibraryArchive(await freshDatabase(), blob, {
        limits: { maxJsonEntryBytes: 10 },
      }),
    ).rejects.toThrow(/exceeds the allowed size limit/);

    const bombPayload = deflateSync(new Uint8Array(1024 * 1024));
    const understated = createRawZip([
      {
        name: 'manifest.json',
        data: bombPayload,
        method: 8,
        localMethod: 8,
        compressedSize: bombPayload.byteLength,
        localCompressedSize: bombPayload.byteLength,
        uncompressedSize: 100,
        localUncompressedSize: 100,
      },
    ]);
    await expect(
      readZipArchive(understated, { limits: { maxJsonEntryBytes: 1024 } }),
    ).rejects.toThrow(/exceeds the allowed size limit/);
  });

  it('rejects checksum and metadata tampering', async () => {
    const { files } = await createMinimalArchive();
    const tampered = copyFiles(files);
    const products = readJsonFile(tampered, 'data/products.json');
    products[0].name = 'Tampered';
    writeJsonFile(tampered, 'data/products.json', products);
    await expect(importLibraryArchive(await freshDatabase(), blobFromFiles(tampered))).rejects.toThrow(
      /Checksum mismatch/,
    );

    const uncovered = copyFiles(files);
    delete uncovered['integrity/checksums.json'];
    await expect(importLibraryArchive(await freshDatabase(), blobFromFiles(uncovered))).rejects.toThrow(
      /missing required file: integrity\/checksums.json/,
    );

    const alteredChecksums = copyFiles(files);
    const checksums = readJsonFile(alteredChecksums, 'integrity/checksums.json');
    delete checksums.checksums['manifest.json'];
    writeJsonFile(alteredChecksums, 'integrity/checksums.json', checksums);
    await expect(importLibraryArchive(await freshDatabase(), blobFromFiles(alteredChecksums))).rejects.toThrow(
      /not covered by checksums/,
    );

    const wrongAlgorithm = copyFiles(files);
    writeJsonFile(wrongAlgorithm, 'integrity/checksums.json', {
      algorithm: 'SHA-1',
      checksums: {},
    });
    await expect(importLibraryArchive(await freshDatabase(), blobFromFiles(wrongAlgorithm))).rejects.toThrow(
      /Checksum algorithm must be SHA-256/,
    );
  });

  it('validates manifest fields, counts, settings and foreign keys', async () => {
    const { files } = await createMinimalArchive();

    const missingFile = copyFiles(files);
    delete missingFile['data/tags.json'];
    await expect(importLibraryArchive(await freshDatabase(), blobFromFiles(missingFile))).rejects.toThrow(
      /missing from archive: data\/tags.json/,
    );

    const countMismatch = copyFiles(files);
    const manifest = readJsonFile(countMismatch, 'manifest.json');
    manifest.contents.products += 1;
    writeJsonFile(countMismatch, 'manifest.json', manifest);
    await updateChecksums(countMismatch);
    await expect(importLibraryArchive(await freshDatabase(), blobFromFiles(countMismatch))).rejects.toThrow(
      /Manifest count for products/,
    );

    const settingsMismatch = copyFiles(files);
    delete settingsMismatch['settings/preferences.json'];
    await updateChecksums(settingsMismatch);
    await expect(importLibraryArchive(await freshDatabase(), blobFromFiles(settingsMismatch))).rejects.toThrow(
      /settings file does not match/,
    );

    const brokenNote = copyFiles(files);
    const notes = readJsonFile(brokenNote, 'data/notes.json');
    notes.push({
      id: 'note-broken',
      productId: 'missing-product',
      content: 'orphan',
      format: 'plain',
      createdAt: '2026-12-26T12:00:00.000Z',
      updatedAt: '2026-12-26T12:00:00.000Z',
    });
    writeJsonFile(brokenNote, 'data/notes.json', notes);
    const brokenManifest = readJsonFile(brokenNote, 'manifest.json');
    brokenManifest.contents.notes += 1;
    writeJsonFile(brokenNote, 'manifest.json', brokenManifest);
    await updateChecksums(brokenNote);
    await expect(importLibraryArchive(await freshDatabase(), blobFromFiles(brokenNote))).rejects.toThrow(
      /Note note-broken references missing product/,
    );

    const duplicateProduct = copyFiles(files);
    const products = readJsonFile(duplicateProduct, 'data/products.json');
    products.push({ ...products[0] });
    writeJsonFile(duplicateProduct, 'data/products.json', products);
    const duplicateManifest = readJsonFile(duplicateProduct, 'manifest.json');
    duplicateManifest.contents.products += 1;
    writeJsonFile(duplicateProduct, 'manifest.json', duplicateManifest);
    await updateChecksums(duplicateProduct);
    await expect(importLibraryArchive(await freshDatabase(), blobFromFiles(duplicateProduct))).rejects.toThrow(
      /Duplicate product id/,
    );

    const unsafeUrl = copyFiles(files);
    const unsafeProducts = readJsonFile(unsafeUrl, 'data/products.json');
    unsafeProducts[0].sourceUrl = 'javascript:alert(1)';
    writeJsonFile(unsafeUrl, 'data/products.json', unsafeProducts);
    await updateChecksums(unsafeUrl);
    await expect(importLibraryArchive(await freshDatabase(), blobFromFiles(unsafeUrl))).rejects.toThrow(
      /must use http or https/,
    );

    const folderCycle = copyFiles(files);
    const folders = [
      {
        id: 'folder-a',
        parentId: 'folder-b',
        name: 'A',
        displayOrder: 0,
        createdAt: '2026-12-26T12:00:00.000Z',
        updatedAt: '2026-12-26T12:00:00.000Z',
      },
      {
        id: 'folder-b',
        parentId: 'folder-a',
        name: 'B',
        displayOrder: 0,
        createdAt: '2026-12-26T12:00:00.000Z',
        updatedAt: '2026-12-26T12:00:00.000Z',
      },
    ];
    writeJsonFile(folderCycle, 'data/folders.json', folders);
    const cycleManifest = readJsonFile(folderCycle, 'manifest.json');
    cycleManifest.contents.folders = 2;
    writeJsonFile(folderCycle, 'manifest.json', cycleManifest);
    await updateChecksums(folderCycle);
    await expect(importLibraryArchive(await freshDatabase(), blobFromFiles(folderCycle))).rejects.toThrow(
      /Folder hierarchy contains a cycle/,
    );
  });

  it('rejects active image MIME types and misplaced asset directories', async () => {
    const db = await freshDatabase();
    await createProduct(db, {
      id: 'product-1',
      name: 'Test product',
      retailer: 'example',
      sourceUrl: 'https://example.test/product/1',
    });
    const asset = await storeAsset(
      db,
      new Blob([new TextEncoder().encode('<svg onload="alert(1)"></svg>')], {
        type: 'image/svg+xml',
      }),
      { mimeType: 'image/svg+xml' },
    );
    await attachAssetToProduct(db, {
      productId: 'product-1',
      assetId: asset.asset.id,
      type: 'image',
      isPrimary: true,
    });
    const { blob } = await buildLibraryArchiveBlob(db, {
      applicationVersion: '0.7.0-test',
    });
    await expect(importLibraryArchive(await freshDatabase(), blob)).rejects.toThrow(
      /unsupported image MIME type/,
    );
  });

  it('rolls back merge and replace transactions when a database write fails', async () => {
    const { blob } = await createMinimalArchive();
    const target = await freshDatabase();
    const existing = await createProduct(target, {
      id: 'existing-product',
      name: 'Existing',
      retailer: 'example',
      sourceUrl: 'https://example.test/existing',
    });
    const initialProducts = await target.products.count();
    const initialFolders = await target.folders.count();
    const addSpy = vi
      .spyOn(target.products, 'add')
      .mockRejectedValueOnce(new Error('simulated disk failure'));
    await expect(
      importLibraryArchive(target, blob, { mode: 'merge' }),
    ).rejects.toThrow(/simulated disk failure/);
    addSpy.mockRestore();
    expect(await target.products.count()).toBe(initialProducts);
    expect(await target.folders.count()).toBe(initialFolders);
    expect(await target.products.get(existing.id)).toBeDefined();
    expect(await target.products.get('product-1')).toBeUndefined();

    const replaceTarget = await freshDatabase();
    await createProduct(replaceTarget, {
      id: 'keep-on-rollback',
      name: 'Keep',
      retailer: 'example',
      sourceUrl: 'https://example.test/keep',
    });
    const replaceSpy = vi
      .spyOn(replaceTarget.products, 'bulkAdd')
      .mockRejectedValueOnce(new Error('simulated replace failure'));
    await expect(
      importLibraryArchive(replaceTarget, blob, { mode: 'replace' }),
    ).rejects.toThrow(/simulated replace failure/);
    replaceSpy.mockRestore();
    expect(await replaceTarget.products.get('keep-on-rollback')).toBeDefined();
    expect(await replaceTarget.products.count()).toBe(1);
  });

  it('rejects reusing destination folders in replace mode and missing merge folders', async () => {
    const { blob } = await createMinimalArchive();
    const target = await freshDatabase();
    await expect(
      importLibraryArchive(target, blob, {
        mode: 'merge',
        destinationFolderId: 'missing-folder',
      }),
    ).rejects.toThrow(/Destination folder not found/);
    await expect(
      importLibraryArchive(target, blob, {
        mode: 'replace',
        destinationFolderId: 'missing-folder',
      }),
    ).rejects.toThrow(/only available in Merge mode/);
  });

  it('aborts export when stored asset bytes do not match their recorded SHA-256', async () => {
    const db = await freshDatabase();
    await createProduct(db, {
      id: 'product-1',
      name: 'Test product',
      retailer: 'example',
      sourceUrl: 'https://example.test/product/1',
    });
    const asset = await storeAsset(
      db,
      new Blob([new TextEncoder().encode('good-bytes')], { type: 'image/png' }),
      { mimeType: 'image/png' },
    );
    await attachAssetToProduct(db, {
      productId: 'product-1',
      assetId: asset.asset.id,
      type: 'image',
      isPrimary: true,
    });
    await db.assets.put({
      ...asset.asset,
      originalBlob: new Blob([new TextEncoder().encode('different-bytes')], {
        type: 'image/png',
      }),
    });
    await expect(
      buildLibraryArchiveBlob(db, { applicationVersion: '0.7.0-test' }),
    ).rejects.toThrow(/does not match its recorded SHA-256/);
  });

  it('resolves UUID collisions without merging independent retailer records', async () => {
    const source = await freshDatabase();
    await createProduct(source, {
      id: 'shared-uuid',
      name: 'Amazon record',
      retailer: 'amazon',
      retailerProductId: 'AMZ-1',
      retailerVariantId: 'blue',
      sourceUrl: 'https://www.amazon.example/dp/AMZ1',
    });
    const { blob } = await buildLibraryArchiveBlob(source, {
      applicationVersion: '0.7.0-test',
    });

    const target = await freshDatabase();
    const local = await createProduct(target, {
      id: 'shared-uuid',
      name: 'eBay record',
      retailer: 'ebay',
      retailerProductId: 'EBAY-1',
      sourceUrl: 'https://www.ebay.example/itm/1',
    });
    const result = await importLibraryArchive(target, blob, { mode: 'merge' });
    expect(result.counts.productsAdded).toBe(1);
    expect(result.counts.productsMatched).toBe(0);
    expect((await target.products.get(local.id))?.retailer).toBe('ebay');
    const imported = (await target.products.toArray()).find((product) => product.retailer === 'amazon');
    expect(imported).toBeDefined();
    expect(imported?.id).not.toBe('shared-uuid');
    expect(imported?.name).toBe('Amazon record');
    expect(await target.products.count()).toBe(2);
  });

  it('rejects unsupported or hidden-encryption local header flags', async () => {
    const unsupportedLocal = createRawZip([
      {
        name: 'manifest.json',
        data: strToU8('{}'),
        flags: 0x0800,
        localFlags: 0x0100,
      },
    ]);
    await expect(readZipArchive(unsupportedLocal)).rejects.toThrow(
      /unsupported local flags/,
    );
    const strongEncryptionLocal = createRawZip([
      {
        name: 'manifest.json',
        data: strToU8('{}'),
        flags: 0x0800,
        localFlags: 0x2800,
      },
    ]);
    await expect(readZipArchive(strongEncryptionLocal)).rejects.toThrow(/encrypted/);
  });

  it('reads ZIP64 end-of-central-directory metadata and entry extras', async () => {
    const blob = createRawZip64([
      { path: 'manifest.json', data: strToU8('{"ok":true}') },
      { path: 'data/notes.json', data: strToU8('[]') },
    ]);
    const read = await readZipArchive(blob);
    try {
      expect(strFromU8(read.files.get('manifest.json')!)).toBe('{"ok":true}');
      expect(strFromU8(read.files.get('data/notes.json')!)).toBe('[]');
    } finally {
      await read.cleanup();
    }
  });

  it('merges folder, note, tag, spec, link and gallery conflicts without overwriting local data', async () => {
    const source = await freshDatabase();
    const importedProduct = await createProduct(source, {
      id: 'shared-product',
      name: 'Imported name',
      retailer: 'amazon',
      retailerProductId: 'SKU-MERGE',
      sourceUrl: 'https://www.amazon.example/dp/SKU-MERGE',
    });
    const importedFolder = await createFolder(source, {
      id: 'shared-folder-id',
      name: 'Tools',
    });
    await addProductToFolder(source, importedProduct.id, importedFolder.id);
    const importedTag = await createTag(source, { id: 'shared-tag-id', name: 'tools' });
    await source.product_tags.add({ productId: importedProduct.id, tagId: importedTag.id });
    await createNote(source, {
      id: 'shared-note-id',
      productId: importedProduct.id,
      format: 'plain',
      content: 'Imported note',
    });
    await createSpecification(source, {
      id: 'shared-spec-id',
      productId: importedProduct.id,
      section: 'Physical',
      name: 'Weight',
      value: '1',
      unit: 'kg',
    });
    const second = await createProduct(source, {
      id: 'second-product',
      name: 'Second product',
      retailer: 'ebay',
      retailerProductId: 'EBAY-MERGE',
      sourceUrl: 'https://www.ebay.example/itm/merge',
    });
    await linkProducts(source, importedProduct.id, second.id, 'same_product');
    const sourceImage = await storeAsset(
      source,
      new Blob([new TextEncoder().encode('shared-image-bytes')], { type: 'image/png' }),
      { mimeType: 'image/png' },
    );
    await attachAssetToProduct(source, {
      productId: importedProduct.id,
      assetId: sourceImage.asset.id,
      type: 'image',
      isPrimary: true,
    });
    const { blob } = await buildLibraryArchiveBlob(source, {
      applicationVersion: '0.7.0-test',
    });

    const target = await freshDatabase();
    const localProduct = await createProduct(target, {
      id: 'local-product',
      name: 'Local name',
      retailer: 'amazon',
      retailerProductId: 'SKU-MERGE',
      sourceUrl: 'https://www.amazon.example/dp/SKU-MERGE',
    });
    const localSecond = await createProduct(target, {
      id: 'local-second',
      name: 'Local second',
      retailer: 'ebay',
      retailerProductId: 'EBAY-MERGE',
      sourceUrl: 'https://www.ebay.example/itm/merge',
    });
    const localFolder = await createFolder(target, { id: 'local-folder', name: 'tools' });
    await addProductToFolder(target, localProduct.id, localFolder.id);
    await createTag(target, { id: 'shared-tag-id', name: 'different-name' });
    await createNote(target, {
      id: 'shared-note-id',
      productId: localProduct.id,
      format: 'plain',
      content: 'Local note',
    });
    await createSpecification(target, {
      id: 'shared-spec-id',
      productId: localProduct.id,
      section: 'Physical',
      name: 'Weight',
      value: '2',
      unit: 'kg',
    });
    await linkProducts(target, localProduct.id, localSecond.id, 'same_product');
    for (const [index, bytes] of ['shared-image-bytes', 'extra-1', 'extra-2'].entries()) {
      const asset = await storeAsset(
        target,
        new Blob([new TextEncoder().encode(bytes)], { type: 'image/png' }),
        { mimeType: 'image/png' },
      );
      await attachAssetToProduct(target, {
        productId: localProduct.id,
        assetId: asset.asset.id,
        type: 'image',
        isPrimary: index === 0,
      });
    }

    const result = await importLibraryArchive(target, blob, { mode: 'merge' });
    expect(result.counts.productsMatched).toBe(2);
    expect(result.counts.productsAdded).toBe(0);
    expect(result.counts.foldersMatched).toBe(1);
    expect(result.counts.foldersAdded).toBe(0);
    expect(result.counts.tagsMatched).toBe(0);
    expect(result.counts.tagsAdded).toBe(1);
    expect(result.counts.assetsReused).toBe(1);
    expect(result.counts.notesAdded).toBe(1);
    expect(result.counts.specificationsAdded).toBe(1);
    expect(result.counts.linksAdded).toBe(0);
    expect(result.counts.productAssetsAdded).toBe(0);

    expect((await target.products.get(localProduct.id))?.name).toBe('Local name');
    expect(await target.folders.count()).toBe(1);
    expect(await target.folders.get(localFolder.id)).toBeDefined();
    expect(await target.product_folders.get([localProduct.id, localFolder.id])).toBeDefined();
    expect(await target.tags.count()).toBe(2);
    const tags = await target.tags.toArray();
    expect(tags.some((tag) => tag.id === 'shared-tag-id' && tag.name === 'different-name')).toBe(
      true,
    );
    expect(tags.some((tag) => tag.name === 'tools' && tag.id !== 'shared-tag-id')).toBe(true);
    expect(await target.notes.count()).toBe(2);
    expect(await target.notes.get('shared-note-id')).toMatchObject({ content: 'Local note' });
    expect((await target.notes.toArray()).some((note) => note.content === 'Imported note')).toBe(
      true,
    );
    expect(await target.specifications.count()).toBe(2);
    expect(await target.specifications.get('shared-spec-id')).toMatchObject({ value: '2' });
    expect((await target.specifications.toArray()).some((spec) => spec.value === '1')).toBe(true);
    expect(await target.product_links.count()).toBe(1);
    expect(await target.product_assets.count()).toBe(3);
  });

  it('scans central directory metadata without decompressing entries', async () => {
    const { blob, files } = await createMinimalArchive();
    const directory = await scanZipDirectory(blob);
    expect(directory.byPath.has('manifest.json')).toBe(true);
    expect(directory.byPath.get('manifest.json')?.isDirectory).toBe(false);
    expect(directory.entries.every((entry) => !entry.isDirectory)).toBe(true);
    expect(directory.totalUncompressedBytes).toBe(
      Object.values(files).reduce((total, bytes) => total + bytes.byteLength, 0),
    );
  });
});
