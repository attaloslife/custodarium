import { browser } from 'wxt/browser';

export interface SourceTabFetchResult {
  ok: boolean;
  status?: number;
  url?: string;
  contentType?: string;
  text?: string;
  error?: string;
}

/**
 * Fetch a same-origin page using the user's already-authorised source list tab context.
 * Runs inside that tab's page context via activeTab/scripting; no new tabs are opened.
 */
export async function fetchHtmlViaSourceTab(
  tabId: number,
  url: string,
): Promise<{ html: string; finalUrl: string }> {
  let results: Array<{ result?: unknown }>;
  try {
    results = await browser.scripting.executeScript({
      target: { tabId },
      func: async (targetUrl: string) => {
        try {
          const response = await fetch(targetUrl, {
            credentials: 'include',
            redirect: 'follow',
            cache: 'no-store',
            headers: { accept: 'text/html,application/xhtml+xml' },
          });
          if (!response.ok) {
            return { ok: false, status: response.status };
          }
          const contentType = response.headers.get('content-type') ?? '';
          if (contentType && !/text\/html|application\/xhtml\+xml/i.test(contentType)) {
            return { ok: false, error: `Page did not return HTML (${contentType}).` };
          }
          const text = await response.text();
          if (text.length > 5_000_000) {
            return { ok: false, error: 'Product page is too large to import.' };
          }
          return {
            ok: true,
            status: response.status,
            url: response.url || targetUrl,
            contentType,
            text,
          };
        } catch (error) {
          return {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      },
      args: [url],
    });
  } catch (error) {
    throw new Error(
      `The source list tab could not read product pages (keep it open during import, or use Import from the dashboard to grant page access): ${
        error instanceof Error ? error.message : 'scripting failed'
      }`,
    );
  }
  const result = results[0]?.result as SourceTabFetchResult | undefined;
  if (!result) {
    throw new Error('No response was returned from the source list tab.');
  }
  if (!result.ok) {
    if (result.error) throw new Error(result.error);
    if (result.status) throw new Error(`Product page request failed with HTTP ${result.status}.`);
    throw new Error('Product page request failed.');
  }
  if (!result.text || !result.url) {
    throw new Error('Source list tab returned an empty product page.');
  }
  return { html: result.text, finalUrl: result.url };
}
