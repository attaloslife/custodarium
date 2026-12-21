import { discoverAmazonListInPage } from '../retailers/amazon/discover-page';
import type { AmazonListDiscoveryResult } from '../retailers/shared/types';
import { fetchHtmlDocument, parseHtmlDocument } from './fetch-html';
import { fetchHtmlViaSourceTab } from './source-tab';

export interface DiscoverListOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sourceTabId?: number | null;
}

export async function discoverListFromUrl(
  url: string,
  options: DiscoverListOptions = {},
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
  let fetched: { html: string; finalUrl: string };
  if (options.sourceTabId !== undefined && options.sourceTabId !== null) {
    try {
      fetched = await fetchHtmlViaSourceTab(options.sourceTabId, parsed.href);
    } catch (sourceError) {
      try {
        fetched = await fetchHtmlDocument(parsed.href, options);
      } catch {
        throw sourceError;
      }
    }
  } else {
    fetched = await fetchHtmlDocument(parsed.href, options);
  }
  const document = parseHtmlDocument(fetched.html);
  return discoverAmazonListInPage(document, fetched.finalUrl);
}
