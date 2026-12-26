import { MAX_SNAPSHOT_HTML_LENGTH } from '../snapshots/sanitize';
import { createEmptyCandidate, type ExtractedCandidate } from './types';

const STORAGE_PREFIX = 'custodarium.capture.';

export interface CaptureHandoff {
  candidate: ExtractedCandidate;
  tabId: number | null;
  primaryImageUrl?: string;
  destinationFolderId?: string;
  snapshotHtml?: string;
  snapshotRequested?: boolean;
}

export interface CaptureHandoffOptions {
  snapshotHtml?: string;
  snapshotRequested?: boolean;
}

function stringValue(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, maxLength) : '';
}

function recordValue(
  value: unknown,
  maxEntries: number,
  maxKey: number,
  maxValue: number,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  for (const [rawKey, rawValue] of Object.entries(value as Record<string, unknown>).slice(
    0,
    maxEntries,
  )) {
    const key = stringValue(rawKey, maxKey);
    const entryValue = stringValue(rawValue, maxValue);
    if (key && entryValue) result[key] = entryValue;
  }
  return result;
}

export function sanitizeCandidate(value: unknown): ExtractedCandidate {
  const base = createEmptyCandidate();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return base;
  const record = value as Record<string, unknown>;
  const candidate: ExtractedCandidate = {
    ...base,
    sourceUrl: stringValue(record.sourceUrl, 2048),
    canonicalUrl: stringValue(record.canonicalUrl, 2048),
    pageTitle: stringValue(record.pageTitle, 500),
    retailer: stringValue(record.retailer, 200),
    name: stringValue(record.name, 600),
    description: stringValue(record.description, 5000),
    brand: stringValue(record.brand, 300),
    manufacturer: stringValue(record.manufacturer, 300),
    model: stringValue(record.model, 200),
    partNumber: stringValue(record.partNumber, 200),
    sku: stringValue(record.sku, 200),
    retailerProductId: stringValue(record.retailerProductId, 200),
    retailerVariantId: stringValue(record.retailerVariantId, 200),
    identifiers: recordValue(record.identifiers, 20, 40, 200),
    priceAmount: stringValue(record.priceAmount, 40),
    priceCurrency: stringValue(record.priceCurrency, 10).toUpperCase(),
    shippingAmount: stringValue(record.shippingAmount, 40),
    shippingCurrency: stringValue(record.shippingCurrency, 10).toUpperCase(),
    seller: stringValue(record.seller, 300),
    availability: stringValue(record.availability, 60),
    ratingValue: stringValue(record.ratingValue, 40),
    ratingScale: stringValue(record.ratingScale, 40),
    ratingCount: stringValue(record.ratingCount, 40),
    reviewCount: stringValue(record.reviewCount, 40),
    selectedVariation: recordValue(record.selectedVariation, 20, 60, 200),
    language: stringValue(record.language, 20).toLowerCase(),
    sources: recordValue(record.sources, 40, 40, 40),
    images: [],
    documents: [],
    specifications: [],
  };

  if (Array.isArray(record.images)) {
    for (const entry of record.images.slice(0, 30)) {
      if (!entry || typeof entry !== 'object') continue;
      const image = entry as Record<string, unknown>;
      const url = stringValue(image.url, 2048);
      if (!url) continue;
      candidate.images.push({
        url,
        alt: stringValue(image.alt, 300),
        source: stringValue(image.source, 40) || 'manual',
      });
    }
  }
  if (Array.isArray(record.documents)) {
    for (const entry of record.documents.slice(0, 30)) {
      if (!entry || typeof entry !== 'object') continue;
      const document = entry as Record<string, unknown>;
      const url = stringValue(document.url, 2048);
      if (!url) continue;
      candidate.documents.push({
        url,
        label: stringValue(document.label, 300),
        source: stringValue(document.source, 40) || 'manual',
      });
    }
  }
  if (Array.isArray(record.specifications)) {
    for (const entry of record.specifications.slice(0, 100)) {
      if (!entry || typeof entry !== 'object') continue;
      const spec = entry as Record<string, unknown>;
      const name = stringValue(spec.name, 200);
      const value = stringValue(spec.value, 1000);
      if (!name || !value) continue;
      const unit = stringValue(spec.unit, 80);
      candidate.specifications.push({
        section: stringValue(spec.section, 120) || 'Specifications',
        name,
        value,
        ...(unit ? { unit } : {}),
      });
    }
  }
  return candidate;
}

export function storeCaptureHandoff(
  candidate: ExtractedCandidate,
  tabId: number | null,
  primaryImageUrl?: string,
  destinationFolderId?: string,
  options: CaptureHandoffOptions = {},
): string {
  const key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const sanitized = sanitizeCandidate(candidate);
  const primary = stringValue(primaryImageUrl, 2048);
  const folderId = stringValue(destinationFolderId, 200);
  const snapshotHtml =
    typeof options.snapshotHtml === 'string'
      ? options.snapshotHtml.slice(0, MAX_SNAPSHOT_HTML_LENGTH).trim()
      : '';
  const snapshotRequested = Boolean(options.snapshotRequested || snapshotHtml);
  const handoff: CaptureHandoff = {
    candidate: sanitized,
    tabId,
    ...(primary && sanitized.images.some((image) => image.url === primary)
      ? { primaryImageUrl: primary }
      : {}),
    ...(folderId ? { destinationFolderId: folderId } : {}),
    ...(snapshotHtml ? { snapshotHtml } : {}),
    ...(snapshotRequested ? { snapshotRequested: true } : {}),
  };
  localStorage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(handoff));
  return key;
}

export function loadCaptureHandoff(key: string): CaptureHandoff | null {
  if (!/^[a-z0-9-]{1,80}$/i.test(key)) return null;
  const raw = localStorage.getItem(`${STORAGE_PREFIX}${key}`);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const record = parsed as Record<string, unknown>;
    const candidate = sanitizeCandidate(record.candidate);
    const primary = stringValue(record.primaryImageUrl, 2048);
    const folderId = stringValue(record.destinationFolderId, 200);
    const snapshotHtml =
      typeof record.snapshotHtml === 'string'
        ? record.snapshotHtml.slice(0, MAX_SNAPSHOT_HTML_LENGTH).trim()
        : '';
    const snapshotRequested = Boolean(record.snapshotRequested || snapshotHtml);
    return {
      candidate,
      tabId: typeof record.tabId === 'number' && Number.isInteger(record.tabId) ? record.tabId : null,
      ...(primary && candidate.images.some((image) => image.url === primary)
        ? { primaryImageUrl: primary }
        : {}),
      ...(folderId ? { destinationFolderId: folderId } : {}),
      ...(snapshotHtml ? { snapshotHtml } : {}),
      ...(snapshotRequested ? { snapshotRequested: true } : {}),
    };
  } catch {
    return null;
  }
}

export function removeCaptureHandoff(key: string): void {
  if (!/^[a-z0-9-]{1,80}$/i.test(key)) return;
  localStorage.removeItem(`${STORAGE_PREFIX}${key}`);
}
