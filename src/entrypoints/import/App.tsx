import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { BrandMark } from '../../components/BrandMark';
import {
  assertNewStorageWriteAllowed,
  createFolder,
  createImportJob,
  listFolders,
  listImportJobs,
  updateImportJob,
  type CustodariumDatabase,
  type FolderRecord,
  type ImportJobRecord,
} from '../../database';
import { getDatabase } from '../../database/client';
import {
  hasAliExpressAccess,
  requestAliExpressAccess,
  requestMediaPermissions,
} from '../../capture/permissions';
import { buildFolderTree } from '../../dashboard/filters';
import {
  discoveryToHandoff,
  loadImportHandoff,
  mergeBulkItems,
  removeImportHandoff,
} from '../../bulk/handoff';
import {
  fetchAliExpressRatingFromSearch,
  type AliExpressSearchRating,
} from '../../bulk/aliexpress-rating';
import { discoverListFromUrl } from '../../bulk/discover';
import { findListItemDuplicate } from '../../bulk/duplicates';
import { enrichProductFromUrl } from '../../bulk/enrich';
import {
  BulkImportRunner,
  createBulkImportJobInput,
} from '../../bulk/runner';
import {
  parseJobQueue,
  resetFailedItems,
  type BulkImportHandoff,
  type BulkImportItem,
} from '../../bulk/types';
import { parsePastedUrls } from '../../bulk/urls';
import { isAmazonHost } from '../../retailers/amazon/detect';
import { openDashboard } from '../../utils/extension';

function readInitialHandoff(): { key: string; handoff: BulkImportHandoff | null } {
  const key = new URLSearchParams(window.location.search).get('import') ?? '';
  if (!key) return { key: '', handoff: null };
  const handoff = loadImportHandoff(key);
  return { key, handoff };
}

function folderOptions(folders: FolderRecord[]): Array<{ id: string; label: string }> {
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

function sourceTypeLabel(sourceType: string, sourceUrl: string): string {
  if (sourceType === 'wishlist') return 'Wishlist';
  if (sourceType === 'watchlist') return 'Watchlist';
  if (sourceType === 'cart') {
    try {
      if (isAmazonHost(new URL(sourceUrl).hostname)) return 'Cart / Saved for Later';
    } catch {
      // Fall back to generic label.
    }
    return 'Cart';
  }
  return 'List';
}

function jobSourceLabel(job: ImportJobRecord): string {
  const source =
    job.sourceType === 'pasted-urls'
      ? 'Pasted URLs'
      : sourceTypeLabel(job.sourceType, job.sourceUrl ?? '');
  return job.sourceUrl ? `${source} · ${job.sourceUrl}` : source;
}

function ImportThumbnail({ url, alt }: { url: string; alt: string }) {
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

  if (objectUrl) {
    return <img class="import__thumb-image" src={objectUrl} alt={alt} />;
  }
  return (
    <span class="import__thumb-placeholder" aria-label={failed ? 'Thumbnail unavailable' : 'Loading thumbnail'}>
      {failed ? 'No image' : '...'}
    </span>
  );
}

function statusLabel(status: string): string {
  switch (status) {
    case 'running':
      return 'Running';
    case 'paused':
      return 'Paused';
    case 'completed':
      return 'Completed';
    case 'cancelled':
      return 'Cancelled';
    case 'failed':
      return 'Failed';
    default:
      return 'Pending';
  }
}

export function App() {
  const [initial] = useState(readInitialHandoff);
  const [database, setDatabase] = useState<CustodariumDatabase | null>(null);
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [jobs, setJobs] = useState<ImportJobRecord[]>([]);
  const [items, setItems] = useState<BulkImportItem[]>(initial.handoff?.items ?? []);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [duplicateNames, setDuplicateNames] = useState<Map<string, string>>(new Map());
  const [sourceType] = useState(initial.handoff?.sourceType ?? 'pasted-urls');
  const [sourceUrl] = useState(initial.handoff?.sourceUrl ?? '');
  const [sourceTabId] = useState<number | null>(initial.handoff?.sourceTabId ?? null);
  const [nextPageUrl, setNextPageUrl] = useState<string | undefined>(
    initial.handoff?.nextPageUrl,
  );
  const [destinationFolderId, setDestinationFolderId] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderParentId, setNewFolderParentId] = useState('');
  const [pastedUrls, setPastedUrls] = useState('');
  const [job, setJob] = useState<ImportJobRecord | null>(null);
  const [runnerState, setRunnerState] = useState<'idle' | 'running' | 'paused'>('idle');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [thumbnailOptions, setThumbnailOptions] = useState<Map<string, string[]>>(new Map());
  const [selectedThumbnailUrls, setSelectedThumbnailUrls] = useState<Map<string, string>>(
    new Map(),
  );
  const [previewMeta, setPreviewMeta] = useState<
    Map<
      string,
      {
        priceText?: string;
        ratingValue?: string;
        ratingScale?: string;
        ratingCount?: string;
      }
    >
  >(new Map());
  const [aliExpressAccess, setAliExpressAccess] = useState(false);
  const [aliExpressAccessBusy, setAliExpressAccessBusy] = useState(false);
  const [thumbnailReloadToken, setThumbnailReloadToken] = useState(0);
  const runnerRef = useRef<BulkImportRunner | null>(null);
  const knownItemIdsRef = useRef<Set<string>>(new Set());
  const thumbnailRequestsRef = useRef<Set<string>>(new Set());
  const thumbnailOptionsRef = useRef<Map<string, string[]>>(new Map());
  const selectedThumbnailUrlsRef = useRef<Map<string, string>>(new Map());
  const previewMetaRef = useRef<
    Map<
      string,
      {
        priceText?: string;
        ratingValue?: string;
        ratingScale?: string;
        ratingCount?: string;
      }
    >
  >(new Map());
  const aliExpressRatingCacheRef = useRef<Map<string, AliExpressSearchRating | null>>(
    new Map(),
  );
  const prefetchPromiseRef = useRef<Promise<void>>(Promise.resolve());

  const isAliExpressSource = useMemo(() => {
    if (!sourceUrl) return false;
    try {
      return /(?:^|\.)aliexpress\.(?:com|us)$/i.test(new URL(sourceUrl).hostname);
    } catch {
      return false;
    }
  }, [sourceUrl]);

  useEffect(() => {
    if (!isAliExpressSource) return;
    let active = true;
    void hasAliExpressAccess()
      .then((granted) => {
        if (active) setAliExpressAccess(granted);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isAliExpressSource]);

  async function handleEnableAliExpressAccess(): Promise<void> {
    if (aliExpressAccessBusy) return;
    setAliExpressAccessBusy(true);
    setError('');
    setNotice('');
    try {
      const granted = await requestAliExpressAccess();
      setAliExpressAccess(granted);
      if (!granted) {
        setNotice(
          'AliExpress access was not granted. List card thumbnails and basic list metadata will still be used.',
        );
        return;
      }
      thumbnailRequestsRef.current = new Set();
      aliExpressRatingCacheRef.current = new Map();
      setThumbnailReloadToken((value) => value + 1);
      setNotice('AliExpress access granted. Loading product thumbnails and full details.');
    } catch (accessError) {
      setError(
        accessError instanceof Error
          ? accessError.message
          : 'Could not request AliExpress access.',
      );
    } finally {
      setAliExpressAccessBusy(false);
    }
  }

  async function refreshJobs(db?: CustodariumDatabase): Promise<void> {
    const activeDb = db ?? database ?? (await getDatabase());
    const loaded = await listImportJobs(activeDb);
    setJobs([...loaded].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)));
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const db = await getDatabase();
        const [loadedFolders, loadedJobs] = await Promise.all([
          listFolders(db),
          listImportJobs(db),
        ]);
        if (!active) return;
        setDatabase(db);
        setFolders(loadedFolders);
        setJobs([...loadedJobs].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)));
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Could not open the local library.');
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (items.length === 0) {
      setDuplicateNames(new Map());
      knownItemIdsRef.current = new Set();
      return;
    }
    void (async () => {
      try {
        const db = database ?? (await getDatabase());
        const map = new Map<string, string>();
        for (const item of items) {
          const duplicate = await findListItemDuplicate(db, item);
          if (duplicate) map.set(item.id, duplicate.name);
        }
        if (!active) return;
        const previousKnown = knownItemIdsRef.current;
        knownItemIdsRef.current = new Set(items.map((item) => item.id));
        setDuplicateNames(map);
        setSelectedIds((previous) => {
          const next = new Set(previous);
          for (const item of items) {
            if (map.has(item.id)) next.delete(item.id);
            else if (!previousKnown.has(item.id)) next.add(item.id);
          }
          return next;
        });
      } catch {
        if (active) setDuplicateNames(new Map());
      }
    })();
    return () => {
      active = false;
    };
  }, [items, database]);

  useEffect(() => {
    if (
      items.length === 0 ||
      sourceTabId === null ||
      (isAliExpressSource && !aliExpressAccess)
    ) {
      return;
    }
    let cancelled = false;
    const pending = items
      .filter(
        (item) =>
          !thumbnailRequestsRef.current.has(item.id) &&
          /^https?:\/\//i.test(item.url),
      )
      .slice(0, 50);
    if (pending.length === 0) return;
    for (const item of pending) thumbnailRequestsRef.current.add(item.id);
    let nextIndex = 0;
    const worker = async () => {
      while (!cancelled) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= pending.length) return;
        const item = pending[index];
        if (!item) return;
        try {
          const candidate = await enrichProductFromUrl(item.url, { sourceTabId });
          if (cancelled) return;
          const productImages = candidate.images
            .map((image) => image.url)
            .filter((url) => /^https?:\/\//i.test(url));
          const metaUpdates: {
            priceText?: string;
            ratingValue?: string;
            ratingScale?: string;
            ratingCount?: string;
          } = {};
          if (
            !item.priceText &&
            candidate.priceAmount &&
            candidate.priceCurrency
          ) {
            metaUpdates.priceText = `${candidate.priceAmount} ${candidate.priceCurrency}`;
          }
          if (
            !item.ratingValue &&
            candidate.ratingValue &&
            candidate.ratingScale
          ) {
            metaUpdates.ratingValue = candidate.ratingValue;
            metaUpdates.ratingScale = candidate.ratingScale;
            if (candidate.ratingCount) metaUpdates.ratingCount = candidate.ratingCount;
          } else if (!item.ratingCount && candidate.ratingCount) {
            metaUpdates.ratingCount = candidate.ratingCount;
          }
          if (
            isAliExpressSource &&
            !item.ratingValue &&
            !metaUpdates.ratingValue &&
            item.retailerProductId
          ) {
            let rating = aliExpressRatingCacheRef.current.get(item.retailerProductId);
            if (rating === undefined) {
              try {
                rating = await fetchAliExpressRatingFromSearch(
                  item.retailerProductId,
                  item.title,
                );
              } catch {
                rating = null;
              }
              if (!cancelled) {
                aliExpressRatingCacheRef.current.set(item.retailerProductId, rating);
              }
            }
            if (rating) {
              metaUpdates.ratingValue = rating.ratingValue;
              metaUpdates.ratingScale = rating.ratingScale;
              if (rating.ratingCount) metaUpdates.ratingCount = rating.ratingCount;
            }
          }
          if (Object.keys(metaUpdates).length > 0) {
            const nextPreviewMeta = new Map(previewMetaRef.current);
            nextPreviewMeta.set(item.id, {
              ...previewMetaRef.current.get(item.id),
              ...metaUpdates,
            });
            previewMetaRef.current = nextPreviewMeta;
            setPreviewMeta(nextPreviewMeta);
          }
          if (productImages.length > 0) {
            const existing =
              thumbnailOptionsRef.current.get(item.id) ??
              (item.imageUrl && /^https?:\/\//i.test(item.imageUrl)
                ? [item.imageUrl]
                : []);
            const merged = [
              ...new Set(
                [...productImages, ...existing].filter((url) =>
                  /^https?:\/\//i.test(url),
                ),
              ),
            ];
            if (merged.length !== existing.length) {
              const nextOptions = new Map(thumbnailOptionsRef.current);
              nextOptions.set(item.id, merged);
              thumbnailOptionsRef.current = nextOptions;
              setThumbnailOptions(nextOptions);
            }
          }
          if (cancelled) return;
        } catch {
          // Keep the list-card thumbnail if the product page cannot be fetched.
        }
      }
    };
    const workerCount = Math.min(3, pending.length);
    const workers = Array.from({ length: workerCount }, () => worker());
    prefetchPromiseRef.current = Promise.allSettled(workers).then(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [items, sourceTabId, isAliExpressSource, aliExpressAccess, thumbnailReloadToken]);

  const options = useMemo(() => folderOptions(folders), [folders]);
  const queue = job ? parseJobQueue(job) : [];
  const selectedItems = items.filter(
    (item) => selectedIds.has(item.id) && !duplicateNames.has(item.id),
  );

  function thumbnailOptionsFor(item: BulkImportItem): string[] {
    const fromState = thumbnailOptions.get(item.id);
    if (fromState && fromState.length > 0) return fromState;
    return item.imageUrl && /^https?:\/\//i.test(item.imageUrl) ? [item.imageUrl] : [];
  }

  function effectiveItemMeta(item: BulkImportItem) {
    const extra = previewMeta.get(item.id);
    return {
      priceText: item.priceText || extra?.priceText || '',
      ratingValue: item.ratingValue || extra?.ratingValue || '',
      ratingScale: item.ratingScale || extra?.ratingScale || '',
      ratingCount: item.ratingCount || extra?.ratingCount || '',
    };
  }

  function currentThumbnailFor(item: BulkImportItem): string {
    const choices = thumbnailOptionsFor(item);
    if (choices.length === 0) return '';
    const selected = selectedThumbnailUrls.get(item.id);
    if (selected && choices.includes(selected)) return selected;
    return choices[0] ?? '';
  }

  function cycleThumbnail(item: BulkImportItem, direction: -1 | 1): void {
    const choices = thumbnailOptionsFor(item);
    if (choices.length <= 1) return;
    const current = currentThumbnailFor(item);
    const currentIndex = Math.max(0, choices.indexOf(current));
    const next = choices[(currentIndex + direction + choices.length) % choices.length];
    if (!next) return;
    const updated = new Map(selectedThumbnailUrlsRef.current);
    updated.set(item.id, next);
    selectedThumbnailUrlsRef.current = updated;
    setSelectedThumbnailUrls(updated);
  }

  function toggleSelection(id: string): void {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAll(): void {
    setSelectedIds(
      new Set(items.filter((item) => !duplicateNames.has(item.id)).map((item) => item.id)),
    );
  }

  function selectNone(): void {
    setSelectedIds(new Set());
  }

  async function handleCreateFolder(event: Event): Promise<void> {
    event.preventDefault();
    if (busy) return;
    const name = newFolderName.trim();
    if (!name) {
      setError('Folder name is required.');
      return;
    }
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const db = database ?? (await getDatabase());
      const created = await createFolder(db, {
        name,
        parentId: newFolderParentId || null,
      });
      const loadedFolders = await listFolders(db);
      setDatabase(db);
      setFolders(loadedFolders);
      setDestinationFolderId(created.id);
      setCreatingFolder(false);
      setNewFolderName('');
      setNewFolderParentId('');
      setNotice(`Created folder "${created.name}" and selected it as the destination.`);
    } catch (createError) {
      setError(
        createError instanceof Error ? createError.message : 'Could not create the folder.',
      );
    } finally {
      setBusy(false);
    }
  }

  function handleAddPastedUrls(): void {
    const parsed = parsePastedUrls(pastedUrls);
    if (parsed.length === 0) {
      setError('Enter one or more valid http(s) product URLs, one per line.');
      return;
    }
    setItems((previous) => mergeBulkItems(previous, parsed));
    setPastedUrls('');
    setError('');
    setNotice(`Added ${parsed.length} URL${parsed.length === 1 ? '' : 's'} to the preview.`);
  }

  async function handleLoadNextPage(): Promise<void> {
    if (!nextPageUrl || busy) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      if (sourceTabId === null) {
        const permissionPromise = requestMediaPermissions([nextPageUrl]);
        const permission = await permissionPromise;
        if (!permission.granted) {
          throw new Error('Permission to load the next list page was not granted.');
        }
      }
      const discovery = await discoverListFromUrl(nextPageUrl, { sourceTabId });
      const pageHandoff = discoveryToHandoff(discovery, nextPageUrl);
      setItems((previous) => mergeBulkItems(previous, pageHandoff.items));
      setNextPageUrl(discovery.nextPageUrl);
      setNotice(
        `Loaded ${pageHandoff.items.length} more item${pageHandoff.items.length === 1 ? '' : 's'}.`,
      );
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load the next page.');
    } finally {
      setBusy(false);
    }
  }

  function launchRunner(db: CustodariumDatabase, jobRecord: ImportJobRecord): BulkImportRunner {
    const runner = new BulkImportRunner({
      db,
      job: jobRecord,
      concurrency: 3,
      maxRetries: 2,
      sourceTabId,
      onUpdate: (updated) => {
        if (runnerRef.current === runner) setJob(updated);
      },
    });
    runnerRef.current = runner;
    setJob(runner.getJob());
    setRunnerState('running');
    void runner
      .run()
      .then(async (finalJob) => {
        setJob(finalJob);
        if (runnerRef.current === runner) {
          runnerRef.current = null;
          setRunnerState('idle');
        }
        await refreshJobs(db);
      })
      .catch((runError: unknown) => {
        if (runnerRef.current === runner) {
          runnerRef.current = null;
          setRunnerState('idle');
        }
        setError(runError instanceof Error ? runError.message : 'Import job failed.');
      });
    return runner;
  }

  async function handleStartImport(): Promise<void> {
    if (busy || selectedItems.length === 0) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await prefetchPromiseRef.current.catch(() => undefined);
      const db = database ?? (await getDatabase());
      await assertNewStorageWriteAllowed(db);
      if (sourceTabId === null) {
        const urls = selectedItems.map((item) => item.url);
        const permissionPromise = requestMediaPermissions(urls);
        const permission = await permissionPromise;
        if (!permission.granted) {
          throw new Error(
            'Permission to read the selected product pages in the background was not granted.',
          );
        }
      }
      const latestOptions = thumbnailOptionsRef.current;
      const latestSelected = selectedThumbnailUrlsRef.current;
      const latestMeta = previewMetaRef.current;
      const itemsWithThumbnails = selectedItems.map((item) => {
        const choices =
          latestOptions.get(item.id) ??
          (item.imageUrl && /^https?:\/\//i.test(item.imageUrl) ? [item.imageUrl] : []);
        const selected = latestSelected.get(item.id);
        const chosen = selected && choices.includes(selected) ? selected : choices[0];
        const extra = latestMeta.get(item.id);
        const mergedMeta = {
          priceText: item.priceText || extra?.priceText || '',
          ratingValue: item.ratingValue || extra?.ratingValue || '',
          ratingScale: item.ratingScale || extra?.ratingScale || '',
          ratingCount: item.ratingCount || extra?.ratingCount || '',
        };
        return {
          ...item,
          ...(chosen ? { selectedImageUrl: chosen } : {}),
          ...(mergedMeta.priceText && !item.priceText
            ? { priceText: mergedMeta.priceText }
            : {}),
          ...(mergedMeta.ratingValue && !item.ratingValue
            ? {
                ratingValue: mergedMeta.ratingValue,
                ratingScale: mergedMeta.ratingScale,
                ...(mergedMeta.ratingCount ? { ratingCount: mergedMeta.ratingCount } : {}),
              }
            : {}),
        };
      });
      const created = await createImportJob(
        db,
        createBulkImportJobInput({
          sourceType,
          sourceUrl,
          retailer: selectedItems[0]?.retailer,
          destinationFolderId: destinationFolderId || null,
          items: itemsWithThumbnails,
        }),
      );
      if (initial.key) removeImportHandoff(initial.key);
      await refreshJobs(db);
      launchRunner(db, created);
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : 'Could not start the import.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePause(): Promise<void> {
    const runner = runnerRef.current;
    if (!runner) return;
    try {
      const updated = await runner.pause();
      setJob(updated);
      setRunnerState('paused');
      await refreshJobs();
    } catch (pauseError) {
      setError(pauseError instanceof Error ? pauseError.message : 'Could not pause import.');
    }
  }

  async function handleResume(): Promise<void> {
    const runner = runnerRef.current;
    if (runner) {
      try {
        const updated = await runner.resume();
        setJob(updated);
        setRunnerState('running');
      } catch (resumeError) {
        setError(resumeError instanceof Error ? resumeError.message : 'Could not resume import.');
      }
      return;
    }
    if (!job) return;
    try {
      const db = database ?? (await getDatabase());
      await assertNewStorageWriteAllowed(db);
      if (sourceTabId === null) {
        const pendingUrls = parseJobQueue(job)
          .filter((item) => item.status === 'pending' || item.status === 'running')
          .map((item) => item.url);
        const permissionPromise = requestMediaPermissions(pendingUrls);
        const permission = await permissionPromise;
        if (!permission.granted) {
          throw new Error('Permission to read the pending product pages was not granted.');
        }
      }
      const fresh = await db.import_jobs.get(job.id);
      if (!fresh) throw new Error('Import job no longer exists.');
      launchRunner(db, fresh);
    } catch (resumeError) {
      setError(resumeError instanceof Error ? resumeError.message : 'Could not resume import.');
    }
  }

  async function handleCancel(): Promise<void> {
    const runner = runnerRef.current;
    try {
      if (runner) {
        const updated = await runner.cancel();
        setJob(updated);
        runnerRef.current = null;
        setRunnerState('idle');
      } else if (job) {
        const db = database ?? (await getDatabase());
        const updated = await updateImportJob(db, job.id, { status: 'cancelled' });
        setJob(updated);
      }
      await refreshJobs();
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : 'Could not cancel import.');
    }
  }

  async function handleRetryFailed(): Promise<void> {
    if (!job || runnerState !== 'idle') return;
    try {
      const db = database ?? (await getDatabase());
      await assertNewStorageWriteAllowed(db);
      if (sourceTabId === null) {
        const failedUrls = parseJobQueue(job)
          .filter((item) => item.status === 'failed')
          .map((item) => item.url);
        const permissionPromise = requestMediaPermissions(failedUrls);
        const permission = await permissionPromise;
        if (!permission.granted) {
          throw new Error('Permission to read the failed product pages was not granted.');
        }
      }
      const fresh = await db.import_jobs.get(job.id);
      if (!fresh) throw new Error('Import job no longer exists.');
      const retriedQueue = resetFailedItems(parseJobQueue(fresh));
      const updated = await updateImportJob(db, fresh.id, {
        status: 'pending',
        queue: retriedQueue,
      });
      setJob(updated);
      launchRunner(db, updated);
    } catch (retryError) {
      setError(retryError instanceof Error ? retryError.message : 'Could not retry failed items.');
    }
  }

  async function handleOpenJob(jobRecord: ImportJobRecord): Promise<void> {
    setError('');
    setNotice('');
    setJob(jobRecord);
    setRunnerState('idle');
  }

  async function handleBackToPreview(): Promise<void> {
    if (runnerState === 'running' || runnerState === 'paused') return;
    setJob(null);
    setError('');
    setNotice('');
    await refreshJobs();
  }

  async function handleNewImport(): Promise<void> {
    if (runnerState === 'running' || runnerState === 'paused') return;
    setJob(null);
    setItems([]);
    setSelectedIds(new Set());
    setDuplicateNames(new Map());
    setNextPageUrl(undefined);
    setDestinationFolderId('');
    setPastedUrls('');
    setError('');
    setNotice('');
    knownItemIdsRef.current = new Set();
    thumbnailRequestsRef.current = new Set();
    thumbnailOptionsRef.current = new Map();
    selectedThumbnailUrlsRef.current = new Map();
    previewMetaRef.current = new Map();
    aliExpressRatingCacheRef.current = new Map();
    prefetchPromiseRef.current = Promise.resolve();
    setThumbnailOptions(new Map());
    setSelectedThumbnailUrls(new Map());
    setPreviewMeta(new Map());
    await refreshJobs();
  }

  const cartItems = items.filter((item) => item.listType !== 'saved-for-later');
  const savedForLaterItems = items.filter((item) => item.listType === 'saved-for-later');
  const showCartSections = sourceType === 'cart';

  function renderPreviewItem(item: BulkImportItem) {
    const duplicateName = duplicateNames.get(item.id);
    const checked = selectedIds.has(item.id) && !duplicateName;
    const choices = thumbnailOptionsFor(item);
    const currentThumbnail = currentThumbnailFor(item);
    const hasMultipleThumbnails = choices.length > 1;
    const choiceIndex = Math.max(0, choices.indexOf(currentThumbnail));
    const itemMeta = effectiveItemMeta(item);
    return (
      <li
        class={`import__item ${duplicateName ? 'import__item--duplicate' : ''}`}
        key={item.id}
      >
        <div class="import__item-row">
          <input
            id={`import-item-${item.id}`}
            class="import__item-check"
            type="checkbox"
            checked={checked}
            disabled={Boolean(duplicateName)}
            onChange={() => toggleSelection(item.id)}
          />
          <div class="import__item-thumb">
            <div class="import__thumb-frame">
              <ImportThumbnail url={currentThumbnail} alt={item.title} />
            </div>
            <div class="import__thumb-controls">
              <button
                type="button"
                class="import__thumb-arrow"
                aria-label={`Previous thumbnail for ${item.title}`}
                title="Previous thumbnail"
                disabled={!hasMultipleThumbnails}
                onClick={() => cycleThumbnail(item, -1)}
              >
                ‹
              </button>
              <span class="import__thumb-count" aria-live="polite">
                {choices.length > 0 ? `${choiceIndex + 1}/${choices.length}` : '-'}
              </span>
              <button
                type="button"
                class="import__thumb-arrow"
                aria-label={`Next thumbnail for ${item.title}`}
                title="Next thumbnail"
                disabled={!hasMultipleThumbnails}
                onClick={() => cycleThumbnail(item, 1)}
              >
                ›
              </button>
            </div>
          </div>
          <label class="import__item-body" for={`import-item-${item.id}`}>
            <span class="import__item-title">{item.title}</span>
            <span class="muted import__item-url">
              {itemMeta.priceText ? `${itemMeta.priceText} - ` : ''}
              {item.retailer}
              {item.retailerProductId ? ` - ${item.retailerProductId}` : ''}
              {itemMeta.ratingValue && itemMeta.ratingScale
                ? ` - ${itemMeta.ratingValue}/${itemMeta.ratingScale}${
                    itemMeta.ratingCount ? ` (${itemMeta.ratingCount})` : ''
                  }`
                : ''}
              {!showCartSections && item.listType === 'saved-for-later' ? ' - Saved for Later' : ''}
            </span>
            {duplicateName ? (
              <span class="import__item-duplicate">
                Already in library: {duplicateName} - will be skipped
              </span>
            ) : null}
          </label>
        </div>
      </li>
    );
  }
  if (job) {
    const processedPercent =
      job.counts.discovered > 0
        ? Math.min(100, Math.round((job.counts.processed / job.counts.discovered) * 100))
        : 0;
    const hasPending = queue.some(
      (item) => item.status === 'pending' || item.status === 'running',
    );
    const canResume = runnerState !== 'running' && hasPending && job.status !== 'completed';
    const canPause = runnerState === 'running';
    const canCancel =
      runnerState === 'running' ||
      runnerState === 'paused' ||
      job.status === 'running' ||
      job.status === 'paused' ||
      job.status === 'pending';
    const canRetry = runnerState === 'idle' && job.counts.failed > 0;
    const folderName =
      folders.find((folder) => folder.id === job.destinationFolderId)?.name ?? 'No folder (Unsorted)';
    return (
      <div class="import">
        <header class="import__header">
          <BrandMark variant="horizontal" class="import__logo" />
          <div class="import__heading">
            <p class="import__eyebrow">Bulk import</p>
            <h1>Import job</h1>
          </div>
        </header>

        {error ? (
          <p class="import__error" role="alert">
            {error}
          </p>
        ) : null}

        <section class="import__card">
          <div class="import__job-summary">
            <div>
              <h2>{jobSourceLabel(job)}</h2>
              <p class="muted">
                {queue.length} discovered · destination: {folderName}
              </p>
            </div>
            <span class={`import__status import__status--${job.status}`} role="status">
              {runnerState === 'paused' ? 'Paused' : statusLabel(job.status)}
            </span>
          </div>
          <div
            class="import__progress"
            role="progressbar"
            aria-label="Import progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={processedPercent}
            aria-valuetext={`${processedPercent}%`}
          >
            <div class="import__progress-bar" style={{ width: `${processedPercent}%` }} />
          </div>
          <p class="muted">
            {job.counts.processed} / {job.counts.discovered} processed ({processedPercent}%) ·{' '}
            {job.counts.succeeded} succeeded · {job.counts.skipped} skipped ·{' '}
            {job.counts.failed} failed
          </p>
          <div class="import__actions">
            {canPause ? (
              <button
                type="button"
                class="import__secondary"
                onClick={() => void handlePause()}
              >
                Pause
              </button>
            ) : null}
            {canResume ? (
              <button
                type="button"
                class="import__primary"
                onClick={() => void handleResume()}
              >
                Resume
              </button>
            ) : null}
            {canCancel ? (
              <button
                type="button"
                class="import__secondary"
                onClick={() => void handleCancel()}
              >
                Cancel
              </button>
            ) : null}
            {canRetry ? (
              <button
                type="button"
                class="import__primary"
                onClick={() => void handleRetryFailed()}
              >
                Retry failed ({job.counts.failed})
              </button>
            ) : null}
            {runnerState === 'idle' ? (
              <>
                <button
                  type="button"
                  class="import__secondary"
                  onClick={() => void handleBackToPreview()}
                >
                  Back to preview
                </button>
                <button
                  type="button"
                  class="import__secondary"
                  onClick={() => void handleNewImport()}
                >
                  New import
                </button>
                <button
                  type="button"
                  class="import__secondary"
                  onClick={() => void openDashboard()}
                >
                  Open library
                </button>
              </>
            ) : null}
          </div>
        </section>

        {job.counts.processed === job.counts.discovered && job.counts.discovered > 0 ? (
          <section class="import__card import__report" aria-label="Import report" role="status">
            <h2>Report</h2>
            <p>
              Import finished: {job.counts.succeeded} succeeded, {job.counts.skipped} skipped
              (already in library), {job.counts.failed} failed.
            </p>
            {job.counts.failed > 0 ? (
              <p class="muted">
                Failed items remain available for retry; no existing library records were
                overwritten.
              </p>
            ) : null}
          </section>
        ) : null}

        <section class="import__card" aria-label="Import queue">
          <h2>Queue</h2>
          <ul class="import__queue">
            {queue.map((item) => (
              <li class="import__queue-item" key={item.id}>
                <span class={`import__item-status import__item-status--${item.status}`}>
                  {item.status}
                </span>
                <div class="import__item-body">
                  <span class="import__item-title">{item.title}</span>
                  <span class="muted import__item-url">{item.url}</span>
                  {item.error ? (
                    <span class="import__item-error">
                      {item.status === 'failed' ? 'Error: ' : ''}
                      {item.error}
                    </span>
                  ) : null}
                </div>
                {item.attempts > 1 ? (
                  <span class="muted import__item-attempts">attempts: {item.attempts}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      </div>
    );
  }

  return (
    <div class="import">
      <header class="import__header">
        <BrandMark variant="horizontal" class="import__logo" />
        <div class="import__heading">
          <p class="import__eyebrow">Bulk import</p>
          <h1>{items.length > 0 ? 'Select products to import' : 'Import products'}</h1>
        </div>
      </header>

      {error ? (
        <p class="import__error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p class="import__notice" role="status">
          {notice}
        </p>
      ) : null}

      <section class="import__card">
        <div class="import__section-header">
          <div>
            <h2>Preview</h2>
            <p class="muted">
              {sourceUrl
                ? `Source: ${sourceTypeLabel(sourceType, sourceUrl)} — ${sourceUrl}`
                : 'Paste product URLs or open the importer from a supported list page.'}
            </p>
          </div>
          {items.length > 0 ? (
            <div class="import__actions">
              <button type="button" class="import__secondary" onClick={selectAll}>
                Select all
              </button>
              <button type="button" class="import__secondary" onClick={selectNone}>
                Select none
              </button>
            </div>
          ) : null}
        </div>

        {items.length === 0 ? (
          <p class="muted">
            Open an Amazon, AliExpress or eBay wishlist, watchlist or cart page and use the
            Custodarium toolbar icon, or paste product URLs below.
          </p>
        ) : showCartSections ? (
          <div class="import__item-groups">
            {cartItems.length > 0 ? (
              <section class="import__item-group" aria-label="Cart items">
                <h3 class="import__group-title">Cart ({cartItems.length})</h3>
                <ul class="import__items">{cartItems.map(renderPreviewItem)}</ul>
              </section>
            ) : null}
            {cartItems.length > 0 && savedForLaterItems.length > 0 ? (
              <hr class="import__group-divider" />
            ) : null}
            {savedForLaterItems.length > 0 ? (
              <section class="import__item-group" aria-label="Saved for Later items">
                <h3 class="import__group-title">Saved for Later ({savedForLaterItems.length})</h3>
                <ul class="import__items">{savedForLaterItems.map(renderPreviewItem)}</ul>
              </section>
            ) : null}
          </div>
        ) : (
          <ul class="import__items">{items.map(renderPreviewItem)}</ul>
        )}

        {isAliExpressSource && items.length > 0 && !aliExpressAccess ? (
          <div class="import__access">
            <button
              type="button"
              class="import__secondary"
              disabled={busy || aliExpressAccessBusy}
              onClick={() => void handleEnableAliExpressAccess()}
            >
              {aliExpressAccessBusy
                ? 'Requesting access.'
                : 'Load AliExpress thumbnails & full details'}
            </button>
            <p class="muted import__hint">
              AliExpress redirects product pages to a regional domain. Allow one-time AliExpress
              page access to load all product images and full specifications; otherwise the
              wishlist-card thumbnail and basic list metadata are used.
            </p>
          </div>
        ) : null}

        {nextPageUrl ? (
          <div class="import__actions">
            <button
              type="button"
              class="import__secondary"
              disabled={busy}
              onClick={() => void handleLoadNextPage()}
            >
              {busy ? 'Loading next page…' : 'Load next list page'}
            </button>
          </div>
        ) : null}

        <div class="import__paste">
          <label class="import__field-label" for="pasted-urls">
            Add product URLs (one per line)
          </label>
          <textarea
            id="pasted-urls"
            rows={3}
            placeholder="https://www.amazon.com/dp/…"
            value={pastedUrls}
            onInput={(event) => setPastedUrls(event.currentTarget.value)}
          />
          <div class="import__actions">
            <button
              type="button"
              class="import__secondary"
              disabled={!pastedUrls.trim()}
              onClick={handleAddPastedUrls}
            >
              Add to preview
            </button>
          </div>
        </div>

        {items.length > 0 ? (
          <div class="import__start">
            <div class="import__destination">
              <label class="import__field-label">
                <span>Destination folder</span>
                <select
                  aria-label="Destination folder"
                  value={destinationFolderId}
                  disabled={busy}
                  onChange={(event) => setDestinationFolderId(event.currentTarget.value)}
                >
                  <option value="">No folder (Unsorted)</option>
                  {options.map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folder.label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                class="import__secondary"
                disabled={busy}
                aria-expanded={creatingFolder}
                onClick={() => {
                  setCreatingFolder((previous) => !previous);
                  setError('');
                }}
              >
                {creatingFolder ? 'Cancel new folder' : 'New folder'}
              </button>
            </div>
            {creatingFolder ? (
              <form
                class="import__new-folder"
                aria-label="Create destination folder"
                onSubmit={(event) => void handleCreateFolder(event)}
              >
                <label class="import__field-label">
                  <span>New folder name</span>
                  <input
                    aria-label="New folder name"
                    data-autofocus
                    maxLength={120}
                    value={newFolderName}
                    placeholder="e.g. Living room ideas"
                    onInput={(event) => setNewFolderName(event.currentTarget.value)}
                  />
                </label>
                <label class="import__field-label">
                  <span>Parent folder</span>
                  <select
                    aria-label="New folder parent"
                    value={newFolderParentId}
                    disabled={busy}
                    onChange={(event) => setNewFolderParentId(event.currentTarget.value)}
                  >
                    <option value="">None (top level)</option>
                    {options.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div class="import__actions">
                  <button
                    type="submit"
                    class="import__secondary"
                    disabled={busy || !newFolderName.trim()}
                  >
                    Create folder
                  </button>
                </div>
              </form>
            ) : null}
            <button
              type="button"
              class="import__primary"
              disabled={busy || selectedItems.length === 0}
              onClick={() => void handleStartImport()}
            >
              {busy
                ? 'Preparing…'
                : `Start import (${selectedItems.length} selected)`}
            </button>
            <p class="muted import__hint">
              {sourceTabId !== null
                ? 'Product pages are fetched in the background using your open list tab — no extra tabs open and no extra site permission is needed. Keep that tab open until the import finishes. '
                : 'Product pages are fetched in the background after a one-time site access permission prompt for the selected product origins — no tabs will open. '}
              Each item saves metadata plus exactly one chosen thumbnail image (use the arrows to
              change it) locally and never changes your cart, wishlist or account. Missing data is
              not invented.
            </p>
          </div>
        ) : null}
      </section>

      {jobs.length > 0 ? (
        <section class="import__card" aria-label="Recent import jobs">
          <h2>Recent import jobs</h2>
          <ul class="import__jobs">
            {jobs.slice(0, 8).map((jobRecord) => (
              <li class="import__job-row" key={jobRecord.id}>
                <div>
                  <strong>{jobSourceLabel(jobRecord)}</strong>
                  <p class="muted">
                    {statusLabel(jobRecord.status)} · {jobRecord.counts.succeeded} succeeded ·{' '}
                    {jobRecord.counts.skipped} skipped · {jobRecord.counts.failed} failed ·{' '}
                    {jobRecord.counts.discovered} discovered
                  </p>
                </div>
                <button
                  type="button"
                  class="import__secondary"
                  aria-label={`Open import job: ${jobSourceLabel(jobRecord)}, ${statusLabel(jobRecord.status)}`}
                  onClick={() => void handleOpenJob(jobRecord)}
                >
                  Open
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
