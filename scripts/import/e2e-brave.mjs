/**
 * Headless Brave smoke test for the v0.5.0 bulk import engine/wizard.
 * Uses synthetic fixture list/product pages; the test build adds a fixture host permission
 * so automation can run without the real toolbar action/permission prompt.
 *
 * Requires Brave; run after: npm run build:brave
 *   node scripts/import/e2e-brave.mjs
 */
import { createServer } from 'node:http';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  connectToPage,
  createCdpClient,
  discoverExtensionId,
  evaluateJson,
  launchBrave,
  listTargets,
  navigateToExtensionPage,
  sleep,
} from '../feasibility/lib/cdp.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const EXTENSION_SOURCE = resolve(REPO_ROOT, 'dist/brave-mv3');
const OUT_DIR = join(tmpdir(), 'custodarium-import-e2e');
mkdirSync(OUT_DIR, { recursive: true });
const TINY_PNG = readFileSync(resolve(REPO_ROOT, 'public/icon/16.png'));

function startServer() {
  const handler = (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const base = `http://127.0.0.1:${server.address().port}`;
    if (url.pathname === '/product/ok1') {
      const jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: 'Imported Drill One',
        description: 'Bulk imported product',
        brand: { name: 'Acme' },
        sku: 'SKU-ONE',
        productID: 'B0OK000001',
        image: [`${base}/img/main.png`, `${base}/img/side.png`],
        offers: {
          '@type': 'Offer',
          price: '10.00',
          priceCurrency: 'EUR',
          availability: 'https://schema.org/InStock',
        },
      };
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(`<!doctype html><html><head>
        <title>Imported Drill One</title>
        <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
      </head><body><h1>Imported Drill One</h1></body></html>`);
      return;
    }
    if (url.pathname === '/product/ok2') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end('<!doctype html><html><head><title>Duplicate Lamp</title></head><body><h1>Duplicate Lamp</h1></body></html>');
      return;
    }
    if (url.pathname === '/product/fail') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end('<!doctype html><html><head><title></title></head><body><div>No product information</div></body></html>');
      return;
    }
    if (url.pathname === '/img/main.png' || url.pathname === '/img/side.png') {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(TINY_PNG);
      return;
    }
    if (url.pathname === '/wishlist' || url.pathname === '/cart') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end('<!doctype html><html><body><h1>List source tab</h1></body></html>');
      return;
    }
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('not found');
  };
  const server = createServer(handler);
  return new Promise((resolveServer) => {
    server.listen(0, '127.0.0.1', () =>
      resolveServer({ server, port: server.address().port }),
    );
  });
}

function prepareTestExtension() {
  if (!existsSync(resolve(EXTENSION_SOURCE, 'manifest.json'))) {
    throw new Error('dist/brave-mv3 is missing. Run npm run build:brave first.');
  }
  const root = mkdtempSync(join(tmpdir(), 'custodarium-import-e2e-ext-'));
  cpSync(EXTENSION_SOURCE, root, { recursive: true });
  const manifestPath = join(root, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.host_permissions = ['http://127.0.0.1/*'];
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return root;
}

async function waitForText(cdp, text, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await evaluateJson(
      cdp,
      `document.body.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`,
    );
    if (found) return;
    await sleep(200);
  }
  const body = await evaluateJson(cdp, 'document.body.innerText.slice(0, 2000)');
  throw new Error(`Timed out waiting for text ${text}. Body: ${body}`);
}

async function waitForCondition(cdp, expression, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await evaluateJson(cdp, `Boolean(${expression})`);
    if (found) return;
    await sleep(150);
  }
  const body = await evaluateJson(cdp, 'document.body.innerText.slice(0, 2000)');
  throw new Error(`Timed out waiting for ${label}. Body: ${body}`);
}

async function clickButtonByText(cdp, text) {
  const box = await evaluateJson(
    cdp,
    `(() => {
      const button = Array.from(document.querySelectorAll('button')).find(
        (entry) => entry.textContent.toLowerCase().includes(${JSON.stringify(text.toLowerCase())}) && !entry.disabled
      );
      if (!button) return null;
      button.scrollIntoView({ block: 'center' });
      const rect = button.getBoundingClientRect();
      return { x: rect.left + Math.max(1, rect.width) / 2, y: rect.top + Math.max(1, rect.height) / 2 };
    })()`,
  );
  if (!box) throw new Error(`Button not found or disabled: ${text}`);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: box.x,
    y: box.y,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  });
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: box.x,
    y: box.y,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  });
}

async function readImportDatabase(cdp) {
  return evaluateJson(
    cdp,
    `(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('custodarium');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const readAll = (name) => new Promise((resolve, reject) => {
        const tx = db.transaction(name, 'readonly');
        const req = tx.objectStore(name).getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const jobs = await readAll('import_jobs');
      const products = await readAll('products');
      const productFolders = await readAll('product_folders');
      const folders = await readAll('folders');
      const assets = await readAll('assets');
      const productAssets = await readAll('product_assets');
      const thumbnails = await readAll('thumbnails');
      db.close();
      return {
        folders: folders.map((folder) => ({
          id: folder.id,
          parentId: folder.parentId,
          name: folder.name,
        })),
        jobs: jobs.map((job) => ({
          id: job.id,
          status: job.status,
          counts: job.counts,
          queue: job.queue,
          destinationFolderId: job.destinationFolderId,
        })),
        products: products.map((product) => ({
          id: product.id,
          name: product.name,
          retailer: product.retailer,
          retailerProductId: product.retailerProductId,
          price: product.price,
          sourceUrl: product.sourceUrl,
        })),
        productFolders: productFolders.map((entry) => ({
          productId: entry.productId,
          folderId: entry.folderId,
        })),
        assetCount: assets.length,
        productAssets: productAssets.map((link) => ({
          productId: link.productId,
          assetId: link.assetId,
          type: link.type,
          isPrimary: link.isPrimary,
        })),
        thumbnailCount: thumbnails.length,
      };
    })()`,
  );
}

async function main() {
  const { server, port: fixturePort } = await startServer();
  const base = `http://127.0.0.1:${fixturePort}`;
  const extensionDir = prepareTestExtension();
  const brave = await launchBrave({ port: 9354, extensionDir });
  const results = {};
  try {
    const extensionId = await discoverExtensionId(brave.port);
    const cdp = await connectToPage(brave.port);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
    await waitForText(cdp, 'Your product library is empty');

    await evaluateJson(
      cdp,
      `(async () => {
        const now = new Date().toISOString();
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('custodarium');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        await new Promise((resolve, reject) => {
          const tx = db.transaction(['folders', 'products'], 'readwrite');
          tx.objectStore('folders').put({
            id: 'f-imports', parentId: null, name: 'Imports', displayOrder: 0,
            createdAt: now, updatedAt: now,
          });
          tx.objectStore('products').put({
            id: 'p-existing', name: 'Existing Lamp', retailer: '127.0.0.1',
            retailerProductId: 'B0DUP00002',
            sourceUrl: ${JSON.stringify(`${base}/product/ok2`)},
            canonicalUrl: ${JSON.stringify(`${base}/product/ok2`)},
            status: 'active', favourite: false, favouriteKey: 0,
            archived: false, archivedKey: 0, capturedAt: now, updatedAt: now,
          });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        db.close();
        const sourceTabId = await new Promise((resolve) => {
          let tabId = -1;
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            chrome.tabs.onUpdated.removeListener(onUpdated);
            resolve(tabId);
          };
          const onUpdated = (id, info) => {
            if (id === tabId && info.status === 'complete') finish();
          };
          chrome.tabs.onUpdated.addListener(onUpdated);
          chrome.tabs.create({ url: ${JSON.stringify(`${base}/cart`)}, active: false }, (tab) => {
            if (!tab || typeof tab.id !== 'number') {
              finish();
              return;
            }
            tabId = tab.id;
            chrome.tabs.get(tabId, (current) => {
              if (current && current.status === 'complete') finish();
            });
          });
          setTimeout(finish, 3000);
        });
        const handoff = {
          sourceType: 'cart',
          sourceUrl: ${JSON.stringify(`${base}/cart`)},
          sourceTabId,
          items: [
            { id: 'i1', retailer: '127.0.0.1', retailerProductId: 'B0OK000001', title: 'Product One', url: ${JSON.stringify(`${base}/product/ok1`)}, imageUrl: ${JSON.stringify(`${base}/img/main.png`)}, listType: 'cart', status: 'pending', attempts: 0 },
            { id: 'i2', retailer: '127.0.0.1', retailerProductId: 'B0DUP00002', title: 'Duplicate Lamp', url: ${JSON.stringify(`${base}/product/ok2`)}, listType: 'saved-for-later', status: 'pending', attempts: 0 },
            { id: 'i3', retailer: '127.0.0.1', retailerProductId: 'B0FAIL00003', title: 'Broken Product', url: ${JSON.stringify(`${base}/product/fail`)}, listType: 'cart', status: 'pending', attempts: 0 },
          ],
        };
        localStorage.setItem('custodarium.import.e2etest', JSON.stringify(handoff));
        return true;
      })()`,
    );

    const loaded = cdp.waitForEvent('Page.loadEventFired', 10000).catch(() => undefined);
    await cdp.send('Page.navigate', {
      url: `chrome-extension://${extensionId}/import.html?import=e2etest`,
    });
    await loaded;
    await waitForText(cdp, 'Product One');
    await waitForCondition(
      cdp,
      `Boolean(document.querySelector('.import__item-duplicate')?.textContent.includes('Existing Lamp')) &&
       Array.from(document.querySelectorAll('.import__item input[type="checkbox"]')).filter((input) => input.checked).length === 2 &&
       Array.from(document.querySelectorAll('select[aria-label="Destination folder"] option')).some((option) => option.textContent.trim() === 'Imports')`,
      'preview duplicate/folder/selection readiness',
    );

    await waitForCondition(
      cdp,
      `(() => {
        const row = Array.from(document.querySelectorAll('.import__item')).find(
          (entry) => entry.querySelector('.import__item-title')?.textContent === 'Product One'
        );
        if (!row) return false;
        const img = row.querySelector('.import__thumb-image');
        return Boolean(img && img.complete && img.naturalWidth > 0) &&
          Boolean(row.querySelector('.import__thumb-arrow:not(:disabled)'));
      })()`,
      'preview thumbnail and alternate image ready',
    );
    await evaluateJson(
      cdp,
      `(() => {
        const row = Array.from(document.querySelectorAll('.import__item')).find(
          (entry) => entry.querySelector('.import__item-title')?.textContent === 'Product One'
        );
        if (!row) throw new Error('Product One row missing');
        const next = row.querySelectorAll('.import__thumb-arrow')[1];
        if (!next || next.disabled) throw new Error('Next thumbnail button missing/disabled');
        next.click();
        return true;
      })()`,
    );
    await waitForCondition(
      cdp,
      `(() => {
        const row = Array.from(document.querySelectorAll('.import__item')).find(
          (entry) => entry.querySelector('.import__item-title')?.textContent === 'Product One'
        );
        const img = row?.querySelector('.import__thumb-image');
        return row?.querySelector('.import__thumb-count')?.textContent === '2/2' &&
          Boolean(img && img.complete && img.naturalWidth > 0);
      })()`,
      'alternate preview thumbnail selected and loaded',
    );

    results.preview = await evaluateJson(
      cdp,
      `(() => {
        const rows = Array.from(document.querySelectorAll('.import__item'));
        return {
          count: rows.length,
          titles: rows.map((row) => row.querySelector('.import__item-title')?.textContent),
          duplicateText: document.querySelector('.import__item-duplicate')?.textContent ?? '',
          disabledCount: Array.from(document.querySelectorAll('.import__item input[type="checkbox"]')).filter((input) => input.disabled).length,
          checkedCount: Array.from(document.querySelectorAll('.import__item input[type="checkbox"]')).filter((input) => input.checked).length,
          startButton: Array.from(document.querySelectorAll('button')).find((button) => button.textContent.includes('Start import'))?.textContent ?? '',
          groupHeadings: Array.from(document.querySelectorAll('.import__group-title')).map((el) => el.textContent),
          groupItems: Array.from(document.querySelectorAll('.import__item-group')).map((group) => ({
            heading: group.querySelector('.import__group-title')?.textContent ?? '',
            count: group.querySelectorAll('.import__item').length,
          })),
          groupDividers: document.querySelectorAll('.import__group-divider').length,
          thumbnails: Array.from(document.querySelectorAll('.import__item')).map((row) => ({
            title: row.querySelector('.import__item-title')?.textContent,
            count: row.querySelector('.import__thumb-count')?.textContent,
            loaded: (() => {
              const img = row.querySelector('.import__thumb-image');
              return Boolean(img && img.complete && img.naturalWidth > 0);
            })(),
          })),
        };
      })()`,
    );

    await clickButtonByText(cdp, 'New folder');
    await waitForCondition(
      cdp,
      `Boolean(document.querySelector('input[aria-label="New folder name"]'))`,
      'new folder form',
    );
    await evaluateJson(
      cdp,
      `(() => {
        const input = document.querySelector('input[aria-label="New folder name"]');
        if (!input) throw new Error('New folder name input missing');
        const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        inputSetter.call(input, 'Imported Batch');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const parentSelect = document.querySelector('select[aria-label="New folder parent"]');
        if (!parentSelect) throw new Error('New folder parent select missing');
        const parentOption = Array.from(parentSelect.options).find(
          (entry) => entry.textContent.trim() === 'Imports',
        );
        if (!parentOption) throw new Error('Imports parent option missing');
        const selectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        selectSetter.call(parentSelect, parentOption.value);
        parentSelect.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`,
    );
    await sleep(150);
    await clickButtonByText(cdp, 'Create folder');
    await waitForCondition(
      cdp,
      `(() => {
        const select = document.querySelector('select[aria-label="Destination folder"]');
        if (!select || !select.value) return false;
        const option = select.options[select.selectedIndex];
        return Boolean(option && option.textContent.trim().endsWith('Imported Batch')) &&
          !document.querySelector('input[aria-label="New folder name"]');
      })()`,
      'new folder created and selected as destination',
    );
    results.createdFolderSelection = await evaluateJson(
      cdp,
      `(() => {
        const select = document.querySelector('select[aria-label="Destination folder"]');
        const option = select.options[select.selectedIndex];
        return {
          id: select.value,
          label: option.textContent.trim(),
          notice: document.querySelector('.import__notice')?.textContent ?? '',
        };
      })()`,
    );
    await sleep(150);
    results.tabCountBefore = await evaluateJson(
      cdp,
      `(async () => (await chrome.tabs.query({})).length)()`,
    );
    await clickButtonByText(cdp, 'Start import');
    await waitForText(cdp, 'Import finished', 45000);
    results.tabCountAfter = await evaluateJson(
      cdp,
      `(async () => (await chrome.tabs.query({})).length)()`,
    );

    results.report = await evaluateJson(
      cdp,
      `({
        text: document.querySelector('.import__report')?.innerText ?? '',
        status: document.querySelector('.import__status')?.textContent ?? '',
        queue: Array.from(document.querySelectorAll('.import__queue-item')).map((item) => ({
          title: item.querySelector('.import__item-title')?.textContent,
          status: item.querySelector('.import__item-status')?.textContent,
          error: item.querySelector('.import__item-error')?.textContent ?? '',
          attempts: item.querySelector('.import__item-attempts')?.textContent ?? '',
        })),
        retryButton: Array.from(document.querySelectorAll('button')).some((button) => button.textContent.includes('Retry failed (1)')),
      })`,
    );
    results.database = await readImportDatabase(cdp);

    await clickButtonByText(cdp, 'Back to preview');
    await waitForText(cdp, 'Recent import jobs');
    results.recentJobs = await evaluateJson(
      cdp,
      `document.querySelector('.import__jobs')?.innerText ?? ''`,
    );

    const imported = results.database.products.find((product) => product.retailerProductId === 'B0OK000001');
    const fallbackProduct = results.database.products.find(
      (product) => product.retailerProductId === 'B0FAIL00003',
    );
    const createdFolder = results.database.folders.find((folder) => folder.name === 'Imported Batch');
    results.importedProduct = imported ?? null;
    results.fallbackProduct = fallbackProduct ?? null;
    results.assertions = {
      folderCreatedAndSelected:
        Boolean(createdFolder) &&
        createdFolder.parentId === 'f-imports' &&
        results.createdFolderSelection.id === createdFolder.id &&
        results.createdFolderSelection.label.endsWith('Imported Batch') &&
        results.createdFolderSelection.notice.includes('Imported Batch'),
      previewItems: results.preview.count === 3,
      cartAndSavedForLaterSeparated:
        JSON.stringify(results.preview.groupHeadings) === JSON.stringify(['Cart (2)', 'Saved for Later (1)']) &&
        results.preview.groupItems.length === 2 &&
        results.preview.groupItems[0].count === 2 &&
        results.preview.groupItems[1].count === 1 &&
        results.preview.groupDividers === 1,
      previewThumbnailSelected:
        results.preview.thumbnails.some(
          (entry) => entry.title === 'Product One' && entry.count === '2/2' && entry.loaded,
        ),
      duplicateDetected:
        results.preview.duplicateText.includes('Existing Lamp') &&
        results.preview.disabledCount === 1 &&
        results.preview.checkedCount === 2,
      startSelectedCount: results.preview.startButton.includes('Start import (2 selected)'),
      completedReport:
        results.report.text.includes('Import finished: 2 succeeded, 0 skipped') &&
        results.report.text.includes('0 failed') &&
        results.report.status.trim() === 'Completed',
      queueStatuses:
        results.report.queue.some((item) => item.status === 'succeeded' && item.title === 'Imported Drill One') &&
        results.report.queue.some(
          (item) =>
            item.status === 'succeeded' &&
            item.title === 'Broken Product' &&
            item.attempts.includes('attempts: 3') &&
            item.error === '',
        ),
      noRetryFailedButton: !results.report.retryButton,
      databaseCounts: (() => {
        const job = results.database.jobs[0];
        const importedEntry = Array.isArray(job?.queue)
          ? job.queue.find((entry) => entry?.id === 'i1')
          : null;
        return (
          results.database.jobs.length === 1 &&
          job?.status === 'completed' &&
          job?.counts?.discovered === 2 &&
          job?.counts?.processed === 2 &&
          job?.counts?.succeeded === 2 &&
          job?.counts?.failed === 0 &&
          Boolean(createdFolder) &&
          job?.destinationFolderId === createdFolder.id &&
          importedEntry?.selectedImageUrl === `${base}/img/side.png`
        );
      })(),
      importedProductSaved:
        imported?.name === 'Imported Drill One' &&
        imported?.price?.amount === '10.00' &&
        imported?.price?.currency === 'EUR' &&
        results.database.products.length === 3,
      fallbackSavedWithoutInventingFields:
        fallbackProduct?.name === 'Broken Product' &&
        fallbackProduct?.retailerProductId === 'B0FAIL00003' &&
        fallbackProduct?.price == null &&
        !results.database.productAssets.some((link) => link.productId === fallbackProduct?.id),
      folderAssigned: results.database.productFolders.some(
        (entry) =>
          entry.productId === imported?.id && entry.folderId === createdFolder?.id,
      ) &&
        results.database.productFolders.some(
          (entry) =>
            entry.productId === fallbackProduct?.id && entry.folderId === createdFolder?.id,
        ),
      primaryImageAndThumbnail:
        results.database.assetCount === 1 &&
        results.database.thumbnailCount === 1 &&
        results.database.productAssets.some(
          (link) => link.productId === imported?.id && link.type === 'image' && link.isPrimary,
        ),
      recentJobPersisted:
        results.recentJobs.includes('Completed') &&
        results.recentJobs.includes('2 succeeded') &&
        results.recentJobs.includes('0 failed'),
      noExtraTabsOpened:
        results.tabCountBefore > 0 && results.tabCountBefore === results.tabCountAfter,
    };

    writeFileSync(join(OUT_DIR, 'results.json'), JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results, null, 2));
    const failed = Object.entries(results.assertions).filter(([, value]) => !value);
    if (failed.length > 0) {
      throw new Error(`Import e2e assertions failed: ${failed.map(([key]) => key).join(', ')}`);
    }
    cdp.close();
  } finally {
    await brave.close();
    server.close();
    rmSync(extensionDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
