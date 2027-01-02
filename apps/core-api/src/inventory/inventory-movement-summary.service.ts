import { Injectable } from '@nestjs/common';
import { Prisma, TransactionType } from '@prisma/client';
import { siteDay } from '../common/i18n/vienna-date-time.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  InventoryMovementMonthDto,
  InventoryMovementSummaryDto,
} from './dto/inventory-movement-summary.dto.js';
import {
  groupPartMovements,
  type PartLedgerRow,
  summarizePartMovements,
} from './part-last-movement.js';

/** Issues and receipts of one article at the active site, in ACP and from before ACP (AUT-4904). */
@Injectable()
export class InventoryMovementSummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  /**
   * Undefined when nothing from before ACP was taken over for the article at this site.
   * The caller has already checked that the item belongs to the tenant.
   */
  async findForActiveSite(
    itemId: string,
  ): Promise<InventoryMovementSummaryDto | undefined> {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const scope = { tenant_id: tenantId, site_id: siteId };
    const [dates, months] = await Promise.all([
      this.prisma.catalogItemSiteHistory.findFirst({
        where: { ...scope, catalog_item_id: itemId },
        select: {
          last_issue_date: true,
          last_receipt_date: true,
          first_receipt_date: true,
        },
      }),
      this.prisma.catalogItemMonthlyHistory.findMany({
        where: { ...scope, catalog_item_id: itemId },
        select: { month: true, quantity: true },
      }),
    ]);
    if (!dates && months.length === 0) return undefined;

    const [site, ledgerRows] = await Promise.all([
      this.prisma.site.findFirstOrThrow({
        where: { id: siteId, tenant_id: tenantId },
        select: { timezone: true },
      }),
      this.prisma.inventoryTransaction.findMany({
        where: { tenant_id: tenantId, site_id: siteId, item_id: itemId },
        select: {
          item_id: true,
          quantity: true,
          type: true,
          reference_id: true,
          movement_group_id: true,
          reversal_of_transaction_id: true,
          createdAt: true,
        },
      }),
    ]);
    const acp = summarizePartMovements(
      groupPartMovements(ledgerRows),
      [],
      site.timezone,
    ).get(itemId);
    return {
      last_issue: {
        acp: acp?.lastIssue ?? null,
        before_acp: storedDay(dates?.last_issue_date),
      },
      last_receipt: {
        acp: acp?.lastReceipt ?? null,
        before_acp: storedDay(dates?.last_receipt_date),
      },
      first_receipt: {
        acp: acp?.firstReceipt ?? null,
        before_acp: storedDay(dates?.first_receipt_date),
      },
      months: mergeMonths(issuedPerMonth(ledgerRows, site.timezone), months),
    };
  }
}

/** A `@db.Date` value is the UTC midnight of its day. */
function storedDay(date: Date | null | undefined): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

/** Undone issues and counter returns are positive rows of the same types, so they are deducted. */
function issuedPerMonth(
  rows: PartLedgerRow[],
  timeZone: string,
): Map<string, Prisma.Decimal> {
  const byMonth = new Map<string, Prisma.Decimal>();
  for (const row of rows) {
    if (
      row.type !== TransactionType.SALE_ISSUE &&
      row.type !== TransactionType.WORKSHOP_CONSUMPTION
    ) {
      continue;
    }
    const month = siteDay(row.createdAt, timeZone).slice(0, 7);
    const sum = byMonth.get(month) ?? new Prisma.Decimal(0);
    byMonth.set(month, sum.minus(row.quantity));
  }
  return byMonth;
}

function mergeMonths(
  acpByMonth: Map<string, Prisma.Decimal>,
  history: { month: Date; quantity: Prisma.Decimal }[],
): InventoryMovementMonthDto[] {
  const historyByMonth = new Map(
    history.map((row) => [
      row.month.toISOString().slice(0, 7),
      row.quantity.toFixed(3),
    ]),
  );
  return [...new Set([...acpByMonth.keys(), ...historyByMonth.keys()])]
    .filter(
      (month) => historyByMonth.has(month) || !acpByMonth.get(month)?.isZero(),
    )
    .sort((left, right) => right.localeCompare(left))
    .map((month) => ({
      month,
      acp: (acpByMonth.get(month) ?? new Prisma.Decimal(0)).toFixed(3),
      before_acp: historyByMonth.get(month) ?? null,
    }));
}
