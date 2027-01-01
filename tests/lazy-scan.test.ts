import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import {
  mergeListDiscoveries,
  scanLazyList,
  type LazyListScrollStepResult,
} from '../src/bulk/lazy-scan';
import {
  restoreListScrollInPage,
  scrollListPageStepInPage,
} from '../src/bulk/lazy-scroll-page';
import { discoverAliExpressListInPage } from '../src/retailers/aliexpress/discover-page';
import { discoverAmazonListInPage } from '../src/retailers/amazon/discover-page';
import type {
  RetailerDiscoveredItem,
  RetailerListDiscoveryResult,
} from '../src/retailers/shared/types';
import { listDiscoveryAdapterForUrl } from '../src/retailers/registry';

function item(id: string, overrides: Partial<RetailerDiscoveredItem> = {}): RetailerDiscoveredItem {
  return {
    retailer: 'aliexpress',
    retailerProductId: id,
    title: `Product ${id}`,
    url: `https://www.aliexpress.com/item/${id}.html`,
    listType: 'wishlist',
    position: 0,
    ...overrides,
  };
}

function discovery(...items: RetailerDiscoveredItem[]): RetailerListDiscoveryResult {
  return {
    retailer: 'aliexpress',
    pageType: 'wishlist',
    items: items.map((entry, index) => ({ ...entry, position: index })),
  };
}

function step(overrides: Partial<LazyListScrollStepResult> = {}): LazyListScrollStepResult {
  return {
    atBottom: false,
    changed: true,
    scrollHeight: 3000,
    scrollY: 400,
    scrollYBefore: 100,
    itemCount: 1,
    endMarker: 'unknown',
    ...overrides,
  };
}

describe('lazy list scroll scan', () => {
  it('marks AliExpress and Amazon list adapters as lazily loaded', () => {
    expect(
      listDiscoveryAdapterForUrl('https://www.aliexpress.com/p/wishlist/index.html')
        ?.lazyLoadedItems,
    ).toBe(true);
    expect(
      listDiscoveryAdapterForUrl('https://www.aliexpress.com/p/shoppingcart/index.html')
        ?.lazyLoadedItems,
    ).toBe(true);
    expect(
      listDiscoveryAdapterForUrl('https://www.amazon.de/hz/wishlist/ls/abc')?.lazyLoadedItems,
    ).toBe(true);
    expect(
      listDiscoveryAdapterForUrl('https://www.amazon.de/gp/cart/view.html')?.lazyLoadedItems,
    ).toBe(true);
    expect(
      listDiscoveryAdapterForUrl('https://www.ebay.de/mye/myebay/watchlist')?.lazyLoadedItems,
    ).toBeUndefined();
  });

  it('merges snapshots without duplicates, fills missing fields and reindexes positions', () => {
    const merged = mergeListDiscoveries(
      discovery(
        item('1001', { imageUrl: 'https://img.test/a.jpg', position: 2 }),
        item('1002'),
      ),
      discovery(
        item('1002', { priceText: 'US $9.99', title: 'Changed title' }),
        item('1003', { position: 1 }),
      ),
    );
    expect(merged.pageType).toBe('wishlist');
    expect(merged.items.map((entry) => [entry.retailerProductId, entry.position])).toEqual([
      ['1001', 0],
      ['1002', 1],
      ['1003', 2],
    ]);
    expect(merged.items[0]?.imageUrl).toBe('https://img.test/a.jpg');
    expect(merged.items[1]?.title).toBe('Product 1002');
    expect(merged.items[1]?.priceText).toBe('US $9.99');
  });

  it('scrolls and merges lazy-loaded items, then restores the original scroll offset', async () => {
    const restoreScroll = vi.fn(async () => undefined);
    const snapshots = [
      discovery(item('1001')),
      discovery(item('1001'), item('1002')),
      discovery(item('1001'), item('1002'), item('1003')),
    ];
    let discoverCalls = 0;
    const scrollStep = vi
      .fn<() => Promise<LazyListScrollStepResult>>()
      .mockResolvedValueOnce(step({ atBottom: false, changed: true, scrollYBefore: 140, scrollY: 900 }))
      .mockResolvedValueOnce(step({ atBottom: false, changed: true, scrollYBefore: 900, scrollY: 1600 }))
      .mockResolvedValueOnce(step({ atBottom: false, changed: true, scrollYBefore: 1600, scrollY: 2300 }))
      .mockResolvedValueOnce(step({ atBottom: true, changed: false, scrollYBefore: 2300, scrollY: 2300 }));
    const progress = vi.fn();
    const result = await scanLazyList({
      initial: snapshots[0]!,
      discover: async () => snapshots[Math.min(discoverCalls++, snapshots.length - 1)]!,
      scrollStep,
      restoreScroll,
      onProgress: progress,
    });
    expect(result.discovery.items.map((entry) => entry.retailerProductId)).toEqual([
      '1001',
      '1002',
      '1003',
    ]);
    expect(result.steps).toBe(4);
    expect(result.limited).toBe(false);
    expect(result.scrolled).toBe(true);
    expect(restoreScroll).toHaveBeenCalledTimes(1);
    expect(restoreScroll).toHaveBeenCalledWith(140);
    expect(progress).toHaveBeenCalledTimes(4);
  });

  it('stops at the end of a short list after one bottom check and still restores scroll', async () => {
    const restoreScroll = vi.fn(async () => undefined);
    const scrollStep = vi.fn(async () =>
      step({ atBottom: true, changed: false, scrollYBefore: 0, scrollY: 0 }),
    );
    const result = await scanLazyList({
      initial: discovery(item('1001')),
      discover: async () => discovery(item('1001')),
      scrollStep,
      restoreScroll,
    });
    expect(result.steps).toBe(1);
    expect(result.limited).toBe(false);
    expect(result.scrolled).toBe(false);
    expect(result.discovery.items).toHaveLength(1);
    expect(restoreScroll).toHaveBeenCalledWith(0);
  });

  it('keeps scanning through already-known items beyond stalledSteps before the next lazy batch', async () => {
    const restoreScroll = vi.fn(async () => undefined);
    const initial = discovery(item('1001'));
    const afterFirstBatch = discovery(item('1001'), item('1002'));
    const finalBatch = discovery(item('1001'), item('1002'), item('1003'));
    let discoverCalls = 0;
    const snapshots = [
      afterFirstBatch,
      afterFirstBatch,
      afterFirstBatch,
      afterFirstBatch,
      afterFirstBatch,
      afterFirstBatch,
      finalBatch,
      finalBatch,
    ];
    const scrollStep = vi.fn(async () => {
      const index = discoverCalls;
      return step({
        atBottom: index >= 6,
        changed: index !== 7,
        scrollYBefore: 100 + index * 500,
        scrollY: index < 7 ? 100 + (index + 1) * 500 : 100 + index * 500,
      });
    });
    const result = await scanLazyList({
      initial,
      discover: async () => snapshots[Math.min(discoverCalls++, snapshots.length - 1)]!,
      scrollStep,
      restoreScroll,
      maxSteps: 20,
      maxDurationMs: 60_000,
    });
    expect(scrollStep).toHaveBeenCalledTimes(8);
    expect(result.steps).toBe(8);
    expect(result.limited).toBe(false);
    expect(result.scrolled).toBe(true);
    expect(result.discovery.items.map((entry) => entry.retailerProductId)).toEqual([
      '1001',
      '1002',
      '1003',
    ]);
    expect(restoreScroll).toHaveBeenCalledWith(100);
  });

  it('flags the scan as limited when the step or time budget stops it early', async () => {
    const restoreScroll = vi.fn(async () => undefined);
    let clock = 0;
    const result = await scanLazyList({
      initial: discovery(item('1001')),
      discover: async () => discovery(item('1001')),
      scrollStep: async () => step({ atBottom: false, changed: true, scrollYBefore: 250 }),
      restoreScroll,
      maxSteps: 2,
      maxDurationMs: 10_000,
      now: () => {
        const value = clock;
        clock += 100;
        return value;
      },
    });
    expect(result.steps).toBe(2);
    expect(result.limited).toBe(true);
    expect(restoreScroll).toHaveBeenCalledWith(250);

    clock = 0;
    const timedOut = await scanLazyList({
      initial: discovery(item('1001')),
      discover: async () => discovery(item('1001')),
      scrollStep: async () => step({ atBottom: false, changed: true, scrollYBefore: 50 }),
      restoreScroll,
      maxSteps: 50,
      maxDurationMs: 50,
      now: () => {
        const value = clock;
        clock += 40;
        return value;
      },
    });
    expect(timedOut.limited).toBe(true);
    expect(timedOut.steps).toBeLessThanOrEqual(2);
  });

  it('allows more than 500 lazily scanned items by default up to the 1000-item cap', async () => {
    const restoreScroll = vi.fn(async () => undefined);
    const many = Array.from({ length: 516 }, (_, index) => item(`B0${String(index).padStart(8, '0')}`));
    const result = await scanLazyList({
      initial: discovery(many[0]!),
      discover: async () => discovery(...many),
      scrollStep: async () =>
        step({ atBottom: true, changed: true, scrollYBefore: 0, scrollY: 0, endMarker: 'found' }),
      restoreScroll,
    });
    expect(result.discovery.items).toHaveLength(516);
    expect(result.limited).toBe(false);
    expect(result.steps).toBe(1);
    expect(restoreScroll).toHaveBeenCalledWith(0);
  });

  it('caps merged items at maxItems and marks the result limited', async () => {
    const restoreScroll = vi.fn(async () => undefined);
    let n = 0;
    const result = await scanLazyList({
      initial: discovery(item('1001'), item('1002')),
      discover: async () => discovery(item('1001'), item('1002'), item(`100${++n + 2}`)),
      scrollStep: async () => step({ atBottom: false, changed: true, scrollYBefore: 300 }),
      restoreScroll,
      maxItems: 3,
      maxSteps: 10,
    });
    expect(result.discovery.items).toHaveLength(3);
    expect(result.limited).toBe(true);
    expect(restoreScroll).toHaveBeenCalledWith(300);
  });

  it('restores the scroll offset if a discovery call fails', async () => {
    const restoreScroll = vi.fn(async () => undefined);
    await expect(
      scanLazyList({
        initial: discovery(item('1001')),
        discover: async () => {
          throw new Error('tab closed');
        },
        scrollStep: async () => step({ scrollYBefore: 420 }),
        restoreScroll,
      }),
    ).rejects.toThrow('tab closed');
    expect(restoreScroll).toHaveBeenCalledWith(420);
  });

  it('settles quickly mid-list and performs at most one gentle probe at the bottom', async () => {
    const viewport = 800;
    const height = 5000;
    let scrollY = 0;
    const scrollToCalls: number[] = [];
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'https://www.aliexpress.com/p/wishlist/index.html',
    });
    const { window } = dom;
    const { document } = window;
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      get: () => height,
    });
    Object.defineProperty(document.documentElement, 'clientHeight', {
      configurable: true,
      value: viewport,
    });
    Object.defineProperty(document.documentElement, 'scrollTop', {
      configurable: true,
      get: () => scrollY,
      set: (value: number) => {
        scrollY = Math.max(0, Math.min(value, height - viewport));
      },
    });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: viewport });
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY });
    Object.defineProperty(window, 'scrollTo', {
      configurable: true,
      value: (_x: number, y: number) => {
        scrollToCalls.push(y);
        scrollY = Math.max(0, Math.min(y, height - viewport));
      },
    });
    const saved = new Map<string, PropertyDescriptor | undefined>();
    for (const key of ['window', 'document', 'location'] as const) {
      saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, {
        value: key === 'window' ? window : key === 'document' ? document : window.location,
        configurable: true,
        writable: true,
      });
    }
    vi.useFakeTimers();
    try {
      const midPromise = scrollListPageStepInPage();
      await vi.advanceTimersByTimeAsync(1000);
      const mid = await midPromise;
      expect(mid.atBottom).toBe(false);
      expect(mid.scrollY).toBe(720);
      expect(scrollToCalls).toEqual([720]);

      scrollY = height - viewport;
      scrollToCalls.length = 0;
      const bottomPromise = scrollListPageStepInPage();
      await vi.advanceTimersByTimeAsync(4000);
      const bottom = await bottomPromise;
      expect(bottom.atBottom).toBe(true);
      expect(scrollToCalls).toHaveLength(2);
      expect(scrollToCalls[0]).toBeGreaterThan(height - viewport - 120);
      expect(scrollToCalls[0]).toBeLessThan(height - viewport);
      expect(scrollToCalls[1]).toBe(height - viewport);
    } finally {
      vi.useRealTimers();
      dom.window.close();
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  });

  it('discovers lazily appended AliExpress wishlist cards while scrolling and restores scroll', async () => {
    const total = 8;
    let loaded = 2;
    let scrollY = 250;
    const viewport = 800;
    const dom = new JSDOM(
      '<!doctype html><html><body><main id="items"></main></body></html>',
      { url: 'https://www.aliexpress.com/p/wishlist/index.html' },
    );
    const { window } = dom;
    const { document } = window;
    const container = document.querySelector('#items')!;
    const render = () => {
      container.innerHTML = Array.from({ length: loaded }, (_, index) => {
        const id = `100500000000${String(index).padStart(4, '0')}`;
        return `<div class="product-card" data-product-id="${id}">
          <a href="/item/${id}.html">Lazy Wishlist Product ${index}</a>
          <img src="https://ae01.alicdn.com/kf/S${index}.jpg" />
          <span class="price--current">US $${10 + index}.00</span>
        </div>`;
      }).join('');
    };
    render();
    const currentHeight = () => Math.max(viewport, loaded * 600);
    let pendingLoad = false;
    const maybeLoadMore = () => {
      if (pendingLoad || loaded >= total) return;
      if (scrollY + viewport >= currentHeight() - 200) {
        pendingLoad = true;
        setTimeout(() => {
          pendingLoad = false;
          loaded = Math.min(total, loaded + 2);
          render();
        }, 1500);
      }
    };
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      get: currentHeight,
    });
    Object.defineProperty(document.documentElement, 'clientHeight', {
      configurable: true,
      value: viewport,
    });
    Object.defineProperty(document.documentElement, 'scrollTop', {
      configurable: true,
      get: () => scrollY,
      set: (value: number) => {
        scrollY = Math.max(0, Math.min(value, currentHeight() - viewport));
      },
    });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: viewport });
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY });
    Object.defineProperty(window, 'scrollTo', {
      configurable: true,
      value: (_x: number, y: number) => {
        scrollY = Math.max(0, Math.min(y, currentHeight() - viewport));
        maybeLoadMore();
      },
    });
    const saved = new Map<string, PropertyDescriptor | undefined>();
    for (const key of ['window', 'document', 'location'] as const) {
      saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, {
        value: key === 'window' ? window : key === 'document' ? document : window.location,
        configurable: true,
        writable: true,
      });
    }
    vi.useFakeTimers();
    try {
      const initial = discoverAliExpressListInPage();
      expect(initial.items).toHaveLength(2);
      const scanPromise = scanLazyList({
        initial,
        discover: async () => discoverAliExpressListInPage(),
        scrollStep: scrollListPageStepInPage,
        restoreScroll: async (y) => restoreListScrollInPage(y),
        maxDurationMs: 30_000,
      });
      await vi.advanceTimersByTimeAsync(75_000);
      const result = await scanPromise;
      expect(result.limited).toBe(false);
      expect(result.discovery.items).toHaveLength(total);
      expect(result.discovery.items.map((entry) => entry.title)).toEqual(
        Array.from({ length: total }, (_, index) => `Lazy Wishlist Product ${index}`),
      );
      expect(result.discovery.items.every((entry, index) => entry.position === index)).toBe(true);
      expect(scrollY).toBe(250);
    } finally {
      vi.useRealTimers();
      dom.window.close();
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  });

  it('does not treat a quiet bottom as the end when the retailer end marker is still absent', async () => {
    const restoreScroll = vi.fn(async () => undefined);
    const initial = discovery(item('1001'));
    const withSecond = discovery(item('1001'), item('1002'));
    let discoverCalls = 0;
    const scrollStep = vi
      .fn<() => Promise<LazyListScrollStepResult>>()
      .mockResolvedValueOnce(
        step({ atBottom: true, changed: false, scrollYBefore: 250, scrollY: 250, endMarker: 'absent' }),
      )
      .mockResolvedValueOnce(
        step({ atBottom: true, changed: false, scrollYBefore: 250, scrollY: 250, endMarker: 'absent' }),
      )
      .mockResolvedValueOnce(
        step({ atBottom: true, changed: true, scrollYBefore: 250, scrollY: 250, endMarker: 'found' }),
      );
    const result = await scanLazyList({
      initial,
      discover: async () => (discoverCalls++ === 0 ? initial : withSecond),
      scrollStep,
      restoreScroll,
      maxSteps: 10,
      maxDurationMs: 60_000,
    });
    expect(result.steps).toBe(3);
    expect(result.limited).toBe(false);
    expect(result.discovery.items.map((entry) => entry.retailerProductId)).toEqual(['1001', '1002']);
    expect(restoreScroll).toHaveBeenCalledWith(250);
  });

  it('flags the scan as limited if an absent end marker keeps the list quiet to the stalled bound', async () => {
    const restoreScroll = vi.fn(async () => undefined);
    const scrollStep = async () =>
      step({ atBottom: true, changed: false, scrollYBefore: 0, scrollY: 0, endMarker: 'absent' as const });
    const result = await scanLazyList({
      initial: discovery(item('1001')),
      discover: async () => discovery(item('1001')),
      scrollStep,
      restoreScroll,
      maxSteps: 20,
      maxDurationMs: 60_000,
    });
    expect(result.limited).toBe(true);
    expect(result.steps).toBe(4);
    expect(result.discovery.items).toHaveLength(1);
  });

  it('stops as soon as the Amazon end-of-list marker is rendered without a bottom probe', async () => {
    const viewport = 800;
    let scrollY = 0;
    const scrollToCalls: number[] = [];
    const dom = new JSDOM(
      '<!doctype html><html><body><ul id="g-items"></ul><div id="endOfListMarker">End of list</div></body></html>',
      { url: 'https://www.amazon.de/hz/wishlist/ls/SHORT' },
    );
    const { window } = dom;
    const { document } = window;
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      get: () => 300,
    });
    Object.defineProperty(document.documentElement, 'clientHeight', {
      configurable: true,
      value: viewport,
    });
    Object.defineProperty(document.documentElement, 'scrollTop', {
      configurable: true,
      get: () => scrollY,
      set: (value: number) => {
        scrollY = value;
      },
    });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: viewport });
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY });
    Object.defineProperty(window, 'scrollTo', {
      configurable: true,
      value: (_x: number, y: number) => {
        scrollToCalls.push(y);
        scrollY = y;
      },
    });
    const saved = new Map<string, PropertyDescriptor | undefined>();
    for (const key of ['window', 'document', 'location'] as const) {
      saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, {
        value: key === 'window' ? window : key === 'document' ? document : window.location,
        configurable: true,
        writable: true,
      });
    }
    vi.useFakeTimers();
    try {
      const stepPromise = scrollListPageStepInPage();
      await vi.advanceTimersByTimeAsync(1500);
      const result = await stepPromise;
      expect(result.endMarker).toBe('found');
      expect(result.atBottom).toBe(true);
      expect(scrollToCalls).toEqual([]);
    } finally {
      vi.useRealTimers();
      dom.window.close();
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  });

  it('discovers lazily appended Amazon wishlist cards while scrolling and restores scroll', async () => {
    const total = 4;
    let loaded = 2;
    let scrollY = 180;
    const viewport = 800;
    const dom = new JSDOM(
      '<!doctype html><html><body><ul id="g-items"></ul><div id="marker-host"></div></body></html>',
      { url: 'https://www.amazon.de/hz/wishlist/ls/LAZY' },
    );
    const { window } = dom;
    const { document } = window;
    const container = document.querySelector('#g-items')!;
    const markerHost = document.querySelector('#marker-host')!;
    const render = () => {
      container.innerHTML = Array.from({ length: loaded }, (_, index) => {
        const asin = `B0LAZY000${index + 1}`;
        return `<li class="g-item-sortable" data-id="${asin}">
          <a id="itemName_${index}" href="/dp/${asin}/ref=cm_wl_huc_item">Lazy Amazon Product ${index}</a>
          <img src="https://m.media-amazon.com/images/I/lazy-${index}.jpg" />
          <span class="a-price"><span class="a-offscreen">EUR ${10 + index},00</span></span>
        </li>`;
      }).join('');
      markerHost.innerHTML =
        loaded >= total ? '<div id="endOfListMarker">End of list</div>' : '';
    };
    render();
    const currentHeight = () => Math.max(viewport, loaded * 600);
    let pendingLoad = false;
    const maybeLoadMore = () => {
      if (pendingLoad || loaded >= total) return;
      if (scrollY + viewport >= currentHeight() - 200) {
        pendingLoad = true;
        setTimeout(() => {
          pendingLoad = false;
          loaded = Math.min(total, loaded + 2);
          render();
        }, 4200);
      }
    };
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      get: currentHeight,
    });
    Object.defineProperty(document.documentElement, 'clientHeight', {
      configurable: true,
      value: viewport,
    });
    Object.defineProperty(document.documentElement, 'scrollTop', {
      configurable: true,
      get: () => scrollY,
      set: (value: number) => {
        scrollY = Math.max(0, Math.min(value, currentHeight() - viewport));
      },
    });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: viewport });
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY });
    Object.defineProperty(window, 'scrollTo', {
      configurable: true,
      value: (_x: number, y: number) => {
        scrollY = Math.max(0, Math.min(y, currentHeight() - viewport));
        maybeLoadMore();
      },
    });
    const saved = new Map<string, PropertyDescriptor | undefined>();
    for (const key of ['window', 'document', 'location'] as const) {
      saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, {
        value: key === 'window' ? window : key === 'document' ? document : window.location,
        configurable: true,
        writable: true,
      });
    }
    vi.useFakeTimers();
    try {
      const initial = discoverAmazonListInPage();
      expect(initial.items).toHaveLength(2);
      const scanPromise = scanLazyList({
        initial,
        discover: async () => discoverAmazonListInPage(),
        scrollStep: scrollListPageStepInPage,
        restoreScroll: async (y) => restoreListScrollInPage(y),
        maxDurationMs: 30_000,
      });
      await vi.advanceTimersByTimeAsync(75_000);
      const result = await scanPromise;
      expect(result.limited).toBe(false);
      expect(result.steps).toBe(2);
      expect(result.discovery.items).toHaveLength(total);
      expect(result.discovery.items.map((entry) => entry.retailerProductId)).toEqual([
        'B0LAZY0001',
        'B0LAZY0002',
        'B0LAZY0003',
        'B0LAZY0004',
      ]);
      expect(result.discovery.items.every((entry, index) => entry.position === index)).toBe(true);
      expect(scrollY).toBe(180);
    } finally {
      vi.useRealTimers();
      dom.window.close();
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  });
});
