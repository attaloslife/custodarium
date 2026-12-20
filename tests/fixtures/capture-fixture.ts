import {
  createEmptyCandidate,
  type ExtractedCandidate,
} from '../../src/capture/types';

export function sampleCandidate(
  overrides: Partial<ExtractedCandidate> = {},
): ExtractedCandidate {
  return {
    ...createEmptyCandidate('https://shop.example.test/p/drill?color=red', 'Drill'),
    name: 'Cordless Drill',
    description: 'Compact drill',
    brand: 'Acme',
    manufacturer: 'Acme Works',
    model: 'D-100',
    partNumber: 'MPN-100',
    sku: 'SKU-100',
    retailerProductId: 'PID-100',
    retailerVariantId: 'red',
    identifiers: { gtin13: '4006381333931' },
    priceAmount: '129.90',
    priceCurrency: 'EUR',
    seller: 'Acme Store',
    availability: 'instock',
    ratingValue: '4.6',
    ratingScale: '5',
    ratingCount: '123',
    reviewCount: '12',
    selectedVariation: { color: 'red' },
    images: [
      { url: 'https://cdn.example.test/img/main.png', alt: 'Main', source: 'json-ld' },
      { url: 'https://cdn2.example.test/img/side.png', alt: 'Side', source: 'open-graph' },
      { url: 'https://cdn.example.test/img/detail.png', alt: 'Detail', source: 'visible-dom' },
    ],
    documents: [
      { url: 'https://docs.example.test/manual.pdf', label: 'Manual', source: 'visible-dom' },
      { url: 'https://docs.example.test/specs.pdf', label: 'Specs', source: 'visible-dom' },
    ],
    specifications: [],
    sources: { name: 'json-ld', primaryImage: 'json-ld' },
    ...overrides,
  };
}
