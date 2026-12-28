import { useEffect, useState } from 'preact/hooks';
import {
  getAsset,
  getSetting,
  removeProductAsset,
  setSetting,
  type CustodariumDatabase,
  type ProductAssetRecord,
} from '../../database';
import { sanitizeSnapshotHtml } from '../../snapshots/sanitize';
import { downloadAsset, formatDate } from './utils';

interface SnapshotPanelProps {
  db: CustodariumDatabase;
  snapshotLinks: ProductAssetRecord[];
  onChanged: () => Promise<void>;
}

function SnapshotPreview({ db, assetId }: { db: CustodariumDatabase; assetId: string }) {
  const [html, setHtml] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setHtml('');
    setError('');
    void (async () => {
      const asset = await getAsset(db, assetId);
      if (!asset) throw new Error('Stored snapshot asset is missing.');
      const text = await asset.originalBlob.text();
      const sanitized = sanitizeSnapshotHtml(text);
      if (active) setHtml(sanitized);
    })().catch((previewError: unknown) => {
      if (active) {
        setError(
          previewError instanceof Error
            ? previewError.message
            : 'Could not load the stored snapshot.',
        );
      }
    });
    return () => {
      active = false;
    };
  }, [assetId, db]);

  if (error) {
    return (
      <p class="detail-notice detail-notice--error" role="alert">
        {error}
      </p>
    );
  }
  if (!html) {
    return (
      <p class="muted" role="status">
        Loading sanitised snapshot...
      </p>
    );
  }
  return <div class="snapshot-preview" dangerouslySetInnerHTML={{ __html: html }} />;
}

export function SnapshotPanel({ db, snapshotLinks, onChanged }: SnapshotPanelProps) {
  const [snapshotDefault, setSnapshotDefault] = useState(false);
  const [settingBusy, setSettingBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void getSetting(db, 'snapshotEnabled')
      .then((setting) => {
        if (active) setSnapshotDefault(setting?.value === true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [db]);

  async function toggleSnapshotDefault(checked: boolean): Promise<void> {
    if (settingBusy) return;
    setSettingBusy(true);
    setError('');
    setNotice('');
    try {
      await setSetting(db, 'snapshotEnabled', checked);
      setSnapshotDefault(checked);
      setNotice(
        checked
          ? 'Future captures will include a sanitised snapshot by default (still optional per capture).'
          : 'Snapshots are off by default for future captures.',
      );
    } catch (settingError) {
      setError(
        settingError instanceof Error
          ? settingError.message
          : 'Could not save the snapshot setting.',
      );
    } finally {
      setSettingBusy(false);
    }
  }

  async function removeSnapshot(link: ProductAssetRecord): Promise<void> {
    if (busy) return;
    if (
      !window.confirm(
        'Remove this saved snapshot? The sanitised HTML snapshot file will be deleted if it is not referenced elsewhere.',
      )
    ) {
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await removeProductAsset(db, link.id);
      await onChanged();
      setNotice('Snapshot removed.');
    } catch (removeError) {
      setError(
        removeError instanceof Error ? removeError.message : 'Could not remove the snapshot.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function downloadSnapshot(link: ProductAssetRecord): Promise<void> {
    setError('');
    try {
      await downloadAsset(db, link.assetId, link.fileName ?? 'snapshot.html');
    } catch (downloadError) {
      setError(
        downloadError instanceof Error
          ? downloadError.message
          : 'Could not download the snapshot.',
      );
    }
  }

  const sorted = [...snapshotLinks].sort(
    (left, right) =>
      right.capturedAt.localeCompare(left.capturedAt) ||
      right.displayOrder - left.displayOrder,
  );

  return (
    <div class="detail-snapshot">
      <section class="detail-section">
        <h3>Snapshot setting</h3>
        <label class="detail-checkbox">
          <input
            type="checkbox"
            checked={snapshotDefault}
            disabled={settingBusy}
            onChange={(event) => void toggleSnapshotDefault(event.currentTarget.checked)}
          />
          <span>Create sanitised static snapshots by default on future captures</span>
        </label>
        <p class="muted detail-hint">
          Snapshot capture is optional and off by default. Snapshots are inert local HTML with
          scripts, forms, images, media and remote content removed. They are stored as separate
          original files; revisit updates never delete existing snapshots.
        </p>
        {notice ? (
          <p class="detail-notice" role="status">
            {notice}
          </p>
        ) : null}
        {error ? (
          <p class="detail-notice detail-notice--error" role="alert">
            {error}
          </p>
        ) : null}
      </section>

      <section class="detail-section">
        <h3>Stored snapshots ({snapshotLinks.length})</h3>
        {sorted.length === 0 ? (
          <p class="muted">
            No snapshot is stored for this product. Enable the default above and choose{' '}
            <strong>Save sanitised static snapshot</strong> in the capture popup when you want to
            preserve an inert copy of the page.
          </p>
        ) : (
          <div class="snapshot-list">
            {sorted.map((link) => (
              <article class="snapshot-item" key={link.id}>
                <div class="snapshot-item__header">
                  <div>
                    <strong>{link.fileName ?? 'Snapshot'}</strong>
                    <p class="muted">
                      Captured {formatDate(link.capturedAt)}
                      {link.sourceUrl ? ` - ${link.sourceUrl}` : ''}
                    </p>
                  </div>
                  <div class="detail-inline-form">
                    <button
                      type="button"
                      class="capture__secondary"
                      aria-label={`Download snapshot ${link.fileName ?? 'Snapshot'}`}
                      onClick={() => void downloadSnapshot(link)}
                    >
                      Download local copy
                    </button>
                    <button
                      type="button"
                      class="capture__secondary"
                      aria-label={`Remove snapshot ${link.fileName ?? 'Snapshot'}`}
                      disabled={busy}
                      onClick={() => void removeSnapshot(link)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
                <SnapshotPreview db={db} assetId={link.assetId} />
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
