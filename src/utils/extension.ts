import { browser } from 'wxt/browser';

export const DASHBOARD_PAGE = '/dashboard.html';
export const BULK_IMPORT_PAGE = '/import.html';

export function getAppVersion(): string {
  const manifest = browser.runtime.getManifest();
  return manifest.version_name ?? manifest.version;
}

export async function openDashboard(): Promise<void> {
  const url = browser.runtime.getURL(DASHBOARD_PAGE);
  await browser.tabs.create({ url });
}

export async function openBulkImporter(): Promise<void> {
  const url = browser.runtime.getURL(BULK_IMPORT_PAGE);
  await browser.tabs.create({ url });
}
