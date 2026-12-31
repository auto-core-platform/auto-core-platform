import {
  CreditNoteStatus,
  InvoiceStatus,
  Prisma,
  SalesOrderStatus,
} from '@prisma/client';
import { CreditNotesService } from '../../credit-notes/credit-notes.service.js';
import type { CreateSalesOrderItemDto } from '../../sales/sales-order/dto/create-sales-order.dto.js';
import { SalesOrderService } from '../../sales/sales-order/sales-order.service.js';
import { SalesService } from '../../sales/sales.service.js';
import {
  retryExpiredTransaction as retry,
  service,
  type UiAuditSeedContext,
} from './ui-audit-context.js';
import { overdueInvoiceDate, viennaDate, viennaDay } from './ui-audit-dates.js';
import type {
  UiAuditCustomerKey,
  UiAuditMasterData,
} from './ui-audit-master-data.js';

type SalesOrderOutcome =
  | 'DRAFT'
  | 'CONFIRMED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'INVOICE_DRAFT'
  | 'INVOICE_ISSUED'
  | 'INVOICE_OVERDUE'
  | 'CREDITED';

type SalesOrderSpec = {
  key: string;
  customer: UiAuditCustomerKey;
  outcome: SalesOrderOutcome;
  items: {
    sku?: string;
    description: string;
    quantity: number;
    unit_price: number;
  }[];
};

const SALES_ORDERS: SalesOrderSpec[] = [
  {
    key: 'UIA-SO-01',
    customer: 'huber',
    outcome: 'DRAFT',
    items: [
      {
        description: 'Winterkompletträder 205/55 R16 (Angebot)',
        quantity: 4,
        unit_price: 189,
      },
    ],
  },
  {
    key: 'UIA-SO-02',
    customer: 'gruber',
    outcome: 'CONFIRMED',
    items: [
      {
        sku: 'WB-1016-AUD',
        description: 'Scheibenwischer-Satz',
        quantity: 1,
        unit_price: 76,
      },
    ],
  },
  {
    key: 'UIA-SO-03',
    customer: 'wagner',
    outcome: 'IN_PROGRESS',
    items: [
      { description: 'Dachträger mit Montage', quantity: 1, unit_price: 249 },
    ],
  },
  {
    key: 'UIA-SO-04',
    customer: 'pichler',
    outcome: 'COMPLETED',
    items: [
      {
        sku: 'SP-1011-VAL',
        description: 'Zündkerzen',
        quantity: 4,
        unit_price: 71,
      },
    ],
  },
  {
    key: 'UIA-SO-05',
    customer: 'steiner',
    outcome: 'INVOICE_DRAFT',
    items: [
      { description: 'Fußmatten-Set Gummi', quantity: 1, unit_price: 69.9 },
    ],
  },
  {
    key: 'UIA-SO-06',
    customer: 'moser',
    outcome: 'INVOICE_ISSUED',
    items: [
      {
        sku: 'OF-1025-VAL',
        description: 'Ölfilter',
        quantity: 2,
        unit_price: 85,
      },
    ],
  },
  {
    key: 'UIA-SO-07',
    customer: 'bau',
    outcome: 'INVOICE_OVERDUE',
    items: [
      {
        description: 'Anhängerkupplung abnehmbar inkl. Montage',
        quantity: 1,
        unit_price: 890,
      },
    ],
  },
  {
    key: 'UIA-SO-08',
    customer: 'huber',
    outcome: 'INVOICE_ISSUED',
    items: [
      { description: 'Lackstift und Politur', quantity: 1, unit_price: 39.5 },
    ],
  },
  {
    key: 'UIA-SO-09',
    customer: 'gruber',
    outcome: 'CREDITED',
    items: [
      {
        description: 'Kindersitz Isofix (Rückgabe)',
        quantity: 1,
        unit_price: 299,
      },
    ],
  },
];

const STATUS_PATH: Partial<Record<SalesOrderOutcome, SalesOrderStatus[]>> = {
  CONFIRMED: [SalesOrderStatus.CONFIRMED],
  IN_PROGRESS: [SalesOrderStatus.CONFIRMED, SalesOrderStatus.IN_PROGRESS],
};
const COMPLETED_PATH = [
  SalesOrderStatus.CONFIRMED,
  SalesOrderStatus.IN_PROGRESS,
  SalesOrderStatus.COMPLETED,
];

export async function seedUiAuditSales(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
  now = new Date(),
): Promise<void> {
  let created = 0;
  let completed = 0;
  for (const spec of SALES_ORDERS) {
    // Sales orders are created in the MAIN site context (see runUiAuditSeed).
    const existing = await ctx.prisma.salesOrder.findFirst({
      where: {
        tenant_id: ctx.tenantId,
        site_id: ctx.sites.main,
        notes: { startsWith: spec.key },
      },
      select: { id: true },
    });
    // Idempotent per record: an order from an interrupted run is continued, not skipped.
    const advanced = await createOrContinueSalesOrder(
      ctx,
      master,
      spec,
      existing?.id,
      now,
    );
    if (!existing) created += 1;
    else if (advanced) completed += 1;
  }
  ctx.log(
    `sales: ${created} sales orders created, ${completed} completed, ${SALES_ORDERS.length - created - completed} already present`,
  );
}

const ORDER_STATUS_RANK: Record<SalesOrderStatus, number> = {
  // The seed creates no quotes (AUT-3370).
  QUOTE: -1,
  QUOTE_REJECTED: -1,
  DRAFT: 0,
  CONFIRMED: 1,
  IN_PROGRESS: 2,
  COMPLETED: 3,
  // Handed over by hand after seeding (AUT-4530): nothing is left to advance.
  DELIVERED: 4,
  INVOICED: 5,
  // Cancelled by hand after seeding: nothing is left to advance.
  CANCELLED: 6,
};

/** Creates the order (or picks up the one a stopped run left) and performs every step still missing. */
async function createOrContinueSalesOrder(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
  spec: SalesOrderSpec,
  existingOrderId?: string,
  now = new Date(),
): Promise<boolean> {
  const orderId =
    existingOrderId ?? (await createSalesOrder(ctx, master, spec));
  let advanced = await advanceOrderStatus(ctx, orderId, spec);
  if (!spec.outcome.startsWith('INVOICE') && spec.outcome !== 'CREDITED') {
    return advanced;
  }
  advanced = (await ensureInvoice(ctx, orderId, spec, now)) || advanced;
  if (spec.outcome === 'CREDITED') {
    const invoice = await ctx.prisma.invoice.findFirstOrThrow({
      where: { tenant_id: ctx.tenantId, sales_order_id: orderId },
      select: { id: true },
    });
    advanced = (await ensureCreditNote(ctx, spec.key, invoice.id)) || advanced;
  }
  return advanced;
}

async function createSalesOrder(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
  spec: SalesOrderSpec,
): Promise<string> {
  const items: CreateSalesOrderItemDto[] = [];
  for (const item of spec.items) {
    const catalogItem = item.sku
      ? await ctx.prisma.catalogItem.findFirst({
          where: { tenant_id: ctx.tenantId, sku: item.sku },
          select: { id: true },
        })
      : null;
    items.push({
      catalog_item_id: catalogItem?.id,
      description: item.description,
      quantity: item.quantity,
      unit_price: item.unit_price,
      tax_rate: 20,
    });
  }
  const order = await retry(() =>
    service(ctx, SalesOrderService).create({
      customer_id: master.customers[spec.customer],
      notes: `${spec.key} · UI-Audit-Demo`,
      items,
    }),
  );
  return order.id;
}

/** Moves the order along its status path, skipping statuses it already reached. */
async function advanceOrderStatus(
  ctx: UiAuditSeedContext,
  orderId: string,
  spec: SalesOrderSpec,
): Promise<boolean> {
  const current = await ctx.prisma.salesOrder.findFirstOrThrow({
    where: { id: orderId, tenant_id: ctx.tenantId },
    select: { status: true },
  });
  const path =
    STATUS_PATH[spec.outcome] ??
    (spec.outcome === 'DRAFT' ? [] : COMPLETED_PATH);
  const missing = path.filter(
    (status) => ORDER_STATUS_RANK[status] > ORDER_STATUS_RANK[current.status],
  );
  for (const status of missing) {
    await retry(() =>
      service(ctx, SalesOrderService).update(orderId, { status }),
    );
  }
  return missing.length > 0;
}

/** Creates the invoice draft if missing and finalizes it unless the outcome keeps it a draft. */
async function ensureInvoice(
  ctx: UiAuditSeedContext,
  orderId: string,
  spec: SalesOrderSpec,
  now: Date,
): Promise<boolean> {
  let advanced = false;
  let invoice = await ctx.prisma.invoice.findFirst({
    where: { tenant_id: ctx.tenantId, sales_order_id: orderId },
    select: { id: true, status: true },
  });
  if (!invoice) {
    const draft = await retry(() =>
      service(ctx, SalesOrderService).createInvoiceFromOrder(orderId),
    );
    invoice = { id: draft.id, status: InvoiceStatus.DRAFT };
    advanced = true;
  }
  if (spec.outcome === 'INVOICE_DRAFT') return advanced;
  if (invoice.status === InvoiceStatus.DRAFT) {
    await service(ctx, SalesService).finalize(invoice.id);
    advanced = true;
  }
  // Also for an issued invoice: a run may have stopped between finalize and back-dating.
  if (spec.outcome === 'INVOICE_OVERDUE') {
    const moved = await backdateOverdueInvoice(ctx, invoice.id, now);
    advanced ||= moved;
  }
  return advanced;
}

/** Creates and finalizes the credit note for `invoiceId`; continues a note left in DRAFT. */
async function ensureCreditNote(
  ctx: UiAuditSeedContext,
  key: string,
  invoiceId: string,
): Promise<boolean> {
  const credits = service(ctx, CreditNotesService);
  let note = await ctx.prisma.creditNote.findFirst({
    where: { tenant_id: ctx.tenantId, original_invoice_id: invoiceId },
    select: { id: true, status: true, version: true },
  });
  if (note?.status === CreditNoteStatus.FINALIZED) return false;
  note ??= await credits.createFromInvoice(invoiceId, {
    date: viennaDate(0),
    reason: 'Ware vom Kunden unbenutzt zurückgegeben',
    mode: 'FULL',
  });
  await credits.finalize(note.id, {
    expectedVersion: note.version,
    idempotencyKey: `${key}-credit-note`,
  });
  return true;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Days past the due date that the overdue demo invoice shows. */
const OVERDUE_DAYS = 14;

/**
 * The invoice service always issues with today's date, so the issued invoice and its snapshot are
 * moved to the day that makes it overdue: list row, snapshot and PDF show the same due date
 * (AUT-1277). Returns false when the due date is already past.
 */
async function backdateOverdueInvoice(
  ctx: UiAuditSeedContext,
  invoiceId: string,
  now: Date,
): Promise<boolean> {
  const where = { id: invoiceId, tenant_id: ctx.tenantId };
  const invoice = await ctx.prisma.invoice.findFirst({
    where,
    select: { date_day: true, due_date: true, snapshot: true },
  });
  if (!invoice) throw new Error(`sales: invoice ${invoiceId} not found`);
  if (invoice.due_date < viennaDay(0, now)) return false;

  // The term the service applied (customer's, else the legal entity's) stays.
  // Compare calendar days: the due date is stored at noon UTC, date_day at midnight.
  const dueDay = invoice.due_date.toISOString().slice(0, 10);
  const paymentDays =
    (Date.parse(`${dueDay}T00:00:00.000Z`) - invoice.date_day.getTime()) /
    DAY_MS;
  const date = overdueInvoiceDate(paymentDays, OVERDUE_DAYS, now);
  const dueDate = new Date(date.getTime() + paymentDays * DAY_MS);
  const day = date.toISOString().slice(0, 10);
  await ctx.prisma.invoice.updateMany({
    where,
    data: {
      date,
      due_date: dueDate,
      supply_date_from: date,
      supply_date_to: date,
      snapshot: {
        ...(invoice.snapshot as Prisma.JsonObject),
        date: day,
        due_date: dueDate.toISOString().slice(0, 10),
        supply_date_from: day,
        supply_date_to: day,
      },
    },
  });
  return true;
}
