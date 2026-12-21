import type {
  ExtractedCandidate,
  ExtractedDocumentCandidate,
  ExtractedImageCandidate,
} from '../../capture/types';

/**
 * Universal page extraction for user-initiated capture.
 *
 * IMPORTANT: This function is injected with chrome.scripting.executeScript({ func }) and
 * also called directly on a parsed DOMParser document for background bulk enrichment, so it
 * must remain completely self-contained: no module-scope helpers, constants or imported
 * runtime values. It only reads the supplied/current document/location and returns
 * serialisable data.
 * Priority: JSON-LD → Microdata → Open Graph/meta → visible DOM → manual fallback.
 */
export function extractPageProduct(
  providedDocument?: Document,
  providedPageUrl?: string,
): ExtractedCandidate {
  const rootDocument: Document = providedDocument ?? document;
  const pageUrl: string = providedPageUrl ?? location.href;
  const MAX_URL_LENGTH = 2048;
  const MAX_TEXT_LENGTH = 5000;
  const MAX_NAME_LENGTH = 600;
  const MAX_IMAGES = 30;
  const MAX_DOCUMENTS = 30;
  const MAX_JSON_LD_BYTES = 512 * 1024;
  const VARIANT_PARAM_PATTERN =
    /(variant|variation|option|sku|color|colour|size|style|finish|material|model|capacity|length|width|pattern|flavor|flavour|configuration|edition|version|pack)/i;
  const VARIANT_ID_PARAM_PATTERN = /^(variant|variation|variant_?id|variation_?id|sku|pid)$/i;
  const TRACKING_PARAM_PATTERN = /^(utm_.*|fbclid|gclid|msclkid|mc_cid|mc_eid)$/i;
  const VIDEO_PATTERN = /\.(mp4|webm|mov|m4v|avi|mkv|wmv|flv)(?:$|[?#])/i;
  const DOCUMENT_PATTERN =
    /\.(pdf|docx?|xlsx?|pptx?|csv|txt|rtf|step|stp|iges|igs|dwg|dxf|stl|3mf)(?:$|[?#])/i;
  const DOCUMENT_LABEL_PATTERN =
    /\b(datasheet|data sheet|manual|specification|spec sheet|drawing|user guide|installation|pdf)\b/i;
  const IMAGE_NOISE_PATTERN = /\b(logo|icon|sprite|avatar|placeholder|badge|pixel|spacer)\b/i;
  const IMAGE_PROMO_PATTERN =
    /\b(promo|promotion|banner|deal|deals|gift|gifts|campaign|advert|advertising|sponsor|sponsored|newsletter|cookie|voucher|coupon|hero)\b/i;
  const VARIATION_CONTROL_EXCLUDE_PATTERN =
    /\b(font|text edge|subtitle|caption|player|search|sort|currency|country|shipping|zoom)\b/i;
  const IDENTIFIER_PATTERN = /^(gtin\d*|ean\d*|upc|isbn\d*|productID)$/i;

  const result: ExtractedCandidate = {
    sourceUrl: '',
    canonicalUrl: '',
    pageTitle: '',
    retailer: '',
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

  const imageUrls = new Set<string>();
  const documentUrls = new Set<string>();
  const sources: Record<string, string> = {};

  const clean = (value: unknown, maxLength = MAX_TEXT_LENGTH): string => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      value = String(value);
    }
    if (typeof value !== 'string') return '';
    return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
  };

  const stripHtml = (value: unknown): string => {
    const text = typeof value === 'string' ? value : '';
    if (!text) return '';
    return clean(
      text
        .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#0?39;/gi, "'"),
    );
  };

  const resolveUrl = (value: unknown): string => {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim();
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('javascript:')) return '';
    try {
      const url = new URL(trimmed, pageUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      if (url.username || url.password) return '';
      return url.href.slice(0, MAX_URL_LENGTH);
    } catch {
      return '';
    }
  };

  const isVideoUrl = (url: string): boolean => VIDEO_PATTERN.test(url);

  const resolveImageUrl = (value: unknown): string => {
    const resolved = resolveUrl(value);
    if (!resolved || isVideoUrl(resolved)) return '';
    if (/\.svg(?:$|[?#])/i.test(resolved)) return '';
    return resolved;
  };

  const assignField = (
    key: Exclude<keyof ExtractedCandidate, 'images' | 'documents' | 'specifications' | 'sources' | 'identifiers' | 'selectedVariation'>,
    value: unknown,
    source: string,
    maxLength = MAX_TEXT_LENGTH,
  ): void => {
    const text = clean(value, maxLength);
    if (!text || result[key]) return;
    result[key] = text;
    sources[key] = source;
  };

  const addImage = (value: unknown, source: string, alt = ''): void => {
    const url = resolveImageUrl(value);
    if (!url || imageUrls.has(url) || result.images.length >= MAX_IMAGES) return;
    imageUrls.add(url);
    const image: ExtractedImageCandidate = { url, alt: clean(alt, 300), source };
    result.images.push(image);
  };

  const addDocument = (value: unknown, label: string, source: string): void => {
    const url = resolveUrl(value);
    if (!url || isVideoUrl(url) || documentUrls.has(url)) return;
    if (result.documents.length >= MAX_DOCUMENTS) return;
    documentUrls.add(url);
    const document: ExtractedDocumentCandidate = {
      url,
      label: clean(label, 300) || url.split('/').pop()?.split('?')[0]?.slice(0, 200) || 'Document',
      source,
    };
    result.documents.push(document);
  };

  const asString = (value: unknown): string => {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return typeof value === 'string' ? clean(value, MAX_TEXT_LENGTH) : '';
  };

  const nameOf = (value: unknown): string => {
    if (typeof value === 'string') return clean(value, 300);
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      return clean(record.name ?? record['@value'] ?? '', 300);
    }
    return '';
  };

  const normalizePriceAmount = (value: unknown): string => {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (typeof value !== 'string') return '';
    const match = value.replace(/,/g, '.').match(/\d+(?:\.\d+)?/);
    return match ? match[0] : '';
  };

  const normalizeCurrency = (value: unknown): string => {
    const code = clean(value, 10).toUpperCase();
    return /^[A-Z]{3}$/.test(code) ? code : '';
  };

  const normalizeAvailability = (value: unknown): string => {
    const text = clean(value, 100)
      .replace(/^https?:\/\/schema\.org\//i, '')
      .toLowerCase();
    return text.slice(0, 60);
  };

  const normalizeInteger = (value: unknown): string => {
    const number = typeof value === 'number' ? value : Number(clean(value, 30));
    return Number.isInteger(number) && number >= 0 ? String(number) : '';
  };

  // 1. Selected variation attributes from URL and visible form controls.
  const selectedVariation: Record<string, string> = {};
  const variantQueryParams: Array<[string, string]> = [];
  let variantIdFromUrl = '';
  const hasVariationKey = (key: string): boolean =>
    Object.keys(selectedVariation).some(
      (existing) => existing.toLowerCase() === key.toLowerCase(),
    );
  try {
    const searchParams = new URL(pageUrl).searchParams;
    let paramCount = 0;
    for (const [key, value] of searchParams) {
      if (paramCount >= 20) break;
      const cleanedValue = clean(value, 200);
      if (!cleanedValue || !VARIANT_PARAM_PATTERN.test(key)) continue;
      if (hasVariationKey(key)) continue;
      selectedVariation[key] = cleanedValue;
      variantQueryParams.push([key, cleanedValue]);
      if (!variantIdFromUrl && VARIANT_ID_PARAM_PATTERN.test(key)) {
        variantIdFromUrl = cleanedValue;
      }
      paramCount += 1;
    }
  } catch {
    // Malformed URL.
  }

  const labelForId = (id: string): Element | null => {
    for (const label of Array.from(rootDocument.querySelectorAll('label')).slice(0, 200)) {
      if (label.getAttribute('for') === id) return label;
    }
    return null;
  };

  const controlLabel = (element: Element): string => {
    const aria = element.getAttribute('aria-label');
    if (aria) return clean(aria, 120);
    const id = element.getAttribute('id');
    if (id) {
      const labelled = labelForId(id);
      if (labelled) return clean(labelled.textContent, 120);
    }
    const name = element.getAttribute('name');
    if (name) return clean(name.replace(/[_-]+/g, ' '), 120);
    const wrapper = element.closest('label, fieldset');
    if (wrapper) {
      const legend = wrapper.querySelector('legend');
      if (legend) return clean(legend.textContent, 120);
      const text = wrapper.querySelector('label');
      if (text && text !== element) return clean(text.textContent, 120);
    }
    return clean(element.getAttribute('title') ?? '', 120);
  };

  let selectCount = 0;
  for (const select of Array.from(rootDocument.querySelectorAll('select'))) {
    if (selectCount >= 50) break;
    selectCount += 1;
    const label = controlLabel(select);
    if (typeof select.checkVisibility === 'function' && !select.checkVisibility()) continue;
    const name = select.getAttribute('name') ?? '';
    const descriptor = `${label} ${name} ${select.id}`.trim();
    if (
      !descriptor ||
      !VARIANT_PARAM_PATTERN.test(descriptor) ||
      VARIATION_CONTROL_EXCLUDE_PATTERN.test(descriptor)
    ) {
      continue;
    }
    const selected = select.selectedOptions[0];
    if (!selected) continue;
    const value = clean(selected.textContent, 120) || clean(selected.value, 120);
    if (!value) continue;
    const key = label || name || 'Option';
    if (!hasVariationKey(key)) {
      selectedVariation[key] = value;
    }
  }

  let radioCount = 0;
  for (const input of Array.from(
    rootDocument.querySelectorAll('input[type="radio"]:checked, input[type="checkbox"]:checked'),
  )) {
    if (radioCount >= 100) break;
    radioCount += 1;
    if (typeof input.checkVisibility === 'function' && !input.checkVisibility()) continue;
    const name = input.getAttribute('name') ?? '';
    const id = input.getAttribute('id');
    let value = '';
    if (id) {
      const label = labelForId(id);
      if (label) value = clean(label.textContent, 120);
    }
    if (!value) {
      const wrapper = input.closest('label');
      value = clean(wrapper?.textContent ?? '', 120);
    }
    if (!value) value = clean(input.getAttribute('value') ?? '', 120);
    if (!value) continue;
    const groupLabel = clean(
      input.closest('fieldset')?.querySelector('legend')?.textContent ??
        input.getAttribute('aria-label') ??
        name,
      120,
    );
    const descriptor = `${groupLabel} ${name}`.trim();
    if (
      !descriptor ||
      !VARIANT_PARAM_PATTERN.test(descriptor) ||
      VARIATION_CONTROL_EXCLUDE_PATTERN.test(descriptor)
    ) {
      continue;
    }
    const key = groupLabel || name || 'Option';
    if (!hasVariationKey(key)) {
      selectedVariation[key] = value;
    }
  }

  for (const [key, value] of Object.entries(selectedVariation).slice(0, 20)) {
    result.selectedVariation[key] = value;
  }
  if (Object.keys(result.selectedVariation).length > 0) {
    sources.selectedVariation = 'visible-dom';
  }
  result.retailerVariantId = variantIdFromUrl;

  // 2. URL, page context and canonical URL preserving variant parameters.
  const sourceUrl = resolveUrl(pageUrl);
  result.sourceUrl = sourceUrl || pageUrl.slice(0, MAX_URL_LENGTH);
  try {
    const page = new URL(pageUrl);
    result.retailer = page.hostname.toLowerCase().replace(/^www\./, '').slice(0, 200);
    result.language = clean(rootDocument.documentElement.lang, 20).toLowerCase();
  } catch {
    // Keep blanks for manual capture.
  }
  result.pageTitle = clean(rootDocument.title, 500);

  const canonicalElement = rootDocument.querySelector('link[rel="canonical"]');
  let canonicalUrl = resolveUrl(canonicalElement?.getAttribute('href') ?? '');
  if (canonicalUrl) {
    try {
      const canonical = new URL(canonicalUrl);
      for (const [key, value] of variantQueryParams) {
        if (!canonical.searchParams.has(key)) canonical.searchParams.set(key, value);
      }
      canonicalUrl = canonical.href.slice(0, MAX_URL_LENGTH);
    } catch {
      // Use the resolved canonical URL as-is.
    }
  } else {
    try {
      const normalized = new URL(pageUrl);
      normalized.hash = '';
      for (const key of Array.from(normalized.searchParams.keys())) {
        if (TRACKING_PARAM_PATTERN.test(key)) normalized.searchParams.delete(key);
      }
      canonicalUrl = normalized.href.slice(0, MAX_URL_LENGTH);
    } catch {
      canonicalUrl = '';
    }
  }
  result.canonicalUrl = canonicalUrl;

  // 3. JSON-LD Product (highest structured-data priority).
  let bestProduct: Record<string, unknown> | null = null;
  let bestScore = -1;
  const productTypeMatches = (type: unknown): boolean => {
    const values = Array.isArray(type) ? type : [type];
    return values.some((value) => {
      if (typeof value !== 'string') return false;
      const lower = value.toLowerCase();
      return lower === 'product' || lower.endsWith('/product') || lower.endsWith('#product');
    });
  };
  const collectProducts = (
    value: unknown,
    depth: number,
    output: Record<string, unknown>[],
  ): void => {
    if (depth > 8 || output.length >= 50 || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 100)) collectProducts(item, depth + 1, output);
      return;
    }
    const node = value as Record<string, unknown>;
    if (productTypeMatches(node['@type'])) output.push(node);
    if (node['@graph']) collectProducts(node['@graph'], depth + 1, output);
  };

  let scriptCount = 0;
  for (const script of Array.from(
    rootDocument.querySelectorAll('script[type="application/ld+json"]'),
  )) {
    if (scriptCount >= 40) break;
    scriptCount += 1;
    const text = script.textContent ?? '';
    if (!text.trim() || text.length > MAX_JSON_LD_BYTES) continue;
    try {
      const parsed: unknown = JSON.parse(text);
      const candidates: Record<string, unknown>[] = [];
      collectProducts(parsed, 0, candidates);
      for (const candidate of candidates) {
        const score =
          (candidate.name ? 2 : 0) +
          (candidate.offers ? 2 : 0) +
          (candidate.image ? 1 : 0) +
          (candidate.sku || candidate.productID ? 1 : 0);
        if (score > bestScore) {
          bestScore = score;
          bestProduct = candidate;
        }
      }
    } catch {
      // Ignore malformed JSON-LD; continue with lower-priority sources.
    }
  }

  const applyOffer = (offerValue: unknown, source: string): void => {
    if (!offerValue || typeof offerValue !== 'object') return;
    const offers = Array.isArray(offerValue) ? offerValue : [offerValue];
    const flatOffers: Record<string, unknown>[] = [];
    for (const entry of offers.slice(0, 100)) {
      if (!entry || typeof entry !== 'object') continue;
      const offer = entry as Record<string, unknown>;
      flatOffers.push(offer);
      if (Array.isArray(offer.offers)) {
        for (const child of offer.offers.slice(0, 100)) {
          if (child && typeof child === 'object') flatOffers.push(child as Record<string, unknown>);
        }
      }
    }
    if (flatOffers.length === 0) return;

    const desiredValues = Object.values(selectedVariation)
      .filter((value) => value.length >= 2)
      .map((value) => value.toLowerCase());
    let chosen = flatOffers.find((offer) => {
      if (desiredValues.length === 0) return false;
      const haystack = [
        offer.sku,
        offer.name,
        offer.url,
        offer.gtin,
        offer.itemOffered ? JSON.stringify(offer.itemOffered) : '',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return desiredValues.some((value) => haystack.includes(value));
    });
    if (!chosen) chosen = flatOffers[0];
    if (!chosen) return;

    const amount =
      normalizePriceAmount(chosen.price) ||
      normalizePriceAmount(chosen.lowPrice) ||
      normalizePriceAmount(chosen.highPrice);
    if (amount) assignField('priceAmount', amount, source, 40);
    const currency =
      normalizeCurrency(chosen.priceCurrency) ||
      normalizeCurrency(chosen.currency) ||
      normalizeCurrency(chosen.priceSpecification && (chosen.priceSpecification as Record<string, unknown>).priceCurrency);
    if (currency) assignField('priceCurrency', currency, source, 10);
    const availability = normalizeAvailability(chosen.availability);
    if (availability) assignField('availability', availability, source, 60);
    const seller = nameOf(chosen.seller) || clean(chosen.seller, 200);
    if (seller) assignField('seller', seller, source, 300);

    const shipping = chosen.shippingDetails;
    if (shipping && typeof shipping === 'object') {
      const details = Array.isArray(shipping) ? shipping[0] : shipping;
      if (details && typeof details === 'object') {
        const detailsRecord = details as Record<string, unknown>;
        const rate = detailsRecord.shippingRate as Record<string, unknown> | undefined;
        if (rate) {
          const shippingAmount = normalizePriceAmount(rate.value);
          const shippingCurrency = normalizeCurrency(rate.currency);
          if (shippingAmount) assignField('shippingAmount', shippingAmount, source, 40);
          if (shippingCurrency) assignField('shippingCurrency', shippingCurrency, source, 10);
        }
      }
    }
  };

  if (bestProduct) {
    const product = bestProduct as Record<string, unknown>;
    assignField('name', product.name, 'json-ld', MAX_NAME_LENGTH);
    assignField('description', stripHtml(product.description), 'json-ld');
    assignField('brand', nameOf(product.brand), 'json-ld', 300);
    assignField('manufacturer', nameOf(product.manufacturer), 'json-ld', 300);
    assignField('model', nameOf(product.model) || asString(product.model), 'json-ld', 200);
    assignField('partNumber', product.mpn, 'json-ld', 200);
    assignField('sku', product.sku, 'json-ld', 200);
    assignField('retailerProductId', product.productID, 'json-ld', 200);

    for (const [key, value] of Object.entries(product)) {
      if (!IDENTIFIER_PATTERN.test(key)) continue;
      const identifier = asString(value);
      if (identifier && Object.keys(result.identifiers).length < 20) {
        result.identifiers[key] = identifier.slice(0, 200);
        sources[`identifiers.${key}`] = 'json-ld';
      }
    }

    const images = Array.isArray(product.image) ? product.image : [product.image];
    for (const image of images.slice(0, 20)) {
      if (typeof image === 'string') addImage(image, 'json-ld');
      else if (image && typeof image === 'object') {
        const record = image as Record<string, unknown>;
        addImage(record.url ?? record.contentUrl, 'json-ld', asString(record.caption ?? record.name));
      }
    }

    if (product.offers) applyOffer(product.offers, 'json-ld');

    const rating = product.aggregateRating;
    if (rating && typeof rating === 'object') {
      const record = rating as Record<string, unknown>;
      const value = asString(record.ratingValue);
      const scale = normalizePriceAmount(record.bestRating);
      if (value && scale) {
        assignField('ratingValue', value, 'json-ld', 40);
        assignField('ratingScale', scale, 'json-ld', 40);
      }
      const ratingCount = normalizeInteger(record.ratingCount);
      if (ratingCount) assignField('ratingCount', ratingCount, 'json-ld', 40);
      const reviewCount = normalizeInteger(record.reviewCount);
      if (reviewCount) assignField('reviewCount', reviewCount, 'json-ld', 40);
    }
  }

  // 4. Microdata Product fallback.
  const microdataRoot = Array.from(rootDocument.querySelectorAll('[itemtype]'))
    .slice(0, 100)
    .find((element) => /schema\.org\/product\b/i.test(element.getAttribute('itemtype') ?? ''));
  if (microdataRoot) {
    const prop = (name: string): Element | null =>
      microdataRoot.querySelector(`[itemprop="${name}"]`);
    const propText = (name: string): string => {
      const element = prop(name);
      if (!element) return '';
      return clean(
        element.getAttribute('content') ??
          element.getAttribute('href') ??
          element.getAttribute('src') ??
          element.textContent,
        1000,
      );
    };
    assignField('name', propText('name'), 'microdata', MAX_NAME_LENGTH);
    assignField('description', propText('description'), 'microdata');
    assignField('brand', propText('brand'), 'microdata', 300);
    assignField('manufacturer', propText('manufacturer'), 'microdata', 300);
    assignField('model', propText('model'), 'microdata', 200);
    assignField('partNumber', propText('mpn'), 'microdata', 200);
    assignField('sku', propText('sku'), 'microdata', 200);
    assignField('priceAmount', propText('price'), 'microdata', 40);
    assignField('priceCurrency', normalizeCurrency(propText('priceCurrency')), 'microdata', 10);
    const availability = normalizeAvailability(propText('availability'));
    if (availability) assignField('availability', availability, 'microdata', 60);
    const ratingValue = propText('ratingValue');
    const bestRating = normalizePriceAmount(propText('bestRating'));
    if (ratingValue && bestRating) {
      assignField('ratingValue', ratingValue, 'microdata', 40);
      assignField('ratingScale', bestRating, 'microdata', 40);
    }
    const ratingCount = normalizeInteger(propText('ratingCount'));
    if (ratingCount) assignField('ratingCount', ratingCount, 'microdata', 40);
    const reviewCount = normalizeInteger(propText('reviewCount'));
    if (reviewCount) assignField('reviewCount', reviewCount, 'microdata', 40);
    for (const image of Array.from(microdataRoot.querySelectorAll('[itemprop="image"]')).slice(0, 20)) {
      addImage(image.getAttribute('src') ?? image.getAttribute('content') ?? image.getAttribute('href'), 'microdata', image.getAttribute('alt') ?? '');
    }
  }

  // 5. Open Graph and standard metadata.
  const metaValues: Record<string, string[]> = {};
  let metaCount = 0;
  for (const meta of Array.from(rootDocument.querySelectorAll('meta'))) {
    if (metaCount >= 150) break;
    metaCount += 1;
    const key = (meta.getAttribute('property') ?? meta.getAttribute('name') ?? '').toLowerCase();
    const content = meta.getAttribute('content');
    if (!key || !content) continue;
    const values = metaValues[key] ?? [];
    if (values.length < 20) values.push(content);
    metaValues[key] = values;
  }
  const firstMeta = (key: string): string => metaValues[key]?.[0] ?? '';

  const ogTitle = firstMeta('og:title') || firstMeta('twitter:title');
  assignField('name', ogTitle, 'open-graph', MAX_NAME_LENGTH);
  assignField('description', firstMeta('og:description') || firstMeta('description'), 'meta');
  assignField('brand', firstMeta('product:brand') || firstMeta('og:brand'), 'meta', 300);
  assignField('priceAmount', normalizePriceAmount(firstMeta('product:price:amount') || firstMeta('og:price:amount') || firstMeta('product:price')), 'open-graph', 40);
  assignField('priceCurrency', normalizeCurrency(firstMeta('product:price:currency') || firstMeta('og:price:currency')), 'open-graph', 10);
  assignField('availability', normalizeAvailability(firstMeta('product:availability') || firstMeta('og:availability')), 'open-graph', 60);

  for (const imageUrl of metaValues['og:image'] ?? []) addImage(imageUrl, 'open-graph');
  for (const imageUrl of metaValues['og:image:url'] ?? []) addImage(imageUrl, 'open-graph');
  for (const imageUrl of metaValues['twitter:image'] ?? []) addImage(imageUrl, 'open-graph');

  // 6. Visible DOM fallback, bounded to avoid excessive traversal.
  const h1 = rootDocument.querySelector('h1');
  assignField('name', clean(h1?.textContent, MAX_NAME_LENGTH), 'visible-dom', MAX_NAME_LENGTH);
  if (!result.name) {
    assignField('name', result.pageTitle, 'page-title', MAX_NAME_LENGTH);
  }
  if (!result.priceAmount) {
    const priceSelectors = [
      '[itemprop="price"]',
      '[data-price]',
      '.price',
      '.product-price',
      '[class*="price" i]',
      '[id*="price" i]',
    ];
    const currencySymbols: Record<string, string> = {
      '€': 'EUR',
      '£': 'GBP',
      '$': 'USD',
      '₺': 'TRY',
      '¥': 'JPY',
    };
    let priceFound = false;
    for (const selector of priceSelectors) {
      if (priceFound) break;
      let elements: Element[] = [];
      try {
        elements = Array.from(rootDocument.querySelectorAll(selector)).slice(0, 20);
      } catch {
        continue;
      }
      for (const element of elements) {
        const raw = clean(
          element.getAttribute('content') ?? element.textContent ?? element.getAttribute('data-price'),
          120,
        );
        if (!raw) continue;
        const match = raw.replace(/,/g, '.').match(/(\d+(?:\.\d{1,2})?)/);
        if (!match) continue;
        const amount = match[1];
        if (!amount) continue;
        assignField('priceAmount', amount, 'visible-dom', 40);
        const symbol = Object.keys(currencySymbols).find((candidate) => raw.includes(candidate));
        if (symbol) assignField('priceCurrency', currencySymbols[symbol], 'visible-dom', 10);
        const currencyCode = raw.match(/\b([A-Z]{3})\b/);
        if (currencyCode?.[1]) assignField('priceCurrency', normalizeCurrency(currencyCode[1]), 'visible-dom', 10);
        priceFound = Boolean(result.priceAmount);
        if (priceFound) break;
      }
    }
  }

  const bestImageSource = (image: Element): string => {
    const dynamic = image.getAttribute('data-a-dynamic-image');
    if (dynamic) {
      try {
        const parsed: unknown = JSON.parse(dynamic);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          let bestUrl = '';
          let bestArea = -1;
          for (const [url, dimensions] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof url !== 'string') continue;
            const dims = Array.isArray(dimensions) ? dimensions : [];
            const area = (Number(dims[0]) || 0) * (Number(dims[1]) || 0);
            if (area > bestArea) {
              bestArea = area;
              bestUrl = url;
            }
          }
          if (bestUrl) return bestUrl;
        }
      } catch {
        // Ignore malformed dynamic image metadata.
      }
    }
    for (const attribute of [
      'data-old-hires',
      'data-zoom-image',
      'data-large-image',
      'data-super-image',
      'data-src',
    ]) {
      const value = image.getAttribute(attribute);
      if (value && !value.startsWith('data:')) return value;
    }
    const htmlImage = image as HTMLImageElement;
    return htmlImage.currentSrc || image.getAttribute('src') || '';
  };

  const prioritizedImages = new Set<Element>();
  const primaryImageSelectors = [
    '#landingImage',
    '#imgBlkFront',
    '#main-image',
    '#main-image-container img',
    '[data-testid="main-image"]',
    '[data-testid*="product-image" i]',
    '[itemprop="image"]',
    'img[data-old-hires]',
    'img[data-zoom-image]',
    'img[data-a-dynamic-image]',
    '[class*="product-gallery" i] img',
    '[class*="product-image" i] img',
    '[class*="main-image" i] img',
    '[id*="main-image" i] img',
    '[class*="gallery" i] img',
  ];
  for (const selector of primaryImageSelectors) {
    if (result.images.length >= MAX_IMAGES) break;
    let elements: Element[] = [];
    try {
      elements = Array.from(rootDocument.querySelectorAll(selector)).slice(0, 20);
    } catch {
      continue;
    }
    for (const image of elements) {
      if (prioritizedImages.has(image)) continue;
      prioritizedImages.add(image);
      const width = Number(image.getAttribute('width') ?? 0);
      const height = Number(image.getAttribute('height') ?? 0);
      if ((width > 0 && width < 120) || (height > 0 && height < 120)) continue;
      const resolved = resolveImageUrl(bestImageSource(image));
      const classText = typeof image.className === 'string' ? image.className : '';
      if (!resolved || IMAGE_NOISE_PATTERN.test(resolved) || IMAGE_NOISE_PATTERN.test(classText)) {
        continue;
      }
      addImage(resolved, 'visible-dom', image.getAttribute('alt') ?? '');
    }
  }

  interface ScoredImage {
    url: string;
    score: number;
    alt: string;
  }
  const scoredImages: ScoredImage[] = [];
  const productTokens = (result.name || result.pageTitle || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 4)
    .slice(0, 8);
  let imageElementCount = 0;
  for (const image of Array.from(rootDocument.querySelectorAll('img'))) {
    if (imageElementCount >= 200 || result.images.length >= MAX_IMAGES) break;
    imageElementCount += 1;
    if (prioritizedImages.has(image)) continue;
    const rawUrl = bestImageSource(image);
    if (!rawUrl) continue;
    const width = Number(image.getAttribute('width') ?? 0);
    const height = Number(image.getAttribute('height') ?? 0);
    if ((width > 0 && width < 150) || (height > 0 && height < 150)) continue;
    const resolved = resolveImageUrl(rawUrl);
    const classText = typeof image.className === 'string' ? image.className : '';
    if (!resolved || IMAGE_NOISE_PATTERN.test(resolved) || IMAGE_NOISE_PATTERN.test(classText)) continue;
    const alt = image.getAttribute('alt') ?? '';
    const contextText = `${alt} ${resolved} ${classText} ${image.id}`;
    let score = 0;
    if (IMAGE_PROMO_PATTERN.test(contextText)) score -= 5;
    const altLower = alt.toLowerCase();
    if (productTokens.some((token) => altLower.includes(token) || resolved.toLowerCase().includes(token))) {
      score += 3;
    }
    if (
      image.closest(
        '[itemtype*="product" i], [class*="product" i], [id*="product" i], [class*="gallery" i], [data-testid*="product" i], main, article',
      )
    ) {
      score += 2;
    }
    if (image.closest('header, nav, footer, aside')) score -= 4;
    if (width >= 400 && height >= 400) score += 1;
    if (width > 0 && height > 0) {
      const ratio = width / height;
      if (ratio > 3 || ratio < 0.2) score -= 2;
    }
    if (
      image.hasAttribute('data-old-hires') ||
      image.hasAttribute('data-zoom-image') ||
      image.hasAttribute('data-a-dynamic-image')
    ) {
      score += 2;
    }
    scoredImages.push({ url: resolved, score, alt });
  }
  scoredImages.sort((left, right) => right.score - left.score);
  for (const entry of scoredImages) {
    if (result.images.length >= MAX_IMAGES) break;
    addImage(entry.url, 'visible-dom', entry.alt);
  }

  let anchorCount = 0;
  for (const anchor of Array.from(rootDocument.querySelectorAll('a[href]'))) {
    if (anchorCount >= 300 || result.documents.length >= MAX_DOCUMENTS) break;
    anchorCount += 1;
    const href = anchor.getAttribute('href') ?? '';
    const resolved = resolveUrl(href);
    if (!resolved || isVideoUrl(resolved)) continue;
    const label = clean(anchor.textContent, 200);
    if (!DOCUMENT_PATTERN.test(resolved) && !DOCUMENT_LABEL_PATTERN.test(label)) continue;
    if (DOCUMENT_LABEL_PATTERN.test(label) || DOCUMENT_PATTERN.test(resolved)) {
      addDocument(resolved, label || anchor.getAttribute('download') || '', 'visible-dom');
    }
  }

  result.sources = sources;
  return result;
}
