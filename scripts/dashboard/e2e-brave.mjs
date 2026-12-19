/**
 * Headless Brave smoke test for the library dashboard.
 * Seeds local IndexedDB records through the page, then exercises search, folders,
 * grid/table views, bulk actions, product detail tabs, sanitised notes, tags,
 * linked products, trash/restore and moving items out of Unsorted.
 *
 * Requires Brave; run after: npm run build:brave
 *   node scripts/dashboard/e2e-brave.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
      store('notes').put({
        id: 'n1', productId: 'p1', format: 'html',
        content: '<p>Safe <strong>note</strong> and dimmable reminder</p>',
        createdAt: now, updatedAt: now,
      });
      const pngBytes = Uint8Array.from(atob(${JSON.stringify(TINY_PNG_BASE64)}), (char) => char.charCodeAt(0));
      const imageBlob = new Blob([pngBytes], { type: 'image/png' });
      const pdfBlob = new Blob(['%PDF-1.4 manual'], { type: 'application/pdf' });
      store('assets').put({ id: 'a1', sha256: '1'.repeat(64), mimeType: 'image/png', fileSize: imageBlob.size, originalBlob: imageBlob, createdAt: now });
      store('assets').put({ id: 'a2', sha256: '2'.repeat(64), mimeType: 'application/pdf', fileSize: pdfBlob.size, originalBlob: pdfBlob, createdAt: now });
      store('product_assets').put({ id: 'pa1', productId: 'p1', assetId: 'a1', type: 'image', fileName: 'drill.png', sourceUrl: 'https://shop.example.test/img/drill.png', isPrimary: true, isPrimaryKey: 1, displayOrder: 0, capturedAt: now });
      store('product_assets').put({ id: 'pa2', productId: 'p1', assetId: 'a2', type: 'document', fileName: 'manual.pdf', sourceUrl: 'https://shop.example.test/docs/manual.pdf', isPrimary: false, isPrimaryKey: 0, displayOrder: 1, capturedAt: now });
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
  const brave = await launchBrave({ port: 9353 });
  const results = {};
  try {
    const extensionId = await discoverExtensionId(brave.port);
    const cdp = await connectToPage(brave.port);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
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
    results.detailInitial = await evaluateJson(
      cdp,
      `({ title: document.querySelector('#detail-title')?.textContent, tabs: Array.from(document.querySelectorAll('.detail-tab')).map((el) => el.textContent) })`,
    );

    // Edit name.
    await setInputValue(cdp, '.detail-form input', 'Cordless Drill Pro');
    await clickButtonContaining(cdp, 'Save details');
    await waitFor(cdp, `document.querySelector('#detail-title')?.textContent === 'Cordless Drill Pro'`, 'detail name saved');

    // Gallery tab image loads from Blob.
    await clickButtonContaining(cdp, 'Gallery (1)');
    await waitFor(cdp, `Boolean(document.querySelector('.gallery-card__image'))`, 'gallery image');
    await waitFor(
      cdp,
      `(() => { const img = document.querySelector('.gallery-card__image'); return img && img.complete && img.naturalWidth > 0; })()`,
      'gallery blob image loaded',
    );
    results.gallery = await evaluateJson(
      cdp,
      `({ cards: document.querySelectorAll('.gallery-card').length, fileName: document.querySelector('.gallery-card__name')?.textContent })`,
    );

    // Documents tab.
    await clickButtonContaining(cdp, 'Documents (1)');
    await waitFor(cdp, `Boolean(document.querySelector('.document-item'))`, 'document item');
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

    // Back to overview: create and add a new tag.
    await clickButtonContaining(cdp, 'Overview');
    await waitFor(cdp, `Boolean(document.querySelector('.detail-tags'))`, 'overview tags');
    await setInputValue(cdp, 'input[aria-label="New tag name"]', 'testing');
    await clickButtonContaining(cdp, 'Create & add');
    await waitFor(cdp, `Array.from(document.querySelectorAll('.detail-tags .tag-chip')).some((el) => el.textContent.includes('testing'))`, 'tag added');
    results.tags = await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.detail-tags .tag-chip')).map((el) => el.textContent.replace('×', '').trim()).sort()`,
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

    // Moving products out of Unsorted via detail checkbox and via bulk Add to folder.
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
    await evaluateJson(
      cdp,
      `(() => {
        const label = Array.from(document.querySelectorAll('.detail-checkbox')).find((el) => el.textContent.trim() === 'Tools');
        if (!label) throw new Error('Tools folder checkbox not found');
        label.querySelector('input[type="checkbox"]').click();
        return true;
      })()`,
    );
    await waitFor(
      cdp,
      `(() => {
        const label = Array.from(document.querySelectorAll('.detail-checkbox')).find((el) => el.textContent.trim() === 'Tools');
        return Boolean(label && label.querySelector('input[type="checkbox"]')?.checked);
      })()`,
      'folder checkbox checked',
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
    await evaluateJson(
      cdp,
      `(() => {
        const select = document.querySelector('.bulk-bar select');
        if (!select) throw new Error('Bulk folder select missing');
        const option = Array.from(select.options).find((entry) => entry.textContent.trim() === 'Tools');
        if (!option) throw new Error('Tools option missing');
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(select, option.value);
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`,
    );
    await sleep(150);
    await evaluateJson(
      cdp,
      `(() => {
        const button = Array.from(document.querySelectorAll('.bulk-bar button')).find((entry) => entry.textContent.trim() === 'Add to folder');
        if (!button || button.disabled) throw new Error('Bulk Add to folder button unavailable');
        button.click();
        return true;
      })()`,
    );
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
    await evaluateJson(
      cdp,
      `(() => {
        const label = Array.from(document.querySelectorAll('.detail-checkbox')).find((el) => el.textContent.trim() === 'Tools');
        label.querySelector('input[type="checkbox"]').click();
        return true;
      })()`,
    );
    await waitFor(
      cdp,
      `(() => {
        const label = Array.from(document.querySelectorAll('.detail-checkbox')).find((el) => el.textContent.trim() === 'Tools');
        return Boolean(label && !label.querySelector('input[type="checkbox"]')?.checked);
      })()`,
      'Tools checkbox unchecked',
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

    // Bulk Unarchive: move Workshop Lamp out of Archive.
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Archive')).click()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__title')?.textContent === 'Archive' && Boolean(Array.from(document.querySelectorAll('.product-card__name')).find((el) => el.textContent === 'Workshop Lamp'))`,
      'Archive view with Workshop Lamp',
    );
    await evaluateJson(cdp, `document.querySelector('.product-card input[type="checkbox"]').click()`);
    await waitFor(cdp, `Boolean(document.querySelector('.bulk-bar'))`, 'archive bulk bar');
    await clickBulkButton(cdp, 'Unarchive');
    await waitFor(cdp, `document.body.innerText.includes('No products match this view.')`, 'Archive empty after unarchive');
    results.archiveCountAfterUnarchive = await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Archive'))?.querySelector('.sidebar__count')?.textContent`,
    );

    // Bulk Favourite + Unfavourite on Workshop Lamp from Unsorted.
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Unsorted')).click()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__title')?.textContent === 'Unsorted' && Boolean(Array.from(document.querySelectorAll('.product-card__name')).find((el) => el.textContent === 'Workshop Lamp'))`,
      'Workshop Lamp in Unsorted after unarchive',
    );
    await evaluateJson(cdp, `document.querySelector('.product-card input[type="checkbox"]').click()`);
    await waitFor(cdp, `Boolean(document.querySelector('.bulk-bar'))`, 'unsorted bulk bar for favourite');
    await clickBulkButton(cdp, 'Favourite');
    await waitFor(cdp, `!document.querySelector('.bulk-bar')`, 'favourite bulk complete');
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('Favourites')).click()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__title')?.textContent === 'Favourites' && Array.from(document.querySelectorAll('.product-card__name')).length === 3`,
      'Favourites has three items',
    );
    await evaluateJson(
      cdp,
      `(() => {
        const card = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Workshop Lamp'));
        card.querySelector('input[type="checkbox"]').click();
        return true;
      })()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.bulk-bar'))`, 'favourites bulk bar');
    await clickBulkButton(cdp, 'Unfavourite');
    await waitFor(
      cdp,
      `document.querySelectorAll('.product-card__name').length === 2 && !Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Workshop Lamp')`,
      'Unfavourite removed Workshop Lamp from Favourites',
    );
    results.favouritesAfterUnfavourite = await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.product-card__name')).map((el) => el.textContent).sort()`,
    );

    // Bulk Remove from folder: move Old Clamp out of Cordless.
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__folder-button')).find((el) => el.textContent.includes('Cordless')).click()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__title')?.textContent === 'Cordless' && Boolean(Array.from(document.querySelectorAll('.product-card__name')).find((el) => el.textContent === 'Old Clamp'))`,
      'Cordless view before remove',
    );
    await evaluateJson(cdp, `document.querySelector('.product-card input[type="checkbox"]').click()`);
    await waitFor(cdp, `Boolean(document.querySelector('.bulk-bar'))`, 'cordless bulk bar');
    await selectBulkFolder(cdp, 'Cordless');
    await clickBulkButton(cdp, 'Remove from folder');
    await waitFor(cdp, `document.body.innerText.includes('No products match this view.')`, 'Cordless empty after remove from folder');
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

    // Delete all forever in Trash.
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('All products')).click()`,
    );
    await waitFor(cdp, `document.querySelectorAll('.product-card').length === 4`, 'all four before trash all');
    await evaluateJson(cdp, `document.querySelector('.product-card input[type="checkbox"]').click()`);
    await waitFor(cdp, `Boolean(document.querySelector('.bulk-bar'))`, 'select one before select all');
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

    results.consoleErrors = errors;
    // The notes sanitisation test intentionally injects hostile markup into the editor;
    // Chrome logs its CSP blocking of the inline handler and missing image before save.
    results.unexpectedConsoleErrors = errors.filter(
      (entry) =>
        !entry.startsWith('Executing inline event handler violates') &&
        !entry.includes('net::ERR_FILE_NOT_FOUND'),
    );
    results.assertions = {
      initialCards: results.initial.cards.length === 3,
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
        results.detailInitial.tabs.some((tab) => tab.startsWith('Gallery')) &&
        results.detailInitial.tabs.some((tab) => tab.startsWith('Documents')) &&
        results.detailInitial.tabs.some((tab) => tab.startsWith('Linked')),
      galleryLoaded: results.gallery.cards === 1 && results.gallery.fileName.includes('drill.png'),
      documents: results.documents.items === 1 && results.documents.text.includes('manual.pdf'),
      linked: results.linked.count === 1 && results.linked.text.includes('Workshop Lamp'),
      notesSanitised:
        results.notes.preview.includes('<strong>note</strong>') &&
        !results.notes.preview.includes('script') &&
        !results.notes.preview.includes('<img') &&
        !results.notes.preview.includes('javascript:') &&
        results.notes.xss === null,
      tags: results.tags.includes('testing') && results.tags.includes('woodworking'),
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
        results.storageFooter.includes('used of') &&
        results.storageFooter.includes('clearing browser data'),
      bulkUnarchive: results.archiveCountAfterUnarchive === '0',
      bulkUnfavourite:
        results.favouritesAfterUnfavourite.length === 2 &&
        results.favouritesAfterUnfavourite.includes('Cordless Drill Pro') &&
        results.favouritesAfterUnfavourite.includes('Multimeter'),
      bulkRemoveFromFolder: results.cordlessCountAfterRemove === '0',
      detailFocusTrap:
        results.detailFocus.initialInside &&
        results.detailFocus.initialIsClose &&
        results.detailFocus.wrappedForward &&
        results.detailFocus.wrappedBackward,
      modalFocusTrap:
        results.modalFocus.activeIsInput && results.modalFocus.wrappedForward,
      deleteAllForever:
        results.deleteAllButtonText.includes('Delete all forever (4)') &&
        results.afterDeleteAll.products === 0 &&
        results.afterDeleteAll.assets === 0 &&
        results.afterDeleteAll.productAssets === 0 &&
        results.afterDeleteAll.notes === 0 &&
        results.afterDeleteAll.specifications === 0,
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
