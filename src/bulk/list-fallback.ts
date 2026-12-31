import { createEmptyCandidate, type ExtractedCandidate } from '../capture/types';
import type { BulkImportItem } from './types';

/**
 * Errors where the list card itself is still genuine usable metadata: the product page
 * could not be fetched/read (network, CORS, HTTP block, empty/oversized response) or its
 * HTML did not yield a valid product (for example a JS-only/blocked page with no name).
 * Unknown/internal errors still fail the item so real problems are not hidden.
 */
export function isListMetadataFallbackError(message: string): boolean {
  return /failed to fetch|could not fetch|network error|network request failed|timed out fetching|load failed|\bcors\b|could not extract product information|product name is required|product page request failed|did not return html|page is too large to import|source list tab|empty product page/i.test(
    message,
  );
}

const CURRENCY_PATTERN =
  /\b(USD|EUR|GBP|TRY|CAD|AUD|BRL|RUB|JPY|INR|PLN|SEK|KRW|NOK|DKK|CHF|MXN|SGD|HKD|AED|SAR|ZAR)\b/i;

export function parseListPriceText(raw: string | undefined): {
  amount: string;
  currency: string;
} {
  const text = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return { amount: '', currency: '' };
  let currency = '';
  const codeMatch = text.match(CURRENCY_PATTERN);
  if (codeMatch?.[1]) currency = codeMatch[1].toUpperCase();
  if (!currency) {
    const upper = text.toUpperCase();
    if (upper.includes('C$') || upper.includes('CA$')) currency = 'CAD';
    else if (upper.includes('A$') || upper.includes('AU$')) currency = 'AUD';
    else if (upper.includes('R$')) currency = 'BRL';
    else if (text.includes('\u20ac')) currency = 'EUR';
    else if (text.includes('\u00a3')) currency = 'GBP';
    else if (text.includes('\u20ba') || /\bTL\b/i.test(text)) currency = 'TRY';
    else if (text.includes('\u00a5') || text.includes('\uFFE5')) currency = 'JPY';
    else if (text.includes('\u20bd')) currency = 'RUB';
    else if (text.includes('\u20b9')) currency = 'INR';
    else if (text.includes('\u20a9')) currency = 'KRW';
    else if (text.includes('z\u0142')) currency = 'PLN';
    else if (/\bkr\b/i.test(text)) currency = 'SEK';
    else if (text.includes('$')) currency = 'USD';
  }
  if (!/^[A-Z]{3}$/.test(currency)) currency = '';

  const normalizedSpacing = text.replace(
    /(\d)[\u00a0\u202f ](?=\d{3}(?:\D|$))/g,
    '$1',
  );
  const match = normalizedSpacing.match(/\d[\d.,']*\d|\d/);
  const token = match ? match[0].replace(/[\s']/g, '') : '';
  if (!token) return { amount: '', currency: '' };
  const lastDot = token.lastIndexOf('.');
  const lastComma = token.lastIndexOf(',');
  let normalized = token;
  if (lastDot >= 0 && lastComma >= 0) {
    normalized =
      lastComma > lastDot
        ? token.replace(/\./g, '').replace(',', '.')
        : token.replace(/,/g, '');
  } else if (lastComma >= 0) {
    const parts = token.split(',');
    if (parts.length > 2) normalized = parts.join('');
    else if ((parts[1] ?? '').length === 1 || (parts[1] ?? '').length === 2) {
      normalized = `${parts[0]}.${parts[1]}`;
    } else normalized = parts.join('');
  } else if (lastDot >= 0) {
    const parts = token.split('.');
    if (parts.length > 2) normalized = parts.join('');
    else normalized = token;
  }
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return { amount: '', currency: '' };
  return { amount: normalized.slice(0, 40), currency };
}

/**
 * Fill fields missing from a full product-page extraction using genuine visible list-card
 * data (e.g. AliExpress product HTML omits the price because it is loaded separately, but the
 * wishlist card showed it). Existing extracted values always win.
 */
export function mergeListMetadataIntoExtracted(
  candidate: ExtractedCandidate,
  item: Pick<
    BulkImportItem,
    | 'title'
    | 'priceText'
    | 'imageUrl'
    | 'selectedImageUrl'
    | 'ratingValue'
    | 'ratingScale'
    | 'ratingCount'
  >,
): ExtractedCandidate {
  let next = candidate;
  const listRatingValue =
    item.ratingValue && /^\d+(?:\.\d+)?$/.test(item.ratingValue) ? item.ratingValue : '';
  const listRatingScale =
    item.ratingScale && /^\d+(?:\.\d+)?$/.test(item.ratingScale) ? item.ratingScale : '';
  const listRatingCount =
    item.ratingCount && /^\d+$/.test(item.ratingCount) ? item.ratingCount : '';
  if (
    listRatingValue &&
    listRatingScale &&
    (!next.ratingValue || !next.ratingScale)
  ) {
    next = {
      ...next,
      ratingValue: listRatingValue,
      ratingScale: listRatingScale,
      sources: { ...next.sources, ratingValue: 'list-page' },
    };
  }
  if (listRatingCount && !next.ratingCount) {
    next = {
      ...next,
      ratingCount: listRatingCount,
      sources: { ...next.sources, ratingCount: 'list-page' },
    };
  }
  const parsedPrice = parseListPriceText(item.priceText);
  if (
    parsedPrice.amount &&
    parsedPrice.currency &&
    (!next.priceAmount || !next.priceCurrency)
  ) {
    next = {
      ...next,
      priceAmount: parsedPrice.amount,
      priceCurrency: parsedPrice.currency,
      sources: { ...next.sources, priceAmount: 'list-page' },
    };
  }
  if (next.images.length === 0) {
    const imageUrl =
      item.selectedImageUrl && /^https?:\/\//i.test(item.selectedImageUrl)
        ? item.selectedImageUrl
        : item.imageUrl && /^https?:\/\//i.test(item.imageUrl)
          ? item.imageUrl
          : '';
    if (imageUrl) {
      next = {
        ...next,
        images: [{ url: imageUrl.slice(0, 2048), alt: item.title, source: 'list-page' }],
        sources: { ...next.sources, images: 'list-page' },
      };
    }
  }
  return next;
}

/**
 * Build a legitimate metadata-only candidate from a list-discovery card when the full
 * product page cannot be fetched (for example, AliExpress redirects product URLs to a
 * different regional subdomain that browser CORS prevents reading in the background) or
 * its HTML yields no extractable product (for example a blocked/JS-only page without a
 * product name). Only real list data (title, product id, visible price, visible image URL)
 * is used; missing fields stay absent.
 */
export function buildListMetadataCandidate(
  item: Pick<
    BulkImportItem,
    | 'title'
    | 'url'
    | 'retailer'
    | 'retailerProductId'
    | 'priceText'
    | 'imageUrl'
    | 'selectedImageUrl'
    | 'ratingValue'
    | 'ratingScale'
    | 'ratingCount'
  >,
): ExtractedCandidate | null {
  const url = (item.url ?? '').trim();
  if (!url || !/^https?:\/\//i.test(url)) return null;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return null;
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') return null;
  if (parsedUrl.username || parsedUrl.password) return null;
  const title = (item.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 600);
  const productId = (item.retailerProductId ?? '').trim().slice(0, 200);
  if (!title || title.length < 2 || title === url || !productId) return null;

  const candidate = createEmptyCandidate(url, title);
  candidate.sourceUrl = url.slice(0, 2048);
  candidate.canonicalUrl = url.slice(0, 2048);
  candidate.pageTitle = title.slice(0, 500);
  candidate.name = title;
  candidate.retailer = (
    item.retailer || parsedUrl.hostname.toLowerCase().replace(/^www\./, '')
  ).slice(0, 200);
  candidate.retailerProductId = productId;
  candidate.language = '';
  const host = parsedUrl.hostname.toLowerCase();
  const idKey = host.includes('amazon.')
    ? 'asin'
    : host.includes('ebay.')
      ? 'ebayItemId'
      : 'productId';
  candidate.identifiers = { [idKey]: productId };
  const price = parseListPriceText(item.priceText);
  if (price.amount && price.currency) {
    candidate.priceAmount = price.amount;
    candidate.priceCurrency = price.currency;
  }
  const listImageUrl =
    item.selectedImageUrl && /^https?:\/\//i.test(item.selectedImageUrl)
      ? item.selectedImageUrl
      : item.imageUrl;
  if (listImageUrl && /^https?:\/\//i.test(listImageUrl)) {
    candidate.images = [
      {
        url: listImageUrl.slice(0, 2048),
        alt: title.slice(0, 300),
        source: 'list-page',
      },
    ];
  }
  candidate.sources = { name: 'list-page' };
  const ratingValue = item.ratingValue && /^\d+(?:\.\d+)?$/.test(item.ratingValue) ? item.ratingValue : '';
  const ratingScale = item.ratingScale && /^\d+(?:\.\d+)?$/.test(item.ratingScale) ? item.ratingScale : '';
  if (ratingValue && ratingScale && Number(ratingValue) > 0 && Number(ratingValue) <= Number(ratingScale)) {
    candidate.ratingValue = ratingValue;
    candidate.ratingScale = ratingScale;
    candidate.sources.ratingValue = 'list-page';
  }
  const ratingCount = item.ratingCount && /^\d+$/.test(item.ratingCount) ? item.ratingCount : '';
  if (ratingCount) {
    candidate.ratingCount = ratingCount;
    candidate.sources.ratingCount = 'list-page';
  }
  if (price.amount && price.currency) candidate.sources.priceAmount = 'list-page';
  if (candidate.images.length > 0) candidate.sources.images = 'list-page';
  return candidate;
}
