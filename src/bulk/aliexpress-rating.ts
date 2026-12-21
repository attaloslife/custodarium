import { fetchHtmlDocument } from './fetch-html';

export interface AliExpressSearchRating {
  ratingValue: string;
  ratingScale: string;
  ratingCount?: string;
}

export function buildAliExpressSearchUrl(
  title: string,
  sortType?: string,
): string | null {
  const slug = title
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
  if (!slug) return null;
  const base = `https://www.aliexpress.com/w/wholesale-${encodeURIComponent(slug)}.html`;
  return sortType ? `${base}?SortType=${encodeURIComponent(sortType)}` : base;
}

function searchHtmlHasProduct(html: string, productId: string): boolean {
  const escaped = productId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`"productId"\\s*:\\s*"?${escaped}"?`).test(html);
}

/**
 * Parse a product's rating summary from AliExpress search SSR HTML.
 * Search cards embed `"productId":"<id>"` and `"evaluation":{"starRating":...}` objects.
 */
export function parseAliExpressSearchRating(
  html: string,
  productId: string,
): AliExpressSearchRating | null {
  if (!html || !/^\d{5,20}$/.test(productId)) return null;
  const idRegex = /"productId"\s*:\s*"?(\d{5,20})"?/g;
  const matches: Array<{ id: string; index: number; end: number }> = [];
  let match: RegExpExecArray | null = null;
  while ((match = idRegex.exec(html)) && matches.length < 400) {
    if (match[1]) {
      matches.push({ id: match[1], index: match.index, end: idRegex.lastIndex });
    }
  }
  for (let index = 0; index < matches.length; index += 1) {
    const entry = matches[index];
    if (!entry || entry.id !== productId) continue;
    const nextIndex = matches[index + 1]?.index ?? Math.min(html.length, entry.index + 16000);
    const segment = html.slice(entry.index, Math.min(nextIndex, entry.index + 16000));
    const evaluation = segment.match(
      /"evaluation"\s*:\s*\{[^{}]{0,1200}?"starRating"\s*:\s*"?(\d+(?:\.\d+)?)"?/i,
    );
    if (!evaluation?.[1]) continue;
    const value = Number(evaluation[1]);
    if (!Number.isFinite(value) || value <= 0 || value > 5) continue;
    const evaluationStart = evaluation.index ?? 0;
    const evaluationSlice = segment.slice(evaluationStart, evaluationStart + 1200);
    const evalNumber = evaluationSlice.match(/"evalNumber"\s*:\s*"([^"]{1,40})"/i)?.[1] ?? '';
    const count = /^\d{1,9}$/.test(evalNumber.trim()) ? evalNumber.trim() : undefined;
    return {
      ratingValue: evaluation[1],
      ratingScale: '5',
      ...(count ? { ratingCount: count } : {}),
    };
  }
  return null;
}

export async function fetchAliExpressRatingFromSearch(
  productId: string,
  title: string,
  options: { timeoutMs?: number; fetchImpl?: typeof fetch; maxChars?: number } = {},
): Promise<AliExpressSearchRating | null> {
  if (!/^\d{5,20}$/.test(productId)) return null;
  const urls = [
    buildAliExpressSearchUrl(title),
    buildAliExpressSearchUrl(title, 'create_desc'),
  ].filter((value, index, list): value is string => Boolean(value) && list.indexOf(value) === index);
  for (const url of urls) {
    const fetched = await fetchHtmlDocument(url, {
      timeoutMs: options.timeoutMs ?? 15000,
      fetchImpl: options.fetchImpl,
      maxChars: options.maxChars ?? 2_500_000,
    });
    const rating = parseAliExpressSearchRating(fetched.html, productId);
    if (rating) return rating;
    // If the exact product is present but has no evaluation/rating, don't waste another search.
    if (searchHtmlHasProduct(fetched.html, productId)) return null;
  }
  return null;
}
