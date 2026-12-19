import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  connectToPage,
  connectToWebSocket,
  discoverExtensionId,
  evaluateJson,
  getJson,
  launchBrave,
  navigateToExtensionPage,
  sleep,
} from './lib/cdp.mjs';
import { openFeasibilityPage } from './lib/feasibility-page.mjs';

const OUT_DIR = resolve(
  process.argv[2] ?? join(process.env.TEMP ?? '.', 'custodarium-feasibility-results'),
);
mkdirSync(OUT_DIR, { recursive: true });

function measureIdle(rootPid, seconds = 10) {
  const output = execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      resolve('scripts/feasibility/measure-idle.ps1'),
      '-RootPid',
      String(rootPid),
      '-Seconds',
      String(seconds),
    ],
    { encoding: 'utf8', timeout: (seconds + 30) * 1000 },
  );
  return JSON.parse(output);
}

async function observeWorkerLifecycle(port, extensionId, sendWake) {
  const version = await getJson(port, '/json/version');
  const ws = await connectToWebSocket(version.webSocketDebuggerUrl);
  let nextId = 1;
  const pending = new Map();
  const events = [];
  let serviceWorkerUrl = null;

  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message.result);
      pending.delete(message.id);
      return;
    }
    if (
      message.method === 'Target.targetCreated' ||
      message.method === 'Target.targetDestroyed' ||
      message.method === 'Target.targetInfoChanged'
    ) {
      const info =
        message.method === 'Target.targetDestroyed'
          ? { targetId: message.params.targetId }
          : message.params.targetInfo;
      const url =
        message.method === 'Target.targetInfoChanged'
          ? info.url
          : message.method === 'Target.targetCreated'
            ? info.url
            : undefined;
      if (
        message.method === 'Target.targetCreated' &&
        info.type === 'service_worker' &&
        info.url.startsWith(`chrome-extension://${extensionId}/`)
      ) {
        serviceWorkerUrl = info.url;
        events.push({ type: 'created', at: Date.now(), url: info.url });
      } else if (
        message.method === 'Target.targetDestroyed' &&
        serviceWorkerUrl &&
        message.params.targetId === serviceWorkerUrl.targetId
      ) {
        events.push({ type: 'destroyed', at: Date.now() });
      } else if (message.method === 'Target.targetDestroyed') {
        events.push({ type: 'destroyed', at: Date.now(), targetId: message.params.targetId });
      }
    }
  });

  function send(method, params = {}) {
    const id = nextId;
    nextId += 1;
    return new Promise((resolveSend) => {
      pending.set(id, resolveSend);
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  await send('Target.setDiscoverTargets', { discover: true });
  const snapshot = await send('Target.getTargets');
  const existingWorker = snapshot.targetInfos.find(
    (info) =>
      info.type === 'service_worker' &&
      info.url.startsWith(`chrome-extension://${extensionId}/`),
  );
  let firstWorkerTargetId = existingWorker?.targetId ?? null;
  if (existingWorker) {
    serviceWorkerUrl = { targetId: existingWorker.targetId, url: existingWorker.url };
    events.push({ type: 'existing', at: Date.now(), url: existingWorker.url });
  }

  // Wait for the initial startup worker (if any) to suspend.
  let waitedForInitialSuspendMs = null;
  if (firstWorkerTargetId) {
    const initialStart = Date.now() - 2000;
    const deadline = initialStart + 75_000;
    while (Date.now() < deadline) {
      if (events.some((entry) => entry.type === 'destroyed')) {
        waitedForInitialSuspendMs = Date.now() - initialStart;
        break;
      }
      await sleep(250);
    }
  }

  // Wake the worker via a runtime message from the extension page.
  const eventsBeforeWake = events.length;
  await sendWake();
  const wakeAt = Date.now();
  serviceWorkerUrl = null;
  let wakeCreated = false;
  let wakeDestroyed = false;
  const deadline = Date.now() + 75_000;
  while (Date.now() < deadline) {
    for (const entry of events.slice(eventsBeforeWake)) {
      if (entry.type === 'created') wakeCreated = true;
      if (entry.type === 'destroyed' && wakeCreated) wakeDestroyed = true;
    }
    if (wakeCreated && wakeDestroyed) break;
    await sleep(250);
  }
  const wakeEvents = events.slice(eventsBeforeWake);
  ws.close();
  const createdEntry = wakeEvents.find((entry) => entry.type === 'created');
  const destroyedEntry = wakeEvents.find(
    (entry, index) => entry.type === 'destroyed' && wakeEvents.slice(0, index).some((e) => e.type === 'created'),
  );

  return {
    initialWorkerObserved: Boolean(existingWorker),
    waitedForInitialSuspendMs,
    wake: {
      sentAt: wakeAt,
      workerCreated: wakeCreated,
      workerDestroyed: wakeDestroyed,
      createdUrl: createdEntry?.url ?? null,
      timeToDestroyMs:
        createdEntry && destroyedEntry ? destroyedEntry.at - createdEntry.at : null,
    },
    eventCount: events.length,
  };
}

async function main() {
  const results = {};

  const extensionRun = await launchBrave({ port: 9347 });
  try {
    const extensionId = await discoverExtensionId(extensionRun.port);
    const cdp = await connectToPage(extensionRun.port);
    await openFeasibilityPage(cdp, extensionId, navigateToExtensionPage, evaluateJson);

    results.workerLifecycle = await observeWorkerLifecycle(
      extensionRun.port,
      extensionId,
      async () => {
        const sendResult = await evaluateJson(
          cdp,
          `new Promise((resolve) => {
            try {
              chrome.runtime.sendMessage({ type: 'feasibility-wake' }, () => {
                resolve({ lastError: chrome.runtime.lastError?.message ?? null });
              });
            } catch (error) {
              resolve({ error: String(error) });
            }
          })`,
        );
        results.wakeMessageResult = sendResult;
      },
    );

    // Close the lab page so only the idle extension state remains.
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await sleep(1000);
    const idleTargets = await getJson(extensionRun.port, '/json/list');
    results.idleExtensionTargets = idleTargets
      .map((target) => ({ type: target.type, url: target.url }))
      .filter((target) => target.url?.startsWith('chrome-extension://'));
    cdp.close();
    await sleep(300);

    results.extensionIdle = measureIdle(extensionRun.child.pid, 10);
  } finally {
    await extensionRun.close();
  }

  const baselineRun = await launchBrave({ port: 9348, extensionDir: null });
  try {
    await sleep(35_000);
    results.baselineIdle = measureIdle(baselineRun.child.pid, 10);
  } finally {
    await baselineRun.close();
  }

  results.delta = {
    cpuPercentOfOneCore:
      Math.round(
        (results.extensionIdle.cpuPercentOfOneCore -
          results.baselineIdle.cpuPercentOfOneCore) *
          1000,
      ) / 1000,
    workingSetMb:
      Math.round(
        (results.extensionIdle.workingSetMb - results.baselineIdle.workingSetMb) * 10,
      ) / 10,
    establishedConnections:
      results.extensionIdle.establishedNetworkConnections -
      results.baselineIdle.establishedNetworkConnections,
  };

  writeFileSync(join(OUT_DIR, 'idle-worker-results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
