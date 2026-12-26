/**
 * Headless Brave full-browser dashboard benchmark for 10,000 and 50,000 products.
 * Seeds metadata-only synthetic products (plus specifications/notes/folder memberships),
 * reloads the production dashboard and measures load/search latency, virtualisation,
 * JS heap and browser storage estimate.
 *
 * Requires Brave; run after: npm run build:brave
 *   node scripts/hardening/benchmark-dashboard.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { tmpdir } from 'node:os';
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

async function waitFor(cdp, predicateExpression, label, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  let lastValue;
  while (Date.now() < deadline) {
    lastValue = await evaluateJson(cdp, `Boolean(${predicateExpression})`);
    if (lastValue) return;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${label}. Last=${lastValue}`);
}

async function seedProducts(cdp, count) {
  const started = Date.now();
  const chunkSize = 5000;
  for (let offset = 0; offset < count; offset += chunkSize) {
    const end = Math.min(count, offset + chunkSize);
    await evaluateJson(
      cdp,
      `(async () => {
        const now = '2026-12-26T10:00:00.000Z';
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('custodarium');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const stores = ['products', 'specifications', 'notes', 'folders', 'product_folders'];
        const tx = db.transaction(stores, 'readwrite');
        const products = tx.objectStore('products');
        const specs = tx.objectStore('specifications');
        const notes = tx.objectStore('notes');
        const folders = tx.objectStore('folders');
        const memberships = tx.objectStore('product_folders');
        if (${offset} === 0) {
          for (let f = 0; f < 10; f += 1) {
            folders.put({
              id: 'bench-f' + f,
              parentId: null,
              name: 'Bench Folder ' + (f + 1),
              displayOrder: f,
              createdAt: now,
              updatedAt: now,
            });
          }
        }
        for (let i = ${offset}; i < ${end}; i += 1) {
          const id = 'bench-p-' + i;
          const timestamp = new Date(Date.parse(now) + i * 1000).toISOString();
          const needle = i % 10 === 0;
          const favourite = i % 25 === 0;
          const archived = false;
          products.put({
            id,
            name: needle ? 'Needle Drill ' + i : 'Workshop Product ' + i,
            description: needle
              ? 'Precision drill for workshop tasks ' + i
              : 'General workshop product description ' + i,
            brand: i % 5 === 0 ? 'Acme' : 'Generic',
            model: 'M-' + i,
            retailer: i % 3 === 0 ? 'amazon.de' : i % 3 === 1 ? 'shop.example' : 'tools.example',
            sourceUrl: 'https://example.test/p/' + i,
            canonicalUrl: 'https://example.test/p/' + i,
            price: { amount: (10 + (i % 900) / 10).toFixed(2), currency: 'EUR' },
            rating: i % 2 === 0 ? { value: '4.5', scale: 5, source: 'shop' } : undefined,
            ratingCount: i % 2 === 0 ? 100 + (i % 500) : undefined,
            status: 'active',
            favourite,
            favouriteKey: favourite ? 1 : 0,
            archived,
            archivedKey: 0,
            capturedAt: timestamp,
            updatedAt: timestamp,
          });
          if (i % 2 === 0) {
            specs.put({
              id: 'bench-s-' + i,
              productId: id,
              section: 'Technical',
              name: 'Voltage',
              value: String(12 + (i % 4) * 6),
              unit: 'V',
              displayOrder: 0,
            });
          }
          if (i % 20 === 0) {
            notes.put({
              id: 'bench-n-' + i,
              productId: id,
              format: 'plain',
              content: 'Benchmark note for product ' + i,
              createdAt: timestamp,
              updatedAt: timestamp,
            });
          }
          memberships.put({ productId: id, folderId: 'bench-f' + (i % 10), addedAt: timestamp });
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

async function runSearch(cdp, query, expectedCount) {
  return evaluateJson(
    cdp,
    `new Promise((resolve) => {
      const input = document.querySelector('#library-search');
      if (!input) {
        resolve({ error: 'search input missing' });
        return;
      }
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const start = performance.now();
      setter.call(input, ${JSON.stringify(query)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const check = () => {
        const countText = document.querySelector('.library__count')?.textContent ?? '';
        const cards = document.querySelectorAll('.product-card').length;
        const elapsed = performance.now() - start;
        if (countText.includes(${JSON.stringify(`${expectedCount} product`)})) {
          requestAnimationFrame(() => {
            resolve({
              ms: Math.round((performance.now() - start) * 10) / 10,
              selectorMs: Math.round(elapsed * 10) / 10,
              countText,
              renderedCards: cards,
            });
          });
          return;
        }
        if (elapsed > 15000) {
          resolve({ timeout: true, ms: 15000, countText, renderedCards: cards });
          return;
        }
        requestAnimationFrame(check);
      };
      check();
    })`,
  );
}

async function benchmarkSize(size, port) {
  const brave = await launchBrave({ port });
  try {
    const version = await browserCommand(brave.port, 'Browser.getVersion');
    const extensionId = await discoverExtensionId(brave.port);
    const cdp = await connectToPage(brave.port);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
    await waitFor(cdp, `document.body.innerText.includes('Your product library is empty')`, 'empty dashboard');
    const seedMs = await seedProducts(cdp, size);

    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        window.__bench = { start: performance.now(), ready: null };
        const timer = setInterval(() => {
          const count = document.querySelector('.library__count')?.textContent ?? '';
          if (count.includes(${JSON.stringify(`${size} product`)})) {
            window.__bench.ready = performance.now();
            clearInterval(timer);
          }
        }, 10);
      })();`,
    });
    const loaded = cdp.waitForEvent('Page.loadEventFired', 30000).catch(() => undefined);
    await cdp.send('Page.reload');
    await loaded;
    await waitFor(
      cdp,
      `window.__bench && window.__bench.ready !== null`,
      `dashboard ready for ${size}`,
      120000,
    );
    const bench = await evaluateJson(cdp, 'window.__bench');
    const layout = await evaluateJson(
      cdp,
      `({
        renderedCards: document.querySelectorAll('.product-card').length,
        virtualHeight: document.querySelector('.virtual-canvas')?.style.height ?? null,
        resultCountText: document.querySelector('.library__count')?.textContent ?? '',
        footerText: document.querySelector('.library__footer')?.innerText ?? '',
      })`,
    );
    const heapAfterLoad = await cdp.send('Runtime.getHeapUsage');
    const storage = await evaluateJson(
      cdp,
      `(async () => ({
        estimate: await navigator.storage.estimate(),
        persisted: await navigator.storage.persisted(),
      }))()`,
    );

    const needleCount = Math.ceil(size / 10);
    const workshopCount = size - needleCount;
    const needleWithNoteCount = Math.floor(size / 20);
    const broadExpected = workshopCount + needleWithNoteCount;
    const targeted = await runSearch(cdp, 'needle drill', needleCount);
    const heapAfterTargeted = await cdp.send('Runtime.getHeapUsage');
    const broad = await runSearch(cdp, 'workshop product', broadExpected);
    const heapAfterBroad = await cdp.send('Runtime.getHeapUsage');

    cdp.close();
    return {
      size,
      seedMs,
      loadMs: Math.round((bench.ready - bench.start) * 10) / 10,
      layout,
      targetedSearch: { query: 'needle drill', expected: needleCount, ...targeted },
      broadSearch: { query: 'workshop product', expected: broadExpected, ...broad },
      heapBytes: {
        afterLoad: heapAfterLoad.usedSize,
        afterTargetedSearch: heapAfterTargeted.usedSize,
        afterBroadSearch: heapAfterBroad.usedSize,
      },
      storage: {
        usage: storage.estimate?.usage ?? null,
        quota: storage.estimate?.quota ?? null,
        persisted: storage.persisted,
      },
      browser: {
        product: version.product,
        userAgent: version.userAgent,
        jsVersion: version.jsVersion,
      },
    };
  } finally {
    await brave.close();
  }
}

async function main() {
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
      note: 'Headless Brave production build; synthetic metadata-only products with one spec per second product, one note per 20th product and one folder membership per product; no image assets.',
    },
    runs: {},
  };
  results.runs['10000'] = await benchmarkSize(10000, 9366);
  results.runs['50000'] = await benchmarkSize(50000, 9367);

  const functionalChecks = {};
  for (const size of [10000, 50000]) {
    const run = results.runs[String(size)];
    functionalChecks[`${size}Load`] =
      run.layout.resultCountText.includes(`${size} product`) &&
      run.loadMs > 0 &&
      run.layout.renderedCards > 0 &&
      run.layout.renderedCards < 200;
    functionalChecks[`${size}TargetedSearch`] =
      !run.targetedSearch.timeout &&
      run.targetedSearch.countText.includes(`${run.targetedSearch.expected} product`);
    functionalChecks[`${size}BroadSearch`] =
      !run.broadSearch.timeout &&
      run.broadSearch.countText.includes(`${run.broadSearch.expected} product`);
  }
  results.budgets = {
    searchTargetMs: 200,
    initialDashboardTargetMs: 1000,
    tenKSearchWithinTarget:
      results.runs['10000'].targetedSearch.ms <= 200 &&
      results.runs['10000'].broadSearch.ms <= 200,
    tenKLoadWithinTarget: results.runs['10000'].loadMs <= 1000,
    note: 'Targets are preliminary engineering budgets from docs/testing/PERFORMANCE_REQUIREMENTS.md; environments vary. Headless non-GPU synthetic runs are recorded as measured evidence, not universal guarantees.',
  };
  results.functionalChecks = functionalChecks;
  writeFileSync(join(OUT_DIR, 'hardening-dashboard-results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  const failed = Object.entries(functionalChecks).filter(([, value]) => !value);
  if (failed.length > 0) {
    throw new Error(`Dashboard benchmark functional checks failed: ${failed.map(([key]) => key).join(', ')}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
