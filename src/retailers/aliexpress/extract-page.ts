import type { ExtractedCandidate } from '../../capture/types';

/**
 * AliExpress product-page adapter extraction (synthetic-fixture verified baseline).
 *
 * IMPORTANT: Injected with chrome.scripting.executeScript({ func }) and also called
 * directly on a parsed DOMParser document for background bulk enrichment; keep completely
 * self-contained (no module-scope runtime helpers/constants). Read-only; no credentials,
 * no auth/CAPTCHA bypass, no cart mutation, no network calls.
 */
export function extractAliExpressProduct(
  providedDocument?: Document,
  providedPageUrl?: string,
): ExtractedCandidate {
  const rootDocument: Document = providedDocument ?? document;
  const pageUrl: string = providedPageUrl ?? location.href;
  const MAX_TEXT_LENGTH = 5000;
  const MAX_NAME_LENGTH = 600;
  const MAX_IMAGES = 20;
  const MAX_DOCUMENTS = 20;
  const MAX_SPECIFICATIONS = 100;
  const MAX_JSON_LD_BYTES = 512 * 1024;
  const IMAGE_NOISE_PATTERN = /\b(logo|icon|sprite|avatar|placeholder|badge|pixel|spacer|flag)\b/i;
  const VIDEO_PATTERN = /\.(mp4|webm|mov|m4v|avi|mkv|wmv|flv)(?:$|[?#])/i;
  const DOCUMENT_PATTERN =
    /\.(pdf|docx?|xlsx?|pptx?|csv|txt|rtf|step|stp|iges|igs|dwg|dxf|stl|3mf)(?:$|[?#])/i;
  const DOCUMENT_LABEL_PATTERN =
    /\b(datasheet|data sheet|manual|specification|spec sheet|drawing|user guide|installation|pdf)\b/i;

  const finalResult: ExtractedCandidate = {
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

  const clean = (value: unknown, maxLength = MAX_TEXT_LENGTH): string => {
    if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
    if (typeof value !== 'string') return '';
    return value
      .replace(/[\u200e\u200f\u202a-\u202e]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLength);
  };

  const stripHtml = (value: unknown): string =>
    clean(
      String(value ?? '')
        .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#0?39;/gi, "'"),
    );

  const resolveUrl = (value: unknown): string => {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim();
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('javascript:')) return '';
    try {
      const url = new URL(trimmed, pageUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      if (url.username || url.password) return '';
      return url.href.slice(0, 2048);
    } catch {
      return '';
    }
  };

  const upgradeAliExpressImageUrl = (value: string): string => {
    // AliExpress CDN URLs often append a resize/format suffix after the extension,
    // e.g. "...jpg_640x640q75.jpg_.webp" or "...png_220x220.png". Strip it to the base
    // original asset when present.
    return value.replace(/(\.(?:jpe?g|png|webp|avif))_[^/]+$/i, '$1');
  };

  const resolveImageUrl = (value: unknown): string => {
    const resolved = resolveUrl(value);
    if (!resolved || VIDEO_PATTERN.test(resolved) || /\.svg(?:$|[?#])/i.test(resolved)) return '';
    return upgradeAliExpressImageUrl(resolved);
  };

  const sources: Record<string, string> = {};
  const imageUrls = new Set<string>();
  const documentUrls = new Set<string>();
  const specificationKeys = new Set<string>();

  const assignField = (
    key: Exclude<
      keyof ExtractedCandidate,
      'images' | 'documents' | 'specifications' | 'sources' | 'identifiers' | 'selectedVariation'
    >,
    value: unknown,
    source: string,
    maxLength = MAX_TEXT_LENGTH,
  ): void => {
    const text = clean(value, maxLength);
    if (!text || finalResult[key]) return;
    finalResult[key] = text;
    sources[key] = source;
  };

  const addImage = (value: unknown, source: string, alt = ''): void => {
    const url = resolveImageUrl(value);
    if (!url || imageUrls.has(url) || finalResult.images.length >= MAX_IMAGES) return;
    if (IMAGE_NOISE_PATTERN.test(url)) return;
    imageUrls.add(url);
    finalResult.images.push({ url, alt: clean(alt, 300), source });
  };

  const addDocument = (value: unknown, label: string, source: string): void => {
    const url = resolveUrl(value);
    if (!url || VIDEO_PATTERN.test(url) || documentUrls.has(url)) return;
    if (finalResult.documents.length >= MAX_DOCUMENTS) return;
    documentUrls.add(url);
    finalResult.documents.push({
      url,
      label: clean(label, 300) || url.split('/').pop()?.split('?')[0]?.slice(0, 200) || 'Document',
      source,
    });
  };

  const addSpecification = (rawLabel: string, rawValue: string, section: string): void => {
    const label = clean(rawLabel, 200).replace(/[::]\s*$/g, '').trim();
    const value = clean(rawValue, 1000);
    if (!label || !value || /^[-\u2013\u2014]+$/.test(value)) return;
    if (finalResult.specifications.length >= MAX_SPECIFICATIONS) return;
    const key = `${section}|${label.toLowerCase()}|${value}`;
    if (specificationKeys.has(key)) return;
    specificationKeys.add(key);
    finalResult.specifications.push({ section, name: label, value });
    sources.specifications = 'aliexpress';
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

  const normalizeCurrency = (value: unknown): string => {
    const code = clean(value, 10).toUpperCase();
    return /^[A-Z]{3}$/.test(code) ? code : '';
  };

  const normalizeInteger = (value: unknown): string => {
    const text = clean(value, 40).replace(/[^\d]/g, '');
    return text ? text.slice(0, 18) : '';
  };

  const normalizePriceAmount = (value: unknown): string => {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (typeof value !== 'string') return '';
    const match = value.replace(/,/g, '.').match(/\d+(?:\.\d+)?/);
    return match ? match[0] : '';
  };

  const parsePriceText = (raw: string): { amount: string; currency: string } => {
    const text = clean(raw, 200);
    if (!text) return { amount: '', currency: '' };
    const normalizedSpacing = text.replace(/(\d)[\u00a0\u202f ](?=\d{3}(?:\D|$))/g, '$1');
    const numberMatch = normalizedSpacing.match(/\d[\d.,']*\d|\d/);
    const token = numberMatch ? numberMatch[0].replace(/[\s']/g, '') : '';
    if (!token) return { amount: '', currency: '' };
    const lastDot = token.lastIndexOf('.');
    const lastComma = token.lastIndexOf(',');
    let normalized = token;
    if (lastDot >= 0 && lastComma >= 0) {
      normalized =
        lastComma > lastDot
          ? token.replace(/\./g, '').replace(',', '.')
          : token.replace(/,/g, '');
    } else if (lastComma >= 0) {
      const parts = token.split(',');
      if (parts.length > 2) normalized = parts.join('');
      else if ((parts[1] ?? '').length === 1 || (parts[1] ?? '').length === 2) {
        normalized = `${parts[0]}.${parts[1]}`;
      } else normalized = parts.join('');
    } else if (lastDot >= 0) {
      const parts = token.split('.');
      if (parts.length > 2) normalized = parts.join('');
      else normalized = token;
    }
    if (!/^\d+(?:\.\d+)?$/.test(normalized)) return { amount: '', currency: '' };

    let currency = '';
    const codeMatch = text.match(/\b([A-Z]{3})\b/);
    if (codeMatch?.[1]) currency = codeMatch[1];
    if (!currency) {
      const upper = text.toUpperCase();
      if (upper.includes('C$') || upper.includes('CA$')) currency = 'CAD';
      else if (upper.includes('A$') || upper.includes('AU$')) currency = 'AUD';
      else if (upper.includes('R$')) currency = 'BRL';
      else if (text.includes('\u20ac')) currency = 'EUR';
      else if (text.includes('\u00a3')) currency = 'GBP';
      else if (text.includes('\u20ba') || /\bTL\b/i.test(text)) currency = 'TRY';
      else if (text.includes('\u00a5') || text.includes('\uFFE5')) currency = 'JPY';
      else if (text.includes('\u20bd')) currency = 'RUB';
      else if (text.includes('\u20b9')) currency = 'INR';
      else if (text.includes('\u20a9')) currency = 'KRW';
      else if (text.includes('z\u0142')) currency = 'PLN';
      else if (/\bkr\b/i.test(text)) currency = 'SEK';
      else if (text.includes('$')) currency = 'USD';
    }
    return { amount: normalized, currency };
  };

  try {
    const page = new URL(pageUrl);
    finalResult.sourceUrl = resolveUrl(pageUrl) || pageUrl.slice(0, 2048);
    const host = page.hostname.toLowerCase();
    finalResult.retailer = host.endsWith('aliexpress.us') ? 'aliexpress.us' : 'aliexpress.com';
    finalResult.language = clean(rootDocument.documentElement.lang, 20).toLowerCase();
  } catch {
    finalResult.sourceUrl = pageUrl.slice(0, 2048);
  }
  finalResult.pageTitle = clean(rootDocument.title, 500);

  const extractProductId = (value: string): string => {
    try {
      const url = new URL(value, pageUrl);
      const patterns = [
        /\/item\/(?:[^/]+\/)?(\d{5,20})(?:\.html)?(?:[/?]|$)/i,
        /\/i\/(\d{5,20})(?:\.html)?(?:[/?]|$)/i,
      ];
      for (const pattern of patterns) {
        const match = url.pathname.match(pattern);
        if (match?.[1]) return match[1];
      }
      const query = url.searchParams.get('productId') ?? url.searchParams.get('product_id');
      if (query && /^\d{5,20}$/.test(query)) return query;
    } catch {
      // Ignore malformed URLs.
    }
    return '';
  };

  const canonicalLink = rootDocument.querySelector('link[rel="canonical"]');
  const canonicalHref = resolveUrl(canonicalLink?.getAttribute('href') ?? '');
  let pageProductId = extractProductId(pageUrl);
  if (!pageProductId && canonicalHref) pageProductId = extractProductId(canonicalHref);
  if (!pageProductId) {
    const hidden = rootDocument.querySelector(
      'input[name="productId"], input[name="product_id"], [data-product-id]',
    );
    const hiddenValue = hidden?.getAttribute('value') ?? hidden?.getAttribute('data-product-id') ?? '';
    if (/^\d{5,20}$/.test(hiddenValue)) pageProductId = hiddenValue;
  }
  if (pageProductId) {
    finalResult.retailerProductId = pageProductId;
    finalResult.identifiers.productId = pageProductId;
    sources['identifiers.productId'] = 'aliexpress';
  }

  // Selected variation/ID from URL and form controls.
  const addVariation = (key: string, value: string): void => {
    if (!key || !value) return;
    if (Object.keys(finalResult.selectedVariation).length >= 20) return;
    if (!(key in finalResult.selectedVariation)) finalResult.selectedVariation[key] = clean(value, 200);
  };

  let variantIdFromUrl = '';
  try {
    const url = new URL(pageUrl);
    const sku = url.searchParams.get('skuId') ?? url.searchParams.get('sku_id');
    if (sku && /^[A-Za-z0-9_-]{1,80}$/.test(sku)) {
      variantIdFromUrl = sku;
    }
  } catch {
    // Ignore malformed URL.
  }
  if (!variantIdFromUrl) {
    const hiddenSku = rootDocument.querySelector(
      'input[name="skuId"], input[name="sku_id"], [data-sku-id]',
    );
    const value = hiddenSku?.getAttribute('value') ?? hiddenSku?.getAttribute('data-sku-id') ?? '';
    if (/^[A-Za-z0-9_-]{1,80}$/.test(value)) variantIdFromUrl = value;
  }
  finalResult.retailerVariantId = variantIdFromUrl;
  if (variantIdFromUrl) {
    finalResult.identifiers.skuId = variantIdFromUrl;
    sources['identifiers.skuId'] = 'aliexpress';
  }

  for (const select of Array.from(rootDocument.querySelectorAll('select')).slice(0, 15)) {
    const descriptor = `${select.id} ${select.getAttribute('name') ?? ''} ${select.getAttribute('aria-label') ?? ''}`;
    if (!/(sku|variant|variation|option|attribute|property)/i.test(descriptor)) continue;
    const selected = (select as HTMLSelectElement).selectedOptions?.[0];
    if (!selected) continue;
    const value = clean(selected.textContent, 120) || clean(selected.value, 120);
    if (!value || /^(select|choose|please select|bitte w)/i.test(value)) continue;
    const labelled = select.id
      ? rootDocument.querySelector(`label[for="${select.id.replace(/"/g, '\\"')}"]`)
      : null;
    const key =
      clean(select.getAttribute('aria-label') ?? '', 80) ||
      clean(labelled?.textContent ?? '', 80) ||
      clean(select.getAttribute('data-name') ?? '', 80) ||
      'Option';
    addVariation(key.replace(/[::]\s*$/g, ''), value);
  }

  const selectedSkuElements = Array.from(
    rootDocument.querySelectorAll(
      '.sku-property-item.selected, [class*="sku-property-item"][class*="selected"], [class*="sku-item"][class*="selected"], [class*="sku-property"] [aria-checked="true"]',
    ),
  ).slice(0, 20);
  for (const element of selectedSkuElements) {
    const propertyRoot =
      element.closest('[class*="sku-property"]') ?? element.parentElement ?? element;
    const key =
      clean(propertyRoot.querySelector('[class*="sku-property-title"], [class*="title"]')?.textContent ?? '', 80).replace(
        /[::]\s*$/g,
        '',
      ) || clean(element.getAttribute('data-property') ?? '', 80);
    const value =
      clean(element.getAttribute('title') ?? '', 120) ||
      clean(element.querySelector('img')?.getAttribute('alt') ?? '', 120) ||
      clean(element.textContent, 120);
    if (key && value) addVariation(key, value);
  }
  if (Object.keys(finalResult.selectedVariation).length > 0) {
    sources.selectedVariation = 'aliexpress';
  }

  // Canonical URL.
  if (pageProductId) {
    try {
      const baseHost = finalResult.retailer === 'aliexpress.us' ? 'www.aliexpress.us' : 'www.aliexpress.com';
      const canonical = new URL(`https://${baseHost}/item/${pageProductId}.html`);
      if (variantIdFromUrl) canonical.searchParams.set('skuId', variantIdFromUrl);
      finalResult.canonicalUrl = canonical.href.slice(0, 2048);
    } catch {
      finalResult.canonicalUrl = finalResult.sourceUrl;
    }
  } else if (canonicalHref) {
    finalResult.canonicalUrl = canonicalHref;
  } else {
    try {
      const fallback = new URL(pageUrl);
      fallback.hash = '';
      finalResult.canonicalUrl = fallback.href.slice(0, 2048);
    } catch {
      finalResult.canonicalUrl = finalResult.sourceUrl;
    }
  }

  // JSON-LD Product structured data.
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
    if (depth > 8 || output.length >= 40 || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 80)) collectProducts(item, depth + 1, output);
      return;
    }
    const node = value as Record<string, unknown>;
    if (productTypeMatches(node['@type'])) output.push(node);
    if (node['@graph']) collectProducts(node['@graph'], depth + 1, output);
  };
  let scriptCount = 0;
  for (const script of Array.from(rootDocument.querySelectorAll('script[type="application/ld+json"]'))) {
    if (scriptCount >= 30) break;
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
      // Ignore malformed JSON-LD.
    }
  }

  if (bestProduct) {
    const product = bestProduct as Record<string, unknown>;
    assignField('name', stripHtml(product.name), 'json-ld', MAX_NAME_LENGTH);
    assignField('description', stripHtml(product.description), 'json-ld');
    assignField('brand', nameOf(product.brand), 'json-ld', 300);
    assignField('manufacturer', nameOf(product.manufacturer), 'json-ld', 300);
    assignField('model', asString(product.model), 'json-ld', 200);
    assignField('partNumber', product.mpn, 'json-ld', 200);
    assignField('sku', product.sku, 'json-ld', 200);
    if (!finalResult.retailerProductId) {
      assignField('retailerProductId', product.productID, 'json-ld', 200);
    }
    for (const [key, value] of Object.entries(product)) {
      if (!/^(gtin\d*|ean\d*|upc|isbn\d*|productID)$/i.test(key)) continue;
      const identifier = asString(value);
      if (identifier && Object.keys(finalResult.identifiers).length < 20) {
        finalResult.identifiers[key] = identifier.slice(0, 200);
        sources[`identifiers.${key}`] = 'json-ld';
      }
    }
    const rawImages = Array.isArray(product.image) ? product.image : [product.image];
    for (const image of rawImages.slice(0, 20)) {
      if (typeof image === 'string') addImage(image, 'json-ld');
      else if (image && typeof image === 'object') {
        const record = image as Record<string, unknown>;
        addImage(record.url ?? record.contentUrl, 'json-ld', asString(record.caption ?? record.name));
      }
    }
    const offerValue = product.offers;
    const flatOffers: Record<string, unknown>[] = [];
    if (offerValue) {
      const offers = Array.isArray(offerValue) ? offerValue : [offerValue];
      for (const entry of offers.slice(0, 60)) {
        if (!entry || typeof entry !== 'object') continue;
        const offer = entry as Record<string, unknown>;
        flatOffers.push(offer);
        if (Array.isArray(offer.offers)) {
          for (const child of offer.offers.slice(0, 60)) {
            if (child && typeof child === 'object') flatOffers.push(child as Record<string, unknown>);
          }
        }
      }
    }
    if (flatOffers.length > 0) {
      const chosen = flatOffers[0] ?? {};
      const amount =
        normalizePriceAmount(chosen.price) ||
        normalizePriceAmount(chosen.lowPrice) ||
        normalizePriceAmount(chosen.highPrice);
      if (amount) assignField('priceAmount', amount, 'json-ld', 40);
      const currency =
        normalizeCurrency(chosen.priceCurrency) ||
        normalizeCurrency(chosen.currency) ||
        normalizeCurrency(
          chosen.priceSpecification &&
            (chosen.priceSpecification as Record<string, unknown>).priceCurrency,
        );
      if (currency) assignField('priceCurrency', currency, 'json-ld', 10);
      const rawAvailability = clean(chosen.availability, 100)
        .replace(/^https?:\/\/schema\.org\//i, '')
        .toLowerCase();
      if (rawAvailability) assignField('availability', rawAvailability, 'json-ld', 60);
      const seller = nameOf(chosen.seller) || clean(chosen.seller, 200);
      if (seller) assignField('seller', seller, 'json-ld', 300);
    }
    const rating = product.aggregateRating;
    if (rating && typeof rating === 'object') {
      const record = rating as Record<string, unknown>;
      const value = normalizePriceAmount(record.ratingValue);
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

  // Open Graph / standard metadata.
  const metaValues: Record<string, string[]> = {};
  let metaCount = 0;
  for (const meta of Array.from(rootDocument.querySelectorAll('meta'))) {
    if (metaCount >= 120) break;
    metaCount += 1;
    const key = (meta.getAttribute('property') ?? meta.getAttribute('name') ?? '').toLowerCase();
    const content = meta.getAttribute('content');
    if (!key || !content) continue;
    const values = metaValues[key] ?? [];
    if (values.length < 12) values.push(content);
    metaValues[key] = values;
  }
  const firstMeta = (key: string): string => metaValues[key]?.[0] ?? '';
  const metaTitle = (firstMeta('og:title') || firstMeta('twitter:title')).replace(
    /\s*[-|]\s*AliExpress.*$/i,
    '',
  );
  assignField('name', metaTitle, 'open-graph', MAX_NAME_LENGTH);
  const metaDescription = firstMeta('og:description') || firstMeta('description');
  if (
    metaDescription &&
    !/^(smarter shopping, better living|aliexpress\.com)/i.test(metaDescription.trim())
  ) {
    assignField('description', metaDescription, 'meta');
  }
  assignField('brand', firstMeta('product:brand') || firstMeta('og:brand'), 'meta', 300);
  const metaPrice = parsePriceText(
    firstMeta('product:price:amount') || firstMeta('og:price:amount') || firstMeta('product:price'),
  );
  if (metaPrice.amount) assignField('priceAmount', metaPrice.amount, 'open-graph', 40);
  assignField(
    'priceCurrency',
    normalizeCurrency(firstMeta('product:price:currency') || firstMeta('og:price:currency')) ||
      metaPrice.currency,
    'open-graph',
    10,
  );
  const metaAvailability = clean(firstMeta('product:availability') || firstMeta('og:availability'), 60);
  if (metaAvailability) {
    assignField(
      'availability',
      metaAvailability.replace(/^https?:\/\/schema\.org\//i, '').toLowerCase(),
      'open-graph',
      60,
    );
  }
  for (const imageUrl of [
    ...(metaValues['og:image'] ?? []),
    ...(metaValues['og:image:url'] ?? []),
    ...(metaValues['twitter:image'] ?? []),
  ]) {
    addImage(imageUrl, 'open-graph');
  }

  // AliExpress-specific visible DOM.
  const scopedQuery = (selector: string, limit = 20): Element[] => {
    try {
      return Array.from(rootDocument.querySelectorAll(selector)).slice(0, limit);
    } catch {
      return [];
    }
  };

  const titleSelectors = [
    'h1[data-pl="product-title"]',
    '[class*="product-title"] h1',
    '[class*="title--wrap"] h1',
    'h1[class*="title"]',
    'main h1',
    'h1',
  ];
  for (const selector of titleSelectors) {
    if (finalResult.name) break;
    for (const element of scopedQuery(selector, 5)) {
      const text = clean(element.textContent, MAX_NAME_LENGTH).replace(
        /\s*[-|]\s*AliExpress.*$/i,
        '',
      );
      if (text) {
        assignField('name', text, 'aliexpress', MAX_NAME_LENGTH);
        break;
      }
    }
  }
  const cleanedPageTitle = finalResult.pageTitle.replace(/\s*[-|]\s*AliExpress.*$/i, '');

  if (!finalResult.priceAmount) {
    const priceSelectors = [
      '[class*="price--current"]',
      '[class*="currentPrice"]',
      '.product-price-value',
      '[data-pl="product-price"]',
      '[class*="price--big"]',
      '.product-price',
      '[class*="price"] [class*="value"]',
    ];
    for (const selector of priceSelectors) {
      if (finalResult.priceAmount) break;
      for (const element of scopedQuery(selector, 10)) {
        const className = typeof element.className === 'string' ? element.className : '';
        if (/original|cross|del|line-through|market/i.test(className)) continue;
        const raw = clean(
          element.getAttribute('content') ?? element.getAttribute('data-price') ?? element.textContent,
          160,
        );
        const parsed = parsePriceText(raw);
        if (!parsed.amount) continue;
        assignField('priceAmount', parsed.amount, 'aliexpress', 40);
        if (parsed.currency) assignField('priceCurrency', parsed.currency, 'aliexpress', 10);
        break;
      }
    }
  }

  const imageSelectors = [
    '[class*="image-view"] img',
    '[class*="images-view"] img',
    '[class*="slider"] img[src*="alicdn"]',
    'img[src*="alicdn.com"]',
    'img[data-src*="alicdn.com"]',
  ];
  for (const selector of imageSelectors) {
    if (finalResult.images.length >= MAX_IMAGES) break;
    for (const image of scopedQuery(selector, 30)) {
      const width = Number(image.getAttribute('width') ?? 0);
      const height = Number(image.getAttribute('height') ?? 0);
      if ((width > 0 && width < 80) || (height > 0 && height < 80)) continue;
      const raw =
        image.getAttribute('data-src') ||
        image.getAttribute('data-image') ||
        image.getAttribute('data-old-hires') ||
        image.getAttribute('src') ||
        '';
      addImage(raw, 'aliexpress', image.getAttribute('alt') ?? '');
    }
  }

  const sellerSelectors = [
    '[data-pl="store-name"]',
    '[class*="store-name"]',
    '.shop-name',
    '.seller-name',
    '[class*="seller"] [class*="name"]',
    '[class*="store"] a[href*="/store/"]',
  ];
  for (const selector of sellerSelectors) {
    if (finalResult.seller) break;
    for (const element of scopedQuery(selector, 5)) {
      const raw = clean(element.getAttribute('title') ?? element.textContent, 200)
        .replace(/^(store|seller|sold by)\s*[::]\s*/i, '')
        .trim();
      if (raw && raw.length >= 2) {
        assignField('seller', raw, 'aliexpress', 300);
        break;
      }
    }
  }

  if (!finalResult.ratingValue || !finalResult.ratingCount) {
    const parseRatingContext = (
      text: string,
    ): { value: string; scale: string } | null => {
      let match = text.match(
        /(\d+(?:[.,]\d+)?)\s*(?:\/\s*(\d+(?:[.,]\d+)?)|out of\s*(\d+(?:[.,]\d+)?))/i,
      );
      if (match) {
        const value = match[1]?.replace(',', '.') ?? '';
        const scale = (match[2] ?? match[3] ?? '').replace(',', '.');
        if (value && scale && Number(value) > 0 && Number(value) <= Number(scale)) {
          return { value, scale };
        }
      }
      match = text.match(/(\d+(?:[.,]\d+)?)\s*stars?/i);
      if (match?.[1]) {
        const value = match[1].replace(',', '.');
        if (Number(value) > 0 && Number(value) <= 5) return { value, scale: '5' };
      }
      match = text.match(/(?:^|\s)([0-5](?:[.,]\d{1,2})?)(?:\s|$)/);
      if (match?.[1]) {
        const value = match[1].replace(',', '.');
        if (Number(value) > 0 && Number(value) <= 5) return { value, scale: '5' };
      }
      return null;
    };
    const ratingSelectors = [
      '[class*="reviewer--"] [class*="rating" i]',
      'a[class*="reviewer--rating"]',
      '[class*="reviewer--reviews"]',
      '[class*="rating--wrap"]',
      '[class*="reviewer--"]',
      '[class*="reviewer-summary"] [class*="rating"]',
      '[class*="rating-value"]',
      '[class*="star"] [class*="value"]',
      '[class*="stars--box--"]',
      '[data-pl*="review" i]',
      '[data-testid*="rating"]',
    ];
    if (!finalResult.ratingValue) {
      outer: for (const selector of ratingSelectors) {
        for (const element of scopedQuery(selector, 10)) {
          const attrs = [
            element.getAttribute('aria-label'),
            element.getAttribute('title'),
            element.getAttribute('data-rating'),
            element.getAttribute('content'),
          ]
            .filter(Boolean)
            .join(' ');
          const text = clean(attrs || element.textContent, 300);
          const parsed = parseRatingContext(text);
          if (!parsed) continue;
          const className = typeof element.className === 'string' ? element.className : '';
          const hasExplicitScale = /out of|\/\s*\d|stars?/i.test(text);
          const isRatingContext = /rating|reviewer|star|review/i.test(className) || /review|rating/i.test(selector);
          if (!hasExplicitScale && !isRatingContext) continue;
          finalResult.ratingValue = parsed.value;
          finalResult.ratingScale = parsed.scale;
          sources.ratingValue = 'aliexpress';
          const contextElement =
            element.closest(
              '[class*="reviewer--"], [class*="reviewer-summary"], [class*="rating--wrap"], [class*="rating-summary"], [class*="review"]',
            ) ?? element;
          const contextText = clean(contextElement.textContent, 500);
          const countMatch =
            contextText.match(
              /([\d.,]+)\s*(?:reviews?|ratings?|bewertungen|yorum(?:lar)?|de[gğ]erlendirme\w*|avis|valoraciones|recensioni)/i,
            ) || contextText.match(/\(([\d.,]+)\)/);
          if (countMatch?.[1]) {
            const count = normalizeInteger(countMatch[1]);
            if (count) {
              finalResult.ratingCount = count;
              sources.ratingCount = 'aliexpress';
            }
          }
          break outer;
        }
      }
    }
    if (!finalResult.ratingCount) {
      for (const selector of [
        'a[class*="reviewer--reviews"]',
        '[class*="reviewer--reviews"]',
        '[class*="reviewer--"]',
        '[class*="rating--wrap"]',
        '[data-pl*="review"]',
      ]) {
        let found = false;
        for (const element of scopedQuery(selector, 8)) {
          const text = clean(element.textContent, 400);
          const countMatch =
            text.match(
              /([\d.,]+)\s*(?:reviews?|ratings?|bewertungen|yorum(?:lar)?|de[gğ]erlendirme\w*|avis|valoraciones|recensioni)/i,
            ) || text.match(/\(([\d.,]+)\)/);
          if (!countMatch?.[1]) continue;
          const count = normalizeInteger(countMatch[1]);
          if (!count) continue;
          finalResult.ratingCount = count;
          sources.ratingCount = 'aliexpress';
          found = true;
          break;
        }
        if (found) break;
      }
    }
  }
  if (!finalResult.availability) {
    for (const selector of [
      '[class*="stock"]',
      '[class*="availability"]',
      '.product-status',
    ]) {
      if (finalResult.availability) break;
      for (const element of scopedQuery(selector, 6)) {
        const text = clean(element.textContent, 120).toLowerCase();
        if (!text) continue;
        if (/(out of stock|sold out|unavailable|ausverkauft)/i.test(text)) {
          assignField('availability', 'out of stock', 'aliexpress', 60);
          break;
        }
        if (/(in stock|available|auf lager)/i.test(text)) {
          assignField('availability', 'in stock', 'aliexpress', 60);
          break;
        }
      }
    }
  }

  if (!finalResult.shippingAmount) {
    for (const selector of [
      '[class*="shipping"] [class*="price"]',
      '[class*="delivery"] [class*="price"]',
      '[class*="freight"]',
      '[class*="shipping"]',
      '[class*="delivery"]',
    ]) {
      if (finalResult.shippingAmount) break;
      for (const element of scopedQuery(selector, 8)) {
        const text = clean(element.textContent, 160);
        if (!text) continue;
        if (/\bfree\s*(?:shipping|delivery)\b/i.test(text)) {
          const currency = finalResult.priceCurrency;
          if (currency) {
            assignField('shippingAmount', '0.00', 'aliexpress', 40);
            assignField('shippingCurrency', currency, 'aliexpress', 10);
          }
          break;
        }
        const parsed = parsePriceText(text);
        if (parsed.amount && parsed.currency) {
          assignField('shippingAmount', parsed.amount, 'aliexpress', 40);
          assignField('shippingCurrency', parsed.currency, 'aliexpress', 10);
          break;
        }
      }
    }
  }

  // Specifications from property lists and tables.
  for (const row of scopedQuery(
    '.product-property-list .property-item, [class*="specification"] .property-item, [class*="spec-item"]',
    100,
  )) {
    const labelEl = row.querySelector('[class*="title"], [class*="name"], dt');
    const valueEl = row.querySelector('[class*="value"], [class*="desc"], dd');
    let label = clean(labelEl?.textContent ?? '', 200);
    let value = clean(valueEl?.textContent ?? '', 1000);
    if (!label || !value) {
      const text = clean(row.textContent, 1200);
      const separator = text.search(/[::]/);
      if (separator > 0) {
        label = text.slice(0, separator).trim();
        value = text.slice(separator + 1).trim();
      }
    }
    if (label && value) addSpecification(label, value, 'Specifications');
  }
  for (const row of scopedQuery(
    'table tr, [class*="specification"] tr, [class*="product-detail"] tr',
    150,
  )) {
    const cells = Array.from(row.querySelectorAll('th, td')).filter(
      (cell) => !cell.querySelector('table'),
    );
    if (cells.length >= 2) {
      addSpecification(cells[0]?.textContent ?? '', cells[1]?.textContent ?? '', 'Specifications');
    }
  }

  const findSpec = (...patterns: RegExp[]): string => {
    for (const pattern of patterns) {
      const match = finalResult.specifications.find((spec) => pattern.test(spec.name));
      if (match?.value) return match.value;
    }
    return '';
  };
  assignField(
    'brand',
    findSpec(/^brand$/i, /^brand name$/i, /^marke$/i, /^marque$/i, /^marca$/i),
    'aliexpress-details',
    300,
  );
  assignField(
    'model',
    findSpec(/^model$/i, /^model number$/i, /^modell$/i, /^modelo$/i),
    'aliexpress-details',
    200,
  );
  assignField(
    'partNumber',
    findSpec(/^mpn$/i, /^part number$/i, /^manufacturer part number$/i),
    'aliexpress-details',
    200,
  );
  assignField(
    'manufacturer',
    findSpec(/^manufacturer$/i, /^hersteller$/i, /^fabricant$/i),
    'aliexpress-details',
    300,
  );

  for (const spec of finalResult.specifications) {
    if (Object.keys(finalResult.identifiers).length >= 20) break;
    const label = spec.name.toLowerCase().replace(/[^a-z0-9]/g, '');
    let key = '';
    if (label === 'ean' || /^ean\d+$/.test(label)) key = label;
    else if (label === 'upc' || /^upc\d+$/.test(label)) key = label;
    else if (label === 'gtin' || /^gtin\d+$/.test(label)) key = label;
    else if (label === 'isbn' || /^isbn\d*$/.test(label)) key = label;
    if (!key || key in finalResult.identifiers) continue;
    const value = clean(spec.value, 200);
    if (!value) continue;
    finalResult.identifiers[key] = value;
    sources[`identifiers.${key}`] = 'aliexpress-details';
  }

  if (!finalResult.description) {
    for (const selector of [
      '[class*="product-description"]',
      '#product-description',
      '[class*="description--content"]',
      'main [class*="description"]',
    ]) {
      if (finalResult.description) break;
      for (const element of scopedQuery(selector, 4)) {
        const text = stripHtml(element.textContent);
        if (text.length >= 20) {
          assignField('description', text, 'aliexpress');
          break;
        }
      }
    }
  }

  // Accessible documents linked from product content.
  let linkCount = 0;
  for (const link of Array.from(rootDocument.querySelectorAll('a[href]'))) {
    if (linkCount >= 250 || finalResult.documents.length >= MAX_DOCUMENTS) break;
    linkCount += 1;
    const href = link.getAttribute('href') ?? '';
    if (!DOCUMENT_PATTERN.test(href) && !DOCUMENT_LABEL_PATTERN.test(link.textContent ?? '')) continue;
    if (!DOCUMENT_PATTERN.test(href)) continue;
    addDocument(href, link.textContent ?? '', 'aliexpress');
  }

  // Embedded state/JSON fallback (covers server HTML fetched in the background where a
  // client-rendered AliExpress product page has little or no visible product DOM).
  const needsScriptFallback =
    !finalResult.name ||
    !finalResult.priceAmount ||
    finalResult.images.length === 0 ||
    !finalResult.seller ||
    !finalResult.ratingValue ||
    !finalResult.retailerProductId ||
    !finalResult.retailerVariantId;
  if (needsScriptFallback) {
    let combined = '';
    let scriptChars = 0;
    for (const script of Array.from(rootDocument.querySelectorAll('script'))) {
      if (scriptChars >= 800000) break;
      if (script.getAttribute('src')) continue;
      const text = script.textContent ?? '';
      if (!text || text.length > 512000) continue;
      if (
        !/productId|productInfo|runParams|INITIAL_STATE|NEXT_DATA|salePrice|formatedPrice|formattedPrice|feedbackRating|averageStar|imagePathList|storeName|subject/i.test(
          text,
        )
      ) {
        continue;
      }
      const slice = text.slice(0, 800000 - scriptChars);
      combined += `\n${slice}`;
      scriptChars += slice.length;
    }
    if (combined) {
      const decodeJsonString = (raw: string): string => {
        try {
          return JSON.parse(`"${raw.replace(/\r?\n/g, '\\n')}"`) as string;
        } catch {
          return raw
            .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) =>
              String.fromCharCode(Number.parseInt(hex, 16)),
            )
            .replace(/\\"/g, '"')
            .replace(/\\\//g, '/')
            .replace(/\\n/g, ' ')
            .replace(/\\\\/g, '\\');
        }
      };
      const firstScriptString = (patterns: RegExp[]): string => {
        for (const pattern of patterns) {
          const match = combined.match(pattern);
          const value = match?.[1] ? clean(decodeJsonString(match[1]), 600) : '';
          if (value) return value;
        }
        return '';
      };

      const scriptTitle = firstScriptString([
        /(?:^|[,{\s])["']?(?:productTitle|displayTitle|subject)["']?\s*:\s*"((?:[^"\\]|\\.){5,600})"/,
        /"title"\s*:\s*"((?:[^"\\]|\\.){5,600})"/,
      ]);
      if (scriptTitle && !/^(aliexpress|online shopping|global online)/i.test(scriptTitle)) {
        assignField('name', scriptTitle, 'embedded-data', MAX_NAME_LENGTH);
      }

      const scriptProductId = firstScriptString([
        /(?:^|[,{\s])["']?productI[dD]["']?\s*:\s*"?(\d{5,20})"?/,
      ]);
      if (/^\d{5,20}$/.test(scriptProductId)) {
        assignField('retailerProductId', scriptProductId, 'embedded-data', 200);
        if (!finalResult.identifiers.productId) {
          finalResult.identifiers.productId = scriptProductId;
          sources['identifiers.productId'] = 'embedded-data';
        }
      }
      const scriptSkuId = firstScriptString([
        /(?:^|[,{\s])["']?skuId(?:Str)?["']?\s*:\s*"?(\d{5,20})"?/,
      ]);
      if (/^\d{5,20}$/.test(scriptSkuId)) {
        assignField('retailerVariantId', scriptSkuId, 'embedded-data', 200);
        if (!finalResult.identifiers.skuId) {
          finalResult.identifiers.skuId = scriptSkuId;
          sources['identifiers.skuId'] = 'embedded-data';
        }
      }

      const scriptPriceRaw = firstScriptString([
        /(?:^|[,{\s])["']?(?:formatedActivityPrice|formatedPrice|formattedPrice|priceText|salePriceString|promotionPrice)["']?\s*:\s*"([^"]{1,120})"/,
        /(?:^|[,{\s])["']?salePrice["']?\s*:\s*\{[^{}]{0,300}["']?(?:formattedPrice|formatedPrice|amount|value)["']?\s*:\s*"?([0-9.,$€£¥₺]+)"?/,
        /(?:^|[,{\s])["']?(?:tradePrice|minPrice|price)["']?\s*:\s*\{[^{}]{0,300}["']?(?:amount|value)["']?\s*:\s*"?([0-9.,]+)"?/,
        /(?:^|[,{\s])["']?minAmount["']?\s*:\s*\{[^{}]{0,160}["']?value["']?\s*:\s*"?([0-9.,]+)"?/,
      ]);
      if (scriptPriceRaw) {
        const parsed = parsePriceText(scriptPriceRaw);
        if (parsed.amount) assignField('priceAmount', parsed.amount, 'embedded-data', 40);
        if (parsed.currency) assignField('priceCurrency', parsed.currency, 'embedded-data', 10);
      }
      const scriptCurrency = firstScriptString([
        /(?:^|[,{\s])["']?(?:priceCurrency|currencyCode|currency)["']?\s*:\s*"([A-Z]{3})"/,
      ]);
      if (/^[A-Z]{3}$/.test(scriptCurrency)) {
        assignField('priceCurrency', scriptCurrency, 'embedded-data', 10);
      }

      const scriptSeller = firstScriptString([
        /(?:^|[,{\s])["']?(?:storeName|sellerName)["']?\s*:\s*"((?:[^"\\]|\\.){2,200})"/,
        /(?:^|[,{\s])["']?(?:storeInfo|storeModule)["']?\s*:\s*\{[^{}]{0,500}["']?name["']?\s*:\s*"((?:[^"\\]|\\.){2,200})"/,
      ]);
      if (scriptSeller) assignField('seller', scriptSeller, 'embedded-data', 300);

      const scriptRating = firstScriptString([
        /(?:^|[,{\s])["']?feedbackRating["']?\s*:\s*\{[^{}]{0,500}["']?(?:averageStar|evarageStar|rating)["']?\s*:\s*["']?(\d+(?:[.,]\d+)?)["']?/i,
        /(?:^|[,{\s])["']?PC_RATING["']?\s*:\s*\{[^{}]{0,400}["']?rating["']?\s*:\s*["']?(\d+(?:[.,]\d+)?)["']?/i,
        /(?:^|[,{\s])["']?(?:averageStar|evarageStar|starRating|ratingValue)["']?\s*:\s*["']?(\d+(?:[.,]\d+)?)["']?/i,
      ]);
      const normalizedScriptRating = scriptRating.replace(',', '.');
      if (
        /^\d+(?:\.\d+)?$/.test(normalizedScriptRating) &&
        Number(normalizedScriptRating) > 0 &&
        Number(normalizedScriptRating) <= 5
      ) {
        assignField('ratingValue', normalizedScriptRating, 'embedded-data', 40);
        assignField('ratingScale', '5', 'embedded-data', 40);
      }
      const scriptRatingCount = firstScriptString([
        /(?:^|[,{\s])["']?(?:totalValidNum|totalStartCount|ratingCount|reviewCount|totalReviews)["']?\s*:\s*"?(\d{1,9})"?/i,
      ]);
      if (scriptRatingCount) {
        const normalizedCount = normalizeInteger(scriptRatingCount);
        if (normalizedCount) assignField('ratingCount', normalizedCount, 'embedded-data', 40);
      }

      if (finalResult.images.length < MAX_IMAGES) {
        let scriptImagesFound = 0;
        const listMatch = combined.match(
          /(?:^|[,{\s])["']?(?:imagePathList|imageList|images)["']?\s*:\s*\[([^\]]{1,12000})\]/i,
        );
        if (listMatch?.[1]) {
          const quotedUrls =
            listMatch[1].match(/"(?:https?:)?\/\/[^"]+"/g) ??
            listMatch[1].match(/"\/\/[^"]+"/g) ??
            [];
          for (const quoted of quotedUrls.slice(0, 30)) {
            const url = decodeJsonString(quoted.replace(/^"|"$/g, ''));
            addImage(url, 'embedded-data');
            scriptImagesFound += 1;
          }
        }
        if (scriptImagesFound === 0) {
          const globalUrls =
            combined.match(
              /["'](?:https?:)?\/\/[^"'\s]+(?:alicdn\.com\/kf\/|aliexpress-media\.com\/kf\/)[^"'\s]+["']/gi,
            ) ?? [];
          for (const quoted of globalUrls) {
            if (finalResult.images.length >= MAX_IMAGES) break;
            const url = quoted
              .replace(/^["']|["']$/g, '')
              .replace(/\\\//g, '/');
            addImage(url, 'embedded-data');
          }
        }
      }

      if (finalResult.retailerProductId) {
        try {
          const baseHost =
            finalResult.retailer === 'aliexpress.us' ? 'www.aliexpress.us' : 'www.aliexpress.com';
          const canonical = new URL(
            `https://${baseHost}/item/${finalResult.retailerProductId}.html`,
          );
          if (finalResult.retailerVariantId) {
            canonical.searchParams.set('skuId', finalResult.retailerVariantId);
          }
          if (
            !finalResult.canonicalUrl ||
            !/\/item\/\d+/i.test(finalResult.canonicalUrl) ||
            (finalResult.retailerVariantId &&
              !finalResult.canonicalUrl.includes('skuId='))
          ) {
            finalResult.canonicalUrl = canonical.href.slice(0, 2048);
          }
        } catch {
          // Keep existing canonical URL.
        }
      }
    }
  }
  if (!finalResult.name && cleanedPageTitle) {
    assignField('name', cleanedPageTitle, 'page-title', MAX_NAME_LENGTH);
  }

  finalResult.sources = sources;
  return finalResult;
}
