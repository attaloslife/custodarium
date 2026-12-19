import type {
  FolderRecord,
  NoteRecord,
  ProductAssetRecord,
  ProductFolderRecord,
  ProductLinkRecord,
  ProductRecord,
  ProductTagRecord,
  SpecificationRecord,
  TagRecord,
} from '../database';

export interface DashboardData {
  products: ProductRecord[];
  folders: FolderRecord[];
  tags: TagRecord[];
  productTags: ProductTagRecord[];
  notes: NoteRecord[];
  specifications: SpecificationRecord[];
  productAssets: ProductAssetRecord[];
  productFolders: ProductFolderRecord[];
  productLinks: ProductLinkRecord[];
}
