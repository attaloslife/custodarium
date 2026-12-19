import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import {
  browserCommand,
  connectToPage,
  discoverExtensionId,
  evaluateJson,
  launchBrave,
  navigateToExtensionPage,
  sleep,
} from './lib/cdp.mjs';
import { openFeasibilityPage } from './lib/feasibility-page.mjs';

const OUT_DIR = resolve(
  process.argv[2] ?? join(process.env.TEMP ?? '.', 'custodarium-feasibility-results'),
);
mkdirSync(OUT_DIR, { recursive: true });

const PROBE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Custodarium Permission Probe</title>
  </head>
  <body>
    <p id="probe">probe</p>
    <script type="module" src="./probe.js"></script>
  </body>
</html>
`;

const PROBE_JS = `
window.__probe = {
  async fetchUrl(url) {
    try {
      const response = await fetch(url);
      const body = await response.text();
      return { ok: response.ok, status: response.status, body };
    } catch (error) {
      return { error: error.name + ': ' + error.message };
    }
  },
  async injectFixture(urlPattern) {
    try {
      const tabs = await chrome.tabs.query({ url: urlPattern });
      if (tabs.length === 0) return { error: 'No matching fixture tab found' };
      const results = await chrome.scripting.executeScript({
        target: { tabId: tabs[0].id },
        func: () => ({
          title: document.title,
          probe: document.getElementById('probe')?.textContent ?? null,
        }),
      });
      return { tabId: tabs[0].id, results: results.map((entry) => entry.result) };
    } catch (error) {
      return { error: error.name + ': ' + error.message };
    }
  },
};
`;

const BACKGROUND_JS = `// Probe worker: registers no listeners. It exists so automation can discover the extension ID.\n`;

function createProbeExtension(name, manifest) {
  const root = mkdtempSync(join(tmpdir(), `custodarium-${name}-`));
  writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest, null, 2));
  writeFileSync(join(root, 'probe.html'), PROBE_HTML);
  writeFileSync(join(root, 'probe.js'), PROBE_JS);
  writeFileSync(join(root, 'background.js'), BACKGROUND_JS);
  return root;
}

function startFixtureServer() {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/no-cors') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ ok: true, kind: 'no-cors' }));
      return;
    }
    if (url.pathname === '/cors') {
      response.writeHead(200, {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
      });
      response.end(JSON.stringify({ ok: true, kind: 'cors' }));
      return;
    }
    if (url.pathname === '/fixture') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(
        '<!doctype html><html><head><title>Fixture Page</title></head><body><div id="probe">fixture-read-ok</div></body></html>',
      );
      return;
    }
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('not found');
  });
  return new Promise((resolveServer) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolveServer({ server, port: address.port });
    });
  });
}

async function main() {
  const { server, port: fixturePort } = await startFixtureServer();
  const base = `http://127.0.0.1:${fixturePort}`;
  const results = { fixtureOrigin: base };
  const probeDirs = [];

  try {
    // 1. Main foundation extension: strict CSP should block external fetches.
    const mainRun = await launchBrave({ port: 9344 });
    try {
      const extensionId = await discoverExtensionId(mainRun.port);
      const cdp = await connectToPage(mainRun.port);
      await openFeasibilityPage(cdp, extensionId, navigateToExtensionPage, evaluateJson);
      results.foundationExtension = {
        fetchNoCors: await evaluateJson(
          cdp,
          `fetch(${JSON.stringify(`${base}/no-cors`)}).then(r => r.text()).then(body => ({ ok: true, body })).catch(error => ({ blocked: true, error: error.name + ': ' + error.message }))`,
        ),
        fetchCorsAllowed: await evaluateJson(
          cdp,
          `fetch(${JSON.stringify(`${base}/cors`)}).then(r => r.text()).then(body => ({ ok: true, body })).catch(error => ({ blocked: true, error: error.name + ': ' + error.message }))`,
        ),
      };
      cdp.close();
    } finally {
      await mainRun.close();
    }

    // 2. Probe extension without host permissions: CORS applies.
    const noPermissionDir = createProbeExtension('probe-none', {
      manifest_version: 3,
      name: 'Custodarium Probe (no permissions)',
      version: '0.0.1',
      background: { service_worker: 'background.js' },
    });
    probeDirs.push(noPermissionDir);
    const noPermissionRun = await launchBrave({
      port: 9345,
      extensionDir: noPermissionDir,
    });
    try {
      const extensionId = await discoverExtensionId(noPermissionRun.port);
      const cdp = await connectToPage(noPermissionRun.port);
      await navigateToExtensionPage(cdp, extensionId, '/probe.html');
      results.probeWithoutHostPermission = {
        fetchNoCors: await evaluateJson(
          cdp,
          `window.__probe.fetchUrl(${JSON.stringify(`${base}/no-cors`)})`,
        ),
        fetchCorsAllowed: await evaluateJson(
          cdp,
          `window.__probe.fetchUrl(${JSON.stringify(`${base}/cors`)})`,
        ),
      };
      cdp.close();
    } finally {
      await noPermissionRun.close();
    }

    // 3. Probe extension with host permission + scripting: fetch bypasses CORS, injection works.
    const hostPermissionDir = createProbeExtension('probe-host', {
      manifest_version: 3,
      name: 'Custodarium Probe (host permission)',
      version: '0.0.1',
      permissions: ['scripting'],
      host_permissions: ['http://127.0.0.1/*'],
      background: { service_worker: 'background.js' },
    });
    probeDirs.push(hostPermissionDir);
    const hostPermissionRun = await launchBrave({
      port: 9346,
      extensionDir: hostPermissionDir,
    });
    try {
      const extensionId = await discoverExtensionId(hostPermissionRun.port);
      const cdp = await connectToPage(hostPermissionRun.port);
      await navigateToExtensionPage(cdp, extensionId, '/probe.html');
      const fixtureTarget = await browserCommand(hostPermissionRun.port, 'Target.createTarget', {
        url: `${base}/fixture`,
      });
      await sleep(600);
      results.probeWithHostPermission = {
        fixtureTargetId: fixtureTarget.targetId,
        fetchNoCors: await evaluateJson(
          cdp,
          `window.__probe.fetchUrl(${JSON.stringify(`${base}/no-cors`)})`,
        ),
        scriptInjection: await evaluateJson(
          cdp,
          `window.__probe.injectFixture(${JSON.stringify(`${base}/*`)})`,
        ),
      };
      cdp.close();
    } finally {
      await hostPermissionRun.close();
    }

    writeFileSync(join(OUT_DIR, 'permissions-results.json'), JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results, null, 2));
  } finally {
    server.close();
    for (const dir of probeDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
