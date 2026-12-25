import type {
  ImportUndoEligibility,
  UndoGuardPrismaClient,
} from './import-undo.types.js';
import { UNDO_BLOCKED_REASONS } from './import-undo.types.js';
import type { VendorArticleSnapshot } from './supplier-price-list-snapshot.js';

type CreatedArticles = Map<
  string,
  { vendorSnapshots: VendorArticleSnapshot[] }
>;

/** Created parts that another supplier's article points to, one lookup per page. */
async function idsWithOtherSupplierArticle(
  client: UndoGuardPrismaClient,
  tenantId: string,
  ids: string[],
  articles: CreatedArticles,
): Promise<string[]> {
  const rows = await client.vendorArticle.findMany({
    where: { tenant_id: tenantId, catalog_item_id: { in: ids } },
    select: { catalog_item_id: true, vendor_id: true },
  });
  return rows
    .filter((row) => {
      const own = articles.get(row.catalog_item_id)?.vendorSnapshots ?? [];
      // A job without snapshots cannot tell its own supplier's article apart.
      return own.length > 0 && own.every((s) => s.vendor_id !== row.vendor_id);
    })
    .map((row) => row.catalog_item_id);
}

/**
 * Removing a part the import created also removes what other imports wrote to it. A list that
 * changes only its supplier's article leaves the part untouched, so this is looked up here and
 * needs the same confirmation as a modified part.
 */
export async function flagForeignOffers(
  client: UndoGuardPrismaClient,
  params: { tenantId: string; jobId: string },
  createdIds: string[],
  articles: CreatedArticles,
  eligibility: Map<string, ImportUndoEligibility>,
): Promise<void> {
  if (createdIds.length === 0) {
    return;
  }
  const otherJobs = await client.catalogPriceHistory.findMany({
    where: {
      tenant_id: params.tenantId,
      catalog_item_id: { in: createdIds },
      import_job_id: { not: params.jobId },
    },
    select: { catalog_item_id: true },
  });
  const otherSuppliers = await idsWithOtherSupplierArticle(
    client,
    params.tenantId,
    createdIds,
    articles,
  );
  const touched = [
    ...otherJobs.map((row) => row.catalog_item_id),
    ...otherSuppliers,
  ];
  for (const id of touched) {
    const check = eligibility.get(id);
    if (check?.status === 'ELIGIBLE') {
      eligibility.set(id, {
        ...check,
        status: 'CONFLICT',
        reason: UNDO_BLOCKED_REASONS.MODIFIED_SINCE_IMPORT,
      });
    }
  }
}
