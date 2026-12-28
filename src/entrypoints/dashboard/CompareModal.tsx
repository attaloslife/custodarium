import { Fragment } from 'preact';
import { useMemo, useRef } from 'preact/hooks';
import { useFocusTrap } from '../../components/useFocusTrap';
import type { CustodariumDatabase, ProductRecord } from '../../database';
import {
  buildComparison,
  type ComparisonMetric,
  type ComparisonMoney,
  type TotalUnavailableReason,
} from '../../dashboard/compare';
import type { DashboardData } from '../../dashboard/types';
import { AssetBlobImage } from './AssetBlobImage';
import { formatDate } from './utils';

interface CompareModalProps {
  db: CustodariumDatabase;
  productIds: string[];
  data: DashboardData;
  primaryAssetByProduct: Map<string, string>;
  onClose: () => void;
  onOpenProduct?: (productId: string) => void;
}

const METRIC_LABELS: Record<ComparisonMetric, string> = {
  price: 'Price',
  shipping: 'Shipping',
  total: 'Total (price + shipping)',
};

function moneyText(money: ComparisonMoney | null): string {
  return money ? `${money.amount} ${money.currency}` : 'Not recorded';
}

function totalReasonText(reason: TotalUnavailableReason | null): string {
  switch (reason) {
    case 'missing-price':
      return 'Not calculated (price missing)';
    case 'missing-shipping':
      return 'Not calculated (shipping missing)';
    case 'currency-mismatch':
      return 'Not calculated (price and shipping currencies differ)';
    case 'invalid-amount':
      return 'Not calculated (invalid amount)';
    default:
      return 'Not calculated';
  }
}

export function CompareModal({
  db,
  productIds,
  data,
  primaryAssetByProduct,
  onClose,
  onOpenProduct,
}: CompareModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true, onClose);

  const products = useMemo(() => {
    const byId = new Map(data.products.map((product) => [product.id, product]));
    const seen = new Set<string>();
    const result: ProductRecord[] = [];
    for (const id of productIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const product = byId.get(id);
      if (product) result.push(product);
    }
    return result;
  }, [data.products, productIds]);

  const comparison = useMemo(
    () => buildComparison(products, data.specifications),
    [products, data.specifications],
  );

  return (
    <div
      class="modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        class="modal modal--compare"
        role="dialog"
        aria-modal="true"
        aria-labelledby="compare-modal-title"
        aria-describedby="compare-modal-description"
        tabIndex={-1}
      >
        <div class="compare-modal__heading">
          <div>
            <h2 id="compare-modal-title">Compare products</h2>
            <p id="compare-modal-description" class="muted compare-modal__intro">
              Side-by-side comparison of locally archived records. Records stay independent and
              nothing is fetched from retailers.
            </p>
          </div>
          <button
            type="button"
            class="capture__secondary"
            data-autofocus
            onClick={onClose}
          >
            Close
          </button>
        </div>

        {products.length < 2 ? (
          <p class="detail-notice detail-notice--error" role="alert">
            Select at least two products to compare.
          </p>
        ) : (
          <>
            <div class="compare-products">
              {comparison.products.map((entry) => {
                const assetId = primaryAssetByProduct.get(entry.product.id) ?? null;
                return (
                  <article class="compare-product" key={entry.product.id}>
                    <div class="compare-product__media">
                      <AssetBlobImage
                        db={db}
                        assetId={assetId}
                        alt={`Primary image for ${entry.product.name}`}
                        class="compare-product__image"
                        thumbnail
                      />
                    </div>
                    <div class="compare-product__body">
                      <h3>{entry.product.name}</h3>
                      <p class="muted">
                        {entry.product.retailer}
                        {entry.product.seller ? ` - ${entry.product.seller}` : ''}
                      </p>
                      <p class="muted">Captured {formatDate(entry.product.capturedAt)}</p>
                      <div class="compare-product__flags">
                        {entry.product.archived ? <span class="flag">Archived</span> : null}
                        {entry.product.status === 'trashed' ? (
                          <span class="flag flag--trash">In trash</span>
                        ) : null}
                      </div>
                      {onOpenProduct ? (
                        <button
                          type="button"
                          class="capture__secondary"
                          onClick={() => onOpenProduct(entry.product.id)}
                        >
                          Open details
                        </button>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>

            <section class="compare-section" aria-labelledby="compare-pricing-heading">
              <h3 id="compare-pricing-heading">Price and shipping</h3>
              <div class="compare-scroll">
                <table class="compare-table compare-metric-table">
                  <thead>
                    <tr>
                      <th scope="col">Field</th>
                      {comparison.products.map((entry) => (
                        <th scope="col" key={entry.product.id}>
                          {entry.product.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(['price', 'shipping', 'total'] as const).map((metric) => {
                      const metricInfo = comparison[metric];
                      return (
                        <Fragment key={metric}>
                          <tr class={`compare-metric-row compare-metric-row--${metric}`}>
                            <th scope="row">{METRIC_LABELS[metric]}</th>
                            {comparison.products.map((entry) => {
                              const value =
                                metric === 'price'
                                  ? entry.price
                                  : metric === 'shipping'
                                    ? entry.shipping
                                    : entry.total;
                              const isLowest =
                                metricInfo.status === 'comparable' &&
                                metricInfo.lowestProductIds.includes(entry.product.id);
                              const text =
                                metric === 'total' && !value
                                  ? totalReasonText(entry.totalUnavailableReason)
                                  : moneyText(value);
                              return (
                                <td
                                  key={entry.product.id}
                                  class={`compare-cell ${value ? '' : 'is-missing'} ${
                                    isLowest ? 'is-lowest' : ''
                                  }`}
                                >
                                  <span>{text}</span>
                                  {isLowest ? <span class="compare-badge">Lowest</span> : null}
                                </td>
                              );
                            })}
                          </tr>
                          <tr class="compare-metric-note">
                            <td colSpan={comparison.products.length + 1} class="muted">
                              {metricInfo.message}
                            </td>
                          </tr>
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            <section class="compare-section compare-rating" aria-labelledby="compare-rating-heading">
              <h3 id="compare-rating-heading">Ratings</h3>
              <div class="compare-aggregate">
                {comparison.rating.weightedAverageDisplay ? (
                  <p class="compare-aggregate__value">
                    <strong>{comparison.rating.weightedAverageDisplay} / 5</strong> weighted
                    average from {comparison.rating.totalWeight.toLocaleString()} ratings across{' '}
                    {comparison.rating.includedProductIds.length} record
                    {comparison.rating.includedProductIds.length === 1 ? '' : 's'}.
                  </p>
                ) : (
                  <p class="compare-aggregate__value">No combined rating calculated.</p>
                )}
                <p class="muted">{comparison.rating.disclosure}</p>
                {comparison.rating.excluded.length > 0 ? (
                  <ul class="compare-exclusions">
                    {comparison.rating.excluded.map((entry) => (
                      <li key={entry.productId}>
                        <strong>{entry.productName}</strong>: {entry.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {comparison.rating.overlapWarnings.length > 0 ? (
                  <ul class="compare-overlap-warnings">
                    {comparison.rating.overlapWarnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                ) : null}
                <p class="muted">{comparison.rating.overlapDisclosure}</p>
              </div>
              <div class="compare-scroll">
                <table class="compare-table compare-rating-table">
                  <thead>
                    <tr>
                      <th scope="col">Rating detail</th>
                      {comparison.products.map((entry) => (
                        <th scope="col" key={entry.product.id}>
                          {entry.product.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">Normalized to 5 stars</th>
                      {comparison.products.map((entry) => (
                        <td key={entry.product.id}>
                          {entry.rating.normalizedDisplay
                            ? `${entry.rating.normalizedDisplay} / 5`
                            : 'Not available'}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row">Stored rating</th>
                      {comparison.products.map((entry) => (
                        <td key={entry.product.id}>
                          {entry.rating.original
                            ? `${entry.rating.original.value} / ${entry.rating.original.scale}`
                            : 'Not recorded'}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row">Rating count</th>
                      {comparison.products.map((entry) => (
                        <td key={entry.product.id}>
                          {entry.rating.ratingCount !== null
                            ? entry.rating.ratingCount.toLocaleString()
                            : 'Not recorded'}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row">Review count (not weighted)</th>
                      {comparison.products.map((entry) => (
                        <td key={entry.product.id}>
                          {entry.rating.reviewCount !== null
                            ? entry.rating.reviewCount.toLocaleString()
                            : 'Not recorded'}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row">Source</th>
                      {comparison.products.map((entry) => (
                        <td key={entry.product.id}>{entry.rating.source}</td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row">Weighted in combined rating</th>
                      {comparison.products.map((entry) => (
                        <td key={entry.product.id}>
                          {entry.rating.weighted && entry.rating.weight !== null
                            ? `Yes (${entry.rating.weight.toLocaleString()} ratings)`
                            : 'No'}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            <section class="compare-section compare-specs" aria-labelledby="compare-specs-heading">
              <h3 id="compare-specs-heading">Specifications</h3>
              {comparison.specRows.length === 0 ? (
                <p class="muted">No specifications stored for the compared products.</p>
              ) : (
                <div class="compare-scroll">
                  <table class="compare-table compare-spec-table">
                    <thead>
                      <tr>
                        <th scope="col">Section</th>
                        <th scope="col">Specification</th>
                        {comparison.products.map((entry) => (
                          <th scope="col" key={entry.product.id}>
                            {entry.product.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {comparison.specRows.map((row) => (
                        <tr
                          key={row.key}
                          class={`compare-spec-row ${row.different ? 'is-different' : ''}`}
                        >
                          <td>{row.section}</td>
                          <td>{row.name}</td>
                          {row.cells.map((cell) => (
                            <td
                              key={cell.productId}
                              class={`compare-cell ${cell.isMissing ? 'is-missing' : ''} ${
                                cell.isDifferent ? 'is-different' : ''
                              }`}
                            >
                              {cell.value ?? 'Not recorded'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section
              class="compare-section compare-disclosures"
              aria-labelledby="compare-disclosures-heading"
            >
              <h3 id="compare-disclosures-heading">Disclosures</h3>
              <ul class="compare-disclosure">
                {comparison.disclosures.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
