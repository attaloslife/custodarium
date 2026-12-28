/**
 * Verify the packaged extension artifact against the production manifest and
 * package metadata. Checks zip contents/version/permissions/CSP, absence of
 * development files/source maps/remote code/analytics endpoints, and compares the
 * archive entry list and bytes with the built directory it was produced from.
 *
 * Usage:
 *   npm run build:brave && npm run zip:brave
 *   node scripts/release/verify-package.mjs
 *   node scripts/release/verify-package.mjs --browser chrome --dir dist/chrome-mv3
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';

const args = process.argv.slice(2);
function argValue(name, fallback) {
  const index = args.indexOf(name);
  if (index >= 0 && args[index + 1]) return args[index + 1];
  return fallback;
}
const browser = argValue('--browser', 'brave');
const builtDir = resolve(argValue('--dir', `dist/${browser}-mv3`));
const packageJson = JSON.parse(readFileSync('package.json', 'utf8'));
const version = packageJson.version;
const prereleaseSeparator = version.indexOf('-');
const isPrerelease = prereleaseSeparator > 0;
// Chromium manifests only accept numeric major.minor.patch versions. WXT emits
// that base in `version` and the full package semver (including prerelease) in
// `version_name`; the UI/archive applicationVersion reads version_name first.
const expectedManifestVersion = isPrerelease
  ? version.slice(0, prereleaseSeparator)
  : version;
const zipPath = resolve(
  argValue('--zip', `dist/custodarium-${version}-${browser}.zip`),
);

const expectedPermissions = ['unlimitedStorage', 'activeTab', 'scripting'];
const expectedOptionalHosts = ['http://*/*', 'https://*/*'];
const expectedCsp =
  "default-src 'self'; script-src 'self'; object-src 'none'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https: http:; base-uri 'none'; form-action 'none'";
const forbiddenManifestKeys = [
  'host_permissions',
  'content_scripts',
  'web_accessible_resources',
  'externally_connectable',
  'declarative_net_request',
  'update_url',
  'chrome_url_overrides',
  'devtools_page',
  'oauth2',
  'key',
];
const forbiddenPermissions = [
  'cookies',
  'history',
  'tabs',
  'downloads',
  'webRequest',
  'webRequestBlocking',
  'declarativeNetRequest',
  'declarativeNetRequestWithHostAccess',
  'bookmarks',
  'management',
  'nativeMessaging',
  'geolocation',
  'clipboardRead',
  'debugger',
  'proxy',
  'privacy',
  'topSites',
  'browsingData',
];
const forbiddenSourcePatterns = [
  { label: 'eval-call', pattern: /\beval\s*\(/ },
  { label: 'new-function', pattern: /new\s+Function\s*\(/ },
  { label: 'importScripts', pattern: /\bimportScripts\s*\(/ },
  { label: 'remote-script', pattern: /<script[^>]+\bsrc\s*=\s*["']https?:\/\//i },
  { label: 'source-map-reference', pattern: /sourceMappingURL=/ },
  {
    label: 'analytics-endpoint',
    pattern:
      /(google-analytics\.com|googletagmanager\.com|mixpanel\.com|segment\.(io|com)|sentry\.io|posthog\.com|amplitude\.com|hotjar\.com|plausible\.io)/i,
  },
];

function listFiles(dir, base = dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(full, base));
    } else if (entry.isFile()) {
      files.push(relative(base, full).replace(/\\/g, '/'));
    }
  }
  return files.sort();
}

const issues = [];
if (!existsSync(zipPath)) issues.push(`zip-missing:${zipPath}`);
if (!existsSync(builtDir)) issues.push(`built-dir-missing:${builtDir}`);
if (issues.length > 0) {
  console.log(JSON.stringify({ passed: false, issues }, null, 2));
  process.exit(1);
}

const zipBytes = readFileSync(zipPath);
const zipSha256 = createHash('sha256').update(zipBytes).digest('hex');
const zipEntries = unzipSync(new Uint8Array(zipBytes));
const zipNames = Object.keys(zipEntries).sort();
const builtFiles = listFiles(builtDir);
const zipHasDirectoryEntries = zipNames.filter((name) => name.endsWith('/'));
const archiveFiles = zipNames.filter((name) => !name.endsWith('/'));

if (zipHasDirectoryEntries.length > 0) {
  issues.push(`unexpected-directory-entries:${zipHasDirectoryEntries.join(',')}`);
}
if (JSON.stringify(archiveFiles) !== JSON.stringify(builtFiles)) {
  const onlyZip = archiveFiles.filter((name) => !builtFiles.includes(name));
  const onlyDir = builtFiles.filter((name) => !archiveFiles.includes(name));
  issues.push(
    `zip-dir-mismatch:onlyZip=${onlyZip.join(',') || '-'};onlyDir=${onlyDir.join(',') || '-'}`,
  );
}
for (const name of builtFiles) {
  if (!zipEntries[name]) continue;
  const builtBytes = readFileSync(join(builtDir, name));
  if (!Buffer.from(zipEntries[name]).equals(builtBytes)) {
    issues.push(`zip-dir-bytes-differ:${name}`);
  }
}

const unexpectedEntries = archiveFiles.filter(
  (name) =>
    name.endsWith('.map') ||
    name.includes('feasibility') ||
    name.includes('node_modules') ||
    name.startsWith('.') ||
    /(^|\/)(tsconfig|package-lock|package)\.json$/.test(name),
);
if (unexpectedEntries.length > 0) {
  issues.push(`unexpected-entries:${unexpectedEntries.join(',')}`);
}

const requiredEntries = [
  'manifest.json',
  'background.js',
  'popup.html',
  'dashboard.html',
  'capture.html',
  'import.html',
  'icon/16.png',
  'icon/32.png',
  'icon/48.png',
  'icon/128.png',
];
for (const required of requiredEntries) {
  if (!archiveFiles.includes(required)) {
    issues.push(`missing-required-entry:${required}`);
  }
}

let manifest = null;
if (zipEntries['manifest.json']) {
  try {
    manifest = JSON.parse(strFromU8(zipEntries['manifest.json']));
  } catch (error) {
    issues.push(`manifest-json-invalid:${String(error)}`);
  }
}
if (manifest) {
  if (manifest.manifest_version !== 3) issues.push(`manifest-version:${manifest.manifest_version}`);
  if (manifest.version !== expectedManifestVersion) {
    issues.push(
      `manifest-version-mismatch:${manifest.version}!=${expectedManifestVersion}`,
    );
  }
  if (isPrerelease) {
    if (manifest.version_name !== version) {
      issues.push(
        `manifest-version-name-mismatch:${manifest.version_name}!=${version}`,
      );
    }
  } else if (manifest.version_name !== undefined && manifest.version_name !== version) {
    issues.push(
      `manifest-version-name-mismatch:${manifest.version_name}!=${version}`,
    );
  }
  if (manifest.name !== 'Custodarium') issues.push(`manifest-name:${manifest.name}`);
  if (JSON.stringify(manifest.permissions) !== JSON.stringify(expectedPermissions)) {
    issues.push(`manifest-permissions:${JSON.stringify(manifest.permissions)}`);
  }
  if (
    JSON.stringify(manifest.optional_host_permissions) !==
    JSON.stringify(expectedOptionalHosts)
  ) {
    issues.push(
      `manifest-optional-hosts:${JSON.stringify(manifest.optional_host_permissions)}`,
    );
  }
  if (
    manifest.content_security_policy?.extension_pages !== expectedCsp
  ) {
    issues.push(`manifest-csp:${manifest.content_security_policy?.extension_pages}`);
  }
  for (const key of forbiddenManifestKeys) {
    if (key in manifest) issues.push(`manifest-forbidden-key:${key}`);
  }
  for (const permission of manifest.permissions ?? []) {
    if (forbiddenPermissions.includes(permission)) {
      issues.push(`manifest-forbidden-permission:${permission}`);
    }
  }
  if (manifest.background?.service_worker !== 'background.js') {
    issues.push(`manifest-background:${JSON.stringify(manifest.background)}`);
  }
  if (manifest.action?.default_popup !== 'popup.html') {
    issues.push(`manifest-action:${JSON.stringify(manifest.action)}`);
  }
}

const scannedFiles = [];
for (const name of archiveFiles) {
  if (!/\.(js|html|css|json)$/i.test(name)) continue;
  if (name === 'manifest.json') continue;
  const text = strFromU8(zipEntries[name]);
  scannedFiles.push(name);
  for (const { label, pattern } of forbiddenSourcePatterns) {
    if (pattern.test(text)) issues.push(`forbidden-source:${label}:${name}`);
  }
  if (name.endsWith('.html')) {
    if (/<script[^>]*>[^<]*\S[^<]*<\/script>/i.test(text)) {
      issues.push(`inline-script:${name}`);
    }
    if (/\son[a-z]+\s*=\s*["']/i.test(text)) {
      issues.push(`inline-event-handler:${name}`);
    }
  }
}

const totalUncompressedBytes = Object.values(zipEntries).reduce(
  (sum, bytes) => sum + bytes.length,
  0,
);
const result = {
  passed: issues.length === 0,
  generatedAt: new Date().toISOString(),
  packageVersion: version,
  browser,
  artifact: {
    path: relative(process.cwd(), zipPath).replace(/\\/g, '/'),
    bytes: statSync(zipPath).size,
    sha256: zipSha256,
    uncompressedBytes: totalUncompressedBytes,
    entryCount: archiveFiles.length,
  },
  manifest: manifest
    ? {
        version: manifest.version,
        versionName: manifest.version_name ?? null,
        manifestVersion: manifest.manifest_version,
        permissions: manifest.permissions,
        optionalHostPermissions: manifest.optional_host_permissions,
        contentSecurityPolicy: manifest.content_security_policy?.extension_pages,
        background: manifest.background,
      }
    : null,
  scannedFiles,
  issues,
};
console.log(JSON.stringify(result, null, 2));
if (!result.passed) process.exit(1);
