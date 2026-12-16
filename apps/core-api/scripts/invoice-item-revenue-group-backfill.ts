import type { PrismaClient } from '@prisma/client';

export type InvoiceItemRevenueGroupBackfillOptions = {
  execute: boolean;
  tenantId?: string;
};

export type InvoiceItemRevenueGroupBackfillSummary = {
  /** Lines whose name matches exactly one revenue group of their own tenant. */
  matched: number;
  /** Named lines that stay without an id (no group with that name in the tenant). */
  unmatched: number;
  updated: number;
};

/**
 * AUT-2595: sets invoice_items.revenue_group_id from the stored name, within the same tenant
 * (group names are unique per tenant, so a match is unambiguous). Only lines without an id change.
 * Parameter $1 is an optional tenant id.
 */
export const REVENUE_GROUP_BACKFILL_SQL = `UPDATE "invoice_items" ii
SET "revenue_group_id" = rg."id"
FROM "revenue_groups" rg
WHERE rg."tenant_id" = ii."tenant_id"
  AND rg."name" = ii."revenue_group_name"
  AND ii."revenue_group_id" IS NULL
  AND ($1::text IS NULL OR ii."tenant_id" = $1::text);`;

export const REVENUE_GROUP_BACKFILL_COUNT_SQL = `SELECT
  count(*) FILTER (WHERE EXISTS (
    SELECT 1 FROM "revenue_groups" rg
    WHERE rg."tenant_id" = ii."tenant_id" AND rg."name" = ii."revenue_group_name"
  ))::int AS matched,
  count(*) FILTER (WHERE NOT EXISTS (
    SELECT 1 FROM "revenue_groups" rg
    WHERE rg."tenant_id" = ii."tenant_id" AND rg."name" = ii."revenue_group_name"
  ))::int AS unmatched
FROM "invoice_items" ii
WHERE ii."revenue_group_id" IS NULL
  AND ii."revenue_group_name" IS NOT NULL
  AND ($1::text IS NULL OR ii."tenant_id" = $1::text);`;

/** Dry-run by default (counts only); `execute` writes. Run on QA first, production needs explicit approval. */
export async function backfillInvoiceItemRevenueGroups(
  prisma: PrismaClient,
  options: InvoiceItemRevenueGroupBackfillOptions,
): Promise<InvoiceItemRevenueGroupBackfillSummary> {
  const tenant = options.tenantId ?? null;
  const [counts] = await prisma.$queryRawUnsafe<
    Array<{ matched: number; unmatched: number }>
  >(REVENUE_GROUP_BACKFILL_COUNT_SQL, tenant);
  const updated = options.execute
    ? await prisma.$executeRawUnsafe(REVENUE_GROUP_BACKFILL_SQL, tenant)
    : 0;
  return { matched: counts.matched, unmatched: counts.unmatched, updated };
}
