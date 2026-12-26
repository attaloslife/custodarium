import { getDatabase } from '../database/client';
import { captureSnapshotFromTab } from '../snapshots/capture';
import {
  AssetFetchAggregateError,
  DuplicateProductError,
  MediaPermissionError,
  type AssetFetchFailure,
} from './errors';
import { sanitizeCandidate } from './handoff';
import { requestMediaPermissions } from './permissions';
import {
  resolveSelectionForPermissions,
  saveCapturedProduct,
  type SavedCaptureResult,
} from './save';
import type { ExtractedCandidate } from './types';

export const QUICK_SAVE_MESSAGE = 'custodarium.quick-save';

export interface QuickSaveRequest {
  type: typeof QUICK_SAVE_MESSAGE;
  candidate: ExtractedCandidate;
  selectedImageUrls: string[];
  primaryImageUrl?: string;
  destinationFolderId?: string | null;
  tabId?: number | null;
  includeSnapshot?: boolean;
}

export interface QuickSaveErrorPayload {
  name: string;
  message: string;
  origins?: string[];
  failures?: AssetFetchFailure[];
}

export type QuickSaveResponse =
  | { ok: true; result: SavedCaptureResult }
  | { ok: false; error: QuickSaveErrorPayload };

export interface QuickSaveDisplayError {
  message: string;
  failures?: AssetFetchFailure[];
}

export function isQuickSaveRequest(value: unknown): value is QuickSaveRequest {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return record.type === QUICK_SAVE_MESSAGE;
}

function serializeQuickSaveError(error: unknown): QuickSaveErrorPayload {
  if (error instanceof MediaPermissionError) {
    return {
      name: error.name,
      message: error.message,
      origins: error.origins,
    };
  }
  if (error instanceof AssetFetchAggregateError) {
    return {
      name: error.name,
      message: error.message,
      failures: error.failures,
    };
  }
  if (error instanceof DuplicateProductError) {
    return { name: error.name, message: error.message };
  }
  return {
    name: error instanceof Error ? error.name : 'Error',
    message: error instanceof Error ? error.message : 'Capture failed.',
  };
}

export function describeQuickSaveError(error: QuickSaveErrorPayload): QuickSaveDisplayError {
  if (error.name === 'MediaPermissionError') {
    return {
      message:
        'Permission to download the selected image origin(s) was not granted. Use Advanced Save to save metadata only or try again.',
    };
  }
  if (error.name === 'AssetFetchAggregateError') {
    return {
      message: `${error.message} Use Advanced Save to deselect failed items and try again.`,
      failures: error.failures,
    };
  }
  return { message: error.message || 'Capture failed.' };
}

/**
 * Runs in the event-driven background worker so a toolbar popup closing during the
 * optional host-permission prompt cannot cancel the save. `requestMediaPermissions`
 * must run synchronously before any await so the click gesture is preserved.
 */
export async function runQuickSave(request: QuickSaveRequest): Promise<QuickSaveResponse> {
  try {
    const candidate = sanitizeCandidate(request.candidate);
    const selection = {
      selectedImageUrls: Array.isArray(request.selectedImageUrls)
        ? request.selectedImageUrls.filter((url): url is string => typeof url === 'string')
        : [],
      primaryImageUrl:
        typeof request.primaryImageUrl === 'string' ? request.primaryImageUrl : undefined,
      selectedDocumentUrls: [] as string[],
    };
    const resolved = resolveSelectionForPermissions(candidate, selection);
    const urls = [...resolved.imageUrls, ...resolved.documentUrls];
    // Must be called immediately in the message handler's gesture turn.
    const permissionPromise = requestMediaPermissions(urls);
    const permission = await permissionPromise;
    if (!permission.granted) {
      throw new MediaPermissionError(permission.origins);
    }
    const db = await getDatabase();
    let snapshotHtml: string | undefined;
    let snapshotError: string | undefined;
    if (request.includeSnapshot) {
      const tabId =
        typeof request.tabId === 'number' && Number.isInteger(request.tabId)
          ? request.tabId
          : null;
      if (tabId === null) {
        snapshotError = 'No active tab was available for the snapshot.';
      } else {
        const captured = await captureSnapshotFromTab(tabId);
        if (captured.ok) snapshotHtml = captured.html;
        else snapshotError = captured.error;
      }
    }
    const saved = await saveCapturedProduct(db, candidate, {
      selectedImageUrls: resolved.imageUrls,
      primaryImageUrl: resolved.primaryImageUrl,
      selectedDocumentUrls: resolved.documentUrls,
      destinationFolderId:
        typeof request.destinationFolderId === 'string' ? request.destinationFolderId : null,
      ...(snapshotHtml ? { snapshotHtml } : {}),
    });
    const result =
      snapshotError && !saved.snapshotError
        ? { ...saved, snapshotError }
        : saved;
    return { ok: true, result };
  } catch (error) {
    return { ok: false, error: serializeQuickSaveError(error) };
  }
}
