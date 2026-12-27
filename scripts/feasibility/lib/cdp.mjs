import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const BRAVE_PATH =
  process.env.BRAVE_PATH ??
  'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';
export const EXTENSION_DIR = process.env.CUSTODARIUM_EXTENSION_DIR
  ? resolve(process.env.CUSTODARIUM_EXTENSION_DIR)
  : resolve('dist/brave-mv3');
export const CHROME_PATH =
  process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

export const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

export async function getJson(port, path, tries = 60) {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}${path}`);
      if (response.ok) return await response.json();
    } catch {
      // Browser is still starting.
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for http://127.0.0.1:${port}${path}`);
}

export async function browserCommand(port, method, params = {}) {
  const version = await getJson(port, '/json/version');
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolveOpen, rejectOpen) => {
    ws.addEventListener('open', resolveOpen, { once: true });
    ws.addEventListener('error', rejectOpen, { once: true });
  });
  try {
    const id = 1;
    const message = await new Promise((resolveMessage, rejectMessage) => {
      const onMessage = (event) => {
        const parsed = JSON.parse(event.data);
        if (parsed.id === id) {
          ws.removeEventListener('message', onMessage);
          if (parsed.error) rejectMessage(new Error(parsed.error.message));
          else resolveMessage(parsed.result);
        }
      };
      ws.addEventListener('message', onMessage);
      ws.send(JSON.stringify({ id, method, params }));
    });
    return message;
  } finally {
    ws.close();
  }
}

export function connectToWebSocket(wsUrl) {
  return new Promise((resolveConnect, rejectConnect) => {
    const ws = new WebSocket(wsUrl);
    ws.addEventListener('open', () => resolveConnect(ws), { once: true });
    ws.addEventListener('error', rejectConnect, { once: true });
  });
}

export async function createCdpClient(wsUrl) {
  const ws = await connectToWebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();

  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
      return;
    }
    if (message.method) {
      const handlers = listeners.get(message.method);
      if (handlers) {
        for (const handler of handlers) {
          handler(message.params);
        }
      }
    }
  });

  return {
    send(method, params = {}) {
      const id = nextId;
      nextId += 1;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    on(method, handler) {
      const handlers = listeners.get(method) ?? [];
      handlers.push(handler);
      listeners.set(method, handlers);
    },
    waitForEvent(method, timeoutMs = 10_000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timed out waiting for ${method}`));
        }, timeoutMs);
        const handler = (params) => {
          clearTimeout(timer);
          const handlers = listeners.get(method) ?? [];
          const index = handlers.indexOf(handler);
          if (index >= 0) handlers.splice(index, 1);
          resolve(params);
        };
        this.on(method, handler);
      });
    },
    close() {
      ws.close();
    },
  };
}

export async function listTargets(port) {
  return getJson(port, '/json/list');
}

export async function connectToPage(port) {
  const targets = await listTargets(port);
  const pageTarget = targets.find((target) => target.type === 'page');
  if (!pageTarget) {
    throw new Error('No page target found in Brave.');
  }
  return createCdpClient(pageTarget.webSocketDebuggerUrl);
}

export async function connectToTargetByUrl(port, urlPrefix) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const targets = await listTargets(port);
    const target = targets.find((entry) => entry.url?.startsWith(urlPrefix));
    if (target) {
      return createCdpClient(target.webSocketDebuggerUrl);
    }
    await sleep(100);
  }
  throw new Error(`No target found starting with ${urlPrefix}`);
}

export async function evaluateJson(cdp, expression, timeoutMessage = expression) {
  const wrapped = `Promise.resolve(${expression}).then((value) => JSON.stringify(value))`;
  const result = await cdp.send('Runtime.evaluate', {
    expression: wrapped,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    const description =
      result.exceptionDetails.exception?.description ??
      result.exceptionDetails.text ??
      'Evaluation failed';
    throw new Error(`${timeoutMessage}: ${description}`);
  }
  const value = result.result.value;
  if (value === undefined) return undefined;
  return JSON.parse(value);
}

export async function navigateToExtensionPage(cdp, extensionId, path) {
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  const loaded = cdp.waitForEvent('Page.loadEventFired', 15_000).catch(() => undefined);
  const nav = await cdp.send('Page.navigate', {
    url: `chrome-extension://${extensionId}${path}`,
  });
  if (nav.error) {
    throw new Error(`Navigation failed: ${nav.error.message}`);
  }
  await loaded;
  await sleep(300);
}

export async function discoverExtensionId(port, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await browserCommand(port, 'Target.getTargets');
    // Branded Chrome also starts built-in component extensions (thunk.js /
    // service_worker.js), so match Custodarium's manifest background worker.
    const target = result.targetInfos.find((info) => {
      if (!info.url.startsWith('chrome-extension://')) return false;
      try {
        return new URL(info.url).pathname === '/background.js';
      } catch {
        return false;
      }
    });
    if (target) {
      return new URL(target.url).host;
    }
    await sleep(150);
  }
  throw new Error(
    'Extension did not load (no chrome-extension:// background.js target found).',
  );
}

export async function launchBrave({
  extensionDir = EXTENSION_DIR,
  profileDir = mkdtempSync(join(tmpdir(), 'custodarium-feas-')),
  port = 9341,
  downloadPath = null,
  headless = true,
  browserPath = BRAVE_PATH,
  extraArgs = [],
} = {}) {
  const args = [
    ...(headless ? ['--headless=new'] : []),
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${port}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    ...(headless ? ['--disable-gpu'] : []),
    ...extraArgs,
  ];
  if (extensionDir) {
    args.push(
      `--disable-extensions-except=${extensionDir}`,
      `--load-extension=${extensionDir}`,
    );
  }
  args.push('about:blank');

  const child = spawn(browserPath, args, { stdio: 'ignore' });
  await getJson(port, '/json/version');

  if (downloadPath) {
    await browserCommand(port, 'Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath,
      eventsEnabled: true,
    });
  }

  return {
    child,
    port,
    profileDir,
    async close({ keepProfile = false } = {}) {
      try {
        execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
          stdio: 'ignore',
        });
      } catch {
        // Process already exited.
      }
      await sleep(300);
      if (!keepProfile) {
        try {
          rmSync(profileDir, { recursive: true, force: true });
        } catch {
          // Best-effort profile cleanup.
        }
      }
    },
  };
}
