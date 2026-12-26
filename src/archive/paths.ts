import type { ProductAssetType } from '../database/schema';
import {
  ARCHIVE_DATA_PATHS,
  CHECKSUMS_PATH,
  MANIFEST_PATH,
  README_PATH,
  SETTINGS_PATH,
} from './format';
import { ArchiveSecurityError, ArchiveValidationError } from './errors';

const SEGMENT = '[A-Za-z0-9][A-Za-z0-9._-]*';
const CANONICAL_PATH_PATTERN = new RegExp(`^${SEGMENT}(?:/${SEGMENT})*/?$`);
const ASSET_PATH_PATTERN =
  /^assets\/(images|documents|snapshots)\/([a-f0-9]{64})\.([a-z0-9]{1,8})$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;

const EXACT_CONTENT_PATHS = new Set<string>([
  MANIFEST_PATH,
  README_PATH,
  CHECKSUMS_PATH,
  SETTINGS_PATH,
  ...Object.values(ARCHIVE_DATA_PATHS),
]);

const ALLOWED_DIRECTORY_PATHS = new Set<string>([
  'data/',
  'integrity/',
  'settings/',
  'assets/',
  'assets/images/',
  'assets/documents/',
  'assets/snapshots/',
]);

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/csv': 'csv',
  'text/csv': 'csv',
  'text/plain': 'txt',
  'text/html': 'html',
  'application/xhtml+xml': 'xhtml',
  'application/step': 'step',
  'model/step': 'step',
  'application/iges': 'iges',
  'model/iges': 'iges',
  'image/vnd.dxf': 'dxf',
  'application/dxf': 'dxf',
  'application/acad': 'dwg',
  'application/zip': 'zip',
  'application/octet-stream': 'bin',
};

export function isSha256Hex(value: string): boolean {
  return SHA256_PATTERN.test(value);
}

export function extensionForMimeType(mimeType: string): string {
  const base = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  return MIME_EXTENSIONS[base] ?? 'bin';
}

export function assetDirectoryForType(type: ProductAssetType): 'images' | 'documents' | 'snapshots' {
  if (type === 'image') return 'images';
  if (type === 'snapshot') return 'snapshots';
  return 'documents';
}

export function archiveAssetPath(
  type: ProductAssetType,
  sha256: string,
  mimeType: string,
): string {
  if (!isSha256Hex(sha256)) {
    throw new ArchiveValidationError('Asset SHA-256 must be 64 lowercase hexadecimal characters.');
  }
  const directory = assetDirectoryForType(type);
  const extension = extensionForMimeType(mimeType);
  return `assets/${directory}/${sha256}.${extension}`;
}

export interface CanonicalEntryPath {
  path: string;
  isDirectory: boolean;
}

export function validateCanonicalEntryPath(
  rawPath: string,
  maxPathLength = 512,
): CanonicalEntryPath {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    throw new ArchiveSecurityError('Archive contains an empty entry path.');
  }
  if (rawPath.length > maxPathLength) {
    throw new ArchiveSecurityError('Archive contains an entry path that is too long.');
  }
  if (/[\u0000-\u001f\u007f\\]/.test(rawPath)) {
    throw new ArchiveSecurityError('Archive contains an unsafe entry path.');
  }
  if (!CANONICAL_PATH_PATTERN.test(rawPath)) {
    throw new ArchiveSecurityError(`Archive contains a non-canonical entry path: ${rawPath}`);
  }
  const isDirectory = rawPath.endsWith('/');
  const trimmed = isDirectory ? rawPath.slice(0, -1) : rawPath;
  const segments = trimmed.split('/');
  for (const segment of segments) {
    if (
      !segment ||
      segment === '.' ||
      segment === '..' ||
      segment.endsWith('.') ||
      segment.includes('..')
    ) {
      throw new ArchiveSecurityError(`Archive contains an unsafe entry path: ${rawPath}`);
    }
  }
  if (isDirectory) {
    if (!ALLOWED_DIRECTORY_PATHS.has(rawPath)) {
      throw new ArchiveSecurityError(`Archive contains an unexpected directory entry: ${rawPath}`);
    }
    return { path: rawPath, isDirectory: true };
  }
  if (EXACT_CONTENT_PATHS.has(rawPath) || ASSET_PATH_PATTERN.test(rawPath)) {
    return { path: rawPath, isDirectory: false };
  }
  throw new ArchiveSecurityError(`Archive contains an unexpected entry path: ${rawPath}`);
}

export function confusablePathKey(path: string): string {
  return path.normalize('NFC').toLowerCase();
}

export function normalizeFolderNameKey(name: string): string {
  return name.trim().normalize('NFC').toLowerCase();
}

export function isArchiveAssetPath(path: string): boolean {
  return ASSET_PATH_PATTERN.test(path);
}

export function archiveAssetPathSha256(path: string): string | null {
  const match = ASSET_PATH_PATTERN.exec(path);
  return match?.[2] ?? null;
}
