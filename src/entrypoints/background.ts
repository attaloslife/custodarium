import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { isQuickSaveRequest, runQuickSave } from '../capture/quick-save';

// Event-driven MV3 background worker.
// Registers only message listeners needed to own saves that outlive the popup
// (for example while Brave/Chrome closes the popup for a host-permission prompt).
export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!isQuickSaveRequest(message)) return undefined;
    // Invoke synchronously so the click gesture reaches permissions.request().
    void runQuickSave(message).then(sendResponse);
    return true;
  });
});
