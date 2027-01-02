import {
  CostBearer,
  InvoiceStatus,
  InvoiceTaxMode,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  VehicleSaleStatus,
  WorkshopOrderStatus,
  type CreditNote,
  type Invoice,
} from '@prisma/client';
import { BAD_DEBT_LEDGER_REASONS } from '../finance/receivables/invoice-balance.js';
import { hasCancelledDownPayment } from '../invoices/down-payment-settlement.js';
import {
  billedInvoiceSelect,
  isCreditedInvoiceRebilled,
} from '../workshop/workshop-order-rebilling.helpers.js';
import {
  DELIVERY_REVERSAL_BLOCK_MESSAGES,
  findDeliveryReversalBlock,
} from './credit-note-deliveries.js';

export const CREDIT_NOTE_REVERSAL_BLOCK_MESSAGES = {
  CREDIT_NOTE_NOT_REVERSIBLE: 'Only an issued credit note can be reversed.',
  CREDIT_NOTE_ALREADY_REVERSED: 'This credit note has already been reversed.',
  CREDIT_NOTE_REVERSAL_E_INVOICE_UNSUPPORTED:
    'A structured e-invoice credit note cannot be reversed yet.',
  CREDIT_NOTE_REVERSAL_VEHICLE_RETURNED:
    'The vehicle of this sale has been taken back into stock.',
  CREDIT_NOTE_REVERSAL_VEHICLE_RESOLD:
    'The vehicle of this sale has been sold again.',
  CREDIT_NOTE_REVERSAL_ORDER_REBILLED:
    'The workshop order has been billed again since this credit note.',
  CREDIT_NOTE_REVERSAL_ORDER_NOT_COMPLETED:
    'The workshop order is not completed.',
  CREDIT_NOTE_REVERSAL_DOWN_PAYMENT_ORDER_INVOICED:
    'The order has had its final invoice without this down payment.',
  CREDIT_NOTE_REVERSAL_DOWN_PAYMENT_CANCELLED:
    'A down payment of this invoice is cancelled or unpaid. Reverse its credit note and pay it first.',
  CREDIT_NOTE_REVERSAL_BAD_DEBT:
    'Part of this invoice was written off after this credit note. Take the write-off back first.',
  ...DELIVERY_REVERSAL_BLOCK_MESSAGES,
} as const;

export type CreditNoteReversalBlockCode =
  keyof typeof CREDIT_NOTE_REVERSAL_BLOCK_MESSAGES;

async function findVehicleBlock(
  db: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  vehicleSaleId: string,
): Promise<CreditNoteReversalBlockCode | null> {
  const sale = await db.vehicleSale.findFirst({
    where: { id: vehicleSaleId, tenant_id: tenantId, site_id: siteId },
    select: { status: true, vehicle_id: true },
  });
  if (sale?.status !== VehicleSaleStatus.REVERSED) return null;
  const resold = await db.vehicleSale.count({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      vehicle_id: sale.vehicle_id,
      status: VehicleSaleStatus.INVOICED,
    },
  });
  return resold > 0
    ? 'CREDIT_NOTE_REVERSAL_VEHICLE_RESOLD'
    : 'CREDIT_NOTE_REVERSAL_VEHICLE_RETURNED';
}

/** Rebilled work must not be billed a second time by restoring the credited invoice. */
async function isOrderRebilled(
  db: Prisma.TransactionClient,
  invoice: Invoice,
): Promise<boolean> {
  if (!invoice.workshop_order_id || !invoice.fully_credited_at) return false;
  const orderInvoices = await db.invoice.findMany({
    where: {
      tenant_id: invoice.tenant_id,
      workshop_order_id: invoice.workshop_order_id,
    },
    select: billedInvoiceSelect(invoice.tenant_id),
  });
  const credited = orderInvoices.find((other) => other.id === invoice.id);
  return !!credited && isCreditedInvoiceRebilled(credited, orderInvoices);
}

/** Restoring the invoice under open work would leave the order stuck or closed with work unbilled. */
async function isOrderUnfinished(
  db: Prisma.TransactionClient,
  invoice: Invoice,
): Promise<boolean> {
  if (!invoice.workshop_order_id || !invoice.fully_credited_at) return false;
  const unfinished = await db.workshopOrder.count({
    where: {
      id: invoice.workshop_order_id,
      tenant_id: invoice.tenant_id,
      site_id: invoice.site_id!,
      status: {
        notIn: [WorkshopOrderStatus.COMPLETED, WorkshopOrderStatus.INVOICED],
      },
    },
  });
  return unfinished > 0;
}

/** Its counter document would have to be structured too, and no writer for that exists yet. */
function isStructured(creditNote: {
  snapshot: Prisma.JsonValue;
  eInvoiceDocument: { id: string } | null;
}): boolean {
  const snapshot = creditNote.snapshot as { e_invoice?: unknown } | null;
  return !!creditNote.eInvoiceDocument || !!snapshot?.e_invoice;
}

/** AUT-3338: a restored down payment would be deducted nowhere once a final invoice of the order stands. */
async function isDownPaymentOrderInvoiced(
  db: Prisma.TransactionClient,
  invoice: Invoice,
): Promise<boolean> {
  const link = await db.invoiceDownPayment.findFirst({
    where: { tenant_id: invoice.tenant_id, invoice_id: invoice.id },
  });
  if (!link) return false;
  const final = await db.invoice.findFirst({
    where: {
      tenant_id: invoice.tenant_id,
      ...(link.sales_order_id
        ? { sales_order_id: link.sales_order_id }
        : link.workshop_order_id
          ? { workshop_order_id: link.workshop_order_id }
          : { vehicle_sale_id: link.vehicle_sale_id }),
      id: { not: invoice.id },
      down_payment: { is: null },
      cost_bearer: CostBearer.CUSTOMER,
      status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED] },
      fully_credited_at: null,
    },
    select: { id: true },
  });
  return final !== null;
}

async function findVehicleOrDownPaymentBlock(
  db: Prisma.TransactionClient,
  invoice: Invoice,
): Promise<CreditNoteReversalBlockCode | null> {
  if (invoice.vehicle_sale_id) {
    const vehicle = await findVehicleBlock(
      db,
      invoice.tenant_id,
      invoice.site_id!,
      invoice.vehicle_sale_id,
    );
    if (vehicle) return vehicle;
  }
  if (await isDownPaymentOrderInvoiced(db, invoice)) {
    return 'CREDIT_NOTE_REVERSAL_DOWN_PAYMENT_ORDER_INVOICED';
  }
  // Only a fully credited final invoice counts again through the reversal.
  return invoice.fully_credited_at &&
    (await hasCancelledDownPayment(db, invoice.tenant_id, invoice.id))
    ? 'CREDIT_NOTE_REVERSAL_DOWN_PAYMENT_CANCELLED'
    : null;
}

/**
 * AUT-4237: a write-off on a margin car corrected only the margin VAT this credit note left, so it has to be
 * taken back before the credit note.
 */
async function isMarginWrittenOffSince(
  db: Prisma.TransactionClient,
  creditNote: Pick<CreditNote, 'finalized_at'>,
  invoice: Invoice,
): Promise<boolean> {
  const snapshot = invoice.snapshot as { tax_mode?: string } | null;
  if (snapshot?.tax_mode !== InvoiceTaxMode.MARGIN_SCHEME) return false;
  const later = await db.invoiceWriteOff.findFirst({
    where: {
      tenant_id: invoice.tenant_id,
      invoice_id: invoice.id,
      reason: { in: [...BAD_DEBT_LEDGER_REASONS] },
      reversed_on: null,
      createdAt: { gt: creditNote.finalized_at ?? undefined },
    },
    select: { id: true },
  });
  return later !== null;
}

export async function findCreditNoteReversalBlock(
  db: Prisma.TransactionClient,
  creditNote: Pick<
    CreditNote,
    | 'id'
    | 'status'
    | 'snapshot'
    | 'credit_number'
    | 'billing_error'
    | 'finalized_at'
  > & {
    eInvoiceDocument: { id: string } | null;
  },
  invoice: Invoice,
): Promise<CreditNoteReversalBlockCode | null> {
  if (creditNote.status === 'REVERSED') return 'CREDIT_NOTE_ALREADY_REVERSED';
  if (creditNote.status !== 'FINALIZED') return 'CREDIT_NOTE_NOT_REVERSIBLE';
  if (isStructured(creditNote)) {
    return 'CREDIT_NOTE_REVERSAL_E_INVOICE_UNSUPPORTED';
  }
  const block =
    (await findDeliveryReversalBlock(db, creditNote, invoice)) ??
    (await findVehicleOrDownPaymentBlock(db, invoice));
  if (block) return block;
  if (await isMarginWrittenOffSince(db, creditNote, invoice)) {
    return 'CREDIT_NOTE_REVERSAL_BAD_DEBT';
  }
  if (await isOrderRebilled(db, invoice)) {
    return 'CREDIT_NOTE_REVERSAL_ORDER_REBILLED';
  }
  return (await isOrderUnfinished(db, invoice))
    ? 'CREDIT_NOTE_REVERSAL_ORDER_NOT_COMPLETED'
    : null;
}

/**
 * Money of this credit note that already left the account: payouts and offsets of the invoice's
 * customer credit (negative payment rows), at most the credit note's gross. Open again after a reversal.
 */
export async function sumPaidOutCredit(
  db: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
  creditGross: Prisma.Decimal,
): Promise<Prisma.Decimal> {
  const result = await db.payment.aggregate({
    where: {
      tenant_id: tenantId,
      invoice_id: invoiceId,
      method: {
        in: [PaymentMethod.CREDIT_REFUND, PaymentMethod.CREDIT_OFFSET],
      },
      status: {
        in: [PaymentStatus.SETTLED, PaymentStatus.SETTLED_EXTERNAL],
      },
      amount: { lt: 0 },
    },
    _sum: { amount: true },
  });
  const paidOut = new Prisma.Decimal(result._sum.amount ?? 0).abs();
  return Prisma.Decimal.min(paidOut, creditGross.abs());
}
