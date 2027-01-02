/**
 * Validates the static Custodarium public website in site/.
 *
 * Local-only check: verifies required pages/metadata, local asset references,
 * no remote subresources or scripts/trackers, screenshot/logo/icon provenance
 * copies, and that key privacy-policy disclosures and headings from PRIVACY.md
 * are present in the rendered privacy page.
 *
 * Run after editing site/:
 *   node scripts/release/check-site.mjs
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SITE_DIR = resolve(REPO_ROOT, 'site');

const checks = {};
const issues = [];
let checkCount = 0;

function check(name, condition, detail) {
  checkCount += 1;
  checks[name] = Boolean(condition);
  if (!condition) issues.push(detail === undefined ? name : `${name}: ${detail}`);
  return Boolean(condition);
}

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

function pngDimensions(filePath) {
  const buffer = readFileSync(filePath);
  if (buffer.length < 24 || buffer.toString('hex', 0, 8) !== '89504e470d0a1a0a') return null;
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    bytes: buffer.length,
  };
}

function sha256(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function decodeEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function visibleText(html) {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveHref(htmlFile, href) {
  const clean = href.split('#')[0].split('?')[0];
  if (!clean) return htmlFile;
  const target = resolve(dirname(htmlFile), decodeURIComponent(clean));
  if (!target.startsWith(SITE_DIR + sep) && target !== SITE_DIR) return null;
  if (existsSync(target) && statSync(target).isDirectory()) return join(target, 'index.html');
  if (clean.endsWith('/')) return join(target, 'index.html');
  return target;
}

const indexHtmlPath = join(SITE_DIR, 'index.html');
const privacyHtmlPath = join(SITE_DIR, 'privacy', 'index.html');
const stylesPath = join(SITE_DIR, 'styles.css');
const privacyMdPath = resolve(REPO_ROOT, 'PRIVACY.md');

check('site.filesPresent', existsSync(indexHtmlPath) && existsSync(privacyHtmlPath) && existsSync(stylesPath));

const indexHtml = readFileSync(indexHtmlPath, 'utf8');
const privacyHtml = readFileSync(privacyHtmlPath, 'utf8');
const stylesCss = readFileSync(stylesPath, 'utf8');
const htmlPages = [
  { path: indexHtmlPath, html: indexHtml, label: 'index' },
  { path: privacyHtmlPath, html: privacyHtml, label: 'privacy' },
];

for (const page of htmlPages) {
  check(`html.${page.label}.langEn`, /<html[^>]*\blang="en"/i.test(page.html));
  check(
    `html.${page.label}.metadata`,
    /<meta[^>]+charset="utf-8"/i.test(page.html) &&
      /<meta[^>]+name="viewport"[^>]+content="width=device-width, initial-scale=1"/i.test(page.html) &&
      /<meta[^>]+name="description"[^>]+content="[^"]+"/i.test(page.html) &&
      /<link[^>]+rel="canonical"[^>]+href="https:\/\/attaloslife\.github\.io\/custodarium\//i.test(page.html) &&
      /<title>[^<]+<\/title>/i.test(page.html),
  );
  check(`html.${page.label}.skipLinkAndMain`, /class="skip-link"/.test(page.html) && /<main\b[^>]*id="main"/.test(page.html));
  check(`html.${page.label}.noScriptTags`, !/<script\b/i.test(page.html));
  check(
    `html.${page.label}.noRemoteSubresources`,
    !/<link[^>]+rel="(?:stylesheet|icon|preload|preconnect|dns-prefetch|modulepreload)"[^>]+href="https?:\/\//i.test(page.html) &&
      !/<img[^>]+src="https?:\/\//i.test(page.html) &&
      !/<iframe\b/i.test(page.html) &&
      !/<object\b|<embed\b/i.test(page.html),
  );
  check(`html.${page.label}.externalLinksSafe`, !/<a[^>]+target="_blank"/i.test(page.html));
  const imgs = [...page.html.matchAll(/<img\b[^>]*>/gi)].map((match) => match[0]);
  check(
    `html.${page.label}.imagesHaveAltAndDimensions`,
    imgs.length > 0 &&
      imgs.every((tag) => /\balt="[^"]+"/i.test(tag) && /\bwidth="\d+"/i.test(tag) && /\bheight="\d+"/i.test(tag)),
  );
  const hrefs = [
    ...[...page.html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/gi)].map((match) => match[1]),
    ...[...page.html.matchAll(/<link\b[^>]*\bhref="([^"]+)"/gi)].map((match) => match[1]),
    ...imgs.map((tag) => tag.match(/\bsrc="([^"]+)"/i)?.[1]).filter(Boolean),
  ];
  const missing = [];
  for (const href of hrefs) {
    if (/^(https?:|mailto:|#)/i.test(href)) continue;
    if (page.label === 'index' && href.startsWith('privacy/') && href === 'privacy/') {
      if (!existsSync(privacyHtmlPath)) missing.push(href);
      continue;
    }
    const target = resolveHref(page.path, href);
    if (!target || !existsSync(target)) missing.push(href);
  }
  check(`html.${page.label}.localLinksResolve`, missing.length === 0, missing.join(', '));
}

check('css.noRemoteImportsOrUrls', !/@import\b/i.test(stylesCss) && !/url\(\s*['"]?https?:/i.test(stylesCss));
check('css.responsiveAndReducedMotion', /@media\s*\(max-width:/.test(stylesCss) && /prefers-reduced-motion/.test(stylesCss));
check(
  'site.noTrackingFiles',
  !walk(SITE_DIR).some((file) => /analytics|tracker|gtag|matomo|plausible|googletagmanager/i.test(relative(SITE_DIR, file))),
);

check(
  'index.betaStatusHonest',
  /not yet published/i.test(indexHtml) &&
    /Windows 11 \+ Brave/.test(indexHtml) &&
    /v1\.0\.0-beta\.1/.test(indexHtml) &&
    /Preserve what you discover/.test(indexHtml) &&
    /storage budget/i.test(indexHtml),
);
check('index.noStoreBadgeLinks', !/chromewebstore\.google|chrome\.com\/webstore|microsoftedge\.microsoft|addons\.mozilla|brave\.com\/store/i.test(indexHtml));

const expectedAssets = [
  ['assets/screenshots/01-library-grid.png', 'docs/release/store-assets/01-library-grid.png', 1280, 800],
  ['assets/screenshots/02-product-detail.png', 'docs/release/store-assets/02-product-detail.png', 1280, 800],
  ['assets/screenshots/03-compare.png', 'docs/release/store-assets/03-compare.png', 1280, 800],
  ['assets/screenshots/04-archives.png', 'docs/release/store-assets/04-archives.png', 1280, 800],
  ['assets/screenshots/05-table-view.png', 'docs/release/store-assets/05-table-view.png', 1280, 800],
];
for (const [siteRel, sourceRel, width, height] of expectedAssets) {
  const siteFile = join(SITE_DIR, siteRel);
  const sourceFile = resolve(REPO_ROOT, sourceRel);
  const dims = existsSync(siteFile) ? pngDimensions(siteFile) : null;
  check(
    `asset.${siteRel}`,
    Boolean(dims) &&
      dims.width === width &&
      dims.height === height &&
      existsSync(sourceFile) &&
      sha256(siteFile) === sha256(sourceFile),
    dims,
  );
}
const copyPairs = [
  ['assets/icon-32.png', 'public/icon/32.png'],
  ['assets/icon-48.png', 'public/icon/48.png'],
  ['assets/branding/logo-horizontal-light.svg', 'assets/branding/logo-horizontal-light.svg'],
  ['assets/branding/logo-horizontal-dark.svg', 'assets/branding/logo-horizontal-dark.svg'],
];
for (const [siteRel, sourceRel] of copyPairs) {
  const siteFile = join(SITE_DIR, siteRel);
  const sourceFile = resolve(REPO_ROOT, sourceRel);
  check(
    `assetCopy.${siteRel}`,
    existsSync(siteFile) && existsSync(sourceFile) && sha256(siteFile) === sha256(sourceFile),
  );
}

const privacyMd = readFileSync(privacyMdPath, 'utf8').replace(/\r\n/g, '\n');
const privacyText = visibleText(privacyHtml).toLowerCase();
const requiredDisclosurePhrases = [
  'no backend',
  'unlimitedstorage',
  'activetab',
  'scripting',
  'unencrypted',
  'credentials',
  'read-only',
  'effective date:',
  '2026-12-28',
  'no bug bounty program',
  'browsers may evict non-persistent storage under disk pressure',
];
check(
  'privacy.requiredDisclosuresRendered',
  requiredDisclosurePhrases.every((phrase) => privacyText.includes(phrase.toLowerCase())),
  requiredDisclosurePhrases.filter((phrase) => !privacyText.includes(phrase.toLowerCase())).join(', '),
);
const headings = [...privacyMd.matchAll(/^##\s+(.+)$/gm)].map((match) => match[1].trim());
const missingHeadings = headings.filter((heading) => !privacyText.includes(heading.toLowerCase()));
check('privacy.allMarkdownHeadingsRendered', headings.length >= 9 && missingHeadings.length === 0, missingHeadings.join(', '));
check(
  'privacy.sourceLinkAndPublicUrl',
  privacyHtml.includes('https://github.com/attaloslife/custodarium/blob/main/PRIVACY.md') &&
    privacyHtml.includes('https://attaloslife.github.io/custodarium/privacy/') &&
    privacyMd.includes('https://attaloslife.github.io/custodarium/privacy/') &&
    privacyMd.includes('https://github.com/attaloslife/custodarium/blob/main/PRIVACY.md'),
);

const files = walk(SITE_DIR).map((file) => relative(REPO_ROOT, file).split(sep).join('/'));
const result = {
  passed: issues.length === 0,
  checks: { passed: checkCount - issues.length, total: checkCount },
  siteFiles: files,
  issues,
};
console.log(JSON.stringify(result, null, 2));
if (!result.passed) process.exit(1);
