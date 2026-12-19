import { useEffect, useState } from 'preact/hooks';
import type { CustodariumDatabase } from '../../database';
import { getAsset } from '../../database';

interface AssetBlobImageProps {
  db: CustodariumDatabase;
  assetId: string | null;
  alt: string;
  class?: string;
}

export function AssetBlobImage({ db, assetId, alt, class: className }: AssetBlobImageProps) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setUrl(null);
    if (!assetId) return;
    void getAsset(db, assetId)
      .then((asset) => {
        if (!active || !asset) return;
        objectUrl = URL.createObjectURL(asset.originalBlob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (active) setUrl(null);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [db, assetId]);

  if (!url) {
    return (
      <div class={`asset-placeholder ${className ?? ''}`} aria-hidden="true">
        No image
      </div>
    );
  }
  return <img class={className} src={url} alt={alt} loading="lazy" decoding="async" />;
}
