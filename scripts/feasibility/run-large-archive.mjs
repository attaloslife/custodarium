import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  connectToPage,
  discoverExtensionId,
  evaluateJson,
  launchBrave,
  navigateToExtensionPage,
} from './lib/cdp.mjs';
import { callFeasibility, openFeasibilityPage } from './lib/feasibility-page.mjs';

const OUT_DIR = resolve(
  process.argv[2] ?? join(process.env.TEMP ?? '.', 'custodarium-feasibility-results'),
);
mkdirSync(OUT_DIR, { recursive: true });
const EXPECTED_UNCOMPRESSED = 4 * 1024 * 1024 * 1024 + 1024 * 1024;
const downloadPath = join(OUT_DIR, 'downloads');
mkdirSync(downloadPath, { recursive: true });
for (const name of readdirSync(downloadPath)) {
  rmSync(join(downloadPath, name), { force: true });
}

const results = {};

async function waitForDownload(filePath, timeoutMs = 240_000) {
  const deadline = Date.now() + timeoutMs;
  let lastSize = -1;
  while (Date.now() < deadline) {
    const partial = `${filePath}.crdownload`;
    if (existsSync(filePath) && !existsSync(partial)) {
      const size = statSync(filePath).size;
      if (size === lastSize && size > 0) return size;
      lastSize = size;
    } else if (existsSync(partial)) {
      lastSize = statSync(partial).size;
      console.log(`downloading... ${lastSize} bytes`);
    }
    await delay(1000);
  }
  throw new Error('Timed out waiting for large archive download.');
}

async function main() {
  const brave = await launchBrave({ port: 9342, downloadPath });
  try {
    const extensionId = await discoverExtensionId(brave.port);
    const cdp = await connectToPage(brave.port);
    await openFeasibilityPage(cdp, extensionId, navigateToExtensionPage, evaluateJson);
    await cdp.send('Page.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath,
    });

    console.log('Streaming >4 GiB stored archive to OPFS and triggering download...');
    const writeResult = await callFeasibility(cdp, evaluateJson, 'largeStoredZip64Archive');
    results.browserStoredWrite = {
      ...writeResult,
      elapsedMs: Math.round(writeResult.elapsedMs),
    };
    console.log('Browser finished:', JSON.stringify(results.browserStoredWrite));

    const archivePath = join(downloadPath, 'custodarium-zip64-large.zip');
    const downloadedBytes = await waitForDownload(archivePath);
    results.downloadedBytes = downloadedBytes;

    const validation = JSON.parse(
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
          String(EXPECTED_UNCOMPRESSED),
          '-DeepRead',
        ],
        { encoding: 'utf8', timeout: 180_000 },
      ),
    );
    results.externalValidationOfLargeArchive = validation;

    const listing = execFileSync('tar', ['-tf', archivePath], {
      encoding: 'utf8',
      timeout: 120_000,
    });
    results.bsdtarListing = listing.trim().split(/\r?\n/);

    rmSync(archivePath, { force: true });
    cdp.close();
  } finally {
    await brave.close();
  }

  writeFileSync(join(OUT_DIR, 'large-archive-results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
}

main().catch((error) => {
  console.error(error);
  writeFileSync(join(OUT_DIR, 'large-archive-results.json'), JSON.stringify(results, null, 2));
  process.exit(1);
});
