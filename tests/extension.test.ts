import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  manifest: { version: '0.0.0-test' } as { version: string; version_name?: string },
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      getManifest: () => mocks.manifest,
    },
  },
}));

import { getAppVersion } from '../src/utils/extension';

describe('extension app version', () => {
  beforeEach(() => {
    mocks.manifest = { version: '0.0.0-test' };
  });

  it('falls back to the manifest numeric version when version_name is absent', () => {
    mocks.manifest = { version: '1.0.0' };
    expect(getAppVersion()).toBe('1.0.0');
  });

  it('prefers the full prerelease version_name over the numeric manifest version', () => {
    mocks.manifest = { version: '1.0.0', version_name: '1.0.0-beta.1' };
    expect(getAppVersion()).toBe('1.0.0-beta.1');
  });
});
