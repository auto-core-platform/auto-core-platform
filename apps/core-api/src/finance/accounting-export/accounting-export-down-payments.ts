import { PaymentMethod, Prisma } from '@prisma/client';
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

/** A payout of customer credit is no receipt: the credit note has already taken the VAT back. */
const isReceipt = (method: PaymentMethod) =>
  method !== PaymentMethod.CREDIT_REFUND;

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
    { includes: isReceipt, alwaysWritten: true },
  );
  for (const { entry, payment, day } of events) {
    const id = payment.invoice.id;
    if (!invoiceIds.has(id)) continue;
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
  const share = received.abs().div(invoiceGross);
  const flipped = received.isNegative();
  return rows.map((row) => {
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
}
