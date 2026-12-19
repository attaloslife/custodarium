import type { CustodariumDatabase, ProductRecord } from '../database';
import { normalizeCandidate } from './normalize';
import type { ExtractedCandidate } from './types';

function variationKey(value: Record<string, string> | undefined): string {
  if (!value) return '';
  return Object.entries(value)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entryValue]) => `${key}=${entryValue}`)
    .join('|');
}

export function isDuplicateProduct(
  existing: ProductRecord,
  candidate: ExtractedCandidate,
): boolean {
  let normalized: ExtractedCandidate;
  try {
    normalized = normalizeCandidate(candidate);
  } catch {
    return false;
  }

  if (existing.retailer !== normalized.retailer) return false;
  const candidateVariation = variationKey(normalized.selectedVariation);
  const existingVariation = variationKey(existing.selectedVariation);

  if (normalized.retailerProductId) {
    return (
      existing.retailerProductId === normalized.retailerProductId &&
      (existing.retailerVariantId ?? '') === (normalized.retailerVariantId ?? '') &&
      (candidateVariation === '' || existingVariation === '' || candidateVariation === existingVariation)
    );
  }
  if (normalized.sku) {
    if (
      existing.sku === normalized.sku &&
      (candidateVariation === '' || existingVariation === '' || candidateVariation === existingVariation) &&
      (normalized.retailerVariantId === '' ||
        existing.retailerVariantId === normalized.retailerVariantId)
    ) {
      return true;
    }
  }
  if (normalized.canonicalUrl && existing.canonicalUrl === normalized.canonicalUrl) {
    return candidateVariation === existingVariation;
  }
  if (existing.sourceUrl === normalized.sourceUrl) {
    return candidateVariation === existingVariation;
  }
  return false;
}

export async function findDuplicateProduct(
  db: CustodariumDatabase,
  candidate: ExtractedCandidate,
): Promise<ProductRecord | undefined> {
  let normalized: ExtractedCandidate;
  try {
    normalized = normalizeCandidate(candidate);
  } catch {
    return undefined;
  }
  const products = await db.products.where('retailer').equals(normalized.retailer).toArray();
  return products.find((product) => isDuplicateProduct(product, normalized));
}
