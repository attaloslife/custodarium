import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useFocusTrap } from '../../components/useFocusTrap';
import type {
  CustodariumDatabase,
  ProductAssetRecord,
  ProductRecord,
  SpecificationRecord,
} from '../../database';
import {
  addProductToFolder,
  addTagToProduct,
  createSpecification,
  createTag,
  deleteProductLink,
  deleteProductPermanently,
  deleteSpecification,
  linkProducts,
  removeProductAsset,
  removeProductFromFolder,
  removeTagFromProduct,
  restoreProduct,
  setPrimaryProductImage,
  trashProduct,
  updateProduct,
  type ProductChanges,
} from '../../database';
import { buildFolderTree, type FolderTreeNode } from '../../dashboard/filters';
import type { DashboardData } from '../../dashboard/types';
import { AssetBlobImage } from './AssetBlobImage';
import { AssetSize } from './AssetSize';
import { NotesEditor } from './NotesEditor';
import { downloadAsset, formatDate, formatPrice } from './utils';

type DetailTab = 'overview' | 'specifications' | 'gallery' | 'documents' | 'notes' | 'linked' | 'snapshot';

interface ProductDetailProps {
  db: CustodariumDatabase;
  product: ProductRecord;
  data: DashboardData;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onOpenProduct: (productId: string) => void;
}

interface OverviewDraft {
  name: string;
  brand: string;
  manufacturer: string;
  model: string;
  partNumber: string;
  sku: string;
  retailer: string;
  seller: string;
  sourceUrl: string;
  availability: string;
  priceAmount: string;
  priceCurrency: string;
  description: string;
}

function draftFromProduct(product: ProductRecord): OverviewDraft {
  return {
    name: product.name,
    brand: product.brand ?? '',
    manufacturer: product.manufacturer ?? '',
    model: product.model ?? '',
    partNumber: product.partNumber ?? '',
    sku: product.sku ?? '',
    retailer: product.retailer,
    seller: product.seller ?? '',
    sourceUrl: product.sourceUrl,
    availability: product.availability ?? '',
    priceAmount: product.price?.amount ?? '',
    priceCurrency: product.price?.currency ?? '',
    description: product.description ?? '',
  };
}

function emptyToUndefined(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function flattenFolders(nodes: FolderTreeNode[], result: Array<{ id: string; name: string }> = []) {
  for (const node of nodes) {
    result.push({ id: node.folder.id, name: `${'— '.repeat(node.depth)}${node.folder.name}` });
    flattenFolders(node.children, result);
  }
  return result;
}

export function ProductDetail({
  db,
  product,
  data,
  onClose,
  onChanged,
  onOpenProduct,
}: ProductDetailProps) {
  const [tab, setTab] = useState<DetailTab>('overview');
  const [draft, setDraft] = useState<OverviewDraft>(() => draftFromProduct(product));
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tagToAdd, setTagToAdd] = useState('');
  const [newTagName, setNewTagName] = useState('');
  const [linkTargetId, setLinkTargetId] = useState('');
  const panelRef = useRef<HTMLElement>(null);
  useFocusTrap(panelRef, true, onClose);

  useEffect(() => {
    setDraft(draftFromProduct(product));
  }, [product.id, product.updatedAt]);

  const productAssets = useMemo(
    () =>
      data.productAssets
        .filter((link) => link.productId === product.id)
        .sort((left, right) => left.displayOrder - right.displayOrder),
    [data.productAssets, product.id],
  );
  const imageLinks = productAssets.filter((link) => link.type === 'image');
  const documentLinks = productAssets.filter((link) => link.type !== 'image');
  const note = data.notes.find((entry) => entry.productId === product.id);
  const specifications = data.specifications
    .filter((spec) => spec.productId === product.id)
    .sort(
      (left, right) =>
        left.section.localeCompare(right.section) || left.displayOrder - right.displayOrder,
    );
  const tagIds = new Set(
    data.productTags
      .filter((membership) => membership.productId === product.id)
      .map((membership) => membership.tagId),
  );
  const assignedTags = data.tags.filter((tag) => tagIds.has(tag.id));
  const availableTags = data.tags
    .filter((tag) => !tagIds.has(tag.id))
    .sort((left, right) => left.name.localeCompare(right.name));
  const folderIds = new Set(
    data.productFolders
      .filter((membership) => membership.productId === product.id)
      .map((membership) => membership.folderId),
  );
  const folderOptions = flattenFolders(buildFolderTree(data.folders));
  const links = data.productLinks.filter(
    (link) => link.productIdA === product.id || link.productIdB === product.id,
  );
  const linkedIds = new Set(
    links.map((link) => (link.productIdA === product.id ? link.productIdB : link.productIdA)),
  );
  const linkCandidates = data.products
    .filter((candidate) => candidate.id !== product.id && !linkedIds.has(candidate.id))
    .sort((left, right) => left.name.localeCompare(right.name));

  async function mutate(action: () => Promise<unknown>, successMessage = ''): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      await onChanged();
      if (successMessage) setNotice(successMessage);
    } catch (mutationError) {
      setError(mutationError instanceof Error ? mutationError.message : 'Operation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveOverview(event: Event): Promise<void> {
    event.preventDefault();
    const amount = draft.priceAmount.trim().replace(',', '.');
    const currency = draft.priceCurrency.trim().toUpperCase();
    if (!draft.name.trim()) {
      setError('Product name is required.');
      return;
    }
    if (!draft.sourceUrl.trim()) {
      setError('Source URL is required.');
      return;
    }
    if (amount && (!/^\d+(?:\.\d+)?$/.test(amount) || !/^[A-Z]{3}$/.test(currency))) {
      setError('Price needs a decimal amount and a three-letter currency code.');
      return;
    }
    const changes: ProductChanges = {
      name: draft.name.trim(),
      brand: emptyToUndefined(draft.brand),
      manufacturer: emptyToUndefined(draft.manufacturer),
      model: emptyToUndefined(draft.model),
      partNumber: emptyToUndefined(draft.partNumber),
      sku: emptyToUndefined(draft.sku),
      retailer: draft.retailer.trim(),
      seller: emptyToUndefined(draft.seller),
      sourceUrl: draft.sourceUrl.trim(),
      availability: emptyToUndefined(draft.availability),
      description: emptyToUndefined(draft.description),
      price: amount ? { amount, currency } : undefined,
    };
    await mutate(() => updateProduct(db, product.id, changes), 'Product details saved.');
  }

  async function handleCreateTagAndAdd(): Promise<void> {
    const name = newTagName.trim();
    if (!name) return;
    await mutate(async () => {
      const tag = await createTag(db, { name });
      await addTagToProduct(db, product.id, tag.id);
      setNewTagName('');
    }, 'Tag created and added.');
  }

  async function handleAddExistingTag(): Promise<void> {
    if (!tagToAdd) return;
    await mutate(async () => {
      await addTagToProduct(db, product.id, tagToAdd);
      setTagToAdd('');
    }, 'Tag added.');
  }

  async function handleLinkProduct(): Promise<void> {
    if (!linkTargetId) return;
    await mutate(async () => {
      await linkProducts(db, product.id, linkTargetId, 'same_product');
      setLinkTargetId('');
    }, 'Products linked. Records remain independent.');
  }

  async function handleDeleteProduct(): Promise<void> {
    if (
      !window.confirm(
        'Permanently delete this product and any unreferenced images/documents? This cannot be undone.',
      )
    ) {
      return;
    }
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await deleteProductPermanently(db, product.id);
      await onChanged();
      onClose();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Could not delete product.');
      setBusy(false);
    }
  }

  const tabs: Array<{ key: DetailTab; label: string }> = [
    { key: 'overview', label: 'Overview' },
    { key: 'specifications', label: `Specifications (${specifications.length})` },
    { key: 'gallery', label: `Gallery (${imageLinks.length})` },
    { key: 'documents', label: `Documents (${documentLinks.length})` },
    { key: 'notes', label: 'Notes' },
    { key: 'linked', label: `Linked (${links.length})` },
    { key: 'snapshot', label: 'Snapshot' },
  ];

  return (
    <div
      class="detail-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={panelRef}
        class="detail-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="detail-title"
        tabIndex={-1}
      >
        <header class="detail-panel__header">
          <div>
            <p class="detail-panel__eyebrow muted">
              {product.retailer} · Captured {formatDate(product.capturedAt)}
            </p>
            <h2 id="detail-title">{product.name}</h2>
            <p class="detail-panel__source">
              <a href={product.sourceUrl} target="_blank" rel="noopener noreferrer">
                Original source
              </a>
              {product.price ? ` · ${formatPrice(product)}` : ''}
              {product.status === 'trashed' ? ' · In trash' : ''}
            </p>
          </div>
          <button
            type="button"
            class="detail-panel__close"
            data-autofocus
            onClick={onClose}
          >
            Close
          </button>
        </header>

        <div class="detail-tabs" role="tablist" aria-label="Product sections">
          {tabs.map((entry) => (
            <button
              key={entry.key}
              type="button"
              role="tab"
              aria-selected={tab === entry.key}
              class={`detail-tab ${tab === entry.key ? 'is-active' : ''}`}
              onClick={() => setTab(entry.key)}
            >
              {entry.label}
            </button>
          ))}
        </div>

        {error ? (
          <p class="detail-notice detail-notice--error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p class="detail-notice" role="status">
            {notice}
          </p>
        ) : null}

        <div class="detail-panel__body" role="tabpanel">
          {tab === 'overview' ? (
            <div class="detail-overview">
              <div class="detail-actions">
                <button
                  type="button"
                  class="capture__secondary"
                  disabled={busy}
                  onClick={() =>
                    void mutate(
                      () => updateProduct(db, product.id, { favourite: !product.favourite }),
                    )
                  }
                >
                  {product.favourite ? '★ Remove favourite' : '☆ Add to favourites'}
                </button>
                <button
                  type="button"
                  class="capture__secondary"
                  disabled={busy}
                  onClick={() =>
                    void mutate(() =>
                      updateProduct(db, product.id, { archived: !product.archived }),
                    )
                  }
                >
                  {product.archived ? 'Unarchive' : 'Archive'}
                </button>
                {product.status === 'trashed' ? (
                  <>
                    <button
                      type="button"
                      class="capture__secondary"
                      disabled={busy}
                      onClick={() => void mutate(() => restoreProduct(db, product.id))}
                    >
                      Restore from trash
                    </button>
                    <button
                      type="button"
                      class="capture__danger"
                      disabled={busy}
                      onClick={() => void handleDeleteProduct()}
                    >
                      Delete permanently
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    class="capture__secondary"
                    disabled={busy}
                    onClick={() => void mutate(() => trashProduct(db, product.id))}
                  >
                    Move to trash
                  </button>
                )}
              </div>

              <form class="detail-form" onSubmit={(event) => void handleSaveOverview(event)}>
                <div class="detail-form__grid">
                  <label class="capture__field detail-form__wide">
                    <span>Name *</span>
                    <input
                      value={draft.name}
                      maxLength={600}
                      onInput={(event) =>
                        setDraft({ ...draft, name: event.currentTarget.value })
                      }
                    />
                  </label>
                  <label class="capture__field">
                    <span>Retailer *</span>
                    <input
                      value={draft.retailer}
                      maxLength={200}
                      onInput={(event) =>
                        setDraft({ ...draft, retailer: event.currentTarget.value })
                      }
                    />
                  </label>
                  <label class="capture__field">
                    <span>Source URL *</span>
                    <input
                      value={draft.sourceUrl}
                      maxLength={2048}
                      onInput={(event) =>
                        setDraft({ ...draft, sourceUrl: event.currentTarget.value })
                      }
                    />
                  </label>
                  <label class="capture__field">
                    <span>Brand</span>
                    <input
                      value={draft.brand}
                      onInput={(event) =>
                        setDraft({ ...draft, brand: event.currentTarget.value })
                      }
                    />
                  </label>
                  <label class="capture__field">
                    <span>Manufacturer</span>
                    <input
                      value={draft.manufacturer}
                      onInput={(event) =>
                        setDraft({ ...draft, manufacturer: event.currentTarget.value })
                      }
                    />
                  </label>
                  <label class="capture__field">
                    <span>Model</span>
                    <input
                      value={draft.model}
                      onInput={(event) => setDraft({ ...draft, model: event.currentTarget.value })}
                    />
                  </label>
                  <label class="capture__field">
                    <span>Part number</span>
                    <input
                      value={draft.partNumber}
                      onInput={(event) =>
                        setDraft({ ...draft, partNumber: event.currentTarget.value })
                      }
                    />
                  </label>
                  <label class="capture__field">
                    <span>SKU</span>
                    <input
                      value={draft.sku}
                      onInput={(event) => setDraft({ ...draft, sku: event.currentTarget.value })}
                    />
                  </label>
                  <label class="capture__field">
                    <span>Seller</span>
                    <input
                      value={draft.seller}
                      onInput={(event) => setDraft({ ...draft, seller: event.currentTarget.value })}
                    />
                  </label>
                  <label class="capture__field">
                    <span>Price</span>
                    <input
                      value={draft.priceAmount}
                      inputMode="decimal"
                      onInput={(event) =>
                        setDraft({ ...draft, priceAmount: event.currentTarget.value })
                      }
                    />
                  </label>
                  <label class="capture__field">
                    <span>Currency</span>
                    <input
                      value={draft.priceCurrency}
                      maxLength={3}
                      onInput={(event) =>
                        setDraft({
                          ...draft,
                          priceCurrency: event.currentTarget.value.toUpperCase(),
                        })
                      }
                    />
                  </label>
                  <label class="capture__field">
                    <span>Availability</span>
                    <input
                      value={draft.availability}
                      onInput={(event) =>
                        setDraft({ ...draft, availability: event.currentTarget.value })
                      }
                    />
                  </label>
                  <label class="capture__field detail-form__wide">
                    <span>Description</span>
                    <textarea
                      rows={3}
                      value={draft.description}
                      onInput={(event) =>
                        setDraft({ ...draft, description: event.currentTarget.value })
                      }
                    />
                  </label>
                </div>
                <div class="detail-form__actions">
                  <button type="submit" class="capture__primary" disabled={busy}>
                    Save details
                  </button>
                </div>
              </form>

              <section class="detail-section">
                <h3>Folders</h3>
                <p class="muted detail-hint">
                  A product can be in more than one folder — checking folders links this same
                  record (no copy is created). Unchecking removes it from that folder.
                </p>
                {data.folders.length === 0 ? (
                  <p class="muted">No folders yet. Create folders in the sidebar.</p>
                ) : (
                  <div class="detail-checkboxes">
                    {folderOptions.map((folder) => (
                      <label key={folder.id} class="detail-checkbox">
                        <input
                          type="checkbox"
                          checked={folderIds.has(folder.id)}
                          disabled={busy}
                          onChange={(event) => {
                            const checked = event.currentTarget.checked;
                            void mutate(
                              () =>
                                checked
                                  ? addProductToFolder(db, product.id, folder.id)
                                  : removeProductFromFolder(db, product.id, folder.id),
                              'Folders updated.',
                            );
                          }}
                        />
                        <span>{folder.name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </section>

              <section class="detail-section">
                <h3>Tags</h3>
                <div class="detail-tags">
                  {assignedTags.length === 0 ? (
                    <span class="muted">No tags.</span>
                  ) : (
                    assignedTags.map((tag) => (
                      <span class="tag-chip" key={tag.id}>
                        {tag.name}
                        <button
                          type="button"
                          class="tag-chip__remove"
                          aria-label={`Remove tag ${tag.name}`}
                          disabled={busy}
                          onClick={() =>
                            void mutate(() => removeTagFromProduct(db, product.id, tag.id))
                          }
                        >
                          ×
                        </button>
                      </span>
                    ))
                  )}
                </div>
                <div class="detail-tag-forms">
                  {availableTags.length > 0 ? (
                    <div class="detail-inline-form">
                      <select
                        aria-label="Existing tag"
                        value={tagToAdd}
                        onChange={(event) => setTagToAdd(event.currentTarget.value)}
                      >
                        <option value="">Select existing tag…</option>
                        {availableTags.map((tag) => (
                          <option key={tag.id} value={tag.id}>
                            {tag.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        class="capture__secondary"
                        disabled={busy || !tagToAdd}
                        onClick={() => void handleAddExistingTag()}
                      >
                        Add tag
                      </button>
                    </div>
                  ) : null}
                  <div class="detail-inline-form">
                    <input
                      aria-label="New tag name"
                      placeholder="New tag name"
                      maxLength={80}
                      value={newTagName}
                      onInput={(event) => setNewTagName(event.currentTarget.value)}
                    />
                    <button
                      type="button"
                      class="capture__secondary"
                      disabled={busy || !newTagName.trim()}
                      onClick={() => void handleCreateTagAndAdd()}
                    >
                      Create & add
                    </button>
                  </div>
                </div>
              </section>

              <section class="detail-section">
                <h3>Captured data summary</h3>
                <dl class="detail-meta">
                  <dt>Captured</dt>
                  <dd>{formatDate(product.capturedAt)}</dd>
                  <dt>Last updated</dt>
                  <dd>{formatDate(product.updatedAt)}</dd>
                  {product.canonicalUrl ? (
                    <>
                      <dt>Canonical URL</dt>
                      <dd class="detail-break">{product.canonicalUrl}</dd>
                    </>
                  ) : null}
                  {Object.keys(product.selectedVariation ?? {}).length > 0 ? (
                    <>
                      <dt>Selected variation</dt>
                      <dd>
                        {Object.entries(product.selectedVariation ?? {})
                          .map(([key, value]) => `${key}: ${value}`)
                          .join(' · ')}
                      </dd>
                    </>
                  ) : null}
                  {Object.keys(product.identifiers ?? {}).length > 0 ? (
                    <>
                      <dt>Identifiers</dt>
                      <dd>
                        {Object.entries(product.identifiers ?? {})
                          .map(([key, value]) => `${key}: ${value}`)
                          .join(' · ')}
                      </dd>
                    </>
                  ) : null}
                  {product.rating ? (
                    <>
                      <dt>Rating</dt>
                      <dd>
                        {product.rating.value} / {product.rating.scale}
                        {product.ratingCount !== undefined
                          ? ` · ${product.ratingCount} ratings`
                          : ''}
                        {product.reviewCount !== undefined
                          ? ` · ${product.reviewCount} reviews`
                          : ''}
                      </dd>
                    </>
                  ) : null}
                  <dt>Completeness</dt>
                  <dd>
                    {product.completeness
                      ? `${Math.round(product.completeness.score * 100)}%${
                          product.completeness.missingFields.length > 0
                            ? ` (missing: ${product.completeness.missingFields.join(', ')})`
                            : ''
                        }`
                      : 'Not recorded'}
                  </dd>
                </dl>
              </section>
            </div>
          ) : null}

          {tab === 'specifications' ? (
            <SpecificationsPanel
              db={db}
              productId={product.id}
              specifications={specifications}
              onChanged={onChanged}
            />
          ) : null}

          {tab === 'gallery' ? (
            <GalleryPanel
              db={db}
              product={product}
              imageLinks={imageLinks}
              busy={busy}
              onChanged={(action) => mutate(action)}
            />
          ) : null}

          {tab === 'documents' ? (
            <DocumentsPanel
              db={db}
              documentLinks={documentLinks}
              busy={busy}
              onChanged={(action) => mutate(action)}
            />
          ) : null}

          {tab === 'notes' ? (
            <NotesEditor db={db} productId={product.id} note={note} onChanged={onChanged} />
          ) : null}

          {tab === 'linked' ? (
            <div class="detail-linked">
              <p class="muted">
                Linked retailer listings stay independent records. Links are manual and optional.
              </p>
              {links.length === 0 ? (
                <p class="muted">No linked products yet.</p>
              ) : (
                <ul class="detail-link-list">
                  {links.map((link) => {
                    const otherId =
                      link.productIdA === product.id ? link.productIdB : link.productIdA;
                    const other = data.products.find((candidate) => candidate.id === otherId);
                    if (!other) return null;
                    return (
                      <li key={link.id} class="detail-link-item">
                        <div>
                          <strong>{other.name}</strong>
                          <p class="muted">
                            {other.retailer} · {formatPrice(other)} · Captured{' '}
                            {formatDate(other.capturedAt)}
                          </p>
                        </div>
                        <div class="detail-inline-form">
                          <button
                            type="button"
                            class="capture__secondary"
                            onClick={() => onOpenProduct(other.id)}
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            class="capture__secondary"
                            disabled={busy}
                            onClick={() =>
                              void mutate(() => deleteProductLink(db, link.id))
                            }
                          >
                            Unlink
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div class="detail-inline-form">
                <select
                  aria-label="Product to link"
                  value={linkTargetId}
                  onChange={(event) => setLinkTargetId(event.currentTarget.value)}
                >
                  <option value="">Select product to link…</option>
                  {linkCandidates.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.name} — {candidate.retailer}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  class="capture__secondary"
                  disabled={busy || !linkTargetId}
                  onClick={() => void handleLinkProduct()}
                >
                  Link as same product
                </button>
              </div>
            </div>
          ) : null}

          {tab === 'snapshot' ? (
            <p class="muted">
              Optional sanitised static snapshots are planned for v0.9.0 and are disabled by
              default. No snapshot is stored for this product.
            </p>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function SpecificationsPanel({
  db,
  productId,
  specifications,
  onChanged,
}: {
  db: CustodariumDatabase;
  productId: string;
  specifications: SpecificationRecord[];
  onChanged: () => Promise<void>;
}) {
  const [section, setSection] = useState('General');
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [unit, setUnit] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function addSpecification(event: Event): Promise<void> {
    event.preventDefault();
    setError('');
    if (!name.trim() || !value.trim() || !section.trim()) {
      setError('Section, name and value are required.');
      return;
    }
    setBusy(true);
    try {
      const nextOrder =
        specifications.reduce((maximum, spec) => Math.max(maximum, spec.displayOrder), -1) + 1;
      await createSpecification(db, {
        productId,
        section: section.trim(),
        name: name.trim(),
        value: value.trim(),
        unit: emptyToUndefined(unit),
        displayOrder: nextOrder,
      });
      setName('');
      setValue('');
      setUnit('');
      await onChanged();
    } catch (specError) {
      setError(specError instanceof Error ? specError.message : 'Could not add specification.');
    } finally {
      setBusy(false);
    }
  }

  async function removeSpecification(id: string): Promise<void> {
    setBusy(true);
    try {
      await deleteSpecification(db, id);
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="detail-specs">
      {specifications.length === 0 ? (
        <p class="muted">No specifications stored.</p>
      ) : (
        <table class="specs-table">
          <thead>
            <tr>
              <th>Section</th>
              <th>Name</th>
              <th>Value</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {specifications.map((spec) => (
              <tr key={spec.id}>
                <td>{spec.section}</td>
                <td>{spec.name}</td>
                <td>
                  {spec.value}
                  {spec.unit ? ` ${spec.unit}` : ''}
                </td>
                <td>
                  <button
                    type="button"
                    class="capture__secondary"
                    disabled={busy}
                    onClick={() => void removeSpecification(spec.id)}
                  >
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form class="detail-inline-form detail-spec-form" onSubmit={(event) => void addSpecification(event)}>
        <input
          aria-label="Specification section"
          placeholder="Section"
          value={section}
          onInput={(event) => setSection(event.currentTarget.value)}
        />
        <input
          aria-label="Specification name"
          placeholder="Name"
          value={name}
          onInput={(event) => setName(event.currentTarget.value)}
        />
        <input
          aria-label="Specification value"
          placeholder="Value"
          value={value}
          onInput={(event) => setValue(event.currentTarget.value)}
        />
        <input
          aria-label="Specification unit"
          placeholder="Unit (optional)"
          value={unit}
          onInput={(event) => setUnit(event.currentTarget.value)}
        />
        <button type="submit" class="capture__secondary" disabled={busy}>
          Add specification
        </button>
      </form>
      {error ? (
        <p class="detail-notice detail-notice--error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function GalleryPanel({
  db,
  product,
  imageLinks,
  busy,
  onChanged,
}: {
  db: CustodariumDatabase;
  product: ProductRecord;
  imageLinks: ProductAssetRecord[];
  busy: boolean;
  onChanged: (action: () => Promise<unknown>) => Promise<void>;
}) {
  return (
    <div class="detail-gallery">
      {imageLinks.length === 0 ? (
        <p class="muted">No gallery images stored for this product.</p>
      ) : (
        <ul class="gallery-grid">
          {imageLinks.map((link) => (
            <li class="gallery-card" key={link.id}>
              <div class="gallery-card__media">
                <AssetBlobImage
                  db={db}
                  assetId={link.assetId}
                  alt={link.fileName ?? `Image for ${product.name}`}
                  class="gallery-card__image"
                />
              </div>
              <div class="gallery-card__body">
                <p class="gallery-card__name">
                  {link.fileName ?? 'Image'}
                  {link.isPrimary ? <span class="flag flag--favourite">Primary</span> : null}
                </p>
                <AssetSize db={db} assetId={link.assetId} />
                <p class="muted gallery-card__source">{link.sourceUrl ?? ''}</p>
                <div class="detail-inline-form">
                  {!link.isPrimary ? (
                    <button
                      type="button"
                      class="capture__secondary"
                      disabled={busy}
                      onClick={() =>
                        void onChanged(() =>
                          setPrimaryProductImage(db, product.id, link.id),
                        )
                      }
                    >
                      Set primary
                    </button>
                  ) : null}
                  <button
                    type="button"
                    class="capture__secondary"
                    disabled={busy}
                    onClick={() => void onChanged(() => removeProductAsset(db, link.id))}
                  >
                    Remove image
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p class="muted detail-hint">
        Original images are stored locally unchanged. Up to three gallery images are allowed per
        product.
      </p>
    </div>
  );
}

function DocumentsPanel({
  db,
  documentLinks,
  busy,
  onChanged,
}: {
  db: CustodariumDatabase;
  documentLinks: ProductAssetRecord[];
  busy: boolean;
  onChanged: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const [error, setError] = useState('');
  return (
    <div class="detail-documents">
      {documentLinks.length === 0 ? (
        <p class="muted">No documents stored for this product.</p>
      ) : (
        <ul class="document-list">
          {documentLinks.map((link) => (
            <li class="document-item" key={link.id}>
              <div>
                <strong>{link.fileName ?? link.type}</strong>
                <p class="muted">
                  {link.type} · <AssetSize db={db} assetId={link.assetId} label="File size" /> ·{' '}
                  {link.sourceUrl ?? 'No source URL'}
                </p>
              </div>
              <div class="detail-inline-form">
                <button
                  type="button"
                  class="capture__secondary"
                  disabled={busy}
                  onClick={() => {
                    setError('');
                    void downloadAsset(
                      db,
                      link.assetId,
                      link.fileName ?? 'custodarium-document',
                    ).catch((downloadError: unknown) => {
                      setError(
                        downloadError instanceof Error
                          ? downloadError.message
                          : 'Could not download document.',
                      );
                    });
                  }}
                >
                  Download local copy
                </button>
                <button
                  type="button"
                  class="capture__secondary"
                  disabled={busy}
                  onClick={() => void onChanged(() => removeProductAsset(db, link.id))}
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error ? (
        <p class="detail-notice detail-notice--error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
