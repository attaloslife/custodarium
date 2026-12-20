import { describe, expect, it } from 'vitest';
import type {
  FolderRecord,
  NoteRecord,
  ProductRecord,
  ProductTagRecord,
  SpecificationRecord,
  TagRecord,
} from '../src/database';
import {
  buildFolderTree,
  buildSearchIndex,
  collectFolderIdsByProduct,
  computeCollectionCounts,
  filterProducts,
  folderIdFromCollection,
  inCollection,
  isSystemCollection,
  matchesSearch,
  sortProducts,
} from '../src/dashboard/filters';
import { computeVirtualWindow } from '../src/dashboard/virtual';

function product(overrides: Partial<ProductRecord> = {}): ProductRecord {
  const now = '2026-12-19T10:00:00.000Z';
  return {
    id: 'product',
    name: 'Product',
    retailer: 'example.test',
    sourceUrl: 'https://example.test/p/1',
    status: 'active',
    favourite: false,
    favouriteKey: 0,
    archived: false,
    archivedKey: 0,
    capturedAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function folder(overrides: Partial<FolderRecord> = {}): FolderRecord {
  const now = '2026-12-19T10:00:00.000Z';
  return {
    id: 'folder',
    parentId: null,
    name: 'Folder',
    displayOrder: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('dashboard collections and filters', () => {
  it('routes products into system and folder collections correctly', () => {
    const active = product({ id: 'active' });
    const favourite = product({ id: 'favourite', favourite: true, favouriteKey: 1 });
    const archived = product({ id: 'archived', archived: true, archivedKey: 1 });
    const trashed = product({ id: 'trashed', status: 'trashed' });
    const folderMembership = new Set(['active', 'archived']);

    expect(isSystemCollection('all')).toBe(true);
    expect(isSystemCollection('folder:abc')).toBe(false);
    expect(folderIdFromCollection('folder:abc')).toBe('abc');
    expect(folderIdFromCollection('all')).toBeNull();

    expect(inCollection(active, 'all', folderMembership)).toBe(true);
    expect(inCollection(trashed, 'all', folderMembership)).toBe(false);
    expect(inCollection(trashed, 'trash', folderMembership)).toBe(true);
    expect(inCollection(favourite, 'favourites', folderMembership)).toBe(true);
    expect(inCollection(archived, 'archived', folderMembership)).toBe(true);
    expect(inCollection(active, 'unsorted', folderMembership)).toBe(false);
    expect(inCollection(active, 'unsorted', new Set())).toBe(true);
    expect(inCollection(archived, 'unsorted', new Set())).toBe(false);
    expect(inCollection(active, 'folder:f1', folderMembership)).toBe(true);
    expect(inCollection(favourite, 'folder:f1', folderMembership)).toBe(false);
    expect(inCollection(archived, 'folder:f1', folderMembership)).toBe(false);
    expect(
      inCollection(product({ id: 'arch-fav', favourite: true, archived: true }), 'favourites', folderMembership),
    ).toBe(false);
  });

  it('computes collection and folder counts without double-counting trash', () => {
    const products = [
      product({ id: 'loose' }),
      product({ id: 'fav', favourite: true }),
      product({ id: 'arch', archived: true }),
      product({ id: 'trashed', status: 'trashed' }),
    ];
    const memberships = collectFolderIdsByProduct([
      { productId: 'loose', folderId: 'tools' },
      { productId: 'arch', folderId: 'tools' },
      { productId: 'arch', folderId: 'archive-folder' },
    ]);
    expect(memberships.get('arch')).toEqual(['tools', 'archive-folder']);
    const counts = computeCollectionCounts(products, memberships);
    expect(counts).toEqual({
      all: 3,
      favourites: 1,
      unsorted: 1,
      archived: 1,
      trash: 1,
      folders: { tools: 1 },
    });
  });

  it('searches across product fields, tags, notes and specifications', () => {
    const products = [
      product({ id: 'p1', name: 'Cordless Drill', brand: 'Acme', sku: 'D-100' }),
      product({ id: 'p2', name: 'Workshop Lamp', description: 'Warm LED light' }),
      product({ id: 'p3', name: 'Multimeter', retailer: 'other.test' }),
    ];
    const tags: TagRecord[] = [
      { id: 't1', name: 'woodworking', createdAt: '2026-12-19T10:00:00.000Z' },
    ];
    const productTags: ProductTagRecord[] = [{ productId: 'p1', tagId: 't1' }];
    const notes: NoteRecord[] = [
      {
        id: 'n1',
        productId: 'p2',
        content: '<p>Remember <strong>dimmable</strong></p>',
        format: 'html',
        createdAt: '2026-12-19T10:00:00.000Z',
        updatedAt: '2026-12-19T10:00:00.000Z',
      },
    ];
    const specs: SpecificationRecord[] = [
      {
        id: 's1',
        productId: 'p1',
        section: 'Battery',
        name: 'Voltage',
        value: '18',
        unit: 'V',
        displayOrder: 0,
      },
    ];
    const index = buildSearchIndex(products, tags, productTags, notes, specs);

    expect(matchesSearch(products[0]!, 'acme drill', index)).toBe(true);
    expect(matchesSearch(products[0]!, 'woodworking', index)).toBe(true);
    expect(matchesSearch(products[0]!, 'voltage 18', index)).toBe(true);
    expect(matchesSearch(products[1]!, 'dimmable warm', index)).toBe(true);
    expect(matchesSearch(products[2]!, 'dimmable', index)).toBe(false);

    expect(filterProducts(products, { search: 'drill', searchIndex: index }).map((p) => p.id)).toEqual([
      'p1',
    ]);
    expect(
      filterProducts(products, { retailer: 'OTHER.TEST', searchIndex: index }).map((p) => p.id),
    ).toEqual(['p3']);
    expect(
      filterProducts(products, {
        tagProductIds: new Set(['p1']),
        searchIndex: index,
      }).map((p) => p.id),
    ).toEqual(['p1']);
  });

  it('sorts by date, name, retailer and updated timestamp', () => {
    const products = [
      product({
        id: 'b',
        name: 'Beta',
        retailer: 'zeta.test',
        capturedAt: '2026-01-02T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
      }),
      product({
        id: 'a',
        name: 'Alpha',
        retailer: 'alpha.test',
        capturedAt: '2026-01-03T00:00:00.000Z',
        updatedAt: '2026-02-01T00:00:00.000Z',
      }),
      product({
        id: 'c',
        name: 'Gamma',
        retailer: 'alpha.test',
        capturedAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      }),
    ];
    expect(sortProducts(products, 'newest').map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(sortProducts(products, 'oldest').map((p) => p.id)).toEqual(['c', 'b', 'a']);
    expect(sortProducts(products, 'name-asc').map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(sortProducts(products, 'name-desc').map((p) => p.id)).toEqual(['c', 'b', 'a']);
    expect(sortProducts(products, 'retailer-asc').map((p) => p.id)).toEqual(['a', 'c', 'b']);
    expect(sortProducts(products, 'updated-desc').map((p) => p.id)).toEqual(['b', 'a', 'c']);
  });

  it('builds an ordered folder tree with depths and keeps orphans as roots', () => {
    const folders = [
      folder({ id: 'root-b', name: 'B', displayOrder: 1 }),
      folder({ id: 'root-a', name: 'A', displayOrder: 0 }),
      folder({ id: 'child', name: 'Child', parentId: 'root-a', displayOrder: 0 }),
      folder({ id: 'grandchild', name: 'Grandchild', parentId: 'child' }),
      folder({ id: 'orphan', name: 'Orphan', parentId: 'missing' }),
    ];
    const tree = buildFolderTree(folders);
    expect(tree.map((node) => node.folder.id)).toEqual(['root-a', 'orphan', 'root-b']);
    expect(tree[0]?.children[0]?.folder.id).toBe('child');
    expect(tree[0]?.children[0]?.depth).toBe(1);
    expect(tree[0]?.children[0]?.children[0]?.folder.id).toBe('grandchild');
    expect(tree[0]?.children[0]?.children[0]?.depth).toBe(2);
  });
});

describe('virtual window calculation', () => {
  it('handles empty lists', () => {
    expect(
      computeVirtualWindow({
        itemCount: 0,
        columns: 4,
        rowHeight: 300,
        scrollTop: 0,
        viewportHeight: 600,
      }),
    ).toEqual({
      columns: 4,
      startRow: 0,
      endRow: 0,
      startIndex: 0,
      endIndex: 0,
      offsetTop: 0,
      totalHeight: 0,
    });
  });

  it('returns only visible rows plus overscan and clamps boundaries', () => {
    const top = computeVirtualWindow({
      itemCount: 100,
      columns: 4,
      rowHeight: 300,
      scrollTop: 0,
      viewportHeight: 620,
      overscan: 1,
    });
    expect(top.startRow).toBe(0);
    expect(top.endRow).toBe(4);
    expect(top.startIndex).toBe(0);
    expect(top.endIndex).toBe(16);
    expect(top.offsetTop).toBe(0);
    expect(top.totalHeight).toBe(25 * 300);

    const middle = computeVirtualWindow({
      itemCount: 100,
      columns: 4,
      rowHeight: 300,
      scrollTop: 900,
      viewportHeight: 600,
      overscan: 1,
    });
    expect(middle.startRow).toBe(2);
    expect(middle.startIndex).toBe(8);
    expect(middle.offsetTop).toBe(600);
    expect(middle.endIndex).toBeLessThanOrEqual(100);

    const bottom = computeVirtualWindow({
      itemCount: 10,
      columns: 4,
      rowHeight: 100,
      scrollTop: 500,
      viewportHeight: 400,
      overscan: 2,
    });
    expect(bottom.endRow).toBe(3);
    expect(bottom.endIndex).toBe(10);
    expect(bottom.totalHeight).toBe(300);
  });
});
