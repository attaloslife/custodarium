import type { CustodariumDatabase, ProductRecord } from '../../database';
import { getAsset } from '../../database';

export function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function formatPrice(product: ProductRecord): string {
  if (!product.price) return '—';
  return `${product.price.amount} ${product.price.currency}`;
}

export function formatRating(product: ProductRecord): string {
  const rating = product.rating
    ? `${product.rating.value}/${product.rating.scale}`
    : '';
  const count =
    product.ratingCount !== undefined
      ? `(${product.ratingCount.toLocaleString()})`
      : '';
  if (rating && count) return `${rating} ${count}`;
  if (rating) return rating;
  if (count) return `— ${count}`;
  return '—';
}

export async function downloadAsset(
  db: CustodariumDatabase,
  assetId: string,
  fileName: string,
): Promise<void> {
  const asset = await getAsset(db, assetId);
  if (!asset) throw new Error('Stored asset is missing.');
  const url = URL.createObjectURL(asset.originalBlob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName || 'custodarium-asset';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
