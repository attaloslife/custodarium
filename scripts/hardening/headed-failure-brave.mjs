/**
 * Headed Brave failure-mode / interrupted-write hardening checks.
 *
 * 1. Interrupts a real archive import after OPFS staging has started by force-killing
 *    the browser process tree, then restarts the same profile and verifies that no
 *    partial database rows were committed. A subsequent real import must remove the
 *    stale staged directory (guarded by Web Locks) and succeed. An invalid archive
 *    must leave the library unchanged and leave no staging directory behind.
 * 2. Interrupts a real OPFS-backed archive export mid-write, restarts the same profile,
 *    verifies the library is intact, then confirms the next export removes the stale
 *    unlocked export file and completes normally.
 *
 * Synthetic data only. Requires Brave; run after: npm run build:brave
 *   node scripts/hardening/headed-failure-brave.mjs
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import {
  connectToPage,
  discoverExtensionId,
  evaluateJson,
  launchBrave,
  navigateToExtensionPage,
  sleep,
} from '../feasibility/lib/cdp.mjs';

const OUT_DIR = join(tmpdir(), 'custodarium-hardening-e2e');
const DOWNLOAD_DIR = join(OUT_DIR, 'failure-export-downloads');
mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(DOWNLOAD_DIR, { recursive: true });
for (const name of readdirSync(DOWNLOAD_DIR)) {
  rmSync(join(DOWNLOAD_DIR, name), { force: true });
}
const INVALID_ARCHIVE = join(OUT_DIR, 'failure-invalid.custodarium');
writeFileSync(INVALID_ARCHIVE, 'not a zip archive');
const ARCHIVE_PATH = join(OUT_DIR, 'failure-large-import.custodarium');
const SAMPLE_ARCHIVE = new URL('../../tests/fixtures/archive/sample-library.custodarium', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

const PRODUCT_COUNT = 48;
const ASSET_BYTES = 2 * 1024 * 1024;
const FIXED_TIME = '2026-12-27T10:00:00.000Z';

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
  for (let index = 0; index < bytes.byteLength; index += 1) {
    crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}
function jsonBytes(value) {
  return new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`);
}

function buildSyntheticArchive() {
  const products = [];
  const assets = [];
  const productAssets = [];
  const entries = [];
  const checksums = {};
  const base = new Uint8Array(ASSET_BYTES);
  let state = 0x9e3779b9;
  for (let index = 0; index < base.length; index += 1) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    base[index] = state & 0xff;
  }
  for (let index = 0; index < PRODUCT_COUNT; index += 1) {
    const productId = `failure-product-${index}`;
    const assetId = `failure-asset-${index}`;
    const bytes = new Uint8Array(base);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, index, false);
    view.setUint32(4, (index * 2654435761) >>> 0, false);
    const digest = sha256(bytes);
    const path = `assets/documents/${digest}.pdf`;
    const timestamp = new Date(Date.parse(FIXED_TIME) + index * 1000).toISOString();
    products.push({
      id: productId,
      name: `Failure Test Product ${index}`,
      description: 'Synthetic interrupted-write hardening product.',
      brand: 'Synthetic',
      model: `F-${index}`,
      retailer: index % 2 === 0 ? 'shop.example' : 'tools.example',
      sourceUrl: `https://example.test/failure/${index}`,
      canonicalUrl: `https://example.test/failure/${index}`,
      price: { amount: (100 + index).toFixed(2), currency: 'EUR' },
      status: 'active',
      favourite: false,
      favouriteKey: 0,
      archived: false,
      archivedKey: 0,
      capturedAt: timestamp,
      updatedAt: timestamp,
    });
    assets.push({
      id: assetId,
      sha256: digest,
      mimeType: 'application/pdf',
      fileSize: bytes.byteLength,
      createdAt: timestamp,
      path,
    });
    productAssets.push({
      id: `failure-link-${index}`,
      productId,
      assetId,
      type: 'document',
      fileName: `failure-document-${index}.pdf`,
      sourceUrl: `https://example.test/failure/${index}.pdf`,
      isPrimary: false,
      isPrimaryKey: 0,
      displayOrder: 0,
      capturedAt: timestamp,
    });
    checksums[path] = digest;
    entries.push({ path, bytes, compress: false });
  }
  const settings = [
    ['defaultImageCount', 1],
    ['importConcurrency', 3],
    ['language', 'en'],
    ['libraryView', 'grid'],
    ['maxGalleryImages', 3],
    ['revisitNotices', true],
    ['snapshotEnabled', false],
    ['theme', 'system'],
  ].map(([key, value]) => ({ key, value, updatedAt: FIXED_TIME }));
  const data = {
    'data/products.json': products,
    'data/specifications.json': [],
    'data/folders.json': [],
    'data/assets.json': assets,
    'data/product_assets.json': productAssets,
    'data/product_folders.json': [],
    'data/product_links.json': [],
    'data/notes.json': [],
    'data/tags.json': [],
    'data/product_tags.json': [],
  };
  const manifest = {
    format: 'custodarium',
    formatVersion: '1.0',
    schemaVersion: 1,
    applicationVersion: '0.9.5-failure-test',
    archiveId: '12121212-1212-4212-8212-121212121212',
    libraryId: '34343434-3434-4434-8434-343434343434',
    archiveType: 'full',
    createdAt: FIXED_TIME,
    application: 'Custodarium',
    publisher: 'Custodarium',
    encoding: 'UTF-8',
    contents: {
      products: products.length,
      specifications: 0,
      folders: 0,
      assets: assets.length,
      productAssets: productAssets.length,
      productFolders: 0,
      productLinks: 0,
      notes: 0,
      tags: 0,
      productTags: 0,
      settings: settings.length,
    },
    includesSettings: true,
    integrityAlgorithm: 'SHA-256',
  };
  const readme = new TextEncoder().encode(
    [
      'Custodarium failure-mode synthetic archive',
      '==========================================',
      'Generated for interrupted-write hardening tests only.',
      'All records and binary files are synthetic.',
      'Integrity SHA-256 checksums prove archive consistency, not origin or authenticity.',
      '',
    ].join('\n'),
  );
  const addEntry = (path, bytes, compress) => {
    checksums[path] = sha256(bytes);
    entries.unshift({ path, bytes, compress });
  };
  addEntry('manifest.json', jsonBytes(manifest), true);
  addEntry('README.txt', readme, true);
  for (const [path, value] of Object.entries(data)) {
    addEntry(path, jsonBytes(value), true);
  }
  addEntry('settings/preferences.json', jsonBytes(settings), true);
  entries.push({
    path: 'integrity/checksums.json',
    bytes: jsonBytes({ algorithm: 'SHA-256', checksums }),
    compress: true,
  });

  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.path);
    const payload = entry.compress ? new Uint8Array(deflateRawSync(entry.bytes)) : entry.bytes;
    const method = entry.compress ? 8 : 0;
    const crc = crc32(entry.bytes);
    const local = new Uint8Array(30 + nameBytes.byteLength);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, payload.byteLength, true);
    lv.setUint32(22, entry.bytes.byteLength, true);
    lv.setUint16(26, nameBytes.byteLength, true);
    local.set(nameBytes, 30);
    localParts.push(local, payload);

    const central = new Uint8Array(46 + nameBytes.byteLength);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, payload.byteLength, true);
    cv.setUint32(24, entry.bytes.byteLength, true);
    cv.setUint16(28, nameBytes.byteLength, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);
    offset += local.byteLength + payload.byteLength;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.byteLength, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const zip = Buffer.concat([...localParts, ...centralParts, eocd].map((part) => Buffer.from(part)));
  writeFileSync(ARCHIVE_PATH, zip);
  return zip.byteLength;
}

async function waitFor(cdp, predicateExpression, label, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  let lastValue;
  while (Date.now() < deadline) {
    lastValue = await evaluateJson(cdp, `Boolean(${predicateExpression})`);
    if (lastValue) return;
    await sleep(60);
  }
  const body = await evaluateJson(cdp, 'document.body.innerText.slice(0, 1500)').catch(() => '');
  throw new Error(`Timed out waiting for ${label}. Last=${lastValue}. Body: ${body}`);
}

async function openDashboard(brave, expectEmpty) {
  const extensionId = await discoverExtensionId(brave.port);
  const cdp = await connectToPage(brave.port);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp
    .send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOAD_DIR })
    .catch(() => undefined);
  await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
  if (expectEmpty) {
    await waitFor(cdp, `document.body.innerText.includes('Your product library is empty')`, 'empty dashboard');
  } else {
    await waitFor(cdp, `Boolean(document.querySelector('#library-search'))`, 'dashboard loaded');
  }
  return cdp;
}

async function openArchiveModal(cdp) {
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

async function selectArchiveFile(cdp, filePath) {
  await cdp.send('DOM.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await cdp.send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: '.modal--archive input[type="file"]',
  });
  if (!nodeId) throw new Error('Archive file input missing');
  await cdp.send('DOM.setFileInputFiles', { nodeId, files: [filePath] });
  await waitFor(
    cdp,
    `(() => {
      const input = document.querySelector('.modal--archive input[type="file"]');
      const button = Array.from(document.querySelectorAll('.modal--archive button')).find((el) => el.textContent.trim() === 'Import archive');
      return Boolean(input?.files?.length === 1 && button && !button.disabled);
    })()`,
    'archive selected for import',
  );
}

async function clickImport(cdp) {
  await evaluateJson(
    cdp,
    `(() => {
      const button = Array.from(document.querySelectorAll('.modal--archive button')).find((el) => el.textContent.trim() === 'Import archive');
      if (!button || button.disabled) throw new Error('Import button missing/disabled');
      button.click();
      return true;
    })()`,
  );
}

async function clickExport(cdp) {
  await evaluateJson(
    cdp,
    `(() => {
      const full = document.querySelector('.modal--archive input[name="archive-export-scope"][value="full"]');
      if (full && !full.checked) full.click();
      const button = Array.from(document.querySelectorAll('.modal--archive button')).find((el) => el.textContent.trim() === 'Export archive');
      if (!button || button.disabled) throw new Error('Export button missing/disabled');
      button.click();
      return true;
    })()`,
  );
}

async function dbCounts(cdp) {
  return evaluateJson(
    cdp,
    `(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('custodarium');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const stores = ['products', 'assets', 'product_assets', 'folders', 'notes', 'specifications', 'thumbnails'];
      const tx = db.transaction(stores, 'readonly');
      const count = (name) => new Promise((resolve, reject) => {
        const request = tx.objectStore(name).count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const values = {};
      for (const store of stores) values[store] = await count(store);
      db.close();
      return values;
    })()`,
  );
}

async function opfsState(cdp) {
  return evaluateJson(
    cdp,
    `(async () => {
      const root = await navigator.storage.getDirectory();
      const state = { stagingDirs: [], exportFiles: [], other: [] };
      for await (const handle of root.values()) {
        if (handle.name.startsWith('custodarium-archive-staging-')) {
          let files = 0;
          let bytes = 0;
          for await (const child of handle.values()) {
            if (child.kind === 'file') {
              const file = await child.getFile();
              files += 1;
              bytes += file.size;
            }
          }
          state.stagingDirs.push({ name: handle.name, files, bytes });
        } else if (handle.name === 'custodarium-archive-exports') {
          for await (const child of handle.values()) {
            if (child.kind === 'file') {
              const file = await child.getFile();
              state.exportFiles.push({ name: child.name, size: file.size });
            }
          }
        } else {
          state.other.push(handle.name);
        }
      }
      return state;
    })()`,
  );
}

async function waitForStagingInFlight(cdp) {
  const deadline = Date.now() + 30000;
  let lastState = null;
  while (Date.now() < deadline) {
    lastState = await opfsState(cdp);
    if (lastState.stagingDirs.some((dir) => dir.files >= 2)) {
      return lastState;
    }
    const resultText = await evaluateJson(
      cdp,
      `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent ?? ''`,
    );
    if (resultText.includes('products added')) {
      throw new Error(`Import completed before interruption: ${resultText}`);
    }
    await sleep(40);
  }
  throw new Error(`Timed out waiting for import staging to start: ${JSON.stringify(lastState)}`);
}

async function waitForExportInFlight(cdp) {
  const deadline = Date.now() + 30000;
  let lastState = null;
  while (Date.now() < deadline) {
    lastState = await opfsState(cdp);
    if (lastState.exportFiles.some((file) => file.size >= 2 * 1024 * 1024)) {
      return lastState;
    }
    const resultText = await evaluateJson(
      cdp,
      `document.querySelector('[aria-labelledby="archive-export-heading"] .archive-result')?.textContent ?? ''`,
    );
    if (resultText.includes('Exported ')) {
      throw new Error(`Export completed before interruption: ${resultText}`);
    }
    await sleep(40);
  }
  throw new Error(`Timed out waiting for export write to start: ${JSON.stringify(lastState)}`);
}

async function waitForDownload(filename, timeoutMs = 60000) {
  const filePath = join(DOWNLOAD_DIR, filename);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(filePath) && !existsSync(`${filePath}.crdownload`)) {
      return { path: filePath, size: statSync(filePath).size };
    }
    await sleep(100);
  }
  throw new Error(`Timed out waiting for download ${filename}`);
}

async function main() {
  const started = Date.now();
  const archiveBytes = buildSyntheticArchive();
  const results = {
    environment: { platform: process.platform, node: process.version, generatedAt: new Date().toISOString() },
    syntheticArchive: {
      path: ARCHIVE_PATH,
      bytes: archiveBytes,
      products: PRODUCT_COUNT,
      assets: PRODUCT_COUNT,
      assetBytesEach: ASSET_BYTES,
      totalAssetBytes: PRODUCT_COUNT * ASSET_BYTES,
    },
    interruptedImport: {},
    interruptedExport: {},
  };

  // Scenario 1: force-kill during import staging, restart, verify atomicity and stale cleanup.
  const importProfile = mkdtempSync(join(tmpdir(), 'custodarium-failure-import-'));
  let cdp;
  const first = await launchBrave({ port: 9380, headless: false, profileDir: importProfile, extraArgs: ['--window-size=1280,800'] });
  try {
    cdp = await openDashboard(first, true);
    await openArchiveModal(cdp);
    await selectArchiveFile(cdp, ARCHIVE_PATH);
    await clickImport(cdp);
    const inFlight = await waitForStagingInFlight(cdp);
    results.interruptedImport.beforeKill = {
      opfs: inFlight,
      counts: await dbCounts(cdp),
    };
  } finally {
    cdp?.close();
    cdp = null;
    await first.close({ keepProfile: true });
  }
  await sleep(1000);

  const second = await launchBrave({ port: 9381, headless: false, profileDir: importProfile, extraArgs: ['--window-size=1280,800'] });
  try {
    cdp = await openDashboard(second, true);
    results.interruptedImport.afterCrash = {
      opfs: await opfsState(cdp),
      counts: await dbCounts(cdp),
      emptyLibraryText: await evaluateJson(cdp, `document.body.innerText.includes('Your product library is empty')`),
    };
    await openArchiveModal(cdp);
    await selectArchiveFile(cdp, SAMPLE_ARCHIVE);
    await clickImport(cdp);
    await waitFor(
      cdp,
      `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent.includes('2 products added') ?? false`,
      'sample import after crash',
    );
    results.interruptedImport.afterNextImport = {
      opfs: await opfsState(cdp),
      counts: await dbCounts(cdp),
      status: await evaluateJson(cdp, `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent ?? ''`),
    };
    await selectArchiveFile(cdp, INVALID_ARCHIVE);
    await clickImport(cdp);
    await waitFor(
      cdp,
      `(document.querySelector('.modal--archive [role="alert"]')?.textContent ?? '').length > 0`,
      'invalid archive error after sample import',
    );
    results.interruptedImport.afterInvalidImport = {
      opfs: await opfsState(cdp),
      counts: await dbCounts(cdp),
      error: await evaluateJson(cdp, `document.querySelector('.modal--archive [role="alert"]')?.textContent ?? ''`),
    };
    cdp.close();
    cdp = null;
  } finally {
    cdp?.close();
    await second.close({ keepProfile: false });
  }
  try { rmSync(importProfile, { recursive: true, force: true }); } catch {}

  // Scenario 2: force-kill during export write, restart, verify library and stale export cleanup.
  const exportProfile = mkdtempSync(join(tmpdir(), 'custodarium-failure-export-'));
  const firstExport = await launchBrave({ port: 9382, headless: false, profileDir: exportProfile, downloadPath: DOWNLOAD_DIR, extraArgs: ['--window-size=1280,800'] });
  try {
    cdp = await openDashboard(firstExport, true);
    await openArchiveModal(cdp);
    await selectArchiveFile(cdp, ARCHIVE_PATH);
    await clickImport(cdp);
    await waitFor(
      cdp,
      `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent.includes('${PRODUCT_COUNT} products added') ?? false`,
      'full synthetic import before export interruption',
      120000,
    );
    await clickExport(cdp);
    const inFlight = await waitForExportInFlight(cdp);
    results.interruptedExport.beforeKill = {
      opfs: inFlight,
      counts: await dbCounts(cdp),
    };
  } finally {
    cdp?.close();
    cdp = null;
    await firstExport.close({ keepProfile: true });
  }
  await sleep(1000);

  const secondExport = await launchBrave({ port: 9383, headless: false, profileDir: exportProfile, downloadPath: DOWNLOAD_DIR, extraArgs: ['--window-size=1280,800'] });
  try {
    cdp = await openDashboard(secondExport, false);
    results.interruptedExport.afterCrash = {
      opfs: await opfsState(cdp),
      counts: await dbCounts(cdp),
    };
    await openArchiveModal(cdp);
    await clickExport(cdp);
    await waitFor(
      cdp,
      `document.querySelector('[aria-labelledby="archive-export-heading"] .archive-result')?.textContent.includes('Exported ${PRODUCT_COUNT} products, ${PRODUCT_COUNT} files') ?? false`,
      'export after crash',
      120000,
    );
    const exportStatus = await evaluateJson(
      cdp,
      `document.querySelector('[aria-labelledby="archive-export-heading"] .archive-result')?.textContent ?? ''`,
    );
    const filename = exportStatus.match(/to (custodarium-full-\S+\.custodarium)\./)?.[1] ?? '';
    if (!filename) throw new Error(`Could not parse export filename from: ${exportStatus}`);
    const downloaded = await waitForDownload(filename);
    results.interruptedExport.afterRetry = {
      opfs: await opfsState(cdp),
      counts: await dbCounts(cdp),
      status: exportStatus,
      download: downloaded,
    };
    cdp.close();
    cdp = null;
  } finally {
    cdp?.close();
    await secondExport.close({ keepProfile: false });
  }
  try { rmSync(exportProfile, { recursive: true, force: true }); } catch {}
  try { rmSync(ARCHIVE_PATH, { force: true }); } catch {}
  for (const name of readdirSync(DOWNLOAD_DIR)) {
    rmSync(join(DOWNLOAD_DIR, name), { force: true });
  }

  const beforeImport = results.interruptedImport.beforeKill;
  const afterCrash = results.interruptedImport.afterCrash;
  const afterNextImport = results.interruptedImport.afterNextImport;
  const afterInvalid = results.interruptedImport.afterInvalidImport;
  const exportBefore = results.interruptedExport.beforeKill;
  const exportCrash = results.interruptedExport.afterCrash;
  const exportRetry = results.interruptedExport.afterRetry;
  const staleExportName = exportCrash.opfs.exportFiles[0]?.name ?? null;

  const checks = {
    importInterruptedDuringStaging:
      beforeImport.opfs.stagingDirs.some((dir) => dir.files >= 2) &&
      beforeImport.counts.products === 0 &&
      beforeImport.counts.assets === 0 &&
      beforeImport.counts.product_assets === 0,
    crashRestartLeavesNoPartialRows:
      afterCrash.emptyLibraryText &&
      afterCrash.counts.products === 0 &&
      afterCrash.counts.assets === 0 &&
      afterCrash.counts.product_assets === 0 &&
      afterCrash.counts.folders === 0 &&
      afterCrash.counts.notes === 0 &&
      afterCrash.counts.specifications === 0,
    staleStagingPersistedAfterCrash:
      afterCrash.opfs.stagingDirs.length === 1 &&
      afterCrash.opfs.stagingDirs[0].files >= 2 &&
      afterCrash.opfs.stagingDirs[0].bytes > 0,
    staleStagingCleanedOnNextImport:
      afterNextImport.opfs.stagingDirs.length === 0 &&
      afterNextImport.counts.products === 2 &&
      afterNextImport.counts.assets === 2 &&
      afterNextImport.counts.product_assets === 2 &&
      afterNextImport.status.includes('2 products added'),
    invalidArchiveLeavesLibraryAndStagingClean:
      afterInvalid.opfs.stagingDirs.length === 0 &&
      afterInvalid.counts.products === 2 &&
      afterInvalid.counts.assets === 2 &&
      afterInvalid.counts.product_assets === 2 &&
      /empty or truncated|could not be accessed|invalid/i.test(afterInvalid.error),
    exportInterruptedDuringWrite:
      exportBefore.opfs.exportFiles.some((file) => file.size >= 2 * 1024 * 1024) &&
      exportBefore.counts.products === PRODUCT_COUNT,
    exportCrashLeavesLibraryIntact:
      exportCrash.counts.products === PRODUCT_COUNT &&
      exportCrash.counts.assets === PRODUCT_COUNT &&
      exportCrash.counts.product_assets === PRODUCT_COUNT,
    staleExportPersistedAfterCrash:
      Boolean(staleExportName) &&
      exportCrash.opfs.exportFiles.some((file) => file.name === staleExportName && file.size > 0),
    staleExportCleanedOnNextExport:
      exportRetry.opfs.exportFiles.length === 1 &&
      exportRetry.opfs.exportFiles[0].name !== staleExportName &&
      exportRetry.counts.products === PRODUCT_COUNT &&
      exportRetry.counts.assets === PRODUCT_COUNT &&
      exportRetry.status.includes(`Exported ${PRODUCT_COUNT} products, ${PRODUCT_COUNT} files`) &&
      exportRetry.download.size > PRODUCT_COUNT * ASSET_BYTES,
  };
  results.checks = checks;
  results.durationMs = Date.now() - started;
  results.note = 'Headed Brave failure-mode checks using synthetic archives only; browser process tree force-killed mid-staging/mid-export then restarted on the same profile. OPFS staging/export cleanup uses Web Locks to avoid deleting another open tab\'s active files.';
  writeFileSync(join(OUT_DIR, 'headed-failure-results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  const failed = Object.entries(checks).filter(([, value]) => !value);
  if (failed.length > 0) {
    throw new Error(`Failure-mode checks failed: ${failed.map(([key]) => key).join(', ')}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
