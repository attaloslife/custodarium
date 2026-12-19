import {
  Unzip,
  UnzipInflate,
  UnzipPassThrough,
  Zip,
  ZipDeflate,
  ZipPassThrough,
  strToU8,
} from 'fflate';

const SMALL_ARCHIVE_NAME = 'custodarium-feasibility-small-zip64.zip';
const LARGE_ARCHIVE_NAME = 'custodarium-feasibility-large-zip64.zip';
const MANIFEST_PATH = 'manifest.json';
const LARGE_ENTRY_PATH = 'assets/large.bin';
const CHUNK_SIZE = 1024 * 1024;

export const ZIP64_COMPRESSED_UNCOMPRESSED_BYTES = 4 * 1024 * 1024 * 1024 + 1024 * 1024;
export const ZIP64_STORED_UNCOMPRESSED_BYTES = 4 * 1024 * 1024 * 1024 + 1024 * 1024;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function getOpfsFileHandle(name: string): Promise<FileSystemFileHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getFileHandle(name, { create: true });
}

async function removeOpfsFile(name: string): Promise<void> {
  const root = await navigator.storage.getDirectory();
  try {
    await root.removeEntry(name);
  } catch {
    // File did not exist.
  }
}

export interface Zip64WriteResult {
  uncompressedBytes: number;
  archiveBytes: number;
  elapsedMs: number;
  base64Archive: string;
}

export async function runCompressedZip64Write(): Promise<Zip64WriteResult> {
  const start = performance.now();
  await removeOpfsFile(SMALL_ARCHIVE_NAME);
  const fileHandle = await getOpfsFileHandle(SMALL_ARCHIVE_NAME);
  const writable = await fileHandle.createWritable();

  let writeChain = Promise.resolve();
  let zipError: Error | null = null;
  let resolveFinished: () => void = () => undefined;
  let rejectFinished: (error: Error) => void = () => undefined;
  const finished = new Promise<void>((resolve, reject) => {
    resolveFinished = resolve;
    rejectFinished = reject;
  });

  const zip = new Zip((error, chunk, final) => {
    if (error) {
      zipError = error;
      rejectFinished(error);
      return;
    }
    if (chunk) {
      writeChain = writeChain.then(() => writable.write(chunk));
    }
    if (final) {
      writeChain
        .then(() => writable.close())
        .then(() => resolveFinished())
        .catch((closeError: unknown) => {
          rejectFinished(
            closeError instanceof Error ? closeError : new Error(String(closeError)),
          );
        });
    }
  });

  const manifest = new ZipDeflate(MANIFEST_PATH, { level: 1 });
  zip.add(manifest);
  manifest.push(
    strToU8(
      JSON.stringify({
        format: 'custodarium',
        formatVersion: '1.0',
        purpose: 'v0.0.2 ZIP64 feasibility prototype',
      }),
    ),
    true,
  );

  const largeEntry = new ZipDeflate(LARGE_ENTRY_PATH, { level: 1 });
  zip.add(largeEntry);
  const zeroChunk = new Uint8Array(CHUNK_SIZE);
  let offset = 0;
  while (offset < ZIP64_COMPRESSED_UNCOMPRESSED_BYTES) {
    const remaining = ZIP64_COMPRESSED_UNCOMPRESSED_BYTES - offset;
    const length = Math.min(CHUNK_SIZE, remaining);
    const chunk = length === CHUNK_SIZE ? zeroChunk : zeroChunk.subarray(0, length);
    offset += length;
    largeEntry.push(chunk, offset === ZIP64_COMPRESSED_UNCOMPRESSED_BYTES);
    if (zipError) {
      throw zipError;
    }
    if ((offset / CHUNK_SIZE) % 64 === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  zip.end();
  await finished;

  const file = await fileHandle.getFile();
  const archiveBytes = file.size;
  const archiveBuffer = await file.arrayBuffer();
  const archive = new Uint8Array(archiveBuffer);
  await removeOpfsFile(SMALL_ARCHIVE_NAME);

  return {
    uncompressedBytes: ZIP64_COMPRESSED_UNCOMPRESSED_BYTES,
    archiveBytes,
    elapsedMs: performance.now() - start,
    base64Archive: bytesToBase64(archive),
  };
}

export interface Zip64LargeStoredResult {
  uncompressedBytes: number;
  archiveBytes: number;
  elapsedMs: number;
  downloadTriggered: boolean;
}

export async function runLargeStoredZip64Archive(): Promise<Zip64LargeStoredResult> {
  const start = performance.now();
  await removeOpfsFile(LARGE_ARCHIVE_NAME);
  const fileHandle = await getOpfsFileHandle(LARGE_ARCHIVE_NAME);
  const writable = await fileHandle.createWritable();

  const emittedChunks: Uint8Array<ArrayBuffer>[] = [];
  let zipError: Error | null = null;
  let resolveFinished: () => void = () => undefined;
  let rejectFinished: (error: Error) => void = () => undefined;
  const finishedPromise = new Promise<void>((resolve, reject) => {
    resolveFinished = resolve;
    rejectFinished = reject;
  });

  const zip = new Zip((error, chunk, final) => {
    if (error) {
      zipError = error;
      rejectFinished(error);
      return;
    }
    if (chunk) {
      emittedChunks.push(chunk as Uint8Array<ArrayBuffer>);
    }
    if (final) {
      resolveFinished();
    }
  });

  async function flushChunks(): Promise<void> {
    if (zipError) {
      throw zipError;
    }
    while (emittedChunks.length > 0) {
      const chunk = emittedChunks.shift();
      if (chunk) {
        await writable.write(chunk);
      }
    }
  }

  const manifest = new ZipPassThrough(MANIFEST_PATH);
  zip.add(manifest);
  manifest.push(
    strToU8(
      JSON.stringify({
        format: 'custodarium',
        formatVersion: '1.0',
        purpose: 'v0.0.2 ZIP64 large-archive feasibility prototype',
      }),
    ),
    true,
  );
  await flushChunks();

  const largeEntry = new ZipPassThrough(LARGE_ENTRY_PATH);
  zip.add(largeEntry);
  const zeroChunk = new Uint8Array(CHUNK_SIZE);
  let offset = 0;
  while (offset < ZIP64_STORED_UNCOMPRESSED_BYTES) {
    const remaining = ZIP64_STORED_UNCOMPRESSED_BYTES - offset;
    const length = Math.min(CHUNK_SIZE, remaining);
    const chunk = length === CHUNK_SIZE ? zeroChunk : zeroChunk.subarray(0, length);
    offset += length;
    largeEntry.push(chunk, offset === ZIP64_STORED_UNCOMPRESSED_BYTES);
    await flushChunks();
  }

  zip.end();
  await finishedPromise;
  await flushChunks();
  await writable.close();

  const file = await fileHandle.getFile();
  const archiveBytes = file.size;
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'custodarium-zip64-large.zip';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);

  return {
    uncompressedBytes: ZIP64_STORED_UNCOMPRESSED_BYTES,
    archiveBytes,
    elapsedMs: performance.now() - start,
    downloadTriggered: true,
  };
}

export interface Zip64ReadResult {
  entryNames: string[];
  largeEntryOriginalSize: number | null;
  largeEntryBytesRead: number;
  allLargeEntryBytesZero: boolean;
  elapsedMs: number;
}

export async function readZip64FromBase64(base64Archive: string): Promise<Zip64ReadResult> {
  const start = performance.now();
  const bytes = base64ToBytes(base64Archive);
  const entryNames: string[] = [];
  let largeEntryOriginalSize: number | null = null;
  let largeEntryBytesRead = 0;
  let allLargeEntryBytesZero = true;

  const unzip = new Unzip((file) => {
    entryNames.push(file.name);
    if (file.name !== LARGE_ENTRY_PATH) {
      return;
    }
    largeEntryOriginalSize = file.originalSize ?? null;
    file.ondata = (error, chunk) => {
      if (error) {
        throw error;
      }
      if (!chunk || chunk.length === 0) {
        return;
      }
      largeEntryBytesRead += chunk.length;
      if (allLargeEntryBytesZero) {
        for (let index = 0; index < chunk.length; index += 1) {
          if (chunk[index] !== 0) {
            allLargeEntryBytesZero = false;
            break;
          }
        }
      }
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  unzip.register(UnzipPassThrough);

  const feedSize = 256 * 1024;
  for (let offset = 0; offset < bytes.length; offset += feedSize) {
    const slice = bytes.subarray(offset, Math.min(offset + feedSize, bytes.length));
    unzip.push(slice, offset + feedSize >= bytes.length);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return {
    entryNames,
    largeEntryOriginalSize,
    largeEntryBytesRead,
    allLargeEntryBytesZero,
    elapsedMs: performance.now() - start,
  };
}
