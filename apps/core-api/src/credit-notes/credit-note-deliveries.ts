import { ConflictException } from '@nestjs/common';
import {
  CreditNoteStatus,
  InvoiceOrigin,
  Prisma,
  SalesOrderStatus,
  type CreditNote,
  type Invoice,
} from '@prisma/client';
import {
  CREDITED_GOODS_SELECT,
  creditedGoodsOf,
  OPEN_DELIVERY_LINE_SELECT,
  openNetOf,
  openQuantityOf,
} from '../sales/delivery/sales-delivery-open.js';
import { customerLabel } from '../search/providers/search-format.js';
import {
  loadStockReturnLines,
  lockCreditNoteRow,
} from './credit-note-stock-return.js';
import { creditNoteConcurrent } from './credit-note-transaction.js';
import type { CreditNoteReleasedDeliveryDto } from './dto/credit-note.dto.js';

/**
 * AUT-4541: a credit note for a billing error on a collective invoice makes the delivery lines billable again; its
 * reversal gives them back to the old invoice. Every write here runs under the finance lock and before the invoice
 * lock (ADR-0023), so the open quantities are stable and any later refusal rolls it back.
 */

type Tx = Prisma.TransactionClient;

export const DELIVERY_REVERSAL_BLOCK_MESSAGES = {
  CREDIT_NOTE_REVERSAL_DELIVERY_REBILLED:
    'A delivery of this credit note has been billed again.',
  CREDIT_NOTE_REVERSAL_DELIVERY_RETURNED:
    'Goods of a delivery have come back since this credit note.',
  CREDIT_NOTE_REVERSAL_BILLING_ERROR_EXISTS:
    'Reverse the billing-error credit note of this invoice first.',
} as const;

export type DeliveryReversalBlockCode =
  keyof typeof DELIVERY_REVERSAL_BLOCK_MESSAGES;

type LockedCreditNote = Pick<
  CreditNote,
  | 'id'
  | 'tenant_id'
  | 'site_id'
  | 'legal_entity_id'
  | 'original_invoice_id'
  | 'billing_error'
  | 'status'
  | 'credit_number'
>;

type DeliveryInvoice = Pick<Invoice, 'id' | 'tenant_id' | 'origin'>;

/** What `lockForCredit` locks besides the invoice of an ordinary credit note. */
export interface CollectiveCreditLock {
  legalEntityId: string;
  lockDeliveries: () => Promise<void>;
}

const LINK_SELECT = {
  id: true,
  quantity: true,
  ...CREDITED_GOODS_SELECT,
  delivery_line: {
    select: {
      ...OPEN_DELIVERY_LINE_SELECT,
      delivery: { select: { id: true, sales_order_id: true } },
    },
  },
} as const satisfies Prisma.InvoiceDeliveryLineSelect;

type DeliveryLink = Prisma.InvoiceDeliveryLineGetPayload<{
  select: typeof LINK_SELECT;
}>;

/** Writing the value they already have takes the row locks. */
async function lockDeliveries(
  tx: Tx,
  { tenant_id, site_id }: LockedCreditNote,
  where: Prisma.SalesDeliveryWhereInput,
): Promise<void> {
  await tx.salesDelivery.updateMany({
    where: { ...where, tenant_id, site_id },
    data: { site_id },
  });
}

/** Moves the links between the old invoice and "to be billed", with their orders and in the lock order. */
async function moveLinks(
  tx: Tx,
  creditNote: LockedCreditNote,
  links: readonly DeliveryLink[],
  to: { from: SalesOrderStatus; status: SalesOrderStatus; note: string | null },
): Promise<void> {
  if (links.length === 0) return;
  const { tenant_id, site_id } = creditNote;
  const deliveries = links.map((link) => link.delivery_line.delivery);
  const orderIds = [...new Set(deliveries.map((row) => row.sales_order_id))];
  const { count } = await tx.salesOrder.updateMany({
    where: { tenant_id, site_id, id: { in: orderIds }, status: to.from },
    data: { status: to.status },
  });
  if (count !== orderIds.length) throw creditNoteConcurrent();
  await lockDeliveries(tx, creditNote, {
    id: { in: [...new Set(deliveries.map((row) => row.id))] },
  });
  await tx.invoiceDeliveryLine.updateMany({
    where: { tenant_id, id: { in: links.map((link) => link.id) } },
    data: { released_by_credit_note_id: to.note },
  });
}

/**
 * Decides by the open quantity, never by the credit note items: a free line is not on the credit note, and with an
 * active link its delivery could not be billed again. A line credited in full as returned goods stays.
 */
async function releaseDeliveryLines(
  tx: Tx,
  creditNote: LockedCreditNote,
): Promise<void> {
  const links = await tx.invoiceDeliveryLine.findMany({
    where: {
      tenant_id: creditNote.tenant_id,
      invoice_id: creditNote.original_invoice_id,
      released_by_credit_note_id: null,
    },
    select: LINK_SELECT,
  });
  await moveLinks(
    tx,
    creditNote,
    links.filter((link) => openQuantityOf(link.delivery_line).gt(0)),
    {
      from: SalesOrderStatus.INVOICED,
      status: SalesOrderStatus.DELIVERED,
      note: creditNote.id,
    },
  );
}

const releasedLinks = (db: Tx, tenantId: string, creditNoteId: string) =>
  db.invoiceDeliveryLine.findMany({
    where: { tenant_id: tenantId, released_by_credit_note_id: creditNoteId },
    select: LINK_SELECT,
  });

/** Does nothing for a draft or a reversed note, which have no links; the checks after the locks answer then. */
async function restoreDeliveryLines(
  tx: Tx,
  creditNote: LockedCreditNote,
  invoice: DeliveryInvoice,
): Promise<void> {
  const code = await findDeliveryReversalBlock(tx, creditNote, invoice);
  if (code) {
    throw new ConflictException({
      code,
      message: DELIVERY_REVERSAL_BLOCK_MESSAGES[code],
    });
  }
  await moveLinks(
    tx,
    creditNote,
    await releasedLinks(tx, creditNote.tenant_id, creditNote.id),
    {
      from: SalesOrderStatus.DELIVERED,
      status: SalesOrderStatus.INVOICED,
      note: null,
    },
  );
}

/** Goods credit: only the deliveries, because writing the orders would make open order pages stale. */
const lockInvoiceDeliveries = (tx: Tx, creditNote: LockedCreditNote) =>
  lockDeliveries(tx, creditNote, {
    lines: {
      some: {
        invoice_links: { some: { invoice_id: creditNote.original_invoice_id } },
      },
    },
  });

/** Issuing: undefined for every invoice that is not a collective one. */
export function collectiveFinalizeLock(
  tx: Tx,
  creditNote: LockedCreditNote & {
    original_invoice?: { origin: InvoiceOrigin | null };
  },
): CollectiveCreditLock | undefined {
  if (
    creditNote.original_invoice?.origin !== InvoiceOrigin.COLLECTIVE_COUNTER
  ) {
    return undefined;
  }
  return {
    legalEntityId: creditNote.legal_entity_id,
    lockDeliveries: () =>
      creditNote.billing_error
        ? releaseDeliveryLines(tx, creditNote)
        : lockInvoiceDeliveries(tx, creditNote),
  };
}

/** Reversal: undefined for every invoice that is not a collective one. */
export function collectiveReversalLock(
  tx: Tx,
  creditNote: LockedCreditNote & { original_invoice: DeliveryInvoice },
): CollectiveCreditLock | undefined {
  const invoice = creditNote.original_invoice;
  if (invoice.origin !== InvoiceOrigin.COLLECTIVE_COUNTER) return undefined;
  return {
    legalEntityId: creditNote.legal_entity_id,
    lockDeliveries: async () => {
      if (creditNote.billing_error) {
        await restoreDeliveryLines(tx, creditNote, invoice);
        return;
      }
      await lockInvoiceDeliveries(tx, creditNote);
      // A stock receipt takes only this lock, so the ledger is read after it.
      await lockCreditNoteRow(tx, creditNote.tenant_id, creditNote.id);
    },
  };
}

type ReversedCreditNote = Pick<
  CreditNote,
  'id' | 'status' | 'credit_number' | 'billing_error'
>;

async function findGoodsCreditBlock(
  db: Tx,
  creditNote: ReversedCreditNote,
  { id: invoiceId, tenant_id }: DeliveryInvoice,
): Promise<DeliveryReversalBlockCode | null> {
  const billingErrors = await db.creditNote.count({
    where: {
      tenant_id,
      original_invoice_id: invoiceId,
      billing_error: true,
      status: CreditNoteStatus.FINALIZED,
    },
  });
  if (billingErrors > 0) return 'CREDIT_NOTE_REVERSAL_BILLING_ERROR_EXISTS';
  // Goods in stock cannot be on a valid invoice, and their receipt cannot be undone.
  const goods = await loadStockReturnLines(db, tenant_id, creditNote);
  return goods.some((line) => new Prisma.Decimal(line.bookedQuantity).gt(0))
    ? 'CREDIT_NOTE_REVERSAL_DELIVERY_RETURNED'
    : null;
}

async function findBillingErrorBlock(
  db: Tx,
  { id }: ReversedCreditNote,
  { tenant_id }: DeliveryInvoice,
): Promise<DeliveryReversalBlockCode | null> {
  const rebilled = await db.invoiceDeliveryLine.count({
    where: {
      tenant_id,
      released_by_credit_note_id: null,
      delivery_line: {
        invoice_links: { some: { released_by_credit_note_id: id } },
      },
    },
  });
  if (rebilled > 0) return 'CREDIT_NOTE_REVERSAL_DELIVERY_REBILLED';
  // Quantities, not return rows: goods can also be credited on a second invoice that was credited later.
  const links = await releasedLinks(db, tenant_id, id);
  return links.every((link) =>
    link.quantity
      .sub(creditedGoodsOf(link))
      .eq(openQuantityOf(link.delivery_line)),
  )
    ? null
    : 'CREDIT_NOTE_REVERSAL_DELIVERY_RETURNED';
}

/** Why the old collective invoice cannot count again; null for every other invoice. */
export async function findDeliveryReversalBlock(
  db: Tx,
  creditNote: ReversedCreditNote,
  invoice: DeliveryInvoice,
): Promise<DeliveryReversalBlockCode | null> {
  if (invoice.origin !== InvoiceOrigin.COLLECTIVE_COUNTER) return null;
  return creditNote.billing_error
    ? findBillingErrorBlock(db, creditNote, invoice)
    : findGoodsCreditBlock(db, creditNote, invoice);
}

const RELEASED_LINE_SELECT = {
  ...OPEN_DELIVERY_LINE_SELECT,
  invoice_links: {
    select: {
      ...CREDITED_GOODS_SELECT,
      released_by_credit_note_id: true,
      invoice: { select: { id: true, invoice_number: true } },
    },
  },
  delivery: {
    select: {
      id: true,
      delivery_number: true,
      delivery_date: true,
      sales_order: { select: { id: true, order_number: true, status: true } },
      recipient_customer: {
        select: {
          id: true,
          company_name: true,
          first_name: true,
          last_name: true,
        },
      },
    },
  },
} as const satisfies Prisma.SalesDeliveryLineSelect;

type ReleasedLine = Prisma.SalesDeliveryLineGetPayload<{
  select: typeof RELEASED_LINE_SELECT;
}>;

function toReleasedDelivery(
  lines: readonly ReleasedLine[],
): CreditNoteReleasedDeliveryDto {
  const [{ delivery }] = lines;
  const active = lines
    .flatMap((line) => line.invoice_links)
    .find((link) => link.released_by_credit_note_id === null);
  return {
    id: delivery.id,
    deliveryNumber: delivery.delivery_number,
    deliveryDate: delivery.delivery_date.toISOString().slice(0, 10),
    salesOrderId: delivery.sales_order.id,
    orderNumber: delivery.sales_order.order_number,
    openNet: lines
      .reduce((sum, line) => sum.add(openNetOf(line)), new Prisma.Decimal(0))
      .toFixed(2),
    recipient: {
      id: delivery.recipient_customer.id,
      name: customerLabel(delivery.recipient_customer),
    },
    billable: delivery.sales_order.status === SalesOrderStatus.DELIVERED,
    invoice: active
      ? {
          id: active.invoice.id,
          invoiceNumber: active.invoice.invoice_number ?? '',
        }
      : null,
  };
}

/**
 * The deliveries a credit note for a billing error made billable again, by date and number. Without those that came
 * back completely, which cancels their order: nothing is left to bill.
 */
export async function loadReleasedDeliveries(
  db: Tx,
  tenantId: string,
  creditNoteId: string,
): Promise<CreditNoteReleasedDeliveryDto[]> {
  const links = await db.invoiceDeliveryLine.findMany({
    where: { tenant_id: tenantId, released_by_credit_note_id: creditNoteId },
    select: { delivery_line: { select: RELEASED_LINE_SELECT } },
    orderBy: [
      { delivery_line: { delivery: { delivery_date: 'asc' } } },
      { delivery_line: { delivery: { delivery_number: 'asc' } } },
    ],
  });
  const byDelivery = new Map<string, ReleasedLine[]>();
  for (const { delivery_line: line } of links) {
    const lines = byDelivery.get(line.delivery.id);
    if (lines) lines.push(line);
    else byDelivery.set(line.delivery.id, [line]);
  }
  return [...byDelivery.values()]
    .filter(
      ([{ delivery }]) =>
        delivery.sales_order.status !== SalesOrderStatus.CANCELLED,
    )
    .map(toReleasedDelivery);
}
