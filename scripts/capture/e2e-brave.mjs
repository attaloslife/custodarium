/**
 * Headless Brave smoke test for the v0.2.0 universal/manual capture flow.
 *
 * It copies dist/brave-mv3 to a temporary directory and adds a fixture host permission
 * (http://127.0.0.1/*) so automation can exercise extraction/save without clicking the
 * real toolbar action. The production manifest keeps activeTab + runtime-requested
 * optional host permissions and no install-time host_permissions.
 *
 * Requires Brave and PowerShell-era Windows environment (see README); run after:
 *   npm run build:brave
 *   node scripts/capture/e2e-brave.mjs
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
  browserCommand,
  connectToPage,
  createCdpClient,
  discoverExtensionId,
  evaluateJson,
  launchBrave,
  listTargets,
  sleep,
} from '../feasibility/lib/cdp.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const EXTENSION_SOURCE = resolve(REPO_ROOT, 'dist/brave-mv3');
const OUT_DIR = join(tmpdir(), 'custodarium-capture-e2e');
mkdirSync(OUT_DIR, { recursive: true });

const MAIN_IMAGE_BASE64 = readFileSync(
  new URL('../../public/icon/16.png', import.meta.url),
).toString('base64');
const SIDE_IMAGE_BASE64 = readFileSync(
  new URL('../../public/icon/32.png', import.meta.url),
).toString('base64');
const DETAIL_IMAGE_BASE64 = readFileSync(
  new URL('../../public/icon/48.png', import.meta.url),
).toString('base64');
const IMAGES = {
  'main.png': MAIN_IMAGE_BASE64,
  'side.png': SIDE_IMAGE_BASE64,
  'detail.png': DETAIL_IMAGE_BASE64,
};
const DOCUMENTS = {
  'manual.pdf': '%PDF-1.4 manual original bytes',
  'datasheet.pdf': '%PDF-1.4 datasheet original bytes',
};

function startServer() {
  const handler = (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const port = server.address().port;
    if (url.pathname === '/product') {
      const base = `http://127.0.0.1:${port}`;
      const jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: 'Cordless Drill',
        description: '<p>Compact drill for workshops</p>',
        brand: { '@type': 'Brand', name: 'Acme' },
        manufacturer: { name: 'Acme Works' },
        model: 'D-100',
        mpn: 'MPN-100',
        sku: 'SKU-100',
        productID: 'PID-100',
        gtin13: '4006381333931',
        image: [`${base}/img/main.png`, `${base}/img/side.png`, `${base}/img/detail.png`],
        aggregateRating: { ratingValue: '4.6', bestRating: '5', ratingCount: 123, reviewCount: 12 },
        offers: [
          { '@type': 'Offer', sku: 'BLUE', name: 'Blue variant', price: '119.90', priceCurrency: 'EUR' },
          {
            '@type': 'Offer',
            sku: 'RED',
            name: 'Red variant',
            price: '129.90',
            priceCurrency: 'EUR',
            availability: 'https://schema.org/InStock',
            seller: { name: 'Acme Store' },
          },
        ],
      };
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(`<!doctype html><html lang="en"><head>
        <title>Fixture product page</title>
        <link rel="canonical" href="${base}/p/drill" />
        <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
      </head><body>
        <h1>Visible H1 fallback</h1>
        <label for="colour">Colour</label>
        <select id="colour" name="colour">
          <option value="blue">Blue</option>
          <option value="red" selected>Red</option>
        </select>
        <a href="${base}/docs/manual.pdf">Manual</a>
        <a href="${base}/docs/datasheet.pdf">Datasheet</a>
      </body></html>`);
      return;
    }
    if (url.pathname === '/product-slow') {
      const base = `http://127.0.0.1:${port}`;
      const slowJsonLd = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: 'Popup Closed Drill',
        description: 'Fixture for saves that continue after the popup closes',
        sku: 'SKU-SLOW',
        image: [`${base}/img/side.png?delay=1500`],
        offers: {
          '@type': 'Offer',
          price: '49.00',
          priceCurrency: 'USD',
          availability: 'https://schema.org/InStock',
        },
      };
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(`<!doctype html><html lang="en"><head>
        <title>Slow fixture product page</title>
        <link rel="canonical" href="${base}/p/slow" />
        <script type="application/ld+json">${JSON.stringify(slowJsonLd)}</script>
      </head><body><h1>Popup Closed Drill</h1></body></html>`);
      return;
    }
    if (url.pathname.startsWith('/img/')) {
      const name = url.pathname.slice(5);
      if (name in IMAGES) {
        const delay = Number(url.searchParams.get('delay') ?? 0);
        const send = () => {
          response.writeHead(200, { 'content-type': 'image/png' });
          response.end(Buffer.from(IMAGES[name], 'base64'));
        };
        if (Number.isFinite(delay) && delay > 0) setTimeout(send, delay);
        else send();
        return;
      }
    }
    if (url.pathname.startsWith('/docs/')) {
      const name = url.pathname.slice(6);
      if (name in DOCUMENTS) {
        response.writeHead(200, { 'content-type': 'application/pdf' });
        response.end(DOCUMENTS[name]);
        return;
      }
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
  const root = mkdtempSync(join(tmpdir(), 'custodarium-capture-e2e-ext-'));
  cpSync(EXTENSION_SOURCE, root, { recursive: true });
  const manifestPath = join(root, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.host_permissions = ['http://127.0.0.1/*'];
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return root;
}

async function clickButtonByText(cdp, text) {
  const box = await evaluateJson(
    cdp,
    `(() => {
      const button = Array.from(document.querySelectorAll('button')).find(
        (entry) => entry.textContent.includes(${JSON.stringify(text)}) && !entry.disabled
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

async function waitForCondition(cdp, expression, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await evaluateJson(cdp, `Boolean(${expression})`);
    if (found) return;
    await sleep(150);
  }
  const body = await evaluateJson(cdp, 'document.body.innerText.slice(0, 1000)');
  throw new Error(`Timed out waiting for ${label}. Body: ${body}`);
}

async function waitForText(cdp, text, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await evaluateJson(
      cdp,
      `document.body.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`,
    );
    if (found) return;
    await sleep(200);
  }
  const body = await evaluateJson(cdp, 'document.body.innerText');
  throw new Error(`Timed out waiting for text ${text}. Body: ${body}`);
}

async function readDatabase(dbCdp) {
  return evaluateJson(
    dbCdp,
    `(async () => {
      const db = await new Promise((resolveDb, rejectDb) => {
        const request = indexedDB.open('custodarium');
        request.onsuccess = () => resolveDb(request.result);
        request.onerror = () => rejectDb(request.error);
      });
      const readAll = (name) => new Promise((resolveRead, rejectRead) => {
        const tx = db.transaction(name, 'readonly');
        const req = tx.objectStore(name).getAll();
        req.onsuccess = () => resolveRead(req.result);
        req.onerror = () => rejectRead(req.error);
      });
      const products = await readAll('products');
      const assets = await readAll('assets');
      const productAssets = await readAll('product_assets');
      const productFolders = await readAll('product_folders');
      const folders = await readAll('folders');
      const thumbnails = await readAll('thumbnails');
      const specifications = await readAll('specifications');
      const assetSummaries = [];
      for (const asset of assets) {
        const bytes = new Uint8Array(await asset.originalBlob.arrayBuffer());
        let binary = '';
        for (let offset = 0; offset < bytes.length; offset += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
        }
        assetSummaries.push({
          id: asset.id,
          mimeType: asset.mimeType,
          fileSize: asset.fileSize,
          sha256: asset.sha256,
          text: await asset.originalBlob.text(),
          base64: btoa(binary),
        });
      }
      db.close();
      return {
        products: products.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          brand: p.brand,
          price: p.price,
          rating: p.rating,
          ratingCount: p.ratingCount,
          selectedVariation: p.selectedVariation,
          completeness: p.completeness,
          status: p.status,
          lastVerifiedAt: p.lastVerifiedAt ?? null,
          updatedAt: p.updatedAt,
        })),
        specifications: specifications.map((spec) => ({
          id: spec.id,
          productId: spec.productId,
          section: spec.section,
          name: spec.name,
          value: spec.value,
          unit: spec.unit,
        })),
        assetSummaries,
        folders: folders.map((folder) => ({
          id: folder.id,
          parentId: folder.parentId,
          name: folder.name,
        })),
        productAssets: productAssets.map((link) => ({
          productId: link.productId,
          assetId: link.assetId,
          type: link.type,
          isPrimary: link.isPrimary,
          fileName: link.fileName,
          sourceUrl: link.sourceUrl,
        })),
        productFolders: productFolders.map((membership) => ({
          productId: membership.productId,
          folderId: membership.folderId,
        })),
        thumbnails: thumbnails.map((thumbnail) => ({
          assetId: thumbnail.assetId,
          width: thumbnail.width,
          height: thumbnail.height,
          mimeType: thumbnail.mimeType,
          size: thumbnail.blob?.size ?? 0,
        })),
      };
    })()`,
  );
}

async function openBackgroundPopup(port, extensionId, expectedText = 'Cordless Drill') {
  await browserCommand(port, 'Target.createTarget', {
    url: `chrome-extension://${extensionId}/popup.html`,
    background: true,
  });
  await sleep(800);
  const popups = (await listTargets(port)).filter((target) =>
    target.url.endsWith('/popup.html'),
  );
  const target = popups[popups.length - 1];
  if (!target) throw new Error('Popup target not found');
  const cdp = await createCdpClient(target.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await waitForText(cdp, expectedText);
  return { cdp, target };
}

async function main() {
  const { server, port: fixturePort } = await startServer();
  const base = `http://127.0.0.1:${fixturePort}`;
  const extensionDir = prepareTestExtension();
  const brave = await launchBrave({ port: 9351, extensionDir });
  const results = {};
  try {
    const extensionId = await discoverExtensionId(brave.port);
    results.extensionId = extensionId;
    const pageCdp = await connectToPage(brave.port);
    await pageCdp.send('Page.enable');
    const loaded = pageCdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
    await pageCdp.send('Page.navigate', { url: `${base}/product?colour=Red&utm_source=test` });
    await loaded;
    await sleep(300);
    pageCdp.close();

    const firstPopup = await openBackgroundPopup(brave.port, extensionId);
    await waitForCondition(
      firstPopup.cdp,
      `(() => {
        const img = document.querySelector('.popup__thumb-image');
        const next = document.querySelectorAll('.popup__thumb-arrow')[1];
        return Boolean(img && img.complete && img.naturalWidth > 0) &&
          Boolean(next && !next.disabled);
      })()`,
      'popup thumbnail chooser ready',
    );
    await evaluateJson(
      firstPopup.cdp,
      `(() => {
        const next = document.querySelectorAll('.popup__thumb-arrow')[1];
        if (!next || next.disabled) throw new Error('Next thumbnail button missing/disabled');
        next.click();
        return true;
      })()`,
    );
    await waitForCondition(
      firstPopup.cdp,
      `(() => {
        const img = document.querySelector('.popup__thumb-image');
        return document.querySelector('.popup__thumb-count')?.textContent === '2/3' &&
          Boolean(img && img.complete && img.naturalWidth > 0);
      })()`,
      'popup alternate thumbnail selected',
    );
    results.popupPreview = await evaluateJson(
      firstPopup.cdp,
      `document.querySelector('.popup').innerText`,
    );
    results.popupThumbnail = await evaluateJson(
      firstPopup.cdp,
      `(() => ({
        count: document.querySelector('.popup__thumb-count')?.textContent,
        loaded: (() => {
          const img = document.querySelector('.popup__thumb-image');
          return Boolean(img && img.complete && img.naturalWidth > 0);
        })(),
        arrows: document.querySelectorAll('.popup__thumb-arrow').length,
      }))()`,
    );
    await clickButtonByText(firstPopup.cdp, 'New folder');
    await waitForCondition(
      firstPopup.cdp,
      `Boolean(document.querySelector('input[aria-label="New folder name"]'))`,
      'popup new folder form',
    );
    await evaluateJson(
      firstPopup.cdp,
      `(() => {
        const input = document.querySelector('input[aria-label="New folder name"]');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, 'Wishlist Picks');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`,
    );
    await sleep(150);
    await clickButtonByText(firstPopup.cdp, 'Create folder');
    await waitForCondition(
      firstPopup.cdp,
      `(() => {
        const select = document.querySelector('select[aria-label="Destination folder"]');
        if (!select || !select.value) return false;
        const option = select.options[select.selectedIndex];
        return Boolean(option && option.textContent.trim().endsWith('Wishlist Picks')) &&
          !document.querySelector('input[aria-label="New folder name"]');
      })()`,
      'popup folder created and selected',
    );
    await clickButtonByText(firstPopup.cdp, 'Quick Save');
    await waitForText(firstPopup.cdp, 'Saved');
    results.quickSaveText = await evaluateJson(
      firstPopup.cdp,
      `document.querySelector('.popup').innerText`,
    );
    results.afterQuickSave = await readDatabase(firstPopup.cdp);
    firstPopup.cdp.close();
    await browserCommand(brave.port, 'Target.closeTarget', { targetId: firstPopup.target.id });

    const duplicatePopup = await openBackgroundPopup(brave.port, extensionId);
    await waitForText(duplicatePopup.cdp, 'Already archived');
    await waitForText(duplicatePopup.cdp, 'No new differences detected');
    results.duplicateNotice = await evaluateJson(
      duplicatePopup.cdp,
      `document.querySelector('.popup__notice--warning')?.innerText ?? ''`,
    );
    results.revisitNoChanges = await evaluateJson(
      duplicatePopup.cdp,
      `({
        summary: document.querySelector('.popup__revisit-summary')?.textContent ?? '',
        buttons: Array.from(document.querySelectorAll('.popup__revisit button')).map((button) => button.textContent.trim()),
        snapshotDefault: Boolean(document.querySelector('.popup__snapshot-option input')?.checked),
      })`,
    );
    await clickButtonByText(duplicatePopup.cdp, 'Keep Original');
    await waitForText(duplicatePopup.cdp, 'Kept the original record');
    results.revisitKeepOriginal = await evaluateJson(
      duplicatePopup.cdp,
      `document.querySelector('.popup__revisit .popup__notice--success')?.textContent ?? ''`,
    );
    await clickButtonByText(duplicatePopup.cdp, 'Dismiss');
    await waitForCondition(
      duplicatePopup.cdp,
      `!document.querySelector('.popup__revisit')`,
      'revisit panel dismissed',
    );
    results.revisitDismissed = await evaluateJson(
      duplicatePopup.cdp,
      `!document.querySelector('.popup__revisit') && document.body.innerText.includes('Already archived')`,
    );
    duplicatePopup.cdp.close();
    await browserCommand(brave.port, 'Target.closeTarget', { targetId: duplicatePopup.target.id });

    await browserCommand(brave.port, 'Target.createTarget', {
      url: `${base}/product?colour=Blue&utm_source=test`,
    });
    await sleep(500);
    const bluePopup = await openBackgroundPopup(brave.port, extensionId);
    results.bluePreview = await evaluateJson(
      bluePopup.cdp,
      `document.querySelector('.popup').innerText`,
    );
    const wishlistPicksFolder = results.afterQuickSave.folders.find(
      (entry) => entry.name === 'Wishlist Picks',
    );
    await waitForCondition(
      bluePopup.cdp,
      `Array.from(document.querySelectorAll('select[aria-label="Destination folder"] option')).some((option) => option.textContent.trim().endsWith('Wishlist Picks'))`,
      'popup folder options loaded',
    );
    await evaluateJson(
      bluePopup.cdp,
      `(() => {
        const select = document.querySelector('select[aria-label="Destination folder"]');
        const option = Array.from(select.options).find((entry) => entry.textContent.trim().endsWith('Wishlist Picks'));
        if (!option) throw new Error('Wishlist Picks folder option missing');
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(select, option.value);
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`,
    );
    await sleep(150);
    await evaluateJson(
      bluePopup.cdp,
      `(async () => {
        const now = new Date().toISOString();
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('custodarium');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        await new Promise((resolve, reject) => {
          const tx = db.transaction('folders', 'readwrite');
          tx.objectStore('folders').put({
            id: 'f-folder',
            parentId: null,
            name: 'Imports',
            displayOrder: 0,
            createdAt: now,
            updatedAt: now,
          });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        db.close();
        return true;
      })()`,
    );
    await clickButtonByText(bluePopup.cdp, 'Advanced Save');

    let captureTarget;
    const captureDeadline = Date.now() + 10000;
    while (Date.now() < captureDeadline && !captureTarget) {
      const all = await listTargets(brave.port);
      captureTarget = all.find((target) => target.url.includes('/capture.html'));
      if (!captureTarget) await sleep(200);
    }
    if (!captureTarget) throw new Error('Capture page target not found');
    await sleep(600);
    const captureCdp = await createCdpClient(captureTarget.webSocketDebuggerUrl);
    await captureCdp.send('Runtime.enable');
    await waitForText(captureCdp, 'Review captured product');
    results.captureInitial = await evaluateJson(
      captureCdp,
      `(() => ({
        name: document.querySelector('input[maxlength="600"]')?.value,
        price: document.querySelector('input[inputmode="decimal"]')?.value,
        currency: document.querySelector('input[placeholder="EUR"]')?.value,
        thumbChoices: document.querySelectorAll('.capture__thumb-choice').length,
        selectedThumbnails: document.querySelectorAll('.capture__thumb-choice.is-selected').length,
        thumbRemoveButtons: document.querySelectorAll('.capture__thumb-panel .capture__link-button').length,
        hasGallerySection: Boolean(document.querySelector('section[aria-labelledby="images-heading"]')),
        documents: document.querySelectorAll('section[aria-labelledby="documents-heading"] .capture__media-item').length,
        variationValues: Array.from(document.querySelectorAll('input[placeholder="Selected value"]')).map((el) => el.value),
        folderId: document.querySelector('select[aria-label="Save to folder"]')?.value,
      }))()`,
    );

    await evaluateJson(
      captureCdp,
      `(() => {
        const choices = Array.from(document.querySelectorAll('.capture__thumb-choice'));
        if (choices.length < 3) throw new Error('Thumbnail choices missing');
        choices[2].click();
        const docSection = document.querySelector('section[aria-labelledby="documents-heading"]');
        docSection.querySelector('.capture__media-item input[type="checkbox"]').click();
        const select = document.querySelector('select[aria-label="Save to folder"]');
        if (!select) throw new Error('Destination folder select missing');
        const option = Array.from(select.options).find((entry) => entry.textContent.trim() === 'Imports');
        if (!option) throw new Error('Imports folder option missing: ' + Array.from(select.options).map((entry) => entry.textContent).join(','));
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(select, option.value);
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`,
    );
    await sleep(300);
    results.advancedThumbSelection = await evaluateJson(
      captureCdp,
      `(() => {
        const choices = Array.from(document.querySelectorAll('.capture__thumb-choice'));
        return {
          selectedCount: choices.filter((el) => el.classList.contains('is-selected')).length,
          selectedIndex: choices.findIndex((el) => el.classList.contains('is-selected')),
          selectedImageLoaded: (() => {
            const img = choices.find((el) => el.classList.contains('is-selected'))?.querySelector('.capture__thumb-image');
            return Boolean(img && img.complete && img.naturalWidth > 0);
          })(),
        };
      })()`,
    );
    await sleep(200);
    await clickButtonByText(captureCdp, 'Save to library');
    await waitForText(captureCdp, 'Saved offline');
    results.advancedSaveText = await evaluateJson(
      captureCdp,
      `document.querySelector('.capture').innerText.slice(0, 600)`,
    );
    results.afterAdvancedSave = await readDatabase(captureCdp);

    const advancedBlueProduct = results.afterAdvancedSave.products.find(
      (product) => product.selectedVariation?.colour === 'Blue',
    );
    results.advancedBlueProduct = advancedBlueProduct;
    const imageAssetIds = [
      ...new Set(
        results.afterAdvancedSave.productAssets
          .filter((link) => link.type === 'image')
          .map((link) => link.assetId),
      ),
    ];
    results.assertions = {
      quickSaveProduct: results.afterQuickSave.products.length === 1,
      popupThumbnailSelection:
        results.popupThumbnail.count === '2/3' &&
        results.popupThumbnail.loaded &&
        results.popupThumbnail.arrows === 2,
      quickSaveFolderCreated:
        (() => {
          const quickProduct = results.afterQuickSave.products[0];
          const folder = results.afterQuickSave.folders.find(
            (entry) => entry.name === 'Wishlist Picks',
          );
          return (
            Boolean(quickProduct) &&
            Boolean(folder) &&
            results.afterQuickSave.productFolders.some(
              (membership) =>
                membership.productId === quickProduct.id && membership.folderId === folder.id,
            )
          );
        })(),
      advancedHandoffFolder:
        Boolean(wishlistPicksFolder) &&
        results.captureInitial.folderId === wishlistPicksFolder.id,
      quickSaveImageBytes:
        results.afterQuickSave.assetSummaries.length === 1 &&
        results.afterQuickSave.assetSummaries[0]?.base64 === IMAGES['side.png'],
      quickSaveThumbnail:
        results.afterQuickSave.thumbnails.length === 1 &&
        results.afterQuickSave.thumbnails[0]?.width > 0 &&
        results.afterQuickSave.thumbnails[0]?.height > 0,
      quickSavePrice: results.afterQuickSave.products[0]?.price?.amount === '129.90',
      quickSaveVariation:
        results.afterQuickSave.products[0]?.selectedVariation?.colour === 'Red',
      advancedThumbnailLayout:
        results.captureInitial.thumbChoices === 3 &&
        results.captureInitial.selectedThumbnails === 1 &&
        results.captureInitial.thumbRemoveButtons === 0 &&
        !results.captureInitial.hasGallerySection &&
        results.advancedThumbSelection.selectedCount === 1 &&
        results.advancedThumbSelection.selectedIndex === 2 &&
        results.advancedThumbSelection.selectedImageLoaded,
      productCountAfterAdvanced: results.afterAdvancedSave.products.length === 2,
      advancedImages:
        results.afterAdvancedSave.productAssets.filter((link) => link.type === 'image')
          .length === 2 &&
        Boolean(advancedBlueProduct) &&
        results.afterAdvancedSave.productAssets.filter(
          (link) => link.type === 'image' && link.productId === advancedBlueProduct.id,
        ).length === 1,
      advancedDocs:
        results.afterAdvancedSave.productAssets.filter((link) => link.type === 'document')
          .length === 1,
      advancedPrimary:
        results.afterAdvancedSave.productAssets.filter(
          (link) => link.type === 'image' && link.isPrimary,
        ).length === 2,
      advancedExactBytes:
        results.afterAdvancedSave.assetSummaries.some(
          (asset) => asset.base64 === IMAGES['detail.png'],
        ) &&
        results.afterAdvancedSave.assetSummaries.some(
          (asset) => asset.base64 === IMAGES['side.png'],
        ),
      advancedDocBytes: results.afterAdvancedSave.assetSummaries.some(
        (asset) => asset.text === DOCUMENTS['manual.pdf'],
      ),
      advancedDedup: results.afterAdvancedSave.assetSummaries.length === 3,
      advancedThumbnails:
        results.afterAdvancedSave.thumbnails.length === 2 &&
        imageAssetIds.every((assetId) =>
          results.afterAdvancedSave.thumbnails.some(
            (thumbnail) => thumbnail.assetId === assetId && thumbnail.size > 0,
          ),
        ),
      advancedSecondVariationPrice: advancedBlueProduct?.price?.amount === '119.90',
      advancedDestinationFolder:
        Boolean(advancedBlueProduct) &&
        results.afterAdvancedSave.productFolders.some(
          (membership) =>
            membership.productId === advancedBlueProduct.id &&
            membership.folderId === 'f-folder',
        ),
    };

    // Revisit diff approval flow: mutate the saved Red record to create differences,
    // review a subset (keeping Brand unchanged), save an inert snapshot, then Update All.
    const quickProductId = results.afterQuickSave.products[0].id;
    await evaluateJson(
      captureCdp,
      `(async () => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('custodarium');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        await new Promise((resolve, reject) => {
          const tx = db.transaction(['products', 'specifications'], 'readwrite');
          const products = tx.objectStore('products');
          const req = products.get(${JSON.stringify(quickProductId)});
          req.onsuccess = () => {
            const product = req.result;
            product.name = 'Old Drill Name';
            product.description = 'Older description';
            product.brand = 'OldBrand';
            product.price = { amount: '99.00', currency: 'EUR' };
            product.rating = { value: '4.0', scale: 5, source: 'old' };
            product.ratingCount = 50;
            product.lastVerifiedAt = undefined;
            products.put(product);
          };
          tx.objectStore('specifications').put({
            id: 'spec-existing',
            productId: ${JSON.stringify(quickProductId)},
            section: 'Battery',
            name: 'Voltage',
            value: '12',
            unit: 'V',
            displayOrder: 0,
          });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        db.close();
        return true;
      })()`,
    );
    await browserCommand(brave.port, 'Target.createTarget', {
      url: `${base}/product?colour=Red&utm_source=test`,
    });
    await sleep(500);
    const revisitPopup = await openBackgroundPopup(brave.port, extensionId, 'Cordless Drill');
    await waitForText(revisitPopup.cdp, 'Review Changes');
    results.revisitSummary = await evaluateJson(
      revisitPopup.cdp,
      `({
        text: document.querySelector('.popup__revisit')?.innerText ?? '',
        snapshotChecked: Boolean(document.querySelector('.popup__snapshot-option input')?.checked),
        quickSaveDisabled: Boolean(Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Quick Save')?.disabled),
      })`,
    );
    await clickButtonByText(revisitPopup.cdp, 'Review Changes');
    await waitForCondition(
      revisitPopup.cdp,
      `Boolean(document.querySelector('.popup__revisit-list'))`,
      'revisit review list',
    );
    results.revisitReviewList = await evaluateJson(
      revisitPopup.cdp,
      `Array.from(document.querySelectorAll('.popup__revisit-item')).map((item) => ({
        text: item.textContent.replace(/\\s+/g, ' ').trim(),
        checked: Boolean(item.querySelector('input[type="checkbox"]')?.checked),
      }))`,
    );
    await evaluateJson(
      revisitPopup.cdp,
      `(() => {
        const item = Array.from(document.querySelectorAll('.popup__revisit-item')).find((el) => el.textContent.includes('Brand'));
        if (!item) throw new Error('Brand change item missing');
        const input = item.querySelector('input[type="checkbox"]');
        if (input?.checked) input.click();
        return true;
      })()`,
    );
    await evaluateJson(
      revisitPopup.cdp,
      `document.querySelector('.popup__snapshot-option input').click()`,
    );
    await waitForCondition(
      revisitPopup.cdp,
      `Boolean(document.querySelector('.popup__snapshot-option input')?.checked)`,
      'revisit snapshot option checked',
    );
    await clickButtonByText(revisitPopup.cdp, 'Apply selected');
    await waitForText(revisitPopup.cdp, 'Updated');
    results.revisitAfterReviewMessage = await evaluateJson(
      revisitPopup.cdp,
      `({
        message: document.querySelector('.popup__revisit .popup__notice--success')?.textContent ?? '',
        summary: document.querySelector('.popup__revisit-summary')?.textContent ?? '',
      })`,
    );
    results.afterRevisitReview = await readDatabase(revisitPopup.cdp);
    await evaluateJson(
      revisitPopup.cdp,
      `(() => {
        const input = document.querySelector('.popup__snapshot-option input');
        if (input?.checked) input.click();
        return true;
      })()`,
    );
    await clickButtonByText(revisitPopup.cdp, 'Update All');
    await waitForText(revisitPopup.cdp, 'Updated 1 change');
    results.revisitUpdateAllMessage = await evaluateJson(
      revisitPopup.cdp,
      `document.querySelector('.popup__revisit .popup__notice--success')?.textContent ?? ''`,
    );
    results.afterRevisitUpdateAll = await readDatabase(revisitPopup.cdp);
    revisitPopup.cdp.close();
    await browserCommand(brave.port, 'Target.closeTarget', { targetId: revisitPopup.target.id });

    const reviewProduct = results.afterRevisitReview.products.find(
      (product) => product.id === quickProductId,
    );
    const updatedProduct = results.afterRevisitUpdateAll.products.find(
      (product) => product.id === quickProductId,
    );
    const reviewSnapshots = results.afterRevisitReview.productAssets.filter(
      (link) => link.productId === quickProductId && link.type === 'snapshot',
    );
    const updatedSnapshots = results.afterRevisitUpdateAll.productAssets.filter(
      (link) => link.productId === quickProductId && link.type === 'snapshot',
    );
    const reviewSnapshotAsset = results.afterRevisitReview.assetSummaries.find(
      (asset) => asset.id === reviewSnapshots[0]?.assetId,
    );
    const originalImageLink = results.afterRevisitUpdateAll.productAssets.find(
      (link) => link.productId === quickProductId && link.type === 'image',
    );
    results.revisitSnapshotAsset = reviewSnapshotAsset
      ? {
          mimeType: reviewSnapshotAsset.mimeType,
          text: reviewSnapshotAsset.text,
        }
      : null;
    results.assertions.revisitNoChangesAndKeepOriginal =
      results.revisitNoChanges.summary.includes('No new differences detected') &&
      results.revisitNoChanges.buttons.includes('Keep Original') &&
      results.revisitNoChanges.buttons.includes('Dismiss') &&
      results.revisitNoChanges.snapshotDefault === false &&
      results.revisitKeepOriginal.includes('Kept the original record') &&
      results.revisitDismissed === true;
    results.assertions.revisitReviewChanges =
      results.revisitSummary.text.includes('possible update') &&
      results.revisitSummary.text.includes('Review Changes') &&
      results.revisitSummary.quickSaveDisabled === true &&
      results.revisitSummary.snapshotChecked === false &&
      results.revisitReviewList.length >= 4 &&
      results.revisitReviewList.some(
        (item) => item.text.includes('Brand') && item.checked === true,
      ) &&
      results.revisitAfterReviewMessage.message.includes('Updated') &&
      results.revisitAfterReviewMessage.message.includes('left unapplied') &&
      results.revisitAfterReviewMessage.summary.includes('1 possible update') &&
      reviewProduct?.name === 'Cordless Drill' &&
      reviewProduct?.brand === 'OldBrand' &&
      reviewProduct?.price?.amount === '129.90' &&
      reviewProduct?.description !== 'Older description' &&
      reviewProduct?.rating?.value === '4.6' &&
      reviewProduct?.ratingCount === 123 &&
      Boolean(reviewProduct?.lastVerifiedAt);
    results.assertions.revisitSnapshot =
      reviewSnapshots.length === 1 &&
      reviewSnapshotAsset?.mimeType === 'text/html' &&
      reviewSnapshotAsset.text.includes('Fixture product page') &&
      reviewSnapshotAsset.text.includes('Visible H1 fallback') &&
      !reviewSnapshotAsset.text.includes('<script') &&
      !reviewSnapshotAsset.text.includes('<img') &&
      !reviewSnapshotAsset.text.includes('<form') &&
      !reviewSnapshotAsset.text.includes('<input') &&
      !reviewSnapshotAsset.text.includes('onclick');
    results.assertions.revisitUpdateAllPreservesData =
      results.revisitUpdateAllMessage.includes('Updated 1 change') &&
      results.revisitUpdateAllMessage.includes('left unchanged') &&
      updatedProduct?.brand === 'Acme' &&
      updatedSnapshots.length === 1 &&
      Boolean(originalImageLink) &&
      results.afterRevisitUpdateAll.assetSummaries.some(
        (asset) => asset.id === originalImageLink?.assetId,
      ) &&
      results.afterRevisitUpdateAll.productFolders.some(
        (membership) =>
          membership.productId === quickProductId && membership.folderId === wishlistPicksFolder?.id,
      ) &&
      results.afterRevisitUpdateAll.specifications.some(
        (spec) =>
          spec.productId === quickProductId && spec.name === 'Voltage' && spec.value === '12',
      );

    // Regression: the toolbar popup can be closed while the background worker finishes
    // a Quick Save (for example when granting an optional host permission). Closing the
    // popup mid-download must not cancel the save.
    await browserCommand(brave.port, 'Target.createTarget', {
      url: `${base}/product-slow`,
    });
    await sleep(500);
    const slowPopup = await openBackgroundPopup(brave.port, extensionId, 'Popup Closed Drill');
    await clickButtonByText(slowPopup.cdp, 'Quick Save');
    await sleep(150);
    slowPopup.cdp.close();
    await browserCommand(brave.port, 'Target.closeTarget', {
      targetId: slowPopup.target.id,
    });
    const slowTargets = await listTargets(brave.port);
    const slowExtensionTarget = slowTargets.find((target) =>
      target.url.startsWith(`chrome-extension://${extensionId}/`),
    );
    if (!slowExtensionTarget) throw new Error('Extension page target not found after slow save');
    const slowCdp = await createCdpClient(slowExtensionTarget.webSocketDebuggerUrl);
    await slowCdp.send('Runtime.enable');
    const slowSaveDeadline = Date.now() + 10000;
    while (Date.now() < slowSaveDeadline) {
      results.afterClosedPopupSave = await readDatabase(slowCdp);
      if (
        results.afterClosedPopupSave.products.some(
          (product) => product.name === 'Popup Closed Drill',
        )
      ) {
        break;
      }
      await sleep(250);
    }
    slowCdp.close();
    results.assertions.backgroundSaveSurvivesPopupClose =
      results.afterClosedPopupSave.products.length === 3 &&
      results.afterClosedPopupSave.products.some(
        (product) => product.name === 'Popup Closed Drill',
      );

    writeFileSync(join(OUT_DIR, 'results.json'), JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results, null, 2));
    const failed = Object.entries(results.assertions).filter(([, value]) => !value);
    if (failed.length > 0) {
      throw new Error(`E2E assertions failed: ${failed.map(([key]) => key).join(', ')}`);
    }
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
