import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  connectToPage,
  discoverExtensionId,
  launchBrave,
  navigateToExtensionPage,
  evaluateJson,
} from './lib/cdp.mjs';
import { callFeasibility, openFeasibilityPage } from './lib/feasibility-page.mjs';

const OUT_DIR = resolve(
  process.argv[2] ?? join(process.env.TEMP ?? '.', 'custodarium-feasibility-results'),
);
mkdirSync(OUT_DIR, { recursive: true });

const results = {
  environment: {
    brave: '159.1.101.63',
    platform: process.platform,
    node: process.version,
  },
};

async function main() {
  const firstRun = await launchBrave({ port: 9341 });
  let extensionId;
  let survival;
  try {
    extensionId = await discoverExtensionId(firstRun.port);
    const cdp = await connectToPage(firstRun.port);
    await openFeasibilityPage(cdp, extensionId, navigateToExtensionPage, evaluateJson);
    results.storage = await callFeasibility(cdp, evaluateJson, 'storage');
    survival = await callFeasibility(cdp, evaluateJson, 'storeSurvivalBlob');
    results.survivalStore = survival;
    cdp.close();
  } finally {
    await firstRun.close({ keepProfile: true });
  }

  const secondRun = await launchBrave({
    profileDir: firstRun.profileDir,
    port: 9341,
  });
  try {
    const secondId = await discoverExtensionId(secondRun.port);
    if (secondId !== extensionId) {
      throw new Error('Extension ID changed between browser restarts.');
    }
    const cdp = await connectToPage(secondRun.port);
    await openFeasibilityPage(cdp, secondId, navigateToExtensionPage, evaluateJson);

    results.survivalRead = await callFeasibility(cdp, evaluateJson, 'readSurvivalBlob');
    results.survivalRead.expectedSha256 = survival.sha256;
    results.survivalRead.matchesStoredHash = results.survivalRead.sha256 === survival.sha256;

    const zipWrite = await callFeasibility(cdp, evaluateJson, 'compressedZip64Write');
    const archivePath = join(OUT_DIR, 'browser-zip64-compressed.zip');
    writeFileSync(archivePath, Buffer.from(zipWrite.base64Archive, 'base64'));
    results.browserZip64Write = {
      uncompressedBytes: zipWrite.uncompressedBytes,
      archiveBytes: zipWrite.archiveBytes,
      elapsedMs: Math.round(zipWrite.elapsedMs),
      archivePath,
    };

    const readOwn = await callFeasibility(
      cdp,
      evaluateJson,
      'readZip64',
      zipWrite.base64Archive,
    );
    results.browserZip64ReadOwn = readOwn;

    const externalValidation = JSON.parse(
      execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          resolve('scripts/feasibility/validate-zip64.ps1'),
          '-Path',
          archivePath,
          '-EntryName',
          'assets/large.bin',
          '-ExpectedLength',
          String(zipWrite.uncompressedBytes),
          '-DeepRead',
        ],
        { encoding: 'utf8' },
      ),
    );
    results.externalValidationOfBrowserZip = externalValidation;

    const externalArchivePath = join(OUT_DIR, 'dotnet-zip64-external.zip');
    const externalWrite = JSON.parse(
      execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          resolve('scripts/feasibility/make-zip64.ps1'),
          '-Path',
          externalArchivePath,
          '-EntryName',
          'assets/large.bin',
          '-UncompressedBytes',
          String(zipWrite.uncompressedBytes),
        ],
        { encoding: 'utf8', timeout: 240_000 },
      ),
    );
    results.externalZip64Write = externalWrite;

    const externalBase64 = readFileSync(externalArchivePath).toString('base64');
    const readExternal = await callFeasibility(
      cdp,
      evaluateJson,
      'readZip64',
      externalBase64,
    );
    results.browserReadOfExternalZip = readExternal;

    await callFeasibility(cdp, evaluateJson, 'deleteDatabase');
    cdp.close();
  } finally {
    await secondRun.close();
  }

  writeFileSync(join(OUT_DIR, 'storage-zip64-results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
}

main().catch((error) => {
  console.error(error);
  writeFileSync(join(OUT_DIR, 'storage-zip64-results.json'), JSON.stringify(results, null, 2));
  process.exit(1);
});
