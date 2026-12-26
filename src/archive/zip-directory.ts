import { ArchiveSecurityError, ArchiveValidationError } from './errors';
import { DEFAULT_ARCHIVE_LIMITS, type ArchiveLimits } from './format';
import {
  confusablePathKey,
  isArchiveAssetPath,
  validateCanonicalEntryPath,
} from './paths';

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_EOCD_SIGNATURE = 0x06064b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const EOCD_MIN_SIZE = 22;
const ZIP64_LOCATOR_SIZE = 20;
const ZIP64_EOCD_MIN_SIZE = 56;
const CENTRAL_HEADER_SIZE = 46;
const LOCAL_HEADER_SIZE = 30;
const MAX_EOCD_SEARCH = 65_557;
const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;

const ALLOWED_FLAGS = 0x0008 | 0x0002 | 0x0004 | 0x0800;

export interface ZipDirectoryEntry {
  path: string;
  isDirectory: boolean;
  method: 0 | 8;
  flags: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  externalAttrs: number;
  localHeaderOffset: number;
  dataOffset: number;
}

export interface ZipDirectory {
  entries: ZipDirectoryEntry[];
  byPath: Map<string, ZipDirectoryEntry>;
  totalUncompressedBytes: number;
}

class BlobRangeReader {
  private position: number;
  private buffer = new Uint8Array(0);
  private bufferOffset = 0;

  constructor(
    private readonly file: Blob,
    start: number,
    private readonly end: number,
    private readonly chunkSize = 1024 * 1024,
  ) {
    this.position = start;
  }

  get currentOffset(): number {
    return this.position;
  }

  get remaining(): number {
    return this.end - this.position;
  }

  async readBytes(length: number): Promise<Uint8Array> {
    if (!Number.isSafeInteger(length) || length < 0 || length > this.remaining) {
      throw new ArchiveValidationError('ZIP structure is truncated or invalid.');
    }
    if (length === 0) return new Uint8Array(0);
    const available =
      this.buffer.byteLength - (this.position - this.bufferOffset);
    if (available < length) {
      await this.refill(length);
    }
    const offsetInBuffer = this.position - this.bufferOffset;
    const result = this.buffer.slice(offsetInBuffer, offsetInBuffer + length);
    this.position += length;
    return result;
  }

  async readU16(): Promise<number> {
    const bytes = await this.readBytes(2);
    return bytes[0]! | (bytes[1]! << 8);
  }

  async readU32(): Promise<number> {
    const bytes = await this.readBytes(4);
    return (
      (bytes[0]! | (bytes[1]! << 8) | (bytes[2]! << 16) | (bytes[3]! << 24)) >>>
      0
    );
  }

  private async refill(required: number): Promise<void> {
    const buffered = this.buffer.byteLength - (this.position - this.bufferOffset);
    if (buffered > 0 && this.position !== this.bufferOffset) {
      this.buffer = this.buffer.slice(this.position - this.bufferOffset);
      this.bufferOffset = this.position;
    }
    const remainingFile = this.end - this.position;
    const wanted = Math.max(this.chunkSize, required);
    const toRead = Math.min(remainingFile, Math.max(wanted, required));
    if (toRead <= 0) {
      throw new ArchiveValidationError('ZIP structure is truncated or invalid.');
    }
    const next = new Uint8Array(
      await this.file.slice(this.position, this.position + toRead).arrayBuffer(),
    );
    if (next.byteLength !== toRead) {
      throw new ArchiveValidationError('ZIP file could not be read completely.');
    }
    if (buffered > 0) {
      const merged = new Uint8Array(buffered + next.byteLength);
      merged.set(this.buffer, 0);
      merged.set(next, buffered);
      this.buffer = merged;
    } else {
      this.buffer = next;
      this.bufferOffset = this.position;
    }
  }
}

interface EndOfCentralDirectory {
  entriesTotal: number;
  centralDirectorySize: number;
  centralDirectoryOffset: number;
  eocdOffset: number;
}

async function readTail(file: Blob): Promise<{ tail: Uint8Array; tailStart: number }> {
  if (file.size < EOCD_MIN_SIZE) {
    throw new ArchiveValidationError('Archive file is empty or truncated.');
  }
  const tailSize = Math.min(file.size, MAX_EOCD_SEARCH);
  const tailStart = file.size - tailSize;
  const tail = new Uint8Array(
    await file.slice(tailStart, file.size).arrayBuffer(),
  );
  if (tail.byteLength !== tailSize) {
    throw new ArchiveValidationError('Archive file could not be read completely.');
  }
  return { tail, tailStart };
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

async function parseEndOfCentralDirectory(file: Blob): Promise<EndOfCentralDirectory> {
  const { tail, tailStart } = await readTail(file);
  const view = viewOf(tail);
  let eocdIndex = -1;
  for (let index = tail.byteLength - EOCD_MIN_SIZE; index >= 0; index -= 1) {
    if (view.getUint32(index, true) === EOCD_SIGNATURE) {
      const commentLength = view.getUint16(index + 20, true);
      if (index + EOCD_MIN_SIZE + commentLength === tail.byteLength) {
        eocdIndex = index;
        break;
      }
    }
  }
  if (eocdIndex < 0) {
    throw new ArchiveValidationError(
      'Archive is missing a valid ZIP end-of-central-directory record.',
    );
  }
  const eocdOffset = tailStart + eocdIndex;
  const diskNumber = view.getUint16(eocdIndex + 4, true);
  const centralDirectoryDisk = view.getUint16(eocdIndex + 6, true);
  let entriesOnDisk = view.getUint16(eocdIndex + 8, true);
  let entriesTotal = view.getUint16(eocdIndex + 10, true);
  let centralDirectorySize = view.getUint32(eocdIndex + 12, true);
  let centralDirectoryOffset = view.getUint32(eocdIndex + 16, true);
  if (diskNumber !== 0 || centralDirectoryDisk !== 0) {
    throw new ArchiveSecurityError('Multi-disk ZIP archives are not supported.');
  }
  if (entriesOnDisk !== entriesTotal) {
    throw new ArchiveValidationError('ZIP central directory entry counts disagree.');
  }

  const needsZip64 =
    entriesTotal === U16_MAX ||
    centralDirectorySize === U32_MAX ||
    centralDirectoryOffset === U32_MAX;
  const locatorOffset = eocdOffset - ZIP64_LOCATOR_SIZE;
  let hasLocator = false;
  if (locatorOffset >= 0) {
    const locatorInfo = await readExact(file, locatorOffset, ZIP64_LOCATOR_SIZE);
    hasLocator = viewOf(locatorInfo).getUint32(0, true) === ZIP64_LOCATOR_SIGNATURE;
    if (hasLocator) {
      const locatorView = viewOf(locatorInfo);
      const locatorDisk = locatorView.getUint32(4, true);
      const totalDisks = locatorView.getUint32(16, true);
      if (locatorDisk !== 0 || totalDisks !== 1) {
        throw new ArchiveSecurityError('Multi-disk ZIP64 archives are not supported.');
      }
      const zip64OffsetLow = locatorView.getUint32(8, true);
      const zip64OffsetHigh = locatorView.getUint32(12, true);
      const zip64Offset = zip64OffsetHigh * 0x1_0000_0000 + zip64OffsetLow;
      if (!Number.isSafeInteger(zip64Offset)) {
        throw new ArchiveSecurityError('ZIP64 central directory offset is too large.');
      }
      const zip64Info = await readExact(file, zip64Offset, ZIP64_EOCD_MIN_SIZE);
      const zip64View = viewOf(zip64Info);
      if (zip64View.getUint32(0, true) !== ZIP64_EOCD_SIGNATURE) {
        throw new ArchiveValidationError('ZIP64 end-of-central-directory record is invalid.');
      }
      const recordSizeLow = zip64View.getUint32(4, true);
      const recordSizeHigh = zip64View.getUint32(8, true);
      if (recordSizeHigh !== 0 || recordSizeLow < 44) {
        throw new ArchiveValidationError('ZIP64 end-of-central-directory record is invalid.');
      }
      const versionNeeded = zip64View.getUint16(14, true);
      if (versionNeeded > 45) {
        throw new ArchiveValidationError(
          `Unsupported ZIP version needed: ${versionNeeded}.`,
        );
      }
      const zip64Disk = zip64View.getUint32(16, true);
      const zip64CdDisk = zip64View.getUint32(20, true);
      if (zip64Disk !== 0 || zip64CdDisk !== 0) {
        throw new ArchiveSecurityError('Multi-disk ZIP64 archives are not supported.');
      }
      entriesOnDisk = readU64At(zip64View, 24);
      entriesTotal = readU64At(zip64View, 32);
      centralDirectorySize = readU64At(zip64View, 40);
      centralDirectoryOffset = readU64At(zip64View, 48);
      if (entriesOnDisk !== entriesTotal) {
        throw new ArchiveValidationError('ZIP64 central directory entry counts disagree.');
      }
    }
  }
  if (needsZip64 && !hasLocator) {
    throw new ArchiveValidationError('ZIP64 archive is missing its locator record.');
  }
  if (entriesTotal > 0 && centralDirectorySize === 0) {
    throw new ArchiveValidationError('ZIP central directory is missing.');
  }
  if (
    centralDirectoryOffset + centralDirectorySize > eocdOffset ||
    centralDirectoryOffset + centralDirectorySize > file.size
  ) {
    throw new ArchiveValidationError('ZIP central directory extends beyond the archive.');
  }
  return {
    entriesTotal,
    centralDirectorySize,
    centralDirectoryOffset,
    eocdOffset,
  };
}

function readU64At(view: DataView, offset: number): number {
  if (offset + 8 > view.byteLength) {
    throw new ArchiveValidationError('ZIP64 record is truncated.');
  }
  const low = BigInt(view.getUint32(offset, true));
  const high = BigInt(view.getUint32(offset + 4, true));
  const value = low | (high << 32n);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ArchiveSecurityError('ZIP64 offset or size is too large.');
  }
  return Number(value);
}

async function readExact(file: Blob, offset: number, length: number): Promise<Uint8Array> {
  if (offset < 0 || length < 0 || offset + length > file.size) {
    throw new ArchiveValidationError('ZIP structure is truncated or invalid.');
  }
  const bytes = new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
  if (bytes.byteLength !== length) {
    throw new ArchiveValidationError('ZIP file could not be read completely.');
  }
  return bytes;
}

function decodeEntryName(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new ArchiveSecurityError('Archive contains a non-UTF-8 entry name.');
  }
}

function parseZip64Extra(
  extra: Uint8Array,
  need: { uncompressed: boolean; compressed: boolean; localOffset: boolean; diskStart: boolean },
): {
  uncompressedSize: bigint | null;
  compressedSize: bigint | null;
  localHeaderOffset: bigint | null;
  diskStart: bigint | null;
} {
  const view = viewOf(extra);
  let cursor = 0;
  let found = false;
  const result = {
    uncompressedSize: null as bigint | null,
    compressedSize: null as bigint | null,
    localHeaderOffset: null as bigint | null,
    diskStart: null as bigint | null,
  };
  while (cursor + 4 <= extra.byteLength) {
    const headerId = view.getUint16(cursor, true);
    const dataSize = view.getUint16(cursor + 2, true);
    cursor += 4;
    if (cursor + dataSize > extra.byteLength) {
      throw new ArchiveValidationError('ZIP extra field is truncated.');
    }
    if (headerId === 0x0001) {
      if (found) {
        throw new ArchiveValidationError('ZIP entry has duplicate ZIP64 extra fields.');
      }
      found = true;
      let dataCursor = cursor;
      const readBig = (): bigint => {
        if (dataCursor + 8 > cursor + dataSize) {
          throw new ArchiveValidationError('ZIP64 extra field is truncated.');
        }
        const value =
          BigInt(view.getUint32(dataCursor, true)) |
          (BigInt(view.getUint32(dataCursor + 4, true)) << 32n);
        dataCursor += 8;
        return value;
      };
      if (need.uncompressed) result.uncompressedSize = readBig();
      if (need.compressed) result.compressedSize = readBig();
      if (need.localOffset) result.localHeaderOffset = readBig();
      if (need.diskStart) {
        if (dataCursor + 4 > cursor + dataSize) {
          throw new ArchiveValidationError('ZIP64 extra field is truncated.');
        }
        result.diskStart = BigInt(view.getUint32(dataCursor, true));
        dataCursor += 4;
      }
    }
    cursor += dataSize;
  }
  if (cursor !== extra.byteLength) {
    throw new ArchiveValidationError('ZIP extra field is truncated.');
  }
  if (
    (need.uncompressed && result.uncompressedSize === null) ||
    (need.compressed && result.compressedSize === null) ||
    (need.localOffset && result.localHeaderOffset === null) ||
    (need.diskStart && result.diskStart === null)
  ) {
    throw new ArchiveValidationError('ZIP64 entry is missing required ZIP64 extra data.');
  }
  return result;
}

function toSafeNumber(value: bigint, context: string): number {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ArchiveSecurityError(`${context} is too large.`);
  }
  return Number(value);
}

function unixFileType(externalAttrs: number): number {
  const mode = (externalAttrs >>> 16) & 0xffff;
  return mode & 0xf000;
}

function validateFlagsAndMethod(flags: number, method: number, path: string): 0 | 8 {
  if ((flags & 0x0001) !== 0 || (flags & 0x0040) !== 0 || (flags & 0x2000) !== 0) {
    throw new ArchiveSecurityError(`Archive entry ${path} is encrypted.`);
  }
  if ((flags & ~ALLOWED_FLAGS) !== 0) {
    throw new ArchiveSecurityError(`Archive entry ${path} uses unsupported flags.`);
  }
  if (method !== 0 && method !== 8) {
    throw new ArchiveSecurityError(
      `Archive entry ${path} uses unsupported compression method ${method}.`,
    );
  }
  return method;
}

export async function scanZipDirectory(
  file: Blob,
  options: { limits?: Partial<ArchiveLimits> } = {},
): Promise<ZipDirectory> {
  const limits: ArchiveLimits = { ...DEFAULT_ARCHIVE_LIMITS, ...options.limits };
  const eocd = await parseEndOfCentralDirectory(file);
  if (eocd.entriesTotal > limits.maxEntries) {
    throw new ArchiveSecurityError(
      `Archive contains more than ${limits.maxEntries} entries.`,
    );
  }
  if (eocd.centralDirectorySize > limits.maxEntries * (CENTRAL_HEADER_SIZE + limits.maxPathLength + 4096) + 1024) {
    throw new ArchiveSecurityError('Archive central directory exceeds reasonable bounds.');
  }

  const reader = new BlobRangeReader(
    file,
    eocd.centralDirectoryOffset,
    eocd.centralDirectoryOffset + eocd.centralDirectorySize,
  );
  const entries: ZipDirectoryEntry[] = [];
  const byPath = new Map<string, ZipDirectoryEntry>();
  const seenPaths = new Set<string>();
  const seenLocalOffsets = new Set<number>();
  let totalUncompressedBytes = 0;

  for (let index = 0; index < eocd.entriesTotal; index += 1) {
    const header = await reader.readBytes(CENTRAL_HEADER_SIZE);
    const headerView = viewOf(header);
    if (headerView.getUint32(0, true) !== CENTRAL_HEADER_SIGNATURE) {
      throw new ArchiveValidationError('ZIP central directory header signature is invalid.');
    }
    const versionNeeded = headerView.getUint16(6, true);
    if (versionNeeded > 45) {
      throw new ArchiveValidationError(
        `Unsupported ZIP version needed: ${versionNeeded}.`,
      );
    }
    const flags = headerView.getUint16(8, true);
    const method = headerView.getUint16(10, true);
    const crc32 = headerView.getUint32(16, true);
    let compressedSize = headerView.getUint32(20, true);
    let uncompressedSize = headerView.getUint32(24, true);
    const fileNameLength = headerView.getUint16(28, true);
    const extraLength = headerView.getUint16(30, true);
    const commentLength = headerView.getUint16(32, true);
    let diskStart = headerView.getUint16(34, true);
    const externalAttrs = headerView.getUint32(38, true);
    let localHeaderOffset = headerView.getUint32(42, true);

    if (fileNameLength === 0 || fileNameLength > limits.maxPathLength * 4) {
      throw new ArchiveSecurityError('Archive contains an invalid entry name length.');
    }
    if (
      CENTRAL_HEADER_SIZE + fileNameLength + extraLength + commentLength >
      reader.remaining + CENTRAL_HEADER_SIZE
    ) {
      throw new ArchiveValidationError('ZIP central directory header is truncated.');
    }
    const nameBytes = await reader.readBytes(fileNameLength);
    const extra = await reader.readBytes(extraLength);
    if (commentLength > 0) await reader.readBytes(commentLength);

    const needsUncompressed = uncompressedSize === U32_MAX;
    const needsCompressed = compressedSize === U32_MAX;
    const needsOffset = localHeaderOffset === U32_MAX;
    const needsDiskStart = diskStart === U16_MAX;
    if (needsUncompressed || needsCompressed || needsOffset || needsDiskStart) {
      const zip64 = parseZip64Extra(extra, {
        uncompressed: needsUncompressed,
        compressed: needsCompressed,
        localOffset: needsOffset,
        diskStart: needsDiskStart,
      });
      if (zip64.uncompressedSize !== null) {
        uncompressedSize = toSafeNumber(zip64.uncompressedSize, 'ZIP entry size');
      }
      if (zip64.compressedSize !== null) {
        compressedSize = toSafeNumber(zip64.compressedSize, 'ZIP entry size');
      }
      if (zip64.localHeaderOffset !== null) {
        localHeaderOffset = toSafeNumber(zip64.localHeaderOffset, 'ZIP local header offset');
      }
      if (zip64.diskStart !== null) {
        diskStart = toSafeNumber(zip64.diskStart, 'ZIP disk number');
      }
    }
    if (diskStart !== 0) {
      throw new ArchiveSecurityError('Multi-disk ZIP archives are not supported.');
    }

    const rawName = decodeEntryName(nameBytes);
    const canonical = validateCanonicalEntryPath(rawName, limits.maxPathLength);
    const confusableKey = confusablePathKey(canonical.path);
    if (seenPaths.has(confusableKey)) {
      throw new ArchiveSecurityError(
        `Archive contains a duplicate or confusable entry path: ${canonical.path}`,
      );
    }
    seenPaths.add(confusableKey);

    const validatedMethod = validateFlagsAndMethod(flags, method, canonical.path);
    const fileType = unixFileType(externalAttrs);
    if (fileType === 0xa000) {
      throw new ArchiveSecurityError('Archive contains a symlink entry.');
    }
    const isDirectory = canonical.isDirectory;
    if (isDirectory) {
      if (fileType !== 0 && fileType !== 0x4000) {
        throw new ArchiveSecurityError('Archive contains an unsupported special entry.');
      }
      if (uncompressedSize !== 0 || compressedSize !== 0) {
        throw new ArchiveSecurityError('Archive directory entry contains file data.');
      }
    } else {
      if (fileType === 0x4000) {
        throw new ArchiveSecurityError(
          'Archive directory entry does not use a canonical directory path.',
        );
      }
      if (fileType !== 0 && fileType !== 0x8000) {
        throw new ArchiveSecurityError('Archive contains an unsupported special entry.');
      }
    }

    const entryLimit = isArchiveAssetPath(canonical.path)
      ? limits.maxAssetEntryBytes
      : limits.maxJsonEntryBytes;
    if (uncompressedSize > entryLimit) {
      throw new ArchiveSecurityError(
        `Archive entry ${canonical.path} exceeds the allowed size limit.`,
      );
    }
    if (compressedSize > file.size || uncompressedSize > limits.maxTotalUncompressedBytes) {
      throw new ArchiveSecurityError('ZIP entry size exceeds archive bounds.');
    }
    totalUncompressedBytes += uncompressedSize;
    if (totalUncompressedBytes > limits.maxTotalUncompressedBytes) {
      throw new ArchiveSecurityError(
        'Archive exceeds the configured total uncompressed size limit.',
      );
    }

    if (
      localHeaderOffset >= eocd.centralDirectoryOffset ||
      localHeaderOffset + LOCAL_HEADER_SIZE > eocd.centralDirectoryOffset
    ) {
      throw new ArchiveValidationError('ZIP local header offset is invalid.');
    }
    if (seenLocalOffsets.has(localHeaderOffset)) {
      throw new ArchiveSecurityError('ZIP entries share a local header.');
    }
    seenLocalOffsets.add(localHeaderOffset);
    const localHeader = await readExact(file, localHeaderOffset, LOCAL_HEADER_SIZE);
    const localView = viewOf(localHeader);
    if (localView.getUint32(0, true) !== LOCAL_HEADER_SIGNATURE) {
      throw new ArchiveValidationError('ZIP local file header signature is invalid.');
    }
    const localFlags = localView.getUint16(6, true);
    const localMethod = localView.getUint16(8, true);
    const localNameLength = localView.getUint16(26, true);
    const localExtraLength = localView.getUint16(28, true);
    if (
      (localFlags & 0x0001) !== 0 ||
      (localFlags & 0x0040) !== 0 ||
      (localFlags & 0x2000) !== 0
    ) {
      throw new ArchiveSecurityError(`Archive entry ${canonical.path} is encrypted.`);
    }
    if ((localFlags & ~ALLOWED_FLAGS) !== 0) {
      throw new ArchiveSecurityError(
        `Archive entry ${canonical.path} uses unsupported local flags.`,
      );
    }
    // Streaming writers may set the data-descriptor bit (0x0008) only in the local
    // header while leaving the central directory flags clear; all other bits must match.
    if ((localFlags | 0x0008) !== (flags | 0x0008)) {
      throw new ArchiveSecurityError(
        `Archive entry ${canonical.path} has conflicting local flags.`,
      );
    }
    if (localMethod !== validatedMethod) {
      throw new ArchiveSecurityError(
        `Archive entry ${canonical.path} uses conflicting compression methods.`,
      );
    }
    if (localNameLength !== fileNameLength) {
      throw new ArchiveSecurityError(
        `Archive entry ${canonical.path} has conflicting local names.`,
      );
    }
    const dataOffset = localHeaderOffset + LOCAL_HEADER_SIZE + localNameLength + localExtraLength;
    if (dataOffset + compressedSize > eocd.centralDirectoryOffset) {
      throw new ArchiveValidationError(
        `Archive entry ${canonical.path} data extends beyond the central directory.`,
      );
    }
    if (localNameLength > 0) {
      const localNameBytes = await readExact(file, localHeaderOffset + LOCAL_HEADER_SIZE, localNameLength);
      if (decodeEntryName(localNameBytes) !== rawName) {
        throw new ArchiveSecurityError(
          `Archive entry ${canonical.path} has conflicting local names.`,
        );
      }
    }

    const entry: ZipDirectoryEntry = {
      path: canonical.path,
      isDirectory,
      method: validatedMethod,
      flags,
      crc32,
      compressedSize,
      uncompressedSize,
      externalAttrs,
      localHeaderOffset,
      dataOffset,
    };
    entries.push(entry);
    byPath.set(canonical.path, entry);
  }

  if (reader.remaining !== 0) {
    throw new ArchiveValidationError('ZIP central directory contains trailing data.');
  }
  const ordered = [...entries].sort(
    (left, right) => left.localHeaderOffset - right.localHeaderOffset,
  );
  for (let index = 0; index < ordered.length - 1; index += 1) {
    const current = ordered[index]!;
    const next = ordered[index + 1]!;
    const extent = current.dataOffset + current.compressedSize;
    if (extent > next.localHeaderOffset) {
      throw new ArchiveSecurityError('ZIP entries have overlapping data ranges.');
    }
  }
  return { entries, byPath, totalUncompressedBytes };
}
