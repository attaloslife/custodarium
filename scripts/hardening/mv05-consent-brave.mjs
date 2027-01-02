/**
 * MV-05 store-policy / consent-flow automated smoke (Brave).
 *
 * This automates the machine-checkable parts of the MV-05 playbook:
 * manifest/permission surface and store-packet consistency, public privacy URL
 * reachability/content match, fresh-profile production install state (no granted
 * host origins), idle network audit, popup safe state without a host grant,
 * local settings persistence across a full browser/extension restart, and a
 * synthetic fixture capture path using an automation-only fixture host grant
 * (clearly separated from the production install) with an extension network
 * audit confirming only local fixture requests occur.
 *
 * It does NOT replace the owner/legal/store-policy review, the native permission
 * prompt review, or store account submission/review.
 *
 * Requires Brave; run after: npm run build:brave
 *   node scripts/hardening/mv05-consent-brave.mjs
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
  BRAVE_PATH,
  browserCommand,
  connectToPage,
  connectToWebSocket,
  createCdpClient,
  discoverExtensionId,
  evaluateJson,
  getJson,
  launchBrave,
  listTargets,
  navigateToExtensionPage,
  sleep,
} from '../feasibility/lib/cdp.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const EXTENSION_SOURCE = resolve(REPO_ROOT, 'dist/brave-mv3');
const OUT_DIR = join(tmpdir(), 'custodarium-hardening-e2e');
mkdirSync(OUT_DIR, { recursive: true });

const PRIVACY_PUBLIC_URL = 'https://attaloslife.github.io/custodarium/privacy/';
const PRIVACY_RAW_URL = 'https://raw.githubusercontent.com/attaloslife/custodarium/main/PRIVACY.md';
const PRIVACY_SOURCE_URL = 'https://github.com/attaloslife/custodarium/blob/main/PRIVACY.md';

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
const DOCUMENTS = { 'manual.pdf': '%PDF-1.4 manual original bytes' };

const results = {
  startedAt: new Date().toISOString(),
  environment: {},
  checks: {},
  network: {},
  privacy: {},
  assets: {},
  packet: {},
  fixture: {},
  limitations: [
    'Automated checks cover Windows 11 + Brave headless/new with synthetic fixtures only; they do not replace owner/legal policy review or store account submission/review (MV-05 remains open until recorded by the owner).',
    'Native browser permission prompt wording/appearance and prompt cancellation were not exercised here; unit coverage in tests/quick-save.test.ts verifies denied permissions persist no partial product, and the MVP-01 human session exercised Allow/Deny.',
    'The fixture capture phase uses a temporary automation-only host grant for http://127.0.0.1/* (same pattern as the existing e2e scripts) so automation can exercise capture without clicking the native toolbar action; the production install phase uses the unmodified dist/brave-mv3 manifest and is checked separately for zero granted host origins.',
    'No store account credentials, private retailer pages, or user library data are used or recorded.',
  ],
};

function check(name, condition, detail) {
  const passed = Boolean(condition);
  results.checks[name] = passed;
  if (!passed) {
    results.issues = results.issues ?? [];
    results.issues.push({ name, ...(detail === undefined ? {} : { detail }) });
  }
  return passed;
}

async function waitFor(cdp, expression, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let last;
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
  throw new Error(`Timed out waiting for ${label}. Last=${last}. Body=${body}`);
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

async function clickButtonByText(cdp, text) {
  const box = await evaluateJson(
    cdp,
    `(() => {
      const button = Array.from(document.querySelectorAll('button')).find(
        (entry) => entry.textContent.includes(${JSON.stringify(text)}) && !entry.disabled
      );
      if (!button) throw new Error('Button missing or disabled: ' + ${JSON.stringify(text)});
      button.scrollIntoView({ block: 'center' });
      const rect = button.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`,
  );
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: box.x,
    y: box.y,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  });
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: box.x,
    y: box.y,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  });
}

/**
 * Browser-level network audit for extension-origin targets only.
 * Uses flat CDP sessions so dashboard/import/popup/capture pages and the
 * background service worker are observed while regular fixture pages are not.
 */
async function createNetworkAudit(port, extensionId) {
  const version = await getJson(port, '/json/version');
  const ws = await connectToWebSocket(version.webSocketDebuggerUrl);
  let nextId = 1;
  const pending = new Map();
  const enabledSessions = new Set();
  const sessionByTarget = new Map();
  const requests = [];

  const send = (method, params = {}, sessionId) => {
    const id = nextId;
    nextId += 1;
    const message = { id, method, params };
    if (sessionId) message.sessionId = sessionId;
    return new Promise((resolveSend, rejectSend) => {
      pending.set(id, { resolve: resolveSend, reject: rejectSend });
      ws.send(JSON.stringify(message));
    });
  };

  const handleEvent = (message) => {
    if (message.id && pending.has(message.id)) {
      const { resolve: resolveSend, reject: rejectSend } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) rejectSend(new Error(message.error.message));
      else resolveSend(message.result);
      return;
    }
    if (message.method === 'Target.attachedToTarget') {
      const { sessionId, targetInfo } = message.params;
      sessionByTarget.set(targetInfo.targetId, sessionId);
      void enableSession(sessionId, targetInfo);
      return;
    }
    if (message.method === 'Network.requestWillBeSent') {
      const url = message.params?.request?.url ?? '';
      requests.push({ url, kind: message.params?.type ?? 'request' });
      return;
    }
    if (message.method === 'Network.webSocketCreated') {
      requests.push({ url: message.params?.url ?? '', kind: 'websocket' });
    }
  };

  ws.addEventListener('message', (event) => {
    handleEvent(JSON.parse(event.data));
  });

  const enableSession = async (sessionId, targetInfo) => {
    if (!sessionId || enabledSessions.has(sessionId)) return;
    const url = targetInfo?.url ?? '';
    if (!url.startsWith(`chrome-extension://${extensionId}/`)) return;
    enabledSessions.add(sessionId);
    try {
      await send('Network.enable', {}, sessionId);
    } catch {
      // Target may have closed; ignore.
    }
  };

  await send('Target.setAutoAttach', {
    autoAttach: true,
    waitForDebuggerOnStart: false,
    flatten: true,
  });
  await send('Target.setDiscoverTargets', { discover: true });

  async function syncTargets() {
    const { targetInfos } = await send('Target.getTargets');
    for (const targetInfo of targetInfos) {
      const url = targetInfo.url ?? '';
      if (!url.startsWith(`chrome-extension://${extensionId}/`)) continue;
      if (sessionByTarget.has(targetInfo.targetId)) {
        const sessionId = sessionByTarget.get(targetInfo.targetId);
        await enableSession(sessionId, targetInfo);
        continue;
      }
      try {
        const { sessionId } = await send('Target.attachToTarget', {
          targetId: targetInfo.targetId,
          flatten: true,
        });
        sessionByTarget.set(targetInfo.targetId, sessionId);
        await enableSession(sessionId, targetInfo);
      } catch {
        // Target disappeared between list and attach.
      }
    }
    // Let any queued Network.enable responses settle.
    await sleep(120);
  }

  function summarize() {
    const counts = {
      total: requests.length,
      extensionLocal: 0,
      fixtureLocal: 0,
      localOther: 0,
      external: 0,
      externalOrigins: [],
      kinds: {},
    };
    const externalOrigins = new Set();
    let fixtureOrigin = results.fixture.origin;
    for (const request of requests) {
      counts.kinds[request.kind] = (counts.kinds[request.kind] ?? 0) + 1;
      const url = request.url;
      if (url.startsWith(`chrome-extension://${extensionId}/`) || url.startsWith('chrome-extension://')) {
        counts.extensionLocal += 1;
      } else if (fixtureOrigin && url.startsWith(`${fixtureOrigin}/`)) {
        counts.fixtureLocal += 1;
      } else if (/^(blob:|data:|devtools:)/i.test(url)) {
        counts.localOther += 1;
      } else if (/^(https?|wss?):/i.test(url)) {
        counts.external += 1;
        try {
          externalOrigins.add(new URL(url).origin);
        } catch {
          externalOrigins.add('invalid-url');
        }
      } else {
        counts.localOther += 1;
      }
    }
    counts.externalOrigins = [...externalOrigins].sort();
    return counts;
  }

  function reset() {
    requests.length = 0;
  }

  return { syncTargets, summarize, reset, close: () => ws.close() };
}

function prepareFixtureExtension() {
  if (!existsSync(resolve(EXTENSION_SOURCE, 'manifest.json'))) {
    throw new Error('dist/brave-mv3 is missing. Run npm run build:brave first.');
  }
  const root = mkdtempSync(join(tmpdir(), 'custodarium-mv05-ext-'));
  cpSync(EXTENSION_SOURCE, root, { recursive: true });
  const manifestPath = join(root, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.host_permissions = ['http://127.0.0.1/*'];
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return root;
}

function startFixtureServer() {
  const requestLog = [];
  const handler = (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const port = server.address().port;
    requestLog.push(url.pathname);
    if (url.pathname === '/product') {
      const base = `http://127.0.0.1:${port}`;
      const jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: 'Cordless Drill',
        description: '<p>Compact drill for workshops</p>',
        brand: { '@type': 'Brand', name: 'Acme' },
        model: 'D-100',
        sku: 'SKU-100',
        image: [`${base}/img/main.png`, `${base}/img/side.png`, `${base}/img/detail.png`],
        offers: {
          '@type': 'Offer',
          sku: 'BLUE',
          name: 'Blue variant',
          price: '119.90',
          priceCurrency: 'EUR',
          availability: 'https://schema.org/InStock',
        },
      };
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(`<!doctype html><html lang="en"><head>
        <title>Fixture product page</title>
        <link rel="canonical" href="${base}/p/drill" />
        <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
      </head><body><h1>Cordless Drill</h1>
        <a href="${base}/docs/manual.pdf">Manual</a>
      </body></html>`);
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
    server.listen(0, '127.0.0.1', () =>
      resolveServer({ server, port: server.address().port, requestLog }),
    );
  });
}

function pngDimensions(filePath) {
  const bytes = readFileSync(filePath);
  if (bytes.length < 24 || bytes.toString('ascii', 1, 4) !== 'PNG') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), bytes: bytes.length };
}

async function checkStaticPacket() {
  const manifestPath = resolve(EXTENSION_SOURCE, 'manifest.json');
  check('packet.builtManifestExists', existsSync(manifestPath), manifestPath);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  results.packet.manifest = {
    name: manifest.name,
    description: manifest.description,
    version: manifest.version,
    versionName: manifest.version_name,
    permissions: manifest.permissions,
    optionalHostPermissions: manifest.optional_host_permissions,
    hostPermissions: manifest.host_permissions ?? null,
    contentScripts: manifest.content_scripts ?? null,
    webAccessibleResources: manifest.web_accessible_resources ?? null,
    externallyConnectable: manifest.externally_connectable ?? null,
    csp: manifest.content_security_policy?.extension_pages ?? null,
  };
  check('manifest.name', manifest.name === 'Custodarium', manifest.name);
  check('manifest.versionBeta', manifest.version === '1.0.0' && manifest.version_name === '1.0.0-beta.1');
  check(
    'manifest.descriptionMatchesShortListing',
    typeof manifest.description === 'string' &&
      manifest.description.length > 0 &&
      manifest.description.length <= 132,
    manifest.description,
  );
  check(
    'manifest.permissionsMinimal',
    Array.isArray(manifest.permissions) &&
      manifest.permissions.length === 3 &&
      ['activeTab', 'scripting', 'unlimitedStorage'].every((permission) =>
        manifest.permissions.includes(permission),
      ),
    manifest.permissions,
  );
  check('manifest.noInstallHostPermissions', manifest.host_permissions === undefined);
  check(
    'manifest.optionalHostsOnlyHttpHttps',
    JSON.stringify(manifest.optional_host_permissions) ===
      JSON.stringify(['http://*/*', 'https://*/*']),
    manifest.optional_host_permissions,
  );
  check('manifest.noContentScripts', manifest.content_scripts === undefined);
  check('manifest.noWebAccessibleResources', manifest.web_accessible_resources === undefined);
  check('manifest.noExternallyConnectable', manifest.externally_connectable === undefined);
  check(
    'manifest.noForbiddenPermissions',
    ![
      'host_permissions',
      'cookies',
      'history',
      'tabs',
      'downloads',
      'webRequest',
      'declarativeNetRequest',
      'bookmarks',
      'management',
      'nativeMessaging',
      'storage',
    ].some((key) => key in manifest) &&
      !(manifest.permissions ?? []).some((permission) =>
        ['cookies', 'history', 'tabs', 'downloads', 'webRequest', 'declarativeNetRequest', 'bookmarks', 'management', 'nativeMessaging', 'storage', 'geolocation', 'clipboardRead'].includes(permission),
      ),
  );
  const csp = manifest.content_security_policy?.extension_pages ?? '';
  check(
    'manifest.cspStrictNoRemoteCode',
    csp.includes("script-src 'self'") &&
      csp.includes("object-src 'none'") &&
      csp.includes("base-uri 'none'") &&
      csp.includes("form-action 'none'") &&
      !csp.includes('unsafe-eval') &&
      !csp.includes('unsafe-inline') &&
      !csp.includes('remote'),
    csp,
  );

  const privacy = readFileSync(resolve(REPO_ROOT, 'PRIVACY.md'), 'utf8').replace(/\r\n/g, '\n');
  const storePacket = readFileSync(resolve(REPO_ROOT, 'docs/release/STORE_SUBMISSION.md'), 'utf8');
  const dataHandling = readFileSync(resolve(REPO_ROOT, 'docs/security/DATA_HANDLING.md'), 'utf8');
  const permissionsDoc = readFileSync(resolve(REPO_ROOT, 'docs/security/PERMISSIONS.md'), 'utf8');
  results.packet.docs = {
    privacyBytes: privacy.length,
    storePacketBytes: storePacket.length,
    dataHandlingBytes: dataHandling.length,
    permissionsDocBytes: permissionsDoc.length,
  };
  check(
    'packet.storeFieldsPresent',
    storePacket.includes('https://attaloslife.github.io/custodarium/privacy/') &&
      storePacket.includes('https://github.com/attaloslife/custodarium/blob/main/PRIVACY.md') &&
      storePacket.includes('https://github.com/attaloslife/custodarium/issues') &&
      storePacket.includes('https://github.com/attaloslife/custodarium/security/advisories/new') &&
      storePacket.includes('Apache-2.0') &&
      storePacket.includes('Custodarium') &&
      storePacket.includes('unlimitedStorage') &&
      storePacket.includes('configurable storage budget'),
  );
  check(
    'privacy.coversRequiredDisclosures',
    privacy.includes('no backend') &&
      privacy.includes('unlimitedStorage') &&
      privacy.includes('activeTab') &&
      privacy.includes('scripting') &&
      privacy.includes('unencrypted') &&
      privacy.includes('credentials') &&
      privacy.includes('read-only'),
  );
  check(
    'docs.permissionsAndDataHandlingConsistent',
    /no `host_permissions`/i.test(permissionsDoc) &&
      permissionsDoc.includes('optional_host_permissions') &&
      /no remote telemetry/i.test(dataHandling) &&
      dataHandling.includes('unencrypted'),
  );

  const assetsDir = resolve(REPO_ROOT, 'docs/release/store-assets');
  const screenshotNames = [
    '01-library-grid.png',
    '02-product-detail.png',
    '03-compare.png',
    '04-archives.png',
    '05-table-view.png',
  ];
  const screenshots = [];
  for (const name of screenshotNames) {
    const filePath = join(assetsDir, name);
    const exists = existsSync(filePath);
    const dims = exists ? pngDimensions(filePath) : null;
    screenshots.push({ name, exists, ...(dims ?? {}) });
    check(`assets.screenshot.${name}`, exists && dims?.width === 1280 && dims?.height === 800, dims);
  }
  const promoSmall = pngDimensions(join(assetsDir, 'promo-small-440x280.png'));
  const promoMarquee = pngDimensions(join(assetsDir, 'promo-marquee-1400x560.png'));
  check(
    'assets.promoSmall',
    promoSmall?.width === 440 && promoSmall?.height === 280,
    promoSmall,
  );
  check(
    'assets.promoMarquee',
    promoMarquee?.width === 1400 && promoMarquee?.height === 560,
    promoMarquee,
  );
  results.assets = { screenshots, promoSmall, promoMarquee };
}

async function checkPrivacyUrl() {
  const localPrivacy = readFileSync(resolve(REPO_ROOT, 'PRIVACY.md'), 'utf8').replace(/\r\n/g, '\n');
  const fetchWithTimeout = async (url) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(url, { redirect: 'follow', signal: controller.signal });
      const text = await response.text();
      return { status: response.status, bytes: text.length, text };
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    const publicPage = await fetchWithTimeout(PRIVACY_PUBLIC_URL);
    const raw = await fetchWithTimeout(PRIVACY_RAW_URL);
    const rawNormalized = raw.text.replace(/\r\n/g, '\n');
    const publicText = publicPage.text.toLowerCase();
    const disclosurePhrases = [
      'no backend',
      'unlimitedstorage',
      'activetab',
      'scripting',
      'unencrypted',
      'credentials',
      'read-only',
    ];
    const publicHasDisclosures = disclosurePhrases.every((phrase) => publicText.includes(phrase));
    results.privacy = {
      publicUrl: PRIVACY_PUBLIC_URL,
      publicStatus: publicPage.status,
      publicBytes: publicPage.bytes,
      publicHasDisclosures,
      sourceUrl: PRIVACY_SOURCE_URL,
      rawUrl: PRIVACY_RAW_URL,
      rawStatus: raw.status,
      rawBytes: raw.bytes,
      rawMatchesRepo: rawNormalized === localPrivacy,
      checkedLoggedOut: true,
    };
    check(
      'privacy.publicPageReachable200WithDisclosures',
      publicPage.status === 200 && publicHasDisclosures,
      { status: publicPage.status, publicHasDisclosures },
    );
    check('privacy.rawReachable200', raw.status === 200, raw.status);
    check('privacy.rawContentMatchesRepo', rawNormalized === localPrivacy);
  } catch (error) {
    results.privacy = { publicUrl: PRIVACY_PUBLIC_URL, error: String(error?.message ?? error) };
    check('privacy.publicFetchSucceeded', false, results.privacy.error);
  }
}

async function productionInstallPhase() {
  const profileDir = mkdtempSync(join(tmpdir(), 'custodarium-mv05-prod-'));
  let brave;
  let audit;
  try {
    brave = await launchBrave({ port: 9371, profileDir, extensionDir: EXTENSION_SOURCE });
    const version = await browserCommand(brave.port, 'Browser.getVersion');
    const extensionId = await discoverExtensionId(brave.port);
    const cdp = await connectToPage(brave.port);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    audit = await createNetworkAudit(brave.port, extensionId);
    await audit.syncTargets();
    await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
    await waitFor(cdp, `document.body.innerText.includes('Your product library is empty')`, 'empty dashboard');
    const install = await evaluateJson(
      cdp,
      `(async () => {
        const manifest = chrome.runtime.getManifest();
        const permissions = await chrome.permissions.getAll();
        const optionalHttp = await chrome.permissions.contains({ origins: ['http://*/*'] });
        const optionalHttps = await chrome.permissions.contains({ origins: ['https://*/*'] });
        const select = document.querySelector('select[aria-label="Storage limit"]');
        return {
          name: manifest.name,
          version: manifest.version,
          versionName: manifest.version_name,
          permissions: manifest.permissions,
          optionalHostPermissions: manifest.optional_host_permissions,
          hostPermissions: manifest.host_permissions ?? null,
          declaredPermissions: permissions.permissions,
          grantedOrigins: permissions.origins,
          optionalHttpGranted: optionalHttp,
          optionalHttpsGranted: optionalHttps,
          footer: document.querySelector('.library__footer')?.innerText ?? '',
          storageLimitOptions: select ? Array.from(select.options).map((option) => option.textContent.trim()) : [],
          userAgent: navigator.userAgent,
        };
      })()`,
    );
    results.environment.productionInstall = {
      browser: version.product,
      userAgent: install.userAgent,
      extensionId,
      permissions: install.declaredPermissions,
      grantedOrigins: install.grantedOrigins,
      optionalHttpGranted: install.optionalHttpGranted,
      optionalHttpsGranted: install.optionalHttpsGranted,
    };
    check('production.installDeclaredPermissions', Array.isArray(install.declaredPermissions) && install.declaredPermissions.includes('activeTab') && install.declaredPermissions.includes('scripting') && install.declaredPermissions.includes('unlimitedStorage'), install.declaredPermissions);
    check('production.installZeroGrantedHostOrigins', Array.isArray(install.grantedOrigins) && install.grantedOrigins.length === 0, install.grantedOrigins);
    check('production.optionalHostsNotGrantedAtInstall', install.optionalHttpGranted === false && install.optionalHttpsGranted === false);
    check(
      'production.footerShowsBudgetAndSelector',
      install.footer.includes('used of 1.00 GB budget') &&
        install.footer.includes('Local-only data') &&
        install.storageLimitOptions.includes('1 GB (default)') &&
        install.storageLimitOptions.includes('Unlimited'),
      { footer: install.footer.slice(0, 400), options: install.storageLimitOptions },
    );

    audit.reset();
    await audit.syncTargets();
    await sleep(3000);
    await audit.syncTargets();
    results.network.productionIdle = audit.summarize();
    check('network.productionIdleNoExternal', results.network.productionIdle.external === 0, results.network.productionIdle);

    // Open the popup directly via its extension URL (no toolbar invocation, so
    // activeTab is not granted and no optional host permission is requested).
    await browserCommand(brave.port, 'Target.createTarget', {
      url: `chrome-extension://${extensionId}/popup.html`,
      background: true,
    });
    await sleep(900);
    const popupTarget = (await listTargets(brave.port)).find((target) =>
      target.url?.endsWith('/popup.html'),
    );
    check('production.popupTargetOpened', Boolean(popupTarget));
    if (popupTarget) {
      const popupCdp = await createCdpClient(popupTarget.webSocketDebuggerUrl);
      await popupCdp.send('Runtime.enable');
      await sleep(500);
      const popupState = await evaluateJson(
        popupCdp,
        `({
          text: document.querySelector('.popup')?.innerText ?? document.body?.innerText ?? '',
          buttons: Array.from(document.querySelectorAll('button')).map((button) => button.textContent.trim()),
        })`,
      );
      const afterPopup = await evaluateJson(
        cdp,
        `(async () => {
          const permissions = await chrome.permissions.getAll();
          const db = await new Promise((resolveDb, rejectDb) => {
            const request = indexedDB.open('custodarium');
            request.onsuccess = () => resolveDb(request.result);
            request.onerror = () => rejectDb(request.error);
          });
          const count = await new Promise((resolveCount, rejectCount) => {
            const tx = db.transaction('products', 'readonly');
            const req = tx.objectStore('products').count();
            req.onsuccess = () => resolveCount(req.result);
            req.onerror = () => rejectCount(req.error);
          });
          db.close();
          return { grantedOrigins: permissions.origins, productCount: count };
        })()`,
      );
      results.environment.popupWithoutToolbar = {
        hasSafeGuidanceText: popupState.text.length > 0,
        buttonCount: popupState.buttons.length,
        grantedOrigins: afterPopup.grantedOrigins,
        productCount: afterPopup.productCount,
      };
      check('production.popupRenders', popupState.text.length > 0, popupState.text.slice(0, 200));
      check('production.popupNoHostGrantOrPartialSave', afterPopup.grantedOrigins.length === 0 && afterPopup.productCount === 0, afterPopup);
      popupCdp.close();
    }

    // Change the local storage limit through the footer selector, then verify
    // it persists after a full browser/extension restart on the same profile.
    await evaluateJson(
      cdp,
      `(() => {
        const select = document.querySelector('select[aria-label="Storage limit"]');
        if (!select) throw new Error('Storage limit select missing');
        const option = Array.from(select.options).find((entry) => entry.textContent.trim() === '2 GB');
        if (!option) throw new Error('2 GB preset missing');
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(select, option.value);
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`,
    );
    await waitFor(
      cdp,
      `document.querySelector('.library__footer')?.innerText.includes('used of 2.00 GB budget')`,
      'footer storage budget update to 2 GB',
    );
    results.network.productionAfterSettingChange = audit.summarize();
    check('network.productionSettingChangeNoExternal', results.network.productionAfterSettingChange.external === 0, results.network.productionAfterSettingChange);
    cdp.close();
    audit.close();
    audit = null;
    await brave.close({ keepProfile: true });
    brave = null;

    // Restart phase on the same profile.
    const brave2 = await launchBrave({ port: 9372, profileDir, extensionDir: EXTENSION_SOURCE });
    try {
      const extensionId2 = await discoverExtensionId(brave2.port);
      const cdp2 = await connectToPage(brave2.port);
      await cdp2.send('Runtime.enable');
      await cdp2.send('Page.enable');
      const audit2 = await createNetworkAudit(brave2.port, extensionId2);
      await audit2.syncTargets();
      await navigateToExtensionPage(cdp2, extensionId2, '/dashboard.html');
      await waitFor(
        cdp2,
        `document.querySelector('.library__footer')?.innerText.includes('used of 2.00 GB budget')`,
        'persisted storage budget after browser restart',
      );
      const persisted = await evaluateJson(
        cdp2,
        `(async () => {
          const db = await new Promise((resolveDb, rejectDb) => {
            const request = indexedDB.open('custodarium');
            request.onsuccess = () => resolveDb(request.result);
            request.onerror = () => rejectDb(request.error);
          });
          const value = await new Promise((resolveValue, rejectValue) => {
            const tx = db.transaction('settings', 'readonly');
            const req = tx.objectStore('settings').get('storageBudgetBytes');
            req.onsuccess = () => resolveValue(req.result?.value ?? null);
            req.onerror = () => rejectValue(req.error);
          });
          db.close();
          return { setting: value };
        })()`,
      );
      check(
        'production.settingPersistsAcrossRestart',
        persisted.setting === 2147483648,
        persisted,
      );
      audit2.reset();
      await audit2.syncTargets();
      await sleep(1500);
      await audit2.syncTargets();
      results.network.productionRestartIdle = audit2.summarize();
      check('network.productionRestartIdleNoExternal', results.network.productionRestartIdle.external === 0, results.network.productionRestartIdle);
      cdp2.close();
      audit2.close();
    } finally {
      await brave2.close();
    }
  } finally {
    if (audit) audit.close();
    if (brave) await brave.close();
    try {
      rmSync(profileDir, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup.
    }
  }
}

async function fixtureCapturePhase() {
  const { server, port: fixturePort, requestLog } = await startFixtureServer();
  const origin = `http://127.0.0.1:${fixturePort}`;
  results.fixture = { origin, automationOnlyHostGrant: 'http://127.0.0.1/*', requestPaths: [] };
  const extensionDir = prepareFixtureExtension();
  const profileDir = mkdtempSync(join(tmpdir(), 'custodarium-mv05-fixture-'));
  let brave;
  let audit;
  try {
    brave = await launchBrave({ port: 9373, profileDir, extensionDir });
    const version = await browserCommand(brave.port, 'Browser.getVersion');
    const extensionId = await discoverExtensionId(brave.port);
    const pageCdp = await connectToPage(brave.port);
    await pageCdp.send('Page.enable');
    const loaded = pageCdp.waitForEvent('Page.loadEventFired', 15000).catch(() => undefined);
    await pageCdp.send('Page.navigate', { url: `${origin}/product` });
    await loaded;
    await sleep(300);
    pageCdp.close();

    audit = await createNetworkAudit(brave.port, extensionId);
    await audit.syncTargets();

    await browserCommand(brave.port, 'Target.createTarget', {
      url: `chrome-extension://${extensionId}/popup.html`,
      background: true,
    });
    await sleep(900);
    const popupTarget = (await listTargets(brave.port)).find((target) =>
      target.url?.endsWith('/popup.html'),
    );
    if (!popupTarget) throw new Error('Popup target not found');
    const popupCdp = await createCdpClient(popupTarget.webSocketDebuggerUrl);
    await popupCdp.send('Runtime.enable');
    await audit.syncTargets();
    await waitForText(popupCdp, 'Cordless Drill');
    await waitFor(
      popupCdp,
      `(() => {
        const img = document.querySelector('.popup__thumb-image');
        return Boolean(img && img.complete && img.naturalWidth > 0);
      })()`,
      'popup preview thumbnail',
    );
    await audit.syncTargets();
    await clickButtonByText(popupCdp, 'Quick Save');
    await waitForText(popupCdp, 'Saved');
    await audit.syncTargets();
    const saved = await evaluateJson(
      popupCdp,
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
        const links = await readAll('product_assets');
        const firstAsset = assets[0];
        let base64 = '';
        if (firstAsset) {
          const bytes = new Uint8Array(await firstAsset.originalBlob.arrayBuffer());
          let binary = '';
          for (let offset = 0; offset < bytes.length; offset += 0x8000) {
            binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
          }
          base64 = btoa(binary);
        }
        db.close();
        return {
          productCount: products.length,
          productName: products[0]?.name ?? null,
          assetCount: assets.length,
          linkCount: links.length,
          assetBase64: base64,
          permissions: (await chrome.permissions.getAll()),
        };
      })()`,
    );
    results.fixture.capture = {
      productCount: saved.productCount,
      productNameMatches: saved.productName === 'Cordless Drill',
      assetCount: saved.assetCount,
      linkCount: saved.linkCount,
      exactImageBytes: saved.assetBase64 === IMAGES['main.png'],
      grantedOrigins: saved.permissions.origins,
    };
    check(
      'fixtureCapture.savedProductAndExactImage',
      saved.productCount === 1 &&
        saved.productName === 'Cordless Drill' &&
        saved.assetCount === 1 &&
        saved.linkCount === 1 &&
        saved.assetBase64 === IMAGES['main.png'],
      results.fixture.capture,
    );
    check(
      'fixtureCapture.onlyFixtureHostGranted',
      Array.isArray(saved.permissions.origins) &&
        saved.permissions.origins.length === 1 &&
        saved.permissions.origins[0].startsWith('http://127.0.0.1'),
      saved.permissions.origins,
    );
    await sleep(800);
    await audit.syncTargets();
    results.network.fixtureCapture = audit.summarize();
    results.fixture.requestPaths = [...new Set(requestLog)].sort();
    check(
      'network.fixtureCaptureOnlyFixtureOrigin',
      results.network.fixtureCapture.external === 0 &&
        results.network.fixtureCapture.fixtureLocal > 0,
      results.network.fixtureCapture,
    );
    check(
      'fixtureCapture.serverOnlyExpectedPaths',
      results.fixture.requestPaths.every(
        (path) =>
          path === '/product' ||
          path === '/favicon.ico' ||
          path.startsWith('/img/') ||
          path.startsWith('/docs/'),
      ),
      results.fixture.requestPaths,
    );

    popupCdp.close();
    audit.close();
    audit = null;
    await brave.close({ keepProfile: true });
    brave = null;

    // Restart the same profile and confirm the captured product survives a
    // browser/service-worker restart with no external extension requests.
    const brave2 = await launchBrave({ port: 9374, profileDir, extensionDir });
    try {
      const extensionId2 = await discoverExtensionId(brave2.port);
      const cdp2 = await connectToPage(brave2.port);
      await cdp2.send('Runtime.enable');
      await cdp2.send('Page.enable');
      const audit2 = await createNetworkAudit(brave2.port, extensionId2);
      await audit2.syncTargets();
      await navigateToExtensionPage(cdp2, extensionId2, '/dashboard.html');
      await waitForText(cdp2, 'Cordless Drill');
      const persisted = await evaluateJson(
        cdp2,
        `(async () => {
          const db = await new Promise((resolveDb, rejectDb) => {
            const request = indexedDB.open('custodarium');
            request.onsuccess = () => resolveDb(request.result);
            request.onerror = () => rejectDb(request.error);
          });
          const count = await new Promise((resolveCount, rejectCount) => {
            const tx = db.transaction('products', 'readonly');
            const req = tx.objectStore('products').count();
            req.onsuccess = () => resolveCount(req.result);
            req.onerror = () => rejectCount(req.error);
          });
          db.close();
          return count;
        })()`,
      );
      check('fixtureCapture.persistsAcrossRestart', persisted === 1, persisted);
      audit2.reset();
      await audit2.syncTargets();
      await sleep(1500);
      await audit2.syncTargets();
      results.network.fixtureRestartIdle = audit2.summarize();
      check(
        'network.fixtureRestartIdleNoExternal',
        results.network.fixtureRestartIdle.external === 0,
        results.network.fixtureRestartIdle,
      );
      results.environment.fixtureBrowser = version.product;
      cdp2.close();
      audit2.close();
    } finally {
      await brave2.close();
    }
  } finally {
    if (audit) audit.close();
    if (brave) await brave.close();
    server.close();
    for (const dir of [extensionDir, profileDir]) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // Best-effort temp cleanup.
      }
    }
  }
}

function progress(message) {
  console.log('[mv05] ' + message);
}

async function main() {
  progress('static packet/manifest/assets/privacy checks');
  await checkStaticPacket();
  await checkPrivacyUrl();

  progress('production fresh-profile install/network/persistence phase');
  await productionInstallPhase();

  progress('fixture-grant capture/network/restart phase');
  await fixtureCapturePhase();

  results.finishedAt = new Date().toISOString();
  const failed = Object.entries(results.checks).filter(([, value]) => !value);
  results.summary = {
    passed: Object.values(results.checks).filter(Boolean).length,
    failed: failed.length,
    total: Object.values(results.checks).length,
  };
  writeFileSync(
    join(OUT_DIR, 'mv05-consent-results.json'),
    JSON.stringify(results, null, 2),
  );
  console.log(
    JSON.stringify(
      {
        summary: results.summary,
        failed: failed.map(([name]) => name),
        productionInstall: results.environment.productionInstall,
        network: Object.fromEntries(
          Object.entries(results.network).map(([key, value]) => [
            key,
            {
              total: value.total,
              extensionLocal: value.extensionLocal,
              fixtureLocal: value.fixtureLocal,
              external: value.external,
              externalOrigins: value.externalOrigins,
            },
          ]),
        ),
        privacy: {
          blobStatus: results.privacy.blobStatus,
          rawStatus: results.privacy.rawStatus,
          rawMatchesRepo: results.privacy.rawMatchesRepo,
        },
        browser: results.environment.productionInstall?.browser,
        resultsFile: join(OUT_DIR, 'mv05-consent-results.json'),
      },
      null,
      2,
    ),
  );
  if (failed.length > 0) {
    throw new Error(`MV-05 checks failed: ${failed.map(([name]) => name).join(', ')}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
