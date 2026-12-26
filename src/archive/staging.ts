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
    const directoryName = `custodarium-archive-staging-${crypto.randomUUID()}`;
    const directory = await root.getDirectoryHandle(directoryName, { create: true });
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
