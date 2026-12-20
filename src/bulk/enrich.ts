import { browser } from 'wxt/browser';
import { normalizeCandidate } from '../capture/normalize';
import type { ExtractedCandidate } from '../capture/types';
import { captureAdapterForUrl } from '../retailers/registry';
import { extractPageProduct } from '../retailers/universal/extract-page';
import { waitForTabComplete } from './tab-utils';

export async function enrichProductFromUrl(
  url: string,
  options: { timeoutMs?: number } = {},
): Promise<ExtractedCandidate> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Invalid product URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http(s) product URLs can be imported.');
  }

  const tab = await browser.tabs.create({ url: parsed.href, active: false });
  if (tab.id === undefined) {
    throw new Error('Could not open a background product tab.');
  }
  const tabId = tab.id;
  try {
    await waitForTabComplete(tabId, options.timeoutMs ?? 30_000);
    const runExtractor = async (func: () => ExtractedCandidate) => {
      const results = await browser.scripting.executeScript({
        target: { tabId },
        func,
      });
      return results[0]?.result as ExtractedCandidate | undefined;
    };
    const adapter = captureAdapterForUrl(url);
    const extracted = await runExtractor(adapter.extract);
    if (!extracted) {
      throw new Error('No product information could be read from the product page.');
    }
    try {
      return normalizeCandidate(extracted);
    } catch (adapterError) {
      if (adapter.id === 'universal') throw adapterError;
      const fallback = await runExtractor(extractPageProduct);
      if (!fallback) throw adapterError;
      return normalizeCandidate(fallback);
    }
  } finally {
    try {
      await browser.tabs.remove(tabId);
    } catch {
      // Tab already closed.
    }
  }
}
