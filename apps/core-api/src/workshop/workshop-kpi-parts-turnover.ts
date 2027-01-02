import { Prisma, TransactionType } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ReadDbService } from '../prisma/read-db/read-db.service.js';
import type { WorkshopKpiReportResponseDto } from './dto/workshop-kpi-reports.dto.js';
import {
  closingStock,
  dailyStockTotals,
  issuedValueByType,
  partMovementGroups,
} from './workshop-kpi-parts-turnover.read-sql.js';
import {
  calculatePartsTurnover,
  enumerateDates,
  localDateStartUtc,
} from './workshop-kpi-reports.math.js';
import { listSlowMovers } from './workshop-kpi-slow-movers.js';

type TurnoverRange = {
  siteId: string;
  from: string;
  to: string;
  timeZone: string;
  rangeStart: Date;
  rangeEnd: Date;
};

/**
 * Parts turnover and slow movers of one site. PostgreSQL adds up the ledger (ADR-0060), so the stock value uses
 * the cost of each booking, not today's catalog cost. The caller has checked the site and the purchase price right.
 */
export async function loadPartsTurnover(
  prisma: PrismaService,
  readDb: ReadDbService,
  tenantId: string,
  range: TurnoverRange,
): Promise<NonNullable<WorkshopKpiReportResponseDto['parts_turnover']>> {
  const { siteId, timeZone, to } = range;
  const ledger = { siteId, end: range.rangeEnd };
  const dayStarts = enumerateDates(range.from, to).map((date) =>
    localDateStartUtc(date, timeZone),
  );
  const site = { tenant_id: tenantId, site_id: siteId };
  const [[totals], issued, stock, movementGroups, historyRows, monthlyParts] =
    await Promise.all([
      readDb.rows((db) => dailyStockTotals(db, { ...ledger, dayStarts })),
      readDb.rows((db) =>
        issuedValueByType(db, { ...ledger, start: range.rangeStart }),
      ),
      readDb.rows((db) => closingStock(db, ledger)),
      readDb.rows((db) => partMovementGroups(db, ledger)),
      prisma.catalogItemSiteHistory.findMany({
        where: site,
        select: {
          catalog_item_id: true,
          last_issue_date: true,
          last_receipt_date: true,
          first_receipt_date: true,
        },
      }),
      prisma.catalogItemMonthlyHistory.groupBy({
        by: ['catalog_item_id'],
        where: site,
      }),
    ]);

  const issuedCostOf = (type: TransactionType) =>
    new Prisma.Decimal(
      issued.find((row) => row.type === type)?.value ?? 0,
    ).negated();
  const workshopIssuedCost = issuedCostOf(TransactionType.WORKSHOP_CONSUMPTION);
  const counterIssuedCost = issuedCostOf(TransactionType.SALE_ISSUE);
  const issuedCost = workshopIssuedCost.plus(counterIssuedCost);
  // One day with stock of unknown value makes the average meaningless.
  const averageStockValue = totals?.has_unvalued
    ? null
    : new Prisma.Decimal(totals?.value_days ?? 0).dividedBy(dayStarts.length);

  return {
    issued_cost: issuedCost.toFixed(2),
    workshop_issued_cost: workshopIssuedCost.toFixed(2),
    counter_issued_cost: counterIssuedCost.toFixed(2),
    average_stock_value: averageStockValue?.toFixed(2) ?? null,
    turnover: averageStockValue
      ? (calculatePartsTurnover(issuedCost, averageStockValue)?.toFixed(2) ??
        null)
      : null,
    unvalued_stock_item_count: stock.filter((item) => item.unvalued).length,
    slow_movers: listSlowMovers({
      stockByItem: new Map(
        stock.map((item) => [
          item.item_id,
          {
            quantity: item.quantity,
            stockValue: item.stock_value ?? new Prisma.Decimal(0),
            unvalued: item.unvalued === true,
          },
        ]),
      ),
      catalogById: new Map(
        stock.flatMap(({ item_id, sku, name }) =>
          sku !== null && name !== null ? [[item_id, { sku, name }]] : [],
        ),
      ),
      movementGroups,
      historyRows,
      monthlyPartIds: monthlyParts.map((row) => row.catalog_item_id),
      to,
      timeZone,
    }),
  };
}
