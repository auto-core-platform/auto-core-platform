import { Prisma } from '@prisma/client';
import { INVOICE_ITEM_LINE_ORDER } from '../../sales/helpers/document-line-order.js';
import { orderItemsBySnapshot } from '../../sales/helpers/invoice-item-snapshot-order.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { loadPaymentEvents } from './accounting-export-customer-payments.js';
import type { AccountingExportBookingRow } from './accounting-export.types.js';

/**
 * AUT-3338: VAT on a down payment is due when the money arrives, not when the down payment invoice is written.
 * The invoice is therefore booked with the money received in the period, on the day of the latest receipt; an unpaid
 * one is not booked at all. A reversed receipt books the counter amount on its own day.
 */

/**
 * A receipt is a positive payment row or its reversal. Money going out (a payout of credit, or credit moved to another
 * invoice) is not one: the credit note has already taken that VAT back.
 */
const isReceipt = (entry: { kind: string; amount: Prisma.Decimal }) =>
  entry.kind === 'PAYMENT' ? entry.amount.gt(0) : entry.amount.lt(0);

export type ReceivedDownPayment = {
  day: string;
  amount: Prisma.Decimal;
};

/** Money received per down payment invoice in the period; receipts and reversals that cancel out are dropped. */
export async function loadReceivedDownPayments(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
): Promise<Map<string, ReceivedDownPayment>> {
  const downPayments = await prisma.invoiceDownPayment.findMany({
    where: {
      tenant_id: tenantId,
      invoice: { legal_entity_id: legalEntityId, payments: { some: {} } },
    },
    select: { invoice_id: true },
  });
  const received = new Map<string, ReceivedDownPayment>();
  if (downPayments.length === 0) return received;
  const invoiceIds = new Set(downPayments.map((row) => row.invoice_id));
  const events = await loadPaymentEvents(
    prisma,
    tenantId,
    legalEntityId,
    dateFrom,
    dateTo,
    { includes: () => true, alwaysWritten: true },
  );
  for (const { entry, payment, day } of events) {
    const id = payment.invoice.id;
    if (!invoiceIds.has(id) || !isReceipt(entry)) continue;
    const before = received.get(id);
    received.set(id, {
      day: before && before.day > day ? before.day : day,
      amount: entry.amount.add(before?.amount ?? 0),
    });
  }
  for (const [id, value] of received) {
    if (value.amount.isZero()) received.delete(id);
  }
  return received;
}

export async function loadDownPaymentInvoices(
  prisma: PrismaService,
  tenantId: string,
  ids: string[],
) {
  if (ids.length === 0) return [];
  const invoices = await prisma.invoice.findMany({
    where: { tenant_id: tenantId, id: { in: ids } },
    include: { items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] } },
  });
  return invoices.map(orderItemsBySnapshot);
}

const cents = (value: Prisma.Decimal) =>
  value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** The invoice rows for the part of the invoice that was received (the whole of it for a full payment). */
export function rowsForReceipt(
  rows: AccountingExportBookingRow[],
  invoiceGross: Prisma.Decimal,
  received: Prisma.Decimal,
): AccountingExportBookingRow[] {
  if (received.equals(invoiceGross)) return rows;
  if (received.isZero()) return [];
  const share = received.abs().div(invoiceGross);
  const flipped = received.isNegative();
  const scaled = rows.map((row) => {
    const gross = cents(new Prisma.Decimal(row.gross).mul(share));
    // A margin VAT row has no net; every other row keeps its rate inside the gross.
    const tax = new Prisma.Decimal(row.net).isZero()
      ? gross
      : gross.sub(
          cents(gross.div(new Prisma.Decimal(row.taxRate).div(100).add(1))),
        );
    return {
      ...row,
      polarity: flipped ? (row.polarity === 'S' ? 'H' : 'S') : row.polarity,
      net: gross.sub(tax).toFixed(2),
      tax: tax.toFixed(2),
      gross: gross.toFixed(2),
    };
  });
  return scaled.filter((row) => row.gross !== '0.00');
}

export type DownPaymentCredit = {
  id: string;
  original_invoice_id: string;
  total_gross: Prisma.Decimal;
  date: Date;
  credit_number: string | null;
  reversal_date: Date | null;
};

/**
 * How much of each credit note takes back money that was booked. Only what was received was booked, and a credit
 * first cancels the part that is still unpaid: 500 received of 1,500 and all of it credited takes back 500, a credit
 * of the unpaid 1,000 takes back nothing.
 */
export function takenBackByCredit(
  invoiceGross: Prisma.Decimal,
  received: Prisma.Decimal,
  credits: DownPaymentCredit[],
): Map<string, Prisma.Decimal> {
  const zero = new Prisma.Decimal(0);
  const booked = Prisma.Decimal.max(
    zero,
    Prisma.Decimal.min(received, invoiceGross),
  );
  /** Booked money above what the invoice still asks for after `credited`. */
  const excess = (credited: Prisma.Decimal) =>
    Prisma.Decimal.max(zero, booked.sub(invoiceGross.sub(credited)));
  const inOrder = [...credits].sort(
    (a, b) =>
      a.date.getTime() - b.date.getTime() ||
      (a.credit_number ?? '').localeCompare(b.credit_number ?? ''),
  );
  return new Map(
    inOrder.map((credit, index) => {
      const before = inOrder
        .slice(0, index)
        .filter(
          (other) => !other.reversal_date || other.reversal_date > credit.date,
        )
        .reduce((sum, other) => sum.add(other.total_gross), zero);
      return [
        credit.id,
        excess(before.add(credit.total_gross)).sub(excess(before)),
      ];
    }),
  );
}

/** For the credit notes of down payment invoices: the part of each that is booked. */
export async function loadDownPaymentCreditShares(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  invoiceIds: string[],
): Promise<Map<string, Prisma.Decimal>> {
  const shares = new Map<string, Prisma.Decimal>();
  if (invoiceIds.length === 0) return shares;
  const [invoices, credits, received] = await Promise.all([
    prisma.invoice.findMany({
      where: { tenant_id: tenantId, id: { in: invoiceIds } },
      select: { id: true, total_gross: true },
    }),
    prisma.creditNote.findMany({
      where: {
        tenant_id: tenantId,
        original_invoice_id: { in: invoiceIds },
        status: { in: ['FINALIZED', 'REVERSED'] },
      },
      select: {
        id: true,
        original_invoice_id: true,
        total_gross: true,
        date: true,
        credit_number: true,
        reversal_date: true,
      },
    }),
    // Everything received so far: a receipt that was taken back again was never taxed.
    loadReceivedDownPayments(
      prisma,
      tenantId,
      legalEntityId,
      new Date('2000-01-01T00:00:00.000Z'),
      new Date('9999-12-30T00:00:00.000Z'),
    ),
  ]);
  for (const invoice of invoices) {
    const taken = takenBackByCredit(
      invoice.total_gross,
      received.get(invoice.id)?.amount ?? new Prisma.Decimal(0),
      credits.filter((credit) => credit.original_invoice_id === invoice.id),
    );
    for (const [id, amount] of taken) shares.set(id, amount);
  }
  return shares;
}
