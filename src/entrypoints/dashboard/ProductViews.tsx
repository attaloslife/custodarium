import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { CustodariumDatabase, ProductRecord } from '../../database';
import { computeVirtualWindow } from '../../dashboard/virtual';
import { AssetBlobImage } from './AssetBlobImage';
import { formatDate, formatPrice, formatRating } from './utils';

export type ViewMode = 'grid' | 'table';

interface ProductViewsProps {
  db: CustodariumDatabase;
  products: ProductRecord[];
  viewMode: ViewMode;
  selectedIds: Set<string>;
  onToggleSelect: (productId: string) => void;
  onOpen: (productId: string) => void;
  primaryAssetByProduct: Map<string, string>;
  emptyMessage: string;
  hasAnyProducts: boolean;
}

const GRID_MIN_CARD_WIDTH = 238;
const GRID_GAP = 14;
const GRID_ROW_HEIGHT = 314;
const TABLE_ROW_HEIGHT = 46;

function cardStatusSuffix(product: ProductRecord): string {
  const flags: string[] = [];
  if (product.favourite) flags.push('favourite');
  if (product.archived) flags.push('archived');
  if (product.status === 'trashed') flags.push('in trash');
  return flags.length > 0 ? `, ${flags.join(', ')}` : '';
}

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
  const rowHeight = viewMode === 'grid' ? GRID_ROW_HEIGHT : TABLE_ROW_HEIGHT;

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
  const isTable = viewMode === 'table' && products.length > 0;

  return (
    <div
      class={`products-view ${isTable ? 'products-view--table' : ''}`}
      role={isTable ? 'table' : undefined}
      aria-label={isTable ? `Products table, ${products.length} products` : undefined}
      aria-rowcount={isTable ? products.length + 1 : undefined}
      aria-colcount={isTable ? 6 : undefined}
      tabIndex={isTable ? 0 : undefined}
      onKeyDown={(event) => {
        if (!isTable) return;
        const container = event.currentTarget;
        if (container.scrollWidth <= container.clientWidth) return;
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          container.scrollLeft += 48;
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          container.scrollLeft -= 48;
        } else if (event.key === 'Home') {
          event.preventDefault();
          container.scrollLeft = 0;
        } else if (event.key === 'End') {
          event.preventDefault();
          container.scrollLeft = container.scrollWidth;
        }
      }}
    >
      {isTable ? (
        <div class="product-table__header" role="row" aria-rowindex={1}>
          <span role="columnheader">Select</span>
          <span role="columnheader">Name</span>
          <span role="columnheader">Retailer</span>
          <span role="columnheader">Price</span>
          <span role="columnheader">Rating</span>
          <span role="columnheader">Captured</span>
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
        <div
          class="virtual-canvas"
          style={{ height: `${windowed.totalHeight}px` }}
          role={isTable ? 'presentation' : undefined}
        >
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
            role={isTable ? 'rowgroup' : undefined}
          >
            {visibleProducts.map((product, visibleIndex) => {
              const selected = selectedIds.has(product.id);
              const primaryAssetId = primaryAssetByProduct.get(product.id) ?? null;
              if (viewMode === 'grid') {
                return (
                  <article
                    key={product.id}
                    class={`product-card ${selected ? 'is-selected' : ''}`}
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer?.setData(
                        'application/x-custodarium-product',
                        product.id,
                      );
                      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
                    }}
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
                      aria-label={`Open details for ${product.name}${cardStatusSuffix(product)}`}
                    >
                      <div class="product-card__media">
                        <AssetBlobImage
                          db={db}
                          assetId={primaryAssetId}
                          alt={`Primary image for ${product.name}`}
                          class="product-card__image"
                          thumbnail
                        />
                        {product.rating || product.ratingCount !== undefined ? (
                          <span class="product-card__rating">
                            ★ {formatRating(product)}
                          </span>
                        ) : null}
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
                        </div>
                      </div>
                    </button>
                  </article>
                );
              }
              return (
                <div
                  key={product.id}
                  role="row"
                  aria-rowindex={windowed.startIndex + visibleIndex + 2}
                  class={`product-table__row ${selected ? 'is-selected' : ''}`}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer?.setData(
                      'application/x-custodarium-product',
                      product.id,
                    );
                    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
                  }}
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
                      aria-label={`Open details for ${product.name}`}
                    >
                      <AssetBlobImage
                        db={db}
                        assetId={primaryAssetId}
                        alt=""
                        class="product-table__thumb"
                        thumbnail
                      />
                      <span class="product-table__name-text">{product.name}</span>
                    </button>
                  </span>
                  <span role="cell">{product.retailer}</span>
                  <span role="cell">{formatPrice(product)}</span>
                  <span role="cell" class="product-table__rating">
                    {formatRating(product)}
                  </span>
                  <span role="cell">{formatDate(product.capturedAt)}</span>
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
