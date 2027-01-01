import { AuditLogAction, type Prisma } from '@prisma/client';
import {
  changeStockLevel,
  planStockLevel,
  sameStockLevel,
  stockLevelAudit,
  toStockLevelValues,
  type StockLevelValues,
} from '../inventory/catalog-item-stock-level.js';
import { lockCatalogItems } from '../purchase/purchase-lock.helpers.js';
import { ApplyRowStaleError } from './import-apply.errors.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import type { ImportApplyJob, ImportApplyRow } from './import-type-handler.js';
import type { PartSiteSettingPayload } from './part-site-setting-import.logic.js';

type PartSiteSettingApplyContext = {
  tenantId: string;
  job: ImportApplyJob;
  actorUserId: string;
  audit: ImportAuditWriter;
};

/** Re-reads part, site and limits under the part lock. */
async function loadCurrent(
  tx: Prisma.TransactionClient,
  tenantId: string,
  { part_id: partId, site_id: siteId }: PartSiteSettingPayload,
) {
  const part = await tx.catalogItem.findFirst({
    where: { tenant_id: tenantId, id: partId },
    select: { unit: true, deactivated_at: true, updatedAt: true },
  });
  const site = await tx.site.findFirst({
    where: { tenant_id: tenantId, id: siteId, is_active: true },
    select: { id: true },
  });
  if (!part || !site) throw new ApplyRowStaleError();
  const level = await tx.catalogItemStockLevel.findFirst({
    where: { tenant_id: tenantId, site_id: siteId, catalog_item_id: partId },
  });
  return { part, current: toStockLevelValues(level) };
}

/**
 * Writes the planned limits of one part at one site. There is no external id mapping: limits that were
 * removed on the part page can be imported again.
 */
export async function applyPartSiteSettingRow(
  tx: Prisma.TransactionClient,
  ctx: PartSiteSettingApplyContext,
  row: ImportApplyRow,
): Promise<void> {
  const payload = row.normalized_json as unknown as PartSiteSettingPayload;
  const { part_id: partId, site_id: siteId } = payload;
  const target: StockLevelValues = {
    min_stock: payload.min_stock,
    refill_to: payload.refill_to,
  };
  await lockCatalogItems(tx, ctx.tenantId, [partId]);
  const { part, current } = await loadCurrent(tx, ctx.tenantId, payload);
  if (sameStockLevel(current, target)) return;
  const previewed: StockLevelValues = {
    min_stock: payload.existing_min_stock,
    refill_to: payload.existing_refill_to,
  };
  if (!sameStockLevel(current, previewed)) throw new ApplyRowStaleError();

  // Unit or deactivation may have changed since the preview.
  const after = planStockLevel(part, target, current);
  await changeStockLevel(
    tx,
    { tenantId: ctx.tenantId, siteId, itemId: partId },
    after,
    part.updatedAt,
  );
  await ctx.audit.writeEntityAudit(
    tx,
    ctx.tenantId,
    ctx.actorUserId,
    ctx.job.id,
    'CatalogItem',
    partId,
    AuditLogAction.UPDATE,
    stockLevelAudit(siteId, current),
    stockLevelAudit(siteId, after),
  );
}
