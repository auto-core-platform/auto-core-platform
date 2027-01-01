import type { Prisma } from '@prisma/client';
import {
  buildExportDocumentDateFilter,
  buildExportInstantFilter,
} from '../finance/accounting-export/accounting-export-period.js';
import { calendarDateInTimeZone } from '../sales/helpers/invoice-number.helpers.js';

/**
 * AUT-4893: the day a stock booking counts for in accounting, `YYYY-MM-DD`. Only stocktake differences have a posting
 * date of their own; `createdAt` and `seq` stay the real moment and order.
 */
export function ledgerPostingDay(row: {
  posting_date: Date | null;
  createdAt: Date;
}): string {
  return (
    row.posting_date?.toISOString().slice(0, 10) ??
    calendarDateInTimeZone(row.createdAt)
  );
}

/** `where` part for bookings whose accounting day lies between both days (UTC midnight, inclusive). */
export function ledgerPostedIn(
  dateFrom: Date,
  dateTo: Date,
): Prisma.InventoryTransactionWhereInput {
  return {
    OR: [
      { posting_date: buildExportDocumentDateFilter(dateFrom, dateTo) },
      {
        posting_date: null,
        createdAt: buildExportInstantFilter(dateFrom, dateTo),
      },
    ],
  };
}
