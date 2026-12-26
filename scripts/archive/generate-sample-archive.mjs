/**
 * Generates the deterministic synthetic sample archive used by interoperability tests.
 * Uses only Node built-ins (zlib/crypto) so it is an independent ZIP producer rather than
 * exercising Custodarium's own writer. Run:
 *   node scripts/archive/generate-sample-archive.mjs
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUTPUT = resolve(ROOT, 'tests/fixtures/archive/sample-library.custodarium');

const FIXED_TIME = '2026-01-02T03:04:05.000Z';
const DOS_TIME = ((3 << 11) | (4 << 5) | (5 >> 1)) & 0xffff;
const DOS_DATE = (((2026 - 1980) << 9) | (1 << 5) | 2) & 0xffff;

const CRC_TABLE = new Uint32Array(256);
for (let index = 0; index < 256; index += 1) {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  CRC_TABLE[index] = value >>> 0;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function jsonBytes(value) {
  return new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`);
}

const encoder = new TextEncoder();

// Valid 1x1 transparent PNG.
const imageBytes = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  ),
);
const imageSha = sha256(imageBytes);
const imagePath = `assets/images/${imageSha}.png`;

const documentBytes = encoder.encode(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% synthetic sample datasheet\n%%EOF\n',
);
const documentSha = sha256(documentBytes);
const documentPath = `assets/documents/${documentSha}.pdf`;

const products = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Sample Precision Multimeter',
    description: 'Synthetic sample record for portable archive interoperability tests.',
    brand: 'Sample Instruments',
    model: 'SM-100',
    identifiers: { asin: 'SAMPLE0001' },
    retailer: 'amazon',
    retailerProductId: 'SAMPLE0001',
    sourceUrl: 'https://www.amazon.example/dp/SAMPLE0001',
    canonicalUrl: 'https://www.amazon.example/dp/SAMPLE0001',
    selectedVariation: { colour: 'red' },
    price: { amount: '99.95', currency: 'EUR' },
    rating: { value: '4.5', scale: 5 },
    ratingCount: 42,
    status: 'active',
    favourite: true,
    favouriteKey: 1,
    archived: false,
    archivedKey: 0,
    capturedAt: FIXED_TIME,
    updatedAt: FIXED_TIME,
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Sample Bench Lamp',
    description: 'Second independent retailer record linked to the multimeter.',
    retailer: 'ebay',
    retailerProductId: 'SAMPLE-EBAY-1',
    sourceUrl: 'https://www.ebay.example/itm/SAMPLE-EBAY-1',
    price: { amount: '39.00', currency: 'EUR' },
    status: 'active',
    favourite: false,
    favouriteKey: 0,
    archived: true,
    archivedKey: 1,
    capturedAt: FIXED_TIME,
    updatedAt: FIXED_TIME,
  },
];

const specifications = [
  {
    id: '33333333-3333-4333-8333-333333333333',
    productId: products[0].id,
    section: 'Electrical',
    name: 'Voltage',
    value: '1000',
    unit: 'V',
    displayOrder: 0,
  },
];

const folders = [
  {
    id: '44444444-4444-4444-8444-444444444444',
    parentId: null,
    name: 'Sample Tools',
    displayOrder: 0,
    createdAt: FIXED_TIME,
    updatedAt: FIXED_TIME,
  },
  {
    id: '55555555-5555-4555-8555-555555555555',
    parentId: '44444444-4444-4444-8444-444444444444',
    name: 'Sample Bench',
    displayOrder: 0,
    createdAt: FIXED_TIME,
    updatedAt: FIXED_TIME,
  },
];

const assets = [
  {
    id: '66666666-6666-4666-8666-666666666666',
    sha256: imageSha,
    mimeType: 'image/png',
    fileSize: imageBytes.byteLength,
    width: 1,
    height: 1,
    createdAt: FIXED_TIME,
    path: imagePath,
  },
  {
    id: '77777777-7777-4777-8777-777777777777',
    sha256: documentSha,
    mimeType: 'application/pdf',
    fileSize: documentBytes.byteLength,
    createdAt: FIXED_TIME,
    path: documentPath,
  },
];

const productAssets = [
  {
    id: '88888888-8888-4888-8888-888888888888',
    productId: products[0].id,
    assetId: assets[0].id,
    type: 'image',
    fileName: 'sample-meter.png',
    sourceUrl: 'https://www.amazon.example/images/sample-meter.png',
    isPrimary: true,
    isPrimaryKey: 1,
    displayOrder: 0,
    capturedAt: FIXED_TIME,
  },
  {
    id: '99999999-9999-4999-8999-999999999999',
    productId: products[1].id,
    assetId: assets[1].id,
    type: 'document',
    fileName: 'sample-datasheet.pdf',
    isPrimary: false,
    isPrimaryKey: 0,
    displayOrder: 0,
    capturedAt: FIXED_TIME,
  },
];

const productFolders = [
  { productId: products[0].id, folderId: folders[1].id, addedAt: FIXED_TIME },
  { productId: products[1].id, folderId: folders[0].id, addedAt: FIXED_TIME },
];

const productLinks = [
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    productIdA: products[0].id,
    productIdB: products[1].id,
    relationshipType: 'same_product',
    createdAt: FIXED_TIME,
  },
];

const notes = [
  {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    productId: products[0].id,
    content: 'Synthetic sample note for interoperability testing.',
    format: 'plain',
    createdAt: FIXED_TIME,
    updatedAt: FIXED_TIME,
  },
];

const tags = [
  {
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    name: 'sample-tool',
    createdAt: FIXED_TIME,
  },
];

const productTags = [{ productId: products[0].id, tagId: tags[0].id }];

const settings = [
  ['defaultImageCount', 1],
  ['importConcurrency', 3],
  ['language', 'en'],
  ['libraryView', 'grid'],
  ['maxGalleryImages', 3],
  ['revisitNotices', true],
  ['snapshotEnabled', false],
  ['theme', 'dark'],
].map(([key, value]) => ({ key, value, updatedAt: FIXED_TIME }));

const data = {
  'data/products.json': products,
  'data/specifications.json': specifications,
  'data/folders.json': folders,
  'data/assets.json': assets,
  'data/product_assets.json': productAssets,
  'data/product_folders.json': productFolders,
  'data/product_links.json': productLinks,
  'data/notes.json': notes,
  'data/tags.json': tags,
  'data/product_tags.json': productTags,
};

const manifest = {
  format: 'custodarium',
  formatVersion: '1.0',
  schemaVersion: 1,
  applicationVersion: '0.7.0-sample',
  archiveId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  libraryId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  archiveType: 'full',
  createdAt: FIXED_TIME,
  application: 'Custodarium',
  publisher: 'Custodarium',
  encoding: 'UTF-8',
  contents: {
    products: products.length,
    specifications: specifications.length,
    folders: folders.length,
    assets: assets.length,
    productAssets: productAssets.length,
    productFolders: productFolders.length,
    productLinks: productLinks.length,
    notes: notes.length,
    tags: tags.length,
    productTags: productTags.length,
    settings: settings.length,
  },
  includesSettings: true,
  integrityAlgorithm: 'SHA-256',
};

const readme = encoder.encode(
  [
    'Custodarium synthetic sample archive',
    '====================================',
    'This archive is generated for interoperability and security tests.',
    'All product data, notes and binary files are synthetic.',
    'Integrity SHA-256 checksums prove archive consistency, not origin or authenticity.',
    'The archive is unencrypted standard ZIP/ZIP64 with UTF-8 JSON and original files.',
    '',
  ].join('\n'),
);

const entries = [];
const checksums = {};
function addEntry(path, bytes, compress) {
  checksums[path] = sha256(bytes);
  entries.push({ path, bytes, compress });
}

addEntry('manifest.json', jsonBytes(manifest), true);
addEntry('README.txt', readme, true);
for (const [path, value] of Object.entries(data)) {
  addEntry(path, jsonBytes(value), true);
}
addEntry('settings/preferences.json', jsonBytes(settings), true);
// Already-compressed / binary assets are stored unchanged.
addEntry(imagePath, imageBytes, false);
addEntry(documentPath, documentBytes, false);
addEntry(
  'integrity/checksums.json',
  jsonBytes({ algorithm: 'SHA-256', checksums }),
  true,
);

function buildZip(zipEntries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of zipEntries) {
    const nameBytes = encoder.encode(entry.path);
    const dataBytes = entry.compress ? new Uint8Array(deflateRawSync(entry.bytes)) : entry.bytes;
    const method = entry.compress ? 8 : 0;
    const local = new Uint8Array(30 + nameBytes.byteLength);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, method, true);
    localView.setUint16(10, DOS_TIME, true);
    localView.setUint16(12, DOS_DATE, true);
    localView.setUint32(14, crc32(entry.bytes), true);
    localView.setUint32(18, dataBytes.byteLength, true);
    localView.setUint32(22, entry.bytes.byteLength, true);
    localView.setUint16(26, nameBytes.byteLength, true);
    localView.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.byteLength);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, method, true);
    centralView.setUint16(12, DOS_TIME, true);
    centralView.setUint16(14, DOS_DATE, true);
    centralView.setUint32(16, crc32(entry.bytes), true);
    centralView.setUint32(20, dataBytes.byteLength, true);
    centralView.setUint32(24, entry.bytes.byteLength, true);
    centralView.setUint16(28, nameBytes.byteLength, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    localParts.push(local, dataBytes);
    centralParts.push(central);
    offset += local.byteLength + dataBytes.byteLength;
  }
  const centralSize = centralParts.reduce((total, part) => total + part.byteLength, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, zipEntries.length, true);
  eocdView.setUint16(10, zipEntries.length, true);
  eocdView.setUint32(12, centralSize, true);
  eocdView.setUint32(16, offset, true);
  return new Uint8Array(Buffer.concat([...localParts, ...centralParts, eocd]));
}

const zip = buildZip(entries);
mkdirSync(dirname(OUTPUT), { recursive: true });
writeFileSync(OUTPUT, zip);
console.log(`Wrote ${OUTPUT} (${zip.byteLength} bytes, ${entries.length} entries)`);
