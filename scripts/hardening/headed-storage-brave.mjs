/**
 * Headed Brave storage/quota/durability evidence for the production extension.
 * Seeds 40 products each with one 64 MiB IndexedDB Blob document (~2.5 GiB total,
 * beyond the 2 GiB quota reported by navigator.storage.estimate), verifies readback,
 * restarts the same headed profile to confirm durability through the production
 * dashboard/cleanup path, then deletes the records and observes estimate/profile-size
 * reclamation after restart.
 *
 * Eviction is NOT forced (deliberately filling the disk is destructive); persisted()
 * and persist() are recorded as observed. Headed idle-RAM attribution is in
 * headed-idle-brave.mjs. Requires Brave; run after: npm run build:brave
 *   node scripts/hardening/headed-storage-brave.mjs
 */
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  browserCommand,
  connectToPage,
  discoverExtensionId,
  evaluateJson,
  launchBrave,
  navigateToExtensionPage,
  sleep,
} from '../feasibility/lib/cdp.mjs';

const OUT_DIR = join(tmpdir(), 'custodarium-hardening-e2e');
mkdirSync(OUT_DIR, { recursive: true });

const CHUNK_BYTES = 64 * 1024 * 1024;
const CHUNK_COUNT = 40; // 2.5 GiB total, above the reported 2 GiB default quota.
const REPORTED_DEFAULT_QUOTA = 2 * 1024 * 1024 * 1024;
const PORT = 9370;

function dirSize(path) {
  let total = 0;
  let entries = [];
  try {
    entries = readdirSync(path, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = join(path, entry.name);
    try {
      if (entry.isDirectory()) total += dirSize(full);
      else total += statSync(full).size;
    } catch {
      // Files can disappear while the browser flushes its profile.
    }
  }
  return total;
}

async function waitFor(cdp, predicateExpression, label, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let lastValue;
  while (Date.now() < deadline) {
    lastValue = await evaluateJson(cdp, `Boolean(${predicateExpression})`);
    if (lastValue) return;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${label}. Last=${lastValue}`);
}

async function openDashboard(brave) {
  const extensionId = await discoverExtensionId(brave.port);
  const cdp = await connectToPage(brave.port);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
  await waitFor(
    cdp,
    `document.body.innerText.includes('Your product library is empty') || document.querySelectorAll('.product-card').length > 0`,
    'dashboard ready',
  );
  // Let the dashboard's startup maintenance/reconciliation transaction complete.
  await sleep(400);
  return cdp;
}

async function storageSnapshot(cdp) {
  return evaluateJson(
    cdp,
    `(async () => ({
      origin: location.origin,
      estimate: await navigator.storage.estimate(),
      persisted: await navigator.storage.persisted(),
      persistedAfterRequest: await (async () => {
        try { return await navigator.storage.persist(); } catch { return null; }
      })(),
      persistedRecheck: await navigator.storage.persisted(),
    }))()`,
  );
}

async function writeLargeBlobs(cdp) {
  return evaluateJson(
    cdp,
    `(async () => {
      const started = performance.now();
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('custodarium');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const before = await navigator.storage.estimate();
      const errors = [];
      let written = 0;
      const now = '2026-12-26T12:00:00.000Z';
      for (let i = 0; i < ${CHUNK_COUNT}; i += 1) {
        try {
          const bytes = new Uint8Array(${CHUNK_BYTES});
          // Deterministic markers; the remainder is still stored opaque content.
          bytes[0] = (i % 250) + 1;
          bytes[bytes.length - 1] = ((i + 100) % 250) + 1;
          const blob = new Blob([bytes], { type: 'application/pdf' });
          const productId = 'quota-p-' + i;
          const assetId = 'quota-a-' + i;
          const tx = db.transaction(['products', 'assets', 'product_assets'], 'readwrite');
          tx.objectStore('products').put({
            id: productId,
            name: 'Quota Product ' + i,
            retailer: 'example.test',
            sourceUrl: 'https://example.test/quota/' + i,
            status: 'active',
            favourite: false,
            favouriteKey: 0,
            archived: false,
            archivedKey: 0,
            capturedAt: now,
            updatedAt: now,
          });
          tx.objectStore('assets').put({
            id: assetId,
            sha256: String(i + 1).padStart(64, '0'),
            mimeType: 'application/pdf',
            fileSize: blob.size,
            originalBlob: blob,
            createdAt: now,
          });
          tx.objectStore('product_assets').put({
            id: 'quota-pa-' + i,
            productId,
            assetId,
            type: 'document',
            fileName: 'quota-document-' + i + '.pdf',
            sourceUrl: 'https://example.test/quota/' + i + '.pdf',
            isPrimary: false,
            isPrimaryKey: 0,
            displayOrder: 0,
            capturedAt: now,
          });
          await new Promise((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
          });
          written += blob.size;
        } catch (error) {
          errors.push({ index: i, name: error?.name ?? null, message: String(error?.message ?? error) });
          break;
        }
      }
      const after = await navigator.storage.estimate();
      const readSample = async (id) => {
        const tx = db.transaction('assets', 'readonly');
        const record = await new Promise((resolve, reject) => {
          const request = tx.objectStore('assets').get(id);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        if (!record) return null;
        const slice = new Uint8Array(await record.originalBlob.slice(0, 1).arrayBuffer());
        const lastSlice = new Uint8Array(await record.originalBlob.slice(-1).arrayBuffer());
        return {
          size: record.originalBlob.size,
          type: record.originalBlob.type,
          firstByte: slice[0],
          lastByte: lastSlice[0],
        };
      };
      const first = await readSample('quota-a-0');
      const last = await readSample('quota-a-${CHUNK_COUNT - 1}');
      db.close();
      return {
        elapsedMs: Math.round(performance.now() - started),
        chunkCount: ${CHUNK_COUNT},
        chunkBytes: ${CHUNK_BYTES},
        writtenBytes: written,
        errors,
        before,
        after,
        readBack: { first, last },
      };
    })()`,
  );
}

async function inspectRows(cdp) {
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
      const [products, assets, productAssets, keys, firstRecord, lastRecord] = await Promise.all([
        requestToPromise(tx.objectStore('products').count()),
        requestToPromise(tx.objectStore('assets').count()),
        requestToPromise(tx.objectStore('product_assets').count()),
        requestToPromise(tx.objectStore('assets').getAllKeys()),
        requestToPromise(tx.objectStore('assets').get('quota-a-0')),
        requestToPromise(tx.objectStore('assets').get('quota-a-${CHUNK_COUNT - 1}')),
      ]);
      const readSample = async (record) => {
        if (!record) return null;
        const slice = new Uint8Array(await record.originalBlob.slice(0, 1).arrayBuffer());
        const lastSlice = new Uint8Array(await record.originalBlob.slice(-1).arrayBuffer());
        return {
          size: record.originalBlob.size,
          type: record.originalBlob.type,
          firstByte: slice[0],
          lastByte: lastSlice[0],
        };
      };
      const result = {
        products,
        assets,
        productAssets,
        assetKeys: keys.length,
        first: await readSample(firstRecord),
        last: await readSample(lastRecord),
      };
      db.close();
      return result;
    })()`,
  );
}

async function deleteRows(cdp) {
  return evaluateJson(
    cdp,
    `(async () => {
      const started = performance.now();
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('custodarium');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = db.transaction(['products', 'assets', 'product_assets'], 'readwrite');
      const specs = [
        ['products', 'quota-p-'],
        ['assets', 'quota-a-'],
        ['product_assets', 'quota-pa-'],
      ];
      const requestToPromise = (request) => new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const keyLists = await Promise.all(
        specs.map(([storeName]) => requestToPromise(tx.objectStore(storeName).getAllKeys())),
      );
      let deleted = 0;
      specs.forEach(([storeName, prefix], index) => {
        const store = tx.objectStore(storeName);
        for (const key of keyLists[index]) {
          if (String(key).startsWith(prefix)) {
            store.delete(key);
            deleted += 1;
          }
        }
      });
      await new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      const estimate = await navigator.storage.estimate();
      db.close();
      return { deleted, elapsedMs: Math.round(performance.now() - started), estimate };
    })()`,
  );
}

async function main() {
  const port = PORT;
  const first = await launchBrave({
    port,
    headless: false,
    extraArgs: ['--window-size=1280,800'],
  });
  const profileDir = first.profileDir;
  const results = {
    environment: {
      platform: process.platform,
      release: os.release(),
      node: process.version,
      browser: null,
      headed: true,
      extensionDir: 'dist/brave-mv3 (unpacked production build)',
      data: `${CHUNK_COUNT} products, each linked to a ${CHUNK_BYTES}-byte IndexedDB Blob document (${CHUNK_COUNT * CHUNK_BYTES} bytes ≈ 2.5 GiB)`,
      evictionNote:
        'Eviction was not forced (deliberately filling the disk is destructive); persisted()/persist() and delete/restart reclamation were observed instead.',
      generatedAt: new Date().toISOString(),
    },
    beforeWrite: null,
    write: null,
    afterWrite: null,
    profileSizeAfterWriteCloseBytes: null,
    restartReadback: null,
    afterDelete: null,
    profileSizeAfterDeleteCloseBytes: null,
    afterRestartReclaim: null,
    profileSizeAfterReclaimCloseBytes: null,
  };
  try {
    results.environment.browser = await browserCommand(port, 'Browser.getVersion');
    const cdp = await openDashboard(first);
    results.beforeWrite = await storageSnapshot(cdp);
    results.write = await writeLargeBlobs(cdp);
    results.afterWrite = await storageSnapshot(cdp);
    cdp.close();
  } finally {
    await first.close({ keepProfile: true });
  }
  await sleep(1200);
  results.profileSizeAfterWriteCloseBytes = dirSize(profileDir);

  const second = await launchBrave({
    port,
    headless: false,
    profileDir,
    extraArgs: ['--window-size=1280,800'],
  });
  try {
    const cdp = await openDashboard(second);
    results.restartReadback = {
      storage: await storageSnapshot(cdp),
      rows: await inspectRows(cdp),
    };
    results.afterDelete = await deleteRows(cdp);
    await sleep(1000);
    results.afterDelete.estimateAfterWait = await evaluateJson(
      cdp,
      `navigator.storage.estimate()`,
    );
    cdp.close();
  } finally {
    await second.close({ keepProfile: true });
  }
  await sleep(1200);
  results.profileSizeAfterDeleteCloseBytes = dirSize(profileDir);

  const third = await launchBrave({
    port,
    headless: false,
    profileDir,
    extraArgs: ['--window-size=1280,800'],
  });
  try {
    const cdp = await openDashboard(third);
    results.afterRestartReclaim = {
      storage: await storageSnapshot(cdp),
      rows: await inspectRows(cdp),
    };
    cdp.close();
  } finally {
    await third.close({ keepProfile: true });
  }
  await sleep(1200);
  results.profileSizeAfterReclaimCloseBytes = dirSize(profileDir);
  try {
    rmSync(profileDir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup of the temporary profile.
  }

  const checks = {
    exceedsReportedQuota:
      results.write.errors.length === 0 &&
      results.write.writtenBytes === CHUNK_COUNT * CHUNK_BYTES &&
      results.write.writtenBytes > REPORTED_DEFAULT_QUOTA &&
      results.write.after.quota === REPORTED_DEFAULT_QUOTA,
    estimateReflectsWrite:
      (results.afterWrite?.estimate?.usage ?? 0) >= CHUNK_COUNT * CHUNK_BYTES,
    readbackExact:
      results.write.readBack.first?.size === CHUNK_BYTES &&
      results.write.readBack.first?.type === 'application/pdf' &&
      results.write.readBack.first?.firstByte === 1 &&
      results.write.readBack.first?.lastByte === 101 &&
      results.write.readBack.last?.size === CHUNK_BYTES &&
      results.write.readBack.last?.firstByte === 40 &&
      results.write.readBack.last?.lastByte === 140,
    restartDurable:
      results.restartReadback.rows.products === CHUNK_COUNT &&
      results.restartReadback.rows.assets === CHUNK_COUNT &&
      results.restartReadback.rows.productAssets === CHUNK_COUNT &&
      results.restartReadback.rows.first?.size === CHUNK_BYTES &&
      results.restartReadback.rows.first?.firstByte === 1 &&
      results.restartReadback.rows.last?.size === CHUNK_BYTES &&
      results.restartReadback.rows.last?.firstByte === 40,
    deleteRemovesRecords:
      results.afterDelete.deleted === CHUNK_COUNT * 3 &&
      results.afterRestartReclaim.rows.products === 0 &&
      results.afterRestartReclaim.rows.assets === 0 &&
      results.afterRestartReclaim.rows.productAssets === 0,
    estimateReclaimedAfterRestart:
      (results.afterRestartReclaim.storage.estimate.usage ?? Infinity) < 50 * 1024 * 1024,
    profileSizeReclaimedAfterRestart:
      results.profileSizeAfterWriteCloseBytes > CHUNK_COUNT * CHUNK_BYTES * 0.9 &&
      results.profileSizeAfterReclaimCloseBytes <
        results.profileSizeAfterWriteCloseBytes * 0.2,
  };
  results.checks = checks;
  results.passed = Object.values(checks).every(Boolean);
  writeFileSync(
    join(OUT_DIR, 'headed-storage-results.json'),
    JSON.stringify(results, null, 2),
  );
  console.log(JSON.stringify(results, null, 2));
  if (!results.passed) {
    const failed = Object.entries(checks).filter(([, value]) => !value);
    throw new Error(`Headed storage checks failed: ${failed.map(([key]) => key).join(', ')}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
