import { InvoiceStatus, Prisma } from '@prisma/client';
import {
  computeInvoiceBalance,
  type InvoiceBalanceInput,
} from '../finance/receivables/invoice-balance.js';
import { isReceivableStatus } from '../invoices/invoice-response.mapper.js';

export type InvoiceAggregateRow = InvoiceBalanceInput & {
  status: InvoiceStatus;
  total_gross: Prisma.Decimal;
};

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
