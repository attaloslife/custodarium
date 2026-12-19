import { useEffect, useState } from 'preact/hooks';
import type { CustodariumDatabase } from '../../database';
import { getAsset, getThumbnail } from '../../database';
import { ensureAssetThumbnail } from '../../media/thumbnails';

interface AssetBlobImageProps {
  db: CustodariumDatabase;
  assetId: string | null;
  alt: string;
  class?: string;
  thumbnail?: boolean;
}

export function AssetBlobImage({
  db,
  assetId,
  alt,
  class: className,
  thumbnail = false,
}: AssetBlobImageProps) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setUrl(null);
    if (!assetId) return;
    void (async () => {
      try {
        let blob: Blob | null = null;
        if (thumbnail) {
          const savedThumbnail = await getThumbnail(db, assetId);
          if (savedThumbnail) blob = savedThumbnail.blob;
        }
        if (!blob) {
          const asset = await getAsset(db, assetId);
          if (asset) {
            blob = asset.originalBlob;
            if (thumbnail && asset.mimeType.startsWith('image/')) {
              void ensureAssetThumbnail(db, assetId);
            }
          }
        }
        if (!active || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch {
        if (active) setUrl(null);
      }
    })();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [db, assetId, thumbnail]);

  if (!url) {
    return (
      <div class={`asset-placeholder ${className ?? ''}`} aria-hidden="true">
        No image
      </div>
    );
  }
  return <img class={className} src={url} alt={alt} loading="lazy" decoding="async" />;
}
