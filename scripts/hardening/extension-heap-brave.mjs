/**
 * Isolated extension-target heap and extension-renderer process measurement.
 *
 * Launches the production extension in a fresh temporary profile, measures the
 * MV3 service worker target and popup/dashboard extension pages via CDP
 * Runtime.getHeapUsage/Performance metrics, and measures only the Chromium
 * renderer process carrying the extension (--extension-process) via PowerShell.
 * Also verifies the service worker suspends after closing the extension page
 * and records any remaining extension-process memory.
 *
 * Requires Brave (or an unbranded Chromium via CHROME_PATH with --browser chrome);
 * run after: npm run build:brave (or npm run build for --browser chrome)
 *   node scripts/hardening/extension-heap-brave.mjs
 *   CHROME_PATH=<chromium exe> node scripts/hardening/extension-heap-brave.mjs --browser chrome
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import os, { tmpdir } from 'node:os';
import {
  BRAVE_PATH,
  CHROME_PATH,
  browserCommand,
  createCdpClient,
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
const browser = argValue('--browser', 'brave');
const browserPath = browser === 'chrome' ? CHROME_PATH : BRAVE_PATH;
const extensionDir =
  browser === 'chrome' ? resolve('dist/chrome-mv3') : resolve('dist/brave-mv3');
const processName = basename(browserPath);

const OUT_DIR = join(tmpdir(), 'custodarium-hardening-e2e');
mkdirSync(OUT_DIR, { recursive: true });
const SAMPLE_ARCHIVE = fileURLToPath(
  new URL('../../tests/fixtures/archive/sample-library.custodarium', import.meta.url),
);

const MB = 1024 * 1024;
const round2 = (value) => Math.round(value * 100) / 100;
const toMb = (bytes) => round2(bytes / MB);

async function waitFor(cdp, expression, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await evaluateJson(cdp, `Boolean(${expression})`).catch(() => false);
    if (last) return;
    await sleep(120);
  }
  const body = await evaluateJson(cdp, 'document.body.innerText.slice(0, 1200)').catch(() => '');
  throw new Error(`Timed out waiting for ${label}. Last=${last}. Body=${body}`);
}

function extensionProcesses(profileDir) {
  const safeProfile = profileDir.replace(/'/g, "''");
  const script = `
$profile = '${safeProfile}';
$rows = @(Get-CimInstance Win32_Process -Filter "Name='${processName}'" | Where-Object {
  $_.CommandLine -like "*$profile*" -and
  $_.CommandLine -match '--type=renderer' -and
  $_.CommandLine -like '*--extension-process*'
});
$result = @(foreach ($row in $rows) {
  $proc = Get-Process -Id $row.ProcessId -ErrorAction SilentlyContinue;
  if ($proc) {
    [pscustomobject]@{
      pid = [int]$row.ProcessId;
      workingSetMb = [Math]::Round($proc.WorkingSet64 / 1MB, 2);
      privateMemoryMb = [Math]::Round($proc.PrivateMemorySize64 / 1MB, 2);
    }
  }
});
$result | ConvertTo-Json -Compress -Depth 4
`.trim();
  const output = execFileSync(
    'powershell',
    ['-NoProfile', '-Command', script],
    { encoding: 'utf8', timeout: 20000 },
  ).trim();
  if (!output) return [];
  const parsed = JSON.parse(output);
  return Array.isArray(parsed) ? parsed : [parsed];
}

async function readPageMetrics(cdp) {
  const heap = await cdp.send('Runtime.getHeapUsage');
  let performance = null;
  try {
    await cdp.send('Performance.enable');
    const metrics = (await cdp.send('Performance.getMetrics')).metrics;
    const byName = Object.fromEntries(metrics.map((metric) => [metric.name, metric.value]));
    performance = {
      jsHeapUsedMb: toMb(byName.JSHeapUsedSize ?? 0),
      jsHeapTotalMb: toMb(byName.JSHeapTotalSize ?? 0),
      nodes: byName.Nodes ?? null,
      documents: byName.Documents ?? null,
      frames: byName.Frames ?? null,
      layoutCount: byName.LayoutCount ?? null,
    };
  } catch {
    // Service worker targets may not expose the Performance domain.
  }
  return {
    heap: {
      usedMb: toMb(heap.usedSize),
      totalMb: toMb(heap.totalSize),
      embedderHeapUsedMb: toMb(heap.embedderHeapUsedSize),
      backingStorageMb: toMb(heap.backingStorageSize),
    },
    performance,
  };
}

function processSummary(processes) {
  return {
    processCount: processes.length,
    workingSetMb: round2(processes.reduce((sum, proc) => sum + proc.workingSetMb, 0)),
    privateMemoryMb: round2(
      processes.reduce((sum, proc) => sum + proc.privateMemoryMb, 0),
    ),
    processes,
  };
}

async function sampleProcesses(profileDir) {
  const processes = extensionProcesses(profileDir);
  return processSummary(processes);
}

async function setArchiveInputFile(cdp, filePath) {
  await cdp.send('DOM.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await cdp.send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: '.modal--archive input[type="file"]',
  });
  if (!nodeId) throw new Error('Archive file input not found');
  await cdp.send('DOM.setFileInputFiles', { nodeId, files: [filePath] });
  await sleep(200);
}

async function clickArchiveButton(cdp, text) {
  await evaluateJson(
    cdp,
    `(() => {
      const modal = document.querySelector('.modal--archive');
      const button = Array.from(modal.querySelectorAll('button')).find(
        (entry) => entry.textContent.trim() === ${JSON.stringify(text)}
      );
      if (!button) throw new Error('Archive button missing: ' + ${JSON.stringify(text)});
      if (button.disabled) throw new Error('Archive button disabled: ' + ${JSON.stringify(text)});
      button.click();
      return true;
    })()`,
  );
}

async function extensionTargets(port) {
  const result = await browserCommand(port, 'Target.getTargets');
  return result.targetInfos
    .filter((info) => info.url.startsWith('chrome-extension://'))
    .map((info) => ({ type: info.type, url: info.url }));
}

async function main() {
  const browserHandle = await launchBrave({
    port: 9392,
    headless: false,
    browserPath,
    extensionDir,
    extraArgs: ['--window-position=-32000,-32000', '--window-size=1280,800'],
  });
  const results = {
    generatedAt: new Date().toISOString(),
    environment: {
      platform: `${os.platform()} ${os.release()}`,
      arch: process.arch,
      node: process.version,
      browserPath,
      extensionDir,
      headless: false,
      window: '1280x800 positioned offscreen',
    },
    states: {},
  };
  const errors = [];
  try {
    const version = await browserCommand(browserHandle.port, 'Browser.getVersion');
    results.environment.browser = version.product;
    results.environment.userAgent = version.userAgent;
    const extensionId = await discoverExtensionId(browserHandle.port);
    results.environment.extensionId = extensionId;

    // 1. Service worker target immediately after startup.
    await sleep(400);
    const targets = await extensionTargets(browserHandle.port);
    const workerTarget = targets.find(
      (target) => target.type === 'service_worker' && target.url.endsWith('/background.js'),
    );
    if (workerTarget) {
      const list = await (await fetch(`http://127.0.0.1:${browserHandle.port}/json/list`)).json();
      const rawTarget = list.find(
        (entry) =>
          entry.type === 'service_worker' && entry.url.endsWith('/background.js'),
      );
      if (rawTarget?.webSocketDebuggerUrl) {
        const workerCdp = await createCdpClient(rawTarget.webSocketDebuggerUrl);
        try {
          await workerCdp.send('Runtime.enable');
          const metrics = await readPageMetrics(workerCdp);
          results.states.serviceWorker = {
            target: workerTarget,
            ...metrics,
            extensionProcess: await sampleProcesses(browserHandle.profileDir),
          };
        } finally {
          workerCdp.close();
        }
      }
    }

    // 2. Popup page (fresh/empty profile).
    const pageList = await (
      await fetch(`http://127.0.0.1:${browserHandle.port}/json/list`)
    ).json();
    const initialPage = pageList.find((target) => target.type === 'page');
    if (!initialPage) throw new Error('No initial page target found');
    const cdp = await createCdpClient(initialPage.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Log.enable');
    cdp.on('Runtime.exceptionThrown', (params) => {
      errors.push(params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text ?? 'exception');
    });
    cdp.on('Log.entryAdded', (params) => {
      if (params.entry.level === 'error') errors.push(params.entry.text);
    });

    await navigateToExtensionPage(cdp, extensionId, '/popup.html');
    await waitFor(cdp, `document.body.innerText.includes('Custodarium')`, 'popup page');
    await sleep(400);
    results.states.popupEmpty = {
      url: 'popup.html',
      ...(await readPageMetrics(cdp)),
      extensionProcess: await sampleProcesses(browserHandle.profileDir),
    };

    // 3. Dashboard with an empty library.
    await navigateToExtensionPage(cdp, extensionId, '/dashboard.html');
    await waitFor(
      cdp,
      `document.body.innerText.includes('Your product library is empty')`,
      'empty dashboard',
    );
    await sleep(500);
    results.states.dashboardEmpty = {
      url: 'dashboard.html',
      ...(await readPageMetrics(cdp)),
      extensionProcess: await sampleProcesses(browserHandle.profileDir),
    };

    // 4. Dashboard after importing the synthetic 2-product sample archive
    //    (populated UI state with product cards/metadata).
    await evaluateJson(
      cdp,
      `document.querySelector('.library__archive-button').click()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('.modal--archive'))`, 'archive modal');
    await setArchiveInputFile(cdp, SAMPLE_ARCHIVE);
    await waitFor(
      cdp,
      `(() => {
        const input = document.querySelector('.modal--archive input[type="file"]');
        const button = Array.from(document.querySelectorAll('.modal--archive button')).find(
          (entry) => entry.textContent.trim() === 'Import archive'
        );
        return Boolean(input?.files?.length === 1 && button && !button.disabled);
      })()`,
      'sample archive selected',
    );
    await clickArchiveButton(cdp, 'Import archive');
    await waitFor(
      cdp,
      `document.querySelector('[aria-labelledby="archive-import-heading"] .archive-result')?.textContent.includes('Merged archive: 2 products added') ?? false`,
      'sample archive imported',
    );
    await waitFor(
      cdp,
      `(() => {
        const button = Array.from(document.querySelectorAll('.modal--archive button')).find(
          (entry) => entry.textContent.trim() === 'Close'
        );
        return Boolean(button && !button.disabled);
      })()`,
      'archive close enabled',
    );
    await clickArchiveButton(cdp, 'Close');
    await waitFor(cdp, `!document.querySelector('.modal--archive')`, 'archive modal closed');
    await waitFor(
      cdp,
      `Array.from(document.querySelectorAll('.product-card')).length === 2`,
      'populated dashboard cards',
    );
    await sleep(500);
    results.states.dashboardSampleLibrary = {
      url: 'dashboard.html',
      note: 'Synthetic 2-product sample archive imported through the Archives dialog.',
      ...(await readPageMetrics(cdp)),
      extensionProcess: await sampleProcesses(browserHandle.profileDir),
    };

    // 5. Open a clean about:blank tab, close the extension tab and wait for
    //    MV3 worker suspension; measure whether the extension renderer process
    //    itself is torn down or remains resident.
    const suspensionStarted = Date.now();
    await browserCommand(browserHandle.port, 'Target.createTarget', {
      url: 'about:blank',
    });
    await browserCommand(browserHandle.port, 'Target.closeTarget', {
      targetId: initialPage.id,
    });
    cdp.close();
    let remainingTargets = [];
    while (Date.now() - suspensionStarted < 60000) {
      remainingTargets = await extensionTargets(browserHandle.port);
      if (remainingTargets.length === 0) break;
      await sleep(1000);
    }
    await sleep(3000);
    results.states.idleSuspended = {
      suspendedMs:
        remainingTargets.length === 0 ? Date.now() - suspensionStarted : null,
      remainingExtensionTargets: remainingTargets,
      ...(await sampleProcesses(browserHandle.profileDir)),
      extensionTargets: await extensionTargets(browserHandle.port),
    };

    results.pageErrors = errors;
    const pageStates = [
      results.states.popupEmpty,
      results.states.dashboardEmpty,
      results.states.dashboardSampleLibrary,
    ].filter(Boolean);
    const maxPageHeapUsedMb = Math.max(
      results.states.serviceWorker?.heap.usedMb ?? 0,
      ...pageStates.map((state) => state.heap.usedMb),
    );
    const maxProcessWorkingSetMb = Math.max(
      ...pageStates.map((state) => state.extensionProcess.workingSetMb),
    );
    const maxProcessPrivateMemoryMb = Math.max(
      ...pageStates.map((state) => state.extensionProcess.privateMemoryMb),
    );
    results.summary = {
      serviceWorkerTargetFound: Boolean(results.states.serviceWorker),
      maxTargetHeapUsedMb: maxPageHeapUsedMb,
      maxExtensionProcessWorkingSetMb: maxProcessWorkingSetMb,
      maxExtensionProcessPrivateMemoryMb: maxProcessPrivateMemoryMb,
      suspendedMs: results.states.idleSuspended.suspendedMs,
      remainingExtensionTargetsAfterSuspension:
        results.states.idleSuspended.remainingExtensionTargets.length,
      extensionProcessAfterSuspension: results.states.idleSuspended.processes,
    };
    results.checks = {
      serviceWorkerTargetFound: results.summary.serviceWorkerTargetFound,
      extensionProcessObservedInEveryActiveState: pageStates.every(
        (state) => state.extensionProcess.processCount >= 1,
      ),
      targetHeapsBoundedUnder20Mb: maxPageHeapUsedMb < 20,
      extensionProcessPrivateMemoryUnder150Mb: maxProcessPrivateMemoryMb < 150,
      extensionProcessWorkingSetUnder300Mb: maxProcessWorkingSetMb < 300,
      workerSuspendedAfterPageClose:
        results.states.idleSuspended.suspendedMs !== null &&
        results.states.idleSuspended.remainingExtensionTargets.length === 0,
      noPageErrors: errors.length === 0,
    };
    results.passed = Object.values(results.checks).every(Boolean);
    writeFileSync(
      join(OUT_DIR, `extension-heap-${browser}-results.json`),
      JSON.stringify(results, null, 2),
    );
    console.log(JSON.stringify(results, null, 2));
    if (!results.passed) {
      const failed = Object.entries(results.checks).filter(([, value]) => !value);
      throw new Error(`Extension heap checks failed: ${failed.map(([key]) => key).join(', ')}`);
    }
  } finally {
    await browserHandle.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
