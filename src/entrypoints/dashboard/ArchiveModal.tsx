import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useFocusTrap } from '../../components/useFocusTrap';
import type { CustodariumDatabase } from '../../database';
import { describeArchiveError } from '../../archive/errors';
import { exportLibraryArchive } from '../../archive/download';
import {
  describeImportResult,
  importLibraryArchive,
} from '../../archive/import';
import type { ExportArchiveResult, ImportArchiveResult } from '../../archive/format';

type ExportScope = 'full' | 'folders' | 'products';
type ImportModeChoice = 'merge' | 'replace' | 'folder';

interface ArchiveModalProps {
  db: CustodariumDatabase;
  folderOptions: Array<{ id: string; label: string }>;
  selectedProductIds: string[];
  initialFolderId: string | null;
  applicationVersion: string;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
  onImported: () => Promise<void> | void;
}

function exportSummary(result: ExportArchiveResult): string {
  const { contents } = result.manifest;
  return `${contents.products} product${contents.products === 1 ? '' : 's'}, ${
    contents.assets
  } file${contents.assets === 1 ? '' : 's'}`;
}

export function ArchiveModal({
  db,
  folderOptions,
  selectedProductIds,
  initialFolderId,
  applicationVersion,
  onClose,
  onChanged,
  onImported,
}: ArchiveModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const guard = useRef({ busy: false });
  useFocusTrap(dialogRef, true, () => {
    if (!guard.current.busy) onClose();
  });

  const [exportScope, setExportScope] = useState<ExportScope>(() => {
    if (initialFolderId) return 'folders';
    return selectedProductIds.length > 0 ? 'products' : 'full';
  });
  const [folderIds, setFolderIds] = useState<string[]>(() =>
    initialFolderId ? [initialFolderId] : [],
  );
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exportMessage, setExportMessage] = useState('');
  const [importMessage, setImportMessage] = useState('');
  const [exportError, setExportError] = useState('');
  const [importError, setImportError] = useState('');
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importMode, setImportMode] = useState<ImportModeChoice>('merge');
  const [importFolderId, setImportFolderId] = useState(initialFolderId ?? '');
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);
  guard.current.busy = exporting || importing;

  useEffect(() => {
    if (!importFolderId && folderOptions.length > 0) {
      setImportFolderId(initialFolderId ?? folderOptions[0]!.id);
    }
  }, [folderOptions, importFolderId, initialFolderId]);

  const folderSelectionValid = folderIds.length > 0;
  const productSelectionValid = selectedProductIds.length > 0;
  const exportDisabled =
    exporting ||
    importing ||
    (exportScope === 'folders' && !folderSelectionValid) ||
    (exportScope === 'products' && !productSelectionValid);
  const importDisabled =
    importing ||
    exporting ||
    !importFile ||
    (importMode === 'replace' && !replaceConfirmed) ||
    (importMode === 'folder' && !importFolderId);

  const folderNames = useMemo(() => {
    const map = new Map(folderOptions.map((folder) => [folder.id, folder.label]));
    return folderIds.map((id) => map.get(id) ?? id);
  }, [folderIds, folderOptions]);

  async function runExport(scope: ExportScope, options?: { silent?: boolean }): Promise<boolean> {
    if (exporting || importing) return false;
    setExporting(true);
    setExportError('');
    if (!options?.silent) setExportMessage('');
    try {
      const outcome = await exportLibraryArchive(db, {
        archiveType: scope,
        ...(scope === 'folders' ? { folderIds } : {}),
        ...(scope === 'products' ? { productIds: selectedProductIds } : {}),
        applicationVersion,
      });
      if (!options?.silent) {
        setExportMessage(
          `Exported ${exportSummary(outcome.result)} to ${outcome.filename}.`,
        );
      }
      await onChanged();
      return true;
    } catch (error) {
      setExportError(describeArchiveError(error));
      return false;
    } finally {
      setExporting(false);
    }
  }

  async function backupBeforeReplace(): Promise<void> {
    const ok = await runExport('full');
    if (ok) {
      setExportMessage((previous) =>
        previous
          ? `${previous} Keep this backup safe before replacing the library.`
          : 'Full backup exported. Keep it safe before replacing the library.',
      );
    }
  }

  async function runImport(): Promise<void> {
    if (!importFile || importing || exporting) return;
    if (importMode === 'replace' && !replaceConfirmed) return;
    if (importMode === 'folder' && !importFolderId) return;
    setImporting(true);
    setImportError('');
    setImportMessage('');
    try {
      const result: ImportArchiveResult = await importLibraryArchive(db, importFile, {
        mode: importMode === 'replace' ? 'replace' : 'merge',
        destinationFolderId: importMode === 'folder' ? importFolderId : null,
        applicationVersion,
      });
      setImportMessage(describeImportResult(result));
      setImportFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setReplaceConfirmed(false);
      await onImported();
    } catch (error) {
      setImportError(describeArchiveError(error));
    } finally {
      setImporting(false);
    }
  }

  function toggleFolder(folderId: string): void {
    setFolderIds((previous) =>
      previous.includes(folderId)
        ? previous.filter((id) => id !== folderId)
        : [...previous, folderId],
    );
  }

  return (
    <div
      class="modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !importing && !exporting) onClose();
      }}
    >
      <div
        ref={dialogRef}
        class="modal modal--archive"
        role="dialog"
        aria-modal="true"
        aria-labelledby="archive-modal-title"
        aria-describedby="archive-modal-description"
        tabIndex={-1}
      >
        <div class="modal__form">
          <div class="archive-modal__heading">
            <h2 id="archive-modal-title">Portable archives</h2>
            <p id="archive-modal-description" class="muted archive-modal__intro">
              Export your library to a standard ZIP/ZIP64 <code>.custodarium</code> file, or
              import an existing archive.
            </p>
          </div>

          <p class="archive-warning" role="note">
            <strong>Archives are not encrypted.</strong> Anyone who can open the file can read
            your saved products, notes and original files. Keep archives private. SHA-256
            checksums detect accidental corruption, not tampering or origin. Thumbnails, caches
            and import queues are never exported.
          </p>

          <section class="archive-section" aria-labelledby="archive-export-heading">
            <h3 id="archive-export-heading">Export</h3>
            <fieldset class="archive-fieldset">
              <legend>What to export</legend>
              <label class="archive-option">
                <input
                  type="radio"
                  name="archive-export-scope"
                  value="full"
                  checked={exportScope === 'full'}
                  onChange={() => setExportScope('full')}
                />
                <span>
                  <strong>Full library</strong>
                  <span class="muted">
                    All products, folders, links, notes, tags, original files and non-sensitive
                    preferences.
                  </span>
                </span>
              </label>
              <label class="archive-option">
                <input
                  type="radio"
                  name="archive-export-scope"
                  value="folders"
                  checked={exportScope === 'folders'}
                  onChange={() => setExportScope('folders')}
                />
                <span>
                  <strong>Folders</strong>
                  <span class="muted">
                    Selected folders with their contents and parent folders, without broken
                    links or settings.
                  </span>
                </span>
              </label>
              <label class="archive-option">
                <input
                  type="radio"
                  name="archive-export-scope"
                  value="products"
                  checked={exportScope === 'products'}
                  onChange={() => setExportScope('products')}
                />
                <span>
                  <strong>
                    Selected products ({selectedProductIds.length})
                  </strong>
                  <span class="muted">
                    Products currently selected in the library, with their files, notes, specs
                    and internal links.
                  </span>
                </span>
              </label>
            </fieldset>

            {exportScope === 'folders' ? (
              <div class="archive-subpanel">
                {folderOptions.length === 0 ? (
                  <p class="muted">Create a folder before exporting by folder.</p>
                ) : (
                  <fieldset class="archive-folder-list">
                    <legend>Choose folders to export</legend>
                    {folderOptions.map((folder) => (
                      <label key={folder.id} class="archive-check">
                        <input
                          type="checkbox"
                          checked={folderIds.includes(folder.id)}
                          onChange={() => toggleFolder(folder.id)}
                        />
                        <span>{folder.label}</span>
                      </label>
                    ))}
                  </fieldset>
                )}
                {folderNames.length > 0 ? (
                  <p class="muted archive-hint">
                    Includes: {folderNames.join(', ')}
                  </p>
                ) : null}
              </div>
            ) : null}

            {exportScope === 'products' ? (
              <p class="muted archive-hint">
                {productSelectionValid
                  ? 'The selected products will be exported as a partial archive without preferences.'
                  : 'Select one or more products in the library first, then return here to export them.'}
              </p>
            ) : null}

            <div class="modal__actions">
              <button
                type="button"
                class="capture__primary"
                disabled={exportDisabled}
                onClick={() => void runExport(exportScope)}
              >
                {exporting ? 'Exporting...' : 'Export archive'}
              </button>
            </div>
            {exportError ? (
              <p class="detail-notice detail-notice--error" role="alert">
                {exportError}
              </p>
            ) : null}
            {exportMessage ? (
              <p class="archive-result" role="status">
                {exportMessage}
              </p>
            ) : null}
          </section>

          <section class="archive-section" aria-labelledby="archive-import-heading">
            <h3 id="archive-import-heading">Import archive</h3>
            <label class="capture__field">
              <span>Archive file</span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".custodarium,application/zip,application/x-custodarium"
                disabled={importing || exporting}
                onChange={(event) => {
                  setImportFile(event.currentTarget.files?.[0] ?? null);
                  setReplaceConfirmed(false);
                  setImportMessage('');
                  setImportError('');
                }}
              />
            </label>

            <fieldset class="archive-fieldset">
              <legend>Import mode</legend>
              <label class="archive-option">
                <input
                  type="radio"
                  name="archive-import-mode"
                  value="merge"
                  checked={importMode === 'merge'}
                  onChange={() => setImportMode('merge')}
                />
                <span>
                  <strong>Merge (recommended)</strong>
                  <span class="muted">
                    Non-destructive. Adds new items, matches existing products/assets, and never
                    overwrites local edits, notes, folders or originals.
                  </span>
                </span>
              </label>
              <label class="archive-option">
                <input
                  type="radio"
                  name="archive-import-mode"
                  value="folder"
                  checked={importMode === 'folder'}
                  onChange={() => setImportMode('folder')}
                />
                <span>
                  <strong>Import into folder</strong>
                  <span class="muted">
                    Merges the archive and places every imported product in one folder.
                  </span>
                </span>
              </label>
              <label class="archive-option">
                <input
                  type="radio"
                  name="archive-import-mode"
                  value="replace"
                  checked={importMode === 'replace'}
                  onChange={() => setImportMode('replace')}
                />
                <span>
                  <strong>Replace library</strong>
                  <span class="muted">
                    Deletes the current local library and installs a full archive. Requires a
                    full archive and explicit confirmation.
                  </span>
                </span>
              </label>
            </fieldset>

            {importMode === 'folder' ? (
              folderOptions.length === 0 ? (
                <p class="detail-notice detail-notice--error" role="alert">
                  Create a folder in the library before using Import into folder.
                </p>
              ) : (
                <label class="capture__field">
                  <span>Destination folder</span>
                  <select
                    value={importFolderId}
                    disabled={importing || exporting}
                    onChange={(event) => setImportFolderId(event.currentTarget.value)}
                  >
                    {folderOptions.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.label}
                      </option>
                    ))}
                  </select>
                </label>
              )
            ) : null}

            {importMode === 'replace' ? (
              <div class="archive-replace">
                <p class="archive-warning" role="alert">
                  <strong>Replacing cannot be undone.</strong> Every current product, folder,
                  note, setting and local file will be removed. Export a full backup first or
                  keep an existing archive. The import is staged and rolled back if validation
                  or the database transaction fails.
                </p>
                <div class="modal__actions">
                  <button
                    type="button"
                    class="capture__secondary"
                    disabled={exporting || importing}
                    onClick={() => void backupBeforeReplace()}
                  >
                    {exporting ? 'Exporting backup...' : 'Export full backup first'}
                  </button>
                </div>
                <label class="archive-check">
                  <input
                    type="checkbox"
                    checked={replaceConfirmed}
                    disabled={importing || exporting}
                    onChange={(event) =>
                      setReplaceConfirmed(event.currentTarget.checked)
                    }
                  />
                  <span>
                    I understand that replacing deletes the current local library and its files.
                  </span>
                </label>
              </div>
            ) : null}

            <div class="modal__actions">
              <button
                type="button"
                class="capture__primary"
                disabled={importDisabled}
                onClick={() => void runImport()}
              >
                {importing ? 'Importing...' : 'Import archive'}
              </button>
            </div>
            {importError ? (
              <p class="detail-notice detail-notice--error" role="alert">
                {importError}
              </p>
            ) : null}
            {importMessage ? (
              <p class="archive-result" role="status">
                {importMessage}
              </p>
            ) : null}
          </section>

          <div class="modal__actions archive-modal__footer">
            <button
              type="button"
              class="capture__secondary"
              disabled={importing || exporting}
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
