/**
 * Headless Brave many-entry/incompressible-media archive benchmark.
 * Seeds 1,000 products with 1,000 unique random 64 KiB document assets (≈64 MiB),
 * exports a full .custodarium archive through the dashboard UI while sampling JS heap,
 * validates the downloaded ZIP/checksums in Node, then imports it into a fresh profile
 * while sampling heap and verifying database counts.
 *
 * This is a bounded browser benchmark; headed multi-GB and cross-browser/OS manual
 * round trips remain separate release gates.
 *
 * Supports Brave (default, dist/brave-mv3) and the Chromium/Chrome MV3 build
 * (dist/chrome-mv3). Branded Chrome ignores --load-extension since Chrome 137;
 * set CHROME_PATH to an unbranded Chromium/Chrome-for-Testing binary for the
 * automated Chrome-channel run:
 *   npm run build:brave && node scripts/hardening/benchmark-archive.mjs
 *   npm run build && CHROME_PATH=<chromium exe> node scripts/hardening/benchmark-archive.mjs --browser chrome
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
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
const resultFile =
  browser === 'brave' ? 'hardening-archive-results.json' : 'hardening-archive-' + browser + '-results.json';
const OUT_DIR = join(tmpdir(), 'custodarium-hardening-e2e');
const DOWNLOAD_DIR = join(OUT_DIR, 'archive-downloads-' + browser);

mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(DOWNLOAD_DIR, { recursive: true });
for (const name of readdirSync(DOWNLOAD_DIR)) {
  rmSync(join(DOWNLOAD_DIR, name), { force: true });
}

const PRODUCT_COUNT = 1000;
const ASSET_BYTES = 64 * 1024;

async function waitFor(cdp, predicateExpression, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let lastValue;
  while (Date.now() < deadline) {
    lastValue = await evaluateJson(cdp, `Boolean(${predicateExpression})`);
    if (lastValue) return;
    await sleep(80);
  }
  const body = await evaluateJson(cdp, 'document.body.innerText.slice(0, 1200)').catch(() => '');
  throw new Error(`Timed out waiting for ${label}. Last=${lastValue}. Body: ${body}`);
}

async function waitForWithHeap(cdp, predicateExpression, label, timeoutMs = 180000) {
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
      // Ignore transient heap sampling failures during navigation/GC.
    }
    await sleep(40);
  }
  throw new Error(`Timed out waiting for ${label}. Last=${lastValue}; peakHeap=${peakHeap}`);
}

async function seedLibrary(cdp) {
  const started = Date.now();
  const chunkSize = 100;
  for (let offset = 0; offset < PRODUCT_COUNT; offset += chunkSize) {
    const end = Math.min(PRODUCT_COUNT, offset + chunkSize);
    await evaluateJson(
      cdp,
      `(async () => {
        const now = '2026-12-26T10:00:00.000Z';
        const bytes = new Uint8Array(${ASSET_BYTES});
        const toHex = (buffer) => Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
        const records = [];
        for (let i = ${offset}; i < ${end}; i += 1) {
          crypto.getRandomValues(bytes);
          const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
          const digest = toHex(await crypto.subtle.digest('SHA-256', bytes));
          const productId = 'bench-p-' + i;
          const assetId = 'bench-a-' + i;
          const timestamp = new Date(Date.parse(now) + i * 1000).toISOString();
          records.push({
            product: {
              id: productId,
              name: 'Archive Product ' + i,
              description: 'Incompressible archive benchmark product ' + i,
              brand: i % 3 === 0 ? 'Acme' : 'Generic',
              model: 'A-' + i,
              retailer: i % 2 === 0 ? 'shop.example' : 'tools.example',
              sourceUrl: 'https://example.test/archive/' + i,
              canonicalUrl: 'https://example.test/archive/' + i,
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
              id: 'bench-pa-' + i,
              productId,
              assetId,
              type: 'document',
              fileName: 'bench-document-' + i + '.pdf',
              sourceUrl: 'https://example.test/archive/' + i + '.pdf',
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
  await waitFor(cdp, `document.querySelectorAll('.product-card').length > 0 || document.body.innerText.includes('Your product library is empty')`, 'dashboard loaded');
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

async function readDbCounts(cdp) {
  return evaluateJson(
    cdp,
    `(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('custodarium');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const count = (name) => new Promise((resolve, reject) => {
        const tx = db.transaction(name, 'readonly');
        const req = tx.objectStore(name).count();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const firstAsset = await new Promise((resolve, reject) => {
        const tx = db.transaction('assets', 'readonly');
        const req = tx.objectStore('assets').getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const products = await count('products');
      const assets = await count('assets');
      const productAssets = await count('product_assets');
      db.close();
      return {
        products,
        assets,
        productAssets,
        firstAssetSize: firstAsset[0]?.originalBlob?.size ?? null,
        firstAssetMime: firstAsset[0]?.mimeType ?? null,
      };
    })()`,
  );
}

async function waitForDownload(filename, timeoutMs = 120000) {
  const filePath = join(DOWNLOAD_DIR, filename);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(filePath) && !existsSync(`${filePath}.crdownload`)) {
      const size = statSync(filePath).size;
      if (size > 0) return { path: filePath, size, bytes: readFileSync(filePath) };
    }
    await sleep(120);
  }
  throw new Error(`Timed out waiting for downloaded archive ${filename}`);
}

async function exportBenchmark(environment) {
  const brave = await launchBrave({ port: 9361, downloadPath: DOWNLOAD_DIR, headless: true, browserPath, extensionDir });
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
    const seedMs = await seedLibrary(cdp);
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
      'full export result',
    );
    const exportStatus = await evaluateJson(
      cdp,
      `document.querySelector('[aria-labelledby="archive-export-heading"] .archive-result')?.textContent ?? ''`,
    );
    const heapAfter = await cdp.send('Runtime.getHeapUsage');
    const filename = exportStatus.match(/to (custodarium-full-\S+\.custodarium)\./)?.[1] ?? '';
    if (!filename) throw new Error(`Could not parse archive filename from: ${exportStatus}`);
    const downloaded = await waitForDownload(filename);

    const startedValidation = Date.now();
    const zip = unzipSync(new Uint8Array(downloaded.bytes));
    const manifest = JSON.parse(strFromU8(zip['manifest.json']));
    const checksums = JSON.parse(strFromU8(zip['integrity/checksums.json'])).checksums;
    const dataAssets = JSON.parse(strFromU8(zip['data/assets.json']));
    const dataProducts = JSON.parse(strFromU8(zip['data/products.json']));
    const assetPaths = Object.keys(zip).filter((path) => path.startsWith('assets/'));
    let assetBytesTotal = 0;
    let checksumMismatches = 0;
    for (const [path, digest] of Object.entries(checksums)) {
      if (!zip[path]) {
        checksumMismatches += 1;
        continue;
      }
      const actual = createHash('sha256').update(zip[path]).digest('hex');
      if (actual !== digest) checksumMismatches += 1;
    }
    for (const asset of dataAssets) {
      const bytes = zip[asset.path];
      if (!bytes) continue;
      assetBytesTotal += bytes.length;
    }
    const validationMs = Date.now() - startedValidation;

    cdp.close();
    return {
      environment,
      seedMs,
      exportMs: exportWait.ms,
      exportStatus,
      filename,
      archiveBytes: downloaded.size,
      exportHeapBytes: {
        before: heapBefore.usedSize,
        peakDuring: exportWait.peakHeapBytes,
        after: heapAfter.usedSize,
      },
      archive: {
        archiveType: manifest.archiveType,
        products: manifest.contents.products,
        assets: manifest.contents.assets,
        productAssets: manifest.contents.productAssets,
        entryCount: Object.keys(zip).length,
        assetEntryCount: assetPaths.length,
        assetBytesTotal,
        randomAssetBytes: PRODUCT_COUNT * ASSET_BYTES,
        checksumEntryCount: Object.keys(checksums).length,
        checksumMismatches,
        dataProducts: dataProducts.length,
        dataAssets: dataAssets.length,
      },
      validationMs,
      path: downloaded.path,
    };
  } finally {
    await brave.close();
  }
}

async function importBenchmark(archivePath) {
  const brave = await launchBrave({ port: 9362, headless: true, browserPath, extensionDir });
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
      'archive selected for import',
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
    const importWait = await waitForWithHeap(
      cdp,
      `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent.includes('${PRODUCT_COUNT} products added') ?? false`,
      'full import result',
    );
    const importStatus = await evaluateJson(
      cdp,
      `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent ?? ''`,
    );
    const heapAfter = await cdp.send('Runtime.getHeapUsage');
    const counts = await readDbCounts(cdp);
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
  const versionProbe = await launchBrave({ port: 9360, headless: true, browserPath, extensionDir });
  let version;
  try {
    version = await browserCommand(versionProbe.port, 'Browser.getVersion');
  } finally {
    await versionProbe.close();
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
      note: 'Random incompressible bytes seeded directly into IndexedDB (not valid PDFs; archive treats assets as opaque originals).',
    },
  };
  const exportResult = await exportBenchmark(environment);
  const importResult = await importBenchmark(exportResult.path);
  const checks = {
    exportStatus: exportResult.exportStatus.includes(`Exported ${PRODUCT_COUNT} products, ${PRODUCT_COUNT} files`),
    manifestCounts:
      exportResult.archive.products === PRODUCT_COUNT &&
      exportResult.archive.assets === PRODUCT_COUNT &&
      exportResult.archive.dataProducts === PRODUCT_COUNT &&
      exportResult.archive.dataAssets === PRODUCT_COUNT,
    manyEntries:
      exportResult.archive.assetEntryCount === PRODUCT_COUNT &&
      exportResult.archive.entryCount > PRODUCT_COUNT + 10,
    incompressibleBytes:
      exportResult.archive.assetBytesTotal === PRODUCT_COUNT * ASSET_BYTES &&
      exportResult.archiveBytes > PRODUCT_COUNT * ASSET_BYTES * 0.9,
    checksums: exportResult.archive.checksumMismatches === 0,
    importStatus: importResult.importStatus.includes(`${PRODUCT_COUNT} products added`),
    importCounts:
      importResult.counts.products === PRODUCT_COUNT &&
      importResult.counts.assets === PRODUCT_COUNT &&
      importResult.counts.productAssets === PRODUCT_COUNT &&
      importResult.counts.firstAssetSize === ASSET_BYTES &&
      importResult.counts.firstAssetMime === 'application/pdf',
  };
  const results = {
    environment,
    export: exportResult,
    import: importResult,
    assertions: checks,
    note: 'Bounded browser benchmark with ~64 MiB of incompressible media and ~1,000 asset entries. Headed multi-GB and manual cross-browser/OS round trips remain separate release gates.',
  };
  writeFileSync(join(OUT_DIR, resultFile), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  const failed = Object.entries(checks).filter(([, value]) => !value);
  if (failed.length > 0) {
    throw new Error(`Archive benchmark assertions failed: ${failed.map(([key]) => key).join(', ')}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
