/**
 * Headless Brave image-heavy responsive dashboard/virtualization stress benchmark.
 * Seeds 2,000 synthetic products each with a real 960x720 JPEG original and a
 * precomputed 360x270 WebP thumbnail (matching the saved-thumbnail path used by the
 * dashboard cards), then reloads and scrolls the production dashboard at desktop,
 * breakpoint, tablet/narrow and mobile widths. It verifies bounded virtualized DOM,
 * visible image decode, responsive resize continuity, no horizontal document overflow,
 * bounded Blob object-URL lifetimes, search/table transitions and JS heap behavior.
 *
 * Supports Brave (default, dist/brave-mv3) and the Chromium/Chrome MV3 build
 * (dist/chrome-mv3). Branded Chrome ignores --load-extension since Chrome 137; set
 * CHROME_PATH to an unbranded Chromium/Chrome-for-Testing binary for the
 * automated Chrome-channel run:
 *   npm run build:brave && node scripts/hardening/benchmark-image-dashboard.mjs
 *   npm run build && CHROME_PATH=<chromium exe> node scripts/hardening/benchmark-image-dashboard.mjs --browser chrome
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
  browser === 'brave'
    ? 'hardening-image-dashboard-results.json'
    : `hardening-image-dashboard-${browser}-results.json`;
const OUT_DIR = join(tmpdir(), 'custodarium-hardening-e2e');
mkdirSync(OUT_DIR, { recursive: true });

const PRODUCT_COUNT = 2000;
const IMAGE_VARIANTS = 32;
const ORIGINAL_WIDTH = 960;
const ORIGINAL_HEIGHT = 720;
const THUMBNAIL_WIDTH = 360;
const THUMBNAIL_HEIGHT = 270;
const MAX_RENDERED_CARDS = 100;
const VIEWPORTS = [
  { label: 'desktop-1440', width: 1440, height: 900 },
  { label: 'desktop-1024', width: 1024, height: 768 },
  { label: 'breakpoint-821', width: 821, height: 700 },
  { label: 'narrow-820', width: 820, height: 700 },
  { label: 'reflow-640', width: 640, height: 800 },
  { label: 'mobile-320', width: 320, height: 640 },
];
const SCROLL_FRACTIONS = [0.25, 0.5, 0.75, 0.1, 0.9, 0.33, 0.66, 0, 1];

async function waitFor(cdp, predicateExpression, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let lastValue;
  while (Date.now() < deadline) {
    lastValue = await evaluateJson(cdp, `Boolean(${predicateExpression})`);
    if (lastValue) return;
    await sleep(60);
  }
  const body = await evaluateJson(cdp, 'document.body.innerText.slice(0, 1200)').catch(() => '');
  throw new Error(`Timed out waiting for ${label}. Last=${lastValue}. Body: ${body}`);
}

async function getHeapBytes(cdp) {
  try {
    await cdp.send('HeapProfiler.collectGarbage');
  } catch {
    // GC request is best-effort; heap values are still useful without it.
  }
  const heap = await cdp.send('Runtime.getHeapUsage');
  return heap.usedSize;
}

async function applyViewport(cdp, width, height) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await waitFor(
    cdp,
    `window.innerWidth === ${width} && window.innerHeight === ${height}`,
    `viewport ${width}x${height}`,
  );
}

async function reloadAtViewport(cdp, width, height) {
  await applyViewport(cdp, width, height);
  const loaded = cdp.waitForEvent('Page.loadEventFired', 30000).catch(() => undefined);
  await cdp.send('Page.reload');
  await loaded;
  await waitFor(
    cdp,
    `window.__imageBench &&
      window.__imageBench.ready !== null &&
      document.querySelector('.library__count')?.textContent.includes('${PRODUCT_COUNT} product')`,
    `dashboard ready at ${width}x${height}`,
    60000,
  );
  await waitForVirtualWindow(cdp, width);
}

async function waitForVirtualWindow(cdp, expectedWidth) {
  const deadline = Date.now() + 15000;
  let last;
  while (Date.now() < deadline) {
    last = await evaluateJson(
      cdp,
      `(() => {
        const results = document.querySelector('.products-view__results');
        const cards = Array.from(document.querySelectorAll('.product-card, .product-table__row'));
        const grid = Boolean(document.querySelector('.product-card'));
        const virtual = document.querySelector('.virtual-window');
        let columns = 1;
        if (grid && virtual && results) {
          columns = Math.max(1, Math.floor((results.clientWidth + 14) / (238 + 14)));
          const computed = getComputedStyle(virtual).gridTemplateColumns.trim();
          columns = computed ? computed.split(/\\s+/).length : 1;
        }
        const expectedColumns = grid && results
          ? Math.max(1, Math.floor((results.clientWidth + 14) / (238 + 14)))
          : 1;
        return {
          width: window.innerWidth,
          resultsWidth: results?.clientWidth ?? 0,
          cards: cards.length,
          columns,
          expectedColumns,
          bounded: cards.length > 0 && cards.length <= ${MAX_RENDERED_CARDS},
        };
      })()`,
    );
    if (
      last.width === expectedWidth &&
      last.resultsWidth > 0 &&
      last.bounded &&
      last.columns === last.expectedColumns
    ) {
      await sleep(80);
      return;
    }
    await sleep(60);
  }
  throw new Error(
    `Virtual window did not settle at ${expectedWidth}px: ${JSON.stringify(last)}`,
  );
}

async function seedImageLibrary(cdp) {
  const started = Date.now();
  const poolStarted = Date.now();
  const poolSummary = await evaluateJson(
    cdp,
    `(async () => {
      const makeBlob = (canvas, type, quality) =>
        new Promise((resolve, reject) => {
          canvas.toBlob((blob) => {
            if (blob) resolve(blob);
            else reject(new Error('Canvas encoding returned no blob'));
          }, type, quality);
        });
      const originals = [];
      const thumbs = [];
      const canvas = document.createElement('canvas');
      canvas.width = ${ORIGINAL_WIDTH};
      canvas.height = ${ORIGINAL_HEIGHT};
      const context = canvas.getContext('2d');
      if (!context) throw new Error('2D canvas context unavailable');
      const thumbCanvas = document.createElement('canvas');
      thumbCanvas.width = ${THUMBNAIL_WIDTH};
      thumbCanvas.height = ${THUMBNAIL_HEIGHT};
      const thumbContext = thumbCanvas.getContext('2d');
      if (!thumbContext) throw new Error('Thumbnail 2D context unavailable');
      for (let variant = 0; variant < ${IMAGE_VARIANTS}; variant += 1) {
        let state = ((variant + 1) * 0x9e3779b9) >>> 0;
        const random = () => {
          state ^= state << 13;
          state ^= state >>> 17;
          state ^= state << 5;
          return (state >>> 0) / 4294967296;
        };
        const hue = (variant * 37) % 360;
        const gradient = context.createLinearGradient(0, 0, ${ORIGINAL_WIDTH}, ${ORIGINAL_HEIGHT});
        gradient.addColorStop(0, 'hsl(' + hue + ' 62% 42%)');
        gradient.addColorStop(0.5, 'hsl(' + ((hue + 52) % 360) + ' 55% 62%)');
        gradient.addColorStop(1, 'hsl(' + ((hue + 128) % 360) + ' 48% 34%)');
        context.fillStyle = gradient;
        context.fillRect(0, 0, ${ORIGINAL_WIDTH}, ${ORIGINAL_HEIGHT});
        for (let shape = 0; shape < 140; shape += 1) {
          const x = random() * ${ORIGINAL_WIDTH};
          const y = random() * ${ORIGINAL_HEIGHT};
          const w = 18 + random() * 150;
          const h = 18 + random() * 130;
          context.fillStyle = 'hsla(' + ((hue + random() * 180) % 360) + ' 70% ' +
            (28 + random() * 48) + '% / ' + (0.18 + random() * 0.35) + ')';
          context.fillRect(x, y, w, h);
        }
        context.strokeStyle = 'rgba(255,255,255,0.55)';
        context.lineWidth = 8;
        context.beginPath();
        context.moveTo(40, 80 + variant * 9);
        context.lineTo(${ORIGINAL_WIDTH} - 40, ${ORIGINAL_HEIGHT} - 60 - variant * 7);
        context.stroke();
        context.fillStyle = 'rgba(8,20,20,0.78)';
        context.fillRect(28, ${ORIGINAL_HEIGHT} - 92, 250, 58);
        context.fillStyle = '#ffffff';
        context.font = 'bold 30px sans-serif';
        context.fillText('Variant ' + (variant + 1), 46, ${ORIGINAL_HEIGHT} - 52);
        thumbContext.drawImage(canvas, 0, 0, ${THUMBNAIL_WIDTH}, ${THUMBNAIL_HEIGHT});
        const originalBlob = await makeBlob(canvas, 'image/jpeg', 0.86);
        const thumbBlob = await makeBlob(thumbCanvas, 'image/webp', 0.78);
        originals.push({
          bytes: new Uint8Array(await originalBlob.arrayBuffer()),
          mimeType: originalBlob.type || 'image/jpeg',
          size: originalBlob.size,
        });
        thumbs.push({
          bytes: new Uint8Array(await thumbBlob.arrayBuffer()),
          mimeType: thumbBlob.type || 'image/webp',
          size: thumbBlob.size,
        });
      }
      window.__imagePools = { originals, thumbs };
      return {
        variants: originals.length,
        originalVariantBytes: originals.reduce((sum, item) => sum + item.size, 0),
        thumbnailVariantBytes: thumbs.reduce((sum, item) => sum + item.size, 0),
        originalMime: originals[0]?.mimeType ?? null,
        thumbnailMime: thumbs[0]?.mimeType ?? null,
      };
    })()`,
  );
  const poolMs = Date.now() - poolStarted;

  const chunkSize = 100;
  let originalBytesStored = 0;
  let thumbnailBytesStored = 0;
  for (let offset = 0; offset < PRODUCT_COUNT; offset += chunkSize) {
    const end = Math.min(PRODUCT_COUNT, offset + chunkSize);
    const chunkSummary = await evaluateJson(
      cdp,
      `(async () => {
        const pools = window.__imagePools;
        if (!pools) throw new Error('Image pools missing in page');
        const now = '2026-12-26T10:00:00.000Z';
        const records = [];
        let originalBytes = 0;
        let thumbnailBytes = 0;
        for (let i = ${offset}; i < ${end}; i += 1) {
          const variant = i % pools.originals.length;
          const originalPool = pools.originals[variant];
          const thumbPool = pools.thumbs[variant];
          const originalBlob = new Blob([originalPool.bytes], { type: originalPool.mimeType });
          const thumbBlob = new Blob([thumbPool.bytes], { type: thumbPool.mimeType });
          originalBytes += originalBlob.size;
          thumbnailBytes += thumbBlob.size;
          const productId = 'img-p-' + i;
          const assetId = 'img-a-' + i;
          const timestamp = new Date(Date.parse(now) + i * 1000).toISOString();
          const needle = i % 10 === 0;
          const favourite = i % 25 === 0;
          records.push({
            product: {
              id: productId,
              name: needle ? 'Needle Image ' + i : 'Image Product ' + i,
              description: needle
                ? 'Image-heavy targeted search product ' + i
                : 'Image-heavy responsive benchmark product ' + i,
              brand: i % 5 === 0 ? 'Acme' : 'Generic',
              model: 'IMG-' + i,
              retailer: i % 3 === 0 ? 'amazon.de' : i % 3 === 1 ? 'shop.example' : 'tools.example',
              sourceUrl: 'https://example.test/image/' + i,
              canonicalUrl: 'https://example.test/image/' + i,
              price: { amount: (20 + (i % 800) / 10).toFixed(2), currency: 'EUR' },
              rating: i % 2 === 0 ? { value: '4.5', scale: 5, source: 'shop' } : undefined,
              ratingCount: i % 2 === 0 ? 50 + (i % 400) : undefined,
              status: 'active',
              favourite,
              favouriteKey: favourite ? 1 : 0,
              archived: false,
              archivedKey: 0,
              capturedAt: timestamp,
              updatedAt: timestamp,
            },
            asset: {
              id: assetId,
              sha256: (i + 1).toString(16).padStart(64, '0'),
              mimeType: originalPool.mimeType,
              fileSize: originalBlob.size,
              width: ${ORIGINAL_WIDTH},
              height: ${ORIGINAL_HEIGHT},
              originalBlob,
              createdAt: timestamp,
            },
            link: {
              id: 'img-pa-' + i,
              productId,
              assetId,
              type: 'image',
              fileName: 'image-product-' + i + '.jpg',
              sourceUrl: 'https://example.test/image/' + i + '.jpg',
              isPrimary: true,
              isPrimaryKey: 1,
              displayOrder: 0,
              capturedAt: timestamp,
            },
            thumbnail: {
              assetId,
              width: ${THUMBNAIL_WIDTH},
              height: ${THUMBNAIL_HEIGHT},
              mimeType: thumbPool.mimeType,
              blob: thumbBlob,
            },
          });
        }
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('custodarium');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const tx = db.transaction(['products', 'assets', 'product_assets', 'thumbnails'], 'readwrite');
        const products = tx.objectStore('products');
        const assets = tx.objectStore('assets');
        const links = tx.objectStore('product_assets');
        const thumbnails = tx.objectStore('thumbnails');
        for (const record of records) {
          products.put(record.product);
          assets.put(record.asset);
          links.put(record.link);
          thumbnails.put(record.thumbnail);
        }
        await new Promise((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
        db.close();
        return { originalBytes, thumbnailBytes };
      })()`,
    );
    originalBytesStored += chunkSummary.originalBytes;
    thumbnailBytesStored += chunkSummary.thumbnailBytes;
  }
  const seedMs = Date.now() - started;
  const counts = await readDbCounts(cdp);
  return {
    seedMs,
    poolMs,
    pool: poolSummary,
    originalBytesStored,
    thumbnailBytesStored,
    counts,
  };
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
      const sumAssetBytes = () => new Promise((resolve, reject) => {
        const tx = db.transaction('assets', 'readonly');
        const req = tx.objectStore('assets').openCursor();
        let total = 0;
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) {
            resolve(total);
            return;
          }
          total += cursor.value.fileSize ?? cursor.value.originalBlob?.size ?? 0;
          cursor.continue();
        };
        req.onerror = () => reject(req.error);
      });
      const sumThumbBytes = () => new Promise((resolve, reject) => {
        const tx = db.transaction('thumbnails', 'readonly');
        const req = tx.objectStore('thumbnails').openCursor();
        let total = 0;
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) {
            resolve(total);
            return;
          }
          total += cursor.value.blob?.size ?? 0;
          cursor.continue();
        };
        req.onerror = () => reject(req.error);
      });
      const [products, assets, productAssets, thumbnails, assetBytes, thumbnailBytes] =
        await Promise.all([
          count('products'),
          count('assets'),
          count('product_assets'),
          count('thumbnails'),
          sumAssetBytes(),
          sumThumbBytes(),
        ]);
      db.close();
      return { products, assets, productAssets, thumbnails, assetBytes, thumbnailBytes };
    })()`,
  );
}

async function waitForVisibleImages(cdp, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await evaluateJson(
      cdp,
      `(() => {
        const results = document.querySelector('.products-view__results');
        if (!results) return { ready: false, reason: 'results missing' };
        const rr = results.getBoundingClientRect();
        const selector = document.querySelector('.product-card') ? '.product-card' : '.product-table__row';
        const cards = Array.from(document.querySelectorAll(selector));
        const visible = cards.filter((card) => {
          const rect = card.getBoundingClientRect();
          return rect.bottom > rr.top + 1 && rect.top < rr.bottom - 1;
        });
        if (visible.length === 0) {
          return { ready: false, reason: 'no visible cards', rendered: cards.length };
        }
        const imageStats = visible.map((card) => {
          const image = card.querySelector('img');
          const placeholder = card.querySelector('.asset-placeholder');
          return {
            hasImage: Boolean(image),
            complete: Boolean(image?.complete),
            naturalWidth: image?.naturalWidth ?? 0,
            hasPlaceholder: Boolean(placeholder),
          };
        });
        const broken = imageStats.filter(
          (entry) => entry.hasImage && entry.complete && entry.naturalWidth === 0,
        ).length;
        const pending = imageStats.filter(
          (entry) =>
            !entry.hasImage ||
            entry.hasPlaceholder ||
            !entry.complete ||
            entry.naturalWidth === 0,
        ).length;
        const loaded = imageStats.filter(
          (entry) => entry.hasImage && entry.complete && entry.naturalWidth > 0,
        ).length;
        return {
          ready: pending === 0 && loaded === visible.length,
          failed: broken,
          pending,
          loaded,
          visible: visible.length,
          rendered: cards.length,
        };
      })()`,
    );
    if (last.ready) return last;
    if (last.failed > 0) {
      throw new Error(`Visible image failed to load: ${JSON.stringify(last)}`);
    }
    await sleep(50);
  }
  throw new Error(`Timed out waiting for visible images: ${JSON.stringify(last)}`);
}

async function collectState(cdp) {
  return evaluateJson(
    cdp,
    `(() => {
      const results = document.querySelector('.products-view__results');
      const rr = results.getBoundingClientRect();
      const grid = Boolean(document.querySelector('.product-card'));
      const cardSelector = grid ? '.product-card' : '.product-table__row';
      const cards = Array.from(document.querySelectorAll(cardSelector));
      const virtual = document.querySelector('.virtual-window');
      const columns = grid && virtual
        ? Math.max(1, getComputedStyle(virtual).gridTemplateColumns.trim().split(/\\s+/).length)
        : 1;
      const cardName = (card) => {
        if (!grid) {
          return card.querySelector('.product-table__name-text')?.textContent ?? '';
        }
        return card.querySelector('.product-card__name')?.textContent ?? '';
      };
      const visibleCards = cards.filter((card) => {
        const rect = card.getBoundingClientRect();
        return rect.bottom > rr.top + 1 && rect.top < rr.bottom - 1;
      });
      const visibleImages = visibleCards.map((card) => card.querySelector('img'));
      const loadedVisibleImages = visibleImages.filter(
        (image) => image && image.complete && image.naturalWidth > 0,
      ).length;
      const failedVisibleImages = visibleImages.filter(
        (image) => !image || (image.complete && image.naturalWidth === 0),
      ).length;
      const renderedImages = Array.from(document.querySelectorAll('.products-view img'));
      const loadedRenderedImages = renderedImages.filter(
        (image) => image.complete && image.naturalWidth > 0,
      ).length;
      const doc = document.documentElement;
      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        grid,
        columns,
        renderedCards: cards.length,
        renderedImages: renderedImages.length,
        loadedRenderedImages,
        visibleCards: visibleCards.length,
        loadedVisibleImages,
        failedVisibleImages,
        firstRenderedName: cardName(cards[0]) ?? '',
        lastRenderedName: cardName(cards[cards.length - 1]) ?? '',
        resultsWidth: results.clientWidth,
        resultsHeight: results.clientHeight,
        scrollTop: Math.round(results.scrollTop),
        scrollHeight: results.scrollHeight,
        maxScrollTop: results.scrollHeight - results.clientHeight,
        virtualCanvasStyleHeight: document.querySelector('.virtual-canvas')?.style.height ?? null,
        documentScrollWidth: doc.scrollWidth,
        documentClientWidth: doc.clientWidth,
        horizontalDocumentOverflow: doc.scrollWidth > doc.clientWidth + 1,
        totalDomNodes: document.querySelectorAll('*').length,
        blobUrls: {
          created: window.__imageBench?.blobUrls?.created ?? 0,
          revoked: window.__imageBench?.blobUrls?.revoked ?? 0,
          active: window.__imageBench?.blobUrls?.active?.size ?? 0,
        },
      };
    })()`,
  );
}

function summarizeScrollRuns(runs) {
  const values = runs.map((run) => run.updateAndImageMs).sort((a, b) => a - b);
  const median = values.length
    ? values.length % 2 === 1
      ? values[values.length / 2 | 0]
      : Math.round((values[values.length / 2 - 1] + values[values.length / 2]) / 2)
    : 0;
  return {
    count: runs.length,
    minMs: values[0] ?? 0,
    medianMs: median,
    maxMs: values[values.length - 1] ?? 0,
    renderedCardsMax: Math.max(...runs.map((run) => run.renderedCards)),
    visibleCardsMax: Math.max(...runs.map((run) => run.visibleCards)),
    activeBlobUrlsMax: Math.max(...runs.map((run) => run.activeBlobUrls)),
    domNodesMax: Math.max(...runs.map((run) => run.totalDomNodes)),
    allVisibleImagesLoaded: runs.every(
      (run) => run.visibleCards > 0 && run.failedVisibleImages === 0 && run.loadedVisibleImages === run.visibleCards,
    ),
    allBounded: runs.every((run) => run.renderedCards > 0 && run.renderedCards <= MAX_RENDERED_CARDS),
    allBlobUrlsBounded: runs.every((run) => run.activeBlobUrls <= run.renderedCards + 4),
  };
}

async function scrollStress(cdp) {
  const runs = [];
  for (const fraction of SCROLL_FRACTIONS) {
    const started = Date.now();
    const target = await evaluateJson(
      cdp,
      `(async () => {
        const results = document.querySelector('.products-view__results');
        const max = results.scrollHeight - results.clientHeight;
        const target = Math.round(max * ${fraction});
        results.scrollTop = target;
        results.dispatchEvent(new Event('scroll', { bubbles: true }));
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return { target, actual: Math.round(results.scrollTop), max };
      })()`,
    );
    await waitForVisibleImages(cdp);
    const state = await collectState(cdp);
    runs.push({
      fraction,
      target,
      updateAndImageMs: Date.now() - started,
      ...state,
      activeBlobUrls: state.blobUrls.active,
    });
  }
  return { runs, summary: summarizeScrollRuns(runs) };
}

async function searchStress(cdp, expectedWidth) {
  const started = Date.now();
  const result = await evaluateJson(
    cdp,
    `new Promise((resolve) => {
      const input = document.querySelector('#library-search');
      if (!input) {
        resolve({ error: 'search input missing' });
        return;
      }
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const pageStarted = performance.now();
      setter.call(input, 'needle image');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const check = () => {
        const countText = document.querySelector('.library__count')?.textContent ?? '';
        if (countText.includes('200 products')) {
          requestAnimationFrame(() => requestAnimationFrame(() => {
            resolve({
              ms: Math.round((performance.now() - pageStarted) * 10) / 10,
              countText,
            });
          }));
          return;
        }
        if (performance.now() - pageStarted > 15000) {
          resolve({ timeout: true, countText });
          return;
        }
        requestAnimationFrame(check);
      };
      check();
    })`,
  );
  await waitForVisibleImages(cdp);
  const state = await collectState(cdp);
  const clearStarted = Date.now();
  await evaluateJson(
    cdp,
    `(async () => {
      const input = document.querySelector('#library-search');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
  await waitFor(
    cdp,
    `document.querySelector('.library__count')?.textContent.includes('${PRODUCT_COUNT} product')`,
    'cleared image search',
  );
  await waitForVirtualWindow(cdp, expectedWidth);
  await waitForVisibleImages(cdp);
  const clearedState = await collectState(cdp);
  return {
    elapsedMs: Date.now() - started,
    query: result,
    state,
    clearMs: Date.now() - clearStarted,
    clearedState,
  };
}

async function switchViewMode(cdp, mode, expectedWidth) {
  await evaluateJson(
    cdp,
    `(() => {
      const button = Array.from(document.querySelectorAll('.view-toggle__button'))
        .find((el) => el.textContent.trim().toLowerCase() === ${JSON.stringify(mode)});
      if (!button) throw new Error('View mode button missing: ' + ${JSON.stringify(mode)});
      button.click();
      return true;
    })()`,
  );
  await waitForVirtualWindow(cdp, expectedWidth);
  await waitForVisibleImages(cdp);
  return collectState(cdp);
}

async function immediateResizeSweep(cdp) {
  await applyViewport(cdp, 1440, 900);
  await waitForVirtualWindow(cdp, 1440);
  await waitForVisibleImages(cdp);
  await evaluateJson(
    cdp,
    `(async () => {
      const results = document.querySelector('.products-view__results');
      results.scrollTop = Math.round((results.scrollHeight - results.clientHeight) * 0.5);
      results.dispatchEvent(new Event('scroll', { bubbles: true }));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return true;
    })()`,
  );
  await waitForVisibleImages(cdp);
  const checkpoints = [];
  const sequence = [
    [1024, 768],
    [820, 700],
    [640, 800],
    [320, 640],
    [640, 800],
    [820, 700],
    [1440, 900],
  ];
  for (const [width, height] of sequence) {
    const started = Date.now();
    await applyViewport(cdp, width, height);
    await waitForVirtualWindow(cdp, width);
    await waitForVisibleImages(cdp);
    const state = await collectState(cdp);
    checkpoints.push({ requestedWidth: width, elapsedMs: Date.now() - started, ...state });
  }
  return checkpoints;
}

async function main() {
  const brave = await launchBrave({
    port: 9384,
    headless: true,
    browserPath,
    extensionDir,
  });
  try {
    const version = await browserCommand(brave.port, 'Browser.getVersion');
    const extensionId = await discoverExtensionId(brave.port);
    const cdp = await connectToPage(brave.port);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Log.enable').catch(() => undefined);
    const pageErrors = [];
    cdp.on('Runtime.exceptionThrown', (params) => {
      pageErrors.push(params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text ?? 'exception');
    });
    cdp.on('Log.entryAdded', (params) => {
      if (params.entry.level === 'error') pageErrors.push(params.entry.text);
    });

    await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
    await waitFor(
      cdp,
      `document.body.innerText.includes('Your product library is empty')`,
      'empty dashboard',
    );

    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        const blobUrls = { created: 0, revoked: 0, active: new Set() };
        const createObjectURL = URL.createObjectURL.bind(URL);
        const revokeObjectURL = URL.revokeObjectURL.bind(URL);
        URL.createObjectURL = (value) => {
          const url = createObjectURL(value);
          blobUrls.created += 1;
          blobUrls.active.add(url);
          return url;
        };
        URL.revokeObjectURL = (url) => {
          blobUrls.revoked += 1;
          blobUrls.active.delete(url);
          return revokeObjectURL(url);
        };
        window.__imageBench = { start: performance.now(), ready: null, blobUrls };
        const timer = setInterval(() => {
          const count = document.querySelector('.library__count')?.textContent ?? '';
          if (count.includes('${PRODUCT_COUNT} product')) {
            window.__imageBench.ready = performance.now();
            clearInterval(timer);
          }
        }, 10);
      })();`,
    });

    const seeding = await seedImageLibrary(cdp);
    const results = {
      environment: {
        platform: process.platform,
        release: os.release(),
        arch: os.arch(),
        node: process.version,
        totalMemoryBytes: os.totalmem(),
        cpus: os.cpus().length,
        cpuModel: os.cpus()[0]?.model ?? null,
        generatedAt: new Date().toISOString(),
        browser,
        browserProduct: version.product,
        browserUserAgent: version.userAgent,
        extensionId,
        note:
          'Headless production build; synthetic image-heavy library: 2,000 products, 2,000 960x720 JPEG originals and 2,000 precomputed 360x270 WebP thumbnails; no real user data.',
      },
      dataset: {
        productCount: PRODUCT_COUNT,
        imageVariants: IMAGE_VARIANTS,
        originalDimensions: [ORIGINAL_WIDTH, ORIGINAL_HEIGHT],
        thumbnailDimensions: [THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT],
        ...seeding,
      },
      viewports: [],
      responsiveResizeSweep: null,
      search: null,
      tableMode: null,
      pageErrors,
    };

    for (const viewport of VIEWPORTS) {
      await reloadAtViewport(cdp, viewport.width, viewport.height);
      const bench = await evaluateJson(cdp, 'window.__imageBench.ready');
      await waitForVisibleImages(cdp);
      const heapAfterLoad = await getHeapBytes(cdp);
      const state = await collectState(cdp);
      const scroll = await scrollStress(cdp);
      const heapAfterStress = await getHeapBytes(cdp);

      let search = null;
      let table = null;
      if (viewport.label === 'desktop-1440') {
        await evaluateJson(
          cdp,
          `(() => {
            const results = document.querySelector('.products-view__results');
            results.scrollTop = 0;
            results.dispatchEvent(new Event('scroll', { bubbles: true }));
            return true;
          })()`,
        );
        await waitForVisibleImages(cdp);
        search = await searchStress(cdp, 1440);
        table = await switchViewMode(cdp, 'table', 1440);
        await evaluateJson(
          cdp,
          `(async () => {
            const results = document.querySelector('.products-view__results');
            results.scrollTop = results.scrollHeight - results.clientHeight;
            results.dispatchEvent(new Event('scroll', { bubbles: true }));
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            return true;
          })()`,
        );
        await waitForVisibleImages(cdp);
        const tableBottom = await collectState(cdp);
        table = { initial: table, bottom: tableBottom };
        await switchViewMode(cdp, 'grid', 1440);
      }
      if (viewport.label === 'mobile-320') {
        table = await switchViewMode(cdp, 'table', 320);
        await switchViewMode(cdp, 'grid', 320);
      }

      results.viewports.push({
        ...viewport,
        loadMs: Math.round((bench - (await evaluateJson(cdp, 'window.__imageBench.start'))) * 10) / 10,
        state,
        heapBytes: { afterLoad: heapAfterLoad, afterStress: heapAfterStress },
        scroll,
        search,
        table,
      });
    }

    results.responsiveResizeSweep = await immediateResizeSweep(cdp);
    const heapAfterAll = await getHeapBytes(cdp);
    const finalState = await collectState(cdp);
    results.final = { heapAfterAll, state: finalState };

    const viewports = results.viewports;
    const allViewportStates = viewports.flatMap((viewport) => [
      viewport.state,
      ...viewport.scroll.runs,
    ]);
    const resizeStates = results.responsiveResizeSweep;
    const scrollSummaries = viewports.map((viewport) => viewport.scroll.summary);
    const desktop = viewports.find((viewport) => viewport.label === 'desktop-1440');
    const mobile = viewports.find((viewport) => viewport.label === 'mobile-320');
    const checks = {
      seedCountsMatch:
        seeding.counts.products === PRODUCT_COUNT &&
        seeding.counts.assets === PRODUCT_COUNT &&
        seeding.counts.productAssets === PRODUCT_COUNT &&
        seeding.counts.thumbnails === PRODUCT_COUNT &&
        seeding.counts.assetBytes > 0 &&
        seeding.counts.thumbnailBytes > 0,
      allViewportLoadsVirtualized: viewports.every(
        (viewport) =>
          viewport.state.renderedCards > 0 &&
          viewport.state.renderedCards <= MAX_RENDERED_CARDS &&
          viewport.state.visibleCards > 0 &&
          viewport.state.scrollHeight > 100000,
      ),
      allViewportVisibleImagesLoaded: allViewportStates.every(
        (state) =>
          state.failedVisibleImages === 0 &&
          state.visibleCards > 0 &&
          state.loadedVisibleImages === state.visibleCards,
      ),
      allViewportNoHorizontalOverflow: allViewportStates.every(
        (state) => state.horizontalDocumentOverflow === false,
      ),
      allScrollStressBounded:
        scrollSummaries.every((summary) => summary.allBounded) &&
        scrollSummaries.every((summary) => summary.allVisibleImagesLoaded),
      allBlobObjectUrlsBounded: allViewportStates.every(
        (state) => state.blobUrls.active <= state.renderedCards + 4,
      ),
      scrollEndpointOrdering:
        desktop?.scroll.runs.at(-2)?.firstRenderedName.includes('1999') &&
        desktop?.scroll.runs.at(-1)?.lastRenderedName.includes('0') &&
        mobile?.scroll.runs.at(-2)?.firstRenderedName.includes('1999') &&
        mobile?.scroll.runs.at(-1)?.lastRenderedName.includes('0'),
      responsiveResizeVirtualized: resizeStates.every(
        (state) =>
          state.renderedCards > 0 &&
          state.renderedCards <= MAX_RENDERED_CARDS &&
          state.visibleCards > 0 &&
          state.loadedVisibleImages === state.visibleCards &&
          state.failedVisibleImages === 0,
      ),
      responsiveResizeNoOverflow: resizeStates.every(
        (state) => state.horizontalDocumentOverflow === false,
      ),
      searchWithImages: Boolean(
        desktop?.search &&
          !desktop.search.query.error &&
          !desktop.search.query.timeout &&
          desktop.search.state.renderedCards > 0 &&
          desktop.search.state.renderedCards <= MAX_RENDERED_CARDS &&
          desktop.search.state.loadedVisibleImages === desktop.search.state.visibleCards &&
          desktop.search.clearedState.visibleCards > 0,
      ),
      tableModeWithImages: Boolean(
        desktop?.table?.initial &&
          desktop.table.initial.grid === false &&
          desktop.table.initial.renderedCards > 0 &&
          desktop.table.initial.renderedCards <= MAX_RENDERED_CARDS &&
          desktop.table.initial.loadedVisibleImages === desktop.table.initial.visibleCards &&
          desktop.table.bottom.visibleCards > 0 &&
          desktop.table.bottom.loadedVisibleImages === desktop.table.bottom.visibleCards &&
          mobile?.table &&
          mobile.table.grid === false &&
          mobile.table.renderedCards > 0 &&
          mobile.table.renderedCards <= MAX_RENDERED_CARDS &&
          mobile.table.loadedVisibleImages === mobile.table.visibleCards,
      ),
      noPageErrors: pageErrors.length === 0,
      heapBounded: heapAfterAll <= 160 * 1024 * 1024,
    };

    results.budgets = {
      maxRenderedCards: MAX_RENDERED_CARDS,
      heapLimitBytes: 160 * 1024 * 1024,
      note:
        'Preliminary internal stress thresholds; measurements are environment-specific evidence, not universal guarantees. Image variants are synthetic and share a small generated image pool.',
    };
    results.checks = checks;
    results.summary = {
      maxRenderedCardsObserved: Math.max(
        ...allViewportStates.map((state) => state.renderedCards),
        ...resizeStates.map((state) => state.renderedCards),
      ),
      maxVisibleCardsObserved: Math.max(
        ...allViewportStates.map((state) => state.visibleCards),
        ...resizeStates.map((state) => state.visibleCards),
      ),
      maxActiveBlobUrlsObserved: Math.max(
        ...allViewportStates.map((state) => state.blobUrls.active),
        ...resizeStates.map((state) => state.blobUrls.active),
      ),
      maxTotalDomNodesObserved: Math.max(
        ...allViewportStates.map((state) => state.totalDomNodes),
        ...resizeStates.map((state) => state.totalDomNodes),
      ),
      maxScrollUpdateAndImageMs: Math.max(
        ...scrollSummaries.map((summary) => summary.maxMs),
      ),
      medianScrollUpdateAndImageMsByViewport: Object.fromEntries(
        viewports.map((viewport) => [viewport.label, viewport.scroll.summary.medianMs]),
      ),
      heapAfterAllBytes: heapAfterAll,
      heapAfterAllMb: Math.round((heapAfterAll / (1024 * 1024)) * 10) / 10,
    };

    writeFileSync(join(OUT_DIR, resultFile), JSON.stringify(results, null, 2));
    console.log(JSON.stringify({ checks, summary: results.summary, dataset: {
      seedMs: seeding.seedMs,
      poolMs: seeding.poolMs,
      pool: seeding.pool,
      counts: seeding.counts,
      originalBytesStored: seeding.originalBytesStored,
      thumbnailBytesStored: seeding.thumbnailBytesStored,
    }, viewports: viewports.map((viewport) => ({
      label: viewport.label,
      loadMs: viewport.loadMs,
      cards: viewport.state.renderedCards,
      visibleCards: viewport.state.visibleCards,
      scrollHeight: viewport.state.scrollHeight,
      scrollMedianMs: viewport.scroll.summary.medianMs,
      scrollMaxMs: viewport.scroll.summary.maxMs,
      blobActive: viewport.state.blobUrls.active,
      heapMb: Math.round((viewport.heapBytes.afterStress / (1024 * 1024)) * 10) / 10,
    })), pageErrors }, null, 2));

    const failed = Object.entries(checks).filter(([, value]) => !value);
    if (failed.length > 0) {
      throw new Error(`Image-heavy dashboard checks failed: ${failed.map(([key]) => key).join(', ')}`);
    }
  } finally {
    await brave.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
