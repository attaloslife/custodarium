import type { LazyListScrollStepResult } from './lazy-scan';

/**
 * Self-contained in-page scroll step for list discovery (injected via
 * chrome.scripting.executeScript). Scrolls the active tab by roughly one viewport
 * so lazily rendered list cards load, waits briefly for content to settle and
 * reports the resulting scroll state. Only when a step reaches the end of the
 * currently rendered list does it wait longer and perform at most one small
 * bounded scroll nudge to retrigger scroll/IntersectionObserver lazy loaders. It
 * never clicks, opens links, changes form state or calls retailer APIs.
 */
export async function scrollListPageStepInPage(): Promise<LazyListScrollStepResult> {
  const doc = document;
  const root = (doc.scrollingElement || doc.documentElement || doc.body) as Element;
  const viewport = window.innerHeight || root.clientHeight || 800;
  const scrollYBefore = window.scrollY || root.scrollTop || 0;
  const scrollHeightBefore = root.scrollHeight || 0;
  const pageLocation = (() => {
    try {
      return { hostname: location.hostname, pathname: location.pathname, search: location.search };
    } catch {
      return { hostname: '', pathname: '', search: '' };
    }
  })();
  const isAmazonWishlist =
    /(?:^|\.)amazon\./i.test(pageLocation.hostname) &&
    (/\/wishlist/i.test(pageLocation.pathname) ||
      /\/registry/i.test(pageLocation.pathname) ||
      /[?&]listType=wishlist(?:&|$)/i.test(pageLocation.search));
  const hasEndOfListMarker = (): boolean => {
    try {
      return Boolean(
        doc.getElementById('endOfListMarker') ??
          doc.querySelector(
            '[id*="endOfList" i], [id*="end-of-list" i], [class*="end-of-list" i], [data-testid*="end-of-list" i]',
          ),
      );
    } catch {
      return false;
    }
  };
  const countItems = (): number => {
    try {
      return doc.querySelectorAll(
        '[data-asin], [data-product-id], [data-productid], [data-item-id], [data-itemid], [data-goods-id], [data-id], .g-item-sortable, [id^="item_"], [data-testid*="wishlist-item" i], a[href*="/item/"], a[href*="/i/"], a[href*="/itm/"], a[href*="productId="], a[href*="product_id="], a[href*="itemId="], a[href*="item_id="]',
      ).length;
    } catch {
      return 0;
    }
  };
  const itemCountBefore = countItems();
  const maxScrollY = Math.max(0, scrollHeightBefore - viewport);
  const targetY = Math.min(
    maxScrollY,
    scrollYBefore + Math.max(240, Math.round(viewport * 0.9)),
  );
  // Only probe at the actual end of the currently rendered list. Steps that are
  // still moving through already-rendered content use a short settle wait so the
  // scan stays smooth; lazy loaders trigger naturally as the viewport arrives.
  const atListEnd = targetY >= maxScrollY - 2;
  const minSettleMs = atListEnd ? 400 : 80;
  const stableMs = atListEnd ? 300 : 70;
  const maxWaitMs = atListEnd ? 3500 : 260;
  const pollMs = atListEnd ? 120 : 60;

  if (targetY > scrollYBefore) {
    window.scrollTo(0, targetY);
  }

  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const nudgeScroll = async () => {
    // One small upward step followed by a return to the bottom gives scroll-event
    // and viewport-sentinel based loaders a fresh trigger without any click or
    // navigation and without repeated visible bouncing.
    const current = window.scrollY || root.scrollTop || 0;
    const nudgeDistance = Math.min(120, Math.max(48, Math.round(viewport * 0.1)));
    const up = Math.max(0, current - nudgeDistance);
    window.scrollTo(0, up);
    await wait(60);
    window.scrollTo(0, targetY);
  };
  const started = Date.now();
  let lastHeight = root.scrollHeight;
  let lastCount = countItems();
  let markerFound = hasEndOfListMarker();
  let lastChangeAt = started;
  let sawChange = false;
  let nudged = false;
  await wait(atListEnd ? 120 : 60);
  while (Date.now() - started < maxWaitMs) {
    const elapsed = Date.now() - started;
    const height = root.scrollHeight;
    const count = countItems();
    const markerNow = hasEndOfListMarker();
    if (height !== lastHeight || count !== lastCount || markerNow !== markerFound) {
      sawChange = true;
      lastHeight = height;
      lastCount = count;
      markerFound = markerNow;
      lastChangeAt = Date.now();
    }
    if (atListEnd) {
      if (markerFound && elapsed >= minSettleMs && Date.now() - lastChangeAt >= stableMs) {
        // The explicit end-of-list marker means the retailer has finished
        // rendering the whole list; no further probe or nudge is needed.
        break;
      }
      if (sawChange && elapsed >= minSettleMs && Date.now() - lastChangeAt >= stableMs) {
        break;
      }
      if (!sawChange && elapsed >= 1000 && !nudged) {
        nudged = true;
        await nudgeScroll();
        continue;
      }
    } else if (elapsed >= minSettleMs && Date.now() - lastChangeAt >= stableMs) {
      break;
    }
    await wait(pollMs);
  }

  const scrollY = window.scrollY || root.scrollTop || 0;
  const scrollHeight = root.scrollHeight || 0;
  const itemCount = countItems();
  const endMarker: LazyListScrollStepResult['endMarker'] = hasEndOfListMarker()
    ? 'found'
    : isAmazonWishlist
      ? 'absent'
      : 'unknown';
  return {
    atBottom: scrollY + viewport >= scrollHeight - 4,
    changed:
      scrollHeight !== scrollHeightBefore ||
      scrollY !== scrollYBefore ||
      itemCount !== itemCountBefore,
    scrollHeight,
    scrollY,
    scrollYBefore,
    itemCount,
    endMarker,
  };
}

/** Self-contained best-effort scroll restore after a list scan. */
export function restoreListScrollInPage(scrollY: number): void {
  try {
    const y = typeof scrollY === 'number' && Number.isFinite(scrollY) ? Math.max(0, scrollY) : 0;
    window.scrollTo(0, y);
  } catch {
    // Ignore restore failures.
  }
}
