import type { LazyListScrollStepResult } from './lazy-scan';

/**
 * Self-contained in-page scroll step for list discovery (injected via
 * chrome.scripting.executeScript). Scrolls the active tab by roughly one viewport
 * so lazily rendered list cards load, waits for lazy content to settle (bounded),
 * and reports the resulting scroll state. It never clicks, opens links, changes
 * form state or calls retailer APIs.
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
  // Near the end of the currently rendered list, lazy loading is expected; wait
  // longer for the network/render to append cards. While merely scrolling through
  // already-rendered content, only a short settle wait is needed.
  const nearBottom =
    scrollYBefore + viewport >= scrollHeightBefore - Math.max(viewport * 1.5, 600);
  const minSettleMs = nearBottom ? 900 : 120;
  const stableMs = nearBottom ? 320 : 90;
  const maxWaitMs = nearBottom ? 1800 : 360;

  const itemCountBefore = countItems();
  const maxScrollY = Math.max(0, scrollHeightBefore - viewport);
  const targetY = Math.min(
    maxScrollY,
    scrollYBefore + Math.max(240, Math.round(viewport * 0.9)),
  );
  if (targetY > scrollYBefore) {
    window.scrollTo(0, targetY);
  }

  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const started = Date.now();
  let lastHeight = root.scrollHeight;
  let lastCount = countItems();
  let lastChangeAt = Date.now();
  await wait(120);
  while (Date.now() - started < maxWaitMs) {
    const height = root.scrollHeight;
    const count = countItems();
    if (height !== lastHeight || count !== lastCount) {
      lastHeight = height;
      lastCount = count;
      lastChangeAt = Date.now();
    } else if (
      Date.now() - started >= minSettleMs &&
      Date.now() - lastChangeAt >= stableMs
    ) {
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
