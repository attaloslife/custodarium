import { Inflate } from 'fflate';
import { Sha256Stream } from '../utils/sha256-stream';
import { ArchiveSecurityError, ArchiveValidationError } from './errors';
import { DEFAULT_ARCHIVE_LIMITS, type ArchiveLimits } from './format';
import { isArchiveAssetPath, validateCanonicalEntryPath } from './paths';
import { createStagingArea, type StagingArea, type StagingWriter } from './staging';
import { scanZipDirectory, type ZipDirectoryEntry } from './zip-directory';

export interface ReadArchiveResult {
  files: Map<string, Uint8Array>;
  assets: Map<string, Blob>;
  hashes: Map<string, string>;
  sizes: Map<string, number>;
  cleanup: () => Promise<void>;
}

interface EntryState {
  kind: 'file' | 'asset';
  path: string;
  expectedSize: number;
  chunks: Uint8Array[];
  queue: Uint8Array[];
  hasher: Sha256Stream;
  size: number;
  finalized: boolean;
  writer: StagingWriter | null;
  closed: boolean;
}

const ENTRY_CHUNK_BYTES = 1024 * 1024;

async function streamEntryData(
  file: Blob,
  entry: ZipDirectoryEntry,
  onChunk: (chunk: Uint8Array, final: boolean) => Promise<void> | void,
): Promise<void> {
  const end = entry.dataOffset + entry.compressedSize;
  if (entry.compressedSize === 0) {
    await onChunk(new Uint8Array(0), true);
    return;
  }
  let offset = entry.dataOffset;
  while (offset < end) {
    const next = Math.min(end, offset + ENTRY_CHUNK_BYTES);
    const expected = next - offset;
    const buffer = await file.slice(offset, next).arrayBuffer();
    if (buffer.byteLength !== expected) {
      throw new ArchiveValidationError('ZIP file could not be read completely.');
    }
    offset = next;
    await onChunk(new Uint8Array(buffer), offset === end);
  }
}

export async function readZipArchive(
  file: Blob,
  options: { limits?: Partial<ArchiveLimits> } = {},
): Promise<ReadArchiveResult> {
  const limits: ArchiveLimits = { ...DEFAULT_ARCHIVE_LIMITS, ...options.limits };
  if (!(file instanceof Blob)) {
    throw new ArchiveValidationError('Archive input must be a file or blob.');
  }
  const directory = await scanZipDirectory(file, { limits });
  const fileEntries = directory.entries
    .filter((entry) => !entry.isDirectory)
    .sort((left, right) => left.localHeaderOffset - right.localHeaderOffset);
  if (fileEntries.length === 0) {
    throw new ArchiveValidationError('Archive contains no files.');
  }

  const staging: StagingArea = await createStagingArea();
  const files = new Map<string, Uint8Array>();
  const assets = new Map<string, Blob>();
  const hashes = new Map<string, string>();
  const sizes = new Map<string, number>();
  const entryStates = new Map<string, EntryState>();
  const states: EntryState[] = [];
  let finalizedCount = 0;
  let totalBytes = 0;
  let cleanedUp = false;

  const cleanup = async (): Promise<void> => {
    if (cleanedUp) return;
    cleanedUp = true;
    for (const state of states) {
      if (state.kind !== 'asset' || state.closed || !state.writer) continue;
      try {
        await state.writer.abort();
      } catch {
        // Best-effort staging cleanup.
      }
    }
    await staging.cleanup();
  };

  const processChunk = (state: EntryState, chunk: Uint8Array): void => {
    if (!chunk || chunk.byteLength === 0) return;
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
    const entryLimit =
      state.kind === 'asset' ? limits.maxAssetEntryBytes : limits.maxJsonEntryBytes;
    if (state.size > entryLimit) {
      throw new ArchiveSecurityError(
        `Archive entry ${state.path} exceeds the allowed size limit.`,
      );
    }
    state.hasher.update(chunk);
    const copy = chunk.slice();
    if (state.kind === 'asset') {
      state.queue.push(copy);
    } else {
      state.chunks.push(copy);
    }
  };

  const drainAsset = async (state: EntryState): Promise<void> => {
    if (state.kind !== 'asset' || !state.writer) return;
    while (state.queue.length > 0) {
      const chunk = state.queue.shift();
      if (chunk) await state.writer.write(chunk);
    }
  };

  try {
    for (const entry of fileEntries) {
      const canonical = validateCanonicalEntryPath(entry.path, limits.maxPathLength);
      if (canonical.isDirectory) continue;
      if (entryStates.has(canonical.path)) {
        throw new ArchiveSecurityError(
          `Archive contains a duplicate or confusable entry path: ${canonical.path}`,
        );
      }
      const assetEntry = isArchiveAssetPath(canonical.path);
      const entryLimit = assetEntry
        ? limits.maxAssetEntryBytes
        : limits.maxJsonEntryBytes;
      const expectedSize = entry.uncompressedSize;
      if (expectedSize > entryLimit) {
        throw new ArchiveSecurityError(
          `Archive entry ${canonical.path} exceeds the allowed size limit.`,
        );
      }
      const state: EntryState = {
        kind: assetEntry ? 'asset' : 'file',
        path: canonical.path,
        expectedSize,
        chunks: [],
        queue: [],
        hasher: new Sha256Stream(),
        size: 0,
        finalized: false,
        writer: null,
        closed: false,
      };
      entryStates.set(canonical.path, state);
      states.push(state);
      if (state.kind === 'asset') {
        state.writer = await staging.createWriter();
      }

      if (entry.method === 0) {
        await streamEntryData(file, entry, async (chunk) => {
          processChunk(state, chunk);
          await drainAsset(state);
        });
      } else {
        let inflateError: Error | null = null;
        let sawFinal = false;
        const inflate = new Inflate((chunk, final) => {
          try {
            if (chunk && chunk.byteLength > 0) processChunk(state, chunk);
            if (final) sawFinal = true;
          } catch (error) {
            inflateError =
              error instanceof Error ? error : new Error(String(error));
          }
        });
        await streamEntryData(file, entry, async (chunk, final) => {
          if (inflateError) throw inflateError;
          try {
            inflate.push(chunk, final);
          } catch (error) {
            throw error instanceof Error
              ? error
              : new ArchiveValidationError(
                  `Archive entry ${state.path} could not be decompressed.`,
                );
          }
          if (inflateError) throw inflateError;
          await drainAsset(state);
        });
        if (inflateError) throw inflateError;
        if (!sawFinal) {
          throw new ArchiveValidationError(
            `Archive entry ${state.path} is truncated or could not be decompressed.`,
          );
        }
      }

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
      } else {
        await drainAsset(state);
        if (!state.writer) {
          throw new ArchiveValidationError(
            `Archive entry ${state.path} is missing its staging writer.`,
          );
        }
        const blob = await state.writer.close();
        state.closed = true;
        assets.set(state.path, blob);
        hashes.set(state.path, state.hasher.digestHex());
        sizes.set(state.path, state.size);
        finalizedCount += 1;
      }
    }

    if (entryStates.size !== fileEntries.length) {
      throw new ArchiveValidationError(
        'Archive is missing one or more entries declared in its central directory.',
      );
    }
    if (finalizedCount !== entryStates.size) {
      throw new ArchiveValidationError(
        'Archive is truncated or contains an incomplete entry.',
      );
    }
    return { files, assets, hashes, sizes, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
