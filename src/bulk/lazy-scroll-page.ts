import type { LazyListScrollStepResult } from './lazy-scan';

/**
 * Self-contained in-page scroll step for list discovery (injected via
 * chrome.scripting.executeScript). Scrolls the active tab by roughly one viewport
 * so lazily rendered list cards load, waits for lazy content to settle (bounded),
 * and reports the resulting scroll state. Near the bottom of the list it waits
 * longer and gently nudges the scroll position to trigger scroll/IntersectionObserver
 * based lazy loaders. It never clicks, opens links, changes form state or calls
 * retailer APIs.
 */
export async function scrollListPageStepInPage(): Promise<LazyListScrollStepResult> {
  const doc = document;
  const root = (doc.scrollingElement || doc.documentElement || doc.body) as Element;
  const viewport = window.innerHeight || root.clientHeight || 800;
  const scrollYBefore = window.scrollY || root.scrollTop || 0;
  const scrollHeightBefore = root.scrollHeight || 0;
  const countItems = (): number => {
    try {
      return doc.querySelectorAll(
        '[data-asin], [data-product-id], [data-productid], [data-item-id], [data-itemid], [data-goods-id], a[href*="/item/"], a[href*="/i/"], a[href*="/itm/"], a[href*="productId="], a[href*="product_id="], a[href*="itemId="], a[href*="item_id="]',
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
  // Near the end of the currently rendered list (either already near it or about
  // to arrive there), lazy loading is expected; wait longer for the network/render
  // to append cards and retry scroll triggers. While merely scrolling through
  // already-rendered content, only a short settle wait is needed.
  const bottomZone = Math.max(viewport * 1.5, 600);
  const nearBottom =
    scrollYBefore + viewport >= scrollHeightBefore - bottomZone ||
    targetY + viewport >= scrollHeightBefore - bottomZone;
  const minSettleMs = nearBottom ? 500 : 120;
  const stableMs = nearBottom ? 350 : 90;
  const maxWaitMs = nearBottom ? 4500 : 360;

  if (targetY > scrollYBefore) {
    window.scrollTo(0, targetY);
  }

  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const nudgeScroll = async () => {
    // Small upward step followed by a return to the target gives scroll-event and
    // viewport-sentinel based loaders a fresh trigger without any click/navigation.
    const current = window.scrollY || root.scrollTop || 0;
    const up = Math.max(0, current - Math.max(160, Math.round(viewport * 0.25)));
    window.scrollTo(0, up);
    await wait(90);
    window.scrollTo(0, targetY);
  };
  const started = Date.now();
  let lastHeight = root.scrollHeight;
  let lastCount = countItems();
  let lastChangeAt = started;
  let sawChange = false;
  let nudgedFirst = false;
  let nudgedSecond = false;
  await wait(120);
  while (Date.now() - started < maxWaitMs) {
    const elapsed = Date.now() - started;
    const height = root.scrollHeight;
    const count = countItems();
    if (height !== lastHeight || count !== lastCount) {
      sawChange = true;
      lastHeight = height;
      lastCount = count;
      lastChangeAt = Date.now();
    }
    if (nearBottom) {
      if (sawChange && elapsed >= minSettleMs && Date.now() - lastChangeAt >= stableMs) {
        break;
      }
      if (!sawChange && elapsed >= 1000 && !nudgedFirst) {
        nudgedFirst = true;
        await nudgeScroll();
        continue;
      }
      if (!sawChange && elapsed >= 2400 && !nudgedSecond) {
        nudgedSecond = true;
        await nudgeScroll();
        continue;
      }
    } else if (elapsed >= minSettleMs && Date.now() - lastChangeAt >= stableMs) {
      break;
    }
    await wait(120);
  }

  const scrollY = window.scrollY || root.scrollTop || 0;
  const scrollHeight = root.scrollHeight || 0;
  const itemCount = countItems();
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
