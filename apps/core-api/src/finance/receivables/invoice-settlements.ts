import { CreditNoteStatus, PaymentStatus, Prisma } from '@prisma/client';
import type { InvoiceBalanceInput } from './invoice-balance.js';

/** What a `PrismaService` and a transaction client both offer. */
export type InvoiceSettlementReader = {
  payment: Pick<Prisma.TransactionClient['payment'], 'groupBy'>;
  creditNote: Pick<Prisma.TransactionClient['creditNote'], 'groupBy'>;
  invoiceWriteOff: Pick<Prisma.TransactionClient['invoiceWriteOff'], 'groupBy'>;
};

export type InvoiceSettlements = Required<
  Pick<InvoiceBalanceInput, 'payments' | 'credit_notes' | 'write_offs'>
>;

const BALANCE_PAYMENT_STATUSES = [
  PaymentStatus.SETTLED,
  PaymentStatus.SETTLED_EXTERNAL,
  PaymentStatus.PENDING,
  PaymentStatus.UNKNOWN,
];

function groupByInvoice<Row, Value>(
  rows: readonly Row[],
  invoiceId: (row: Row) => string,
  value: (row: Row) => Value,
): Map<string, Value[]> {
  const groups = new Map<string, Value[]>();
  for (const row of rows) {
    const id = invoiceId(row);
    const group = groups.get(id);
    if (group) {
      group.push(value(row));
    } else {
      groups.set(id, [value(row)]);
    }
  }
  return groups;
}

/**
 * The same rows as `invoiceBalanceSelect`, summed per invoice, for reads over many invoices (AUT-4935).
 * A nested select binds two values per invoice, so Prisma fails with P2029 at 16,384 invoices; here the
 * invoices are a relation filter. The result returns the input of `computeInvoiceBalance` for an invoice id.
 */
export async function loadInvoiceSettlements(
  db: InvoiceSettlementReader,
  tenantId: string,
  invoiceWhere: Prisma.InvoiceWhereInput,
): Promise<(invoiceId: string) => InvoiceSettlements> {
  const [paymentRows, creditRows, writeOffRows] = await Promise.all([
    db.payment.groupBy({
      by: ['invoice_id', 'status'],
      where: {
        tenant_id: tenantId,
        status: { in: BALANCE_PAYMENT_STATUSES },
        invoice: invoiceWhere,
      },
      _sum: { amount: true },
    }),
    db.creditNote.groupBy({
      by: ['original_invoice_id'],
      where: {
        tenant_id: tenantId,
        status: CreditNoteStatus.FINALIZED,
        original_invoice: invoiceWhere,
      },
      _sum: { total_gross: true },
    }),
    db.invoiceWriteOff.groupBy({
      by: ['invoice_id', 'reason'],
      where: {
        tenant_id: tenantId,
        reversed_on: null,
        invoice: invoiceWhere,
      },
      _sum: { amount: true },
    }),
  ]);
  const payments = groupByInvoice(
    paymentRows,
    (row) => row.invoice_id,
    (row) => ({ status: row.status, amount: row._sum.amount ?? 0 }),
  );
  const creditNotes = groupByInvoice(
    creditRows,
    (row) => row.original_invoice_id,
    (row) => ({
      status: CreditNoteStatus.FINALIZED,
      total_gross: row._sum.total_gross ?? 0,
    }),
  );
  const writeOffs = groupByInvoice(
    writeOffRows,
    (row) => row.invoice_id,
    (row) => ({ reason: row.reason, amount: row._sum.amount ?? 0 }),
  );
  return (invoiceId) => ({
    payments: payments.get(invoiceId) ?? [],
    credit_notes: creditNotes.get(invoiceId) ?? [],
    write_offs: writeOffs.get(invoiceId) ?? [],
  });
}
