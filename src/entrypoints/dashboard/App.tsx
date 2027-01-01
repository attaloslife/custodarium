import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { BrandMark } from '../../components/BrandMark';
import { useFocusTrap } from '../../components/useFocusTrap';
import { getDatabase } from '../../database/client';
import {
  DEFAULT_STORAGE_BUDGET_BYTES,
  GIBIBYTE,
  STORAGE_BUDGET_PRESET_GIB,
  STORAGE_BUDGET_SETTING_KEY,
  UNLIMITED_STORAGE_BUDGET_BYTES,
  cleanupOrphanedData,
  createFolder,
  deleteFolder,
  deleteProductPermanently,
  getStorageBudgetBytes,
  isValidStorageBudgetBytes,
  moveProductToFolder,
  restoreProduct,
  setSetting,
  trashProduct,
  updateFolder,
  updateProduct,
  type CustodariumDatabase,
  type FolderRecord,
  type ProductRecord,
} from '../../database';
import {
  buildFolderTree,
  buildSearchIndex,
  collectFolderIdsByProduct,
  computeCollectionCounts,
  filterProducts,
  folderIdFromCollection,
  inCollection,
  sortProducts,
  type CollectionCounts,
  type CollectionKey,
  type SortKey,
  type SystemCollection,
} from '../../dashboard/filters';
import {
  BACKUP_REMINDER,
  describeStorage,
  formatBytes,
  measureLibraryStorage,
  type LibraryStorageStats,
} from '../../dashboard/storage';
import type { DashboardData } from '../../dashboard/types';
import { getAppVersion, openBulkImporter } from '../../utils/extension';
import { ArchiveModal } from './ArchiveModal';
import { CompareModal } from './CompareModal';
import { ProductDetail } from './ProductDetail';
import { ProductViews, type ViewMode } from './ProductViews';
import { Sidebar } from './Sidebar';

interface StorageInfo {
  usage: number | null;
  quota: number | null;
}

interface FolderModalState {
  mode: 'create' | 'rename';
  folderId?: string;
  name: string;
  parentId: string;
}

const NO_FOLDER_VALUE = '__none__';

const EMPTY_COUNTS: CollectionCounts = {
  all: 0,
  favourites: 0,
  unsorted: 0,
  archived: 0,
  trash: 0,
  folders: {},
};

async function loadDashboardData(database: CustodariumDatabase): Promise<DashboardData> {
  const [
    products,
    folders,
    tags,
    productTags,
    notes,
    specifications,
    productAssets,
    productFolders,
    productLinks,
  ] = await Promise.all([
    database.products.toArray(),
    database.folders.toArray(),
    database.tags.toArray(),
    database.product_tags.toArray(),
    database.notes.toArray(),
    database.specifications.toArray(),
    database.product_assets.toArray(),
    database.product_folders.toArray(),
    database.product_links.toArray(),
  ]);
  return {
    products,
    folders,
    tags,
    productTags,
    notes,
    specifications,
    productAssets,
    productFolders,
    productLinks,
  };
}

function folderOptionsWithDepth(folders: FolderRecord[]): Array<{ id: string; label: string }> {
  const result: Array<{ id: string; label: string }> = [];
  const visit = (
    nodes: ReturnType<typeof buildFolderTree>,
  ) => {
    for (const node of nodes) {
      result.push({
        id: node.folder.id,
        label: `${'— '.repeat(node.depth)}${node.folder.name}`,
      });
      visit(node.children);
    }
  };
  visit(buildFolderTree(folders));
  return result;
}

function collectionTitle(collection: CollectionKey, folders: FolderRecord[]): string {
  switch (collection) {
    case 'all':
      return 'All products';
    case 'favourites':
      return 'Favourites';
    case 'unsorted':
      return 'Unsorted';
    case 'archived':
      return 'Archive';
    case 'trash':
      return 'Trash';
    default: {
      const folderId = folderIdFromCollection(collection);
      return folders.find((folder) => folder.id === folderId)?.name ?? 'Folder';
    }
  }
}

export function App() {
  const [database, setDatabase] = useState<CustodariumDatabase | null>(null);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [storage, setStorage] = useState<StorageInfo>({ usage: null, quota: null });
  const [libraryStorage, setLibraryStorage] = useState<LibraryStorageStats | null>(null);
  const [storageBudgetBytes, setStorageBudgetBytes] = useState(DEFAULT_STORAGE_BUDGET_BYTES);
  const [collection, setCollection] = useState<CollectionKey>('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('newest');
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const stored = localStorage.getItem('custodarium.dashboard.view');
    return stored === 'grid' || stored === 'table' ? stored : 'grid';
  });
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const stored = Number(localStorage.getItem('custodarium.dashboard.sidebarWidth'));
    return Number.isFinite(stored) && stored >= 190 && stored <= 360 ? stored : 240;
  });
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set());
  const [retailerFilter, setRetailerFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [openProductId, setOpenProductId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [folderModal, setFolderModal] = useState<FolderModalState | null>(null);
  const [folderModalError, setFolderModalError] = useState('');
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [compareProductIds, setCompareProductIds] = useState<string[] | null>(null);
  const [bulkFolderId, setBulkFolderId] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const folderModalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(folderModalRef, Boolean(folderModal), () => setFolderModal(null));

  async function refresh(): Promise<void> {
    const db = database ?? (await getDatabase());
    const loaded = await loadDashboardData(db);
    const [measuredLibrary, budgetBytes] = await Promise.all([
      measureLibraryStorage(db).catch(() => null),
      getStorageBudgetBytes(db).catch(() => DEFAULT_STORAGE_BUDGET_BYTES),
    ]);
    setDatabase(db);
    setData(loaded);
    setLibraryStorage(measuredLibrary);
    setStorageBudgetBytes(budgetBytes);
    try {
      const estimate = await navigator.storage.estimate();
      setStorage({ usage: estimate.usage ?? null, quota: estimate.quota ?? null });
    } catch {
      setStorage({ usage: null, quota: null });
    }
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const db = await getDatabase();
        try {
          // Release any unreferenced blobs/links left by interrupted older sessions.
          await cleanupOrphanedData(db);
        } catch {
          // Cleanup is best-effort; the library still loads.
        }
        const [loaded, measuredLibrary, budgetBytes] = await Promise.all([
          loadDashboardData(db),
          measureLibraryStorage(db).catch(() => null),
          getStorageBudgetBytes(db).catch(() => DEFAULT_STORAGE_BUDGET_BYTES),
        ]);
        if (cancelled) return;
        setDatabase(db);
        setData(loaded);
        setLibraryStorage(measuredLibrary);
        setStorageBudgetBytes(budgetBytes);
        try {
          const estimate = await navigator.storage.estimate();
          setStorage({ usage: estimate.usage ?? null, quota: estimate.quota ?? null });
        } catch {
          setStorage({ usage: null, quota: null });
        }
      } catch (error) {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : 'Could not open the local library.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    localStorage.setItem('custodarium.dashboard.view', viewMode);
  }, [viewMode]);

  useEffect(() => {
    localStorage.setItem('custodarium.dashboard.sidebarWidth', String(Math.round(sidebarWidth)));
  }, [sidebarWidth]);

  const folderIdsByProduct = useMemo(
    () => collectFolderIdsByProduct(data?.productFolders ?? []),
    [data?.productFolders],
  );
  const counts = useMemo(
    () => (data ? computeCollectionCounts(data.products, folderIdsByProduct) : EMPTY_COUNTS),
    [data, folderIdsByProduct],
  );
  const searchIndex = useMemo(
    () =>
      data
        ? buildSearchIndex(
            data.products,
            data.tags,
            data.productTags,
            data.notes,
            data.specifications,
          )
        : new Map<string, string>(),
    [data],
  );
  const collectionProducts = useMemo(() => {
    if (!data) return [];
    const selectedFolderId = folderIdFromCollection(collection);
    const membership = selectedFolderId
      ? new Set(
          data.productFolders
            .filter((entry) => entry.folderId === selectedFolderId)
            .map((entry) => entry.productId),
        )
      : new Set(folderIdsByProduct.keys());
    return data.products.filter((product) => inCollection(product, collection, membership));
  }, [data, collection, folderIdsByProduct]);

  const filteredProducts = useMemo(
    () =>
      sortProducts(
        filterProducts(collectionProducts, {
          search,
          retailer: retailerFilter || undefined,
          searchIndex,
        }),
        sort,
      ),
    [collectionProducts, search, retailerFilter, searchIndex, sort],
  );

  const retailers = useMemo(
    () =>
      Array.from(new Set((data?.products ?? []).map((product) => product.retailer))).sort((a, b) =>
        a.localeCompare(b),
      ),
    [data?.products],
  );
  const primaryAssetByProduct = useMemo(() => {
    const primary = new Map<string, string>();
    const fallback = new Map<string, string>();
    const links = [...(data?.productAssets ?? [])]
      .filter((link) => link.type === 'image')
      .sort((left, right) => left.displayOrder - right.displayOrder);
    for (const link of links) {
      if (link.isPrimary && !primary.has(link.productId)) primary.set(link.productId, link.assetId);
      if (!fallback.has(link.productId)) fallback.set(link.productId, link.assetId);
    }
    const result = new Map(fallback);
    for (const [productId, assetId] of primary) result.set(productId, assetId);
    return result;
  }, [data?.productAssets]);

  const openProduct: ProductRecord | null =
    data?.products.find((product) => product.id === openProductId) ?? null;
  const folderOptions = folderOptionsWithDepth(data?.folders ?? []);
  const storageSummary = describeStorage(
    storage.usage,
    storage.quota,
    libraryStorage,
    storageBudgetBytes,
  );
  const presetBudgetBytes = STORAGE_BUDGET_PRESET_GIB.map((gib) => gib * GIBIBYTE);
  const hasCustomBudget =
    storageBudgetBytes !== UNLIMITED_STORAGE_BUDGET_BYTES &&
    !presetBudgetBytes.includes(storageBudgetBytes);

  async function handleStorageBudgetChange(nextBudgetBytes: number): Promise<void> {
    if (!database || !isValidStorageBudgetBytes(nextBudgetBytes)) return;
    setActionError('');
    setActionNotice('');
    try {
      await setSetting(database, STORAGE_BUDGET_SETTING_KEY, nextBudgetBytes);
      setStorageBudgetBytes(nextBudgetBytes);
      await refresh();
      setActionNotice(
        nextBudgetBytes === UNLIMITED_STORAGE_BUDGET_BYTES
          ? 'Storage limit set to Unlimited.'
          : `Storage limit set to ${formatBytes(nextBudgetBytes)}.`,
      );
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Could not update the storage limit.',
      );
    }
  }

  async function toggleSelect(productId: string): Promise<void> {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  }

  async function runBulkAction(
    action: 'favourite' | 'archive' | 'trash' | 'restore' | 'delete' | 'moveFolder',
  ): Promise<void> {
    if (!database || selectedIds.size === 0 || busy) return;
    const ids = [...selectedIds];
    if (
      action === 'delete' &&
      !window.confirm(
        `Permanently delete ${ids.length} product${ids.length === 1 ? '' : 's'} and unreferenced media? This cannot be undone.`,
      )
    ) {
      return;
    }
    if (action === 'moveFolder' && !bulkFolderId) return;
    setBusy(true);
    setActionError('');
    setActionNotice('');
    try {
      for (const id of ids) {
        if (action === 'favourite') await updateProduct(database, id, { favourite: true });
        else if (action === 'archive') await updateProduct(database, id, { archived: true });
        else if (action === 'trash') await trashProduct(database, id);
        else if (action === 'restore') await restoreProduct(database, id);
        else if (action === 'delete') await deleteProductPermanently(database, id);
        else if (action === 'moveFolder') {
          const targetFolderId = bulkFolderId === NO_FOLDER_VALUE ? null : bulkFolderId;
          await moveProductToFolder(database, id, targetFolderId);
        }
      }
      setSelectedIds(new Set());
      setBulkFolderId('');
      await refresh();
      const noun = `${ids.length} product${ids.length === 1 ? '' : 's'}`;
      const messages: Record<typeof action, string> = {
        favourite: `Marked ${noun} as favourite.`,
        archive: `Archived ${noun}.`,
        trash: `Moved ${noun} to trash.`,
        restore: `Restored ${noun}.`,
        delete: `Deleted ${noun} permanently.`,
        moveFolder: `Moved ${noun} to the selected folder.`,
      };
      setActionNotice(messages[action]);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Bulk action failed.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteAllTrash(): Promise<void> {
    if (!database || !data || busy) return;
    const trashIds = data.products
      .filter((product) => product.status === 'trashed')
      .map((product) => product.id);
    if (trashIds.length === 0) return;
    if (
      !window.confirm(
        `Permanently delete all ${trashIds.length} product${
          trashIds.length === 1 ? '' : 's'
        } in Trash and unreferenced media? This cannot be undone.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setActionError('');
    setActionNotice('');
    try {
      for (const id of trashIds) {
        await deleteProductPermanently(database, id);
      }
      setSelectedIds(new Set());
      if (openProductId && trashIds.includes(openProductId)) setOpenProductId(null);
      await refresh();
      setActionNotice(
        `Deleted ${trashIds.length} product${trashIds.length === 1 ? '' : 's'} permanently.`,
      );
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Could not delete all trash items.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDropProductOnFolder(
    productId: string,
    folderId: string,
  ): Promise<void> {
    if (!database || busy) return;
    setBusy(true);
    setActionError('');
    try {
      const product = await database.products.get(productId);
      if (!product) return;
      if (product.status === 'trashed') await restoreProduct(database, productId);
      await moveProductToFolder(database, productId, folderId);
      if (product.archived) await updateProduct(database, productId, { archived: false });
      await refresh();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Could not move product to folder.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDropProductOnSystem(
    productId: string,
    collection: Exclude<SystemCollection, 'all'>,
  ): Promise<void> {
    if (!database || busy) return;
    setBusy(true);
    setActionError('');
    try {
      const product = await database.products.get(productId);
      if (!product) return;
      if (collection === 'trash') {
        if (product.status !== 'trashed') await trashProduct(database, productId);
      } else {
        if (product.status === 'trashed') await restoreProduct(database, productId);
        if (collection === 'favourites') {
          await updateProduct(database, productId, { favourite: true, archived: false });
        } else if (collection === 'archived') {
          await updateProduct(database, productId, { archived: true });
        } else if (collection === 'unsorted') {
          await moveProductToFolder(database, productId, null);
          await updateProduct(database, productId, { archived: false });
        }
      }
      await refresh();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Could not move product to collection.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteFolder(folder: FolderRecord): Promise<void> {
    if (!database) return;
    if (
      !window.confirm(
        `Delete folder “${folder.name}”? Products are not deleted; child folders move up one level.`,
      )
    ) {
      return;
    }
    setActionError('');
    setActionNotice('');
    try {
      await deleteFolder(database, folder.id);
      if (collection === `folder:${folder.id}`) {
        setCollection('all');
        setSelectedIds(new Set());
      }
      await refresh();
      setActionNotice(`Deleted folder “${folder.name}”. Products were not deleted.`);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not delete folder.');
    }
  }

  async function submitFolderModal(event: Event): Promise<void> {
    event.preventDefault();
    if (!database || !folderModal || busy) return;
    const name = folderModal.name.trim();
    if (!name) {
      setFolderModalError('Folder name is required.');
      return;
    }
    setBusy(true);
    setFolderModalError('');
    setActionNotice('');
    try {
      if (folderModal.mode === 'create') {
        const created = await createFolder(database, {
          name,
          parentId: folderModal.parentId || null,
        });
        setCollection(`folder:${created.id}`);
      } else if (folderModal.folderId) {
        await updateFolder(database, folderModal.folderId, { name });
      }
      const message =
        folderModal.mode === 'create' ? `Folder “${name}” created.` : `Folder renamed to “${name}”.`;
      setFolderModal(null);
      await refresh();
      setActionNotice(message);
    } catch (error) {
      setFolderModalError(error instanceof Error ? error.message : 'Could not save folder.');
    } finally {
      setBusy(false);
    }
  }

  const hasActiveFilters = Boolean(search.trim() || retailerFilter);
  const emptyMessage = !data || data.products.length === 0
    ? 'Open a product page and use the Custodarium toolbar icon to capture your first product.'
    : hasActiveFilters
      ? 'Try clearing the search or filters.'
      : collection === 'trash'
        ? 'Trash is empty.'
        : collection === 'favourites'
          ? 'Mark products as favourites in product details to see them here.'
          : collection === 'archived'
            ? 'Archived products will appear here.'
            : collection === 'unsorted'
              ? 'Products not assigned to any folder appear here.'
              : 'Capture or move products into this folder to see them here.';

  if (loadError) {
    return (
      <div class="library library--message">
        <BrandMark variant="horizontal" class="library__logo" />
        <p class="detail-notice detail-notice--error" role="alert">
          {loadError}
        </p>
      </div>
    );
  }

  if (!data || !database) {
    return (
      <div class="library library--message">
        <BrandMark variant="horizontal" class="library__logo" />
        <p role="status">Loading your local library…</p>
      </div>
    );
  }

  return (
    <div class="library">
      <header class="library__top">
        <BrandMark variant="horizontal" class="library__logo" />
        <div class="library__search">
          <label class="sr-only" for="library-search">
            Search library
          </label>
          <input
            id="library-search"
            type="search"
            placeholder="Search products, notes, specs…"
            value={search}
            onInput={(event) => {
              setSearch(event.currentTarget.value);
              setSelectedIds(new Set());
            }}
          />
        </div>
        <div class="library__top-actions">
          <label class="library__control">
            <span>Sort</span>
            <select
              value={sort}
              onChange={(event) => setSort(event.currentTarget.value as SortKey)}
            >
              <option value="newest">Recently added</option>
              <option value="oldest">Oldest first</option>
              <option value="name-asc">Name A–Z</option>
              <option value="name-desc">Name Z–A</option>
              <option value="retailer-asc">Retailer A–Z</option>
              <option value="updated-desc">Recently updated</option>
            </select>
          </label>
          <button
            type="button"
            class="capture__secondary library__archive-button"
            title="Export or import portable .custodarium archives"
            onClick={() => setArchiveOpen(true)}
          >
            Archives
          </button>
          <button
            type="button"
            class="capture__secondary library__import-button"
            title="Bulk import from a retailer list or pasted product URLs"
            onClick={() => void openBulkImporter()}
          >
            Import
          </button>
          <div class="view-toggle" role="group" aria-label="View mode">
            {(['grid', 'table'] as ViewMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                class={`view-toggle__button ${viewMode === mode ? 'is-active' : ''}`}
                aria-pressed={viewMode === mode}
                onClick={() => setViewMode(mode)}
              >
                {mode === 'grid' ? 'Grid' : 'Table'}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div
        class="library__body"
        style={{ gridTemplateColumns: `${Math.round(sidebarWidth)}px minmax(0, 1fr)` }}
      >
        <Sidebar
          folders={data.folders}
          counts={counts}
          collection={collection}
          collapsedFolders={collapsedFolders}
          onSelect={(next) => {
            setCollection(next);
            setSelectedIds(new Set());
          }}
          onToggleFolder={(folderId) =>
            setCollapsedFolders((previous) => {
              const next = new Set(previous);
              if (next.has(folderId)) next.delete(folderId);
              else next.add(folderId);
              return next;
            })
          }
          onNewFolder={(parentId) => {
            setFolderModalError('');
            setFolderModal({
              mode: 'create',
              name: '',
              parentId: parentId ?? '',
            });
          }}
          onRenameFolder={(folder) => {
            setFolderModalError('');
            setFolderModal({ mode: 'rename', folderId: folder.id, name: folder.name, parentId: '' });
          }}
          onDeleteFolder={(folder) => void handleDeleteFolder(folder)}
          onDropProductOnFolder={(productId, folderId) =>
            void handleDropProductOnFolder(productId, folderId)
          }
          onDropProductOnSystem={(productId, target) =>
            void handleDropProductOnSystem(productId, target)
          }
          width={sidebarWidth}
          onWidthChange={setSidebarWidth}
        />

        <main class="library__main">
          <div class="library__toolbar">
            <div>
              <h1 class="library__title">{collectionTitle(collection, data.folders)}</h1>
              <p class="muted library__count" role="status">
                {filteredProducts.length} product{filteredProducts.length === 1 ? '' : 's'}
                {selectedIds.size > 0 ? ` · ${selectedIds.size} selected` : ''}
              </p>
            </div>
            <div class="library__filters">
              <label class="library__control">
                <span>Retailer</span>
                <select
                  value={retailerFilter}
                  onChange={(event) => {
                    setRetailerFilter(event.currentTarget.value);
                    setSelectedIds(new Set());
                  }}
                >
                  <option value="">All retailers</option>
                  {retailers.map((retailer) => (
                    <option key={retailer} value={retailer}>
                      {retailer}
                    </option>
                  ))}
                </select>
              </label>
              {hasActiveFilters ? (
                <button
                  type="button"
                  class="capture__secondary library__clear-filters"
                  onClick={() => {
                    setSearch('');
                    setRetailerFilter('');
                    setSelectedIds(new Set());
                  }}
                >
                  Clear filters
                </button>
              ) : null}
              {collection === 'trash' ? (
                <button
                  type="button"
                  class="capture__danger"
                  disabled={busy || counts.trash === 0}
                  onClick={() => void deleteAllTrash()}
                >
                  Delete all forever{counts.trash > 0 ? ` (${counts.trash})` : ''}
                </button>
              ) : null}
            </div>
          </div>

          {selectedIds.size > 0 ? (
            <div class="bulk-bar" role="region" aria-label="Bulk actions">
              <span class="bulk-bar__count">{selectedIds.size} selected</span>
              {collection === 'trash' ? (
                <>
                  <button
                    type="button"
                    class="capture__secondary"
                    disabled={busy}
                    onClick={() => void runBulkAction('restore')}
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    class="capture__danger"
                    disabled={busy}
                    onClick={() => void runBulkAction('delete')}
                  >
                    Delete permanently
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    class="capture__secondary"
                    disabled={busy}
                    onClick={() => void runBulkAction('favourite')}
                  >
                    Favourite
                  </button>
                  <button
                    type="button"
                    class="capture__secondary"
                    disabled={busy}
                    onClick={() => void runBulkAction('archive')}
                  >
                    Archive
                  </button>
                  <button
                    type="button"
                    class="capture__secondary"
                    disabled={busy || selectedIds.size < 2}
                    title="Compare two or more selected products side by side"
                    onClick={() => setCompareProductIds([...selectedIds])}
                  >
                    Compare ({selectedIds.size})
                  </button>
                  <button
                    type="button"
                    class="capture__secondary"
                    disabled={busy}
                    onClick={() => void runBulkAction('trash')}
                  >
                    Move to trash
                  </button>
                  <select
                    aria-label="Destination folder for selected products"
                    value={bulkFolderId}
                    onChange={(event) => setBulkFolderId(event.currentTarget.value)}
                  >
                    <option value="">Choose folder…</option>
                    <option value={NO_FOLDER_VALUE}>No folder (Unsorted)</option>
                    {folderOptions.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    class="capture__secondary"
                    disabled={busy || !bulkFolderId}
                    onClick={() => void runBulkAction('moveFolder')}
                  >
                    Move to folder
                  </button>
                </>
              )}
              <button
                type="button"
                class="capture__secondary"
                disabled={busy}
                onClick={() => setSelectedIds(new Set(filteredProducts.map((p) => p.id)))}
              >
                Select all shown ({filteredProducts.length})
              </button>
              <button
                type="button"
                class="capture__link-button"
                disabled={busy}
                onClick={() => setSelectedIds(new Set())}
              >
                Clear selection
              </button>
            </div>
          ) : null}

          {actionError ? (
            <p class="detail-notice detail-notice--error" role="alert">
              {actionError}
            </p>
          ) : null}
          {actionNotice ? (
            <p class="detail-notice" role="status">
              {actionNotice}
            </p>
          ) : null}

          <ProductViews
            db={database}
            products={filteredProducts}
            viewMode={viewMode}
            selectedIds={selectedIds}
            onToggleSelect={(productId) => void toggleSelect(productId)}
            onOpen={(productId) => setOpenProductId(productId)}
            primaryAssetByProduct={primaryAssetByProduct}
            emptyMessage={emptyMessage}
            hasAnyProducts={data.products.length > 0}
          />
        </main>
      </div>

      <footer
        class={`library__footer muted ${
          storageSummary.status.level === 'warning' || storageSummary.status.level === 'critical'
            ? 'library__footer--alert'
            : ''
        }`}
      >
        <span>Local-first library · data stays in this browser profile</span>
        <span
          class={`storage-status storage-status--${storageSummary.status.level}`}
          title={storageSummary.title}
          role={
            storageSummary.status.level === 'warning' ||
            storageSummary.status.level === 'critical'
              ? 'status'
              : undefined
          }
        >
          {storageSummary.text}
        </span>
        <label class="storage-budget">
          <span>Storage limit</span>
          <select
            aria-label="Storage limit"
            value={String(storageBudgetBytes)}
            onChange={(event) =>
              void handleStorageBudgetChange(Number(event.currentTarget.value))
            }
          >
            {STORAGE_BUDGET_PRESET_GIB.map((gib) => (
              <option key={gib} value={String(gib * GIBIBYTE)}>
                {gib} GB
                {gib === 1 ? ' (default)' : ''}
              </option>
            ))}
            {hasCustomBudget ? (
              <option value={String(storageBudgetBytes)}>
                Custom ({formatBytes(storageBudgetBytes)})
              </option>
            ) : null}
            <option value={String(UNLIMITED_STORAGE_BUDGET_BYTES)}>Unlimited</option>
          </select>
        </label>
        <span class="backup-reminder">{BACKUP_REMINDER}</span>
      </footer>

      {folderModal ? (
        <div
          class="modal-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setFolderModal(null);
          }}
        >
          <div
            ref={folderModalRef}
            class="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="folder-modal-title"
            aria-describedby="folder-modal-description"
            tabIndex={-1}
          >
            <form class="modal__form" onSubmit={(event) => void submitFolderModal(event)}>
              <h2 id="folder-modal-title">
                {folderModal.mode === 'create' ? 'New folder' : 'Rename folder'}
              </h2>
              <p id="folder-modal-description" class="sr-only">
                {folderModal.mode === 'create'
                  ? 'Choose a folder name and optional parent folder.'
                  : 'Enter a new name for the selected folder. Products are not affected.'}
              </p>
              <label class="capture__field">
                <span>Folder name</span>
                <input
                  data-autofocus
                  value={folderModal.name}
                  maxLength={120}
                  onInput={(event) =>
                    setFolderModal({ ...folderModal, name: event.currentTarget.value })
                  }
                />
              </label>
              {folderModal.mode === 'create' ? (
                <label class="capture__field">
                  <span>Parent folder</span>
                  <select
                    value={folderModal.parentId}
                    onChange={(event) =>
                      setFolderModal({ ...folderModal, parentId: event.currentTarget.value })
                    }
                  >
                    <option value="">None (top level)</option>
                    {folderOptions.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {folderModalError ? (
                <p class="detail-notice detail-notice--error" role="alert">
                  {folderModalError}
                </p>
              ) : null}
              <div class="modal__actions">
                <button type="submit" class="capture__primary" disabled={busy}>
                  {folderModal.mode === 'create' ? 'Create folder' : 'Save name'}
                </button>
                <button
                  type="button"
                  class="capture__secondary"
                  onClick={() => setFolderModal(null)}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {archiveOpen ? (
        <ArchiveModal
          db={database}
          folderOptions={folderOptions}
          selectedProductIds={[...selectedIds]}
          initialFolderId={
            collection.startsWith('folder:') ? collection.slice('folder:'.length) : null
          }
          applicationVersion={getAppVersion()}
          onClose={() => setArchiveOpen(false)}
          onChanged={refresh}
          onImported={async () => {
            setCollection('all');
            setSelectedIds(new Set());
            setRetailerFilter('');
            setOpenProductId(null);
            setActionError('');
            await refresh();
          }}
        />
      ) : null}

      {openProduct ? (
        <ProductDetail
          db={database}
          product={openProduct}
          data={data}
          onClose={() => setOpenProductId(null)}
          onChanged={refresh}
          onOpenProduct={(productId) => setOpenProductId(productId)}
          onCompare={(productIds) => {
            setOpenProductId(null);
            setCompareProductIds(productIds);
          }}
        />
      ) : null}

      {compareProductIds ? (
        <CompareModal
          db={database}
          productIds={compareProductIds}
          data={data}
          primaryAssetByProduct={primaryAssetByProduct}
          onClose={() => setCompareProductIds(null)}
          onOpenProduct={(productId) => {
            setCompareProductIds(null);
            setOpenProductId(productId);
          }}
        />
      ) : null}
    </div>
  );
}
