import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
// AliExpress obfuscated wishlist cards and embedded-state product fallback coverage.
import {
  buildAliExpressSearchUrl,
  fetchAliExpressRatingFromSearch,
  parseAliExpressSearchRating,
} from '../src/bulk/aliexpress-rating';
import { discoverListFromUrl } from '../src/bulk/discover';
import { enrichProductFromUrl } from '../src/bulk/enrich';
import { discoveryToHandoff } from '../src/bulk/handoff';
import { parsePastedUrls } from '../src/bulk/urls';
import {
  aliexpressRetailerHost,
  detectAliExpressPageType,
  extractAliExpressProductId,
  isAliExpressHost,
  isAliExpressListUrl,
  normalizeAliExpressUrl,
} from '../src/retailers/aliexpress/detect';
import { discoverAliExpressListInPage } from '../src/retailers/aliexpress/discover-page';
import { extractAliExpressProduct } from '../src/retailers/aliexpress/extract-page';
import {
  detectEbayPageType,
  extractEbayItemId,
  getEbayMarket,
  isEbayHost,
  isEbayListUrl,
  normalizeEbayUrl,
} from '../src/retailers/ebay/detect';
import { discoverEbayListInPage } from '../src/retailers/ebay/discover-page';
import { extractEbayProduct } from '../src/retailers/ebay/extract-page';
import {
  captureAdapterForUrl,
  listDiscoveryAdapterForUrl,
  selectRetailerIdForUrl,
} from '../src/retailers/registry';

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

describe('AliExpress detection and URL normalisation', () => {
  it('detects hosts, page types and product IDs', () => {
    expect(isAliExpressHost('www.aliexpress.com')).toBe(true);
    expect(isAliExpressHost('de.aliexpress.com')).toBe(true);
    expect(isAliExpressHost('aliexpress.us')).toBe(true);
    expect(isAliExpressHost('aliexpress.com.evil.test')).toBe(false);
    expect(isAliExpressHost('example.test')).toBe(false);
    expect(aliexpressRetailerHost('de.aliexpress.com')).toBe('aliexpress.com');
    expect(aliexpressRetailerHost('www.aliexpress.us')).toBe('aliexpress.us');

    expect(
      extractAliExpressProductId(
        'https://www.aliexpress.com/item/1005006123456789.html?spm=a2g0o',
      ),
    ).toBe('1005006123456789');
    expect(
      extractAliExpressProductId('https://www.aliexpress.com/item/1005006123456789.html'),
    ).toBe('1005006123456789');
    expect(
      extractAliExpressProductId('https://www.aliexpress.com/x?productId=1005006123456789'),
    ).toBe('1005006123456789');
    expect(extractAliExpressProductId('https://www.aliexpress.com/w/wholesale-drill.html')).toBeNull();

    expect(
      detectAliExpressPageType('https://www.aliexpress.com/item/1005006123456789.html'),
    ).toBe('product');
    expect(
      detectAliExpressPageType('https://www.aliexpress.com/p/wishlist/index.html'),
    ).toBe('wishlist');
    expect(
      detectAliExpressPageType('https://www.aliexpress.com/p/wish-manage/index.html'),
    ).toBe('wishlist');
    expect(
      detectAliExpressPageType(
        'https://my.aliexpress.com/wishlist/wish_list_product_list.htm',
      ),
    ).toBe('wishlist');
    expect(
      detectAliExpressPageType('https://www.aliexpress.com/p/wishlist/index.html#/wishlist'),
    ).toBe('wishlist');
    expect(detectAliExpressPageType('https://www.aliexpress.com/store/cart')).toBe('cart');
    expect(detectAliExpressPageType('https://www.aliexpress.com/w/wholesale-drill.html')).toBe(
      'search',
    );
    expect(
      detectAliExpressPageType('https://www.aliexpress.com/w/wholesale-wish%20list%20items.html'),
    ).toBe('search');
    expect(detectAliExpressPageType('https://www.aliexpress.com/')).toBe('unknown');
    expect(
      isAliExpressListUrl('https://www.aliexpress.com/p/wishlist/index.html'),
    ).toBe(true);
    expect(
      isAliExpressListUrl('https://www.aliexpress.com/p/wish-manage/index.html'),
    ).toBe(true);
    expect(
      isAliExpressListUrl(
        'https://my.aliexpress.com/wishlist/wish_list_product_list.htm',
      ),
    ).toBe(true);
    expect(
      isAliExpressListUrl('https://www.aliexpress.com/w/wholesale-wish%20list%20items.html'),
    ).toBe(false);
    expect(isAliExpressListUrl('https://www.aliexpress.com/store/cart')).toBe(true);
    expect(
      isAliExpressListUrl('https://www.aliexpress.com/item/1005006123456789.html'),
    ).toBe(false);
  });

  it('normalises product URLs and preserves SKU selector query parameters', () => {
    expect(
      normalizeAliExpressUrl(
        'https://de.aliexpress.com/item/1005006123456789.html?spm=a2g0o&skuId=120000123456&aff_fcid=x',
      ),
    ).toBe('https://www.aliexpress.com/item/1005006123456789.html?skuId=120000123456');
    expect(
      normalizeAliExpressUrl('https://www.aliexpress.us/item/1005006123456789.html'),
    ).toBe('https://www.aliexpress.us/item/1005006123456789.html');
    expect(normalizeAliExpressUrl('https://example.test/item/1')).toBe(
      'https://example.test/item/1',
    );
  });
});

describe('eBay detection and URL normalisation', () => {
  it('detects marketplace hosts, page types and item IDs', () => {
    expect(isEbayHost('www.ebay.de')).toBe(true);
    expect(isEbayHost('ebay.co.uk')).toBe(true);
    expect(isEbayHost('www.ebay.com.au')).toBe(true);
    expect(isEbayHost('ebay.evil.test')).toBe(false);
    expect(isEbayHost('example.test')).toBe(false);
    expect(getEbayMarket('www.ebay.co.uk')).toBe('ebay.co.uk');
    expect(getEbayMarket('www.ebay.de')).toBe('ebay.de');

    expect(extractEbayItemId('https://www.ebay.de/itm/123456789012?hash=abc')).toBe(
      '123456789012',
    );
    expect(
      extractEbayItemId('https://www.ebay.de/itm/Bosch-Hammer-Drill/123456789012'),
    ).toBe('123456789012');
    expect(extractEbayItemId('https://www.ebay.com/p/123456789')).toBe('123456789');
    expect(extractEbayItemId('https://www.ebay.de/sch/i.html?_nkw=drill')).toBeNull();

    expect(detectEbayPageType('https://www.ebay.de/itm/123456789012')).toBe('product');
    expect(
      detectEbayPageType('https://www.ebay.de/mye/myebay/watchlist'),
    ).toBe('watchlist');
    expect(detectEbayPageType('https://www.ebay.de/cart')).toBe('cart');
    expect(detectEbayPageType('https://www.ebay.de/sch/i.html?_nkw=drill')).toBe('search');
    expect(detectEbayPageType('https://www.ebay.de/')).toBe('unknown');
    expect(isEbayListUrl('https://www.ebay.de/mye/myebay/watchlist')).toBe(true);
    expect(isEbayListUrl('https://www.ebay.de/cart')).toBe(true);
    expect(isEbayListUrl('https://www.ebay.de/itm/123456789012')).toBe(false);
  });

  it('normalises listing URLs and preserves variation query parameters', () => {
    expect(
      normalizeEbayUrl(
        'https://www.ebay.de/itm/Bosch-Drill/123456789012?var=456789012345&_trkparms=abc&hash=xyz',
      ),
    ).toBe('https://www.ebay.de/itm/123456789012?var=456789012345&hash=xyz');
    expect(normalizeEbayUrl('https://www.ebay.com/itm/123456789012')).toBe(
      'https://www.ebay.com/itm/123456789012',
    );
    expect(normalizeEbayUrl('https://example.test/itm/123')).toBe(
      'https://example.test/itm/123',
    );
  });
});

describe('AliExpress product extraction (synthetic fixture)', () => {
  it('extracts title, price, variation, media, seller, rating, specs and identifiers', () => {
    const result = withPage(
      `<!doctype html><html lang="en"><head>
        <title>Drill - AliExpress</title>
        <link rel="canonical" href="https://www.aliexpress.com/item/1005006123456789.html" />
      </head><body><main>
        <h1 data-pl="product-title">Cordless Brushless Drill 21V</h1>
        <div class="price--current"><span>US $39.90</span></div>
        <div class="images-view-list">
          <img src="//ae01.alicdn.com/kf/Smain.jpg_640x640q75.jpg_.webp" alt="Drill main" />
          <img data-src="https://ae01.alicdn.com/kf/Sside.jpg_220x220.jpg" alt="Drill side" />
        </div>
        <div data-pl="store-name">Acme Tools Store</div>
        <div class="reviewer-summary"><span class="rating-value">4.8/5</span><span>(1,234 reviews)</span></div>
        <div class="sku-property-item selected">
          <div class="sku-property-title">Color</div>
          <img alt="Red" />
        </div>
        <div class="product-property-list">
          <div class="property-item"><span class="property-title">Brand</span><span class="property-value">Acme</span></div>
          <div class="property-item"><span class="property-title">Model</span><span class="property-value">AD-21</span></div>
          <div class="property-item"><span class="property-title">EAN</span><span class="property-value">4006381333931</span></div>
        </div>
        <div class="product-description"><p>Compact brushless drill with two batteries.</p></div>
        <div class="shipping">Free shipping</div>
        <div class="stock">In stock</div>
        <a href="/docs/manual.pdf">User manual</a>
      </main></body></html>`,
      'https://www.aliexpress.com/item/1005006123456789.html?skuId=120000123456&spm=a2g0o',
      () => extractAliExpressProduct(),
    );
    expect(result.name).toBe('Cordless Brushless Drill 21V');
    expect(result.retailer).toBe('aliexpress.com');
    expect(result.retailerProductId).toBe('1005006123456789');
    expect(result.retailerVariantId).toBe('120000123456');
    expect(result.canonicalUrl).toBe(
      'https://www.aliexpress.com/item/1005006123456789.html?skuId=120000123456',
    );
    expect(result.priceAmount).toBe('39.90');
    expect(result.priceCurrency).toBe('USD');
    expect(result.shippingAmount).toBe('0.00');
    expect(result.shippingCurrency).toBe('USD');
    expect(result.availability).toBe('in stock');
    expect(result.seller).toBe('Acme Tools Store');
    expect(result.ratingValue).toBe('4.8');
    expect(result.ratingScale).toBe('5');
    expect(result.ratingCount).toBe('1234');
    expect(result.selectedVariation).toEqual({ Color: 'Red' });
    expect(result.images.map((image) => image.url)).toEqual([
      'https://ae01.alicdn.com/kf/Smain.jpg',
      'https://ae01.alicdn.com/kf/Sside.jpg',
    ]);
    expect(result.brand).toBe('Acme');
    expect(result.model).toBe('AD-21');
    expect(result.identifiers).toMatchObject({
      productId: '1005006123456789',
      ean: '4006381333931',
    });
    expect(result.description).toContain('Compact brushless drill');
    expect(result.documents).toEqual([
      { url: 'https://www.aliexpress.com/docs/manual.pdf', label: 'User manual', source: 'aliexpress' },
    ]);
    expect(result.specifications.map((spec) => `${spec.name}=${spec.value}`)).toEqual(
      expect.arrayContaining(['Brand=Acme', 'Model=AD-21', 'EAN=4006381333931']),
    );
  });

  it('uses JSON-LD/meta data when site markup differs', () => {
    const result = withPage(
      `<!doctype html><html lang="de"><head>
        <title>Akku Bohrer</title>
        <script type="application/ld+json">${JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'Product',
          name: 'Akku Bohrhammer',
          description: 'Leistungsstarker Bohrhammer',
          brand: { '@type': 'Brand', name: 'Acme' },
          image: ['https://ae01.alicdn.com/kf/Sld.jpg'],
          offers: {
            '@type': 'Offer',
            price: '19.50',
            priceCurrency: 'EUR',
            availability: 'https://schema.org/InStock',
          },
          aggregateRating: { ratingValue: '4.5', bestRating: '5', reviewCount: '88' },
        })}</script>
      </head><body><main></main></body></html>`,
      'https://de.aliexpress.com/item/1005007000000001.html?sku_id=990000000001',
      () => extractAliExpressProduct(),
    );
    expect(result.name).toBe('Akku Bohrhammer');
    expect(result.retailer).toBe('aliexpress.com');
    expect(result.retailerProductId).toBe('1005007000000001');
    expect(result.retailerVariantId).toBe('990000000001');
    expect(result.canonicalUrl).toBe(
      'https://www.aliexpress.com/item/1005007000000001.html?skuId=990000000001',
    );
    expect(result.priceAmount).toBe('19.50');
    expect(result.priceCurrency).toBe('EUR');
    expect(result.availability).toBe('instock');
    expect(result.ratingValue).toBe('4.5');
    expect(result.ratingScale).toBe('5');
    expect(result.reviewCount).toBe('88');
    expect(result.images[0]?.url).toBe('https://ae01.alicdn.com/kf/Sld.jpg');
  });

  it('extracts embedded product state when fetched server HTML lacks rendered product DOM', () => {
    const result = withPage(
      `<!doctype html><html lang="en"><head><title>AliExpress</title>
        <meta property="og:image" content="https://ae-pic-a1.aliexpress-media.com/kf/Sembed.jpg" />
        <script>window.runParams = {"data":{"productInfo":{"productId":"1005008000000001"},"title":{"displayTitle":"Embedded Data Drill"},"salePrice":{"formattedPrice":"US $27.45"},"storeInfo":{"name":"Embedded Store"},"averageStar":"4.7","totalValidNum":456,"imagePathList":["https://ae-pic-a1.aliexpress-media.com/kf/Sembed.jpg","https://ae-pic-a1.aliexpress-media.com/kf/Sembed2.jpg","https://ae-pic-a1.aliexpress-media.com/kf/Sembed3.jpg_640x640.jpg"]}};</script>
      </head><body><div id="root"></div></body></html>`,
      'https://www.aliexpress.com/item/1005008000000001.html?skuId=777000111222',
      () => extractAliExpressProduct(),
    );
    expect(result.name).toBe('Embedded Data Drill');
    expect(result.retailer).toBe('aliexpress.com');
    expect(result.retailerProductId).toBe('1005008000000001');
    expect(result.retailerVariantId).toBe('777000111222');
    expect(result.priceAmount).toBe('27.45');
    expect(result.priceCurrency).toBe('USD');
    expect(result.seller).toBe('Embedded Store');
    expect(result.ratingValue).toBe('4.7');
    expect(result.ratingScale).toBe('5');
    expect(result.ratingCount).toBe('456');
    expect(result.images.map((image) => image.url)).toEqual([
      'https://ae-pic-a1.aliexpress-media.com/kf/Sembed.jpg',
      'https://ae-pic-a1.aliexpress-media.com/kf/Sembed2.jpg',
      'https://ae-pic-a1.aliexpress-media.com/kf/Sembed3.jpg',
    ]);
    expect(result.canonicalUrl).toBe(
      'https://www.aliexpress.com/item/1005008000000001.html?skuId=777000111222',
    );
  });

  it('extracts review DOM ratings and runParams-style price/rating metadata', () => {
    const domResult = withPage(
      `<!doctype html><html><body><main>
        <h1 data-pl="product-title">DOM Rated Drill</h1>
        <div class="reviewer--wrap--x">
          <div class="reviewer--box--y">
            <a class="reviewer--rating--z" href="#">4.2</a>
            <div class="rating--wrap--w"><span class="comet-icon comet-icon-starreviewfilled"></span></div>
            <a class="reviewer--reviews--v" href="#">2949 Yorum</a>
          </div>
        </div>
      </main></body></html>`,
      'https://www.aliexpress.com/item/1005009000000002.html',
      () => extractAliExpressProduct(),
    );
    expect(domResult.name).toBe('DOM Rated Drill');
    expect(domResult.ratingValue).toBe('4.2');
    expect(domResult.ratingScale).toBe('5');
    expect(domResult.ratingCount).toBe('2949');

    const runResult = withPage(
      `<!doctype html><html><head><title>AliExpress</title>
        <script>window.runParams = { data: { titleModule: { subject: "RunParams Drill", feedbackRating: { averageStar: "4.6", totalValidNum: 321 } }, priceModule: { formatedActivityPrice: "US $18.50" }, currencyModule: { currencyCode: "USD" }, storeModule: { storeName: "RunParams Store" }, imageModule: { imagePathList: ["https://ae-pic-a1.aliexpress-media.com/kf/Srp.jpg"] } } };</script>
      </head><body></body></html>`,
      'https://www.aliexpress.com/item/1005009000000001.html',
      () => extractAliExpressProduct(),
    );
    expect(runResult.name).toBe('RunParams Drill');
    expect(runResult.priceAmount).toBe('18.50');
    expect(runResult.priceCurrency).toBe('USD');
    expect(runResult.seller).toBe('RunParams Store');
    expect(runResult.ratingValue).toBe('4.6');
    expect(runResult.ratingScale).toBe('5');
    expect(runResult.ratingCount).toBe('321');
    expect(runResult.images.map((image) => image.url)).toEqual([
      'https://ae-pic-a1.aliexpress-media.com/kf/Srp.jpg',
    ]);
  });

  it('looks up a product rating from AliExpress search SSR HTML by product id', async () => {
    const html = `<!doctype html><html><body><script>window._dida_config_ = {
      "items": [
        {"productId":"1005000000000001","evaluation":{"starRating":3.0,"evalNumber":"55"}},
        {"productId":"1005006255429323","evaluation":{"starRating":4.2,"evalNumber":"210"}}
      ]
    };</script></body></html>`;
    expect(buildAliExpressSearchUrl('  Original Lenovo LP40  ')).toBe(
      'https://www.aliexpress.com/w/wholesale-Original-Lenovo-LP40.html',
    );
    expect(buildAliExpressSearchUrl('Original Lenovo LP40', 'create_desc')).toBe(
      'https://www.aliexpress.com/w/wholesale-Original-Lenovo-LP40.html?SortType=create_desc',
    );
    expect(parseAliExpressSearchRating(html, '1005006255429323')).toEqual({
      ratingValue: '4.2',
      ratingScale: '5',
      ratingCount: '210',
    });
    expect(parseAliExpressSearchRating(html, '1005000000000001')).toEqual({
      ratingValue: '3.0',
      ratingScale: '5',
      ratingCount: '55',
    });
    expect(parseAliExpressSearchRating(html, '1005009999999999')).toBeNull();
    expect(parseAliExpressSearchRating('<html></html>', '1005006255429323')).toBeNull();

    const fetchImpl: typeof fetch = async () =>
      new Response(html, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    expect(
      await fetchAliExpressRatingFromSearch(
        '1005006255429323',
        'Original Lenovo LP40',
        { fetchImpl },
      ),
    ).toEqual({
      ratingValue: '4.2',
      ratingScale: '5',
      ratingCount: '210',
    });

    const calls: string[] = [];
    const firstPageWithoutProduct = `<!doctype html><html><body><script>{"productId":"1005000000000009","evaluation":{"starRating":4.9,"evalNumber":"10"}}</script></body></html>`;
    const sortedPageWithLowRating = `<!doctype html><html><body><script>{"productId":"1005006255429323","evaluation":{"starRating":2.1,"evalNumber":"4"}}</script></body></html>`;
    const fallbackFetch: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      const html = url.includes('SortType=create_desc')
        ? sortedPageWithLowRating
        : firstPageWithoutProduct;
      return new Response(html, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    };
    expect(
      await fetchAliExpressRatingFromSearch(
        '1005006255429323',
        'Original Lenovo LP40',
        { fetchImpl: fallbackFetch },
      ),
    ).toEqual({
      ratingValue: '2.1',
      ratingScale: '5',
      ratingCount: '4',
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('SortType=create_desc');

    const foundWithoutRatingCalls: string[] = [];
    const foundWithoutRatingFetch: typeof fetch = async (input) => {
      foundWithoutRatingCalls.push(String(input));
      return new Response(
        '<html><script>{"productId":"1005006255429323","evaluation":{}}</script></html>',
        { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
      );
    };
    expect(
      await fetchAliExpressRatingFromSearch(
        '1005006255429323',
        'Original Lenovo LP40',
        { fetchImpl: foundWithoutRatingFetch },
      ),
    ).toBeNull();
    expect(foundWithoutRatingCalls).toHaveLength(1);
  });
});

describe('eBay product extraction (synthetic fixture)', () => {
  it('extracts listing, condition, auction details, variation, media, seller, rating and specifics', () => {
    const result = withPage(
      `<!doctype html><html lang="en"><head>
        <title>Bosch Hammer Drill | eBay</title>
        <link rel="canonical" href="https://www.ebay.de/itm/123456789012" />
      </head><body><main>
        <h1 class="x-item-title__mainTitle"><span>Bosch GBH 2-26 Hammer Drill</span></h1>
        <div class="x-item-condition-value"><span class="ux-textspans">Condition: Used</span></div>
        <div class="x-price-primary"><span class="ux-textspans">EUR 129.50</span></div>
        <div class="ux-labels-values ux-labels-values--shipping">
          <span class="ux-labels-values__labels">Shipping</span>
          <span class="ux-labels-values__values"><span class="ux-textspans">EUR 15.00</span></span>
        </div>
        <div class="x-sellercard-atf__info__about-seller"><a href="/str/toolseller">tool-seller-de</a></div>
        <div class="ux-textspans ux-textspans--POSITIVE">More than 10 available</div>
        <div class="x-star-rating"><span class="ux-textspans">4.6 out of 5 stars</span> <span>(321 ratings)</span></div>
        <div class="ux-image-carousel-item"><img src="https://i.ebayimg.com/images/g/abc/s-l64.jpg" alt="drill" /></div>
        <select id="msku-select-0" aria-label="Select Color">
          <option value="">Select</option>
          <option value="1" selected>Blue</option>
        </select>
        <input type="hidden" name="epid" value="987654321" />
        <div id="viTabs_0_is">
          <div class="ux-layout-section-evo__row">
            <div class="ux-labels-values__labels">Brand</div>
            <div class="ux-labels-values__values">Bosch</div>
          </div>
          <div class="ux-layout-section-evo__row">
            <div class="ux-labels-values__labels">MPN</div>
            <div class="ux-labels-values__values">GBH2-26</div>
          </div>
          <div class="ux-layout-section-evo__row">
            <div class="ux-labels-values__labels">EAN</div>
            <div class="ux-labels-values__values">3165140123456</div>
          </div>
        </div>
        <div class="x-bid-price">
          <span>Current bid: EUR 100.00</span>
          <span>3 bids</span>
          <span>Time left: 2d 4h</span>
        </div>
      </main></body></html>`,
      'https://www.ebay.de/itm/123456789012?var=456789012345&hash=abc',
      () => extractEbayProduct(),
    );
    expect(result.name).toBe('Bosch GBH 2-26 Hammer Drill');
    expect(result.retailer).toBe('ebay.de');
    expect(result.retailerProductId).toBe('123456789012');
    expect(result.retailerVariantId).toBe('456789012345');
    expect(result.canonicalUrl).toBe(
      'https://www.ebay.de/itm/123456789012?var=456789012345',
    );
    expect(result.priceAmount).toBe('129.50');
    expect(result.priceCurrency).toBe('EUR');
    expect(result.shippingAmount).toBe('15.00');
    expect(result.shippingCurrency).toBe('EUR');
    expect(result.seller).toBe('tool-seller-de');
    expect(result.availability).toBe('More than 10 available');
    expect(result.ratingValue).toBe('4.6');
    expect(result.ratingScale).toBe('5');
    expect(result.ratingCount).toBe('321');
    expect(result.selectedVariation).toEqual({ Color: 'Blue' });
    expect(result.images.map((image) => image.url)).toEqual([
      'https://i.ebayimg.com/images/g/abc/s-l1600.jpg',
    ]);
    expect(result.brand).toBe('Bosch');
    expect(result.partNumber).toBe('GBH2-26');
    expect(result.identifiers).toMatchObject({
      ebayItemId: '123456789012',
      ebayVariationId: '456789012345',
      epid: '987654321',
      ean: '3165140123456',
    });
    const specMap = Object.fromEntries(
      result.specifications.map((spec) => [`${spec.section}:${spec.name}`, spec.value]),
    );
    expect(specMap['Listing:Condition']).toBe('Used');
    expect(specMap['Listing:Current bid']).toBe('100.00 EUR');
    expect(specMap['Listing:Listing format']).toBe('Auction');
    expect(specMap['Listing:Bids']).toBe('3');
    expect(specMap['Listing:Time left']).toContain('2d 4h');
    expect(specMap['Item specifics:Brand']).toBe('Bosch');
    expect(specMap['Item specifics:MPN']).toBe('GBH2-26');
  });
});

describe('AliExpress and eBay list discovery (synthetic fixtures)', () => {
  it('discovers AliExpress wishlist and cart items while ignoring promos', () => {
    const wishlist = withPage(
      `<!doctype html><html><body>
        <header><a href="/item/1005009999999999.html">Header promo</a></header>
        <main>
          <div class="wishlist-item" data-product-id="1005001000000001">
            <a href="/item/1005001000000001.html?spm=x">Cordless Drill Wishlist</a>
            <img data-src="https://ae01.alicdn.com/kf/Swish.jpg_220x220.jpg" alt="Drill" />
            <span class="price--current">US $29.90</span>
          </div>
          <div class="product-card">
            <a href="/item/1005001000000002.html">Wishlist Lamp</a>
            <img src="https://ae01.alicdn.com/kf/Slamp.jpg" />
            <span class="price--current">US $12.00</span>
          </div>
          <div class="k7_card" data-product-id="1005001000000003">
            <a href="/item/1005001000000003.html"><img src="https://ae01.alicdn.com/kf/Skettle.jpg" /></a>
            <div class="k7_body"><span>Obfuscated Wishlist Kettle</span><span>US $18.75</span></div>
          </div>
          <div class="k7_card" data-product-id="1005001000000004">
            <span>No Anchor Wishlist Fan</span><span>€21.00</span>
            <img src="https://ae01.alicdn.com/kf/Sfan.jpg" />
          </div>
          <div class="recommendations">
            <div class="product-card">
              <a href="/item/1005001000000099.html">Recommended Promo</a>
              <img src="https://ae01.alicdn.com/kf/Spromo.jpg" />
            </div>
          </div>
          <a rel="next" href="/p/wishlist/index.html?page=2">Next</a>
        </main>
      </body></html>`,
      'https://www.aliexpress.com/p/wishlist/index.html',
      () => discoverAliExpressListInPage(),
    );
    expect(wishlist.pageType).toBe('wishlist');
    expect(wishlist.retailer).toBe('aliexpress');
    const wishlistIds = wishlist.items.map((item) => [item.retailerProductId, item.listType]);
    expect(wishlistIds).toHaveLength(4);
    expect(wishlistIds).toEqual(
      expect.arrayContaining([
        ['1005001000000001', 'wishlist'],
        ['1005001000000002', 'wishlist'],
        ['1005001000000003', 'wishlist'],
        ['1005001000000004', 'wishlist'],
      ]),
    );
    expect(wishlist.items[0]).toMatchObject({
      title: 'Cordless Drill Wishlist',
      priceText: 'US $29.90',
      imageUrl: 'https://ae01.alicdn.com/kf/Swish.jpg',
      listType: 'wishlist',
    });
    expect(
      wishlist.items.find((item) => item.retailerProductId === '1005001000000003'),
    ).toMatchObject({
      title: 'Obfuscated Wishlist Kettle',
      priceText: 'US $18.75',
      imageUrl: 'https://ae01.alicdn.com/kf/Skettle.jpg',
    });
    expect(
      wishlist.items.find((item) => item.retailerProductId === '1005001000000004'),
    ).toMatchObject({
      title: 'No Anchor Wishlist Fan',
      priceText: '€21.00',
      url: 'https://www.aliexpress.com/item/1005001000000004.html',
    });
    expect(wishlist.nextPageUrl).toBe(
      'https://www.aliexpress.com/p/wishlist/index.html?page=2',
    );

    const cart = withPage(
      `<!doctype html><html><body><main>
        <div class="cart-item">
          <a href="/item/1005002000000001.html">Cart Drill</a>
          <img src="https://ae01.alicdn.com/kf/Scart.jpg" />
          <span class="price--current">US $44.00</span>
        </div>
      </main></body></html>`,
      'https://www.aliexpress.com/store/cart',
      () => discoverAliExpressListInPage(),
    );
    expect(cart.pageType).toBe('cart');
    expect(cart.items.map((item) => [item.retailerProductId, item.listType])).toEqual([
      ['1005002000000001', 'cart'],
    ]);

    const wishManage = withPage(
      `<!doctype html><html><body><main>
        <div class="k7_card" data-product-id="1005003000000001">
          <a href="/item/1005003000000001.html"><img src="https://ae01.alicdn.com/kf/Smanage.jpg" /></a>
          <span>Wish Manage Product</span><span>US $9.99</span>
        </div>
        <div class="wish-row">
          <div class="thumb-wrap">
            <a href="/item/1005003000000002.html?spm=x"><img src="https://ae01.alicdn.com/kf/Slantern.jpg" /></a>
          </div>
          <div class="meta-wrap">
            <span>Nested Wishlist Lantern</span><span>US $14.50</span>
            <button aria-label="Remove">Remove</button>
          </div>
        </div>
        <div class="editItemWrap--editItemWrap--3Fs-vdQ">
          <div class="productCardV2--productCard--12RSh8J">
            <div class="productCardV2--productCardImg--36Z-eS_">
              <div class="productCardV2--pictureUrl--2IzrVwi" style='background-image: url("https://ae-pic-a1.aliexpress-media.com/kf/Snewcard.jpg")'></div>
              <img src="https://ae-pic-a1.aliexpress-media.com/kf/Schoicebadge.png" alt="Choice" width="32" height="16" />
            </div>
            <div class="productCardV2--productCardSide--3yHvO9M">
              <span class="title--sideTitleText--2R6yObH">New Wishlist Card Drill</span>
              <span class="rating--wrap">4.4 out of 5 stars</span>
              <span class="reviewer--reviews">88 reviews</span>
              <div class="price--price--1bDoAeQ"><span class="es--wrap"><span>€</span><span>1</span><span>4</span><span>,</span><span>7</span><span>7</span></span></div>
            </div>
            <div class="productCardV2--bottom--2AMDIDT">
              <div class="price--priceCut--1RR3f91"><span>€3,15 off since on Wishlist</span></div>
              <div class="cartIcon--shoppingCartPC--2QeL4v3"><span>Add to cart</span></div>
            </div>
          </div>
          <div class="operator--operator--14r1Fbj" data-id="operator_1005007864841421">
            <span>Delete from my wishlist</span>
          </div>
        </div>
      </main></body></html>`,
      'https://www.aliexpress.com/p/wish-manage/detail.html?groupId=123&listId=abc',
      () => discoverAliExpressListInPage(),
    );
    expect(wishManage.pageType).toBe('wishlist');
    expect(wishManage.items.map((item) => [item.retailerProductId, item.listType])).toEqual(
      expect.arrayContaining([
        ['1005003000000001', 'wishlist'],
        ['1005003000000002', 'wishlist'],
        ['1005007864841421', 'wishlist'],
      ]),
    );
    expect(
      wishManage.items.find((item) => item.retailerProductId === '1005003000000002'),
    ).toMatchObject({
      title: 'Nested Wishlist Lantern',
      priceText: 'US $14.50',
      imageUrl: 'https://ae01.alicdn.com/kf/Slantern.jpg',
    });
    expect(
      wishManage.items.find((item) => item.retailerProductId === '1005007864841421'),
    ).toMatchObject({
      title: 'New Wishlist Card Drill',
      priceText: '€14,77',
      imageUrl: 'https://ae-pic-a1.aliexpress-media.com/kf/Snewcard.jpg',
      url: 'https://www.aliexpress.com/item/1005007864841421.html',
      ratingValue: '4.4',
      ratingScale: '5',
      ratingCount: '88',
    });

    const embedded = withPage(
      `<!doctype html><html><head>
        <script>window.__INITIAL_STATE__ = {"wishList":{"productList":[{"productId":"1005004000000001","displayTitle":"Embedded Wishlist Saw","salePrice":{"formattedPrice":"US $55.00"},"imgUrl":"//ae01.alicdn.com/kf/Ssaw.jpg_640x640.jpg"}]}};</script>
      </head><body><div id="app"></div></body></html>`,
      'https://www.aliexpress.com/p/wish-manage/detail.html',
      () => discoverAliExpressListInPage(),
    );
    expect(embedded.pageType).toBe('wishlist');
    expect(embedded.items.map((item) => [item.retailerProductId, item.title])).toEqual([
      ['1005004000000001', 'Embedded Wishlist Saw'],
    ]);
    expect(embedded.items[0]).toMatchObject({
      priceText: 'US $55.00',
      imageUrl: 'https://ae01.alicdn.com/kf/Ssaw.jpg',
      url: 'https://www.aliexpress.com/item/1005004000000001.html',
    });
  });

  it('discovers eBay watchlist and cart items while ignoring promos', () => {
    const watchlist = withPage(
      `<!doctype html><html><body>
        <header id="gh"><a href="/itm/123456789999">Header promo</a></header>
        <main>
          <li class="watchlist-item" data-item-id="123456789001">
            <a href="/itm/123456789001?hash=abc" title="Bosch Hammer Drill">Bosch Hammer Drill</a>
            <img src="https://i.ebayimg.com/images/g/abc/s-l64.jpg" alt="Bosch" />
            <span class="s-card__price">EUR 129.50</span>
          </li>
          <li class="watchlist-item" data-item-id="123456789002">
            <a href="/itm/Watchlist-Lamp/123456789002">Watchlist Lamp</a>
            <img data-src="https://i.ebayimg.com/images/g/lamp/s-l140.jpg" />
            <span class="s-card__price">EUR 20.00</span>
          </li>
          <div class="recommendations">
            <div class="item-card"><a href="/itm/123456789999">Recommended Promo</a><img src="https://i.ebayimg.com/images/g/promo/s-l64.jpg" /></div>
          </div>
          <a class="pagination__next" href="/mye/myebay/watchlist?page=2">Next</a>
        </main>
        <footer id="glbfooter"><a href="/itm/123456789998">Footer link</a></footer>
      </body></html>`,
      'https://www.ebay.de/mye/myebay/watchlist',
      () => discoverEbayListInPage(),
    );
    expect(watchlist.pageType).toBe('watchlist');
    expect(watchlist.retailer).toBe('ebay');
    expect(watchlist.items.map((item) => [item.retailerProductId, item.listType])).toEqual([
      ['123456789001', 'watchlist'],
      ['123456789002', 'watchlist'],
    ]);
    expect(watchlist.items[0]).toMatchObject({
      title: 'Bosch Hammer Drill',
      priceText: 'EUR 129.50',
      imageUrl: 'https://i.ebayimg.com/images/g/abc/s-l1600.jpg',
      url: 'https://www.ebay.de/itm/123456789001',
      listType: 'watchlist',
    });
    expect(watchlist.nextPageUrl).toContain('page=2');

    const cart = withPage(
      `<!doctype html><html><body><main>
        <li class="cart-item">
          <a href="/itm/123456789003">Cart Drill</a>
          <img src="https://i.ebayimg.com/images/g/cart/s-l64.jpg" />
          <span class="s-card__price">EUR 44.00</span>
        </li>
      </main></body></html>`,
      'https://www.ebay.de/cart',
      () => discoverEbayListInPage(),
    );
    expect(cart.pageType).toBe('cart');
    expect(cart.items.map((item) => [item.retailerProductId, item.listType])).toEqual([
      ['123456789003', 'cart'],
    ]);
  });
});

describe('retailer registry and bulk import integration', () => {
  it('selects AliExpress/eBay product adapters and list discovery adapters', () => {
    expect(
      selectRetailerIdForUrl('https://www.aliexpress.com/item/1005006123456789.html'),
    ).toBe('aliexpress');
    expect(selectRetailerIdForUrl('https://www.aliexpress.com/store/cart')).toBe('universal');
    expect(
      selectRetailerIdForUrl('https://www.aliexpress.com/p/wish-manage/index.html'),
    ).toBe('universal');
    expect(selectRetailerIdForUrl('https://www.ebay.de/itm/123456789012')).toBe('ebay');
    expect(selectRetailerIdForUrl('https://www.ebay.de/cart')).toBe('universal');
    expect(selectRetailerIdForUrl('https://example.test/product/1')).toBe('universal');

    const aliExpress = captureAdapterForUrl(
      'https://www.aliexpress.com/item/1005006123456789.html',
    );
    expect(aliExpress).toMatchObject({
      id: 'aliexpress',
      name: 'AliExpress',
      capabilities: { productCapture: true, listDiscovery: ['wishlist', 'cart'] },
    });
    const ebay = captureAdapterForUrl('https://www.ebay.de/itm/123456789012');
    expect(ebay).toMatchObject({
      id: 'ebay',
      name: 'eBay',
      capabilities: { productCapture: true, listDiscovery: ['watchlist', 'cart'] },
    });

    expect(
      listDiscoveryAdapterForUrl('https://www.aliexpress.com/p/wishlist/index.html'),
    ).toMatchObject({ id: 'aliexpress', pageType: 'wishlist' });
    expect(
      listDiscoveryAdapterForUrl('https://www.aliexpress.com/p/wish-manage/index.html'),
    ).toMatchObject({ id: 'aliexpress', pageType: 'wishlist' });
    expect(
      listDiscoveryAdapterForUrl('https://my.aliexpress.com/wishlist/wish_list_product_list.htm'),
    ).toMatchObject({ id: 'aliexpress', pageType: 'wishlist' });
    expect(listDiscoveryAdapterForUrl('https://www.ebay.de/cart')).toMatchObject({
      id: 'ebay',
      pageType: 'cart',
    });
    expect(listDiscoveryAdapterForUrl('https://www.ebay.de/itm/123456789012')).toBeNull();
    expect(listDiscoveryAdapterForUrl('https://example.test/cart')).toBeNull();
  });

  it('enriches AliExpress/eBay product URLs and discovers eBay watchlists in the background', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>');
    const originalDOMParser = Object.getOwnPropertyDescriptor(globalThis, 'DOMParser');
    Object.defineProperty(globalThis, 'DOMParser', {
      value: dom.window.DOMParser,
      configurable: true,
      writable: true,
    });
    try {
      const aliHtml = `<!doctype html><html><body><main>
        <h1 data-pl="product-title">Background AliExpress Drill</h1>
        <div class="price--current">US $33.50</div>
        <img src="https://ae01.alicdn.com/kf/Sbg.jpg" />
      </main></body></html>`;
      const ebayHtml = `<!doctype html><html><body><main>
        <h1 class="x-item-title__mainTitle">Background eBay Drill</h1>
        <div class="x-price-primary"><span class="ux-textspans">EUR 49.99</span></div>
      </main></body></html>`;
      const watchHtml = `<!doctype html><html><body><main>
        <li class="watchlist-item"><a href="/itm/123456789001">Watched Background Drill</a>
        <span class="s-card__price">EUR 19.00</span></li>
      </main></body></html>`;
      const fetchImpl: typeof fetch = async (input) => {
        const url = String(input);
        if (url.includes('watchlist')) {
          return new Response(watchHtml, {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          });
        }
        if (url.includes('ebay.')) {
          return new Response(ebayHtml, {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          });
        }
        return new Response(aliHtml, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      };

      const ali = await enrichProductFromUrl(
        'https://www.aliexpress.com/item/1005006123456789.html',
        { fetchImpl },
      );
      expect(ali.name).toBe('Background AliExpress Drill');
      expect(ali.retailer).toBe('aliexpress.com');
      expect(ali.retailerProductId).toBe('1005006123456789');
      expect(ali.priceAmount).toBe('33.50');
      expect(ali.priceCurrency).toBe('USD');

      const ebay = await enrichProductFromUrl('https://www.ebay.de/itm/123456789012', {
        fetchImpl,
      });
      expect(ebay.name).toBe('Background eBay Drill');
      expect(ebay.retailer).toBe('ebay.de');
      expect(ebay.retailerProductId).toBe('123456789012');
      expect(ebay.priceAmount).toBe('49.99');
      expect(ebay.priceCurrency).toBe('EUR');

      const watchlist = await discoverListFromUrl(
        'https://www.ebay.de/mye/myebay/watchlist',
        { fetchImpl },
      );
      expect(watchlist.pageType).toBe('watchlist');
      expect(watchlist.items.map((item) => item.retailerProductId)).toEqual(['123456789001']);
    } finally {
      dom.window.close();
      if (originalDOMParser) {
        Object.defineProperty(globalThis, 'DOMParser', originalDOMParser);
      } else {
        Reflect.deleteProperty(globalThis, 'DOMParser');
      }
    }
  });

  it('parses pasted AliExpress/eBay URLs and converts watchlist discovery handoffs', () => {
    const items = parsePastedUrls(
      [
        'https://de.aliexpress.com/item/1005006123456789.html?spm=x',
        'https://www.ebay.de/itm/Bosch-Drill/123456789012?var=456789012345',
        'https://www.ebay.co.uk/itm/123456789013',
      ].join('\n'),
    );
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      retailer: 'aliexpress.com',
      retailerProductId: '1005006123456789',
    });
    expect(items[1]).toMatchObject({
      retailer: 'ebay.de',
      retailerProductId: '123456789012',
    });
    expect(items[2]).toMatchObject({
      retailer: 'ebay.co.uk',
      retailerProductId: '123456789013',
    });

    const handoff = discoveryToHandoff(
      {
        retailer: 'ebay',
        pageType: 'watchlist',
        items: [
          {
            retailer: 'ebay',
            retailerProductId: '123456789001',
            title: 'Watched Drill',
            url: 'https://www.ebay.de/itm/123456789001',
            listType: 'watchlist',
            position: 0,
          },
        ],
      },
      'https://www.ebay.de/mye/myebay/watchlist',
    );
    expect(handoff.sourceType).toBe('watchlist');
    expect(handoff.items[0]).toMatchObject({
      retailer: 'ebay.de',
      retailerProductId: '123456789001',
      listType: 'watchlist',
      status: 'pending',
    });
  });
});
