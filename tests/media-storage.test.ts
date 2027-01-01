import { describe, expect, it } from 'vitest';
import { computeThumbnailDimensions, generateThumbnail } from '../src/media/thumbnails';
import {
  BACKUP_REMINDER,
  computeStorageStatus,
  describeStorage,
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
    expect(BACKUP_REMINDER).toContain('Export a full archive');
  });

  it('separates exact library size from browser-reported storage and highlights Trash', () => {
    const library = {
      originalBytes: 1024 * 1024,
      thumbnailBytes: 24 * 1024,
      totalBytes: 1048576 + 24576,
      activeBytes: 512 * 1024,
      trashBytes: 548 * 1024,
      orphanBytes: 0,
      fileCount: 6,
      linkedFileCount: 8,
      thumbnailCount: 6,
    };
    const summary = describeStorage(2.5 * 1024 * 1024, 2 * 1024 * 1024 * 1024, library);
    expect(summary.status.level).toBe('ok');
    expect(summary.text).toContain('Local library: 1.02 MB stored');
    expect(summary.text).toContain('8 linked files, 6 unique files, 6 thumbnails');
    expect(summary.text).toContain('includes 548 KB in Trash');
    expect(summary.text).toContain('Browser-reported storage: 2.50 MB used of 2.00 GB');
    expect(summary.title).toContain('IndexedDB overhead');
    expect(summary.title).toContain('shared across products');

    const empty = describeStorage(2.47 * 1024 * 1024, 2 * 1024 * 1024 * 1024, {
      ...library,
      originalBytes: 0,
      thumbnailBytes: 0,
      totalBytes: 0,
      activeBytes: 0,
      trashBytes: 0,
      fileCount: 0,
      linkedFileCount: 0,
      thumbnailCount: 0,
    });
    expect(empty.text).toContain(
      'Local library: 0 B stored (0 linked files, 0 unique files, 0 thumbnails)',
    );
    expect(empty.text).toContain('Browser-reported storage: 2.47 MB');
    expect(empty.status.level).toBe('ok');

    const warning = describeStorage(
      0.85 * 1024 * 1024 * 1024,
      1024 * 1024 * 1024,
      empty.library,
    );
    expect(warning.status.level).toBe('warning');
    expect(warning.text).toContain('over 80% full');
  });
});
