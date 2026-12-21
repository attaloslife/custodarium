import { useEffect, useMemo, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { BrandMark } from '../../components/BrandMark';
import { getDatabase } from '../../database/client';
import {
  createFolder,
  listFolders,
  type FolderRecord,
  type ProductRecord,
} from '../../database';
import { buildFolderTree } from '../../dashboard/filters';
import { findDuplicateProduct } from '../../capture/duplicates';
import {
  AssetFetchAggregateError,
  DuplicateProductError,
  MediaPermissionError,
  type AssetFetchFailure,
} from '../../capture/errors';
import { storeCaptureHandoff } from '../../capture/handoff';
import { normalizeCandidate } from '../../capture/normalize';
import { requestMediaPermissions } from '../../capture/permissions';
import {
  resolveSelectionForPermissions,
  saveCapturedProduct,
  type SavedCaptureResult,
} from '../../capture/save';
import { createEmptyCandidate, type ExtractedCandidate } from '../../capture/types';
import { discoveryToHandoff, storeImportHandoff } from '../../bulk/handoff';
import { getAppVersion, openDashboard } from '../../utils/extension';
import { captureAdapterForUrl, listDiscoveryAdapterForUrl } from '../../retailers/registry';
import type { RetailerListDiscoveryResult } from '../../retailers/shared/types';
import { extractPageProduct } from '../../retailers/universal/extract-page';

type PopupState =
  | { status: 'loading' }
  | { status: 'error'; message: string; tabId: number | null; tabUrl: string; tabTitle: string }
  | {
      status: 'list-ready';
      discovery: RetailerListDiscoveryResult;
      tabId: number;
      tabUrl: string;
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
): Promise<void> {
  const key = storeCaptureHandoff(candidate, tabId, primaryImageUrl, destinationFolderId);
  const url = browser.runtime.getURL(`/capture.html?capture=${encodeURIComponent(key)}`);
  await browser.tabs.create({ url });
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

function describeError(error: unknown): {
  message: string;
  failures?: AssetFetchFailure[];
} {
  if (error instanceof DuplicateProductError) {
    return { message: error.message };
  }
  if (error instanceof MediaPermissionError) {
    return {
      message:
        'Permission to download the selected image origin(s) was not granted. Use Advanced Save to save metadata only or try again.',
    };
  }
  if (error instanceof AssetFetchAggregateError) {
    return {
      message: `${error.message} Use Advanced Save to deselect failed items and try again.`,
      failures: error.failures,
    };
  }
  return { message: error instanceof Error ? error.message : 'Capture failed.' };
}

export function App() {
  const [state, setState] = useState<PopupState>({ status: 'loading' });
  const [selectedImageUrl, setSelectedImageUrl] = useState('');
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [destinationFolderId, setDestinationFolderId] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderParentId, setNewFolderParentId] = useState('');
  const [folderError, setFolderError] = useState('');
  const [folderBusy, setFolderBusy] = useState(false);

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
          const injection = await browser.scripting.executeScript({
            target: { tabId: tab.id },
            func: listAdapter.discover,
          });
          const discovery = injection[0]?.result as RetailerListDiscoveryResult | undefined;
          if (!discovery || discovery.items.length === 0) {
            throw new Error(
              'No products were found on this list page. Open a populated wishlist, watchlist or cart page to import.',
            );
          }
          if (!cancelled) {
            setState({
              status: 'list-ready',
              discovery,
              tabId: tab.id,
              tabUrl: listUrl,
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
        try {
          const db = await getDatabase();
          duplicate = await findDuplicateProduct(db, candidate);
        } catch {
          // Capture remains available; duplicate check repeats at save time.
        }
        if (!cancelled) {
          setSelectedImageUrl(candidate.images[0]?.url ?? '');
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
      const selection = {
        selectedImageUrls: chosen ? [chosen] : [],
        primaryImageUrl: chosen,
        selectedDocumentUrls: [] as string[],
      };
      const resolved = resolveSelectionForPermissions(candidate, selection);
      const urls = [...resolved.imageUrls, ...resolved.documentUrls];
      // Request permission immediately inside the click gesture.
      const permissionPromise = requestMediaPermissions(urls);
      setState({ status: 'saving', candidate, tabId });
      const permission = await permissionPromise;
      if (!permission.granted) {
        throw new MediaPermissionError(permission.origins);
      }
      const db = await getDatabase();
      const result = await saveCapturedProduct(db, candidate, {
        ...selection,
        destinationFolderId: destinationFolderId || null,
      });
      setState({ status: 'saved', result });
    } catch (error) {
      const described = describeError(error);
      setState({
        status: 'save-error',
        candidate,
        tabId,
        message: described.message,
        failures: described.failures,
      });
    }
  }

  async function handleAdvancedSave(
    candidate: ExtractedCandidate,
    tabId: number,
    chosenImageUrl?: string,
  ) {
    try {
      await openCapturePage(candidate, tabId, chosenImageUrl, destinationFolderId || undefined);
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
          Reading product information from this page…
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
        <section class="popup__preview" aria-label="Save complete">
          <p class="popup__eyebrow">Saved</p>
          <h2 class="popup__product-name">{state.result.product.name}</h2>
          <p class="muted">
            {state.result.imageCount} image{state.result.imageCount === 1 ? '' : 's'} and{' '}
            {state.result.documentCount} document{state.result.documentCount === 1 ? '' : 's'}{' '}
            stored locally offline.
          </p>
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
