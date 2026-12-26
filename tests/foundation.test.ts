import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildManifest, shouldIncludeEntrypoint } from '../wxt.config';

const manifest = buildManifest('production');

describe('foundation manifest', () => {
  it('requests only approved permissions and optional host access', () => {
    expect(manifest.permissions).toEqual(['unlimitedStorage', 'activeTab', 'scripting']);
    expect(manifest.optional_host_permissions).toEqual(['http://*/*', 'https://*/*']);
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.optional_permissions).toBeUndefined();
  });

  it('excludes content scripts, web-accessible resources, external messaging and network interception', () => {
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.web_accessible_resources).toBeUndefined();
    expect(manifest.externally_connectable).toBeUndefined();
    expect(manifest.declarative_net_request).toBeUndefined();
    expect(manifest.permissions).not.toContain('webRequest');
    expect(manifest.permissions).not.toContain('cookies');
    expect(manifest.permissions).not.toContain('history');
    expect(manifest.permissions).not.toContain('tabs');
    expect(manifest.permissions).not.toContain('downloads');
    expect(manifest.permissions).not.toContain('<all_urls>');
    expect(manifest.optional_host_permissions).not.toContain('<all_urls>');
  });

  it('declares every icon referenced by the manifest', () => {
    expect(manifest.icons).toBeDefined();

    for (const path of Object.values(manifest.icons ?? {})) {
      expect(existsSync(resolve('public', path))).toBe(true);
    }
  });

  it('uses a strict production content security policy', () => {
    const policy = manifest.content_security_policy?.extension_pages ?? '';

    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("connect-src 'self' https: http:");
    expect(policy).toContain("base-uri 'none'");
    expect(policy).toContain("form-action 'none'");
    expect(policy).not.toContain('unsafe-inline');
    expect(policy).not.toContain('unsafe-eval');
    expect(policy).not.toContain('http://');
    expect(policy).not.toContain('https://');
  });

  it('keeps the development-only policy out of production builds', () => {
    const developmentPolicy = buildManifest('development').content_security_policy
      ?.extension_pages;

    expect(developmentPolicy).toContain('unsafe-inline');
    expect(developmentPolicy).toContain('localhost');
    expect(developmentPolicy).not.toBe(
      manifest.content_security_policy?.extension_pages,
    );
  });
});

describe('production build entrypoint filtering', () => {
  it('excludes the internal feasibility lab only from production builds', () => {
    expect(shouldIncludeEntrypoint('feasibility', 'production')).toBe(false);
    expect(shouldIncludeEntrypoint('feasibility', 'development')).toBe(true);
    expect(shouldIncludeEntrypoint('feasibility', undefined)).toBe(true);
    expect(shouldIncludeEntrypoint('popup', 'production')).toBe(true);
    expect(shouldIncludeEntrypoint('dashboard', 'production')).toBe(true);
  });
});
