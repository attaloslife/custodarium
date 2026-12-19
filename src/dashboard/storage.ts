export const BACKUP_REMINDER =
  'Local-only data: clearing browser data or removing the extension deletes this library. Archive export/backup is planned for v0.7.0.';

export type StorageLevel = 'unknown' | 'ok' | 'warning' | 'critical';

export interface StorageStatus {
  usage: number | null;
  quota: number | null;
  percent: number | null;
  level: StorageLevel;
  label: string;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const precision = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(precision)} ${units[unitIndex]}`;
}

export function computeStorageStatus(
  usage: number | null,
  quota: number | null,
): StorageStatus {
  if (
    usage === null ||
    quota === null ||
    !Number.isFinite(usage) ||
    !Number.isFinite(quota) ||
    usage < 0 ||
    quota <= 0
  ) {
    return {
      usage,
      quota,
      percent: null,
      level: 'unknown',
      label: 'Storage information unavailable',
    };
  }
  const ratio = usage / quota;
  const percent = Math.min(100, Math.max(0, ratio * 100));
  if (ratio >= 0.95) {
    return {
      usage,
      quota,
      percent,
      level: 'critical',
      label: 'Storage almost full — free space or export data soon.',
    };
  }
  if (ratio >= 0.8) {
    return {
      usage,
      quota,
      percent,
      level: 'warning',
      label: 'Storage is over 80% full.',
    };
  }
  return { usage, quota, percent, level: 'ok', label: '' };
}
