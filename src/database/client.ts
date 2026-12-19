import { browser } from 'wxt/browser';
import { openDatabase, type CustodariumDatabase } from './db';

let databasePromise: Promise<CustodariumDatabase> | null = null;

export function getDatabase(): Promise<CustodariumDatabase> {
  if (!databasePromise) {
    databasePromise = openDatabase(browser.runtime.getManifest().version).catch((error) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}
