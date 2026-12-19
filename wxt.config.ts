import preact from '@preact/preset-vite';
import { defineConfig, type UserManifest } from 'wxt';

const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "object-src 'none'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self' https: http:",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

// WXT's development server needs inline styles and a localhost HMR connection.
const DEVELOPMENT_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "object-src 'none'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self' https: http: ws://localhost:*",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export function buildManifest(mode: string): UserManifest {
  return {
    name: 'Custodarium',
    short_name: 'Custodarium',
    description: 'Preserve what you discover. Local-first product library.',
    permissions: ['unlimitedStorage', 'activeTab', 'scripting'],
    optional_host_permissions: ['http://*/*', 'https://*/*'],
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
    action: {
      default_title: 'Custodarium',
    },
    content_security_policy: {
      extension_pages: mode === 'development' ? DEVELOPMENT_CSP : PRODUCTION_CSP,
    },
  };
}

export function shouldIncludeEntrypoint(name: string, mode: string | undefined): boolean {
  return !(mode === 'production' && name === 'feasibility');
}

export default defineConfig({
  srcDir: 'src',
  outDir: 'dist',
  vite: () => ({
    plugins: [preact()],
  }),
  manifest: ({ mode }) => buildManifest(mode),
  hooks: {
    'entrypoints:found': (wxt, infos) => {
      if (wxt.config.mode !== 'production') return;
      for (let index = infos.length - 1; index >= 0; index -= 1) {
        const info = infos[index];
        if (info && !shouldIncludeEntrypoint(info.name, wxt.config.mode)) {
          infos.splice(index, 1);
        }
      }
    },
  },
});
