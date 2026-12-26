import type {
  MonetaryAmount,
  ProductLinkRecord,
  ProductRecord,
  SpecificationRecord,
} from '../database';

const DECIMAL_PATTERN = /^\d+(?:\.\d+)?$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
// Mirrors the product-detail defensive filter for stored Amazon metric-script debris.
const SCRIPT_NOISE_PATTERN =
  /dpAcrHasRegisteredArcLinkClickAction|P\.when\s*\(|\.declarative\s*\(|window\.ue\b|function\s*\([^)]*\)\s*\{/;

export type ComparisonMetric = 'price' | 'shipping' | 'total';
export type MetricComparisonStatus = 'comparable' | 'currency-mismatch' | 'missing-data';
export type TotalUnavailableReason =
  | 'missing-price'
  | 'missing-shipping'
  | 'currency-mismatch'
  | 'invalid-amount';
export type RatingCountStatus = 'valid' | 'missing' | 'zero' | 'invalid';
export type RatingExclusionReason =
  | 'missing-rating'
  | 'invalid-rating'
  | 'missing-rating-count'
  | 'zero-rating-count'
  | 'invalid-rating-count';

export interface ComparisonMoney {
  amount: string;
  currency: string;
}

export interface ComparisonRating {
  original: { value: string; scale: number; source?: string } | null;
  normalizedValue: number | null;
  normalizedDisplay: string | null;
  ratingCount: number | null;
  weight: number | null;
  ratingCountStatus: RatingCountStatus;
  reviewCount: number | null;
  weighted: boolean;
  exclusionReason: RatingExclusionReason | null;
  source: string;
}

export interface ComparisonProduct {
  product: ProductRecord;
  price: ComparisonMoney | null;
  shipping: ComparisonMoney | null;
  total: ComparisonMoney | null;
  totalUnavailableReason: TotalUnavailableReason | null;
  rating: ComparisonRating;
}

export interface MetricComparison {
  metric: ComparisonMetric;
  status: MetricComparisonStatus;
  currency: string | null;
  lowestAmount: string | null;
  lowestProductIds: string[];
  highestAmount: string | null;
  highestProductIds: string[];
  message: string;
}

export interface ComparisonSpecCell {
  productId: string;
  value: string | null;
  rawValue: string | null;
  unit: string | null;
  isMissing: boolean;
  isDifferent: boolean;
}

export interface ComparisonSpecRow {
  key: string;
  section: string;
  name: string;
  different: boolean;
  cells: ComparisonSpecCell[];
}

export interface RatingSourceDisclosure {
  productId: string;
  productName: string;
  retailer: string;
  source: string;
  originalValue: string;
  originalScale: number;
  normalizedValue: number;
  normalizedDisplay: string;
  count: number;
  weighted: boolean;
}

export interface RatingExclusion {
  productId: string;
  productName: string;
  reason: RatingExclusionReason;
  message: string;
}

export interface RatingAggregate {
  weightedAverage: number | null;
  weightedAverageDisplay: string | null;
  totalWeight: number;
  includedProductIds: string[];
  excluded: RatingExclusion[];
  sources: RatingSourceDisclosure[];
  overlapWarnings: string[];
  overlapDisclosure: string;
  disclosure: string;
}

export interface ComparisonResult {
  products: ComparisonProduct[];
  price: MetricComparison;
  shipping: MetricComparison;
  total: MetricComparison;
  rating: RatingAggregate;
  specRows: ComparisonSpecRow[];
  disclosures: string[];
}

function parseDecimal(value: string): { digits: bigint; scale: number } | null {
  if (!DECIMAL_PATTERN.test(value)) return null;
  const [whole = '0', fraction = ''] = value.split('.');
  return { digits: BigInt(whole + fraction), scale: fraction.length };
}

function formatScaled(digits: bigint, scale: number): string {
  const negative = digits < 0n;
  const absolute = negative ? -digits : digits;
  const text = absolute.toString().padStart(scale + 1, '0');
  if (scale === 0) return `${negative ? '-' : ''}${text}`;
  const whole = text.slice(0, -scale);
  const fraction = text.slice(-scale);
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

export function isValidDecimalString(value: string | null | undefined): value is string {
  return typeof value === 'string' && DECIMAL_PATTERN.test(value);
}

export function addDecimalStrings(left: string, right: string): string | null {
  const a = parseDecimal(left);
  const b = parseDecimal(right);
  if (!a || !b) return null;
  const scale = Math.max(a.scale, b.scale);
  const sum =
    a.digits * 10n ** BigInt(scale - a.scale) + b.digits * 10n ** BigInt(scale - b.scale);
  return formatScaled(sum, scale);
}

export function compareDecimalStrings(left: string, right: string): number | null {
  const a = parseDecimal(left);
  const b = parseDecimal(right);
  if (!a || !b) return null;
  const scale = Math.max(a.scale, b.scale);
  const leftValue = a.digits * 10n ** BigInt(scale - a.scale);
  const rightValue = b.digits * 10n ** BigInt(scale - b.scale);
  if (leftValue < rightValue) return -1;
  if (leftValue > rightValue) return 1;
  return 0;
}

function normalizeMoney(value: MonetaryAmount | undefined): ComparisonMoney | null {
  if (!value) return null;
  if (!isValidDecimalString(value.amount) || !CURRENCY_PATTERN.test(value.currency)) {
    return null;
  }
  return { amount: value.amount, currency: value.currency };
}

function formatNormalizedRating(value: number): string {
  return value.toFixed(2).replace(/\.?0+$/, '');
}

export function normalizeRatingToFive(
  value: string,
  scale: number,
): { numeric: number; display: string } | null {
  if (!isValidDecimalString(value)) return null;
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue) || numericValue < 0 || numericValue > scale) return null;
  const normalized = (numericValue / scale) * 5;
  if (!Number.isFinite(normalized)) return null;
  return { numeric: normalized, display: formatNormalizedRating(normalized) };
}

function ratingCountStatus(product: ProductRecord): {
  raw: number | null;
  weight: number | null;
  status: RatingCountStatus;
} {
  const raw = product.ratingCount;
  if (raw === undefined) return { raw: null, weight: null, status: 'missing' };
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return { raw: null, weight: null, status: 'invalid' };
  }
  if (raw === 0) return { raw: 0, weight: null, status: 'zero' };
  if (!Number.isInteger(raw) || raw < 0) {
    return { raw, weight: null, status: 'invalid' };
  }
  return { raw, weight: raw, status: 'valid' };
}

function buildComparisonRating(product: ProductRecord): ComparisonRating {
  const count = ratingCountStatus(product);
  const source = product.rating?.source?.trim() || product.retailer;
  const original = product.rating
    ? {
        value: product.rating.value,
        scale: product.rating.scale,
        ...(product.rating.source ? { source: product.rating.source } : {}),
      }
    : null;
  const normalized = product.rating
    ? normalizeRatingToFive(product.rating.value, product.rating.scale)
    : null;
  const reviewCount =
    typeof product.reviewCount === 'number' && Number.isFinite(product.reviewCount)
      ? product.reviewCount
      : null;

  let exclusionReason: RatingExclusionReason | null = null;
  if (!product.rating) exclusionReason = 'missing-rating';
  else if (!normalized) exclusionReason = 'invalid-rating';
  else if (count.status === 'missing') exclusionReason = 'missing-rating-count';
  else if (count.status === 'zero') exclusionReason = 'zero-rating-count';
  else if (count.status === 'invalid') exclusionReason = 'invalid-rating-count';

  return {
    original,
    normalizedValue: normalized?.numeric ?? null,
    normalizedDisplay: normalized?.display ?? null,
    ratingCount: count.raw,
    weight: count.weight,
    ratingCountStatus: count.status,
    reviewCount,
    weighted: exclusionReason === null,
    exclusionReason,
    source,
  };
}

function buildMetricComparison(
  metric: ComparisonMetric,
  products: ComparisonProduct[],
): MetricComparison {
  const values = products.map((entry) => {
    if (metric === 'price') return entry.price;
    if (metric === 'shipping') return entry.shipping;
    return entry.total;
  });
  const present = values.filter((value): value is ComparisonMoney => value !== null);
  const currencies = new Set(present.map((value) => value.currency));
  const label = metric === 'price' ? 'Price' : metric === 'shipping' ? 'Shipping' : 'Total';

  if (currencies.size > 1) {
    return {
      metric,
      status: 'currency-mismatch',
      currency: null,
      lowestAmount: null,
      lowestProductIds: [],
      highestAmount: null,
      highestProductIds: [],
      message: `${label} uses different original currencies (${Array.from(currencies)
        .sort()
        .join(', ')}); no conversion or ranking is applied.`,
    };
  }

  if (present.length !== products.length) {
    return {
      metric,
      status: 'missing-data',
      currency: currencies.size === 1 ? (Array.from(currencies)[0] ?? null) : null,
      lowestAmount: null,
      lowestProductIds: [],
      highestAmount: null,
      highestProductIds: [],
      message: `${label} is not recorded for every compared product; no ranking is applied.`,
    };
  }

  const currency = present[0]?.currency ?? null;
  let lowestAmount: string | null = null;
  let highestAmount: string | null = null;
  for (const value of present) {
    if (lowestAmount === null || compareDecimalStrings(value.amount, lowestAmount) === -1) {
      lowestAmount = value.amount;
    }
    if (highestAmount === null || compareDecimalStrings(value.amount, highestAmount) === 1) {
      highestAmount = value.amount;
    }
  }
  const lowestProductIds = products.flatMap((entry, index) => {
    const value = values[index];
    return value &&
      lowestAmount !== null &&
      compareDecimalStrings(value.amount, lowestAmount) === 0
      ? [entry.product.id]
      : [];
  });
  const highestProductIds = products.flatMap((entry, index) => {
    const value = values[index];
    return value &&
      highestAmount !== null &&
      compareDecimalStrings(value.amount, highestAmount) === 0
      ? [entry.product.id]
      : [];
  });

  return {
    metric,
    status: 'comparable',
    currency,
    lowestAmount,
    lowestProductIds,
    highestAmount,
    highestProductIds,
    message: `${label} compared in ${currency ?? 'the same original currency'}; no currency conversion is applied.`,
  };
}

function exclusionMessage(reason: RatingExclusionReason): string {
  switch (reason) {
    case 'missing-rating':
      return 'No product rating is stored.';
    case 'invalid-rating':
      return 'Stored rating value or scale is invalid.';
    case 'missing-rating-count':
      return 'Rating count is missing, so this rating is not weighted.';
    case 'zero-rating-count':
      return 'Rating count is zero, so this rating is not weighted.';
    case 'invalid-rating-count':
      return 'Rating count is invalid, so this rating is not weighted.';
  }
}

function buildOverlapWarnings(products: ComparisonProduct[]): string[] {
  const warnings: string[] = [];
  for (let leftIndex = 0; leftIndex < products.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < products.length; rightIndex += 1) {
      const left = products[leftIndex]!.product;
      const right = products[rightIndex]!.product;
      const pair = `${left.name} and ${right.name}`;
      if (left.retailer.trim().toLowerCase() === right.retailer.trim().toLowerCase()) {
        warnings.push(`${pair} share the same retailer (${left.retailer}); their ratings may overlap.`);
      }
      const leftSeller = left.seller?.trim().toLowerCase() ?? '';
      const rightSeller = right.seller?.trim().toLowerCase() ?? '';
      if (leftSeller && leftSeller === rightSeller) {
        warnings.push(`${pair} share the same seller (${left.seller}); their ratings may overlap.`);
      }
      const leftUrl = (left.canonicalUrl ?? left.sourceUrl).trim().toLowerCase();
      const rightUrl = (right.canonicalUrl ?? right.sourceUrl).trim().toLowerCase();
      if (leftUrl && leftUrl === rightUrl) {
        warnings.push(`${pair} point to the same source URL; their ratings may overlap.`);
      }
      const leftRatingSource = left.rating?.source?.trim().toLowerCase() ?? '';
      const rightRatingSource = right.rating?.source?.trim().toLowerCase() ?? '';
      if (leftRatingSource && leftRatingSource === rightRatingSource) {
        warnings.push(
          `${pair} report the same rating source (${left.rating?.source}); their ratings may overlap.`,
        );
      }
    }
  }
  return warnings;
}

function buildRatingAggregate(products: ComparisonProduct[]): RatingAggregate {
  const sources: RatingSourceDisclosure[] = [];
  const excluded: RatingExclusion[] = [];
  let weightedSum = 0;
  let totalWeight = 0;
  const includedProductIds: string[] = [];

  for (const entry of products) {
    const { product, rating } = entry;
    if (
      rating.weighted &&
      rating.normalizedValue !== null &&
      rating.weight !== null &&
      rating.original !== null
    ) {
      weightedSum += rating.normalizedValue * rating.weight;
      totalWeight += rating.weight;
      includedProductIds.push(product.id);
      sources.push({
        productId: product.id,
        productName: product.name,
        retailer: product.retailer,
        source: rating.source,
        originalValue: rating.original.value,
        originalScale: rating.original.scale,
        normalizedValue: rating.normalizedValue,
        normalizedDisplay: rating.normalizedDisplay ?? formatNormalizedRating(rating.normalizedValue),
        count: rating.weight,
        weighted: true,
      });
    } else {
      const reason = rating.exclusionReason ?? 'missing-rating';
      excluded.push({
        productId: product.id,
        productName: product.name,
        reason,
        message: exclusionMessage(reason),
      });
      if (rating.original && rating.normalizedValue !== null) {
        sources.push({
          productId: product.id,
          productName: product.name,
          retailer: product.retailer,
          source: rating.source,
          originalValue: rating.original.value,
          originalScale: rating.original.scale,
          normalizedValue: rating.normalizedValue,
          normalizedDisplay:
            rating.normalizedDisplay ?? formatNormalizedRating(rating.normalizedValue),
          count: rating.weight ?? 0,
          weighted: false,
        });
      }
    }
  }

  const weightedAverage = totalWeight > 0 ? weightedSum / totalWeight : null;
  const overlapWarnings = buildOverlapWarnings(products);
  const overlapDisclosure =
    'Combined rating assumes independent rating populations. Linked listings may share reviewers or imported ratings, so the aggregate may double-count; it is a transparent estimate, not a verified combined score. Seller feedback is never included.';
  const disclosure =
    totalWeight > 0
      ? `Weighted average of ${includedProductIds.length} of ${products.length} compared product${
          products.length === 1 ? '' : 's'
        } with a valid rating and positive rating count (${totalWeight.toLocaleString()} total ratings), normalized to 5 stars. Records without a usable rating count are excluded from the weighting.`
      : 'No compared product has both a valid rating and a positive rating count, so no combined rating is calculated.';

  return {
    weightedAverage,
    weightedAverageDisplay:
      weightedAverage === null ? null : formatNormalizedRating(weightedAverage),
    totalWeight,
    includedProductIds,
    excluded,
    sources,
    overlapWarnings,
    overlapDisclosure,
    disclosure,
  };
}

function normalizeSpecKey(section: string, name: string): string {
  const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
  return `${normalize(section)}|${normalize(name)}`;
}

function buildSpecRows(
  products: ProductRecord[],
  specifications: SpecificationRecord[],
): ComparisonSpecRow[] {
  const productIds = new Set(products.map((product) => product.id));
  const rows = new Map<
    string,
    {
      section: string;
      name: string;
      valuesByProduct: Map<string, string[]>;
    }
  >();

  for (const spec of specifications) {
    if (!productIds.has(spec.productId)) continue;
    if (SCRIPT_NOISE_PATTERN.test(spec.value)) continue;
    const key = normalizeSpecKey(spec.section, spec.name);
    let row = rows.get(key);
    if (!row) {
      row = {
        section: spec.section.trim(),
        name: spec.name.trim(),
        valuesByProduct: new Map(),
      };
      rows.set(key, row);
    }
    const formatted = `${spec.value.trim()}${spec.unit?.trim() ? ` ${spec.unit.trim()}` : ''}`;
    const values = row.valuesByProduct.get(spec.productId) ?? [];
    if (!values.includes(formatted)) values.push(formatted);
    row.valuesByProduct.set(spec.productId, values);
  }

  const result: ComparisonSpecRow[] = [];
  for (const [key, row] of rows) {
    const cells = products.map((product) => {
      const values = row.valuesByProduct.get(product.id);
      if (!values || values.length === 0) {
        return {
          productId: product.id,
          value: null,
          rawValue: null,
          unit: null,
          isMissing: true,
          isDifferent: false,
        };
      }
      const joined = values.join(' / ');
      return {
        productId: product.id,
        value: joined,
        rawValue: joined,
        unit: null,
        isMissing: false,
        isDifferent: false,
      };
    });
    const normalized = cells.map((cell) =>
      cell.value === null ? null : cell.value.trim().replace(/\s+/g, ' ').toLowerCase(),
    );
    const counts = new Map<string | null, number>();
    for (const value of normalized) {
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    const allSame = counts.size <= 1;
    let mode: string | null = normalized[0] ?? null;
    let modeCount = -1;
    for (const [value, count] of counts) {
      if (count > modeCount) {
        mode = value;
        modeCount = count;
      }
    }
    const different = !allSame;
    for (let index = 0; index < cells.length; index += 1) {
      const cell = cells[index]!;
      cell.isDifferent = different && normalized[index] !== mode;
    }
    result.push({
      key,
      section: row.section,
      name: row.name,
      different,
      cells,
    });
  }

  result.sort(
    (left, right) =>
      left.section.localeCompare(right.section) || left.name.localeCompare(right.name),
  );
  return result;
}

export function buildComparison(
  products: ProductRecord[],
  specifications: SpecificationRecord[],
): ComparisonResult {
  const comparisonProducts: ComparisonProduct[] = products.map((product) => {
    const price = normalizeMoney(product.price);
    const shipping = normalizeMoney(product.shipping);
    let total: ComparisonMoney | null = null;
    let totalUnavailableReason: TotalUnavailableReason | null = null;
    if (!price) {
      totalUnavailableReason = 'missing-price';
    } else if (!shipping) {
      totalUnavailableReason = 'missing-shipping';
    } else if (price.currency !== shipping.currency) {
      totalUnavailableReason = 'currency-mismatch';
    } else {
      const amount = addDecimalStrings(price.amount, shipping.amount);
      if (amount === null) {
        totalUnavailableReason = 'invalid-amount';
      } else {
        total = { amount, currency: price.currency };
      }
    }
    return {
      product,
      price,
      shipping,
      total,
      totalUnavailableReason,
      rating: buildComparisonRating(product),
    };
  });

  const price = buildMetricComparison('price', comparisonProducts);
  const shipping = buildMetricComparison('shipping', comparisonProducts);
  const total = buildMetricComparison('total', comparisonProducts);
  const rating = buildRatingAggregate(comparisonProducts);
  const specRows = buildSpecRows(products, specifications);
  const disclosures = [
    'Comparison uses only locally stored records and original currencies; no currency conversion is applied.',
    'Totals are calculated only when both price and shipping are present in the same original currency.',
    rating.disclosure,
    rating.overlapDisclosure,
  ];

  return {
    products: comparisonProducts,
    price,
    shipping,
    total,
    rating,
    specRows,
    disclosures,
  };
}

export function getLinkedProductIds(
  links: ProductLinkRecord[],
  productId: string,
): string[] {
  const ids = new Set<string>();
  for (const link of links) {
    if (link.productIdA === productId) ids.add(link.productIdB);
    else if (link.productIdB === productId) ids.add(link.productIdA);
  }
  return Array.from(ids).sort();
}
