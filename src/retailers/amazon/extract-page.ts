import type { ExtractedCandidate } from '../../capture/types';

/**
 * Amazon product-page adapter extraction (synthetic-fixture verified baseline).
 *
 * IMPORTANT: Injected with chrome.scripting.executeScript({ func }) and also called
 * directly on a parsed DOMParser document for background bulk enrichment; keep completely
 * self-contained (no module-scope runtime helpers/constants). Read-only; no credentials,
 * no auth/CAPTCHA bypass, no cart mutation, no network calls.
 * Regional selector variations require live verification before compatibility claims.
 */
export function extractAmazonProduct(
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
  const IMAGE_NOISE_PATTERN = /\b(logo|icon|sprite|avatar|placeholder|badge|pixel|spacer)\b/i;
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
    if (typeof value !== 'string') return '';
    return value
      .replace(/[\u200e\u200f\u202a-\u202e]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLength);
  };

  const stripHtml = (value: string): string =>
    clean(
      value
        .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]*>/g, ' '),
    );

  const elementText = (
    element: Element | null | undefined,
    maxLength = MAX_TEXT_LENGTH,
  ): string => {
    if (!element) return '';
    const clone = element.cloneNode(true) as Element;
    for (const noise of Array.from(
      clone.querySelectorAll('script, style, noscript, template'),
    )) {
      noise.remove();
    }
    return clean(clone.textContent ?? '', maxLength);
  };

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
    return resolved;
  };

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

  const sources: Record<string, string> = {};
  const imageUrls = new Set<string>();
  const documentUrls = new Set<string>();
  const specificationKeys = new Set<string>();

  const addImage = (value: unknown, source: string, alt = ''): void => {
    const url = resolveImageUrl(value);
    if (!url || imageUrls.has(url) || finalResult.images.length >= MAX_IMAGES) return;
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

  const SCRIPT_NOISE_PATTERN =
    /dpAcrHasRegisteredArcLinkClickAction|P\.when\s*\(|\.declarative\s*\(|window\.ue\b|function\s*\([^)]*\)\s*\{/;
  const REVIEW_LABEL_PATTERN =
    /^(?:customer\s+reviews?|reviews?|ratings?|kundenbewertungen?|bewertungen?|rezensionen?|avis(?:\s+clients?)?|opiniones?(?:\s+de\s+clientes?)?|recensioni(?:\s+dei\s+clienti)?|de[gğ]erlendirmeler|yorumlar)$/i;
  let detailRatingValue = '';
  let detailRatingCount = '';

  const captureReviewSummary = (value: string): void => {
    if (!detailRatingValue) {
      const rating = value.match(
        /(\d+(?:[.,]\d+)?)\s*(?:out of\s*5|\/\s*5|von\s*5|sur\s*5|de\s*5|su\s*5|di\s*5)/i,
      );
      if (rating?.[1]) {
        const normalized = rating[1].replace(',', '.');
        if (Number(normalized) > 0 && Number(normalized) <= 5) {
          detailRatingValue = normalized;
        }
      }
    }
    if (!detailRatingCount) {
      const count =
        value.match(/\(([\d.,\s]+)\)/)?.[1] ??
        value.match(
          /([\d][\d.,\s]*)\s*(?:ratings?|reviews?|bewertungen?|rezensionen?|avis|opiniones?|recensioni|de[gğ]erlendirmeler|yorumlar)/i,
        )?.[1];
      if (count) {
        const digits = count.replace(/[^\d]/g, '');
        if (digits) detailRatingCount = digits;
      }
    }
  };

  const addSpecification = (rawLabel: string, rawValue: string, section: string): void => {
    const label = clean(rawLabel, 200).replace(/[:：]\s*$/g, '').trim();
    const value = clean(rawValue, 1000);
    if (!label || !value || value === '—' || value === '-') return;
    if (REVIEW_LABEL_PATTERN.test(label)) {
      captureReviewSummary(value);
      return;
    }
    if (SCRIPT_NOISE_PATTERN.test(label) || SCRIPT_NOISE_PATTERN.test(value)) return;
    if (finalResult.specifications.length >= MAX_SPECIFICATIONS) return;
    const key = `${section}|${label.toLowerCase()}|${value}`;
    if (specificationKeys.has(key)) return;
    specificationKeys.add(key);
    finalResult.specifications.push({ section, name: label, value });
    sources.specifications = 'amazon';
  };

  const IS_ASIN = /^[A-Z0-9]{10}$/i;
  const extractAsinFromUrl = (value: string): string => {
    try {
      const url = new URL(value, pageUrl);
      const patterns = [
        /\/dp\/([A-Z0-9]{10})(?:[/?]|$)/i,
        /\/gp\/product\/([A-Z0-9]{10})(?:[/?]|$)/i,
        /\/gp\/aw\/d\/([A-Z0-9]{10})(?:[/?]|$)/i,
        /\/product\/([A-Z0-9]{10})(?:[/?]|$)/i,
      ];
      for (const pattern of patterns) {
        const match = url.pathname.match(pattern);
        if (match?.[1]) return match[1].toUpperCase();
      }
      const queryAsin = url.searchParams.get('asin') ?? url.searchParams.get('ASIN');
      if (queryAsin && IS_ASIN.test(queryAsin)) return queryAsin.toUpperCase();
    } catch {
      // Ignore malformed URLs.
    }
    return '';
  };

  const marketCurrency = (() => {
    let host = '';
    try {
      host = new URL(pageUrl).hostname.toLowerCase();
    } catch {
      return 'USD';
    }
    if (host.endsWith('amazon.co.uk')) return 'GBP';
    if (host.endsWith('amazon.com.tr')) return 'TRY';
    if (host.endsWith('amazon.com.au')) return 'AUD';
    if (host.endsWith('amazon.ca')) return 'CAD';
    if (host.endsWith('amazon.co.jp')) return 'JPY';
    if (host.endsWith('amazon.pl')) return 'PLN';
    if (host.endsWith('amazon.se')) return 'SEK';
    if (
      host.endsWith('amazon.de') ||
      host.endsWith('amazon.fr') ||
      host.endsWith('amazon.it') ||
      host.endsWith('amazon.es') ||
      host.endsWith('amazon.nl') ||
      host.endsWith('amazon.com.be')
    ) {
      return 'EUR';
    }
    return 'USD';
  })();

  try {
    const page = new URL(pageUrl);
    finalResult.sourceUrl = resolveUrl(pageUrl) || pageUrl.slice(0, 2048);
    finalResult.retailer = page.hostname.toLowerCase().replace(/^www\./, '').slice(0, 200);
    finalResult.language = clean(rootDocument.documentElement.lang, 20).toLowerCase();
  } catch {
    finalResult.sourceUrl = pageUrl.slice(0, 2048);
  }
  finalResult.pageTitle = clean(rootDocument.title, 500);

  let pageAsin = extractAsinFromUrl(pageUrl);
  const canonicalLink = rootDocument.querySelector('link[rel="canonical"]');
  const canonicalHref = resolveUrl(canonicalLink?.getAttribute('href') ?? '');
  if (!pageAsin && canonicalHref) pageAsin = extractAsinFromUrl(canonicalHref);

  const hiddenAsin = (() => {
    const selectors = [
      'input#ASIN',
      '#addToCart input[name="ASIN"]',
      'input[name="ASIN"]',
      '#averageCustomerReviews[data-asin]',
    ];
    for (const selector of selectors) {
      const element = rootDocument.querySelector(selector);
      if (!element) continue;
      const value =
        element.getAttribute('value') ??
        element.getAttribute('data-asin') ??
        element.getAttribute('content') ??
        '';
      if (IS_ASIN.test(value)) return value.toUpperCase();
    }
    return '';
  })();

  const selectedVariantAsin = (() => {
    const selectedElements = Array.from(
      rootDocument.querySelectorAll(
        '#twister .a-button-selected, #twister .swatchSelect, #twister [aria-checked="true"], [id^="variation_"] .a-button-selected, [id^="variation_"] .swatchSelect',
      ),
    ).slice(0, 30);
    for (const element of selectedElements) {
      const value =
        element.getAttribute('data-defaultasin') ??
        element.getAttribute('data-asin') ??
        element.querySelector('[data-defaultasin]')?.getAttribute('data-defaultasin') ??
        element.querySelector('[data-asin]')?.getAttribute('data-asin') ??
        '';
      if (IS_ASIN.test(value)) return value.toUpperCase();
    }
    return '';
  })();

  const baseAsin = pageAsin || extractAsinFromUrl(canonicalHref) || hiddenAsin || selectedVariantAsin;
  finalResult.retailerProductId = baseAsin;
  finalResult.retailerVariantId =
    selectedVariantAsin || (hiddenAsin && hiddenAsin !== baseAsin ? hiddenAsin : '');
  if (baseAsin) {
    finalResult.identifiers.asin = baseAsin;
    sources['identifiers.asin'] = 'amazon';
  }
  if (finalResult.retailerVariantId) {
    finalResult.identifiers.variantAsin = finalResult.retailerVariantId;
    sources['identifiers.variantAsin'] = 'amazon';
  }

  // Title.
  const titleElement = rootDocument.querySelector('#productTitle, #ebooksProductTitle, #title');
  assignField('name', clean(titleElement?.textContent, MAX_NAME_LENGTH), 'amazon', MAX_NAME_LENGTH);

  // Selected variation controls.
  const dimensionNames: Record<string, string> = {
    color: 'Colour',
    colour: 'Colour',
    size: 'Size',
    style: 'Style',
    pattern: 'Pattern',
    edition: 'Edition',
    configuration: 'Configuration',
    item_package_quantity: 'Package quantity',
    material: 'Material',
    flavor: 'Flavour',
    capacity: 'Capacity',
  };
  const prettyDimension = (raw: string): string => {
    const cleaned = raw
      .replace(/^variation_/i, '')
      .replace(/_name$/i, '')
      .replace(/_/g, ' ')
      .trim();
    return cleaned
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  };

  const addVariation = (key: string, value: string): void => {
    if (!key || !value) return;
    if (Object.keys(finalResult.selectedVariation).length >= 20) return;
    if (!(key in finalResult.selectedVariation)) {
      finalResult.selectedVariation[key] = value;
    }
  };

  for (const container of Array.from(rootDocument.querySelectorAll('[id^="variation_"]')).slice(0, 25)) {
    const containerId = container.id;
    const attr = containerId.replace(/^variation_/i, '').replace(/_name$/i, '');
    if (!/^[a-z0-9_]+$/i.test(attr)) continue;
    const labelText = clean(
      container.querySelector('label, .a-form-label, .prompt')?.textContent ?? '',
      80,
    ).replace(/[:：]\s*$/g, '');
    let value = '';
    const selection = container.querySelector('.selection');
    if (selection) {
      value = clean(selection.textContent, 120);
      if (labelText && value.toLowerCase().startsWith(labelText.toLowerCase())) {
        value = value.slice(labelText.length).replace(/^[:：\s]+/g, '').trim();
      }
    }
    if (!value) {
      const select = container.querySelector('select');
      const selected = (select as HTMLSelectElement | null)?.selectedOptions?.[0];
      if (selected) value = clean(selected.textContent, 120) || clean(selected.value, 120);
    }
    if (!value) {
      const selectedButton = container.querySelector(
        '.a-button-selected, .swatchSelect, [aria-checked="true"]',
      );
      if (selectedButton) {
        value =
          clean(selectedButton.getAttribute('title'), 120) ||
          clean(selectedButton.querySelector('img')?.getAttribute('alt'), 120) ||
          clean(selectedButton.textContent, 120);
      }
    }
    if (!value) continue;
    addVariation(labelText || dimensionNames[attr.toLowerCase()] || prettyDimension(attr), value);
  }

  for (const select of Array.from(
    rootDocument.querySelectorAll(
      'select[id^="native_dropdown_selected_"], select[name^="dropdown_selected_"], select[id^="dropdown_selected_"]',
    ),
  ).slice(0, 20)) {
    const selected = (select as HTMLSelectElement).selectedOptions?.[0];
    if (!selected) continue;
    const value = clean(selected.textContent, 120) || clean(selected.value, 120);
    if (!value) continue;
    const descriptor = `${select.id} ${select.getAttribute('name') ?? ''}`;
    const attrMatch = descriptor.match(/(?:selected_|dropdown_selected_)([a-z0-9_]+)/i);
    const attr = attrMatch?.[1]?.replace(/_name$/i, '') ?? '';
    const labelled = select.id
      ? rootDocument.querySelector(`label[for="${select.id.replace(/"/g, '\\"')}"]`)
      : null;
    const key =
      clean(labelled?.textContent, 80).replace(/[:：]\s*$/g, '') ||
      dimensionNames[attr.toLowerCase()] ||
      (attr ? prettyDimension(attr) : 'Option');
    addVariation(key, value);
  }
  if (Object.keys(finalResult.selectedVariation).length > 0) {
    sources.selectedVariation = 'amazon';
  }

  // Canonical URL preserving variant-defining query params.
  try {
    const page = new URL(pageUrl);
    const canonical = new URL(canonicalHref || pageUrl);
    const canonicalAsin = extractAsinFromUrl(canonical.href) || baseAsin;
    if (canonicalAsin) canonical.pathname = `/dp/${canonicalAsin}`;
    canonical.hash = '';
    canonical.search = '';
    for (const key of ['th', 'psc', 'smid', 'm']) {
      const value = page.searchParams.get(key);
      if (value) canonical.searchParams.set(key, value);
    }
    finalResult.canonicalUrl = canonical.href.slice(0, 2048);
  } catch {
    finalResult.canonicalUrl = finalResult.sourceUrl;
  }

  // Specifications: tables + detail bullets.
  const collectRows = (selector: string, section: string): void => {
    let rows: Element[] = [];
    try {
      rows = Array.from(rootDocument.querySelectorAll(selector)).slice(0, 120);
    } catch {
      return;
    }
    for (const row of rows) {
      const cells = Array.from(row.querySelectorAll('th, td')).filter(
        (cell) => !cell.querySelector('table'),
      );
      if (cells.length >= 2) {
        addSpecification(
          elementText(cells[0], 200),
          elementText(cells[1], 1000),
          section,
        );
      }
    }
  };
  collectRows('#productOverview_feature_div tr', 'Product overview');
  collectRows('#productDetails_techSpec_section_1 tr', 'Technical details');
  collectRows('#productDetails_techSpec_section_2 tr', 'Technical details');
  collectRows('#productDetails_detailBullets_sections1 tr', 'Additional details');
  collectRows('#prodDetails table tr', 'Product details');
  collectRows('#technicalSpecifications_section_1 tr', 'Technical details');

  for (const item of Array.from(
    rootDocument.querySelectorAll(
      '#detailBullets_feature_div li, #detailBulletsWrapper_feature_div li',
    ),
  ).slice(0, 120)) {
    const bold = item.querySelector('.a-text-bold');
    let label = elementText(bold, 200).replace(/[:：]\s*$/g, '');
    let value = '';
    if (bold) {
      let sibling = bold.nextElementSibling;
      while (sibling && !elementText(sibling, 1000)) {
        sibling = sibling.nextElementSibling;
      }
      value = elementText(sibling, 1000);
      if (!value) {
        const full = elementText(item, 1200);
        value = full.replace(elementText(bold, 200), '').replace(/^[:：\s]+/g, '').trim();
      }
    } else {
      const full = elementText(item, 1200);
      const separator = full.search(/[:：]/);
      if (separator > 0) {
        label = full.slice(0, separator).trim();
        value = full.slice(separator + 1).trim();
      }
    }
    if (label && value) addSpecification(label, value, 'Additional details');
  }

  const findDetail = (...names: RegExp[]): string => {
    for (const pattern of names) {
      const match = finalResult.specifications.find((spec) => pattern.test(spec.name));
      if (match?.value) return match.value;
    }
    return '';
  };

  const bylineRaw = clean(rootDocument.querySelector('#bylineInfo')?.textContent ?? '', 250);
  const bylineBrand = bylineRaw
    .replace(/^visit the\s+/i, '')
    .replace(/^brand\s*:\s*/i, '')
    .replace(/^marke\s*:\s*/i, '')
    .replace(/^marque\s*:\s*/i, '')
    .replace(/^marca\s*:\s*/i, '')
    .replace(/^besuchen sie den\s+/i, '')
    .replace(/\s*-?store$/i, '')
    .trim();
  assignField(
    'brand',
    bylineBrand || findDetail(/^brand$/i, /^marke$/i, /^marque$/i, /^marca$/i),
    bylineBrand ? 'amazon' : 'amazon-details',
    300,
  );
  assignField(
    'manufacturer',
    findDetail(/^manufacturer$/i, /^hersteller$/i, /^fabricant$/i, /^fabricante$/i),
    'amazon-details',
    300,
  );
  assignField(
    'model',
    findDetail(
      /^item model number$/i,
      /^model number$/i,
      /^model$/i,
      /^modellnummer$/i,
      /^num[ée]ro de mod[èe]le$/i,
      /^n[úu]mero de modelo$/i,
      /^modelo$/i,
    ),
    'amazon-details',
    200,
  );
  assignField(
    'partNumber',
    findDetail(/^part number$/i, /^partnumber$/i, /^teilenummer$/i, /^num[ée]ro de pi[èe]ce$/i),
    'amazon-details',
    200,
  );
  assignField('sku', findDetail(/^sku$/i, /^item sku$/i), 'amazon-details', 200);

  for (const spec of finalResult.specifications) {
    if (Object.keys(finalResult.identifiers).length >= 20) break;
    const label = spec.name.toLowerCase().replace(/[^a-z0-9]/g, '');
    let key = '';
    if (label === 'asin') key = 'asin';
    else if (label === 'ean' || /^ean\d+$/.test(label)) key = label;
    else if (label === 'upc' || /^upc\d+$/.test(label)) key = label;
    else if (label === 'gtin' || /^gtin\d+$/.test(label)) key = label;
    else if (/^isbn/.test(label)) key = label;
    if (!key || key in finalResult.identifiers) continue;
    const value = clean(spec.value, 200);
    if (!value) continue;
    finalResult.identifiers[key] = value;
    sources[`identifiers.${key}`] = 'amazon-details';
  }

  // Price.
  const parsePriceText = (raw: string): { amount: string; currency: string } => {
    const text = clean(raw, 160);
    if (!text) return { amount: '', currency: '' };
    const numberMatch = text.replace(/[\u00a0]/g, ' ').match(/([0-9][0-9.,' ]*[0-9]|[0-9])/);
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
      if (text.includes('€')) currency = 'EUR';
      else if (text.includes('£')) currency = 'GBP';
      else if (text.includes('₺') || /\bTL\b/i.test(text)) currency = 'TRY';
      else if (text.includes('¥') || text.includes('￥')) currency = 'JPY';
      else if (text.includes('zł')) currency = 'PLN';
      else if (/\bkr\b/i.test(text)) currency = 'SEK';
      else if (text.includes('$')) {
        currency = marketCurrency === 'CAD' || marketCurrency === 'AUD' ? marketCurrency : 'USD';
      }
    }
    return { amount: normalized, currency: currency || marketCurrency };
  };

  const priceSelectors = [
    '#corePrice_feature_div .a-offscreen',
    '#corePriceDisplay_desktop_feature_div .a-offscreen',
    '#apex_desktop .a-offscreen',
    '.priceToPay .a-offscreen',
    '#priceblock_ourprice',
    '#priceblock_dealprice',
    '#priceblock_saleprice',
    '#price_inside_buybox',
    '#newBuyBoxPrice',
    '#tp_price_block_total_price_ww .a-offscreen',
    '.a-price .a-offscreen',
  ];
  for (const selector of priceSelectors) {
    if (finalResult.priceAmount) break;
    let elements: Element[] = [];
    try {
      elements = Array.from(rootDocument.querySelectorAll(selector)).slice(0, 10);
    } catch {
      continue;
    }
    for (const element of elements) {
      const raw = clean(
        element.textContent || element.getAttribute('content') || '',
        160,
      );
      if (!raw) continue;
      const parsed = parsePriceText(raw);
      if (parsed.amount) {
        assignField('priceAmount', parsed.amount, 'amazon', 40);
        assignField('priceCurrency', parsed.currency, 'amazon', 10);
        break;
      }
    }
  }

  // Rating and counts.
  const ratingRaw =
    clean(rootDocument.querySelector('#acrPopover')?.getAttribute('title') ?? '', 120) ||
    clean(
      rootDocument.querySelector('#acrPopover .a-icon-alt, #averageCustomerReviews .a-icon-alt')
        ?.textContent ?? '',
      120,
    );
  const ratingMatch = ratingRaw.match(/(\d+(?:[.,]\d+)?)/);
  if (ratingMatch?.[1]) {
    assignField('ratingValue', ratingMatch[1].replace(',', '.'), 'amazon', 40);
    assignField('ratingScale', '5', 'amazon', 40);
  } else if (detailRatingValue) {
    assignField('ratingValue', detailRatingValue, 'amazon-details', 40);
    assignField('ratingScale', '5', 'amazon-details', 40);
  }
  const ratingCountRaw = clean(
    rootDocument.querySelector('#acrCustomerReviewText')?.textContent ?? '',
    120,
  );
  const ratingCountMatch = ratingCountRaw.match(/(\d[\d.,\s]*\d|\d)/);
  if (ratingCountMatch?.[0]) {
    const digits = ratingCountMatch[0].replace(/[^\d]/g, '');
    if (digits) assignField('ratingCount', digits, 'amazon', 40);
  } else if (detailRatingCount) {
    assignField('ratingCount', detailRatingCount, 'amazon-details', 40);
  }

  // Availability, seller, shipping.
  const availabilityText = clean(
    rootDocument.querySelector('#availability')?.textContent ??
      rootDocument.querySelector('#outOfStock')?.textContent ??
      '',
    120,
  );
  assignField('availability', availabilityText, 'amazon', 120);

  const sellerProfile = clean(
    rootDocument.querySelector('#sellerProfileTriggerId')?.textContent ?? '',
    200,
  );
  const merchantInfo = clean(rootDocument.querySelector('#merchant-info')?.textContent ?? '', 300);
  const sellerMatch = merchantInfo.match(
    /(?:sold by|verkauft von|vendu par|vendido por)\s+(.+?)(?:\.|$)/i,
  );
  const sellerText = sellerProfile || clean(sellerMatch?.[1] ?? '', 200) || merchantInfo;
  assignField('seller', sellerText.replace(/\.$/g, ''), 'amazon', 300);

  const deliveryText = clean(
    rootDocument.querySelector(
      '#deliveryBlockMessage, #mir-layout-DELIVERY_BLOCK, #priceBadging_feature_div, #ourprice_shippingmessage',
    )?.textContent ?? '',
    400,
  );
  if (deliveryText) {
    if (
      /(free (delivery|shipping)|kostenlos(er)? versand|livraison gratuite|env[ií]o gratis|spedizione gratuita)/i.test(
        deliveryText,
      )
    ) {
      finalResult.shippingAmount = '0.00';
      finalResult.shippingCurrency = finalResult.priceCurrency || marketCurrency;
      sources.shippingAmount = 'amazon-delivery';
    } else {
      const shippingMatch = deliveryText.match(
        /(\d+(?:[.,]\d{2})?)\s*(?:€|\$|£|₺)?\s*(?:delivery|shipping|versand|livraison|env[ií]o)/i,
      );
      if (shippingMatch?.[1]) {
        const parsedShipping = parsePriceText(
          shippingMatch[0].replace(/(?:delivery|shipping|versand|livraison|env[ií]o).*$/i, ''),
        );
        if (parsedShipping.amount) {
          finalResult.shippingAmount = parsedShipping.amount;
          finalResult.shippingCurrency = parsedShipping.currency;
          sources.shippingAmount = 'amazon-delivery';
        }
      }
    }
  }

  // Description.
  const descriptionElement = rootDocument.querySelector(
    '#productDescription, #bookDescription_feature_div',
  );
  let description = descriptionElement
    ? clean(descriptionElement.textContent, MAX_TEXT_LENGTH)
    : '';
  if (!description) {
    const bullets = Array.from(
      rootDocument.querySelectorAll('#feature-bullets ul li, #featurebullets_feature_div li'),
    )
      .slice(0, 10)
      .map((item) => clean(item.textContent, 600))
      .filter(Boolean);
    description = bullets.join(' • ').slice(0, MAX_TEXT_LENGTH);
  }
  assignField('description', stripHtml(description), 'amazon', MAX_TEXT_LENGTH);

  // Images: main product image first, then gallery images.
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

  const imageSeenElements = new Set<Element>();
  const addImageElement = (image: Element, requireHighRes = false): void => {
    if (imageSeenElements.has(image) || finalResult.images.length >= MAX_IMAGES) return;
    imageSeenElements.add(image);
    if (image.closest('video, #main-video-container, [data-video-url]')) return;
    const classText = typeof image.className === 'string' ? image.className : '';
    const raw = bestImageSource(image);
    const resolved = resolveImageUrl(raw);
    if (!resolved || IMAGE_NOISE_PATTERN.test(resolved) || IMAGE_NOISE_PATTERN.test(classText)) {
      return;
    }
    if (requireHighRes && !(image.hasAttribute('data-old-hires') || image.hasAttribute('data-a-dynamic-image'))) {
      return;
    }
    addImage(resolved, 'amazon', image.getAttribute('alt') ?? '');
  };

  for (const selector of [
    '#landingImage',
    '#imgBlkFront',
    '#main-image',
    '#main-image-container img',
    '[data-testid="main-image"]',
  ]) {
    let elements: Element[] = [];
    try {
      elements = Array.from(rootDocument.querySelectorAll(selector)).slice(0, 5);
    } catch {
      continue;
    }
    for (const element of elements) addImageElement(element);
  }
  for (const image of Array.from(
    rootDocument.querySelectorAll('#altImages img, #imageBlock img, #thumbImages img'),
  ).slice(0, 60)) {
    addImageElement(image);
  }
  for (const image of Array.from(rootDocument.querySelectorAll('img[data-old-hires]')).slice(0, 40)) {
    addImageElement(image);
  }

  // Documents.
  let anchorCount = 0;
  for (const anchor of Array.from(rootDocument.querySelectorAll('a[href]'))) {
    if (anchorCount >= 300 || finalResult.documents.length >= MAX_DOCUMENTS) break;
    anchorCount += 1;
    const resolved = resolveUrl(anchor.getAttribute('href'));
    if (!resolved || VIDEO_PATTERN.test(resolved)) continue;
    const label = clean(anchor.textContent, 200);
    if (!DOCUMENT_PATTERN.test(resolved) && !DOCUMENT_LABEL_PATTERN.test(label)) continue;
    addDocument(resolved, label || anchor.getAttribute('download') || '', 'amazon');
  }

  finalResult.sources = sources;
  return finalResult;
}
