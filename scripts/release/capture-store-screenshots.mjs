/**
 * Capture synthetic store-listing screenshots from the production dashboard.
 *
 * Seeds a small local demo library with generated placeholder product images
 * (no retailer pages, logos, real user data or external network requests),
 * then captures 1280x800 PNG screenshots into docs/release/store-assets.
 *
 * Requires Brave and a built extension; run after: npm run build:brave
 *   node scripts/release/capture-store-screenshots.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  BRAVE_PATH,
  browserCommand,
  connectToPage,
  discoverExtensionId,
  evaluateJson,
  launchBrave,
  navigateToExtensionPage,
  sleep,
} from '../feasibility/lib/cdp.mjs';

const args = process.argv.slice(2);
function argValue(name, fallback) {
  const index = args.indexOf(name);
  if (index >= 0 && args[index + 1]) return args[index + 1];
  return fallback;
}
const browserPath = argValue('--browser-path', BRAVE_PATH);
const extensionDir = resolve(argValue('--extension-dir', 'dist/brave-mv3'));
const outputDir = resolve(argValue('--out', 'docs/release/store-assets'));
mkdirSync(outputDir, { recursive: true });

const WIDTH = 1280;
const HEIGHT = 800;

async function waitFor(cdp, expression, label, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await evaluateJson(cdp, `Boolean(${expression})`);
    if (last) return;
    await sleep(80);
  }
  const body = await evaluateJson(cdp, 'document.body.innerText.slice(0, 1400)').catch(() => '');
  throw new Error(`Timed out waiting for ${label}. Last=${last}. Body=${body}`);
}

async function clickButton(cdp, label) {
  await evaluateJson(
    cdp,
    `(() => {
      const button = Array.from(document.querySelectorAll('button')).find(
        (entry) => entry.textContent.trim() === ${JSON.stringify(label)} && !entry.disabled
      );
      if (!button) throw new Error('Button missing: ' + ${JSON.stringify(label)});
      button.click();
      return true;
    })()`,
  );
}

async function waitForVisibleImages(cdp) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const ready = await evaluateJson(
      cdp,
      `(() => {
        const images = Array.from(document.querySelectorAll('img')).filter((img) => {
          const rect = img.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        return images.length > 0 && images.every((img) => img.complete && img.naturalWidth > 0);
      })()`,
    );
    if (ready) return;
    await sleep(100);
  }
  throw new Error('Visible images did not finish loading');
}

async function capture(cdp, fileName) {
  await sleep(250);
  const result = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false,
  });
  const filePath = join(outputDir, fileName);
  writeFileSync(filePath, Buffer.from(result.data, 'base64'));
  console.log(`Captured ${fileName}`);
}

async function seedDemoLibrary(cdp) {
  return evaluateJson(
    cdp,
    `(async () => {
      const now = '2026-12-20T10:00:00.000Z';
      const palette = [
        [198, 0], [168, 1], [32, 2], [214, 3], [276, 4], [16, 5],
        [48, 6], [232, 7], [188, 8], [134, 9], [24, 10], [102, 11],
      ];
      const makeBlob = (canvas, type, quality) => new Promise((resolve, reject) => {
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Canvas encode failed')), type, quality);
      });
      function roundedRect(ctx, x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
      }
      function drawGlyph(ctx, kind, hue, cx, cy) {
        ctx.save();
        ctx.translate(cx, cy);
        const dark = 'hsl(' + hue + ' 38% 27%)';
        const mid = 'hsl(' + hue + ' 46% 42%)';
        const light = 'hsl(' + ((hue + 32) % 360) + ' 70% 82%)';
        ctx.shadowColor = 'rgba(15, 30, 35, 0.22)';
        ctx.shadowBlur = 28;
        ctx.shadowOffsetY = 16;
        ctx.fillStyle = mid;
        ctx.strokeStyle = dark;
        ctx.lineWidth = 8;
        const body = (x, y, w, h, r) => { roundedRect(ctx, x, y, w, h, r); ctx.fill(); ctx.stroke(); };
        if (kind === 0 || kind === 1) {
          body(-120, -88, 170, 78, 24);
          ctx.beginPath(); ctx.moveTo(-54, 0); ctx.lineTo(10, 0); ctx.lineTo(34, 132); ctx.lineTo(-10, 136); ctx.closePath(); ctx.fill(); ctx.stroke();
          ctx.beginPath(); ctx.arc(78, -49, 44, 0, Math.PI * 2); ctx.fillStyle = light; ctx.fill(); ctx.stroke();
          ctx.beginPath(); ctx.arc(78, -49, 23, 0, Math.PI * 2); ctx.fillStyle = dark; ctx.fill();
          ctx.beginPath(); ctx.arc(-6, 142, 12, 0, Math.PI * 2); ctx.fillStyle = dark; ctx.fill();
        } else if (kind === 2) {
          body(-34, -140, 68, 250, 20);
          body(-110, -176, 220, 86, 34);
          ctx.beginPath(); ctx.ellipse(0, 130, 94, 22, 0, 0, Math.PI * 2); ctx.fillStyle = dark; ctx.fill();
          ctx.fillStyle = light; roundedRect(ctx, -82, -154, 164, 42, 16); ctx.fill();
        } else if (kind === 3) {
          body(-92, -128, 184, 256, 28);
          ctx.fillStyle = light; roundedRect(ctx, -62, -98, 124, 66, 12); ctx.fill(); ctx.stroke();
          ctx.beginPath(); ctx.arc(0, 44, 52, 0, Math.PI * 2); ctx.fillStyle = dark; ctx.fill();
          ctx.beginPath(); ctx.arc(0, 44, 26, 0, Math.PI * 2); ctx.fillStyle = light; ctx.fill();
          ctx.fillStyle = dark;
          for (const a of [-2.4, -0.8, 0.8, 2.4]) {
            ctx.beginPath(); ctx.arc(Math.cos(a) * 78, 44 + Math.sin(a) * 78, 7, 0, Math.PI * 2); ctx.fill();
          }
        } else if (kind === 4) {
          body(-84, -104, 168, 208, 24);
          ctx.fillStyle = light; roundedRect(ctx, -52, -70, 104, 60, 10); ctx.fill(); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(84, -18); ctx.lineTo(178, -44); ctx.lineTo(84, 24); ctx.closePath(); ctx.fillStyle = 'hsl(' + hue + ' 72% 62%)'; ctx.fill(); ctx.stroke();
          ctx.fillStyle = dark; ctx.beginPath(); ctx.arc(0, 66, 16, 0, Math.PI * 2); ctx.fill();
        } else if (kind === 5) {
          for (let i = 0; i < 3; i += 1) {
            ctx.beginPath(); ctx.ellipse(0, -68 + i * 68, 126 - i * 8, 42, 0.18, 0, Math.PI * 2);
            ctx.strokeStyle = i === 1 ? 'hsl(' + ((hue + 40) % 360) + ' 56% 46%)' : dark; ctx.lineWidth = 20; ctx.stroke();
          }
        } else if (kind === 6) {
          ctx.beginPath(); ctx.ellipse(0, 132, 110, 24, 0, 0, Math.PI * 2); ctx.fillStyle = dark; ctx.fill();
          body(-12, -132, 24, 264, 12);
          ctx.beginPath(); ctx.moveTo(0, -132); ctx.bezierCurveTo(20, -210, 128, -204, 132, -128); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(92, -128); ctx.lineTo(172, -88); ctx.lineTo(132, -52); ctx.closePath(); ctx.fillStyle = light; ctx.fill(); ctx.stroke();
        } else if (kind === 7) {
          body(-172, -92, 344, 184, 26);
          ctx.fillStyle = light;
          for (let row = 0; row < 4; row += 1) {
            for (let col = 0; col < 11; col += 1) {
              roundedRect(ctx, -148 + col * 28, -70 + row * 35, 20, 24, 5); ctx.fill();
            }
          }
        } else if (kind === 8) {
          body(-170, -66, 340, 132, 22);
          ctx.fillStyle = dark;
          for (const x of [-118, -54, 10, 74, 120]) {
            roundedRect(ctx, x, 12, 34, 18, 5); ctx.fill();
          }
          ctx.beginPath(); ctx.arc(0, -20, 26, 0, Math.PI * 2); ctx.fillStyle = light; ctx.fill();
        } else if (kind === 9) {
          roundedRect(ctx, -112, -118, 224, 262, 44); ctx.fill(); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(-112, -46); ctx.quadraticCurveTo(0, 22, 112, -46); ctx.stroke();
          ctx.strokeStyle = light; ctx.lineWidth = 22;
          ctx.beginPath(); ctx.arc(-128, -24, 54, Math.PI * 0.45, Math.PI * 1.55); ctx.stroke();
          ctx.beginPath(); ctx.arc(128, -24, 54, -Math.PI * 0.55, Math.PI * 0.55); ctx.stroke();
          ctx.fillStyle = dark; roundedRect(ctx, -48, -66, 96, 94, 22); ctx.fill();
        } else if (kind === 10) {
          ctx.beginPath(); ctx.arc(0, -108, 62, Math.PI, 0); ctx.stroke();
          body(-76, -106, 152, 226, 34);
          ctx.fillStyle = light; roundedRect(ctx, -42, -66, 84, 128, 20); ctx.fill(); ctx.stroke();
          ctx.fillStyle = dark; roundedRect(ctx, -112, 100, 224, 34, 16); ctx.fill(); ctx.stroke();
        } else {
          ctx.beginPath(); ctx.ellipse(0, 96, 96, 32, 0, 0, Math.PI * 2); ctx.fillStyle = dark; ctx.fill();
          ctx.beginPath(); ctx.moveTo(-62, 96); ctx.lineTo(62, 96); ctx.lineTo(42, 168); ctx.lineTo(-42, 168); ctx.closePath();
          ctx.fillStyle = 'hsl(' + ((hue + 32) % 360) + ' 52% 52%)'; ctx.fill(); ctx.stroke();
          ctx.strokeStyle = 'hsl(140 46% 38%)'; ctx.lineWidth = 12;
          for (const angle of [-0.65, 0, 0.65]) {
            ctx.beginPath(); ctx.moveTo(0, 86); ctx.quadraticCurveTo(angle * 150, -40, angle * 190, -120); ctx.stroke();
            ctx.save(); ctx.translate(angle * 190, -120); ctx.rotate(angle); ctx.beginPath(); ctx.ellipse(0, 0, 36, 64, 0, 0, Math.PI * 2); ctx.fillStyle = 'hsl(140 48% 46%)'; ctx.fill(); ctx.restore();
          }
        }
        ctx.restore();
      }
      const images = [];
      for (const [index, [hue, kind]] of palette.entries()) {
        const canvas = document.createElement('canvas');
        canvas.width = 960; canvas.height = 720;
        const ctx = canvas.getContext('2d');
        const grad = ctx.createLinearGradient(0, 0, 960, 720);
        grad.addColorStop(0, 'hsl(' + hue + ' 34% 92%)');
        grad.addColorStop(1, 'hsl(' + ((hue + 34) % 360) + ' 36% 78%)');
        ctx.fillStyle = grad; ctx.fillRect(0, 0, 960, 720);
        ctx.fillStyle = 'hsla(' + hue + ' 42% 96% / 0.55)';
        ctx.beginPath(); ctx.arc(150, 120, 190, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(820, 620, 230, 0, Math.PI * 2); ctx.fill();
        drawGlyph(ctx, kind, hue, 480, 344);
        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = 360; thumbCanvas.height = 270;
        const thumbCtx = thumbCanvas.getContext('2d');
        thumbCtx.drawImage(canvas, 0, 0, 360, 270);
        const originalBlob = await makeBlob(canvas, 'image/jpeg', 0.88);
        const thumbBlob = await makeBlob(thumbCanvas, 'image/webp', 0.82);
        images.push({
          index, hue,
          originalBytes: new Uint8Array(await originalBlob.arrayBuffer()),
          originalMime: originalBlob.type || 'image/jpeg',
          thumbBytes: new Uint8Array(await thumbBlob.arrayBuffer()),
          thumbMime: thumbBlob.type || 'image/webp',
        });
      }
      const products = [
        ['p-drill', 'Cordless Drill Set', 'Workshop power tool with brushless motor and two batteries.', 'Acme', 'D-18', 'D18-SET', 'shop.example.test', '129.90', 'EUR', '0.00', '4.7', 1234, ['f-tools', 'f-power'], 0, true, ['Voltage', '18', 'V'], ['Torque', '48', 'Nm'], ['Battery', '2 x 2.0', 'Ah'], ['Chuck', '13', 'mm']],
        ['p-drill2', 'Compact Drill Kit', 'Lighter alternative kit with charger and carrying case.', 'Northline', 'CD-18', 'CD18-KIT', 'tools.example.test', '118.50', 'EUR', '4.90', '4.5', 842, ['f-tools', 'f-power'], 1, false, ['Voltage', '18', 'V'], ['Torque', '45', 'Nm'], ['Battery', '2.0', 'Ah'], ['Weight', '1.3', 'kg']],
        ['p-lamp', 'Rechargeable Work Lamp', 'Folding LED work light with magnetic base and USB-C charging.', 'Lumen', 'WL-240', 'WL240', 'tools.example.test', '49.99', 'EUR', '0.00', '4.6', 318, ['f-tools'], 2, false, ['Brightness', '1200', 'lm'], ['Runtime', '8', 'h'], ['Rating', 'IP54', '']],
        ['p-meter', 'Digital Multimeter', 'True-RMS multimeter with auto-ranging and backlit display.', 'Voltix', 'TR-820', 'TR820', 'shop.example.test', '79.00', 'EUR', '0.00', '4.8', 2045, ['f-tools', 'f-measure'], 3, true, ['Display', '6000', 'counts'], ['Voltage', '1000', 'V DC'], ['Safety', 'CAT III 600 V', '']],
        ['p-laser', 'Laser Distance Meter', 'Compact 80 m laser measure with area and volume modes.', 'Voltix', 'LD-80', 'LD80', 'tools.example.test', '88.50', 'EUR', '0.00', '4.7', 671, ['f-tools', 'f-measure'], 4, false, ['Range', '80', 'm'], ['Accuracy', '±2', 'mm']],
        ['p-organiser', 'Cable Organiser Kit', 'Reusable hook-and-loop straps and desk clips in three sizes.', 'Northline', 'CO-30', 'CO30', 'home.example.test', '19.90', 'EUR', '0.00', '4.4', 512, ['f-tools'], 5, false, ['Pieces', '30', ''], ['Material', 'Nylon', '']],
        ['p-desk', 'Adjustable Desk Lamp', 'Dimmable desk lamp with warm and neutral LED modes.', 'Lumen', 'DL-400', 'DL400', 'home.example.test', '39.90', 'EUR', '0.00', '4.5', 421, ['f-office'], 6, false, ['Brightness', '600', 'lm'], ['Colour temperature', '2700-5700', 'K']],
        ['p-keyboard', 'Mechanical Keyboard', 'Compact hot-swappable keyboard with tactile switches.', 'Keyform', 'KF-75', 'KF75', 'shop.example.test', '109.00', 'EUR', '0.00', '4.8', 1320, ['f-office'], 7, true, ['Layout', '75%', ''], ['Connection', 'USB-C / Bluetooth', ''], ['Switches', 'Tactile', '']],
        ['p-dock', 'USB-C Docking Station', 'Eleven-port dock with dual display output and Ethernet.', 'Portline', 'DS-11', 'DS11', 'tools.example.test', '149.00', 'EUR', '0.00', '4.6', 984, ['f-office'], 8, false, ['Ports', '11', ''], ['Display', '2 x 4K60', ''], ['Power delivery', '100', 'W']],
        ['p-backpack', 'Insulated Backpack', 'Weather-resistant daypack with padded 16-inch laptop sleeve.', 'Trailhead', 'BP-24', 'BP24', 'outdoor.example.test', '64.00', 'EUR', '0.00', '4.5', 733, ['f-outdoor'], 9, false, ['Capacity', '24', 'L'], ['Laptop', '16', 'in']],
        ['p-lantern', 'Camping Lantern', 'Collapsible rechargeable lantern with power-bank output.', 'Trailhead', 'CL-500', 'CL500', 'outdoor.example.test', '29.90', 'EUR', '0.00', '4.4', 604, ['f-outdoor'], 10, false, ['Brightness', '500', 'lm'], ['Battery', '5000', 'mAh']],
        ['p-planter', 'Wall Planter Set', 'Set of three ceramic wall planters with mounting hardware.', 'Fern & Clay', 'WP-03', 'WP03', 'home.example.test', '24.50', 'EUR', '0.00', '4.3', 289, ['f-home'], 11, false, ['Pieces', '3', ''], ['Material', 'Ceramic', '']],
      ];
      const openDb = () => new Promise((resolve, reject) => {
        const request = indexedDB.open('custodarium');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const db = await openDb();
      const stores = [
        'products', 'folders', 'product_folders', 'specifications', 'notes',
        'assets', 'product_assets', 'thumbnails', 'product_links',
      ];
      const tx = db.transaction(stores, 'readwrite');
      const store = (name) => tx.objectStore(name);
      const folders = [
        ['f-tools', null, 'Workshop', 0],
        ['f-power', 'f-tools', 'Power Tools', 0],
        ['f-measure', 'f-tools', 'Measuring', 1],
        ['f-office', null, 'Home Office', 1],
        ['f-outdoor', null, 'Outdoor', 2],
        ['f-home', null, 'Home', 3],
      ];
      for (const [id, parentId, name, order] of folders) {
        store('folders').put({ id, parentId, name, displayOrder: order, createdAt: now, updatedAt: now });
      }
      const base = { status: 'active', archived: false, archivedKey: 0, capturedAt: now, updatedAt: now };
      let assetCounter = 0;
      for (const [id, name, description, brand, model, sku, retailer, amount, currency, shipping, ratingValue, ratingCount, folderIds, imageIndex, favourite, ...specPairs] of products) {
        const capturedAt = new Date(Date.parse(now) - imageIndex * 3600000).toISOString();
        store('products').put({
          ...base, id, name, description, brand, model, sku, retailer, seller: 'Example Store',
          sourceUrl: 'https://' + retailer + '/p/' + id,
          canonicalUrl: 'https://' + retailer + '/p/' + id,
          price: { amount, currency },
          shipping: { amount: shipping, currency },
          rating: { value: ratingValue, scale: 5, source: 'shop' },
          ratingCount,
          availability: 'In stock',
          selectedVariation: imageIndex === 0 ? { colour: 'Graphite', battery: '2 x 2.0 Ah' } : undefined,
          completeness: { score: 0.95, missingFields: [] },
          favourite, favouriteKey: favourite ? 1 : 0,
          capturedAt, updatedAt: capturedAt,
        });
        for (const folderId of folderIds) {
          store('product_folders').put({ productId: id, folderId, addedAt: capturedAt });
        }
        for (const [index, [specName, value, unit]] of specPairs.entries()) {
          store('specifications').put({
            id: 'spec-' + id + '-' + index,
            productId: id,
            section: 'Technical details',
            name: specName,
            value,
            unit: unit || undefined,
            displayOrder: index,
          });
        }
        const image = images[imageIndex];
        const assetId = 'asset-' + id;
        const originalBlob = new Blob([image.originalBytes], { type: image.originalMime });
        const thumbBlob = new Blob([image.thumbBytes], { type: image.thumbMime });
        assetCounter += 1;
        store('assets').put({
          id: assetId,
          sha256: assetCounter.toString(16).padStart(64, 'a'),
          mimeType: image.originalMime,
          fileSize: originalBlob.size,
          width: 960, height: 720,
          originalBlob,
          createdAt: capturedAt,
        });
        store('product_assets').put({
          id: 'pa-' + id,
          productId: id, assetId, type: 'image',
          fileName: id + '.jpg',
          sourceUrl: 'https://' + retailer + '/img/' + id + '.jpg',
          isPrimary: true, isPrimaryKey: 1, displayOrder: 0, capturedAt,
        });
        store('thumbnails').put({
          assetId, width: 360, height: 270,
          mimeType: image.thumbMime, blob: thumbBlob,
        });
      }
      const pdfBlob = new Blob(['%PDF-1.4\\n% synthetic demo manual\\n%%EOF\\n'], { type: 'application/pdf' });
      store('assets').put({
        id: 'asset-manual', sha256: 'b'.repeat(64), mimeType: 'application/pdf',
        fileSize: pdfBlob.size, originalBlob: pdfBlob, createdAt: now,
      });
      store('product_assets').put({
        id: 'pa-drill-manual', productId: 'p-drill', assetId: 'asset-manual', type: 'document',
        fileName: 'cordless-drill-manual.pdf', sourceUrl: 'https://shop.example.test/docs/drill.pdf',
        isPrimary: false, isPrimaryKey: 0, displayOrder: 1, capturedAt: now,
      });
      store('notes').put({
        id: 'note-drill', productId: 'p-drill', format: 'html',
        content: '<p>Check the <strong>torque settings</strong> before drilling into plasterboard. Compare with the compact kit for a lighter everyday option.</p>',
        createdAt: now, updatedAt: now,
      });
      store('product_links').put({
        id: 'link-drills', productIdA: 'p-drill', productIdB: 'p-drill2',
        relationshipType: 'same_product', createdAt: now,
      });
      await new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      db.close();
      return { products: products.length, folders: folders.length, images: images.length };
    })()`,
  );
}

async function main() {
  const browser = await launchBrave({
    port: 9391,
    headless: true,
    browserPath,
    extensionDir,
  });
  try {
    const version = await browserCommand(browser.port, 'Browser.getVersion');
    const extensionId = await discoverExtensionId(browser.port);
    const cdp = await connectToPage(browser.port);
    const pageErrors = [];
    cdp.on('Runtime.exceptionThrown', (params) => {
      pageErrors.push(
        params.exceptionDetails?.exception?.description ??
          params.exceptionDetails?.text ??
          'Unknown page exception',
      );
    });
    cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error' || params.type === 'assert') {
        pageErrors.push(
          params.args
            .map((arg) => arg.value ?? arg.description ?? arg.type ?? '')
            .join(' '),
        );
      }
    });
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: WIDTH,
      height: HEIGHT,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'light' }],
    });

    await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
    await waitFor(cdp, `document.body.innerText.includes('Your product library is empty')`, 'empty dashboard');
    const seeded = await seedDemoLibrary(cdp);
    const reloaded = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
    await cdp.send('Page.reload');
    await reloaded;
    await waitFor(
      cdp,
      `document.querySelector('.library__count')?.textContent.includes('12 products')`,
      'seeded demo library',
    );
    await waitForVisibleImages(cdp);

    await capture(cdp, '01-library-grid.png');

    await evaluateJson(
      cdp,
      `(() => {
        const card = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Cordless Drill Set'));
        card.querySelector('.product-card__button').click();
        return true;
      })()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.detail-panel'))`, 'product detail');
    await waitForVisibleImages(cdp);
    await evaluateJson(
      cdp,
      `(() => {
        const tab = Array.from(document.querySelectorAll('.detail-tab')).find((el) => el.textContent.startsWith('Specifications'));
        if (tab) tab.click();
        return true;
      })()`,
    );
    await sleep(250);
    await capture(cdp, '02-product-detail.png');

    await clickButton(cdp, 'Close');
    await waitFor(cdp, `!document.querySelector('.detail-panel')`, 'detail closed');
    for (const productName of ['Cordless Drill Set', 'Compact Drill Kit']) {
      await evaluateJson(
        cdp,
        `(() => {
          const card = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes(${JSON.stringify(productName)}));
          const checkbox = card?.querySelector('input[type="checkbox"]');
          if (!checkbox) throw new Error('Card checkbox missing for ' + ${JSON.stringify(productName)});
          checkbox.click();
          return true;
        })()`,
      );
      await sleep(120);
    }
    await clickButton(cdp, 'Compare (2)');
    await waitFor(cdp, `Boolean(document.querySelector('.modal--compare'))`, 'compare modal');
    await waitForVisibleImages(cdp);
    await capture(cdp, '03-compare.png');

    await clickButton(cdp, 'Close');
    await waitFor(cdp, `!document.querySelector('.modal--compare')`, 'compare closed');
    await evaluateJson(
      cdp,
      `(() => {
        const button = Array.from(document.querySelectorAll('button')).find((el) => el.textContent.trim() === 'Clear selection');
        if (button) button.click();
        return true;
      })()`,
    );
    await sleep(150);
    await clickButton(cdp, 'Archives');
    await waitFor(cdp, `Boolean(document.querySelector('.modal--archive'))`, 'archive modal');
    await capture(cdp, '04-archives.png');

    await clickButton(cdp, 'Close');
    await waitFor(cdp, `!document.querySelector('.modal--archive')`, 'archive closed');
    await clickButton(cdp, 'Table');
    await waitFor(cdp, `document.querySelectorAll('.product-table__row').length > 0`, 'table view');
    await waitForVisibleImages(cdp);
    await capture(cdp, '05-table-view.png');

    console.log(
      JSON.stringify(
        {
          captured: 5,
          viewport: `${WIDTH}x${HEIGHT}`,
          seeded,
          browser: version.product,
          outputDir,
          note: 'Synthetic demo data and generated placeholder product images only; no retailer pages, logos or user data.',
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
