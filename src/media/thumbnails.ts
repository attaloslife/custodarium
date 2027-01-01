import {
  getAsset,
  getStorageBudgetBytes,
  getThumbnail,
  measureLibraryFileBytes,
  setThumbnail,
  type CustodariumDatabase,
} from '../database';

export const THUMBNAIL_MAX_DIMENSION = 360;

export interface GeneratedThumbnail {
  blob: Blob;
  width: number;
  height: number;
  mimeType: string;
}

export interface ThumbnailOptions {
  maxDimension?: number;
  createImageBitmapImpl?: typeof createImageBitmap;
}

export function computeThumbnailDimensions(
  width: number,
  height: number,
  maxDimension = THUMBNAIL_MAX_DIMENSION,
): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 1, height: 1 };
  }
  const max = Math.max(1, maxDimension);
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export async function generateThumbnail(
  blob: Blob,
  options: ThumbnailOptions = {},
): Promise<GeneratedThumbnail | null> {
  const createBitmap =
    options.createImageBitmapImpl ??
    (typeof createImageBitmap === 'function' ? createImageBitmap : undefined);
  if (!createBitmap) return null;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createBitmap(blob);
  } catch {
    return null;
  }

  try {
    if (!bitmap.width || !bitmap.height) return null;
    const dimensions = computeThumbnailDimensions(
      bitmap.width,
      bitmap.height,
      options.maxDimension ?? THUMBNAIL_MAX_DIMENSION,
    );

    let canvas: OffscreenCanvas | HTMLCanvasElement;
    if (typeof OffscreenCanvas !== 'undefined') {
      canvas = new OffscreenCanvas(dimensions.width, dimensions.height);
    } else if (typeof document !== 'undefined') {
      const element = document.createElement('canvas');
      element.width = dimensions.width;
      element.height = dimensions.height;
      canvas = element;
    } else {
      return null;
    }

    const context = canvas.getContext('2d') as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, dimensions.width, dimensions.height);

    let output: Blob | null = null;
    if (
      typeof OffscreenCanvas !== 'undefined' &&
      canvas instanceof OffscreenCanvas &&
      typeof canvas.convertToBlob === 'function'
    ) {
      output = await canvas.convertToBlob({ type: 'image/webp', quality: 0.78 });
    } else if ('toBlob' in canvas) {
      output = await new Promise<Blob | null>((resolve) => {
        (canvas as HTMLCanvasElement).toBlob((result) => resolve(result), 'image/webp', 0.78);
      });
    }
    if (!output || output.size === 0) return null;
    return {
      blob: output,
      width: dimensions.width,
      height: dimensions.height,
      mimeType: output.type || 'image/webp',
    };
  } catch {
    return null;
  } finally {
    try {
      bitmap.close();
    } catch {
      // Bitmap already closed/unavailable.
    }
  }
}

const pendingThumbnails = new Map<string, Promise<void>>();

export async function ensureAssetThumbnail(
  db: CustodariumDatabase,
  assetId: string,
): Promise<void> {
  const existing = pendingThumbnails.get(assetId);
  if (existing) return existing;

  const task = (async () => {
    const thumbnail = await getThumbnail(db, assetId);
    if (thumbnail) return;
    const asset = await getAsset(db, assetId);
    if (!asset || !asset.mimeType.startsWith('image/')) return;
    const generated = await generateThumbnail(asset.originalBlob);
    if (!generated) return;
    const stillMissing = await getThumbnail(db, assetId);
    if (stillMissing) return;
    const budgetBytes = await getStorageBudgetBytes(db);
    if (budgetBytes > 0) {
      const usedBytes = await measureLibraryFileBytes(db);
      if (usedBytes + generated.blob.size > budgetBytes) return;
    }
    await setThumbnail(db, assetId, {
      blob: generated.blob,
      width: generated.width,
      height: generated.height,
      mimeType: generated.mimeType,
    });
  })()
    .catch(() => {
      // Thumbnail generation is best-effort; the original image remains usable.
    })
    .finally(() => {
      pendingThumbnails.delete(assetId);
    });

  pendingThumbnails.set(assetId, task);
  return task;
}
