import { useEffect, useState } from 'preact/hooks';
import { BrandMark } from '../../components/BrandMark';
import { buildFolderTree } from '../../dashboard/filters';
import { createFolder, listFolders, type FolderRecord } from '../../database';
import {
  AssetFetchAggregateError,
  CaptureValidationError,
  DuplicateProductError,
  MediaPermissionError,
  type AssetFetchFailure,
} from '../../capture/errors';
import { fileNameFromUrl } from '../../capture/fetch-asset';
import {
  loadCaptureHandoff,
  removeCaptureHandoff,
  type CaptureHandoff,
} from '../../capture/handoff';
import { normalizeCandidate } from '../../capture/normalize';
import { requestMediaPermissions } from '../../capture/permissions';
import {
  resolveSelectionForPermissions,
  saveCapturedProduct,
  type SavedCaptureResult,
} from '../../capture/save';
import { createEmptyCandidate, type ExtractedCandidate } from '../../capture/types';
import { getDatabase } from '../../database/client';
import { sanitizeSnapshotHtml } from '../../snapshots/sanitize';
import { openDashboard } from '../../utils/extension';

interface InitialCapture {
  key: string;
  loaded: boolean;
  handoff: CaptureHandoff;
}

function readInitialCapture(): InitialCapture {
  const key = new URLSearchParams(window.location.search).get('capture') ?? '';
  const handoff = key ? loadCaptureHandoff(key) : null;
  if (handoff) return { key, loaded: true, handoff };
  return {
    key,
    loaded: false,
    handoff: { candidate: createEmptyCandidate(), tabId: null },
  };
}

type SaveState =
  | { status: 'idle' }
  | { status: 'saving' }
  | { status: 'error'; message: string; failures?: AssetFetchFailure[] }
  | { status: 'saved'; result: SavedCaptureResult };

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
  } catch {
    return false;
  }
}

function folderSelectOptions(folders: FolderRecord[]): Array<{ id: string; label: string }> {
  const options: Array<{ id: string; label: string }> = [];
  const visit = (nodes: ReturnType<typeof buildFolderTree>) => {
    for (const node of nodes) {
      options.push({
        id: node.folder.id,
        label: `${'— '.repeat(node.depth)}${node.folder.name}`,
      });
      visit(node.children);
    }
  };
  visit(buildFolderTree(folders));
  return options;
}

function CaptureThumbnail({ url, alt }: { url: string; alt: string }) {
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
  if (objectUrl) return <img class="capture__thumb-image" src={objectUrl} alt={alt} />;
  return (
    <span class="capture__thumb-placeholder">
      {failed ? 'Thumbnail unavailable' : 'Loading...'}
    </span>
  );
}

function describeSaveError(error: unknown): { message: string; failures?: AssetFetchFailure[] } {
  if (
    error instanceof DuplicateProductError ||
    error instanceof MediaPermissionError ||
    error instanceof CaptureValidationError
  ) {
    return { message: error.message };
  }
  if (error instanceof AssetFetchAggregateError) {
    return { message: error.message, failures: error.failures };
  }
  return { message: error instanceof Error ? error.message : 'Could not save this product.' };
}

export function App() {
  const [initial] = useState(readInitialCapture);
  const [draft, setDraft] = useState<ExtractedCandidate>(initial.handoff.candidate);
  const [variationRows, setVariationRows] = useState<Array<{ key: string; value: string }>>(() =>
    Object.entries(initial.handoff.candidate.selectedVariation).map(([key, value]) => ({
      key,
      value,
    })),
  );
  const handoffPrimaryImageUrl =
    initial.handoff.primaryImageUrl &&
    initial.handoff.candidate.images.some(
      (image) => image.url === initial.handoff.primaryImageUrl,
    )
      ? initial.handoff.primaryImageUrl
      : '';
  const firstImageUrl = handoffPrimaryImageUrl || initial.handoff.candidate.images[0]?.url || '';
  const [selectedImageUrls, setSelectedImageUrls] = useState<string[]>(
    firstImageUrl ? [firstImageUrl] : [],
  );
  const [primaryImageUrl, setPrimaryImageUrl] = useState(firstImageUrl);
  const [selectedDocumentUrls, setSelectedDocumentUrls] = useState<string[]>([]);
  const [saveSnapshot, setSaveSnapshot] = useState(Boolean(initial.handoff.snapshotHtml));
  const [newImageUrl, setNewImageUrl] = useState('');
  const [newDocumentUrl, setNewDocumentUrl] = useState('');
  const [formNotice, setFormNotice] = useState('');
  const [saveState, setSaveState] = useState<SaveState>({ status: 'idle' });
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [destinationFolderId, setDestinationFolderId] = useState(
    initial.handoff.destinationFolderId ?? '',
  );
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
        if (!active) return;
        setFolders(loaded);
        const handoffFolderId = initial.handoff.destinationFolderId ?? '';
        if (handoffFolderId && !loaded.some((folder) => folder.id === handoffFolderId)) {
          setDestinationFolderId('');
        }
      })
      .catch(() => {
        if (active) setFolders([]);
      });
    return () => {
      active = false;
    };
  }, [initial.handoff.destinationFolderId]);

  async function handleCreateFolder(): Promise<void> {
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

  const folderOptions = folderSelectOptions(folders);

  function updateField(
    field: keyof ExtractedCandidate,
    value: string,
  ): void {
    setDraft((previous) => ({ ...previous, [field]: value }));
  }

  function selectPrimaryImage(url: string): void {
    if (!draft.images.some((image) => image.url === url)) return;
    setPrimaryImageUrl(url);
    setSelectedImageUrls([url]);
    setFormNotice('');
  }

  function toggleDocument(url: string, checked: boolean): void {
    setSelectedDocumentUrls((previous) => {
      if (checked) {
        if (previous.includes(url)) return previous;
        if (previous.length >= 20) {
          setFormNotice('You can select at most 20 documents per capture.');
          return previous;
        }
        return [...previous, url];
      }
      return previous.filter((entry) => entry !== url);
    });
  }

  function addManualImage(): void {
    const url = newImageUrl.trim();
    if (!isHttpUrl(url)) {
      setFormNotice('Enter a valid http(s) image URL.');
      return;
    }
    if (draft.images.some((image) => image.url === url)) {
      setFormNotice('That image URL is already in the candidate list.');
      return;
    }
    if (draft.images.length >= 30) {
      setFormNotice('Image candidate limit reached.');
      return;
    }
    setDraft((previous) => ({
      ...previous,
      images: [...previous.images, { url, alt: '', source: 'manual' }],
    }));
    setNewImageUrl('');
    setFormNotice('');
    if (!primaryImageUrl) {
      setPrimaryImageUrl(url);
      setSelectedImageUrls([url]);
    }
  }

  function addManualDocument(): void {
    const url = newDocumentUrl.trim();
    if (!isHttpUrl(url)) {
      setFormNotice('Enter a valid http(s) document URL.');
      return;
    }
    if (draft.documents.some((document) => document.url === url)) {
      setFormNotice('That document URL is already in the candidate list.');
      return;
    }
    if (draft.documents.length >= 30) {
      setFormNotice('Document candidate limit reached.');
      return;
    }
    setDraft((previous) => ({
      ...previous,
      documents: [
        ...previous.documents,
        { url, label: fileNameFromUrl(url, 'Document'), source: 'manual' },
      ],
    }));
    setNewDocumentUrl('');
    setFormNotice('');
  }

  function removeDocumentCandidate(url: string): void {
    setDraft((previous) => ({
      ...previous,
      documents: previous.documents.filter((document) => document.url !== url),
    }));
    setSelectedDocumentUrls((previous) => previous.filter((entry) => entry !== url));
  }

  function updateVariationRow(index: number, part: 'key' | 'value', value: string): void {
    setVariationRows((rows) =>
      rows.map((row, rowIndex) => (rowIndex === index ? { ...row, [part]: value } : row)),
    );
  }

  function addVariationRow(): void {
    setVariationRows((rows) => (rows.length >= 20 ? rows : [...rows, { key: '', value: '' }]));
  }

  function removeVariationRow(index: number): void {
    setVariationRows((rows) => rows.filter((_, rowIndex) => rowIndex !== index));
  }

  async function handleSave(event: Event): Promise<void> {
    event.preventDefault();
    if (saveState.status === 'saving') return;

    let candidateWithVariations: ExtractedCandidate;
    try {
      const manualPriceAmount = draft.priceAmount.trim().replace(',', '.');
      const manualPriceCurrency = draft.priceCurrency.trim().toUpperCase();
      if (
        manualPriceAmount &&
        (!/^\d+(?:\.\d+)?$/.test(manualPriceAmount) ||
          !/^[A-Z]{3}$/.test(manualPriceCurrency))
      ) {
        throw new CaptureValidationError(
          'Price must be a decimal amount with a three-letter currency code, or left empty.',
        );
      }
      candidateWithVariations = {
        ...draft,
        selectedVariation: Object.fromEntries(
          variationRows
            .map((row) => [row.key.trim(), row.value.trim()] as const)
            .filter(([key, value]) => key && value),
        ),
      };
      const normalized = normalizeCandidate(candidateWithVariations);
      const selection = {
        selectedImageUrls,
        primaryImageUrl,
        selectedDocumentUrls,
      };
      const resolved = resolveSelectionForPermissions(normalized, selection);
      const urls = [...resolved.imageUrls, ...resolved.documentUrls];
      // Request host permission synchronously within the save click gesture.
      const permissionPromise = requestMediaPermissions(urls);
      setDraft(normalized);
      setSaveState({ status: 'saving' });

      const permission = await permissionPromise;
      if (!permission.granted) {
        throw new MediaPermissionError(permission.origins);
      }
      const db = await getDatabase();
      const snapshotHtml =
        saveSnapshot && initial.handoff.snapshotHtml
          ? sanitizeSnapshotHtml(initial.handoff.snapshotHtml)
          : '';
      const result = await saveCapturedProduct(db, normalized, {
        selectedImageUrls: resolved.imageUrls,
        primaryImageUrl: resolved.primaryImageUrl,
        selectedDocumentUrls: resolved.documentUrls,
        destinationFolderId: destinationFolderId || null,
        ...(snapshotHtml ? { snapshotHtml } : {}),
      });
      if (initial.key) removeCaptureHandoff(initial.key);
      setSaveState({ status: 'saved', result });
    } catch (error) {
      const described = describeSaveError(error);
      setSaveState({ status: 'error', message: described.message, failures: described.failures });
    }
  }

  async function handleOpenLibrary(): Promise<void> {
    await openDashboard();
  }

  return (
    <div class="capture">
      <header class="capture__header">
        <BrandMark variant="horizontal" class="capture__logo" />
        <div class="capture__heading">
          <p class="capture__eyebrow">Advanced Save</p>
          <h1>{initial.loaded ? 'Review captured product' : 'Manual capture'}</h1>
        </div>
      </header>

      {!initial.loaded ? (
        <p class="capture__notice">
          No page data was loaded. Fill in the fields below to capture this product manually.
        </p>
      ) : null}

      {saveState.status === 'saved' ? (
        <section class="capture__card capture__success" aria-labelledby="saved-title" role="status">
          <h2 id="saved-title">Saved offline</h2>
          <p>
            <strong>{saveState.result.product.name}</strong> was saved
            {saveState.result.folderId
              ? ` in folder “${
                  folders.find((folder) => folder.id === saveState.result.folderId)?.name ??
                  'selected folder'
                }”`
              : ''}{' '}
            with{' '}
            {saveState.result.imageCount} image{saveState.result.imageCount === 1 ? '' : 's'} and{' '}
            {saveState.result.documentCount} document
            {saveState.result.documentCount === 1 ? '' : 's'}
            {saveState.result.specificationCount > 0
              ? ` and ${saveState.result.specificationCount} specification${
                  saveState.result.specificationCount === 1 ? '' : 's'
                }`
              : ''}{' '}
            (
            {saveState.result.totalAssetBytes >= 1024
              ? `${(saveState.result.totalAssetBytes / 1024).toFixed(1)} KB`
              : `${saveState.result.totalAssetBytes} bytes`}{' '}
            original media stored; {saveState.result.deduplicatedAssetCount} existing asset
            {saveState.result.deduplicatedAssetCount === 1 ? '' : 's'} deduplicated).
            {saveState.result.snapshotSaved
              ? ' A sanitised static snapshot was also stored.'
              : ''}
            {saveState.result.snapshotError
              ? ` Snapshot not saved: ${saveState.result.snapshotError}`
              : ''}
          </p>
          <div class="capture__actions">
            <button type="button" class="capture__primary" onClick={() => void handleOpenLibrary()}>
              Open library preview
            </button>
          </div>
        </section>
      ) : (
        <form class="capture__form" onSubmit={(event) => void handleSave(event)} noValidate>
          {saveState.status === 'error' ? (
            <section class="capture__card capture__error" role="alert">
              <p>{saveState.message}</p>
              {saveState.failures && saveState.failures.length > 0 ? (
                <ul>
                  {saveState.failures.map((failure) => (
                    <li key={`${failure.kind}:${failure.url}`}>
                      {failure.url}: {failure.message}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}

          {formNotice ? (
            <p class="capture__notice" role="status">
              {formNotice}
            </p>
          ) : null}

          <section class="capture__card" aria-labelledby="details-heading">
            <h2 id="details-heading">Product details</h2>
            <div class="capture__details-layout">
              <aside class="capture__thumb-panel" aria-label="Possible thumbnails">
                <div class="capture__thumb-panel-header">
                  <h3>Thumbnail</h3>
                  <span class="muted">
                    {draft.images.length} candidate{draft.images.length === 1 ? '' : 's'}
                  </span>
                </div>
                {draft.images.length === 0 ? (
                  <p class="muted">No image candidates detected.</p>
                ) : (
                  <ul class="capture__thumb-grid">
                    {draft.images.map((image) => {
                      const selected = primaryImageUrl === image.url;
                      return (
                        <li class="capture__thumb-item" key={image.url}>
                          <button
                            type="button"
                            class={`capture__thumb-choice ${selected ? 'is-selected' : ''}`}
                            aria-label={`Use thumbnail: ${image.alt || image.url}`}
                            aria-pressed={selected}
                            onClick={() => selectPrimaryImage(image.url)}
                          >
                            <CaptureThumbnail
                              url={image.url}
                              alt={image.alt || draft.name || 'Product thumbnail'}
                            />
                            {selected ? (
                              <span class="capture__thumb-selected">Selected</span>
                            ) : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <div class="capture__thumb-add">
                  <input
                    type="url"
                    aria-label="Manual image URL"
                    placeholder="https://./original-image.jpg"
                    value={newImageUrl}
                    onInput={(event) => setNewImageUrl(event.currentTarget.value)}
                  />
                  <button type="button" class="capture__secondary" onClick={addManualImage}>
                    Add image URL
                  </button>
                </div>
                <p class="muted capture__hint">
                  Choose one thumbnail. Only the selected image is downloaded and saved.
                </p>
              </aside>
              <div class="capture__grid">
              <label class="capture__field capture__field--wide">
                <span>Product name *</span>
                <input
                  required
                  maxLength={600}
                  value={draft.name}
                  onInput={(event) => updateField('name', event.currentTarget.value)}
                />
              </label>
              <label class="capture__field">
                <span>Retailer *</span>
                <input
                  required
                  maxLength={200}
                  value={draft.retailer}
                  onInput={(event) => updateField('retailer', event.currentTarget.value)}
                />
              </label>
              <label class="capture__field">
                <span>Source URL *</span>
                <input
                  required
                  type="url"
                  maxLength={2048}
                  value={draft.sourceUrl}
                  onInput={(event) => updateField('sourceUrl', event.currentTarget.value)}
                />
              </label>
              <label class="capture__field">
                <span>Brand</span>
                <input
                  maxLength={300}
                  value={draft.brand}
                  onInput={(event) => updateField('brand', event.currentTarget.value)}
                />
              </label>
              <label class="capture__field">
                <span>Manufacturer</span>
                <input
                  maxLength={300}
                  value={draft.manufacturer}
                  onInput={(event) => updateField('manufacturer', event.currentTarget.value)}
                />
              </label>
              <label class="capture__field">
                <span>Model</span>
                <input
                  maxLength={200}
                  value={draft.model}
                  onInput={(event) => updateField('model', event.currentTarget.value)}
                />
              </label>
              <label class="capture__field">
                <span>Part number</span>
                <input
                  maxLength={200}
                  value={draft.partNumber}
                  onInput={(event) => updateField('partNumber', event.currentTarget.value)}
                />
              </label>
              <label class="capture__field">
                <span>SKU</span>
                <input
                  maxLength={200}
                  value={draft.sku}
                  onInput={(event) => updateField('sku', event.currentTarget.value)}
                />
              </label>
              <label class="capture__field">
                <span>Seller</span>
                <input
                  maxLength={300}
                  value={draft.seller}
                  onInput={(event) => updateField('seller', event.currentTarget.value)}
                />
              </label>
              <label class="capture__field">
                <span>Price</span>
                <input
                  inputMode="decimal"
                  maxLength={40}
                  placeholder="e.g. 19.99"
                  value={draft.priceAmount}
                  onInput={(event) => updateField('priceAmount', event.currentTarget.value)}
                />
              </label>
              <label class="capture__field">
                <span>Currency</span>
                <input
                  maxLength={3}
                  placeholder="EUR"
                  value={draft.priceCurrency}
                  onInput={(event) =>
                    updateField('priceCurrency', event.currentTarget.value.toUpperCase())
                  }
                />
              </label>
              <label class="capture__field">
                <span>Availability</span>
                <input
                  maxLength={60}
                  value={draft.availability}
                  onInput={(event) => updateField('availability', event.currentTarget.value)}
                />
              </label>
              <div class="capture__field capture__folder-field">
                <span>Save to folder</span>
                <div class="capture__folder-row">
                  <select
                    aria-label="Save to folder"
                    value={destinationFolderId}
                    disabled={folderBusy}
                    onChange={(event) => setDestinationFolderId(event.currentTarget.value)}
                  >
                    <option value="">No folder (Unsorted)</option>
                    {folderOptions.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    class="capture__secondary"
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
              </div>
              {creatingFolder ? (
                <div class="capture__new-folder capture__field--wide">
                  <label class="capture__field">
                    <span>New folder name</span>
                    <input
                      aria-label="New folder name"
                      maxLength={120}
                      value={newFolderName}
                      placeholder="e.g. Living room ideas"
                      onInput={(event) => setNewFolderName(event.currentTarget.value)}
                    />
                  </label>
                  <label class="capture__field">
                    <span>Parent folder</span>
                    <select
                      aria-label="New folder parent"
                      value={newFolderParentId}
                      disabled={folderBusy}
                      onChange={(event) => setNewFolderParentId(event.currentTarget.value)}
                    >
                      <option value="">None (top level)</option>
                      {folderOptions.map((folder) => (
                        <option key={folder.id} value={folder.id}>
                          {folder.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {folderError ? (
                    <p class="detail-notice detail-notice--error" role="alert">
                      {folderError}
                    </p>
                  ) : null}
                  <button
                    type="button"
                    class="capture__secondary"
                    disabled={folderBusy || !newFolderName.trim()}
                    onClick={() => void handleCreateFolder()}
                  >
                    {folderBusy ? 'Creating folder...' : 'Create folder'}
                  </button>
                </div>
              ) : null}
              <label class="capture__field capture__field--wide">
                <span>Description</span>
                <textarea
                  rows={3}
                  maxLength={5000}
                  value={draft.description}
                  onInput={(event) => updateField('description', event.currentTarget.value)}
                />
              </label>
              </div>
            </div>
          </section>

          <section class="capture__card" aria-labelledby="variation-heading">
            <div class="capture__section-header">
              <h2 id="variation-heading">Selected variation</h2>
              <button
                type="button"
                class="capture__secondary"
                onClick={addVariationRow}
                disabled={variationRows.length >= 20}
              >
                Add attribute
              </button>
            </div>
            <p class="muted capture__hint">
              Only the selected variation is archived. Edit or add attributes to identify it.
            </p>
            {variationRows.length === 0 ? (
              <p class="muted">No variation attributes detected.</p>
            ) : (
              <div class="capture__rows">
                {variationRows.map((row, index) => (
                  <div class="capture__row" key={index}>
                    <input
                      aria-label={`Variation attribute ${index + 1} name`}
                      placeholder="Attribute (e.g. Colour)"
                      maxLength={60}
                      value={row.key}
                      onInput={(event) =>
                        updateVariationRow(index, 'key', event.currentTarget.value)
                      }
                    />
                    <input
                      aria-label={`Variation attribute ${index + 1} value`}
                      placeholder="Selected value"
                      maxLength={200}
                      value={row.value}
                      onInput={(event) =>
                        updateVariationRow(index, 'value', event.currentTarget.value)
                      }
                    />
                    <button
                      type="button"
                      class="capture__secondary"
                      aria-label={`Remove variation attribute ${index + 1}`}
                      onClick={() => removeVariationRow(index)}
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section class="capture__card" aria-labelledby="specs-heading">
            <h2 id="specs-heading">Specifications ({draft.specifications.length})</h2>
            <p class="muted capture__hint">
              Extracted specifications are saved with the product. You can edit or delete them
              later in the library dashboard.
            </p>
            {draft.specifications.length === 0 ? (
              <p class="muted">No specifications detected.</p>
            ) : (
              <ul class="capture__spec-list">
                {draft.specifications.map((spec, index) => (
                  <li class="capture__spec-item" key={`${spec.name}-${index}`}>
                    <span>
                      <strong>{spec.name}</strong>: {spec.value}
                      {spec.unit ? ` ${spec.unit}` : ''}
                      <span class="muted"> ({spec.section})</span>
                    </span>
                    <button
                      type="button"
                      class="capture__link-button"
                      aria-label={`Remove specification ${spec.name}`}
                      onClick={() =>
                        setDraft((previous) => ({
                          ...previous,
                          specifications: previous.specifications.filter(
                            (_, specIndex) => specIndex !== index,
                          ),
                        }))
                      }
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section class="capture__card" aria-labelledby="documents-heading">
            <h2 id="documents-heading">Documents</h2>
            <p class="muted capture__hint">
              Datasheets, manuals and drawings are stored separately from the thumbnail image.
            </p>
            {draft.documents.length === 0 ? (
              <p class="muted">No document links detected. Add a document URL below if needed.</p>
            ) : (
              <ul class="capture__media-list">
                {draft.documents.map((document) => (
                  <li class="capture__media-item" key={document.url}>
                    <label class="capture__media-check">
                      <input
                        type="checkbox"
                        checked={selectedDocumentUrls.includes(document.url)}
                        onChange={(event) =>
                          toggleDocument(document.url, event.currentTarget.checked)
                        }
                      />
                      <span class="capture__media-url">
                        {document.label ? `${document.label} — ` : ''}
                        {document.url}
                      </span>
                    </label>
                    <button
                      type="button"
                      class="capture__link-button"
                      aria-label={`Remove document ${document.label || document.url}`}
                      onClick={() => removeDocumentCandidate(document.url)}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div class="capture__add-row">
              <input
                type="url"
                aria-label="Manual document URL"
                placeholder="https://…/datasheet.pdf"
                value={newDocumentUrl}
                onInput={(event) => setNewDocumentUrl(event.currentTarget.value)}
              />
              <button type="button" class="capture__secondary" onClick={addManualDocument}>
                Add document URL
              </button>
            </div>
          </section>

          {initial.handoff.snapshotHtml || initial.handoff.snapshotRequested ? (
            <section class="capture__card" aria-labelledby="snapshot-heading">
              <h2 id="snapshot-heading">Static snapshot</h2>
              {initial.handoff.snapshotHtml ? (
                <label class="capture__media-check">
                  <input
                    type="checkbox"
                    checked={saveSnapshot}
                    onChange={(event) => setSaveSnapshot(event.currentTarget.checked)}
                  />
                  <span>
                    Save a sanitised static snapshot of this page as inert local HTML. Scripts,
                    forms, images, media and remote content are removed.
                  </span>
                </label>
              ) : (
                <p class="muted">
                  A snapshot was requested but could not be captured; the product will be saved
                  without one.
                </p>
              )}
            </section>
          ) : null}

          <div class="capture__save-bar">
            <button
              type="submit"
              class="capture__primary"
              disabled={saveState.status === 'saving'}
            >
              {saveState.status === 'saving' ? 'Saving locally…' : 'Save to library'}
            </button>
            <p class="muted capture__hint">
              Missing fields remain empty. Existing records are never overwritten.
            </p>
          </div>
        </form>
      )}
    </div>
  );
}
