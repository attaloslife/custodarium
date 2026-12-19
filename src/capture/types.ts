export interface ExtractedImageCandidate {
  url: string;
  alt: string;
  source: string;
}

export interface ExtractedDocumentCandidate {
  url: string;
  label: string;
  source: string;
}

export interface ExtractedSpecification {
  section: string;
  name: string;
  value: string;
  unit?: string;
}

export interface ExtractedCandidate {
  sourceUrl: string;
  canonicalUrl: string;
  pageTitle: string;
  retailer: string;
  name: string;
  description: string;
  brand: string;
  manufacturer: string;
  model: string;
  partNumber: string;
  sku: string;
  retailerProductId: string;
  retailerVariantId: string;
  identifiers: Record<string, string>;
  priceAmount: string;
  priceCurrency: string;
  shippingAmount: string;
  shippingCurrency: string;
  seller: string;
  availability: string;
  ratingValue: string;
  ratingScale: string;
  ratingCount: string;
  reviewCount: string;
  selectedVariation: Record<string, string>;
  images: ExtractedImageCandidate[];
  documents: ExtractedDocumentCandidate[];
  specifications: ExtractedSpecification[];
  sources: Record<string, string>;
  language: string;
}

export function createEmptyCandidate(pageUrl = '', pageTitle = ''): ExtractedCandidate {
  let sourceUrl = '';
  let retailer = '';
  let canonicalUrl = '';
  try {
    const url = new URL(pageUrl);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      sourceUrl = url.href;
      retailer = url.hostname.toLowerCase().replace(/^www\./, '');
      canonicalUrl = `${url.origin}${url.pathname}`;
    }
  } catch {
    // Empty/invalid URL leaves fields blank for manual entry.
  }

  return {
    sourceUrl,
    canonicalUrl,
    pageTitle: pageTitle.slice(0, 500),
    retailer,
    name: '',
    description: '',
    brand: '',
    manufacturer: '',
    model: '',
    partNumber: '',
    sku: '',
    retailerProductId: '',
    retailerVariantId: '',
    identifiers: {},
    priceAmount: '',
    priceCurrency: '',
    shippingAmount: '',
    shippingCurrency: '',
    seller: '',
    availability: '',
    ratingValue: '',
    ratingScale: '',
    ratingCount: '',
    reviewCount: '',
    selectedVariation: {},
    images: [],
    documents: [],
    specifications: [],
    sources: {},
    language: '',
  };
}
