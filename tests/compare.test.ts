import { describe, expect, it } from 'vitest';
import type { ProductLinkRecord, ProductRecord, SpecificationRecord } from '../src/database';
import {
  addDecimalStrings,
  buildComparison,
  compareDecimalStrings,
  getLinkedProductIds,
  normalizeRatingToFive,
} from '../src/dashboard/compare';

function product(overrides: Partial<ProductRecord> = {}): ProductRecord {
  const now = '2026-12-26T10:00:00.000Z';
  return {
    id: 'product',
    name: 'Product',
    retailer: 'example.test',
    sourceUrl: 'https://example.test/p/1',
    status: 'active',
    favourite: false,
    favouriteKey: 0,
    archived: false,
    archivedKey: 0,
    capturedAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function spec(
  id: string,
  productId: string,
  section: string,
  name: string,
  value: string,
  unit?: string,
): SpecificationRecord {
  return {
    id,
    productId,
    section,
    name,
    value,
    ...(unit ? { unit } : {}),
    displayOrder: 0,
  };
}

describe('comparison decimal arithmetic', () => {
  it('adds and compares decimal strings without floating-point drift', () => {
    expect(addDecimalStrings('0.1', '0.2')).toBe('0.3');
    expect(addDecimalStrings('129.90', '5.99')).toBe('135.89');
    expect(addDecimalStrings('10', '2.5')).toBe('12.5');
    expect(addDecimalStrings('10.00', '5.50')).toBe('15.50');
    expect(addDecimalStrings('not-a-number', '1')).toBeNull();
    expect(addDecimalStrings('1.2.3', '1')).toBeNull();

    expect(compareDecimalStrings('129.90', '129.9')).toBe(0);
    expect(compareDecimalStrings('5.99', '12.00')).toBe(-1);
    expect(compareDecimalStrings('12.00', '5.99')).toBe(1);
    expect(compareDecimalStrings('bad', '1')).toBeNull();
  });

  it('normalizes ratings to a five-star scale and rejects invalid values', () => {
    expect(normalizeRatingToFive('4.5', 5)).toEqual({ numeric: 4.5, display: '4.5' });
    expect(normalizeRatingToFive('8.6', 10)).toEqual({ numeric: 4.3, display: '4.3' });
    expect(normalizeRatingToFive('86', 100)).toEqual({ numeric: 4.3, display: '4.3' });
    expect(normalizeRatingToFive('6', 5)).toBeNull();
    expect(normalizeRatingToFive('4', 0)).toBeNull();
    expect(normalizeRatingToFive('not-a-rating', 5)).toBeNull();
  });
});

describe('comparison pricing and shipping', () => {
  it('compares price, shipping and totals within one original currency', () => {
    const first = product({
      id: 'p1',
      name: 'Drill A',
      price: { amount: '129.90', currency: 'EUR' },
      shipping: { amount: '5.99', currency: 'EUR' },
    });
    const second = product({
      id: 'p2',
      name: 'Drill B',
      price: { amount: '149.90', currency: 'EUR' },
      shipping: { amount: '0.00', currency: 'EUR' },
    });
    const third = product({
      id: 'p3',
      name: 'Drill C',
      price: { amount: '100.00', currency: 'EUR' },
      shipping: { amount: '10.00', currency: 'EUR' },
    });

    const comparison = buildComparison([first, second, third], []);
    expect(comparison.products.map((entry) => entry.total)).toEqual([
      { amount: '135.89', currency: 'EUR' },
      { amount: '149.90', currency: 'EUR' },
      { amount: '110.00', currency: 'EUR' },
    ]);
    expect(comparison.price.status).toBe('comparable');
    expect(comparison.price.currency).toBe('EUR');
    expect(comparison.price.lowestProductIds).toEqual(['p3']);
    expect(comparison.price.highestProductIds).toEqual(['p2']);
    expect(comparison.shipping.status).toBe('comparable');
    expect(comparison.shipping.lowestProductIds).toEqual(['p2']);
    expect(comparison.shipping.highestProductIds).toEqual(['p3']);
    expect(comparison.total.status).toBe('comparable');
    expect(comparison.total.lowestProductIds).toEqual(['p3']);
    expect(comparison.total.highestProductIds).toEqual(['p2']);
    expect(comparison.total.message).toContain('EUR');
    expect(comparison.total.message).toContain('no currency conversion');
  });

  it('does not convert currencies or invent totals from missing or mismatched shipping', () => {
    const mismatchedShipping = product({
      id: 'p1',
      name: 'Drill A',
      price: { amount: '100.00', currency: 'EUR' },
      shipping: { amount: '5.00', currency: 'USD' },
    });
    const complete = product({
      id: 'p2',
      name: 'Drill B',
      price: { amount: '90.00', currency: 'EUR' },
      shipping: { amount: '4.00', currency: 'EUR' },
    });

    const comparison = buildComparison([mismatchedShipping, complete], []);
    expect(comparison.products[0]?.total).toBeNull();
    expect(comparison.products[0]?.totalUnavailableReason).toBe('currency-mismatch');
    expect(comparison.products[1]?.total).toEqual({ amount: '94.00', currency: 'EUR' });
    expect(comparison.price.status).toBe('comparable');
    expect(comparison.price.lowestProductIds).toEqual(['p2']);
    expect(comparison.shipping.status).toBe('currency-mismatch');
    expect(comparison.shipping.lowestProductIds).toEqual([]);
    expect(comparison.total.status).toBe('missing-data');
    expect(comparison.total.lowestProductIds).toEqual([]);

    const missingShipping = product({
      id: 'p3',
      name: 'Drill C',
      price: { amount: '80.00', currency: 'EUR' },
    });
    const missingPrice = product({
      id: 'p4',
      name: 'Drill D',
      shipping: { amount: '3.00', currency: 'EUR' },
    });
    const missingComparison = buildComparison([missingShipping, missingPrice], []);
    expect(missingComparison.products[0]?.total).toBeNull();
    expect(missingComparison.products[0]?.totalUnavailableReason).toBe('missing-shipping');
    expect(missingComparison.products[1]?.total).toBeNull();
    expect(missingComparison.products[1]?.totalUnavailableReason).toBe('missing-price');
    expect(missingComparison.price.status).toBe('missing-data');
    expect(missingComparison.shipping.status).toBe('missing-data');
    expect(missingComparison.total.status).toBe('missing-data');
  });

  it('refuses to rank prices across different original currencies', () => {
    const euros = product({
      id: 'p1',
      name: 'Drill A',
      price: { amount: '100.00', currency: 'EUR' },
      shipping: { amount: '0.00', currency: 'EUR' },
    });
    const dollars = product({
      id: 'p2',
      name: 'Drill B',
      price: { amount: '90.00', currency: 'USD' },
      shipping: { amount: '0.00', currency: 'USD' },
    });

    const comparison = buildComparison([euros, dollars], []);
    expect(comparison.price.status).toBe('currency-mismatch');
    expect(comparison.price.lowestProductIds).toEqual([]);
    expect(comparison.price.highestProductIds).toEqual([]);
    expect(comparison.price.message).toContain('EUR');
    expect(comparison.price.message).toContain('USD');
    expect(comparison.total.status).toBe('currency-mismatch');
  });
});

describe('comparison ratings', () => {
  it('normalizes scales and weights only by valid positive rating counts', () => {
    const products = [
      product({
        id: 'p1',
        name: 'Drill A',
        retailer: 'amazon.de',
        rating: { value: '4.5', scale: 5, source: 'amazon' },
        ratingCount: 100,
        reviewCount: 10,
      }),
      product({
        id: 'p2',
        name: 'Drill B',
        retailer: 'ebay.de',
        rating: { value: '8', scale: 10, source: 'ebay' },
        ratingCount: 300,
        reviewCount: 5,
      }),
      product({
        id: 'p3',
        name: 'Drill C',
        retailer: 'shop.example',
        rating: { value: '86', scale: 100 },
        ratingCount: 100,
      }),
    ];

    const comparison = buildComparison(products, []);
    expect(comparison.products.map((entry) => entry.rating.normalizedDisplay)).toEqual([
      '4.5',
      '4',
      '4.3',
    ]);
    expect(comparison.products.map((entry) => entry.rating.weighted)).toEqual([true, true, true]);
    expect(comparison.rating.weightedAverage).toBeCloseTo(4.16, 10);
    expect(comparison.rating.weightedAverageDisplay).toBe('4.16');
    expect(comparison.rating.totalWeight).toBe(500);
    expect(comparison.rating.includedProductIds).toEqual(['p1', 'p2', 'p3']);
    expect(comparison.rating.excluded).toEqual([]);
    expect(comparison.rating.sources.map((source) => source.source)).toEqual([
      'amazon',
      'ebay',
      'shop.example',
    ]);
    expect(comparison.rating.disclosure).toContain('500 total ratings');
    expect(comparison.rating.disclosure).toContain('normalized to 5 stars');
  });

  it('excludes missing, zero, invalid and review-only populations and discloses why', () => {
    const products = [
      product({
        id: 'p1',
        name: 'Weighted',
        rating: { value: '4', scale: 5 },
        ratingCount: 10,
      }),
      product({
        id: 'p2',
        name: 'Reviews only',
        rating: { value: '5', scale: 5 },
        reviewCount: 999,
      }),
      product({
        id: 'p3',
        name: 'Zero count',
        rating: { value: '5', scale: 5 },
        ratingCount: 0,
      }),
      product({
        id: 'p4',
        name: 'Invalid count',
        rating: { value: '5', scale: 5 },
        ratingCount: 1.5,
      }),
      product({
        id: 'p5',
        name: 'No rating',
        ratingCount: 50,
      }),
      product({
        id: 'p6',
        name: 'Out of scale',
        rating: { value: '12', scale: 10 },
        ratingCount: 100,
      }),
      product({
        id: 'p7',
        name: 'Zero scale',
        rating: { value: '4', scale: 0 },
        ratingCount: 100,
      }),
    ];

    const comparison = buildComparison(products, []);
    expect(comparison.rating.weightedAverage).toBe(4);
    expect(comparison.rating.weightedAverageDisplay).toBe('4');
    expect(comparison.rating.totalWeight).toBe(10);
    expect(comparison.rating.includedProductIds).toEqual(['p1']);
    expect(comparison.rating.excluded.map((entry) => [entry.productId, entry.reason])).toEqual([
      ['p2', 'missing-rating-count'],
      ['p3', 'zero-rating-count'],
      ['p4', 'invalid-rating-count'],
      ['p5', 'missing-rating'],
      ['p6', 'invalid-rating'],
      ['p7', 'invalid-rating'],
    ]);
    expect(comparison.rating.disclosure).toContain('1 of 7 compared products');
    expect(comparison.rating.disclosure).toContain('excluded from the weighting');
    const reviewsOnlySource = comparison.rating.sources.find((entry) => entry.productId === 'p2');
    expect(reviewsOnlySource?.weighted).toBe(false);
    expect(reviewsOnlySource?.count).toBe(0);
    expect(comparison.products[1]?.rating.reviewCount).toBe(999);
    expect(comparison.products[1]?.rating.weight).toBeNull();

    const noUsable = buildComparison(
      [
        product({ id: 'a', name: 'A', rating: { value: '4', scale: 5 } }),
        product({ id: 'b', name: 'B' }),
      ],
      [],
    );
    expect(noUsable.rating.weightedAverage).toBeNull();
    expect(noUsable.rating.weightedAverageDisplay).toBeNull();
    expect(noUsable.rating.totalWeight).toBe(0);
    expect(noUsable.rating.disclosure).toContain('no combined rating is calculated');
  });

  it('discloses potential overlap without merging the independent records', () => {
    const products = [
      product({
        id: 'p1',
        name: 'Drill A',
        retailer: 'amazon.de',
        seller: 'Acme',
        sourceUrl: 'https://amazon.de/dp/1',
        rating: { value: '4.5', scale: 5, source: 'amazon' },
        ratingCount: 100,
      }),
      product({
        id: 'p2',
        name: 'Drill B',
        retailer: 'amazon.de',
        seller: 'Acme',
        sourceUrl: 'https://amazon.de/dp/1',
        rating: { value: '4.5', scale: 5, source: 'amazon' },
        ratingCount: 200,
      }),
      product({
        id: 'p3',
        name: 'Drill C',
        retailer: 'shop.example',
        rating: { value: '4', scale: 5, source: 'shop' },
        ratingCount: 50,
      }),
    ];

    const comparison = buildComparison(products, []);
    expect(comparison.products.map((entry) => entry.product.id)).toEqual(['p1', 'p2', 'p3']);
    expect(comparison.rating.overlapWarnings.some((warning) => warning.includes('same retailer'))).toBe(
      true,
    );
    expect(comparison.rating.overlapWarnings.some((warning) => warning.includes('same seller'))).toBe(
      true,
    );
    expect(comparison.rating.overlapWarnings.some((warning) => warning.includes('same source URL'))).toBe(
      true,
    );
    expect(
      comparison.rating.overlapWarnings.some((warning) => warning.includes('same rating source')),
    ).toBe(true);
    expect(comparison.rating.overlapDisclosure).toContain('may double-count');
    expect(comparison.rating.overlapDisclosure).toContain('Seller feedback is never included');
  });
});

describe('comparison specifications', () => {
  it('matches specifications case-insensitively and highlights differences and missing values', () => {
    const products = [
      product({ id: 'p1', name: 'Drill A' }),
      product({ id: 'p2', name: 'Drill B' }),
      product({ id: 'p3', name: 'Drill C' }),
    ];
    const specifications = [
      spec('s1', 'p1', 'Battery', 'Voltage', '18', 'V'),
      spec('s2', 'p2', 'battery', 'VOLTAGE', '20', 'V'),
      spec('s3', 'p3', 'Battery', 'Voltage', '18', 'V'),
      spec('s4', 'p1', 'Weight', 'Weight', '1.5', 'kg'),
      spec('s5', 'p2', 'Weight', 'Weight', '1.5', 'KG'),
      spec('s6', 'p3', 'Weight', 'Weight', '1.5', 'kg'),
      spec('s7', 'p1', 'Motor', 'Type', 'Brushless'),
      spec('s8', 'p3', 'Motor', 'Type', 'Brushless'),
      spec('s9', 'p1', 'General', 'Colour', 'Red'),
      spec('s10', 'p1', 'General', 'Colour', 'Blue'),
      spec('s11', 'p2', 'General', 'Colour', 'Green'),
      spec('s12', 'p2', 'General', 'Colour', 'Green'),
      spec(
        's13',
        'p1',
        'Additional details',
        'Customer Reviews',
        '4.8 out of 5 stars var dpAcrHasRegisteredArcLinkClickAction; P.when("A").execute(function() {});',
      ),
    ];

    const comparison = buildComparison(products, specifications);
    const voltage = comparison.specRows.find(
      (row) => row.section.toLowerCase() === 'battery' && row.name.toLowerCase() === 'voltage',
    );
    expect(voltage?.different).toBe(true);
    expect(voltage?.cells.map((cell) => cell.value)).toEqual(['18 V', '20 V', '18 V']);
    expect(voltage?.cells.map((cell) => cell.isDifferent)).toEqual([false, true, false]);

    const weight = comparison.specRows.find((row) => row.name.toLowerCase() === 'weight');
    expect(weight?.different).toBe(false);
    expect(weight?.cells.map((cell) => cell.isDifferent)).toEqual([false, false, false]);

    const motor = comparison.specRows.find((row) => row.section === 'Motor');
    expect(motor?.different).toBe(true);
    expect(motor?.cells.map((cell) => cell.isMissing)).toEqual([false, true, false]);
    expect(motor?.cells.map((cell) => cell.isDifferent)).toEqual([false, true, false]);

    const colour = comparison.specRows.find((row) => row.section === 'General');
    expect(colour?.cells[0]?.value).toBe('Red / Blue');
    expect(colour?.cells[1]?.value).toBe('Green');
    expect(colour?.cells[2]?.value).toBeNull();
    expect(colour?.cells.map((cell) => cell.isMissing)).toEqual([false, false, true]);
    expect(
      comparison.specRows.some((row) => row.section === 'Additional details'),
    ).toBe(false);
  });

  it('handles products with no specifications', () => {
    const comparison = buildComparison(
      [product({ id: 'p1', name: 'A' }), product({ id: 'p2', name: 'B' })],
      [],
    );
    expect(comparison.specRows).toEqual([]);
  });
});

describe('linked product helpers', () => {
  it('returns sorted unique direct link neighbours', () => {
    const links: ProductLinkRecord[] = [
      {
        id: 'l1',
        productIdA: 'a',
        productIdB: 'c',
        relationshipType: 'same_product',
        createdAt: '2026-12-26T10:00:00.000Z',
      },
      {
        id: 'l2',
        productIdA: 'a',
        productIdB: 'b',
        relationshipType: 'same_product',
        createdAt: '2026-12-26T10:00:00.000Z',
      },
      {
        id: 'l3',
        productIdA: 'b',
        productIdB: 'c',
        relationshipType: 'same_product',
        createdAt: '2026-12-26T10:00:00.000Z',
      },
    ];
    expect(getLinkedProductIds(links, 'a')).toEqual(['b', 'c']);
    expect(getLinkedProductIds(links, 'b')).toEqual(['a', 'c']);
    expect(getLinkedProductIds(links, 'missing')).toEqual([]);
  });
});
