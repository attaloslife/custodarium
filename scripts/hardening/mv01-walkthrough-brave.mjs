/**
 * MV-01 assisted accessibility / keyboard / zoom / forced-colors walkthrough.
 *
 * This automates the machine-checkable parts of the manual accessibility playbook:
 * fresh-profile production install/no host permissions, populated popup/capture/import
 * states, keyboard-only Quick/Advanced Save, dashboard navigation/bulk bar/detail tabs/
 * dialogs/native confirmations, 640x400 + 320x640 zoom/reflow checks on open dialogs and
 * long modal content, forced-colors emulation and light/dark/reduced-motion sampling.
 *
 * It does NOT replace the human screen-reader / assistive-technology usability gate:
 * automated AX-tree inspection cannot judge screen-reader speech order, announcement
 * quality or native browser dialog usability.
 *
 * Requires Brave; run after: npm run build:brave
 *   node scripts/hardening/mv01-walkthrough-brave.mjs
 */
import { createServer } from 'node:http';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  browserCommand,
  connectToPage,
  createCdpClient,
  discoverExtensionId,
  evaluateJson,
  launchBrave,
  listTargets,
  navigateToExtensionPage,
  sleep,
} from '../feasibility/lib/cdp.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const EXTENSION_SOURCE = resolve(REPO_ROOT, 'dist/brave-mv3');
const OUT_DIR = join(tmpdir(), 'custodarium-hardening-e2e');
mkdirSync(OUT_DIR, { recursive: true });

const MAIN_IMAGE_BASE64 = readFileSync(
  new URL('../../public/icon/16.png', import.meta.url),
).toString('base64');
const SIDE_IMAGE_BASE64 = readFileSync(
  new URL('../../public/icon/32.png', import.meta.url),
).toString('base64');
const DETAIL_IMAGE_BASE64 = readFileSync(
  new URL('../../public/icon/48.png', import.meta.url),
).toString('base64');
const IMAGES = {
  'main.png': MAIN_IMAGE_BASE64,
  'side.png': SIDE_IMAGE_BASE64,
  'detail.png': DETAIL_IMAGE_BASE64,
};
const DOCUMENTS = {
  'manual.pdf': '%PDF-1.4 manual original bytes',
  'datasheet.pdf': '%PDF-1.4 datasheet original bytes',
};

const results = {
  startedAt: new Date().toISOString(),
  environment: {},
  checks: {},
  states: [],
  zoom: [],
  darkContrast: [],
  forcedColors: [],
  reducedMotion: [],
  nativeDialogs: [],
  issues: [],
  limitations: [
    'Automated AX-tree, contrast, reflow and keyboard checks do not replace a human screen-reader/AT usability session (Narrator/NVDA/VoiceOver speech, reading order and announcement quality).',
    'Native browser permission-prompt cancellation was not automated here; unit coverage exists in tests/quick-save.test.ts (structured MediaPermissionError without fetch) and the real prompt cancellation remains part of MV-01 human review.',
    '200% zoom and 320 CSS px width are emulated by CSS-pixel viewport reduction (640x400 and 320x640), not OS display scaling or physical monitor zoom.',
    'Forced-colors mode is emulated with CDP prefers/forced-colors media overrides; Windows High Contrast theme rendering itself remains a human visual review item.',
  ],
};

function progress(message) {
  console.log('[mv01] ' + message);
}

function check(name, condition, detail) {
  const passed = Boolean(condition);
  results.checks[name] = passed;
  if (!passed) {
    results.issues.push({ type: 'failed-check', name, ...(detail === undefined ? {} : { detail }) });
  }
  return passed;
}

function noteIssue(issue) {
  results.issues.push(issue);
  return false;
}

async function waitFor(cdp, expression, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let last = undefined;
  while (Date.now() < deadline) {
    try {
      last = await evaluateJson(cdp, `Boolean(${expression})`);
    } catch {
      last = false;
    }
    if (last) return;
    await sleep(120);
  }
  const body = await evaluateJson(cdp, 'document.body?.innerText?.slice(0, 1500) ?? ""').catch(
    () => '',
  );
  throw new Error(`Timed out waiting for ${label}. Last=${last}. Body: ${body}`);
}

async function waitForText(cdp, text, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await evaluateJson(
      cdp,
      `document.body?.innerText?.toLowerCase().includes(${JSON.stringify(text.toLowerCase())}) ?? false`,
    ).catch(() => false);
    if (found) return;
    await sleep(150);
  }
  const body = await evaluateJson(cdp, 'document.body?.innerText?.slice(0, 2000) ?? ""').catch(
    () => '',
  );
  throw new Error(`Timed out waiting for text ${text}. Body: ${body}`);
}

async function waitForGone(cdp, expression, label, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const present = await evaluateJson(cdp, `Boolean(${expression})`).catch(() => false);
    if (!present) return;
    await sleep(120);
  }
  throw new Error(`Timed out waiting for ${label} to disappear`);
}

function withTimeout(promise, ms, label = 'cdp send') {
  return new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => rejectPromise(new Error(`${label} timed out after ${ms} ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolvePromise(value);
      },
      (error) => {
        clearTimeout(timer);
        rejectPromise(error);
      },
    );
  });
}

async function pressKey(cdp, key, code, keyCode, text, modifiers = 0) {
  const base = {
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode,
    modifiers,
  };
  try {
    await withTimeout(
      cdp.send('Input.dispatchKeyEvent', {
        type: text ? 'keyDown' : 'rawKeyDown',
        ...base,
        ...(text ? { text } : {}),
      }),
      2500,
      `keyDown ${key}`,
    );
  } catch {
    // The target may close on keyDown (for example Advanced Save popup -> capture tab).
    await sleep(60);
    return;
  }
  try {
    await withTimeout(
      cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }),
      500,
      `keyUp ${key}`,
    );
  } catch {
    // Target closed between keyDown and keyUp.
  }
  await sleep(90);
}

async function focusElement(cdp, expression) {
  await evaluateJson(
    cdp,
    `(() => {
      const el = ${expression};
      if (!el) throw new Error('Missing focus target: ' + ${JSON.stringify(expression)});
      el.focus();
      return document.activeElement === el;
    })()`,
  );
  await sleep(60);
}

async function activateWithKeyboard(cdp, expression) {
  await focusElement(cdp, expression);
  await pressKey(cdp, 'Enter', 'Enter', 13, '\r');
}

async function setInputValue(cdp, selectorOrExpression, value) {
  await evaluateJson(
    cdp,
    `(() => {
      const input = ${selectorOrExpression};
      if (!input) throw new Error('Input not found');
      const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
  await sleep(80);
}

async function closeTarget(port, cdp, targetId) {
  try {
    cdp.close();
  } catch {
    // ignore
  }
  if (targetId) {
    try {
      await browserCommand(port, 'Target.closeTarget', { targetId });
    } catch {
      // already closed
    }
  }
  await sleep(150);
}

async function openBackgroundPopup(port, extensionId, expectedText = 'Custodarium') {
  const created = await browserCommand(port, 'Target.createTarget', {
    url: `chrome-extension://${extensionId}/popup.html`,
    background: true,
  });
  const targetId = created.targetId;
  let target = null;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && !target) {
    const targets = await listTargets(port);
    target = targets.find((entry) => entry.id === targetId) ?? null;
    if (!target) await sleep(100);
  }
  if (!target) throw new Error('Popup target not found');
  const cdp = await createCdpClient(target.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await waitForText(cdp, expectedText);
  return { cdp, targetId };
}

async function waitForTargetByUrl(port, predicate, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const targets = await listTargets(port);
    const found = targets.find((target) => predicate(target));
    if (found) return found;
    await sleep(150);
  }
  throw new Error('Timed out waiting for target');
}

async function readDatabase(cdp) {
  return evaluateJson(
    cdp,
    `(async () => {
      const db = await new Promise((resolveDb, rejectDb) => {
        const request = indexedDB.open('custodarium');
        request.onsuccess = () => resolveDb(request.result);
        request.onerror = () => rejectDb(request.error);
      });
      const readAll = (name) => new Promise((resolveRead, rejectRead) => {
        const tx = db.transaction(name, 'readonly');
        const req = tx.objectStore(name).getAll();
        req.onsuccess = () => resolveRead(req.result);
        req.onerror = () => rejectRead(req.error);
      });
      const products = await readAll('products');
      const assets = await readAll('assets');
      const productAssets = await readAll('product_assets');
      const folders = await readAll('folders');
      const jobs = await readAll('import_jobs');
      const assetSummaries = [];
      for (const asset of assets) {
        const bytes = new Uint8Array(await asset.originalBlob.arrayBuffer());
        let binary = '';
        for (let offset = 0; offset < bytes.length; offset += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
        }
        assetSummaries.push({
          id: asset.id,
          mimeType: asset.mimeType,
          fileSize: asset.fileSize,
          text: asset.mimeType === 'application/pdf' ? await asset.originalBlob.text() : '',
          base64: btoa(binary),
        });
      }
      db.close();
      return {
        products: products.map((product) => ({
          id: product.id,
          name: product.name,
          selectedVariation: product.selectedVariation,
          price: product.price,
          status: product.status,
          favourite: Boolean(product.favourite),
          archived: Boolean(product.archived),
        })),
        assetSummaries,
        productAssets: productAssets.map((link) => ({
          productId: link.productId,
          assetId: link.assetId,
          type: link.type,
          fileName: link.fileName,
          isPrimary: link.isPrimary,
        })),
        folders: folders.map((folder) => ({
          id: folder.id,
          parentId: folder.parentId,
          name: folder.name,
        })),
        jobs: jobs.map((job) => ({ id: job.id, status: job.status, counts: job.counts })),
      };
    })()`,
  );
}

// ---------------------------------------------------------------------------
// Accessibility / contrast / zoom helpers
// ---------------------------------------------------------------------------

const INTERACTIVE_ROLES = new Set([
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

function axProperty(node, name) {
  const entry = (node.properties ?? []).find((property) => property.name === name);
  return entry ? entry.value?.value : undefined;
}

async function collectAx(cdp) {
  await cdp.send('Accessibility.enable');
  const tree = await cdp.send('Accessibility.getFullAXTree');
  const controls = [];
  const dialogs = [];
  const issues = [];
  for (const node of tree.nodes ?? []) {
    if (node.ignored) continue;
    const role = node.role?.value ?? '';
    const name = (node.name?.value ?? '').trim();
    const description = (node.description?.value ?? '').trim();
    if (INTERACTIVE_ROLES.has(role)) {
      controls.push({
        role,
        name,
        description,
        disabled: axProperty(node, 'disabled') === true,
        checked: axProperty(node, 'checked'),
        selected: axProperty(node, 'selected'),
        pressed: axProperty(node, 'pressed'),
        expanded: axProperty(node, 'expanded'),
      });
      if (!name) {
        issues.push({ type: 'unnamed-interactive-control', role, nodeId: node.backendDOMNodeId });
      }
    }
    if (role === 'dialog' || role === 'alertdialog') {
      dialogs.push({
        role,
        name,
        description,
        modal: axProperty(node, 'modal'),
      });
      if (!name) issues.push({ type: 'unnamed-dialog', role, nodeId: node.backendDOMNodeId });
    }
    if (role === 'image' && !name) {
      issues.push({ type: 'unnamed-image', nodeId: node.backendDOMNodeId });
    }
  }
  return { controls, dialogs, issues };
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
          opacity *= Number(getComputedStyle(current).opacity);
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

async function auditPage(cdp, label, { contrast = true } = {}) {
  const ax = await collectAx(cdp);
  const dom = await evaluateJson(
    cdp,
    `(() => {
      const ids = Array.from(document.querySelectorAll('[id]')).map((el) => el.id);
      const idSet = new Set(ids);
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
      const brokenReferences = [];
      for (const el of Array.from(document.querySelectorAll('[aria-labelledby],[aria-describedby],[aria-controls]'))) {
        for (const attr of ['aria-labelledby', 'aria-describedby', 'aria-controls']) {
          const value = el.getAttribute(attr);
          if (!value) continue;
          for (const ref of value.split(/\\s+/).filter(Boolean)) {
            if (!idSet.has(ref)) brokenReferences.push({ attr, ref, tag: el.tagName.toLowerCase() });
          }
        }
      }
      const liveRegions = Array.from(document.querySelectorAll('[role="status"],[role="alert"],[aria-live]'))
        .filter((el) => !el.closest('[inert]'))
        .map((el) => ({
          role: el.getAttribute('role') || '',
          ariaLive: el.getAttribute('aria-live') || '',
          text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 200),
        }))
        .filter((entry) => entry.text.length > 0);
      return {
        lang: document.documentElement.getAttribute('lang'),
        duplicateIds: duplicates,
        unlabeledControls,
        brokenReferences: brokenReferences.slice(0, 10),
        liveRegions: liveRegions.slice(0, 20),
      };
    })()`,
  );
  const issues = [...ax.issues];
  if (!dom.lang) issues.push({ type: 'missing-html-lang' });
  if (dom.duplicateIds.length > 0) issues.push({ type: 'duplicate-ids', ids: dom.duplicateIds });
  if (dom.unlabeledControls > 0) issues.push({ type: 'unlabeled-form-controls', count: dom.unlabeledControls });
  if (dom.brokenReferences.length > 0) issues.push({ type: 'broken-aria-references', refs: dom.brokenReferences });
  let contrastResult = { checkedElements: 0, totalIssues: 0 };
  if (contrast) {
    const measured = await contrastAudit(cdp);
    contrastResult = { checkedElements: measured.checkedElements, totalIssues: measured.totalIssues };
    issues.push(...measured.issues);
  }
  return {
    label,
    interactiveCount: ax.controls.length,
    controls: ax.controls.map(({ role, name, disabled, checked, selected, pressed, expanded }) => ({
      role,
      name,
      disabled,
      checked,
      selected,
      pressed,
      expanded,
    })),
    dialogs: ax.dialogs,
    liveRegions: dom.liveRegions,
    dom: {
      lang: dom.lang,
      duplicateIds: dom.duplicateIds,
      unlabeledControls: dom.unlabeledControls,
      brokenReferences: dom.brokenReferences.length,
    },
    contrast: contrastResult,
    issues,
  };
}

async function recordState(cdp, label, options = {}) {
  const audit = await auditPage(cdp, label, options);
  results.states.push(audit);
  for (const issue of audit.issues) results.issues.push({ page: label, ...issue });
  return audit;
}

function hasControl(audit, role, matcher, extra = () => true) {
  return audit.controls.some((control) => {
    if (control.role !== role) return false;
    const nameMatches = typeof matcher === 'string' ? control.name === matcher : matcher.test(control.name);
    return nameMatches && extra(control);
  });
}

function getDialog(audit, matcher) {
  return audit.dialogs.find((dialog) =>
    typeof matcher === 'string' ? dialog.name === matcher : matcher.test(dialog.name),
  );
}

async function auditZoom(cdp, label) {
  const metrics = await evaluateJson(
    cdp,
    `(() => {
      const viewport = window.innerWidth;
      const doc = document.documentElement;
      const body = document.body;
      const offenders = [];
      const insideAllowedHorizontalScroll = (element) => {
        let ancestor = element.parentElement;
        while (ancestor && ancestor !== body) {
          const style = getComputedStyle(ancestor);
          if (/(auto|scroll)/.test(style.overflowX)) {
            const rect = ancestor.getBoundingClientRect();
            if (rect.left >= -1 && rect.right <= viewport + 1 && ancestor.scrollWidth > ancestor.clientWidth + 1) {
              return true;
            }
          }
          ancestor = ancestor.parentElement;
        }
        return false;
      };
      for (const element of Array.from(body.querySelectorAll('*'))) {
        const tag = element.tagName.toLowerCase();
        if (['script', 'style', 'noscript', 'template', 'option'].includes(tag)) continue;
        const style = getComputedStyle(element);
        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') continue;
        const rect = element.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) continue;
        if (rect.right <= viewport + 1 && rect.left >= -1) continue;
        if (insideAllowedHorizontalScroll(element)) continue;
        offenders.push({
          tag,
          className: typeof element.className === 'string' ? element.className.slice(0, 90) : '',
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          interactive: element.matches('button,input,select,textarea,a[href],[role="tab"],[role="button"]'),
          text: (element.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 60),
        });
      }
      const dialogControls = Array.from(document.querySelectorAll('[role="dialog"] button, [role="dialog"] input, [role="dialog"] select, [role="dialog"] textarea, [role="dialog"] a[href], [role="dialog"] [role="tab"]'))
        .filter((element) => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
        })
        .map((element) => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return {
            tag: element.tagName.toLowerCase(),
            name: (element.getAttribute('aria-label') || element.textContent || element.getAttribute('placeholder') || '').replace(/\\s+/g, ' ').trim().slice(0, 60),
            withinViewport: rect.left >= -1 && rect.right <= viewport + 1,
            visible: style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0,
          };
        });
      return {
        viewport,
        height: window.innerHeight,
        documentScrollWidth: doc.scrollWidth,
        documentClientWidth: doc.clientWidth,
        bodyScrollWidth: body.scrollWidth,
        horizontalDocumentOverflow: doc.scrollWidth > doc.clientWidth + 1,
        offenders: offenders.slice(0, 15),
        totalOffenders: offenders.length,
        dialogControlCount: dialogControls.length,
        dialogControlsOutsideViewport: dialogControls.filter((entry) => !entry.withinViewport).slice(0, 10),
        dialogControlsHidden: dialogControls.filter((entry) => !entry.visible).slice(0, 10),
      };
    })()`,
  );
  const entry = { label, ...metrics };
  results.zoom.push(entry);
  if (metrics.horizontalDocumentOverflow) {
    results.issues.push({
      page: label,
      type: 'zoom-horizontal-document-overflow',
      viewport: metrics.viewport,
      scrollWidth: metrics.documentScrollWidth,
      clientWidth: metrics.documentClientWidth,
    });
  }
  if (metrics.totalOffenders > 0) {
    results.issues.push({
      page: label,
      type: 'zoom-clipped-or-unreachable-content',
      viewport: metrics.viewport,
      count: metrics.totalOffenders,
      examples: metrics.offenders,
    });
  }
  if (metrics.dialogControlsOutsideViewport.length > 0) {
    results.issues.push({
      page: label,
      type: 'zoom-dialog-controls-outside-viewport',
      viewport: metrics.viewport,
      controls: metrics.dialogControlsOutsideViewport,
    });
  }
  if (metrics.dialogControlsHidden.length > 0) {
    results.issues.push({
      page: label,
      type: 'zoom-dialog-controls-hidden',
      viewport: metrics.viewport,
      controls: metrics.dialogControlsHidden,
    });
  }
  return entry;
}

async function auditForcedColors(cdp, label) {
  const report = await evaluateJson(
    cdp,
    `(() => {
      const rootStyle = getComputedStyle(document.documentElement);
      const vars = {
        surface: rootStyle.getPropertyValue('--surface').trim(),
        surfaceMuted: rootStyle.getPropertyValue('--surface-muted').trim(),
        text: rootStyle.getPropertyValue('--text').trim(),
        textMuted: rootStyle.getPropertyValue('--text-muted').trim(),
        border: rootStyle.getPropertyValue('--border').trim(),
        focus: rootStyle.getPropertyValue('--focus').trim(),
        buttonBg: rootStyle.getPropertyValue('--button-bg').trim(),
        buttonText: rootStyle.getPropertyValue('--button-text').trim(),
      };
      const excludedButtons = new Set([
        'product-card__button',
        'table-link',
        'detail-tab',
        'popup__link',
        'sidebar__item',
        'sidebar__mini-button',
        'sidebar__toggle',
        'sidebar__new-button',
        'capture__link-button',
      ]);
      const borderOffenders = [];
      for (const element of Array.from(document.querySelectorAll('button, input, select, textarea'))) {
        if (element.matches('input[type="checkbox"], input[type="radio"], input[type="file"]')) continue;
        if (Array.from(element.classList).some((name) => excludedButtons.has(name))) continue;
        const style = getComputedStyle(element);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const rect = element.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) continue;
        const borderWidth = parseFloat(style.borderTopWidth) || 0;
        const color = style.borderTopColor;
        if (style.borderTopStyle === 'none' || borderWidth < 1 || color === 'rgba(0, 0, 0, 0)' || color === 'transparent') {
          borderOffenders.push({
            tag: element.tagName.toLowerCase(),
            className: typeof element.className === 'string' ? element.className : '',
            text: (element.textContent || element.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 50),
            borderStyle: style.borderTopStyle,
            borderWidth: style.borderTopWidth,
            borderColor: color,
          });
        }
      }
      const selectedStates = [];
      for (const selector of [
        '.view-toggle__button.is-active',
        '.detail-tab.is-active',
        '.sidebar__item.is-active',
        '.product-card.is-selected',
        '.product-table__row.is-selected',
        '.capture__thumb-choice.is-selected',
      ]) {
        for (const element of Array.from(document.querySelectorAll(selector))) {
          const style = getComputedStyle(element);
          selectedStates.push({
            selector,
            outlineStyle: style.outlineStyle,
            outlineWidth: style.outlineWidth,
            outlineColor: style.outlineColor,
          });
        }
      }
      const forcedAdjustNone = Array.from(document.querySelectorAll('*')).filter(
        (element) => getComputedStyle(element).forcedColorAdjust === 'none',
      ).length;
      return {
        mediaMatches: matchMedia('(forced-colors: active)').matches,
        vars,
        borderOffenders: borderOffenders.slice(0, 15),
        totalBorderOffenders: borderOffenders.length,
        selectedStates,
        forcedAdjustNone,
      };
    })()`,
  );
  const focusCheck = await evaluateJson(
    cdp,
    `(() => {
      const active = document.activeElement;
      if (!active || active === document.body) return null;
      const style = getComputedStyle(active);
      return {
        tag: active.tagName.toLowerCase(),
        className: typeof active.className === 'string' ? active.className : '',
        label: (active.getAttribute('aria-label') || active.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 60),
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
        outlineColor: style.outlineColor,
      };
    })()`,
  );
  const entry = { label, ...report, focusCheck };
  results.forcedColors.push(entry);
  if (!report.mediaMatches) {
    results.issues.push({ page: label, type: 'forced-colors-not-emulated' });
  }
  const expectedVars = {
    surface: 'Canvas',
    surfaceMuted: 'Canvas',
    text: 'CanvasText',
    textMuted: 'CanvasText',
    border: 'ButtonText',
    focus: 'Highlight',
    buttonBg: 'ButtonFace',
    buttonText: 'ButtonText',
  };
  for (const [key, expected] of Object.entries(expectedVars)) {
    if (report.vars[key] !== expected) {
      results.issues.push({ page: label, type: 'forced-colors-token-mismatch', key, expected, actual: report.vars[key] });
    }
  }
  if (report.totalBorderOffenders > 0) {
    results.issues.push({
      page: label,
      type: 'forced-colors-missing-control-border',
      count: report.totalBorderOffenders,
      examples: report.borderOffenders,
    });
  }
  if (report.forcedAdjustNone > 0) {
    results.issues.push({ page: label, type: 'forced-color-adjust-none', count: report.forcedAdjustNone });
  }
  for (const selected of report.selectedStates) {
    const width = parseFloat(selected.outlineWidth) || 0;
    if (selected.outlineStyle === 'none' || width < 2) {
      results.issues.push({ page: label, type: 'forced-colors-selected-state-not-outlined', selected });
    }
  }
  if (!focusCheck) {
    results.issues.push({ page: label, type: 'forced-colors-focus-sampling-missing' });
  } else {
    const width = parseFloat(focusCheck.outlineWidth) || 0;
    if (focusCheck.outlineStyle === 'none' || width < 2 || focusCheck.outlineColor === 'rgba(0, 0, 0, 0)') {
      results.issues.push({ page: label, type: 'forced-colors-missing-focus-indicator', focusCheck });
    }
  }
  return entry;
}

async function motionAudit(cdp, label) {
  const report = await evaluateJson(
    cdp,
    `(() => {
      const offenders = [];
      const elements = [document.documentElement, ...document.querySelectorAll('*')];
      for (const element of elements) {
        for (const pseudo of [null, '::before', '::after']) {
          const style = getComputedStyle(element, pseudo);
          const duration = (value) => {
            const trimmed = value.trim();
            if (trimmed.endsWith('ms')) return parseFloat(trimmed) / 1000;
            if (trimmed.endsWith('s')) return parseFloat(trimmed);
            return 0;
          };
          const maxTransition = Math.max(0, ...style.transitionDuration.split(',').map(duration));
          const maxAnimation = Math.max(0, ...style.animationDuration.split(',').map(duration));
          const animationName = style.animationName;
          const hasAnimation = animationName && animationName !== 'none' && maxAnimation > 0.001;
          if (maxTransition > 0.001 || hasAnimation) {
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
      return {
        mediaMatches: matchMedia('(prefers-reduced-motion: reduce)').matches,
        offenders: offenders.slice(0, 10),
        totalOffenders: offenders.length,
      };
    })()`,
  );
  results.reducedMotion.push({ label, ...report });
  if (!report.mediaMatches) {
    results.issues.push({ page: label, type: 'reduced-motion-not-emulated' });
  }
  if (report.totalOffenders > 0) {
    results.issues.push({
      page: label,
      type: 'motion-not-disabled',
      count: report.totalOffenders,
      examples: report.offenders,
    });
  }
  return report;
}

async function focusAndExpectVisibleOutline(cdp, expression) {
  await focusElement(cdp, expression);
  return evaluateJson(
    cdp,
    `(() => {
      const el = document.activeElement;
      if (!el) return { ok: false, reason: 'no active element' };
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        ok:
          rect.width > 0 &&
          rect.height > 0 &&
          style.visibility !== 'hidden' &&
          style.display !== 'none' &&
          ((style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2) ||
            (style.boxShadow && style.boxShadow !== 'none')),
        tag: el.tagName.toLowerCase(),
        label: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
        boxShadow: style.boxShadow,
      };
    })()`,
  );
}

async function tabCycleInside(cdp, containerSelector, maxTabs = 12, shift = false) {
  const stops = [];
  let escaped = false;
  for (let index = 0; index < maxTabs; index += 1) {
    await pressKey(cdp, 'Tab', 'Tab', 9, undefined, shift ? 8 : 0);
    const inside = await evaluateJson(
      cdp,
      `(() => {
        const active = document.activeElement;
        const container = document.querySelector(${JSON.stringify(containerSelector)});
        return Boolean(container && active && container.contains(active));
      })()`,
    );
    stops.push(inside);
    if (!inside) escaped = true;
  }
  return { stops, escaped };
}

async function triggerNativeConfirm(cdp, actionExpression, accept, expectedType = 'confirm') {
  const dialogPromise = cdp.waitForEvent('Page.javascriptDialogOpening', 8000);
  await evaluateJson(
    cdp,
    `(() => {
      setTimeout(() => {
        const action = ${actionExpression};
        if (typeof action === 'function') action();
        else if (action && typeof action.click === 'function') action.click();
        else throw new Error('Native dialog action not found');
      }, 0);
      return true;
    })()`,
  );
  const params = await dialogPromise;
  await cdp.send('Page.handleJavaScriptDialog', { accept });
  await sleep(250);
  results.nativeDialogs.push({
    type: params.type,
    message: params.message,
    accepted: accept,
    expectedType,
  });
  return params;
}

// ---------------------------------------------------------------------------
// Fixture server / test extension
// ---------------------------------------------------------------------------

function startServer() {
  const handler = (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;
    const productPage = (name, sku, price, images, extra = '') => {
      const jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name,
        description: `<p>${name} fixture for MV-01</p>`,
        brand: { '@type': 'Brand', name: 'Acme' },
        manufacturer: { name: 'Acme Works' },
        model: `${sku}-MODEL`,
        mpn: `${sku}-MPN`,
        sku,
        productID: `${sku}-PID`,
        gtin13: '4006381333931',
        image: images.map((image) => `${base}/img/${image}`),
        aggregateRating: { ratingValue: '4.6', bestRating: '5', ratingCount: 123, reviewCount: 12 },
        offers: [
          {
            '@type': 'Offer',
            sku: 'RED',
            name: 'Red variant',
            price,
            priceCurrency: 'EUR',
            availability: 'https://schema.org/InStock',
            seller: { name: 'Acme Store' },
          },
        ],
      };
      return `<!doctype html><html lang="en"><head>
        <title>${name} fixture page</title>
        <link rel="canonical" href="${base}/p/${sku.toLowerCase()}" />
        <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
      </head><body>
        <h1>${name}</h1>
        <label for="colour">Colour</label>
        <select id="colour" name="colour">
          <option value="blue">Blue</option>
          <option value="red" selected>Red</option>
        </select>
        ${extra}
        <a href="${base}/docs/manual.pdf">Manual</a>
        <a href="${base}/docs/datasheet.pdf">Datasheet</a>
      </body></html>`;
    };
    if (url.pathname === '/product') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(
        productPage('Cordless Drill', 'MV01-DRILL', '129.90', ['main.png', 'side.png', 'detail.png']),
      );
      return;
    }
    if (url.pathname === '/product-advanced') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(
        productPage('Advanced Drill', 'MV01-ADV', '119.90', ['main.png', 'side.png', 'detail.png']),
      );
      return;
    }
    if (url.pathname === '/product-zoom') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(
        productPage('Zoom Fixture Product', 'MV01-ZOOM', '19.90', ['side.png']),
      );
      return;
    }
    if (url.pathname === '/product-error') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end('<!doctype html><html lang="en"><head><title></title></head><body><div>No product information</div></body></html>');
      return;
    }
    if (url.pathname === '/product/ok1') {
      const jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: 'Imported Drill One',
        description: 'Bulk imported product',
        brand: { name: 'Acme' },
        sku: 'SKU-ONE',
        productID: 'B0OK000001',
        image: [`${base}/img/main.png`, `${base}/img/side.png`],
        offers: {
          '@type': 'Offer',
          price: '10.00',
          priceCurrency: 'EUR',
          availability: 'https://schema.org/InStock',
        },
      };
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(`<!doctype html><html lang="en"><head>
        <title>Imported Drill One</title>
        <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
      </head><body><h1>Imported Drill One</h1></body></html>`);
      return;
    }
    if (url.pathname === '/product/ok2') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end('<!doctype html><html lang="en"><head><title>Duplicate Lamp</title></head><body><h1>Duplicate Lamp</h1></body></html>');
      return;
    }
    if (url.pathname === '/product/fail') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end('<!doctype html><html lang="en"><head><title></title></head><body><div>No product information</div></body></html>');
      return;
    }
    if (url.pathname === '/cart') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end('<!doctype html><html lang="en"><body><h1>List source tab</h1></body></html>');
      return;
    }
    if (url.pathname === '/favicon.ico') {
      response.writeHead(204);
      response.end();
      return;
    }
    if (url.pathname.startsWith('/img/')) {
      const name = url.pathname.slice(5);
      if (name in IMAGES) {
        response.writeHead(200, { 'content-type': 'image/png' });
        response.end(Buffer.from(IMAGES[name], 'base64'));
        return;
      }
    }
    if (url.pathname.startsWith('/docs/')) {
      const name = url.pathname.slice(6);
      if (name in DOCUMENTS) {
        response.writeHead(200, { 'content-type': 'application/pdf' });
        response.end(DOCUMENTS[name]);
        return;
      }
    }
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('not found');
  };
  const server = createServer(handler);
  return new Promise((resolveServer) => {
    server.listen(0, '127.0.0.1', () => resolveServer({ server, port: server.address().port }));
  });
}

function prepareTestExtension() {
  if (!existsSync(resolve(EXTENSION_SOURCE, 'manifest.json'))) {
    throw new Error('dist/brave-mv3 is missing. Run npm run build:brave first.');
  }
  const root = mkdtempSync(join(tmpdir(), 'custodarium-mv01-ext-'));
  cpSync(EXTENSION_SOURCE, root, { recursive: true });
  const manifestPath = join(root, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.host_permissions = ['http://127.0.0.1/*'];
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return root;
}

async function seedDashboardExtras(cdp, base) {
  const pngBytes = [...Buffer.from(DETAIL_IMAGE_BASE64, 'base64')];
  await evaluateJson(
    cdp,
    `(async () => {
      const now = '2026-12-28T10:00:00.000Z';
      const db = await new Promise((resolveDb, rejectDb) => {
        const request = indexedDB.open('custodarium');
        request.onsuccess = () => resolveDb(request.result);
        request.onerror = () => rejectDb(request.error);
      });
      const stores = ['products', 'folders', 'product_folders', 'notes', 'specifications', 'assets', 'product_assets', 'product_links', 'settings'];
      const tx = db.transaction(stores, 'readwrite');
      const store = (name) => tx.objectStore(name);
      const baseProduct = { status: 'active', favourite: false, favouriteKey: 0, archived: false, archivedKey: 0, capturedAt: now, updatedAt: now };
      store('products').put({
        ...baseProduct, id: 'mv-p1', name: 'Accessibility Drill', retailer: 'shop.example.test',
        sourceUrl: 'https://shop.example.test/p/drill', canonicalUrl: 'https://shop.example.test/p/drill',
        brand: 'Acme', model: 'D-100', sku: 'SKU-A11Y',
        price: { amount: '129.90', currency: 'EUR' },
        selectedVariation: { colour: 'Red' },
        rating: { value: '4.7', scale: 5, source: 'shop' }, ratingCount: 1234,
        favourite: true, favouriteKey: 1,
        completeness: { score: 0.9, missingFields: ['seller'] },
      });
      store('products').put({
        ...baseProduct, id: 'mv-p2', name: 'Accessibility Lamp', retailer: 'shop2.example.test',
        sourceUrl: 'https://shop2.example.test/p/lamp', canonicalUrl: 'https://shop2.example.test/p/lamp',
        price: { amount: '49.99', currency: 'EUR' },
        rating: { value: '4.1', scale: 5, source: 'shop2' }, ratingCount: 50,
      });
      store('products').put({
        ...baseProduct, id: 'mv-p3', name: 'Accessibility Multimeter', retailer: 'shop3.example.test',
        sourceUrl: 'https://shop3.example.test/p/meter', canonicalUrl: 'https://shop3.example.test/p/meter',
        price: { amount: '79.00', currency: 'EUR' },
      });
      store('products').put({
        ...baseProduct, id: 'mv-p4', name: 'Archived Clamp', retailer: 'shop4.example.test',
        sourceUrl: 'https://shop4.example.test/p/clamp', archived: true, archivedKey: 1,
      });
      store('folders').put({ id: 'mv-f1', parentId: null, name: 'Tools', displayOrder: 0, createdAt: now, updatedAt: now });
      store('folders').put({ id: 'mv-f2', parentId: 'mv-f1', name: 'Cordless', displayOrder: 0, createdAt: now, updatedAt: now });
      store('product_folders').put({ productId: 'mv-p1', folderId: 'mv-f1', addedAt: now });
      store('product_folders').put({ productId: 'mv-p2', folderId: 'mv-f2', addedAt: now });
      store('specifications').put({ id: 'mv-s1', productId: 'mv-p1', section: 'Battery', name: 'Voltage', value: '18', unit: 'V', displayOrder: 0 });
      store('specifications').put({ id: 'mv-s2', productId: 'mv-p1', section: 'Battery', name: 'Capacity', value: '5000', unit: 'mAh', displayOrder: 1 });
      store('specifications').put({ id: 'mv-s3', productId: 'mv-p2', section: 'General', name: 'Weight', value: '1.2', unit: 'kg', displayOrder: 0 });
      store('notes').put({ id: 'mv-n1', productId: 'mv-p1', format: 'html', content: '<p>Safe <strong>note</strong> for accessibility</p>', createdAt: now, updatedAt: now });
      const pngBytes = Uint8Array.from(${JSON.stringify(pngBytes)}, (value) => value);
      const imageBlob = new Blob([pngBytes], { type: 'image/png' });
      const pdfBlob = new Blob(['%PDF-1.4 manual'], { type: 'application/pdf' });
      const snapshotBlob = new Blob(['<article><h2>Archived snapshot</h2><p>Static <strong>snapshot</strong></p></article>'], { type: 'text/html' });
      store('assets').put({ id: 'mv-a1', sha256: '1'.repeat(64), mimeType: 'image/png', fileSize: imageBlob.size, originalBlob: imageBlob, createdAt: now });
      store('assets').put({ id: 'mv-a2', sha256: '2'.repeat(64), mimeType: 'application/pdf', fileSize: pdfBlob.size, originalBlob: pdfBlob, createdAt: now });
      store('assets').put({ id: 'mv-a3', sha256: '3'.repeat(64), mimeType: 'text/html', fileSize: snapshotBlob.size, originalBlob: snapshotBlob, createdAt: now });
      store('product_assets').put({ id: 'mv-pa1', productId: 'mv-p1', assetId: 'mv-a1', type: 'image', fileName: 'drill.png', sourceUrl: 'https://shop.example.test/img/drill.png', isPrimary: true, isPrimaryKey: 1, displayOrder: 0, capturedAt: now });
      store('product_assets').put({ id: 'mv-pa2', productId: 'mv-p1', assetId: 'mv-a2', type: 'document', fileName: 'manual.pdf', sourceUrl: 'https://shop.example.test/docs/manual.pdf', isPrimary: false, isPrimaryKey: 0, displayOrder: 1, capturedAt: now });
      store('product_assets').put({ id: 'mv-pa3', productId: 'mv-p1', assetId: 'mv-a3', type: 'snapshot', fileName: 'snapshot-test.html', sourceUrl: 'https://shop.example.test/p/drill', isPrimary: false, isPrimaryKey: 0, displayOrder: 2, capturedAt: now });
      store('product_links').put({ id: 'mv-l1', productIdA: 'mv-p1', productIdB: 'mv-p2', relationshipType: 'same_product', createdAt: now });
      await new Promise((resolveTx, rejectTx) => {
        tx.oncomplete = () => resolveTx();
        tx.onerror = () => rejectTx(tx.error);
        tx.onabort = () => rejectTx(tx.error);
      });
      db.close();
      return true;
    })()`,
  );
}

async function seedImportPrerequisites(cdp, base) {
  await evaluateJson(
    cdp,
    `(async () => {
      const now = '2026-12-28T10:00:00.000Z';
      const db = await new Promise((resolveDb, rejectDb) => {
        const request = indexedDB.open('custodarium');
        request.onsuccess = () => resolveDb(request.result);
        request.onerror = () => rejectDb(request.error);
      });
      await new Promise((resolveTx, rejectTx) => {
        const tx = db.transaction(['folders', 'products'], 'readwrite');
        tx.objectStore('folders').put({
          id: 'mv-imports', parentId: null, name: 'Imports', displayOrder: 0,
          createdAt: now, updatedAt: now,
        });
        tx.objectStore('products').put({
          id: 'mv-existing-lamp', name: 'Existing Lamp', retailer: '127.0.0.1',
          retailerProductId: 'B0DUP00002',
          sourceUrl: ${JSON.stringify(`${base}/product/ok2`)},
          canonicalUrl: ${JSON.stringify(`${base}/product/ok2`)},
          status: 'active', favourite: false, favouriteKey: 0,
          archived: false, archivedKey: 0, capturedAt: now, updatedAt: now,
        });
        tx.oncomplete = () => resolveTx();
        tx.onerror = () => rejectTx(tx.error);
      });
      db.close();
      return true;
    })()`,
  );
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  progress('phase: production install');
  // Phase A: fresh-profile production install / permission surface.
  {
    const brave = await launchBrave({ port: 9366 });
    try {
      const extensionId = await discoverExtensionId(brave.port);
      const cdp = await connectToPage(brave.port);
      await cdp.send('Runtime.enable');
      await cdp.send('Page.enable');
      await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
      await waitFor(cdp, `document.body.innerText.includes('Your product library is empty')`, 'production empty dashboard');
      const install = await evaluateJson(
        cdp,
        `(async () => {
          const manifest = chrome.runtime.getManifest();
          const permissions = await chrome.permissions.getAll();
          return {
            name: manifest.name,
            description: manifest.description,
            version: manifest.version,
            versionName: manifest.version_name,
            icons: manifest.icons,
            action: manifest.action,
            permissions: manifest.permissions,
            optionalHostPermissions: manifest.optional_host_permissions,
            hostPermissions: manifest.host_permissions ?? null,
            declaredPermissions: permissions.permissions,
            grantedOrigins: permissions.origins,
            userAgent: navigator.userAgent,
          };
        })()`,
      );
      results.environment.productionInstall = install;
      results.environment.browser = { userAgent: install.userAgent, channel: 'Brave headless new' };
      check('production.nameIsCustodarium', install.name === 'Custodarium', install.name);
      check('production.descriptionPresent', Boolean(install.description), install.description);
      check('production.versionNameBeta', install.versionName === '1.0.0-beta.1', install.versionName);
      check('production.manifestVersion', install.version === '1.0.0', install.version);
      check(
        'production.requiredPermissionsExact',
        JSON.stringify([...(install.permissions ?? [])].sort()) ===
          JSON.stringify(['activeTab', 'scripting', 'unlimitedStorage']),
        install.permissions,
      );
      check('production.noInstallHostPermissions', install.hostPermissions === null, install.hostPermissions);
      check(
        'production.noGrantedOrigins',
        Array.isArray(install.grantedOrigins) && install.grantedOrigins.length === 0,
        install.grantedOrigins,
      );
      check(
        'production.iconsPresent',
        install.icons &&
          ['16', '32', '48', '128'].every((key) => typeof install.icons[key] === 'string'),
        install.icons,
      );
      check(
        'production.actionPopupPresent',
        install.action?.default_popup === 'popup.html',
        install.action,
      );
      await navigateToExtensionPage(cdp, extensionId, '/popup.html');
      await waitForText(cdp, 'v1.0.0-beta.1');
      const popupVersion = await evaluateJson(cdp, `document.querySelector('.popup__version')?.textContent?.trim() ?? ''`);
      check('production.popupDisplaysBetaVersion', popupVersion === 'v1.0.0-beta.1', popupVersion);
      await recordState(cdp, 'production-popup-empty-version');
      cdp.close();
    } finally {
      await brave.close();
    }
  }

  progress('phase: fixture setup');
  const { server, port: fixturePort } = await startServer();
  const base = `http://127.0.0.1:${fixturePort}`;
  const extensionDir = prepareTestExtension();
  const invalidArchive = join(OUT_DIR, 'mv01-invalid.custodarium');
  writeFileSync(invalidArchive, 'not a zip archive');

  const brave = await launchBrave({ port: 9367, extensionDir });
  const captureHandoff = {
    candidate: {
      sourceUrl: 'https://shop.example.test/p/zoom-fixture',
      canonicalUrl: 'https://shop.example.test/p/zoom-fixture',
      pageTitle: 'Zoom Fixture Product',
      retailer: 'shop.example.test',
      name: 'Zoom Fixture Product',
      description: 'Handoff fixture with specifications, documents, variation and snapshot.',
      brand: 'Acme',
      sku: 'MV01-ZOOM',
      retailerProductId: 'MV01-ZOOM-PID',
      priceAmount: '19.90',
      priceCurrency: 'EUR',
      selectedVariation: { colour: 'Red' },
      images: [
        { url: `${base}/img/main.png`, alt: 'Zoom fixture main', source: 'fixture' },
        { url: `${base}/img/side.png`, alt: 'Zoom fixture side', source: 'fixture' },
        { url: `${base}/img/detail.png`, alt: 'Zoom fixture detail', source: 'fixture' },
      ],
      documents: [
        { url: `${base}/docs/manual.pdf`, label: 'Manual', source: 'fixture' },
        { url: `${base}/docs/datasheet.pdf`, label: 'Datasheet', source: 'fixture' },
      ],
      specifications: [
        { section: 'Battery', name: 'Voltage', value: '18', unit: 'V' },
        { section: 'Battery', name: 'Capacity', value: '5000', unit: 'mAh' },
      ],
    },
    tabId: null,
    primaryImageUrl: `${base}/img/side.png`,
    snapshotHtml: '<article><h2>Zoom Snapshot</h2><p>Static snapshot content for zoom review.</p></article>',
    snapshotRequested: true,
  };
  const importZoomHandoff = {
    sourceType: 'pasted-urls',
    sourceUrl: `${base}/product-zoom`,
    sourceTabId: null,
    items: [
      {
        id: 'zoom-i1',
        retailer: '127.0.0.1',
        retailerProductId: 'B0ZOOM00001',
        title: 'Zoom Preview Product',
        url: `${base}/product-zoom`,
        imageUrl: `${base}/img/side.png`,
        status: 'pending',
        attempts: 0,
      },
      {
        id: 'zoom-i2',
        retailer: '127.0.0.1',
        retailerProductId: 'B0ZOOM00002',
        title: 'Zoom Second Preview Product',
        url: `${base}/product-zoom?second=1`,
        imageUrl: `${base}/img/main.png`,
        status: 'pending',
        attempts: 0,
      },
    ],
  };

  try {
    const extensionId = await discoverExtensionId(brave.port);
    results.environment.extensionId = extensionId;
    const cdp = await connectToPage(brave.port);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Log.enable').catch(() => undefined);
    const pageErrors = [];
    cdp.on('Runtime.exceptionThrown', (params) => {
      pageErrors.push(params.exceptionDetails?.text ?? 'exception');
    });
    cdp.on('Log.entryAdded', (params) => {
      if (params.entry?.level === 'error') pageErrors.push(params.entry.text);
    });
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'light' }],
    });
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // Navigate fixture page; keep it as the active tab for popup flows.
    const loadedFixture = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
    await cdp.send('Page.navigate', {
      url: `${base}/product?colour=Red&utm_source=mv01`,
    });
    await loadedFixture;
    await sleep(300);

    // -----------------------------------------------------------------------
    progress('phase: popup ready/keyboard');
    // Popup: ready, keyboard-only thumbnail choice + Quick Save, duplicate/revisit, error
    // -----------------------------------------------------------------------
    {
      const popup = await openBackgroundPopup(brave.port, extensionId, 'Cordless Drill');
      await waitFor(
        popup.cdp,
        `(() => {
          const img = document.querySelector('.popup__thumb-image');
          const next = document.querySelectorAll('.popup__thumb-arrow')[1];
          return Boolean(img && img.complete && img.naturalWidth > 0) && Boolean(next && !next.disabled);
        })()`,
        'popup thumbnail ready',
      );
      const readyAudit = await recordState(popup.cdp, 'popup-ready');
      check('popup.ready.statusRoleOnLoadingNotStale', !hasControl(readyAudit, 'status', /Reading product/));
      check('popup.ready.prevThumbName', hasControl(readyAudit, 'button', 'Previous thumbnail'));
      check('popup.ready.nextThumbName', hasControl(readyAudit, 'button', 'Next thumbnail'));
      check(
        'popup.ready.snapshotCheckboxName',
        hasControl(readyAudit, 'checkbox', /Save sanitised static snapshot/i),
      );
      check(
        'popup.ready.destinationSelectName',
        hasControl(readyAudit, 'combobox', 'Destination folder'),
      );
      check('popup.ready.newFolderButtonName', hasControl(readyAudit, 'button', 'New folder'));
      check(
        'popup.ready.newFolderButtonExpandedState',
        hasControl(readyAudit, 'button', 'New folder', (control) => control.expanded === false),
      );
      check('popup.ready.quickSaveName', hasControl(readyAudit, 'button', 'Quick Save'));
      check('popup.ready.advancedSaveName', hasControl(readyAudit, 'button', 'Advanced Save'));
      check(
        'popup.ready.manualCaptureName',
        hasControl(readyAudit, 'button', 'Capture manually instead'),
      );
      check(
        'popup.ready.thumbCountLivePolite',
        await evaluateJson(
          popup.cdp,
          `document.querySelector('.popup__thumb-count')?.getAttribute('aria-live') === 'polite'`,
        ),
      );

      // Keyboard-only traversal, thumbnail cycling and Quick Save.
      await evaluateJson(
        popup.cdp,
        `(() => { document.activeElement?.blur?.(); document.body.focus(); return true; })()`,
      );
      const keyboardStops = [];
      let savedViaKeyboard = false;
      for (let index = 0; index < 16; index += 1) {
        await pressKey(popup.cdp, 'Tab', 'Tab', 9);
        const stop = await evaluateJson(
          popup.cdp,
          `(() => {
            const el = document.activeElement;
            if (!el || el === document.body) return null;
            const style = getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            return {
              tag: el.tagName.toLowerCase(),
              type: el.getAttribute('type'),
              className: typeof el.className === 'string' ? el.className : '',
              label: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
              visible: rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none',
              hasVisibleFocus:
                (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2) ||
                (style.boxShadow && style.boxShadow !== 'none'),
            };
          })()`,
        );
        if (!stop) break;
        keyboardStops.push(stop);
        if (stop.label === 'Next thumbnail') {
          await pressKey(popup.cdp, 'Enter', 'Enter', 13, '\r');
          await waitFor(
            popup.cdp,
            `document.querySelector('.popup__thumb-count')?.textContent === '2/3'`,
            'keyboard thumbnail cycle to 2/3',
          );
          continue;
        }
        if (stop.label === 'New folder') {
          await pressKey(popup.cdp, 'Enter', 'Enter', 13, '\r');
          await waitFor(
            popup.cdp,
            `Boolean(document.querySelector('input[aria-label="New folder name"]'))`,
            'keyboard new folder form open',
          );
          const expanded = await evaluateJson(
            popup.cdp,
            `document.querySelector('.popup__folder button')?.getAttribute('aria-expanded') === 'true'`,
          );
          check('popup.ready.newFolderExpandedState', expanded);
          await pressKey(popup.cdp, 'Enter', 'Enter', 13, '\r');
          await waitFor(
            popup.cdp,
            `!document.querySelector('input[aria-label="New folder name"]')`,
            'keyboard new folder form close',
          );
          continue;
        }
        if (stop.label === 'Quick Save') {
          await pressKey(popup.cdp, 'Enter', 'Enter', 13, '\r');
          await waitForText(popup.cdp, 'stored locally offline');
          savedViaKeyboard = true;
          break;
        }
      }
      results.states.push({ label: 'popup-keyboard-stops', stops: keyboardStops });
      check('popup.keyboard.traversalStops', keyboardStops.length >= 6, keyboardStops.length);
      check(
        'popup.keyboard.allStopsVisible',
        keyboardStops.every((stop) => stop.visible),
        keyboardStops.filter((stop) => !stop.visible),
      );
      check(
        'popup.keyboard.allStopsVisibleFocus',
        keyboardStops.every((stop) => stop.hasVisibleFocus),
        keyboardStops.filter((stop) => !stop.hasVisibleFocus),
      );
      check('popup.keyboard.reachedNewFolder', keyboardStops.some((stop) => stop.label === 'New folder'));
      check('popup.keyboard.reachedQuickSave', keyboardStops.some((stop) => stop.label === 'Quick Save'));
      check('popup.keyboard.quickSaveViaEnter', savedViaKeyboard);
      const savedAudit = await recordState(popup.cdp, 'popup-saved');
      check(
        'popup.saved.statusRoleRegion',
        savedAudit.controls.length > 0 &&
          (await evaluateJson(
            popup.cdp,
            `Boolean(document.querySelector('[role="status"][aria-label="Save complete"]'))`,
          )),
      );
      check('popup.saved.openLibraryButton', hasControl(savedAudit, 'button', 'Open library preview'));
      const savedText = await evaluateJson(popup.cdp, `document.querySelector('.popup')?.innerText ?? ''`);
      check('popup.saved.textStoredLocally', savedText.includes('stored locally offline'), savedText.slice(0, 200));
      const dbAfterQuick = await readDatabase(popup.cdp);
      const quickProduct = dbAfterQuick.products.find((product) => product.name === 'Cordless Drill');
      check('popup.saved.productPersisted', Boolean(quickProduct));
      check('popup.saved.chosenThumbnailKeyboardBytes', dbAfterQuick.assetSummaries.some((asset) => asset.base64 === SIDE_IMAGE_BASE64));
      check('popup.saved.variationPreserved', quickProduct?.selectedVariation?.colour === 'Red', quickProduct?.selectedVariation);
      await closeTarget(brave.port, popup.cdp, popup.targetId);
    }

    progress('phase: popup duplicate/revisit');
    // Duplicate / revisit popup state
    {
      const duplicate = await openBackgroundPopup(brave.port, extensionId, 'Cordless Drill');
      await waitForText(duplicate.cdp, 'Already archived');
      await waitFor(duplicate.cdp, `Boolean(document.querySelector('.popup__revisit'))`, 'revisit section');
      const duplicateAudit = await recordState(duplicate.cdp, 'popup-duplicate-revisit');
      check(
        'popup.duplicate.noticeStatusRole',
        await evaluateJson(
          duplicate.cdp,
          `document.querySelector('.popup__notice--warning')?.getAttribute('role') === 'status' &&
           Boolean(document.querySelector('.popup__notice--warning')?.textContent.includes('Already archived'))`,
        ),
      );
      check(
        'popup.duplicate.revisitSectionName',
        await evaluateJson(
          duplicate.cdp,
          `document.querySelector('.popup__revisit')?.getAttribute('aria-label') === 'Revisit changes'`,
        ),
      );
      check('popup.duplicate.keepOriginalButton', hasControl(duplicateAudit, 'button', 'Keep Original'));
      check('popup.duplicate.dismissButton', hasControl(duplicateAudit, 'button', 'Dismiss'));
      check('popup.duplicate.quickSaveDisabled', hasControl(duplicateAudit, 'button', 'Quick Save', (control) => control.disabled === true));
      await activateWithKeyboard(
        duplicate.cdp,
        `Array.from(document.querySelectorAll('.popup__revisit button')).find((button) => button.textContent.trim() === 'Keep Original')`,
      );
      await waitForText(duplicate.cdp, 'Kept the original record');
      const keptStatus = await evaluateJson(
        duplicate.cdp,
        `(() => {
          const el = document.querySelector('.popup__revisit .popup__notice--success');
          return { role: el?.getAttribute('role') ?? '', text: (el?.textContent ?? '').trim() };
        })()`,
      );
      check('popup.duplicate.keepOriginalStatusRole', keptStatus.role === 'status' && keptStatus.text.includes('Kept the original record'), keptStatus);
      await activateWithKeyboard(
        duplicate.cdp,
        `Array.from(document.querySelectorAll('.popup__revisit button')).find((button) => button.textContent.trim() === 'Dismiss')`,
      );
      await waitForGone(duplicate.cdp, `document.querySelector('.popup__revisit')`, 'revisit dismissed');
      check(
        'popup.duplicate.dismissedKeepsDuplicateNotice',
        await evaluateJson(
          duplicate.cdp,
          `document.body.innerText.includes('Already archived') && Boolean(document.querySelector('.popup__notice--warning'))`,
        ),
      );
      await closeTarget(brave.port, duplicate.cdp, duplicate.targetId);
    }

    progress('phase: popup error');
    // Popup error state
    {
      const loadedError = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
      await cdp.send('Page.navigate', { url: `${base}/product-error` });
      await loadedError;
      await sleep(250);
      const errorPopup = await openBackgroundPopup(brave.port, extensionId, 'Custodarium');
      await waitForText(errorPopup.cdp, 'Product name is required');
      const errorAudit = await recordState(errorPopup.cdp, 'popup-error');
      check(
        'popup.error.alertRole',
        await evaluateJson(
          errorPopup.cdp,
          `document.querySelector('.popup__notice--warning')?.getAttribute('role') === 'alert'`,
        ),
      );
      check('popup.error.manualCaptureButton', hasControl(errorAudit, 'button', 'Manual capture'));
      check('popup.error.openLibraryButton', hasControl(errorAudit, 'button', 'Open library preview'));
      await closeTarget(brave.port, errorPopup.cdp, errorPopup.targetId);
    }

    // -----------------------------------------------------------------------
    progress('phase: capture');
    // Capture page: keyboard-only Advanced Save, populated/error/saved states
    // -----------------------------------------------------------------------
    {
      const loadedAdvanced = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
      await cdp.send('Page.navigate', { url: `${base}/product-advanced?colour=Red&utm_source=mv01` });
      await loadedAdvanced;
      await sleep(250);
      const popup = await openBackgroundPopup(brave.port, extensionId, 'Advanced Drill');
      await waitFor(
        popup.cdp,
        `(() => {
          const img = document.querySelector('.popup__thumb-image');
          return Boolean(img && img.complete && img.naturalWidth > 0);
        })()`,
        'advanced popup preview ready',
      );
      await activateWithKeyboard(
        popup.cdp,
        `Array.from(document.querySelectorAll('.popup button')).find((button) => button.textContent.trim() === 'Advanced Save')`,
      );
      const captureTarget = await waitForTargetByUrl(brave.port, (target) =>
        target.url.includes('/capture.html'),
      );
      await sleep(400);
      const capture = await createCdpClient(captureTarget.webSocketDebuggerUrl);
      await capture.send('Runtime.enable');
      await capture.send('Page.enable');
      await waitForText(capture, 'Review captured product');
      await waitFor(
        capture,
        `document.querySelectorAll('.capture__thumb-choice').length === 3 &&
         document.querySelectorAll('input[placeholder="Selected value"]').length >= 1 &&
         document.querySelectorAll('section[aria-labelledby="documents-heading"] .capture__media-item').length === 2`,
        'capture populated state',
      );
      const captureAudit = await recordState(capture, 'capture-populated');
      check(
        'capture.populated.thumbnailPressedState',
        captureAudit.controls.some(
          (control) => control.role === 'button' && /Use thumbnail:/i.test(control.name) && control.pressed === 'true',
        ) &&
          captureAudit.controls.filter(
            (control) => control.role === 'button' && /Use thumbnail:/i.test(control.name) && control.pressed === 'false',
          ).length >= 2,
      );
      check('capture.populated.folderSelectName', hasControl(captureAudit, 'combobox', 'Save to folder'));
      check(
        'capture.populated.variationLabels',
        hasControl(captureAudit, 'textbox', 'Variation attribute 1 name') &&
          hasControl(captureAudit, 'textbox', 'Variation attribute 1 value'),
      );
      check(
        'capture.populated.removeVariationLabel',
        hasControl(captureAudit, 'button', 'Remove variation attribute 1'),
      );
      check(
        'capture.populated.removeDocumentLabels',
        hasControl(captureAudit, 'button', /Remove document Manual/i) &&
          hasControl(captureAudit, 'button', /Remove document Datasheet/i),
      );
      check(
        'capture.populated.documentCheckboxLabels',
        captureAudit.controls.filter((control) => control.role === 'checkbox' && /Manual|Datasheet|http/i.test(control.name)).length >= 2,
      );
      check('capture.populated.manualImageInput', hasControl(captureAudit, 'textbox', 'Manual image URL'));
      check('capture.populated.manualDocumentInput', hasControl(captureAudit, 'textbox', 'Manual document URL'));
      check('capture.populated.saveButton', hasControl(captureAudit, 'button', 'Save to library'));

      // Keyboard-triggered validation error must announce via role=alert.
      const priceSelector = `document.querySelector('input[inputmode="decimal"]')`;
      await setInputValue(capture, priceSelector, 'not-a-price');
      await activateWithKeyboard(
        capture,
        `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Save to library')`,
      );
      await waitFor(capture, `Boolean(document.querySelector('.capture__error'))`, 'capture validation error');
      const errorAudit = await recordState(capture, 'capture-validation-error');
      const captureErrorRole = await evaluateJson(
        capture,
        `document.querySelector('.capture__error')?.getAttribute('role') === 'alert'`,
      );
      check('capture.error.alertRole', captureErrorRole);
      check(
        'capture.error.priceMessage',
        await evaluateJson(
          capture,
          `(document.querySelector('.capture__error')?.textContent ?? '').includes('Price must be a decimal amount')`,
        ),
      );
      check('capture.error.saveButtonStillNamed', hasControl(errorAudit, 'button', 'Save to library'));

      await setInputValue(capture, priceSelector, '119.90');
      // Select the first document with the keyboard (focus checkbox + Space).
      await focusElement(
        capture,
        `document.querySelector('section[aria-labelledby="documents-heading"] input[type="checkbox"]')`,
      );
      await pressKey(capture, ' ', 'Space', 32, ' ');
      await sleep(150);
      const docChecked = await evaluateJson(
        capture,
        `document.querySelector('section[aria-labelledby="documents-heading"] input[type="checkbox"]')?.checked === true`,
      );
      check('capture.populated.documentKeyboardToggle', docChecked);
      await setInputValue(capture, priceSelector, '119.90');
      await activateWithKeyboard(
        capture,
        `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Save to library')`,
      );
      await waitForText(capture, 'Saved offline', 20000);
      const savedCaptureAudit = await recordState(capture, 'capture-saved');
      check(
        'capture.saved.statusRoleCard',
        await evaluateJson(
          capture,
          `document.querySelector('.capture__success')?.getAttribute('role') === 'status'`,
        ),
      );
      check('capture.saved.openLibraryButton', hasControl(savedCaptureAudit, 'button', 'Open library preview'));
      const dbAfterCapture = await readDatabase(capture);
      const advancedProduct = dbAfterCapture.products.find((product) => product.name === 'Advanced Drill');
      check('capture.saved.productPersisted', Boolean(advancedProduct));
      check('capture.saved.variationPreserved', advancedProduct?.selectedVariation?.colour === 'Red', advancedProduct?.selectedVariation);
      check(
        'capture.saved.documentPersisted',
        dbAfterCapture.assetSummaries.some((asset) => asset.text === DOCUMENTS['manual.pdf']),
      );
      check(
        'capture.saved.primaryImagePersisted',
        dbAfterCapture.productAssets.some(
          (link) => link.productId === advancedProduct?.id && link.type === 'image',
        ),
      );
      // Close capture tab and any popup target that may remain.
      await closeTarget(brave.port, capture, captureTarget.id);
      await closeTarget(brave.port, popup.cdp, popup.targetId);
    }

    // -----------------------------------------------------------------------
    progress('phase: import + dashboard seed');
    // Extension pages: seed handoffs, run import, then dashboard walkthrough
    // -----------------------------------------------------------------------
    await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
    await waitFor(cdp, `Boolean(document.querySelector('.library__count'))`, 'dashboard loaded before import seed');
    await seedImportPrerequisites(cdp, base);
    await evaluateJson(
      cdp,
      `(async () => {
        const sourceTabId = await new Promise((resolve) => {
          let tabId = -1;
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            chrome.tabs.onUpdated.removeListener(onUpdated);
            resolve(tabId);
          };
          const onUpdated = (id, info) => {
            if (id === tabId && info.status === 'complete') finish();
          };
          chrome.tabs.onUpdated.addListener(onUpdated);
          chrome.tabs.create({ url: ${JSON.stringify(`${base}/cart`)}, active: false }, (tab) => {
            if (!tab || typeof tab.id !== 'number') {
              finish();
              return;
            }
            tabId = tab.id;
            chrome.tabs.get(tabId, (current) => {
              if (current && current.status === 'complete') finish();
            });
          });
          setTimeout(finish, 3000);
        });
        const handoff = {
          sourceType: 'cart',
          sourceUrl: ${JSON.stringify(`${base}/cart`)},
          sourceTabId,
          items: [
            { id: 'i1', retailer: '127.0.0.1', retailerProductId: 'B0OK000001', title: 'Product One', url: ${JSON.stringify(`${base}/product/ok1`)}, imageUrl: ${JSON.stringify(`${base}/img/main.png`)}, listType: 'cart', status: 'pending', attempts: 0 },
            { id: 'i2', retailer: '127.0.0.1', retailerProductId: 'B0DUP00002', title: 'Duplicate Lamp', url: ${JSON.stringify(`${base}/product/ok2`)}, listType: 'saved-for-later', status: 'pending', attempts: 0 },
            { id: 'i3', retailer: '127.0.0.1', retailerProductId: 'B0FAIL00003', title: 'Broken Product', url: ${JSON.stringify(`${base}/product/fail`)}, listType: 'cart', status: 'pending', attempts: 0 },
          ],
        };
        localStorage.setItem('custodarium.import.mv01test', JSON.stringify(handoff));
        localStorage.setItem('custodarium.capture.mv01zoom', JSON.stringify(${JSON.stringify(captureHandoff)}));
        localStorage.setItem('custodarium.import.mv01zoom', JSON.stringify(${JSON.stringify(importZoomHandoff)}));
        return true;
      })()`,
    );
    const loadedImport = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
    await cdp.send('Page.navigate', {
      url: `chrome-extension://${extensionId}/import.html?import=mv01test`,
    });
    await loadedImport;
    await waitForText(cdp, 'Product One');
    await waitFor(
      cdp,
      `Boolean(document.querySelector('.import__item-duplicate')?.textContent.includes('Existing Lamp')) &&
       Array.from(document.querySelectorAll('.import__item input[type="checkbox"]')).filter((input) => input.checked).length === 2`,
      'import preview readiness',
    );
    {
      progress('phase: import preview');
      const importAudit = await recordState(cdp, 'import-preview');
      check('import.preview.destinationSelectName', hasControl(importAudit, 'combobox', 'Destination folder'));
      check(
        'import.preview.thumbnailArrowLabels',
        hasControl(importAudit, 'button', /Previous thumbnail for Product One/i) &&
          hasControl(importAudit, 'button', /Next thumbnail for Product One/i),
      );
      check(
        'import.preview.previousButton',
        hasControl(importAudit, 'button', 'Previous thumbnail for Product One', (control) => control.disabled === false) &&
          hasControl(importAudit, 'button', 'Next thumbnail for Product One', (control) => control.disabled === false),
      );
      check(
        'import.preview.startButton',
        hasControl(importAudit, 'button', /Start import \(2 selected\)/),
      );
      check('import.preview.selectAllButton', hasControl(importAudit, 'button', 'Select all'));
      check('import.preview.selectNoneButton', hasControl(importAudit, 'button', 'Select none'));
      check('import.preview.addToPreviewButton', hasControl(importAudit, 'button', 'Add to preview'));
      check(
        'import.preview.duplicateCheckboxDisabled',
        importAudit.controls.some(
          (control) =>
            control.role === 'checkbox' &&
            /Duplicate Lamp/i.test(control.name) &&
            control.disabled === true,
        ) || (await evaluateJson(cdp, `Array.from(document.querySelectorAll('.import__item input[type="checkbox"]')).filter((input) => input.disabled).length === 1`)),
      );
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.includes('Start import'))`,
      );
      progress('phase: import running');
      await waitForText(cdp, 'Import finished', 45000);
      const reportAudit = await recordState(cdp, 'import-job-report');
      const progressInfo = await evaluateJson(
        cdp,
        `(() => {
          const bar = document.querySelector('[role="progressbar"]');
          return {
            label: bar?.getAttribute('aria-label') ?? '',
            now: bar?.getAttribute('aria-valuenow') ?? '',
            text: bar?.getAttribute('aria-valuetext') ?? '',
          };
        })()`,
      );
      check('import.job.progressbarAccessible', progressInfo.label === 'Import progress' && progressInfo.now === '100' && progressInfo.text === '100%', progressInfo);
      check('import.job.statusRole', await evaluateJson(cdp, `document.querySelector('.import__status')?.getAttribute('role') === 'status'`));
      check(
        'import.job.reportStatusRole',
        await evaluateJson(
          cdp,
          `document.querySelector('.import__report')?.getAttribute('role') === 'status' &&
           (document.querySelector('.import__report')?.textContent ?? '').includes('Import finished')`,
        ),
      );
      check('import.job.retryFailedButton', hasControl(reportAudit, 'button', 'Retry failed (1)'));
      check('import.job.backToPreviewButton', hasControl(reportAudit, 'button', 'Back to preview'));
      check('import.job.openLibraryButton', hasControl(reportAudit, 'button', 'Open library'));
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Back to preview')`,
      );
      await waitForText(cdp, 'Recent import jobs');
      const recentAudit = await recordState(cdp, 'import-recent-jobs');
      check(
        'import.recent.openJobLabel',
        hasControl(recentAudit, 'button', /Open import job: .*Completed/i),
      );
    }

    // Dashboard seed + reload
    await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
    await waitFor(cdp, `Boolean(document.querySelector('.library__count'))`, 'dashboard loaded before rich seed');
    await seedDashboardExtras(cdp, base);
    const reloadedDashboard = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
    await cdp.send('Page.reload');
    await reloadedDashboard;
    await waitFor(
      cdp,
      `Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Accessibility Drill')`,
      'seeded dashboard ready',
    );
    await sleep(200);

    // -----------------------------------------------------------------------
    progress('phase: dashboard main');
    // Dashboard main accessibility / keyboard flow
    // -----------------------------------------------------------------------
    {
      const gridAudit = await recordState(cdp, 'dashboard-grid');
      const gridCheck = await evaluateJson(
        cdp,
        `(() => {
          const card = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Accessibility Drill'));
          const archived = Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Archived Clamp'));
          return {
            countRole: document.querySelector('.library__count')?.getAttribute('role') === 'status',
            countText: document.querySelector('.library__count')?.textContent?.trim() ?? '',
            sidebarLabel: document.querySelector('aside.sidebar')?.getAttribute('aria-label') ?? '',
            activeSidebarCurrent: document.querySelector('.sidebar__item.is-active')?.getAttribute('aria-current') ?? '',
            cardButtonLabel: card?.querySelector('.product-card__button')?.getAttribute('aria-label') ?? '',
            archivedButtonLabel: archived?.querySelector('.product-card__button')?.getAttribute('aria-label') ?? '',
            cardCheckboxLabel: card?.querySelector('.product-card__select input')?.getAttribute('aria-label') ?? '',
            imageAlt: card?.querySelector('img.product-card__image')?.getAttribute('alt') ?? '',
            viewGroupLabel: document.querySelector('.view-toggle')?.getAttribute('aria-label') ?? '',
            gridPressed: document.querySelector('.view-toggle__button.is-active')?.getAttribute('aria-pressed') ?? '',
          };
        })()`,
      );
      check('dashboard.grid.countRoleStatus', gridCheck.countRole && /\d+ products/.test(gridCheck.countText), gridCheck.countText);
      check('dashboard.grid.sidebarLandmarkName', gridCheck.sidebarLabel === 'Library navigation', gridCheck.sidebarLabel);
      check('dashboard.grid.activeSidebarAriaCurrent', gridCheck.activeSidebarCurrent === 'true', gridCheck.activeSidebarCurrent);
      check(
        'dashboard.grid.cardStatusInAccessibleName',
        /favourite/i.test(gridCheck.cardButtonLabel),
        gridCheck.cardButtonLabel,
      );
      check(
        'dashboard.grid.archivedStatusInAccessibleName',
        /archived/i.test(gridCheck.archivedButtonLabel),
        gridCheck.archivedButtonLabel,
      );
      check('dashboard.grid.selectCheckboxLabel', gridCheck.cardCheckboxLabel === 'Select Accessibility Drill', gridCheck.cardCheckboxLabel);
      check('dashboard.grid.cardImageAlt', /Primary image for Accessibility Drill/.test(gridCheck.imageAlt), gridCheck.imageAlt);
      check('dashboard.grid.viewToggleGroup', gridCheck.viewGroupLabel === 'View mode' && gridCheck.gridPressed === 'true', gridCheck);
      check('dashboard.grid.sidebarFolderButtonsLabeled', hasControl(gridAudit, 'button', /Rename folder|Delete folder/) === false);
      check('dashboard.grid.openSearch', hasControl(gridAudit, 'searchbox', 'Search library'));
      check(
        'dashboard.grid.openArchives',
        hasControl(gridAudit, 'button', 'Archives'),
      );
      check(
        'dashboard.grid.sidebarResizerAria',
        await evaluateJson(
          cdp,
          `(() => {
            const resizer = document.querySelector('.sidebar__resizer');
            return resizer?.getAttribute('role') === 'separator' &&
              resizer?.getAttribute('aria-orientation') === 'vertical' &&
              resizer?.getAttribute('aria-label') === 'Resize folder sidebar' &&
              Boolean(resizer?.getAttribute('aria-valuetext'));
          })()`,
        ),
      );

      // Sidebar resizer keyboard Home/End/Arrow behavior.
      const widthInitial = await evaluateJson(cdp, `Number(document.querySelector('.sidebar__resizer')?.getAttribute('aria-valuenow'))`);
      await focusElement(cdp, `document.querySelector('.sidebar__resizer')`);
      await pressKey(cdp, 'ArrowRight', 'ArrowRight', 39);
      const widthAfterRight = await evaluateJson(cdp, `Number(document.querySelector('.sidebar__resizer')?.getAttribute('aria-valuenow'))`);
      await pressKey(cdp, 'Home', 'Home', 36);
      const widthAfterHome = await evaluateJson(cdp, `Number(document.querySelector('.sidebar__resizer')?.getAttribute('aria-valuenow'))`);
      await pressKey(cdp, 'End', 'End', 35);
      const widthAfterEnd = await evaluateJson(cdp, `Number(document.querySelector('.sidebar__resizer')?.getAttribute('aria-valuenow'))`);
      await pressKey(cdp, 'Home', 'Home', 36);
      for (let index = 0; index < 3; index += 1) await pressKey(cdp, 'ArrowRight', 'ArrowRight', 39);
      const widthAfterReset = await evaluateJson(cdp, `Number(document.querySelector('.sidebar__resizer')?.getAttribute('aria-valuenow'))`);
      check('dashboard.sidebar.resizerKeyboard', widthAfterRight === widthInitial + 16 && widthAfterHome === 190 && widthAfterEnd === 360 && widthAfterReset === 238, {
        widthInitial,
        widthAfterRight,
        widthAfterHome,
        widthAfterEnd,
        widthAfterReset,
      });

      // Search + clear.
      await setInputValue(cdp, `document.querySelector('#library-search')`, 'Accessibility Multimeter');
      await waitFor(cdp, `document.querySelector('.library__count')?.textContent.includes('1 product')`, 'search narrows library');
      check('dashboard.search.resultCountStatus', await evaluateJson(cdp, `document.querySelector('.library__count')?.getAttribute('role') === 'status'`));
      await setInputValue(cdp, `document.querySelector('#library-search')`, '');
      await waitFor(cdp, `document.querySelector('.library__count')?.textContent.includes('products')`, 'search cleared');
      await sleep(150);

      // View toggle via keyboard + table semantics.
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.view-toggle__button')).find((button) => button.textContent.trim() === 'Table')`,
      );
      await waitFor(cdp, `document.querySelectorAll('.product-table__row').length > 0`, 'table view ready');
      const tableAudit = await recordState(cdp, 'dashboard-table');
      check(
        'dashboard.table.roleAndLabel',
        await evaluateJson(
          cdp,
          `(() => {
            const view = document.querySelector('.products-view');
            return view?.getAttribute('role') === 'table' &&
              /^Products table, \\d+ products$/.test(view?.getAttribute('aria-label') ?? '') &&
              Number(view?.getAttribute('aria-rowcount')) === document.querySelectorAll('.product-table__row').length + 1 &&
              view?.getAttribute('aria-colcount') === '6';
          })()`,
        ),
      );
      const tableStructure = await evaluateJson(
        cdp,
        `(() => {
          const header = document.querySelector('.product-table__header');
          const row = document.querySelector('.product-table__row');
          return {
            headerRowIndex: header?.getAttribute('aria-rowindex'),
            headers: Array.from(header?.querySelectorAll('[role="columnheader"]') ?? []).map((el) => el.textContent.trim()),
            rowgroup: document.querySelector('.virtual-window')?.getAttribute('role'),
            firstRowRole: row?.getAttribute('role'),
            firstRowIndex: row?.getAttribute('aria-rowindex'),
            cellCount: row?.querySelectorAll('[role="cell"]').length ?? 0,
            presentationCanvas: document.querySelector('.virtual-canvas')?.getAttribute('role'),
          };
        })()`,
      );
      check(
        'dashboard.table.ariaGridStructure',
        tableStructure.headerRowIndex === '1' &&
          JSON.stringify(tableStructure.headers) ===
            JSON.stringify(['Select', 'Name', 'Retailer', 'Price', 'Rating', 'Captured']) &&
          tableStructure.rowgroup === 'rowgroup' &&
          tableStructure.firstRowRole === 'row' &&
          tableStructure.firstRowIndex === '2' &&
          tableStructure.cellCount === 6 &&
          tableStructure.presentationCanvas === 'presentation',
        tableStructure,
      );
      check(
        'dashboard.table.selectCheckboxName',
        hasControl(tableAudit, 'checkbox', 'Select Accessibility Drill'),
      );
      check(
        'dashboard.table.openDetailsName',
        hasControl(tableAudit, 'button', 'Open details for Accessibility Drill'),
      );
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.view-toggle__button')).find((button) => button.textContent.trim() === 'Grid')`,
      );
      await waitFor(cdp, `document.querySelectorAll('.product-card').length > 0`, 'grid view restored');

      // Bulk multi-select keyboard + compare modal dialog semantics/trap/restore.
      await focusElement(
        cdp,
        `Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Accessibility Multimeter')).querySelector('input[type="checkbox"]')`,
      );
      await pressKey(cdp, ' ', 'Space', 32, ' ');
      await waitFor(cdp, `document.querySelector('.bulk-bar__count')?.textContent.includes('1 selected')`, 'bulk bar one selected');
      await focusElement(
        cdp,
        `Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Accessibility Lamp')).querySelector('input[type="checkbox"]')`,
      );
      await pressKey(cdp, ' ', 'Space', 32, ' ');
      await waitFor(cdp, `document.querySelector('.bulk-bar__count')?.textContent.includes('2 selected')`, 'bulk bar two selected');
      const bulkAudit = await recordState(cdp, 'dashboard-bulk-bar');
      check(
        'dashboard.bulk.regionName',
        await evaluateJson(
          cdp,
          `document.querySelector('.bulk-bar')?.getAttribute('role') === 'region' &&
           document.querySelector('.bulk-bar')?.getAttribute('aria-label') === 'Bulk actions'`,
        ),
      );
      check('dashboard.bulk.compareButton', hasControl(bulkAudit, 'button', 'Compare (2)'));
      check('dashboard.bulk.favouriteButton', hasControl(bulkAudit, 'button', 'Favourite'));
      check('dashboard.bulk.archiveButton', hasControl(bulkAudit, 'button', 'Archive'));
      check('dashboard.bulk.trashButton', hasControl(bulkAudit, 'button', 'Move to trash'));
      check('dashboard.bulk.destinationSelect', hasControl(bulkAudit, 'combobox', 'Destination folder for selected products'));
      check('dashboard.bulk.clearSelection', hasControl(bulkAudit, 'button', 'Clear selection'));
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.bulk-bar button')).find((button) => button.textContent.trim() === 'Compare (2)')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.modal--compare'))`, 'compare modal open');
      await waitFor(cdp, `document.activeElement?.closest('.modal--compare') !== null`, 'compare focus inside');
      const compareAudit = await recordState(cdp, 'compare-modal');
      const compareDialog = getDialog(compareAudit, 'Compare products');
      check('dashboard.compare.dialogName', Boolean(compareDialog), compareAudit.dialogs);
      check(
        'dashboard.compare.dialogDescription',
        Boolean(compareDialog?.description?.includes('Side-by-side comparison of locally archived records')),
        compareDialog,
      );
      check(
        'dashboard.compare.backgroundInert',
        await evaluateJson(
          cdp,
          `Boolean(document.querySelector('.library__top')?.inert) &&
           Boolean(document.querySelector('.library__body')?.inert) &&
           Boolean(document.querySelector('.library__footer')?.inert)`,
        ),
      );
      const compareCycle = await tabCycleInside(cdp, '.modal--compare', 10);
      check('dashboard.compare.focusTrapCycles', !compareCycle.escaped, compareCycle);
      await pressKey(cdp, 'Escape', 'Escape', 27);
      await waitForGone(cdp, `document.querySelector('.modal--compare')`, 'compare modal closed');
      check(
        'dashboard.compare.focusRestoredToCompareButton',
        await evaluateJson(cdp, `(document.activeElement?.textContent ?? '').trim().startsWith('Compare (')`),
      );
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.bulk-bar button')).find((button) => button.textContent.trim() === 'Clear selection')`,
      );
      await waitForGone(cdp, `document.querySelector('.bulk-bar')`, 'bulk selection cleared');

      // Folder create modal: title/description/focus trap/validation/keyboard submit/restore.
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.sidebar button')).find((button) => button.textContent.trim() === '+ New')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.modal'))`, 'folder create modal');
      const createModalAudit = await recordState(cdp, 'folder-create-modal');
      const createDialog = getDialog(createModalAudit, 'New folder');
      check('dashboard.folderCreate.dialogName', Boolean(createDialog), createModalAudit.dialogs);
      check(
        'dashboard.folderCreate.dialogDescription',
        Boolean(createDialog?.description?.includes('Choose a folder name and optional parent folder')),
        createDialog,
      );
      check(
        'dashboard.folderCreate.autofocusInput',
        await evaluateJson(cdp, `document.activeElement?.matches('.modal input') === true`),
      );
      check(
        'dashboard.folderCreate.backgroundInert',
        await evaluateJson(
          cdp,
          `Boolean(document.querySelector('.library__top')?.inert) &&
           Boolean(document.querySelector('.library__body')?.inert)`,
        ),
      );
      const createCycle = await tabCycleInside(cdp, '.modal', 8);
      check('dashboard.folderCreate.focusTrapCycles', !createCycle.escaped, createCycle);
      await focusElement(
        cdp,
        `Array.from(document.querySelectorAll('.modal button')).find((button) => button.textContent.trim() === 'Create folder')`,
      );
      await pressKey(cdp, 'Enter', 'Enter', 13, '\r');
      await waitFor(cdp, `Boolean(document.querySelector('.modal [role="alert"]'))`, 'folder validation error');
      const folderValidation = await evaluateJson(
        cdp,
        `(() => {
          const el = document.querySelector('.modal [role="alert"]');
          return { role: el?.getAttribute('role') ?? '', text: (el?.textContent ?? '').trim() };
        })()`,
      );
      check('dashboard.folderCreate.validationAlert', folderValidation.role === 'alert' && folderValidation.text.includes('Folder name is required'), folderValidation);
      await setInputValue(cdp, `document.querySelector('.modal input')`, 'MV-01 Folder');
      await focusElement(
        cdp,
        `Array.from(document.querySelectorAll('.modal button')).find((button) => button.textContent.trim() === 'Create folder')`,
      );
      await pressKey(cdp, 'Enter', 'Enter', 13, '\r');
      await waitForGone(cdp, `document.querySelector('.modal')`, 'folder create modal closed');
      await waitFor(cdp, `document.querySelector('.library__title')?.textContent === 'MV-01 Folder'`, 'created folder selected');
      const createNotice = await evaluateJson(
        cdp,
        `(() => {
          const el = Array.from(document.querySelectorAll('.library__main [role="status"]')).find((entry) => entry.textContent.includes('created'));
          return { role: el?.getAttribute('role') ?? '', text: (el?.textContent ?? '').trim() };
        })()`,
      );
      check('dashboard.folderCreate.statusNotice', createNotice.role === 'status' && createNotice.text.includes('MV-01 Folder'), createNotice);
      check(
        'dashboard.folderCreate.focusRestoredToNew',
        await evaluateJson(cdp, `(document.activeElement?.textContent ?? '').trim() === '+ New'`),
      );
      const folderLabels = await evaluateJson(
        cdp,
        `(() => {
          const activeRow = document.querySelector('.sidebar__folder-row.is-active');
          return Array.from(activeRow?.querySelectorAll('.sidebar__mini-button') ?? []).map((button) => button.getAttribute('aria-label'));
        })()`,
      );
      check(
        'dashboard.folder.renameDeleteActionLabels',
        folderLabels.includes('Rename folder MV-01 Folder') && folderLabels.includes('Delete folder MV-01 Folder'),
        folderLabels,
      );

      // Rename folder modal + native confirm delete cancel/accept.
      await activateWithKeyboard(
        cdp,
        `document.querySelector('button[aria-label="Rename folder MV-01 Folder"]')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.modal'))`, 'rename folder modal');
      const renameModalAudit = await recordState(cdp, 'folder-rename-modal');
      const renameDialog = getDialog(renameModalAudit, 'Rename folder');
      check('dashboard.folderRename.dialogName', Boolean(renameDialog), renameModalAudit.dialogs);
      check(
        'dashboard.folderRename.dialogDescription',
        Boolean(renameDialog?.description?.includes('Enter a new name for the selected folder')),
        renameDialog,
      );
      await setInputValue(cdp, `document.querySelector('.modal input')`, 'MV-01 Renamed');
      await focusElement(
        cdp,
        `Array.from(document.querySelectorAll('.modal button')).find((button) => button.textContent.trim() === 'Save name')`,
      );
      await pressKey(cdp, 'Enter', 'Enter', 13, '\r');
      await waitForGone(cdp, `document.querySelector('.modal')`, 'rename folder modal closed');
      await waitFor(cdp, `document.body.innerText.includes('MV-01 Renamed')`, 'renamed folder visible');
      const renameNotice = await evaluateJson(
        cdp,
        `(() => {
          const el = Array.from(document.querySelectorAll('.library__main [role="status"]')).find((entry) => entry.textContent.includes('renamed'));
          return { role: el?.getAttribute('role') ?? '', text: (el?.textContent ?? '').trim() };
        })()`,
      );
      check('dashboard.folderRename.statusNotice', renameNotice.role === 'status' && renameNotice.text.includes('MV-01 Renamed'), renameNotice);
      check(
        'dashboard.folderRename.newActionLabels',
        await evaluateJson(
          cdp,
          `Boolean(document.querySelector('button[aria-label="Rename folder MV-01 Renamed"]')) &&
           Boolean(document.querySelector('button[aria-label="Delete folder MV-01 Renamed"]'))`,
        ),
      );
      const deleteCancelDialog = await triggerNativeConfirm(
        cdp,
        `document.querySelector('button[aria-label="Delete folder MV-01 Renamed"]')`,
        false,
      );
      check(
        'dashboard.nativeConfirm.folderDeleteMessage',
        deleteCancelDialog.type === 'confirm' &&
          deleteCancelDialog.message.includes('Delete folder “MV-01 Renamed”? Products are not deleted'),
        deleteCancelDialog,
      );
      await sleep(250);
      check(
        'dashboard.folderDelete.cancelPreservesFolder',
        await evaluateJson(cdp, `document.body.innerText.includes('MV-01 Renamed')`),
      );
      await triggerNativeConfirm(
        cdp,
        `document.querySelector('button[aria-label="Delete folder MV-01 Renamed"]')`,
        true,
      );
      await waitForGone(
        cdp,
        `document.querySelector('button[aria-label="Delete folder MV-01 Renamed"]')`,
        'deleted folder removed from sidebar',
      );
      await waitFor(cdp, `document.querySelector('.library__title')?.textContent === 'All products'`, 'collection returns to all');
      const deleteNotice = await evaluateJson(
        cdp,
        `(() => {
          const el = Array.from(document.querySelectorAll('.library__main [role="status"]')).find((entry) => entry.textContent.includes('Deleted folder'));
          return { role: el?.getAttribute('role') ?? '', text: (el?.textContent ?? '').trim() };
        })()`,
      );
      check(
        'dashboard.folderDelete.statusNotice',
        deleteNotice.role === 'status' &&
          deleteNotice.text.includes('Deleted folder') &&
          deleteNotice.text.includes('Products were not deleted'),
        deleteNotice,
      );

      progress('phase: dashboard detail');
      // Product detail dialog, tabs, keyboard, lightbox nested trap, tabs content.
      await waitFor(cdp, `Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Accessibility Drill')`, 'drill card after folder flows');
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Accessibility Drill')).querySelector('.product-card__button')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.detail-panel'))`, 'product detail open');
      await waitFor(cdp, `Boolean(document.querySelector('.detail-panel__thumb-image'))`, 'detail thumbnail loaded');
      await sleep(150);
      const detailAudit = await recordState(cdp, 'detail-overview');
      const detailDialog = getDialog(detailAudit, 'Accessibility Drill');
      check('dashboard.detail.dialogName', Boolean(detailDialog), detailAudit.dialogs);
      check(
        'dashboard.detail.dialogDescription',
        Boolean(detailDialog?.description?.includes('Local product details, folders, linked records and notes for Accessibility Drill')),
        detailDialog,
      );
      check(
        'dashboard.detail.backgroundInert',
        await evaluateJson(
          cdp,
          `Boolean(document.querySelector('.library__top')?.inert) &&
           Boolean(document.querySelector('.library__body')?.inert) &&
           Boolean(document.querySelector('.library__footer')?.inert)`,
        ),
      );
      check(
        'dashboard.detail.autofocusClose',
        await evaluateJson(cdp, `document.activeElement?.classList.contains('detail-panel__close') === true`),
      );
      const tabState = await evaluateJson(
        cdp,
        `(() => {
          const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
          const panel = document.querySelector('#detail-tabpanel');
          const list = document.querySelector('[role="tablist"]');
          return {
            count: tabs.length,
            listLabel: list?.getAttribute('aria-label') ?? '',
            selected: tabs.filter((tab) => tab.getAttribute('aria-selected') === 'true').length,
            tabbable: tabs.filter((tab) => tab.getAttribute('tabindex') === '0').length,
            ids: tabs.map((tab) => tab.id),
            controls: tabs.every((tab) => tab.getAttribute('aria-controls') === 'detail-tabpanel'),
            panelRole: panel?.getAttribute('role') ?? '',
            panelLabelledBy: panel?.getAttribute('aria-labelledby') ?? '',
            panelTabIndex: panel?.getAttribute('tabindex') ?? '',
          };
        })()`,
      );
      check(
        'dashboard.detail.tabSemantics',
        tabState.count === 6 &&
          tabState.listLabel === 'Product sections' &&
          tabState.selected === 1 &&
          tabState.tabbable === 1 &&
          tabState.controls &&
          tabState.panelRole === 'tabpanel' &&
          tabState.panelLabelledBy === 'detail-tab-overview' &&
          tabState.panelTabIndex === '0',
        tabState,
      );
      // Roving tabindex keyboard navigation.
      await focusElement(cdp, `document.querySelector('#detail-tab-overview')`);
      await pressKey(cdp, 'ArrowRight', 'ArrowRight', 39);
      await waitFor(cdp, `document.querySelector('#detail-tab-specifications')?.getAttribute('aria-selected') === 'true'`, 'arrow right to specifications');
      const afterRight = await evaluateJson(
        cdp,
        `({ active: document.activeElement?.id, overviewTabbable: document.querySelector('#detail-tab-overview')?.getAttribute('tabindex'), specsTabbable: document.querySelector('#detail-tab-specifications')?.getAttribute('tabindex') })`,
      );
      check(
        'dashboard.detail.tabArrowRightRoving',
        afterRight.active === 'detail-tab-specifications' &&
          afterRight.overviewTabbable === '-1' &&
          afterRight.specsTabbable === '0',
        afterRight,
      );
      await pressKey(cdp, 'End', 'End', 35);
      await waitFor(cdp, `document.querySelector('#detail-tab-snapshot')?.getAttribute('aria-selected') === 'true'`, 'End to snapshot tab');
      await pressKey(cdp, 'Home', 'Home', 36);
      await waitFor(cdp, `document.querySelector('#detail-tab-overview')?.getAttribute('aria-selected') === 'true'`, 'Home to overview tab');
      await pressKey(cdp, 'ArrowLeft', 'ArrowLeft', 37);
      await waitFor(cdp, `document.querySelector('#detail-tab-snapshot')?.getAttribute('aria-selected') === 'true'`, 'ArrowLeft wraps to snapshot');
      await pressKey(cdp, 'Home', 'Home', 36);
      await waitFor(cdp, `document.querySelector('#detail-tab-overview')?.getAttribute('aria-selected') === 'true'`, 'Home restores overview');

      // Specifications tab.
      await focusElement(cdp, `document.querySelector('#detail-tab-overview')`);
      await pressKey(cdp, 'ArrowRight', 'ArrowRight', 39);
      await waitFor(cdp, `Boolean(document.querySelector('.specs-table'))`, 'specifications panel');
      const specsAudit = await recordState(cdp, 'detail-specifications');
      check('dashboard.detail.specDeleteLabel', hasControl(specsAudit, 'button', 'Delete specification Voltage'));
      check('dashboard.detail.specTableHeaders', await evaluateJson(cdp, `document.querySelectorAll('.specs-table th').length >= 3`));

      // Documents tab.
      await focusElement(cdp, `document.querySelector('#detail-tab-specifications')`);
      await pressKey(cdp, 'ArrowRight', 'ArrowRight', 39);
      await waitFor(cdp, `Boolean(document.querySelector('.document-item'))`, 'documents panel');
      const docsAudit = await recordState(cdp, 'detail-documents');
      check('dashboard.detail.documentDownloadLabel', hasControl(docsAudit, 'button', 'Download document manual.pdf'));
      check('dashboard.detail.documentRemoveLabel', hasControl(docsAudit, 'button', 'Remove document manual.pdf'));

      // Notes tab: toolbar/status announcement.
      await focusElement(cdp, `document.querySelector('#detail-tab-documents')`);
      await pressKey(cdp, 'ArrowRight', 'ArrowRight', 39);
      await waitFor(cdp, `Boolean(document.querySelector('#note-editor'))`, 'notes panel');
      const notesAudit = await recordState(cdp, 'detail-notes');
      check('dashboard.detail.notesToolbarRole', await evaluateJson(cdp, `document.querySelector('.notes-toolbar')?.getAttribute('role') === 'toolbar' && document.querySelector('.notes-toolbar')?.getAttribute('aria-label') === 'Note formatting'`));
      check('dashboard.detail.notesBoldName', hasControl(notesAudit, 'button', 'Bold'));
      check('dashboard.detail.notesTextboxName', hasControl(notesAudit, 'textbox', 'Personal note'));
      check('dashboard.detail.notesSaveButton', hasControl(notesAudit, 'button', 'Save note'));
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Save note')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.notes-editor__actions [role="status"]'))`, 'note saved status');
      const noteStatus = await evaluateJson(
        cdp,
        `(() => {
          const el = document.querySelector('.notes-editor__actions [role="status"]');
          return { role: el?.getAttribute('role') ?? '', text: (el?.textContent ?? '').trim() };
        })()`,
      );
      check('dashboard.detail.notesSavedStatusRole', noteStatus.role === 'status' && noteStatus.text === 'Note saved locally.', noteStatus);

      // Linked tab.
      await focusElement(cdp, `document.querySelector('#detail-tab-notes')`);
      await pressKey(cdp, 'ArrowRight', 'ArrowRight', 39);
      await waitFor(cdp, `Boolean(document.querySelector('.detail-link-item'))`, 'linked panel');
      const linkedAudit = await recordState(cdp, 'detail-linked');
      check('dashboard.detail.linkedOpenLabel', hasControl(linkedAudit, 'button', 'Open Accessibility Lamp'));
      check('dashboard.detail.linkedUnlinkLabel', hasControl(linkedAudit, 'button', 'Unlink Accessibility Lamp'));
      check('dashboard.detail.linkTargetSelect', hasControl(linkedAudit, 'combobox', 'Product to link'));
      check('dashboard.detail.compareLinkedButton', hasControl(linkedAudit, 'button', 'Compare linked products (2)'));

      // Snapshot tab + native confirm cancel on remove.
      await focusElement(cdp, `document.querySelector('#detail-tab-linked')`);
      await pressKey(cdp, 'ArrowRight', 'ArrowRight', 39);
      await waitFor(cdp, `Boolean(document.querySelector('.snapshot-preview')) && document.querySelector('.snapshot-preview').textContent.includes('Archived snapshot')`, 'snapshot preview');
      const snapshotAudit = await recordState(cdp, 'detail-snapshot');
      check(
        'dashboard.detail.snapshotSettingCheckboxName',
        hasControl(snapshotAudit, 'checkbox', /Create sanitised static snapshots by default/i),
      );
      check('dashboard.detail.snapshotDownloadLabel', hasControl(snapshotAudit, 'button', 'Download snapshot snapshot-test.html'));
      check('dashboard.detail.snapshotRemoveLabel', hasControl(snapshotAudit, 'button', 'Remove snapshot snapshot-test.html'));
      const removeSnapshotDialog = await triggerNativeConfirm(
        cdp,
        `document.querySelector('button[aria-label="Remove snapshot snapshot-test.html"]')`,
        false,
      );
      check(
        'dashboard.nativeConfirm.snapshotRemoveMessage',
        removeSnapshotDialog.type === 'confirm' &&
          removeSnapshotDialog.message.includes('Remove this saved snapshot?'),
        removeSnapshotDialog,
      );
      await sleep(200);
      check(
        'dashboard.detail.snapshotCancelPreserves',
        await evaluateJson(cdp, `Boolean(document.querySelector('.snapshot-preview'))`),
      );

      // Nested lightbox trap: focus trap stack + inert background + escape restores to thumb.
      await focusElement(cdp, `document.querySelector('#detail-tab-snapshot')`);
      await pressKey(cdp, 'Home', 'Home', 36);
      await waitFor(cdp, `Boolean(document.querySelector('.detail-panel__thumb--button'))`, 'overview with thumbnail');
      await activateWithKeyboard(cdp, `document.querySelector('.detail-panel__thumb--button')`);
      await waitFor(cdp, `Boolean(document.querySelector('.detail-lightbox__dialog'))`, 'lightbox open');
      const lightboxAudit = await recordState(cdp, 'detail-lightbox');
      const lightboxDialog = getDialog(lightboxAudit, 'Saved thumbnail for Accessibility Drill');
      check('dashboard.lightbox.dialogName', Boolean(lightboxDialog), lightboxAudit.dialogs);
      check(
        'dashboard.lightbox.focusedClose',
        await evaluateJson(cdp, `document.activeElement?.classList.contains('detail-lightbox__close') === true`),
      );
      check(
        'dashboard.lightbox.nestedBackgroundInert',
        await evaluateJson(
          cdp,
          `Boolean(document.querySelector('.detail-panel')?.inert) &&
           Boolean(document.querySelector('.detail-panel__header')?.closest('[inert]')) &&
           Boolean(document.querySelector('.detail-tabs')?.closest('[inert]')) &&
           Boolean(document.querySelector('.detail-panel__body')?.closest('[inert]')) &&
           Boolean(document.querySelector('.library__top')?.inert)`,
        ),
      );
      const lightboxCycle = await tabCycleInside(cdp, '.detail-lightbox__dialog', 6);
      check('dashboard.lightbox.focusTrapCycles', !lightboxCycle.escaped, lightboxCycle);
      await pressKey(cdp, 'Escape', 'Escape', 27);
      await waitForGone(cdp, `document.querySelector('.detail-lightbox')`, 'lightbox closed');
      check(
        'dashboard.lightbox.escapeClosesLightboxOnlyAndRestoresFocus',
        await evaluateJson(
          cdp,
          `Boolean(document.querySelector('.detail-panel')) &&
           !document.querySelector('.detail-lightbox') &&
           document.activeElement?.classList.contains('detail-panel__thumb--button') === true`,
        ),
      );
      await pressKey(cdp, 'Escape', 'Escape', 27);
      await waitForGone(cdp, `document.querySelector('.detail-panel')`, 'detail closed');
      check(
        'dashboard.detail.escapeRestoresFocusToCard',
        await evaluateJson(
          cdp,
          `(document.activeElement?.getAttribute('aria-label') ?? '').includes('Open details for Accessibility Drill')`,
        ),
      );

      progress('phase: dashboard archive');
      // Archive modal: name/description/warning/focus trap/Escape restore + invalid import alert.
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Archives')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.modal--archive'))`, 'archive modal open');
      const archiveAudit = await recordState(cdp, 'archive-modal');
      const archiveDialog = getDialog(archiveAudit, 'Portable archives');
      check('dashboard.archive.dialogName', Boolean(archiveDialog), archiveAudit.dialogs);
      check(
        'dashboard.archive.dialogDescription',
        Boolean(archiveDialog?.description?.includes('Export your library to a standard ZIP/ZIP64')),
        archiveDialog,
      );
      check(
        'dashboard.archive.warningNote',
        await evaluateJson(
          cdp,
          `(() => {
            const warning = document.querySelector('.archive-warning');
            return warning?.getAttribute('role') === 'note' &&
              warning.textContent.includes('Archives are not encrypted') &&
              warning.textContent.includes('SHA-256');
          })()`,
        ),
      );
      check(
        'dashboard.archive.backgroundInert',
        await evaluateJson(
          cdp,
          `Boolean(document.querySelector('.library__top')?.inert) &&
           Boolean(document.querySelector('.library__body')?.inert) &&
           Boolean(document.querySelector('.library__footer')?.inert)`,
        ),
      );
      const archiveCycle = await tabCycleInside(cdp, '.modal--archive', 16);
      check('dashboard.archive.focusTrapCycles', !archiveCycle.escaped, archiveCycle);
      await cdp.send('DOM.enable');
      const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
      const { nodeId } = await cdp.send('DOM.querySelector', {
        nodeId: root.nodeId,
        selector: '.modal--archive input[type="file"]',
      });
      if (!nodeId) throw new Error('Archive file input not found');
      await cdp.send('DOM.setFileInputFiles', { nodeId, files: [invalidArchive] });
      await sleep(200);
      await focusElement(
        cdp,
        `Array.from(document.querySelectorAll('.modal--archive button')).find((button) => button.textContent.trim() === 'Import archive')`,
      );
      await pressKey(cdp, 'Enter', 'Enter', 13, '\r');
      await waitFor(cdp, `Boolean(document.querySelector('.modal--archive [role="alert"]'))`, 'archive invalid import alert', 20000);
      const archiveErrorAudit = await recordState(cdp, 'archive-modal-import-error');
      check(
        'dashboard.archive.importErrorAlert',
        await evaluateJson(
          cdp,
          `(() => {
            const el = document.querySelector('.modal--archive [role="alert"]');
            return el?.getAttribute('role') === 'alert' && (el.textContent ?? '').trim().length > 0;
          })()`,
        ),
      );
      check('dashboard.archive.closeStillNamed', hasControl(archiveErrorAudit, 'button', 'Close'));
      await pressKey(cdp, 'Escape', 'Escape', 27);
      await waitForGone(cdp, `document.querySelector('.modal--archive')`, 'archive modal closed');
      check(
        'dashboard.archive.escapeRestoresFocus',
        await evaluateJson(cdp, `(document.activeElement?.textContent ?? '').trim() === 'Archives'`),
      );

      progress('phase: dashboard trash');
      // Trash/delete confirmation cancel then accept, action status notices.
      await focusElement(
        cdp,
        `Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Accessibility Multimeter')).querySelector('input[type="checkbox"]')`,
      );
      await pressKey(cdp, ' ', 'Space', 32, ' ');
      await waitFor(cdp, `document.querySelector('.bulk-bar__count')?.textContent.includes('1 selected')`, 'multimeter selected for trash');
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.bulk-bar button')).find((button) => button.textContent.trim() === 'Move to trash')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.library__main .detail-notice[role="status"]')) && document.querySelector('.library__main .detail-notice[role="status"]').textContent.includes('Moved 1 product to trash')`, 'trash action notice');
      check(
        'dashboard.bulk.trashNoticeStatus',
        await evaluateJson(
          cdp,
          `(() => {
            const el = document.querySelector('.library__main .detail-notice[role="status"]');
            return el?.getAttribute('role') === 'status' && el.textContent.includes('Moved 1 product to trash.');
          })()`,
        ),
      );
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.sidebar__item')).find((button) => button.textContent.includes('Trash'))`,
      );
      await waitFor(cdp, `document.querySelector('.library__title')?.textContent === 'Trash'`, 'trash collection');
      await waitFor(cdp, `Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Accessibility Multimeter')`, 'trashed product card');
      const trashAudit = await recordState(cdp, 'trash-view');
      check('dashboard.trash.deleteAllButton', hasControl(trashAudit, 'button', /Delete all forever \(1\)/));
      await focusElement(
        cdp,
        `Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Accessibility Multimeter')).querySelector('input[type="checkbox"]')`,
      );
      await pressKey(cdp, ' ', 'Space', 32, ' ');
      await waitFor(cdp, `document.querySelector('.bulk-bar__count')?.textContent.includes('1 selected')`, 'trash item selected');
      const deleteCancel = await triggerNativeConfirm(
        cdp,
        `Array.from(document.querySelectorAll('.bulk-bar button')).find((button) => button.textContent.trim() === 'Delete permanently')`,
        false,
      );
      check(
        'dashboard.nativeConfirm.permanentDeleteMessage',
        deleteCancel.type === 'confirm' &&
          deleteCancel.message.includes('Permanently delete 1 product and unreferenced media? This cannot be undone.'),
        deleteCancel,
      );
      check(
        'dashboard.trash.cancelPreservesItem',
        await evaluateJson(cdp, `Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Accessibility Multimeter')`) &&
          (await evaluateJson(cdp, `document.querySelector('.bulk-bar__count')?.textContent.includes('1 selected')`)),
      );
      await triggerNativeConfirm(
        cdp,
        `Array.from(document.querySelectorAll('.bulk-bar button')).find((button) => button.textContent.trim() === 'Delete permanently')`,
        true,
      );
      await waitFor(cdp, `document.body.innerText.includes('Trash is empty.')`, 'trash empty after delete');
      await waitFor(cdp, `Boolean(document.querySelector('.library__main .detail-notice[role="status"]')) && document.querySelector('.library__main .detail-notice[role="status"]').textContent.includes('Deleted 1 product permanently')`, 'permanent delete notice');
      check(
        'dashboard.trash.deleteNoticeStatus',
        await evaluateJson(
          cdp,
          `(() => {
            const el = document.querySelector('.library__main .detail-notice[role="status"]');
            return el?.getAttribute('role') === 'status' && el.textContent.includes('Deleted 1 product permanently.');
          })()`,
        ),
      );
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.sidebar__item')).find((button) => button.textContent.includes('All products'))`,
      );
      await waitFor(cdp, `document.querySelector('.library__title')?.textContent === 'All products'`, 'all products after trash flow');
    }

    // -----------------------------------------------------------------------
    progress('phase: forced colors');
    // Forced colors / reduced motion / dark scheme on new states
    // -----------------------------------------------------------------------
    // Capture handoff (with specs + snapshot) is in extension localStorage; test capture page.
    {
      const loadedZoomCapture = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
      await cdp.send('Page.navigate', {
        url: `chrome-extension://${extensionId}/capture.html?capture=mv01zoom`,
      });
      await loadedZoomCapture;
      await waitForText(cdp, 'Review captured product');
      await waitFor(
        cdp,
        `Boolean(document.querySelector('.capture__spec-item')) &&
         Boolean(document.querySelector('.capture__thumb-image'))`,
        'capture handoff specs and thumbnail',
      );
      const captureZoomAudit = await recordState(cdp, 'capture-handoff-populated');
      check('capture.handoff.specRemoveLabel', hasControl(captureZoomAudit, 'button', 'Remove specification Voltage'));
      check(
        'capture.handoff.snapshotCheckboxName',
        hasControl(captureZoomAudit, 'checkbox', /Save a sanitised static snapshot/i),
      );
    }
    // Forced colors emulation on dashboard, detail, archive, capture, import, popup.
    {
      await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }],
      });
      await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
      await waitFor(cdp, `Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Accessibility Drill')`, 'dashboard forced colors');
      // Move focus with a real Tab so :focus-visible is exercised.
      await evaluateJson(cdp, `(() => { document.activeElement?.blur?.(); document.body.focus(); return true; })()`);
      await pressKey(cdp, 'Tab', 'Tab', 9);
      await auditForcedColors(cdp, 'dashboard-grid');
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Accessibility Drill')).querySelector('.product-card__button')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.detail-panel'))`, 'detail forced colors');
      await pressKey(cdp, 'Tab', 'Tab', 9);
      await auditForcedColors(cdp, 'detail-overview');
      await pressKey(cdp, 'Escape', 'Escape', 27);
      await waitForGone(cdp, `document.querySelector('.detail-panel')`, 'detail closed forced colors');
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Archives')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.modal--archive'))`, 'archive forced colors');
      await pressKey(cdp, 'Tab', 'Tab', 9);
      await auditForcedColors(cdp, 'archive-modal');
      await pressKey(cdp, 'Escape', 'Escape', 27);
      await waitForGone(cdp, `document.querySelector('.modal--archive')`, 'archive closed forced colors');
      const captureLoaded = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
      await cdp.send('Page.navigate', { url: `chrome-extension://${extensionId}/capture.html?capture=mv01zoom` });
      await captureLoaded;
      await waitFor(cdp, `Boolean(document.querySelector('.capture__spec-item'))`, 'capture forced colors');
      await evaluateJson(cdp, `(() => { document.activeElement?.blur?.(); document.body.focus(); return true; })()`);
      await pressKey(cdp, 'Tab', 'Tab', 9);
      await auditForcedColors(cdp, 'capture-handoff-populated');
      const importLoaded = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
      await cdp.send('Page.navigate', {
        url: `chrome-extension://${extensionId}/import.html?import=mv01zoom`,
      });
      await importLoaded;
      await waitForText(cdp, 'Zoom Preview Product');
      await evaluateJson(cdp, `(() => { document.activeElement?.blur?.(); document.body.focus(); return true; })()`);
      await pressKey(cdp, 'Tab', 'Tab', 9);
      await auditForcedColors(cdp, 'import-preview');
      const fixtureLoaded = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
      await cdp.send('Page.navigate', { url: `${base}/product?colour=Red` });
      await fixtureLoaded;
      await sleep(200);
      const popup = await openBackgroundPopup(brave.port, extensionId, 'Cordless Drill');
      await waitFor(popup.cdp, `Boolean(document.querySelector('.popup__thumb-arrow'))`, 'popup forced colors ready');
      await popup.cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }],
      });
      await popup.cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await evaluateJson(popup.cdp, `(() => { document.activeElement?.blur?.(); document.body.focus(); return true; })()`);
      await pressKey(popup.cdp, 'Tab', 'Tab', 9);
      await auditForcedColors(popup.cdp, 'popup-ready');
      await popup.cdp.send('Emulation.setEmulatedMedia', { features: [] });
      await popup.cdp.send('Emulation.clearDeviceMetricsOverride');
      await closeTarget(brave.port, popup.cdp, popup.targetId);
      await cdp.send('Emulation.setEmulatedMedia', { features: [] });
    }

    progress('phase: reduced motion');
    // Reduced motion on open modal/detail states.
    {
      await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
      });
      await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
      await waitFor(cdp, `Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Accessibility Drill')`, 'dashboard reduced motion');
      await motionAudit(cdp, 'dashboard-grid');
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Accessibility Drill')).querySelector('.product-card__button')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.detail-panel'))`, 'detail reduced motion');
      await motionAudit(cdp, 'detail-overview');
      await pressKey(cdp, 'Escape', 'Escape', 27);
      await waitForGone(cdp, `document.querySelector('.detail-panel')`, 'detail closed reduced motion');
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Archives')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.modal--archive'))`, 'archive reduced motion');
      await motionAudit(cdp, 'archive-modal');
      await pressKey(cdp, 'Escape', 'Escape', 27);
      await waitForGone(cdp, `document.querySelector('.modal--archive')`, 'archive closed reduced motion');
      const captureLoaded = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
      await cdp.send('Page.navigate', { url: `chrome-extension://${extensionId}/capture.html?capture=mv01zoom` });
      await captureLoaded;
      await waitFor(cdp, `Boolean(document.querySelector('.capture__spec-item'))`, 'capture reduced motion');
      await motionAudit(cdp, 'capture-handoff-populated');
      await cdp.send('Emulation.setEmulatedMedia', { features: [] });
    }

    progress('phase: dark contrast');
    // Dark colour-scheme contrast on new populated states.
    {
      await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: 'dark' }],
      });
      const runDarkContrast = async (label) => {
        const report = await contrastAudit(cdp);
        results.darkContrast.push({ label, checkedElements: report.checkedElements, issueCount: report.totalIssues });
        for (const issue of report.issues) results.issues.push({ page: `dark:${label}`, ...issue });
      };
      await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
      await waitFor(cdp, `Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Accessibility Drill')`, 'dashboard dark');
      await runDarkContrast('dashboard-grid');
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Accessibility Drill')).querySelector('.product-card__button')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.detail-panel'))`, 'detail dark');
      await runDarkContrast('detail-overview');
      await pressKey(cdp, 'Escape', 'Escape', 27);
      await waitForGone(cdp, `document.querySelector('.detail-panel')`, 'detail closed dark');
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Archives')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.modal--archive'))`, 'archive dark');
      await runDarkContrast('archive-modal');
      await pressKey(cdp, 'Escape', 'Escape', 27);
      await waitForGone(cdp, `document.querySelector('.modal--archive')`, 'archive closed dark');
      const captureLoaded = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
      await cdp.send('Page.navigate', { url: `chrome-extension://${extensionId}/capture.html?capture=mv01zoom` });
      await captureLoaded;
      await waitFor(cdp, `Boolean(document.querySelector('.capture__spec-item'))`, 'capture dark');
      await runDarkContrast('capture-handoff-populated');
      const importLoaded = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
      await cdp.send('Page.navigate', { url: `chrome-extension://${extensionId}/import.html?import=mv01zoom` });
      await importLoaded;
      await waitForText(cdp, 'Zoom Preview Product');
      await runDarkContrast('import-preview');
      const fixtureLoaded = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
      await cdp.send('Page.navigate', { url: `${base}/product?colour=Red` });
      await fixtureLoaded;
      await sleep(200);
      const popup = await openBackgroundPopup(brave.port, extensionId, 'Cordless Drill');
      await waitFor(popup.cdp, `Boolean(document.querySelector('.popup__thumb-arrow'))`, 'popup dark ready');
      await popup.cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: 'dark' }],
      });
      await popup.cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await sleep(120);
      const popupDarkState = await evaluateJson(
        popup.cdp,
        `({ mediaMatches: matchMedia('(prefers-color-scheme: dark)').matches, background: getComputedStyle(document.body).backgroundColor })`,
      );
      check('dark.popup.mediaApplied', popupDarkState.mediaMatches && popupDarkState.background !== 'rgb(255, 255, 255)', popupDarkState);
      const popupReport = await contrastAudit(popup.cdp);
      results.darkContrast.push({ label: 'popup-ready', checkedElements: popupReport.checkedElements, issueCount: popupReport.totalIssues, mediaMatches: popupDarkState.mediaMatches, backgroundColor: popupDarkState.background });
      for (const issue of popupReport.issues) results.issues.push({ page: 'dark:popup-ready', ...issue });
      await popup.cdp.send('Emulation.setEmulatedMedia', { features: [] });
      await popup.cdp.send('Emulation.clearDeviceMetricsOverride');
      await closeTarget(brave.port, popup.cdp, popup.targetId);
      await cdp.send('Emulation.setEmulatedMedia', { features: [] });
    }

    // -----------------------------------------------------------------------
    progress('phase: zoom');
    // Zoom / reflow checks on dialogs, long modal content and populated pages
    // -----------------------------------------------------------------------
    for (const [width, height] of [
      [640, 400],
      [320, 640],
    ]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      const suffix = `${width}x${height}`;
      await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
      await waitFor(cdp, `document.querySelectorAll('.product-card').length > 0`, `dashboard zoom ${suffix}`);
      await sleep(150);
      // Ensure grid view.
      if (await evaluateJson(cdp, `document.querySelector('.view-toggle__button.is-active')?.textContent.trim() !== 'Grid'`)) {
        await activateWithKeyboard(cdp, `Array.from(document.querySelectorAll('.view-toggle__button')).find((button) => button.textContent.trim() === 'Grid')`);
        await waitFor(cdp, `document.querySelectorAll('.product-card').length > 0`, 'grid restored zoom');
      }
      progress('zoom state: dashboard ' + suffix);
      await auditZoom(cdp, `dashboard-grid-${suffix}`);

      // Filter to the two accessibility fixtures so virtualisation keeps them rendered at narrow widths.
      await setInputValue(cdp, `document.querySelector('#library-search')`, 'Accessibility');
      await waitFor(
        cdp,
        `Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Accessibility Drill') &&
         Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Accessibility Lamp')`,
        'zoom accessibility cards visible',
      );
      // Bulk bar.
      await focusElement(
        cdp,
        `Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Accessibility Drill')).querySelector('input[type="checkbox"]')`,
      );
      await pressKey(cdp, ' ', 'Space', 32, ' ');
      await waitFor(cdp, `Boolean(document.querySelector('.bulk-bar'))`, 'bulk bar zoom');
      await auditZoom(cdp, `dashboard-bulk-bar-${suffix}`);
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.bulk-bar button')).find((button) => button.textContent.trim() === 'Clear selection')`,
      );
      await waitForGone(cdp, `document.querySelector('.bulk-bar')`, 'bulk bar cleared zoom');
      await setInputValue(cdp, `document.querySelector('#library-search')`, '');
      await waitFor(cdp, `document.querySelectorAll('.product-card').length > 0`, 'zoom search cleared');

      // Table view (intentional horizontal table scrolling allowed inside a reachable scroll region).
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.view-toggle__button')).find((button) => button.textContent.trim() === 'Table')`,
      );
      await waitFor(cdp, `document.querySelectorAll('.product-table__row').length > 0`, 'table zoom');
      await auditZoom(cdp, `dashboard-table-${suffix}`);
      const tableScroll = await evaluateJson(
        cdp,
        `(() => {
          const view = document.querySelector('.products-view--table');
          return {
            tabIndex: view?.getAttribute('tabindex'),
            scrollWidth: view?.scrollWidth ?? 0,
            clientWidth: view?.clientWidth ?? 0,
            scrollLeft: view?.scrollLeft ?? 0,
          };
        })()`,
      );
      if (tableScroll.scrollWidth > tableScroll.clientWidth) {
        await focusElement(cdp, `document.querySelector('.products-view--table')`);
        await pressKey(cdp, 'ArrowRight', 'ArrowRight', 39);
        const scrollLeftAfter = await evaluateJson(cdp, `document.querySelector('.products-view--table')?.scrollLeft ?? 0`);
        check(`zoom.tableKeyboardScroll-${suffix}`, tableScroll.tabIndex === '0' && scrollLeftAfter > 0, { ...tableScroll, scrollLeftAfter });
      }
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.view-toggle__button')).find((button) => button.textContent.trim() === 'Grid')`,
      );
      await waitFor(cdp, `document.querySelectorAll('.product-card').length > 0`, 'grid restored after table zoom');

      // Folder create modal.
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.sidebar button')).find((button) => button.textContent.trim() === '+ New')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.modal'))`, 'folder modal zoom');
      await auditZoom(cdp, `folder-create-modal-${suffix}`);
      await pressKey(cdp, 'Escape', 'Escape', 27);
      await waitForGone(cdp, `document.querySelector('.modal')`, 'folder modal closed zoom');

      // Folder rename modal.
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.sidebar__folder-button')).find((button) => button.textContent.includes('Tools'))`,
      );
      await waitFor(cdp, `document.querySelector('.library__title')?.textContent === 'Tools'`, 'Tools selected zoom');
      await activateWithKeyboard(cdp, `document.querySelector('button[aria-label="Rename folder Tools"]')`);
      await waitFor(cdp, `Boolean(document.querySelector('.modal'))`, 'rename modal zoom');
      await auditZoom(cdp, `folder-rename-modal-${suffix}`);
      await pressKey(cdp, 'Escape', 'Escape', 27);
      await waitForGone(cdp, `document.querySelector('.modal')`, 'rename modal closed zoom');

      // Archive modal (long content).
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Archives')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.modal--archive'))`, 'archive modal zoom');
      await auditZoom(cdp, `archive-modal-${suffix}`);
      await pressKey(cdp, 'Escape', 'Escape', 27);
      await waitForGone(cdp, `document.querySelector('.modal--archive')`, 'archive modal closed zoom');

      // Compare modal (tables use intentional horizontal scroll containers).
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.sidebar__item')).find((button) => button.textContent.includes('All products'))`,
      );
      await waitFor(cdp, `document.querySelector('.library__title')?.textContent === 'All products'`, 'all products zoom');
      await waitFor(cdp, `document.querySelectorAll('.product-card').length > 0`, 'cards all products zoom');
      await setInputValue(cdp, `document.querySelector('#library-search')`, 'Accessibility');
      await waitFor(
        cdp,
        `Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Accessibility Drill') &&
         Array.from(document.querySelectorAll('.product-card__name')).some((el) => el.textContent === 'Accessibility Lamp')`,
        'zoom compare cards visible',
      );
      await focusElement(
        cdp,
        `Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Accessibility Drill')).querySelector('input[type="checkbox"]')`,
      );
      await pressKey(cdp, ' ', 'Space', 32, ' ');
      await focusElement(
        cdp,
        `Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Accessibility Lamp')).querySelector('input[type="checkbox"]')`,
      );
      await pressKey(cdp, ' ', 'Space', 32, ' ');
      await waitFor(cdp, `document.querySelector('.bulk-bar__count')?.textContent.includes('2 selected')`, 'two selected zoom');
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.bulk-bar button')).find((button) => button.textContent.trim() === 'Compare (2)')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.modal--compare'))`, 'compare modal zoom');
      await auditZoom(cdp, `compare-modal-${suffix}`);
      await pressKey(cdp, 'Escape', 'Escape', 27);
      await waitForGone(cdp, `document.querySelector('.modal--compare')`, 'compare modal closed zoom');
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.bulk-bar button')).find((button) => button.textContent.trim() === 'Clear selection')`,
      );
      await waitForGone(cdp, `document.querySelector('.bulk-bar')`, 'selection cleared zoom');

      // Product detail panel across all tabs + lightbox.
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.product-card')).find((el) => el.textContent.includes('Accessibility Drill')).querySelector('.product-card__button')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.detail-panel'))`, 'detail zoom');
      await waitFor(cdp, `Boolean(document.querySelector('.detail-panel__thumb-image'))`, 'detail thumb zoom');
      await auditZoom(cdp, `detail-overview-${suffix}`);
      const tabNames = [
        ['Specifications', 'detail-specifications'],
        ['Documents', 'detail-documents'],
        ['Notes', 'detail-notes'],
        ['Linked', 'detail-linked'],
        ['Snapshot', 'detail-snapshot'],
      ];
      for (const [tabText, slug] of tabNames) {
        await activateWithKeyboard(
          cdp,
          `Array.from(document.querySelectorAll('.detail-tab')).find((button) => button.textContent.startsWith(${JSON.stringify(tabText)}))`,
        );
        await sleep(220);
        if (tabText === 'Snapshot') {
          await waitFor(cdp, `Boolean(document.querySelector('.snapshot-preview'))`, 'snapshot tab zoom');
        }
        await auditZoom(cdp, `${slug}-${suffix}`);
      }
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.detail-tab')).find((button) => button.textContent.trim() === 'Overview')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.detail-panel__thumb--button'))`, 'overview thumb zoom');
      await activateWithKeyboard(cdp, `document.querySelector('.detail-panel__thumb--button')`);
      await waitFor(cdp, `Boolean(document.querySelector('.detail-lightbox__dialog'))`, 'lightbox zoom');
      await auditZoom(cdp, `detail-lightbox-${suffix}`);
      await pressKey(cdp, 'Escape', 'Escape', 27);
      await waitForGone(cdp, `document.querySelector('.detail-lightbox')`, 'lightbox closed zoom');
      await pressKey(cdp, 'Escape', 'Escape', 27);
      await waitForGone(cdp, `document.querySelector('.detail-panel')`, 'detail closed zoom');

      // Capture populated handoff at zoom.
      const captureLoaded = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
      await cdp.send('Page.navigate', { url: `chrome-extension://${extensionId}/capture.html?capture=mv01zoom` });
      await captureLoaded;
      await waitFor(
        cdp,
        `Boolean(document.querySelector('.capture__spec-item')) &&
         Boolean(document.querySelector('.capture__thumb-image'))`,
        'capture zoom',
      );
      await auditZoom(cdp, `capture-populated-${suffix}`);

      // Import preview and job report at zoom.
      const importLoaded = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
      await cdp.send('Page.navigate', {
        url: `chrome-extension://${extensionId}/import.html?import=mv01zoom`,
      });
      await importLoaded;
      await waitForText(cdp, 'Zoom Preview Product');
      await auditZoom(cdp, `import-preview-${suffix}`);
      const jobsLoaded = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
      await cdp.send('Page.navigate', { url: `chrome-extension://${extensionId}/import.html` });
      await jobsLoaded;
      await waitForText(cdp, 'Recent import jobs');
      await activateWithKeyboard(
        cdp,
        `Array.from(document.querySelectorAll('.import__job-row button')).find((button) => button.textContent.trim() === 'Open')`,
      );
      await waitFor(cdp, `Boolean(document.querySelector('.import__report'))`, 'import job report zoom');
      await auditZoom(cdp, `import-job-report-${suffix}`);

      progress('zoom state: popup ' + suffix);
      // Popup ready state at zoom.
      const fixtureLoaded = cdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
      await cdp.send('Page.navigate', { url: `${base}/product?colour=Red` });
      await fixtureLoaded;
      await sleep(200);
      const popup = await openBackgroundPopup(brave.port, extensionId, 'Cordless Drill');
      await waitFor(popup.cdp, `Boolean(document.querySelector('.popup__thumb-arrow'))`, 'popup zoom ready');
      await popup.cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await sleep(120);
      await auditZoom(popup.cdp, `popup-ready-${suffix}`);
      await popup.cdp.send('Emulation.clearDeviceMetricsOverride');
      await closeTarget(brave.port, popup.cdp, popup.targetId);
    }
    await cdp.send('Emulation.clearDeviceMetricsOverride');

    check('runtime.noPageExceptionsOrConsoleErrors', pageErrors.length === 0, pageErrors.slice(0, 20));
    results.environment.pageErrors = pageErrors;
    cdp.close();
  } finally {
    await brave.close();
    server.close();
    rmSync(extensionDir, { recursive: true, force: true });
  }

  progress('phase: done; closing');
  results.finishedAt = new Date().toISOString();
  results.passed = results.issues.length === 0;
  results.summary = {
    checks: Object.keys(results.checks).length,
    failedChecks: Object.entries(results.checks).filter(([, passed]) => !passed).map(([name]) => name),
    states: results.states.length,
    zoomChecks: results.zoom.length,
    forcedColorsChecks: results.forcedColors.length,
    darkContrastChecks: results.darkContrast.length,
    reducedMotionChecks: results.reducedMotion.length,
    nativeDialogs: results.nativeDialogs.length,
    issues: results.issues.length,
  };
  writeFileSync(join(OUT_DIR, 'mv01-walkthrough-results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results.summary, null, 2));
  if (results.issues.length > 0) {
    console.error(JSON.stringify(results.issues.slice(0, 30), null, 2));
    throw new Error(`MV-01 walkthrough found ${results.issues.length} issue(s)`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
