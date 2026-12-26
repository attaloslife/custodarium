import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('v0.9.5 hardening static guards', () => {
  it('keeps the MV3 background entrypoint event-driven without timers or alarms', () => {
    const source = readFileSync(resolve('src/entrypoints/background.ts'), 'utf8');
    expect(source).toContain('runtime.onMessage.addListener');
    expect(source).not.toMatch(/\bsetInterval\s*\(/);
    expect(source).not.toMatch(/\bsetTimeout\s*\(/);
    expect(source).not.toContain('alarms');
    expect(source).not.toContain('webRequest');
    expect(source).not.toContain('tabs.query');
  });

  it('keeps the production CSP free of inline/eval and object/embed vectors', () => {
    const source = readFileSync(resolve('wxt.config.ts'), 'utf8');
    expect(source).toContain("object-src 'none'");
    expect(source).toContain("script-src 'self'");
    expect(source).toContain("base-uri 'none'");
    expect(source).toContain("form-action 'none'");
    const productionBlock = source.slice(0, source.indexOf('DEVELOPMENT_CSP'));
    expect(productionBlock).not.toContain('unsafe-inline');
    expect(productionBlock).not.toContain('unsafe-eval');
    expect(productionBlock).not.toContain('ws://');
  });

  it('does not embed remote executable code or telemetry endpoints in source', () => {
    const files = [
      'src/entrypoints/background.ts',
      'src/capture/quick-save.ts',
      'src/capture/save.ts',
      'src/archive/export.ts',
      'src/archive/import.ts',
      'src/snapshots/sanitize.ts',
      'src/snapshots/extract.ts',
    ];
    for (const file of files) {
      const source = readFileSync(resolve(file), 'utf8');
      expect(source, file).not.toMatch(/\beval\s*\(/);
      expect(source, file).not.toMatch(/new\s+Function\s*\(/);
      expect(source, file).not.toMatch(/https?:\/\/(?:www\.)?(?:google-analytics|googletagmanager|sentry|segment|mixpanel)/i);
      expect(source, file).not.toMatch(/importScripts\s*\(/);
    }
  });
});
