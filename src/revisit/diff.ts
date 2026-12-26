import type {
  AggregateRating,
  MonetaryAmount,
  ProductChanges,
  ProductRecord,
  SpecificationRecord,
} from '../database';
import { normalizeCandidate } from '../capture/normalize';
import type { ExtractedCandidate, ExtractedSpecification } from '../capture/types';

export const REVISIT_FIELD_KEYS = [
  'name',
  'description',
  'brand',
  'manufacturer',
  'model',
  'partNumber',
  'sku',
  'seller',
  'availability',
  'price',
  'shipping',
  'rating',
  'ratingCount',
  'reviewCount',
  'selectedVariation',
  'identifiers',
  'canonicalUrl',
  'sourceUrl',
  'language',
] as const;

export type RevisitFieldKey = (typeof REVISIT_FIELD_KEYS)[number];

export interface RevisitFieldChange {
  id: string;
  kind: 'field';
  field: RevisitFieldKey;
  label: string;
  oldDisplay: string;
  newDisplay: string;
  patch: ProductChanges;
}

export interface RevisitSpecAddChange {
  id: string;
  kind: 'spec-add';
  section: string;
  name: string;
  value: string;
  unit?: string;
  oldDisplay: string;
  newDisplay: string;
}

export interface RevisitSpecUpdateChange {
  id: string;
  kind: 'spec-update';
  specId: string;
  section: string;
  name: string;
  value: string;
  unit?: string;
  oldDisplay: string;
  newDisplay: string;
}

export type RevisitChange = RevisitFieldChange | RevisitSpecAddChange | RevisitSpecUpdateChange;

export interface RevisitDiff {
  productId: string;
  changes: RevisitChange[];
  hasChanges: boolean;
}

function displayText(value: string | undefined | null): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : 'Not recorded';
}

function displayMoney(value: MonetaryAmount | undefined): string {
  return value ? `${value.amount} ${value.currency}` : 'Not recorded';
}

function displayRating(value: AggregateRating | undefined): string {
  if (!value) return 'Not recorded';
  return `${value.value} / ${value.scale}${value.source ? ` (${value.source})` : ''}`;
}

function displayMap(value: Record<string, string> | undefined): string {
  const entries = Object.entries(value ?? {}).sort(([left], [right]) =>
    left.localeCompare(right),
  );
  return entries.length > 0
    ? entries.map(([key, entryValue]) => `${key}: ${entryValue}`).join(', ')
    : 'Not recorded';
}

function displaySpec(value: string, unit?: string): string {
  const trimmedUnit = unit?.trim();
  return `${value.trim()}${trimmedUnit ? ` ${trimmedUnit}` : ''}`;
}

function mapsEqual(
  left: Record<string, string> | undefined,
  right: Record<string, string> | undefined,
): boolean {
  const leftEntries = Object.entries(left ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const rightEntries = Object.entries(right ?? {}).sort(([a], [b]) => a.localeCompare(b));
  if (leftEntries.length !== rightEntries.length) return false;
  return leftEntries.every(
    ([key, value], index) =>
      rightEntries[index]?.[0] === key && rightEntries[index]?.[1] === value,
  );
}

function mergeMap(
  existing: Record<string, string> | undefined,
  incoming: Record<string, string>,
): Record<string, string> {
  const merged: Record<string, string> = { ...(existing ?? {}) };
  for (const [key, value] of Object.entries(incoming)) {
    if (key.trim() && value.trim()) merged[key] = value;
  }
  return merged;
}

function specKey(section: string, name: string): string {
  const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
  return `${normalize(section)}|${normalize(name)}`;
}

export function buildRevisitDiff(
  existing: ProductRecord,
  existingSpecs: SpecificationRecord[],
  rawCandidate: ExtractedCandidate,
): RevisitDiff {
  let candidate: ReturnType<typeof normalizeCandidate>;
  try {
    candidate = normalizeCandidate(rawCandidate);
  } catch {
    return { productId: existing.id, changes: [], hasChanges: false };
  }

  const changes: RevisitChange[] = [];
  const addField = (
    field: RevisitFieldKey,
    label: string,
    oldDisplay: string,
    newDisplay: string,
    patch: ProductChanges,
  ): void => {
    changes.push({
      id: `field:${field}`,
      kind: 'field',
      field,
      label,
      oldDisplay,
      newDisplay,
      patch,
    });
  };

  const textFields: Array<{
    field: RevisitFieldKey;
    label: string;
    oldValue: string | undefined;
    newValue: string;
  }> = [
    { field: 'name', label: 'Name', oldValue: existing.name, newValue: candidate.name },
    {
      field: 'description',
      label: 'Description',
      oldValue: existing.description,
      newValue: candidate.description,
    },
    { field: 'brand', label: 'Brand', oldValue: existing.brand, newValue: candidate.brand },
    {
      field: 'manufacturer',
      label: 'Manufacturer',
      oldValue: existing.manufacturer,
      newValue: candidate.manufacturer,
    },
    { field: 'model', label: 'Model', oldValue: existing.model, newValue: candidate.model },
    {
      field: 'partNumber',
      label: 'Part number',
      oldValue: existing.partNumber,
      newValue: candidate.partNumber,
    },
    { field: 'sku', label: 'SKU', oldValue: existing.sku, newValue: candidate.sku },
    { field: 'seller', label: 'Seller', oldValue: existing.seller, newValue: candidate.seller },
    {
      field: 'availability',
      label: 'Availability',
      oldValue: existing.availability,
      newValue: candidate.availability,
    },
    {
      field: 'canonicalUrl',
      label: 'Canonical URL',
      oldValue: existing.canonicalUrl,
      newValue: candidate.canonicalUrl,
    },
    {
      field: 'sourceUrl',
      label: 'Source URL',
      oldValue: existing.sourceUrl,
      newValue: candidate.sourceUrl,
    },
    {
      field: 'language',
      label: 'Language',
      oldValue: existing.language,
      newValue: candidate.language,
    },
  ];

  for (const entry of textFields) {
    if (!entry.newValue) continue;
    const oldText = entry.oldValue?.trim() ?? '';
    if (oldText === entry.newValue) continue;
    addField(entry.field, entry.label, displayText(entry.oldValue), entry.newValue, {
      [entry.field]: entry.newValue,
    } as ProductChanges);
  }

  if (Object.keys(candidate.identifiers).length > 0) {
    const merged = mergeMap(existing.identifiers, candidate.identifiers);
    if (!mapsEqual(existing.identifiers, merged)) {
      addField(
        'identifiers',
        'Identifiers',
        displayMap(existing.identifiers),
        displayMap(merged),
        { identifiers: merged },
      );
    }
  }

  if (Object.keys(candidate.selectedVariation).length > 0) {
    const merged = mergeMap(existing.selectedVariation, candidate.selectedVariation);
    if (!mapsEqual(existing.selectedVariation, merged)) {
      addField(
        'selectedVariation',
        'Selected variation',
        displayMap(existing.selectedVariation),
        displayMap(merged),
        { selectedVariation: merged },
      );
    }
  }

  if (candidate.priceAmount && candidate.priceCurrency) {
    const nextPrice: MonetaryAmount = {
      ...(existing.price ?? {}),
      amount: candidate.priceAmount,
      currency: candidate.priceCurrency,
    };
    if (
      !existing.price ||
      existing.price.amount !== nextPrice.amount ||
      existing.price.currency !== nextPrice.currency
    ) {
      addField(
        'price',
        'Price',
        displayMoney(existing.price),
        displayMoney(nextPrice),
        { price: nextPrice },
      );
    }
  }

  if (candidate.shippingAmount && candidate.shippingCurrency) {
    const nextShipping: MonetaryAmount = {
      ...(existing.shipping ?? {}),
      amount: candidate.shippingAmount,
      currency: candidate.shippingCurrency,
    };
    if (
      !existing.shipping ||
      existing.shipping.amount !== nextShipping.amount ||
      existing.shipping.currency !== nextShipping.currency
    ) {
      addField(
        'shipping',
        'Shipping',
        displayMoney(existing.shipping),
        displayMoney(nextShipping),
        { shipping: nextShipping },
      );
    }
  }

  if (candidate.ratingValue && candidate.ratingScale) {
    const scale = Number(candidate.ratingScale);
    const numericValue = Number(candidate.ratingValue);
    if (
      Number.isFinite(scale) &&
      scale > 0 &&
      Number.isFinite(numericValue) &&
      numericValue >= 0 &&
      numericValue <= scale
    ) {
      const source =
        candidate.sources['ratingValue'] || existing.rating?.source || 'capture';
      const nextRating: AggregateRating = {
        value: candidate.ratingValue,
        scale,
        source,
      };
      if (
        !existing.rating ||
        existing.rating.value !== nextRating.value ||
        existing.rating.scale !== nextRating.scale ||
        (existing.rating.source ?? '') !== source
      ) {
        addField(
          'rating',
          'Rating',
          displayRating(existing.rating),
          displayRating(nextRating),
          { rating: nextRating },
        );
      }
    }
  }

  for (const [field, label, rawValue] of [
    ['ratingCount', 'Rating count', candidate.ratingCount],
    ['reviewCount', 'Review count', candidate.reviewCount],
  ] as const) {
    if (!rawValue) continue;
    const nextCount = Number(rawValue);
    if (!Number.isInteger(nextCount) || nextCount < 0) continue;
    if (existing[field] === nextCount) continue;
    addField(
      field,
      label,
      existing[field] !== undefined ? String(existing[field]) : 'Not recorded',
      String(nextCount),
      { [field]: nextCount } as ProductChanges,
    );
  }

  const existingByKey = new Map<string, SpecificationRecord>();
  for (const spec of existingSpecs) {
    const key = specKey(spec.section, spec.name);
    if (!existingByKey.has(key)) existingByKey.set(key, spec);
  }
  const candidateByKey = new Map<string, ExtractedSpecification>();
  for (const spec of candidate.specifications) {
    const key = specKey(spec.section, spec.name);
    if (!candidateByKey.has(key)) candidateByKey.set(key, spec);
  }
  for (const [key, incoming] of candidateByKey) {
    const current = existingByKey.get(key);
    if (!current) {
      changes.push({
        id: `spec-add:${key}`,
        kind: 'spec-add',
        section: incoming.section,
        name: incoming.name,
        value: incoming.value,
        ...(incoming.unit ? { unit: incoming.unit } : {}),
        oldDisplay: 'Not recorded',
        newDisplay: displaySpec(incoming.value, incoming.unit),
      });
      continue;
    }
    const nextUnit = incoming.unit?.trim() || current.unit?.trim() || undefined;
    if (
      current.value.trim() !== incoming.value.trim() ||
      (current.unit?.trim() || undefined) !== nextUnit
    ) {
      changes.push({
        id: `spec-update:${current.id}`,
        kind: 'spec-update',
        specId: current.id,
        section: current.section,
        name: current.name,
        value: incoming.value,
        ...(nextUnit ? { unit: nextUnit } : {}),
        oldDisplay: displaySpec(current.value, current.unit),
        newDisplay: displaySpec(incoming.value, nextUnit),
      });
    }
  }

  return { productId: existing.id, changes, hasChanges: changes.length > 0 };
}
