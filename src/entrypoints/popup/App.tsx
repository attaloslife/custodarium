import { useEffect, useMemo, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { BrandMark } from '../../components/BrandMark';
import { getDatabase } from '../../database/client';
import {
  createFolder,
  getSetting,
  listFolders,
  listSpecifications,
  type FolderRecord,
  type ProductRecord,
} from '../../database';
import { buildFolderTree } from '../../dashboard/filters';
import { findDuplicateProduct } from '../../capture/duplicates';
import type { AssetFetchFailure } from '../../capture/errors';
import { storeCaptureHandoff, type CaptureHandoffOptions } from '../../capture/handoff';
import { normalizeCandidate } from '../../capture/normalize';
import {
  describeQuickSaveError,
  QUICK_SAVE_MESSAGE,
  type QuickSaveRequest,
  type QuickSaveResponse,
} from '../../capture/quick-save';
import type { SavedCaptureResult } from '../../capture/save';
import { createEmptyCandidate, type ExtractedCandidate } from '../../capture/types';
import {
  applyRevisitChanges,
  buildRevisitDiff,
  type RevisitChange,
  type RevisitDiff,
} from '../../revisit';
import { captureSnapshotFromTab } from '../../snapshots/capture';
import { sanitizeSnapshotHtml } from '../../snapshots/sanitize';
import { discoveryToHandoff, storeImportHandoff } from '../../bulk/handoff';
import {
  scanLazyList,
  type LazyListScrollStepResult,
} from '../../bulk/lazy-scan';
import {
  restoreListScrollInPage,
  scrollListPageStepInPage,
} from '../../bulk/lazy-scroll-page';
import { getAppVersion, openDashboard } from '../../utils/extension';
import { captureAdapterForUrl, listDiscoveryAdapterForUrl } from '../../retailers/registry';
import type { RetailerListDiscoveryResult } from '../../retailers/shared/types';
import { extractPageProduct } from '../../retailers/universal/extract-page';

type PopupState =
  | { status: 'loading'; message?: string }
  | { status: 'error'; message: string; tabId: number | null; tabUrl: string; tabTitle: string }
  | {
      status: 'list-ready';
      discovery: RetailerListDiscoveryResult;
      tabId: number;
      tabUrl: string;
      scrolledList?: boolean;
      scanLimited?: boolean;
    }
  | { status: 'ready'; candidate: ExtractedCandidate; tabId: number; duplicate?: ProductRecord }
  | { status: 'saving'; candidate: ExtractedCandidate; tabId: number }
  | { status: 'saved'; result: SavedCaptureResult }
  | {
      status: 'save-error';
      candidate: ExtractedCandidate;
      tabId: number;
      message: string;
      failures?: AssetFetchFailure[];
    };

async function getActiveTab(): Promise<{ id?: number; url?: string; title?: string } | undefined> {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  return tabs[0];
}



async function openCapturePage(
  candidate: ExtractedCandidate,
  tabId: number | null,
  primaryImageUrl?: string,
  destinationFolderId?: string,
  handoffOptions: CaptureHandoffOptions = {},
): Promise<void> {
  const key = storeCaptureHandoff(
    candidate,
    tabId,
    primaryImageUrl,
    destinationFolderId,
    handoffOptions,
  );
  const url = browser.runtime.getURL(`/capture.html?capture=${encodeURIComponent(key)}`);
  await browser.tabs.create({ url });
}

function revisitChangeLabel(change: RevisitChange): string {
  return change.kind === 'field'
    ? change.label
    : `Specification: ${change.section} / ${change.name}`;
}

function folderSelectOptions(folders: FolderRecord[]): Array<{ id: string; label: string }> {
  const options: Array<{ id: string; label: string }> = [];
  const visit = (nodes: ReturnType<typeof buildFolderTree>) => {
    for (const node of nodes) {
      options.push({
        id: node.folder.id,
        label: `${'- '.repeat(node.depth)}${node.folder.name}`,
      });
      visit(node.children);
    }
  };
  visit(buildFolderTree(folders));
  return options;
}

function PopupThumbnail({ url, alt }: { url: string; alt: string }) {
  const [objectUrl, setObjectUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let createdUrl = '';
    setObjectUrl('');
    setFailed(false);
    if (!url || !/^https?:\/\//i.test(url)) {
      setFailed(true);
      return;
    }
    void (async () => {
      try {
        const response = await fetch(url, {
          credentials: 'omit',
          cache: 'force-cache',
          referrerPolicy: 'no-referrer',
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
        if (!contentType.startsWith('image/')) throw new Error('Not an image');
        const blob = await response.blob();
        if (cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [url]);
  if (objectUrl) return <img class="popup__thumb-image" src={objectUrl} alt={alt} />;
  return (
    <span class="popup__thumb-placeholder">
      {failed ? 'Thumbnail unavailable' : 'Loading thumbnail...'}
    </span>
  );
}

export function App() {
  const [state, setState] = useState<PopupState>({
    status: 'loading',
  });
  const [selectedImageUrl, setSelectedImageUrl] = useState('');
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [destinationFolderId, setDestinationFolderId] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderParentId, setNewFolderParentId] = useState('');
  const [folderError, setFolderError] = useState('');
  const [folderBusy, setFolderBusy] = useState(false);
  const [revisitEnabled, setRevisitEnabled] = useState(true);
  const [revisitDiff, setRevisitDiff] = useState<RevisitDiff | null>(null);
  const [revisitMode, setRevisitMode] = useState<
    'summary' | 'review' | 'kept' | 'dismissed' | 'applied'
  >('summary');
  const [selectedChangeIds, setSelectedChangeIds] = useState<Set<string>>(new Set());
  const [revisitBusy, setRevisitBusy] = useState(false);
  const [revisitMessage, setRevisitMessage] = useState('');
  const [revisitError, setRevisitError] = useState('');
  const [snapshotEnabledDefault, setSnapshotEnabledDefault] = useState(false);
  const [snapshotRequested, setSnapshotRequested] = useState(false);

  useEffect(() => {
    let active = true;
    void getDatabase()
      .then((db) => listFolders(db))
      .then((loaded) => {
        if (active) setFolders(loaded);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  async function handleCreateFolder(event: Event): Promise<void> {
    event.preventDefault();
    if (folderBusy) return;
    const name = newFolderName.trim();
    if (!name) {
      setFolderError('Folder name is required.');
      return;
    }
    setFolderBusy(true);
    setFolderError('');
    try {
      const db = await getDatabase();
      const created = await createFolder(db, {
        name,
        parentId: newFolderParentId || null,
      });
      const loaded = await listFolders(db);
      setFolders(loaded);
      setDestinationFolderId(created.id);
      setCreatingFolder(false);
      setNewFolderName('');
      setNewFolderParentId('');
    } catch (error) {
      setFolderError(error instanceof Error ? error.message : 'Could not create the folder.');
    } finally {
      setFolderBusy(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function load() {
      let tab: { id?: number; url?: string; title?: string } | undefined;
      try {
        tab = await getActiveTab();
        if (!tab?.id) {
          throw new Error('No active tab is available.');
        }
        const listAdapter = tab.url ? listDiscoveryAdapterForUrl(tab.url) : null;
        if (tab.url && listAdapter) {
          const listUrl = tab.url;
          const tabId = tab.id;
          const discoverOnce = async (): Promise<RetailerListDiscoveryResult | undefined> => {
            const injection = await browser.scripting.executeScript({
              target: { tabId },
              func: listAdapter.discover,
            });
            return injection[0]?.result as RetailerListDiscoveryResult | undefined;
          };
          let discovery = await discoverOnce();
          let scrolledList = false;
          let scanLimited = false;
          if (listAdapter.lazyLoadedItems) {
            const initial: RetailerListDiscoveryResult = discovery ?? {
              retailer: listAdapter.id,
              pageType: listAdapter.pageType,
              items: [],
            };
            if (!cancelled) {
              setState({
                status: 'loading',
                message: 'Scrolling the list to load all products. Your scroll position will be restored.',
              });
            }
            const scan = await scanLazyList({
              initial,
              discover: async () => {
                const next = await discoverOnce();
                return next ?? { ...initial, items: [] };
              },
              scrollStep: async () => {
                const stepInjection = await browser.scripting.executeScript({
                  target: { tabId },
                  func: scrollListPageStepInPage,
                });
                const step = stepInjection[0]?.result as LazyListScrollStepResult | undefined;
                return (
                  step ?? {
                    atBottom: true,
                    changed: false,
                    scrollHeight: 0,
                    scrollY: 0,
                    scrollYBefore: 0,
                    itemCount: initial.items.length,
                    endMarker: 'unknown' as const,
                  }
                );
              },
              restoreScroll: async (scrollY) => {
                await browser.scripting.executeScript({
                  target: { tabId },
                  func: restoreListScrollInPage,
                  args: [scrollY],
                });
              },
              onProgress: (items) => {
                if (!cancelled) {
                  setState({
                    status: 'loading',
                    message: `Scrolling the list to load all products. ${items.length} product${items.length === 1 ? '' : 's'} found so far.`,
                  });
                }
              },
            });
            discovery = scan.discovery;
            scrolledList = scan.scrolled;
            scanLimited = scan.limited;
          }
          if (!discovery || discovery.items.length === 0) {
            throw new Error(
              'No products were found on this list page. Open a populated wishlist, watchlist or cart page to import.',
            );
          }
          if (!cancelled) {
            setState({
              status: 'list-ready',
              discovery,
              tabId,
              tabUrl: listUrl,
              scrolledList,
              scanLimited,
            });
          }
          return;
        }
        const adapter = captureAdapterForUrl(tab.url);
        const runExtractor = async (func: () => ExtractedCandidate) => {
          const injection = await browser.scripting.executeScript({
            target: { tabId: tab!.id! },
            func,
          });
          return injection[0]?.result as ExtractedCandidate | undefined;
        };
        const extracted = await runExtractor(adapter.extract);
        if (!extracted) {
          throw new Error('No product information could be read from this page.');
        }
        let candidate: ExtractedCandidate;
        try {
          candidate = normalizeCandidate(extracted);
        } catch (adapterError) {
          if (adapter.id === 'universal') throw adapterError;
          // If a dedicated adapter cannot read a product page (layout change/not a product),
          // fall back to the universal extractor without inventing fields.
          const fallback = await runExtractor(extractPageProduct);
          if (!fallback) throw adapterError;
          candidate = normalizeCandidate(fallback);
        }
        let duplicate: ProductRecord | undefined;
        let diff: RevisitDiff | null = null;
        let revisitNotices = true;
        let snapshotDefault = false;
        try {
          const db = await getDatabase();
          const [snapshotSetting, revisitSetting] = await Promise.all([
            getSetting(db, 'snapshotEnabled'),
            getSetting(db, 'revisitNotices'),
          ]);
          snapshotDefault = snapshotSetting?.value === true;
          revisitNotices = revisitSetting?.value !== false;
          duplicate = await findDuplicateProduct(db, candidate);
          if (duplicate && revisitNotices) {
            const existingSpecs = await listSpecifications(db, duplicate.id);
            diff = buildRevisitDiff(duplicate, existingSpecs, candidate);
          }
        } catch {
          // Capture remains available; duplicate check repeats at save time.
        }
        if (!cancelled) {
          setSelectedImageUrl(candidate.images[0]?.url ?? '');
          setSnapshotEnabledDefault(snapshotDefault);
          setSnapshotRequested(snapshotDefault);
          setRevisitEnabled(revisitNotices);
          setRevisitDiff(diff);
          setRevisitMode('summary');
          setSelectedChangeIds(new Set(diff?.changes.map((change) => change.id) ?? []));
          setRevisitBusy(false);
          setRevisitMessage('');
          setRevisitError('');
          setState({ status: 'ready', candidate, tabId: tab.id, duplicate });
        }
      } catch (error) {
        if (!cancelled) {
          setState({
            status: 'error',
            message:
              error instanceof Error
                ? error.message
                : 'This page cannot be captured automatically.',
            tabId: tab?.id ?? null,
            tabUrl: (tab?.url ?? '').slice(0, 2048),
            tabTitle: (tab?.title ?? '').slice(0, 500),
          });
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleQuickSave(
    candidate: ExtractedCandidate,
    tabId: number,
    chosenImageUrl?: string,
  ) {
    try {
      const chosen =
        chosenImageUrl && candidate.images.some((image) => image.url === chosenImageUrl)
          ? chosenImageUrl
          : candidate.images[0]?.url;
      const request: QuickSaveRequest = {
        type: QUICK_SAVE_MESSAGE,
        candidate,
        selectedImageUrls: chosen ? [chosen] : [],
        primaryImageUrl: chosen,
        destinationFolderId: destinationFolderId || null,
        tabId,
        includeSnapshot: snapshotRequested,
      };
      // Send synchronously inside the click gesture so the background worker can
      // request optional host permissions and finish the save if the popup closes.
      const responsePromise = browser.runtime.sendMessage(request) as Promise<
        QuickSaveResponse | undefined
      >;
      setState({ status: 'saving', candidate, tabId });
      const response = await responsePromise;
      if (!response) {
        throw new Error('Quick Save did not return a result.');
      }
      if (!response.ok) {
        const described = describeQuickSaveError(response.error);
        setState({
          status: 'save-error',
          candidate,
          tabId,
          message: described.message,
          failures: described.failures,
        });
        return;
      }
      setState({ status: 'saved', result: response.result });
    } catch (error) {
      setState({
        status: 'save-error',
        candidate,
        tabId,
        message: error instanceof Error ? error.message : 'Capture failed.',
      });
    }
  }

  async function handleAdvancedSave(
    candidate: ExtractedCandidate,
    tabId: number,
    chosenImageUrl?: string,
  ) {
    try {
      let snapshotHtml: string | undefined;
      if (snapshotRequested) {
        const captured = await captureSnapshotFromTab(tabId);
        if (captured.ok) {
          const sanitized = sanitizeSnapshotHtml(captured.html);
          if (sanitized) snapshotHtml = sanitized;
        }
      }
      await openCapturePage(candidate, tabId, chosenImageUrl, destinationFolderId || undefined, {
        ...(snapshotHtml ? { snapshotHtml } : {}),
        ...(snapshotRequested ? { snapshotRequested: true } : {}),
      });
      window.close();
    } catch {
      setState({
        status: 'error',
        message: 'Could not open the Advanced Save page.',
        tabId,
        tabUrl: candidate.sourceUrl,
        tabTitle: candidate.pageTitle,
      });
    }
  }

  async function captureOptionalSnapshot(
    tabId: number,
  ): Promise<{ html?: string; error?: string }> {
    if (!snapshotRequested) return {};
    const captured = await captureSnapshotFromTab(tabId);
    if (!captured.ok) return { error: captured.error };
    const sanitized = sanitizeSnapshotHtml(captured.html);
    return sanitized ? { html: sanitized } : { error: 'The snapshot was empty after sanitisation.' };
  }

  async function applyRevisitSelection(changeIds: string[]): Promise<void> {
    if (revisitBusy || !revisitDiff || state.status !== 'ready' || !state.duplicate) return;
    const selected = revisitDiff.changes.filter((change) => changeIds.includes(change.id));
    if (selected.length === 0) return;
    setRevisitBusy(true);
    setRevisitError('');
    setRevisitMessage('');
    try {
      const db = await getDatabase();
      const snapshotResult = await captureOptionalSnapshot(state.tabId);
      const result = await applyRevisitChanges(db, state.duplicate.id, selected, {
        ...(snapshotResult.html ? { snapshotHtml: snapshotResult.html } : {}),
        snapshotSourceUrl: state.candidate.sourceUrl,
      });
      const appliedIds = new Set(result.appliedChangeIds);
      const remaining = revisitDiff.changes.filter((change) => !appliedIds.has(change.id));
      setState((previous) =>
        previous.status === 'ready'
          ? { ...previous, duplicate: result.product }
          : previous,
      );
      setRevisitDiff((previous) =>
        previous
          ? { ...previous, changes: remaining, hasChanges: remaining.length > 0 }
          : previous,
      );
      setSelectedChangeIds(new Set(remaining.map((change) => change.id)));
      setRevisitMode(remaining.length > 0 ? 'summary' : 'applied');
      const snapshotNote = snapshotResult.error
        ? ` Snapshot was not saved: ${snapshotResult.error}`
        : result.snapshotSaved
          ? ' A sanitised static snapshot was saved.'
          : '';
      const remainingNote =
        remaining.length > 0
          ? ` ${remaining.length} difference${remaining.length === 1 ? '' : 's'} left unapplied.`
          : '';
      setRevisitMessage(
        `Updated ${result.appliedCount} change${result.appliedCount === 1 ? '' : 's'} from this page. Existing files, notes, folders and tags were left unchanged.${remainingNote}${snapshotNote}`,
      );
    } catch (error) {
      setRevisitError(error instanceof Error ? error.message : 'Could not apply changes.');
    } finally {
      setRevisitBusy(false);
    }
  }

  function handleKeepOriginal(): void {
    setRevisitMode('kept');
    setRevisitError('');
    setRevisitMessage('Kept the original record. Nothing was changed.');
  }

  function handleDismissRevisit(): void {
    setRevisitMode('dismissed');
    setRevisitError('');
    setRevisitMessage('');
  }

  function toggleReviewChange(changeId: string): void {
    setSelectedChangeIds((previous) => {
      const next = new Set(previous);
      if (next.has(changeId)) next.delete(changeId);
      else next.add(changeId);
      return next;
    });
  }

  async function handleManualCapture(tabId: number | null, tabUrl: string, tabTitle: string) {
    try {
      const blank = createEmptyCandidate(tabUrl, tabTitle);
      await openCapturePage(blank, tabId);
      window.close();
    } catch {
      // Keep popup open; the error state already explains the issue.
    }
  }

  async function handleOpenLibrary() {
    try {
      await openDashboard();
      window.close();
    } catch {
      // Ignore; user can open from toolbar.
    }
  }

  async function handleOpenBulkImporter(
    discovery: RetailerListDiscoveryResult,
    tabUrl: string,
    tabId: number,
  ) {
    try {
      const key = storeImportHandoff(discoveryToHandoff(discovery, tabUrl, tabId));
      const url = browser.runtime.getURL(`/import.html?import=${encodeURIComponent(key)}`);
      await browser.tabs.create({ url });
      window.close();
    } catch {
      // Keep popup open.
    }
  }

  const readyImageUrls =
    state.status === 'ready' ? state.candidate.images.map((image) => image.url) : [];
  const readyChosenImage = readyImageUrls.includes(selectedImageUrl)
    ? selectedImageUrl
    : (readyImageUrls[0] ?? '');
  const readyChosenIndex = Math.max(0, readyImageUrls.indexOf(readyChosenImage));
  const popupFolderOptions = useMemo(() => folderSelectOptions(folders), [folders]);

  function cyclePreviewImage(direction: -1 | 1): void {
    if (readyImageUrls.length <= 1) return;
    const next =
      readyImageUrls[(readyChosenIndex + direction + readyImageUrls.length) % readyImageUrls.length];
    if (next) setSelectedImageUrl(next);
  }

  return (
    <main class="popup">
      <header class="popup__header">
        <BrandMark variant="symbol" class="popup__mark" />
        <div>
          <h1 class="popup__title">Custodarium</h1>
          <p class="muted popup__byline">by Attalos</p>
        </div>
        <span class="popup__version muted">v{getAppVersion()}</span>
      </header>

      {state.status === 'loading' ? (
        <p class="popup__status" role="status">
          {state.message ?? 'Reading product information from this page…'}
        </p>
      ) : null}

      {state.status === 'list-ready' ? (
        <section class="popup__preview" aria-label="Bulk import preview">
          <p class="popup__eyebrow">Bulk import preview</p>
          <h2 class="popup__product-name">
            {state.discovery.pageType === 'wishlist'
              ? 'Wishlist detected'
              : state.discovery.pageType === 'watchlist'
                ? 'Watchlist detected'
                : state.discovery.retailer === 'amazon'
                  ? 'Cart / Saved for Later detected'
                  : 'Cart detected'}
          </h2>
          <p class="muted popup__meta">
            {state.discovery.items.length} product
            {state.discovery.items.length === 1 ? '' : 's'} found on this page
            {state.discovery.nextPageUrl ? ' · more pages available in the importer' : ''}
          </p>
          {state.scanLimited ? (
            <p class="muted popup__meta">
              The automatic list scan stopped at its limit, so only the products loaded so far
              are shown. Scroll further on the page and reopen Custodarium for the rest.
            </p>
          ) : null}
          {state.scrolledList ? (
            <p class="muted popup__meta">
              Custodarium scrolled through the list to load lazily rendered products, then returned
              the tab to your previous scroll position.
            </p>
          ) : null}
          <ul class="popup__import-list">
            {state.discovery.items.slice(0, 4).map((item) => (
              <li key={`${item.retailerProductId}:${item.url}`}>{item.title}</li>
            ))}
            {state.discovery.items.length > 4 ? (
              <li class="muted">…and {state.discovery.items.length - 4} more</li>
            ) : null}
          </ul>
          <div class="popup__actions">
            <button
              type="button"
              class="popup__primary"
              onClick={() =>
                void handleOpenBulkImporter(state.discovery, state.tabUrl, state.tabId)
              }
            >
              Open bulk importer
            </button>
          </div>
          <p class="muted popup__hint">
            Preview, select items and choose a destination folder before importing. Product
            pages are read in the background using this list tab — no extra tabs open and no
            retailer account changes are made.
          </p>
        </section>
      ) : null}

      {state.status === 'ready' ? (
        <section class="popup__preview" aria-label="Capture preview">
          <p class="popup__eyebrow">Capture preview</p>
          <h2 class="popup__product-name">{state.candidate.name}</h2>
          <p class="muted popup__meta">
            {state.candidate.retailer}
            {state.candidate.priceAmount && state.candidate.priceCurrency
              ? ` · ${state.candidate.priceAmount} ${state.candidate.priceCurrency}`
              : ''}
          </p>
          {Object.keys(state.candidate.selectedVariation).length > 0 ? (
            <p class="popup__chips">
              {Object.entries(state.candidate.selectedVariation).map(([key, value]) => (
                <span class="popup__chip" key={key}>
                  {key}: {value}
                </span>
              ))}
            </p>
          ) : null}
          {readyImageUrls.length > 0 ? (
            <div class="popup__thumb">
              <div class="popup__thumb-frame">
                <PopupThumbnail url={readyChosenImage} alt={state.candidate.name} />
              </div>
              <div class="popup__thumb-controls">
                <button
                  type="button"
                  class="popup__thumb-arrow"
                  aria-label="Previous thumbnail"
                  title="Previous thumbnail"
                  disabled={readyImageUrls.length <= 1}
                  onClick={() => cyclePreviewImage(-1)}
                >
                  ‹
                </button>
                <span class="popup__thumb-count" aria-live="polite">
                  {readyChosenIndex + 1}/{readyImageUrls.length}
                </span>
                <button
                  type="button"
                  class="popup__thumb-arrow"
                  aria-label="Next thumbnail"
                  title="Next thumbnail"
                  disabled={readyImageUrls.length <= 1}
                  onClick={() => cyclePreviewImage(1)}
                >
                  ›
                </button>
              </div>
              <p class="muted popup__thumb-hint">Use arrows to choose the saved thumbnail image.</p>
            </div>
          ) : null}
          <p class="muted popup__media-summary">
            {state.candidate.images.length > 0
              ? `${state.candidate.images.length} image candidate${state.candidate.images.length === 1 ? '' : 's'} - chosen thumbnail saved as primary`
              : 'No image candidates detected'}
            {state.candidate.documents.length > 0
              ? ` · ${state.candidate.documents.length} document candidate${state.candidate.documents.length === 1 ? '' : 's'}`
              : ''}
            {state.candidate.specifications.length > 0
              ? ` · ${state.candidate.specifications.length} specification${state.candidate.specifications.length === 1 ? '' : 's'}`
              : ''}
          </p>

          {state.duplicate ? (
            <p class="popup__notice popup__notice--warning" role="status">
              Already archived on {state.duplicate.capturedAt.slice(0, 10)} as "
              {state.duplicate.name}". Existing records are not overwritten.
            </p>
          ) : null}

          {state.duplicate && revisitEnabled && revisitMode !== 'dismissed' ? (
            <section class="popup__revisit" aria-label="Revisit changes">
              {revisitMessage ? (
                <p class="popup__notice popup__notice--success" role="status">
                  {revisitMessage}
                </p>
              ) : null}
              {revisitError ? (
                <p class="popup__notice popup__notice--warning" role="alert">
                  {revisitError}
                </p>
              ) : null}
              {revisitMode === 'summary' && revisitDiff ? (
                revisitDiff.hasChanges ? (
                  <>
                    <p class="popup__revisit-summary">
                      {revisitDiff.changes.length} possible update
                      {revisitDiff.changes.length === 1 ? '' : 's'} from this page. Nothing is
                      overwritten without your approval.
                    </p>
                    <div class="popup__actions">
                      <button
                        type="button"
                        class="popup__primary"
                        disabled={revisitBusy}
                        onClick={() =>
                          void applyRevisitSelection(
                            revisitDiff.changes.map((change) => change.id),
                          )
                        }
                      >
                        {revisitBusy ? 'Updating...' : 'Update All'}
                      </button>
                      <button
                        type="button"
                        class="popup__secondary"
                        disabled={revisitBusy}
                        onClick={() => {
                          setSelectedChangeIds(
                            new Set(revisitDiff.changes.map((change) => change.id)),
                          );
                          setRevisitMode('review');
                        }}
                      >
                        Review Changes
                      </button>
                      <button
                        type="button"
                        class="popup__secondary"
                        disabled={revisitBusy}
                        onClick={handleKeepOriginal}
                      >
                        Keep Original
                      </button>
                      <button
                        type="button"
                        class="popup__link"
                        disabled={revisitBusy}
                        onClick={handleDismissRevisit}
                      >
                        Dismiss
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p class="popup__revisit-summary">No new differences detected on this page.</p>
                    <div class="popup__actions">
                      <button
                        type="button"
                        class="popup__secondary"
                        disabled={revisitBusy}
                        onClick={handleKeepOriginal}
                      >
                        Keep Original
                      </button>
                      <button
                        type="button"
                        class="popup__link"
                        disabled={revisitBusy}
                        onClick={handleDismissRevisit}
                      >
                        Dismiss
                      </button>
                    </div>
                  </>
                )
              ) : null}
              {revisitMode === 'review' && revisitDiff ? (
                <>
                  <p class="popup__revisit-summary">
                    Select the changes to apply. Existing files, notes, folders and tags are always
                    kept.
                  </p>
                  <ul class="popup__revisit-list">
                    {revisitDiff.changes.map((change) => (
                      <li class="popup__revisit-item" key={change.id}>
                        <label class="popup__revisit-check">
                          <input
                            type="checkbox"
                            checked={selectedChangeIds.has(change.id)}
                            disabled={revisitBusy}
                            onChange={() => toggleReviewChange(change.id)}
                          />
                          <span>
                            <strong>{revisitChangeLabel(change)}</strong>
                            <span class="popup__revisit-old">
                              Current: {change.oldDisplay}
                            </span>
                            <span class="popup__revisit-new">
                              New: {change.newDisplay}
                            </span>
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                  <div class="popup__actions">
                    <button
                      type="button"
                      class="popup__primary"
                      disabled={revisitBusy || selectedChangeIds.size === 0}
                      onClick={() => void applyRevisitSelection([...selectedChangeIds])}
                    >
                      {revisitBusy
                        ? 'Updating...'
                        : `Apply selected (${selectedChangeIds.size})`}
                    </button>
                    <button
                      type="button"
                      class="popup__secondary"
                      disabled={revisitBusy}
                      onClick={() => setRevisitMode('summary')}
                    >
                      Cancel
                    </button>
                  </div>
                </>
              ) : null}
              {revisitMode === 'kept' || revisitMode === 'applied' ? (
                <div class="popup__actions">
                  <button
                    type="button"
                    class="popup__secondary"
                    onClick={handleDismissRevisit}
                  >
                    Dismiss
                  </button>
                </div>
              ) : null}
            </section>
          ) : null}

          <label class="popup__snapshot-option">
            <input
              type="checkbox"
              checked={snapshotRequested}
              disabled={revisitBusy}
              onChange={(event) => setSnapshotRequested(event.currentTarget.checked)}
            />
            <span>
              <strong>Save sanitised static snapshot</strong>
              <span class="muted">
                Inert local HTML copy of this page; scripts, forms, images and remote content are
                removed. {snapshotEnabledDefault ? 'Enabled by default in Snapshot settings.' : 'Off by default.'}
              </span>
            </span>
          </label>

          <div class="popup__folder">
            <label class="popup__field">
              <span>Save to folder</span>
              <select
                aria-label="Destination folder"
                value={destinationFolderId}
                disabled={folderBusy}
                onChange={(event) => setDestinationFolderId(event.currentTarget.value)}
              >
                <option value="">No folder (Unsorted)</option>
                {popupFolderOptions.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              class="popup__secondary"
              disabled={folderBusy}
              aria-expanded={creatingFolder}
              onClick={() => {
                setCreatingFolder((previous) => !previous);
                setFolderError('');
              }}
            >
              {creatingFolder ? 'Cancel new folder' : 'New folder'}
            </button>
          </div>
          {creatingFolder ? (
            <form class="popup__new-folder" onSubmit={(event) => void handleCreateFolder(event)}>
              <label class="popup__field">
                <span>New folder name</span>
                <input
                  aria-label="New folder name"
                  maxLength={120}
                  value={newFolderName}
                  placeholder="e.g. Living room ideas"
                  onInput={(event) => setNewFolderName(event.currentTarget.value)}
                />
              </label>
              <label class="popup__field">
                <span>Parent folder</span>
                <select
                  aria-label="New folder parent"
                  value={newFolderParentId}
                  disabled={folderBusy}
                  onChange={(event) => setNewFolderParentId(event.currentTarget.value)}
                >
                  <option value="">None (top level)</option>
                  {popupFolderOptions.map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folder.label}
                    </option>
                  ))}
                </select>
              </label>
              {folderError ? (
                <p class="popup__notice popup__notice--warning" role="alert">
                  {folderError}
                </p>
              ) : null}
              <button
                type="submit"
                class="popup__secondary"
                disabled={folderBusy || !newFolderName.trim()}
              >
                {folderBusy ? 'Creating folder...' : 'Create folder'}
              </button>
            </form>
          ) : null}

          <div class="popup__actions">
            <button
              type="button"
              class="popup__primary"
              disabled={Boolean(state.duplicate)}
              onClick={() => void handleQuickSave(state.candidate, state.tabId, readyChosenImage)}
            >
              Quick Save
            </button>
            <button
              type="button"
              class="popup__secondary"
              onClick={() =>
                void handleAdvancedSave(state.candidate, state.tabId, readyChosenImage)
              }
            >
              Advanced Save
            </button>
          </div>
          <p class="muted popup__hint">
            Quick Save stores metadata and the chosen thumbnail image only. Advanced Save lets
            you edit fields, choose up to two extra images and select documents.
          </p>
        </section>
      ) : null}

      {state.status === 'saving' ? (
        <p class="popup__status" role="status">
          Downloading selected media (if requested) and saving locally…
        </p>
      ) : null}

      {state.status === 'saved' ? (
        <section class="popup__preview" aria-label="Save complete" role="status">
          <p class="popup__eyebrow">Saved</p>
          <h2 class="popup__product-name">{state.result.product.name}</h2>
          <p class="muted">
            {state.result.imageCount} image{state.result.imageCount === 1 ? '' : 's'} and{' '}
            {state.result.documentCount} document{state.result.documentCount === 1 ? '' : 's'}{' '}
            stored locally offline.
            {state.result.snapshotSaved ? ' A sanitised static snapshot was also stored.' : ''}
          </p>
          {state.result.snapshotError ? (
            <p class="popup__notice popup__notice--warning" role="status">
              Snapshot not saved: {state.result.snapshotError}
            </p>
          ) : null}
          <div class="popup__actions">
            <button type="button" class="popup__primary" onClick={() => void handleOpenLibrary()}>
              Open library preview
            </button>
          </div>
        </section>
      ) : null}

      {state.status === 'error' ? (
        <section class="popup__preview" aria-label="Capture unavailable">
          <p class="popup__notice popup__notice--warning" role="alert">
            {state.message}
          </p>
          <div class="popup__actions">
            <button
              type="button"
              class="popup__secondary"
              onClick={() => void handleManualCapture(state.tabId, state.tabUrl, state.tabTitle)}
            >
              Manual capture
            </button>
            <button type="button" class="popup__secondary" onClick={() => void handleOpenLibrary()}>
              Open library preview
            </button>
          </div>
        </section>
      ) : null}

      {state.status === 'save-error' ? (
        <section class="popup__preview" aria-label="Save failed">
          <p class="popup__notice popup__notice--warning" role="alert">
            {state.message}
          </p>
          {state.failures && state.failures.length > 0 ? (
            <ul class="popup__failures">
              {state.failures.map((failure) => (
                <li key={`${failure.kind}:${failure.url}`}>
                  {failure.url}: {failure.message}
                </li>
              ))}
            </ul>
          ) : null}
          <div class="popup__actions">
            <button
              type="button"
              class="popup__primary"
              onClick={() => void handleAdvancedSave(state.candidate, state.tabId)}
            >
              Open Advanced Save
            </button>
          </div>
        </section>
      ) : null}

      {state.status !== 'error' && state.status !== 'list-ready' ? (
        <button
          type="button"
          class="popup__link"
          onClick={() => {
            const tabId = 'tabId' in state ? state.tabId : null;
            const tabUrl =
              'candidate' in state ? state.candidate.sourceUrl : '';
            const tabTitle =
              'candidate' in state ? state.candidate.pageTitle : '';
            void handleManualCapture(tabId, tabUrl, tabTitle);
          }}
        >
          Capture manually instead
        </button>
      ) : null}

      <footer class="popup__footer muted">Preserve what you discover.</footer>
    </main>
  );
}
