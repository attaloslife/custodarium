const DB_NAME = 'custodarium-feasibility';
const DB_VERSION = 1;
const STORE_NAME = 'blobs';
const SURVIVAL_KEY = 'survival-blob';

interface StoredBlobRecord {
  blob: Blob;
  sha256: string;
  byteLength: number;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open IndexedDB'));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore, transaction: IDBTransaction) => Promise<T> | T,
): Promise<T> {
  const db = await openDatabase();
  try {
    const transaction = db.transaction(STORE_NAME, mode);
    const store = transaction.objectStore(STORE_NAME);
    const result = await action(store, transaction);
    if (mode === 'readwrite') {
      await transactionDone(transaction);
    }
    return result;
  } finally {
    db.close();
  }
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(length);
  const maxChunk = 65536;
  for (let offset = 0; offset < length; offset += maxChunk) {
    const slice = bytes.subarray(offset, Math.min(offset + maxChunk, length));
    crypto.getRandomValues(slice);
  }
  return bytes;
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

async function putRecord(key: string, record: StoredBlobRecord): Promise<void> {
  await withStore('readwrite', async (store) => {
    await requestResult(store.put(record, key));
  });
}

async function getRecord(key: string): Promise<StoredBlobRecord | undefined> {
  return withStore('readonly', (store) => requestResult(store.get(key)));
}

async function deleteRecord(key: string): Promise<void> {
  await withStore('readwrite', async (store) => {
    await requestResult(store.delete(key));
  });
}

export async function deleteFeasibilityDatabase(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('Could not delete database'));
    request.onblocked = () => reject(new Error('Database deletion blocked'));
  });
  const root = await navigator.storage.getDirectory();
  for await (const [name] of root.entries()) {
    if (name.startsWith('custodarium-feasibility-')) {
      await root.removeEntry(name);
    }
  }
}

interface BlobRoundTripResult {
  requestedBytes: number;
  writeMs: number;
  readMs: number;
  byteLength: number;
  mimeType: string;
  beforeSha256: string;
  afterSha256: string;
  exactMatch: boolean;
}

async function runBlobRoundTrip(sizeBytes: number): Promise<BlobRoundTripResult> {
  const bytes = randomBytes(sizeBytes);
  const beforeSha256 = await sha256Hex(bytes.buffer);
  const blob = new Blob([bytes], { type: 'application/octet-stream' });

  const writeStart = performance.now();
  await putRecord(`roundtrip-${sizeBytes}`, {
    blob,
    sha256: beforeSha256,
    byteLength: sizeBytes,
  });
  const writeMs = performance.now() - writeStart;

  const readStart = performance.now();
  const record = await getRecord(`roundtrip-${sizeBytes}`);
  if (!record) {
    throw new Error(`Missing IndexedDB record for ${sizeBytes} bytes`);
  }
  const restoredBytes = await record.blob.arrayBuffer();
  const readMs = performance.now() - readStart;
  const afterSha256 = await sha256Hex(restoredBytes);

  await deleteRecord(`roundtrip-${sizeBytes}`);

  return {
    requestedBytes: sizeBytes,
    writeMs,
    readMs,
    byteLength: record.blob.size,
    mimeType: record.blob.type,
    beforeSha256,
    afterSha256,
    exactMatch: beforeSha256 === afterSha256 && record.blob.size === sizeBytes,
  };
}

export interface StorageFeasibilityResult {
  userAgent: string;
  estimateBefore: { usage: number | null; quota: number | null };
  persistedBefore: boolean;
  persistGranted: boolean | null;
  persistedAfter: boolean;
  roundTrips: BlobRoundTripResult[];
  estimateAfter: { usage: number | null; quota: number | null };
}

export async function runStorageFeasibility(): Promise<StorageFeasibilityResult> {
  const estimateBefore = await navigator.storage.estimate();
  const persistedBefore = await navigator.storage.persisted();
  let persistGranted: boolean | null = null;
  if (!persistedBefore) {
    persistGranted = await navigator.storage.persist();
  }

  const roundTrips: BlobRoundTripResult[] = [];
  for (const size of [1024 * 1024, 10 * 1024 * 1024, 50 * 1024 * 1024]) {
    roundTrips.push(await runBlobRoundTrip(size));
  }

  return {
    userAgent: navigator.userAgent,
    estimateBefore: {
      usage: estimateBefore.usage ?? null,
      quota: estimateBefore.quota ?? null,
    },
    persistedBefore,
    persistGranted,
    persistedAfter: await navigator.storage.persisted(),
    roundTrips,
    estimateAfter: {
      usage: (await navigator.storage.estimate()).usage ?? null,
      quota: (await navigator.storage.estimate()).quota ?? null,
    },
  };
}

export interface SurvivalStoreResult {
  byteLength: number;
  sha256: string;
  writeMs: number;
}

export async function storeSurvivalBlob(): Promise<SurvivalStoreResult> {
  const sizeBytes = 8 * 1024 * 1024;
  const bytes = randomBytes(sizeBytes);
  const sha256 = await sha256Hex(bytes.buffer);
  const writeStart = performance.now();
  await putRecord(SURVIVAL_KEY, {
    blob: new Blob([bytes], { type: 'application/octet-stream' }),
    sha256,
    byteLength: sizeBytes,
  });
  return {
    byteLength: sizeBytes,
    sha256,
    writeMs: performance.now() - writeStart,
  };
}

export interface SurvivalReadResult {
  exists: boolean;
  byteLength: number | null;
  sha256: string | null;
  expectedSha256: string | null;
  readMs: number;
  exactMatch: boolean;
}

export async function readSurvivalBlob(): Promise<SurvivalReadResult> {
  const readStart = performance.now();
  const record = await getRecord(SURVIVAL_KEY);
  if (!record) {
    return {
      exists: false,
      byteLength: null,
      sha256: null,
      expectedSha256: null,
      readMs: performance.now() - readStart,
      exactMatch: false,
    };
  }
  const bytes = await record.blob.arrayBuffer();
  const sha256 = await sha256Hex(bytes);
  return {
    exists: true,
    byteLength: record.blob.size,
    sha256,
    expectedSha256: record.sha256,
    readMs: performance.now() - readStart,
    exactMatch: sha256 === record.sha256 && record.blob.size === record.byteLength,
  };
}
