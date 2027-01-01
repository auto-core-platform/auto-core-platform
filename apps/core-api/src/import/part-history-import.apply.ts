import type { Prisma } from '@prisma/client';
import { dateToDay, dayToDate } from '../vehicle/vehicle-party-date.util.js';
import { ApplyRowStaleError } from './import-apply.errors.js';
import type { ImportApplyRow } from './import-type-handler.js';
import {
  hasPartSiteDates,
  samePartSiteDates,
  type PartMonthlyQuantityPayload,
  type PartSiteDates,
  type PartSiteHistoryPayload,
} from './part-history-import.logic.js';

/** Part and site may be gone since the preview. No part lock, so sales are not blocked. */
async function assertPartAndSite(
  tx: Prisma.TransactionClient,
  tenantId: string,
  { part_id: partId, site_id: siteId }: { part_id: string; site_id: string },
): Promise<void> {
  const part = await tx.catalogItem.findFirst({
    where: { tenant_id: tenantId, id: partId },
    select: { id: true },
  });
  const site = await tx.site.findFirst({
    where: { tenant_id: tenantId, id: siteId, is_active: true },
    select: { id: true },
  });
  if (!part || !site) throw new ApplyRowStaleError();
}

/** Writes the planned dates of one part at one site; without any date the row goes away. */
export async function applyPartSiteHistoryRow(
  tx: Prisma.TransactionClient,
  tenantId: string,
  row: ImportApplyRow,
): Promise<void> {
  const payload = row.normalized_json as unknown as PartSiteHistoryPayload;
  await assertPartAndSite(tx, tenantId, payload);
  const key = {
    tenant_id: tenantId,
    site_id: payload.site_id,
    catalog_item_id: payload.part_id,
  };
  const stored = await tx.catalogItemSiteHistory.findFirst({ where: key });
  const current: PartSiteDates = {
    last_issue_date: dateToDay(stored?.last_issue_date ?? null),
    last_receipt_date: dateToDay(stored?.last_receipt_date ?? null),
    first_receipt_date: dateToDay(stored?.first_receipt_date ?? null),
  };
  if (samePartSiteDates(current, payload)) return;
  const previewed: PartSiteDates = {
    last_issue_date: payload.existing_last_issue_date,
    last_receipt_date: payload.existing_last_receipt_date,
    first_receipt_date: payload.existing_first_receipt_date,
  };
  if (!samePartSiteDates(current, previewed)) throw new ApplyRowStaleError();

  if (!hasPartSiteDates(payload)) {
    await tx.catalogItemSiteHistory.deleteMany({ where: key });
    return;
  }
  const values = {
    last_issue_date: dayToDate(payload.last_issue_date),
    last_receipt_date: dayToDate(payload.last_receipt_date),
    first_receipt_date: dayToDate(payload.first_receipt_date),
  };
  await tx.catalogItemSiteHistory.upsert({
    where: { tenant_id_site_id_catalog_item_id: key },
    create: { ...key, ...values },
    update: values,
  });
}

/** Writes the planned quantity of one part, site and month, or removes it. */
export async function applyPartMonthlyQuantityRow(
  tx: Prisma.TransactionClient,
  tenantId: string,
  row: ImportApplyRow,
): Promise<void> {
  const payload = row.normalized_json as unknown as PartMonthlyQuantityPayload;
  const { quantity } = payload;
  await assertPartAndSite(tx, tenantId, payload);
  const key = {
    tenant_id: tenantId,
    site_id: payload.site_id,
    catalog_item_id: payload.part_id,
    month: new Date(`${payload.month}-01T00:00:00.000Z`),
  };
  const stored = await tx.catalogItemMonthlyHistory.findFirst({ where: key });
  const current = stored ? Number(stored.quantity) : null;
  if (current === quantity) return;
  if (current !== payload.existing_quantity) throw new ApplyRowStaleError();

  if (quantity === null) {
    await tx.catalogItemMonthlyHistory.deleteMany({ where: key });
    return;
  }
  await tx.catalogItemMonthlyHistory.upsert({
    where: { tenant_id_site_id_catalog_item_id_month: key },
    create: { ...key, quantity },
    update: { quantity },
  });
}
