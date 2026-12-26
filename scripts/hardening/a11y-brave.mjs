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
  return { label, interactiveCount, dom, issues };
}

async function main() {
  const brave = await launchBrave({ port: 9365 });
  const results = { pages: [] };
  try {
    const extensionId = await discoverExtensionId(brave.port);
    const cdp = await connectToPage(brave.port);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');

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

    cdp.close();
    const allIssues = results.pages.flatMap((page) =>
      page.issues.map((issue) => ({ page: page.label, ...issue })),
    );
    results.totalInteractiveControls = results.pages.reduce(
      (sum, page) => sum + page.interactiveCount,
      0,
    );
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
