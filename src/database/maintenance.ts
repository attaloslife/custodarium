import type { CustodariumDatabase } from './db';
import { withUnwrappedErrors } from './errors';

export interface CleanupResult {
  removedAssets: number;
  removedThumbnails: number;
  removedProductAssetLinks: number;
  removedMetadataRecords: number;
}

/**
 * Remove records referencing missing products/assets/folders/tags.
 * Never deletes products (including items in Trash), folders, tags, settings, metadata or
 * import job history; only unreferenced blobs and broken relationship rows are released.
 */
export async function cleanupOrphanedData(
  db: CustodariumDatabase,
): Promise<CleanupResult> {
  return withUnwrappedErrors(
    db.transaction(
      'rw',
      [
        db.products,
        db.specifications,
        db.assets,
        db.product_assets,
        db.thumbnails,
        db.folders,
        db.product_folders,
        db.product_links,
        db.notes,
        db.tags,
        db.product_tags,
      ],
      async () => {
        const productIds = new Set<string>(
          (await db.products.toCollection().primaryKeys()) as string[],
        );
        const assetIds = new Set<string>(
          (await db.assets.toCollection().primaryKeys()) as string[],
        );
        const folderIds = new Set<string>(
          (await db.folders.toCollection().primaryKeys()) as string[],
        );
        const tagIds = new Set<string>(
          (await db.tags.toCollection().primaryKeys()) as string[],
        );

        let removedProductAssetLinks = 0;
        let removedMetadataRecords = 0;

        const productAssetLinks = await db.product_assets.toArray();
        const invalidLinks = productAssetLinks.filter(
          (link) => !productIds.has(link.productId) || !assetIds.has(link.assetId),
        );
        if (invalidLinks.length > 0) {
          await db.product_assets.bulkDelete(invalidLinks.map((link) => link.id));
          removedProductAssetLinks += invalidLinks.length;
        }
        const referencedAssetIds = new Set(
          productAssetLinks
            .filter(
              (link) => productIds.has(link.productId) && assetIds.has(link.assetId),
            )
            .map((link) => link.assetId),
        );

        const unusedAssetIds = [...assetIds].filter(
          (assetId) => !referencedAssetIds.has(assetId),
        );
        if (unusedAssetIds.length > 0) {
          await db.assets.bulkDelete(unusedAssetIds);
        }
        const remainingAssetIds = new Set(
          [...assetIds].filter((assetId) => referencedAssetIds.has(assetId)),
        );

        const thumbnailKeys = (await db.thumbnails.toCollection().primaryKeys()) as string[];
        const staleThumbnailKeys = thumbnailKeys.filter(
          (assetId) => !remainingAssetIds.has(assetId),
        );
        if (staleThumbnailKeys.length > 0) {
          await db.thumbnails.bulkDelete(staleThumbnailKeys);
        }

        const specifications = await db.specifications.toArray();
        const staleSpecifications = specifications.filter(
          (record) => !productIds.has(record.productId),
        );
        if (staleSpecifications.length > 0) {
          await db.specifications.bulkDelete(staleSpecifications.map((record) => record.id));
          removedMetadataRecords += staleSpecifications.length;
        }

        const notes = await db.notes.toArray();
        const staleNotes = notes.filter((record) => !productIds.has(record.productId));
        if (staleNotes.length > 0) {
          await db.notes.bulkDelete(staleNotes.map((record) => record.id));
          removedMetadataRecords += staleNotes.length;
        }

        const memberships = await db.product_folders.toArray();
        const staleMemberships = memberships.filter(
          (record) =>
            !productIds.has(record.productId) || !folderIds.has(record.folderId),
        );
        if (staleMemberships.length > 0) {
          await db.product_folders.bulkDelete(
            staleMemberships.map((record) => [record.productId, record.folderId]),
          );
          removedMetadataRecords += staleMemberships.length;
        }

        const productTags = await db.product_tags.toArray();
        const staleProductTags = productTags.filter(
          (record) => !productIds.has(record.productId) || !tagIds.has(record.tagId),
        );
        if (staleProductTags.length > 0) {
          await db.product_tags.bulkDelete(
            staleProductTags.map((record) => [record.productId, record.tagId]),
          );
          removedMetadataRecords += staleProductTags.length;
        }

        const productLinks = await db.product_links.toArray();
        const staleProductLinks = productLinks.filter(
          (link) => !productIds.has(link.productIdA) || !productIds.has(link.productIdB),
        );
        if (staleProductLinks.length > 0) {
          await db.product_links.bulkDelete(staleProductLinks.map((link) => link.id));
          removedMetadataRecords += staleProductLinks.length;
        }

        return {
          removedAssets: unusedAssetIds.length,
          removedThumbnails: staleThumbnailKeys.length,
          removedProductAssetLinks,
          removedMetadataRecords,
        };
      },
    ),
  );
}
