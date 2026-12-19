import { sleep } from './cdp.mjs';

export async function openFeasibilityPage(cdp, extensionId, navigateToExtensionPage, evaluateJson) {
  await navigateToExtensionPage(cdp, extensionId, '/feasibility.html');
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const ready = await evaluateJson(cdp, 'Boolean(window.__custodariumFeasibility)');
    if (ready) return;
    await sleep(100);
  }
  throw new Error('Feasibility lab page did not initialise.');
}

export async function callFeasibility(cdp, evaluateJson, method, ...args) {
  const argList = args.map((arg) => JSON.stringify(arg)).join(', ');
  return evaluateJson(
    cdp,
    `window.__custodariumFeasibility[${JSON.stringify(method)}](${argList})`,
    `feasibility.${method}`,
  );
}
