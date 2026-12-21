import { AssetFetchError } from './errors';

export const MAX_ASSET_BYTES = 50 * 1024 * 1024;

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/bmp',
]);

const ALLOWED_DOCUMENT_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/csv',
  'text/csv',
  'text/plain',
  'application/step',
  'model/step',
  'application/iges',
  'model/iges',
  'image/vnd.dxf',
  'application/dxf',
  'application/acad',
  'application/octet-stream',
  'application/zip',
]);

function baseMimeType(contentType: string | null): string {
  return (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

function validateUrl(url: string, kind: 'image' | 'document'): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new AssetFetchError(url, kind, 'Invalid media URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AssetFetchError(url, kind, 'Only http(s) media URLs can be captured.');
  }
  if (parsed.username || parsed.password) {
    throw new AssetFetchError(url, kind, 'Credentials in media URLs are not allowed.');
  }
  return parsed;
}

export function fileNameFromUrl(url: string, fallback: string): string {
  try {
    const parsed = new URL(url);
    const raw = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() ?? '');
    const cleaned = raw.replace(/[^\w.\- ()]/g, '_').slice(0, 120);
    return cleaned || fallback;
  } catch {
    return fallback;
  }
}

export interface FetchedAsset {
  blob: Blob;
  mimeType: string;
  byteLength: number;
  fileName: string;
  finalUrl: string;
}

export interface FetchAssetOptions {
  kind: 'image' | 'document';
  maxBytes?: number;
  fetchImpl?: typeof fetch;
}

export async function fetchOriginalAsset(
  url: string,
  options: FetchAssetOptions,
): Promise<FetchedAsset> {
  const parsed = validateUrl(url, options.kind);
  const maxBytes = options.maxBytes ?? MAX_ASSET_BYTES;
  const fetcher = options.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await fetcher(parsed.href, {
      // Media assets are public originals; never send session cookies to asset origins.
      // This also lets CORS-enabled CDNs (e.g. Amazon media hosts) load without broad
      // optional host permissions during bulk import.
      credentials: 'omit',
      redirect: 'follow',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    });
  } catch (error) {
    throw new AssetFetchError(
      url,
      options.kind,
      `Network request failed: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
  }

  if (!response.ok) {
    throw new AssetFetchError(
      url,
      options.kind,
      `Server responded with HTTP ${response.status}.`,
    );
  }

  const mimeType = baseMimeType(response.headers.get('content-type')) || 'application/octet-stream';
  if (
    mimeType === 'text/html' ||
    mimeType === 'application/xhtml+xml' ||
    mimeType === 'image/svg+xml' ||
    mimeType.startsWith('video/')
  ) {
    throw new AssetFetchError(
      url,
      options.kind,
      `Unsupported media type received (${mimeType}).`,
    );
  }
  if (options.kind === 'image' && !ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
    throw new AssetFetchError(
      url,
      options.kind,
      `URL did not return a supported image type (${mimeType}).`,
    );
  }
  if (options.kind === 'document' && !ALLOWED_DOCUMENT_MIME_TYPES.has(mimeType)) {
    throw new AssetFetchError(
      url,
      options.kind,
      `URL did not return a supported document type (${mimeType}).`,
    );
  }

  let bytes: Uint8Array<ArrayBuffer>;
  const contentLength = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new AssetFetchError(
      url,
      options.kind,
      `File is larger than the ${Math.round(maxBytes / (1024 * 1024))} MB capture limit.`,
    );
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new AssetFetchError(
            url,
            options.kind,
            `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB capture limit.`,
          );
        }
        chunks.push(value as Uint8Array<ArrayBuffer>);
      }
    } finally {
      reader.releaseLock();
    }
    bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } else {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      throw new AssetFetchError(
        url,
        options.kind,
        `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB capture limit.`,
      );
    }
    bytes = new Uint8Array(buffer);
  }

  if (bytes.byteLength === 0) {
    throw new AssetFetchError(url, options.kind, 'File is empty.');
  }

  return {
    blob: new Blob([bytes], { type: mimeType }),
    mimeType,
    byteLength: bytes.byteLength,
    fileName: fileNameFromUrl(response.url || parsed.href, options.kind),
    finalUrl: response.url || parsed.href,
  };
}
