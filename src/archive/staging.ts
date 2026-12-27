import {
  acquireLock,
  navigatorLocks,
  withAvailableLock,
  type LockManagerLike,
} from './opfs-locks';

const STAGING_DIRECTORY_PREFIX = 'custodarium-archive-staging-';
const STAGING_LOCK_PREFIX = 'custodarium-archive-staging-lock:';

async function cleanupStaleStagingDirectories(
  root: FileSystemDirectoryHandle,
  locks: LockManagerLike | null,
): Promise<void> {
  if (!locks) return;
  const entries = (
    root as unknown as {
      values?: () => AsyncIterable<{ name: string }>;
    }
  ).values;
  if (!entries) return;
  try {
    for await (const handle of entries.call(root)) {
      if (!handle.name.startsWith(STAGING_DIRECTORY_PREFIX)) continue;
      await withAvailableLock(
        locks,
        `${STAGING_LOCK_PREFIX}${handle.name}`,
        async () => {
          await root.removeEntry(handle.name, { recursive: true }).catch(() => undefined);
        },
      );
    }
  } catch {
    // Directory iteration is best-effort.
  }
}

export interface StagingWriter {
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<Blob>;
  abort(): Promise<void>;
}

export interface StagingArea {
  createWriter(): Promise<StagingWriter>;
  cleanup(): Promise<void>;
}

function memoryWriter(): StagingWriter {
  const chunks: Uint8Array[] = [];
  let closed = false;
  return {
    async write(chunk) {
      if (closed) throw new Error('Staging writer is closed.');
      chunks.push(chunk.slice());
    },
    async close() {
      closed = true;
      return new Blob(chunks as unknown as BlobPart[], {
        type: 'application/octet-stream',
      });
    },
    async abort() {
      closed = true;
      chunks.length = 0;
    },
  };
}

function memoryStagingArea(): StagingArea {
  return {
    async createWriter() {
      return memoryWriter();
    },
    async cleanup() {
      // Nothing to release.
    },
  };
}

async function opfsStagingArea(): Promise<StagingArea | null> {
  const storage = (
    globalThis.navigator as
      | (Navigator & { storage?: { getDirectory?: () => Promise<FileSystemDirectoryHandle> } })
      | undefined
  )?.storage;
  if (!storage || typeof storage.getDirectory !== 'function') return null;
  try {
    const root = await storage.getDirectory();
    const locks = navigatorLocks();
    await cleanupStaleStagingDirectories(root, locks);
    const directoryName = `${STAGING_DIRECTORY_PREFIX}${crypto.randomUUID()}`;
    const releaseLock = await acquireLock(locks, `${STAGING_LOCK_PREFIX}${directoryName}`);
    const directory = await root
      .getDirectoryHandle(directoryName, { create: true })
      .catch((error: unknown) => {
        releaseLock?.();
        throw error;
      });
    let writerIndex = 0;
    return {
      async createWriter() {
        writerIndex += 1;
        const handle = await directory.getFileHandle(`entry-${writerIndex}.bin`, {
          create: true,
        });
        const writable = await handle.createWritable();
        let closed = false;
        return {
          async write(chunk) {
            if (closed) throw new Error('Staging writer is closed.');
            await writable.write(chunk as unknown as BufferSource);
          },
          async close() {
            closed = true;
            await writable.close();
            return handle.getFile();
          },
          async abort() {
            if (closed) return;
            closed = true;
            try {
              await writable.abort();
            } catch {
              // Ignore abort cleanup failures.
            }
          },
        };
      },
      async cleanup() {
        try {
          await root.removeEntry(directoryName, { recursive: true });
        } catch {
          // Staging directory may already be gone.
        } finally {
          releaseLock?.();
        }
      },
    };
  } catch {
    return null;
  }
}

export async function createStagingArea(): Promise<StagingArea> {
  const opfs = await opfsStagingArea();
  return opfs ?? memoryStagingArea();
}
