import { describe, expect, it } from 'vitest';
import { computeThumbnailDimensions, generateThumbnail } from '../src/media/thumbnails';
import {
  BACKUP_REMINDER,
  computeStorageStatus,
  formatBytes,
} from '../src/dashboard/storage';

describe('thumbnail generation helpers', () => {
  it('fits dimensions inside the maximum while preserving aspect ratio', () => {
    expect(computeThumbnailDimensions(1600, 1200)).toEqual({ width: 360, height: 270 });
    expect(computeThumbnailDimensions(1600, 1200, 480)).toEqual({ width: 480, height: 360 });
    expect(computeThumbnailDimensions(800, 2000, 480)).toEqual({ width: 192, height: 480 });
    expect(computeThumbnailDimensions(120, 80, 480)).toEqual({ width: 120, height: 80 });
    expect(computeThumbnailDimensions(0, 10, 480)).toEqual({ width: 1, height: 1 });
    expect(computeThumbnailDimensions(100, 100, 1)).toEqual({ width: 1, height: 1 });
  });

  it('returns null when image decoding is unavailable or fails', async () => {
    const blob = new Blob(['not-an-image'], { type: 'image/png' });
    expect(await generateThumbnail(blob)).toBeNull();
    expect(
      await generateThumbnail(blob, {
        createImageBitmapImpl: (async () => {
          throw new Error('decode failed');
        }) as unknown as typeof createImageBitmap,
      }),
    ).toBeNull();
  });
});

describe('storage status formatting and warnings', () => {
  it('formats byte counts for the footer', () => {
    expect(formatBytes(null)).toBe('—');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024)).toBe('1.00 KB');
    expect(formatBytes(15 * 1024 * 1024)).toBe('15.0 MB');
    expect(formatBytes(2 * 1024 * 1024 * 1024)).toBe('2.00 GB');
  });

  it('reports ok, warning, critical and unknown states', () => {
    const ok = computeStorageStatus(100, 1000);
    expect(ok.level).toBe('ok');
    expect(ok.percent).toBe(10);
    expect(ok.label).toBe('');

    const warning = computeStorageStatus(800, 1000);
    expect(warning.level).toBe('warning');
    expect(warning.percent).toBe(80);
    expect(warning.label).toContain('80%');

    const critical = computeStorageStatus(950, 1000);
    expect(critical.level).toBe('critical');
    expect(critical.label).toContain('almost full');

    expect(computeStorageStatus(null, 1000)).toMatchObject({
      level: 'unknown',
      percent: null,
    });
    expect(computeStorageStatus(10, 0)).toMatchObject({ level: 'unknown' });
    expect(BACKUP_REMINDER).toContain('clearing browser data');
    expect(BACKUP_REMINDER).toContain('v0.7.0');
  });
});
