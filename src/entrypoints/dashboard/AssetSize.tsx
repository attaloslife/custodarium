import { useEffect, useState } from 'preact/hooks';
import type { CustodariumDatabase } from '../../database';
import { getAsset } from '../../database';
import { formatBytes } from '../../dashboard/storage';

interface AssetSizeProps {
  db: CustodariumDatabase;
  assetId: string;
  label?: string;
}

export function AssetSize({ db, assetId, label = 'Original file' }: AssetSizeProps) {
  const [size, setSize] = useState<number | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    setSize(undefined);
    void getAsset(db, assetId)
      .then((asset) => {
        if (active) setSize(asset?.fileSize ?? null);
      })
      .catch(() => {
        if (active) setSize(null);
      });
    return () => {
      active = false;
    };
  }, [db, assetId]);

  if (size === undefined || size === null) return null;
  return (
    <span class="asset-size muted">
      {label}: {formatBytes(size)}
    </span>
  );
}
