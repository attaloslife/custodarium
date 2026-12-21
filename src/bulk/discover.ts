import type { RetailerListDiscoveryResult } from '../retailers/shared/types';
import { listDiscoveryAdapterForUrl } from '../retailers/registry';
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
): Promise<RetailerListDiscoveryResult> {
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
  const adapter =
    listDiscoveryAdapterForUrl(fetched.finalUrl) ?? listDiscoveryAdapterForUrl(parsed.href);
  if (!adapter) {
    throw new Error('This page is not a supported wishlist, watchlist or cart URL.');
  }
  const document = parseHtmlDocument(fetched.html);
  return adapter.discover(document, fetched.finalUrl);
}
