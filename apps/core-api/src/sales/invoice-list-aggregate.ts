import { InvoiceStatus, Prisma } from '@prisma/client';
import { chunkArray } from '../common/utils/promise.util.js';
import {
  computeInvoiceBalance,
  type InvoiceBalanceInput,
} from '../finance/receivables/invoice-balance.js';
import {
  loadInvoiceSettlements,
  type InvoiceSettlementReader,
} from '../finance/receivables/invoice-settlements.js';
import { isReceivableStatus } from '../invoices/invoice-response.mapper.js';
import { INVOICE_ID_CHUNK } from './invoice-list-cursor.js';

export type InvoiceAggregateRow = InvoiceBalanceInput & {
  status: InvoiceStatus;
  total_gross: Prisma.Decimal;
};

/**
 * Every invoice that matches one of `wheres`, once, with its settlements. They are read by id, not with the filter as
 * relation filter: it can hold a long id list, which Prisma splits in `findMany` but not in `groupBy` (AUT-4935).
 */
export async function loadInvoiceAggregateRows(
  tx: InvoiceSettlementReader & {
    invoice: Pick<Prisma.TransactionClient['invoice'], 'findMany'>;
  },
  tenantId: string,
  wheres: readonly Prisma.InvoiceWhereInput[],
): Promise<InvoiceAggregateRow[]> {
  // By id: a row can match several filters, and Prisma splits a long id list into several queries, so a row that
  // matches another OR branch comes back repeatedly.
  const invoices = new Map<
    string,
    Pick<InvoiceAggregateRow, 'status' | 'total_gross'>
  >();
  for (const where of wheres) {
    const found = await tx.invoice.findMany({
      where,
      select: { id: true, status: true, total_gross: true },
    });
    for (const { id, ...invoice } of found) {
      invoices.set(id, invoice);
    }
  }
  const rows: InvoiceAggregateRow[] = [];
  for (const ids of chunkArray([...invoices.keys()], INVOICE_ID_CHUNK)) {
    const settlementsOf = await loadInvoiceSettlements(tx, tenantId, {
      tenant_id: tenantId,
      id: { in: ids },
    });
    for (const id of ids) {
      rows.push({ ...invoices.get(id)!, ...settlementsOf(id) });
    }
  }
  return rows;
}

type Totals = {
  count: number;
  total_gross: Prisma.Decimal;
  outstanding_amount: Prisma.Decimal;
};

const emptyTotals = (): Totals => ({
  count: 0,
  total_gross: new Prisma.Decimal(0),
  outstanding_amount: new Prisma.Decimal(0),
});

function addTo(totals: Totals, gross: Prisma.Decimal, open: Prisma.Decimal) {
  totals.count += 1;
  totals.total_gross = totals.total_gross.plus(gross);
  totals.outstanding_amount = totals.outstanding_amount.plus(open);
}

const asMoney = ({ count, total_gross, outstanding_amount }: Totals) => ({
  count,
  total_gross: total_gross.toFixed(2),
  outstanding_amount: outstanding_amount.toFixed(2),
});

/**
 * Count, gross and open amount over every matching invoice, in total and per status. The open amount follows the list
 * rows: drafts and cancelled invoices have none (`outstanding_amount` is omitted there).
 */
export function aggregateInvoices(rows: readonly InvoiceAggregateRow[]) {
  const total = emptyTotals();
  const byStatus = new Map<InvoiceStatus, Totals>();
  for (const row of rows) {
    const open = isReceivableStatus(row.status)
      ? computeInvoiceBalance(row).outstanding
      : new Prisma.Decimal(0);
    const group = byStatus.get(row.status) ?? emptyTotals();
    byStatus.set(row.status, group);
    addTo(total, row.total_gross, open);
    addTo(group, row.total_gross, open);
  }
  return {
    ...asMoney(total),
    groups: Object.values(InvoiceStatus).flatMap((status) => {
      const group = byStatus.get(status);
      return group ? [{ status, ...asMoney(group) }] : [];
    }),
  };
}
