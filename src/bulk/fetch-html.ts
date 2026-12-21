export interface FetchHtmlOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  maxChars?: number;
}

export interface FetchedHtml {
  html: string;
  finalUrl: string;
}

function validateHttpUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Invalid page URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http(s) page URLs can be fetched.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credentials in page URLs are not allowed.');
  }
  return parsed;
}

export async function fetchHtmlDocument(
  url: string,
  options: FetchHtmlOptions = {},
): Promise<FetchedHtml> {
  const parsed = validateHttpUrl(url);
  const maxChars = options.maxChars ?? 5_000_000;
  const fetcher = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 30_000);
  try {
    let response: Response;
    try {
      response = await fetcher(parsed.href, {
        credentials: 'include',
        redirect: 'follow',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        headers: { accept: 'text/html,application/xhtml+xml' },
        signal: controller.signal,
      });
    } catch (error) {
      if ((error as { name?: string }).name === 'AbortError') {
        throw new Error('Timed out fetching the product page.');
      }
      throw new Error(
        `Could not fetch the product page: ${error instanceof Error ? error.message : 'network error'}`,
      );
    }
    if (!response.ok) {
      throw new Error(`Product page request failed with HTTP ${response.status}.`);
    }
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (contentType && !/text\/html|application\/xhtml\+xml/.test(contentType)) {
      throw new Error(`Product page did not return HTML (${contentType}).`);
    }
    const contentLength = Number(response.headers.get('content-length') ?? '');
    if (Number.isFinite(contentLength) && contentLength > maxChars) {
      throw new Error('Product page is too large to import.');
    }
    const html = await response.text();
    if (html.length > maxChars) {
      throw new Error('Product page is too large to import.');
    }
    return { html, finalUrl: response.url || parsed.href };
  } finally {
    clearTimeout(timer);
  }
}

export function parseHtmlDocument(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}
