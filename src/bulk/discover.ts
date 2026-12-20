import { browser } from 'wxt/browser';
import { discoverAmazonListInPage } from '../retailers/amazon/discover-page';
import type { AmazonListDiscoveryResult } from '../retailers/shared/types';
import { waitForTabComplete } from './tab-utils';

export async function discoverListFromUrl(
  url: string,
  options: { timeoutMs?: number } = {},
): Promise<AmazonListDiscoveryResult> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Invalid list page URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http(s) list URLs can be discovered.');
  }
  const tab = await browser.tabs.create({ url: parsed.href, active: false });
  if (tab.id === undefined) {
    throw new Error('Could not open a background list tab.');
  }
  const tabId = tab.id;
  try {
    await waitForTabComplete(tabId, options.timeoutMs ?? 30_000);
    const results = await browser.scripting.executeScript({
      target: { tabId },
      func: discoverAmazonListInPage,
    });
    const discovery = results[0]?.result as AmazonListDiscoveryResult | undefined;
    if (!discovery) {
      throw new Error('No list information could be read from the page.');
    }
    return discovery;
  } finally {
    try {
      await browser.tabs.remove(tabId);
    } catch {
      // Tab already closed.
    }
  }
}
