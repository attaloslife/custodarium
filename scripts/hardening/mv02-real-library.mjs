/**
 * MV-02 real-library responsiveness harness on a disposable browser profile.
 *
 * Imports a local private `.custodarium` archive into a fresh temporary browser
 * profile (never into the user's normal profile and never into this repository),
 * then exercises the production dashboard and records aggregate counts, timings,
 * viewport/reflow results, interaction checks, heap/idle metrics and (on Windows)
 * whole-process-tree memory/CPU bounds. Private product data, names, folders,
 * URLs and screenshots are neither printed nor written to the results file.
 *
 * Usage (do not commit the archive or private library data):
 *   npm run build:brave
 *   node scripts/hardening/mv02-real-library.mjs --archive <local-export.custodarium>
 *   node scripts/hardening/mv02-real-library.mjs --archive <local-export.custodarium> --headed
 *
 * Second Chromium channel (Playwright/Chrome-for-Testing binary, not branded Chrome):
 *   npm run build
 *   CHROME_PATH=<chromium executable> node scripts/hardening/mv02-real-library.mjs \
 *     --browser chrome --archive <local-export.custodarium>
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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
const browserKind = argValue('--browser', 'brave');
if (!['brave', 'chrome'].includes(browserKind)) {
  throw new Error('Unsupported --browser (use brave or chrome)');
}
const archiveArg = argValue('--archive', process.env.CUSTODARIUM_MV02_ARCHIVE ?? '');
if (!archiveArg) {
  throw new Error(
    'Provide --archive <local .custodarium export>. The archive is imported into a disposable profile and is never committed.',
  );
}
const archivePath = resolve(archiveArg);
const archiveStat = statSync(archivePath);
const archiveBytes = readFileSync(archivePath);
const manifestZip = unzipSync(new Uint8Array(archiveBytes), {
  filter: (file) => file.name === 'manifest.json',
});
if (!manifestZip['manifest.json']) {
  throw new Error('Archive has no manifest.json');
}
const manifest = JSON.parse(strFromU8(manifestZip['manifest.json']));
const expected = manifest.contents ?? {};
if (!Number.isInteger(expected.products) || expected.products <= 0) {
  throw new Error('Archive manifest has no positive products count');
}

const browserPath = browserKind === 'chrome' ? CHROME_PATH : BRAVE_PATH;
const defaultExtensionDir =
  browserKind === 'chrome' ? resolve('dist/chrome-mv3') : EXTENSION_DIR;
const extensionDir = resolve(argValue('--extension-dir', defaultExtensionDir));
const headed = args.includes('--headed');
const modeSuffix = headed ? '-headed' : '';
const resultFile =
  browserKind === 'brave'
    ? `hardening-mv02-real-library${modeSuffix}-results.json`
    : `hardening-mv02-real-library-${browserKind}${modeSuffix}-results.json`;
const OUT_DIR = join(tmpdir(), 'custodarium-hardening-e2e');
mkdirSync(OUT_DIR, { recursive: true });

const MAX_RENDERED_CARDS = 100;
const HEAP_LIMIT_BYTES = 100 * 1024 * 1024;
const INITIAL_LOAD_TARGET_MS = 1000;
const IDLE_RENDERER_CPU_TARGET_PERCENT = 1;
const IDLE_SETTLE_MS = 3000;
const VIEWPORTS = [
  { label: 'desktop-1440', width: 1440, height: 900 },
  { label: 'desktop-1024', width: 1024, height: 768 },
  { label: 'breakpoint-820', width: 820, height: 700 },
  { label: 'reflow-640', width: 640, height: 800 },
  { label: 'mobile-320', width: 320, height: 640 },
];
const SCROLL_FRACTIONS = [0, 0.5, 1];

const round1 = (value) => Math.round(value * 10) / 10;
const mb = (bytes) => Math.round((bytes / (1024 * 1024)) * 10) / 10;
const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

async function waitFor(cdp, predicateExpression, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let lastValue;
  while (Date.now() < deadline) {
    lastValue = await evaluateJson(cdp, `Boolean(${predicateExpression})`);
    if (lastValue) return;
    await sleep(60);
  }
  throw new Error(`Timed out waiting for ${label}. Last=${lastValue}.`);
}

async function getHeapBytes(cdp) {
  try {
    await cdp.send('HeapProfiler.collectGarbage');
  } catch {
    // GC request is best-effort.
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
        const actualColumns = grid && virtual
          ? Math.max(1, getComputedStyle(virtual).gridTemplateColumns.trim().split(/\\s+/).length)
          : 1;
        const expectedColumns = grid && results
          ? Math.max(1, Math.floor((results.clientWidth + 14) / (238 + 14)))
          : 1;
        return {
          width: window.innerWidth,
          resultsWidth: results?.clientWidth ?? 0,
          cards: cards.length,
          columns: actualColumns,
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

async function pauseFrames(cdp) {
  await evaluateJson(
    cdp,
    `(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return true;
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
      if (!results) return { error: 'results missing' };
      const rr = results.getBoundingClientRect();
      const grid = Boolean(document.querySelector('.product-card'));
      const cardSelector = grid ? '.product-card' : '.product-table__row';
      const cards = Array.from(document.querySelectorAll(cardSelector));
      const virtual = document.querySelector('.virtual-window');
      const columns = grid && virtual
        ? Math.max(1, getComputedStyle(virtual).gridTemplateColumns.trim().split(/\\s+/).length)
        : 1;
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
      const placeholderVisible = visibleCards.filter(
        (card) => card.querySelector('.asset-placeholder'),
      ).length;
      const doc = document.documentElement;
      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        grid,
        table: !grid,
        columns,
        renderedCards: cards.length,
        visibleCards: visibleCards.length,
        loadedVisibleImages,
        failedVisibleImages,
        placeholderVisible,
        resultsWidth: results.clientWidth,
        resultsHeight: results.clientHeight,
        scrollTop: Math.round(results.scrollTop),
        scrollHeight: results.scrollHeight,
        maxScrollTop: Math.max(0, results.scrollHeight - results.clientHeight),
        documentScrollWidth: doc.scrollWidth,
        documentClientWidth: doc.clientWidth,
        horizontalDocumentOverflow: doc.scrollWidth > doc.clientWidth + 1,
        resultsHorizontalOverflow: results.scrollWidth > results.clientWidth + 1,
        loading: document.body.innerText.includes('Loading your local library'),
        totalDomNodes: document.querySelectorAll('*').length,
        activeBlobUrls: window.__mv02?.blobUrls?.active?.size ?? 0,
      };
    })()`,
  );
}

function parseProductCount(text) {
  const match = String(text ?? '').match(/(\d+)\s+products?\b/);
  return match ? Number(match[1]) : null;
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

async function readDbSummary(cdp) {
  return evaluateJson(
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
      const scanAssets = () => new Promise((resolve, reject) => {
        const tx = db.transaction('assets', 'readonly');
        const req = tx.objectStore('assets').openCursor();
        let totalBytes = 0;
        const mimeTypes = {};
        let blobBacked = 0;
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) {
            resolve({ totalBytes, mimeTypes, blobBacked });
            return;
          }
          const asset = cursor.value;
          totalBytes += asset.fileSize ?? asset.originalBlob?.size ?? 0;
          const mime = asset.mimeType ?? 'unknown';
          mimeTypes[mime] = (mimeTypes[mime] ?? 0) + 1;
          if (asset.originalBlob instanceof Blob) blobBacked += 1;
          cursor.continue();
        };
        req.onerror = () => reject(req.error);
      });
      const scanProductAssets = () => new Promise((resolve, reject) => {
        const tx = db.transaction('product_assets', 'readonly');
        const req = tx.objectStore('product_assets').openCursor();
        const types = {};
        let primaryImages = 0;
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) {
            resolve({ types, primaryImages });
            return;
          }
          const link = cursor.value;
          const type = link.type ?? 'unknown';
          types[type] = (types[type] ?? 0) + 1;
          if (link.type === 'image' && link.isPrimary) primaryImages += 1;
          cursor.continue();
        };
        req.onerror = () => reject(req.error);
      });
      const names = [
        'products',
        'assets',
        'product_assets',
        'thumbnails',
        'folders',
        'product_folders',
        'notes',
        'specifications',
        'tags',
        'product_tags',
        'product_links',
      ];
      const counts = {};
      for (const name of names) counts[name] = await countStore(name);
      const [assetStats, productAssetStats] = await Promise.all([
        scanAssets(),
        scanProductAssets(),
      ]);
      db.close();
      return {
        products: counts.products,
        assets: counts.assets,
        productAssets: counts.product_assets,
        thumbnails: counts.thumbnails,
        folders: counts.folders,
        productFolders: counts.product_folders,
        notes: counts.notes,
        specifications: counts.specifications,
        tags: counts.tags,
        productTags: counts.product_tags,
        productLinks: counts.product_links,
        assetBytes: assetStats.totalBytes,
        assetMimeTypes: assetStats.mimeTypes,
        blobBackedAssets: assetStats.blobBacked,
        productAssetTypes: productAssetStats.types,
        primaryImages: productAssetStats.primaryImages,
      };
    })()`,
  );
}

async function readFooterText(cdp) {
  return evaluateJson(cdp, `document.querySelector('.library__footer')?.innerText ?? ''`);
}

async function importArchive(cdp, filePath, expectedProducts) {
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
  await setArchiveInputFile(cdp, filePath);
  await waitFor(
    cdp,
    `(() => {
      const input = document.querySelector('.modal--archive input[type="file"]');
      const button = Array.from(document.querySelectorAll('.modal--archive button')).find(
        (entry) => entry.textContent.trim() === 'Import archive'
      );
      return Boolean(input?.files?.length === 1 && button && !button.disabled);
    })()`,
    'archive selected for merge import',
  );
  const started = Date.now();
  await clickArchiveButton(cdp, 'Import archive');
  await waitFor(
    cdp,
    `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent.includes('Merged archive:') ?? false`,
    'archive merge import result',
    180000,
  );
  const importMs = Date.now() - started;
  const importResult = await evaluateJson(
    cdp,
    `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent ?? ''`,
  );
  await waitFor(
    cdp,
    `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('All products'))?.querySelector('.sidebar__count')?.textContent === '${expectedProducts}'`,
    'sidebar count after archive import',
    60000,
  );
  await clickArchiveButton(cdp, 'Close');
  await waitFor(cdp, `!document.querySelector('.modal--archive')`, 'archive modal closed after import');
  await waitFor(
    cdp,
    `document.querySelector('.library__footer')?.innerText.includes('Local library:') ?? false`,
    'storage footer after import',
  );
  return { importMs, importResult };
}

async function installFreshLoadInstrumentation(cdp, expectedProducts) {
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
      const state = {
        start: performance.now(),
        countAt: null,
        gridAt: null,
        footerAt: null,
        imageAt: null,
        blobUrls,
      };
      window.__mv02 = state;
      const countNeedle = String(${expectedProducts}) + ' product';
      const timer = setInterval(() => {
        const countText = document.querySelector('.library__count')?.textContent ?? '';
        if (!state.countAt && countText.includes(countNeedle)) state.countAt = performance.now();
        if (
          !state.gridAt &&
          state.countAt &&
          document.querySelectorAll('.product-card, .product-table__row').length > 0
        ) {
          state.gridAt = performance.now();
        }
        if (
          !state.footerAt &&
          document.querySelector('.library__footer')?.innerText.includes('Local library:')
        ) {
          state.footerAt = performance.now();
        }
        if (!state.imageAt && state.gridAt) {
          const image = document.querySelector('.product-card img, .product-table__row img');
          if (image && image.complete && image.naturalWidth > 0) {
            state.imageAt = performance.now();
          }
        }
        if (state.countAt && state.gridAt && state.footerAt && state.imageAt) {
          clearInterval(timer);
        }
      }, 10);
    })();`,
  });
}

async function measureFreshLoad(cdp) {
  await applyViewport(cdp, 1440, 900);
  const wallStarted = Date.now();
  const loaded = cdp.waitForEvent('Page.loadEventFired', 30000).catch(() => undefined);
  await cdp.send('Page.reload');
  await loaded;
  await waitFor(
    cdp,
    `window.__mv02 &&
      window.__mv02.countAt !== null &&
      window.__mv02.gridAt !== null &&
      window.__mv02.footerAt !== null &&
      window.__mv02.imageAt !== null`,
    'fresh dashboard ready',
    60000,
  );
  await waitForVirtualWindow(cdp, 1440);
  const visible = await waitForVisibleImages(cdp);
  const wallReloadMs = Date.now() - wallStarted;
  const timings = await evaluateJson(
    cdp,
    `(() => {
      const state = window.__mv02;
      return {
        start: state.start,
        countAt: state.countAt,
        gridAt: state.gridAt,
        footerAt: state.footerAt,
        imageAt: state.imageAt,
        now: performance.now(),
        blobUrls: {
          created: state.blobUrls.created,
          revoked: state.blobUrls.revoked,
          active: state.blobUrls.active.size,
        },
      };
    })()`,
  );
  return {
    wallReloadMs,
    countReadyMs: round1(timings.countAt - timings.start),
    firstUsableGridMs: round1(timings.gridAt - timings.start),
    footerReadyMs: round1(timings.footerAt - timings.start),
    firstImageMs: round1(timings.imageAt - timings.start),
    allVisibleImagesMs: round1(timings.now - timings.start),
    blobUrlsAtReady: timings.blobUrls,
    visibleImages: visible,
    state: await collectState(cdp),
  };
}

async function scrollToFraction(cdp, fraction) {
  const started = Date.now();
  const target = await evaluateJson(
    cdp,
    `(async () => {
      const results = document.querySelector('.products-view__results');
      const max = Math.max(0, results.scrollHeight - results.clientHeight);
      const target = Math.round(max * ${fraction});
      results.scrollTop = target;
      results.dispatchEvent(new Event('scroll', { bubbles: true }));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return { target, actual: Math.round(results.scrollTop), max };
    })()`,
  );
  await waitForVisibleImages(cdp);
  const state = await collectState(cdp);
  return {
    fraction,
    target: target.target,
    actual: target.actual,
    maxScrollTop: target.max,
    elapsedMs: Date.now() - started,
    ...state,
  };
}

async function measureViewportSweep(cdp) {
  const viewports = [];
  for (const viewport of VIEWPORTS) {
    await applyViewport(cdp, viewport.width, viewport.height);
    await waitForVirtualWindow(cdp, viewport.width);
    await waitForVisibleImages(cdp);
    const state = await collectState(cdp);
    const scrollStates = [];
    for (const fraction of SCROLL_FRACTIONS) {
      scrollStates.push(await scrollToFraction(cdp, fraction));
    }
    await evaluateJson(
      cdp,
      `(async () => {
        const results = document.querySelector('.products-view__results');
        results.scrollTop = 0;
        results.dispatchEvent(new Event('scroll', { bubbles: true }));
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return true;
      })()`,
    );
    await waitForVisibleImages(cdp);
    viewports.push({
      ...viewport,
      state,
      scrollStates,
    });
  }
  return viewports;
}

async function measureSearch(cdp, totalProducts) {
  const query = await evaluateJson(
    cdp,
    `new Promise((resolve) => {
      const input = document.querySelector('#library-search');
      if (!input) {
        resolve({ error: 'search input missing' });
        return;
      }
      const names = Array.from(document.querySelectorAll('.product-card__name'))
        .slice(0, 30)
        .map((entry) => entry.textContent ?? '');
      const tokens = [];
      for (const name of names) {
        for (const token of name.split(/[^\\p{L}\\p{N}]+/u)) {
          if (token.length >= 4) tokens.push(token);
        }
      }
      const tokenCounts = new Map();
      for (const token of tokens) {
        const key = token.toLowerCase();
        tokenCounts.set(key, (tokenCounts.get(key) ?? 0) + 1);
      }
      const uniqueTokens = tokens.filter(
        (token) => tokenCounts.get(token.toLowerCase()) === 1,
      );
      const query =
        uniqueTokens.sort((a, b) => b.length - a.length)[0] ||
        tokens.sort((a, b) => b.length - a.length)[0] ||
        (names[0] ?? '').trim() ||
        'a';
      const beforeText = document.querySelector('.library__count')?.textContent ?? '';
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const started = performance.now();
      setter.call(input, query);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const check = () => {
        const countText = document.querySelector('.library__count')?.textContent ?? '';
        const elapsed = performance.now() - started;
        if (countText !== beforeText && /products?\\b/.test(countText)) {
          requestAnimationFrame(() =>
            requestAnimationFrame(() =>
              resolve({
                ms: Math.round((performance.now() - started) * 10) / 10,
                queryLength: query.length,
                beforeText,
                matchedCountText: countText,
                changed: true,
              }),
            ),
          );
          return;
        }
        if (elapsed > 15000) {
          resolve({
            timeout: true,
            ms: Math.round(elapsed * 10) / 10,
            queryLength: query.length,
            beforeText,
            matchedCountText: countText,
            changed: false,
          });
          return;
        }
        requestAnimationFrame(check);
      };
      check();
    })`,
  );
  await waitForVisibleImages(cdp);
  const state = await collectState(cdp);
  const matchedCount = parseProductCount(query.matchedCountText);
  const clearStarted = Date.now();
  await evaluateJson(
    cdp,
    `(() => {
      const input = document.querySelector('#library-search');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
  await waitFor(
    cdp,
    `document.querySelector('.library__count')?.textContent.includes('${totalProducts} product')`,
    'cleared real-library search',
  );
  await waitForVirtualWindow(cdp, 1440);
  await waitForVisibleImages(cdp);
  const clearMs = Date.now() - clearStarted;
  const clearedState = await collectState(cdp);
  return { query, matchedCount, state, clearMs, clearedState };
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

async function measureTableDesktop(cdp) {
  const initial = await switchViewMode(cdp, 'table', 1440);
  const bottom = await scrollToFraction(cdp, 1);
  const gridAfter = await switchViewMode(cdp, 'grid', 1440);
  return { initial, bottom, gridAfter };
}

async function measureTableMobile(cdp) {
  await applyViewport(cdp, 320, 640);
  await waitForVirtualWindow(cdp, 320);
  await waitForVisibleImages(cdp);
  const table = await switchViewMode(cdp, 'table', 320);
  const grid = await switchViewMode(cdp, 'grid', 320);
  await applyViewport(cdp, 1440, 900);
  await waitForVirtualWindow(cdp, 1440);
  await waitForVisibleImages(cdp);
  return { table, grid };
}

async function measureDetailLightbox(cdp) {
  const started = Date.now();
  await evaluateJson(
    cdp,
    `(() => {
      const card = Array.from(document.querySelectorAll('.product-card')).find((entry) =>
        entry.querySelector('img'),
      );
      const button = card?.querySelector('.product-card__button');
      if (!button) throw new Error('No visible product card button with an image');
      button.click();
      return true;
    })()`,
  );
  await waitFor(cdp, `Boolean(document.querySelector('.detail-overlay .detail-panel'))`, 'product detail panel');
  const openMs = Date.now() - started;
  const hasThumbButton = await evaluateJson(
    cdp,
    `Boolean(document.querySelector('.detail-panel__thumb--button'))`,
  );
  let lightbox = {
    tested: false,
    opened: false,
    imageLoaded: false,
    naturalWidth: 0,
    naturalHeight: 0,
    openMs: null,
    error: null,
  };
  if (hasThumbButton) {
    const lightboxStarted = Date.now();
    await sleep(100);
    let lightboxAttempts = 0;
    let lightboxOpened = false;
    while (lightboxAttempts < 3 && !lightboxOpened) {
      lightboxAttempts += 1;
      await evaluateJson(
        cdp,
        `(() => {
          const button = document.querySelector('.detail-panel__thumb--button');
          if (!button) throw new Error('Detail header lightbox button missing');
          button.click();
          return true;
        })()`,
      );
      const deadline = Date.now() + 2000;
      while (Date.now() < deadline) {
        lightboxOpened = await evaluateJson(
          cdp,
          `Boolean(document.querySelector('.detail-lightbox'))`,
        );
        if (lightboxOpened) break;
        await sleep(50);
      }
    }
    if (!lightboxOpened) {
      throw new Error(`Detail lightbox did not open after ${lightboxAttempts} click attempts`);
    }
    const lightboxOpenMs = Date.now() - lightboxStarted;
    const deadline = Date.now() + 15000;
    let imageState = null;
    while (Date.now() < deadline) {
      imageState = await evaluateJson(
        cdp,
        `(() => {
          const image = document.querySelector('.detail-lightbox__image');
          const placeholder = document.querySelector('.detail-lightbox .asset-placeholder');
          if (!image || image.tagName !== 'IMG') {
            return { tag: image?.tagName ?? null, placeholder: Boolean(placeholder) };
          }
          return {
            tag: 'IMG',
            complete: image.complete,
            naturalWidth: image.naturalWidth,
            naturalHeight: image.naturalHeight,
          };
        })()`,
      );
      if (
        imageState.tag === 'IMG' &&
        imageState.complete &&
        imageState.naturalWidth > 0
      ) {
        break;
      }
      await sleep(50);
    }
    lightbox = {
      tested: true,
      opened: true,
      openMs: lightboxOpenMs,
      imageLoaded: Boolean(
        imageState?.tag === 'IMG' &&
          imageState.complete &&
          imageState.naturalWidth > 0,
      ),
      naturalWidth: imageState?.naturalWidth ?? 0,
      naturalHeight: imageState?.naturalHeight ?? 0,
      error: null,
    };
    await evaluateJson(
      cdp,
      `(() => {
        const button = document.querySelector('.detail-lightbox__close');
        if (!button) throw new Error('Lightbox close button missing');
        button.click();
        return true;
      })()`,
    );
    await waitFor(cdp, `!document.querySelector('.detail-lightbox')`, 'detail lightbox closed');
  }
  const closeStarted = Date.now();
  await evaluateJson(
    cdp,
    `(() => {
      const button = document.querySelector('.detail-panel__close');
      if (!button) throw new Error('Detail close button missing');
      button.click();
      return true;
    })()`,
  );
  await waitFor(cdp, `!document.querySelector('.detail-overlay')`, 'detail panel closed');
  const closeMs = Date.now() - closeStarted;
  await waitForVisibleImages(cdp);
  return { openMs, closeMs, hasThumbButton, lightbox };
}

async function measureFolderSwitch(cdp, totalProducts) {
  const target = await evaluateJson(
    cdp,
    `(() => {
      const buttons = Array.from(document.querySelectorAll('.sidebar__folder-button'));
      if (buttons.length === 0) return { exists: false };
      const chosen =
        buttons.find((button) => Number(button.querySelector('.sidebar__count')?.textContent ?? 0) > 0) ||
        buttons[0];
      const count = Number(chosen.querySelector('.sidebar__count')?.textContent ?? 0);
      const started = performance.now();
      chosen.click();
      return { exists: true, count, beforeTitle: document.querySelector('.library__title')?.textContent ?? '' };
    })()`,
  );
  if (!target.exists) {
    return { tested: false, exists: false, works: true };
  }
  await waitFor(
    cdp,
    `document.querySelector('.library__title')?.textContent !== 'All products'`,
    'folder view opened',
  );
  await waitForVirtualWindow(cdp, 1440).catch(() => undefined);
  if (target.count > 0) {
    await waitForVisibleImages(cdp);
  }
  const state = await collectState(cdp).catch(() => ({ error: 'empty folder view' }));
  const viewCountText = await evaluateJson(
    cdp,
    `document.querySelector('.library__count')?.textContent ?? ''`,
  );
  const returnStarted = Date.now();
  await evaluateJson(
    cdp,
    `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('All products')).click()`,
  );
  await waitFor(
    cdp,
    `document.querySelector('.library__title')?.textContent === 'All products' && document.querySelector('.library__count')?.textContent.includes('${totalProducts} product')`,
    'returned to all products after folder switch',
  );
  await waitForVirtualWindow(cdp, 1440);
  await waitForVisibleImages(cdp);
  const returnMs = Date.now() - returnStarted;
  const returnState = await collectState(cdp);
  const works =
    viewCountText.includes(String(target.count)) &&
    (target.count === 0 ||
      (state.renderedCards > 0 &&
        state.renderedCards <= MAX_RENDERED_CARDS &&
        state.failedVisibleImages === 0 &&
        state.loadedVisibleImages === state.visibleCards &&
        state.horizontalDocumentOverflow === false)) &&
    returnState.visibleCards > 0 &&
    returnState.horizontalDocumentOverflow === false;
  return {
    tested: true,
    exists: true,
    folderCount: await evaluateJson(
      cdp,
      `document.querySelectorAll('.sidebar__folder-button').length`,
    ),
    productCountInFolder: target.count,
    viewCountText,
    state,
    returnMs,
    returnState,
    works,
  };
}

async function waitForCompareImages(cdp, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await evaluateJson(
      cdp,
      `(() => {
        const products = Array.from(document.querySelectorAll('.compare-product'));
        const images = products.map((product) => product.querySelector('img'));
        const placeholders = products.filter((product) =>
          product.querySelector('.asset-placeholder'),
        ).length;
        const loaded = images.filter(
          (image) => image && image.complete && image.naturalWidth > 0,
        ).length;
        const broken = images.filter(
          (image) => image && image.complete && image.naturalWidth === 0,
        ).length;
        return {
          products: products.length,
          loaded,
          broken,
          placeholders,
          ready: products.length >= 2 && placeholders === 0 && loaded === products.length,
        };
      })()`,
    );
    if (last.ready) return last;
    if (last.broken > 0) throw new Error(`Compare image failed: ${JSON.stringify(last)}`);
    await sleep(50);
  }
  throw new Error(`Timed out waiting for compare images: ${JSON.stringify(last)}`);
}

async function measureCompare(cdp) {
  const start = Date.now();
  await evaluateJson(
    cdp,
    `(() => {
      const boxes = Array.from(document.querySelectorAll('.product-card input[type="checkbox"]'));
      if (boxes.length < 2) throw new Error('Need at least two rendered product cards to compare');
      boxes[0].click();
      boxes[1].click();
      return true;
    })()`,
  );
  await waitFor(
    cdp,
    `Boolean(document.querySelector('.bulk-bar')) && document.querySelector('.bulk-bar__count')?.textContent.includes('2 selected')`,
    'two products selected for compare',
  );
  await waitFor(
    cdp,
    `(() => {
      const button = Array.from(document.querySelectorAll('.bulk-bar button')).find((entry) =>
        entry.textContent.trim().startsWith('Compare'),
      );
      return Boolean(button && !button.disabled);
    })()`,
    'compare button enabled',
  );
  const openStarted = Date.now();
  await evaluateJson(
    cdp,
    `(() => {
      const button = Array.from(document.querySelectorAll('.bulk-bar button')).find((entry) =>
        entry.textContent.trim().startsWith('Compare'),
      );
      if (!button) throw new Error('Compare button missing');
      button.click();
      return true;
    })()`,
  );
  await waitFor(cdp, `Boolean(document.querySelector('.modal--compare'))`, 'compare modal open');
  const openMs = Date.now() - openStarted;
  const images = await waitForCompareImages(cdp);
  const closeStarted = Date.now();
  await evaluateJson(
    cdp,
    `(() => {
      const modal = document.querySelector('.modal--compare');
      const button = Array.from(modal.querySelectorAll('button')).find(
        (entry) => entry.textContent.trim() === 'Close',
      );
      if (!button) throw new Error('Compare close button missing');
      button.click();
      return true;
    })()`,
  );
  await waitFor(cdp, `!document.querySelector('.modal--compare')`, 'compare modal closed');
  const closeMs = Date.now() - closeStarted;
  await evaluateJson(
    cdp,
    `Array.from(document.querySelectorAll('.sidebar__item')).find((el) => el.textContent.includes('All products')).click()`,
  );
  await waitFor(cdp, `!document.querySelector('.bulk-bar')`, 'compare selection cleared');
  await waitForVisibleImages(cdp);
  const totalMs = Date.now() - start;
  return {
    openMs,
    closeMs,
    totalMs,
    compareProducts: images.products,
    loadedImages: images.loaded,
    brokenImages: images.broken,
    works: images.products >= 2 && images.loaded === images.products && images.broken === 0,
  };
}

async function measureArchiveModal(cdp) {
  const openStarted = Date.now();
  await evaluateJson(
    cdp,
    `(() => {
      const button = document.querySelector('.library__archive-button');
      if (!button) throw new Error('Archives button missing');
      button.click();
      return true;
    })()`,
  );
  await waitFor(cdp, `Boolean(document.querySelector('.modal--archive'))`, 'archive modal reopened');
  const openMs = Date.now() - openStarted;
  const closeStarted = Date.now();
  await clickArchiveButton(cdp, 'Close');
  await waitFor(cdp, `!document.querySelector('.modal--archive')`, 'archive modal closed again');
  const closeMs = Date.now() - closeStarted;
  return { openMs, closeMs, works: true };
}

async function measureResizeSweep(cdp) {
  await applyViewport(cdp, 1440, 900);
  await waitForVirtualWindow(cdp, 1440);
  await waitForVisibleImages(cdp);
  await scrollToFraction(cdp, 0.5);
  const sequence = [
    [1024, 768],
    [820, 700],
    [640, 800],
    [320, 640],
    [640, 800],
    [820, 700],
    [1440, 900],
  ];
  const checkpoints = [];
  for (const [width, height] of sequence) {
    const started = Date.now();
    await applyViewport(cdp, width, height);
    await waitForVirtualWindow(cdp, width);
    await waitForVisibleImages(cdp);
    await pauseFrames(cdp);
    const state = await collectState(cdp);
    checkpoints.push({
      requestedWidth: width,
      requestedHeight: height,
      elapsedMs: Date.now() - started,
      ...state,
    });
  }
  return checkpoints;
}

async function measureIdle(cdp, browserHandle) {
  await applyViewport(cdp, 1440, 900);
  await waitForVirtualWindow(cdp, 1440);
  await waitForVisibleImages(cdp);
  await evaluateJson(
    cdp,
    `(async () => {
      const results = document.querySelector('.products-view__results');
      results.scrollTop = 0;
      results.dispatchEvent(new Event('scroll', { bubbles: true }));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return true;
    })()`,
  );
  await waitForVisibleImages(cdp);
  await sleep(IDLE_SETTLE_MS);
  const heapBeforeIdleBytes = await getHeapBytes(cdp);
  await cdp.send('Performance.enable').catch(() => undefined);
  const beforeMetrics = await cdp.send('Performance.getMetrics');
  const sampleMs = 5000;
  await sleep(sampleMs);
  const afterMetrics = await cdp.send('Performance.getMetrics');
  const heapAfterIdleBytes = await getHeapBytes(cdp);
  const toMap = (result) =>
    Object.fromEntries(result.metrics.map((entry) => [entry.name, entry.value]));
  const before = toMap(beforeMetrics);
  const after = toMap(afterMetrics);
  const delta = (name) => (after[name] ?? 0) - (before[name] ?? 0);
  const taskDurationDelta = delta('TaskDuration');
  const metrics = {
    taskDurationDeltaSeconds: Math.round(taskDurationDelta * 1000) / 1000,
    scriptDurationDeltaSeconds: Math.round(delta('ScriptDuration') * 1000) / 1000,
    layoutDurationDeltaSeconds: Math.round(delta('LayoutDuration') * 1000) / 1000,
    estimatedCpuPercentOfOneCore:
      Math.round(((taskDurationDelta / (sampleMs / 1000)) * 100) * 1000) / 1000,
  };
  let processTree = null;
  if (process.platform === 'win32') {
    try {
      const measureScript = resolve('scripts/feasibility/measure-idle.ps1');
      const output = execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          measureScript,
          '-RootPid',
          String(browserHandle.child.pid),
          '-ProfileDir',
          browserHandle.profileDir,
          '-Seconds',
          '5',
        ],
        { encoding: 'utf8', timeout: 60000 },
      );
      const parsed = JSON.parse(output);
      processTree = {
        bound: 'whole browser process tree for this disposable profile',
        processCount: parsed.processCount,
        processTypes: parsed.processTypes,
        sampleSeconds: parsed.sampleSeconds,
        cpuSecondsDelta: parsed.cpuSecondsDelta,
        cpuPercentOfOneCore: parsed.cpuPercentOfOneCore,
        workingSetMb: parsed.workingSetMb,
        privateMemoryMb: parsed.privateMemoryMb,
        establishedNetworkConnections: parsed.establishedNetworkConnections,
      };
    } catch (error) {
      processTree = { error: String(error?.message ?? error) };
    }
  }
  return {
    settleWaitMs: IDLE_SETTLE_MS,
    sampleMs,
    heapBeforeIdleBytes,
    heapAfterIdleBytes,
    heapDeltaBytes: heapAfterIdleBytes - heapBeforeIdleBytes,
    heapAfterIdleMb: mb(heapAfterIdleBytes),
    rendererMetrics: metrics,
    processTree,
    note: 'Renderer metrics are CDP Performance counters for the dashboard renderer over the idle sample window; processTree is the whole browser process tree sampled on Windows by measure-idle.ps1 (includes browser UI, GPU/network/utility/renderer processes and DevTools/CDP transport for this disposable profile). Whole-tree CPU/connections therefore include browser-level noise and are recorded as a bound, not extension-only attribution.',
  };
}

function stateHealthyForImages(state) {
  return (
    Boolean(state) &&
    !state.error &&
    state.renderedCards > 0 &&
    state.renderedCards <= MAX_RENDERED_CARDS &&
    state.visibleCards > 0 &&
    state.failedVisibleImages === 0 &&
    state.loadedVisibleImages === state.visibleCards &&
    state.placeholderVisible === 0 &&
    state.horizontalDocumentOverflow === false &&
    state.loading === false
  );
}

async function main() {
  const browserHandle = await launchBrave({
    port: browserKind === 'chrome' ? 9391 : 9390,
    headless: !headed,
    browserPath,
    extensionDir,
    extraArgs: headed
      ? [
          '--window-size=1440,900',
          '--disable-backgrounding-occluded-windows',
          '--disable-renderer-backgrounding',
          '--disable-background-timer-throttling',
          '--disable-features=CalculateNativeWinOcclusion',
        ]
      : [],
  });
  try {
    const version = await browserCommand(browserHandle.port, 'Browser.getVersion');
    const extensionId = await discoverExtensionId(browserHandle.port);
    const cdp = await connectToPage(browserHandle.port);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Log.enable').catch(() => undefined);
    if (headed) {
      await cdp.send('Page.bringToFront').catch(() => undefined);
    }
    const pageErrors = [];
    cdp.on('Runtime.exceptionThrown', (params) => {
      pageErrors.push(
        params.exceptionDetails?.exception?.description ??
          params.exceptionDetails?.text ??
          'exception',
      );
    });
    cdp.on('Log.entryAdded', (params) => {
      if (params.entry.level === 'error') pageErrors.push(params.entry.text);
    });

    await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
    await waitFor(
      cdp,
      `document.body.innerText.includes('Your product library is empty')`,
      'empty disposable dashboard',
    );

    const importResult = await importArchive(cdp, archivePath, expected.products);
    const dbSummary = await readDbSummary(cdp);
    const footerText = await readFooterText(cdp);

    await installFreshLoadInstrumentation(cdp, expected.products);
    const freshLoad = await measureFreshLoad(cdp);
    const viewportSweep = await measureViewportSweep(cdp);

    await applyViewport(cdp, 1440, 900);
    await waitForVirtualWindow(cdp, 1440);
    await waitForVisibleImages(cdp);
    const search = await measureSearch(cdp, expected.products);
    const tableDesktop = await measureTableDesktop(cdp);
    const detailLightbox = await measureDetailLightbox(cdp);
    const folderSwitch = await measureFolderSwitch(cdp, expected.products);
    const compare = await measureCompare(cdp);
    const archiveModal = await measureArchiveModal(cdp);
    const tableMobile = await measureTableMobile(cdp);
    const resizeSweep = await measureResizeSweep(cdp);
    const idle = await measureIdle(cdp, browserHandle);

    const viewportStates = viewportSweep.flatMap((viewport) => [
      viewport.state,
      ...viewport.scrollStates,
    ]);
    const allGridStates = [
      freshLoad.state,
      ...viewportStates,
      ...resizeSweep,
      search.state,
      search.clearedState,
      folderSwitch.state,
      folderSwitch.returnState,
      tableDesktop.gridAfter,
      tableMobile.grid,
    ].filter((state) => state && !state.error);

    const manifestPairs = [
      ['products', 'products'],
      ['assets', 'assets'],
      ['productAssets', 'productAssets'],
      ['folders', 'folders'],
      ['productFolders', 'productFolders'],
      ['notes', 'notes'],
      ['specifications', 'specifications'],
      ['productLinks', 'productLinks'],
      ['tags', 'tags'],
      ['productTags', 'productTags'],
    ];
    const countMismatches = manifestPairs
      .filter(([dbKey, manifestKey]) => {
        if (expected[manifestKey] === undefined) return false;
        return dbSummary[dbKey] !== expected[manifestKey];
      })
      .map(([dbKey, manifestKey]) => ({
        key: manifestKey,
        expected: expected[manifestKey],
        actual: dbSummary[dbKey],
      }));

    const linkedLabel = plural(expected.productAssets ?? dbSummary.productAssets, 'linked file');
    const uniqueLabel = plural(expected.assets ?? dbSummary.assets, 'unique file');
    const footerCountsMatch =
      footerText.includes('Local library:') &&
      footerText.includes(linkedLabel) &&
      footerText.includes(uniqueLabel);

    const scrollStatesHealthy = viewportSweep.every((viewport) =>
      [viewport.state, ...viewport.scrollStates].every(stateHealthyForImages),
    );
    const scrollPositionsOk = viewportSweep.every((viewport) => {
      const top = viewport.scrollStates.find((state) => state.fraction === 0);
      const middle = viewport.scrollStates.find((state) => state.fraction === 0.5);
      const bottom = viewport.scrollStates.find((state) => state.fraction === 1);
      return (
        top &&
        middle &&
        bottom &&
        top.maxScrollTop > 0 &&
        Math.abs(top.actual - top.target) <= 2 &&
        Math.abs(middle.actual - middle.target) <= 2 &&
        Math.abs(bottom.actual - bottom.target) <= 2 &&
        bottom.actual === bottom.maxScrollTop
      );
    });
    const resizeHealthy = resizeSweep.every(stateHealthyForImages) &&
      resizeSweep.every((state) => state.horizontalDocumentOverflow === false);
    const scrollSummaries = viewportSweep.map((viewport) => ({
      label: viewport.label,
      maxRenderedCards: Math.max(
        viewport.state.renderedCards,
        ...viewport.scrollStates.map((state) => state.renderedCards),
      ),
      maxVisibleCards: Math.max(
        viewport.state.visibleCards,
        ...viewport.scrollStates.map((state) => state.visibleCards),
      ),
      maxScrollUpdateAndImageMs: Math.max(
        ...viewport.scrollStates.map((state) => state.elapsedMs),
      ),
      medianScrollUpdateAndImageMs: (() => {
        const values = viewport.scrollStates
          .map((state) => state.elapsedMs)
          .sort((a, b) => a - b);
        return values.length % 2 === 1
          ? values[Math.floor(values.length / 2)]
          : Math.round((values[values.length / 2 - 1] + values[values.length / 2]) / 2);
      })(),
      maxActiveBlobUrls: Math.max(
        viewport.state.activeBlobUrls,
        ...viewport.scrollStates.map((state) => state.activeBlobUrls),
      ),
      allHealthy: [viewport.state, ...viewport.scrollStates].every(stateHealthyForImages),
    }));
    const maxActiveBlobUrlsObserved = Math.max(
      ...allGridStates.map((state) => state.activeBlobUrls),
    );
    const maxRenderedCardsObserved = Math.max(
      ...allGridStates.map((state) => state.renderedCards),
      ...viewportStates.map((state) => state.renderedCards),
      tableDesktop.initial.renderedCards,
      tableDesktop.bottom.renderedCards,
      tableMobile.table.renderedCards,
    );
    const maxVisibleCardsObserved = Math.max(
      ...allGridStates.map((state) => state.visibleCards),
      ...viewportStates.map((state) => state.visibleCards),
      tableDesktop.initial.visibleCards,
      tableDesktop.bottom.visibleCards,
      tableMobile.table.visibleCards,
    );

    const searchWorks =
      !search.query.error &&
      !search.query.timeout &&
      search.query.changed === true &&
      search.matchedCount !== null &&
      search.matchedCount >= 1 &&
      stateHealthyForImages(search.state) &&
      search.clearedState.visibleCards > 0 &&
      search.clearedState.loadedVisibleImages === search.clearedState.visibleCards &&
      search.clearedState.horizontalDocumentOverflow === false;
    const tableDesktopWorks =
      tableDesktop.initial.table === true &&
      tableDesktop.initial.renderedCards > 0 &&
      tableDesktop.initial.renderedCards <= MAX_RENDERED_CARDS &&
      tableDesktop.initial.failedVisibleImages === 0 &&
      tableDesktop.initial.loadedVisibleImages === tableDesktop.initial.visibleCards &&
      tableDesktop.initial.placeholderVisible === 0 &&
      tableDesktop.initial.horizontalDocumentOverflow === false &&
      tableDesktop.bottom.table === true &&
      tableDesktop.bottom.failedVisibleImages === 0 &&
      tableDesktop.bottom.loadedVisibleImages === tableDesktop.bottom.visibleCards &&
      tableDesktop.bottom.horizontalDocumentOverflow === false &&
      stateHealthyForImages(tableDesktop.gridAfter);
    const tableMobileWorks =
      tableMobile.table.innerWidth === 320 &&
      tableMobile.table.table === true &&
      tableMobile.table.renderedCards > 0 &&
      tableMobile.table.renderedCards <= MAX_RENDERED_CARDS &&
      tableMobile.table.failedVisibleImages === 0 &&
      tableMobile.table.loadedVisibleImages === tableMobile.table.visibleCards &&
      tableMobile.table.placeholderVisible === 0 &&
      tableMobile.table.horizontalDocumentOverflow === false &&
      stateHealthyForImages(tableMobile.grid);
    const detailLightboxWorks =
      detailLightbox.openMs >= 0 &&
      detailLightbox.lightbox.tested &&
      detailLightbox.lightbox.opened &&
      detailLightbox.lightbox.imageLoaded &&
      detailLightbox.lightbox.naturalWidth > 0;
    const folderSwitchWorks = folderSwitch.tested ? folderSwitch.works : true;
    const archiveModalWorks = archiveModal.works;
    const checks = {
      importCountsMatchManifest: countMismatches.length === 0,
      footerCountsMatch,
      freshLoadRendered:
        freshLoad.firstUsableGridMs > 0 &&
        freshLoad.visibleImages.visible > 0 &&
        freshLoad.visibleImages.loaded === freshLoad.visibleImages.visible &&
        freshLoad.visibleImages.failed === 0 &&
        stateHealthyForImages(freshLoad.state),
      freshLoadWithinInitialTarget:
        freshLoad.firstUsableGridMs <= INITIAL_LOAD_TARGET_MS,
      allViewportScrollStatesHealthy: scrollStatesHealthy,
      scrollPositionsOk,
      responsiveResizeAcross820Healthy: resizeHealthy,
      searchWorks,
      tableDesktopWorks,
      tableMobileWorks,
      detailLightboxWorks,
      folderSwitchWorks,
      compareWorks: compare.works,
      archiveModalWorks,
      noPageErrors: pageErrors.length === 0,
      noHorizontalDocumentOverflowAnywhere: allGridStates.every(
        (state) => state.horizontalDocumentOverflow === false,
      ) && tableDesktop.initial.horizontalDocumentOverflow === false &&
        tableDesktop.bottom.horizontalDocumentOverflow === false &&
        tableMobile.table.horizontalDocumentOverflow === false &&
        resizeSweep.every((state) => state.horizontalDocumentOverflow === false),
      blobObjectUrlsBounded: scrollSummaries.every(
        (summary) => summary.maxActiveBlobUrls <= summary.maxRenderedCards + 8,
      ),
      heapAfterIdleWithinLimit: idle.heapAfterIdleBytes <= HEAP_LIMIT_BYTES,
      idleRendererCpuNearZero:
        idle.rendererMetrics.estimatedCpuPercentOfOneCore <=
        IDLE_RENDERER_CPU_TARGET_PERCENT,
    };
    const failedChecks = Object.entries(checks)
      .filter(([, value]) => !value)
      .map(([key]) => key);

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
        browser: browserKind,
        headed,
        browserProduct: version.product,
        browserUserAgent: version.userAgent,
        note:
          'Production MV3 build in a disposable profile; private local .custodarium archive imported locally then deleted with the profile. Results contain aggregate counts/timings only.',
      },
      dataset: {
        archiveBytes: archiveStat.size,
        manifestContents: expected,
        import: importResult,
        dbSummary,
        footerText,
      },
      freshLoad,
      viewportSweep,
      scrollSummaries,
      search,
      tableDesktop,
      tableMobile,
      detailLightbox,
      folderSwitch,
      compare,
      archiveModal,
      responsiveResizeSweep: resizeSweep,
      idle,
      summary: {
        firstUsableGridMs: freshLoad.firstUsableGridMs,
        firstImageMs: freshLoad.firstImageMs,
        footerReadyMs: freshLoad.footerReadyMs,
        allVisibleImagesMs: freshLoad.allVisibleImagesMs,
        wallReloadMs: freshLoad.wallReloadMs,
        withinInitialDashboardTargetMs: freshLoad.firstUsableGridMs <= INITIAL_LOAD_TARGET_MS,
        searchMs: search.query.ms,
        searchMatchedCount: search.matchedCount,
        searchClearMs: search.clearMs,
        detailOpenMs: detailLightbox.openMs,
        lightboxOpenMs: detailLightbox.lightbox.openMs,
        compareOpenMs: compare.openMs,
        folderCount: folderSwitch.folderCount ?? 0,
        folderSwitchReturnMs: folderSwitch.returnMs ?? null,
        maxRenderedCardsObserved,
        maxVisibleCardsObserved,
        maxActiveBlobUrlsObserved,
        heapAfterIdleMb: idle.heapAfterIdleMb,
        idleRendererEstimatedCpuPercentOfOneCore:
          idle.rendererMetrics.estimatedCpuPercentOfOneCore,
        idleProcessTree: idle.processTree,
        failedChecks,
      },
      budgets: {
        initialDashboardTargetMs: INITIAL_LOAD_TARGET_MS,
        maxRenderedCards: MAX_RENDERED_CARDS,
        heapLimitBytes: HEAP_LIMIT_BYTES,
        idleRendererCpuTargetPercentOfOneCore: IDLE_RENDERER_CPU_TARGET_PERCENT,
        note:
          'Initial dashboard target and normal-dashboard RAM bound follow docs/testing/PERFORMANCE_REQUIREMENTS.md; idle renderer CPU target is ~0% (<=1% of one core over the sample window); measurements are environment-specific evidence, not universal guarantees.',
      },
      checks,
      pageErrors,
    };
    writeFileSync(join(OUT_DIR, resultFile), JSON.stringify(results, null, 2));
    console.log(
      JSON.stringify(
        {
          browser: browserKind,
          headed,
          dataset: {
            archiveBytes: archiveStat.size,
            manifestContents: expected,
            importMs: importResult.importMs,
            dbSummary,
            footerText,
          },
          summary: results.summary,
          checks,
          viewports: scrollSummaries,
          pageErrors,
          resultFile: join(OUT_DIR, resultFile),
        },
        null,
        2,
      ),
    );
    if (failedChecks.length > 0) {
      throw new Error(`MV-02 real-library checks failed: ${failedChecks.join(', ')}`);
    }
  } finally {
    await browserHandle.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
