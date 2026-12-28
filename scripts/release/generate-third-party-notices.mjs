/**
 * Generate or check THIRD_PARTY_NOTICES.md from the installed dependency tree.
 *
 * Direct runtime dependencies are bundled into distributed extension builds and
 * therefore include their full licence texts. Direct development/build-only
 * dependencies are listed for provenance but are not shipped in extension
 * packages. Transitive packages are pinned by package-lock.json.
 *
 * Usage:
 *   node scripts/release/generate-third-party-notices.mjs
 *   node scripts/release/generate-third-party-notices.mjs --check
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CHECK = process.argv.includes('--check');
const NOTICE_PATH = 'THIRD_PARTY_NOTICES.md';
const LICENSE_FILE_PATTERN = /^(licen[cs]e|copying|notice)(\.[a-z0-9]+)?$/i;

function repositoryUrl(pkg) {
  const repository = pkg.repository;
  if (!repository) return null;
  const raw = typeof repository === 'string' ? repository : repository.url;
  if (!raw) return null;
  return raw
    .replace(/^git\+/, '')
    .replace(/\.git$/, '')
    .replace(/^github:/, 'https://github.com/');
}

function licenseFiles(packageDir) {
  return readdirSync(packageDir)
    .filter((name) => LICENSE_FILE_PATTERN.test(name))
    .sort((a, b) => {
      const aLicense = /^licen[cs]e/i.test(a);
      const bLicense = /^licen[cs]e/i.test(b);
      if (aLicense !== bLicense) return aLicense ? -1 : 1;
      return a.localeCompare(b);
    });
}

function readPackage(name) {
  const packageDir = join('node_modules', ...name.split('/'));
  const pkgPath = join(packageDir, 'package.json');
  if (!existsSync(pkgPath)) {
    throw new Error(`Installed package metadata missing for ${name}; run npm ci first.`);
  }
  const metadata = JSON.parse(readFileSync(pkgPath, 'utf8'));
  return {
    name,
    version: metadata.version,
    license: metadata.license ?? 'UNKNOWN',
    repository: repositoryUrl(metadata),
    dir: packageDir,
    metadata,
  };
}

function codeBlock(text, language = 'text') {
  const trimmed = text.replace(/\r\n/g, '\n').trim();
  return `\`\`\`${language}\n${trimmed}\n\`\`\``;
}

const packageJson = JSON.parse(readFileSync('package.json', 'utf8'));
const runtimeNames = Object.keys(packageJson.dependencies ?? {}).sort();
const devNames = Object.keys(packageJson.devDependencies ?? {}).sort();

const runtime = runtimeNames.map((name) => {
  const pkg = readPackage(name);
  const files = licenseFiles(pkg.dir);
  if (files.length === 0) {
    throw new Error(`No licence file found for runtime dependency ${name}.`);
  }
  return {
    ...pkg,
    files: files.map((fileName) => ({
      fileName,
      text: readFileSync(join(pkg.dir, fileName), 'utf8'),
    })),
  };
});
const dev = devNames.map((name) => readPackage(name));

const lines = [];
lines.push('# Third-party notices');
lines.push('');
lines.push(
  'Custodarium is licensed under the Apache License 2.0 (see `LICENSE`). This file records the third-party packages used by the project and their licence terms. It is generated from the installed direct dependencies pinned in `package.json` / `package-lock.json`.',
);
lines.push('');
lines.push('## Runtime dependencies bundled in extension builds');
lines.push('');
lines.push('| Package | Version | Licence | Source |');
lines.push('|---|---|---|---|');
for (const pkg of runtime) {
  lines.push(
    `| ${pkg.name} | ${pkg.version} | ${pkg.license} | ${pkg.repository ?? 'not declared'} |`,
  );
}
lines.push('');
lines.push(
  'The following licence texts are reproduced for the direct runtime dependencies. There are no installed transitive runtime dependencies in this lockfile.',
);
lines.push('');
for (const pkg of runtime) {
  lines.push(`### ${pkg.name} ${pkg.version} (${pkg.license})`);
  lines.push('');
  if (pkg.repository) {
    lines.push(`Source: ${pkg.repository}`);
    lines.push('');
  }
  for (const file of pkg.files) {
    lines.push(`#### ${pkg.name} ${file.fileName}`);
    lines.push('');
    lines.push(codeBlock(file.text));
    lines.push('');
  }
}
lines.push('## Development and build-time dependencies');
lines.push('');
lines.push(
  'These packages are used only for development, testing and building; they are not bundled into the distributed extension package. Their transitive dependencies and integrity hashes are pinned in `package-lock.json`.',
);
lines.push('');
lines.push('| Package | Version | Licence |');
lines.push('|---|---|---|');
for (const pkg of dev) {
  lines.push(`| ${pkg.name} | ${pkg.version} | ${pkg.license} |`);
}
lines.push('');
lines.push('## Branding and application assets');
lines.push('');
lines.push(
  'Custodarium logos, the symbol and extension icons are project assets documented in `assets/branding/BRAND_GUIDELINES.md` and `docs/release/ASSET_LICENSING.md`. No third-party font files are distributed; the interface uses system sans-serif fonts. Retailer names are referenced only for interoperability and no retailer logos are bundled.',
);
lines.push('');

const output = `${lines.join('\n')}`;
if (CHECK) {
  const existing = existsSync(NOTICE_PATH) ? readFileSync(NOTICE_PATH, 'utf8') : '';
  if (existing !== output) {
    console.error(`${NOTICE_PATH} is out of date. Run: node scripts/release/generate-third-party-notices.mjs`);
    process.exit(1);
  }
  console.log(`${NOTICE_PATH} is up to date.`);
} else {
  writeFileSync(NOTICE_PATH, output, 'utf8');
  console.log(`Wrote ${NOTICE_PATH}.`);
}
