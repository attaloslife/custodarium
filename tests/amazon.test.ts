import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it } from 'vitest';
import { extractAmazonProduct } from '../src/retailers/amazon/extract-page';
import { discoverAmazonListInPage } from '../src/retailers/amazon/discover-page';
import {
  AMAZON_MARKETS,
  detectAmazonPageType,
  extractAmazonAsin,
  getAmazonCapabilities,
  getAmazonMarket,
  isAmazonHost,
  isAmazonProductUrl,
  normalizeAmazonUrl,
} from '../src/retailers/amazon/detect';
import { captureAdapterForUrl, selectRetailerIdForUrl } from '../src/retailers/registry';

const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');

function withPage<T>(html: string, url: string, callback: () => T): T {
  const dom = new JSDOM(html, { url });
  Object.defineProperty(globalThis, 'document', {
    value: dom.window.document,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'location', {
    value: dom.window.location,
    configurable: true,
    writable: true,
  });
  try {
    return callback();
  } finally {
    dom.window.close();
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else Reflect.deleteProperty(globalThis, 'document');
    if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation);
    else Reflect.deleteProperty(globalThis, 'location');
  }
}

afterEach(() => {
  if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
  if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation);
});

describe('Amazon regional domains, URLs and adapter selection', () => {
  it('recognises the approved Amazon marketplace domains and currencies', () => {
    expect(AMAZON_MARKETS).toHaveLength(14);
    expect(getAmazonMarket('www.amazon.de')).toEqual({
      domain: 'amazon.de',
      currency: 'EUR',
      language: 'de',
    });
    expect(getAmazonMarket('amazon.co.uk')?.currency).toBe('GBP');
    expect(getAmazonMarket('www.amazon.com.tr')?.currency).toBe('TRY');
    expect(getAmazonMarket('www.amazon.ca')?.currency).toBe('CAD');
    expect(getAmazonMarket('www.amazon.com.au')?.currency).toBe('AUD');
    expect(getAmazonMarket('www.amazon.co.jp')?.currency).toBe('JPY');
    expect(getAmazonMarket('www.amazon.com.be')?.domain).toBe('amazon.com.be');
    expect(getAmazonMarket('www.amazon.se')?.currency).toBe('SEK');
    expect(isAmazonHost('smile.amazon.com')).toBe(true);
    expect(isAmazonHost('amazon.com.evil.test')).toBe(false);
    expect(isAmazonHost('notamazon.com')).toBe(false);
    expect(isAmazonHost('example.test')).toBe(false);
  });

  it('extracts ASINs and detects page types', () => {
    expect(extractAmazonAsin('https://www.amazon.com/dp/B0ABC12345?th=1')).toBe('B0ABC12345');
    expect(extractAmazonAsin('https://www.amazon.de/gp/product/b0abc12345/ref=x')).toBe(
      'B0ABC12345',
    );
    expect(extractAmazonAsin('https://www.amazon.com/gp/aw/d/B0ABC12345')).toBe('B0ABC12345');
    expect(extractAmazonAsin('https://www.amazon.com/product/B0ABC12345')).toBe('B0ABC12345');
    expect(extractAmazonAsin('https://www.amazon.com/anything?asin=B0ABC12345')).toBe('B0ABC12345');
    expect(extractAmazonAsin('https://example.test/dp/B0ABC12345')).toBeNull();
    expect(extractAmazonAsin('https://www.amazon.com/dp/short')).toBeNull();

    expect(detectAmazonPageType('https://www.amazon.com/dp/B0ABC12345')).toBe('product');
    expect(detectAmazonPageType('https://www.amazon.com/gp/cart/view.html')).toBe('cart');
    expect(detectAmazonPageType('https://www.amazon.com/hz/wishlist/ls/ABC')).toBe('wishlist');
    expect(detectAmazonPageType('https://www.amazon.com/s?k=drill')).toBe('search');
    expect(detectAmazonPageType('https://example.test/dp/B0ABC12345')).toBe('unknown');

    expect(isAmazonProductUrl('https://www.amazon.de/Some-Title/dp/B0ABC12345?ref=x')).toBe(true);
    expect(isAmazonProductUrl('https://www.amazon.de/gp/cart/view.html')).toBe(false);
  });

  it('normalises Amazon URLs while preserving variant query parameters', () => {
    expect(
      normalizeAmazonUrl(
        'https://WWW.Amazon.de/Logitech-Mouse/dp/b0abc12345/ref=sr_1_1?qid=123&th=1&psc=1&utm_source=x',
      ),
    ).toBe('https://www.amazon.de/dp/B0ABC12345?th=1&psc=1');
    expect(
      normalizeAmazonUrl('https://www.amazon.co.uk/gp/product/B0ABC12345?smid=A1&ref=abc#top'),
    ).toBe('https://www.amazon.co.uk/dp/B0ABC12345?smid=A1');
    expect(normalizeAmazonUrl('https://example.test/foo')).toBe('https://example.test/foo');
  });

  it('selects the Amazon adapter for Amazon product URLs and universal otherwise', () => {
    expect(selectRetailerIdForUrl('https://www.amazon.com/dp/B0ABC12345')).toBe('amazon');
    expect(selectRetailerIdForUrl('https://www.amazon.de/Some-Title/dp/B0ABC12345')).toBe(
      'amazon',
    );
    expect(selectRetailerIdForUrl('https://www.amazon.com/gp/cart/view.html')).toBe('universal');
    expect(selectRetailerIdForUrl('https://example.test/dp/B0ABC12345')).toBe('universal');
    expect(selectRetailerIdForUrl(undefined)).toBe('universal');

    const amazon = captureAdapterForUrl('https://www.amazon.co.uk/dp/B0ABC12345');
    expect(amazon.id).toBe('amazon');
    expect(amazon.name).toBe('Amazon');
    expect(amazon.capabilities.productCapture).toBe(true);
    expect(amazon.capabilities.listDiscovery).toEqual(['wishlist', 'cart', 'saved-for-later']);
    expect(captureAdapterForUrl('https://example.test/product/1').id).toBe('universal');
    expect(getAmazonCapabilities().listDiscovery).toContain('saved-for-later');
  });
});

describe('Amazon product page extraction (synthetic fixture)', () => {
  const amazonFixture = `<!doctype html>
  <html lang="en">
    <head>
      <title>Logitech MX Master 4 — Amazon.de</title>
      <link rel="canonical" href="https://www.amazon.de/dp/B0PARENT01" />
    </head>
    <body>
      <span id="productTitle">  Logitech MX Master 4 Ergonomisches Wireless Mouse  </span>
      <a id="bylineInfo" href="/stores/Logitech">Visit the Logitech Store</a>
      <div id="averageCustomerReviews">
        <span id="acrPopover" title="4.7 out of 5 stars"><i class="a-icon-alt">4.7 out of 5 stars</i></span>
        <span id="acrCustomerReviewText">1,234 ratings</span>
      </div>
      <div id="twister">
        <div id="variation_color_name">
          <label>Colour:</label>
          <span class="selection">Graphite</span>
          <li class="swatchSelect" data-defaultasin="B0CHILD001"><img alt="Graphite" /></li>
        </div>
        <div id="variation_size_name">
          <label>Size:</label>
          <select id="native_dropdown_selected_size_name">
            <option value="0">Select</option>
            <option selected value="1">Large</option>
          </select>
        </div>
      </div>
      <input id="ASIN" name="ASIN" type="hidden" value="B0CHILD001" />
      <div id="corePrice_feature_div">
        <span class="a-price"><span class="a-offscreen">89,90 €</span></span>
      </div>
      <div id="availability"><span>In Stock</span></div>
      <a id="sellerProfileTriggerId">Logitech Official</a>
      <div id="merchant-info">Ships from and sold by Logitech Official.</div>
      <div id="deliveryBlockMessage">FREE delivery Monday</div>
      <div id="productOverview_feature_div">
        <table>
          <tr><td>Brand</td><td>Logitech</td></tr>
          <tr><td>Model</td><td>MX Master 4</td></tr>
          <tr><td>Connectivity</td><td>Wireless</td></tr>
        </table>
      </div>
      <div id="productDetails_techSpec_section_1">
        <table>
          <tr><th>Battery Life</th><td>70 Days</td></tr>
          <tr><th>Weight</th><td>141 g</td></tr>
        </table>
      </div>
      <div id="detailBullets_feature_div">
        <ul>
          <li><span class="a-text-bold">ASIN:</span><span> B0PARENT01</span></li>
          <li><span class="a-text-bold">Manufacturer:</span><span> Logitech</span></li>
          <li><span class="a-text-bold">Item model number:</span><span> 910-007</span></li>
          <li><span class="a-text-bold">EAN:</span><span> 5099206123456</span></li>
        </ul>
      </div>
      <div id="feature-bullets">
        <ul>
          <li><span class="a-list-item">Ergonomic shape</span></li>
          <li><span class="a-list-item">USB-C charging</span></li>
        </ul>
      </div>
      <div id="imageBlock">
        <img id="landingImage" src="/images/I/main._SS40_.jpg" data-old-hires="/images/I/main._SL1500_.jpg" alt="Logitech MX Master 4" />
        <div id="altImages">
          <img src="/images/I/side._SS40_.jpg" data-old-hires="/images/I/side._SL1500_.jpg" alt="Side view" />
          <img src="/images/I/dynamic-small.jpg" data-a-dynamic-image='{"https://www.amazon.de/images/I/dynamic-small.jpg":[300,300],"https://www.amazon.de/images/I/dynamic-large.jpg":[1500,1500]}' alt="Detail view" />
        </div>
      </div>
      <a href="/docs/manual.pdf">User manual</a>
      <a href="/media/video.mp4">Product video</a>
    </body>
  </html>`;

  it('extracts product, selected variation, ASIN, pricing, specs, rating, images and documents', () => {
    const result = withPage(
      amazonFixture,
      'https://www.amazon.de/Logitech-Mouse/dp/B0PARENT01?th=1&psc=1&ref=sr_1_1',
      () => extractAmazonProduct(),
    );

    expect(result.name).toBe('Logitech MX Master 4 Ergonomisches Wireless Mouse');
    expect(result.retailer).toBe('amazon.de');
    expect(result.retailerProductId).toBe('B0PARENT01');
    expect(result.retailerVariantId).toBe('B0CHILD001');
    expect(result.identifiers).toMatchObject({
      asin: 'B0PARENT01',
      variantAsin: 'B0CHILD001',
      ean: '5099206123456',
    });
    expect(result.selectedVariation).toEqual({ Colour: 'Graphite', Size: 'Large' });
    expect(result.canonicalUrl).toBe('https://www.amazon.de/dp/B0PARENT01?th=1&psc=1');
    expect(result.sourceUrl).toContain('ref=sr_1_1');

    expect(result.brand).toBe('Logitech');
    expect(result.manufacturer).toBe('Logitech');
    expect(result.model).toBe('910-007');
    expect(result.priceAmount).toBe('89.90');
    expect(result.priceCurrency).toBe('EUR');
    expect(result.shippingAmount).toBe('0.00');
    expect(result.shippingCurrency).toBe('EUR');
    expect(result.availability).toBe('In Stock');
    expect(result.seller).toBe('Logitech Official');
    expect(result.ratingValue).toBe('4.7');
    expect(result.ratingScale).toBe('5');
    expect(result.ratingCount).toBe('1234');
    expect(result.description).toBe('Ergonomic shape • USB-C charging');

    expect(result.specifications.map((spec) => `${spec.name}=${spec.value}`)).toEqual(
      expect.arrayContaining([
        'Brand=Logitech',
        'Model=MX Master 4',
        'Connectivity=Wireless',
        'Battery Life=70 Days',
        'Weight=141 g',
        'ASIN=B0PARENT01',
        'Manufacturer=Logitech',
        'Item model number=910-007',
        'EAN=5099206123456',
      ]),
    );
    expect(result.specifications.length).toBeLessThanOrEqual(100);
    expect(result.sources.specifications).toBe('amazon');

    expect(result.images.map((image) => image.url)).toEqual([
      'https://www.amazon.de/images/I/main._SL1500_.jpg',
      'https://www.amazon.de/images/I/side._SL1500_.jpg',
      'https://www.amazon.de/images/I/dynamic-large.jpg',
    ]);
    expect(result.documents).toEqual([
      {
        url: 'https://www.amazon.de/docs/manual.pdf',
        label: 'User manual',
        source: 'amazon',
      },
    ]);
  });

  it('cleans Amazon inline script noise from Additional details and parses fallback review summary', () => {
    const result = withPage(
      `<!doctype html><html><head>
        <link rel="canonical" href="https://www.amazon.com/dp/B0NOISE001" />
      </head><body>
        <span id="productTitle">Noisy Rating Product</span>
        <div id="productDetails_detailBullets_sections1">
          <table>
            <tr>
              <th>Customer Reviews</th>
              <td>
                4.8 4.8 out of 5 stars (361)
                <script>
                  var dpAcrHasRegisteredArcLinkClickAction;
                  P.when('A', 'ready').execute(function(A) {
                    A.declarative('acrLink-click-metrics', 'click', function(event) {
                      if (window.ue) { ue.count("acrLinkClickCount", 1); }
                    });
                  });
                </script>
                4.8 out of 5 stars
              </td>
            </tr>
            <tr>
              <th>Special Features</th>
              <td>Brushless motor<script>window.ue && window.ue.count("noise", 1);</script></td>
            </tr>
            <tr>
              <th>Script Only</th>
              <td><script>var hidden = "junk";</script>Cleaned value</td>
            </tr>
          </table>
        </div>
      </body></html>`,
      'https://www.amazon.com/dp/B0NOISE001',
      () => extractAmazonProduct(),
    );

    expect(result.ratingValue).toBe('4.8');
    expect(result.ratingScale).toBe('5');
    expect(result.ratingCount).toBe('361');
    expect(result.specifications.map((spec) => spec.name)).not.toContain('Customer Reviews');
    expect(result.specifications).toContainEqual({
      section: 'Additional details',
      name: 'Special Features',
      value: 'Brushless motor',
    });
    expect(result.specifications).toContainEqual({
      section: 'Additional details',
      name: 'Script Only',
      value: 'Cleaned value',
    });
    expect(
      result.specifications.every(
        (spec) => !/dpAcrHasRegisteredArcLinkClickAction|P\.when\(|window\.ue/.test(spec.value),
      ),
    ).toBe(true);
  });

  it('handles marketplace currency/format variations and missing optional fields', () => {
    const usResult = withPage(
      `<!doctype html><html><head>
        <link rel="canonical" href="https://www.amazon.com/dp/B0USASIN01" />
      </head><body>
        <span id="productTitle">US Product</span>
        <div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">$1,299.99</span></span></div>
        <div id="acrPopover" title="4.2 out of 5 stars"></div>
        <span id="acrCustomerReviewText">12,345 ratings</span>
        <a id="bylineInfo">Brand: Acme</a>
      </body></html>`,
      'https://www.amazon.com/dp/B0USASIN01',
      () => extractAmazonProduct(),
    );
    expect(usResult.priceAmount).toBe('1299.99');
    expect(usResult.priceCurrency).toBe('USD');
    expect(usResult.ratingValue).toBe('4.2');
    expect(usResult.ratingCount).toBe('12345');
    expect(usResult.brand).toBe('Acme');
    expect(usResult.description).toBe('');
    expect(usResult.seller).toBe('');
    expect(usResult.shippingAmount).toBe('');
    expect(usResult.images).toEqual([]);

    const jpResult = withPage(
      `<!doctype html><html><head>
        <link rel="canonical" href="https://www.amazon.co.jp/dp/B0JPASIN01" />
      </head><body>
        <span id="productTitle">JP Product</span>
        <div id="corePrice_feature_div"><span class="a-offscreen">￥12,800</span></div>
      </body></html>`,
      'https://www.amazon.co.jp/dp/B0JPASIN01',
      () => extractAmazonProduct(),
    );
    expect(jpResult.priceAmount).toBe('12800');
    expect(jpResult.priceCurrency).toBe('JPY');
  });
});

describe('Amazon list discovery foundation (read-only synthetic fixtures)', () => {
  it('discovers wishlist items, prices, images and next-page link', () => {
    const result = withPage(
      `<!doctype html><html><body>
        <ul id="g-items">
          <li data-id="w1">
            <div class="wishlist-item" data-asin="b0wish0001">
              <a href="/dp/B0WISH0001/ref=wl">Cordless Drill</a>
              <img src="https://m.media-amazon.com/images/I/drill.jpg" alt="Drill" />
              <span class="a-price"><span class="a-offscreen">$49.99</span></span>
            </div>
          </li>
          <li data-id="w2">
            <div class="wishlist-item" data-asin="B0WISH0002">
              <a href="/gp/product/B0WISH0002">Workshop Lamp</a>
              <span class="a-price"><span class="a-offscreen">$19.50</span></span>
            </div>
          </li>
          <li><div data-asin="not-an-asin"><a href="/dp/BAD">Bad</a></div></li>
        </ul>
        <a rel="next" href="/hz/wishlist/ls/ABC?page=2">Next</a>
      </body></html>`,
      'https://www.amazon.com/hz/wishlist/ls/ABC',
      () => discoverAmazonListInPage(),
    );

    expect(result.retailer).toBe('amazon');
    expect(result.pageType).toBe('wishlist');
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      retailer: 'amazon',
      retailerProductId: 'B0WISH0001',
      title: 'Cordless Drill',
      url: 'https://www.amazon.com/dp/B0WISH0001/ref=wl',
      imageUrl: 'https://m.media-amazon.com/images/I/drill.jpg',
      priceText: '$49.99',
      listType: 'wishlist',
      position: 0,
    });
    expect(result.items[1]?.retailerProductId).toBe('B0WISH0002');
    expect(result.nextPageUrl).toBe('https://www.amazon.com/hz/wishlist/ls/ABC?page=2');
  });

  it('discovers private/lazy wishlist items without data-asin containers via product links', () => {
    const result = withPage(
      `<!doctype html><html><body>
        <header><a href="/dp/B0HEADER01">Header promo</a></header>
        <div id="wishlist-page">
          <ul id="g-items">
            <li data-id="w1" class="g-item-sortable">
              <a id="itemName_w1" class="a-link-normal" href="/dp/B0PRIV0001/ref=cm_wl_huc_item">Private Wishlist Drill</a>
              <img data-old-hires="https://m.media-amazon.com/images/I/private-drill.jpg" alt="Private Wishlist Drill" />
              <span class="a-price"><span class="a-offscreen">€39.99</span></span>
            </li>
            <li data-id="w2">
              <a href="/gp/product/B0PRIV0002/ref=cm_wl_huc_item">Private Wishlist Lamp</a>
              <img src="https://m.media-amazon.com/images/I/private-lamp.jpg" />
              <span class="a-offscreen">€19.50</span>
            </li>
          </ul>
          <div class="recommendations-carousel">
            <a href="/dp/B0RECO0001">Recommended only</a>
            <img src="https://m.media-amazon.com/images/I/reco.jpg" />
          </div>
        </div>
        <aside data-id="promo-visa">
          <a href="/dp/B0VISA0001">Amazon Visa</a>
          <img src="https://m.media-amazon.com/images/I/visa.jpg" />
          <span class="a-offscreen">0 €</span>
        </aside>
        <div data-id="promo-payments">
          <a href="/dp/B0PAY00001">Monthly Payments</a>
          <img src="https://m.media-amazon.com/images/I/pay.jpg" />
          <span class="a-offscreen">0 €</span>
        </div>
      </body></html>`,
      'https://www.amazon.de/hz/wishlist/ls/PRIVATE?ref_=wl_share',
      () => discoverAmazonListInPage(),
    );
    expect(result.pageType).toBe('wishlist');
    expect(result.items.map((item) => item.retailerProductId)).toEqual([
      'B0PRIV0001',
      'B0PRIV0002',
    ]);
    expect(result.items[0]).toMatchObject({
      title: 'Private Wishlist Drill',
      priceText: '€39.99',
      imageUrl: 'https://m.media-amazon.com/images/I/private-drill.jpg',
      listType: 'wishlist',
      url: 'https://www.amazon.de/dp/B0PRIV0001/ref=cm_wl_huc_item',
    });
    expect(result.items[1]?.retailerProductId).toBe('B0PRIV0002');
  });

  it('filters promotional financial widgets and sponsored items from wishlist discovery', () => {
    const result = withPage(
      `<!doctype html><html><body>
        <main>
          <div class="wishlist-item" data-id="real1">
            <a href="/dp/B0REAL0001">Real Wishlist Drill</a>
            <img src="https://m.media-amazon.com/images/I/real.jpg" />
            <span class="a-price"><span class="a-offscreen">€45.00</span></span>
          </div>
          <div class="wishlist-item" data-id="sponsored1">
            <span>Sponsored</span>
            <a href="/dp/B0SPON0001">Sponsored Lookalike</a>
            <img src="https://m.media-amazon.com/images/I/spon.jpg" />
            <span class="a-offscreen">€20.00</span>
          </div>
          <div data-id="visa1">
            <a href="/dp/B0VISA0002">Amazon Visa</a>
            <img src="https://m.media-amazon.com/images/I/visa.jpg" />
            <span class="a-offscreen">0 €</span>
          </div>
          <div data-id="amex1">
            <a href="/dp/B0AMEX0001">Amazon Business Amex Card</a>
            <img src="https://m.media-amazon.com/images/I/amex.jpg" />
            <span class="a-offscreen">0 €</span>
          </div>
        </main>
      </body></html>`,
      'https://www.amazon.de/hz/wishlist/ls/PRIVATE2',
      () => discoverAmazonListInPage(),
    );
    expect(result.items.map((item) => item.retailerProductId)).toEqual(['B0REAL0001']);
    expect(result.items.map((item) => item.title)).toEqual(['Real Wishlist Drill']);
  });

  it('discovers more than 500 Amazon wishlist items up to the 1000-item cap', () => {
    const markup = Array.from({ length: 516 }, (_, index) => {
      const asin = `A${String(index).padStart(9, '0')}`;
      return `<li class="g-item-sortable" data-id="${asin}">
        <a id="itemName_${index}" href="/dp/${asin}">Wishlist Item ${index}</a>
        <span class="a-offscreen">EUR ${index + 1},00</span>
      </li>`;
    }).join('');
    const result = withPage(
      `<!doctype html><html><body><ul id="g-items">${markup}</ul><div id="endOfListMarker">End of list</div></body></html>`,
      'https://www.amazon.de/hz/wishlist/ls/LARGE',
      () => discoverAmazonListInPage(),
    );
    expect(result.pageType).toBe('wishlist');
    expect(result.items).toHaveLength(516);
    expect(result.items[0]?.retailerProductId).toBe('A000000000');
    expect(result.items[515]?.retailerProductId).toBe('A000000515');
    expect(result.items.every((entry, index) => entry.position === index)).toBe(true);
  });

  it('distinguishes cart and Saved for Later items and ignores non-Amazon pages', () => {
    const cart = withPage(
      `<!doctype html><html><body>
        <div data-name="Active Items">
          <div class="sc-list-item" data-asin="B0CART0001">
            <a href="/dp/B0CART0001">Cart Item</a>
            <span class="a-offscreen">€12.00</span>
          </div>
        </div>
        <div id="saved-for-later">
          <div class="sc-list-item" data-asin="B0SAVE0001">
            <a href="/dp/B0SAVE0001">Saved Item</a>
          </div>
        </div>
      </body></html>`,
      'https://www.amazon.de/gp/cart/view.html',
      () => discoverAmazonListInPage(),
    );
    expect(cart.pageType).toBe('cart');
    expect(cart.items.map((item) => [item.retailerProductId, item.listType])).toEqual([
      ['B0CART0001', 'cart'],
      ['B0SAVE0001', 'saved-for-later'],
    ]);

    const outside = withPage(
      `<!doctype html><html><body><div data-asin="B0ABC12345"><a href="/dp/B0ABC12345">X</a></div></body></html>`,
      'https://example.test/hz/wishlist/ls/ABC',
      () => discoverAmazonListInPage(),
    );
    expect(outside).toEqual({ retailer: 'amazon', pageType: 'unknown', items: [] });
  });

  it('classifies current cart markup and localized Saved-for-Later sections correctly', () => {
    const result = withPage(
      `<!doctype html><html><body>
        <div id="sc-active-cart">
          <div id="activeCartViewForm" data-name="Active Items">
            <div class="sc-list-item" data-asin="B0ACTIVE01">
              <a href="/gp/product/B0ACTIVE01">Active Cart Lamp</a>
              <img src="https://m.media-amazon.com/images/I/active.jpg" />
              <span class="a-offscreen">€25.00</span>
            </div>
          </div>
        </div>
        <div id="sc-saved-cart">
          <div id="savedCartViewForm">
            <h2>Saved for later</h2>
            <div class="sc-list-item" data-asin="B0SAVED001">
              <a href="/dp/B0SAVED001/ref=cm_cr">Saved Via Data Asin</a>
              <img src="https://m.media-amazon.com/images/I/saved1.jpg" />
              <span class="a-offscreen">€15.00</span>
            </div>
            <div class="a-row">
              <a id="itemName_saved2" href="/dp/B0SAVED002/ref=cm_cr">Saved Link Only</a>
              <img src="https://m.media-amazon.com/images/I/saved2.jpg" />
            </div>
          </div>
        </div>
        <div class="cart-section">
          <h3>Gespeichert für später</h3>
          <div data-asin="B0SAVED003">
            <a href="/dp/B0SAVED003">German Saved Item</a>
          </div>
        </div>
      </body></html>`,
      'https://www.amazon.de/gp/cart/view.html?ref_=nav_cart',
      () => discoverAmazonListInPage(),
    );
    expect(result.pageType).toBe('cart');
    const classified = result.items.map((item) => [item.retailerProductId, item.listType]);
    expect(classified).toHaveLength(4);
    expect(classified).toEqual(
      expect.arrayContaining([
        ['B0ACTIVE01', 'cart'],
        ['B0SAVED001', 'saved-for-later'],
        ['B0SAVED002', 'saved-for-later'],
        ['B0SAVED003', 'saved-for-later'],
      ]),
    );
    expect(result.items.find((item) => item.retailerProductId === 'B0SAVED002')).toMatchObject({
      title: 'Saved Link Only',
      listType: 'saved-for-later',
    });
  });
});
