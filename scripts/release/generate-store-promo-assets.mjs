/**
 * Generate store promotional tiles (small 440x280 and marquee 1400x560) from
 * the project-owned Custodarium SVG branding masters. Uses a local headless
 * Brave render (system fallback fonts only, no network requests, no third-party
 * marks or photographs) and writes PNGs into docs/release/store-assets.
 *
 * Requires Brave; run:
 *   node scripts/release/generate-store-promo-assets.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  browserCommand,
  connectToPage,
  evaluateJson,
  launchBrave,
  sleep,
} from '../feasibility/lib/cdp.mjs';

const outputDir = resolve('docs/release/store-assets');
mkdirSync(outputDir, { recursive: true });

const logoHorizontalDark = readFileSync(
  resolve('assets/branding/logo-horizontal-dark.svg'),
  'utf8',
).replace(/<\?xml[^>]*\?>\s*/i, '');

const TILES = [
  {
    file: 'promo-small-440x280.png',
    width: 440,
    height: 280,
    logoWidth: 326,
    taglineSize: 18,
    gap: 16,
  },
  {
    file: 'promo-marquee-1400x560.png',
    width: 1400,
    height: 560,
    logoWidth: 760,
    taglineSize: 38,
    gap: 30,
  },
];

function tileHtml({ width, height, logoWidth, taglineSize, gap }) {
  // The horizontal dark master is 570x150 (aspect ratio preserved by setting
  // width automatically so the SVG's intrinsic aspect ratio is retained).
  const logoHeight = Math.round((logoWidth * 150) / 570);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; }
  body {
    background: #073333;
    color: #FFFFFF;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: ${gap}px;
    font-family: Arial, Helvetica, sans-serif;
    text-align: center;
  }
  .logo { width: ${logoWidth}px; height: ${logoHeight}px; display: block; }
  .logo svg { width: 100%; height: 100%; display: block; }
  .tagline {
    margin: 0;
    font-size: ${taglineSize}px;
    line-height: 1.25;
    font-weight: 500;
    letter-spacing: 0.01em;
    color: #FFFFFF;
  }
</style>
</head>
<body>
  <div class="logo" aria-label="Custodarium by Attalos">${logoHorizontalDark}</div>
  <p class="tagline">Preserve what you discover.</p>
</body>
</html>`;
}

function pngDimensions(buffer) {
  const signature = '89504e470d0a1a0a';
  if (buffer.subarray(0, 8).toString('hex') !== signature) {
    throw new Error('Not a PNG file');
  }
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

async function main() {
  const browser = await launchBrave({
    port: 9394,
    headless: true,
    extensionDir: null,
  });
  const captured = [];
  try {
    const version = await browserCommand(browser.port, 'Browser.getVersion');
    const cdp = await connectToPage(browser.port);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    for (const tile of TILES) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: tile.width,
        height: tile.height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: 'dark' }],
      });
      const dataUrl =
        'data:text/html;charset=utf-8,' + encodeURIComponent(tileHtml(tile));
      const loaded = cdp.waitForEvent('Page.loadEventFired', 10_000).catch(() => undefined);
      const nav = await cdp.send('Page.navigate', { url: dataUrl });
      if (nav.error) throw new Error(`Navigation failed: ${nav.error.message}`);
      await loaded;
      await sleep(250);
      const metrics = await evaluateJson(
        cdp,
        `(() => {
          const logo = document.querySelector('.logo svg');
          const tagline = document.querySelector('.tagline');
          return {
            bodyText: document.body.innerText.trim(),
            logoBox: logo ? { width: logo.getBoundingClientRect().width, height: logo.getBoundingClientRect().height } : null,
            taglineBox: tagline ? { width: tagline.getBoundingClientRect().width, height: tagline.getBoundingClientRect().height } : null,
            overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            overflowY: document.documentElement.scrollHeight > document.documentElement.clientHeight,
          };
        })()`,
      );
      if (!metrics.logoBox || metrics.overflowX || metrics.overflowY) {
        throw new Error(`Promo tile layout invalid for ${tile.file}: ${JSON.stringify(metrics)}`);
      }
      const shot = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: false,
        clip: { x: 0, y: 0, width: tile.width, height: tile.height, scale: 1 },
      });
      const buffer = Buffer.from(shot.data, 'base64');
      const dimensions = pngDimensions(buffer);
      if (dimensions.width !== tile.width || dimensions.height !== tile.height) {
        throw new Error(
          `Unexpected PNG dimensions for ${tile.file}: ${dimensions.width}x${dimensions.height}`,
        );
      }
      const filePath = join(outputDir, tile.file);
      writeFileSync(filePath, buffer);
      captured.push({
        file: tile.file,
        width: dimensions.width,
        height: dimensions.height,
        bytes: buffer.length,
        logoBox: metrics.logoBox,
        taglineBox: metrics.taglineBox,
        overflowX: metrics.overflowX,
        overflowY: metrics.overflowY,
      });
      console.log(`Captured ${tile.file} (${dimensions.width}x${dimensions.height}, ${buffer.length} bytes)`);
    }

    console.log(
      JSON.stringify(
        {
          captured,
          browser: version.product,
          background: '#073333',
          logoMaster: 'assets/branding/logo-horizontal-dark.svg',
          tagline: 'Preserve what you discover.',
          fontFamily: 'Arial, Helvetica, sans-serif (system fallback, no font files distributed)',
          note: 'Project-owned branding only; no external network requests, retailer pages, third-party marks or real user data.',
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
  }
}

await main();
