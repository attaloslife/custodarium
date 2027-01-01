import Dexie from 'dexie';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CustodariumDatabase,
  createFolder,
  createImportJob,
  createProduct,
  listProducts,
  openDatabase,
  updateImportJob,
} from '../src/database';
import { discoverListFromUrl } from '../src/bulk/discover';
import { findListItemDuplicate } from '../src/bulk/duplicates';
import { enrichProductFromUrl } from '../src/bulk/enrich';
import { fetchHtmlDocument } from '../src/bulk/fetch-html';
import {
  discoveryToHandoff,
  mergeBulkItems,
  sanitizeImportHandoff,
} from '../src/bulk/handoff';
import { buildListMetadataCandidate, parseListPriceText } from '../src/bulk/list-fallback';
import { BulkImportRunner, createBulkImportJobInput } from '../src/bulk/runner';
import { parseJobQueue, resetFailedItems, type BulkImportItem } from '../src/bulk/types';
import { parsePastedUrls } from '../src/bulk/urls';
import { isAmazonListUrl } from '../src/retailers/amazon/detect';
import { sampleCandidate } from './fixtures/capture-fixture';

const testDatabases: CustodariumDatabase[] = [];
let counter = 0;

async function freshDatabase(): Promise<CustodariumDatabase> {
  counter += 1;
  const db = await openDatabase('0.5.0-test', `custodarium-bulk-test-${counter}`);
  testDatabases.push(db);
  return db;
}

afterEach(async () => {
  while (testDatabases.length > 0) {
    const db = testDatabases.pop();
    if (!db) continue;
    const name = db.name;
    db.close();
    await Dexie.delete(name);
  }
});

function queueItem(overrides: Partial<BulkImportItem> = {}): BulkImportItem {
  return {
    id: 'item-1',
    retailer: 'amazon.de',
    retailerProductId: 'B0ITEM0001',
    title: 'Bulk Product 1',
    url: 'https://www.amazon.de/dp/B0ITEM0001',
    status: 'pending',
    attempts: 0,
    ...overrides,
  };
}

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for condition');
}

function candidateForItem(item: BulkImportItem) {
  return sampleCandidate({
    name: `Imported ${item.title}`,
    retailer: item.retailer,
    retailerProductId: item.retailerProductId,
    sku: `SKU-${item.id}`,
    sourceUrl: item.url,
    canonicalUrl: item.url,
    selectedVariation: { batch: item.id },
    images: [],
    documents: [],
    specifications: [],
  });
}

function metadataOnlySave(db: CustodariumDatabase) {
  return async (
    candidate: ReturnType<typeof candidateForItem>,
    _item: BulkImportItem,
    destinationFolderId: string | null,
    _primaryImageUrl: string | undefined,
  ) => {
    const { saveCapturedProduct } = await import('../src/capture/save');
    return saveCapturedProduct(db, candidate, {
      selectedImageUrls: [],
      selectedDocumentUrls: [],
      destinationFolderId,
    });
  };
}

describe('bulk import handoff and queue helpers', () => {
  it('sanitises handoffs and merges duplicate items', () => {
    const handoff = sanitizeImportHandoff({
      sourceType: 'wishlist',
      sourceUrl: 'https://www.amazon.de/hz/wishlist/ls/ABC',
      nextPageUrl: 'https://www.amazon.de/hz/wishlist/ls/ABC?page=2',
      items: [
        queueItem({ id: 'a', title: 'One' }),
        queueItem({ id: 'b', title: 'Two', url: 'javascript:alert(1)' }),
        queueItem({
          id: 'c',
          title: 'Three',
          url: 'https://www.amazon.de/dp/B0ITEM0003',
          retailerProductId: 'B0ITEM0003',
        }),
      ],
    });
    expect(handoff.sourceType).toBe('wishlist');
    expect(handoff.nextPageUrl).toContain('page=2');
    expect(handoff.items).toHaveLength(2);
    expect(handoff.items.map((item) => item.id)).toEqual(['a', 'c']);

    const merged = mergeBulkItems(
      handoff.items,
      [
        queueItem({ id: 'dupe', url: 'https://www.amazon.de/dp/B0ITEM0001' }),
        queueItem({
          id: 'new',
          title: 'Four',
          url: 'https://www.amazon.de/dp/B0ITEM0004',
          retailerProductId: 'B0ITEM0004',
        }),
      ],
    );
    expect(merged.map((item) => item.id)).toEqual(['a', 'c', 'new']);
  });

  it('keeps import handoffs with more than 500 items up to the 1000-item cap', () => {
    const items = Array.from({ length: 516 }, (_, index) =>
      queueItem({
        id: `large-${index}`,
        retailerProductId: `A${String(index).padStart(9, '0')}`,
        title: `Large List Item ${index}`,
        url: `https://www.amazon.de/dp/A${String(index).padStart(9, '0')}`,
      }),
    );
    const handoff = sanitizeImportHandoff({
      sourceType: 'wishlist',
      sourceUrl: 'https://www.amazon.de/hz/wishlist/ls/LARGE',
      items,
    });
    expect(handoff.items).toHaveLength(516);
  });

  it('converts Amazon list discovery into import handoff items', () => {
    const handoff = discoveryToHandoff(
      {
        retailer: 'amazon',
        pageType: 'cart',
        nextPageUrl: 'https://www.amazon.de/gp/cart/view.html?page=2',
        items: [
          {
            retailer: 'amazon',
            retailerProductId: 'B0CART0001',
            title: 'Cart Item',
            url: 'https://www.amazon.de/dp/B0CART0001',
            priceText: '€12.00',
            listType: 'saved-for-later',
            position: 0,
          },
        ],
      },
      'https://www.amazon.de/gp/cart/view.html',
    );
    expect(handoff.sourceType).toBe('cart');
    expect(handoff.items[0]).toMatchObject({
      retailer: 'amazon.de',
      retailerProductId: 'B0CART0001',
      title: 'Cart Item',
      listType: 'saved-for-later',
      status: 'pending',
      attempts: 0,
    });
    expect(handoff.nextPageUrl).toContain('page=2');

    const withSourceTab = sanitizeImportHandoff({
      sourceType: 'wishlist',
      sourceUrl: 'https://www.amazon.de/hz/wishlist/ls/ABC',
      sourceTabId: 42,
      items: [queueItem({ id: 'tab-item' })],
    });
    expect(withSourceTab.sourceTabId).toBe(42);
    const invalidSourceTab = sanitizeImportHandoff({
      sourceType: 'wishlist',
      sourceTabId: -3,
      items: [],
    });
    expect(invalidSourceTab.sourceTabId).toBeUndefined();

    const withSelectedImage = sanitizeImportHandoff({
      sourceType: 'wishlist',
      items: [
        queueItem({
          id: 'selected-img',
          selectedImageUrl: 'https://cdn.example.test/chosen.jpg',
        }),
        queueItem({
          id: 'bad-selected-img',
          selectedImageUrl: 'javascript:alert(1)',
        }),
      ],
    });
    expect(withSelectedImage.items[0]?.selectedImageUrl).toBe(
      'https://cdn.example.test/chosen.jpg',
    );
    expect(withSelectedImage.items[1]?.selectedImageUrl).toBeUndefined();
  });

  it('parses pasted product URLs and detects Amazon list URLs', () => {
    const items = parsePastedUrls(
      [
        'https://www.amazon.de/Some-Product/dp/B0PASTE001?ref=x',
        'https://shop.example/products/one',
        'https://shop.example/products/one',
        'javascript:alert(1)',
        'https://user:pass@example.test/secret',
        'not a url',
      ].join('\n'),
    );
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      retailer: 'amazon.de',
      retailerProductId: 'B0PASTE001',
      url: 'https://www.amazon.de/Some-Product/dp/B0PASTE001?ref=x',
      status: 'pending',
      attempts: 0,
    });
    expect(items[1]).toMatchObject({
      retailer: 'shop.example',
      retailerProductId: undefined,
      url: 'https://shop.example/products/one',
    });

    expect(isAmazonListUrl('https://www.amazon.com/hz/wishlist/ls/ABC')).toBe(true);
    expect(isAmazonListUrl('https://www.amazon.de/gp/cart/view.html')).toBe(true);
    expect(isAmazonListUrl('https://www.amazon.de/dp/B0ABC12345')).toBe(false);
    expect(isAmazonListUrl('https://example.test/hz/wishlist/ls/ABC')).toBe(false);
    expect(isAmazonListUrl('not a url')).toBe(false);
  });

  it('resets failed items for retry and parses persisted queue safely', () => {
    const queue = [
      queueItem({ id: 'a', status: 'failed', attempts: 3, error: 'boom' }),
      queueItem({ id: 'b', status: 'succeeded', attempts: 1 }),
    ];
    const reset = resetFailedItems(queue);
    expect(reset[0]).toMatchObject({ status: 'pending', attempts: 0 });
    expect(reset[0]?.error).toBeUndefined();
    expect(reset[1]).toMatchObject({ status: 'succeeded', attempts: 1 });

    const parsed = parseJobQueue({
      id: 'job',
      sourceType: 'wishlist',
      status: 'running',
      counts: { discovered: 2, processed: 0, succeeded: 0, failed: 0, skipped: 0 },
      queue: [
        ...queue,
        { id: 'bad', url: 'javascript:alert(1)' },
        { something: 'else' },
      ],
      createdAt: '2026-12-20T00:00:00.000Z',
      updatedAt: '2026-12-20T00:00:00.000Z',
    });
    expect(parsed.map((item) => item.id)).toEqual(['a', 'b']);
  });
});

describe('bulk import duplicate detection', () => {
  it('matches same-marketplace ASIN or URL and ignores trashed/different marketplaces', async () => {
    const db = await freshDatabase();
    const existing = await createProduct(db, {
      name: 'Existing Amazon Product',
      retailer: 'amazon.de',
      retailerProductId: 'B0CART0001',
      sourceUrl: 'https://www.amazon.de/dp/B0CART0001',
    });
    expect(
      (await findListItemDuplicate(db, {
        retailer: 'amazon.de',
        retailerProductId: 'B0CART0001',
        url: 'https://www.amazon.de/dp/B0CART0001',
      }))?.id,
    ).toBe(existing.id);
    expect(
      await findListItemDuplicate(db, {
        retailer: 'amazon.com',
        retailerProductId: 'B0CART0001',
        url: 'https://www.amazon.com/dp/B0CART0001',
      }),
    ).toBeUndefined();
    expect(
      (await findListItemDuplicate(db, {
        retailer: 'shop.example',
        url: 'https://shop.example/products/one',
      }))?.id,
    ).toBeUndefined();

    const urlMatch = await createProduct(db, {
      name: 'URL Match',
      retailer: 'shop.example',
      sourceUrl: 'https://shop.example/products/two',
      canonicalUrl: 'https://shop.example/products/two',
    });
    expect(
      (await findListItemDuplicate(db, {
        retailer: 'shop.example',
        url: 'https://shop.example/products/two?ref=1',
      }))?.id,
    ).toBe(urlMatch.id);

    await updateImportJob(db, 'nonexistent', {}).catch(() => undefined);
  });
});

describe('bulk import runner', () => {
  it('runs concurrently with retries, duplicate skip, folder destination and persisted report', async () => {
    const db = await freshDatabase();
    const folder = await createFolder(db, { name: 'Imports' });
    await createProduct(db, {
      name: 'Existing Product',
      retailer: 'amazon.de',
      retailerProductId: 'B0DUP00001',
      sourceUrl: 'https://www.amazon.de/dp/B0DUP00001',
    });
    const items: BulkImportItem[] = [
      queueItem({ id: 'ok1', retailerProductId: 'B0OK000001', url: 'https://www.amazon.de/dp/B0OK000001' }),
      queueItem({ id: 'dup', retailerProductId: 'B0DUP00001', url: 'https://www.amazon.de/dp/B0DUP00001' }),
      queueItem({ id: 'fail', retailerProductId: 'B0FAIL0001', url: 'https://www.amazon.de/dp/B0FAIL0001' }),
      queueItem({ id: 'retry', retailerProductId: 'B0RTY00001', url: 'https://www.amazon.de/dp/B0RTY00001' }),
    ];
    const created = await createImportJob(
      db,
      createBulkImportJobInput({
        sourceType: 'wishlist',
        sourceUrl: 'https://www.amazon.de/hz/wishlist/ls/TEST',
        retailer: 'amazon.de',
        destinationFolderId: folder.id,
        items,
      }),
    );
    let retryAttempts = 0;
    let maxConcurrent = 0;
    let active = 0;
    const runner = new BulkImportRunner({
      db,
      job: created,
      concurrency: 3,
      maxRetries: 2,
      retryDelayMs: 0,
      enrichItem: async (item) => {
        active += 1;
        maxConcurrent = Math.max(maxConcurrent, active);
        try {
          await new Promise((resolve) => setTimeout(resolve, 5));
          if (item.id === 'fail') throw new Error('Product page blocked');
          if (item.id === 'retry') {
            retryAttempts += 1;
            if (retryAttempts === 1) throw new Error('Transient failure');
          }
          return candidateForItem(item);
        } finally {
          active -= 1;
        }
      },
      saveItem: metadataOnlySave(db),
    });
    const finalJob = await runner.run();
    expect(maxConcurrent).toBeLessThanOrEqual(3);
    expect(finalJob.status).toBe('completed');
    expect(finalJob.counts).toEqual({
      discovered: 4,
      processed: 4,
      succeeded: 2,
      failed: 1,
      skipped: 1,
    });
    const queue = parseJobQueue(finalJob);
    expect(queue.find((item) => item.id === 'ok1')?.status).toBe('succeeded');
    expect(queue.find((item) => item.id === 'dup')?.status).toBe('skipped');
    expect(queue.find((item) => item.id === 'dup')?.error).toContain('Already in library');
    expect(queue.find((item) => item.id === 'fail')).toMatchObject({
      status: 'failed',
      attempts: 3,
      error: 'Product page blocked',
    });
    expect(queue.find((item) => item.id === 'retry')).toMatchObject({
      status: 'succeeded',
      attempts: 2,
    });

    const persisted = await db.import_jobs.get(created.id);
    expect(persisted?.status).toBe('completed');
    expect(persisted?.counts).toEqual(finalJob.counts);
    expect(parseJobQueue(persisted!)).toHaveLength(4);

    const imported = await listProducts(db, { folderId: folder.id });
    expect(imported.map((product) => product.name).sort()).toEqual([
      'Imported Bulk Product 1',
      'Imported Bulk Product 1',
    ]);

    const resetQueue = resetFailedItems(parseJobQueue(persisted!));
    await updateImportJob(db, persisted!.id, { status: 'pending', queue: resetQueue });
    const retryRunner = new BulkImportRunner({
      db,
      job: (await db.import_jobs.get(created.id))!,
      maxRetries: 2,
      retryDelayMs: 0,
      enrichItem: async (item) => {
        if (item.id === 'fail') return candidateForItem({ ...item, title: 'Recovered Product' });
        if (item.id === 'dup') return candidateForItem(item);
        throw new Error('Should not rerun already completed items');
      },
      saveItem: metadataOnlySave(db),
    });
    const retried = await retryRunner.run();
    expect(retried.counts).toEqual({
      discovered: 4,
      processed: 4,
      succeeded: 3,
      failed: 0,
      skipped: 1,
    });
    expect(parseJobQueue(retried).find((item) => item.id === 'fail')?.status).toBe('succeeded');
  });

  it('pauses, resumes and cancels a persisted queue', async () => {
    const db = await freshDatabase();
    const items = [
      queueItem({ id: 'p1', retailerProductId: 'B0P1000001', url: 'https://www.amazon.de/dp/B0P1000001' }),
      queueItem({ id: 'p2', retailerProductId: 'B0P2000002', url: 'https://www.amazon.de/dp/B0P2000002' }),
      queueItem({ id: 'p3', retailerProductId: 'B0P3000003', url: 'https://www.amazon.de/dp/B0P3000003' }),
      queueItem({ id: 'p4', retailerProductId: 'B0P4000004', url: 'https://www.amazon.de/dp/B0P4000004' }),
    ];
    const created = await createImportJob(
      db,
      createBulkImportJobInput({
        sourceType: 'wishlist',
        sourceUrl: 'https://www.amazon.de/hz/wishlist/ls/PAUSE',
        retailer: 'amazon.de',
        items,
      }),
    );
    const gates = new Map<string, () => void>();
    const started: string[] = [];
    const runner = new BulkImportRunner({
      db,
      job: created,
      concurrency: 1,
      maxRetries: 0,
      retryDelayMs: 0,
      enrichItem: (item) =>
        new Promise((resolve) => {
          started.push(item.id);
          gates.set(item.id, () => resolve(candidateForItem(item)));
        }),
      saveItem: metadataOnlySave(db),
    });
    let runSettled = false;
    const runPromise = runner.run().then((job) => {
      runSettled = true;
      return job;
    });
    await waitFor(() => gates.has('p1'));
    await runner.pause();
    expect((await db.import_jobs.get(created.id))?.status).toBe('paused');
    gates.get('p1')!();
    await waitFor(async () => {
      const current = await db.import_jobs.get(created.id);
      const q = parseJobQueue(current!);
      return q.find((item) => item.id === 'p1')?.status === 'succeeded' && !started.includes('p2');
    });
    expect(runSettled).toBe(false);
    expect((await db.import_jobs.get(created.id))?.status).toBe('paused');

    await runner.resume();
    await waitFor(() => gates.has('p2'));
    expect((await db.import_jobs.get(created.id))?.status).toBe('running');
    gates.get('p2')!();
    await waitFor(() => gates.has('p3'));

    await runner.cancel();
    expect((await db.import_jobs.get(created.id))?.status).toBe('cancelled');
    gates.get('p3')!();
    const finalJob = await runPromise;
    expect(finalJob.status).toBe('cancelled');
    const finalQueue = parseJobQueue(finalJob);
    expect(finalQueue.find((item) => item.id === 'p1')?.status).toBe('succeeded');
    expect(finalQueue.find((item) => item.id === 'p2')?.status).toBe('succeeded');
    expect(finalQueue.find((item) => item.id === 'p3')?.status).toBe('pending');
    expect(finalQueue.find((item) => item.id === 'p4')?.status).toBe('pending');
    expect(finalJob.counts).toMatchObject({ discovered: 4, processed: 2, succeeded: 2 });
  });

  it('fetches and parses product/list HTML in the background without opening tabs', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>');
    const originalDOMParser = Object.getOwnPropertyDescriptor(globalThis, 'DOMParser');
    Object.defineProperty(globalThis, 'DOMParser', {
      value: dom.window.DOMParser,
      configurable: true,
      writable: true,
    });
    try {
      const productHtml = `<!doctype html><html><head>
        <title>Background Drill - Amazon.de</title>
        <link rel="canonical" href="https://www.amazon.de/dp/B0ENRICH01" />
      </head><body>
        <span id="productTitle">Background Cordless Drill</span>
        <input id="ASIN" value="B0ENRICH01" />
        <div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">49,99 €</span></span></div>
        <div id="imageBlock"><img id="landingImage" data-old-hires="https://m.media-amazon.com/images/I/main.jpg" alt="Drill" /></div>
      </body></html>`;
      const wishlistHtml = `<!doctype html><html><body><ul id="g-items">
        <li data-id="w1" class="g-item-sortable">
          <a id="itemName_w1" href="/dp/B0ENRICH01/ref=cm_wl_huc_item">Background Cordless Drill</a>
          <img data-old-hires="https://m.media-amazon.com/images/I/main.jpg" />
          <span class="a-price"><span class="a-offscreen">€49.99</span></span>
        </li>
      </ul></body></html>`;

      const fetchImpl: typeof fetch = async (input) => {
        const url = String(input);
        if (url.includes('/wishlist')) {
          return new Response(wishlistHtml, {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          });
        }
        return new Response(productHtml, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      };

      const product = await enrichProductFromUrl(
        'https://www.amazon.de/dp/B0ENRICH01?ref=x',
        { fetchImpl },
      );
      expect(product.name).toBe('Background Cordless Drill');
      expect(product.retailerProductId).toBe('B0ENRICH01');
      expect(product.priceAmount).toBe('49.99');
      expect(product.priceCurrency).toBe('EUR');
      expect(product.images[0]?.url).toBe('https://m.media-amazon.com/images/I/main.jpg');

      const discovered = await discoverListFromUrl(
        'https://www.amazon.de/hz/wishlist/ls/PRIVATE',
        { fetchImpl },
      );
      expect(discovered.pageType).toBe('wishlist');
      expect(discovered.items.map((item) => item.retailerProductId)).toEqual(['B0ENRICH01']);

      await expect(
        fetchHtmlDocument('https://shop.example/product', {
          fetchImpl: async () =>
            new Response('not html', { headers: { 'content-type': 'text/plain' } }),
        }),
      ).rejects.toThrow(/did not return HTML/);
      await expect(
        fetchHtmlDocument('ftp://shop.example/product', { fetchImpl }),
      ).rejects.toThrow(/http\(s\)/);
      await expect(
        fetchHtmlDocument('https://shop.example/huge', {
          fetchImpl: async () =>
            new Response('<html></html>', {
              headers: { 'content-type': 'text/html', 'content-length': '9999999' },
            }),
          maxChars: 100,
        }),
      ).rejects.toThrow(/too large/);
    } finally {
      dom.window.close();
      if (originalDOMParser) {
        Object.defineProperty(globalThis, 'DOMParser', originalDOMParser);
      } else {
        Reflect.deleteProperty(globalThis, 'DOMParser');
      }
    }
  });

  it('normalises interrupted running items to pending on resume', async () => {
    const db = await freshDatabase();
    const created = await createImportJob(
      db,
      createBulkImportJobInput({
        sourceType: 'wishlist',
        sourceUrl: 'https://www.amazon.de/hz/wishlist/ls/RESUME',
        retailer: 'amazon.de',
        items: [queueItem({ id: 'r1', status: 'running', attempts: 1 })],
      }),
    );
    const runner = new BulkImportRunner({
      db,
      job: created,
      maxRetries: 0,
      retryDelayMs: 0,
      enrichItem: async (item) => candidateForItem(item),
      saveItem: metadataOnlySave(db),
    });
    const finalJob = await runner.run();
    expect(finalJob.status).toBe('completed');
    expect(finalJob.counts.succeeded).toBe(1);
    expect(parseJobQueue(finalJob)[0]?.status).toBe('succeeded');
    expect((await db.import_jobs.get(created.id))?.status).toBe('completed');
  });

  it('falls back to list-card metadata when product-page fetching is blocked', async () => {
    expect(parseListPriceText('€14,77')).toEqual({ amount: '14.77', currency: 'EUR' });
    expect(parseListPriceText('US $29.90')).toEqual({ amount: '29.90', currency: 'USD' });
    expect(parseListPriceText('1.234,56 €')).toEqual({ amount: '1234.56', currency: 'EUR' });
    expect(parseListPriceText('£12')).toEqual({ amount: '12', currency: 'GBP' });
    expect(
      buildListMetadataCandidate({
        title: 'https://example.test/item',
        url: 'https://example.test/item',
        retailer: 'example.test',
        retailerProductId: '123',
      }),
    ).toBeNull();

    const db = await freshDatabase();
    const item = queueItem({
      id: 'ali1',
      retailer: 'aliexpress.com',
      retailerProductId: '1005007864841421',
      title: 'Wishlist Card Drill',
      url: 'https://www.aliexpress.com/item/1005007864841421.html',
      priceText: '€14,77',
      imageUrl: 'https://ae-pic-a1.aliexpress-media.com/kf/Snewcard.jpg',
      listType: 'wishlist',
    });
    const created = await createImportJob(
      db,
      createBulkImportJobInput({
        sourceType: 'wishlist',
        sourceUrl: 'https://www.aliexpress.com/p/wish-manage/detail.html',
        retailer: 'aliexpress.com',
        items: [item],
      }),
    );
    const savedCandidates: Array<ReturnType<typeof candidateForItem>> = [];
    const runner = new BulkImportRunner({
      db,
      job: created,
      maxRetries: 0,
      retryDelayMs: 0,
      enrichItem: async () => {
        throw new TypeError('Failed to fetch');
      },
      saveItem: async (candidate, entry, folder, primary) => {
        savedCandidates.push(candidate);
        return metadataOnlySave(db)(candidate, entry, folder, primary);
      },
    });
    const finalJob = await runner.run();
    expect(finalJob.counts.succeeded).toBe(1);
    const finished = parseJobQueue(finalJob)[0];
    expect(finished?.status).toBe('succeeded');
    expect(finished?.error).toBeUndefined();
    expect(savedCandidates[0]).toMatchObject({
      name: 'Wishlist Card Drill',
      retailer: 'aliexpress.com',
      retailerProductId: '1005007864841421',
      priceAmount: '14.77',
      priceCurrency: 'EUR',
      identifiers: { productId: '1005007864841421' },
      images: [
        {
          url: 'https://ae-pic-a1.aliexpress-media.com/kf/Snewcard.jpg',
          source: 'list-page',
        },
      ],
    });
    const product = await db.products.get(finished!.productId!);
    expect(product).toMatchObject({
      name: 'Wishlist Card Drill',
      retailer: 'aliexpress.com',
      retailerProductId: '1005007864841421',
      price: { amount: '14.77', currency: 'EUR' },
    });

    const pastedDb = await freshDatabase();
    const pasted = await createImportJob(
      pastedDb,
      createBulkImportJobInput({ sourceType: 'pasted-urls', sourceUrl: '', items: [item] }),
    );
    const pastedRunner = new BulkImportRunner({
      db: pastedDb,
      job: pasted,
      maxRetries: 0,
      retryDelayMs: 0,
      enrichItem: async () => {
        throw new TypeError('Failed to fetch');
      },
      saveItem: metadataOnlySave(pastedDb),
    });
    const pastedFinal = await pastedRunner.run();
    expect(pastedFinal.counts.failed).toBe(1);
    expect(parseJobQueue(pastedFinal)[0]?.error).toContain('Failed to fetch');
  });

  it('falls back to list-card metadata when product-page extraction fails for a list item', async () => {
    const db = await freshDatabase();
    const item = queueItem({
      id: 'ali-extract-fail',
      retailer: 'aliexpress.com',
      retailerProductId: '1005009999999999',
      title: 'Wishlist Card Extraction Fallback',
      url: 'https://www.aliexpress.com/item/1005009999999999.html',
      priceText: 'US $21.50',
      imageUrl: 'https://ae-pic-a1.aliexpress-media.com/kf/Sextractfail.jpg',
      listType: 'wishlist',
    });
    const created = await createImportJob(
      db,
      createBulkImportJobInput({
        sourceType: 'wishlist',
        sourceUrl: 'https://www.aliexpress.com/p/wish-manage/detail.html',
        retailer: 'aliexpress.com',
        items: [item],
      }),
    );
    const savedCandidates: Array<ReturnType<typeof candidateForItem>> = [];
    const runner = new BulkImportRunner({
      db,
      job: created,
      maxRetries: 0,
      retryDelayMs: 0,
      enrichItem: async () => {
        throw new Error('Could not extract product information: Product name is required.');
      },
      saveItem: async (candidate, entry, folder, primary) => {
        savedCandidates.push(candidate);
        return metadataOnlySave(db)(candidate, entry, folder, primary);
      },
    });
    const finalJob = await runner.run();
    expect(finalJob.counts.succeeded).toBe(1);
    const finished = parseJobQueue(finalJob)[0];
    expect(finished?.status).toBe('succeeded');
    expect(finished?.error).toBeUndefined();
    expect(savedCandidates[0]).toMatchObject({
      name: 'Wishlist Card Extraction Fallback',
      retailer: 'aliexpress.com',
      retailerProductId: '1005009999999999',
      priceAmount: '21.50',
      priceCurrency: 'USD',
      sources: {
        name: 'list-page',
        priceAmount: 'list-page',
        images: 'list-page',
      },
      images: [
        {
          url: 'https://ae-pic-a1.aliexpress-media.com/kf/Sextractfail.jpg',
          source: 'list-page',
        },
      ],
    });
    const product = await db.products.get(finished!.productId!);
    expect(product).toMatchObject({
      name: 'Wishlist Card Extraction Fallback',
      retailer: 'aliexpress.com',
      retailerProductId: '1005009999999999',
      price: { amount: '21.50', currency: 'USD' },
    });

    const pastedDb = await freshDatabase();
    const pasted = await createImportJob(
      pastedDb,
      createBulkImportJobInput({ sourceType: 'pasted-urls', sourceUrl: '', items: [item] }),
    );
    const pastedRunner = new BulkImportRunner({
      db: pastedDb,
      job: pasted,
      maxRetries: 0,
      retryDelayMs: 0,
      enrichItem: async () => {
        throw new Error('Could not extract product information: Product name is required.');
      },
      saveItem: metadataOnlySave(pastedDb),
    });
    const pastedFinal = await pastedRunner.run();
    expect(pastedFinal.counts.failed).toBe(1);
    expect(parseJobQueue(pastedFinal)[0]?.error).toContain('Product name is required');
  });

  it('uses the preview-selected thumbnail as the single saved image for a list item', async () => {
    const db = await freshDatabase();
    const chosen = 'https://cdn.example.test/img/chosen.jpg';
    const item = queueItem({
      id: 'thumb-pick',
      selectedImageUrl: chosen,
      priceText: '€19,99',
      imageUrl: 'https://cdn.example.test/img/original.jpg',
      ratingValue: '4.8',
      ratingScale: '5',
      ratingCount: '123',
      listType: 'wishlist',
    });
    const created = await createImportJob(
      db,
      createBulkImportJobInput({
        sourceType: 'wishlist',
        sourceUrl: 'https://www.example.test/wishlist',
        items: [item],
      }),
    );
    const savedCalls: Array<{
      candidate: ReturnType<typeof candidateForItem>;
      primaryImageUrl: string | undefined;
    }> = [];
    const runner = new BulkImportRunner({
      db,
      job: created,
      maxRetries: 0,
      retryDelayMs: 0,
      enrichItem: async (entry) => ({
        ...candidateForItem(entry),
        priceAmount: '',
        priceCurrency: '',
        ratingValue: '',
        ratingScale: '',
        ratingCount: '',
      }),
      saveItem: async (candidate, entry, folder, primary) => {
        savedCalls.push({ candidate, primaryImageUrl: primary });
        return metadataOnlySave(db)(candidate, entry, folder, primary);
      },
    });
    const finalJob = await runner.run();
    expect(finalJob.counts.succeeded).toBe(1);
    expect(savedCalls).toHaveLength(1);
    expect(savedCalls[0]?.primaryImageUrl).toBe(chosen);
    expect(savedCalls[0]?.candidate.priceAmount).toBe('19.99');
    expect(savedCalls[0]?.candidate.priceCurrency).toBe('EUR');
    expect(savedCalls[0]?.candidate.ratingValue).toBe('4.8');
    expect(savedCalls[0]?.candidate.ratingScale).toBe('5');
    expect(savedCalls[0]?.candidate.ratingCount).toBe('123');
    expect(savedCalls[0]?.candidate.images[0]?.url).toBe(chosen);
    expect(
      savedCalls[0]?.candidate.images.filter((image) => image.url === chosen),
    ).toHaveLength(1);
    const queued = parseJobQueue(finalJob)[0];
    expect(queued?.selectedImageUrl).toBe(chosen);

    const fallbackCandidate = buildListMetadataCandidate({
      title: 'Chosen Thumbnail Drill',
      url: 'https://www.aliexpress.com/item/1005006123456789.html',
      retailer: 'aliexpress.com',
      retailerProductId: '1005006123456789',
      imageUrl: 'https://cdn.example.test/original.jpg',
      selectedImageUrl: chosen,
      priceText: '€19,99',
    });
    expect(fallbackCandidate?.images).toEqual([
      { url: chosen, alt: 'Chosen Thumbnail Drill', source: 'list-page' },
    ]);
  });
});
