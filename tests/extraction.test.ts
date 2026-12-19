import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it } from 'vitest';
import { extractPageProduct } from '../src/retailers/universal/extract-page';

const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');

function extractFromHtml(html: string, url: string) {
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
    return extractPageProduct();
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

describe('universal page extraction', () => {
  it('prefers JSON-LD with selected variation offer, canonical URL and documents', () => {
    const html = `<!doctype html>
<html lang="en-GB">
<head>
  <title>Fallback title — Shop</title>
  <link rel="canonical" href="https://www.shop.example.test/p/drill" />
  <meta property="og:title" content="OG Drill Title" />
  <meta property="og:image" content="https://cdn.example.test/og/fallback.jpg" />
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "Product",
    "name": "Cordless Drill",
    "description": "<p>Compact <b>drill</b> for workshops</p>",
    "brand": { "@type": "Brand", "name": "Acme" },
    "manufacturer": { "name": "Acme Works" },
    "model": "D-100",
    "mpn": "MPN-100",
    "sku": "SKU-100",
    "productID": "PID-100",
    "gtin13": "4006381333931",
    "image": [
      "https://cdn.example.test/img/main.jpg",
      { "url": "https://cdn.example.test/img/side.jpg", "caption": "Side view" }
    ],
    "aggregateRating": {
      "ratingValue": "4.6",
      "bestRating": "5",
      "ratingCount": 123,
      "reviewCount": 12
    },
    "offers": [
      {
        "@type": "Offer",
        "sku": "BLUE",
        "name": "Blue variant",
        "price": "119.90",
        "priceCurrency": "EUR"
      },
      {
        "@type": "Offer",
        "sku": "RED",
        "name": "Red variant",
        "price": "129.90",
        "priceCurrency": "eur",
        "availability": "https://schema.org/InStock",
        "seller": { "name": "Acme Store" },
        "shippingDetails": {
          "shippingRate": { "value": "5.00", "currency": "EUR" }
        }
      }
    ]
  }
  </script>
</head>
<body>
  <h1>Visible H1</h1>
  <label for="colour">Colour</label>
  <select id="colour" name="colour">
    <option value="blue">Blue</option>
    <option value="red" selected>Red</option>
  </select>
  <a href="/docs/drill-datasheet.pdf">Datasheet</a>
  <a href="/media/demo.mp4">Demo video</a>
  <a href="javascript:alert(1)">Unsafe link</a>
  <a href="/downloads/guide.pdf">User guide</a>
</body>
</html>`;

    const result = extractFromHtml(
      html,
      'https://www.shop.example.test/products/drill?colour=Red&utm_source=newsletter',
    );

    expect(result.name).toBe('Cordless Drill');
    expect(result.description).toBe('Compact drill for workshops');
    expect(result.brand).toBe('Acme');
    expect(result.manufacturer).toBe('Acme Works');
    expect(result.model).toBe('D-100');
    expect(result.partNumber).toBe('MPN-100');
    expect(result.sku).toBe('SKU-100');
    expect(result.retailerProductId).toBe('PID-100');
    expect(result.identifiers.gtin13).toBe('4006381333931');
    expect(result.priceAmount).toBe('129.90');
    expect(result.priceCurrency).toBe('EUR');
    expect(result.shippingAmount).toBe('5.00');
    expect(result.shippingCurrency).toBe('EUR');
    expect(result.seller).toBe('Acme Store');
    expect(result.availability).toBe('instock');
    expect(result.ratingValue).toBe('4.6');
    expect(result.ratingScale).toBe('5');
    expect(result.ratingCount).toBe('123');
    expect(result.reviewCount).toBe('12');
    expect(result.retailer).toBe('shop.example.test');
    expect(result.language).toBe('en-gb');
    expect(result.selectedVariation).toEqual({ colour: 'Red' });
    expect(result.sources.selectedVariation).toBe('visible-dom');
    expect(result.sources.name).toBe('json-ld');

    expect(result.canonicalUrl).toBe('https://www.shop.example.test/p/drill?colour=Red');
    expect(result.sourceUrl).toContain('utm_source=newsletter');

    expect(result.images.map((image) => image.url)).toEqual([
      'https://cdn.example.test/img/main.jpg',
      'https://cdn.example.test/img/side.jpg',
      'https://cdn.example.test/og/fallback.jpg',
    ]);
    expect(result.documents.map((document) => document.url)).toEqual([
      'https://www.shop.example.test/docs/drill-datasheet.pdf',
      'https://www.shop.example.test/downloads/guide.pdf',
    ]);
    expect(result.documents[0]?.label).toBe('Datasheet');
    expect(result.documents[1]?.label).toBe('User guide');
  });

  it('falls back to microdata when JSON-LD is absent', () => {
    const result = extractFromHtml(
      `<!doctype html><html><head>
        <title>Micro page</title>
        <link rel="canonical" href="https://www.example.test/p/micro" />
      </head><body>
        <div itemscope itemtype="https://schema.org/Product">
          <span itemprop="name">Micro Drill</span>
          <span itemprop="brand">MicroBrand</span>
          <span itemprop="sku">MICRO-1</span>
          <span itemprop="mpn">MICRO-MPN</span>
          <meta itemprop="price" content="79.50" />
          <meta itemprop="priceCurrency" content="usd" />
          <link itemprop="availability" href="https://schema.org/InStock" />
          <img itemprop="image" src="/img/micro.png" />
        </div>
      </body></html>`,
      'https://www.example.test/p/micro?utm_source=test',
    );

    expect(result.name).toBe('Micro Drill');
    expect(result.brand).toBe('MicroBrand');
    expect(result.sku).toBe('MICRO-1');
    expect(result.partNumber).toBe('MICRO-MPN');
    expect(result.priceAmount).toBe('79.50');
    expect(result.priceCurrency).toBe('USD');
    expect(result.availability).toBe('instock');
    expect(result.images[0]?.url).toBe('https://www.example.test/img/micro.png');
    expect(result.sources.name).toBe('microdata');
    expect(result.canonicalUrl).toBe('https://www.example.test/p/micro');
  });

  it('uses Open Graph, metadata and bounded visible DOM fallback', () => {
    const result = extractFromHtml(
      `<!doctype html><html><head>
        <title>Page title suffix</title>
        <meta property="og:title" content="OG Product Name" />
        <meta property="og:description" content="OG description" />
        <meta property="og:image" content="/og/main.jpg" />
        <meta name="product:price:amount" content="49.99" />
        <meta name="product:price:currency" content="gbp" />
      </head><body>
        <h1>Visible heading</h1>
        <img src="/img/large.jpg" width="800" height="600" alt="Large product shot" />
        <img src="/img/logo.png" width="32" height="32" alt="Logo" />
        <a href="/manual.pdf">User guide</a>
        <a href="/video.mp4">Video</a>
        <a href="data:text/plain,hello">Data link</a>
      </body></html>`,
      'https://www.example.test/product/123',
    );

    expect(result.name).toBe('OG Product Name');
    expect(result.description).toBe('OG description');
    expect(result.priceAmount).toBe('49.99');
    expect(result.priceCurrency).toBe('GBP');
    expect(result.sources.name).toBe('open-graph');
    expect(result.images.map((image) => image.url)).toEqual([
      'https://www.example.test/og/main.jpg',
      'https://www.example.test/img/large.jpg',
    ]);
    expect(result.documents.map((document) => document.url)).toEqual([
      'https://www.example.test/manual.pdf',
    ]);
  });

  it('falls back to visible price and h1 without inventing missing fields', () => {
    const result = extractFromHtml(
      `<!doctype html><html><head><title>No structured data</title></head><body>
        <h1>Workshop Lamp</h1>
        <div class="product-price">€ 49,99</div>
        <img src="/images/lamp-800.jpg" width="800" height="800" />
        <img src="/images/icon-cart.png" width="24" height="24" />
        <img src="/images/clip.svg" width="800" height="800" />
      </body></html>`,
      'https://www.example.test/lamp',
    );

    expect(result.name).toBe('Workshop Lamp');
    expect(result.priceAmount).toBe('49.99');
    expect(result.priceCurrency).toBe('EUR');
    expect(result.sources.priceAmount).toBe('visible-dom');
    expect(result.description).toBe('');
    expect(result.brand).toBe('');
    expect(result.sku).toBe('');
    expect(result.images.map((image) => image.url)).toEqual([
      'https://www.example.test/images/lamp-800.jpg',
    ]);
  });

  it('ignores malformed JSON-LD and continues extraction safely', () => {
    const result = extractFromHtml(
      `<!doctype html><html><head>
        <script type="application/ld+json">{ this is not json</script>
        <meta property="og:title" content="Recovered Product" />
      </head><body><h1>Fallback H1</h1></body></html>`,
      'https://www.example.test/recovered',
    );

    expect(result.name).toBe('Recovered Product');
    expect(result.sources.name).toBe('open-graph');
  });

  it('does not invent a price when the selected variation offer has none', () => {
    const result = extractFromHtml(
      `<!doctype html><html><head>
        <script type="application/ld+json">
        {"@type":"Product","name":"No Price Item","sku":"NP-1","offers":{"@type":"Offer","availability":"https://schema.org/OutOfStock"}}
        </script>
      </head><body></body></html>`,
      'https://www.example.test/no-price',
    );

    expect(result.name).toBe('No Price Item');
    expect(result.priceAmount).toBe('');
    expect(result.priceCurrency).toBe('');
    expect(result.availability).toBe('outofstock');
  });

  it('prioritises the displayed product image over promo banners and uses high-resolution image attributes', () => {
    const result = extractFromHtml(
      `<!doctype html><html><head><title>Product page</title></head><body>
        <header>
          <img src="/img/gift-banner.jpg" width="1200" height="200" alt="Last-Minute Gifts banner" />
        </header>
        <main>
          <div id="main-image-container">
            <img id="landingImage" src="/img/drill-small.jpg" data-old-hires="/img/drill-large.jpg" width="500" height="500" alt="Cordless Drill product photo" />
          </div>
          <div class="product-gallery">
            <img src="/img/drill-detail.jpg" width="500" height="500" alt="Cordless Drill detail view" />
            <img src="/img/dynamic-small.jpg" data-a-dynamic-image='{"https://www.example.test/img/dynamic-small.jpg":[300,300],"https://www.example.test/img/dynamic-large.jpg":[1200,1200]}' width="300" height="300" alt="Cordless Drill side view" />
          </div>
        </main>
      </body></html>`,
      'https://www.example.test/p/drill',
    );

    expect(result.images[0]?.url).toBe('https://www.example.test/img/drill-large.jpg');
    expect(result.images[0]?.source).toBe('visible-dom');
    expect(result.images.map((image) => image.url)).toEqual(
      expect.arrayContaining([
        'https://www.example.test/img/drill-detail.jpg',
        'https://www.example.test/img/dynamic-large.jpg',
      ]),
    );
    expect(result.images.findIndex((image) => image.url.includes('gift-banner'))).toBeGreaterThan(0);
  });

  it('ignores hidden and unrelated non-product variation controls', () => {
    const result = extractFromHtml(
      `<!doctype html><html><head>
        <script type="application/ld+json">{"@type":"Product","name":"Player Test","sku":"PT-1"}</script>
      </head><body>
        <label for="font-size">Font Size</label>
        <select id="font-size" name="fontSize">
          <option selected>100%</option>
          <option>200%</option>
        </select>
        <label for="edge-style">Text Edge Style</label>
        <select id="edge-style" name="textEdgeStyle">
          <option selected>None</option>
        </select>
        <label for="colour">Colour</label>
        <select id="colour" name="colour">
          <option value="black" selected>Black</option>
        </select>
      </body></html>`,
      'https://www.example.test/p/player',
    );

    expect(result.selectedVariation).toEqual({ Colour: 'Black' });
  });

  it('captures checked radio variation attributes and respects candidate limits', () => {
    const manyImages = Array.from(
      { length: 40 },
      (_, index) =>
        `<a href="/docs/file-${index}.pdf">Manual ${index}</a><img src="/img/${index}.jpg" width="500" height="500" />`,
    ).join('');
    const result = extractFromHtml(
      `<!doctype html><html><head>
        <script type="application/ld+json">{"@type":"Product","name":"Radio Item","sku":"R-1"}</script>
      </head><body>
        <fieldset>
          <legend>Size</legend>
          <label><input type="radio" name="size" value="small" />Small</label>
          <label><input type="radio" name="size" value="large" checked />Large</label>
        </fieldset>
        ${manyImages}
      </body></html>`,
      'https://www.example.test/radio?variant=large',
    );

    expect(result.selectedVariation).toEqual({ variant: 'large', Size: 'Large' });
    expect(result.retailerVariantId).toBe('large');
    expect(result.images.length).toBeLessThanOrEqual(30);
    expect(result.documents.length).toBeLessThanOrEqual(30);
  });
});
