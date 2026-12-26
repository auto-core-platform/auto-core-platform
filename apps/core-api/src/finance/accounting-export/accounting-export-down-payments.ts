import { Prisma } from '@prisma/client';
import { INVOICE_ITEM_LINE_ORDER } from '../../sales/helpers/document-line-order.js';
import { orderItemsBySnapshot } from '../../sales/helpers/invoice-item-snapshot-order.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { loadPaymentEvents } from './accounting-export-customer-payments.js';
import type { AccountingExportBookingRow } from './accounting-export.types.js';

/**
 * AUT-3338: VAT on a down payment is due when the money arrives, not when the down payment invoice is written.
 * What is booked at any time is the money received, but never more than the invoice still asks for after its credit
 * notes. Every change of that figure is booked on the day of the receipt, reversal or credit note that caused it.
 */

/**
 * A receipt is a positive payment row or its reversal. Money going out (a payout of credit, or credit moved to another
 * invoice) is not one: the credit note has already taken that VAT back.
 */
const isReceipt = (entry: { kind: string; amount: Prisma.Decimal }) =>
  entry.kind === 'PAYMENT' ? entry.amount.gt(0) : entry.amount.lt(0);

export type DownPaymentReceipt = { day: string; amount: Prisma.Decimal };

export type DownPaymentCredit = {
  id: string;
  total_gross: Prisma.Decimal;
  date: Date;
  credit_number: string | null;
  reversal_date: Date | null;
};

/** The booked part of a credit note: what it took back, and what its reversal books again. */
export type CreditShare = { taken: Prisma.Decimal; restored: Prisma.Decimal };

type Change =
  | { day: string; order: 0; receipt: Prisma.Decimal }
  | { day: string; order: 1 | 2; credit: DownPaymentCredit };

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** Receipts first, then credit notes, then their reversals; a day at a time. */
function inBookingOrder(
  receipts: DownPaymentReceipt[],
  credits: DownPaymentCredit[],
): Change[] {
  const changes: Change[] = [
    ...receipts.map(({ day, amount }) => ({
      day,
      order: 0 as const,
      receipt: amount,
    })),
    ...credits.map((credit) => ({
      day: isoDay(credit.date),
      order: 1 as const,
      credit,
    })),
    ...credits.flatMap((credit) =>
      credit.reversal_date
        ? [{ day: isoDay(credit.reversal_date), order: 2 as const, credit }]
        : [],
    ),
  ];
  const numberOf = (change: Change) =>
    'credit' in change ? (change.credit.credit_number ?? '') : '';
  return changes.sort(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      a.order - b.order ||
      numberOf(a).localeCompare(numberOf(b)),
  );
}

/**
 * Splits the life of one down payment invoice into what each event books. 500 received of 1,500 and all of it credited
 * takes back 500; a credit of the unpaid 1,000 takes back nothing; a transfer reversed after a full credit books
 * nothing, because the credit note took that VAT back already.
 */
export function bookDownPayment(
  invoiceGross: Prisma.Decimal,
  receipts: DownPaymentReceipt[],
  credits: DownPaymentCredit[],
): {
  receipts: DownPaymentReceipt[];
  credits: Map<string, CreditShare>;
} {
  const zero = new Prisma.Decimal(0);
  let received = zero;
  let credited = zero;
  let booked = zero;
  const fromReceipts: DownPaymentReceipt[] = [];
  const shares = new Map<string, CreditShare>(
    credits.map((credit) => [credit.id, { taken: zero, restored: zero }]),
  );
  for (const change of inBookingOrder(receipts, credits)) {
    if (change.order === 0) received = received.add(change.receipt);
    else if (change.order === 1) {
      credited = credited.add(change.credit.total_gross);
    } else credited = credited.sub(change.credit.total_gross);
    const target = Prisma.Decimal.max(
      zero,
      Prisma.Decimal.min(received, invoiceGross.sub(credited)),
    );
    const delta = target.sub(booked);
    booked = target;
    if (change.order === 0) {
      if (!delta.isZero()) {
        fromReceipts.push({ day: change.day, amount: delta });
      }
      continue;
    }
    const share = shares.get(change.credit.id)!;
    if (change.order === 1) share.taken = delta.neg();
    else share.restored = delta;
  }
  return { receipts: fromReceipts, credits: shares };
}

export type DownPaymentBookings = {
  /** One entry per invoice and day on which receipts or reversals changed the booked amount. */
  receipts: (DownPaymentReceipt & { invoiceId: string })[];
  /** By credit note; a credit note of an invoice that never received money has none. */
  credits: Map<string, CreditShare>;
};

/** Money received less reversals, per down payment invoice and booking day, over all time. */
async function loadReceipts(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  invoiceIds: string[],
): Promise<Map<string, DownPaymentReceipt[]>> {
  const events = await loadPaymentEvents(
    prisma,
    tenantId,
    legalEntityId,
    new Date('2000-01-01T00:00:00.000Z'),
    new Date('9999-12-30T00:00:00.000Z'),
    { includes: () => true, alwaysWritten: true, invoiceIds },
  );
  const byInvoice = new Map<string, Map<string, Prisma.Decimal>>();
  for (const { entry, payment, day } of events) {
    if (!isReceipt(entry)) continue;
    const days =
      byInvoice.get(payment.invoice.id) ?? new Map<string, Prisma.Decimal>();
    days.set(day, entry.amount.add(days.get(day) ?? 0));
    byInvoice.set(payment.invoice.id, days);
  }
  return new Map(
    [...byInvoice].map(([id, days]) => [
      id,
      [...days].map(([day, amount]) => ({ day, amount })),
    ]),
  );
}

export async function loadDownPaymentBookings(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
): Promise<DownPaymentBookings> {
  const bookings: DownPaymentBookings = { receipts: [], credits: new Map() };
  const downPayments = await prisma.invoiceDownPayment.findMany({
    where: {
      tenant_id: tenantId,
      invoice: { legal_entity_id: legalEntityId, payments: { some: {} } },
    },
    select: {
      invoice_id: true,
      invoice: { select: { total_gross: true } },
    },
  });
  if (downPayments.length === 0) return bookings;
  const invoiceIds = downPayments.map((row) => row.invoice_id);
  const [received, credits] = await Promise.all([
    loadReceipts(prisma, tenantId, legalEntityId, invoiceIds),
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
  ]);
  for (const { invoice_id: invoiceId, invoice } of downPayments) {
    const booked = bookDownPayment(
      invoice.total_gross,
      received.get(invoiceId) ?? [],
      credits.filter((credit) => credit.original_invoice_id === invoiceId),
    );
    bookings.receipts.push(
      ...booked.receipts.map((receipt) => ({ ...receipt, invoiceId })),
    );
    for (const [id, share] of booked.credits) bookings.credits.set(id, share);
  }
  return bookings;
}

/** Sites whose down payments were received in the period, whatever the method (export scope check). */
export async function listDownPaymentSiteIds(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
): Promise<string[]> {
  const [from, to] = [dateFrom, dateTo].map(isoDay);
  const { receipts } = await loadDownPaymentBookings(
    prisma,
    tenantId,
    legalEntityId,
  );
  const ids = receipts
    .filter((receipt) => receipt.day >= from && receipt.day <= to)
    .map((receipt) => receipt.invoiceId);
  if (ids.length === 0) return [];
  const invoices = await prisma.invoice.findMany({
    where: { tenant_id: tenantId, id: { in: ids } },
    select: { site_id: true },
  });
  return invoices.flatMap((invoice) => invoice.site_id ?? []);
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
