import { browser } from 'wxt/browser';
import { extractPageSnapshot } from './extract';
import { MAX_SNAPSHOT_HTML_LENGTH, sanitizeSnapshotHtml } from './sanitize';

export type SnapshotCaptureResult =
  | { ok: true; html: string }
  | { ok: false; error: string };

export async function captureSnapshotFromTab(tabId: number): Promise<SnapshotCaptureResult> {
  try {
    const injection = await browser.scripting.executeScript({
      target: { tabId },
      func: extractPageSnapshot,
    });
    const raw = injection[0]?.result;
    if (typeof raw !== 'string' || !raw.trim()) {
      return { ok: false, error: 'No page content could be captured for the snapshot.' };
    }
    let html = raw;
    if (typeof document !== 'undefined') {
      html = sanitizeSnapshotHtml(raw);
    }
    if (!html.trim()) {
      return { ok: false, error: 'The page snapshot was empty after sanitisation.' };
    }
    if (html.length > MAX_SNAPSHOT_HTML_LENGTH) {
      html = html.slice(0, MAX_SNAPSHOT_HTML_LENGTH);
    }
    return { ok: true, html };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not capture a page snapshot.',
    };
  }
}
