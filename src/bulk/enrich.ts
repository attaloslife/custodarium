import { normalizeCandidate } from '../capture/normalize';
import type { ExtractedCandidate } from '../capture/types';
import { extractAliExpressProduct } from '../retailers/aliexpress/extract-page';
import { extractAmazonProduct } from '../retailers/amazon/extract-page';
import { extractEbayProduct } from '../retailers/ebay/extract-page';
import { captureAdapterForUrl } from '../retailers/registry';
import { extractPageProduct } from '../retailers/universal/extract-page';
import { fetchHtmlDocument, parseHtmlDocument } from './fetch-html';
import { fetchHtmlViaSourceTab } from './source-tab';

export interface EnrichProductOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sourceTabId?: number | null;
}

export async function enrichProductFromUrl(
  url: string,
  options: EnrichProductOptions = {},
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

  const parsedDocument = parseHtmlDocument(fetched.html);
  const adapter = captureAdapterForUrl(fetched.finalUrl);
  try {
    const dedicatedExtractor =
      adapter.id === 'amazon'
        ? extractAmazonProduct
        : adapter.id === 'aliexpress'
          ? extractAliExpressProduct
          : adapter.id === 'ebay'
            ? extractEbayProduct
            : null;
    if (dedicatedExtractor) {
      const dedicated = dedicatedExtractor(parsedDocument, fetched.finalUrl);
      try {
        return normalizeCandidate(dedicated);
      } catch (adapterError) {
        const fallback = extractPageProduct(parsedDocument, fetched.finalUrl);
        try {
          return normalizeCandidate(fallback);
        } catch {
          throw adapterError;
        }
      }
    }
    const universal = extractPageProduct(parsedDocument, fetched.finalUrl);
    return normalizeCandidate(universal);
  } catch (error) {
    throw new Error(
      `Could not extract product information: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
  }
}
