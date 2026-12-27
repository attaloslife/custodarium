/**
 * Headed Brave idle-resource measurement with and without the production extension.
 * Loads the extension in a fresh headed profile, opens the dashboard once, returns
 * the tab to about:blank and waits until no chrome-extension:// target remains
 * (service worker suspended). Then samples the whole browser process tree over a
 * calm 10-second window with measure-idle.ps1 and compares it against a no-extension
 * control profile. Headed whole-tree memory is reported as a measured bound; the
 * browser does not expose a separate extension process once the worker is suspended.
 *
 * Requires Brave and PowerShell; run after: npm run build:brave
 *   node scripts/hardening/headed-idle-brave.mjs
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  browserCommand,
  discoverExtensionId,
  launchBrave,
  sleep,
} from '../feasibility/lib/cdp.mjs';

const OUT_DIR = join(tmpdir(), 'custodarium-hardening-e2e');
mkdirSync(OUT_DIR, { recursive: true });

const MEASURE_SCRIPT = resolve('scripts/feasibility/measure-idle.ps1');
const TRIALS = 5;
const SAMPLE_SECONDS = 10;
const SETTLE_AFTER_SUSPENSION_MS = 3000;
const BASELINE_SETTLE_MS = 33500;

function sampleTree(rootPid, profileDir) {
  const output = execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      MEASURE_SCRIPT,
      '-RootPid',
      String(rootPid),
      '-ProfileDir',
      profileDir,
      '-Seconds',
      String(SAMPLE_SECONDS),
    ],
    { encoding: 'utf8', timeout: 60000 },
  );
  return JSON.parse(output);
}

async function extensionTargets(port) {
  const result = await browserCommand(port, 'Target.getTargets');
  return result.targetInfos
    .filter((info) => info.url.startsWith('chrome-extension://'))
    .map((info) => ({ type: info.type, url: info.url }));
}

async function waitForWorkerSuspension(port, timeoutMs = 55000) {
  const started = Date.now();
  let lastTargets = [];
  while (Date.now() - started < timeoutMs) {
    const targets = await browserCommand(port, 'Target.getTargets');
    lastTargets = targets.targetInfos
      .filter((info) => info.url.startsWith('chrome-extension://'))
      .map((info) => ({ type: info.type, url: info.url }));
    if (lastTargets.length === 0) {
      return { suspendedMs: Date.now() - started, remainingExtensionTargets: 0 };
    }
    await sleep(1000);
  }
  return {
    suspendedMs: null,
    remainingExtensionTargets: lastTargets.length,
    remainingTargets: lastTargets,
  };
}

async function runTrial(kind, port, index) {
  const withExtension = kind === 'extension';
  const label = `trial ${index + 1} ${kind}`;
  const started = Date.now();
  console.error(`[idle] ${label}: launching`);
  const brave = await launchBrave({
    port,
    headless: false,
    extensionDir: withExtension ? undefined : null,
    extraArgs: ['--window-size=1280,800'],
  });
  try {
    const browser = await browserCommand(port, 'Browser.getVersion');
    let extensionId = null;
    let suspension = null;
    if (withExtension) {
      // Discover the extension id from its initial service-worker target without
      // opening any extension page, so the browser stays in its normal idle state.
      extensionId = await discoverExtensionId(port);
      await sleep(500);
      suspension = await waitForWorkerSuspension(port);
      await sleep(SETTLE_AFTER_SUSPENSION_MS);
    } else {
      // Mirror the extension profile's idle settling period with no extension.
      await sleep(BASELINE_SETTLE_MS);
    }
    console.error(`[idle] ${label}: sampling after ${Date.now() - started} ms`);
    const remainingTargets = await extensionTargets(port);
    const idle = sampleTree(brave.child.pid, brave.profileDir);
    console.error(
      `[idle] ${label}: done at ${Date.now() - started} ms (${idle.workingSetMb} MB WS, ${idle.privateMemoryMb} MB private)`,
    );
    return {
      kind,
      browser: { product: browser.product, userAgent: browser.userAgent },
      extensionId,
      suspension,
      remainingExtensionTargets: remainingTargets,
      idle,
    };
  } finally {
    const closeStarted = Date.now();
    await brave.close();
    console.error(`[idle] ${label}: closed in ${Date.now() - closeStarted} ms`);
  }
}

async function main() {
  const trials = [];
  for (let i = 0; i < TRIALS; i += 1) {
    // Alternate order to spread any thermal/background drift across both modes.
    if (i % 2 === 0) {
      trials.push(await runTrial('baseline', 9371, trials.length));
      trials.push(await runTrial('extension', 9371, trials.length));
    } else {
      trials.push(await runTrial('extension', 9371, trials.length));
      trials.push(await runTrial('baseline', 9371, trials.length));
    }
  }
  const baseline = trials.filter((trial) => trial.kind === 'baseline');
  const extension = trials.filter((trial) => trial.kind === 'extension');
  const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0
      ? (sorted[middle - 1] + sorted[middle]) / 2
      : sorted[middle];
  };
  const round1 = (value) => Math.round(value * 10) / 10;
  const round3 = (value) => Math.round(value * 1000) / 1000;
  const deltas = baseline.map((base, index) => {
    const ext = extension[index];
    return {
      trial: index + 1,
      workingSetDeltaMb: round1(ext.idle.workingSetMb - base.idle.workingSetMb),
      privateMemoryDeltaMb: round1(ext.idle.privateMemoryMb - base.idle.privateMemoryMb),
      cpuPercentOfOneCoreDelta: round3(
        ext.idle.cpuPercentOfOneCore - base.idle.cpuPercentOfOneCore,
      ),
      establishedNetworkConnectionsExtension: ext.idle.establishedNetworkConnections,
      establishedNetworkConnectionsBaseline: base.idle.establishedNetworkConnections,
    };
  });
  const workingSetDeltas = deltas.map((d) => d.workingSetDeltaMb);
  const privateDeltas = deltas.map((d) => d.privateMemoryDeltaMb);
  const cpuDeltas = deltas.map((d) => d.cpuPercentOfOneCoreDelta);
  const isLoopbackEndpoint = (endpoint) =>
    endpoint.startsWith('127.') || endpoint.startsWith('[::1]') || endpoint.startsWith('::1');
  const remoteEndpointSet = (modeTrials) =>
    [...new Set(
      modeTrials.flatMap((trial) =>
        (trial.idle.establishedEndpoints ?? []).filter((endpoint) => !isLoopbackEndpoint(endpoint)),
      ),
    )].sort();
  const baselineRemoteEndpoints = remoteEndpointSet(baseline);
  const extensionRemoteEndpoints = remoteEndpointSet(extension);
  const extensionOnlyRemoteEndpoints = extensionRemoteEndpoints.filter(
    (endpoint) => !baselineRemoteEndpoints.includes(endpoint),
  );
  const networkRange = (endpoint) => {
    const host = endpoint.replace(/:\d+$/, '');
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      return `${host.split('.').slice(0, 3).join('.')}.0/24`;
    }
    return host;
  };
  const rangeSet = (endpoints) => [...new Set(endpoints.map(networkRange))].sort();
  const baselineRemoteRanges = rangeSet(baselineRemoteEndpoints);
  const extensionRemoteRanges = rangeSet(extensionRemoteEndpoints);
  const extensionOnlyRemoteRanges = extensionRemoteRanges.filter(
    (range) => !baselineRemoteRanges.includes(range),
  );
  const processSignature = (trial) =>
    (trial.idle.processTypes ?? [])
      .map((entry) => `${entry.type}:${entry.count}`)
      .sort()
      .join('|');
  const baselineProcessSignatures = [...new Set(baseline.map(processSignature))];
  const extensionProcessSignatures = [...new Set(extension.map(processSignature))];
  const extensionConnectionOwners = extension.flatMap((trial) =>
    (trial.idle.connections ?? []).map((connection) => connection.processType),
  );
  const extensionConnectionOwnerTypes = [...new Set(extensionConnectionOwners)].sort();
  const results = {
    environment: {
      platform: process.platform,
      release: os.release(),
      node: process.version,
      browser: baseline[0]?.browser ?? null,
      headed: true,
      extensionDir: 'dist/brave-mv3 (unpacked production build)',
      method:
        'Headed Brave fresh profile with fixed window size; extension profile loaded the unpacked extension without opening any extension page, waited until no chrome-extension:// target remained (service worker suspended ~30 s), then took a 10-second whole-process-tree sample. Baseline is a no-extension fresh profile with identical flags and an equivalent settling period.',
      limitation:
        'Whole-process-tree memory includes browser UI/GPU/renderer noise; after MV3 service-worker suspension no separate extension process remains, so the measured tree delta is a bound rather than an isolated extension heap measurement.',
      generatedAt: new Date().toISOString(),
    },
    trials,
    summary: {
      samplesPerMode: TRIALS,
      baselineMeanWorkingSetMb: Math.round(mean(baseline.map((t) => t.idle.workingSetMb)) * 10) / 10,
      extensionMeanWorkingSetMb: Math.round(mean(extension.map((t) => t.idle.workingSetMb)) * 10) / 10,
      baselineMeanPrivateMemoryMb:
        Math.round(mean(baseline.map((t) => t.idle.privateMemoryMb)) * 10) / 10,
      extensionMeanPrivateMemoryMb:
        Math.round(mean(extension.map((t) => t.idle.privateMemoryMb)) * 10) / 10,
      baselineMedianWorkingSetMb: round1(median(baseline.map((t) => t.idle.workingSetMb))),
      extensionMedianWorkingSetMb: round1(median(extension.map((t) => t.idle.workingSetMb))),
      baselineMedianPrivateMemoryMb: round1(median(baseline.map((t) => t.idle.privateMemoryMb))),
      extensionMedianPrivateMemoryMb: round1(
        median(extension.map((t) => t.idle.privateMemoryMb)),
      ),
      baselineProcessCounts: baseline.map((t) => t.idle.processCount),
      extensionProcessCounts: extension.map((t) => t.idle.processCount),
      baselineProcessSignatures,
      extensionProcessSignatures,
      baselineRemoteEndpoints,
      extensionRemoteEndpoints,
      extensionOnlyRemoteEndpoints,
      baselineRemoteRanges,
      extensionRemoteRanges,
      extensionOnlyRemoteRanges,
      extensionConnectionOwnerTypes,
      meanWorkingSetDeltaMb: round1(mean(workingSetDeltas)),
      medianWorkingSetDeltaMb: round1(median(workingSetDeltas)),
      minWorkingSetDeltaMb: Math.min(...workingSetDeltas),
      maxWorkingSetDeltaMb: Math.max(...workingSetDeltas),
      meanPrivateMemoryDeltaMb: round1(mean(privateDeltas)),
      medianPrivateMemoryDeltaMb: round1(median(privateDeltas)),
      minPrivateMemoryDeltaMb: Math.min(...privateDeltas),
      maxPrivateMemoryDeltaMb: Math.max(...privateDeltas),
      meanCpuPercentOfOneCoreDelta: round3(mean(cpuDeltas)),
      minCpuPercentOfOneCoreDelta: round3(Math.min(...cpuDeltas)),
      maxCpuPercentOfOneCoreDelta: round3(Math.max(...cpuDeltas)),
      meanCpuPercentOfOneCoreExtension:
        Math.round(mean(extension.map((t) => t.idle.cpuPercentOfOneCore)) * 1000) / 1000,
      meanCpuPercentOfOneCoreBaseline:
        Math.round(mean(baseline.map((t) => t.idle.cpuPercentOfOneCore)) * 1000) / 1000,
      maxExtensionCpuPercentOfOneCore: Math.max(
        ...extension.map((t) => t.idle.cpuPercentOfOneCore),
      ),
      maxEstablishedNetworkConnectionsExtension: Math.max(
        ...extension.map((t) => t.idle.establishedNetworkConnections),
      ),
      maxEstablishedNetworkConnectionsBaseline: Math.max(
        ...baseline.map((t) => t.idle.establishedNetworkConnections),
      ),
      allExtensionWorkersSuspended: extension.every(
        (t) => t.suspension?.suspendedMs !== null && t.remainingExtensionTargets.length === 0,
      ),
      deltas,
    },
  };
  const processProfilesMatch =
    extensionProcessSignatures.length === 1 &&
    baselineProcessSignatures.length === 1 &&
    extensionProcessSignatures[0] === baselineProcessSignatures[0];
  results.checks = {
    workersSuspended: results.summary.allExtensionWorkersSuspended,
    noExtraEstablishedNetwork:
      processProfilesMatch &&
      extensionOnlyRemoteRanges.length === 0 &&
      extensionConnectionOwnerTypes.every(
        (type) => type === 'browser' || type === 'utility' || type === 'gpu-process',
      ),
    idleCpuOverheadUnderOnePercentOfOneCore:
      results.summary.meanCpuPercentOfOneCoreDelta < 1 &&
      results.summary.maxCpuPercentOfOneCoreDelta < 2,
    medianPrivateMemoryDeltaWithin15Mb: results.summary.medianPrivateMemoryDeltaMb < 15,
    medianWorkingSetDeltaWithin15Mb: results.summary.medianWorkingSetDeltaMb < 15,
  };
  results.passed = Object.values(results.checks).every(Boolean);
  writeFileSync(
    join(OUT_DIR, 'headed-idle-results.json'),
    JSON.stringify(results, null, 2),
  );
  console.log(JSON.stringify(results, null, 2));
  if (!results.passed) {
    const failed = Object.entries(results.checks).filter(([, value]) => !value);
    throw new Error(`Headed idle checks failed: ${failed.map(([key]) => key).join(', ')}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
