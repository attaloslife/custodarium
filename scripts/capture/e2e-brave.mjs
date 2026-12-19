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

const IMAGES = {
  'main.png': 'MAIN-IMAGE-ORIGINAL-BYTES',
  'side.png': 'SIDE-IMAGE-ORIGINAL-BYTES',
  'detail.png': 'DETAIL-IMAGE-ORIGINAL-BYTES',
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
    if (url.pathname.startsWith('/img/')) {
      const name = url.pathname.slice(5);
      if (name in IMAGES) {
        response.writeHead(200, { 'content-type': 'image/png' });
        response.end(IMAGES[name]);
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
      const assetSummaries = [];
      for (const asset of assets) {
        assetSummaries.push({
          id: asset.id,
          mimeType: asset.mimeType,
          fileSize: asset.fileSize,
          sha256: asset.sha256,
          text: await asset.originalBlob.text(),
        });
      }
      db.close();
      return {
        products: products.map((p) => ({
          id: p.id,
          name: p.name,
          price: p.price,
          selectedVariation: p.selectedVariation,
          completeness: p.completeness,
          status: p.status,
        })),
        assetSummaries,
        productAssets: productAssets.map((link) => ({
          productId: link.productId,
          assetId: link.assetId,
          type: link.type,
          isPrimary: link.isPrimary,
          fileName: link.fileName,
          sourceUrl: link.sourceUrl,
        })),
      };
    })()`,
  );
}

async function openBackgroundPopup(port, extensionId) {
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
  await waitForText(cdp, 'Cordless Drill');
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
    results.popupPreview = await evaluateJson(
      firstPopup.cdp,
      `document.querySelector('.popup').innerText`,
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
    results.duplicateNotice = await evaluateJson(
      duplicatePopup.cdp,
      `document.querySelector('.popup__notice--warning')?.innerText ?? ''`,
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
        imageCheckboxes: Array.from(document.querySelectorAll('input[type="checkbox"]')).filter((el) => el.closest('section[aria-labelledby="images-heading"]')).length,
        checkedImages: Array.from(document.querySelectorAll('input[type="checkbox"]')).filter((el) => el.closest('section[aria-labelledby="images-heading"]') && el.checked).length,
        documents: document.querySelectorAll('section[aria-labelledby="documents-heading"] .capture__media-item').length,
        variationValues: Array.from(document.querySelectorAll('input[placeholder="Selected value"]')).map((el) => el.value),
      }))()`,
    );

    await evaluateJson(
      captureCdp,
      `(() => {
        const imageSection = document.querySelector('section[aria-labelledby="images-heading"]');
        const checkboxes = Array.from(imageSection.querySelectorAll('.capture__media-item input[type="checkbox"]'));
        checkboxes[1].click();
        checkboxes[2].click();
        const docSection = document.querySelector('section[aria-labelledby="documents-heading"]');
        docSection.querySelector('.capture__media-item input[type="checkbox"]').click();
        return true;
      })()`,
    );
    await sleep(300);
    await evaluateJson(
      captureCdp,
      `(() => {
        const imageSection = document.querySelector('section[aria-labelledby="images-heading"]');
        const radio = imageSection.querySelectorAll('.capture__media-item')[1].querySelector('input[type="radio"]');
        if (!radio) throw new Error('Primary radio not rendered for selected second image');
        radio.click();
        return true;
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
    results.assertions = {
      quickSaveProduct: results.afterQuickSave.products.length === 1,
      quickSaveImageBytes: results.afterQuickSave.assetSummaries.some(
        (asset) => asset.text === IMAGES['main.png'],
      ),
      quickSavePrice: results.afterQuickSave.products[0]?.price?.amount === '129.90',
      quickSaveVariation:
        results.afterQuickSave.products[0]?.selectedVariation?.colour === 'Red',
      productCountAfterAdvanced: results.afterAdvancedSave.products.length === 2,
      advancedImages:
        results.afterAdvancedSave.productAssets.filter((link) => link.type === 'image')
          .length === 4,
      advancedDocs:
        results.afterAdvancedSave.productAssets.filter((link) => link.type === 'document')
          .length === 1,
      advancedPrimary:
        results.afterAdvancedSave.productAssets.filter(
          (link) => link.type === 'image' && link.isPrimary,
        ).length === 2,
      advancedExactBytes: results.afterAdvancedSave.assetSummaries.some(
        (asset) => asset.text === IMAGES['side.png'],
      ),
      advancedDocBytes: results.afterAdvancedSave.assetSummaries.some(
        (asset) => asset.text === DOCUMENTS['manual.pdf'],
      ),
      advancedDedup: results.afterAdvancedSave.assetSummaries.length === 4,
      advancedSecondVariationPrice: advancedBlueProduct?.price?.amount === '119.90',
    };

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
