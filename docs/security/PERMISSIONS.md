# Browser permissions register
Permissions are deliberate and minimal. The v0.2.0 manifest requests:
- `unlimitedStorage` — approved 2026-12-19 after the v0.0.2 prototype measured a 2 GiB default extension-origin quota without it.
- `activeTab` + `scripting` — approved for user-initiated capture on the active tab only.
- `optional_host_permissions` for `http://*/*` and `https://*/*` - **not granted at install**. At save time the user is prompted only for the specific media origins needed by the selected images/documents; no host is accessed before consent. Bulk imports started from an Amazon list use the existing `activeTab` grant on the open list tab for background page fetches and require no extra prompt; pasted-URL imports request only the selected product origins on the explicit Start click. Media fetches omit credentials (`credentials: 'omit'`) and public CORS-enabled CDNs may load without a host permission. No `host_permissions`, optional API permissions, history, cookies, webRequest interception, geolocation, audio/video, clipboard reads or declared `<all_urls>` exist.

The production CSP allows `connect-src 'self' https: http:` so user-authorised media fetches can run from extension pages; script-src remains `'self'`, object-src `'none'`, img-src remains `'self' data: blob:` (no automatic remote image loads during preview), and no remote code is allowed. Fetches are bounded by byte/type validation and only happen after an explicit save/Advanced Save action.

For future features, prefer `storage`, `contextMenus`, `downloads` only when needed; add further host access only on explicit need through a documented decision. Verify Brave, Chrome and Firefox extension policy differences before use. Account actions remain read-only regardless of permissions.
