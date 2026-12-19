import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { CustodariumDatabase, ProductRecord, TagRecord } from '../../database';
import { computeVirtualWindow } from '../../dashboard/virtual';
import { AssetBlobImage } from './AssetBlobImage';
import { formatDate, formatPrice } from './utils';

export type ViewMode = 'grid' | 'list' | 'table';

interface ProductViewsProps {
  db: CustodariumDatabase;
  products: ProductRecord[];
  viewMode: ViewMode;
  selectedIds: Set<string>;
  onToggleSelect: (productId: string) => void;
  onOpen: (productId: string) => void;
  primaryAssetByProduct: Map<string, string>;
  tagsByProduct: Map<string, TagRecord[]>;
  emptyMessage: string;
  hasAnyProducts: boolean;
}

const GRID_MIN_CARD_WIDTH = 238;
const GRID_GAP = 14;
const GRID_ROW_HEIGHT = 314;
const LIST_ROW_HEIGHT = 92;
const TABLE_ROW_HEIGHT = 46;

function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, size };
}

export function ProductViews({
  db,
  products,
  viewMode,
  selectedIds,
  onToggleSelect,
  onOpen,
  primaryAssetByProduct,
  tagsByProduct,
  emptyMessage,
  hasAnyProducts,
}: ProductViewsProps) {
  const { ref, size } = useElementSize<HTMLDivElement>();
  const [scrollTop, setScrollTop] = useState(0);

  useEffect(() => {
    setScrollTop(0);
    if (ref.current) ref.current.scrollTop = 0;
  }, [products.length, viewMode]);

  const columns =
    viewMode === 'grid'
      ? Math.max(1, Math.floor((size.width + GRID_GAP) / (GRID_MIN_CARD_WIDTH + GRID_GAP)))
      : 1;
  const rowHeight =
    viewMode === 'grid' ? GRID_ROW_HEIGHT : viewMode === 'list' ? LIST_ROW_HEIGHT : TABLE_ROW_HEIGHT;

  const windowed = useMemo(
    () =>
      computeVirtualWindow({
        itemCount: products.length,
        columns,
        rowHeight,
        scrollTop,
        viewportHeight: size.height,
        overscan: 2,
      }),
    [products.length, columns, rowHeight, scrollTop, size.height],
  );
  const visibleProducts = products.slice(windowed.startIndex, windowed.endIndex);

  return (
    <div class="products-view">
      {viewMode === 'table' && products.length > 0 ? (
        <div class="product-table__header" role="row">
          <span role="columnheader">Select</span>
          <span role="columnheader">Name</span>
          <span role="columnheader">Retailer</span>
          <span role="columnheader">Price</span>
          <span role="columnheader">Captured</span>
          <span role="columnheader">Flags</span>
        </div>
      ) : null}
      <div
        ref={ref}
        class={`products-view__results ${products.length === 0 ? 'products-view__empty' : ''}`}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        {products.length === 0 ? (
          <>
            <p class="products-view__empty-title">
              {hasAnyProducts ? 'No products match this view.' : 'Your product library is empty.'}
            </p>
            <p class="muted">{emptyMessage}</p>
          </>
        ) : (
        <div class="virtual-canvas" style={{ height: `${windowed.totalHeight}px` }}>
          <div
            class={`virtual-window virtual-window--${viewMode}`}
            style={{
              top: `${windowed.offsetTop}px`,
              ...(viewMode === 'grid'
                ? {
                    gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                    gap: `${GRID_GAP}px`,
                  }
                : {}),
            }}
          >
            {visibleProducts.map((product) => {
              const selected = selectedIds.has(product.id);
              const primaryAssetId = primaryAssetByProduct.get(product.id) ?? null;
              const tags = tagsByProduct.get(product.id) ?? [];
              if (viewMode === 'grid') {
                return (
                  <article
                    key={product.id}
                    class={`product-card ${selected ? 'is-selected' : ''}`}
                  >
                    <label class="product-card__select">
                      <input
                        type="checkbox"
                        checked={selected}
                        aria-label={`Select ${product.name}`}
                        onChange={() => onToggleSelect(product.id)}
                      />
                    </label>
                    <button
                      type="button"
                      class="product-card__button"
                      onClick={() => onOpen(product.id)}
                      aria-label={`Open details for ${product.name}`}
                    >
                      <div class="product-card__media">
                        <AssetBlobImage
                          db={db}
                          assetId={primaryAssetId}
                          alt={`Primary image for ${product.name}`}
                          class="product-card__image"
                        />
                      </div>
                      <div class="product-card__body">
                        <h3 class="product-card__name">{product.name}</h3>
                        <p class="product-card__meta muted">
                          {product.retailer}
                          {product.price ? ` · ${formatPrice(product)}` : ''}
                        </p>
                        {Object.keys(product.selectedVariation ?? {}).length > 0 ? (
                          <p class="product-card__variation">
                            {Object.entries(product.selectedVariation ?? {})
                              .slice(0, 2)
                              .map(([key, value]) => `${key}: ${value}`)
                              .join(' · ')}
                          </p>
                        ) : null}
                        <p class="product-card__footer muted">
                          Captured {formatDate(product.capturedAt)}
                        </p>
                        <div class="product-card__tags">
                          {product.favourite ? <span class="flag flag--favourite">★</span> : null}
                          {product.archived ? <span class="flag">Archived</span> : null}
                          {product.status === 'trashed' ? (
                            <span class="flag flag--trash">Trash</span>
                          ) : null}
                          {tags.slice(0, 3).map((tag) => (
                            <span class="tag-chip" key={tag.id}>
                              {tag.name}
                            </span>
                          ))}
                        </div>
                      </div>
                    </button>
                  </article>
                );
              }
              if (viewMode === 'list') {
                return (
                  <article
                    key={product.id}
                    class={`product-row ${selected ? 'is-selected' : ''}`}
                  >
                    <label class="product-row__select">
                      <input
                        type="checkbox"
                        checked={selected}
                        aria-label={`Select ${product.name}`}
                        onChange={() => onToggleSelect(product.id)}
                      />
                    </label>
                    <button
                      type="button"
                      class="product-row__button"
                      onClick={() => onOpen(product.id)}
                      aria-label={`Open details for ${product.name}`}
                    >
                      <div class="product-row__thumb">
                        <AssetBlobImage
                          db={db}
                          assetId={primaryAssetId}
                          alt=""
                          class="product-row__image"
                        />
                      </div>
                      <div class="product-row__info">
                        <span class="product-row__name">{product.name}</span>
                        <span class="product-row__meta muted">
                          {product.retailer} · {formatPrice(product)}
                          {product.favourite ? ' · ★' : ''}
                          {product.archived ? ' · Archived' : ''}
                          {product.status === 'trashed' ? ' · Trash' : ''}
                        </span>
                      </div>
                      <span class="product-row__date muted">
                        {formatDate(product.capturedAt)}
                      </span>
                    </button>
                  </article>
                );
              }
              return (
                <div
                  key={product.id}
                  role="row"
                  class={`product-table__row ${selected ? 'is-selected' : ''}`}
                >
                  <span role="cell">
                    <input
                      type="checkbox"
                      checked={selected}
                      aria-label={`Select ${product.name}`}
                      onChange={() => onToggleSelect(product.id)}
                    />
                  </span>
                  <span role="cell" class="product-table__name">
                    <button
                      type="button"
                      class="table-link"
                      onClick={() => onOpen(product.id)}
                    >
                      {product.name}
                    </button>
                  </span>
                  <span role="cell">{product.retailer}</span>
                  <span role="cell">{formatPrice(product)}</span>
                  <span role="cell">{formatDate(product.capturedAt)}</span>
                  <span role="cell">
                    {product.favourite ? '★ ' : ''}
                    {product.archived ? 'Archived ' : ''}
                    {product.status === 'trashed' ? 'Trash' : ''}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
