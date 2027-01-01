import type {
  RetailerDiscoveredItem,
  RetailerListDiscoveryResult,
} from '../retailers/shared/types';

export interface LazyListScrollStepResult {
  atBottom: boolean;
  changed: boolean;
  scrollHeight: number;
  scrollY: number;
  scrollYBefore: number;
  itemCount: number;
  /**
   * Explicit end-of-list marker state when the retailer renders one (e.g. Amazon
   * wishlists' `#endOfListMarker`). `absent` means the marker was not rendered yet
   * and the heuristic bottom/no-growth stop must not end the scan early; `unknown`
   * means the page has no known marker and the existing heuristic applies.
   */
  endMarker?: 'found' | 'absent' | 'unknown';
}

export interface LazyListScanOptions {
  initial: RetailerListDiscoveryResult;
  discover: () => Promise<RetailerListDiscoveryResult>;
  scrollStep: () => Promise<LazyListScrollStepResult>;
  restoreScroll: (scrollY: number) => Promise<void>;
  onProgress?: (items: RetailerDiscoveredItem[], step: number) => void;
  maxSteps?: number;
  maxItems?: number;
  maxDurationMs?: number;
  stalledSteps?: number;
  now?: () => number;
}

export interface LazyListScanResult {
  discovery: RetailerListDiscoveryResult;
  steps: number;
  limited: boolean;
  scrolled: boolean;
}

export const LAZY_LIST_SCAN_DEFAULT_MAX_STEPS = 420;
export const LAZY_LIST_SCAN_DEFAULT_MAX_ITEMS = 1000;
export const LAZY_LIST_SCAN_DEFAULT_MAX_DURATION_MS = 120_000;
export const LAZY_LIST_SCAN_DEFAULT_STALLED_STEPS = 4;

function itemKey(item: RetailerDiscoveredItem): string {
  const retailer = item.retailer.trim().toLowerCase();
  const id = item.retailerProductId.trim();
  return id ? `${retailer}:${id}` : `${retailer}:${item.url}`;
}

/**
 * Merge successive in-page discovery snapshots from a lazily rendered list.
 * Earlier snapshots win (the first discovery is the closest to the user's current
 * view); later snapshots append newly rendered items and fill missing fields only.
 */
export function mergeListDiscoveries(
  base: RetailerListDiscoveryResult,
  next: RetailerListDiscoveryResult,
): RetailerListDiscoveryResult {
  const merged: RetailerDiscoveredItem[] = [];
  const indexByKey = new Map<string, number>();
  for (const item of [...base.items, ...next.items]) {
    const key = itemKey(item);
    const existingIndex = indexByKey.get(key);
    if (existingIndex === undefined) {
      indexByKey.set(key, merged.length);
      merged.push({ ...item });
    } else {
      const existing = merged[existingIndex]!;
      merged[existingIndex] = {
        ...existing,
        ...(existing.imageUrl ? {} : item.imageUrl ? { imageUrl: item.imageUrl } : {}),
        ...(existing.priceText ? {} : item.priceText ? { priceText: item.priceText } : {}),
        ...(existing.ratingValue ? {} : item.ratingValue ? { ratingValue: item.ratingValue } : {}),
        ...(existing.ratingScale ? {} : item.ratingScale ? { ratingScale: item.ratingScale } : {}),
        ...(existing.ratingCount ? {} : item.ratingCount ? { ratingCount: item.ratingCount } : {}),
      };
    }
  }
  return {
    ...base,
    ...(base.nextPageUrl || next.nextPageUrl
      ? { nextPageUrl: base.nextPageUrl ?? next.nextPageUrl }
      : {}),
    items: merged.map((item, index) => ({ ...item, position: index })),
  };
}

/**
 * Bounded, user-initiated scroll scan for lazily rendered wishlist/cart pages.
 * It only scrolls the active list tab (no clicks, pagination navigation or account
 * mutations), merges each fresher discovery snapshot, stops at the end of the list
 * or at hard step/time/item bounds, and always restores the original scroll offset.
 */
export async function scanLazyList(
  options: LazyListScanOptions,
): Promise<LazyListScanResult> {
  const maxSteps = options.maxSteps ?? LAZY_LIST_SCAN_DEFAULT_MAX_STEPS;
  const maxItems = options.maxItems ?? LAZY_LIST_SCAN_DEFAULT_MAX_ITEMS;
  const maxDurationMs = options.maxDurationMs ?? LAZY_LIST_SCAN_DEFAULT_MAX_DURATION_MS;
  const stalledLimit = options.stalledSteps ?? LAZY_LIST_SCAN_DEFAULT_STALLED_STEPS;
  const now = options.now ?? (() => Date.now());
  const startedAt = now();
  let discovery = options.initial;
  let steps = 0;
  let stalled = 0;
  let limited = false;
  let scrolled = false;
  let restoreY: number | null = null;
  let reachedEnd = false;

  try {
    while (steps < maxSteps) {
      if (discovery.items.length >= maxItems) {
        limited = true;
        break;
      }
      if (now() - startedAt >= maxDurationMs) {
        limited = true;
        break;
      }
      const beforeCount = discovery.items.length;
      const step = await options.scrollStep();
      steps += 1;
      const moved = step.scrollY !== step.scrollYBefore;
      if (moved) scrolled = true;
      if (restoreY === null) restoreY = step.scrollYBefore;
      discovery = mergeListDiscoveries(discovery, await options.discover());
      if (discovery.items.length >= maxItems) {
        discovery = { ...discovery, items: discovery.items.slice(0, maxItems) };
        limited = true;
        options.onProgress?.(discovery.items, steps);
        break;
      }
      const gained = discovery.items.length - beforeCount;
      const endMarker = step.endMarker ?? 'unknown';
      // Scrolling through already-rendered cards yields no new items yet, but it
      // is real progress toward the next lazy-load trigger; only count a step as
      // stalled when neither new products nor scroll movement happened.
      stalled = gained > 0 || moved ? 0 : stalled + 1;
      options.onProgress?.(discovery.items, steps);
      if (endMarker === 'found') {
        // The retailer rendered its explicit end-of-list marker (e.g. Amazon's
        // "End of list" element) after all items were discovered; this is the
        // true end of the list even if the last batch arrived on this step.
        reachedEnd = true;
        break;
      }
      if (step.atBottom && gained === 0) {
        if (endMarker === 'absent') {
          // Amazon wishlists show an explicit end marker; without it more items
          // are still loading/appending. Keep probing within hard bounds instead
          // of mistaking a temporarily quiet bottom for the end of the list.
          if (stalled >= stalledLimit) {
            limited = true;
            break;
          }
        } else {
          // The scroll step already waited and nudged at the bottom for lazy
          // content; no further products appeared, so this is the end of the list.
          reachedEnd = true;
          break;
        }
      }
      if (!step.changed && stalled >= 1 && endMarker !== 'absent') {
        // No scrolling happened (e.g. an inner container prevented scrolling)
        // and no products appeared; stop instead of looping. The scroll step
        // already waited/poked near the bottom, so a non-limited stop at the
        // bottom is treated as the end of the list.
        if (!step.atBottom) limited = true;
        break;
      }
      if (!step.atBottom && stalled >= stalledLimit) {
        limited = true;
        break;
      }
    }
    if (!reachedEnd && (steps >= maxSteps || discovery.items.length >= maxItems)) {
      limited = true;
    }
    if (!reachedEnd && now() - startedAt >= maxDurationMs) limited = true;
  } finally {
    if (restoreY !== null) {
      try {
        await options.restoreScroll(restoreY);
      } catch {
        // Best-effort restore; discovery results are still valid.
      }
    }
  }

  return { discovery, steps, limited, scrolled };
}
