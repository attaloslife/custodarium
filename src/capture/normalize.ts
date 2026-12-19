import type { ExtractedCandidate } from './types';
import type { ProductInput } from '../database';
import { CaptureValidationError } from './errors';

export const CORE_COMPLETENESS_FIELDS = [
  'name',
  'description',
  'brand',
  'manufacturer',
  'model',
  'partNumber',
  'sku',
  'price',
  'availability',
  'seller',
  'selectedVariation',
  'primaryImage',
] as const;

function clean(value: string | undefined, maxLength: number): string {
  return (value ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
  } catch {
    return false;
  }
}

function sanitizeRecord(
  value: Record<string, string> | undefined,
  maxEntries: number,
  maxKeyLength: number,
  maxValueLength: number,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!value) return result;
  for (const [rawKey, rawValue] of Object.entries(value).slice(0, maxEntries)) {
    const key = clean(rawKey, maxKeyLength);
    const entryValue = clean(rawValue, maxValueLength);
    if (key && entryValue) result[key] = entryValue;
  }
  return result;
}

export interface NormalizedCandidate extends ExtractedCandidate {
  priceAmount: string;
  priceCurrency: string;
  ratingScale: string;
  ratingCount: string;
  reviewCount: string;
}

export function normalizeCandidate(candidate: ExtractedCandidate): NormalizedCandidate {
  const sourceUrl = clean(candidate.sourceUrl, 2048);
  if (!sourceUrl || !isHttpUrl(sourceUrl)) {
    throw new CaptureValidationError('A valid http(s) source URL is required.');
  }
  const name = clean(candidate.name, 600);
  if (!name) {
    throw new CaptureValidationError('Product name is required.');
  }
  let retailer = clean(candidate.retailer, 200);
  if (!retailer) {
    try {
      retailer = new URL(sourceUrl).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      // URL already validated above.
    }
  }
  if (!retailer) {
    throw new CaptureValidationError('Retailer is required.');
  }

  let canonicalUrl = clean(candidate.canonicalUrl, 2048);
  if (canonicalUrl && !isHttpUrl(canonicalUrl)) {
    canonicalUrl = sourceUrl;
  }

  let priceAmount = clean(candidate.priceAmount, 40).replace(',', '.');
  let priceCurrency = clean(candidate.priceCurrency, 10).toUpperCase();
  if (priceAmount && !/^\d+(?:\.\d+)?$/.test(priceAmount)) {
    throw new CaptureValidationError('Price must be a positive decimal amount.');
  }
  if (priceAmount && !/^[A-Z]{3}$/.test(priceCurrency)) {
    throw new CaptureValidationError('Currency must be a three-letter ISO code when price is set.');
  }
  if (!priceAmount) priceCurrency = '';

  const shippingAmountRaw = clean(candidate.shippingAmount, 40).replace(',', '.');
  const shippingCurrencyRaw = clean(candidate.shippingCurrency, 10).toUpperCase();
  let shippingAmount = '';
  let shippingCurrency = '';
  if (shippingAmountRaw) {
    if (!/^\d+(?:\.\d+)?$/.test(shippingAmountRaw) || !/^[A-Z]{3}$/.test(shippingCurrencyRaw)) {
      throw new CaptureValidationError(
        'Shipping must include a decimal amount and three-letter ISO currency code.',
      );
    }
    shippingAmount = shippingAmountRaw;
    shippingCurrency = shippingCurrencyRaw;
  }

  const ratingValue = clean(candidate.ratingValue, 40);
  const ratingScale = clean(candidate.ratingScale, 40);
  let ratingCount = clean(candidate.ratingCount, 40);
  let reviewCount = clean(candidate.reviewCount, 40);
  if (ratingValue && (!/^\d+(?:\.\d+)?$/.test(ratingValue) || !/^\d+(?:\.\d+)?$/.test(ratingScale))) {
    throw new CaptureValidationError('Rating value and scale must be numeric when rating is set.');
  }
  if (ratingCount && !/^\d+$/.test(ratingCount)) ratingCount = '';
  if (reviewCount && !/^\d+$/.test(reviewCount)) reviewCount = '';

  const images = candidate.images
    .filter((image) => isHttpUrl(image.url))
    .slice(0, 30)
    .map((image) => ({
      url: image.url.slice(0, 2048),
      alt: clean(image.alt, 300),
      source: clean(image.source, 40) || 'manual',
    }));
  const documents = candidate.documents
    .filter((document) => isHttpUrl(document.url))
    .slice(0, 30)
    .map((document) => ({
      url: document.url.slice(0, 2048),
      label: clean(document.label, 300),
      source: clean(document.source, 40) || 'manual',
    }));
  const specifications = (candidate.specifications ?? [])
    .slice(0, 100)
    .map((spec) => ({
      section: clean(spec.section, 120) || 'Specifications',
      name: clean(spec.name, 200),
      value: clean(spec.value, 1000),
      unit: clean(spec.unit, 80) || undefined,
    }))
    .filter((spec) => spec.name && spec.value);

  return {
    ...candidate,
    sourceUrl,
    canonicalUrl,
    retailer,
    name,
    description: clean(candidate.description, 5000),
    brand: clean(candidate.brand, 300),
    manufacturer: clean(candidate.manufacturer, 300),
    model: clean(candidate.model, 200),
    partNumber: clean(candidate.partNumber, 200),
    sku: clean(candidate.sku, 200),
    retailerProductId: clean(candidate.retailerProductId, 200),
    retailerVariantId: clean(candidate.retailerVariantId, 200),
    identifiers: sanitizeRecord(candidate.identifiers, 20, 40, 200),
    priceAmount,
    priceCurrency,
    shippingAmount,
    shippingCurrency,
    seller: clean(candidate.seller, 300),
    availability: clean(candidate.availability, 60),
    ratingValue,
    ratingScale,
    ratingCount,
    reviewCount,
    selectedVariation: sanitizeRecord(candidate.selectedVariation, 20, 60, 200),
    images,
    documents,
    specifications,
    sources: candidate.sources ?? {},
    language: clean(candidate.language, 20).toLowerCase(),
  };
}

export interface CompletenessInformation {
  score: number;
  missingFields: string[];
}

export function computeCompleteness(input: {
  name?: string;
  description?: string;
  brand?: string;
  manufacturer?: string;
  model?: string;
  partNumber?: string;
  sku?: string;
  price?: unknown;
  availability?: string;
  seller?: string;
  selectedVariation?: Record<string, string>;
}, hasPrimaryImage: boolean): CompletenessInformation {
  const missingFields: string[] = [];
  for (const field of CORE_COMPLETENESS_FIELDS) {
    let present = false;
    if (field === 'primaryImage') present = hasPrimaryImage;
    else if (field === 'price') present = Boolean(input.price);
    else if (field === 'selectedVariation') {
      present = Boolean(
        input.selectedVariation && Object.keys(input.selectedVariation).length > 0,
      );
    } else {
      const value = input[field];
      present = typeof value === 'string' && value.trim().length > 0;
    }
    if (!present) missingFields.push(field);
  }
  const score = (CORE_COMPLETENESS_FIELDS.length - missingFields.length) / CORE_COMPLETENESS_FIELDS.length;
  return { score: Math.round(score * 100) / 100, missingFields };
}

export function candidateToProductInput(
  rawCandidate: ExtractedCandidate,
  selectedImageCount: number,
  selectedDocumentCount: number,
): ProductInput {
  const candidate = normalizeCandidate(rawCandidate);
  const input: ProductInput = {
    name: candidate.name,
    retailer: candidate.retailer,
    sourceUrl: candidate.sourceUrl,
    canonicalUrl: candidate.canonicalUrl || candidate.sourceUrl,
    description: candidate.description || undefined,
    brand: candidate.brand || undefined,
    manufacturer: candidate.manufacturer || undefined,
    model: candidate.model || undefined,
    partNumber: candidate.partNumber || undefined,
    sku: candidate.sku || undefined,
    retailerProductId: candidate.retailerProductId || undefined,
    retailerVariantId: candidate.retailerVariantId || undefined,
    identifiers:
      Object.keys(candidate.identifiers).length > 0 ? candidate.identifiers : undefined,
    selectedVariation:
      Object.keys(candidate.selectedVariation).length > 0
        ? candidate.selectedVariation
        : undefined,
    seller: candidate.seller || undefined,
    availability: candidate.availability || undefined,
    language: candidate.language || undefined,
    price:
      candidate.priceAmount && candidate.priceCurrency
        ? { amount: candidate.priceAmount, currency: candidate.priceCurrency }
        : undefined,
    shipping:
      candidate.shippingAmount && candidate.shippingCurrency
        ? { amount: candidate.shippingAmount, currency: candidate.shippingCurrency }
        : undefined,
    rating:
      candidate.ratingValue && candidate.ratingScale
        ? {
            value: candidate.ratingValue,
            scale: Number(candidate.ratingScale),
            source: candidate.sources['ratingValue'] ?? 'capture',
          }
        : undefined,
    ratingCount: candidate.ratingCount ? Number(candidate.ratingCount) : undefined,
    reviewCount: candidate.reviewCount ? Number(candidate.reviewCount) : undefined,
  };
  input.completeness = computeCompleteness(input, selectedImageCount > 0);
  if (selectedDocumentCount > 0) {
    // Documents are reported separately and intentionally do not replace core field checks.
    input.completeness.missingFields = input.completeness.missingFields.filter(
      (field) => field !== 'documents',
    );
  }
  return input;
}
