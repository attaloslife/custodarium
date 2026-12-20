import type {
  FolderRecord,
  NoteRecord,
  ProductRecord,
  ProductTagRecord,
  SpecificationRecord,
  TagRecord,
} from '../database';

export type SystemCollection = 'all' | 'favourites' | 'unsorted' | 'archived' | 'trash';
export type CollectionKey = SystemCollection | `folder:${string}`;
export type SortKey =
  | 'newest'
  | 'oldest'
  | 'name-asc'
  | 'name-desc'
  | 'retailer-asc'
  | 'updated-desc';

export interface FolderTreeNode {
  folder: FolderRecord;
  depth: number;
  children: FolderTreeNode[];
}

export function isSystemCollection(key: CollectionKey): key is SystemCollection {
  return !key.startsWith('folder:');
}

export function folderIdFromCollection(key: CollectionKey): string | null {
  return key.startsWith('folder:') ? key.slice('folder:'.length) : null;
}

export function inCollection(
  product: ProductRecord,
  collection: CollectionKey,
  folderProductIds: Set<string>,
): boolean {
  if (collection === 'trash') return product.status === 'trashed';
  if (product.status === 'trashed') return false;
  switch (collection) {
    case 'all':
      return true;
    case 'favourites':
      return product.favourite && !product.archived;
    case 'archived':
      return product.archived;
    case 'unsorted':
      return !product.archived && !folderProductIds.has(product.id);
    default:
      return !product.archived && folderProductIds.has(product.id);
  }
}

export function stripTagsForSearch(value: string): string {
  return value
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildSearchIndex(
  products: ProductRecord[],
  tags: TagRecord[],
  productTags: ProductTagRecord[],
  notes: NoteRecord[],
  specifications: SpecificationRecord[],
): Map<string, string> {
  const tagsById = new Map(tags.map((tag) => [tag.id, tag.name]));
  const tagNamesByProduct = new Map<string, string[]>();
  for (const membership of productTags) {
    const name = tagsById.get(membership.tagId);
    if (!name) continue;
    const names = tagNamesByProduct.get(membership.productId) ?? [];
    names.push(name);
    tagNamesByProduct.set(membership.productId, names);
  }
  const noteTextByProduct = new Map<string, string[]>();
  for (const note of notes) {
    const texts = noteTextByProduct.get(note.productId) ?? [];
    texts.push(stripTagsForSearch(note.content));
    noteTextByProduct.set(note.productId, texts);
  }
  const specTextByProduct = new Map<string, string[]>();
  for (const spec of specifications) {
    const texts = specTextByProduct.get(spec.productId) ?? [];
    texts.push(`${spec.section} ${spec.name} ${spec.value} ${spec.unit ?? ''}`);
    specTextByProduct.set(spec.productId, texts);
  }

  const index = new Map<string, string>();
  for (const product of products) {
    const fields = [
      product.name,
      product.description ?? '',
      product.brand ?? '',
      product.manufacturer ?? '',
      product.model ?? '',
      product.partNumber ?? '',
      product.sku ?? '',
      product.retailer,
      product.seller ?? '',
      ...Object.keys(product.identifiers ?? {}),
      ...Object.values(product.identifiers ?? {}),
      ...Object.values(product.selectedVariation ?? {}),
      ...(tagNamesByProduct.get(product.id) ?? []),
      ...(noteTextByProduct.get(product.id) ?? []),
      ...(specTextByProduct.get(product.id) ?? []),
    ];
    index.set(product.id, fields.join(' ').toLowerCase());
  }
  return index;
}

export interface FilterOptions {
  search?: string;
  retailer?: string;
  tagProductIds?: Set<string> | null;
  searchIndex?: Map<string, string>;
}

export function matchesSearch(
  product: ProductRecord,
  search: string,
  searchIndex?: Map<string, string>,
): boolean {
  const tokens = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = (
    searchIndex?.get(product.id) ??
    [
      product.name,
      product.description ?? '',
      product.brand ?? '',
      product.manufacturer ?? '',
      product.model ?? '',
      product.partNumber ?? '',
      product.sku ?? '',
      product.retailer,
      product.seller ?? '',
    ]
      .join(' ')
      .toLowerCase()
  ).toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

export function filterProducts(
  products: ProductRecord[],
  options: FilterOptions = {},
): ProductRecord[] {
  const retailer = options.retailer?.trim().toLowerCase() ?? '';
  return products.filter((product) => {
    if (retailer && product.retailer.toLowerCase() !== retailer) return false;
    if (options.tagProductIds && !options.tagProductIds.has(product.id)) return false;
    if (options.search && !matchesSearch(product, options.search, options.searchIndex)) {
      return false;
    }
    return true;
  });
}

export function sortProducts(products: ProductRecord[], sort: SortKey): ProductRecord[] {
  const sorted = [...products];
  switch (sort) {
    case 'newest':
      sorted.sort((left, right) => right.capturedAt.localeCompare(left.capturedAt));
      break;
    case 'oldest':
      sorted.sort((left, right) => left.capturedAt.localeCompare(right.capturedAt));
      break;
    case 'name-asc':
      sorted.sort((left, right) => left.name.localeCompare(right.name));
      break;
    case 'name-desc':
      sorted.sort((left, right) => right.name.localeCompare(left.name));
      break;
    case 'retailer-asc':
      sorted.sort(
        (left, right) =>
          left.retailer.localeCompare(right.retailer) || left.name.localeCompare(right.name),
      );
      break;
    case 'updated-desc':
      sorted.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
      break;
  }
  return sorted;
}

export interface CollectionCounts {
  all: number;
  favourites: number;
  unsorted: number;
  archived: number;
  trash: number;
  folders: Record<string, number>;
}

export function computeCollectionCounts(
  products: ProductRecord[],
  folderIdsByProduct: Map<string, string[]>,
): CollectionCounts {
  const counts: CollectionCounts = {
    all: 0,
    favourites: 0,
    unsorted: 0,
    archived: 0,
    trash: 0,
    folders: {},
  };
  for (const product of products) {
    if (product.status === 'trashed') {
      counts.trash += 1;
      continue;
    }
    counts.all += 1;
    if (product.favourite && !product.archived) counts.favourites += 1;
    if (product.archived) counts.archived += 1;
    const folderIds = folderIdsByProduct.get(product.id) ?? [];
    if (!product.archived && folderIds.length === 0) counts.unsorted += 1;
    if (!product.archived) {
      for (const folderId of folderIds) {
        counts.folders[folderId] = (counts.folders[folderId] ?? 0) + 1;
      }
    }
  }
  return counts;
}

export function buildFolderTree(folders: FolderRecord[]): FolderTreeNode[] {
  const byParent = new Map<string | null, FolderRecord[]>();
  const knownIds = new Set(folders.map((folder) => folder.id));
  for (const folder of folders) {
    const parentId = folder.parentId && knownIds.has(folder.parentId) ? folder.parentId : null;
    const siblings = byParent.get(parentId) ?? [];
    siblings.push(folder);
    byParent.set(parentId, siblings);
  }
  for (const siblings of byParent.values()) {
    siblings.sort(
      (left, right) =>
        left.displayOrder - right.displayOrder ||
        left.name.localeCompare(right.name) ||
        left.createdAt.localeCompare(right.createdAt),
    );
  }
  const visited = new Set<string>();
  const build = (parentId: string | null, depth: number): FolderTreeNode[] => {
    const nodes: FolderTreeNode[] = [];
    for (const folder of byParent.get(parentId) ?? []) {
      if (visited.has(folder.id)) continue;
      visited.add(folder.id);
      nodes.push({
        folder,
        depth,
        children: build(folder.id, depth + 1),
      });
    }
    return nodes;
  };
  const roots = build(null, 0);
  for (const folder of folders) {
    if (!visited.has(folder.id)) {
      visited.add(folder.id);
      roots.push({ folder, depth: 0, children: [] });
    }
  }
  return roots;
}

export function collectFolderIdsByProduct(
  memberships: Array<{ productId: string; folderId: string }>,
): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const membership of memberships) {
    const folderIds = result.get(membership.productId) ?? [];
    folderIds.push(membership.folderId);
    result.set(membership.productId, folderIds);
  }
  return result;
}
