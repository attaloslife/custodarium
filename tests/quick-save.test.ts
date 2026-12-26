import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyCandidate, type ExtractedCandidate } from '../src/capture/types';
import {
  describeQuickSaveError,
  isQuickSaveRequest,
  QUICK_SAVE_MESSAGE,
  runQuickSave,
  type QuickSaveRequest,
} from '../src/capture/quick-save';

const mocks = vi.hoisted(() => ({
  requestPermission: vi.fn(),
  events: [] as string[],
}));

vi.mock('wxt/browser', () => ({
  browser: {
    permissions: {
      request: mocks.requestPermission,
      contains: vi.fn(async () => true),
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
