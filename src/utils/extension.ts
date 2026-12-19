import { browser } from 'wxt/browser';

export const DASHBOARD_PAGE = '/dashboard.html';

export function getAppVersion(): string {
  return browser.runtime.getManifest().version;
}

export async function openDashboard(): Promise<void> {
  const url = browser.runtime.getURL(DASHBOARD_PAGE);
  await browser.tabs.create({ url });
}
