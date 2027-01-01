/**
 * Headless Brave smoke test for the library dashboard.
 * Seeds local IndexedDB records through the page, then exercises search, folders,
 * grid/table views, bulk actions, product detail tabs, header thumbnail lightbox,
 * sanitised notes, linked products, offline comparison, trash/restore and moving items out of Unsorted.
 *
 * Requires Brave; run after: npm run build:brave
 *   node scripts/dashboard/e2e-brave.mjs
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import {
  connectToPage,
  discoverExtensionId,
  evaluateJson,
  launchBrave,
  navigateToExtensionPage,
  sleep,
} from '../feasibility/lib/cdp.mjs';

const OUT_DIR = join(tmpdir(), 'custodarium-dashboard-e2e');
mkdirSync(OUT_DIR, { recursive: true });
const DOWNLOAD_DIR = join(OUT_DIR, 'downloads');
mkdirSync(DOWNLOAD_DIR, { recursive: true });
for (const name of readdirSync(DOWNLOAD_DIR)) {
  rmSync(join(DOWNLOAD_DIR, name), { force: true });
}
const ARCHIVE_FIXTURE = fileURLToPath(
  new URL('../../tests/fixtures/archive/sample-library.custodarium', import.meta.url),
);
const INVALID_ARCHIVE = join(OUT_DIR, 'invalid.custodarium');
writeFileSync(INVALID_ARCHIVE, 'not a zip archive');

async function waitFor(cdp, predicateExpression, label, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  let lastValue;
  while (Date.now() < deadline) {
    lastValue = await evaluateJson(cdp, `Boolean(${predicateExpression})`);
    if (lastValue) return;
    await sleep(150);
  }
  const body = await evaluateJson(cdp, 'document.body.innerText.slice(0, 1500)');
  throw new Error(`Timed out waiting for ${label}. Last=${lastValue}. Body: ${body}`);
}

async function clickButtonContaining(cdp, text) {
  await evaluateJson(
    cdp,
    `(() => {
      const button = Array.from(document.querySelectorAll('button')).find(
        (entry) => entry.textContent.toLowerCase().includes(${JSON.stringify(text.toLowerCase())}) && !entry.disabled
      );
      if (!button) throw new Error('Button not found: ' + ${JSON.stringify(text)});
      button.click();
      return true;
    })()`,
  );
}

async function clickBulkButton(cdp, text) {
  await evaluateJson(
    cdp,
    `(() => {
      const button = Array.from(document.querySelectorAll('.bulk-bar button')).find(
        (entry) => entry.textContent.trim() === ${JSON.stringify(text)} && !entry.disabled
      );
      if (!button) throw new Error('Bulk button not found: ' + ${JSON.stringify(text)});
      button.click();
      return true;
    })()`,
  );
}

async function selectBulkFolder(cdp, folderName) {
  await evaluateJson(
    cdp,
    `(() => {
      const select = document.querySelector('.bulk-bar select');
      if (!select) throw new Error('Bulk folder select missing');
      const option = Array.from(select.options).find(
        (entry) => entry.textContent.replace(/^[—\\s]+/, '').trim() === ${JSON.stringify(folderName)}
      );
      if (!option) throw new Error('Bulk folder option missing: ' + ${JSON.stringify(folderName)});
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(select, option.value);
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`,
  );
  await sleep(120);
}

async function setDetailFolderChecked(cdp, folderName, checked) {
  await evaluateJson(
    cdp,
    `(() => {
      const label = Array.from(document.querySelectorAll('.detail-checkbox')).find(
        (entry) => entry.textContent.replace(/^[—\\s]+/, '').trim() === ${JSON.stringify(folderName)}
      );
      const input = label?.querySelector('input[type="checkbox"]');
      if (!input) throw new Error('Detail folder checkbox missing: ' + ${JSON.stringify(folderName)});
      if (input.checked !== ${checked ? 'true' : 'false'}) input.click();
      return true;
    })()`,
  );
  await sleep(200);
}

async function dragCardTo(cdp, productName, targetSelector, targetText) {
  await evaluateJson(
    cdp,
    `(() => {
      const card = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes(${JSON.stringify(productName)}));
      if (!card) throw new Error('Drag source card missing: ' + ${JSON.stringify(productName)});
      const target = Array.from(document.querySelectorAll(${JSON.stringify(targetSelector)})).find((el) => el.textContent.includes(${JSON.stringify(targetText)}));
      if (!target) throw new Error('Drop target missing: ' + ${JSON.stringify(targetText)});
      const dataTransfer = new DataTransfer();
      card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer }));
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }));
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
      return true;
    })()`,
  );
  await sleep(250);
}

async function setArchiveInputFile(cdp, filePath) {
  await cdp.send('DOM.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await cdp.send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: '.modal--archive input[type="file"]',
  });
  if (!nodeId) throw new Error('Archive file input not found');
  await cdp.send('DOM.setFileInputFiles', { nodeId, files: [filePath] });
  await sleep(200);
}

async function clickArchiveButton(cdp, text) {
  await evaluateJson(
    cdp,
    `(() => {
      const modal = document.querySelector('.modal--archive');
      const button = Array.from(modal.querySelectorAll('button')).find(
        (entry) => entry.textContent.trim() === ${JSON.stringify(text)}
      );
      if (!button) throw new Error('Archive button missing: ' + ${JSON.stringify(text)});
      if (button.disabled) throw new Error('Archive button disabled: ' + ${JSON.stringify(text)});
      button.click();
      return true;
    })()`,
  );
}

async function waitForDownloadedArchive(downloadDir, filename, timeoutMs = 30000) {
  const filePath = join(downloadDir, filename);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(filePath) && !existsSync(`${filePath}.crdownload`)) {
      const size = statSync(filePath).size;
      if (size > 0) return readFileSync(filePath);
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for downloaded archive ${filename}`);
}

function sha256Node(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function readProductFlags(cdp, productId) {
  return evaluateJson(
    cdp,
    `(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('custodarium');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const product = await new Promise((resolve, reject) => {
        const tx = db.transaction('products', 'readonly');
        const req = tx.objectStore('products').get(${JSON.stringify(productId)});
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return product
        ? { favourite: Boolean(product.favourite), archived: Boolean(product.archived), status: product.status }
        : null;
    })()`,
  );
}

async function setInputValue(cdp, selector, value) {
  await evaluateJson(
    cdp,
    `(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      if (!input) throw new Error('Input not found: ' + ${JSON.stringify(selector)});
      const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
}

const TINY_PNG_BASE64 = readFileSync(
  new URL('../../public/icon/16.png', import.meta.url),
).toString('base64');

async function seedDatabase(cdp) {
  return evaluateJson(
    cdp,
    `(async () => {
      const now = '2026-12-19T10:00:00.000Z';
      const openDb = () => new Promise((resolve, reject) => {
        const request = indexedDB.open('custodarium');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const db = await openDb();
      const storeNames = ['products', 'folders', 'product_folders', 'tags', 'product_tags', 'notes', 'specifications', 'assets', 'product_assets', 'product_links'];
      const tx = db.transaction(storeNames, 'readwrite');
      const store = (name) => tx.objectStore(name);
      const baseProduct = {
        status: 'active', favourite: false, favouriteKey: 0, archived: false, archivedKey: 0,
        capturedAt: now, updatedAt: now,
      };
      store('products').put({
        ...baseProduct, id: 'p1', name: 'Cordless Drill', retailer: 'shop.example.test',
        sourceUrl: 'https://shop.example.test/p/drill', canonicalUrl: 'https://shop.example.test/p/drill',
        brand: 'Acme', model: 'D-100', sku: 'SKU-100',
        price: { amount: '129.90', currency: 'EUR' },
        selectedVariation: { colour: 'Red' },
        rating: { value: '4.7', scale: 5, source: 'amazon' },
        ratingCount: 1234,
        favourite: true, favouriteKey: 1,
        completeness: { score: 0.9, missingFields: ['seller'] },
      });
      store('products').put({
        ...baseProduct, id: 'p2', name: 'Workshop Lamp', retailer: 'shop2.example.test',
        sourceUrl: 'https://shop2.example.test/p/lamp',
        price: { amount: '49.99', currency: 'EUR' },
        archived: true, archivedKey: 1,
      });
      store('products').put({
        ...baseProduct, id: 'p3', name: 'Multimeter', retailer: 'other.example.test',
        sourceUrl: 'https://other.example.test/p/meter',
        price: { amount: '79.00', currency: 'EUR' },
      });
      store('products').put({
        ...baseProduct, id: 'p4', name: 'Old Clamp', retailer: 'other.example.test',
        sourceUrl: 'https://other.example.test/p/clamp',
        status: 'trashed', deletedAt: now,
      });
      store('folders').put({ id: 'f1', parentId: null, name: 'Tools', displayOrder: 0, createdAt: now, updatedAt: now });
      store('folders').put({ id: 'f2', parentId: 'f1', name: 'Cordless', displayOrder: 0, createdAt: now, updatedAt: now });
      store('product_folders').put({ productId: 'p1', folderId: 'f1', addedAt: now });
      store('tags').put({ id: 't1', name: 'woodworking', createdAt: now });
      store('product_tags').put({ productId: 'p1', tagId: 't1' });
      store('specifications').put({ id: 's1', productId: 'p1', section: 'Battery', name: 'Voltage', value: '18', unit: 'V', displayOrder: 0 });
      store('specifications').put({ id: 's2', productId: 'p1', section: 'Additional details', name: 'Customer Reviews', value: '4.8 4.8 out of 5 stars (361) var dpAcrHasRegisteredArcLinkClickAction; P.when("A", "ready").execute(function(A) {});', displayOrder: 1 });
      store('notes').put({
        id: 'n1', productId: 'p1', format: 'html',
        content: '<p>Safe <strong>note</strong> and dimmable reminder</p>',
        createdAt: now, updatedAt: now,
      });
      const pngBytes = Uint8Array.from(atob(${JSON.stringify(TINY_PNG_BASE64)}), (char) => char.charCodeAt(0));
      const imageBlob = new Blob([pngBytes], { type: 'image/png' });
      const pdfBlob = new Blob(['%PDF-1.4 manual'], { type: 'application/pdf' });
      const snapshotBlob = new Blob(['<article><h2>Archived snapshot</h2><p>Static <strong>snapshot</strong></p><script>window.__snapshotXss = 1</scr' + 'ipt><img src=x onerror="window.__snapshotXss = 2"></article>'], { type: 'text/html' });
      store('assets').put({ id: 'a1', sha256: '1'.repeat(64), mimeType: 'image/png', fileSize: imageBlob.size, originalBlob: imageBlob, createdAt: now });
      store('assets').put({ id: 'a2', sha256: '2'.repeat(64), mimeType: 'application/pdf', fileSize: pdfBlob.size, originalBlob: pdfBlob, createdAt: now });
      store('assets').put({ id: 'a3', sha256: '3'.repeat(64), mimeType: 'text/html', fileSize: snapshotBlob.size, originalBlob: snapshotBlob, createdAt: now });
      store('product_assets').put({ id: 'pa1', productId: 'p1', assetId: 'a1', type: 'image', fileName: 'drill.png', sourceUrl: 'https://shop.example.test/img/drill.png', isPrimary: true, isPrimaryKey: 1, displayOrder: 0, capturedAt: now });
      store('product_assets').put({ id: 'pa2', productId: 'p1', assetId: 'a2', type: 'document', fileName: 'manual.pdf', sourceUrl: 'https://shop.example.test/docs/manual.pdf', isPrimary: false, isPrimaryKey: 0, displayOrder: 1, capturedAt: now });
      store('product_assets').put({ id: 'pa3', productId: 'p1', assetId: 'a3', type: 'snapshot', fileName: 'snapshot-test.html', sourceUrl: 'https://shop.example.test/p/drill', isPrimary: false, isPrimaryKey: 0, displayOrder: 2, capturedAt: now });
      store('product_links').put({ id: 'l1', productIdA: 'p1', productIdB: 'p2', relationshipType: 'same_product', createdAt: now });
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

async function main() {
  const brave = await launchBrave({ port: 9353, downloadPath: DOWNLOAD_DIR });
  const results = {};
  try {
    const extensionId = await discoverExtensionId(brave.port);
    const cdp = await connectToPage(brave.port);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Page.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: DOWNLOAD_DIR,
    }).catch(() => undefined);
    const errors = [];
    cdp.on('Runtime.exceptionThrown', (params) => {
      errors.push(params.exceptionDetails?.text ?? 'exception');
    });
    cdp.on('Log.entryAdded', (params) => {
      if (params.entry.level === 'error') errors.push(params.entry.text);
    });
    await cdp.send('Log.enable');

    await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
    await waitFor(cdp, `document.body.innerText.includes('Your product library is empty')`, 'empty dashboard');
    await seedDatabase(cdp);
    const reloaded = cdp.waitForEvent('Page.loadEventFired', 12000).catch(() => undefined);
    await cdp.send('Page.reload');
    await reloaded;
    await waitFor(cdp, `document.body.innerText.includes('Cordless Drill')`, 'seeded dashboard');

    results.initial = await evaluateJson(
      cdp,
      `(() => {
        const resultsEl = document.querySelector('.products-view__results');
        const mainEl = document.querySelector('.library__main');
        const bodyEl = document.querySelector('.library__body');
        const virtualEl = document.querySelector('.virtual-window');
        return {
          countText: document.querySelector('.library__count')?.textContent,
          cards: Array.from(document.querySelectorAll('.product-card__name')).map((el) => el.textContent),
          sidebar: Array.from(document.querySelectorAll('.sidebar__item')).map((el) => el.textContent.trim()),
          title: document.querySelector('.library__title')?.textContent,
          layout: {
            resultsWidth: resultsEl?.clientWidth,
            resultsHeight: resultsEl?.clientHeight,
            mainHeight: mainEl?.clientHeight,
            bodyHeight: bodyEl?.clientHeight,
            virtualHeight: resultsEl?.querySelector('.virtual-canvas')?.style.height,
            gridColumns: virtualEl ? getComputedStyle(virtualEl).gridTemplateColumns : null,
            cardCount: document.querySelectorAll('.product-card').length,
          },
          gridRatings: Array.from(document.querySelectorAll('.product-card__rating')).map((el) => el.textContent.replace(/\\s+/g, ' ').trim()),
        };
      })()`,
    );
    console.log('INITIAL', JSON.stringify(results.initial));
    await waitFor(
      cdp,
      `Array.from(document.querySelectorAll('.product-card__image')).some((img) => img.complete && img.naturalWidth > 0)`,
      'primary blob image rendered',
    );
    let lazyThumbnailCount = 0;
    for (let attempt = 0; attempt < 30 && lazyThumbnailCount === 0; attempt += 1) {
      lazyThumbnailCount = await evaluateJson(
        cdp,
        `(async () => {
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open('custodarium');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          const count = await new Promise((resolve, reject) => {
            const tx = db.transaction('thumbnails', 'readonly');
            const req = tx.objectStore('thumbnails').count();
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          db.close();
          return count;
        })()`,
      );
      if (lazyThumbnailCount === 0) await sleep(200);
    }
    results.lazyThumbnailCount = lazyThumbnailCount;
    results.storageFooter = await evaluateJson(
      cdp,
      `document.querySelector('.library__footer')?.innerText ?? ''`,
    );

    // Search across note content.
    await setInputValue(cdp, '#library-search', 'dimmable');
    await waitFor(cdp, `document.querySelector('.library__count')?.textContent.includes('1 product')`, 'search result count');
    results.search = await evaluateJson(
      cdp,
      `({ count: document.querySelector('.library__count')?.textContent, names: Array.from(document.querySelectorAll('.product-card__name')).map((el) => el.textContent) })`,
    );
    await setInputValue(cdp, '#library-search', '');
    await waitFor(cdp, `document.querySelector('.library__count')?.textContent.includes('3 products')`, 'search cleared');

    // Folder collection.
    await evaluateJson(
      cdp,
      `(() => {
        const folder = Array.from(document.querySelectorAll('.sidebar__folder-button')).find((el) => el.textContent.includes('Tools'));
        folder.click();
        return true;
      })()`,
    );
    await waitFor(cdp, `document.querySelector('.library__title')?.textContent === 'Tools'`, 'Tools folder selected');
    results.folderView = await evaluateJson(
      cdp,
      `({ count: document.querySelector('.library__count')?.textContent, names: Array.from(document.querySelectorAll('.product-card__name')).map((el) => el.textContent) })`,
    );

    // Back to all + view modes.
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('All products')).click()`,
    );
    await waitFor(cdp, `document.querySelector('.library__title')?.textContent === 'All products'`, 'All products');
    await clickButtonContaining(cdp, 'Table');
    await waitFor(cdp, `document.querySelectorAll('.product-table__row').length === 3`, 'table rows');
    await waitFor(
      cdp,
      `(() => { const img = document.querySelector('img.product-table__thumb'); return img && img.complete && img.naturalWidth > 0; })()`,
      'table thumbnail rendered',
    );
    results.tableView = await evaluateJson(
      cdp,
      `(() => {
        const row = document.querySelector('.product-table__row');
        const thumb = document.querySelector('img.product-table__thumb');
        return {
          rows: document.querySelectorAll('.product-table__row').length,
          header: document.querySelector('.product-table__header')?.textContent,
          thumbs: document.querySelectorAll('.product-table__thumb').length,
          rowHeight: row?.getBoundingClientRect().height ?? 0,
          thumbWidth: thumb?.getBoundingClientRect().width ?? 0,
          thumbHeight: thumb?.getBoundingClientRect().height ?? 0,
          ratings: Array.from(document.querySelectorAll('.product-table__row')).map(
            (entry) => entry.querySelector('.product-table__rating')?.textContent ?? '',
          ),
          text: document.querySelector('.products-view__results')?.innerText ?? '',
        };
      })()`,
    );
    results.viewToggleLabels = await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.view-toggle__button')).map((button) => button.textContent.trim())`,
    );
    await clickButtonContaining(cdp, 'Grid');
    await waitFor(cdp, `document.querySelectorAll('.product-card').length === 3`, 'grid cards');

    // Bulk favourite on Multimeter.
    await evaluateJson(
      cdp,
      `(() => {
        const card = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Multimeter'));
        card.querySelector('input[type="checkbox"]').click();
        return true;
      })()`,
    );
    await waitFor(cdp, `document.querySelector('.bulk-bar__count')?.textContent.includes('1 selected')`, 'bulk bar');
    await evaluateJson(
      cdp,
      `(() => {
        const button = Array.from(document.querySelectorAll('.bulk-bar button')).find((entry) => entry.textContent.trim() === 'Favourite');
        if (!button) throw new Error('Bulk Favourite button missing');
        button.click();
        return true;
      })()`,
    );
    await waitFor(cdp, `!document.querySelector('.bulk-bar')`, 'bulk action complete');
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Favourites')).click()`,
    );
    await waitFor(cdp, `document.querySelector('.library__title')?.textContent === 'Favourites'`, 'Favourites');
    results.favouritesAfterBulk = await evaluateJson(
      cdp,
      `({ count: document.querySelector('.library__count')?.textContent, names: Array.from(document.querySelectorAll('.product-card__name')).map((el) => el.textContent).sort() })`,
    );

    // New folder modal.
    await clickButtonContaining(cdp, '+ New');
    await waitFor(cdp, `Boolean(document.querySelector('.modal'))`, 'folder modal');
    await setInputValue(cdp, '.modal input', 'Garden');
    await clickButtonContaining(cdp, 'Create folder');
    await waitFor(cdp, `document.body.innerText.includes('Garden') && !document.querySelector('.modal')`, 'folder created');
    results.folderCreated = await evaluateJson(
      cdp,
      `({ title: document.querySelector('.library__title')?.textContent, hasGarden: document.body.innerText.includes('Garden') })`,
    );

    // Back to all, open detail.
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('All products')).click()`,
    );
    await waitFor(cdp, `document.querySelectorAll('.product-card').length === 3`, 'all products restored');
    await evaluateJson(
      cdp,
      `(() => {
        const card = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Cordless Drill'));
        card.querySelector('.product-card__button').click();
        return true;
      })()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.detail-panel'))`, 'detail panel');
    await sleep(250);
    await waitFor(
      cdp,
      `(() => { const img = document.querySelector('.detail-panel__thumb-image'); return Boolean(img && img.complete && img.naturalWidth > 0); })()`,
      'overview thumbnail image loaded',
    );
    results.detailInitial = await evaluateJson(
      cdp,
      `({
        title: document.querySelector('#detail-title')?.textContent,
        tabs: Array.from(document.querySelectorAll('.detail-tab')).map((el) => el.textContent),
        overviewThumb: (() => {
          const img = document.querySelector('.detail-panel__thumb-image');
          return Boolean(img && img.complete && img.naturalWidth > 0);
        })(),
        thumbInHeader: (() => {
          const img = document.querySelector('.detail-panel__thumb-image');
          return Boolean(img && img.closest('.detail-panel__header'));
        })(),
        noThumbInOverview: !document.querySelector('.detail-overview .detail-panel__thumb, .detail-overview .detail-panel__thumb-image'),
        hasTagsSection: Boolean(document.querySelector('.detail-tags')),
        hasTagFilter: Array.from(document.querySelectorAll('.library__control span')).some((el) => el.textContent.trim() === 'Tag'),
        noNoiseSpec: !document.querySelector('.detail-panel')?.textContent.includes('dpAcrHasRegisteredArcLinkClickAction'),
      })`,
    );

    // Click header thumbnail to open larger lightbox preview.
    await evaluateJson(cdp, `document.querySelector('.detail-panel__thumb--button').click()`);
    await waitFor(cdp, `Boolean(document.querySelector('.detail-lightbox__dialog'))`, 'thumbnail lightbox open');
    await waitFor(
      cdp,
      `(() => { const img = document.querySelector('.detail-lightbox__image'); return Boolean(img && img.complete && img.naturalWidth > 0); })()`,
      'lightbox image loaded',
    );
    results.lightbox = await evaluateJson(
      cdp,
      `(() => {
        const dialog = document.querySelector('.detail-lightbox__dialog')?.getBoundingClientRect();
        const thumb = document.querySelector('.detail-panel__thumb')?.getBoundingClientRect();
        const img = document.querySelector('.detail-lightbox__image');
        return {
          open: Boolean(dialog && img && img.complete && img.naturalWidth > 0),
          larger: Boolean(dialog && thumb && dialog.width > thumb.width && dialog.height > thumb.height),
          inViewport: Boolean(dialog && dialog.left >= 0 && dialog.top >= 0 && dialog.right <= window.innerWidth && dialog.bottom <= window.innerHeight),
          focusedClose: document.activeElement?.classList.contains('detail-lightbox__close') ?? false,
        };
      })()`,
    );
    await evaluateJson(
      cdp,
      `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`,
    );
    await waitFor(cdp, `!document.querySelector('.detail-lightbox')`, 'lightbox closed by Escape');
    results.lightboxClosedKeepsDetail = await evaluateJson(
      cdp,
      `Boolean(document.querySelector('.detail-panel')) && !document.querySelector('.detail-lightbox')`,
    );

    // Edit name.
    await setInputValue(cdp, '.detail-form input', 'Cordless Drill Pro');
    await clickButtonContaining(cdp, 'Save details');
    await waitFor(cdp, `document.querySelector('#detail-title')?.textContent === 'Cordless Drill Pro'`, 'detail name saved');

    // Documents tab.
    await clickButtonContaining(cdp, 'Documents (1)');
    await waitFor(cdp, `Boolean(document.querySelector('.document-item'))`, 'document item');
    await waitFor(cdp, `Boolean(document.querySelector('.document-item .asset-size'))`, 'document file size');
    results.documents = await evaluateJson(
      cdp,
      `({ items: document.querySelectorAll('.document-item').length, text: document.querySelector('.document-item')?.textContent })`,
    );

    // Linked tab.
    await clickButtonContaining(cdp, 'Linked (1)');
    await waitFor(cdp, `Boolean(document.querySelector('.detail-link-item'))`, 'linked item');
    results.linked = await evaluateJson(
      cdp,
      `({ count: document.querySelectorAll('.detail-link-item').length, text: document.querySelector('.detail-link-item')?.textContent })`,
    );

    // Snapshot tab: render sanitised inert snapshot and toggle default setting.
    await clickButtonContaining(cdp, 'Snapshot (1)');
    await waitFor(
      cdp,
      `Boolean(document.querySelector('.snapshot-preview')) && document.querySelector('.snapshot-preview').textContent.includes('Archived snapshot')`,
      'snapshot preview',
    );
    results.snapshotTab = await evaluateJson(
      cdp,
      `({
        tabLabel: Array.from(document.querySelectorAll('.detail-tab')).find((el) => el.textContent.startsWith('Snapshot'))?.textContent,
        previewText: document.querySelector('.snapshot-preview')?.textContent.replace(/\\s+/g, ' ').trim() ?? '',
        hasScript: Boolean(document.querySelector('.snapshot-preview script')),
        hasImg: Boolean(document.querySelector('.snapshot-preview img')),
        xss: typeof window.__snapshotXss === 'undefined' ? null : window.__snapshotXss,
        settingChecked: Boolean(document.querySelector('.detail-snapshot input[type="checkbox"]')?.checked),
      })`,
    );
    await evaluateJson(
      cdp,
      `document.querySelector('.detail-snapshot input[type="checkbox"]').click()`,
    );
    await waitFor(
      cdp,
      `Boolean(document.querySelector('.detail-snapshot .detail-notice')) && document.querySelector('.detail-snapshot .detail-notice').textContent.includes('Future captures will include')`,
      'snapshot default enabled',
    );
    results.snapshotSettingOn = await evaluateJson(
      cdp,
      `(async () => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('custodarium');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const value = await new Promise((resolve, reject) => {
          const tx = db.transaction('settings', 'readonly');
          const req = tx.objectStore('settings').get('snapshotEnabled');
          req.onsuccess = () => resolve(req.result?.value);
          req.onerror = () => reject(req.error);
        });
        db.close();
        return value;
      })()`,
    );
    await evaluateJson(
      cdp,
      `document.querySelector('.detail-snapshot input[type="checkbox"]').click()`,
    );
    await waitFor(
      cdp,
      `Boolean(document.querySelector('.detail-snapshot .detail-notice')) && document.querySelector('.detail-snapshot .detail-notice').textContent.includes('Snapshots are off by default')`,
      'snapshot default disabled',
    );
    results.snapshotSettingOff = await evaluateJson(
      cdp,
      `(async () => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('custodarium');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const value = await new Promise((resolve, reject) => {
          const tx = db.transaction('settings', 'readonly');
          const req = tx.objectStore('settings').get('snapshotEnabled');
          req.onsuccess = () => resolve(req.result?.value);
          req.onerror = () => reject(req.error);
        });
        db.close();
        return value;
      })()`,
    );

    // Notes tab: sanitise XSS payload on save.
    await clickButtonContaining(cdp, 'Notes');
    await waitFor(cdp, `Boolean(document.querySelector('#note-editor'))`, 'notes editor');
    await evaluateJson(
      cdp,
      `(() => {
        const editor = document.querySelector('#note-editor');
        editor.innerHTML = '<p>Safe <strong>note</strong><script>window.__xss = "script"<\\/script><img src=x onerror="window.__xss = \\'img\\'"><a href="javascript:alert(1)">bad</a></p>';
        return true;
      })()`,
    );
    await clickButtonContaining(cdp, 'Save note');
    await waitFor(cdp, `document.body.innerText.includes('Note saved locally.')`, 'note saved');
    results.notes = await evaluateJson(
      cdp,
      `({
        preview: document.querySelector('.notes-preview__content')?.innerHTML ?? '',
        xss: typeof window.__xss === 'undefined' ? null : window.__xss,
      })`,
    );

    // Back to overview: tags UI is removed.
    await clickButtonContaining(cdp, 'Overview');
    await waitFor(cdp, `Boolean(document.querySelector('.detail-overview'))`, 'overview tab');
    results.tagsRemoved = await evaluateJson(
      cdp,
      `!document.querySelector('.detail-tags') && !Array.from(document.querySelectorAll('.library__control span')).some((el) => el.textContent.trim() === 'Tag')`,
    );

    // Close detail, restore trashed product.
    await clickButtonContaining(cdp, 'Close');
    await waitFor(cdp, `!document.querySelector('.detail-panel')`, 'detail closed');
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Trash')).click()`,
    );
    await waitFor(cdp, `document.querySelector('.library__title')?.textContent === 'Trash'`, 'trash view');
    await waitFor(cdp, `Boolean(document.querySelector('.product-card'))`, 'trashed card');
    await evaluateJson(
      cdp,
      `document.querySelector('.product-card input[type="checkbox"]').click()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.bulk-bar'))`, 'trash bulk bar');
    await clickButtonContaining(cdp, 'Restore');
    await waitFor(cdp, `document.body.innerText.includes('Trash is empty.')`, 'trash empty after restore');
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('All products')).click()`,
    );
    await waitFor(cdp, `document.querySelectorAll('.product-card').length === 4`, 'all products after restore');

    results.finalCounts = await evaluateJson(
      cdp,
      `Object.fromEntries(Array.from(document.querySelectorAll('.sidebar__item')).map((el) => [el.querySelector('.sidebar__label')?.textContent, el.querySelector('.sidebar__count')?.textContent]))`,
    );

    // Compare: dashboard multi-select and linked-tab flows.
    await evaluateJson(
      cdp,
      `(() => {
        const card = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Cordless Drill Pro'));
        if (!card) throw new Error('Compare source card missing');
        card.querySelector('input[type="checkbox"]').click();
        return true;
      })()`,
    );
    await waitFor(cdp, `document.querySelector('.bulk-bar__count')?.textContent.includes('1 selected')`, 'one selected for compare');
    results.compareDisabledWithOne = await evaluateJson(
      cdp,
      `(() => {
        const button = Array.from(document.querySelectorAll('.bulk-bar button')).find((el) => el.textContent.trim().startsWith('Compare ('));
        return Boolean(button?.disabled);
      })()`,
    );
    await evaluateJson(
      cdp,
      `(() => {
        const card = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Workshop Lamp'));
        if (!card) throw new Error('Compare second card missing');
        card.querySelector('input[type="checkbox"]').click();
        return true;
      })()`,
    );
    await waitFor(cdp, `document.querySelector('.bulk-bar__count')?.textContent.includes('2 selected')`, 'two selected for compare');
    await clickBulkButton(cdp, 'Compare (2)');
    await waitFor(cdp, `Boolean(document.querySelector('.modal--compare'))`, 'compare modal open');
    results.compareFromBulk = await evaluateJson(
      cdp,
      `(() => {
        const modal = document.querySelector('.modal--compare');
        const metricRows = Array.from(modal.querySelectorAll('.compare-metric-row')).map((row) => ({
          label: row.querySelector('th')?.textContent ?? '',
          cells: Array.from(row.querySelectorAll('td')).map((cell) => ({
            text: cell.textContent.replace(/\\s+/g, ' ').trim(),
            lowest: cell.classList.contains('is-lowest'),
            missing: cell.classList.contains('is-missing'),
          })),
        }));
        const specRows = Array.from(modal.querySelectorAll('.compare-spec-row')).map((row) => ({
          text: row.textContent.replace(/\\s+/g, ' ').trim(),
          different: row.classList.contains('is-different'),
          cells: Array.from(row.querySelectorAll('td.compare-cell')).map((cell) => ({
            text: cell.textContent.replace(/\\s+/g, ' ').trim(),
            missing: cell.classList.contains('is-missing'),
            different: cell.classList.contains('is-different'),
          })),
        }));
        return {
          title: modal.querySelector('#compare-modal-title')?.textContent ?? '',
          products: Array.from(modal.querySelectorAll('.compare-product h3')).map((el) => el.textContent),
          metricRows,
          ratingAggregate: modal.querySelector('.compare-aggregate')?.textContent.replace(/\\s+/g, ' ').trim() ?? '',
          ratingTable: modal.querySelector('.compare-rating-table')?.textContent.replace(/\\s+/g, ' ').trim() ?? '',
          specRows,
          disclosures: Array.from(modal.querySelectorAll('.compare-disclosure li')).map((el) => el.textContent),
          text: modal.innerText,
        };
      })()`,
    );
    await evaluateJson(
      cdp,
      `document.querySelector('.modal--compare .compare-modal__heading button').click()`,
    );
    await waitFor(cdp, `!document.querySelector('.modal--compare')`, 'compare modal closed');
    await clickBulkButton(cdp, 'Clear selection');
    await waitFor(cdp, `!document.querySelector('.bulk-bar')`, 'selection cleared after compare');

    // Compare from the product-detail Linked tab (closes detail and opens comparison).
    await evaluateJson(
      cdp,
      `(() => {
        const card = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Cordless Drill Pro'));
        card.querySelector('.product-card__button').click();
        return true;
      })()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.detail-panel'))`, 'detail for linked compare');
    await clickButtonContaining(cdp, 'Linked (1)');
    await waitFor(cdp, `Boolean(document.querySelector('.detail-link-item'))`, 'linked item before compare');
    await clickButtonContaining(cdp, 'Compare linked products (2)');
    await waitFor(cdp, `Boolean(document.querySelector('.modal--compare'))`, 'compare modal from linked tab');
    await waitFor(
      cdp,
      `document.activeElement?.closest('.modal--compare') !== null`,
      'compare modal focus trapped',
    );
    results.compareFromLinked = await evaluateJson(
      cdp,
      `({
        products: Array.from(document.querySelectorAll('.modal--compare .compare-product h3')).map((el) => el.textContent),
        detailClosed: !document.querySelector('.detail-panel'),
        priceLowest: Array.from(document.querySelectorAll('.modal--compare .compare-metric-row--price td')).map((cell) => cell.classList.contains('is-lowest')),
      })`,
    );
    await evaluateJson(
      cdp,
      `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`,
    );
    await waitFor(cdp, `!document.querySelector('.modal--compare')`, 'compare modal closed by Escape');
    results.compareClosedByEscape = await evaluateJson(
      cdp,
      `!document.querySelector('.modal--compare') && !document.querySelector('.detail-panel')`,
    );

    // Moving products out of Unsorted via detail folder select and via bulk Move to folder.
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Unsorted')).click()`,
    );
    await waitFor(cdp, `document.querySelector('.library__title')?.textContent === 'Unsorted'`, 'Unsorted view');
    await waitFor(cdp, `document.querySelectorAll('.product-card').length === 2`, 'two unsorted products');
    await evaluateJson(
      cdp,
      `(() => {
        const card = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Multimeter'));
        card.querySelector('.product-card__button').click();
        return true;
      })()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.detail-panel'))`, 'unsorted detail open');
    await sleep(250);
    await setDetailFolderChecked(cdp, 'Tools', true);
    await waitFor(
      cdp,
      `(() => {
        const label = Array.from(document.querySelectorAll('.detail-checkbox')).find((entry) => entry.textContent.replace(/^[—\\s]+/, '').trim() === 'Tools');
        return Boolean(label?.querySelector('input[type="checkbox"]')?.checked);
      })()`,
      'detail folder checkbox Tools checked',
    );
    results.unsortedAfterDetailMove = await evaluateJson(
      cdp,
      `(async () => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('custodarium');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const memberships = await new Promise((resolve, reject) => {
          const tx = db.transaction('product_folders', 'readonly');
          const req = tx.objectStore('product_folders').getAll();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        db.close();
        return memberships;
      })()`,
    );
    await clickButtonContaining(cdp, 'Close');
    await waitFor(cdp, `!document.querySelector('.detail-panel')`, 'detail closed after folder move');
    await waitFor(
      cdp,
      `document.querySelector('.library__count')?.textContent.includes('1 product') && !Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Multimeter')`,
      'Multimeter removed from Unsorted',
    );
    results.unsortedAfterDetailMoveNames = await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.product-card__name')).map((el) => el.textContent)`,
    );

    await evaluateJson(
      cdp,
      `document.querySelector('.product-card input[type="checkbox"]').click()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.bulk-bar'))`, 'unsorted bulk bar');
    await selectBulkFolder(cdp, 'Tools');
    await clickBulkButton(cdp, 'Move to folder');
    await waitFor(cdp, `document.body.innerText.includes('No products match this view.')`, 'Unsorted empty after bulk move');
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__folder-button')).find((el) => el.textContent.includes('Tools')).click()`,
    );
    await waitFor(cdp, `document.querySelector('.library__title')?.textContent === 'Tools'`, 'Tools folder after moves');
    results.toolsAfterMoves = await evaluateJson(
      cdp,
      `({ count: document.querySelector('.library__count')?.textContent, names: Array.from(document.querySelectorAll('.product-card__name')).map((el) => el.textContent).sort(), unsortedCount: Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Unsorted'))?.querySelector('.sidebar__count')?.textContent })`,
    );

    // Remove Old Clamp from Tools, then drag it back onto Tools from Unsorted.
    await evaluateJson(
      cdp,
      `(() => {
        const card = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Old Clamp'));
        card.querySelector('.product-card__button').click();
        return true;
      })()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.detail-panel'))`, 'Old Clamp detail open');
    await sleep(250);
    await setDetailFolderChecked(cdp, 'Tools', false);
    await waitFor(
      cdp,
      `(() => {
        const label = Array.from(document.querySelectorAll('.detail-checkbox')).find((entry) => entry.textContent.replace(/^[—\\s]+/, '').trim() === 'Tools');
        return Boolean(label && !label.querySelector('input[type="checkbox"]')?.checked);
      })()`,
      'Old Clamp Tools folder unchecked',
    );
    await clickButtonContaining(cdp, 'Close');
    await waitFor(cdp, `!document.querySelector('.detail-panel')`, 'detail closed before drag');
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Unsorted')).click()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__title')?.textContent === 'Unsorted' && Boolean(Array.from(document.querySelectorAll('.product-card__name')).find((el) => el.textContent === 'Old Clamp'))`,
      'Old Clamp back in Unsorted',
    );
    await evaluateJson(
      cdp,
      `(() => {
        const card = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Old Clamp'));
        const folderRow = Array.from(document.querySelectorAll('.sidebar__folder-row')).find((el) => el.textContent.includes('Tools'));
        if (!card || !folderRow) throw new Error('Drag source or folder target missing');
        const dataTransfer = new DataTransfer();
        card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer }));
        folderRow.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }));
        folderRow.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
        return true;
      })()`,
    );
    await waitFor(
      cdp,
      `document.body.innerText.includes('No products match this view.') && Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Unsorted'))?.querySelector('.sidebar__count')?.textContent === '0'`,
      'drag move removed Old Clamp from Unsorted',
    );
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__folder-button')).find((el) => el.textContent.includes('Tools')).click()`,
    );
    await waitFor(cdp, `document.querySelector('.library__title')?.textContent === 'Tools'`, 'Tools after drag move');
    results.toolsAfterDrag = await evaluateJson(
      cdp,
      `({ count: document.querySelector('.library__count')?.textContent, names: Array.from(document.querySelectorAll('.product-card__name')).map((el) => el.textContent).sort() })`,
    );

    // Explicit multi-folder membership from product detail (same record, no copy).
    await evaluateJson(
      cdp,
      `(() => {
        const card = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Old Clamp'));
        card.querySelector('.product-card__button').click();
        return true;
      })()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.detail-panel'))`, 'Old Clamp detail for multi-folder');
    await sleep(250);
    await setDetailFolderChecked(cdp, 'Cordless', true);
    await waitFor(
      cdp,
      `(() => {
        const label = Array.from(document.querySelectorAll('.detail-checkbox')).find((entry) => entry.textContent.replace(/^[—\\s]+/, '').trim() === 'Cordless');
        return Boolean(label?.querySelector('input[type="checkbox"]')?.checked);
      })()`,
      'Cordless checkbox checked while Tools stays checked',
    );
    results.multiFolderMemberships = await evaluateJson(
      cdp,
      `(async () => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('custodarium');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const memberships = await new Promise((resolve, reject) => {
          const tx = db.transaction('product_folders', 'readonly');
          const req = tx.objectStore('product_folders').getAll();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        db.close();
        return memberships
          .filter((entry) => entry.productId === 'p4')
          .map((entry) => entry.folderId)
          .sort();
      })()`,
    );
    await clickButtonContaining(cdp, 'Close');
    await waitFor(cdp, `!document.querySelector('.detail-panel')`, 'detail closed after multi-folder');
    await waitFor(cdp, `document.querySelector('.library__count')?.textContent.includes('3 products')`, 'Tools keeps Old Clamp with multi-folder');
    results.multiFolderCounts = await evaluateJson(
      cdp,
      `Object.fromEntries(Array.from(document.querySelectorAll('.sidebar__folder-button')).map((el) => [el.querySelector('.sidebar__label')?.textContent, el.querySelector('.sidebar__count')?.textContent]))`,
    );

    // Drag from folder Tools onto its subfolder Cordless: this must move, leaving Tools.
    await evaluateJson(
      cdp,
      `(() => {
        const card = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Old Clamp'));
        const folderRow = Array.from(document.querySelectorAll('.sidebar__folder-row')).find((el) => el.textContent.includes('Cordless'));
        if (!card || !folderRow) throw new Error('Nested folder drag source/target missing');
        const dataTransfer = new DataTransfer();
        card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer }));
        folderRow.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }));
        folderRow.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
        return true;
      })()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__count')?.textContent.includes('2 products') && !Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Old Clamp')`,
      'Old Clamp moved out of parent folder Tools',
    );
    results.afterNestedMove = await evaluateJson(
      cdp,
      `(async () => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('custodarium');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const memberships = await new Promise((resolve, reject) => {
          const tx = db.transaction('product_folders', 'readonly');
          const req = tx.objectStore('product_folders').getAll();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        db.close();
        const counts = Object.fromEntries(
          Array.from(document.querySelectorAll('.sidebar__folder-button')).map((el) => [
            el.querySelector('.sidebar__label')?.textContent,
            el.querySelector('.sidebar__count')?.textContent,
          ]),
        );
        return {
          memberships: memberships.map((m) => ({ productId: m.productId, folderId: m.folderId })),
          counts,
        };
      })()`,
    );
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__folder-button')).find((el) => el.textContent.includes('Cordless')).click()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__title')?.textContent === 'Cordless' && document.querySelector('.library__count')?.textContent.includes('1 product') && Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Old Clamp')`,
      'Cordless subfolder contains Old Clamp',
    );
    results.cordlessFolderNames = await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.product-card__name')).map((el) => el.textContent)`,
    );

    // Bulk Move to folder: move Old Clamp out of Cordless to Unsorted.
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__folder-button')).find((el) => el.textContent.includes('Cordless')).click()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__title')?.textContent === 'Cordless' && Boolean(Array.from(document.querySelectorAll('.product-card__name')).find((el) => el.textContent === 'Old Clamp'))`,
      'Cordless view before move to no folder',
    );
    await evaluateJson(cdp, `document.querySelector('.product-card input[type="checkbox"]').click()`);
    await waitFor(cdp, `Boolean(document.querySelector('.bulk-bar'))`, 'cordless bulk bar');
    await selectBulkFolder(cdp, 'No folder (Unsorted)');
    await clickBulkButton(cdp, 'Move to folder');
    await waitFor(cdp, `document.body.innerText.includes('No products match this view.')`, 'Cordless empty after move to no folder');
    results.cordlessCountAfterRemove = await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__folder-button')).find((el) => el.textContent.includes('Cordless'))?.querySelector('.sidebar__count')?.textContent`,
    );

    // Focus trapping: detail dialog and folder modal.
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Unsorted')).click()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__title')?.textContent === 'Unsorted' && Boolean(Array.from(document.querySelectorAll('.product-card__name')).find((el) => el.textContent === 'Old Clamp'))`,
      'Unsorted with Old Clamp for focus test',
    );
    await evaluateJson(
      cdp,
      `(() => {
        const card = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Old Clamp'));
        card.querySelector('.product-card__button').click();
        return true;
      })()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.detail-panel'))`, 'detail for focus test');
    await sleep(150);
    results.detailFocus = await evaluateJson(
      cdp,
      `(() => {
        const panel = document.querySelector('.detail-panel');
        const selector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
        const focusables = Array.from(panel.querySelectorAll(selector)).filter((el) => !el.hasAttribute('hidden') && (typeof el.checkVisibility !== 'function' || el.checkVisibility()));
        const initialInside = panel.contains(document.activeElement);
        const initialIsClose = document.activeElement?.classList.contains('detail-panel__close');
        focusables[focusables.length - 1].focus();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
        const wrappedForward = document.activeElement === focusables[0];
        focusables[0].focus();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
        const wrappedBackward = document.activeElement === focusables[focusables.length - 1];
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        return { initialInside, initialIsClose, wrappedForward, wrappedBackward };
      })()`,
    );
    await waitFor(cdp, `!document.querySelector('.detail-panel')`, 'detail closed by Escape');

    await clickButtonContaining(cdp, '+ New');
    await waitFor(cdp, `Boolean(document.querySelector('.modal'))`, 'folder modal for focus test');
    await sleep(100);
    results.modalFocus = await evaluateJson(
      cdp,
      `(() => {
        const modal = document.querySelector('.modal');
        const selector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
        const focusables = Array.from(modal.querySelectorAll(selector)).filter((el) => !el.hasAttribute('hidden') && (typeof el.checkVisibility !== 'function' || el.checkVisibility()));
        const activeIsInput = document.activeElement === modal.querySelector('input[data-autofocus]');
        focusables[focusables.length - 1].focus();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
        const wrappedForward = document.activeElement === focusables[0];
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        return { activeIsInput, wrappedForward };
      })()`,
    );
    await waitFor(cdp, `!document.querySelector('.modal')`, 'folder modal closed by Escape');

    // Drag-and-drop onto every sidebar collection target.
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__folder-button')).find((el) => el.textContent.includes('Tools')).click()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__title')?.textContent === 'Tools' && document.querySelectorAll('.product-card').length === 2`,
      'Tools with two products before system drags',
    );
    await dragCardTo(cdp, 'Multimeter', '.sidebar__system-row', 'Archive');
    await waitFor(
      cdp,
      `document.querySelector('.library__count')?.textContent.includes('1 product') && Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Archive'))?.querySelector('.sidebar__count')?.textContent === '2'`,
      'drag Tools -> Archive',
    );
    const archivedFlags = await readProductFlags(cdp, 'p3');
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Archive')).click()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__title')?.textContent === 'Archive' && Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Multimeter') && Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Workshop Lamp')`,
      'Archive view contains dragged product',
    );
    await dragCardTo(cdp, 'Multimeter', '.sidebar__folder-row', 'Tools');
    await waitFor(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Archive'))?.querySelector('.sidebar__count')?.textContent === '1' && Array.from(document.querySelectorAll('.sidebar__folder-button')).find((el) => el.textContent.includes('Tools'))?.querySelector('.sidebar__count')?.textContent === '2'`,
      'drag Archive -> Tools unarchives and moves',
    );
    const unarchivedFlags = await readProductFlags(cdp, 'p3');
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__folder-button')).find((el) => el.textContent.includes('Tools')).click()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__title')?.textContent === 'Tools' && document.querySelectorAll('.product-card').length === 2`,
      'Tools view after unarchive move',
    );
    await dragCardTo(cdp, 'Multimeter', '.sidebar__system-row', 'Unsorted');
    await waitFor(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__folder-button')).find((el) => el.textContent.includes('Tools'))?.querySelector('.sidebar__count')?.textContent === '1' && Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Unsorted'))?.querySelector('.sidebar__count')?.textContent === '2'`,
      'drag Tools -> Unsorted clears folder',
    );
    results.folderToUnsorted = await evaluateJson(
      cdp,
      `(async () => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('custodarium');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const memberships = await new Promise((resolve, reject) => {
          const tx = db.transaction('product_folders', 'readonly');
          const req = tx.objectStore('product_folders').getAll();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        db.close();
        return memberships.filter((entry) => entry.productId === 'p3');
      })()`,
    );
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Unsorted')).click()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__title')?.textContent === 'Unsorted' && Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Old Clamp')`,
      'Unsorted view before favourite/trash drags',
    );
    await dragCardTo(cdp, 'Old Clamp', '.sidebar__system-row', 'Favourites');
    await waitFor(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Favourites'))?.querySelector('.sidebar__count')?.textContent === '3'`,
      'drag Old Clamp -> Favourites',
    );
    const favouriteFlags = await readProductFlags(cdp, 'p4');
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Favourites')).click()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__title')?.textContent === 'Favourites' && document.querySelectorAll('.product-card').length === 3`,
      'Favourites view with Old Clamp',
    );
    await dragCardTo(cdp, 'Old Clamp', '.sidebar__system-row', 'Trash');
    await waitFor(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Trash'))?.querySelector('.sidebar__count')?.textContent === '1' && Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Favourites'))?.querySelector('.sidebar__count')?.textContent === '2'`,
      'drag Old Clamp -> Trash',
    );
    const trashedFlags = await readProductFlags(cdp, 'p4');
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Trash')).click()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__title')?.textContent === 'Trash' && Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Old Clamp')`,
      'Trash view after drop',
    );
    await evaluateJson(cdp, `document.querySelector('.product-card input[type="checkbox"]').click()`);
    await waitFor(cdp, `Boolean(document.querySelector('.bulk-bar'))`, 'trash bulk bar after drop');
    await clickBulkButton(cdp, 'Restore');
    await waitFor(cdp, `document.body.innerText.includes('Trash is empty.')`, 'restored after trash drop');
    const restoredFlags = await readProductFlags(cdp, 'p4');
    results.systemDrops = {
      archivedFlags,
      unarchivedFlags,
      favouriteFlags,
      trashedFlags,
      restoredFlags,
    };

    // Delete all forever in Trash.
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('All products')).click()`,
    );
    await waitFor(cdp, `document.querySelectorAll('.product-card').length === 4`, 'all four before trash all');
    await evaluateJson(cdp, `document.querySelector('.product-card input[type="checkbox"]').click()`);
    await waitFor(cdp, `Boolean(document.querySelector('.bulk-bar'))`, 'select one before select all');
    results.bulkButtonLabels = await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.bulk-bar button')).map((el) => el.textContent.trim())`,
    );
    await clickBulkButton(cdp, 'Select all shown (4)');
    await waitFor(cdp, `document.querySelector('.bulk-bar__count')?.textContent.includes('4 selected')`, 'all four selected');
    await clickBulkButton(cdp, 'Move to trash');
    await waitFor(cdp, `!document.querySelector('.bulk-bar')`, 'move all to trash complete');
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Trash')).click()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__title')?.textContent === 'Trash' && document.querySelectorAll('.product-card').length === 4`,
      'trash shows four products',
    );
    results.deleteAllButtonText = await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.library__filters button')).find((el) => el.textContent.includes('Delete all forever'))?.textContent ?? ''`,
    );
    await evaluateJson(
      cdp,
      `(() => { window.confirm = () => true; return true; })()`,
    );
    await evaluateJson(
      cdp,
      `(() => {
        const button = Array.from(document.querySelectorAll('.library__filters button')).find((el) => el.textContent.includes('Delete all forever'));
        if (!button || button.disabled) throw new Error('Delete all forever button missing/disabled');
        button.click();
        return true;
      })()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__count')?.textContent.includes('0 products') && (document.body.innerText.includes('Your product library is empty.') || document.body.innerText.includes('Trash is empty.')) && Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('All products'))?.querySelector('.sidebar__count')?.textContent === '0'`,
      'trash deleted forever',
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__footer')?.innerText.includes('Local library: 0 B used of 1.00 GB budget (0.00%) (0 linked files, 0 unique files, 0 thumbnails)') ?? false`,
      'library storage footer updated after delete',
    );
    results.afterDeleteAllFooter = await evaluateJson(
      cdp,
      `document.querySelector('.library__footer')?.innerText ?? ''`,
    );
    results.afterDeleteAll = await evaluateJson(
      cdp,
      `(async () => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('custodarium');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const countStore = (name) => new Promise((resolve, reject) => {
          const tx = db.transaction(name, 'readonly');
          const req = tx.objectStore(name).count();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const counts = {
          products: await countStore('products'),
          assets: await countStore('assets'),
          productAssets: await countStore('product_assets'),
          notes: await countStore('notes'),
          specifications: await countStore('specifications'),
        };
        db.close();
        return counts;
      })()`,
    );

    // Portable archives dialog: merge import, streaming/full export download,
    // import into folder, replace with backup opportunity and invalid-file errors.
    await evaluateJson(
      cdp,
      `(() => {
        const button = document.querySelector('.library__archive-button');
        if (!button) throw new Error('Archives toolbar button missing');
        button.click();
        return true;
      })()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.modal--archive'))`, 'archive modal open');
    results.archiveInitial = await evaluateJson(
      cdp,
      `(() => {
        const modal = document.querySelector('.modal--archive');
        const importButton = Array.from(modal.querySelectorAll('button')).find(
          (entry) => entry.textContent.trim() === 'Import archive'
        );
        return {
          title: modal.querySelector('#archive-modal-title')?.textContent ?? '',
          warning: modal.querySelector('.archive-warning')?.innerText ?? '',
          exportScopes: Array.from(
            modal.querySelectorAll('input[name="archive-export-scope"]')
          ).map((entry) => entry.value),
          importModes: Array.from(
            modal.querySelectorAll('input[name="archive-import-mode"]')
          ).map((entry) => ({ value: entry.value, checked: entry.checked })),
          importDisabledWithoutFile: Boolean(importButton?.disabled),
        };
      })()`,
    );

    async function readArchiveDbCounts() {
      return evaluateJson(
        cdp,
        `(async () => {
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open('custodarium');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          const getAll = (name) => new Promise((resolve, reject) => {
            const tx = db.transaction(name, 'readonly');
            const req = tx.objectStore(name).getAll();
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          const products = await getAll('products');
          const folders = await getAll('folders');
          const assets = await getAll('assets');
          const productAssets = await getAll('product_assets');
          const productFolders = await getAll('product_folders');
          const productLinks = await getAll('product_links');
          const notes = await getAll('notes');
          const specifications = await getAll('specifications');
          const tags = await getAll('tags');
          const productTags = await getAll('product_tags');
          const thumbnails = await getAll('thumbnails');
          const settings = await getAll('settings');
          const metadata = await getAll('metadata');
          const importJobs = await getAll('import_jobs');
          const folderNames = new Map(folders.map((folder) => [folder.id, folder.name]));
          const productNames = new Map(products.map((product) => [product.id, product.name]));
          db.close();
          return {
            products: products.map((product) => product.name).sort(),
            folders: folders.map((folder) => folder.name).sort(),
            assets: assets.length,
            productAssets: productAssets.length,
            productLinks: productLinks.length,
            notes: notes.length,
            specifications: specifications.length,
            tags: tags.length,
            productTags: productTags.length,
            thumbnails: thumbnails.length,
            importJobs: importJobs.length,
            theme: settings.find((setting) => setting.key === 'theme')?.value ?? null,
            metadataCount: metadata.length,
            libraryId: metadata[0]?.libraryId ?? null,
            memberships: productFolders
              .map((entry) => ({
                product: productNames.get(entry.productId) ?? entry.productId,
                folder: folderNames.get(entry.folderId) ?? entry.folderId,
              }))
              .sort((a, b) => (a.product + a.folder).localeCompare(b.product + b.folder)),
          };
        })()`,
      );
    }

    // Merge import of the synthetic sample archive.
    await setArchiveInputFile(cdp, ARCHIVE_FIXTURE);
    await waitFor(
      cdp,
      `(() => {
        const input = document.querySelector('.modal--archive input[type="file"]');
        const button = Array.from(document.querySelectorAll('.modal--archive button')).find(
          (entry) => entry.textContent.trim() === 'Import archive'
        );
        return Boolean(input?.files?.length === 1 && button && !button.disabled);
      })()`,
      'sample archive selected for merge',
    );
    await clickArchiveButton(cdp, 'Import archive');
    await waitFor(
      cdp,
      `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent.includes('Merged archive: 2 products added') ?? false`,
      'merge import result',
    );
    await waitFor(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('All products'))?.querySelector('.sidebar__count')?.textContent === '2'`,
      'library refreshed after merge import',
    );
    results.archiveMergeStatus = await evaluateJson(
      cdp,
      `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent ?? ''`,
    );
    results.archiveAfterMerge = await readArchiveDbCounts();

    // Full library export downloaded to disk and verified with independent fflate.
    await evaluateJson(
      cdp,
      `document.querySelector('.modal--archive input[name="archive-export-scope"][value="full"]').click()`,
    );
    await sleep(100);
    await clickArchiveButton(cdp, 'Export archive');
    await waitFor(
      cdp,
      `document.querySelector('[aria-labelledby="archive-export-heading"] .archive-result')?.textContent.includes('Exported 2 products, 2 files to custodarium-full-') ?? false`,
      'full archive export result',
    );
    results.archiveExportStatus = await evaluateJson(
      cdp,
      `document.querySelector('[aria-labelledby="archive-export-heading"] .archive-result')?.textContent ?? ''`,
    );
    const exportFilename =
      results.archiveExportStatus.match(/to (custodarium-full-\S+\.custodarium)\./)?.[1] ?? '';
    if (!exportFilename) {
      throw new Error(`Could not parse export filename: ${results.archiveExportStatus}`);
    }
    const exportedBytes = await waitForDownloadedArchive(DOWNLOAD_DIR, exportFilename);
    const exportedZip = unzipSync(new Uint8Array(exportedBytes));
    const exportedManifest = JSON.parse(strFromU8(exportedZip['manifest.json']));
    const exportedChecksums = JSON.parse(strFromU8(exportedZip['integrity/checksums.json']));
    const exportedAssets = JSON.parse(strFromU8(exportedZip['data/assets.json']));
    const checksumMismatches = [];
    for (const [path, digest] of Object.entries(exportedChecksums.checksums)) {
      if (!exportedZip[path] || sha256Node(exportedZip[path]) !== digest) {
        checksumMismatches.push(path);
      }
    }
    results.archiveExport = {
      filename: exportFilename,
      archiveType: exportedManifest.archiveType,
      products: exportedManifest.contents.products,
      assets: exportedManifest.contents.assets,
      hasPreferences: Boolean(exportedZip['settings/preferences.json']),
      hasReadme: Boolean(exportedZip['README.txt']),
      hasThumbnails: Object.keys(exportedZip).some((path) =>
        path.toLowerCase().includes('thumbnail'),
      ),
      hasImportJobs: Object.keys(exportedZip).some((path) => path.includes('import_jobs')),
      checksumListCoversAll: Object.keys(exportedZip)
        .filter((path) => path !== 'integrity/checksums.json' && !path.endsWith('/'))
        .every((path) => Object.prototype.hasOwnProperty.call(exportedChecksums.checksums, path)),
      checksumMismatches,
      assetBytesMatch: exportedAssets.every(
        (asset) => exportedZip[asset.path] && sha256Node(exportedZip[asset.path]) === asset.sha256,
      ),
    };

    // Import into folder: matches existing records and adds destination memberships.
    await evaluateJson(
      cdp,
      `document.querySelector('.modal--archive input[name="archive-import-mode"][value="folder"]').click()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.modal--archive select'))`, 'archive folder select');
    await evaluateJson(
      cdp,
      `(() => {
        const select = document.querySelector('.modal--archive select');
        const option = Array.from(select.options).find((entry) =>
          entry.textContent.includes('Sample Tools')
        );
        if (!option) throw new Error('Sample Tools destination missing');
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(select, option.value);
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`,
    );
    await sleep(150);
    await setArchiveInputFile(cdp, ARCHIVE_FIXTURE);
    await waitFor(
      cdp,
      `(() => {
        const button = Array.from(document.querySelectorAll('.modal--archive button')).find(
          (entry) => entry.textContent.trim() === 'Import archive'
        );
        return Boolean(button && !button.disabled);
      })()`,
      'import into folder enabled',
    );
    await clickArchiveButton(cdp, 'Import archive');
    await waitFor(
      cdp,
      `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent.includes('2 existing products matched without overwrite') ?? false`,
      'folder import result',
    );
    results.archiveFolderStatus = await evaluateJson(
      cdp,
      `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent ?? ''`,
    );
    results.archiveAfterFolderImport = await readArchiveDbCounts();

    // Replace library: requires explicit confirmation and offers a backup export.
    await evaluateJson(
      cdp,
      `document.querySelector('.modal--archive input[name="archive-import-mode"][value="replace"]').click()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.archive-replace'))`, 'replace warning shown');
    results.archiveReplaceDisabled = await evaluateJson(
      cdp,
      `(() => {
        const button = Array.from(document.querySelectorAll('.modal--archive button')).find(
          (entry) => entry.textContent.trim() === 'Import archive'
        );
        return Boolean(button?.disabled);
      })()`,
    );
    await clickArchiveButton(cdp, 'Export full backup first');
    await waitFor(
      cdp,
      `document.querySelector('[aria-labelledby="archive-export-heading"] .archive-result')?.textContent.includes('Keep this backup safe before replacing the library.') ?? false`,
      'replace backup export result',
    );
    results.archiveBackupStatus = await evaluateJson(
      cdp,
      `document.querySelector('[aria-labelledby="archive-export-heading"] .archive-result')?.textContent ?? ''`,
    );
    const backupFilename =
      results.archiveBackupStatus.match(/to (custodarium-full-\S+\.custodarium)\./)?.[1] ?? '';
    if (!backupFilename) {
      throw new Error(`Could not parse backup filename: ${results.archiveBackupStatus}`);
    }
    const backupBytes = await waitForDownloadedArchive(DOWNLOAD_DIR, backupFilename);
    const backupManifest = JSON.parse(
      strFromU8(unzipSync(new Uint8Array(backupBytes))['manifest.json']),
    );
    results.archiveBackup = {
      filename: backupFilename,
      archiveType: backupManifest.archiveType,
      products: backupManifest.contents.products,
    };
    // Choosing a different archive clears the confirmation checkbox, so select the
    // file first and confirm afterwards (matching the intended UI safety flow).
    await setArchiveInputFile(cdp, ARCHIVE_FIXTURE);
    await waitFor(
      cdp,
      `(() => {
        const input = document.querySelector('.modal--archive input[type="file"]');
        const checkbox = document.querySelector('.archive-replace input[type="checkbox"]');
        const button = Array.from(document.querySelectorAll('.modal--archive button')).find(
          (entry) => entry.textContent.trim() === 'Import archive'
        );
        return Boolean(
          input?.files?.length === 1 &&
          checkbox &&
          !checkbox.disabled &&
          !checkbox.checked &&
          button?.disabled
        );
      })()`,
      'replace confirmation checkbox ready',
    );
    await evaluateJson(
      cdp,
      `document.querySelector('.archive-replace input[type="checkbox"]').click()`,
    );
    await waitFor(
      cdp,
      `(() => {
        const button = Array.from(document.querySelectorAll('.modal--archive button')).find(
          (entry) => entry.textContent.trim() === 'Import archive'
        );
        return Boolean(button && !button.disabled);
      })()`,
      'replace import enabled after confirmation',
    );
    await clickArchiveButton(cdp, 'Import archive');
    await waitFor(
      cdp,
      `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent.includes('Replaced library with 2 products (2 files).') ?? false`,
      'replace import result',
    );
    results.archiveReplaceStatus = await evaluateJson(
      cdp,
      `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent ?? ''`,
    );
    await waitFor(
      cdp,
      `Array.from(document.querySelectorAll('.product-card')).map((el) => el.querySelector('.product-card__name')?.textContent).sort().join('|') === 'Sample Bench Lamp|Sample Precision Multimeter'`,
      'dashboard refreshed after replace import',
    );
    results.archiveAfterReplace = await readArchiveDbCounts();

    // Invalid archive shows an error and leaves the library untouched.
    await evaluateJson(
      cdp,
      `document.querySelector('.modal--archive input[name="archive-import-mode"][value="merge"]').click()`,
    );
    await setArchiveInputFile(cdp, INVALID_ARCHIVE);
    await waitFor(
      cdp,
      `(() => {
        const button = Array.from(document.querySelectorAll('.modal--archive button')).find(
          (entry) => entry.textContent.trim() === 'Import archive'
        );
        return Boolean(button && !button.disabled);
      })()`,
      'invalid archive selected',
    );
    await clickArchiveButton(cdp, 'Import archive');
    await waitFor(
      cdp,
      `Boolean(document.querySelector('[aria-labelledby="archive-import-heading"] .detail-notice--error'))`,
      'invalid archive error shown',
    );
    await waitFor(
      cdp,
      `(() => {
        const button = Array.from(document.querySelectorAll('.modal--archive button')).find(
          (entry) => entry.textContent.trim() === 'Import archive'
        );
        return Boolean(button && !button.disabled);
      })()`,
      'archive modal ready after error',
    );
    results.archiveInvalidError = await evaluateJson(
      cdp,
      `document.querySelector('[aria-labelledby="archive-import-heading"] .detail-notice--error')?.textContent ?? ''`,
    );
    results.archiveAfterInvalid = await readArchiveDbCounts();

    await clickArchiveButton(cdp, 'Close');
    await waitFor(cdp, `!document.querySelector('.modal--archive')`, 'archive modal closed');
    results.archiveFinalCards = await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.product-card__name')).map((el) => el.textContent).sort()`,
    );

    results.consoleErrors = errors;
    // The notes sanitisation test intentionally injects hostile markup into the editor;
    // Chrome logs its CSP blocking of the inline handler and missing image before save.
    results.unexpectedConsoleErrors = errors.filter(
      (entry) =>
        !entry.startsWith('Executing inline event handler violates') &&
        !entry.includes('net::ERR_FILE_NOT_FOUND'),
    );
    const comparePriceRow = results.compareFromBulk.metricRows.find((row) => row.label === 'Price');
    const compareShippingRow = results.compareFromBulk.metricRows.find(
      (row) => row.label === 'Shipping',
    );
    const compareTotalRow = results.compareFromBulk.metricRows.find(
      (row) => row.label === 'Total (price + shipping)',
    );
    results.assertions = {
      initialCards: results.initial.cards.length === 3,
      gridRating:
        results.initial.gridRatings.length === 1 &&
        /4\.7\/5 \(1,?234\)/.test(results.initial.gridRatings[0]),
      initialCounts:
        results.initial.sidebar.some((text) => text.includes('All products') && text.includes('3')) &&
        results.initial.sidebar.some((text) => text.includes('Trash') && text.includes('1')),
      searchNotes: results.search.count.includes('1 product') && results.search.names[0] === 'Cordless Drill',
      folderView: results.folderView.count.includes('1 product') && results.folderView.names[0] === 'Cordless Drill',
      tableView:
        results.tableView.rows === 3 &&
        results.tableView.header.includes('Retailer') &&
        results.tableView.header.includes('Rating') &&
        !results.tableView.header.includes('Flags') &&
        results.tableView.header.indexOf('Rating') > results.tableView.header.indexOf('Price') &&
        results.tableView.header.indexOf('Captured') > results.tableView.header.indexOf('Rating') &&
        results.tableView.thumbs === 3 &&
        results.tableView.rowHeight <= 48 &&
        results.tableView.thumbWidth <= 32 &&
        results.tableView.thumbHeight <= 32,
      tableRating:
        results.tableView.ratings.some((text) => /4\.7\/5 \(1,?234\)/.test(text)) &&
        results.tableView.ratings.filter((text) => text === '—').length >= 1 &&
        !results.tableView.text.includes('Archived'),
      viewToggleHasNoList:
        results.viewToggleLabels.length === 2 &&
        results.viewToggleLabels.includes('Grid') &&
        results.viewToggleLabels.includes('Table') &&
        !results.viewToggleLabels.includes('List'),
      bulkFavourite: results.favouritesAfterBulk.names.length === 2 && results.favouritesAfterBulk.names.includes('Multimeter'),
      folderCreated: results.folderCreated.hasGarden,
      detailTabs:
        results.detailInitial.tabs.some((tab) => tab.startsWith('Specifications')) &&
        !results.detailInitial.tabs.some((tab) => tab.startsWith('Gallery')) &&
        results.detailInitial.tabs.some((tab) => tab.startsWith('Documents')) &&
        results.detailInitial.tabs.some((tab) => tab.startsWith('Linked')),
      overviewThumbnail:
        results.detailInitial.overviewThumb &&
        results.detailInitial.thumbInHeader &&
        results.detailInitial.noThumbInOverview &&
        !results.detailInitial.hasTagsSection,
      thumbnailLightbox:
        results.lightbox.open &&
        results.lightbox.larger &&
        results.lightbox.inViewport &&
        results.lightbox.focusedClose &&
        results.lightboxClosedKeepsDetail,
      tagsRemoved:
        !results.detailInitial.hasTagFilter && results.tagsRemoved === true,
      noisySpecsFiltered:
        results.detailInitial.tabs.some((tab) => tab === 'Specifications (1)') &&
        results.detailInitial.noNoiseSpec,
      documents:
        results.documents.items === 1 &&
        results.documents.text.includes('manual.pdf') &&
        results.documents.text.includes('File size:'),
      linked: results.linked.count === 1 && results.linked.text.includes('Workshop Lamp'),
      snapshotTab:
        results.snapshotTab.tabLabel === 'Snapshot (1)' &&
        results.snapshotTab.previewText.includes('Archived snapshot') &&
        results.snapshotTab.previewText.includes('Static snapshot') &&
        results.snapshotTab.hasScript === false &&
        results.snapshotTab.hasImg === false &&
        results.snapshotTab.xss === null &&
        results.snapshotTab.settingChecked === false &&
        results.snapshotSettingOn === true &&
        results.snapshotSettingOff === false,
      compareDisabledWithOne: results.compareDisabledWithOne === true,
      compareFromBulk:
        results.compareFromBulk.title === 'Compare products' &&
        results.compareFromBulk.products.join('|') === 'Cordless Drill Pro|Workshop Lamp' &&
        results.compareFromBulk.metricRows.length === 3 &&
        Boolean(comparePriceRow) &&
        comparePriceRow.cells.length === 2 &&
        comparePriceRow.cells[0].text.startsWith('129.90 EUR') &&
        comparePriceRow.cells[0].lowest === false &&
        comparePriceRow.cells[1].text.startsWith('49.99 EUR') &&
        comparePriceRow.cells[1].lowest === true &&
        Boolean(compareShippingRow) &&
        compareShippingRow.cells.every(
          (cell) => cell.text === 'Not recorded' && cell.missing === true,
        ) &&
        Boolean(compareTotalRow) &&
        compareTotalRow.cells.every(
          (cell) => cell.text.includes('Not calculated (shipping missing)') && cell.missing === true,
        ) &&
        results.compareFromBulk.text.includes('Price compared in EUR') &&
        results.compareFromBulk.ratingAggregate.includes('4.7 / 5') &&
        /1,?234 ratings/.test(results.compareFromBulk.ratingAggregate) &&
        results.compareFromBulk.ratingAggregate.includes('across 1 record') &&
        results.compareFromBulk.ratingAggregate.includes('Workshop Lamp: No product rating is stored.') &&
        results.compareFromBulk.ratingAggregate.includes('Seller feedback is never included.') &&
        /4\.7 \/ 5/.test(results.compareFromBulk.ratingTable) &&
        results.compareFromBulk.specRows.length === 1 &&
        results.compareFromBulk.specRows[0].different === true &&
        results.compareFromBulk.specRows[0].cells.length === 2 &&
        results.compareFromBulk.specRows[0].cells[0].text === '18 V' &&
        results.compareFromBulk.specRows[0].cells[0].different === false &&
        results.compareFromBulk.specRows[0].cells[1].text === 'Not recorded' &&
        results.compareFromBulk.specRows[0].cells[1].missing === true &&
        results.compareFromBulk.specRows[0].cells[1].different === true &&
        results.compareFromBulk.disclosures.length === 4 &&
        results.compareFromBulk.disclosures.some((text) => text.includes('no currency conversion')) &&
        results.compareFromBulk.disclosures.some((text) => text.includes('Totals are calculated only')) &&
        results.compareFromBulk.disclosures.some((text) => text.includes('Combined rating')) &&
        results.compareFromBulk.disclosures.some((text) => text.includes('Seller feedback is never included')),
      compareFromLinked:
        results.compareFromLinked.products.join('|') === 'Cordless Drill Pro|Workshop Lamp' &&
        results.compareFromLinked.detailClosed === true &&
        results.compareFromLinked.priceLowest.join('|') === 'false|true' &&
        results.compareClosedByEscape === true,
      notesSanitised:
        results.notes.preview.includes('<strong>note</strong>') &&
        !results.notes.preview.includes('script') &&
        !results.notes.preview.includes('<img') &&
        !results.notes.preview.includes('javascript:') &&
        results.notes.xss === null,
      restored: results.finalCounts['All products'] === '4' && results.finalCounts['Trash'] === '0',
      detailFolderMove:
        results.unsortedAfterDetailMoveNames.length === 1 &&
        results.unsortedAfterDetailMoveNames[0] === 'Old Clamp' &&
        results.unsortedAfterDetailMove.some(
          (entry) => entry.productId === 'p3' && entry.folderId === 'f1',
        ),
      bulkFolderMove:
        results.toolsAfterMoves.count.includes('3 products') &&
        results.toolsAfterMoves.names.join(',') === 'Cordless Drill Pro,Multimeter,Old Clamp' &&
        results.toolsAfterMoves.unsortedCount === '0',
      dragDropFolderMove:
        results.toolsAfterDrag.count.includes('3 products') &&
        results.toolsAfterDrag.names.join(',') === 'Cordless Drill Pro,Multimeter,Old Clamp',
      explicitMultiFolderMembership:
        results.multiFolderMemberships.length === 2 &&
        results.multiFolderMemberships.includes('f1') &&
        results.multiFolderMemberships.includes('f2') &&
        results.multiFolderCounts.Tools === '3' &&
        results.multiFolderCounts.Cordless === '1',
      nestedFolderMove:
        !results.afterNestedMove.memberships.some(
          (m) => m.productId === 'p4' && m.folderId === 'f1',
        ) &&
        results.afterNestedMove.memberships.some(
          (m) => m.productId === 'p4' && m.folderId === 'f2',
        ) &&
        results.afterNestedMove.counts.Tools === '2' &&
        results.afterNestedMove.counts.Cordless === '1' &&
        results.cordlessFolderNames.length === 1 &&
        results.cordlessFolderNames[0] === 'Old Clamp',
      lazyThumbnailGenerated: results.lazyThumbnailCount >= 1,
      storageFooter:
        results.storageFooter.includes('Local library:') &&
        results.storageFooter.includes('used of 1.00 GB budget') &&
        results.storageFooter.includes('Storage limit') &&
        results.storageFooter.includes('linked files') &&
        results.storageFooter.includes('unique files') &&
        results.storageFooter.includes('Browser-reported storage:') &&
        results.storageFooter.includes('used of') &&
        results.storageFooter.includes('clearing browser data'),
      bulkUnfavouriteUnarchiveRemoved:
        !results.bulkButtonLabels.includes('Unfavourite') &&
        !results.bulkButtonLabels.includes('Unarchive') &&
        !results.bulkButtonLabels.includes('Add to folder') &&
        !results.bulkButtonLabels.includes('Remove from folder') &&
        results.bulkButtonLabels.includes('Favourite') &&
        results.bulkButtonLabels.includes('Archive') &&
        results.bulkButtonLabels.includes('Move to folder'),
      bulkMoveToNoFolder: results.cordlessCountAfterRemove === '0',
      detailFocusTrap:
        results.detailFocus.initialInside &&
        results.detailFocus.initialIsClose &&
        results.detailFocus.wrappedForward &&
        results.detailFocus.wrappedBackward,
      modalFocusTrap:
        results.modalFocus.activeIsInput && results.modalFocus.wrappedForward,
      dragToArchive:
        results.systemDrops.archivedFlags.archived === true &&
        results.systemDrops.archivedFlags.status === 'active',
      dragArchiveToFolder:
        results.systemDrops.unarchivedFlags.archived === false &&
        results.systemDrops.unarchivedFlags.status === 'active',
      dragToUnsorted: results.folderToUnsorted.length === 0,
      dragToFavourites: results.systemDrops.favouriteFlags.favourite === true,
      dragToTrashAndRestore:
        results.systemDrops.trashedFlags.status === 'trashed' &&
        results.systemDrops.restoredFlags.status === 'active',
      deleteAllForever:
        results.deleteAllButtonText.includes('Delete all forever (4)') &&
        results.afterDeleteAll.products === 0 &&
        results.afterDeleteAll.assets === 0 &&
        results.afterDeleteAll.productAssets === 0 &&
        results.afterDeleteAll.notes === 0 &&
        results.afterDeleteAll.specifications === 0 &&
        results.afterDeleteAllFooter.includes(
          'Local library: 0 B used of 1.00 GB budget (0.00%) (0 linked files, 0 unique files, 0 thumbnails)',
        ) &&
        results.afterDeleteAllFooter.includes('Browser-reported storage:'),
      archiveModal:
        results.archiveInitial.title === 'Portable archives' &&
        results.archiveInitial.warning.includes('not encrypted') &&
        results.archiveInitial.warning.includes('SHA-256') &&
        results.archiveInitial.exportScopes.join(',') === 'full,folders,products' &&
        results.archiveInitial.importModes.length === 3 &&
        results.archiveInitial.importModes.find((entry) => entry.value === 'merge')?.checked ===
          true &&
        results.archiveInitial.importDisabledWithoutFile,
      archiveMerge:
        results.archiveMergeStatus.includes('Merged archive: 2 products added') &&
        results.archiveAfterMerge.products.join('|') ===
          'Sample Bench Lamp|Sample Precision Multimeter' &&
        results.archiveAfterMerge.assets === 2 &&
        results.archiveAfterMerge.productAssets === 2 &&
        results.archiveAfterMerge.productLinks === 1 &&
        results.archiveAfterMerge.notes === 1 &&
        results.archiveAfterMerge.specifications === 1 &&
        results.archiveAfterMerge.tags >= 1 &&
        results.archiveAfterMerge.productTags === 1 &&
        results.archiveAfterMerge.folders.includes('Sample Tools') &&
        results.archiveAfterMerge.folders.includes('Sample Bench') &&
        results.archiveAfterMerge.memberships.length === 2 &&
        results.archiveAfterMerge.memberships.some(
          (entry) =>
            entry.product === 'Sample Precision Multimeter' && entry.folder === 'Sample Bench',
        ) &&
        results.archiveAfterMerge.memberships.some(
          (entry) => entry.product === 'Sample Bench Lamp' && entry.folder === 'Sample Tools',
        ),
      archiveExport:
        results.archiveExport.filename.startsWith('custodarium-full-') &&
        results.archiveExport.filename.endsWith('.custodarium') &&
        results.archiveExport.archiveType === 'full' &&
        results.archiveExport.products === 2 &&
        results.archiveExport.assets === 2 &&
        results.archiveExport.hasPreferences &&
        results.archiveExport.hasReadme &&
        !results.archiveExport.hasThumbnails &&
        !results.archiveExport.hasImportJobs &&
        results.archiveExport.checksumListCoversAll &&
        results.archiveExport.checksumMismatches.length === 0 &&
        results.archiveExport.assetBytesMatch,
      archiveFolderImport:
        results.archiveFolderStatus.includes('0 products added') &&
        results.archiveFolderStatus.includes('2 existing products matched without overwrite') &&
        results.archiveFolderStatus.includes('2 identical files reused') &&
        results.archiveAfterFolderImport.products.length === 2 &&
        results.archiveAfterFolderImport.assets === 2 &&
        results.archiveAfterFolderImport.memberships.filter(
          (entry) => entry.folder === 'Sample Tools',
        ).length === 2 &&
        results.archiveAfterFolderImport.memberships.some(
          (entry) =>
            entry.product === 'Sample Precision Multimeter' && entry.folder === 'Sample Tools',
        ),
      archiveReplace:
        results.archiveReplaceDisabled &&
        results.archiveBackup.filename.startsWith('custodarium-full-') &&
        results.archiveBackup.archiveType === 'full' &&
        results.archiveBackup.products === 2 &&
        results.archiveReplaceStatus.includes('Replaced library with 2 products (2 files).') &&
        results.archiveAfterReplace.products.join('|') ===
          'Sample Bench Lamp|Sample Precision Multimeter' &&
        results.archiveAfterReplace.folders.join('|') === 'Sample Bench|Sample Tools' &&
        results.archiveAfterReplace.assets === 2 &&
        results.archiveAfterReplace.productAssets === 2 &&
        results.archiveAfterReplace.productLinks === 1 &&
        results.archiveAfterReplace.notes === 1 &&
        results.archiveAfterReplace.specifications === 1 &&
        results.archiveAfterReplace.tags === 1 &&
        results.archiveAfterReplace.productTags === 1 &&
        results.archiveAfterReplace.memberships.length === 2 &&
        results.archiveAfterReplace.thumbnails === 0 &&
        results.archiveAfterReplace.importJobs === 0 &&
        results.archiveAfterReplace.theme === 'dark' &&
        results.archiveAfterReplace.metadataCount === 1 &&
        results.archiveAfterReplace.libraryId === 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      archiveInvalidAndClose:
        results.archiveInvalidError.length > 0 &&
        results.archiveAfterInvalid.products.join('|') ===
          'Sample Bench Lamp|Sample Precision Multimeter' &&
        results.archiveAfterInvalid.assets === 2 &&
        results.archiveFinalCards.join('|') === 'Sample Bench Lamp|Sample Precision Multimeter',
      noConsoleErrors: results.unexpectedConsoleErrors.length === 0,
    };

    writeFileSync(join(OUT_DIR, 'results.json'), JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results, null, 2));
    const failed = Object.entries(results.assertions).filter(([, value]) => !value);
    if (failed.length > 0) {
      throw new Error(`Dashboard e2e assertions failed: ${failed.map(([key]) => key).join(', ')}`);
    }
    cdp.close();
  } finally {
    await brave.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
