import {
  Unzip,
  UnzipInflate,
  UnzipPassThrough,
  type UnzipFile,
} from 'fflate';
import { Sha256Stream } from '../utils/sha256-stream';
import { ArchiveSecurityError, ArchiveValidationError } from './errors';
import { DEFAULT_ARCHIVE_LIMITS, type ArchiveLimits } from './format';
import { isArchiveAssetPath, validateCanonicalEntryPath } from './paths';
import { createStagingArea, type StagingArea, type StagingWriter } from './staging';
import { scanZipDirectory } from './zip-directory';

export interface ReadArchiveResult {
  files: Map<string, Uint8Array>;
  assets: Map<string, Blob>;
  hashes: Map<string, string>;
  sizes: Map<string, number>;
  cleanup: () => Promise<void>;
}

interface BufferedEntryState {
  kind: 'file';
  path: string;
  expectedSize: number;
  chunks: Uint8Array[];
  hasher: Sha256Stream;
  size: number;
  finalized: boolean;
}

interface AssetEntryState {
  kind: 'asset';
  path: string;
  expectedSize: number;
  queue: Uint8Array[];
  hasher: Sha256Stream;
  size: number;
  finalized: boolean;
  writerPromise: Promise<StagingWriter>;
  writer: StagingWriter | null;
  closed: boolean;
}

type EntryState = BufferedEntryState | AssetEntryState;

export async function readZipArchive(
  file: Blob,
  options: { limits?: Partial<ArchiveLimits> } = {},
): Promise<ReadArchiveResult> {
  const limits: ArchiveLimits = { ...DEFAULT_ARCHIVE_LIMITS, ...options.limits };
  if (!(file instanceof Blob)) {
    throw new ArchiveValidationError('Archive input must be a file or blob.');
  }
  const directory = await scanZipDirectory(file, { limits });
  const fileEntryCount = directory.entries.filter((entry) => !entry.isDirectory).length;
  if (fileEntryCount === 0) {
    throw new ArchiveValidationError('Archive contains no files.');
  }
  const staging: StagingArea = await createStagingArea();
  const files = new Map<string, Uint8Array>();
  const assets = new Map<string, Blob>();
  const hashes = new Map<string, string>();
  const sizes = new Map<string, number>();
  const entryStates = new Map<string, EntryState>();
  const assetStates: AssetEntryState[] = [];
  let finalizedCount = 0;
  let totalBytes = 0;
  let parseError: Error | null = null;
  let cleanedUp = false;

  const cleanup = async (): Promise<void> => {
    if (cleanedUp) return;
    cleanedUp = true;
    for (const state of assetStates) {
      if (!state.closed) {
        try {
          const writer = state.writer ?? (await state.writerPromise.catch(() => null));
          if (writer) await writer.abort();
        } catch {
          // Best-effort staging cleanup.
        }
      }
    }
    await staging.cleanup();
  };

  const fail = (error: unknown): void => {
    if (!parseError) {
      parseError = error instanceof Error ? error : new Error(String(error));
    }
  };

  const onFile = (fileInfo: UnzipFile): void => {
    if (parseError) return;
    try {
      const canonical = validateCanonicalEntryPath(
        fileInfo.name,
        limits.maxPathLength,
      );
      const directoryEntry = directory.byPath.get(canonical.path);
      if (!directoryEntry) {
        throw new ArchiveSecurityError(
          `Archive entry ${canonical.path} is missing from the central directory.`,
        );
      }
      if (directoryEntry.isDirectory || canonical.isDirectory) {
        if (!directoryEntry.isDirectory || !canonical.isDirectory) {
          throw new ArchiveSecurityError(
            `Archive entry ${canonical.path} has conflicting directory metadata.`,
          );
        }
        return;
      }
      if (fileInfo.compression !== directoryEntry.method) {
        throw new ArchiveSecurityError(
          `Archive entry ${canonical.path} uses conflicting compression methods.`,
        );
      }
      if (
        fileInfo.originalSize !== undefined &&
        fileInfo.originalSize !== directoryEntry.uncompressedSize
      ) {
        throw new ArchiveValidationError(
          `Archive entry ${canonical.path} size disagrees with the central directory.`,
        );
      }
      if (entryStates.has(canonical.path)) {
        throw new ArchiveSecurityError(
          `Archive contains a duplicate or confusable entry path: ${canonical.path}`,
        );
      }

      const assetEntry = isArchiveAssetPath(canonical.path);
      const entryLimit = assetEntry
        ? limits.maxAssetEntryBytes
        : limits.maxJsonEntryBytes;
      const expectedSize = directoryEntry.uncompressedSize;
      if (expectedSize > entryLimit) {
        throw new ArchiveSecurityError(
          `Archive entry ${canonical.path} exceeds the allowed size limit.`,
        );
      }

      let state: EntryState;
      if (assetEntry) {
        const assetState: AssetEntryState = {
          kind: 'asset',
          path: canonical.path,
          expectedSize,
          queue: [],
          hasher: new Sha256Stream(),
          size: 0,
          finalized: false,
          writerPromise: staging.createWriter(),
          writer: null,
          closed: false,
        };
        assetStates.push(assetState);
        state = assetState;
      } else {
        state = {
          kind: 'file',
          path: canonical.path,
          expectedSize,
          chunks: [],
          hasher: new Sha256Stream(),
          size: 0,
          finalized: false,
        };
      }
      entryStates.set(canonical.path, state);

      fileInfo.ondata = (error, chunk, final) => {
        if (error) {
          fail(error);
          return;
        }
        if (parseError) return;
        try {
          if (chunk && chunk.byteLength > 0) {
            if (state.finalized) {
              throw new ArchiveSecurityError(
                `Archive entry ${state.path} received data after completion.`,
              );
            }
            state.size += chunk.byteLength;
            totalBytes += chunk.byteLength;
            if (totalBytes > limits.maxTotalUncompressedBytes) {
              throw new ArchiveSecurityError(
                'Archive exceeds the configured total uncompressed size limit.',
              );
            }
            if (state.size > entryLimit) {
              throw new ArchiveSecurityError(
                `Archive entry ${state.path} exceeds the allowed size limit.`,
              );
            }
            state.hasher.update(chunk);
            if (state.kind === 'asset') {
              state.queue.push(chunk.slice());
            } else {
              state.chunks.push(chunk.slice());
            }
          }
          if (final) {
            if (state.finalized) return;
            if (state.size !== state.expectedSize) {
              throw new ArchiveValidationError(
                `Archive entry ${state.path} size does not match its header.`,
              );
            }
            state.finalized = true;
            if (state.kind === 'file') {
              const bytes = new Uint8Array(state.size);
              let offset = 0;
              for (const part of state.chunks) {
                bytes.set(part, offset);
                offset += part.byteLength;
              }
              files.set(state.path, bytes);
              hashes.set(state.path, state.hasher.digestHex());
              sizes.set(state.path, state.size);
              finalizedCount += 1;
            }
          }
        } catch (callbackError) {
          fail(callbackError);
        }
      };
      fileInfo.start();
    } catch (error) {
      fail(error);
    }
  };

  const drain = async (): Promise<void> => {
    if (parseError) throw parseError;
    for (const state of assetStates) {
      if (!state.writer) {
        try {
          state.writer = await state.writerPromise;
        } catch (error) {
          fail(error);
          throw parseError;
        }
      }
      while (state.queue.length > 0) {
        const chunk = state.queue.shift();
        if (chunk) await state.writer.write(chunk);
      }
      if (parseError) throw parseError;
      if (state.finalized && !state.closed) {
        const blob = await state.writer.close();
        state.closed = true;
        if (state.size !== state.expectedSize) {
          throw new ArchiveValidationError(
            `Archive entry ${state.path} size does not match its header.`,
          );
        }
        assets.set(state.path, blob);
        hashes.set(state.path, state.hasher.digestHex());
        sizes.set(state.path, state.size);
        finalizedCount += 1;
      }
    }
    if (parseError) throw parseError;
  };

  try {
    const unzip = new Unzip(onFile);
    unzip.register(UnzipInflate);
    unzip.register(UnzipPassThrough);

    const reader = file.stream().getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        if (parseError) throw parseError;
        unzip.push(value, false);
        await drain();
        if (parseError) throw parseError;
      }
    } finally {
      reader.releaseLock();
    }
    if (parseError) throw parseError;
    unzip.push(new Uint8Array(0), true);
    await drain();
    if (parseError) throw parseError;

    if (entryStates.size !== fileEntryCount) {
      throw new ArchiveValidationError(
        'Archive is missing one or more entries declared in its central directory.',
      );
    }
    if (finalizedCount !== entryStates.size) {
      throw new ArchiveValidationError(
        'Archive is truncated or contains an incomplete entry.',
      );
    }
    for (const state of entryStates.values()) {
      if (!state.finalized) {
        throw new ArchiveValidationError(
          `Archive entry ${state.path} is incomplete.`,
        );
      }
    }
    return { files, assets, hashes, sizes, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
