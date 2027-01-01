import type {
  CustodariumDatabase,
  ImportJobCounts,
  ImportJobRecord,
  ImportJobStatus,
} from '../database';
import { StorageBudgetError, updateImportJob } from '../database';
import { DuplicateProductError } from '../capture/errors';
import {
  saveCapturedProduct,
  type SavedCaptureResult,
} from '../capture/save';
import type { ExtractedCandidate } from '../capture/types';
import { createId, nowIso } from '../utils/ids';
import { findListItemDuplicate } from './duplicates';
import { enrichProductFromUrl } from './enrich';
import {
  buildListMetadataCandidate,
  isListMetadataFallbackError,
  mergeListMetadataIntoExtracted,
} from './list-fallback';
import { parseJobQueue, type BulkImportItem } from './types';

export type BulkEnrichHandler = (
  item: BulkImportItem,
) => Promise<ExtractedCandidate>;

export type BulkSaveHandler = (
  candidate: ExtractedCandidate,
  item: BulkImportItem,
  destinationFolderId: string | null,
  primaryImageUrl: string | undefined,
) => Promise<SavedCaptureResult>;

export interface BulkImportRunnerOptions {
  db: CustodariumDatabase;
  job: ImportJobRecord;
  concurrency?: number;
  maxRetries?: number;
  retryDelayMs?: number;
  sourceTabId?: number | null;
  enrichItem?: BulkEnrichHandler;
  saveItem?: BulkSaveHandler;
  onUpdate?: (job: ImportJobRecord) => void;
}

function computeCounts(queue: BulkImportItem[]): ImportJobCounts {
  let succeeded = 0;
  let failed = 0;
  let skipped = 0;
  for (const item of queue) {
    if (item.status === 'succeeded') succeeded += 1;
    else if (item.status === 'failed') failed += 1;
    else if (item.status === 'skipped') skipped += 1;
  }
  return {
    discovered: queue.length,
    processed: succeeded + failed + skipped,
    succeeded,
    failed,
    skipped,
  };
}

export function createDefaultSaveHandler(db: CustodariumDatabase): BulkSaveHandler {
  return (candidate, _item, destinationFolderId, primaryImageUrl) =>
    saveCapturedProduct(db, candidate, {
      selectedImageUrls: primaryImageUrl ? [primaryImageUrl] : [],
      primaryImageUrl,
      selectedDocumentUrls: [],
      destinationFolderId,
    });
}

export class BulkImportRunner {
  private readonly db: CustodariumDatabase;
  private readonly concurrency: number;
  private readonly maxRetries: number;
  private readonly retryDelayMs: number;
  private readonly enrichItem: BulkEnrichHandler;
  private readonly saveItem: BulkSaveHandler;
  private readonly onUpdate?: (job: ImportJobRecord) => void;
  private job: ImportJobRecord;
  private queue: BulkImportItem[];
  private paused = false;
  private cancelled = false;
  private budgetBlockedMessage: string | null = null;
  private waiters: Array<() => void> = [];
  private persistChain: Promise<ImportJobRecord>;

  constructor(options: BulkImportRunnerOptions) {
    this.db = options.db;
    this.job = { ...options.job };
    this.queue = parseJobQueue(options.job);
    this.concurrency = Math.max(1, options.concurrency ?? 3);
    this.maxRetries = Math.max(0, options.maxRetries ?? 2);
    this.retryDelayMs = Math.max(0, options.retryDelayMs ?? 400);
    const sourceTabId = options.sourceTabId ?? null;
    this.enrichItem =
      options.enrichItem ??
      ((item) => enrichProductFromUrl(item.url, { sourceTabId }));
    this.saveItem = options.saveItem ?? createDefaultSaveHandler(this.db);
    this.onUpdate = options.onUpdate;
    this.persistChain = Promise.resolve(this.cloneJob());
  }

  private cloneJob(): ImportJobRecord {
    return {
      ...this.job,
      counts: { ...this.job.counts },
      queue: this.queue.map((item) => ({ ...item })),
    };
  }

  getJob(): ImportJobRecord {
    return this.cloneJob();
  }

  private persist(status: ImportJobStatus): Promise<ImportJobRecord> {
    const task = this.persistChain.then(async () => {
      const updated = await updateImportJob(this.db, this.job.id, {
        status,
        counts: computeCounts(this.queue),
        queue: this.queue.map((item) => ({ ...item })),
      });
      this.job = updated;
      const snapshot = this.cloneJob();
      this.onUpdate?.(snapshot);
      return snapshot;
    });
    this.persistChain = task.catch(() => this.cloneJob());
    return task;
  }

  private waitForResume(): Promise<void> {
    if (!this.paused || this.cancelled) return Promise.resolve();
    return new Promise((resolve) => {
      this.waiters.push(resolve);
    });
  }

  async pause(): Promise<ImportJobRecord> {
    if (this.cancelled || this.paused) return this.getJob();
    this.paused = true;
    return this.persist('paused');
  }

  async resume(): Promise<ImportJobRecord> {
    if (this.cancelled) return this.getJob();
    this.paused = false;
    const waiters = this.waiters.splice(0);
    for (const resolve of waiters) resolve();
    return this.persist('running');
  }

  async cancel(): Promise<ImportJobRecord> {
    this.cancelled = true;
    this.paused = false;
    const waiters = this.waiters.splice(0);
    for (const resolve of waiters) resolve();
    return this.persist('cancelled');
  }

  private async processItem(item: BulkImportItem): Promise<void> {
    const maxAttempts = this.maxRetries + 1;
    while (item.attempts <= maxAttempts) {
      if (this.cancelled) {
        item.status = 'pending';
        item.startedAt = undefined;
        return;
      }
      if (this.budgetBlockedMessage) {
        item.status = 'failed';
        item.error = this.budgetBlockedMessage;
        item.finishedAt = nowIso();
        return;
      }
      try {
        const duplicate = await findListItemDuplicate(this.db, item);
        if (duplicate) {
          item.status = 'skipped';
          item.error = `Already in library: ${duplicate.name}`;
          item.productId = duplicate.id;
          item.finishedAt = nowIso();
          return;
        }
        let candidate = await this.enrichItem(item);
        if (this.cancelled) {
          item.status = 'pending';
          item.startedAt = undefined;
          return;
        }
        if (this.job.sourceType !== 'pasted-urls') {
          candidate = mergeListMetadataIntoExtracted(candidate, item);
        }
        const chosenImageUrl =
          item.selectedImageUrl && /^https?:\/\//i.test(item.selectedImageUrl)
            ? item.selectedImageUrl
            : undefined;
        if (
          chosenImageUrl &&
          !candidate.images.some((image) => image.url === chosenImageUrl)
        ) {
          candidate = {
            ...candidate,
            images: [
              { url: chosenImageUrl, alt: item.title, source: 'list-page' },
              ...candidate.images,
            ],
          };
        }
        // List imports save exactly one chosen image per item; the preview thumbnail selection
        // (or first candidate image) determines the primary and only saved image.
        const primaryImageUrl = chosenImageUrl ?? candidate.images[0]?.url;
        const result = await this.saveItem(
          candidate,
          item,
          this.job.destinationFolderId ?? null,
          primaryImageUrl,
        );
        item.status = 'succeeded';
        item.productId = result.product.id;
        item.title = result.product.name;
        item.error = undefined;
        item.finishedAt = nowIso();
        return;
      } catch (error) {
        if (this.cancelled) {
          item.status = 'pending';
          item.startedAt = undefined;
          return;
        }
        if (error instanceof DuplicateProductError) {
          item.status = 'skipped';
          item.error = error.message;
          item.productId = error.existingProduct.id;
          item.finishedAt = nowIso();
          return;
        }
        if (error instanceof StorageBudgetError) {
          this.budgetBlockedMessage = error.message;
          item.status = 'failed';
          item.error = error.message;
          item.finishedAt = nowIso();
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        if (item.attempts < maxAttempts) {
          item.error = message;
          if (this.retryDelayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
          }
          if (this.cancelled) {
            item.status = 'pending';
            item.startedAt = undefined;
            return;
          }
          item.attempts += 1;
          item.status = 'running';
          await this.persist(this.paused ? 'paused' : 'running');
          continue;
        }
        // List-discovered items (not pasted URLs) can still be saved from genuine list-card
        // metadata when the product page cannot be fetched (e.g. cross-origin regional
        // redirect blocked by CORS) or cannot be extracted (e.g. a blocked/JS-only page
        // with no product-name DOM). Full enrichment is always preferred when available.
        const listFallback =
          this.job.sourceType !== 'pasted-urls' && isListMetadataFallbackError(message)
            ? buildListMetadataCandidate(item)
            : null;
        if (listFallback) {
          try {
            let fallbackResult: SavedCaptureResult;
            try {
              fallbackResult = await this.saveItem(
                listFallback,
                item,
                this.job.destinationFolderId ?? null,
                listFallback.images[0]?.url,
              );
            } catch (fallbackSaveError) {
              if (fallbackSaveError instanceof DuplicateProductError) {
                item.status = 'skipped';
                item.error = fallbackSaveError.message;
                item.productId = fallbackSaveError.existingProduct.id;
                item.finishedAt = nowIso();
                return;
              }
              if (fallbackSaveError instanceof StorageBudgetError) {
                this.budgetBlockedMessage = fallbackSaveError.message;
                item.status = 'failed';
                item.error = fallbackSaveError.message;
                item.finishedAt = nowIso();
                return;
              }
              if (listFallback.images.length > 0) {
                fallbackResult = await this.saveItem(
                  { ...listFallback, images: [] },
                  item,
                  this.job.destinationFolderId ?? null,
                  undefined,
                );
              } else {
                throw fallbackSaveError;
              }
            }
            item.status = 'succeeded';
            item.productId = fallbackResult.product.id;
            item.title = fallbackResult.product.name;
            item.error = undefined;
            item.finishedAt = nowIso();
            return;
          } catch (fallbackError) {
            if (fallbackError instanceof StorageBudgetError) {
              this.budgetBlockedMessage = fallbackError.message;
              item.status = 'failed';
              item.error = fallbackError.message;
              item.finishedAt = nowIso();
              return;
            }
            const fallbackMessage =
              fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
            item.status = 'failed';
            item.error = `${message} (list metadata fallback also failed: ${fallbackMessage})`;
            item.finishedAt = nowIso();
            return;
          }
        }
        item.status = 'failed';
        item.error = message;
        item.finishedAt = nowIso();
        return;
      }
    }
  }

  async run(): Promise<ImportJobRecord> {
    if (this.cancelled) return this.persist('cancelled');
    this.paused = false;
    for (const item of this.queue) {
      if (item.status === 'running') {
        // Interrupted in-flight item from a previous session: retry from pending.
        item.status = 'pending';
        item.attempts = 0;
        item.startedAt = undefined;
        item.error = undefined;
      }
    }
    await this.persist('running');
    const pendingCount = this.queue.filter((item) => item.status === 'pending').length;
    const worker = async () => {
      while (true) {
        if (this.cancelled) return;
        if (this.paused) {
          await this.waitForResume();
          if (this.cancelled) return;
          continue;
        }
        const item = this.queue.find((entry) => entry.status === 'pending');
        if (!item) return;
        item.status = 'running';
        item.attempts += 1;
        item.startedAt = nowIso();
        item.error = undefined;
        await this.persist(this.paused ? 'paused' : 'running');
        await this.processItem(item);
        if (this.cancelled) return;
        await this.persist(this.paused ? 'paused' : 'running');
      }
    };
    const workers = Array.from(
      { length: Math.min(this.concurrency, Math.max(1, pendingCount)) },
      () => worker(),
    );
    await Promise.all(workers);
    if (this.cancelled) {
      return this.persist('cancelled');
    }
    return this.persist('completed');
  }
}

export function createBulkImportJobInput(input: {
  sourceType: string;
  sourceUrl: string;
  retailer?: string;
  destinationFolderId?: string | null;
  items: BulkImportItem[];
}) {
  const items = input.items.map((item) => ({ ...item, id: item.id || createId() }));
  return {
    retailer: input.retailer,
    sourceType: input.sourceType,
    sourceUrl: input.sourceUrl || undefined,
    destinationFolderId: input.destinationFolderId ?? null,
    queue: items,
    counts: {
      discovered: items.length,
      processed: 0,
      succeeded: 0,
      failed: 0,
      skipped: 0,
    },
  };
}
