import { browser } from 'wxt/browser';
import { originPatternsForUrls } from './origins';

/**
 * Must be called directly from a user gesture (button click). Requests only the
 * specific origin patterns needed for the selected media URLs.
 */
export async function requestMediaPermissions(
  urls: string[],
): Promise<{ granted: boolean; origins: string[] }> {
  const origins = originPatternsForUrls(urls);
  if (origins.length === 0) {
    return { granted: true, origins: [] };
  }
  const granted = await browser.permissions.request({ origins });
  return { granted, origins };
}

export async function hasMediaPermissions(urls: string[]): Promise<boolean> {
  const origins = originPatternsForUrls(urls);
  if (origins.length === 0) return true;
  return browser.permissions.contains({ origins });
}

export const ALIEXPRESS_PAGE_ORIGINS = [
  'https://aliexpress.com/*',
  'https://*.aliexpress.com/*',
  'https://aliexpress.us/*',
  'https://*.aliexpress.us/*',
];

/**
 * Optional AliExpress page access (requested only from an explicit user click) so product
 * pages that redirect to a regional subdomain can be read from the extension page without
 * CORS restrictions. List imports still work without it using list-card fallback data.
 */
export async function requestAliExpressAccess(): Promise<boolean> {
  try {
    return await browser.permissions.request({ origins: ALIEXPRESS_PAGE_ORIGINS });
  } catch {
    return false;
  }
}

export async function hasAliExpressAccess(): Promise<boolean> {
  try {
    return await browser.permissions.contains({ origins: ALIEXPRESS_PAGE_ORIGINS });
  } catch {
    return false;
  }
}
