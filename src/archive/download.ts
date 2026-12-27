import type { CustodariumDatabase } from '../database';
import { ArchiveError } from './errors';
import { writeLibraryArchive } from './export';
import type { ExportArchiveOptions, ExportArchiveResult } from './format';
import { acquireLock, navigatorLocks, withAvailableLock } from './opfs-locks';
import { MemoryArchiveSink, type ArchiveSink } from './zip-writer';

const EXPORT_DIRECTORY = 'custodarium-archive-exports';
const EXPORT_FILE_PREFIX = 'custodarium-export-';
const EXPORT_LOCK_PREFIX = 'custodarium-archive-export-lock:';
const DOWNLOAD_CLEANUP_DELAY_MS = 60_000;

interface ExportSinkHandle {
  sink: ArchiveSink;
  getBlob: () => Promise<Blob>;
  cleanup: () => Promise<void>;
}

interface StorageWithOpfs {
  getDirectory?: () => Promise<FileSystemDirectoryHandle>;
}

function timestampForFilename(isoTimestamp: string): string {
  return isoTimestamp.replace(/[:.]/g, '-');
}

function archiveFilename(result: ExportArchiveResult): string {
  return `custodarium-${result.archiveType}-${timestampForFilename(
    result.manifest.createdAt,
  )}.custodarium`;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  globalThis.setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_CLEANUP_DELAY_MS);
}

async function createOpfsExportSink(): Promise<ExportSinkHandle | null> {
  const storage = (
    globalThis.navigator as
      | (Navigator & { storage?: StorageWithOpfs })
      | undefined
  )?.storage;
  if (!storage || typeof storage.getDirectory !== 'function') return null;
  try {
    const root = await storage.getDirectory();
    const directory = await root.getDirectoryHandle(EXPORT_DIRECTORY, {
      create: true,
    });
    const locks = navigatorLocks();
    try {
      // Remove archives left behind by a previous page session without
      // deleting files still being written by another open extension tab.
      const entries = (
        directory as unknown as {
          values?: () => AsyncIterable<{ name: string }>;
        }
      ).values;
      if (entries && locks) {
        for await (const handle of entries.call(directory)) {
          if (handle.name.startsWith(EXPORT_FILE_PREFIX)) {
            await withAvailableLock(
              locks,
              `${EXPORT_LOCK_PREFIX}${handle.name}`,
              async () => {
                await directory.removeEntry(handle.name).catch(() => undefined);
              },
            );
          }
        }
      }
    } catch {
      // Best-effort cleanup of stale export files.
    }
    const fileName = `${EXPORT_FILE_PREFIX}${crypto.randomUUID()}.custodarium`;
    const releaseLock = await acquireLock(locks, `${EXPORT_LOCK_PREFIX}${fileName}`);
    const fileHandle = await directory
      .getFileHandle(fileName, { create: true })
      .catch((error: unknown) => {
        releaseLock?.();
        throw error;
      });
    let writable: FileSystemWritableFileStream;
    try {
      writable = await fileHandle.createWritable();
    } catch (error) {
      await directory.removeEntry(fileName).catch(() => undefined);
      releaseLock?.();
      throw error;
    }
    let closed = false;
    let cleanedUp = false;
    return {
      sink: {
        async write(chunk) {
          await writable.write(chunk as unknown as BufferSource);
        },
        async close() {
          if (closed) return;
          closed = true;
          await writable.close();
        },
      },
      async getBlob() {
        if (!closed) throw new Error('Archive export was not finalized.');
        return fileHandle.getFile();
      },
      async cleanup() {
        if (cleanedUp) return;
        cleanedUp = true;
        try {
          await directory.removeEntry(fileName);
        } catch {
          // Already removed.
        } finally {
          releaseLock?.();
        }
      },
    };
  } catch {
    return null;
  }
}

export interface ArchiveDownloadOutcome {
  result: ExportArchiveResult;
  filename: string;
  streamed: boolean;
}

export async function exportLibraryArchive(
  db: CustodariumDatabase,
  options: ExportArchiveOptions,
): Promise<ArchiveDownloadOutcome> {
  if (!options.applicationVersion?.trim()) {
    throw new ArchiveError('EXPORT_OPTIONS', 'Application version is required for exports.');
  }
  const opfs = await createOpfsExportSink();
  if (opfs) {
    try {
      const result = await writeLibraryArchive(db, options, opfs.sink);
      const filename = archiveFilename(result);
      const blob = await opfs.getBlob();
      triggerDownload(blob, filename);
      globalThis.setTimeout(() => {
        void opfs.cleanup();
      }, DOWNLOAD_CLEANUP_DELAY_MS);
      return { result, filename, streamed: true };
    } catch (error) {
      await opfs.sink.close().catch(() => undefined);
      await opfs.cleanup();
      throw error;
    }
  }

  const memorySink = new MemoryArchiveSink();
  const result = await writeLibraryArchive(db, options, memorySink);
  const filename = archiveFilename(result);
  triggerDownload(memorySink.toBlob('application/zip'), filename);
  return { result, filename, streamed: false };
}
