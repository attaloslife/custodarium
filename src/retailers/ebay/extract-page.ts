import type { ExtractedCandidate } from '../../capture/types';

/**
 * eBay listing/product-page adapter extraction (synthetic-fixture verified baseline).
 *
 * IMPORTANT: Injected with chrome.scripting.executeScript({ func }) and also called
 * directly on a parsed DOMParser document for background bulk enrichment; keep completely
 * self-contained (no module-scope runtime helpers/constants). Read-only; no credentials,
 * no auth/CAPTCHA bypass, no cart mutation, no network calls.
 */
export function extractEbayProduct(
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
  const IMAGE_NOISE_PATTERN = /\b(logo|icon|sprite|avatar|placeholder|badge|pixel|spacer|flag|star)\b/i;
  const VIDEO_PATTERN = /\.(mp4|webm|mov|m4v|avi|mkv|wmv|flv)(?:$|[?#])/i;
  const DOCUMENT_PATTERN =
    /\.(pdf|docx?|xlsx?|pptx?|csv|txt|rtf|step|stp|iges|igs|dwg|dxf|stl|3mf)(?:$|[?#])/i;
  const EBAY_MARKETS = [
    'ebay.co.uk',
    'ebay.com.au',
    'ebay.com.be',
    'ebay.com.tr',
    'ebay.com.hk',
    'ebay.com.sg',
    'ebay.com.my',
    'ebay.com.mx',
    'ebay.com.br',
    'ebay.com.ar',
    'ebay.com',
    'ebay.de',
    'ebay.fr',
    'ebay.it',
    'ebay.es',
    'ebay.ca',
    'ebay.at',
    'ebay.ch',
    'ebay.ie',
    'ebay.nl',
    'ebay.pl',
    'ebay.ph',
    'ebay.co.jp',
    'ebay.co.kr',
    'ebay.in',
  ];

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

  const resolveImageUrl = (value: unknown): string => {
    const resolved = resolveUrl(value);
    if (!resolved || VIDEO_PATTERN.test(resolved) || /\.svg(?:$|[?#])/i.test(resolved)) return '';
    return resolved.replace(/\/(s-l\d+|s-thumbnail|s-l64|s-l140|s-l225|s-l300|s-l400|s-l500)\./i, '/s-l1600.');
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
    if (IMAGE_NOISE_PATTERN.test(url) && !/ebayimg\.com\/images/i.test(url)) return;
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
    sources.specifications = 'ebay';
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
    const text = clean(value, 60).replace(/[^\d]/g, '');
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
      else if (text.includes('\u20ac')) currency = 'EUR';
      else if (text.includes('\u00a3')) currency = 'GBP';
      else if (text.includes('\u20ba') || /\bTL\b/i.test(text)) currency = 'TRY';
      else if (text.includes('\u00a5') || text.includes('\uFFE5')) currency = 'JPY';
      else if (text.includes('\u20bd')) currency = 'RUB';
      else if (text.includes('\u20b9')) currency = 'INR';
      else if (text.includes('z\u0142')) currency = 'PLN';
      else if (/\bkr\b/i.test(text)) currency = 'SEK';
      else if (text.includes('$')) currency = 'USD';
    }
    return { amount: normalized, currency };
  };

  const detectMarket = (hostname: string): string => {
    const host = hostname.toLowerCase().replace(/\.$/, '');
    for (const market of EBAY_MARKETS) {
      if (host === market || host.endsWith(`.${market}`)) return market;
    }
    return 'ebay.com';
  };

  try {
    const page = new URL(pageUrl);
    finalResult.sourceUrl = resolveUrl(pageUrl) || pageUrl.slice(0, 2048);
    finalResult.retailer = page.hostname.toLowerCase().replace(/^www\./, '').slice(0, 200);
    finalResult.language = clean(rootDocument.documentElement.lang, 20).toLowerCase();
  } catch {
    finalResult.sourceUrl = pageUrl.slice(0, 2048);
  }
  finalResult.pageTitle = clean(rootDocument.title, 500);

  const extractItemId = (value: string): string => {
    try {
      const url = new URL(value, pageUrl);
      const patterns = [
        /\/itm\/(?:[^/]+\/)?(\d{10,15})(?:[/?]|$)/i,
        /\/p\/(\d{8,15})(?:[/?]|$)/i,
      ];
      for (const pattern of patterns) {
        const match = url.pathname.match(pattern);
        if (match?.[1]) return match[1];
      }
      const query = url.searchParams.get('itemId') ?? url.searchParams.get('item_id');
      if (query && /^\d{8,15}$/.test(query)) return query;
    } catch {
      // Ignore malformed URLs.
    }
    return '';
  };

  const canonicalLink = rootDocument.querySelector('link[rel="canonical"]');
  const canonicalHref = resolveUrl(canonicalLink?.getAttribute('href') ?? '');
  let itemId = extractItemId(pageUrl);
  if (!itemId && canonicalHref) itemId = extractItemId(canonicalHref);
  if (!itemId) {
    const hidden = rootDocument.querySelector(
      'input[name="itemId"], [data-item-id], [data-listing-id]',
    );
    const hiddenValue =
      hidden?.getAttribute('value') ??
      hidden?.getAttribute('data-item-id') ??
      hidden?.getAttribute('data-listing-id') ??
      '';
    if (/^\d{10,15}$/.test(hiddenValue)) itemId = hiddenValue;
  }
  if (itemId) {
    finalResult.retailerProductId = itemId;
    finalResult.identifiers.ebayItemId = itemId;
    sources['identifiers.ebayItemId'] = 'ebay';
  }

  // Variation query parameter/id.
  let variantId = '';
  try {
    const page = new URL(pageUrl);
    const variation = page.searchParams.get('var') ?? page.searchParams.get('variationId');
    if (variation && /^[A-Za-z0-9_-]{1,80}$/.test(variation)) variantId = variation;
  } catch {
    // Ignore malformed URL.
  }
  if (!variantId) {
    const hiddenVar = rootDocument.querySelector(
      'input[name="var"], input[name="variationId"], [data-variation-id]',
    );
    const value =
      hiddenVar?.getAttribute('value') ??
      hiddenVar?.getAttribute('data-variation-id') ??
      '';
    if (/^[A-Za-z0-9_-]{1,80}$/.test(value)) variantId = value;
  }
  finalResult.retailerVariantId = variantId;
  if (variantId) {
    finalResult.identifiers.ebayVariationId = variantId;
    sources['identifiers.ebayVariationId'] = 'ebay';
  }

  const addVariation = (key: string, value: string): void => {
    if (!key || !value) return;
    if (Object.keys(finalResult.selectedVariation).length >= 20) return;
    if (!(key in finalResult.selectedVariation)) finalResult.selectedVariation[key] = clean(value, 200);
  };

  const labelForControl = (control: Element): string => {
    const aria = clean(control.getAttribute('aria-label') ?? '', 100);
    if (aria) return aria.replace(/[::]\s*$/g, '').replace(/^select\s+/i, '').trim();
    const id = control.getAttribute('id');
    if (id) {
      const label = rootDocument.querySelector(`label[for="${id.replace(/"/g, '\\"')}"]`);
      const text = clean(label?.textContent ?? '', 100).replace(/[::]\s*$/g, '');
      if (text) return text;
    }
    const wrapper = control.closest(
      '.ux-labels-values, [class*="variation"], [class*="msku"], .x-msku, fieldset',
    );
    const wrapperLabel = clean(
      wrapper?.querySelector('label, legend, [class*="label"], [data-testid*="label"]')?.textContent ?? '',
      100,
    ).replace(/[::]\s*$/g, '');
    return wrapperLabel || 'Option';
  };

  for (const select of Array.from(
    rootDocument.querySelectorAll(
      'select[id^="msku-select"], select[name^="msku"], select[id*="variation" i], select[aria-label*="select" i]',
    ),
  ).slice(0, 15)) {
    const selected = (select as HTMLSelectElement).selectedOptions?.[0];
    if (!selected) continue;
    const value = clean(selected.textContent, 120) || clean(selected.value, 120);
    if (!value || /^(select|choose|please select|bitte w)/i.test(value)) continue;
    addVariation(labelForControl(select), value);
  }
  for (const element of Array.from(
    rootDocument.querySelectorAll(
      '[role="radio"][aria-checked="true"], [aria-checked="true"][class*="variation"], [class*="msku"][aria-checked="true"]',
    ),
  ).slice(0, 20)) {
    const value =
      clean(element.getAttribute('title') ?? '', 120) ||
      clean(element.getAttribute('aria-label') ?? '', 120) ||
      clean(element.textContent, 120);
    if (value) addVariation(labelForControl(element), value);
  }
  if (Object.keys(finalResult.selectedVariation).length > 0) {
    sources.selectedVariation = 'ebay';
  }

  // Canonical URL preserving variation selector.
  const market = (() => {
    try {
      return detectMarket(new URL(pageUrl).hostname);
    } catch {
      return 'ebay.com';
    }
  })();
  if (itemId) {
    try {
      const canonical = new URL(`https://www.${market}/itm/${itemId}`);
      if (variantId) canonical.searchParams.set('var', variantId);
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

  // JSON-LD Product structured data (if present in server HTML).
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
    for (const [key, value] of Object.entries(product)) {
      if (!/^(gtin\d*|ean\d*|upc|isbn\d*)$/i.test(key)) continue;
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
      const shipping = chosen.shippingDetails;
      if (shipping && typeof shipping === 'object') {
        const detail = Array.isArray(shipping) ? shipping[0] : shipping;
        if (detail && typeof detail === 'object') {
          const rate = (detail as Record<string, unknown>).shippingRate as
            | Record<string, unknown>
            | undefined;
          if (rate) {
            const shippingAmount = normalizePriceAmount(rate.value);
            const shippingCurrency = normalizeCurrency(rate.currency);
            if (shippingAmount) assignField('shippingAmount', shippingAmount, 'json-ld', 40);
            if (shippingCurrency) assignField('shippingCurrency', shippingCurrency, 'json-ld', 10);
          }
        }
      }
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

  // Open Graph / metadata.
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
  assignField('name', firstMeta('og:title') || firstMeta('twitter:title'), 'open-graph', MAX_NAME_LENGTH);
  assignField('description', firstMeta('og:description') || firstMeta('description'), 'meta');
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

  const scopedQuery = (selector: string, limit = 20): Element[] => {
    try {
      return Array.from(rootDocument.querySelectorAll(selector)).slice(0, limit);
    } catch {
      return [];
    }
  };

  // Title.
  const titleSelectors = [
    'h1.x-item-title__mainTitle',
    '.x-item-title__mainTitle h1',
    'h1[class*="item-title"]',
    '#itemTitle',
    '.it-ttl',
    'main h1',
    'h1',
  ];
  for (const selector of titleSelectors) {
    if (finalResult.name) break;
    for (const element of scopedQuery(selector, 5)) {
      const raw = clean(element.textContent, MAX_NAME_LENGTH)
        .replace(/^details about\s+/i, '')
        .replace(/\s*\|\s*eBay.*$/i, '')
        .trim();
      if (raw) {
        assignField('name', raw, 'ebay', MAX_NAME_LENGTH);
        break;
      }
    }
  }
  if (!finalResult.name) {
    assignField(
      'name',
      finalResult.pageTitle.replace(/^details about\s+/i, '').replace(/\s*\|\s*eBay.*$/i, ''),
      'page-title',
      MAX_NAME_LENGTH,
    );
  }

  // Price.
  if (!finalResult.priceAmount) {
    const priceSelectors = [
      '.x-price-primary .ux-textspans',
      '[data-testid="x-price-primary"] .ux-textspans',
      '.x-bin-price__content .ux-textspans',
      '.vi-price',
      '#prcIsum',
      '#mm-saleDscPrc',
      '[data-testid="x-buybox"] [data-testid="x-price-primary"]',
    ];
    for (const selector of priceSelectors) {
      if (finalResult.priceAmount) break;
      for (const element of scopedQuery(selector, 10)) {
        const className = typeof element.className === 'string' ? element.className : '';
        if (/strikethrough|original|was|del/i.test(className)) continue;
        const raw = clean(
          element.getAttribute('content') ?? element.textContent,
          160,
        );
        const parsed = parsePriceText(raw);
        if (!parsed.amount) continue;
        assignField('priceAmount', parsed.amount, 'ebay', 40);
        if (parsed.currency) assignField('priceCurrency', parsed.currency, 'ebay', 10);
        break;
      }
    }
  }

  // Condition + listing/auction details.
  for (const selector of [
    '.x-item-condition-value .ux-textspans',
    '[data-testid="x-item-condition"] .ux-textspans',
    '#vi-itm-cond',
    '.u-flL.condText',
    '.x-item-condition-text .ux-textspans',
  ]) {
    if (
      finalResult.specifications.some(
        (spec) => spec.section === 'Listing' && /^condition$/i.test(spec.name),
      )
    ) {
      break;
    }
    for (const element of scopedQuery(selector, 5)) {
      const text = clean(element.textContent, 300).replace(/^condition\s*[::]\s*/i, '').trim();
      if (text) {
        addSpecification('Condition', text, 'Listing');
        break;
      }
    }
  }

  // Item specifics and label/value rows.
  for (const row of scopedQuery(
    '.ux-layout-section-evo__row, .ux-labels-values, #viTabs_0_is .ux-layout-section-evo__row',
    140,
  )) {
    const labelEl = row.querySelector(
      '.ux-labels-values__labels, .ux-labels-values__labels-content, th, dt',
    );
    const valueEl = row.querySelector(
      '.ux-labels-values__values, .ux-labels-values__values-content, td, dd',
    );
    if (!labelEl || !valueEl) continue;
    const label = clean(labelEl.textContent, 200).replace(/[::]\s*$/g, '');
    const value = clean(valueEl.textContent, 1000);
    if (!label || !value) continue;
    if (/^condition$/i.test(label)) {
      addSpecification('Condition', value.replace(/^condition\s*[::]\s*/i, ''), 'Listing');
    } else if (/^(current bid|buy it now|bids?|time left|listing format|auction)$/i.test(label)) {
      addSpecification(label, value, 'Listing');
    } else {
      addSpecification(label, value, 'Item specifics');
    }
  }

  for (const row of scopedQuery(
    '#itemSpecifics tr, .itemSpecifics tr, table.item-specifics tr',
    100,
  )) {
    const cells = Array.from(row.querySelectorAll('th, td')).filter(
      (cell) => !cell.querySelector('table'),
    );
    if (cells.length >= 2) {
      addSpecification(cells[0]?.textContent ?? '', cells[1]?.textContent ?? '', 'Item specifics');
    }
  }

  // Listing/auction labels from eBay buybox.
  for (const row of scopedQuery(
    '.x-bid-price, .x-bin-price, [data-testid="x-bid-price"], [data-testid="x-buybox"] .ux-labels-values',
    40,
  )) {
    const text = clean(row.textContent, 300);
    if (!text) continue;
    const bid = text.match(/(?:current bid|gebot|bid)\b\s*[::]?\s*([^\n|]{1,80})/i);
    if (bid?.[1]) {
      const parsed = parsePriceText(bid[1]);
      if (parsed.amount) {
        addSpecification(
          'Current bid',
          `${parsed.amount}${parsed.currency ? ` ${parsed.currency}` : ''}`,
          'Listing',
        );
        addSpecification('Listing format', 'Auction', 'Listing');
      }
    }
    const bidsMatch = text.match(/(\d[\d.,]*)\s*(?:bids?|gebote?)\b/i);
    if (bidsMatch?.[1]) addSpecification('Bids', bidsMatch[1], 'Listing');
    const timeMatch = text.match(
      /(?:time left|remaining|verbleibend|temps restant)\s*[::]?\s*([^|]{1,80})/i,
    );
    if (timeMatch?.[1]) addSpecification('Time left', timeMatch[1], 'Listing');
  }
  // Quantity availability text may include bid count/time left.
  const availabilityText = clean(
    scopedQuery('.ux-textspans--POSITIVE, .d-quantity__availability, #qtySubTxt', 3)[0]?.textContent ?? '',
    160,
  );
  if (availabilityText) {
    assignField('availability', availabilityText, 'ebay', 60);
  }

  // Shipping.
  if (!finalResult.shippingAmount) {
    for (const selector of [
      '.ux-labels-values--shipping .ux-labels-values__values',
      '[data-testid="x-shipping"] .ux-textspans',
      '#fShippingSvc',
      '.vi-shp',
      'a[data-testid*="shipping"] .ux-textspans',
    ]) {
      if (finalResult.shippingAmount) break;
      for (const element of scopedQuery(selector, 8)) {
        const text = clean(element.textContent, 200);
        if (!text) continue;
        if (/\bfree\s*(?:shipping|postage|delivery)\b/i.test(text)) {
          const currency = finalResult.priceCurrency;
          if (currency) {
            assignField('shippingAmount', '0.00', 'ebay', 40);
            assignField('shippingCurrency', currency, 'ebay', 10);
          }
          break;
        }
        const parsed = parsePriceText(text);
        if (parsed.amount && parsed.currency) {
          assignField('shippingAmount', parsed.amount, 'ebay', 40);
          assignField('shippingCurrency', parsed.currency, 'ebay', 10);
          break;
        }
      }
    }
  }

  // Seller.
  for (const selector of [
    '.x-sellercard-atf__info__about-seller a',
    '[data-testid="x-seller-legal"]',
    '.mbg-nw',
    '#sellerInformation .mbg-nw',
    'a[href*="/str/"] .ux-textspans',
  ]) {
    if (finalResult.seller) break;
    for (const element of scopedQuery(selector, 5)) {
      const raw = clean(element.textContent, 200)
        .replace(/^(seller|sold by|visit store)\s*[::]\s*/i, '')
        .replace(/^visit\s+/i, '')
        .trim();
      if (raw && raw.length >= 2 && !/(feedback|positive)/i.test(raw)) {
        assignField('seller', raw, 'ebay', 300);
        break;
      }
    }
  }

  // Product rating only (never seller feedback).
  if (!finalResult.ratingValue) {
    for (const selector of [
      '.x-star-rating',
      '[data-testid="x-rating"]',
      '.ebay-review-start-rating',
      '[class*="reviews"] [class*="rating"]',
      '[data-testid*="review"] [class*="rating"]',
    ]) {
      if (finalResult.ratingValue) break;
      for (const element of scopedQuery(selector, 8)) {
        if (element.closest('.x-sellercard-atf__info, [class*="seller-feedback"], .mbg-l')) continue;
        const text = clean(element.textContent, 200);
        const match = text.match(/(\d+(?:[.,]\d+)?)\s*(?:\/\s*(\d+(?:[.,]\d+)?)|out of\s*(\d+(?:[.,]\d+)?))/i);
        if (!match) continue;
        const value = match[1]?.replace(',', '.') ?? '';
        const scale = (match[2] ?? match[3] ?? '').replace(',', '.');
        if (!value || !scale) continue;
        assignField('ratingValue', value, 'ebay', 40);
        assignField('ratingScale', scale, 'ebay', 40);
        const countMatch = text.match(/\(([\d.,]+)\)/) || text.match(/([\d.,]+)\s*(?:ratings?|reviews?)/i);
        if (countMatch?.[1]) assignField('ratingCount', normalizeInteger(countMatch[1]), 'ebay', 40);
        break;
      }
    }
  }

  // Images.
  const imageSelectors = [
    'img#icImg',
    '[data-testid="ux-image-carousel-item"] img',
    '.ux-image-carousel-item img',
    '.vi-image-gallery img',
    'img[src*="ebayimg.com"]',
    'img[data-src*="ebayimg.com"]',
  ];
  for (const selector of imageSelectors) {
    if (finalResult.images.length >= MAX_IMAGES) break;
    for (const image of scopedQuery(selector, 30)) {
      const width = Number(image.getAttribute('width') ?? 0);
      const height = Number(image.getAttribute('height') ?? 0);
      if ((width > 0 && width < 80) || (height > 0 && height < 80)) continue;
      const raw =
        image.getAttribute('data-src') ||
        image.getAttribute('data-zoom-image') ||
        image.getAttribute('data-image') ||
        image.getAttribute('src') ||
        '';
      addImage(raw, 'ebay', image.getAttribute('alt') ?? '');
    }
  }

  // Brand/model/part number/EAN from item specifics.
  const findSpec = (...patterns: RegExp[]): string => {
    for (const pattern of patterns) {
      const match = finalResult.specifications.find((spec) => pattern.test(spec.name));
      if (match?.value) return match.value;
    }
    return '';
  };
  assignField(
    'brand',
    findSpec(/^brand$/i, /^marke$/i, /^marque$/i, /^marca$/i),
    'ebay-details',
    300,
  );
  assignField(
    'model',
    findSpec(/^model$/i, /^model number$/i, /^modell$/i, /^modelo$/i),
    'ebay-details',
    200,
  );
  assignField(
    'partNumber',
    findSpec(/^mpn$/i, /^manufacturer part number$/i, /^hersteller(nummer)?$/i),
    'ebay-details',
    200,
  );
  assignField(
    'manufacturer',
    findSpec(/^manufacturer$/i, /^hersteller$/i, /^fabricant$/i),
    'ebay-details',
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
    else if (label === 'epid') key = 'epid';
    if (!key || key in finalResult.identifiers) continue;
    const value = clean(spec.value, 200);
    if (!value) continue;
    finalResult.identifiers[key] = value;
    sources[`identifiers.${key}`] = 'ebay-details';
  }
  {
    const epid = rootDocument.querySelector('input[name="epid"], [data-epid]');
    const value = epid?.getAttribute('value') ?? epid?.getAttribute('data-epid') ?? '';
    if (/^\d{5,20}$/.test(value) && !finalResult.identifiers.epid) {
      finalResult.identifiers.epid = value;
      sources['identifiers.epid'] = 'ebay';
    }
  }

  // Description fallback.
  if (!finalResult.description) {
    for (const selector of [
      '[data-testid="ux-item-description"]',
      '#viTabs_0_is [data-testid="ux-item-description"]',
      '.ux-expandable-textual-display-block-inline',
      '.d-item-description',
    ]) {
      if (finalResult.description) break;
      for (const element of scopedQuery(selector, 4)) {
        const text = stripHtml(element.textContent);
        if (text.length >= 20) {
          assignField('description', text, 'ebay');
          break;
        }
      }
    }
  }

  // Documents linked from item content.
  let linkCount = 0;
  for (const link of Array.from(rootDocument.querySelectorAll('a[href]'))) {
    if (linkCount >= 250 || finalResult.documents.length >= MAX_DOCUMENTS) break;
    linkCount += 1;
    const href = link.getAttribute('href') ?? '';
    if (!DOCUMENT_PATTERN.test(href)) continue;
    addDocument(href, link.textContent ?? '', 'ebay');
  }

  finalResult.sources = sources;
  return finalResult;
}
