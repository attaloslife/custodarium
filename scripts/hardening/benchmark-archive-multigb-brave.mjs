/**
 * Headed Brave/Chrome multi-GB (~4.2 GiB) archive round-trip benchmark.
 * Seeds 520 products, each linked to an 8 MiB random incompressible document
 * asset (520 x 8 MiB = 4,362,485,760 bytes), exports a full .custodarium ZIP64
 * archive through the real dashboard Archives UI (OPFS streaming sink),
 * downloads it to disk, validates the entire archive with a bounded-memory
 * central-directory-driven streaming Node reader (SHA-256 + bsdtar listing),
 * then imports it into a fresh headed Brave profile through the real Archives UI
 * and verifies counts and sampled bytes.
 *
 * Headed Brave (default) or the Chromium/Chrome MV3 build on Windows; expects
 * unlimitedStorage to allow >4 GiB of extension storage. Branded Chrome ignores
 * --load-extension since Chrome 137, so set CHROME_PATH to an unbranded
 * Chromium/Chrome-for-Testing binary for automated --browser chrome runs.
 * This is a synthetic benchmark, not real user data.
 * Run after the matching build:
 *   npm run build:brave && node scripts/hardening/benchmark-archive-multigb-brave.mjs
 *   npm run build && CHROME_PATH=<chromium exe> node scripts/hardening/benchmark-archive-multigb-brave.mjs --browser chrome
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os, { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInflateRaw, inflateRawSync } from 'node:zlib';
import {
  BRAVE_PATH,
  CHROME_PATH,
  EXTENSION_DIR,
  browserCommand,
  connectToPage,
  discoverExtensionId,
  evaluateJson,
  launchBrave,
  navigateToExtensionPage,
  sleep,
} from '../feasibility/lib/cdp.mjs';

const args = process.argv.slice(2);
function argValue(name, fallback) {
  const index = args.indexOf(name);
  if (index >= 0 && args[index + 1]) return args[index + 1];
  return fallback;
}
const browser = argValue('--browser', 'brave');
if (!['brave', 'chrome'].includes(browser)) {
  throw new Error('Unsupported --browser (use brave or chrome)');
}
const browserPath = browser === 'chrome' ? CHROME_PATH : BRAVE_PATH;
const defaultExtensionDir =
  browser === 'chrome' ? resolve('dist/chrome-mv3') : EXTENSION_DIR;
const extensionDir = resolve(argValue('--extension-dir', defaultExtensionDir));
const resultFile = 'hardening-archive-multigb-' + browser + '-results.json';

const OUT_DIR = join(tmpdir(), 'custodarium-hardening-e2e');
const DOWNLOAD_DIR = join(OUT_DIR, 'multigb-archive-downloads-' + browser);
mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(DOWNLOAD_DIR, { recursive: true });
for (const name of readdirSync(DOWNLOAD_DIR)) {
  rmSync(join(DOWNLOAD_DIR, name), { force: true });
}

const PRODUCT_COUNT = 520;
const ASSET_BYTES = 8 * 1024 * 1024;
const TOTAL_ASSET_BYTES = PRODUCT_COUNT * ASSET_BYTES; // 4,362,485,760 (≈4.06 GiB)
const FOUR_GIB = 4 * 1024 * 1024 * 1024;

async function waitFor(cdp, predicateExpression, label, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  let lastValue;
  while (Date.now() < deadline) {
    lastValue = await evaluateJson(cdp, `Boolean(${predicateExpression})`);
    if (lastValue) return;
    await sleep(120);
  }
  const body = await evaluateJson(cdp, 'document.body.innerText.slice(0, 1200)').catch(() => '');
  throw new Error(`Timed out waiting for ${label}. Last=${lastValue}. Body: ${body}`);
}

async function waitForWithHeap(
  cdp,
  predicateExpression,
  label,
  timeoutMs = 1800000,
  pollMs = 250,
) {
  const started = Date.now();
  let peakHeap = 0;
  let lastValue;
  while (Date.now() - started < timeoutMs) {
    lastValue = await evaluateJson(cdp, `Boolean(${predicateExpression})`);
    if (lastValue) {
      return { ms: Date.now() - started, peakHeapBytes: peakHeap };
    }
    try {
      const heap = await cdp.send('Runtime.getHeapUsage');
      if (heap.usedSize > peakHeap) peakHeap = heap.usedSize;
    } catch {
      // Ignore transient heap sampling failures.
    }
    await sleep(pollMs);
  }
  throw new Error(`Timed out waiting for ${label}. Last=${lastValue}; peakHeap=${peakHeap}`);
}

async function seedLibrary(cdp) {
  const started = Date.now();
  const batchSize = 10;
  for (let offset = 0; offset < PRODUCT_COUNT; offset += batchSize) {
    const end = Math.min(PRODUCT_COUNT, offset + batchSize);
    await evaluateJson(
      cdp,
      `(async () => {
        const now = '2026-12-27T10:00:00.000Z';
        const parts = [];
        for (let part = 0; part < ${ASSET_BYTES} / 65536; part += 1) {
          const chunk = new Uint8Array(65536);
          crypto.getRandomValues(chunk);
          parts.push(chunk);
        }
        const bytes = new Uint8Array(${ASSET_BYTES});
        let offsetBytes = 0;
        for (const part of parts) {
          bytes.set(part, offsetBytes);
          offsetBytes += part.byteLength;
        }
        const toHex = (buffer) => Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
        const records = [];
        for (let i = ${offset}; i < ${end}; i += 1) {
          // Unique per-asset bytes: vary the first 8 bytes deterministically.
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          view.setUint32(0, i, false);
          view.setUint32(4, (i * 2654435761) >>> 0, false);
          const blob = new Blob([bytes.slice()], { type: 'application/pdf' });
          const digest = toHex(await crypto.subtle.digest('SHA-256', bytes));
          const productId = 'big-p-' + i;
          const assetId = 'big-a-' + i;
          const timestamp = new Date(Date.parse(now) + i * 1000).toISOString();
          records.push({
            product: {
              id: productId,
              name: 'Multi-GB Product ' + i,
              description: 'Multi-GB incompressible archive benchmark product ' + i,
              brand: i % 3 === 0 ? 'Acme' : 'Generic',
              model: 'G-' + i,
              retailer: i % 2 === 0 ? 'shop.example' : 'tools.example',
              sourceUrl: 'https://example.test/multigb/' + i,
              canonicalUrl: 'https://example.test/multigb/' + i,
              price: { amount: (100 + i).toFixed(2), currency: 'EUR' },
              status: 'active',
              favourite: false,
              favouriteKey: 0,
              archived: false,
              archivedKey: 0,
              capturedAt: timestamp,
              updatedAt: timestamp,
            },
            asset: {
              id: assetId,
              sha256: digest,
              mimeType: 'application/pdf',
              fileSize: blob.size,
              originalBlob: blob,
              createdAt: timestamp,
            },
            link: {
              id: 'big-pa-' + i,
              productId,
              assetId,
              type: 'document',
              fileName: 'big-document-' + i + '.pdf',
              sourceUrl: 'https://example.test/multigb/' + i + '.pdf',
              isPrimary: false,
              isPrimaryKey: 0,
              displayOrder: 0,
              capturedAt: timestamp,
            },
          });
        }
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('custodarium');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const tx = db.transaction(['products', 'assets', 'product_assets'], 'readwrite');
        const products = tx.objectStore('products');
        const assets = tx.objectStore('assets');
        const links = tx.objectStore('product_assets');
        for (const record of records) {
          products.put(record.product);
          assets.put(record.asset);
          links.put(record.link);
        }
        await new Promise((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
        db.close();
        return true;
      })()`,
    );
  }
  return Date.now() - started;
}

async function openArchiveModal(cdp, extensionId) {
  await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
  await waitFor(
    cdp,
    `document.querySelectorAll('.product-card').length > 0 || document.body.innerText.includes('Your product library is empty')`,
    'dashboard loaded',
  );
  await evaluateJson(
    cdp,
    `(() => {
      const button = document.querySelector('.library__archive-button');
      if (!button) throw new Error('Archives button missing');
      button.click();
      return true;
    })()`,
  );
  await waitFor(cdp, `Boolean(document.querySelector('.modal--archive'))`, 'archive modal open');
}

async function readDbSummary(cdp) {
  return evaluateJson(
    cdp,
    `(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('custodarium');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = db.transaction(['products', 'assets', 'product_assets'], 'readonly');
      const requestToPromise = (request) => new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const [products, assets, productAssets, first] = await Promise.all([
        requestToPromise(tx.objectStore('products').count()),
        requestToPromise(tx.objectStore('assets').count()),
        requestToPromise(tx.objectStore('product_assets').count()),
        requestToPromise(tx.objectStore('assets').get('big-a-${PRODUCT_COUNT - 1}')),
      ]);
      const lastBytes = first ? new Uint8Array(await first.originalBlob.slice(0, 8).arrayBuffer()) : null;
      db.close();
      return {
        products,
        assets,
        productAssets,
        lastAssetSize: first?.originalBlob?.size ?? null,
        lastAssetMime: first?.mimeType ?? null,
        lastAssetPrefixHex: lastBytes ? Array.from(lastBytes, (b) => b.toString(16).padStart(2, '0')).join('') : null,
      };
    })()`,
  );
}

async function waitForDownload(filename, timeoutMs = 600000) {
  const filePath = join(DOWNLOAD_DIR, filename);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(filePath) && !existsSync(`${filePath}.crdownload`)) {
      const size = statSync(filePath).size;
      if (size > FOUR_GIB) return { path: filePath, size };
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for downloaded multi-GB archive ${filename}`);
}

function parseZipDirectory(archivePath) {
  const fileSize = statSync(archivePath).size;
  const fd = openSync(archivePath, 'r');
  const readAt = (position, length) => {
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const count = readSync(fd, buffer, read, length - read, position + read);
      if (count <= 0) throw new Error('Unexpected end of archive while reading.');
      read += count;
    }
    return buffer;
  };
  try {
    const tailLength = Math.min(65557, fileSize);
    const tail = readAt(fileSize - tailLength, tailLength);
    let eocd = -1;
    for (let index = tail.length - 22; index >= 0; index -= 1) {
      if (tail.readUInt32LE(index) === 0x06054b50) {
        eocd = index;
        break;
      }
    }
    if (eocd < 0) throw new Error('Missing ZIP end-of-central-directory.');
    let entriesTotal = tail.readUInt16LE(eocd + 10);
    let centralSize = tail.readUInt32LE(eocd + 12);
    let centralOffset = tail.readUInt32LE(eocd + 16);
    if (entriesTotal === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
      const eocdOffset = fileSize - tailLength + eocd;
      const locator = readAt(eocdOffset - 20, 20);
      if (locator.readUInt32LE(0) !== 0x07064b50) {
        throw new Error('Missing ZIP64 end-of-central-directory locator.');
      }
      const zip64Offset = Number(locator.readBigUInt64LE(8));
      const zip64 = readAt(zip64Offset, 56);
      if (zip64.readUInt32LE(0) !== 0x06064b50) {
        throw new Error('Invalid ZIP64 end-of-central-directory.');
      }
      entriesTotal = Number(zip64.readBigUInt64LE(32));
      centralSize = Number(zip64.readBigUInt64LE(40));
      centralOffset = Number(zip64.readBigUInt64LE(48));
    }
    if (
      !Number.isSafeInteger(centralOffset) ||
      !Number.isSafeInteger(centralSize) ||
      centralOffset + centralSize > fileSize
    ) {
      throw new Error('ZIP central directory range is invalid.');
    }
    const central = readAt(centralOffset, centralSize);
    const entries = [];
    const byPath = new Map();
    let position = 0;
    for (let index = 0; index < entriesTotal; index += 1) {
      if (central.readUInt32LE(position) !== 0x02014b50) {
        throw new Error('Invalid ZIP central directory header.');
      }
      const flags = central.readUInt16LE(position + 8);
      const method = central.readUInt16LE(position + 10);
      let compressedSize = central.readUInt32LE(position + 20);
      let uncompressedSize = central.readUInt32LE(position + 24);
      const nameLength = central.readUInt16LE(position + 28);
      const extraLength = central.readUInt16LE(position + 30);
      const commentLength = central.readUInt16LE(position + 32);
      let localHeaderOffset = central.readUInt32LE(position + 42);
      const path = central
        .subarray(position + 46, position + 46 + nameLength)
        .toString('utf8');
      const extra = central.subarray(
        position + 46 + nameLength,
        position + 46 + nameLength + extraLength,
      );
      let extraPosition = 0;
      while (extraPosition + 4 <= extra.length) {
        const id = extra.readUInt16LE(extraPosition);
        const length = extra.readUInt16LE(extraPosition + 2);
        if (id === 0x0001) {
          let valuePosition = extraPosition + 4;
          if (uncompressedSize === 0xffffffff) {
            uncompressedSize = Number(extra.readBigUInt64LE(valuePosition));
            valuePosition += 8;
          }
          if (compressedSize === 0xffffffff) {
            compressedSize = Number(extra.readBigUInt64LE(valuePosition));
            valuePosition += 8;
          }
          if (localHeaderOffset === 0xffffffff) {
            localHeaderOffset = Number(extra.readBigUInt64LE(valuePosition));
            valuePosition += 8;
          }
        }
        extraPosition += 4 + length;
      }
      if (
        compressedSize === 0xffffffff ||
        uncompressedSize === 0xffffffff ||
        localHeaderOffset === 0xffffffff ||
        !Number.isSafeInteger(compressedSize) ||
        !Number.isSafeInteger(uncompressedSize) ||
        !Number.isSafeInteger(localHeaderOffset)
      ) {
        throw new Error(`Unresolved ZIP64 fields for ${path}.`);
      }
      const local = readAt(localHeaderOffset, 30);
      if (local.readUInt32LE(0) !== 0x04034b50) {
        throw new Error(`Invalid local header for ${path}.`);
      }
      const localNameLength = local.readUInt16LE(26);
      const localExtraLength = local.readUInt16LE(28);
      const localName = readAt(localHeaderOffset + 30, localNameLength).toString('utf8');
      if (localName !== path) throw new Error(`Local/central header name mismatch for ${path}.`);
      const dataOffset = localHeaderOffset + 30 + localNameLength + localExtraLength;
      if (method !== 0 && method !== 8) {
        throw new Error(`Unsupported compression method ${method} for ${path}.`);
      }
      if (dataOffset + compressedSize > centralOffset) {
        throw new Error(`ZIP entry data range is out of bounds for ${path}.`);
      }
      const entry = {
        path,
        flags,
        method,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
        dataOffset,
      };
      entries.push(entry);
      byPath.set(path, entry);
      position += 46 + nameLength + extraLength + commentLength;
    }
    if (position !== central.length) {
      throw new Error('ZIP central directory has trailing bytes.');
    }
    const ordered = [...entries].sort(
      (left, right) => left.localHeaderOffset - right.localHeaderOffset,
    );
    for (let index = 0; index < ordered.length - 1; index += 1) {
      const current = ordered[index];
      const next = ordered[index + 1];
      if (current.dataOffset + current.compressedSize > next.localHeaderOffset) {
        throw new Error('ZIP entries overlap.');
      }
    }
    return {
      fileSize,
      entries,
      byPath,
      readAt,
      close: () => closeSync(fd),
    };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

async function hashZipEntry(archivePath, entry) {
  const hash = createHash('sha256');
  let size = 0;
  const consume = (chunk) => {
    size += chunk.length;
    hash.update(chunk);
  };
  if (entry.compressedSize > 0) {
    const end = entry.dataOffset + entry.compressedSize - 1;
    await new Promise((resolve, reject) => {
      const stream = createReadStream(archivePath, { start: entry.dataOffset, end });
      stream.on('error', reject);
      if (entry.method === 0) {
        stream.on('data', consume);
        stream.on('end', resolve);
        return;
      }
      const inflate = createInflateRaw();
      inflate.on('data', consume);
      inflate.on('error', reject);
      inflate.on('end', resolve);
      stream.pipe(inflate);
    });
  }
  return { size, digest: hash.digest('hex') };
}

async function validateArchiveStreaming(archivePath) {
  const started = Date.now();
  const directory = parseZipDirectory(archivePath);
  const files = new Map();
  const digests = new Map();
  const sizes = new Map();
  let assetEntries = 0;
  let assetBytesTotal = 0;
  let totalUncompressedBytes = 0;
  let maxCompressedChunkBytes = 0;
  try {
    for (const entry of directory.entries) {
      if (entry.path.endsWith('/')) continue;
      const isAsset = entry.path.startsWith('assets/');
      if (isAsset && entry.method !== 0) {
        throw new Error(`Expected stored asset bytes for ${entry.path}.`);
      }
      if (!isAsset && entry.uncompressedSize > 4 * 1024 * 1024) {
        throw new Error(`Unexpected large JSON/archive metadata entry ${entry.path}.`);
      }
      const result = await hashZipEntry(archivePath, entry);
      if (result.size !== entry.uncompressedSize) {
        throw new Error(
          `Archive entry ${entry.path} size ${result.size} does not match ${entry.uncompressedSize}.`,
        );
      }
      digests.set(entry.path, result.digest);
      sizes.set(entry.path, result.size);
      totalUncompressedBytes += result.size;
      if (isAsset) {
        assetEntries += 1;
        assetBytesTotal += result.size;
        if (entry.compressedSize > maxCompressedChunkBytes) {
          maxCompressedChunkBytes = entry.compressedSize;
        }
      } else {
        const raw = directory.readAt(entry.dataOffset, entry.compressedSize);
        files.set(entry.path, entry.method === 0 ? raw : inflateRawSync(raw));
      }
    }
  } finally {
    directory.close();
  }

  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  const checksums = JSON.parse(files.get('integrity/checksums.json').toString('utf8')).checksums;
  const dataAssets = JSON.parse(files.get('data/assets.json').toString('utf8'));
  const dataProducts = JSON.parse(files.get('data/products.json').toString('utf8'));
  const productsWithAssets = dataAssets.filter((asset) => digests.has(asset.path));
  let checksumMismatches = 0;
  for (const [path, digest] of Object.entries(checksums)) {
    if (digests.get(path) !== digest) checksumMismatches += 1;
  }
  let externalListEntries = null;
  let externalListError = null;
  try {
    const list = execFileSync('tar', ['-tf', archivePath], {
      encoding: 'utf8',
      timeout: 180000,
      maxBuffer: 16 * 1024 * 1024,
    });
    externalListEntries = list.split(/\r?\n/).filter(Boolean).length;
  } catch (error) {
    externalListError = String(error?.message ?? error);
  }
  return {
    validationMs: Date.now() - started,
    manifest: {
      format: manifest.format,
      formatVersion: manifest.formatVersion,
      archiveType: manifest.archiveType,
      products: manifest.contents?.products,
      assets: manifest.contents?.assets,
      productAssets: manifest.contents?.productAssets,
    },
    entryCount: digests.size,
    assetEntryCount: assetEntries,
    assetBytesTotal,
    totalUncompressedBytes,
    maxAssetEntryBytesRead: maxCompressedChunkBytes,
    checksumEntryCount: Object.keys(checksums).length,
    checksumMismatches,
    dataProducts: dataProducts.length,
    dataAssets: dataAssets.length,
    productsWithAssets: productsWithAssets.length,
    externalListEntries,
    externalListError,
  };
}
async function exportBenchmark(environment) {
  const brave = await launchBrave({
    port: 9372,
    headless: false,
    downloadPath: DOWNLOAD_DIR,
    browserPath,
    extensionDir,
    extraArgs: ['--window-size=1280,800'],
  });
  try {
    const extensionId = await discoverExtensionId(brave.port);
    const cdp = await connectToPage(brave.port);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Page.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: DOWNLOAD_DIR,
    }).catch(() => undefined);
    await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
    await waitFor(cdp, `document.body.innerText.includes('Your product library is empty')`, 'empty dashboard');
    console.error('[multigb] seeding 520 x 8 MiB blobs');
    const seedMs = await seedLibrary(cdp);
    console.error(`[multigb] seeded in ${seedMs} ms; opening archive modal`);
    await openArchiveModal(cdp, extensionId);
    await evaluateJson(
      cdp,
      `document.querySelector('.modal--archive input[name="archive-export-scope"][value="full"]').click()`,
    );
    await sleep(100);
    const heapBefore = await cdp.send('Runtime.getHeapUsage');
    await evaluateJson(
      cdp,
      `(() => {
        const button = Array.from(document.querySelectorAll('.modal--archive button')).find((el) => el.textContent.trim() === 'Export archive');
        if (!button || button.disabled) throw new Error('Export button missing/disabled');
        button.click();
        return true;
      })()`,
    );
    const exportWait = await waitForWithHeap(
      cdp,
      `document.querySelector('[aria-labelledby="archive-export-heading"] .archive-result')?.textContent.includes('Exported ${PRODUCT_COUNT} products') ?? false`,
      'full multi-GB export result',
      1800000,
    );
    console.error(`[multigb] export UI finished in ${exportWait.ms} ms`);
    const exportStatus = await evaluateJson(
      cdp,
      `document.querySelector('[aria-labelledby="archive-export-heading"] .archive-result')?.textContent ?? ''`,
    );
    const heapAfter = await cdp.send('Runtime.getHeapUsage');
    const filename = exportStatus.match(/to (custodarium-full-\S+\.custodarium)\./)?.[1] ?? '';
    if (!filename) throw new Error(`Could not parse archive filename from: ${exportStatus}`);
    const downloadStarted = Date.now();
    console.error(`[multigb] waiting for download ${filename}`);
    const downloaded = await waitForDownload(filename, 600000);
    const downloadMs = Date.now() - downloadStarted;
    console.error(`[multigb] downloaded ${downloaded.size} bytes in ${downloadMs} ms; validating`);
    const validation = await validateArchiveStreaming(downloaded.path);
    console.error(`[multigb] validated in ${validation.validationMs} ms`);
    cdp.close();
    return {
      environment,
      seedMs,
      exportMs: exportWait.ms,
      exportStatus,
      filename,
      archiveBytes: downloaded.size,
      downloadMs,
      exportHeapBytes: {
        before: heapBefore.usedSize,
        peakDuring: exportWait.peakHeapBytes,
        after: heapAfter.usedSize,
      },
      archive: validation,
      path: downloaded.path,
    };
  } finally {
    await brave.close();
  }
}

async function importBenchmark(archivePath) {
  const brave = await launchBrave({
    port: 9373,
    headless: false,
    browserPath,
    extensionDir,
    extraArgs: ['--window-size=1280,800'],
  });
  try {
    const extensionId = await discoverExtensionId(brave.port);
    const cdp = await connectToPage(brave.port);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
    await waitFor(cdp, `document.body.innerText.includes('Your product library is empty')`, 'empty import dashboard');
    await openArchiveModal(cdp, extensionId);
    await cdp.send('DOM.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await cdp.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '.modal--archive input[type="file"]',
    });
    if (!nodeId) throw new Error('Archive file input missing');
    await cdp.send('DOM.setFileInputFiles', { nodeId, files: [archivePath] });
    await waitFor(
      cdp,
      `(() => {
        const input = document.querySelector('.modal--archive input[type="file"]');
        const button = Array.from(document.querySelectorAll('.modal--archive button')).find((el) => el.textContent.trim() === 'Import archive');
        return Boolean(input?.files?.length === 1 && button && !button.disabled);
      })()`,
      'multi-GB archive selected for import',
      60000,
    );
    const heapBefore = await cdp.send('Runtime.getHeapUsage');
    await evaluateJson(
      cdp,
      `(() => {
        const button = Array.from(document.querySelectorAll('.modal--archive button')).find((el) => el.textContent.trim() === 'Import archive');
        if (!button || button.disabled) throw new Error('Import button missing/disabled');
        button.click();
        return true;
      })()`,
    );
    console.error('[multigb] importing archive in fresh profile');
    const importWait = await waitForWithHeap(
      cdp,
      `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent.includes('${PRODUCT_COUNT} products added') ?? false`,
      'multi-GB import result',
      1800000,
    );
    console.error(`[multigb] import UI finished in ${importWait.ms} ms`);
    const importStatus = await evaluateJson(
      cdp,
      `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent ?? ''`,
    );
    const heapAfter = await cdp.send('Runtime.getHeapUsage');
    const counts = await readDbSummary(cdp);
    cdp.close();
    return {
      importMs: importWait.ms,
      importStatus,
      importHeapBytes: {
        before: heapBefore.usedSize,
        peakDuring: importWait.peakHeapBytes,
        after: heapAfter.usedSize,
      },
      counts,
    };
  } finally {
    await brave.close();
  }
}

async function main() {
  const probe = await launchBrave({
    port: 9371,
    headless: false,
    browserPath,
    extensionDir,
    extraArgs: ['--window-size=1280,800'],
  });
  let version;
  try {
    version = await browserCommand(probe.port, 'Browser.getVersion');
  } finally {
    await probe.close();
  }
  const environment = {
    platform: process.platform,
    release: os.release(),
    arch: os.arch(),
    node: process.version,
    totalMemoryBytes: os.totalmem(),
    cpus: os.cpus().length,
    cpuModel: os.cpus()[0]?.model ?? null,
    generatedAt: new Date().toISOString(),
    headed: true,
    browser: {
      name: browser,
      executable: browserPath,
      product: version.product,
      userAgent: version.userAgent,
      jsVersion: version.jsVersion,
    },
    extensionDir,
    syntheticData: {
      products: PRODUCT_COUNT,
      assets: PRODUCT_COUNT,
      assetType: 'application/pdf',
      assetBytesEach: ASSET_BYTES,
      totalAssetBytes: TOTAL_ASSET_BYTES,
      note: 'Random incompressible bytes seeded directly into IndexedDB (not valid PDFs; archive treats assets as opaque originals).',
    },
  };
  const exportResult = await exportBenchmark(environment);
  const importResult = await importBenchmark(exportResult.path);
  const checks = {
    archiveOver4GiB:
      exportResult.archiveBytes > FOUR_GIB &&
      exportResult.archive.totalUncompressedBytes > FOUR_GIB,
    exportStatus: exportResult.exportStatus.includes(
      `Exported ${PRODUCT_COUNT} products, ${PRODUCT_COUNT} files`,
    ),
    manifestCounts:
      exportResult.archive.manifest.products === PRODUCT_COUNT &&
      exportResult.archive.manifest.assets === PRODUCT_COUNT &&
      exportResult.archive.manifest.productAssets === PRODUCT_COUNT &&
      exportResult.archive.dataProducts === PRODUCT_COUNT &&
      exportResult.archive.dataAssets === PRODUCT_COUNT &&
      exportResult.archive.productsWithAssets === PRODUCT_COUNT,
    entries:
      exportResult.archive.assetEntryCount === PRODUCT_COUNT &&
      exportResult.archive.entryCount > PRODUCT_COUNT + 10,
    incompressibleBytes:
      exportResult.archive.assetBytesTotal === TOTAL_ASSET_BYTES &&
      exportResult.archiveBytes > TOTAL_ASSET_BYTES,
    checksums: exportResult.archive.checksumMismatches === 0,
    externalZip64List:
      exportResult.archive.externalListEntries === exportResult.archive.entryCount,
    importStatus: importResult.importStatus.includes(`${PRODUCT_COUNT} products added`),
    importCounts:
      importResult.counts.products === PRODUCT_COUNT &&
      importResult.counts.assets === PRODUCT_COUNT &&
      importResult.counts.productAssets === PRODUCT_COUNT &&
      importResult.counts.lastAssetSize === ASSET_BYTES &&
      importResult.counts.lastAssetMime === 'application/pdf',
    importSamplePrefix:
      importResult.counts.lastAssetPrefixHex ===
      (() => {
        const i = PRODUCT_COUNT - 1;
        const bytes = new Uint8Array(8);
        const view = new DataView(bytes.buffer);
        view.setUint32(0, i, false);
        view.setUint32(4, (i * 2654435761) >>> 0, false);
        return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      })(),
  };
  const results = {
    environment,
    export: exportResult,
    import: importResult,
    assertions: checks,
    note: `Headed ${browser === 'chrome' ? 'Chromium/Chrome' : 'Brave'} multi-GB (~4.06 GiB) synthetic incompressible-media full-archive round trip through the production dashboard UI; JS heap peaks are renderer JS heap samples. Cross-OS and Firefox round trips remain separate manual gates.`,
  };
  writeFileSync(
    join(OUT_DIR, resultFile),
    JSON.stringify(results, null, 2),
  );
  console.log(JSON.stringify(results, null, 2));
  const failed = Object.entries(checks).filter(([, value]) => !value);
  if (failed.length > 0) {
    throw new Error(`Multi-GB archive assertions failed: ${failed.map(([key]) => key).join(', ')}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
