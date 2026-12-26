import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyCandidate, type ExtractedCandidate } from '../src/capture/types';
import {
  describeQuickSaveError,
  isQuickSaveRequest,
  QUICK_SAVE_MESSAGE,
  runQuickSave,
  type QuickSaveRequest,
} from '../src/capture/quick-save';
import { getDatabase } from '../src/database/client';

const mocks = vi.hoisted(() => ({
  requestPermission: vi.fn(),
  executeScript: vi.fn(),
  events: [] as string[],
}));

vi.mock('wxt/browser', () => ({
  browser: {
    permissions: {
      request: mocks.requestPermission,
      contains: vi.fn(async () => true),
    },
    scripting: {
      executeScript: mocks.executeScript,
    },
    runtime: {
      getManifest: () => ({ version: '0.6.0-test' }),
    },
  },
}));

function ebayCandidate(): ExtractedCandidate {
  return {
    ...createEmptyCandidate('https://www.ebay.com/itm/123456789012', 'eBay Drill'),
    name: 'eBay Cordless Drill',
    retailer: 'ebay.com',
    retailerProductId: '123456789012',
    priceAmount: '49.99',
    priceCurrency: 'USD',
    images: [
      {
        url: 'https://i.ebayimg.com/images/g/abc/s-l1600.jpg',
        alt: 'eBay drill',
        source: 'ebay',
      },
    ],
  };
}

function quickSaveRequest(candidate: ExtractedCandidate): QuickSaveRequest {
  const imageUrl = candidate.images[0]?.url;
  return {
    type: QUICK_SAVE_MESSAGE,
    candidate,
    selectedImageUrls: imageUrl ? [imageUrl] : [],
    primaryImageUrl: imageUrl,
    destinationFolderId: null,
  };
}

describe('background quick save', () => {
  beforeEach(() => {
    mocks.events.length = 0;
    mocks.requestPermission.mockReset();
    mocks.executeScript.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('requests the selected media origin before fetching and saves on the first attempt', async () => {
    mocks.requestPermission.mockImplementation(async ({ origins }) => {
      mocks.events.push(`permission:${origins.join(',')}`);
      return true;
    });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      mocks.events.push(`fetch:${String(input)}`);
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const response = await runQuickSave(quickSaveRequest(ebayCandidate()));

    expect(response.ok).toBe(true);
    if (!response.ok) throw new Error('Quick Save should succeed');
    expect(response.result.product.name).toBe('eBay Cordless Drill');
    expect(response.result.imageCount).toBe(1);
    expect(mocks.requestPermission).toHaveBeenCalledTimes(1);
    expect(mocks.requestPermission).toHaveBeenCalledWith({
      origins: ['https://i.ebayimg.com/*'],
    });
    expect(mocks.events).toEqual([
      'permission:https://i.ebayimg.com/*',
      'fetch:https://i.ebayimg.com/images/g/abc/s-l1600.jpg',
    ]);
  });

  it('returns a structured permission error without fetching when access is denied', async () => {
    mocks.requestPermission.mockImplementation(async () => {
      mocks.events.push('permission:denied');
      return false;
    });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await runQuickSave(quickSaveRequest(ebayCandidate()));

    expect(response.ok).toBe(false);
    if (response.ok) throw new Error('Quick Save should report denial');
    expect(response.error.name).toBe('MediaPermissionError');
    expect(response.error.origins).toEqual(['https://i.ebayimg.com/*']);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(describeQuickSaveError(response.error).message).toContain('Advanced Save');
  });

  it('stores an inert snapshot captured from the active tab when requested', async () => {
    mocks.executeScript.mockResolvedValue([
      {
        result:
          '<article><h2>Snapshot Product</h2><p>Captured <strong>static</strong> text</p></article>',
      },
    ]);
    const candidate: ExtractedCandidate = {
      ...createEmptyCandidate('https://snapshot.example.test/p/1', 'Snapshot Product'),
      name: 'Snapshot Product',
      retailer: 'snapshot.example.test',
      retailerProductId: 'SNAP-1',
    };
    const response = await runQuickSave({
      ...quickSaveRequest(candidate),
      selectedImageUrls: [],
      primaryImageUrl: undefined,
      tabId: 42,
      includeSnapshot: true,
    });
    expect(response.ok).toBe(true);
    if (!response.ok) throw new Error('Quick Save with snapshot should succeed');
    expect(response.result.snapshotSaved).toBe(true);
    expect(mocks.executeScript).toHaveBeenCalledTimes(1);
    expect(mocks.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 42 } }),
    );
    const db = await getDatabase();
    const links = await db.product_assets
      .where('productId')
      .equals(response.result.product.id)
      .toArray();
    const snapshotLink = links.find((link) => link.type === 'snapshot');
    expect(snapshotLink).toBeDefined();
    const asset = snapshotLink ? await db.assets.get(snapshotLink.assetId) : undefined;
    expect(asset?.mimeType).toBe('text/html');
    expect(await asset?.originalBlob.text()).toContain('<strong>static</strong>');
  });

  it('still saves the product when snapshot capture fails', async () => {
    mocks.executeScript.mockRejectedValue(new Error('Cannot access page'));
    const candidate: ExtractedCandidate = {
      ...createEmptyCandidate('https://snapshot-fail.example.test/p/1', 'Snapshot Fail'),
      name: 'Snapshot Fail Product',
      retailer: 'snapshot-fail.example.test',
      retailerProductId: 'SNAP-2',
    };
    const response = await runQuickSave({
      ...quickSaveRequest(candidate),
      selectedImageUrls: [],
      primaryImageUrl: undefined,
      tabId: 99,
      includeSnapshot: true,
    });
    expect(response.ok).toBe(true);
    if (!response.ok) throw new Error('Quick Save should still succeed');
    expect(response.result.snapshotSaved).toBe(false);
    expect(response.result.snapshotError).toContain('Cannot access page');
    expect(response.result.product.name).toBe('Snapshot Fail Product');
  });

  it('validates the message and describes grouped download failures', () => {
    expect(isQuickSaveRequest({ type: QUICK_SAVE_MESSAGE })).toBe(true);
    expect(isQuickSaveRequest({ type: 'unrelated' })).toBe(false);
    expect(isQuickSaveRequest(null)).toBe(false);
    const described = describeQuickSaveError({
      name: 'AssetFetchAggregateError',
      message: '1 selected media item could not be downloaded.',
      failures: [
        { url: 'https://i.ebayimg.com/a.jpg', kind: 'image', message: 'HTTP 404' },
      ],
    });
    expect(described.message).toContain('Advanced Save');
    expect(described.failures).toHaveLength(1);
  });
});
