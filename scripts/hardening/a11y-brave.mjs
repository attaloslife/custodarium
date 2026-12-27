/**
 * Headless Brave accessibility audit for the production extension pages.
 * Uses CDP's computed accessibility tree to verify interactive controls/dialogs have names
 * and checks basic document/form labelling issues. This complements (does not replace)
 * manual keyboard/screen-reader review.
 *
 * Requires Brave; run after: npm run build:brave
 *   node scripts/hardening/a11y-brave.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  connectToPage,
  discoverExtensionId,
  evaluateJson,
  launchBrave,
  navigateToExtensionPage,
  sleep,
} from '../feasibility/lib/cdp.mjs';

const OUT_DIR = join(tmpdir(), 'custodarium-hardening-e2e');
mkdirSync(OUT_DIR, { recursive: true });
let currentExtensionId = null;

async function waitFor(cdp, predicateExpression, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastValue;
  while (Date.now() < deadline) {
    lastValue = await evaluateJson(cdp, `Boolean(${predicateExpression})`);
    if (lastValue) return;
    await sleep(120);
  }
  const body = await evaluateJson(cdp, 'document.body.innerText.slice(0, 1200)');
  throw new Error(`Timed out waiting for ${label}. Last=${lastValue}. Body: ${body}`);
}

async function seedDatabase(cdp) {
  await evaluateJson(
    cdp,
    `(async () => {
      const now = '2026-12-26T10:00:00.000Z';
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('custodarium');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const stores = ['products', 'folders', 'product_folders', 'notes', 'specifications', 'product_links'];
      const tx = db.transaction(stores, 'readwrite');
      const store = (name) => tx.objectStore(name);
      const base = { status: 'active', favourite: false, favouriteKey: 0, archived: false, archivedKey: 0, capturedAt: now, updatedAt: now };
      store('products').put({ ...base, id: 'a11y-p1', name: 'Accessibility Drill', retailer: 'shop.example.test', sourceUrl: 'https://shop.example.test/p/drill', price: { amount: '129.90', currency: 'EUR' }, rating: { value: '4.7', scale: 5, source: 'shop' }, ratingCount: 1234 });
      store('products').put({ ...base, id: 'a11y-p2', name: 'Accessibility Lamp', retailer: 'shop2.example.test', sourceUrl: 'https://shop2.example.test/p/lamp', price: { amount: '49.99', currency: 'EUR' } });
      store('folders').put({ id: 'a11y-f1', parentId: null, name: 'Tools', displayOrder: 0, createdAt: now, updatedAt: now });
      store('product_folders').put({ productId: 'a11y-p1', folderId: 'a11y-f1', addedAt: now });
      store('specifications').put({ id: 'a11y-s1', productId: 'a11y-p1', section: 'Battery', name: 'Voltage', value: '18', unit: 'V', displayOrder: 0 });
      store('notes').put({ id: 'a11y-n1', productId: 'a11y-p1', format: 'html', content: '<p>Safe note</p>', createdAt: now, updatedAt: now });
      store('product_links').put({ id: 'a11y-l1', productIdA: 'a11y-p1', productIdB: 'a11y-p2', relationshipType: 'same_product', createdAt: now });
      await new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      db.close();
      return true;
    })()`,
  );
}

async function contrastAudit(cdp) {
  return evaluateJson(
    cdp,
    `(() => {
      const parseColor = (value) => {
        const match = String(value).match(/rgba?\\(([^)]+)\\)/);
        if (!match) return null;
        const parts = match[1].split(/[\\s,\\/]+/).filter(Boolean).map(Number);
        if (parts.length < 3 || parts.some((part) => Number.isNaN(part))) return null;
        return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] === undefined ? 1 : parts[3] };
      };
      const blend = (top, bottom) => {
        const alpha = top.a + bottom.a * (1 - top.a);
        if (alpha <= 0) return { r: 0, g: 0, b: 0, a: 0 };
        return {
          r: (top.r * top.a + bottom.r * bottom.a * (1 - top.a)) / alpha,
          g: (top.g * top.a + bottom.g * bottom.a * (1 - top.a)) / alpha,
          b: (top.b * top.a + bottom.b * bottom.a * (1 - top.a)) / alpha,
          a: alpha,
        };
      };
      const channel = (value) => {
        const s = value / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      const luminance = (color) =>
        0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
      const ratio = (a, b) => {
        const l1 = luminance(a);
        const l2 = luminance(b);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };
      const effectiveBackground = (element) => {
        const layers = [];
        let current = element;
        while (current) {
          const style = getComputedStyle(current);
          const parsed = parseColor(style.backgroundColor);
          if (parsed && parsed.a > 0) layers.push(parsed);
          current = current.parentElement;
        }
        let result = { r: 255, g: 255, b: 255, a: 1 };
        for (let index = layers.length - 1; index >= 0; index -= 1) {
          result = blend(layers[index], result);
        }
        return result;
      };
      const cumulativeOpacity = (element) => {
        let opacity = 1;
        let current = element;
        while (current) {
          const style = getComputedStyle(current);
          opacity *= Number(style.opacity);
          current = current.parentElement;
        }
        return opacity;
      };
      const rgbString = (color) =>
        'rgb(' + Math.round(color.r) + ', ' + Math.round(color.g) + ', ' + Math.round(color.b) + ')';
      const issues = [];
      const seen = new Set();
      const elements = Array.from(document.body.querySelectorAll('*'));
      for (const element of elements) {
        const tag = element.tagName.toLowerCase();
        if (['script', 'style', 'noscript', 'template', 'option', 'select'].includes(tag)) continue;
        let text = '';
        for (const node of element.childNodes) {
          if (node.nodeType === Node.TEXT_NODE) text += node.textContent || '';
        }
        text = text.replace(/\\s+/g, ' ').trim();
        if (!text) continue;
        if (element.closest('[disabled]')) continue;
        if (element.getAttribute('aria-hidden') === 'true') continue;
        const style = getComputedStyle(element);
        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
          continue;
        }
        const rect = element.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) continue;
        if (rect.bottom < -5000 || rect.top > document.documentElement.scrollHeight + 5000) continue;
        const color = parseColor(style.color);
        if (!color) continue;
        const background = effectiveBackground(element);
        const opacity = cumulativeOpacity(element);
        const foreground = blend({ ...color, a: color.a * opacity }, background);
        const fontSize = parseFloat(style.fontSize) || 16;
        const weight = style.fontWeight === 'bold' ? 700 : Number(style.fontWeight) || 400;
        const isLarge = fontSize >= 24 || (fontSize >= 18.66 && weight >= 700);
        const required = isLarge ? 3 : 4.5;
        const measured = ratio(foreground, background);
        if (measured + 0.01 < required) {
          const key = tag + '|' + element.className + '|' + text.slice(0, 60) + '|' + measured.toFixed(2);
          if (!seen.has(key)) {
            seen.add(key);
            issues.push({
              type: 'insufficient-text-contrast',
              tag,
              className: typeof element.className === 'string' ? element.className : '',
              text: text.slice(0, 80),
              ratio: Math.round(measured * 100) / 100,
              required,
              fontSize,
              fontWeight: weight,
              foreground: rgbString(foreground),
              background: rgbString(background),
            });
          }
        }
      }
      for (const input of Array.from(document.querySelectorAll('input[placeholder], textarea[placeholder]'))) {
        if (input.closest('[disabled]')) continue;
        const style = getComputedStyle(input);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const rect = input.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) continue;
        const placeholderStyle = getComputedStyle(input, '::placeholder');
        const color = parseColor(placeholderStyle.color);
        if (!color) continue;
        const background = effectiveBackground(input);
        let start = background;
        const ownBackground = parseColor(style.backgroundColor);
        if (ownBackground && ownBackground.a > 0) start = blend(ownBackground, background);
        const opacity = cumulativeOpacity(input) * Number(placeholderStyle.opacity || 1);
        const foreground = blend({ ...color, a: color.a * opacity }, start);
        const measured = ratio(foreground, start);
        if (measured + 0.01 < 4.5) {
          issues.push({
            type: 'insufficient-placeholder-contrast',
            tag: input.tagName.toLowerCase(),
            text: (input.getAttribute('placeholder') || '').slice(0, 80),
            ratio: Math.round(measured * 100) / 100,
            required: 4.5,
            foreground: rgbString(foreground),
            background: rgbString(start),
          });
        }
      }
      return { checkedElements: elements.length, issues: issues.slice(0, 40), totalIssues: issues.length };
    })()`,
  );
}

async function auditPage(cdp, label) {
  await cdp.send('Accessibility.enable');
  const tree = await cdp.send('Accessibility.getFullAXTree');
  const interactiveRoles = new Set([
    'button',
    'link',
    'textbox',
    'searchbox',
    'combobox',
    'checkbox',
    'radio',
    'tab',
    'slider',
    'spinbutton',
    'switch',
    'menuitem',
    'option',
  ]);
  const issues = [];
  let interactiveCount = 0;
  for (const node of tree.nodes ?? []) {
    if (node.ignored) continue;
    const role = node.role?.value ?? '';
    const name = (node.name?.value ?? '').trim();
    if (interactiveRoles.has(role)) {
      interactiveCount += 1;
      if (!name) {
        issues.push({ type: 'unnamed-interactive-control', role, nodeId: node.backendDOMNodeId });
      }
    }
    if ((role === 'dialog' || role === 'alertdialog') && !name) {
      issues.push({ type: 'unnamed-dialog', role, nodeId: node.backendDOMNodeId });
    }
    if (role === 'image' && !name) {
      issues.push({ type: 'unnamed-image', role, nodeId: node.backendDOMNodeId });
    }
  }
  const dom = await evaluateJson(
    cdp,
    `(() => {
      const ids = Array.from(document.querySelectorAll('[id]')).map((el) => el.id);
      const duplicates = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
      const unlabeledControls = Array.from(document.querySelectorAll('input, select, textarea')).filter((el) => {
        if (el.type === 'hidden') return false;
        const id = el.id;
        const forLabel = id ? document.querySelector('label[for="' + CSS.escape(id) + '"]') : null;
        return !(
          el.getAttribute('aria-label') ||
          el.getAttribute('aria-labelledby') ||
          el.getAttribute('title') ||
          forLabel ||
          el.closest('label')
        );
      }).length;
      return {
        lang: document.documentElement.getAttribute('lang'),
        duplicateIds: duplicates,
        unlabeledControls,
      };
    })()`,
  );
  if (!dom.lang) issues.push({ type: 'missing-html-lang' });
  if (dom.duplicateIds.length > 0) {
    issues.push({ type: 'duplicate-ids', ids: dom.duplicateIds });
  }
  if (dom.unlabeledControls > 0) {
    issues.push({ type: 'unlabeled-form-controls', count: dom.unlabeledControls });
  }
  const contrast = await contrastAudit(cdp);
  issues.push(...contrast.issues);
  return {
    label,
    interactiveCount,
    dom,
    contrast: { checkedElements: contrast.checkedElements, issueCount: contrast.totalIssues },
    issues,
  };
}

async function auditDarkContrast(cdp, pages) {
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: 'dark' }],
  });
  const issues = [];
  const checked = [];
  for (const [path, label] of pages) {
    await navigateToExtensionPage(cdp, currentExtensionId, path);
    await sleep(250);
    const state = await evaluateJson(
      cdp,
      `(() => {
        const style = getComputedStyle(document.body);
        return {
          mediaMatches: matchMedia('(prefers-color-scheme: dark)').matches,
          backgroundColor: style.backgroundColor,
          color: style.color,
        };
      })()`,
    );
    const contrast = await contrastAudit(cdp);
    if (!state.mediaMatches) {
      issues.push({ page: label, type: 'dark-scheme-media-not-emulated' });
    }
    if (state.backgroundColor === 'rgb(255, 255, 255)') {
      issues.push({ page: label, type: 'dark-scheme-not-applied', state });
    }
    for (const issue of contrast.issues) {
      issues.push({ page: label, ...issue });
    }
    checked.push({
      label,
      mediaMatches: state.mediaMatches,
      backgroundColor: state.backgroundColor,
      issueCount: contrast.totalIssues,
    });
  }
  await cdp.send('Emulation.setEmulatedMedia', { features: [] });
  return { pages: checked, issues };
}

async function auditReducedMotion(cdp, pages) {
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  const issues = [];
  const checked = [];
  for (const [path, label] of pages) {
    await navigateToExtensionPage(cdp, currentExtensionId, path);
    await sleep(200);
    const report = await evaluateJson(
      cdp,
      `(() => {
        const mediaMatches = matchMedia('(prefers-reduced-motion: reduce)').matches;
        const offenders = [];
        const elements = [document.documentElement, ...document.querySelectorAll('*')];
        for (const element of elements) {
          for (const pseudo of [null, '::before', '::after']) {
            const style = getComputedStyle(element, pseudo);
            const transition = style.transitionDuration.split(',').map((value) => {
              const trimmed = value.trim();
              if (trimmed.endsWith('ms')) return parseFloat(trimmed) / 1000;
              if (trimmed.endsWith('s')) return parseFloat(trimmed);
              return 0;
            });
            const animation = style.animationDuration.split(',').map((value) => {
              const trimmed = value.trim();
              if (trimmed.endsWith('ms')) return parseFloat(trimmed) / 1000;
              if (trimmed.endsWith('s')) return parseFloat(trimmed);
              return 0;
            });
            const maxTransition = Math.max(0, ...transition);
            const maxAnimation = Math.max(0, ...animation);
            const animationName = style.animationName;
            const hasAnimation = animationName && animationName !== 'none' && maxAnimation > 0.001;
            const hasTransition = maxTransition > 0.001;
            if (hasTransition || hasAnimation) {
              offenders.push({
                tag: element.tagName?.toLowerCase() ?? 'root',
                className: typeof element.className === 'string' ? element.className : '',
                pseudo,
                maxTransition,
                maxAnimation,
                animationName,
              });
            }
          }
        }
        return { mediaMatches, offenders: offenders.slice(0, 10), totalOffenders: offenders.length };
      })()`,
    );
    if (!report.mediaMatches) {
      issues.push({ page: label, type: 'reduced-motion-media-not-emulated' });
    }
    if (report.totalOffenders > 0) {
      issues.push({
        page: label,
        type: 'motion-not-disabled',
        count: report.totalOffenders,
        examples: report.offenders,
      });
    }
    checked.push({ label, offenders: report.totalOffenders });
  }
  await cdp.send('Emulation.setEmulatedMedia', { features: [] });
  return { pages: checked, issues };
}

async function auditReflow(cdp, pages) {
  const issues = [];
  const measurements = [];
  for (const width of [640, 320]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    for (const [path, label] of pages) {
      await navigateToExtensionPage(cdp, currentExtensionId, path);
      await sleep(200);
      const metrics = await evaluateJson(
        cdp,
        `(() => {
          const doc = document.documentElement;
          const body = document.body;
          const viewport = window.innerWidth;
          const offenders = [];
          for (const element of Array.from(body.querySelectorAll('*'))) {
            const style = getComputedStyle(element);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            const rect = element.getBoundingClientRect();
            if (rect.width < 2 || rect.height < 2) continue;
            if (rect.right <= viewport + 1 && rect.left >= -1) continue;
            let clipped = false;
            let ancestor = element.parentElement;
            while (ancestor && ancestor !== body) {
              const ancestorStyle = getComputedStyle(ancestor);
              if (/(auto|scroll|hidden|clip)/.test(ancestorStyle.overflowX)) {
                const ancestorRect = ancestor.getBoundingClientRect();
                if (ancestorRect.left >= -1 && ancestorRect.right <= viewport + 1) {
                  clipped = true;
                  break;
                }
              }
              ancestor = ancestor.parentElement;
            }
            if (!clipped) {
              offenders.push({
                tag: element.tagName.toLowerCase(),
                className: typeof element.className === 'string' ? element.className.slice(0, 80) : '',
                left: Math.round(rect.left),
                right: Math.round(rect.right),
              });
            }
          }
          return {
            viewport,
            documentScrollWidth: doc.scrollWidth,
            documentClientWidth: doc.clientWidth,
            bodyScrollWidth: body.scrollWidth,
            horizontalDocumentOverflow: doc.scrollWidth > doc.clientWidth + 1,
            offenders: offenders.slice(0, 10),
            totalOffenders: offenders.length,
          };
        })()`,
      );
      measurements.push({ width, label, ...metrics });
      if (metrics.horizontalDocumentOverflow) {
        issues.push({
          page: label,
          width,
          type: 'horizontal-document-overflow',
          scrollWidth: metrics.documentScrollWidth,
          clientWidth: metrics.documentClientWidth,
        });
      }
      if (metrics.totalOffenders > 0) {
        issues.push({
          page: label,
          width,
          type: 'unclipped-content-outside-viewport',
          count: metrics.totalOffenders,
          examples: metrics.offenders,
        });
      }
    }
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  return { measurements, issues };
}

async function pressKey(cdp, key, code, keyCode, text) {
  const base = {
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode,
  };
  await cdp.send('Input.dispatchKeyEvent', {
    type: text ? 'keyDown' : 'rawKeyDown',
    ...base,
    ...(text ? { text } : {}),
  });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await sleep(80);
}

async function auditKeyboard(cdp) {
  await navigateToExtensionPage(cdp, currentExtensionId, '/dashboard.html');
  await waitFor(cdp, `document.querySelectorAll('.product-card').length === 2`, 'seeded dashboard for keyboard');
  await evaluateJson(
    cdp,
    `(() => {
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
      document.body.focus();
      return true;
    })()`,
  );
  const tabStops = [];
  for (let index = 0; index < 8; index += 1) {
    await pressKey(cdp, 'Tab', 'Tab', 9);
    const stop = await evaluateJson(
      cdp,
      `(() => {
        const element = document.activeElement;
        if (!element || element === document.body) return null;
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return {
          tag: element.tagName.toLowerCase(),
          label: (element.getAttribute('aria-label') || element.textContent || element.getAttribute('placeholder') || '').replace(/\\s+/g, ' ').trim().slice(0, 60),
          visible: rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none',
          outlineStyle: style.outlineStyle,
          outlineWidth: style.outlineWidth,
          outlineColor: style.outlineColor,
          boxShadow: style.boxShadow,
          hasVisibleFocus:
            (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2) ||
            (style.boxShadow && style.boxShadow !== 'none'),
        };
      })()`,
    );
    if (stop) tabStops.push(stop);
  }
  const issues = [];
  if (tabStops.length < 4) issues.push({ type: 'keyboard-tab-navigation-failed', stops: tabStops.length });
  for (const stop of tabStops) {
    if (!stop.visible) issues.push({ type: 'keyboard-focus-invisible-element', stop });
    if (!stop.hasVisibleFocus) issues.push({ type: 'missing-visible-focus-indicator', stop });
  }

  const focusAndActivate = async (selectorExpression, key, code, keyCode, text) => {
    await evaluateJson(cdp, `(() => { const el = ${selectorExpression}; if (!el) throw new Error('Missing element'); el.focus(); return true; })()`);
    await pressKey(cdp, key, code, keyCode, text);
  };
  await focusAndActivate(
    `Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Accessibility Drill')).querySelector('.product-card__button')`,
    'Enter',
    'Enter',
    13,
    '\r',
  );
  const detailOpened = await evaluateJson(cdp, `Boolean(document.querySelector('.detail-panel'))`).catch(() => false);
  const detailFocus = await evaluateJson(
    cdp,
    `(() => {
      const el = document.activeElement;
      if (!el) return null;
      const style = getComputedStyle(el);
      return {
        insideDetail: Boolean(el.closest('.detail-panel')),
        tag: el.tagName.toLowerCase(),
        hasVisibleFocus:
          (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2) ||
          (style.boxShadow && style.boxShadow !== 'none'),
      };
    })()`,
  );
  if (!detailOpened) issues.push({ type: 'keyboard-enter-did-not-open-detail' });
  if (detailFocus && !detailFocus.insideDetail) issues.push({ type: 'detail-focus-not-moved-inside', detailFocus });
  await evaluateJson(
    cdp,
    `(() => {
      const close = document.querySelector('.detail-panel__close');
      if (close) close.click();
      return true;
    })()`,
  );
  await waitFor(cdp, `!document.querySelector('.detail-panel')`, 'detail closed after keyboard check');
  await focusAndActivate(
    `Array.from(document.querySelectorAll('.library__top-actions button')).find((el) => el.textContent.trim() === 'Archives')`,
    'Enter',
    'Enter',
    13,
    '\r',
  );
  await waitFor(cdp, `Boolean(document.querySelector('.modal--archive'))`, 'archive modal via keyboard');
  const focusTrapCycle = [];
  for (let index = 0; index < 12; index += 1) {
    await pressKey(cdp, 'Tab', 'Tab', 9);
    focusTrapCycle.push(
      await evaluateJson(
        cdp,
        `Boolean(document.activeElement?.closest('.modal--archive'))`,
      ),
    );
  }
  if (focusTrapCycle.includes(false)) issues.push({ type: 'modal-focus-escaped', focusTrapCycle });
  await pressKey(cdp, 'Escape', 'Escape', 27);
  const modalClosedByEscape = await evaluateJson(
    cdp,
    `!document.querySelector('.modal--archive')`,
  ).catch(() => false);
  if (!modalClosedByEscape) issues.push({ type: 'modal-escape-did-not-close' });
  return {
    tabStops,
    detailOpened,
    detailFocus,
    focusTrapCycle,
    modalClosedByEscape,
    issues,
  };
}

async function main() {
  const brave = await launchBrave({ port: 9365 });
  const results = { pages: [] };
  try {
    const extensionId = await discoverExtensionId(brave.port);
    currentExtensionId = extensionId;
    const cdp = await connectToPage(brave.port);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'light' }],
    });

    await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
    await waitFor(cdp, `document.body.innerText.includes('Your product library is empty')`, 'empty dashboard');
    await seedDatabase(cdp);
    const loaded = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
    await cdp.send('Page.reload');
    await loaded;
    await waitFor(cdp, `document.querySelectorAll('.product-card').length === 2`, 'seeded dashboard');
    results.pages.push(await auditPage(cdp, 'dashboard-grid'));

    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Accessibility Drill')).querySelector('.product-card__button').click()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.detail-panel'))`, 'product detail');
    await sleep(150);
    results.pages.push(await auditPage(cdp, 'product-detail-overview'));

    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.detail-tab')).find((el) => el.textContent.startsWith('Linked')).click()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.detail-link-item'))`, 'linked tab');
    results.pages.push(await auditPage(cdp, 'product-detail-linked'));

    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.detail-tab')).find((el) => el.textContent.startsWith('Notes')).click()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('#note-editor'))`, 'notes tab');
    results.pages.push(await auditPage(cdp, 'product-detail-notes'));

    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.detail-tab')).find((el) => el.textContent.startsWith('Snapshot')).click()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.detail-snapshot'))`, 'snapshot tab');
    results.pages.push(await auditPage(cdp, 'product-detail-snapshot'));

    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.detail-tab')).find((el) => el.textContent.startsWith('Linked')).click()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.detail-link-item'))`, 'linked tab for compare');
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('button')).find((el) => el.textContent.includes('Compare linked products')).click()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.modal--compare'))`, 'compare modal');
    await waitFor(cdp, `document.activeElement?.closest('.modal--compare') !== null`, 'compare modal focus');
    results.pages.push(await auditPage(cdp, 'compare-modal'));
    await evaluateJson(cdp, `document.querySelector('.modal--compare .compare-modal__heading button').click()`);
    await waitFor(cdp, `!document.querySelector('.modal--compare')`, 'compare modal closed');

    await waitFor(cdp, `Boolean(document.querySelector('.product-card'))`, 'dashboard after detail close');
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.library__top-actions button')).find((el) => el.textContent.trim() === 'Archives').click()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.modal--archive'))`, 'archive modal');
    results.pages.push(await auditPage(cdp, 'archive-modal'));
    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('.modal--archive button')).find((el) => el.textContent.trim() === 'Close').click()`,
    );
    await waitFor(cdp, `!document.querySelector('.modal--archive')`, 'archive modal closed');

    await evaluateJson(
      cdp,
      `Array.from(document.querySelectorAll('button')).find((el) => el.textContent.includes('+ New')).click()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.modal'))`, 'folder modal');
    results.pages.push(await auditPage(cdp, 'folder-modal'));
    await evaluateJson(
      cdp,
      `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`,
    );
    await waitFor(cdp, `!document.querySelector('.modal')`, 'folder modal closed');

    for (const [path, label, waitText] of [
      ['/import.html', 'import-page', 'Bulk import'],
      ['/capture.html', 'capture-page', 'Manual capture'],
      ['/popup.html', 'popup-page', 'Custodarium'],
    ]) {
      await navigateToExtensionPage(cdp, extensionId, path);
      await waitFor(
        cdp,
        `document.body.innerText.toLowerCase().includes(${JSON.stringify(waitText.toLowerCase())})`,
        label,
      );
      await sleep(250);
      results.pages.push(await auditPage(cdp, label));
    }

    const pageMatrix = [
      ['/dashboard.html', 'dashboard-grid'],
      ['/import.html', 'import-page'],
      ['/capture.html', 'capture-page'],
      ['/popup.html', 'popup-page'],
    ];
    results.darkContrast = await auditDarkContrast(cdp, pageMatrix);
    results.reducedMotion = await auditReducedMotion(cdp, pageMatrix);
    results.reflow = await auditReflow(cdp, pageMatrix);
    results.keyboard = await auditKeyboard(cdp);

    cdp.close();
    const allIssues = [
      ...results.pages.flatMap((page) =>
        page.issues.map((issue) => ({ page: page.label, ...issue })),
      ),
      ...results.darkContrast.issues.map((issue) => ({ page: issue.page, ...issue })),
      ...results.reducedMotion.issues.map((issue) => ({ page: issue.page, ...issue })),
      ...results.reflow.issues.map((issue) => ({ page: issue.page, ...issue })),
      ...results.keyboard.issues.map((issue) => ({ page: 'keyboard', ...issue })),
    ];
    results.totalInteractiveControls = results.pages.reduce(
      (sum, page) => sum + page.interactiveCount,
      0,
    );
    results.colorSchemesAudited = ['light', 'dark'];
    results.issues = allIssues;
    results.passed = allIssues.length === 0;
    writeFileSync(join(OUT_DIR, 'a11y-results.json'), JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results, null, 2));
    if (!results.passed) {
      throw new Error(`Accessibility audit found ${allIssues.length} issue(s)`);
    }
  } finally {
    await brave.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
