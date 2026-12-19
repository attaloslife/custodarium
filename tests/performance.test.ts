import { describe, expect, it } from 'vitest';
import type { ProductRecord, NoteRecord, SpecificationRecord, TagRecord, ProductTagRecord } from '../src/database';
import { buildSearchIndex, filterProducts, sortProducts } from '../src/dashboard/filters';
import { computeVirtualWindow } from '../src/dashboard/virtual';

function makeProducts(count: number): ProductRecord[] {
  const baseTime = Date.parse('2026-01-01T00:00:00.000Z');
  return Array.from({ length: count }, (_, index) => {
    const timestamp = new Date(baseTime + index * 1000).toISOString();
    return {
      id: `p-${index}`,
      name: index === count - 1 ? 'Needle Drill Pro' : `Workshop Product ${index}`,
      description: index % 7 === 0 ? 'Heavy duty tool for workshop tasks' : 'General product',
      brand: index % 5 === 0 ? 'Acme' : 'Generic',
      model: `M-${index}`,
      retailer: index % 3 === 0 ? 'amazon.de' : index % 3 === 1 ? 'shop.example' : 'tools.example',
      sourceUrl: `https://example.test/p/${index}`,
      status: 'active',
      favourite: index % 20 === 0,
      favouriteKey: index % 20 === 0 ? 1 : 0,
      archived: false,
      archivedKey: 0,
      capturedAt: timestamp,
      updatedAt: timestamp,
    };
  });
}

describe('10k-product helper performance check', () => {
  it('builds the search index, searches, sorts and virtualises 10,000 products', () => {
    const products = makeProducts(10_000);
    const tags: TagRecord[] = Array.from({ length: 50 }, (_, index) => ({
      id: `t-${index}`,
      name: `tag-${index}`,
      createdAt: '2026-01-01T00:00:00.000Z',
    }));
    const productTags: ProductTagRecord[] = Array.from({ length: 5000 }, (_, index) => ({
      productId: `p-${index}`,
      tagId: `t-${index % 50}`,
    }));
    const notes: NoteRecord[] = Array.from({ length: 2000 }, (_, index) => ({
      id: `n-${index}`,
      productId: `p-${index}`,
      content: index === 0 ? '<p>Remember the dimmable attachment</p>' : '<p>Note text</p>',
      format: 'html',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }));
    const specifications: SpecificationRecord[] = Array.from({ length: 10_000 }, (_, index) => ({
      id: `s-${index}`,
      productId: `p-${index}`,
      section: 'Technical',
      name: 'Voltage',
      value: '18',
      unit: 'V',
      displayOrder: 0,
    }));

    const indexStart = performance.now();
    const searchIndex = buildSearchIndex(products, tags, productTags, notes, specifications);
    const indexMs = performance.now() - indexStart;

    const searchStart = performance.now();
    const targeted = filterProducts(products, { search: 'needle drill', searchIndex });
    const targetedSorted = sortProducts(targeted, 'newest');
    const targetedMs = performance.now() - searchStart;

    const broadStart = performance.now();
    const broadFiltered = filterProducts(products, {
      search: 'workshop product',
      retailer: 'amazon.de',
      searchIndex,
    });
    const broadSorted = sortProducts(broadFiltered, 'name-asc');
    const virtualWindow = computeVirtualWindow({
      itemCount: broadSorted.length,
      columns: 4,
      rowHeight: 314,
      scrollTop: 31_400,
      viewportHeight: 800,
      overscan: 2,
    });
    const broadMs = performance.now() - broadStart;

    console.info(
      `[perf] buildSearchIndex(10k)=${indexMs.toFixed(1)}ms targeted=${targetedMs.toFixed(
        1,
      )}ms broad=${broadMs.toFixed(1)}ms visibleRows=${virtualWindow.endIndex - virtualWindow.startIndex}`,
    );

    expect(targetedSorted.map((product) => product.name)).toEqual(['Needle Drill Pro']);
    expect(broadSorted.length).toBeGreaterThan(1000);
    expect(virtualWindow.endIndex - virtualWindow.startIndex).toBeLessThan(60);
    // Generous CI-safe ceilings; local measurements are recorded in docs/testing/DASHBOARD_PERFORMANCE.md.
    expect(targetedMs).toBeLessThan(500);
    expect(broadMs).toBeLessThan(500);
  });
});
